export interface AgentConfig {
  id: string
  name: string
  type: 'general' | 'researcher' | 'coder' | 'workflow' | 'browser' | 'desktop'
  capabilities: string
  system_prompt?: string
  browser_type?: 'chromium' | 'chrome' | 'firefox' | 'chrome-cdp'
  created_at: string
  updated_at: string
}

export interface Team {
  id: string
  name: string
  description?: string
  created_at: string
  updated_at: string
}

export interface TeamMember {
  id: string
  team_id: string
  name: string
  role: string
  email?: string
  status: 'active' | 'inactive'
  contact_id?: string
  created_at: string
}

export interface Contact {
  id: string
  name: string
  email?: string
  phone?: string
  role?: string
  notes?: string
  created_at: string
  updated_at: string
}

export interface Course {
  id: string
  title: string
  description?: string
  category?: string
  difficulty: 'beginner' | 'intermediate' | 'advanced'
  status: 'not_started' | 'in_progress' | 'completed'
  progress: number
  created_at: string
  updated_at: string
}

export interface Project {
  id: string
  name: string
  description?: string
  status: 'active' | 'completed' | 'archived'
  team_id?: string
  created_at: string
  updated_at: string
}

export interface TodoTask {
  id: string
  title: string
  description?: string
  completed: number
  priority: 'low' | 'medium' | 'high'
  due_date?: string
  project_id?: string
  created_at: string
  updated_at: string
}

export interface CalendarEvent {
  id: string
  type: 'trip' | 'appointment' | 'meeting' | 'birthday'
  title: string
  date: string
  end_date?: string
  time?: string
  location?: string
  notes?: string
  created_at: string
  updated_at: string
}

export interface ItineraryItem {
  id: string
  trip_id: string
  day: number
  time?: string
  activity: string
  location?: string
  notes?: string
  created_at: string
}

export interface FinanceAccount {
  id: string
  name: string
  type: 'checking' | 'savings' | 'credit' | 'investment' | 'cash'
  balance: number
  currency: string
  color: string
  created_at: string
  updated_at: string
}

export interface FinanceTransaction {
  id: string
  account_id: string
  type: 'income' | 'expense' | 'transfer'
  category: string
  description: string
  amount: number
  date: string
  notes: string
  created_at: string
  updated_at: string
}

export interface PortfolioPhoto {
  id: string
  title: string
  description?: string
  file_path: string
  original_name: string
  created_at: string
}

export interface AgentRun {
  id: string
  agent_id: string
  input: string
  output: string
  status: 'running' | 'completed' | 'cancelled' | 'error'
  tokens_input: number
  tokens_output: number
  latency_ms: number
  error: string
  created_at: string
  pinned?: number
  failure_summary?: string
}

export interface ScheduledRun {
  id: string
  agent_id: string
  task: string
  cron_expr: string
  enabled: number
  last_run?: string
  next_run?: string
  created_at: string
}

export interface LastTaskContext {
  task: string
  url: string
  summary: string
  completedAt: string
}

export interface AppSettings {
  anthropicApiKey?: string
  maxSteps?: number
  stepTimeoutSeconds?: number
  defaultStartUrl?: string
  defaultSystemPrompt?: string
  browserType?: 'chromium' | 'chrome' | 'firefox' | 'chrome-cdp'
  lastTaskContext?: LastTaskContext | null
  learnedLessons?: string[]
}

export interface SiteCredential {
  id: string
  site_name: string
  site_url: string
  username: string
  password: string
  notes: string
  created_at: string
  updated_at: string
}

// ── Visual Agent Types ─────────────────────────────────────────

export interface PlanStep {
  index: number           // 1-based
  description: string     // "Navigate to github.com/login"
  doneCriteria: string    // "Login form is visible on screen"
  status: 'pending' | 'active' | 'done' | 'failed'
}

export interface ExecutionPlan {
  totalSteps: number
  steps: PlanStep[]
  currentStepIndex: number  // 0-based index into steps array
}

export interface TaskMemory {
  targetUrl: string
  currentUrl: string
  loginState: 'unknown' | 'logged_in' | 'logged_out'
  captchaDetected: boolean
  lastStablePageDescription: string
  filledFields: Record<string, string>   // { "Email field": "user@example.com" }
  clickedElements: string[]              // last 10 meaningful labels/descriptions
  notes: string[]                        // agent-appended notes, max 10 items
}

