/**
 * agent-orchestrator.ts
 *
 * Gives the main agent the intelligence to decide WHEN and HOW to use
 * sub-agents.  Provides three key functions:
 *
 *   analyzeTaskComplexity(task)  — Claude-powered task decomposition
 *   buildExecutionPlan(taskPlan) — converts the plan into an ordered graph
 *   executeWithSubAgents(plan)   — runs the plan, coordinating all agents
 *
 * The orchestrator is invoked by the new 'orchestrator:runTask' IPC channel
 * registered in ipc-subagent-handlers.ts.
 *
 * All events flow via agentBus + event.sender.send('agent:step', ...) so the
 * existing preload channel carries them to the renderer without modifications.
 */

import Anthropic from '@anthropic-ai/sdk'
import type { IpcMainInvokeEvent } from 'electron'
import { BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { agentBus } from './agent-bus'
import { spawnSubAgent, waitForAllAgents, dismissAllSubAgents } from './sub-agent-manager'
import { startBackgroundSearch } from './background-search'
import { getSettings } from './settings.service'
import type { SubAgentSpec } from './sub-agent-manager'

// ── Public types ───────────────────────────────────────────────────────────

export interface TaskPlan {
  requiresSubAgents: boolean
  suggestedRoles: Array<{
    role: string
    reason: string
    task: string
    startUrl?: string
    runInParallel: boolean
  }>
  parallelizable: boolean
  estimatedSteps: number
  researchNeeded: boolean
  researchQueries: string[]
  summary: string
}

export interface ExecutionStep {
  id: string
  type: 'main' | 'sub-agent' | 'research'
  agentRole?: string
  task: string
  startUrl?: string
  /** IDs of steps this step depends on (must complete first) */
  dependencies: string[]
  /** Can run in parallel with other steps at the same dependency level */
  parallel: boolean
  /** Input variable names inherited from dependency outputs */
  inputFrom?: string[]
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped'
  result?: string
  subRunId?: string
}

export interface ExecutionPlan {
  planId: string
  task: string
  steps: ExecutionStep[]
  /** Steps grouped into stages (all steps in a stage run in parallel) */
  stages: ExecutionStep[][]
}

export interface OrchestratorResult {
  planId: string
  task: string
  success: boolean
  summary: string
  stepsCompleted: number
  stepsFailed: number
  results: Record<string, string>
  tokensUsed: number
}

// ── analyzeTaskComplexity ──────────────────────────────────────────────────

/**
 * Uses Claude to analyze an incoming task description and determine whether
 * it requires sub-agents, what roles would help, and whether background
 * research is needed.
 *
 * @param task     Plain-language description of the user's request
 * @param signal   AbortSignal for cancellation
 * @returns        TaskPlan with role suggestions and complexity metadata
 *
 * @example
 * const plan = await analyzeTaskComplexity(
 *   'Research competitor pricing, fill in our pricing spreadsheet, and send an email with the comparison',
 *   controller.signal
 * )
 * // plan.requiresSubAgents === true
 * // plan.suggestedRoles: ['researcher', 'form_filler', 'generic']
 */
export async function analyzeTaskComplexity(
  task: string,
  signal: AbortSignal
): Promise<TaskPlan> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) {
    return _defaultPlan(task)
  }

  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 30_000 })

  const systemPrompt = `You are a task decomposition expert for a browser automation system.
Analyze user tasks and return a JSON object (only JSON, no markdown) with this exact structure:
{
  "requiresSubAgents": boolean,
  "suggestedRoles": [
    {
      "role": "form_filler|scraper|navigator|authenticator|researcher|monitor|generic",
      "reason": "why this role is needed",
      "task": "specific sub-task for this role",
      "startUrl": "optional starting URL",
      "runInParallel": boolean
    }
  ],
  "parallelizable": boolean,
  "estimatedSteps": number,
  "researchNeeded": boolean,
  "researchQueries": ["query1", "query2"],
  "summary": "brief description of the execution strategy"
}

Available roles:
- form_filler: filling complex or multi-step forms
- scraper: extracting structured data from pages
- navigator: multi-step navigation and deep URL traversal
- authenticator: login, 2FA, session management
- researcher: headless internet research (no browser control)
- monitor: watching page elements for changes
- generic: any other specialized task

Use sub-agents when:
- Task has 3+ distinct responsibilities
- Task can be parallelized across different sites or data sources
- Task requires concurrent monitoring while doing other work
- Research must happen while automation is running

Single-agent is fine for simple linear tasks.`

  try {
    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 1024,
      system: systemPrompt,
      messages: [{ role: 'user', content: `Task to analyze: ${task}` }]
    }, { signal })

    const text = response.content.find((b) => b.type === 'text')
    if (!text || text.type !== 'text') return _defaultPlan(task)

    // Strip markdown fences if present
    const jsonStr = text.text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim()
    const parsed = JSON.parse(jsonStr) as TaskPlan
    return parsed

  } catch (err) {
    console.warn('[orchestrator] analyzeTaskComplexity error:', err)
    return _defaultPlan(task)
  }
}

