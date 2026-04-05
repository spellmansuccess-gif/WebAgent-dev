import React, { useEffect, useRef, useState } from 'react'
import {
  Key, Eye, EyeOff, CheckCircle, XCircle,
  Globe, Bot, Database, Info, Loader, ShieldCheck, Plus, Trash2, Pencil, Link, Clock
} from 'lucide-react'
import type { AppSettings, SiteCredential, AgentAdvancedSettings } from '../../types/global'
import { cn } from '../../lib/utils'

const DEFAULT_SYSTEM_PROMPT = `You are a precise web automation agent. Your goal is to complete the user's task by controlling a browser.

Always:
- Take a screenshot after navigation to confirm the page loaded
- Use specific selectors or visible text to find elements
- Handle popups and cookie banners before proceeding
- Report progress at each meaningful step`

function SectionCard({ icon: Icon, title, children }: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="rounded-lg border border-border-default bg-bg-secondary overflow-hidden">
      <div className="flex items-center gap-2.5 px-4 py-3 border-b border-border-default">
        <Icon className="w-4 h-4 text-accent-cyan flex-shrink-0" />
        <span className="text-sm font-semibold text-text-primary">{title}</span>
      </div>
      <div className="p-4 space-y-4">
        {children}
      </div>
    </div>
  )
}

function FieldRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="space-y-1.5">
      <div>
        <label className="text-xs font-medium text-text-secondary">{label}</label>
        {hint && <p className="text-xxs text-text-tertiary mt-0.5">{hint}</p>}
      </div>
      {children}
    </div>
  )
}