export interface BrowserStep {
  runId: string
  type: 'navigate' | 'click' | 'type' | 'scroll' | 'key' |
        'left_click' | 'right_click' | 'double_click' |
        'open_app' | 'run_command' | 'screenshot' |
        'extract_content' | 'thinking' | 'thinking_delta' | 'complete' |
        'click_element' | 'fill_field' | 'wait_for' |
        'mark_step_done' | 'append_memory' | 'handle_popup' |
        'get_clipboard' | 'set_clipboard' |
        'activate_app' | 'get_frontmost_app' |
        'plan_update' | 'human_needed' | 'memory_update' | 'wait' |
        'select_login' | 'get_saved_credentials' | 'recovery' | 'user_message' | 'agent_reply' | 'outcome' |
        'code_editor_write' | 'code_editor_replace_lines' |
        'ask_user' | 'drag' | 'browser_run_js' | 'browser_click_text' | 'browser_fill_field' | 'get_running_apps' | 'inspect_ui' |
        'ask_general_agent' | 'run_desktop_action' | 'take_desktop_screenshot' |
        'read_shared_memory' | 'write_shared_memory' | 'get_shared_memory'
  data: unknown
}

// ── Workflow Types ─────────────────────────────────────────────

export type WorkflowStepType = 'agent' | 'task' | 'condition' | 'delay' | 'notify' | 'transform'

export interface Workflow {
  id: string; name: string; description: string
  trigger_type: 'manual' | 'scheduled'
  trigger_config: string  // JSON
  input_schema: string    // JSON: Array<{name:string; type:string; required:boolean; default?:unknown}>
  enabled: number         // 0|1
  created_at: string; updated_at: string
}

export interface WorkflowStep {
  id: string; workflow_id: string; step_order: number
  type: WorkflowStepType; label: string
  config: string          // JSON — shape varies by type
  on_failure: 'stop' | 'skip' | 'retry'
  created_at: string; updated_at: string
}

export interface WorkflowRun {
  id: string; workflow_id: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  inputs: string; variables: string; error: string
  started_at: string; completed_at: string
}

export interface WorkflowStepRun {
  id: string; run_id: string; step_id: string; step_order: number
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped'
  output: string; error: string; started_at: string; completed_at: string
}

// ── CodeGuard Types ───────────────────────────────────────────

export interface CodeGuardReview {
  id: string
  title: string
  severity: 'critical' | 'warning' | 'suggestion' | 'optimization'
  status: 'pending' | 'approved' | 'applied' | 'dismissed' | 'failed'
  category: 'bug' | 'performance' | 'reliability' | 'ux' | 'security'
  description: string
  affected_files: string   // JSON array
  proposed_diff: string
  old_text: string
  new_text: string
  patch_format: 'unified' | 'search_replace'
  source_run_ids: string   // JSON array
  evidence: string
  applied_at: string
  created_at: string
  updated_at: string
}

export interface CodeGuardScan {
  id: string
  scan_type: 'full' | 'incremental' | 'targeted'
  status: 'running' | 'completed' | 'failed'
  runs_analyzed: number
  findings_count: number
  summary: string
  error: string
  started_at: string
  completed_at: string
}

export interface CodeGuardProposal {
  id: string
  affected_file: string
  old_text: string
  new_text: string
  description: string
  status: 'pending' | 'applied' | 'rejected' | 'error'
  error?: string
}

export interface CodeGuardChatMessage {
  id: string
  conversation_id: string
  role: 'user' | 'assistant'
  content: string
  proposals: CodeGuardProposal[]
  created_at: string
}

export interface CodeGuardConversation {
  id: string
  title: string
  created_at: string
  updated_at: string
}

// ── Pulse Types ──────────────────────────────────────────────

export interface PulseFinding {
  id: string
  source: 'github' | 'npm' | 'ai_research' | 'git_regression' | 'npm_audit' | 'error_pattern' | 'changelog'
  source_url: string
  title: string
  summary: string
  relevance: number
  relevance_reason: string
  affected_file: string
  old_text: string
  new_text: string
  status: 'new' | 'read' | 'applied' | 'dismissed'
  dedup_hash: string
  created_at: string
  updated_at: string
}

