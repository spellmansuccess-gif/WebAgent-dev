import { app } from 'electron'
import { join } from 'path'
import { readFileSync, writeFileSync, existsSync } from 'fs'

interface LastTaskContext {
  task: string
  url: string
  summary: string
  completedAt: string
}

interface AppSettings {
  anthropicApiKey?: string
  maxSteps?: number
  stepTimeoutSeconds?: number
  defaultStartUrl?: string
  defaultSystemPrompt?: string
  browserType?: 'chromium' | 'chrome' | 'firefox' | 'chrome-cdp'
  lastTaskContext?: LastTaskContext | null
  learnedLessons?: string[]
  /** Whether to run workflow synthesis after each completed task (default false — saves ~1000 tokens/task). */
  enableWorkflowLearning?: boolean
}

let settingsPath = ''
let cache: AppSettings | null = null

function getPath(): string {
  if (!settingsPath) settingsPath = join(app.getPath('userData'), 'settings.json')
  return settingsPath
}

export function getSettings(): AppSettings {
  if (cache) return cache
  const p = getPath()
  if (!existsSync(p)) return (cache = {})
  try { return (cache = JSON.parse(readFileSync(p, 'utf-8'))) }
  catch (err) { console.warn('[settings] Failed to parse settings.json:', err); return (cache = {}) }
}

export function saveSettings(updates: Partial<AppSettings>): void {
  cache = { ...getSettings(), ...updates }
  try {
    writeFileSync(getPath(), JSON.stringify(cache, null, 2), 'utf-8')
  } catch (err) {
    console.error('[settings] Failed to save:', err)
  }
}
