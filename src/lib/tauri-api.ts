/**
 * Tauri API — drop-in replacement for window.api (Electron contextBridge).
 * All methods map 1:1 with the Rust command names.
 */
import { invoke } from '@tauri-apps/api/core'
import { listen, UnlistenFn } from '@tauri-apps/api/event'
import type { WebAgentAPI, AgentConfig, Team, TeamMember, Contact, Course, Project, TodoTask, AgentRun, AppSettings, SiteCredential, CalendarEvent, ItineraryItem, PortfolioPhoto, FinanceAccount, FinanceTransaction, ScheduledRun, Workflow, WorkflowStep, WorkflowRun, WorkflowStepRun, ClarificationResult } from '../types/global'

const unlisteners: UnlistenFn[] = []

function reg(fn: Promise<UnlistenFn>): void {
  fn.then(u => unlisteners.push(u))
}

export const api: WebAgentAPI = {
  // ── Agent Configs ────────────────────────────────
  getAgentConfigs: () => invoke<AgentConfig[]>('get_agent_configs'),
  createAgentConfig: (c) => invoke<string>('create_agent_config', { name: c.name, type: c.type, capabilities: c.capabilities, systemPrompt: c.system_prompt }),
  updateAgentConfig: (id, u) => invoke('update_agent_config', { id, name: u.name, type: u.type, capabilities: u.capabilities, systemPrompt: u.system_prompt }),
  deleteAgentConfig: (id) => invoke('delete_agent_config', { id }),

  // ── Teams ──────────────────────────────────────
  getTeams: () => invoke<Team[]>('get_teams'),
  createTeam: (name, description) => invoke<string>('create_team', { name, description }),
  updateTeam: (id, u) => invoke('update_team', { id, name: u.name, description: u.description }),
  deleteTeam: (id) => invoke('delete_team', { id }),
  getTeamMembers: (teamId) => invoke<TeamMember[]>('get_team_members', { teamId }),
  addTeamMember: (teamId, m) => invoke<string>('add_team_member', { teamId, name: m.name, role: m.role, email: m.email, status: m.status }),
  removeTeamMember: (id) => invoke('remove_team_member', { id }),

  // ── People ────────────────────────────────────
  getContacts: () => invoke<Contact[]>('get_contacts'),
  createContact: (c) => invoke<string>('create_contact', { name: c.name, email: c.email, phone: c.phone, role: c.role, notes: c.notes }),
  updateContact: (id, u) => invoke('update_contact', { id, name: u.name, email: u.email, phone: u.phone, role: u.role, notes: u.notes }),
  deleteContact: (id) => invoke('delete_contact', { id }),

  // ── Courses ───────────────────────────────────
  getCourses: () => invoke<Course[]>('get_courses'),
  createCourse: (c) => invoke<string>('create_course', { title: c.title, description: c.description, category: c.category, difficulty: c.difficulty }),
  updateCourse: (id, u) => invoke('update_course', { id, title: u.title, description: u.description, category: u.category, difficulty: u.difficulty, status: u.status, progress: u.progress }),
  deleteCourse: (id) => invoke('delete_course', { id }),

  // ── Projects ──────────────────────────────────
  getProjects: () => invoke<Project[]>('get_projects'),
  createProject: (name, description) => invoke<string>('create_project', { name, description }),
  updateProject: (id, u) => invoke('update_project', { id, name: u.name, description: u.description, status: u.status, teamId: u.team_id }),
  deleteProject: (id) => invoke('delete_project', { id }),

  // ── To-do ─────────────────────────────────────
  getTasks: () => invoke<TodoTask[]>('get_tasks'),
  createTask: (t) => invoke<string>('create_task', { title: t.title, description: t.description, priority: t.priority, dueDate: t.due_date, projectId: t.project_id }),
  updateTask: (id, u) => invoke('update_task', { id, title: u.title, description: u.description, completed: u.completed, priority: u.priority, dueDate: u.due_date, projectId: u.project_id }),
  deleteTask: (id) => invoke('delete_task', { id }),
  toggleTask: (id) => invoke('toggle_task', { id }),

  // ── Agent Runs ────────────────────────────────
  getRecentRuns: () => invoke<AgentRun[]>('get_recent_runs'),
  runAgent: (agentId, agentName, systemPrompt, capabilities, input) => {
    const runId = crypto.randomUUID()
    invoke('run_agent', { agentId, agentName, systemPrompt, capabilities, input, runId }).catch(console.error)
    return Promise.resolve(runId)
  },
  cancelRun: () => invoke('cancel_run', { runId: '' }),
  getRuns: (agentId) => invoke<AgentRun[]>('get_agent_runs', { agentId }),
  deleteRun: (id) => invoke('delete_run', { id }),
  clearAllRuns: () => invoke('clear_all_runs'),
  togglePin: (runId, pinned) => invoke('toggle_pin', { runId, pinned }),
  exportRun: async () => null, // handled by frontend in Tauri

  // ── Settings ──────────────────────────────────
  getSettings: () => invoke<AppSettings>('get_settings'),
  saveSettings: (u) => invoke('save_settings', { updates: u }),

  // ── Streaming (agent text) ─────────────────────
  onRunChunk: (cb) => { reg(listen<{ runId: string; text: string }>('agent:runChunk', e => cb(e.payload))) },
  onRunComplete: (cb) => { reg(listen<{ runId: string; tokensIn: number; tokensOut: number; latency: number }>('agent:runComplete', e => cb(e.payload))) },
  onRunError: (cb) => { reg(listen<{ runId: string; error: string }>('agent:runError', e => cb(e.payload))) },
  offRunListeners: () => { unlisteners.forEach(u => u()); unlisteners.length = 0 },

  // ── Browser / Desktop (stubs — Tauri uses sidecar) ─
  setBrowserBounds: async () => {},
  showBrowser: async () => {},
  hideBrowser: async () => {},
  browserNavigate: async () => {},
  browserGoBack: async () => {},
  browserGoForward: async () => {},
  runBrowserTask: async () => '',
  cancelBrowserTask: async () => {},
  resumeBrowserTask: async () => {},
  pauseTask: async () => {},
  sendUserMessage: async () => {},
  clarifyTask: async () => ({ needsClarification: false } as ClarificationResult),
  runDesktopTask: async () => '',
  cancelDesktopTask: async () => {},
  provideDesktopInput: async () => {},
  onAgentNeedsInput: () => {},
  offAgentNeedsInput: () => {},
  probeDesktopPermission: async () => ({ granted: false }),
  openScreenSettings: async () => {},
  setBreakpoints: async () => {},

  // ── Credentials ───────────────────────────────
  getCredentials: () => invoke<SiteCredential[]>('get_credentials'),
  createCredential: (c) => invoke<string>('create_credential', { siteName: c.site_name, siteUrl: c.site_url, username: c.username, password: c.password, notes: c.notes }),
  updateCredential: (id, u) => invoke('update_credential', { id, siteName: u.site_name, siteUrl: u.site_url, username: u.username, password: u.password, notes: u.notes }),
  deleteCredential: (id) => invoke('delete_credential', { id }),

  // ── Visual agent streaming (stubs) ────────────
  onAgentStep: () => {},
  onAgentTaskComplete: () => {},
  onAgentTaskError: () => {},
  onUrlChange: () => {},
  onWindowResize: () => {},
  onAgentPlanUpdate: () => {},
  onAgentHumanNeeded: () => {},
  onTokenUpdate: () => {},
  offVisualAgentListeners: () => {},
  onScreenPermissionChanged: () => {},
  offScreenPermissionListener: () => {},

  // ── Chat ──────────────────────────────────────
  sendChat: async () => {},
  cancelChat: async () => {},
  onChatChunk: () => {},
  onChatComplete: () => {},
  onChatError: () => {},
  offChatListeners: () => {},

  // ── Schedules ─────────────────────────────────
  getSchedules: () => invoke<ScheduledRun[]>('get_schedules'),
  createSchedule: (s) => invoke<string>('create_schedule', { agentId: s.agent_id, task: s.task, cronExpr: s.cron_expr, enabled: s.enabled }),
  deleteSchedule: (id) => invoke('delete_schedule', { id }),

  // ── Calendar ──────────────────────────────────
  getCalendarEvents: () => invoke<CalendarEvent[]>('get_calendar_events'),
  createCalendarEvent: (e) => invoke<string>('create_calendar_event', { eventType: e.type, title: e.title, date: e.date, endDate: e.end_date, time: e.time, location: e.location, notes: e.notes }),
  updateCalendarEvent: (id, u) => invoke('update_calendar_event', { id, eventType: u.type, title: u.title, date: u.date, endDate: u.end_date, time: u.time, location: u.location, notes: u.notes }),
  deleteCalendarEvent: (id) => invoke('delete_calendar_event', { id }),

  // ── Itinerary ─────────────────────────────────
  getTripItinerary: (tripId) => invoke<ItineraryItem[]>('get_trip_itinerary', { tripId }),
  createItineraryItem: (i) => invoke<string>('create_itinerary_item', { tripId: i.trip_id, day: i.day, time: i.time, activity: i.activity, location: i.location, notes: i.notes }),
  updateItineraryItem: (id, u) => invoke('update_itinerary_item', { id, day: u.day, time: u.time, activity: u.activity, location: u.location, notes: u.notes }),
  deleteItineraryItem: (id) => invoke('delete_itinerary_item', { id }),

  // ── Portfolio ─────────────────────────────────
  getPortfolioPhotos: () => invoke<PortfolioPhoto[]>('get_portfolio_photos'),
  addPortfolioPhoto: async () => null, // Tauri: use file picker + invoke separately
  readPortfolioPhoto: (id) => invoke<string | null>('read_portfolio_photo', { id }),
  deletePortfolioPhoto: (id) => invoke('delete_portfolio_photo', { id }),

  // ── Finance ───────────────────────────────────
  getFinanceAccounts: () => invoke<FinanceAccount[]>('get_finance_accounts'),
  createFinanceAccount: (a) => invoke<string>('create_finance_account', { name: a.name, accountType: a.type, balance: a.balance, currency: a.currency, color: a.color }),
  updateFinanceAccount: (id, u) => invoke('update_finance_account', { id, name: u.name, accountType: u.type, currency: u.currency, color: u.color }),
  deleteFinanceAccount: (id) => invoke('delete_finance_account', { id }),
  getFinanceTransactions: () => invoke<FinanceTransaction[]>('get_finance_transactions'),
  createFinanceTransaction: (t) => invoke<string>('create_finance_transaction', { accountId: t.account_id, txType: t.type, category: t.category, description: t.description, amount: t.amount, date: t.date, notes: t.notes }),
  updateFinanceTransaction: (id, u) => invoke('update_finance_transaction', { id, accountId: u.account_id, txType: u.type, category: u.category, description: u.description, amount: u.amount, date: u.date, notes: u.notes }),
  deleteFinanceTransaction: (id) => invoke('delete_finance_transaction', { id }),

  // ── Collaboration (stubs) ─────────────────────
  clearCollaborationMemory: async () => {},
  getCollaborationMemory: async () => ({}),
  onCollaborationSubtaskStarted: () => {},
  onCollaborationSubtaskComplete: () => {},
  offCollaborationListeners: () => {},

  // ── Workflows ─────────────────────────────────
  getWorkflows: () => invoke<Workflow[]>('get_workflows'),
  getWorkflow: (id) => invoke<Workflow | null>('get_workflow', { id }),
  createWorkflow: (w) => invoke<string>('create_workflow', { name: w.name, description: w.description, triggerType: w.trigger_type, triggerConfig: w.trigger_config, inputSchema: w.input_schema }),
  updateWorkflow: (id, u) => invoke('update_workflow', { id, name: u.name, description: u.description, triggerType: u.trigger_type, triggerConfig: u.trigger_config, inputSchema: u.input_schema, enabled: u.enabled }),
  deleteWorkflow: (id) => invoke('delete_workflow', { id }),
  getWorkflowSteps: (wid) => invoke<WorkflowStep[]>('get_workflow_steps', { workflowId: wid }),
  addWorkflowStep: (wid, s) => invoke<string>('add_workflow_step', { workflowId: wid, stepType: s.type, label: s.label, config: s.config, onFailure: s.on_failure }),
  updateWorkflowStep: (id, u) => invoke('update_workflow_step', { id, stepType: u.type, label: u.label, config: u.config, onFailure: u.on_failure, stepOrder: u.step_order }),
  deleteWorkflowStep: (id) => invoke('delete_workflow_step', { id }),
  reorderWorkflowSteps: (_, orderedIds) => invoke('reorder_workflow_steps', { orderedIds }),
  runWorkflow: async (wid) => { const id = crypto.randomUUID(); return id },
  cancelWorkflowRun: async () => {},
  getWorkflowRuns: (wid) => invoke<WorkflowRun[]>('get_workflow_runs', { workflowId: wid }),
  getWorkflowStepRuns: (rid) => invoke<WorkflowStepRun[]>('get_workflow_step_runs', { runId: rid }),
  onWorkflowStepStarted: () => {},
  onWorkflowStepCompleted: () => {},
  onWorkflowStepFailed: () => {},
  onWorkflowRunCompleted: () => {},
  onWorkflowRunFailed: () => {},
  offWorkflowListeners: () => {},
  onWorkflowLearned: () => {},
  offWorkflowLearnedListener: () => {},
}