export interface PulseCheck {
  id: string
  check_type: 'launch' | 'manual'
  status: 'running' | 'completed' | 'failed'
  findings_count: number
  error: string
  started_at: string
  completed_at: string
}

export interface PulseCreditStats {
  today: { cost: number; tokensIn: number; tokensOut: number; runs: number }
  week: { cost: number; tokensIn: number; tokensOut: number; runs: number }
  month: { cost: number; tokensIn: number; tokensOut: number; runs: number }
  byAgent: Array<{ agent_id: string; cost: number; tokensIn: number; tokensOut: number; runs: number }>
}

// ── Assistant Types ──────────────────────────────────────────

export type AssistantModel = 'claude-haiku-4-5-20251001' | 'claude-sonnet-4-6' | 'claude-opus-4-6'

export interface AssistantFolder {
  id: string; name: string; color: string; sort_order: number; created_at: string
}

export interface AssistantConversation {
  id: string; folder_id: string; title: string; model: AssistantModel; created_at: string; updated_at: string
}

export interface AssistantAttachment {
  type: 'image' | 'pdf' | 'code' | 'video'
  path: string; name: string; mimeType: string
  extractedText?: string; frameCount?: number
}

export interface AssistantToolCall {
  id: string; name: string; input: Record<string, unknown>; output: string
  status: 'pending' | 'running' | 'completed' | 'error' | 'approval_needed'
}

export interface AssistantTerminalCommand {
  id: string; command: string; output: string
  status: 'pending' | 'approved' | 'rejected' | 'completed' | 'error'
}

export interface AssistantMessage {
  id: string; conversation_id: string; role: 'user' | 'assistant'; content: string
  attachments: AssistantAttachment[]; tool_calls: AssistantToolCall[]
  proposals: CodeGuardProposal[]; terminal_commands: AssistantTerminalCommand[]
  created_at: string
}

// ── Chat ──────────────────────────────────────────────────────

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  streaming?: boolean
}

// ── Clarification ─────────────────────────────────────────────

export type ClarificationResult =
  | { needsClarification: false }
  | { needsClarification: true; questions: string[] }

// ── 2FA Progress ──────────────────────────────────────────────

export interface TwoFAProgress {
  runId: string
  phase: 'phase1' | 'phase2' | 'complete'
  remainingMs: number
  twoFAMethod: string
  message: string
}

// ── Agent Advanced Settings ────────────────────────────────────

export interface AgentAdvancedSettings {
  cdpPort: number
  cdpRetryAttempts: number
  cdpHealthIntervalMs: number
  twoFATimeoutMs: number
  twoFAPostLoginMs: number
}

// ── API ───────────────────────────────────────────────────────

export interface WebAgentAPI {
  // Agent
  getAgentConfigs: () => Promise<AgentConfig[]>
  createAgentConfig: (config: Omit<AgentConfig, 'id' | 'created_at' | 'updated_at'>) => Promise<string>
  updateAgentConfig: (id: string, updates: Partial<AgentConfig>) => Promise<void>
  deleteAgentConfig: (id: string) => Promise<void>

  // Teams
  getTeams: () => Promise<Team[]>
  createTeam: (name: string, description?: string) => Promise<string>
  updateTeam: (id: string, updates: Partial<Team>) => Promise<void>
  deleteTeam: (id: string) => Promise<void>
  getTeamMembers: (teamId: string) => Promise<TeamMember[]>
  addTeamMember: (teamId: string, member: Omit<TeamMember, 'id' | 'team_id' | 'created_at'>) => Promise<string>
  removeTeamMember: (id: string) => Promise<void>
  getContactTeams: (contactId: string) => Promise<Team[]>

  // People
  getContacts: () => Promise<Contact[]>
  createContact: (contact: Omit<Contact, 'id' | 'created_at' | 'updated_at'>) => Promise<string>
  updateContact: (id: string, updates: Partial<Contact>) => Promise<void>
  deleteContact: (id: string) => Promise<void>

  // Courses
  getCourses: () => Promise<Course[]>
  createCourse: (course: Omit<Course, 'id' | 'created_at' | 'updated_at' | 'status' | 'progress'>) => Promise<string>
  updateCourse: (id: string, updates: Partial<Course>) => Promise<void>
  deleteCourse: (id: string) => Promise<void>

