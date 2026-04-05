/**
 * sub-agent-manager.ts
 *
 * Core sub-agent orchestration layer.  Provides the full public API for
 * spawning, tracking, and dismissing sub-agents.
 *
 * Each sub-agent:
 *   - Gets a unique ID (agent_<timestamp>_<random>)
 *   - Runs in its OWN isolated Playwright browser context (bundled Chromium)
 *     so it never interferes with the main CDP Chrome session
 *   - Emits lifecycle events on agentBus AND forwards them to the renderer
 *     via event.sender.send('agent:step', ...) using the existing preload channel
 *   - Has its run recorded in the `sub_agent_runs` SQLite table
 *   - Is subject to resource limits enforced by resourceGuard
 *
 * Architecture note: this file intentionally does NOT import from
 * browser.service.ts or agent.service.ts to avoid circular dependencies.
 * Sub-agents that need the full browser-automation loop should use
 * SubAgentSpec.agentType = 'browser' which delegates to collaboration.service.ts.
 */

import * as playwright from 'playwright'
import Anthropic from '@anthropic-ai/sdk'
import type { IpcMainInvokeEvent } from 'electron'
import { BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { agentBus } from './agent-bus'
import { resourceGuard } from './resource-guard'
import { getSettings } from './settings.service'
import { getSqliteDb } from './database.service'
import {
  FormFillerAgent, ScraperAgent, NavigatorAgent,
  AuthenticatorAgent, ResearcherAgent, MonitorAgent,
  type FormFillConfig, type ScrapeConfig,
  type NavigationStep, type WatchConfig, type ResearchConfig
} from './sub-agent-roles'
import type { LoginCredentials } from './loginHandler'

// ── Public types ───────────────────────────────────────────────────────────

export type SubAgentRole =
  | 'form_filler'
  | 'scraper'
  | 'navigator'
  | 'authenticator'
  | 'researcher'
  | 'monitor'
  | 'generic'

export type SubAgentStatus = 'idle' | 'running' | 'waiting' | 'completed' | 'failed'

export interface SubAgentSpec {
  /** Human-readable role name */
  role: SubAgentRole
  /** Plain-language task description */
  task: string
  /** Starting URL (opens this before the role executes) */
  startUrl?: string
  /** Role-specific configuration payload */
  roleConfig?: FormFillConfig | ScrapeConfig | NavigationStep[] | WatchConfig | ResearchConfig | LoginCredentials
  /** Override system prompt for generic sub-agents */
  systemPrompt?: string
  /** Timeout in ms (default from resourceGuard config) */
  timeoutMs?: number
}

export interface SubAgent {
  /** Unique ID: agent_<timestamp>_<random> */
  id: string
  role: SubAgentRole
  status: SubAgentStatus
  task: string
  result: string | null
  spawnedAt: string
  completedAt: string | null
  parentAgentId: string
  progress: number
  currentStep: string
}

// ── Active registry ────────────────────────────────────────────────────────

interface ActiveEntry {
  subAgent: SubAgent
  controller: AbortController
  browserContext: playwright.BrowserContext | null
}

const registry = new Map<string, ActiveEntry>()
let sharedBrowser: playwright.Browser | null = null

// ── Browser lifecycle ──────────────────────────────────────────────────────

async function getSharedBrowser(): Promise<playwright.Browser> {
  if (!sharedBrowser || !sharedBrowser.isConnected()) {
    sharedBrowser = await playwright.chromium.launch({ headless: true })
  }
  return sharedBrowser
}

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Spawns a new sub-agent in an isolated Playwright browser context.
 *
 * 1. Acquires a concurrency slot from resourceGuard (queues if at limit)
 * 2. Creates an isolated browser context (bundled Chromium, not CDP Chrome)
 * 3. Navigates to startUrl if provided
 * 4. Instantiates the appropriate role class and calls execute()
 * 5. Emits lifecycle events and persists result to DB
 *
 * @param event       IpcMainInvokeEvent from the parent agent's IPC call (used
 *                    to forward events to the renderer)
 * @param parentRunId Run ID of the parent agent (shown in UI step log)
 * @param spec        Sub-agent specification (role, task, config, etc.)
 * @param signal      AbortSignal for cancellation (inherited from parent)
 * @returns           Final result string from the role's execute() method
 */
