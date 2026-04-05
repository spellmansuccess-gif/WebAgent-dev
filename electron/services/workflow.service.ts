import { ipcMain } from 'electron'
import { randomUUID } from 'crypto'
import { eq, asc } from 'drizzle-orm'
import { getDatabase } from './database.service'
import { getDrizzleDb } from '../db/client'
import { agentConfigs, todoTasks, workflowRuns, workflowStepRuns, workflowSteps, agentRuns } from '../db/schema'
import { runBrowserTask } from './browser.service'

function now(): string {
  return new Date().toISOString()
}

const activeRuns = new Map<string, AbortController>()

// ── Template rendering ─────────────────────────────────────────

function renderTemplate(t: string, vars: Record<string, unknown>): string {
  return t.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    const val = vars[k] ?? ''
    return typeof val === 'object' ? JSON.stringify(val) : String(val)
  })
}

function renderConfig(config: Record<string, unknown>, vars: Record<string, unknown>): Record<string, unknown> {
  const serialized = JSON.stringify(config)
  const rendered = renderTemplate(serialized, vars)
  return JSON.parse(rendered)
}

// ── Agent completion bridge ────────────────────────────────────

function waitForAgentCompletion(agentRunId: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const MAX_WAIT_MS = 10 * 60 * 1000 // 10 minutes
    const timeoutId = setTimeout(() => {
      ipcMain.off('_internal:agentComplete', handler)
      reject(new Error(`Agent run ${agentRunId} did not complete within 10 minutes`))
    }, MAX_WAIT_MS)

    const handler = (_: unknown, d: { runId: string }) => {
      if (d.runId !== agentRunId) return
      clearTimeout(timeoutId)
      ipcMain.off('_internal:agentComplete', handler)
      resolve()
    }
    ipcMain.on('_internal:agentComplete', handler)
    signal.addEventListener('abort', () => {
      clearTimeout(timeoutId)
      ipcMain.off('_internal:agentComplete', handler)
      reject(new Error('Cancelled'))
    }, { once: true })
  })
}

// ── Poll helper ────────────────────────────────────────────────

function pollUntilDone(
  check: () => boolean,
  intervalMs: number,
  timeoutMs: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const tick = setInterval(() => {
      if (check()) {
        clearInterval(tick)
        resolve()
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(tick)
        reject(new Error('Poll timeout'))
      }
    }, intervalMs)
  })
}

// ── Step executors ─────────────────────────────────────────────

async function executeAgentStep(
  event: Electron.IpcMainInvokeEvent,
  config: Record<string, unknown>,
  _variables: Record<string, unknown>,
  signal: AbortSignal
): Promise<Record<string, unknown>> {
  const agentId = config.agent_id as string
  const prompt = config.prompt as string
  const outputVar = (config.output_var as string) || 'agent_output'

  const db = await getDatabase()
  const orm = getDrizzleDb(db)

  const agentRow = orm.select().from(agentConfigs).where(eq(agentConfigs.id, agentId)).get()
  if (!agentRow) throw new Error(`Agent not found: ${agentId}`)

  const agentRunId = randomUUID()
  runBrowserTask(
    event,
    agentId,
    agentRow.name,
    agentRow.system_prompt ?? '',
    prompt,
    agentRunId,
    'chromium',
    null,
    undefined,
    signal
  ).catch(console.error)

  await waitForAgentCompletion(agentRunId, signal)

  const runRow = orm.select({ output: agentRuns.output }).from(agentRuns).where(eq(agentRuns.id, agentRunId)).get()
  return { [outputVar]: runRow?.output ?? '' }
}

async function executeTaskStep(
  config: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const taskId = randomUUID()
  const ts = now()
  const db = await getDatabase()
  const orm = getDrizzleDb(db)
  orm.insert(todoTasks).values({
    id: taskId, title: config.title as string, description: config.description as string ?? '',
    completed: 0, priority: config.priority as string ?? 'medium',
    due_date: '', project_id: '', created_at: ts, updated_at: ts,
  }).run()
  if (config.wait_for_completion) {
    await pollUntilDone(
      () => {
        const row = orm.select({ completed: todoTasks.completed }).from(todoTasks).where(eq(todoTasks.id, taskId)).get()
        return (row?.completed ?? 0) === 1
      },
      2000,
      30 * 60 * 1000
    )
  }
  return { task_id: taskId }
}