  // Projects
  getProjects: () => Promise<Project[]>
  createProject: (name: string, description?: string) => Promise<string>
  updateProject: (id: string, updates: Partial<Project>) => Promise<void>
  deleteProject: (id: string) => Promise<void>

  // To-do
  getTasks: () => Promise<TodoTask[]>
  createTask: (task: Omit<TodoTask, 'id' | 'created_at' | 'updated_at'>) => Promise<string>
  updateTask: (id: string, updates: Partial<TodoTask>) => Promise<void>
  deleteTask: (id: string) => Promise<void>
  toggleTask: (id: string) => Promise<void>

  // Agent Runs
  getRecentRuns: () => Promise<AgentRun[]>
  runAgent: (agentId: string, agentName: string, systemPrompt: string, capabilities: string[], input: string) => Promise<string>
  cancelRun: () => Promise<void>
  getRuns: (agentId: string) => Promise<AgentRun[]>
  deleteRun: (id: string) => Promise<void>
  clearAllRuns: () => Promise<void>
  togglePin: (runId: string, pinned: number) => Promise<void>
  exportRun: (runId: string, format: 'json' | 'md') => Promise<string | null>

  // Settings
  getSettings: () => Promise<AppSettings>
  saveSettings: (updates: Partial<AppSettings>) => Promise<void>

  // Streaming events (text agents)
  onRunChunk: (cb: (d: { runId: string; text: string }) => void) => void
  onRunComplete: (cb: (d: { runId: string; tokensIn: number; tokensOut: number; latency: number }) => void) => void
  onRunError: (cb: (d: { runId: string; error: string }) => void) => void
  offRunListeners: () => void

  // Browser view control (no-ops now that Playwright is external, kept for compatibility)
  setBrowserBounds: (b: { x: number; y: number; width: number; height: number }) => Promise<void>
  showBrowser: () => Promise<void>
  hideBrowser: () => Promise<void>
  browserNavigate: (url: string) => Promise<void>
  browserGoBack: () => Promise<void>
  browserGoForward: () => Promise<void>

  // Visual agent tasks
  runBrowserTask: (agentId: string, agentName: string, systemPrompt: string, task: string, browserType?: string, timeoutMinutes?: number) => Promise<string>
  cancelBrowserTask: () => Promise<void>
  resumeBrowserTask: () => Promise<void>
  pauseTask: () => Promise<void>
  sendUserMessage: (msg: string) => Promise<void>
  clarifyTask: (task: string, systemPrompt: string) => Promise<ClarificationResult>
  runDesktopTask: (agentId: string, agentName: string, systemPrompt: string, task: string) => Promise<string>
  cancelDesktopTask: () => Promise<void>
  provideDesktopInput: (input: string) => Promise<void>
  onAgentNeedsInput: (cb: (d: { runId: string; question: string }) => void) => void
  offAgentNeedsInput: () => void
  probeDesktopPermission: () => Promise<{ granted: boolean; screenshot?: string }>
  openScreenSettings: () => Promise<void>
  setBreakpoints: (runId: string, breakpoints: number[]) => Promise<void>

  // Credentials vault
  getCredentials: () => Promise<SiteCredential[]>
  createCredential: (c: Omit<SiteCredential, 'id' | 'created_at' | 'updated_at'>) => Promise<string>
  updateCredential: (id: string, updates: Partial<SiteCredential>) => Promise<void>
  deleteCredential: (id: string) => Promise<void>

  // Visual agent streaming events
  onAgentStep: (cb: (d: { runId: string; type: string; data: unknown }) => void) => void
  onAgentTaskComplete: (cb: (d: { runId: string; tokensIn: number; tokensOut: number; cacheWrite: number; cacheRead: number; costUSD: number; latency: number }) => void) => void
  onAgentTaskError: (cb: (d: { runId: string; error: string }) => void) => void
  onUrlChange: (cb: (d: { url: string }) => void) => void
  onWindowResize: (cb: () => void) => void
  onAgentPlanUpdate: (cb: (d: { runId: string; plan: ExecutionPlan }) => void) => void
  onAgentHumanNeeded: (cb: (d: { runId: string; reason: string }) => void) => void
  onTokenUpdate: (cb: (d: { runId: string; tokensIn: number; tokensOut: number; cacheWrite: number; cacheRead: number; costUSD: number }) => void) => void
  offVisualAgentListeners: () => void
  onScreenPermissionChanged: (cb: (d: { granted: boolean; screenshot?: string }) => void) => void
  offScreenPermissionListener: () => void

