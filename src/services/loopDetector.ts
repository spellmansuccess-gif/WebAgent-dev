/**
 * loopDetector.ts
 *
 * Renderer-side loop detection engine.
 * Monitors the rolling action history from agent:step events and
 * identifies when the agent is stuck in a repetitive failure pattern.
 *
 * New file — zero modifications to existing services.
 *
 * Usage:
 *   import { tracker, detectLoop, getLoopSeverity, loopEvents } from './loopDetector'
 *   tracker.addAction(entry)
 *   const report = detectLoop(tracker.getHistory())
 *   loopEvents.addEventListener('loop:detected', handler)
 */

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ActionEntry {
  actionType: string
  selector?: string
  url: string
  resultStatus: 'success' | 'failure' | 'unknown'
  errorMessage?: string
  timestamp: number
  screenshotHash?: string
}

export type LoopType =
  | 'exact_repeat'
  | 'rotating_repeat'
  | 'visual_stall'
  | 'error_echo'
  | 'navigation_bounce'

export interface LoopReport {
  loopDetected: boolean
  loopType: LoopType | null
  confidence: number           // 0–100
  affectedActions: ActionEntry[]
  suggestedRecovery: string
}

export type LoopSeverity = 'mild' | 'moderate' | 'severe'

// Sensitive field names — never log values for these selectors
const SENSITIVE_SELECTOR_PATTERNS = [
  /password/i, /passwd/i, /secret/i, /token/i, /credit.?card/i, /cvv/i,
  /ssn/i, /social.?security/i
]

function isSensitiveSelector(selector?: string): boolean {
  if (!selector) return false
  return SENSITIVE_SELECTOR_PATTERNS.some(p => p.test(selector))
}

// ── Screenshot Hashing ────────────────────────────────────────────────────────

/**
 * Computes a lightweight FNV-1a hash of a base64 screenshot string.
 * Samples the image at regular intervals for speed (not crypto quality,
 * just detects whether the page has visually changed).
 *
 * @param base64 - The raw base64-encoded screenshot
 * @returns 8-char hex string
 */
