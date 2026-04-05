import type { RecordedStep, WorkflowRecording } from '../../electron/services/workflowSchema'

function uuid(): string {
  return crypto.randomUUID()
}

const REPLAYABLE_TOOLS = new Set([
  'click_element', 'fill_field', 'navigate', 'select_option',
  'hover_element', 'scroll', 'press_key', 'upload_file',
  'browser_run_js', 'perform_login',
])

interface RecordingSession {
  runId: string
  task: string
  targetUrl: string
  startedAt: number
  steps: RecordedStep[]
}

const activeSessions = new Map<string, RecordingSession>()

export function startRecording(runId: string, task: string, targetUrl: string): void {
  activeSessions.set(runId, { runId, task, targetUrl, startedAt: Date.now(), steps: [] })
}

export function recordStep(runId: string, type: string, data: unknown): void {
  const session = activeSessions.get(runId)
  if (!session) return

  const d = data as Record<string, unknown>
  const toolName = (d?.tool_name as string) || (d?.toolName as string) || type
  const toolInput = (d?.tool_input as Record<string, unknown>) || (d?.toolInput as Record<string, unknown>) || {}
  const result = String(d?.result ?? d?.output ?? '')
  const url = String(d?.url ?? '')
  const timingMs = Number(d?.timing_ms ?? d?.timingMs ?? 0)
  const frameContext = (d?.frame_context as string) || (d?.frameContext as string) || undefined
  const primarySelector = (d?.selector as string) || (d?.primary_selector as string) || undefined
  const replayable = REPLAYABLE_TOOLS.has(toolName)

  const step: RecordedStep = {
    id: uuid(),
    stepNumber: session.steps.length + 1,
    toolName,
    toolInput,
    primarySelector,
    selectorFallbacks: [],
    timingMs,
    result,
    url,
    frameContext,
    replayable,
  }

  session.steps.push(step)
}

export function stopAndGetRecording(runId: string): (RecordingSession & { toWorkflowRecording: () => WorkflowRecording }) | null {
  const session = activeSessions.get(runId)
  if (!session) return null
  activeSessions.delete(runId)

  const toWorkflowRecording = (): WorkflowRecording => {
    const now = new Date().toISOString()
    const replayableCount = session.steps.filter(s => s.replayable).length
    const name = session.task.length > 60 ? session.task.slice(0, 57) + '...' : session.task
    return {
      id: uuid(),
      name,
      description: `Auto-recorded from run ${runId}`,
      tags: [],
      triggerPattern: session.task,
      triggerUrl: session.targetUrl,
      steps: session.steps,
      runCount: 0,
      successCount: 0,
      avgLatencyMs: Date.now() - session.startedAt,
      createdAt: now,
      updatedAt: now,
      confidence: 0,
    }
  }

  return { ...session, toWorkflowRecording }
}

export function discardRecording(runId: string): void {
  activeSessions.delete(runId)
}

export function getActiveRunId(): string | null {
  const keys = [...activeSessions.keys()]
  return keys.length > 0 ? keys[keys.length - 1] : null
}