  // Chat streaming
  sendChat: (systemPrompt: string, messages: Array<{role: string; content: string}>, runId: string) => Promise<void>
  cancelChat: () => Promise<void>
  onChatChunk: (cb: (chunk: string, runId: string) => void) => void
  onChatComplete: (cb: (tokens: {in: number; out: number}, runId: string) => void) => void
  onChatError: (cb: (error: string, runId: string) => void) => void
  offChatListeners: () => void

  // Schedules
  getSchedules: () => Promise<ScheduledRun[]>
  createSchedule: (s: Omit<ScheduledRun, 'id' | 'created_at'>) => Promise<string>
  deleteSchedule: (id: string) => Promise<void>

  // Calendar
  getCalendarEvents: () => Promise<CalendarEvent[]>
  createCalendarEvent: (event: Omit<CalendarEvent, 'id' | 'created_at' | 'updated_at'>) => Promise<string>
  updateCalendarEvent: (id: string, updates: Partial<CalendarEvent>) => Promise<void>
  deleteCalendarEvent: (id: string) => Promise<void>

  // Trip Itinerary
  getTripItinerary: (tripId: string) => Promise<ItineraryItem[]>
  createItineraryItem: (item: Omit<ItineraryItem, 'id' | 'created_at'>) => Promise<string>
  updateItineraryItem: (id: string, updates: Partial<ItineraryItem>) => Promise<void>
  deleteItineraryItem: (id: string) => Promise<void>
  deleteByTripItinerary: (tripId: string) => Promise<void>

  // Portfolio
  getPortfolioPhotos: () => Promise<PortfolioPhoto[]>
  addPortfolioPhoto: () => Promise<PortfolioPhoto | null>
  readPortfolioPhoto: (id: string) => Promise<string | null>
  deletePortfolioPhoto: (id: string) => Promise<void>

  // Finance
  getFinanceAccounts: () => Promise<FinanceAccount[]>
  createFinanceAccount: (account: Omit<FinanceAccount, 'id' | 'created_at' | 'updated_at'>) => Promise<string>
  updateFinanceAccount: (id: string, updates: Partial<FinanceAccount>) => Promise<void>
  deleteFinanceAccount: (id: string) => Promise<void>
  getFinanceTransactions: () => Promise<FinanceTransaction[]>
  createFinanceTransaction: (tx: Omit<FinanceTransaction, 'id' | 'created_at' | 'updated_at'>) => Promise<string>
  updateFinanceTransaction: (id: string, updates: Partial<FinanceTransaction>) => Promise<void>
  deleteFinanceTransaction: (id: string) => Promise<void>

  // Collaboration memory
  clearCollaborationMemory: () => Promise<void>
  getCollaborationMemory: () => Promise<Record<string, string>>

  // Collaboration subtask events
  onCollaborationSubtaskStarted: (cb: (d: { task: string }) => void) => void
  onCollaborationSubtaskComplete: (cb: () => void) => void
  offCollaborationListeners: () => void

  // Workflows
  getWorkflows: () => Promise<Workflow[]>
  getWorkflow: (id: string) => Promise<Workflow | null>
  createWorkflow: (w: Partial<Workflow>) => Promise<string>
  updateWorkflow: (id: string, updates: Partial<Workflow>) => Promise<void>
  deleteWorkflow: (id: string) => Promise<void>
  getWorkflowSteps: (workflowId: string) => Promise<WorkflowStep[]>
  addWorkflowStep: (workflowId: string, step: Partial<WorkflowStep>) => Promise<string>
  updateWorkflowStep: (id: string, updates: Partial<WorkflowStep>) => Promise<void>
  deleteWorkflowStep: (id: string) => Promise<void>
  reorderWorkflowSteps: (workflowId: string, orderedIds: string[]) => Promise<void>
  runWorkflow: (workflowId: string, inputs: Record<string, unknown>) => Promise<string>
  cancelWorkflowRun: (runId: string) => Promise<void>
  getWorkflowRuns: (workflowId: string) => Promise<WorkflowRun[]>
  getWorkflowStepRuns: (runId: string) => Promise<WorkflowStepRun[]>
  onWorkflowStepStarted: (cb: (d: { runId: string; stepId: string; stepOrder: number }) => void) => void
  onWorkflowStepCompleted: (cb: (d: { runId: string; stepId: string; output: Record<string,unknown> }) => void) => void
  onWorkflowStepFailed: (cb: (d: { runId: string; stepId: string; error: string }) => void) => void
  onWorkflowRunCompleted: (cb: (d: { runId: string }) => void) => void
  onWorkflowRunFailed: (cb: (d: { runId: string; error: string }) => void) => void
  offWorkflowListeners: () => void
  onWorkflowLearned: (cb: (d: { workflowId: string; agentId: string; improved: boolean }) => void) => void
  offWorkflowLearnedListener: () => void

