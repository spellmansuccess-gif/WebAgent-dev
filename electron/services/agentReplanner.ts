/**
 * agentReplanner.ts
 *
 * Electron main-process service that uses Claude to analyze agent failures
 * and synthesize fresh execution plans. Called from ipc-replan-handlers.ts.
 *
 * All functions are additive — no existing files are modified.
 */

import Anthropic from '@anthropic-ai/sdk'
import { getSettings } from './settings.service'
import { getAllWorkflowRecordings } from './workflowStorage'

// ── Shared types (also re-exported for IPC consumers) ────────────────────────

export interface ActionEntry {
  actionType: string
  selector?: string
  url: string
  resultStatus: 'success' | 'failure' | 'unknown'
  errorMessage?: string
  timestamp: number
  screenshotHash?: string
}

export interface PageStateSnapshot {
  screenshot: string           // base64 JPEG (with or without data: prefix)
  url: string
  title?: string
  currentPlan: unknown
  taskMemory: unknown
  last5Actions: { type: string; data: unknown }[]
  capturedAt: string
}

export interface FailureAnalysis {
  rootCause: string
  pageUnderstanding: string
  previousMistakes: string[]
  avoidanceInstructions: string[]
  recommendedApproach: string
}

export interface FreshPlanStep {
  description: string
  action: string
  selector?: string
  confidence: number
}

export interface FreshExecutionPlan {
  steps: FreshPlanStep[]
  alternativePaths: string[]
  avoidInstructions: string[]
  replanMessage: string        // Pre-formatted message to inject via sendUserMessage
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function getClient(): Anthropic | null {
  const key = getSettings().anthropicApiKey
  if (!key) return null
  return new Anthropic({ apiKey: key })
}

function stripBase64Prefix(data: string): string {
  if (!data) return ''
  const match = data.match(/^data:image\/[^;]+;base64,(.+)$/)
  return match ? match[1] : data
}

function buildImageBlock(base64: string): Anthropic.ImageBlockParam | null {
  const data = stripBase64Prefix(base64)
  if (!data || data.length < 100) return null
  return {
    type: 'image',
    source: { type: 'base64', media_type: 'image/jpeg', data }
  }
}

// ── analyzeFailureContext ─────────────────────────────────────────────────────

/**
 * Sends the current page screenshot + action history to Claude Haiku and receives
 * a structured diagnosis of what went wrong.
 *
 * @param pageStateSnapshot - Snapshot captured just before stopping the agent
 * @param originalTask - The user's original task description
 * @param actionHistory - Rolling window of recent agent actions (last ~20)
 * @returns FailureAnalysis with root cause, mistakes, and recovery instructions
 */
export async function analyzeFailureContext(
  pageStateSnapshot: PageStateSnapshot,
  originalTask: string,
  actionHistory: ActionEntry[]
): Promise<FailureAnalysis> {
  const client = getClient()
  if (!client) {
    return {
      rootCause: 'API key not configured',
      pageUnderstanding: 'Cannot analyze without API key',
      previousMistakes: [],
      avoidanceInstructions: [],
      recommendedApproach: 'Configure API key in Settings and retry'
    }
  }

  const actionSummary = actionHistory.slice(-10).map((a, i) =>
    `${i + 1}. [${a.resultStatus.toUpperCase()}] ${a.actionType}` +
    `${a.selector ? ` on "${a.selector}"` : ''} @ ${a.url}` +
    `${a.errorMessage ? ` → Error: "${a.errorMessage}"` : ''}`
  ).join('\n')

  // Check for saved workflows on this site as reference
  let workflowHint = ''
  try {
    const domain = new URL(pageStateSnapshot.url).hostname
    const matched = getAllWorkflowRecordings().filter(w => {
      try { return new URL(w.triggerUrl).hostname === domain } catch { return false }
    }).slice(0, 2)
    if (matched.length) {
      workflowHint = '\nSaved workflows for this domain:\n' +
        matched.map(w =>
          `- "${w.name}": ${w.steps.filter(s => s.replayable).map(s => s.toolName).join(' → ')}`
        ).join('\n')
    }
  } catch { /* ignore URL parse errors */ }

  const textBlock: Anthropic.TextBlockParam = {
    type: 'text',
    text: `You are an expert web automation debugger. Analyze why this AI agent got stuck.

ORIGINAL TASK: ${originalTask || '(unknown — infer from page state)'}
CURRENT URL: ${pageStateSnapshot.url}

RECENT ACTION HISTORY:
${actionSummary || '(no actions recorded)'}
${workflowHint}

A screenshot of the current page is attached. Examine it carefully for:
- Overlays, cookie banners, CAPTCHA, or modal dialogs blocking interaction
- Fields that may look different from how the agent expected them
- Error messages or form validation issues
- Elements that require scrolling to reach

Identify the root cause and return ONLY valid JSON (no markdown, no explanation):
{
  "rootCause": "one-sentence description of the core blocker",
  "pageUnderstanding": "what the agent misunderstood or misjudged about this page",
  "previousMistakes": ["mistake 1", "mistake 2", "mistake 3"],
  "avoidanceInstructions": ["do not X", "avoid Y", "instead of Z use W"],
  "recommendedApproach": "clear description of a fundamentally different strategy"
}`
  }

  const content: Anthropic.MessageParam['content'] = []
  const imgBlock = buildImageBlock(pageStateSnapshot.screenshot)
  if (imgBlock) content.push(imgBlock)
  content.push(textBlock)

  const analyzeController = new AbortController()
  const analyzeTimeout = setTimeout(() => analyzeController.abort(), 30_000)
  try {
    const resp = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      messages: [{ role: 'user', content }]
    }, { signal: analyzeController.signal as AbortSignal })

