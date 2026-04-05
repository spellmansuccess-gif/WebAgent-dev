import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'

export interface AgentAdvancedSettings {
  cdpPort: number
  cdpRetryAttempts: number
  cdpHealthIntervalMs: number
  twoFATimeoutMs: number
  twoFAPostLoginMs: number
}

const DEFAULTS: AgentAdvancedSettings = {
  cdpPort: 9222,
  cdpRetryAttempts: 3,
  cdpHealthIntervalMs: 30000,
  twoFATimeoutMs: 120000,
  twoFAPostLoginMs: 30000,
}

const SETTINGS_PATH = path.join(os.homedir(), 'WebAgent', 'settings', 'agentSettings.json')

let _cache: AgentAdvancedSettings | null = null

export function getAgentSettings(): AgentAdvancedSettings {
  if (_cache) return _cache
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const raw = fs.readFileSync(SETTINGS_PATH, 'utf-8')
      _cache = { ...DEFAULTS, ...JSON.parse(raw) }
    } else {
      _cache = { ...DEFAULTS }
    }
  } catch {
    _cache = { ...DEFAULTS }
  }
  return _cache
}

export function saveAgentSettings(partial: Partial<AgentAdvancedSettings>): void {
  const current = getAgentSettings()
  _cache = { ...current, ...partial }
  try {
    const dir = path.dirname(SETTINGS_PATH)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(_cache, null, 2), 'utf-8')
  } catch (err) {
    console.error('[agentSettings] Failed to save:', err)
  }
}