  // Smart Refresh & Replan
  replanAnalyze: (snapshot: unknown, task: string, history: unknown) => Promise<unknown>
  replanBuildPlan: (task: string, snapshot: unknown, analysis: unknown) => Promise<unknown>
  replanSaveHistory: (entry: unknown) => Promise<void>
  replanGetHistory: () => Promise<unknown[]>
  replanUpdateOutcome: (task: string, outcome: 'success' | 'failure') => Promise<void>
  replanReport: () => Promise<string>
  replanLearnFromFailure: (payload: { guidance: string; context: string }) =>
    Promise<{ success: boolean; lesson: string | null }>

  // Workflow Recording Library
  workflowSaveRecording: (r: unknown) => Promise<void>
  workflowGetLibrary: () => Promise<unknown[]>
  workflowDeleteRecording: (id: string) => Promise<void>
  workflowFindSimilar: (task: string, url: string) => Promise<unknown[]>
  workflowReplay: (id: string) => Promise<unknown>
  workflowReport: () => Promise<string>
  workflowExportBackup: () => Promise<void>
  workflowPruneStale: () => Promise<{ pruned: number }>

  // CodeGuard
  codeguardGetReviews: () => Promise<CodeGuardReview[]>
  codeguardGetReview: (id: string) => Promise<CodeGuardReview | null>
  codeguardCreateReview: (r: Partial<CodeGuardReview>) => Promise<string>
  codeguardUpdateReview: (id: string, updates: Partial<CodeGuardReview>) => Promise<void>
  codeguardDeleteReview: (id: string) => Promise<void>
  codeguardDismissReview: (id: string) => Promise<void>
  codeguardGetScans: () => Promise<CodeGuardScan[]>
  codeguardRunScan: (scanType: 'full' | 'incremental' | 'targeted') => Promise<string>
  codeguardApplyPatch: (reviewId: string) => Promise<{ success: boolean; error?: string }>
  codeguardPreviewPatch: (reviewId: string) => Promise<{ success: boolean; preview?: string; error?: string }>
  codeguardRevertPatch: (reviewId: string) => Promise<{ success: boolean; error?: string }>
  codeguardGetSourceFile: (relativePath: string) => Promise<string | null>
  onCodeguardScanProgress: (cb: (d: { scanId: string; message: string; progress: number }) => void) => void
  onCodeguardScanComplete: (cb: (d: { scanId: string; findingsCount: number; summary: string }) => void) => void
  onCodeguardPatchApplied: (cb: (d: { reviewId: string; success: boolean; error?: string }) => void) => void
  offCodeguardListeners: () => void
  offCodeguardPatchListeners: () => void

  // CodeGuard Chat
  codeguardChatSend: (conversationId: string, message: string, history: Array<{role: string; content: string}>) => Promise<void>
  codeguardChatCancel: () => Promise<void>
  codeguardApplyProposal: (affected_file: string, old_text: string, new_text: string) => Promise<{ success: boolean; error?: string }>
  codeguardGetConversations: () => Promise<CodeGuardConversation[]>
  codeguardCreateConversation: () => Promise<string>
  codeguardDeleteConversation: (id: string) => Promise<void>
  codeguardGetChatMessages: (conversationId: string) => Promise<CodeGuardChatMessage[]>
  onCodeguardChatChunk: (cb: (chunk: string) => void) => void
  onCodeguardChatProposal: (cb: (proposal: CodeGuardProposal) => void) => void
  onCodeguardChatComplete: (cb: (tokens: { in: number; out: number }) => void) => void
  onCodeguardChatError: (cb: (error: string) => void) => void
  offCodeguardChatListeners: () => void

