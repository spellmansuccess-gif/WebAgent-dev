import * as playwright from 'playwright'
import { getAllWorkflowRecordings } from './workflowStorage'
import type { WorkflowRecording, RecordedStep, ReplayResult, SimilarWorkflowMatch } from './workflowSchema'

// ── Replay Engine ─────────────────────────────────────────────────────────────

async function trySelector(
  page: playwright.Page,
  selectors: (string | undefined)[],
  action: (locator: playwright.Locator) => Promise<void>,
  timeoutMs = 3000
): Promise<boolean> {
  for (const sel of selectors) {
    if (!sel) continue
    try {
      const locator = page.locator(sel).first()
      await locator.waitFor({ timeout: timeoutMs })
      await action(locator)
      return true
    } catch {
      // try next selector
    }
  }
  return false
}

async function replayStep(page: playwright.Page, step: RecordedStep): Promise<boolean> {
  const selectors = [step.primarySelector, ...step.selectorFallbacks]
  const input = step.toolInput as Record<string, string>

  try {
    switch (step.toolName) {
      case 'navigate':
        await page.goto(input.url || step.url, { timeout: 15000 })
        return true

      case 'click_element':
        return trySelector(page, selectors, loc => loc.click())

      case 'fill_field':
        return trySelector(page, selectors, async loc => {
          await loc.fill(input.value || input.text || '')
        })

      case 'select_option':
        return trySelector(page, selectors, async loc => {
          await loc.selectOption(input.value || '')
        })

      case 'hover_element':
        return trySelector(page, selectors, loc => loc.hover())

      case 'scroll':
        await page.evaluate(({ x, y }: { x: number; y: number }) => window.scrollBy(x, y), {
          x: Number(input.x) || 0,
          y: Number(input.y) || 300,
        })
        return true

      case 'press_key':
        await page.keyboard.press(input.key || 'Enter')
        return true

      case 'browser_run_js':
        await page.evaluate(input.script || '')
        return true

      case 'perform_login':
        // Best-effort: fill username + password fields and submit
        await page.fill('input[type="email"], input[name*="user"], input[name*="email"]', input.username || '')
        await page.fill('input[type="password"]', input.password || '')
        await page.keyboard.press('Enter')
        return true

      default:
        return false
    }
  } catch {
    return false
  }
}

export async function replayWorkflow(
  workflow: WorkflowRecording,
  options: { signal?: AbortSignal } = {}
): Promise<ReplayResult> {
  const startTime = Date.now()
  let stepsCompleted = 0
  let stepsFailed = 0
  let failedAtStep: number | undefined
  let failureReason: string | undefined

  const browser = await playwright.chromium.launch({ headless: false })
  const context = await browser.newContext()
  const page = await context.newPage()

  try {
    const replayableSteps = workflow.steps.filter(s => s.replayable)

    for (const step of replayableSteps) {
      if (options.signal?.aborted) {
        failureReason = 'Cancelled'
        break
      }

      const success = await replayStep(page, step)
      if (success) {
        stepsCompleted++
      } else {
        stepsFailed++
        if (failedAtStep === undefined) {
          failedAtStep = step.stepNumber
          failureReason = `Failed at step ${step.stepNumber}: ${step.toolName}`
        }
      }
    }
  } catch (err) {
    failureReason = err instanceof Error ? err.message : String(err)
  } finally {
    await context.close()
    await browser.close()
  }

  const latencyMs = Date.now() - startTime
  const success = stepsFailed === 0 && stepsCompleted > 0

  return { workflowId: workflow.id, success, stepsCompleted, stepsFailed, failedAtStep, failureReason, latencyMs }
}

// ── Similarity Matching ───────────────────────────────────────────────────────

function tokenize(text: string): Set<string> {
  return new Set(
    text.toLowerCase()
      .replace(/[^\w\s]/g, ' ')
      .split(/\s+/)
      .filter(t => t.length > 2)
  )
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let intersection = 0
  for (const t of a) if (b.has(t)) intersection++
  const union = a.size + b.size - intersection
  return union > 0 ? intersection / union : 0
}

function getDomain(url: string): string {
  try { return new URL(url).hostname } catch { return '' }
}

export function findSimilarWorkflow(
  task: string,
  url: string,
  limit = 3
): SimilarWorkflowMatch[] {
  const recordings = getAllWorkflowRecordings()
  const taskTokens = tokenize(task)
  const taskDomain = getDomain(url)

  const scored: SimilarWorkflowMatch[] = []

  for (const rec of recordings) {
    const patternTokens = tokenize(rec.triggerPattern)
    let score = jaccardSimilarity(taskTokens, patternTokens)

    // URL domain bonus
    const recDomain = getDomain(rec.triggerUrl)
    if (taskDomain && recDomain && taskDomain === recDomain) score += 0.2

    // Success rate bonus
    if (rec.runCount > 0) {
      score += (rec.successCount / rec.runCount) * 0.1
    }

    if (score >= 0.15) {
      const matchedTerms = [...taskTokens].filter(t => patternTokens.has(t))
      scored.push({ workflow: rec, confidence: Math.min(score, 1), matchedTerms })
    }
  }

  return scored
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, limit)
}