export async function spawnSubAgent(
  event: IpcMainInvokeEvent | null,
  parentRunId: string,
  spec: SubAgentSpec,
  signal: AbortSignal
): Promise<string> {
  const subRunId = `agent_${Date.now()}_${randomUUID().slice(0, 8)}`
  const spawnedAt = new Date().toISOString()
  const controller = new AbortController()

  // Forward external cancellation
  signal.addEventListener('abort', () => controller.abort(), { once: true })

  const subAgent: SubAgent = {
    id: subRunId,
    role: spec.role,
    status: 'idle',
    task: spec.task,
    result: null,
    spawnedAt,
    completedAt: null,
    parentAgentId: parentRunId,
    progress: 0,
    currentStep: 'Waiting for slot'
  }

  registry.set(subRunId, { subAgent, controller, browserContext: null })

  _dbInsertSubAgent(subRunId, parentRunId, spec.role, spec.task, spawnedAt)

  // Acquire concurrency slot (may queue)
  const gotSlot = await resourceGuard.acquireSlot(
    subRunId, spec.role, spec.task,
    async (id) => { await dismissSubAgent(id, event) }
  )

  if (!gotSlot) {
    const msg = `Sub-agent ${subRunId} could not acquire a slot (cancelled)`
    _updateEntry(subRunId, 'failed', msg, null)
    return msg
  }

  // Emit spawned event
  subAgent.status = 'running'
  subAgent.currentStep = 'Initializing browser context'
  _emitAndForward(event, parentRunId, 'subagent:spawned', {
    parentRunId, subRunId, role: spec.role, task: spec.task,
    agentType: 'browser', spawnedAt
  })

  agentBus.emitTyped('subagent:spawned', {
    parentRunId, subRunId, role: spec.role, task: spec.task,
    agentType: 'browser', spawnedAt
  })

  const startMs = Date.now()

  // Listen for progress events from roles and forward them
  const progressListener = (payload: { subRunId: string; progress: number; currentStep: string }) => {
    if (payload.subRunId !== subRunId) return
    subAgent.progress = payload.progress
    subAgent.currentStep = payload.currentStep
    _emitAndForward(event, parentRunId, 'subagent:progress', payload)
  }
  agentBus.on('subagent:progress', progressListener)

  // Declared outside try so the catch block can close it on any error path
  let context: playwright.BrowserContext | null = null

  try {
    // Create isolated browser context
    const browser = await getSharedBrowser()
    context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 800 },
    })

    const entry = registry.get(subRunId)
    if (entry) entry.browserContext = context

    let page: playwright.Page | null = null

    // ResearcherAgent doesn't need a page — it runs headlessly via background-search
    if (spec.role !== 'researcher') {
      page = await context.newPage()
      if (spec.startUrl) {
        await page.goto(spec.startUrl, { timeout: 15_000, waitUntil: 'domcontentloaded' })
          .catch((e) => console.warn(`[sub-agent-manager] goto ${spec.startUrl} failed:`, e))
      }
    }

    // Execute the role
    const roleResult = await _executeRole(spec, page, subRunId, parentRunId, controller.signal)

    // Capture final screenshot if page is available
    let finalScreenshot: string | null = null
    if (page && !page.isClosed()) {
      finalScreenshot = await page.screenshot({ type: 'jpeg', quality: 60 })
        .then((b) => b.toString('base64'))
        .catch(() => null)
    }

    await context.close().catch(() => {})

    const latencyMs = Date.now() - startMs
    const completedAt = new Date().toISOString()
    const resultStr = typeof roleResult.result === 'string'
      ? roleResult.result
      : JSON.stringify(roleResult.result ?? {})

    _updateEntry(subRunId, roleResult.success ? 'completed' : 'failed', resultStr, completedAt)
    _dbUpdateSubAgent(subRunId, roleResult.success ? 'completed' : 'failed', resultStr, roleResult.error ?? '', 0, 0, latencyMs, completedAt)

    if (roleResult.success) {
      agentBus.emitTyped('subagent:complete', {
        parentRunId, subRunId, role: spec.role,
        result: roleResult.summary, tokensIn: 0, tokensOut: 0, latencyMs
      })
      _emitAndForward(event, parentRunId, 'subagent:complete', {
        parentRunId, subRunId, role: spec.role,
        result: roleResult.summary, latencyMs, screenshot: finalScreenshot
      })
    } else {
      agentBus.emitTyped('subagent:error', {
        parentRunId, subRunId, role: spec.role,
        error: roleResult.error ?? roleResult.summary,
        recovery: 'completed_with_errors'
      })
      _emitAndForward(event, parentRunId, 'subagent:error', {
        parentRunId, subRunId, role: spec.role,
        error: roleResult.error ?? roleResult.summary,
        recovery: 'completed_with_errors'
      })
    }

    agentBus.off('subagent:progress', progressListener)
    resourceGuard.releaseSlot(subRunId)
    return roleResult.summary

  } catch (err) {
    // Close the browser context if it was created before the error
    if (context) await context.close().catch(() => {})
    agentBus.off('subagent:progress', progressListener)
    resourceGuard.releaseSlot(subRunId)

    const errorMsg = err instanceof Error ? err.message : String(err)
    const latencyMs = Date.now() - startMs
    const completedAt = new Date().toISOString()

    _updateEntry(subRunId, 'failed', null, completedAt)
    _dbUpdateSubAgent(subRunId, 'failed', '', errorMsg, 0, 0, latencyMs, completedAt)

    agentBus.emitTyped('subagent:error', {
      parentRunId, subRunId, role: spec.role, error: errorMsg, recovery: 'failed'
    })
    _emitAndForward(event, parentRunId, 'subagent:error', {
      parentRunId, subRunId, role: spec.role, error: errorMsg, recovery: 'failed'
    })

    return `Sub-agent ${spec.role} failed: ${errorMsg}`
  }
}