export function SettingsPage(): React.JSX.Element {
  const [settings, setSettings] = useState<AppSettings>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  // API key
  const [apiKey, setApiKey] = useState('')
  const [showApiKey, setShowApiKey] = useState(false)
  const [apiKeyStatus, setApiKeyStatus] = useState<'idle' | 'testing' | 'ok' | 'error'>('idle')
  const [apiKeyError, setApiKeyError] = useState('')

  // Browser automation
  const [maxSteps, setMaxSteps] = useState(50)
  const [stepTimeout, setStepTimeout] = useState(30)
  const [defaultStartUrl, setDefaultStartUrl] = useState('')

  // Agent defaults
  const [defaultSystemPrompt, setDefaultSystemPrompt] = useState(DEFAULT_SYSTEM_PROMPT)

  // Data management
  const [clearingHistory, setClearingHistory] = useState(false)
  const [historyCleared, setHistoryCleared] = useState(false)

  // Agent advanced settings (CDP + 2FA)
  const [agentSettings, setAgentSettings] = useState<AgentAdvancedSettings>({
    cdpPort: 9222,
    cdpRetryAttempts: 3,
    cdpHealthIntervalMs: 30000,
    twoFATimeoutMs: 120000,
    twoFAPostLoginMs: 30000,
  })
  const agentSettingsDebounce = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Credentials vault
  const [credentials, setCredentials] = useState<SiteCredential[]>([])
  const [showAddCred, setShowAddCred] = useState(false)
  const [editingCredId, setEditingCredId] = useState<string | null>(null)
  const [credForm, setCredForm] = useState({ site_name: '', site_url: '', username: '', password: '', notes: '' })
  const [showCredPassword, setShowCredPassword] = useState(false)
  const [credRevealIds, setCredRevealIds] = useState<Set<string>>(new Set())

  useEffect(() => {
    Promise.all([window.api.getSettings(), window.api.getCredentials(), window.api.getAgentSettings()]).then(([s, creds, as_]) => {
      setSettings(s)
      if (s.anthropicApiKey) setApiKey(s.anthropicApiKey)
      if (s.maxSteps !== undefined) setMaxSteps(s.maxSteps)
      if (s.stepTimeoutSeconds !== undefined) setStepTimeout(s.stepTimeoutSeconds)
      if (s.defaultStartUrl) setDefaultStartUrl(s.defaultStartUrl)
      if (s.defaultSystemPrompt) setDefaultSystemPrompt(s.defaultSystemPrompt)
      setCredentials(creds as SiteCredential[])
      setAgentSettings(as_ as AgentAdvancedSettings)
      setLoading(false)
    }).catch(err => {
      console.error('[SettingsPage] load error:', err)
      setLoading(false)
    })
  }, [])

  async function handleSaveCredential() {
    if (!credForm.site_name.trim() || !credForm.username.trim()) return
    try {
      if (editingCredId) {
        await window.api.updateCredential(editingCredId, credForm)
        setCredentials(prev => prev.map(c => c.id === editingCredId ? { ...c, ...credForm } : c))
      } else {
        const id = await window.api.createCredential(credForm) as string
        setCredentials(prev => [...prev, { id, ...credForm, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }])
      }
      setShowAddCred(false)
      setEditingCredId(null)
      setCredForm({ site_name: '', site_url: '', username: '', password: '', notes: '' })
    } catch (err) {
      console.error('[SettingsPage] handleSaveCredential failed:', err)
    }
  }

  async function handleDeleteCredential(id: string) {
    try {
      await window.api.deleteCredential(id)
      setCredentials(prev => prev.filter(c => c.id !== id))
    } catch (err) {
      console.error('[SettingsPage] handleDeleteCredential failed:', err)
    }
  }

  function handleEditCredential(cred: SiteCredential) {
    setCredForm({ site_name: cred.site_name, site_url: cred.site_url, username: cred.username, password: cred.password, notes: cred.notes })
    setEditingCredId(cred.id)
    setShowAddCred(true)
  }

  function toggleReveal(id: string) {
    setCredRevealIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function saveField(updates: Partial<AppSettings>) {
    setSaving(true)
    try {
      await window.api.saveSettings(updates)
      setSettings(prev => ({ ...prev, ...updates }))
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveApiKey() {
    if (!apiKey.trim()) return
    await saveField({ anthropicApiKey: apiKey.trim() })
    setApiKeyStatus('idle')
  }

  async function handleTestConnection() {
    if (!apiKey.trim()) return
    setApiKeyStatus('testing')
    setApiKeyError('')
    try {
      // Save the key first, then verify by checking the stored value
      await window.api.saveSettings({ anthropicApiKey: apiKey.trim() })
      const s = await window.api.getSettings()
      if (s.anthropicApiKey) {
        setApiKeyStatus('ok')
      } else {
        setApiKeyStatus('error')
        setApiKeyError('Key could not be saved.')
      }
    } catch (e) {
      setApiKeyStatus('error')
      setApiKeyError('Failed to save key.')
    }
  }

  async function handleSaveBrowserSettings() {
    await saveField({ maxSteps, stepTimeoutSeconds: stepTimeout, defaultStartUrl: defaultStartUrl || undefined })
  }

  async function handleSaveSystemPrompt() {
    await saveField({ defaultSystemPrompt })
  }

  async function handleClearHistory() {
    setClearingHistory(true)
    try {
      await window.api.clearAllRuns()
      setHistoryCleared(true)
      setTimeout(() => setHistoryCleared(false), 3000)
    } finally {
      setClearingHistory(false)
    }
  }

  function handleAgentSettingChange(patch: Partial<AgentAdvancedSettings>) {
    const next = { ...agentSettings, ...patch }
    setAgentSettings(next)
    if (agentSettingsDebounce.current) clearTimeout(agentSettingsDebounce.current)
    agentSettingsDebounce.current = setTimeout(() => {
      window.api.saveAgentSettings(next).catch(err => console.error('[SettingsPage] saveAgentSettings failed:', err))
    }, 500)
  }

  function handleExportSettings() {
    const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'webagent-settings.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader className="w-5 h-5 text-accent-cyan animate-spin" />
      </div>
    )
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-2xl mx-auto p-6 space-y-5">
        {/* Page header */}
        <div className="mb-6">
          <h1 className="text-lg font-semibold text-text-primary">Settings</h1>
          <p className="text-xs text-text-tertiary mt-0.5">Configure API access, browser behavior, and agent defaults</p>
        </div>

        {/* 1. API Configuration */}
        <SectionCard icon={Key} title="API Configuration">
          <FieldRow
            label="Anthropic API Key"
            hint="Required to run the web automation agent"
          >
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type={showApiKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => { setApiKey(e.target.value); setApiKeyStatus('idle') }}
                  placeholder="sk-ant-api03-..."
                  className="w-full bg-bg-tertiary border border-border-default rounded-md px-3 py-2 pr-9 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan focus:ring-1 focus:ring-amber-500/30 transition-colors font-mono"
                />
                <button
                  onClick={() => setShowApiKey(v => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-text-tertiary hover:text-text-secondary transition-colors no-drag-region"
                >
                  {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <button
                onClick={handleSaveApiKey}
                disabled={!apiKey.trim() || saving}
                className="px-3 py-2 rounded-md bg-accent-cyan text-bg-primary text-sm font-semibold hover:bg-amber-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors no-drag-region flex-shrink-0"
              >
                Save
              </button>
              <button
                onClick={handleTestConnection}
                disabled={!apiKey.trim() || apiKeyStatus === 'testing'}
                className="px-3 py-2 rounded-md border border-border-default text-sm font-medium text-text-secondary hover:text-text-primary hover:border-text-tertiary disabled:opacity-40 disabled:cursor-not-allowed transition-colors no-drag-region flex-shrink-0"
              >
                {apiKeyStatus === 'testing' ? (
                  <Loader className="w-4 h-4 animate-spin" />
                ) : (
                  'Test'
                )}
              </button>
            </div>

            {/* Status line */}
            <div className="flex items-center gap-2 mt-1.5">
              {apiKeyStatus === 'ok' && (
                <>
                  <CheckCircle className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-xxs text-emerald-400">Key saved successfully</span>
                </>
              )}
              {apiKeyStatus === 'error' && (
                <>
                  <XCircle className="w-3.5 h-3.5 text-red-400" />
                  <span className="text-xxs text-red-400">{apiKeyError}</span>
                </>
              )}
              {settings.anthropicApiKey && apiKeyStatus === 'idle' && (
                <>
                  <CheckCircle className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-xxs text-emerald-400">API key is set</span>
                </>
              )}
              {!settings.anthropicApiKey && apiKeyStatus === 'idle' && (
                <>
                  <XCircle className="w-3.5 h-3.5 text-text-tertiary" />
                  <span className="text-xxs text-text-tertiary">No API key saved</span>
                </>
              )}
            </div>
          </FieldRow>
        </SectionCard>

        {/* 2. Browser Automation */}
        <SectionCard icon={Globe} title="Browser Automation">
          <div className="grid grid-cols-2 gap-4">
            <FieldRow label="Max Steps" hint="Maximum actions per task run">
              <input
                type="number"
                value={maxSteps}
                onChange={(e) => setMaxSteps(Math.max(1, parseInt(e.target.value) || 50))}
                min={1}
                max={500}
                className="w-full bg-bg-tertiary border border-border-default rounded-md px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent-cyan focus:ring-1 focus:ring-amber-500/30 transition-colors"
              />
            </FieldRow>
            <FieldRow label="Step Timeout (seconds)" hint="Time limit per action">
              <input
                type="number"
                value={stepTimeout}
                onChange={(e) => setStepTimeout(Math.max(5, parseInt(e.target.value) || 30))}
                min={5}
                max={300}
                className="w-full bg-bg-tertiary border border-border-default rounded-md px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent-cyan focus:ring-1 focus:ring-amber-500/30 transition-colors"
              />
            </FieldRow>
          </div>
          <FieldRow label="Default Start URL" hint="Pre-fills the task input (optional)">
            <input
              type="url"
              value={defaultStartUrl}
              onChange={(e) => setDefaultStartUrl(e.target.value)}
              placeholder="https://example.com"
              className="w-full bg-bg-tertiary border border-border-default rounded-md px-3 py-2 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan focus:ring-1 focus:ring-amber-500/30 transition-colors"
            />
          </FieldRow>
          <button
            onClick={handleSaveBrowserSettings}
            disabled={saving}
            className="px-4 py-2 rounded-md bg-accent-cyan text-bg-primary text-sm font-semibold hover:bg-amber-300 disabled:opacity-40 transition-colors no-drag-region"
          >
            {saving ? 'Saving…' : 'Save Browser Settings'}
          </button>
        </SectionCard>

        {/* 3. Agent Defaults */}
        <SectionCard icon={Bot} title="Agent Defaults">
          <FieldRow
            label="Default System Prompt"
            hint="Used as the system prompt for the Web Automator agent"
          >
            <textarea
              value={defaultSystemPrompt}
              onChange={(e) => setDefaultSystemPrompt(e.target.value)}
              rows={6}
              className="w-full bg-bg-tertiary border border-border-default rounded-md px-3 py-2 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan focus:ring-1 focus:ring-amber-500/30 transition-colors resize-none font-mono selectable"
            />
          </FieldRow>
          <button
            onClick={handleSaveSystemPrompt}
            disabled={saving}
            className="px-4 py-2 rounded-md bg-accent-cyan text-bg-primary text-sm font-semibold hover:bg-amber-300 disabled:opacity-40 transition-colors no-drag-region"
          >
            {saving ? 'Saving…' : 'Save System Prompt'}
          </button>
        </SectionCard>

        {/* 4. Credentials Vault */}
        <SectionCard icon={ShieldCheck} title="Credentials Vault">
          <p className="text-xxs text-text-tertiary -mt-1">Stored credentials are used automatically by the agent when it encounters login forms.</p>

          {/* Credential rows */}
          {credentials.length > 0 && (
            <div className="rounded-md border border-border-default overflow-hidden">
              {credentials.map((cred, idx) => (
                <div key={cred.id} className={cn('flex items-center gap-3 px-3 py-2.5 group', idx > 0 && 'border-t border-border-default')}>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-text-primary truncate">{cred.site_name}</p>
                    <p className="text-xxs text-text-tertiary truncate">{cred.site_url} · {cred.username}</p>
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <span className="text-xxs font-mono text-text-tertiary">
                      {credRevealIds.has(cred.id) ? cred.password : '••••••••'}
                    </span>
                    <button
                      onClick={() => toggleReveal(cred.id)}
                      className="p-1 text-text-tertiary hover:text-text-secondary transition-colors no-drag-region"
                    >
                      {credRevealIds.has(cred.id) ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      onClick={() => handleEditCredential(cred)}
                      className="p-1 text-text-tertiary hover:text-accent-cyan transition-colors no-drag-region opacity-0 group-hover:opacity-100"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleDeleteCredential(cred.id)}
                      className="p-1 text-text-tertiary hover:text-red-400 transition-colors no-drag-region opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Add/edit form */}
          {showAddCred && (
            <div className="rounded-md border border-accent-cyan/30 bg-bg-tertiary p-3 space-y-3">
              <p className="text-xs font-semibold text-text-primary">{editingCredId ? 'Edit Credential' : 'New Credential'}</p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xxs font-medium text-text-secondary">Site Name *</label>
                  <input
                    value={credForm.site_name}
                    onChange={e => setCredForm(f => ({ ...f, site_name: e.target.value }))}
                    placeholder="GitHub"
                    className="w-full bg-bg-secondary border border-border-default rounded px-2.5 py-1.5 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan transition-colors"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xxs font-medium text-text-secondary">Site URL</label>
                  <input
                    value={credForm.site_url}
                    onChange={e => setCredForm(f => ({ ...f, site_url: e.target.value }))}
                    placeholder="https://github.com"
                    className="w-full bg-bg-secondary border border-border-default rounded px-2.5 py-1.5 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan transition-colors"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xxs font-medium text-text-secondary">Username *</label>
                  <input
                    value={credForm.username}
                    onChange={e => setCredForm(f => ({ ...f, username: e.target.value }))}
                    placeholder="your@email.com"
                    className="w-full bg-bg-secondary border border-border-default rounded px-2.5 py-1.5 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan transition-colors"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xxs font-medium text-text-secondary">Password</label>
                  <div className="relative">
                    <input
                      type={showCredPassword ? 'text' : 'password'}
                      value={credForm.password}
                      onChange={e => setCredForm(f => ({ ...f, password: e.target.value }))}
                      placeholder="••••••••"
                      className="w-full bg-bg-secondary border border-border-default rounded px-2.5 py-1.5 pr-8 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan transition-colors font-mono"
                    />
                    <button
                      onClick={() => setShowCredPassword(v => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-text-tertiary hover:text-text-secondary transition-colors no-drag-region"
                    >
                      {showCredPassword ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    </button>
                  </div>
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xxs font-medium text-text-secondary">Notes (optional)</label>
                <input
                  value={credForm.notes}
                  onChange={e => setCredForm(f => ({ ...f, notes: e.target.value }))}
                  placeholder="e.g. work account"
                  className="w-full bg-bg-secondary border border-border-default rounded px-2.5 py-1.5 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan transition-colors"
                />
              </div>
              <div className="flex gap-2">
                <button
                  onClick={handleSaveCredential}
                  disabled={!credForm.site_name.trim() || !credForm.username.trim()}
                  className="px-3 py-1.5 rounded bg-accent-cyan text-bg-primary text-xs font-semibold hover:bg-amber-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors no-drag-region"
                >
                  {editingCredId ? 'Update' : 'Save'}
                </button>
                <button
                  onClick={() => { setShowAddCred(false); setEditingCredId(null); setCredForm({ site_name: '', site_url: '', username: '', password: '', notes: '' }) }}
                  className="px-3 py-1.5 rounded border border-border-default text-xs font-medium text-text-secondary hover:text-text-primary transition-colors no-drag-region"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {!showAddCred && (
            <button
              onClick={() => { setShowAddCred(true); setEditingCredId(null); setCredForm({ site_name: '', site_url: '', username: '', password: '', notes: '' }) }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-border-default text-xs font-medium text-text-secondary hover:text-text-primary hover:border-accent-cyan transition-colors no-drag-region"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Credential
            </button>
          )}
        </SectionCard>

        {/* 5. CDP Connection */}
        <SectionCard icon={Link} title="CDP Connection">
          <FieldRow label="CDP Port" hint="Remote debugging port Chrome is launched on (default 9222)">
            <input
              type="number"
              min={1024}
              max={65535}
              value={agentSettings.cdpPort}
              onChange={e => handleAgentSettingChange({ cdpPort: Number(e.target.value) })}
              className="w-full bg-bg-primary border border-border-default rounded-md px-3 py-1.5 text-sm text-text-primary focus:outline-none focus:border-accent-cyan no-drag-region"
            />
          </FieldRow>
          <FieldRow label="Retry Attempts" hint="How many times to retry connecting over CDP before falling back (default 3)">
            <input
              type="number"
              min={1}
              max={10}
              value={agentSettings.cdpRetryAttempts}
              onChange={e => handleAgentSettingChange({ cdpRetryAttempts: Number(e.target.value) })}
              className="w-full bg-bg-primary border border-border-default rounded-md px-3 py-1.5 text-sm text-text-primary focus:outline-none focus:border-accent-cyan no-drag-region"
            />
          </FieldRow>
          <FieldRow label="Health Check Interval (seconds)" hint="How often to probe the CDP endpoint while a task is running (default 30)">
            <input
              type="number"
              min={5}
              max={300}
              value={Math.round(agentSettings.cdpHealthIntervalMs / 1000)}
              onChange={e => handleAgentSettingChange({ cdpHealthIntervalMs: Number(e.target.value) * 1000 })}
              className="w-full bg-bg-primary border border-border-default rounded-md px-3 py-1.5 text-sm text-text-primary focus:outline-none focus:border-accent-cyan no-drag-region"
            />
          </FieldRow>
        </SectionCard>

        {/* 6. 2FA Settings */}
        <SectionCard icon={Clock} title="2FA Settings">
          <FieldRow label="2FA Wait Timeout (seconds)" hint="How long to wait for the user to complete 2FA before giving up (default 120)">
            <input
              type="number"
              min={30}
              max={600}
              value={Math.round(agentSettings.twoFATimeoutMs / 1000)}
              onChange={e => handleAgentSettingChange({ twoFATimeoutMs: Number(e.target.value) * 1000 })}
              className="w-full bg-bg-primary border border-border-default rounded-md px-3 py-1.5 text-sm text-text-primary focus:outline-none focus:border-accent-cyan no-drag-region"
            />
          </FieldRow>
          <FieldRow label="Post-login Settle Time (seconds)" hint="Grace period after 2FA completes for the app to fully hydrate (default 30)">
            <input
              type="number"
              min={5}
              max={120}
              value={Math.round(agentSettings.twoFAPostLoginMs / 1000)}
              onChange={e => handleAgentSettingChange({ twoFAPostLoginMs: Number(e.target.value) * 1000 })}
              className="w-full bg-bg-primary border border-border-default rounded-md px-3 py-1.5 text-sm text-text-primary focus:outline-none focus:border-accent-cyan no-drag-region"
            />
          </FieldRow>
        </SectionCard>

        {/* 7. Data Management */}
        <SectionCard icon={Database} title="Data Management">
          <div className="flex items-center justify-between py-1">
            <div>
              <p className="text-sm text-text-primary font-medium">Clear Run History</p>
              <p className="text-xxs text-text-tertiary mt-0.5">Delete all past agent runs from the database</p>
            </div>
            <button
              onClick={handleClearHistory}
              disabled={clearingHistory || historyCleared}
              className={cn(
                'px-3 py-1.5 rounded-md text-sm font-medium transition-colors no-drag-region flex-shrink-0',
                historyCleared
                  ? 'bg-emerald-500/20 border border-emerald-500/30 text-emerald-400'
                  : 'bg-red-500/15 border border-red-500/25 text-red-400 hover:bg-red-500/25 disabled:opacity-40'
              )}
            >
              {clearingHistory ? <Loader className="w-4 h-4 animate-spin" /> : historyCleared ? 'Cleared ✓' : 'Clear History'}
            </button>
          </div>
          <div className="flex items-center justify-between py-1">
            <div>
              <p className="text-sm text-text-primary font-medium">Export Settings</p>
              <p className="text-xxs text-text-tertiary mt-0.5">Download settings as a JSON file</p>
            </div>
            <button
              onClick={handleExportSettings}
              className="px-3 py-1.5 rounded-md border border-border-default text-sm font-medium text-text-secondary hover:text-text-primary hover:border-text-tertiary transition-colors no-drag-region flex-shrink-0"
            >
              Export JSON
            </button>
          </div>
        </SectionCard>

        {/* 8. About */}
        <SectionCard icon={Info} title="About">
          <div className="space-y-2 selectable">
            <div className="flex items-center justify-between">
              <span className="text-xs text-text-secondary">App</span>
              <span className="text-xs text-text-primary font-medium">WebAgent</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-text-secondary">Version</span>
              <span className="text-xs text-text-primary font-mono">v1.0.0</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-text-secondary">Powered by</span>
              <span className="text-xs text-text-primary">Claude + Playwright</span>
            </div>
          </div>
        </SectionCard>
      </div>
    </div>
  )
}