    const raw = resp.content.find(c => c.type === 'text')?.text ?? ''
    const jsonMatch = raw.match(/\{[\s\S]*\}/)
    if (jsonMatch) return JSON.parse(jsonMatch[0]) as FailureAnalysis
  } catch (err) {
    console.error('[agentReplanner] analyzeFailureContext error:', err)
  } finally {
    clearTimeout(analyzeTimeout)
  }

  return {
    rootCause: 'Analysis unavailable (parse error)',
    pageUnderstanding: 'Could not extract structured diagnosis',
    previousMistakes: [],
    avoidanceInstructions: ['Avoid repeating the exact same selectors'],
    recommendedApproach: 'Try targeting visible elements by their visible text labels'
  }
}

// ── buildFreshPlan ────────────────────────────────────────────────────────────

/**
 * Constructs a completely new step-by-step execution plan using Claude Haiku.
 * Explicitly encodes all avoidance rules so the agent cannot repeat known mistakes.
 *
 * @param originalTask - The user's original task
 * @param pageStateSnapshot - Current live page state
 * @param failureAnalysis - Output from analyzeFailureContext
 * @returns FreshExecutionPlan with ordered steps and a pre-formatted replan message
 */
export async function buildFreshPlan(
  originalTask: string,
  pageStateSnapshot: PageStateSnapshot,
  failureAnalysis: FailureAnalysis
): Promise<FreshExecutionPlan> {
  const client = getClient()

  const fallback: FreshExecutionPlan = {
    steps: [{ description: failureAnalysis.recommendedApproach, action: 'navigate', confidence: 60 }],
    alternativePaths: [],
    avoidInstructions: failureAnalysis.avoidanceInstructions,
    replanMessage: composeReplanMessage(originalTask, failureAnalysis, null)
  }

  if (!client) return fallback

  const textBlock: Anthropic.TextBlockParam = {
    type: 'text',
    text: `You are an expert web automation planner building a recovery plan.

ORIGINAL TASK: ${originalTask || '(infer from page)'}
CURRENT URL: ${pageStateSnapshot.url}

WHAT WENT WRONG:
- Root cause: ${failureAnalysis.rootCause}
- Agent misunderstood: ${failureAnalysis.pageUnderstanding}

MISTAKES THE AGENT MADE (NEVER REPEAT):
${failureAnalysis.previousMistakes.map((m, i) => `${i + 1}. ${m}`).join('\n')}

HARD AVOIDANCE RULES:
${failureAnalysis.avoidanceInstructions.map((a, i) => `${i + 1}. ${a}`).join('\n')}

SUGGESTED APPROACH: ${failureAnalysis.recommendedApproach}

A screenshot of the current page is attached. Build a fresh plan that:
1. Starts from the CURRENT visible page state
2. Addresses any overlays, banners, or blocking elements FIRST
3. Uses fundamentally different selectors than before (prefer aria-label, role, visible text)
4. Assigns confidence percentages based on visible page evidence

Return ONLY valid JSON:
{
  "steps": [
    {"description": "what to do", "action": "click_element|fill_field|navigate|press_key", "selector": "css or text", "confidence": 90},
    ...
  ],
  "alternativePaths": ["if step 1 fails, try X instead"],
  "avoidInstructions": ["never do X", "avoid Y"]
}`
  }

  const content: Anthropic.MessageParam['content'] = []
  const imgBlock = buildImageBlock(pageStateSnapshot.screenshot)
  if (imgBlock) content.push(imgBlock)
  content.push(textBlock)

  const buildController = new AbortController()
  const buildTimeout = setTimeout(() => buildController.abort(), 30_000)
  try {
    const resp = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      messages: [{ role: 'user', content }]
    }, { signal: buildController.signal as AbortSignal })

    const raw = resp.content.find(c => c.type === 'text')?.text ?? ''
    const jsonMatch = raw.match(/\{[\s\S]*\}/)
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]) as {
        steps: FreshPlanStep[]
        alternativePaths: string[]
        avoidInstructions: string[]
      }
      return {
        steps: parsed.steps || [],
        alternativePaths: parsed.alternativePaths || [],
        avoidInstructions: parsed.avoidInstructions || failureAnalysis.avoidanceInstructions,
        replanMessage: composeReplanMessage(originalTask, failureAnalysis, parsed.steps)
      }
    }
  } catch (err) {
    console.error('[agentReplanner] buildFreshPlan error:', err)
  } finally {
    clearTimeout(buildTimeout)
  }

  return fallback
}