/**
 * Sends a new task to an already-running sub-agent by updating its task
 * description in the registry.  Does not interrupt execution.
 *
 * @param agentId   ID of the target sub-agent
 * @param task      New task description
 */
export function assignTask(agentId: string, task: string): void {
  const entry = registry.get(agentId)
  if (!entry) {
    console.warn(`[sub-agent-manager] assignTask: agent ${agentId} not found`)
    return
  }
  entry.subAgent.task = task
  entry.subAgent.currentStep = `Task reassigned: ${task}`
}

/**
 * Returns the current status and progress of a sub-agent.
 *
 * @param agentId  Sub-agent ID
 * @returns        SubAgent snapshot or null if not found
 */
export function getAgentStatus(agentId: string): SubAgent | null {
  return registry.get(agentId)?.subAgent ?? null
}

/**
 * Returns a list of all currently active sub-agents with their status and task.
 */
export function getActiveAgents(): SubAgent[] {
  return [...registry.values()]
    .map((e) => e.subAgent)
    .filter((a) => a.status === 'running' || a.status === 'waiting')
}

/**
 * Waits for a specific sub-agent to complete, with a timeout.
 *
 * @param agentId   Sub-agent ID
 * @param timeoutMs Max wait in ms (default 5 minutes)
 * @returns         Resolved result string or null on timeout
 */