// ── buildExecutionPlan ─────────────────────────────────────────────────────

/**
 * Converts a TaskPlan into an ordered ExecutionPlan with dependency edges
 * and parallel groupings (stages).
 *
 * Sequential ordering:
 *   1. Research steps (always first — info needed before action)
 *   2. Auth steps (login before any interacting)
 *   3. Navigation steps
 *   4. Action steps (form_filler, scraper, monitor)
 *   5. Parallel action steps (same dependency level)
 *
 * @param taskPlan  Output of analyzeTaskComplexity()
 * @param task      Original task string (used for main-agent step label)
 * @returns         Structured ExecutionPlan ready for executeWithSubAgents()
 *
 * @example
 * const execPlan = buildExecutionPlan(taskPlan, 'Research + fill + email task')
 * console.log(execPlan.stages.length, 'stages')
 */
export function buildExecutionPlan(taskPlan: TaskPlan, task: string): ExecutionPlan {
  const planId = `plan_${Date.now()}_${randomUUID().slice(0, 8)}`
  const steps: ExecutionStep[] = []

  // Stage 0: research steps (parallel with each other, no dependencies)
  const researchSteps: ExecutionStep[] = taskPlan.researchQueries.map((query, i) => ({
    id: `step_research_${i}`,
    type: 'research' as const,
    task: query,
    dependencies: [],
    parallel: true,
    status: 'pending' as const
  }))

  // Stage 1: sub-agent steps (respect their own parallel flags)
  const subAgentSteps: ExecutionStep[] = taskPlan.suggestedRoles.map((role, i) => {
    const isSequential = !role.runInParallel
    // Sequential sub-agents depend on all research completing
    const deps = researchSteps.map((r) => r.id)
    // Additionally depend on the previous sequential sub-agent
    if (isSequential && i > 0) {
      const prevSeq = taskPlan.suggestedRoles.slice(0, i).reverse().find((r) => !r.runInParallel)
      if (prevSeq) {
        const prevIdx = taskPlan.suggestedRoles.indexOf(prevSeq)
        deps.push(`step_sub_${prevIdx}`)
      }
    }
    return {
      id: `step_sub_${i}`,
      type: 'sub-agent' as const,
      agentRole: role.role,
      task: role.task,
      startUrl: role.startUrl,
      dependencies: deps,
      parallel: role.runInParallel,
      status: 'pending' as const
    }
  })

  steps.push(...researchSteps, ...subAgentSteps)

  // If no sub-agents needed, add a single main-agent step
  if (subAgentSteps.length === 0) {
    steps.push({
      id: 'step_main_0',
      type: 'main',
      task,
      dependencies: researchSteps.map((r) => r.id),
      parallel: false,
      status: 'pending'
    })
  }

  // Build stages: group by dependency depth
  const stages = _computeStages(steps)

  return { planId, task, steps, stages }
}

// ── executeWithSubAgents ───────────────────────────────────────────────────

/**
 * Executes an ExecutionPlan by stage — spawning all parallel sub-agents in
 * each stage concurrently and waiting for them before advancing to the next
 * stage.  Collects and merges all results into a single OrchestratorResult.
 *
 * Failure handling per step:
 *   - If a research step fails: log and continue (non-blocking)
 *   - If a critical sub-agent step fails: emit error, mark dependent steps
 *     as skipped, continue with remaining steps
 *
 * @param plan      Output of buildExecutionPlan()
 * @param event     IpcMainInvokeEvent from the renderer (for IPC forwarding)
 * @param signal    AbortSignal from the parent task
 * @returns         OrchestratorResult with merged outputs
 *
 * @example
 * const result = await executeWithSubAgents(execPlan, event, controller.signal)
 * console.log(result.summary)
 */