// ── composeReplanMessage ──────────────────────────────────────────────────────

/**
 * Builds the plain-text message that gets injected into the running agent
 * via sendUserMessage(). This is what the agent reads to understand its
 * new mandate.
 */
export function composeReplanMessage(
  originalTask: string,
  analysis: FailureAnalysis,
  steps: FreshPlanStep[] | null
): string {
  const lines: string[] = [
    '🔄 REPLAN TRIGGERED — Fresh approach required.',
    '',
    `❌ WHAT WENT WRONG: ${analysis.rootCause}`,
    `📋 WHAT YOU MISSED: ${analysis.pageUnderstanding}`,
    '',
    '⛔ DO NOT ATTEMPT THESE ACTIONS AGAIN:',
    ...analysis.avoidanceInstructions.map((a, i) => `  ${i + 1}. ${a}`),
    '',
    '✅ NEW PLAN:',
  ]

  if (steps && steps.length > 0) {
    steps.forEach((s, i) => {
      lines.push(`  Step ${i + 1} (${s.confidence}% confidence): ${s.description}${s.selector ? ` [selector: "${s.selector}"]` : ''}`)
    })
  } else {
    lines.push(`  ${analysis.recommendedApproach}`)
  }

  lines.push(
    '',
    `ORIGINAL TASK (still active): ${originalTask || 'Complete the task as originally described'}`,
    '',
    'Begin executing the new plan immediately. You are already on the right page.',
    'Do NOT navigate away unless explicitly instructed above.'
  )

  return lines.join('\n')
}