export function waitForAgent(agentId: string, timeoutMs = 5 * 60 * 1000): Promise<string | null> {
  return new Promise((resolve) => {
    const entry = registry.get(agentId)
    if (!entry) { resolve(null); return }
    if (entry.subAgent.status === 'completed' || entry.subAgent.status === 'failed') {
      resolve(entry.subAgent.result)
      return
    }

    const timer = setTimeout(() => {
      agentBus.off('subagent:complete', onComplete)
      agentBus.off('subagent:error', onError)
      resolve(null)
    }, timeoutMs)

    const onComplete = (e: { subRunId: string; result: string }) => {
      if (e.subRunId !== agentId) return
      clearTimeout(timer)
      agentBus.off('subagent:complete', onComplete)
      agentBus.off('subagent:error', onError)
      resolve(e.result)
    }
    const onError = (e: { subRunId: string; error: string }) => {
      if (e.subRunId !== agentId) return
      clearTimeout(timer)
      agentBus.off('subagent:complete', onComplete)
      agentBus.off('subagent:error', onError)
      resolve(null)
    }
    agentBus.on('subagent:complete', onComplete)
    agentBus.on('subagent:error', onError)
  })
}

/**
 * Waits for a group of sub-agents to all complete (or time out).
 *
 * @param agentIds  Array of sub-agent IDs
 * @param timeoutMs Per-agent timeout in ms
 * @returns         Map of agentId → result string (or null on timeout)
 */
export async function waitForAllAgents(
  agentIds: string[],
  timeoutMs = 5 * 60 * 1000
): Promise<Map<string, string | null>> {
  const results = await Promise.all(agentIds.map((id) => waitForAgent(id, timeoutMs)))
  return new Map(agentIds.map((id, i) => [id, results[i]]))
}

/**
 * Gracefully closes a sub-agent's browser context, saves its result,
 * marks it as completed, and frees resources.
 *
 * @param agentId   Sub-agent ID
 * @param event     Optional IPC event sender for forwarding dismiss notification
 */
export async function dismissSubAgent(
  agentId: string,
  event: IpcMainInvokeEvent | null = null
): Promise<void> {
  const entry = registry.get(agentId)
  if (!entry) return

  entry.controller.abort()

  if (entry.browserContext) {
    await entry.browserContext.close().catch((e) => console.warn('[sub-agent-manager] context close error:', e))
    entry.browserContext = null
  }

  entry.subAgent.status = 'completed'
  entry.subAgent.completedAt = new Date().toISOString()

  agentBus.emitTyped('subagent:dismissed', { subRunId: agentId })
  _emitAndForward(event, entry.subAgent.parentAgentId, 'subagent:dismissed', { subRunId: agentId })
  registry.delete(agentId)
}

/**
 * Gracefully shuts down ALL active sub-agents.
 * Used on task completion or app close.
 */
export async function dismissAllSubAgents(event: IpcMainInvokeEvent | null = null): Promise<void> {
  const ids = [...registry.keys()]
  await Promise.allSettled(ids.map((id) => dismissSubAgent(id, event)))
  if (sharedBrowser) {
    await sharedBrowser.close().catch(() => {})
    sharedBrowser = null
  }
}

// ── Role dispatch ──────────────────────────────────────────────────────────

async function _executeRole(
  spec: SubAgentSpec,
  page: playwright.Page | null,
  subRunId: string,
  parentRunId: string,
  signal: AbortSignal
) {
  switch (spec.role) {
    case 'form_filler': {
      if (!page) throw new Error('form_filler requires a page')
      const agent = new FormFillerAgent(page, spec.roleConfig as FormFillConfig, subRunId, parentRunId)
      return agent.execute()
    }
    case 'scraper': {
      if (!page) throw new Error('scraper requires a page')
      const agent = new ScraperAgent(page, spec.roleConfig as ScrapeConfig, subRunId, parentRunId)
      return agent.execute()
    }
    case 'navigator': {
      if (!page) throw new Error('navigator requires a page')
      const agent = new NavigatorAgent(page, spec.roleConfig as NavigationStep[], subRunId, parentRunId)
      return agent.execute()
    }
    case 'authenticator': {
      if (!page) throw new Error('authenticator requires a page')
      const agent = new AuthenticatorAgent(page, spec.roleConfig as LoginCredentials, subRunId, parentRunId)
      return agent.execute()
    }
    case 'researcher': {
      const agent = new ResearcherAgent(
        spec.task,
        { ...(spec.roleConfig as ResearchConfig ?? {}), signal },
        subRunId, parentRunId
      )
      return agent.execute()
    }
    case 'monitor': {
      if (!page) throw new Error('monitor requires a page')
      const agent = new MonitorAgent(page, spec.roleConfig as WatchConfig, subRunId, parentRunId)
      return agent.execute()
    }
    default: {
      // Generic sub-agent: use Claude with a minimal tool set
      if (!page) throw new Error('generic role requires a page')
      return _runGenericSubAgent(spec, page, subRunId, parentRunId, signal)
    }
  }
}