export async function executeWithSubAgents(
  plan: ExecutionPlan,
  event: IpcMainInvokeEvent | null,
  signal: AbortSignal
): Promise<OrchestratorResult> {
  const { planId, task } = plan
  const results: Record<string, string> = {}
  let stepsCompleted = 0
  let stepsFailed = 0
  let totalTokens = 0

  _sendPlanToRenderer(event, planId, plan)

  for (let stageIdx = 0; stageIdx < plan.stages.length; stageIdx++) {
    if (signal.aborted) break
    const stage = plan.stages[stageIdx]

    // Filter out steps that were skipped because a dependency failed
    const activeSteps = stage.filter((s) => s.status === 'pending')
    if (activeSteps.length === 0) continue

    _sendToRenderer(event, planId, 'orchestrator:stage', {
      planId, stage: stageIdx + 1, totalStages: plan.stages.length,
      steps: activeSteps.map((s) => ({ id: s.id, type: s.type, task: s.task }))
    })

    // Spawn all steps in this stage concurrently
    const stepPromises = activeSteps.map(async (step) => {
      step.status = 'running'

      try {
        let result = ''

        if (step.type === 'research') {
          const searchResult = await startBackgroundSearch(step.task, {
            parentRunId: planId, signal
          })
          result = searchResult.summary
          totalTokens += searchResult.tokensIn + searchResult.tokensOut

        } else if (step.type === 'sub-agent' && step.agentRole) {
          const spec: SubAgentSpec = {
            role: step.agentRole as any,
            task: step.task,
            startUrl: step.startUrl,
          }
          const subRunId = `${planId}_${step.id}`
          step.subRunId = subRunId
          result = await spawnSubAgent(event, planId, spec, signal)

        } else if (step.type === 'main') {
          // Main agent step — placeholder result (caller handles the main loop)
          result = `[main agent: ${step.task}]`
        }

        step.status = 'completed'
        step.result = result
        results[step.id] = result
        stepsCompleted++

      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err)
        step.status = 'failed'
        step.result = errMsg
        stepsFailed++

        // Skip steps that depend on this failed step
        _skipDependents(plan.steps, step.id)

        _sendToRenderer(event, planId, 'orchestrator:step_failed', {
          planId, stepId: step.id, error: errMsg
        })
      }
    })

    await Promise.allSettled(stepPromises)
  }

  // Dismiss all sub-agents spawned during this plan
  await dismissAllSubAgents(event)

  const success = stepsFailed === 0
  const summary = success
    ? `Completed ${stepsCompleted} step(s) across ${plan.stages.length} stage(s).`
    : `Completed ${stepsCompleted} step(s), ${stepsFailed} failed. Results may be partial.`

  _sendToRenderer(event, planId, 'orchestrator:complete', {
    planId, success, summary, stepsCompleted, stepsFailed
  })

  return { planId, task, success, summary, stepsCompleted, stepsFailed, results, tokensUsed: totalTokens }
}

// ── Helpers ────────────────────────────────────────────────────────────────

function _defaultPlan(task: string): TaskPlan {
  return {
    requiresSubAgents: false,
    suggestedRoles: [],
    parallelizable: false,
    estimatedSteps: 1,
    researchNeeded: false,
    researchQueries: [],
    summary: 'Single-agent task (complexity analysis skipped — no API key)'
  }
}

function _computeStages(steps: ExecutionStep[]): ExecutionStep[][] {
  const stages: ExecutionStep[][] = []
  const remaining = [...steps]
  const completed = new Set<string>()

  while (remaining.length > 0) {
    const stage = remaining.filter((s) =>
      s.dependencies.every((dep) => completed.has(dep))
    )
    if (stage.length === 0) {
      // Circular or unresolvable dependencies — put everything left in one stage
      stages.push([...remaining])
      break
    }
    stages.push(stage)
    stage.forEach((s) => {
      completed.add(s.id)
      remaining.splice(remaining.indexOf(s), 1)
    })
  }

  return stages
}

function _skipDependents(steps: ExecutionStep[], failedId: string): void {
  for (const step of steps) {
    if (step.dependencies.includes(failedId) && step.status === 'pending') {
      step.status = 'skipped'
      // Recursively skip their dependents too
      _skipDependents(steps, step.id)
    }
  }
}

function _sendToRenderer(
  event: IpcMainInvokeEvent | null,
  runId: string,
  type: string,
  data: unknown
): void {
  const payload = { runId, type, data }
  try {
    if (event && !event.sender.isDestroyed()) {
      event.sender.send('agent:step', payload)
    } else {
      const wins = BrowserWindow.getAllWindows()
      if (wins.length > 0 && !wins[0].isDestroyed()) {
        wins[0].webContents.send('agent:step', payload)
      }
    }
  } catch { /* best-effort */ }
}

function _sendPlanToRenderer(
  event: IpcMainInvokeEvent | null,
  runId: string,
  plan: ExecutionPlan
): void {
  _sendToRenderer(event, runId, 'orchestrator:plan', {
    planId: plan.planId,
    task: plan.task,
    stages: plan.stages.length,
    steps: plan.steps.map((s) => ({
      id: s.id, type: s.type, role: s.agentRole, task: s.task, parallel: s.parallel
    }))
  })
}