  // Pulse
  pulseGetFindings: () => Promise<PulseFinding[]>
  pulseUpdateFinding: (id: string, updates: Partial<PulseFinding>) => Promise<void>
  pulseDismissFinding: (id: string) => Promise<void>
  pulseRunCheck: (checkType: string) => Promise<string>
  pulseApplyPatch: (findingId: string) => Promise<{ success: boolean; error?: string; needsNpmInstall?: boolean }>
  pulseRunNpmInstall: () => Promise<{ success: boolean; output?: string; error?: string }>
  pulseGetCreditStats: () => Promise<PulseCreditStats>
  pulseCheckOnLaunch: () => Promise<string | null>
  onPulseCheckProgress: (cb: (d: { checkId: string; message: string; progress: number }) => void) => void
  onPulseCheckComplete: (cb: (d: { checkId: string; findingsCount: number; summary: string }) => void) => void
  onPulsePatchApplied: (cb: (d: { findingId: string; success: boolean; error?: string }) => void) => void
  offPulseListeners: () => void

  // Assistant
  assistantGetFolders: () => Promise<AssistantFolder[]>
  assistantCreateFolder: (name: string, color?: string) => Promise<string>
  assistantDeleteFolder: (id: string) => Promise<void>
  assistantGetConversations: () => Promise<AssistantConversation[]>
  assistantCreateConversation: (model?: string, folderId?: string) => Promise<string>
  assistantDeleteConversation: (id: string) => Promise<void>
  assistantGetMessages: (conversationId: string) => Promise<AssistantMessage[]>
  assistantSendMessage: (conversationId: string, message: string, attachmentPaths?: string[]) => Promise<void>
  assistantCancelChat: () => Promise<void>
  assistantUploadFile: (conversationId: string, filePath: string) => Promise<AssistantAttachment>
  assistantCaptureScreenshot: (conversationId: string) => Promise<AssistantAttachment>
  assistantApproveTerminal: (commandId: string) => Promise<void>
  assistantRejectTerminal: (commandId: string) => Promise<void>
  assistantApplyProposal: (file: string, old_text: string, new_text: string) => Promise<{ success: boolean; error?: string }>
  onAssistantChunk: (cb: (chunk: string) => void) => void
  onAssistantToolCall: (cb: (tc: AssistantToolCall) => void) => void
  onAssistantProposal: (cb: (p: CodeGuardProposal) => void) => void
  onAssistantTerminal: (cb: (cmd: AssistantTerminalCommand) => void) => void
  onAssistantComplete: (cb: (tokens: { in: number; out: number }) => void) => void
  onAssistantError: (cb: (error: string) => void) => void
  offAssistantListeners: () => void

  // 2FA live countdown
  onTwoFAProgress: (cb: (d: TwoFAProgress) => void) => void
  offTwoFAProgress: () => void

  // Agent Advanced Settings
  getAgentSettings: () => Promise<AgentAdvancedSettings>
  saveAgentSettings: (s: Partial<AgentAdvancedSettings>) => Promise<void>

  // Sub-agent & orchestrator
  spawnSubAgent: (parentRunId: string, spec: unknown) => Promise<{ success: boolean; result?: string; error?: string }>
  cancelSubAgent: (subRunId: string) => Promise<{ success: boolean }>
  getSubAgentStatus: (subRunId: string) => Promise<unknown>
  getActiveAgents: () => Promise<unknown[]>
  getSubAgentHistory: (limit?: number) => Promise<unknown[]>
  getSubAgentResources: () => Promise<{ activeCount: number; queueLength: number; agents: unknown[] }>
  startSearch: (query: string, options?: { parentRunId?: string; maxIterations?: number }) => Promise<{ success: boolean; result?: unknown; error?: string }>
  cancelSearch: (searchId: string) => Promise<{ success: boolean }>
  getRecentSearches: (limit?: number) => Promise<unknown[]>
  runOrchestratedTask: (task: string, options?: { skipAnalysis?: boolean }) => Promise<{ success: boolean; result?: unknown; error?: string }>
  cancelOrchestratedTask: (planId: string) => Promise<{ success: boolean }>
  analyzeTaskComplexity: (task: string) => Promise<{ success: boolean; plan?: unknown; error?: string }>
}

declare global {
  interface Window {
    api: WebAgentAPI
    electron: unknown
  }
}