async function _runGenericSubAgent(
  spec: SubAgentSpec,
  page: playwright.Page,
  _subRunId: string,
  _parentRunId: string,
  signal: AbortSignal
) {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) {
    return { success: false, result: null, error: 'API key not configured', summary: 'API key not configured' }
  }

  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 60_000 })
  const systemPrompt = spec.systemPrompt ?? `You are a specialized browser automation sub-agent with role: ${spec.role}. Complete the assigned task efficiently.`

  const screenshotBase64 = await page.screenshot({ type: 'jpeg', quality: 60 })
    .then((b) => `data:image/jpeg;base64,${b.toString('base64')}`)
    .catch(() => null)

  const messages: Anthropic.MessageParam[] = [
    {
      role: 'user',
      content: [
        ...(screenshotBase64 ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: screenshotBase64.replace('data:image/jpeg;base64,', '') } }] : []),
        { type: 'text', text: `Task: ${spec.task}\n\nCurrent URL: ${page.url()}\n\nPlease complete this task and report what you accomplished.` }
      ]
    }
  ]

  const response = await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 1024,
    system: systemPrompt,
    messages
  }, { signal })

  const summary = response.content
    .filter((b) => b.type === 'text')
    .map((b) => (b as Anthropic.TextBlock).text)
    .join('\n')

  return { success: true, result: summary, summary }
}

// ── Helpers ────────────────────────────────────────────────────────────────

function _emitAndForward(
  event: IpcMainInvokeEvent | null,
  parentRunId: string,
  type: string,
  data: unknown
): void {
  const payload = { runId: parentRunId, type, data }
  try {
    if (event && !event.sender.isDestroyed()) {
      event.sender.send('agent:step', payload)
    } else {
      // Fallback: find open window
      const wins = BrowserWindow.getAllWindows()
      if (wins.length > 0 && !wins[0].isDestroyed()) {
        wins[0].webContents.send('agent:step', payload)
      }
    }
  } catch { /* best-effort */ }
}

function _updateEntry(
  subRunId: string,
  status: SubAgentStatus,
  result: string | null,
  completedAt: string | null
): void {
  const entry = registry.get(subRunId)
  if (!entry) return
  entry.subAgent.status = status
  entry.subAgent.result = result
  entry.subAgent.completedAt = completedAt
}

function _dbInsertSubAgent(
  id: string, parentRunId: string, role: string, task: string, spawnedAt: string
): void {
  try {
    const db = getSqliteDb()
    if (!db) return
    db.prepare(`
      INSERT OR IGNORE INTO sub_agent_runs
        (id, parent_run_id, role, task, agent_type, status, spawned_at)
      VALUES (?, ?, ?, ?, 'browser', 'running', ?)
    `).run(id, parentRunId, role, task, spawnedAt)
  } catch (err) {
    console.warn('[sub-agent-manager] DB insert error:', err)
  }
}

function _dbUpdateSubAgent(
  id: string, status: string, result: string, error: string,
  tokensIn: number, tokensOut: number, latencyMs: number, completedAt: string
): void {
  try {
    const db = getSqliteDb()
    if (!db) return
    db.prepare(`
      UPDATE sub_agent_runs
      SET status=?, result=?, error=?, tokens_in=?, tokens_out=?, latency_ms=?, completed_at=?
      WHERE id=?
    `).run(status, result, error, tokensIn, tokensOut, latencyMs, completedAt, id)
  } catch (err) {
    console.warn('[sub-agent-manager] DB update error:', err)
  }
}
