import { contextBridge, ipcRenderer } from 'electron'

const api = {
  // Agent
  getAgentConfigs: () => ipcRenderer.invoke('agent:getConfigs'),
  createAgentConfig: (config: unknown) => ipcRenderer.invoke('agent:createConfig', config),
  updateAgentConfig: (id: string, updates: unknown) => ipcRenderer.invoke('agent:updateConfig', id, updates),
  deleteAgentConfig: (id: string) => ipcRenderer.invoke('agent:deleteConfig', id),

  // Teams
  getTeams: () => ipcRenderer.invoke('teams:getAll'),
  createTeam: (name: string, description?: string) => ipcRenderer.invoke('teams:create', name, description),
  updateTeam: (id: string, updates: unknown) => ipcRenderer.invoke('teams:update', id, updates),
  deleteTeam: (id: string) => ipcRenderer.invoke('teams:delete', id),
  getTeamMembers: (teamId: string) => ipcRenderer.invoke('teams:getMembers', teamId),
  addTeamMember: (teamId: string, member: unknown) => ipcRenderer.invoke('teams:addMember', teamId, member),
  removeTeamMember: (id: string) => ipcRenderer.invoke('teams:removeMember', id),
  getContactTeams: (contactId: string) => ipcRenderer.invoke('teams:getByContact', contactId),

  // People
  getContacts: () => ipcRenderer.invoke('people:getAll'),
  createContact: (contact: unknown) => ipcRenderer.invoke('people:create', contact),
  updateContact: (id: string, updates: unknown) => ipcRenderer.invoke('people:update', id, updates),
  deleteContact: (id: string) => ipcRenderer.invoke('people:delete', id),

  // Courses
  getCourses: () => ipcRenderer.invoke('courses:getAll'),
  createCourse: (course: unknown) => ipcRenderer.invoke('courses:create', course),
  updateCourse: (id: string, updates: unknown) => ipcRenderer.invoke('courses:update', id, updates),
  deleteCourse: (id: string) => ipcRenderer.invoke('courses:delete', id),

  // Projects
  getProjects: () => ipcRenderer.invoke('projects:getAll'),
  createProject: (name: string, description?: string) => ipcRenderer.invoke('projects:create', name, description),
  updateProject: (id: string, updates: unknown) => ipcRenderer.invoke('projects:update', id, updates),
  deleteProject: (id: string) => ipcRenderer.invoke('projects:delete', id),

  // To-do
  getTasks: () => ipcRenderer.invoke('todo:getAll'),
  createTask: (task: unknown) => ipcRenderer.invoke('todo:create', task),
  updateTask: (id: string, updates: unknown) => ipcRenderer.invoke('todo:update', id, updates),
  deleteTask: (id: string) => ipcRenderer.invoke('todo:delete', id),
  toggleTask: (id: string) => ipcRenderer.invoke('todo:toggle', id),

  // Agent Runs
  getRecentRuns: () => ipcRenderer.invoke('agent:getRecentRuns'),
  runAgent: (agentId: string, agentName: string, systemPrompt: string, capabilities: string[], input: string) =>
    ipcRenderer.invoke('agent:run', agentId, agentName, systemPrompt, capabilities, input),
  cancelRun: () => ipcRenderer.invoke('agent:cancelRun'),
  getRuns: (agentId: string) => ipcRenderer.invoke('agent:getRuns', agentId),
  deleteRun: (id: string) => ipcRenderer.invoke('agent:deleteRun', id),
  clearAllRuns: () => ipcRenderer.invoke('agent:clearAllRuns'),
  togglePin: (runId: string, pinned: number) => ipcRenderer.invoke('agent:togglePin', runId, pinned),
  exportRun: (runId: string, format: 'json' | 'md') => ipcRenderer.invoke('agent:exportRun', runId, format),

  // Settings
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (updates: unknown) => ipcRenderer.invoke('settings:set', updates),

  // Streaming events (text agents)
  onRunChunk: (cb: (d: { runId: string; text: string }) => void) =>
    ipcRenderer.on('agent:runChunk', (_e, d) => cb(d)),
  onRunComplete: (cb: (d: { runId: string; tokensIn: number; tokensOut: number; latency: number }) => void) =>
    ipcRenderer.on('agent:runComplete', (_e, d) => cb(d)),
  onRunError: (cb: (d: { runId: string; error: string }) => void) =>
    ipcRenderer.on('agent:runError', (_e, d) => cb(d)),
  offRunListeners: () => {
    ipcRenderer.removeAllListeners('agent:runChunk')
    ipcRenderer.removeAllListeners('agent:runComplete')
    ipcRenderer.removeAllListeners('agent:runError')
  },

  // Browser view control (no-ops for Playwright external browser, kept for API compat)
  setBrowserBounds: (b: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('browser:setBounds', b),
  showBrowser: () => ipcRenderer.invoke('browser:show'),
  hideBrowser: () => ipcRenderer.invoke('browser:hide'),
  browserNavigate: (url: string) => ipcRenderer.invoke('browser:navigate', url),
  browserGoBack: () => ipcRenderer.invoke('browser:goBack'),
  browserGoForward: () => ipcRenderer.invoke('browser:goForward'),

  // Visual agent tasks
  runBrowserTask: (agentId: string, agentName: string, systemPrompt: string, task: string, browserType?: string, timeoutMinutes?: number) =>
    ipcRenderer.invoke('browser:runTask', agentId, agentName, systemPrompt, task, browserType, timeoutMinutes),
  cancelBrowserTask: () => ipcRenderer.invoke('browser:cancelTask'),
  resumeBrowserTask: () => ipcRenderer.invoke('browser:resumeTask'),
  pauseTask: () => ipcRenderer.invoke('browser:pauseTask'),
  sendUserMessage: (msg: string) => ipcRenderer.invoke('browser:sendUserMessage', msg),
  clarifyTask: (task: string, systemPrompt: string) =>
    ipcRenderer.invoke('browser:clarifyTask', task, systemPrompt),
  runDesktopTask: (agentId: string, agentName: string, systemPrompt: string, task: string) =>
    ipcRenderer.invoke('desktop:runTask', agentId, agentName, systemPrompt, task),
  cancelDesktopTask: () => ipcRenderer.invoke('desktop:cancelTask'),
  provideDesktopInput: (input: string) => ipcRenderer.invoke('desktop:provideInput', input),
  onAgentNeedsInput: (cb: (d: { runId: string; question: string }) => void) =>
    ipcRenderer.on('agent:needsInput', (_e, d) => cb(d)),
  offAgentNeedsInput: () => ipcRenderer.removeAllListeners('agent:needsInput'),
  probeDesktopPermission: () => ipcRenderer.invoke('desktop:probePermission'),
  openScreenSettings: () => ipcRenderer.invoke('desktop:openScreenSettings'),
  setBreakpoints: (runId: string, breakpoints: number[]) => ipcRenderer.invoke('browser:setBreakpoints', runId, breakpoints),

  // Credentials vault
  getCredentials: () => ipcRenderer.invoke('credentials:getAll'),
  createCredential: (c: unknown) => ipcRenderer.invoke('credentials:create', c),
  updateCredential: (id: string, updates: unknown) => ipcRenderer.invoke('credentials:update', id, updates),
  deleteCredential: (id: string) => ipcRenderer.invoke('credentials:delete', id),

  // Visual agent streaming events
  onAgentStep: (cb: (d: { runId: string; type: string; data: unknown }) => void) =>
    ipcRenderer.on('agent:step', (_e, d) => cb(d)),
  onAgentTaskComplete: (cb: (d: { runId: string; tokensIn: number; tokensOut: number; cacheWrite: number; cacheRead: number; costUSD: number; latency: number }) => void) =>
    ipcRenderer.on('agent:taskComplete', (_e, d) => cb(d)),
  onAgentTaskError: (cb: (d: { runId: string; error: string }) => void) =>
    ipcRenderer.on('agent:taskError', (_e, d) => cb(d)),
  onUrlChange: (cb: (d: { url: string }) => void) =>
    ipcRenderer.on('browser:urlChange', (_e, d) => cb(d)),
  onWindowResize: (cb: () => void) =>
    ipcRenderer.on('window:resize', () => cb()),
  onAgentPlanUpdate: (cb: (d: { runId: string; plan: unknown }) => void) =>
    ipcRenderer.on('agent:planUpdate', (_e, d) => cb(d)),
  onAgentHumanNeeded: (cb: (d: { runId: string; reason: string }) => void) =>
    ipcRenderer.on('agent:humanNeeded', (_e, d) => cb(d)),
  onTokenUpdate: (cb: (d: { runId: string; tokensIn: number; tokensOut: number; cacheWrite: number; cacheRead: number; costUSD: number }) => void) =>
    ipcRenderer.on('agent:tokenUpdate', (_e, d) => cb(d)),
  offVisualAgentListeners: () => {
    ipcRenderer.removeAllListeners('agent:step')
    ipcRenderer.removeAllListeners('agent:taskComplete')
    ipcRenderer.removeAllListeners('agent:taskError')
    ipcRenderer.removeAllListeners('browser:urlChange')
    ipcRenderer.removeAllListeners('window:resize')
    ipcRenderer.removeAllListeners('agent:planUpdate')
    ipcRenderer.removeAllListeners('agent:humanNeeded')
    ipcRenderer.removeAllListeners('agent:tokenUpdate')
  },

  // Fix 2: auto-transition when polling detects permission granted
  onScreenPermissionChanged: (cb: (d: { granted: boolean; screenshot?: string }) => void) =>
    ipcRenderer.on('permission:screenCaptureChanged', (_e, d) => cb(d)),
  offScreenPermissionListener: () =>
    ipcRenderer.removeAllListeners('permission:screenCaptureChanged'),

  // Schedules
  getSchedules: () => ipcRenderer.invoke('schedule:getAll'),
  createSchedule: (s: unknown) => ipcRenderer.invoke('schedule:create', s),
  deleteSchedule: (id: string) => ipcRenderer.invoke('schedule:delete', id),

  // Chat streaming
  sendChat: (systemPrompt: string, messages: Array<{role: string; content: string}>, runId: string) =>
    ipcRenderer.invoke('agent:chatStream', systemPrompt, messages, runId),
  cancelChat: () => ipcRenderer.invoke('agent:cancelChat'),
  onChatChunk: (cb: (chunk: string, runId: string) => void) =>
    ipcRenderer.on('chat:chunk', (_e, chunk, runId) => cb(chunk, runId)),
  onChatComplete: (cb: (tokens: {in: number; out: number}, runId: string) => void) =>
    ipcRenderer.on('chat:complete', (_e, tokens, runId) => cb(tokens, runId)),
  onChatError: (cb: (error: string, runId: string) => void) =>
    ipcRenderer.on('chat:error', (_e, error, runId) => cb(error, runId)),
  offChatListeners: () => {
    ipcRenderer.removeAllListeners('chat:chunk')
    ipcRenderer.removeAllListeners('chat:complete')
    ipcRenderer.removeAllListeners('chat:error')
  },

  // Calendar
  getCalendarEvents: () => ipcRenderer.invoke('calendar:getAll'),
  createCalendarEvent: (event: unknown) => ipcRenderer.invoke('calendar:create', event),
  updateCalendarEvent: (id: string, updates: unknown) => ipcRenderer.invoke('calendar:update', id, updates),
  deleteCalendarEvent: (id: string) => ipcRenderer.invoke('calendar:delete', id),

  // Trip Itinerary
  getTripItinerary: (tripId: string) => ipcRenderer.invoke('itinerary:getByTrip', tripId),
  createItineraryItem: (item: unknown) => ipcRenderer.invoke('itinerary:create', item),
  updateItineraryItem: (id: string, updates: unknown) => ipcRenderer.invoke('itinerary:update', id, updates),
  deleteItineraryItem: (id: string) => ipcRenderer.invoke('itinerary:delete', id),
  deleteByTripItinerary: (tripId: string) => ipcRenderer.invoke('itinerary:deleteByTrip', tripId),

  // Portfolio
  getPortfolioPhotos: () => ipcRenderer.invoke('portfolio:getAll'),
  addPortfolioPhoto: () => ipcRenderer.invoke('portfolio:addPhoto'),
  readPortfolioPhoto: (id: string) => ipcRenderer.invoke('portfolio:readPhoto', id),
  deletePortfolioPhoto: (id: string) => ipcRenderer.invoke('portfolio:deletePhoto', id),

  // Finance
  getFinanceAccounts: () => ipcRenderer.invoke('finance:getAccounts'),
  createFinanceAccount: (account: unknown) => ipcRenderer.invoke('finance:createAccount', account),
  updateFinanceAccount: (id: string, updates: unknown) => ipcRenderer.invoke('finance:updateAccount', id, updates),
  deleteFinanceAccount: (id: string) => ipcRenderer.invoke('finance:deleteAccount', id),
  getFinanceTransactions: () => ipcRenderer.invoke('finance:getTransactions'),
  createFinanceTransaction: (tx: unknown) => ipcRenderer.invoke('finance:createTransaction', tx),
  updateFinanceTransaction: (id: string, updates: unknown) => ipcRenderer.invoke('finance:updateTransaction', id, updates),
  deleteFinanceTransaction: (id: string) => ipcRenderer.invoke('finance:deleteTransaction', id),

  // Collaboration memory
  clearCollaborationMemory: () => ipcRenderer.invoke('collaboration:clearMemory'),
  getCollaborationMemory: () => ipcRenderer.invoke('collaboration:getMemory'),

  // Collaboration subtask events
  onCollaborationSubtaskStarted: (cb: (d: { task: string }) => void) =>
    ipcRenderer.on('collaboration:subtaskStarted', (_e, d) => cb(d)),
  onCollaborationSubtaskComplete: (cb: () => void) =>
    ipcRenderer.on('collaboration:subtaskComplete', () => cb()),
  offCollaborationListeners: () => {
    ipcRenderer.removeAllListeners('collaboration:subtaskStarted')
    ipcRenderer.removeAllListeners('collaboration:subtaskComplete')
  },

  // Workflows
  getWorkflows: () => ipcRenderer.invoke('workflow:getAll'),
  getWorkflow: (id: string) => ipcRenderer.invoke('workflow:getById', id),
  createWorkflow: (w: unknown) => ipcRenderer.invoke('workflow:create', w),
  updateWorkflow: (id: string, u: unknown) => ipcRenderer.invoke('workflow:update', id, u),
  deleteWorkflow: (id: string) => ipcRenderer.invoke('workflow:delete', id),
  getWorkflowSteps: (wid: string) => ipcRenderer.invoke('workflow:getSteps', wid),
  addWorkflowStep: (wid: string, s: unknown) => ipcRenderer.invoke('workflow:addStep', wid, s),
  updateWorkflowStep: (id: string, u: unknown) => ipcRenderer.invoke('workflow:updateStep', id, u),
  deleteWorkflowStep: (id: string) => ipcRenderer.invoke('workflow:deleteStep', id),
  reorderWorkflowSteps: (wid: string, ids: string[]) => ipcRenderer.invoke('workflow:reorderSteps', wid, ids),
  runWorkflow: (wid: string, inputs: unknown) => ipcRenderer.invoke('workflow:run', wid, inputs),
  cancelWorkflowRun: (rid: string) => ipcRenderer.invoke('workflow:cancelRun', rid),
  getWorkflowRuns: (wid: string) => ipcRenderer.invoke('workflow:getRuns', wid),
  getWorkflowStepRuns: (rid: string) => ipcRenderer.invoke('workflow:getStepRuns', rid),

  onWorkflowStepStarted: (cb: (d: { runId: string; stepId: string; stepOrder: number }) => void) =>
    ipcRenderer.on('workflow:stepStarted', (_e, d) => cb(d)),
  onWorkflowStepCompleted: (cb: (d: { runId: string; stepId: string; output: Record<string,unknown> }) => void) =>
    ipcRenderer.on('workflow:stepCompleted', (_e, d) => cb(d)),
  onWorkflowStepFailed: (cb: (d: { runId: string; stepId: string; error: string }) => void) =>
    ipcRenderer.on('workflow:stepFailed', (_e, d) => cb(d)),
  onWorkflowRunCompleted: (cb: (d: { runId: string }) => void) =>
    ipcRenderer.on('workflow:runCompleted', (_e, d) => cb(d)),
  onWorkflowRunFailed: (cb: (d: { runId: string; error: string }) => void) =>
    ipcRenderer.on('workflow:runFailed', (_e, d) => cb(d)),
  offWorkflowListeners: () => {
    ;['workflow:stepStarted', 'workflow:stepCompleted', 'workflow:stepFailed',
      'workflow:runCompleted', 'workflow:runFailed']
      .forEach(ch => ipcRenderer.removeAllListeners(ch))
  },

  onWorkflowLearned: (cb: (d: { workflowId: string; agentId: string; improved: boolean }) => void) =>
    ipcRenderer.on('workflow:learned', (_e, d) => cb(d)),
  offWorkflowLearnedListener: () => ipcRenderer.removeAllListeners('workflow:learned'),

  // Smart Refresh & Replan
  replanAnalyze: (snapshot: unknown, task: string, history: unknown) =>
    ipcRenderer.invoke('replan:analyze', snapshot, task, history),
  replanBuildPlan: (task: string, snapshot: unknown, analysis: unknown) =>
    ipcRenderer.invoke('replan:buildPlan', task, snapshot, analysis),
  replanSaveHistory: (entry: unknown) => ipcRenderer.invoke('replan:saveHistory', entry),
  replanGetHistory: () => ipcRenderer.invoke('replan:getHistory'),
  replanUpdateOutcome: (task: string, outcome: 'success' | 'failure') =>
    ipcRenderer.invoke('replan:updateOutcome', task, outcome),
  replanReport: () => ipcRenderer.invoke('replan:report'),
  replanLearnFromFailure: (payload: { guidance: string; context: string }) =>
    ipcRenderer.invoke('replan:learnFromFailure', payload),

  // Workflow Recording Library
  workflowSaveRecording: (r: unknown) => ipcRenderer.invoke('workflow:saveRecording', r),
  workflowGetLibrary: () => ipcRenderer.invoke('workflow:getLibrary'),
  workflowDeleteRecording: (id: string) => ipcRenderer.invoke('workflow:deleteRecording', id),
  workflowFindSimilar: (task: string, url: string) => ipcRenderer.invoke('workflow:findSimilar', task, url),
  workflowReplay: (id: string) => ipcRenderer.invoke('workflow:replay', id),
  workflowReport: () => ipcRenderer.invoke('workflow:report'),
  workflowExportBackup: () => ipcRenderer.invoke('workflow:exportBackup'),
  workflowPruneStale: () => ipcRenderer.invoke('workflow:pruneStale'),

  // CodeGuard
  codeguardGetReviews: () => ipcRenderer.invoke('codeguard:getReviews'),
  codeguardGetReview: (id: string) => ipcRenderer.invoke('codeguard:getReview', id),
  codeguardCreateReview: (r: unknown) => ipcRenderer.invoke('codeguard:createReview', r),
  codeguardUpdateReview: (id: string, updates: unknown) => ipcRenderer.invoke('codeguard:updateReview', id, updates),
  codeguardDeleteReview: (id: string) => ipcRenderer.invoke('codeguard:deleteReview', id),
  codeguardDismissReview: (id: string) => ipcRenderer.invoke('codeguard:dismissReview', id),
  codeguardGetScans: () => ipcRenderer.invoke('codeguard:getScans'),
  codeguardRunScan: (scanType: string) => ipcRenderer.invoke('codeguard:runScan', scanType),
  codeguardApplyPatch: (reviewId: string) => ipcRenderer.invoke('codeguard:applyPatch', reviewId),
  codeguardPreviewPatch: (reviewId: string) => ipcRenderer.invoke('codeguard:previewPatch', reviewId),
  codeguardRevertPatch: (reviewId: string) => ipcRenderer.invoke('codeguard:revertPatch', reviewId),
  codeguardGetSourceFile: (relativePath: string) => ipcRenderer.invoke('codeguard:getSourceFile', relativePath),
  onCodeguardScanProgress: (cb: (d: { scanId: string; message: string; progress: number }) => void) =>
    ipcRenderer.on('codeguard:scanProgress', (_e, d) => cb(d)),
  onCodeguardScanComplete: (cb: (d: { scanId: string; findingsCount: number; summary: string }) => void) =>
    ipcRenderer.on('codeguard:scanComplete', (_e, d) => cb(d)),
  onCodeguardPatchApplied: (cb: (d: { reviewId: string; success: boolean; error?: string }) => void) =>
    ipcRenderer.on('codeguard:patchApplied', (_e, d) => cb(d)),
  offCodeguardListeners: () => {
    ipcRenderer.removeAllListeners('codeguard:scanProgress')
    ipcRenderer.removeAllListeners('codeguard:scanComplete')
    ipcRenderer.removeAllListeners('codeguard:patchApplied')
  },
  offCodeguardPatchListeners: () => {
    ipcRenderer.removeAllListeners('codeguard:patchApplied')
  },

  // CodeGuard Chat
  codeguardChatSend: (conversationId: string, message: string, history: Array<{role: string; content: string}>) =>
    ipcRenderer.invoke('codeguard:chatSend', conversationId, message, history),
  codeguardChatCancel: () => ipcRenderer.invoke('codeguard:chatCancel'),
  codeguardApplyProposal: (affected_file: string, old_text: string, new_text: string) =>
    ipcRenderer.invoke('codeguard:applyProposal', affected_file, old_text, new_text),
  codeguardGetConversations: () => ipcRenderer.invoke('codeguard:getConversations'),
  codeguardCreateConversation: () => ipcRenderer.invoke('codeguard:createConversation'),
  codeguardDeleteConversation: (id: string) => ipcRenderer.invoke('codeguard:deleteConversation', id),
  codeguardGetChatMessages: (conversationId: string) => ipcRenderer.invoke('codeguard:getChatMessages', conversationId),
  onCodeguardChatChunk: (cb: (chunk: string) => void) =>
    ipcRenderer.on('codeguard:chatChunk', (_e, chunk) => cb(chunk)),
  onCodeguardChatProposal: (cb: (proposal: unknown) => void) =>
    ipcRenderer.on('codeguard:chatProposal', (_e, proposal) => cb(proposal)),
  onCodeguardChatComplete: (cb: (tokens: {in: number; out: number}) => void) =>
    ipcRenderer.on('codeguard:chatComplete', (_e, tokens) => cb(tokens)),
  onCodeguardChatError: (cb: (error: string) => void) =>
    ipcRenderer.on('codeguard:chatError', (_e, error) => cb(error)),
  offCodeguardChatListeners: () => {
    ipcRenderer.removeAllListeners('codeguard:chatChunk')
    ipcRenderer.removeAllListeners('codeguard:chatProposal')
    ipcRenderer.removeAllListeners('codeguard:chatComplete')
    ipcRenderer.removeAllListeners('codeguard:chatError')
  },

  // Pulse
  pulseGetFindings: () => ipcRenderer.invoke('pulse:getFindings'),
  pulseUpdateFinding: (id: string, updates: unknown) => ipcRenderer.invoke('pulse:updateFinding', id, updates),
  pulseDismissFinding: (id: string) => ipcRenderer.invoke('pulse:dismissFinding', id),
  pulseRunCheck: (checkType: string) => ipcRenderer.invoke('pulse:runCheck', checkType),
  pulseApplyPatch: (findingId: string) => ipcRenderer.invoke('pulse:applyPatch', findingId),
  pulseRunNpmInstall: () => ipcRenderer.invoke('pulse:runNpmInstall'),
  pulseRunFullPipeline: (findingId: string) => ipcRenderer.invoke('pulse:runFullPipeline', findingId),
  onPulsePipelineProgress: (cb: (d: { step: string; message: string }) => void) =>
    ipcRenderer.on('pulse:pipelineProgress', (_e, d) => cb(d)),
  pulseGetCreditStats: () => ipcRenderer.invoke('pulse:getCreditStats'),
  pulseCheckOnLaunch: () => ipcRenderer.invoke('pulse:checkOnLaunch'),
  onPulseCheckProgress: (cb: (d: { checkId: string; message: string; progress: number }) => void) =>
    ipcRenderer.on('pulse:checkProgress', (_e, d) => cb(d)),
  onPulseCheckComplete: (cb: (d: { checkId: string; findingsCount: number; summary: string }) => void) =>
    ipcRenderer.on('pulse:checkComplete', (_e, d) => cb(d)),
  onPulsePatchApplied: (cb: (d: { findingId: string; success: boolean; error?: string }) => void) =>
    ipcRenderer.on('pulse:patchApplied', (_e, d) => cb(d)),
  pulseGetCreditHistory: (days?: number) => ipcRenderer.invoke('pulse:getCreditHistory', days),
  pulseGetBudgetAlerts: (dailyLimit?: number, monthlyLimit?: number) => ipcRenderer.invoke('pulse:getBudgetAlerts', dailyLimit, monthlyLimit),
  pulseGetTrends: () => ipcRenderer.invoke('pulse:getTrends'),
  onPulseNewFindings: (cb: (d: { count: number }) => void) =>
    ipcRenderer.on('pulse:newFindings', (_e, d) => cb(d)),
  offPulseListeners: () => {
    ipcRenderer.removeAllListeners('pulse:checkProgress')
    ipcRenderer.removeAllListeners('pulse:checkComplete')
    ipcRenderer.removeAllListeners('pulse:patchApplied')
    ipcRenderer.removeAllListeners('pulse:newFindings')
    ipcRenderer.removeAllListeners('pulse:pipelineProgress')
  },

  // Assistant
  assistantGetFolders: () => ipcRenderer.invoke('assistant:getFolders'),
  assistantCreateFolder: (name: string, color?: string) => ipcRenderer.invoke('assistant:createFolder', name, color),
  assistantDeleteFolder: (id: string) => ipcRenderer.invoke('assistant:deleteFolder', id),
  assistantGetConversations: () => ipcRenderer.invoke('assistant:getConversations'),
  assistantCreateConversation: (model?: string, folderId?: string) => ipcRenderer.invoke('assistant:createConversation', model, folderId),
  assistantDeleteConversation: (id: string) => ipcRenderer.invoke('assistant:deleteConversation', id),
  assistantGetMessages: (conversationId: string) => ipcRenderer.invoke('assistant:getMessages', conversationId),
  assistantSendMessage: (conversationId: string, message: string, attachmentPaths?: string[]) => ipcRenderer.invoke('assistant:sendMessage', conversationId, message, attachmentPaths),
  assistantCancelChat: () => ipcRenderer.invoke('assistant:cancelChat'),
  assistantUploadFile: (conversationId: string, filePath: string) => ipcRenderer.invoke('assistant:uploadFile', conversationId, filePath),
  assistantCaptureScreenshot: (conversationId: string) => ipcRenderer.invoke('assistant:captureScreenshot', conversationId),
  assistantApproveTerminal: (commandId: string) => ipcRenderer.invoke('assistant:approveTerminal', commandId),
  assistantRejectTerminal: (commandId: string) => ipcRenderer.invoke('assistant:rejectTerminal', commandId),
  assistantApplyProposal: (file: string, old_text: string, new_text: string) => ipcRenderer.invoke('assistant:applyProposal', file, old_text, new_text),
  onAssistantChunk: (cb: (chunk: string) => void) => ipcRenderer.on('assistant:chunk', (_e, chunk) => cb(chunk)),
  onAssistantToolCall: (cb: (tc: unknown) => void) => ipcRenderer.on('assistant:toolCall', (_e, tc) => cb(tc)),
  onAssistantProposal: (cb: (p: unknown) => void) => ipcRenderer.on('assistant:proposal', (_e, p) => cb(p)),
  onAssistantTerminal: (cb: (cmd: unknown) => void) => ipcRenderer.on('assistant:terminal', (_e, cmd) => cb(cmd)),
  onAssistantComplete: (cb: (tokens: { in: number; out: number }) => void) => ipcRenderer.on('assistant:complete', (_e, tokens) => cb(tokens)),
  onAssistantError: (cb: (error: string) => void) => ipcRenderer.on('assistant:error', (_e, error) => cb(error)),
  offAssistantListeners: () => {
    ;['assistant:chunk', 'assistant:toolCall', 'assistant:proposal', 'assistant:terminal', 'assistant:complete', 'assistant:error'].forEach(ch => ipcRenderer.removeAllListeners(ch))
  },

  // Agent Advanced Settings
  getAgentSettings: () => ipcRenderer.invoke('agentSettings:get'),
  saveAgentSettings: (s: unknown) => ipcRenderer.invoke('agentSettings:save', s),

  // 2FA live countdown
  onTwoFAProgress: (cb: (d: { phase: string; remainingMs: number; twoFAMethod: string; message: string; runId: string }) => void) =>
    ipcRenderer.on('agent:twoFAProgress', (_e, d) => cb(d)),
  offTwoFAProgress: () => ipcRenderer.removeAllListeners('agent:twoFAProgress'),

  // Sub-agent & orchestrator
  spawnSubAgent: (parentRunId: string, spec: unknown) => ipcRenderer.invoke('subagent:spawn', parentRunId, spec),
  cancelSubAgent: (subRunId: string) => ipcRenderer.invoke('subagent:cancel', subRunId),
  getSubAgentStatus: (subRunId: string) => ipcRenderer.invoke('subagent:status', subRunId),
  getActiveAgents: () => ipcRenderer.invoke('subagent:getActive'),
  getSubAgentHistory: (limit?: number) => ipcRenderer.invoke('subagent:getHistory', limit),
  getSubAgentResources: () => ipcRenderer.invoke('subagent:getResources'),
  startSearch: (query: string, options?: unknown) => ipcRenderer.invoke('search:start', query, options),
  cancelSearch: (searchId: string) => ipcRenderer.invoke('search:cancel', searchId),
  getRecentSearches: (limit?: number) => ipcRenderer.invoke('search:getRecent', limit),
  runOrchestratedTask: (task: string, options?: unknown) => ipcRenderer.invoke('orchestrator:runTask', task, options),
  cancelOrchestratedTask: (planId: string) => ipcRenderer.invoke('orchestrator:cancel', planId),
  analyzeTaskComplexity: (task: string) => ipcRenderer.invoke('orchestrator:analyzeTask', task),
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (e) {
    console.error(e)
  }
} else {
  // @ts-expect-error fallback for non-isolated context
  window.api = api
}
