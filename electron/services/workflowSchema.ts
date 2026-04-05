export interface RecordedStep {
  id: string
  stepNumber: number
  toolName: string                    // click_element, fill_field, navigate, etc.
  toolInput: Record<string, unknown>  // full input sent to the tool
  primarySelector?: string            // best selector found
  selectorFallbacks: string[]         // ordered alternatives
  screenshotBefore?: string           // base64 JPEG
  screenshotAfter?: string
  timingMs: number                    // wall-clock duration of tool execution
  result: string                      // tool result text
  url: string                         // page URL when step ran
  frameContext?: string               // iframe name/src if inside frame
  replayable: boolean                 // false for think/screenshot/complete
}

export interface WorkflowRecording {
  id: string                          // uuid
  name: string                        // auto-generated or user-named
  description: string
  tags: string[]
  triggerPattern: string              // task text that triggered this run
  triggerUrl: string                  // starting URL
  steps: RecordedStep[]
  runCount: number
  successCount: number
  avgLatencyMs: number
  lastRunAt?: string
  createdAt: string
  updatedAt: string
  sourceAgentId?: string
  confidence: number                  // 0-1 similarity match quality
}

export interface SimilarWorkflowMatch {
  workflow: WorkflowRecording
  confidence: number                  // 0.0–1.0
  matchedTerms: string[]
}

export interface ReplayResult {
  workflowId: string
  success: boolean
  stepsCompleted: number
  stepsFailed: number
  failedAtStep?: number
  failureReason?: string
  latencyMs: number
}
