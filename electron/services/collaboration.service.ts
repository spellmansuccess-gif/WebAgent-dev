import Anthropic from '@anthropic-ai/sdk'
import type { IpcMainInvokeEvent } from 'electron'
import { exec } from 'child_process'
import { promisify } from 'util'
import { readFile, unlink } from 'fs/promises'
import { randomUUID } from 'crypto'
import { getSettings } from './settings.service'

const execAsync = promisify(exec)

// ── Shared session memory ──────────────────────────────────────
const sharedMemory = new Map<string, string>()
export const getSharedMemory = () => Object.fromEntries(sharedMemory)
export const setSharedMemory = (key: string, value: string) =>
  sharedMemory.set(key, value.slice(0, 2000))
export const clearSharedMemory = () => sharedMemory.clear()

// ── Screenshot (shared utility) ────────────────────────────────
export async function takeScreenshot(): Promise<string> {
  const tmp = `/tmp/wa-collab-${Date.now()}.png`
  try {
    await execAsync(`screencapture -x -t png "${tmp}"`, { timeout: 8000 })
    await execAsync(`sips -Z 1568 "${tmp}"`, { timeout: 5000 }).catch(() => {})
    const buf = await readFile(tmp)
    if (buf.length < 1000) throw new Error('screencapture produced empty output')
    // Enforce 5MB base64 limit for Claude API image uploads
    const b64 = buf.toString('base64')
    if (b64.length > 5 * 1024 * 1024) throw new Error('Screenshot exceeds 5MB API limit after encoding')
    return b64
  } finally {
    unlink(tmp).catch(() => {})
  }
}

// ── Ask General Agent (text-only Claude call) ──────────────────
export async function askGeneralAgent(
  question: string,
  signal: AbortSignal
): Promise<string> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) return 'Error: API key not configured'
  if (signal.aborted) return 'Error: Task cancelled'
  try {
    const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 90000 })
    const resp = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 4096,
      system: 'You are WebAgent General Agent — a helpful AI being consulted mid-task by a macOS desktop automation agent. Answer concisely. You are part of WebAgent, a multi-agent system with Browser, Desktop, CodeGuard, Pulse, and Sparkles agents.',
      messages: [{ role: 'user', content: question }],
    }, { signal })
    return resp.content.find(b => b.type === 'text')?.text ?? '(no response)'
  } catch (err: unknown) {
    if (signal.aborted || (err instanceof Error && err.message.includes('aborted'))) {
      return 'Error: Task cancelled'
    }
    return `Error: ${err instanceof Error ? err.message : String(err)}`
  }
}

// ── Run Browser Subtask ────────────────────────────────────────
// Delegates a web task to the Browser Agent (Playwright) and emits all
// agent:step / agent:planUpdate events under parentRunId.
export async function runBrowserSubtask(
  event: IpcMainInvokeEvent,
  parentRunId: string,
  task: string,
  signal: AbortSignal,
  startUrl?: string
): Promise<string> {
  const { runBrowserTask } = await import('./browser.service')
  const subRunId = `sub_browser_${randomUUID()}`
  let finalResult = 'Browser subtask completed'
  // Ensure container/tool-use IDs are propagated by isolating each subtask run

  const fullTask = startUrl
    ? `You are taking over from a Desktop Agent. Navigate to ${startUrl} and then: ${task}`
    : task

  if (signal.aborted) {
    return 'Browser subtask cancelled before start'
  }

  event.sender.send('collaboration:subtaskStarted', { task: fullTask })

  await runBrowserTask(
    event, 'collaboration', 'Browser Subtask', '', fullTask, subRunId,
    null, null, parentRunId, signal
  )
    .then((result: string | undefined) => { if (result) finalResult = result })
    .catch((err: Error) => { finalResult = `Browser subtask error: ${err.message}` })

  event.sender.send('collaboration:subtaskComplete', {})
  return finalResult
}

// ── Ask CodeGuard Agent ────────────────────────────────────────
export async function askCodeGuard(
  question: string,
  signal: AbortSignal
): Promise<string> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) return 'Error: API key not configured'
  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 90000 })
  const resp = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 2048,
    system: 'You are CodeGuard, an expert code-review AI. You are being consulted mid-task by an automation agent. Answer code-quality questions concisely and practically.',
    messages: [{ role: 'user', content: question }]
  }, { signal })
  return resp.content.find(b => b.type === 'text')?.text ?? '(no response)'
}

// ── Run Desktop Subtask ────────────────────────────────────────
export async function runDesktopSubtask(
  event: IpcMainInvokeEvent,
  parentRunId: string,
  task: string,
  signal: AbortSignal
): Promise<string> {
  const { runDesktopTask } = await import('./desktop.service')
  const subRunId = `sub_desktop_${randomUUID()}`
  let finalResult = 'Desktop subtask completed'

  event.sender.send('collaboration:subtaskStarted', { task })

  await runDesktopTask(event, 'collaboration', 'Desktop Subtask', '', task, subRunId, parentRunId, signal)
    .then(() => {})
    .catch((err: Error) => { finalResult = `Desktop subtask error: ${err.message}` })

  event.sender.send('collaboration:subtaskComplete', {})
  return finalResult
}
