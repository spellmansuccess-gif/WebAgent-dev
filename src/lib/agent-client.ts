/**
 * agent-client.ts — Phase 3
 *
 * Typed HTTP + WebSocket client that mirrors the window.api surface.
 * Call sites are migrated to this module in Phases 4–8.
 * Until then this file is unused by components — it just establishes the
 * transport layer and API shape ahead of the migration.
 */

import type {
  AgentConfig,
  AgentRun,
  AppSettings,
  AgentAdvancedSettings,
  Team,
  TeamMember,
  Contact,
  Course,
  Project,
  TodoTask,
  CalendarEvent,
  ItineraryItem,
  FinanceAccount,
  FinanceTransaction,
  PortfolioPhoto,
  SiteCredential,
  ScheduledRun,
  Workflow,
  WorkflowStep,
  WorkflowRun,
  WorkflowStepRun,
  ClarificationResult,
  TwoFAProgress,
  ExecutionPlan,
} from '../types/global'

// ── Initialization ───────────────────────────────────────────────────────────

let _base = ''
let _wsUrl = ''
let _initialized = false

/**
 * Must be called once at app startup (e.g. in App.tsx useEffect).
 * Fetches the agent service URL from Electron and connects the WebSocket.
 */
export async function initAgentClient(): Promise<void> {
  if (_initialized) return
  try {
    // getServiceUrl / getServiceWsUrl are exposed in preload via service:getUrl / service:getWsUrl IPC
    const apiExt = window.api as unknown as {
      getServiceUrl: () => Promise<string>
      getServiceWsUrl: () => Promise<string>
    }
    _base = await apiExt.getServiceUrl()
    _wsUrl = await apiExt.getServiceWsUrl()
    _initialized = true
    getWs() // eagerly open the WebSocket
    console.log(`[agent-client] initialized — service at ${_base}`)
  } catch (err) {
    console.warn('[agent-client] Could not reach agent service:', err)
  }
}

export function isInitialized(): boolean {
  return _initialized
}

