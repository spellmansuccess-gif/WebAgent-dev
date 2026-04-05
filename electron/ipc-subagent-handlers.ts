/**
 * ipc-subagent-handlers.ts
 *
 * Registers all IPC channels for the sub-agent and background-search systems.
 * Also runs the DB migration that creates the required tables.
 *
 * Channels exposed to the renderer:
 *   subagent:spawn         — spawn a sub-agent from the renderer
 *   subagent:cancel        — cancel a running sub-agent
 *   subagent:status        — query current status of a sub-agent
 *   subagent:getActive     — list all active sub-agents
 *   subagent:getHistory    — query DB for past sub-agent runs
 *   search:start           — start a background search
 *   search:cancel          — cancel a running background search
 *   search:getRecent       — fetch recent search records from DB
 *   orchestrator:runTask   — run a full multi-agent orchestrated task
 *   orchestrator:cancel    — cancel an orchestrated run
 *
 * Preload additions required (add to window.api in preload.ts):
 *   spawnSubAgent:    (parentRunId, spec) => Promise<string>
 *   cancelSubAgent:   (subRunId) => void
 *   getSubAgentStatus:(subRunId) => SubAgent | null
 *   getActiveAgents:  () => SubAgent[]
 *   getSubAgentHistory: () => SubAgentRun[]
 *   startSearch:      (query, options) => Promise<SearchResult>
 *   cancelSearch:     (searchId) => void
 *   getRecentSearches:() => SearchRecord[]
 *   runOrchestratedTask: (task, options?) => Promise<OrchestratorResult>
 *   cancelOrchestratedTask: (planId) => void
 *
 * These are called via window.api once this module is registered and the
 * corresponding preload entries are wired. Until then, they are available
 * as direct IPC invocations from the renderer using ipcRenderer.invoke().
 */

import { ipcMain } from 'electron'
import { runSubAgentMigration } from './db/migrations/add-subagent-tables'
import {
  spawnSubAgent, dismissSubAgent,
  getAgentStatus, getActiveAgents
} from './services/sub-agent-manager'
import {
  startBackgroundSearch, cancelBackgroundSearch, getRecentSearches
} from './services/background-search'
import {
  analyzeTaskComplexity, buildExecutionPlan, executeWithSubAgents
} from './services/agent-orchestrator'
import { resourceGuard } from './services/resource-guard'
import { getSqliteDb } from './services/database.service'
import type { SubAgentSpec } from './services/sub-agent-manager'

// Active orchestrator run cancellation controllers
const activeOrchestratorRuns = new Map<string, AbortController>()

/**
 * Registers all sub-agent and search IPC handlers and runs the DB migration.
 * Must be called once at app startup. Safe to call multiple times (guarded
 * by the registered flag).
 */
let registered = false
export function setupSubAgentIPC(): void {
  if (registered) return
  registered = true

  // ── DB Migration ──────────────────────────────────────────────────────
  runSubAgentMigration()

  // ── Sub-agent channels ────────────────────────────────────────────────

  /**
   * Spawn a sub-agent and return the final result string.
   * Args: parentRunId (string), spec (SubAgentSpec)
   */
  ipcMain.handle('subagent:spawn', async (event, parentRunId: string, spec: SubAgentSpec) => {
    const controller = new AbortController()
    try {
      const result = await spawnSubAgent(event, parentRunId, spec, controller.signal)
      return { success: true, result }
    } catch (err) {
      return { success: false, error: (err as Error).message }
    }
  })

  /**
   * Cancel a running sub-agent.
   * Args: subRunId (string)
   */
  ipcMain.handle('subagent:cancel', async (event, subRunId: string) => {
    await dismissSubAgent(subRunId, event)
    return { success: true }
  })

  /**
   * Get current status of a sub-agent.
   * Args: subRunId (string)
   */
  ipcMain.handle('subagent:status', (_event, subRunId: string) => {
    return getAgentStatus(subRunId)
  })

  /**
   * List all currently active sub-agents.
   */
  ipcMain.handle('subagent:getActive', () => {
    return getActiveAgents()
  })

  /**
   * Get resource guard snapshot (active count, queue length, agent list).
   */
  ipcMain.handle('subagent:getResources', () => {
    return {
      activeCount: resourceGuard.activeCount(),
      queueLength: resourceGuard.queueLength(),
      agents: resourceGuard.snapshot(),
    }
  })

  /**
   * Query DB for past sub-agent runs.
   * Args: limit (number, optional, default 20)
   */
  ipcMain.handle('subagent:getHistory', (_event, limit = 20) => {
    try {
      const db = getSqliteDb()
      if (!db) return []
      return db.prepare(
        'SELECT * FROM sub_agent_runs ORDER BY spawned_at DESC LIMIT ?'
      ).all(limit)
    } catch {
      return []
    }
  })

  // ── Background search channels ────────────────────────────────────────

  /**
   * Start a background web search.
   * Args: query (string), options ({ parentRunId?, maxIterations? })
   */
  ipcMain.handle('search:start', async (_event, query: string, options?: {
    parentRunId?: string
    maxIterations?: number
  }) => {
    try {
      const result = await startBackgroundSearch(query, options)
      return { success: true, result }
    } catch (err) {
      return { success: false, error: (err as Error).message }
    }
  })

  /**
   * Cancel a running background search.
   * Args: searchId (string)
   */
  ipcMain.handle('search:cancel', (_event, searchId: string) => {
    cancelBackgroundSearch(searchId)
    return { success: true }
  })

  /**
   * Fetch recent background searches from DB.
   * Args: limit (number, optional, default 20)
   */
  ipcMain.handle('search:getRecent', (_event, limit = 20) => {
    return getRecentSearches(limit)
  })

  // ── Orchestrator channels ─────────────────────────────────────────────

  /**
   * Analyze task complexity without running it.
   * Args: task (string)
   */
  ipcMain.handle('orchestrator:analyzeTask', async (_event, task: string) => {
    const controller = new AbortController()
    try {
      const plan = await analyzeTaskComplexity(task, controller.signal)
      return { success: true, plan }
    } catch (err) {
      return { success: false, error: (err as Error).message }
    }
  })

  /**
   * Run a full multi-agent orchestrated task.
   * Args: task (string), options ({ skipAnalysis?, customPlan? })
   */
  ipcMain.handle('orchestrator:runTask', async (event, task: string, options?: {
    skipAnalysis?: boolean
  }) => {
    const controller = new AbortController()
    const planId = `orch_${Date.now()}`
    activeOrchestratorRuns.set(planId, controller)

    try {
      let taskPlan
      if (!options?.skipAnalysis) {
        taskPlan = await analyzeTaskComplexity(task, controller.signal)
      } else {
        taskPlan = {
          requiresSubAgents: false,
          suggestedRoles: [],
          parallelizable: false,
          estimatedSteps: 1,
          researchNeeded: false,
          researchQueries: [],
          summary: 'Direct execution'
        }
      }

      const execPlan = buildExecutionPlan(taskPlan, task)
      const result = await executeWithSubAgents(execPlan, event, controller.signal)

      activeOrchestratorRuns.delete(planId)
      return { success: true, result }
    } catch (err) {
      activeOrchestratorRuns.delete(planId)
      return { success: false, error: (err as Error).message }
    }
  })

  /**
   * Cancel a running orchestrated task.
   * Args: planId (string)
   */
  ipcMain.handle('orchestrator:cancel', (_event, planId: string) => {
    activeOrchestratorRuns.get(planId)?.abort()
    activeOrchestratorRuns.delete(planId)
    return { success: true }
  })

  console.log('[ipc-subagent] All sub-agent IPC channels registered')
}
