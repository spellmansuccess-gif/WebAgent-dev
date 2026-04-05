import { randomUUID } from 'node:crypto'
import type { WorkflowRecording, RecordedStep } from './workflowSchema'

// ── Types ─────────────────────────────────────────────────────────────────────

interface RecordingSession {
  sessionId: string
  task: string
  startUrl: string
  startedAt: number
  steps: RecordedStep[]
}

// ── State ─────────────────────────────────────────────────────────────────────

const _sessions = new Map<string, RecordingSession>()

// ── Public API ────────────────────────────────────────────────────────────────

export function startSession(task: string, startUrl: string): string {
  const sessionId = randomUUID()
  _sessions.set(sessionId, { sessionId, task, startUrl, startedAt: Date.now(), steps: [] })
  return sessionId
}

export function stopSession(sessionId: string): WorkflowRecording | null {
  const session = _sessions.get(sessionId)
  if (!session) return null

  const now = new Date().toISOString()
  const steps = session.steps.map((s, i) => ({ ...s, stepNumber: i + 1 }))
  const replayableCount = steps.filter(s => s.replayable).length

  const recording: WorkflowRecording = {
    id: randomUUID(),
    name: session.task
      ? `Recording: ${session.task.slice(0, 50)}`
      : `Recording ${new Date().toLocaleDateString()}`,
    description: 'Manually recorded workflow',
    tags: ['manual-recording'],
    triggerPattern: session.task,
    triggerUrl: session.startUrl,
    steps,
    runCount: 0,
    successCount: 0,
    avgLatencyMs: 0,
    confidence: 1.0,
    createdAt: now,
    updatedAt: now,
  }

  _sessions.delete(sessionId)
  return recording
}

export function discardSession(sessionId: string): void {
  _sessions.delete(sessionId)
}

export function getSessionSteps(sessionId: string): RecordedStep[] {
  return _sessions.get(sessionId)?.steps ?? []
}

export function updateSessionSteps(sessionId: string, steps: RecordedStep[]): void {
  const session = _sessions.get(sessionId)
  if (session) session.steps = steps
}

export function addStepToSession(sessionId: string, step: RecordedStep): void {
  const session = _sessions.get(sessionId)
  if (session) {
    step.stepNumber = session.steps.length + 1
    session.steps.push(step)
  }
}