// ── REST helper ──────────────────────────────────────────────────────────────

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!_base) throw new Error('[agent-client] Not initialized — call initAgentClient() first')
  const res = await fetch(`${_base}${path}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    throw new Error(`[agent-client] ${method} ${path} → ${res.status}: ${text}`)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

// ── WebSocket ────────────────────────────────────────────────────────────────

type WsHandler = (data: unknown, ...rest: unknown[]) => void
const _handlers = new Map<string, Set<WsHandler>>()
let _ws: WebSocket | null = null
let _reconnectTimer: ReturnType<typeof setTimeout> | null = null

export function getWs(): WebSocket | null {
  if (_ws && (_ws.readyState === WebSocket.OPEN || _ws.readyState === WebSocket.CONNECTING)) {
    return _ws
  }
  if (!_wsUrl) return null
  _connect()
  return _ws
}

function _connect(): void {
  if (_reconnectTimer) { clearTimeout(_reconnectTimer); _reconnectTimer = null }
  try {
    _ws = new WebSocket(_wsUrl)
    _ws.addEventListener('open', () => {
      console.log('[agent-client] WebSocket connected')
    })
    _ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(ev.data as string) as { channel: string; args: unknown[] }
        _handlers.get(msg.channel)?.forEach((h) => h(msg.args[0], ...msg.args.slice(1)))
      } catch {
        // ignore malformed frames
      }
    })
    _ws.addEventListener('close', () => {
      console.warn('[agent-client] WebSocket closed — reconnecting in 2s')
      _reconnectTimer = setTimeout(_connect, 2000)
    })
    _ws.addEventListener('error', () => {
      // 'close' fires after 'error' and handles the reconnect
    })
  } catch (err) {
    console.warn('[agent-client] WebSocket connect failed:', err)
    _reconnectTimer = setTimeout(_connect, 2000)
  }
}

/** Register a handler for a WebSocket event type. Returns an unsubscribe fn. */
function onWs(type: string, cb: WsHandler): () => void {
  if (!_handlers.has(type)) _handlers.set(type, new Set())
  _handlers.get(type)!.add(cb)
  return () => _handlers.get(type)?.delete(cb)
}

/** Remove all handlers for the given event types. */
function offWs(...types: string[]): void {
  types.forEach((t) => _handlers.get(t)?.clear())
}

// ── Agent Configs ────────────────────────────────────────────────────────────

export const getAgentConfigs = () =>
  api<AgentConfig[]>('GET', '/api/v1/agents')
export const createAgentConfig = (config: unknown) =>
  api<string>('POST', '/api/v1/agents', config)
export const updateAgentConfig = (id: string, updates: unknown) =>
  api<void>('PATCH', `/api/v1/agents/${id}`, updates)
export const deleteAgentConfig = (id: string) =>
  api<void>('DELETE', `/api/v1/agents/${id}`)

// ── Agent Runs ───────────────────────────────────────────────────────────────

export const getRecentRuns = () =>
  api<AgentRun[]>('GET', '/api/v1/runs/recent')
export const getRuns = (agentId: string) =>
  api<AgentRun[]>('GET', `/api/v1/runs?agentId=${encodeURIComponent(agentId)}`)
export const deleteRun = (id: string) =>
  api<void>('DELETE', `/api/v1/runs/${id}`)
export const clearAllRuns = () =>
  api<void>('DELETE', '/api/v1/runs')
export const togglePin = (runId: string, pinned: number) =>
  api<void>('PATCH', `/api/v1/runs/${runId}/pin`, { pinned })
export const exportRun = (runId: string, format: 'json' | 'md') =>
  api<string>('GET', `/api/v1/runs/${runId}/export?format=${format}`)

// ── Text Agent ───────────────────────────────────────────────────────────────

export const runAgent = (
  agentId: string,
  agentName: string,
  systemPrompt: string,
  capabilities: string[],
  input: string,
) => api<{ runId: string }>('POST', '/api/v1/agent/run', { agentId, agentName, systemPrompt, capabilities, input }).then(r => r.runId)

export const cancelRun = () => api<void>('POST', '/api/v1/agent/cancel')

export const sendChat = (
  systemPrompt: string,
  messages: Array<{ role: string; content: string }>,
  runId: string,
) => api<{ runId: string }>('POST', '/api/v1/chat/start', { systemPrompt, messages, runId }).then(() => {})

export const cancelChat = () => api<void>('POST', '/api/v1/chat/cancel')

// Text agent streaming events
export const onRunChunk = (cb: (d: { runId: string; text: string }) => void) =>
  onWs('agent:runChunk', cb as WsHandler)
export const onRunComplete = (cb: (d: { runId: string; tokensIn: number; tokensOut: number; latency: number }) => void) =>
  onWs('agent:runComplete', cb as WsHandler)
export const onRunError = (cb: (d: { runId: string; error: string }) => void) =>
  onWs('agent:runError', cb as WsHandler)
export const offRunListeners = () =>
  offWs('agent:runChunk', 'agent:runComplete', 'agent:runError')

export const onChatChunk = (cb: (chunk: string, runId: string) => void) =>
  onWs('chat:chunk', (chunk, runId) => cb(chunk as string, runId as string))
export const onChatComplete = (cb: (tokens: { in: number; out: number }, runId: string) => void) =>
  onWs('chat:complete', (tokens, runId) => cb(tokens as { in: number; out: number }, runId as string))
export const onChatError = (cb: (error: string, runId: string) => void) =>
  onWs('chat:error', (error, runId) => cb(error as string, runId as string))
export const offChatListeners = () =>
  offWs('chat:chunk', 'chat:complete', 'chat:error')

// ── Browser Agent ────────────────────────────────────────────────────────────

export const runBrowserTask = (
  agentId: string,
  agentName: string,
  systemPrompt: string,
  task: string,
  browserType?: string,
  timeoutMinutes?: number,
) => api<{ runId: string }>('POST', '/api/v1/browser/run', { agentId, agentName, systemPrompt, task, browserType, timeoutMinutes }).then(r => r.runId)

export const cancelBrowserTask = () => api<void>('POST', '/api/v1/browser/cancel')
export const pauseTask = () => api<void>('POST', '/api/v1/browser/pause')
export const resumeBrowserTask = () => api<void>('POST', '/api/v1/browser/resume')
export const sendUserMessage = (msg: string) =>
  api<void>('POST', '/api/v1/browser/message', { message: msg })
export const clarifyTask = (task: string, systemPrompt: string) =>
  api<ClarificationResult>('POST', '/api/v1/browser/clarify', { task, systemPrompt })
export const setBreakpoints = (runId: string, breakpoints: number[]) =>
  api<void>('POST', '/api/v1/browser/breakpoints', { runId, breakpoints })

// Browser agent streaming events
export const onAgentStep = (cb: (d: { runId: string; type: string; data: unknown }) => void) =>
  onWs('agent:step', cb as WsHandler)
export const onAgentTaskComplete = (cb: (d: { runId: string; tokensIn: number; tokensOut: number; cacheWrite: number; cacheRead: number; costUSD: number; latency: number }) => void) =>
  onWs('agent:taskComplete', cb as WsHandler)
export const onAgentTaskError = (cb: (d: { runId: string; error: string; errorCode?: string }) => void) =>
  onWs('agent:taskError', cb as WsHandler)
export const onUrlChange = (cb: (d: { url: string }) => void) =>
  onWs('browser:urlChange', cb as WsHandler)
export const onAgentPlanUpdate = (cb: (d: { runId: string; plan: ExecutionPlan }) => void) =>
  onWs('agent:planUpdate', cb as WsHandler)
export const onAgentHumanNeeded = (cb: (d: { runId: string; reason: string }) => void) =>
  onWs('agent:humanNeeded', cb as WsHandler)
export const onTokenUpdate = (cb: (d: { runId: string; tokensIn: number; tokensOut: number; cacheWrite: number; cacheRead: number; costUSD: number }) => void) =>
  onWs('agent:tokenUpdate', cb as WsHandler)
export const onAgentNeedsInput = (cb: (d: { runId: string; question: string }) => void) =>
  onWs('agent:needsInput', cb as WsHandler)
export const offAgentNeedsInput = () => offWs('agent:needsInput')
export const onAgentQuestion = (cb: (d: { runId: string; question: string }) => void) =>
  onWs('agent:question', cb as WsHandler)
export const onAgentQuestionAnswered = (cb: (d: { runId: string }) => void) =>
  onWs('agent:questionAnswered', cb as WsHandler)
export const offVisualAgentListeners = () =>
  offWs(
    'agent:step', 'agent:taskComplete', 'agent:taskError',
    'browser:urlChange', 'agent:planUpdate', 'agent:humanNeeded', 'agent:tokenUpdate',
    'agent:question', 'agent:questionAnswered',
  )

// ── Desktop Agent ─────────────────────────────────────────────────────────────

export const runDesktopTask = (agentId: string, agentName: string, systemPrompt: string, task: string) =>
  api<{ runId: string }>('POST', '/api/v1/desktop/run', { agentId, agentName, systemPrompt, task }).then(r => r.runId)
export const cancelDesktopTask = () => api<void>('POST', '/api/v1/desktop/cancel')
export const provideDesktopInput = (input: string) =>
  api<void>('POST', '/api/v1/desktop/input', { input })

// ── 2FA ──────────────────────────────────────────────────────────────────────

export const onTwoFAProgress = (cb: (d: TwoFAProgress) => void) =>
  onWs('agent:twoFAProgress', cb as WsHandler)
export const offTwoFAProgress = () => offWs('agent:twoFAProgress')

// ── Settings ──────────────────────────────────────────────────────────────────

export const getSettings = () => api<AppSettings>('GET', '/api/v1/settings')
export const saveSettings = (updates: Partial<AppSettings>) =>
  api<void>('PATCH', '/api/v1/settings', updates)
export const getAgentSettings = () =>
  api<AgentAdvancedSettings>('GET', '/api/v1/agent-settings')
export const saveAgentSettings = (s: Partial<AgentAdvancedSettings>) =>
  api<void>('PATCH', '/api/v1/agent-settings', s)

// ── Teams ─────────────────────────────────────────────────────────────────────

export const getTeams = () => api<Team[]>('GET', '/api/v1/teams')
export const createTeam = (name: string, description?: string) =>
  api<string>('POST', '/api/v1/teams', { name, description })
export const updateTeam = (id: string, updates: Partial<Team>) =>
  api<void>('PATCH', `/api/v1/teams/${id}`, updates)
export const deleteTeam = (id: string) =>
  api<void>('DELETE', `/api/v1/teams/${id}`)
export const getTeamMembers = (teamId: string) =>
  api<TeamMember[]>('GET', `/api/v1/teams/${teamId}/members`)
export const addTeamMember = (teamId: string, member: unknown) =>
  api<string>('POST', `/api/v1/teams/${teamId}/members`, member)
export const removeTeamMember = (id: string) =>
  api<void>('DELETE', `/api/v1/teams/members/${id}`)
export const getContactTeams = (contactId: string) =>
  api<Team[]>('GET', `/api/v1/teams?contactId=${encodeURIComponent(contactId)}`)

// ── People ────────────────────────────────────────────────────────────────────

export const getContacts = () => api<Contact[]>('GET', '/api/v1/people')
export const createContact = (contact: unknown) =>
  api<string>('POST', '/api/v1/people', contact)
export const updateContact = (id: string, updates: Partial<Contact>) =>
  api<void>('PATCH', `/api/v1/people/${id}`, updates)
export const deleteContact = (id: string) =>
  api<void>('DELETE', `/api/v1/people/${id}`)

// ── Courses ───────────────────────────────────────────────────────────────────

export const getCourses = () => api<Course[]>('GET', '/api/v1/courses')
export const createCourse = (course: unknown) =>
  api<string>('POST', '/api/v1/courses', course)
export const updateCourse = (id: string, updates: Partial<Course>) =>
  api<void>('PATCH', `/api/v1/courses/${id}`, updates)
export const deleteCourse = (id: string) =>
  api<void>('DELETE', `/api/v1/courses/${id}`)

// ── Projects ──────────────────────────────────────────────────────────────────

export const getProjects = () => api<Project[]>('GET', '/api/v1/projects')
export const createProject = (name: string, description?: string) =>
  api<string>('POST', '/api/v1/projects', { name, description })
export const updateProject = (id: string, updates: Partial<Project>) =>
  api<void>('PATCH', `/api/v1/projects/${id}`, updates)
export const deleteProject = (id: string) =>
  api<void>('DELETE', `/api/v1/projects/${id}`)

// ── To-do ─────────────────────────────────────────────────────────────────────

export const getTasks = () => api<TodoTask[]>('GET', '/api/v1/todo')
export const createTask = (task: unknown) =>
  api<string>('POST', '/api/v1/todo', task)
export const updateTask = (id: string, updates: Partial<TodoTask>) =>
  api<void>('PATCH', `/api/v1/todo/${id}`, updates)
export const deleteTask = (id: string) =>
  api<void>('DELETE', `/api/v1/todo/${id}`)
export const toggleTask = (id: string) =>
  api<void>('POST', `/api/v1/todo/${id}/toggle`)

// ── Calendar ──────────────────────────────────────────────────────────────────

export const getCalendarEvents = () =>
  api<CalendarEvent[]>('GET', '/api/v1/calendar')
export const createCalendarEvent = (event: unknown) =>
  api<string>('POST', '/api/v1/calendar', event)
export const updateCalendarEvent = (id: string, updates: Partial<CalendarEvent>) =>
  api<void>('PATCH', `/api/v1/calendar/${id}`, updates)
export const deleteCalendarEvent = (id: string) =>
  api<void>('DELETE', `/api/v1/calendar/${id}`)

// ── Trip Itinerary ────────────────────────────────────────────────────────────

export const getTripItinerary = (tripId: string) =>
  api<ItineraryItem[]>('GET', `/api/v1/itinerary?tripId=${encodeURIComponent(tripId)}`)
export const createItineraryItem = (item: unknown) =>
  api<string>('POST', '/api/v1/itinerary', item)
export const updateItineraryItem = (id: string, updates: Partial<ItineraryItem>) =>
  api<void>('PATCH', `/api/v1/itinerary/${id}`, updates)
export const deleteItineraryItem = (id: string) =>
  api<void>('DELETE', `/api/v1/itinerary/${id}`)
export const deleteByTripItinerary = (tripId: string) =>
  api<void>('DELETE', `/api/v1/itinerary?tripId=${encodeURIComponent(tripId)}`)

// ── Portfolio ─────────────────────────────────────────────────────────────────

export const getPortfolioPhotos = () =>
  api<PortfolioPhoto[]>('GET', '/api/v1/portfolio')
// addPortfolioPhoto / readPortfolioPhoto stay on window.api — they need the
// Electron file picker dialog and the main-process file system, which cannot
// move to the service without a dedicated file upload endpoint.
export const deletePortfolioPhoto = (id: string) =>
  api<void>('DELETE', `/api/v1/portfolio/${id}`)

// ── Finance ───────────────────────────────────────────────────────────────────

export const getFinanceAccounts = () =>
  api<FinanceAccount[]>('GET', '/api/v1/finance/accounts')
export const createFinanceAccount = (account: unknown) =>
  api<string>('POST', '/api/v1/finance/accounts', account)
export const updateFinanceAccount = (id: string, updates: Partial<FinanceAccount>) =>
  api<void>('PATCH', `/api/v1/finance/accounts/${id}`, updates)
export const deleteFinanceAccount = (id: string) =>
  api<void>('DELETE', `/api/v1/finance/accounts/${id}`)
export const getFinanceTransactions = () =>
  api<FinanceTransaction[]>('GET', '/api/v1/finance/transactions')
export const createFinanceTransaction = (tx: unknown) =>
  api<string>('POST', '/api/v1/finance/transactions', tx)
export const updateFinanceTransaction = (id: string, updates: Partial<FinanceTransaction>) =>
  api<void>('PATCH', `/api/v1/finance/transactions/${id}`, updates)
export const deleteFinanceTransaction = (id: string) =>
  api<void>('DELETE', `/api/v1/finance/transactions/${id}`)

// ── Credentials ───────────────────────────────────────────────────────────────

export const getCredentials = () =>
  api<SiteCredential[]>('GET', '/api/v1/credentials')
export const createCredential = (c: unknown) =>
  api<string>('POST', '/api/v1/credentials', c)
export const updateCredential = (id: string, updates: Partial<SiteCredential>) =>
  api<void>('PATCH', `/api/v1/credentials/${id}`, updates)
export const deleteCredential = (id: string) =>
  api<void>('DELETE', `/api/v1/credentials/${id}`)

// ── Schedules ─────────────────────────────────────────────────────────────────

export const getSchedules = () =>
  api<ScheduledRun[]>('GET', '/api/v1/schedules')
export const createSchedule = (s: unknown) =>
  api<string>('POST', '/api/v1/schedules', s)
export const deleteSchedule = (id: string) =>
  api<void>('DELETE', `/api/v1/schedules/${id}`)

// ── Workflows ─────────────────────────────────────────────────────────────────

export const getWorkflows = () => api<Workflow[]>('GET', '/api/v1/workflows')
export const getWorkflow = (id: string) =>
  api<Workflow | null>('GET', `/api/v1/workflows/${id}`)
export const createWorkflow = (w: unknown) =>
  api<string>('POST', '/api/v1/workflows', w)
export const updateWorkflow = (id: string, updates: unknown) =>
  api<void>('PATCH', `/api/v1/workflows/${id}`, updates)
export const deleteWorkflow = (id: string) =>
  api<void>('DELETE', `/api/v1/workflows/${id}`)
export const getWorkflowSteps = (workflowId: string) =>
  api<WorkflowStep[]>('GET', `/api/v1/workflows/${workflowId}/steps`)
export const addWorkflowStep = (workflowId: string, step: unknown) =>
  api<string>('POST', `/api/v1/workflows/${workflowId}/steps`, step)
export const updateWorkflowStep = (id: string, updates: unknown) =>
  api<void>('PATCH', `/api/v1/workflows/steps/${id}`, updates)
export const deleteWorkflowStep = (id: string) =>
  api<void>('DELETE', `/api/v1/workflows/steps/${id}`)
export const reorderWorkflowSteps = (workflowId: string, ids: string[]) =>
  api<void>('PATCH', `/api/v1/workflows/${workflowId}/steps/reorder`, { ids })
export const runWorkflow = (workflowId: string, inputs: unknown) =>
  api<{ runId: string }>('POST', `/api/v1/workflows/${workflowId}/run`, inputs).then(r => r.runId)
export const cancelWorkflowRun = (runId: string) =>
  api<void>('POST', `/api/v1/workflows/runs/${runId}/cancel`)
export const getWorkflowRuns = (workflowId: string) =>
  api<WorkflowRun[]>('GET', `/api/v1/workflows/${workflowId}/runs`)
export const getWorkflowStepRuns = (runId: string) =>
  api<WorkflowStepRun[]>('GET', `/api/v1/workflows/runs/${runId}/steps`)

export const onWorkflowStepStarted = (cb: (d: { runId: string; stepId: string; stepOrder: number }) => void) =>
  onWs('workflow:stepStarted', cb as WsHandler)
export const onWorkflowStepCompleted = (cb: (d: { runId: string; stepId: string; output: Record<string, unknown> }) => void) =>
  onWs('workflow:stepCompleted', cb as WsHandler)
export const onWorkflowStepFailed = (cb: (d: { runId: string; stepId: string; error: string }) => void) =>
  onWs('workflow:stepFailed', cb as WsHandler)
export const onWorkflowRunCompleted = (cb: (d: { runId: string }) => void) =>
  onWs('workflow:runCompleted', cb as WsHandler)
export const onWorkflowRunFailed = (cb: (d: { runId: string; error: string }) => void) =>
  onWs('workflow:runFailed', cb as WsHandler)
export const offWorkflowListeners = () =>
  offWs(
    'workflow:stepStarted', 'workflow:stepCompleted', 'workflow:stepFailed',
    'workflow:runCompleted', 'workflow:runFailed',
  )
export const onWorkflowLearned = (cb: (d: { workflowId: string; agentId: string; improved: boolean }) => void) =>
  onWs('workflow:learned', cb as WsHandler)
export const offWorkflowLearnedListener = () => offWs('workflow:learned')

// ── Workflow Recording Library ─────────────────────────────────────────────────

export const workflowSaveRecording = (r: unknown) =>
  api<void>('POST', '/api/v1/workflow-library', r)
export const workflowGetLibrary = () =>
  api<unknown[]>('GET', '/api/v1/workflow-library')
export const workflowDeleteRecording = (id: string) =>
  api<void>('DELETE', `/api/v1/workflow-library/${id}`)
export const workflowFindSimilar = (task: string, url: string) =>
  api<unknown[]>('GET', `/api/v1/workflow-library/similar?task=${encodeURIComponent(task)}&url=${encodeURIComponent(url)}`)
export const workflowReplay = (id: string) =>
  api<unknown>('POST', `/api/v1/workflow-library/${id}/replay`)
export const workflowReport = () =>
  api<string>('GET', '/api/v1/workflow-library/report')
export const workflowExportBackup = () =>
  api<void>('POST', '/api/v1/workflow-library/export')
export const workflowPruneStale = () =>
  api<{ pruned: number }>('POST', '/api/v1/workflow-library/prune')

// ── Replan ────────────────────────────────────────────────────────────────────

export const replanAnalyze = (snapshot: unknown, task: string, history: unknown) =>
  api<unknown>('POST', '/api/v1/replan/analyze', { snapshot, task, history })
export const replanBuildPlan = (task: string, snapshot: unknown, analysis: unknown) =>
  api<unknown>('POST', '/api/v1/replan/plan', { task, snapshot, analysis })
export const replanSaveHistory = (entry: unknown) =>
  api<void>('POST', '/api/v1/replan/history', entry)
export const replanGetHistory = () =>
  api<unknown[]>('GET', '/api/v1/replan/history')
export const replanUpdateOutcome = (task: string, outcome: 'success' | 'failure') =>
  api<void>('PATCH', '/api/v1/replan/outcome', { task, outcome })
export const replanReport = () =>
  api<string>('GET', '/api/v1/replan/report')
export const replanLearnFromFailure = (payload: { guidance: string; context: string }) =>
  api<{ success: boolean; lesson: string | null }>('POST', '/api/v1/replan/learn', payload)

// ── Collaboration ─────────────────────────────────────────────────────────────

export const clearCollaborationMemory = () =>
  api<void>('DELETE', '/api/v1/collaboration/memory')
export const getCollaborationMemory = () =>
  api<Record<string, string>>('GET', '/api/v1/collaboration/memory')
export const onCollaborationSubtaskStarted = (cb: (d: { task: string }) => void) =>
  onWs('collaboration:subtaskStarted', cb as WsHandler)
export const onCollaborationSubtaskComplete = (cb: () => void) =>
  onWs('collaboration:subtaskComplete', () => cb())
export const offCollaborationListeners = () =>
  offWs('collaboration:subtaskStarted', 'collaboration:subtaskComplete')

// ── Sub-agents & Orchestrator ─────────────────────────────────────────────────

export const spawnSubAgent = (parentRunId: string, spec: unknown) =>
  api<{ success: boolean; result?: string; error?: string }>(
    'POST', '/api/v1/subagents/spawn', { parentRunId, spec },
  )
export const cancelSubAgent = (subRunId: string) =>
  api<{ success: boolean }>('POST', `/api/v1/subagents/${subRunId}/cancel`)
export const getSubAgentStatus = (subRunId: string) =>
  api<unknown>('GET', `/api/v1/subagents/${subRunId}/status`)
export const getActiveAgents = () =>
  api<unknown[]>('GET', '/api/v1/subagents/active')
export const getSubAgentHistory = (limit?: number) =>
  api<unknown[]>('GET', `/api/v1/subagents/history${limit !== undefined ? `?limit=${limit}` : ''}`)
export const getSubAgentResources = () =>
  api<{ activeCount: number; queueLength: number; agents: unknown[] }>('GET', '/api/v1/subagents/resources')

export const startSearch = (
  query: string,
  options?: { parentRunId?: string; maxIterations?: number },
) => api<{ success: boolean; result?: unknown; error?: string }>(
  'POST', '/api/v1/search/start', { query, ...options },
)
export const cancelSearch = (searchId: string) =>
  api<{ success: boolean }>('POST', `/api/v1/search/${searchId}/cancel`)
export const getRecentSearches = (limit?: number) =>
  api<unknown[]>('GET', `/api/v1/search/recent${limit !== undefined ? `?limit=${limit}` : ''}`)

export const runOrchestratedTask = (task: string, options?: { skipAnalysis?: boolean }) =>
  api<{ success: boolean; result?: unknown; error?: string }>(
    'POST', '/api/v1/orchestrator/run', { task, ...options },
  )
export const cancelOrchestratedTask = (planId: string) =>
  api<{ success: boolean }>('POST', `/api/v1/orchestrator/${planId}/cancel`)
export const analyzeTaskComplexity = (task: string) =>
  api<{ success: boolean; plan?: unknown; error?: string }>(
    'POST', '/api/v1/orchestrator/analyze', { task },
  )

// ── Window resize — stays on IPC (Electron-native window event) ───────────────
// Components should keep using window.api.onWindowResize directly.
// It cannot be moved to WebSocket because it's fired by the Electron BrowserWindow,
// not by the agent service.