function executeConditionStep(
  config: Record<string, unknown>,
  variables: Record<string, unknown>
): Record<string, unknown> {
  const expr = renderTemplate(config.expression as string, variables)
  let result: boolean
  try {
    result = new Function(...Object.keys(variables), `return !!(${expr})`)(...Object.values(variables))
  } catch (e) {
    console.warn('[workflow:condition] Expression eval failed:', e)
    result = false
  }
  return { condition_result: result }
}

async function executeDelayStep(
  config: Record<string, unknown>,
  signal: AbortSignal
): Promise<Record<string, unknown>> {
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, config.duration_ms as number)
    signal.addEventListener('abort', () => {
      clearTimeout(t)
      reject(new Error('Cancelled'))
    }, { once: true })
  })
  return {}
}

function executeNotifyStep(
  event: Electron.IpcMainInvokeEvent,
  config: Record<string, unknown>,
  variables: Record<string, unknown>
): Record<string, unknown> {
  const message = renderTemplate(config.message as string, variables)
  if (!event.sender.isDestroyed()) event.sender.send('workflow:notify', { message })
  return {}
}

function executeTransformStep(
  config: Record<string, unknown>,
  variables: Record<string, unknown>
): Record<string, unknown> {
  const outputVar = (config.output_var as string) || 'transform_output'
  let result: unknown
  try {
    result = new Function(...Object.keys(variables), `return (${config.expression})`)(...Object.values(variables))
  } catch (e) {
    console.warn('[workflow:transform] Expression eval failed:', e)
    result = null
  }
  return { [outputVar]: result }
}

async function executeStep(
  event: Electron.IpcMainInvokeEvent,
  type: string,
  config: Record<string, unknown>,
  variables: Record<string, unknown>,
  signal: AbortSignal
): Promise<Record<string, unknown>> {
  switch (type) {
    case 'agent':     return executeAgentStep(event, config, variables, signal)
    case 'task':      return executeTaskStep(config)
    case 'condition': return executeConditionStep(config, variables)
    case 'delay':     return executeDelayStep(config, signal)
    case 'notify':    return executeNotifyStep(event, config, variables)
    case 'transform': return executeTransformStep(config, variables)
    default:          throw new Error(`Unknown step type: ${type}`)
  }
}

// ── Main execution loop ────────────────────────────────────────