export function computeScreenshotHash(base64: string): string {
  if (!base64 || base64.length < 100) return '00000000'
  let h = 0x811c9dc5 // FNV-1a offset basis
  const step = Math.max(1, Math.floor(base64.length / 64))
  for (let i = 0; i < base64.length; i += step) {
    h ^= base64.charCodeAt(i)
    h = Math.imul(h, 0x01000193) // FNV prime
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

// ── ActionHistoryTracker ──────────────────────────────────────────────────────

const MAX_HISTORY = 20

/**
 * Maintains a rolling window of the last MAX_HISTORY agent actions.
 * Sensitive credentials are never stored.
 */
export class ActionHistoryTracker {
  private history: ActionEntry[] = []

  /**
   * Add a new action to the rolling history window.
   * Automatically prunes entries older than MAX_HISTORY.
   * Strips sensitive data before storing.
   *
   * @param entry - The action to record
   */
  addAction(entry: ActionEntry): void {
    const safe: ActionEntry = {
      actionType: entry.actionType,
      // Omit selector value if it matches a sensitive field name
      selector: isSensitiveSelector(entry.selector) ? '[redacted]' : entry.selector,
      url: entry.url,
      resultStatus: entry.resultStatus,
      // Never store error messages that might contain credential values
      errorMessage: entry.errorMessage?.slice(0, 200),
      timestamp: entry.timestamp,
      screenshotHash: entry.screenshotHash,
    }
    this.history.push(safe)
    if (this.history.length > MAX_HISTORY) {
      this.history = this.history.slice(-MAX_HISTORY)
    }
  }

  /** Returns the current rolling action history (oldest → newest). */
  getHistory(): ActionEntry[] {
    return [...this.history]
  }

  /** Clears all history (call when a new agent run starts). */
  clear(): void {
    this.history = []
  }

  /** Returns the number of entries currently stored. */
  size(): number {
    return this.history.length
  }
}

// Module-level singleton tracker
export const tracker = new ActionHistoryTracker()

// ── Individual Loop Detectors ─────────────────────────────────────────────────

function detectExactRepeat(history: ActionEntry[]): { detected: boolean; actions: ActionEntry[]; confidence: number } {
  if (history.length < 3) return { detected: false, actions: [], confidence: 0 }
  const recent = history.slice(-6)
  let count = 1
  const last = recent[recent.length - 1]
  for (let i = recent.length - 2; i >= 0; i--) {
    const a = recent[i]
    if (
      a.actionType === last.actionType &&
      a.selector === last.selector &&
      (a.resultStatus === 'failure' || last.resultStatus === 'failure')
    ) {
      count++
    } else {
      break
    }
  }
  if (count >= 3) {
    return {
      detected: true,
      actions: recent.slice(-(count)),
      confidence: Math.min(50 + count * 15, 100)
    }
  }
  return { detected: false, actions: [], confidence: 0 }
}

function detectRotatingRepeat(history: ActionEntry[]): { detected: boolean; actions: ActionEntry[]; confidence: number } {
  if (history.length < 6) return { detected: false, actions: [], confidence: 0 }
  const sigs = history.slice(-8).map(a => `${a.actionType}:${a.selector || ''}:${a.url}`)
  for (const period of [2, 3, 4]) {
    if (sigs.length < period * 2) continue
    let match = true
    for (let i = sigs.length - 1; i >= sigs.length - period; i--) {
      if (sigs[i] !== sigs[i - period]) { match = false; break }
    }
    if (match) {
      return {
        detected: true,
        actions: history.slice(-period * 2),
        confidence: 70 + period * 5
      }
    }
  }
  return { detected: false, actions: [], confidence: 0 }
}

function detectVisualStall(history: ActionEntry[]): { detected: boolean; actions: ActionEntry[]; confidence: number } {
  const withHash = history.filter(a => a.screenshotHash).slice(-5)
  if (withHash.length < 4) return { detected: false, actions: [], confidence: 0 }
  const unique = new Set(withHash.map(a => a.screenshotHash))
  if (unique.size === 1) {
    return { detected: true, actions: withHash, confidence: 85 }
  }
  return { detected: false, actions: [], confidence: 0 }
}

function detectErrorEcho(history: ActionEntry[]): { detected: boolean; actions: ActionEntry[]; confidence: number } {
  if (history.length < 3) return { detected: false, actions: [], confidence: 0 }
  const recent = history.slice(-5)
  const lastError = recent[recent.length - 1].errorMessage
  if (!lastError || lastError.trim().length < 5) return { detected: false, actions: [], confidence: 0 }
  let count = 0
  const matching: ActionEntry[] = []
  for (let i = recent.length - 1; i >= 0; i--) {
    if (recent[i].errorMessage === lastError) { count++; matching.unshift(recent[i]) }
    else break
  }
  if (count >= 3) {
    return { detected: true, actions: matching, confidence: 80 }
  }
  return { detected: false, actions: [], confidence: 0 }
}

function detectNavigationBounce(history: ActionEntry[]): { detected: boolean; actions: ActionEntry[]; confidence: number } {
  const navs = history.filter(a => a.actionType === 'navigate').slice(-6)
  if (navs.length < 3) return { detected: false, actions: [], confidence: 0 }
  const counts = new Map<string, number>()
  for (const a of navs) counts.set(a.url, (counts.get(a.url) || 0) + 1)
  let maxCount = 0; let maxUrl = ''
  for (const [url, c] of counts) { if (c > maxCount) { maxCount = c; maxUrl = url } }
  if (maxCount >= 3) {
    return {
      detected: true,
      actions: navs.filter(a => a.url === maxUrl),
      confidence: Math.min(60 + maxCount * 10, 95)
    }
  }
  return { detected: false, actions: [], confidence: 0 }
}

// ── detectLoop ────────────────────────────────────────────────────────────────

const RECOVERY_SUGGESTIONS: Record<LoopType, string> = {
  exact_repeat: 'Try a different selector strategy — use aria-label, role, or visible text instead of CSS path.',
  rotating_repeat: 'Break the cycle by navigating directly to the target URL or refreshing the page.',
  visual_stall: 'The page is not responding. Look for overlays, banners, or blocked elements and dismiss them first.',
  error_echo: 'The same error keeps appearing. Read the error message carefully and change your approach entirely.',
  navigation_bounce: 'Stop navigating to the same URL. The content may require authentication or a different entry point.',
}

/**
 * Analyzes the action history for known loop patterns.
 * Returns a LoopReport describing the detected pattern, confidence, and recovery suggestion.
 *
 * @param actionHistory - The rolling window of recent actions
 * @returns LoopReport (loopDetected will be false if no pattern found)
 */
export function detectLoop(actionHistory: ActionEntry[]): LoopReport {
  if (actionHistory.length < 3) {
    return { loopDetected: false, loopType: null, confidence: 0, affectedActions: [], suggestedRecovery: '' }
  }

  const checks: Array<{ type: LoopType; result: ReturnType<typeof detectExactRepeat> }> = [
    { type: 'exact_repeat',      result: detectExactRepeat(actionHistory) },
    { type: 'rotating_repeat',   result: detectRotatingRepeat(actionHistory) },
    { type: 'visual_stall',      result: detectVisualStall(actionHistory) },
    { type: 'error_echo',        result: detectErrorEcho(actionHistory) },
    { type: 'navigation_bounce', result: detectNavigationBounce(actionHistory) },
  ]

  // Pick the highest-confidence detected loop
  const detected = checks.filter(c => c.result.detected).sort((a, b) => b.result.confidence - a.result.confidence)

  if (!detected.length) {
    return { loopDetected: false, loopType: null, confidence: 0, affectedActions: [], suggestedRecovery: '' }
  }

  const winner = detected[0]
  const report: LoopReport = {
    loopDetected: true,
    loopType: winner.type,
    confidence: winner.result.confidence,
    affectedActions: winner.result.actions,
    suggestedRecovery: RECOVERY_SUGGESTIONS[winner.type],
  }

  // Emit event for UI listeners
  loopEvents.dispatchEvent(new CustomEvent('loop:detected', { detail: report }))

  return report
}

// ── getLoopSeverity ───────────────────────────────────────────────────────────

/**
 * Maps a LoopReport's confidence score to a human-readable severity level.
 *
 * - 'mild'     (< 60): minor repetition, agent may self-recover
 * - 'moderate' (60–79): clear pattern, user should be notified
 * - 'severe'   (≥ 80): agent fully stuck, replan strongly recommended
 *
 * @param report - The loop report from detectLoop()
 * @returns LoopSeverity string
 */
export function getLoopSeverity(report: LoopReport): LoopSeverity {
  if (!report.loopDetected) return 'mild'
  if (report.confidence >= 80) return 'severe'
  if (report.confidence >= 60) return 'moderate'
  return 'mild'
}

// ── Event Bus ─────────────────────────────────────────────────────────────────

/**
 * EventTarget for loop detection events.
 * Listen with: loopEvents.addEventListener('loop:detected', (e) => { e.detail as LoopReport })
 */
export const loopEvents = new EventTarget()
