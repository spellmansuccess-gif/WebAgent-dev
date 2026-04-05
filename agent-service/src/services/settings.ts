/**
 * Settings service for the agent service process.
 * Reads/writes the same settings.json that Electron writes.
 * Path is passed via WEBAGENT_SETTINGS_PATH env var (set by ServiceManager).
 */
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'

interface AppSettings {
  anthropicApiKey?: string
  maxSteps?: number
  stepTimeoutSeconds?: number
  defaultStartUrl?: string
  defaultSystemPrompt?: string
  browserType?: 'chromium' | 'chrome' | 'firefox' | 'chrome-cdp'
  lastTaskContext?: unknown
  learnedLessons?: string[]
  enableWorkflowLearning?: boolean
}

interface AgentAdvancedSettings {
  cdpPort: number
  cdpRetryAttempts: number
  cdpHealthIntervalMs: number
  twoFATimeoutMs: number
  twoFAPostLoginMs: number
  maxActionsPerRun: number
  blockedDomains: string[]
  allowJsExecution: boolean
}

const AGENT_SETTINGS_DEFAULTS: AgentAdvancedSettings = {
  cdpPort: 9222,
  cdpRetryAttempts: 3,
  cdpHealthIntervalMs: 30000,
  twoFATimeoutMs: 120000,
  twoFAPostLoginMs: 30000,
  maxActionsPerRun: 200,
  blockedDomains: [],
  allowJsExecution: true,
}

// ── App settings ──────────────────────────────────────────────────────────────

let _settingsPath = ''
let _settingsCache: AppSettings | null = null

function getSettingsPath(): string {
  if (!_settingsPath) {
    _settingsPath = process.env.WEBAGENT_SETTINGS_PATH ?? ''
  }
  return _settingsPath
}

export function getSettings(): AppSettings {
  if (_settingsCache) return _settingsCache
  const p = getSettingsPath()
  if (!p || !fs.existsSync(p)) return (_settingsCache = {})
  try {
    return (_settingsCache = JSON.parse(fs.readFileSync(p, 'utf-8')))
  } catch {
    return (_settingsCache = {})
  }
}

export function saveSettings(updates: Partial<AppSettings>): void {
  _settingsCache = { ...getSettings(), ...updates }
  const p = getSettingsPath()
  if (!p) return
  try {
    fs.writeFileSync(p, JSON.stringify(_settingsCache, null, 2), 'utf-8')
  } catch (err) {
    console.error('[settings] Failed to save:', err)
  }
}

// ── Agent advanced settings ───────────────────────────────────────────────────

const AGENT_SETTINGS_PATH = path.join(os.homedir(), 'WebAgent', 'settings', 'agentSettings.json')
let _agentCache: AgentAdvancedSettings | null = null

export function getAgentSettings(): AgentAdvancedSettings {
  if (_agentCache) return _agentCache
  try {
    if (fs.existsSync(AGENT_SETTINGS_PATH)) {
      const raw = fs.readFileSync(AGENT_SETTINGS_PATH, 'utf-8')
      _agentCache = { ...AGENT_SETTINGS_DEFAULTS, ...JSON.parse(raw) }
    } else {
      _agentCache = { ...AGENT_SETTINGS_DEFAULTS }
    }
  } catch {
    _agentCache = { ...AGENT_SETTINGS_DEFAULTS }
  }
  return _agentCache!
}

export function saveAgentSettings(partial: Partial<AgentAdvancedSettings>): void {
  _agentCache = { ...getAgentSettings(), ...partial }
  try {
    const dir = path.dirname(AGENT_SETTINGS_PATH)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(AGENT_SETTINGS_PATH, JSON.stringify(_agentCache, null, 2), 'utf-8')
  } catch (err) {
    console.error('[agentSettings] Failed to save:', err)
  }
}