async function executeWorkflowAsync(
  event: Electron.IpcMainInvokeEvent,
  runId: string,
  workflowId: string,
  inputs: Record<string, unknown>,
  signal: AbortSignal
): Promise<void> {
  const send = (channel: string, ...args: unknown[]) => {
    if (!event.sender.isDestroyed()) event.sender.send(channel, ...args)
  }

  const db = await getDatabase()
  const orm = getDrizzleDb(db)

  orm.insert(workflowRuns).values({
    id: runId, workflow_id: workflowId, status: 'running',
    inputs: JSON.stringify(inputs), variables: JSON.stringify(inputs),
    error: '', started_at: now(), completed_at: '',
  }).run()

  const steps = orm.select().from(workflowSteps)
    .where(eq(workflowSteps.workflow_id, workflowId))
    .orderBy(asc(workflowSteps.step_order))
    .all()

  let variables: Record<string, unknown> = { ...inputs }

  for (const step of steps) {
    if (signal.aborted) {
      orm.update(workflowRuns).set({ status: 'cancelled', error: 'Cancelled by user', completed_at: now() }).where(eq(workflowRuns.id, runId)).run()
      send('workflow:runFailed', { runId, error: 'Cancelled by user' })
      activeRuns.delete(runId)
      return
    }

    const stepId = step.id
    const stepOrder = step.step_order
    const stepRunId = randomUUID()

    let config: Record<string, unknown> = {}
    try {
      const rawConfig = JSON.parse(step.config)
      config = renderConfig(rawConfig, variables)
    } catch (err) {
      const parseMsg = err instanceof Error ? err.message : String(err)
      console.error(`[workflow] step ${stepId} config parse failed:`, parseMsg)
      orm.insert(workflowStepRuns).values({
        id: stepRunId, run_id: runId, step_id: stepId, step_order: stepOrder,
        status: 'failed', output: '{}', error: `Config parse error: ${parseMsg}`,
        started_at: now(), completed_at: now(),
      }).run()
      send('workflow:stepFailed', { runId, stepId, error: `Config parse error: ${parseMsg}` })
      continue
    }

    orm.insert(workflowStepRuns).values({
      id: stepRunId, run_id: runId, step_id: stepId, step_order: stepOrder,
      status: 'running', output: '{}', error: '', started_at: now(), completed_at: '',
    }).run()
    send('workflow:stepStarted', { runId, stepId, stepOrder })

    try {
      const output = await executeStep(event, step.type, config, variables, signal)
      variables = { ...variables, ...output }

      orm.update(workflowRuns).set({ variables: JSON.stringify(variables) }).where(eq(workflowRuns.id, runId)).run()
      orm.update(workflowStepRuns).set({ status: 'completed', output: JSON.stringify(output), completed_at: now() }).where(eq(workflowStepRuns.id, stepRunId)).run()
      send('workflow:stepCompleted', { runId, stepId, output })
    } catch (err) {
      const errMsg = (err as Error).message
      orm.update(workflowStepRuns).set({ status: 'failed', error: errMsg, completed_at: now() }).where(eq(workflowStepRuns.id, stepRunId)).run()
      send('workflow:stepFailed', { runId, stepId, error: errMsg })

      const onFailure = step.on_failure
      if (onFailure === 'stop') {
        orm.update(workflowRuns).set({ status: 'failed', error: errMsg, completed_at: now() }).where(eq(workflowRuns.id, runId)).run()
        send('workflow:runFailed', { runId, error: errMsg })
        activeRuns.delete(runId)
        return
      } else if (onFailure === 'retry') {
        try {
          const output = await executeStep(event, step.type, config, variables, signal)
          variables = { ...variables, ...output }
          orm.update(workflowRuns).set({ variables: JSON.stringify(variables) }).where(eq(workflowRuns.id, runId)).run()
          orm.update(workflowStepRuns).set({ status: 'completed', output: JSON.stringify(output), completed_at: now() }).where(eq(workflowStepRuns.id, stepRunId)).run()
          send('workflow:stepCompleted', { runId, stepId, output })
        } catch (retryErr) {
          const retryErrMsg = (retryErr as Error).message
          orm.update(workflowStepRuns).set({ status: 'failed', error: retryErrMsg, completed_at: now() }).where(eq(workflowStepRuns.id, stepRunId)).run()
          orm.update(workflowRuns).set({ status: 'failed', error: retryErrMsg, completed_at: now() }).where(eq(workflowRuns.id, runId)).run()
          send('workflow:runFailed', { runId, error: retryErrMsg })
          activeRuns.delete(runId)
          return
        }
      }
      // 'skip': fall through to next step
    }
  }

  orm.update(workflowRuns).set({ status: 'completed', completed_at: now() }).where(eq(workflowRuns.id, runId)).run()
  send('workflow:runCompleted', { runId })
  activeRuns.delete(runId)
}

// ── Public API ─────────────────────────────────────────────────

export function runWorkflow(
  event: Electron.IpcMainInvokeEvent,
  workflowId: string,
  inputs: Record<string, unknown>
): string {
  const runId = randomUUID()
  const controller = new AbortController()
  activeRuns.set(runId, controller)
  executeWorkflowAsync(event, runId, workflowId, inputs, controller.signal).catch(console.error)
  return runId
}

export function cancelWorkflowRun(runId: string): void {
  activeRuns.get(runId)?.abort()
  activeRuns.delete(runId)
}
