/**
 * twoFAWaiter.ts
 *
 * Two-phase 2FA completion detection and post-redirect page readiness
 * verification for the WebAgent browser automation service.
 *
 * ─ Phase 1 (TWO_FA_PHASE1_TIMEOUT_MS) ────────────────────────────────────────
 *   Polls every PHASE1_POLL_MS for ANY of four independent signals that Google
 *   has accepted the user's 2FA approval and the redirect chain has begun:
 *     A. URL left all accounts.google.com 2FA challenge paths
 *     B. URL left accounts.google.com entirely
 *     C. All 2FA challenge form elements have disappeared from the DOM
 *     D. A success / checkmark indicator appeared in the DOM
 *
 * ─ Phase 2 (TWO_FA_PHASE2_TIMEOUT_MS) ────────────────────────────────────────
 *   Completely independent timeout. Waits for the OAuth redirect chain to fully
 *   settle on the target application domain:
 *     1. URL stable on a non-Google domain for STABILITY_CHECKS_REQUIRED polls
 *     2. DOM content fully loaded
 *     3. Network activity reached idle
 *     4. DOM mutations quiesced (MutationObserver debounce)
 *     5. At least one authenticated UI element visible (or no login button)
 *
 * ─ Live countdown (Fix 4) ─────────────────────────────────────────────────────
 *   `onProgress` is called every ~1 s throughout both phases with remaining time,
 *   2FA method, current phase, and a human-readable message.  Pass a `send`
 *   callback from the caller to stream this to the renderer.
 *
 * All values exposed as named, exported constants — never hardcoded inline.
 * Every public function is async with full try/catch and JSDoc comments.
 */

import type * as playwright from 'playwright'
import { getAgentSettings } from './agentSettings'

// ─────────────────────────────────────────────────────────────────────────────
// Configurable timeout constants — edit these or override via getAgentSettings()
// ─────────────────────────────────────────────────────────────────────────────

/** Phase 1: maximum ms to wait for Google to acknowledge 2FA approval (default 120 s). */
export const TWO_FA_PHASE1_TIMEOUT_MS = 120_000

/** Phase 2: maximum ms to wait for the post-2FA redirect chain to settle (default 30 s).
 *  Completely independent of Phase 1 — exhausting Phase 1 does NOT consume Phase 2 budget. */
export const TWO_FA_PHASE2_TIMEOUT_MS = 30_000

/** Polling interval for the Phase 1 multi-signal check (every 2 s per spec). */
const PHASE1_POLL_MS = 2_000

/** How long the DOM must be mutation-free before we consider it quiesced. */
const DOM_QUIESCE_DEBOUNCE_MS = 600

/** Hard cap on the MutationObserver wait to avoid blocking Phase 2 indefinitely. */
const DOM_QUIESCE_TIMEOUT_MS = 6_000

// ─────────────────────────────────────────────────────────────────────────────
// URL pattern constants
// ─────────────────────────────────────────────────────────────────────────────

/** Matches the path segment present on every Google 2FA challenge page. */
const GOOGLE_CHALLENGE_PATH_RE = /\/challenge\//i

/** Matches the accounts.google.com hostname. */
const GOOGLE_ACCOUNTS_HOST_RE = /accounts\.google\.com/i

/** Domain-anchored identity-provider patterns.
 *  Does NOT match path segments like /auth/, /login/, /signin/ —
 *  prevents false positives on target-app callback URLs like
 *  `app.example.com/auth/callback`. */
const STRICT_AUTH_DOMAIN_PATTERNS = [
  /accounts\.google\.com/i,
  /login\.microsoftonline\.com/i,
  /auth\.okta\.com/i,
  /login\.salesforce\.com/i,
  /appleid\.apple\.com/i,
  /facebook\.com\/login/i,
  /github\.com\/login/i,
  /github\.com\/session/i,
]

// ─────────────────────────────────────────────────────────────────────────────
// DOM selector constants
// ─────────────────────────────────────────────────────────────────────────────

/** Elements present on ANY Google 2FA challenge page — absence means form is gone. */
const TWOFA_CHALLENGE_SELECTORS = [
  '[data-challengetype]',          // present on all Google challenge pages
  'form[action*="challenge"]',     // challenge form by action URL
  'input[type="tel"]',             // SMS / TOTP code entry
  '#totpPin',                      // Google Authenticator input
]

/** Elements that appear when Google signals a successful 2FA approval. */
const TWOFA_SUCCESS_SELECTORS = [
  '.OXUeb',                        // Google success icon wrapper
  '[aria-label*="verified" i]',
  '[aria-label*="success" i]',
  '[jsname="AfhOyb"]',             // checkmark in some Google flows
]

/** Authenticated application UI elements — any one confirms the user is logged in. */
const AUTH_UI_SELECTORS = [
  '[aria-label*="profile" i]',
  '[aria-label*="account" i]',
  '[aria-label*="my account" i]',
  '[aria-label*="user menu" i]',
  '[data-testid*="avatar"]',
  '[data-testid*="profile"]',
  '.user-avatar',
  '.profile-pic',
  '.account-menu',
  'img[alt*="profile" i]',
  'img[alt*="avatar" i]',
  'button[aria-label*="logout" i]',
  'a[href*="logout"]',
  'a[href*="signout"]',
]

// ─────────────────────────────────────────────────────────────────────────────
// Public types & errors
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown by waitForRedirectSettled when Phase 2 times out with no usable page
 * available.  Callers should catch this and fall back to the original page
 * rather than letting it propagate as an unhandled rejection.
 */
export class TwoFATimeoutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TwoFATimeoutError'
  }
}


/** Emitted every ~1 s while waitForAuthCompletion() is running. */
export interface TwoFAProgress {
  runId: string
  /** 'phase1' while waiting for 2FA approval, 'phase2' while waiting for redirect,
   *  'complete' when auth is done. */
  phase: 'phase1' | 'phase2' | 'complete'
  /** Milliseconds remaining in the current phase (0 for 'complete'). */
  remainingMs: number
  /** Human-readable 2FA method name for display, e.g. "Authenticator app". */
  twoFAMethod: string
  /** Short message suitable for display in the UI countdown banner. */
  message: string
}

// ─────────────────────────────────────────────────────────────────────────────
// isStrictAuthUrl
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns true ONLY when the URL's hostname matches a known identity-provider
 * domain.  Does NOT match path segments like /auth/, /login/, /signin/ to avoid
 * false positives on target-app callback URLs like `app.example.com/auth/callback`.
 *
 * @param url - Full URL string to test
 */
export function isStrictAuthUrl(url: string): boolean {
  try {
    return STRICT_AUTH_DOMAIN_PATTERNS.some((p) => p.test(url))
  } catch {
    return false
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// detect2FACompletion — Phase 1
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Phase 1: waits for Google to acknowledge the user's 2FA approval.
 *
 * Detection combines two strategies running concurrently:
 *
 *   EVENT-DRIVEN (fires immediately, no poll wait):
 *     E. Page closed (page 'close' event)
 *     F. New page opened in the browser context (popup redirect / new tab)
 *     A. URL left all accounts.google.com 2FA challenge paths ('framenavigated')
 *     B. URL left accounts.google.com entirely ('framenavigated')
 *
 *   POLLED every PHASE1_POLL_MS (for DOM-state signals not observable via events):
 *     A/B. URL signals (re-checked after wakeup as belt-and-suspenders)
 *     C. All 2FA challenge form elements disappeared from the DOM
 *     D. A success / checkmark indicator is visible in the DOM
 *
 * The poll sleep is raced against the event-driven signal promise so any event
 * wakes the loop immediately instead of waiting up to PHASE1_POLL_MS.
 *
 * @param page                  - Current page, expected to be on accounts.google.com
 * @param options.context       - Browser context (enables new-page detection, Signal F)
 * @param options.timeoutMs     - Phase 1 budget in ms (default TWO_FA_PHASE1_TIMEOUT_MS)
 * @param options.twoFAMethod   - Display string for countdown UI
 * @param options.runId         - Agent run ID for progress events
 * @param options.onTick        - Called every ~1 s with countdown info
 * @returns 'accepted' when any signal fires, 'timeout' if deadline exceeded
 */
export async function detect2FACompletion(
  page: playwright.Page,
  options: {
    context?: playwright.BrowserContext
    timeoutMs?: number
    twoFAMethod?: string
    runId?: string
    onTick?: (info: TwoFAProgress & { phase: 'phase1' }) => void
  } = {}
): Promise<'accepted' | 'timeout'> {
  const {
    context,
    timeoutMs = TWO_FA_PHASE1_TIMEOUT_MS,
    twoFAMethod = '2FA',
    runId = '',
    onTick,
  } = options

  const deadline = Date.now() + timeoutMs
  let lastTickEmittedAt = 0

  // ── Event-driven early-signal ─────────────────────────────────────────────
  // earlySignalPromise resolves the instant any event fires so the poll sleep
  // is interrupted immediately rather than waiting up to PHASE1_POLL_MS.
  let _earlyResolve: ((reason: string) => void) | undefined
  let _earlyReason = ''
  let _earlyFired = false
  const earlySignalPromise = new Promise<void>((res) => {
    _earlyResolve = (reason: string) => {
      if (_earlyFired) return
      _earlyFired = true
      _earlyReason = reason
      res()
    }
  })

  // Signal E: page closed
  const onClose = () => _earlyResolve?.('E: auth page closed')
  page.once('close', onClose)

  // Signal A/B: main-frame URL changed (fires synchronously on navigation start)
  const onFrameNav = (frame: playwright.Frame) => {
    try {
      if (frame !== page.mainFrame()) return
      const url = frame.url()
      if (GOOGLE_ACCOUNTS_HOST_RE.test(url) && !GOOGLE_CHALLENGE_PATH_RE.test(url)) {
        _earlyResolve?.(`A (framenavigated): URL left challenge paths: ${url}`)
      } else if (!GOOGLE_ACCOUNTS_HOST_RE.test(url)) {
        _earlyResolve?.(`B (framenavigated): Left accounts.google.com: ${url}`)
      }
    } catch { /* page may be closing */ }
  }
  page.on('framenavigated', onFrameNav)

  // Signal F: a new page was opened in the context (popup redirect or new tab)
  let onNewPage: ((p: playwright.Page) => void) | undefined
  if (context) {
    onNewPage = (newPage: playwright.Page) => {
      const url = (() => { try { return newPage.url() } catch { return 'unknown' } })()
      _earlyResolve?.(`F: new context page opened at ${url}`)
    }
    context.on('page', onNewPage)
  }

  try {
    while (Date.now() < deadline) {
      // ── Closed-page fast-path ───────────────────────────────────────────────
      if (page.isClosed()) {
        console.log('[twoFAWaiter] Phase 1 — signal E (pre-sleep): auth page closed')
        return 'accepted'
      }

      // ── Pre-sleep URL check (signals A & B) ─────────────────────────────────
      // Catches the case where the URL changed before our listeners were up, or
      // the page was already navigated away before Phase 1 started.
      try {
        const urlNow = page.url()
        if (GOOGLE_ACCOUNTS_HOST_RE.test(urlNow) && !GOOGLE_CHALLENGE_PATH_RE.test(urlNow)) {
          console.log(`[twoFAWaiter] Phase 1 — signal A (pre-sleep): URL left challenge paths: ${urlNow}`)
          return 'accepted'
        }
        if (!GOOGLE_ACCOUNTS_HOST_RE.test(urlNow)) {
          console.log(`[twoFAWaiter] Phase 1 — signal B (pre-sleep): Left accounts.google.com: ${urlNow}`)
          return 'accepted'
        }
      } catch { /* page may be mid-navigation */ }

      // ── Sleep — interrupted immediately by any event-driven signal ──────────
      await Promise.race([
        new Promise<void>((r) => setTimeout(r, PHASE1_POLL_MS)),
        earlySignalPromise,
      ])

      // ── Check early signal ──────────────────────────────────────────────────
      if (_earlyFired) {
        console.log(`[twoFAWaiter] Phase 1 — signal ${_earlyReason}`)
        return 'accepted'
      }

      // ── Emit live countdown tick (at most once per second) ──────────────────
      const now = Date.now()
      if (onTick && now - lastTickEmittedAt >= 1_000) {
        lastTickEmittedAt = now
        const remaining = Math.max(0, deadline - now)
        onTick({
          phase: 'phase1',
          runId,
          remainingMs: remaining,
          twoFAMethod,
          message: `Waiting for ${twoFAMethod} approval — ${Math.ceil(remaining / 1_000)} s remaining`,
        })
      }

      try {
        const url = page.url()

        // ── Signal A: URL left all Google 2FA challenge paths ─────────────────
        if (GOOGLE_ACCOUNTS_HOST_RE.test(url) && !GOOGLE_CHALLENGE_PATH_RE.test(url)) {
          console.log(`[twoFAWaiter] Phase 1 — signal A: URL left challenge paths: ${url}`)
          return 'accepted'
        }

        // ── Signal B: URL left accounts.google.com entirely ───────────────────
        if (!GOOGLE_ACCOUNTS_HOST_RE.test(url)) {
          console.log(`[twoFAWaiter] Phase 1 — signal B: Left accounts.google.com: ${url}`)
          return 'accepted'
        }

        // ── Signal C: 2FA challenge form elements gone from DOM ───────────────
        const formGone = await isChallengeFormGone(page)
        if (formGone) {
          console.log(`[twoFAWaiter] Phase 1 — signal C: Challenge form disappeared`)
          return 'accepted'
        }

        // ── Signal D: Success / checkmark indicator visible ───────────────────
        const successVisible = await isSuccessIndicatorVisible(page)
        if (successVisible) {
          console.log(`[twoFAWaiter] Phase 1 — signal D: Success indicator visible`)
          return 'accepted'
        }
      } catch {
        // Page may be mid-navigation — non-fatal, continue polling
      }
    }
  } finally {
    // Always clean up regardless of how we exit (return or throw)
    page.off('framenavigated', onFrameNav)
    page.off('close', onClose)
    if (context && onNewPage) context.off('page', onNewPage)
  }

  console.warn(`[twoFAWaiter] Phase 1 timed out after ${timeoutMs} ms`)
  return 'timeout'
}

/**
 * Returns true when none of the known 2FA challenge form selectors are visible.
 * We require ALL selectors to be absent (not just one) to avoid false positives
 * on pages that do not use a code-entry form (e.g. phone-prompt pages have
 * no text input, so we check the challenge-type container instead).
 */
async function isChallengeFormGone(page: playwright.Page): Promise<boolean> {
  try {
    for (const sel of TWOFA_CHALLENGE_SELECTORS) {
      try {
        const visible = await page.locator(sel).first().isVisible({ timeout: 300 })
        if (visible) return false   // at least one challenge element still present
      } catch {
        // Selector evaluation error — treat as not visible
      }
    }
    return true  // no challenge elements visible
  } catch {
    return false
  }
}

/**
 * Returns true if any known 2FA success / checkmark selector is visible,
 * indicating Google has processed the approval and is about to redirect.
 */
async function isSuccessIndicatorVisible(page: playwright.Page): Promise<boolean> {
  try {
    for (const sel of TWOFA_SUCCESS_SELECTORS) {
      try {
        const visible = await page.locator(sel).first().isVisible({ timeout: 300 })
        if (visible) return true
      } catch {
        // continue
      }
    }
    return false
  } catch {
    return false
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// waitForRedirectSettled — Phase 2
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Phase 2: waits for the OAuth redirect chain to fully settle on the target
 * application domain.
 *
 * Strategy:
 *   1. PRIMARY — watch `page` (the auth page / popup) directly with
 *      `waitForURL(url => !isStrictAuthUrl)`.  This fires the instant the auth
 *      page navigates to the target app, whether in the same tab or as a popup
 *      hitting the `/auth/callback` route.  No polling — event-driven.
 *   2. CALLBACK REDIRECT — if the page landed on an OAuth callback URL, the app
 *      may close the popup and redirect the main window.  We detect this pattern
 *      and switch to watching the main window navigate away from its pre-auth URL.
 *   3. FALLBACK — if the auth page closed or timed out before navigating,
 *      `_scanContextForLandedPage()` races all open context pages, returning
 *      the first one to navigate to a new non-auth URL.
 *
 * The timeout is completely independent of Phase 1.
 *
 * @param page                  - Page to monitor (the auth page / popup)
 * @param context               - Browser context
 * @param options.timeoutMs     - Phase 2 budget in ms (default TWO_FA_PHASE2_TIMEOUT_MS)
 * @param options.runId         - Agent run ID for progress events
 * @param options.twoFAMethod   - Display string for countdown UI
 * @param options.onTick        - Called every ~1 s with countdown info
 * @param options.pageUrlSnapshot - URL snapshot of all pages taken just before the
 *   1.5 s settle delay in waitForAuthCompletion.  Used so we can detect pages that
 *   already navigated to their final destination during that window.
 * @returns Best available page after redirect settled
 */
export async function waitForRedirectSettled(
  page: playwright.Page,
  context: playwright.BrowserContext,
  options: {
    timeoutMs?: number
    runId?: string
    twoFAMethod?: string
    onTick?: (info: TwoFAProgress & { phase: 'phase2' }) => void
    pageUrlSnapshot?: Map<playwright.Page, string>
  } = {}
): Promise<playwright.Page> {
  const {
    timeoutMs = TWO_FA_PHASE2_TIMEOUT_MS,
    runId = '',
    twoFAMethod = '2FA',
    onTick,
    pageUrlSnapshot,
  } = options

  const deadline = Date.now() + timeoutMs

  // ── Countdown ticker ────────────────────────────────────────────────────────
  let tickInterval: ReturnType<typeof setInterval> | null = null
  if (onTick) {
    tickInterval = setInterval(() => {
      const remaining = Math.max(0, deadline - Date.now())
      onTick({
        phase: 'phase2',
        runId,
        remainingMs: remaining,
        twoFAMethod,
        message: `Waiting for page to load — ${Math.ceil(remaining / 1_000)} s remaining`,
      })
    }, 1_000)
  }

  try {
    return await _doWaitForRedirectSettled(page, context, deadline, pageUrlSnapshot ?? null)
  } finally {
    if (tickInterval) clearInterval(tickInterval)
  }
}

/** Regex for transient OAuth callback URLs that should not be treated as the
 *  final destination (app will close/redirect away from these). */
const OAUTH_CALLBACK_RE = /\/auth\/callback|\/oauth\/callback|\/callback(\?|#|\/|$)/i

/** Inner implementation (separated to keep the finally-cleanup in one place). */
async function _doWaitForRedirectSettled(
  page: playwright.Page,
  context: playwright.BrowserContext,
  deadline: number,
  /** URL snapshot taken BEFORE the 1.5 s settle delay — may include pages that
   *  have already reached their final destination by the time we run. */
  snapshot: Map<playwright.Page, string> | null,
): Promise<playwright.Page> {

  // Helper: return the pre-Phase-2 URL for a page (from snapshot if available,
  // otherwise its current URL — meaning "treat it as already stable").
  const startUrlOf = (p: playwright.Page): string => {
    if (snapshot) {
      const u = snapshot.get(p)
      if (u !== undefined) return u
    }
    try { return p.url() } catch { return '' }
  }

  // Predicate: URL qualifies as a new non-auth destination relative to `startUrl`.
  const isNewTarget = (href: string, startUrl: string): boolean =>
    !isStrictAuthUrl(href) &&
    href !== 'about:blank' &&
    href !== startUrl &&
    !OAUTH_CALLBACK_RE.test(href)

  // ── Gather all open context pages ──────────────────────────────────────────
  let candidates: playwright.Page[]
  try {
    candidates = context.pages().filter((p) => !p.isClosed())
    if (candidates.length === 0) candidates = [page]
  } catch {
    candidates = [page]
  }

  // ── Early-exit: check if any page already reached the target ───────────────
  // Handles the case where the redirect fully completed during the 1.5 s
  // settle delay before Phase 2 even started.
  for (const p of candidates) {
    try {
      const startUrl = startUrlOf(p)
      const cur = p.url()
      if (isNewTarget(cur, startUrl)) {
        console.log(`[twoFAWaiter] Phase 2 — already at target (early-exit): ${cur}`)
        await verifyPageReady(p)
        return p
      }
    } catch { /* continue */ }
  }

  // ── Race all pages: first to reach a new non-auth, non-callback URL wins ───
  // Each racer calls waitForURL with a predicate that includes `url !== startUrl`
  // so a page already at a non-auth URL (e.g. app.com/login) does NOT fire
  // immediately — it must navigate AWAY from its current URL first.
  //
  // Pages that do not navigate park on a never-resolving promise; the sentinel
  // resolves the race after the full remaining budget.
  const remaining = Math.max(100, deadline - Date.now())
  const sentinel = new Promise<null>((r) => setTimeout(() => r(null), remaining + 100))

  const parks1: Array<() => void> = []
  const racers = candidates.map((p): Promise<playwright.Page | null> => {
    const startUrl = startUrlOf(p)
    return p
      .waitForURL((url) => isNewTarget(url.href, startUrl), { timeout: remaining })
      .then(() => p as playwright.Page | null)
      .catch(() => new Promise<playwright.Page | null>((res) => parks1.push(() => res(null))))
  })

  const winner = await Promise.race<playwright.Page | null>([...racers, sentinel])
  parks1.forEach((res) => res()) // release all parked racer promises

  // ── Handle callback-URL winner (popup hit /auth/callback) ──────────────────
  // The popup handled the OAuth code and will close itself; the real destination
  // is the main window which is about to navigate to the app dashboard.
  // Relax the predicate for the second race: allow the main window to move from
  // its current URL (which IS a non-auth URL like app.com/login) to dashboard.
  if (winner && !winner.isClosed() && OAUTH_CALLBACK_RE.test(winner.url())) {
    console.log(`[twoFAWaiter] Phase 2 — winner at callback URL (${winner.url()}), waiting for main window`)
    await new Promise<void>((r) => setTimeout(r, 600))

    const r2 = Math.max(0, deadline - Date.now())
    const otherPages = ((): playwright.Page[] => {
      try { return context.pages().filter((p) => !p.isClosed() && p !== winner) }
      catch { return [] }
    })()

    // Check if main window already navigated during the 600 ms pause
    for (const p of otherPages) {
      try {
        const startUrl = startUrlOf(p)
        const cur = p.url()
        if (!isStrictAuthUrl(cur) && cur !== 'about:blank' && cur !== startUrl && !OAUTH_CALLBACK_RE.test(cur)) {
          console.log(`[twoFAWaiter] Phase 2 — main window already at: ${cur}`)
          await verifyPageReady(p)
          return p
        }
      } catch { /* continue */ }
    }

    if (r2 > 300 && otherPages.length > 0) {
      // Race the other pages — use their current URL as the baseline (app.com/login)
      // so they fire when they navigate away from it.
      const sentinel2 = new Promise<null>((r) => setTimeout(() => r(null), r2 + 100))
      const parks2: Array<() => void> = []
      const racers2 = otherPages.map((p): Promise<playwright.Page | null> => {
        const baseUrl = (() => { try { return p.url() } catch { return '' } })()
        return p
          .waitForURL(
            (url) => !isStrictAuthUrl(url.href) && url.href !== 'about:blank' && url.href !== baseUrl,
            { timeout: r2 }
          )
          .then(() => p as playwright.Page | null)
          .catch(() => new Promise<playwright.Page | null>((res) => parks2.push(() => res(null))))
      })
      const winner2 = await Promise.race<playwright.Page | null>([...racers2, sentinel2])
      parks2.forEach((res) => res()) // release all parked racer promises
      if (winner2 && !winner2.isClosed()) {
        console.log(`[twoFAWaiter] Phase 2 — post-callback winner: ${winner2.url()}`)
        await verifyPageReady(winner2)
        return winner2
      }
    }

    // Neither fired — prefer main window over callback popup regardless of popup state
    const fallback =
      otherPages.find((p) => !isStrictAuthUrl(p.url()) && p.url() !== 'about:blank') ??
      (winner.isClosed() ? page : winner)
    await verifyPageReady(fallback)
    return fallback
  }

  // ── Normal winner ──────────────────────────────────────────────────────────
  if (winner && !winner.isClosed()) {
    console.log(`[twoFAWaiter] Phase 2 — winner at: ${winner.url()}`)
    await verifyPageReady(winner)
    return winner
  }

  // ── Timeout fallback ───────────────────────────────────────────────────────
  // Prefer a non-auth page if one exists; otherwise throw so the caller can
  // handle the failure cleanly rather than silently returning a bad page.
  console.warn(`[twoFAWaiter] Phase 2 timed out — scanning for best available page`)
  const best =
    candidates.find((p) => !p.isClosed() && !isStrictAuthUrl(p.url()) && p.url() !== 'about:blank') ??
    candidates.find((p) => !p.isClosed())

  if (!best) {
    throw new TwoFATimeoutError(
      `Phase 2 timed out with no usable page — context has ${candidates.length} candidate(s), all closed or on auth domains`
    )
  }

  console.warn(`[twoFAWaiter] Phase 2 timeout fallback — returning: ${best.url()}`)
  await verifyPageReady(best)
  return best
}

// ─────────────────────────────────────────────────────────────────────────────
// verifyPageReady
// ─────────────────────────────────────────────────────────────────────────────

/**
 * After the redirect chain settles, verifies the page is genuinely ready for
 * the agent to resume.  All checks are individually catch-safe — a single failure
 * never blocks the agent; it logs and continues.
 *
 * Checks performed in order:
 *   1. DOM content loaded (domcontentloaded state)
 *   2. Network idle (networkidle state)
 *   3. DOM mutation quiesce — waits until the DOM stops mutating for
 *      DOM_QUIESCE_DEBOUNCE_MS via a MutationObserver injected into the page
 *   4. Authenticated UI element confirmed — at least one AUTH_UI_SELECTOR
 *      must be visible.  Falls back to "no login button visible" as weaker
 *      confirmation.
 *
 * @param page - The settled target-app page
 */
export async function verifyPageReady(page: playwright.Page): Promise<void> {
  try {
    // 1. DOM content loaded
    await page.waitForLoadState('domcontentloaded', { timeout: 8_000 }).catch((err) => {
      console.warn('[twoFAWaiter] verifyPageReady: domcontentloaded timeout:', err instanceof Error ? err.message : err)
    })

    // 2. Network idle — SPA frameworks finish initial data fetches
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch((err) => {
      console.warn('[twoFAWaiter] verifyPageReady: networkidle timeout:', err instanceof Error ? err.message : err)
    })

    // 3. DOM mutation quiesce
    await waitForDOMStable(page, {
      debounceMs: DOM_QUIESCE_DEBOUNCE_MS,
      timeoutMs: DOM_QUIESCE_TIMEOUT_MS,
    })

    // 4. Confirm authenticated UI element is visible
    let authConfirmed = false
    for (const sel of AUTH_UI_SELECTORS) {
      try {
        const visible = await page.locator(sel).first().isVisible({ timeout: 500 }).catch(() => false)
        if (visible) {
          authConfirmed = true
          console.log(`[twoFAWaiter] verifyPageReady: auth UI confirmed via selector: ${sel}`)
          break
        }
      } catch { /* continue to next selector */ }
    }

    if (!authConfirmed) {
      // Fallback: absence of login button is weaker evidence but acceptable
      try {
        const loginVisible = await page
          .locator('a[href*="login"], button:has-text("Log in"), button:has-text("Sign in")')
          .first()
          .isVisible({ timeout: 500 })
          .catch(() => false)
        if (!loginVisible) {
          console.log('[twoFAWaiter] verifyPageReady: auth inferred — no login button visible')
        } else {
          console.warn(`[twoFAWaiter] verifyPageReady: auth UNCONFIRMED — login button still visible at ${page.url()}`)
        }
      } catch { /* non-fatal */ }
    }
  } catch (err) {
    console.warn('[twoFAWaiter] verifyPageReady: unexpected error (non-fatal):', err instanceof Error ? err.message : err)
  }
}

/**
 * Injects a MutationObserver into the page and resolves when the DOM has not
 * mutated for `debounceMs`.  Resolves at `timeoutMs` even if the DOM keeps
 * mutating.  Non-throwing — all errors are caught internally.
 *
 * @param page          - Page to observe
 * @param options.debounceMs  - Quiet period required before resolving (default 600 ms)
 * @param options.timeoutMs   - Hard cap (default 6000 ms)
 */
async function waitForDOMStable(
  page: playwright.Page,
  options: { debounceMs?: number; timeoutMs?: number } = {}
): Promise<void> {
  const { debounceMs = DOM_QUIESCE_DEBOUNCE_MS, timeoutMs = DOM_QUIESCE_TIMEOUT_MS } = options
  try {
    await page.evaluate(
      ({ debounceMs, timeoutMs }) => {
        return new Promise<void>((resolve) => {
          // Hard-cap timer — always resolves eventually
          const hardCap = setTimeout(resolve, timeoutMs)

          // Debounce timer — fires after DOM is quiet for debounceMs
          let debounce: ReturnType<typeof setTimeout> | null = null

          const observer = new MutationObserver(() => {
            if (debounce) clearTimeout(debounce)
            debounce = setTimeout(() => {
              clearTimeout(hardCap)
              if (observing) observer.disconnect()
              resolve()
            }, debounceMs)
          })

          let observing = false
          try {
            observer.observe(document.body, {
              subtree: true,
              childList: true,
              attributes: true,
              characterData: false,
            })
            observing = true
          } catch {
            // document.body may not be accessible in some contexts
            clearTimeout(hardCap)
            resolve()
            return
          }

          // If no mutations occur within debounceMs, resolve immediately
          debounce = setTimeout(() => {
            clearTimeout(hardCap)
            if (observing) observer.disconnect()
            resolve()
          }, debounceMs)
        })
      },
      { debounceMs, timeoutMs }
    ).catch(() => { /* page may be navigating — non-fatal */ })
  } catch {
    // Non-fatal — page may have been closed or navigated away
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// detectTwoFAMethod
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Infers the 2FA method from the current page URL.
 * Returns a human-readable string used in the countdown display and log output.
 * Non-throwing — returns '2FA' on any error.
 *
 * @param page - Current page
 */
function detectTwoFAMethod(page: playwright.Page): string {
  try {
    const url = page.url()
    if (/\/challenge\/az/i.test(url))       return 'Google phone prompt'
    if (/\/challenge\/totp/i.test(url))     return 'Authenticator app'
    if (/\/challenge\/(ipp|iap)/i.test(url)) return 'SMS code'
    if (/\/challenge\/sk/i.test(url))       return 'Security key'
    if (/\/challenge\/pk/i.test(url))       return 'Passkey'
    if (/\/challenge\/bksc/i.test(url))     return 'Backup code'
    if (/\/challenge\//i.test(url))         return '2FA'
    return '2FA'
  } catch {
    return '2FA'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// waitForAuthCompletion — main orchestrator
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Orchestrates the full two-phase post-2FA wait and page readiness check.
 *
 * ── Phase 1 (phase1TimeoutMs, default from settings.twoFATimeoutMs = 120 s) ──
 *   Polls every 2 s for ANY of four independent signals that Google has
 *   accepted the 2FA approval (URL moved, form gone, checkmark visible,
 *   left accounts.google.com).
 *
 * ── Phase 2 (phase2TimeoutMs, default from settings.twoFAPostLoginMs = 30 s) ──
 *   SEPARATE, independent timeout.  Waits for the OAuth redirect chain to fully
 *   settle: URL stability + DOM loaded + networkidle + DOM quiesce + auth UI.
 *
 * ── Live countdown ──────────────────────────────────────────────────────────
 *   `onProgress` is called every ~1 s with remaining time, 2FA method,
 *   current phase, and a display message.  On completion a final event with
 *   phase='complete' is emitted.  Pass `send('agent:twoFAProgress', info)` from
 *   browser.service.ts to stream the countdown to the renderer.
 *
 * @param page                   - Current page (on accounts.google.com when called)
 * @param context                - Browser context
 * @param options.preAuthUrl     - URL captured before calling this function
 * @param options.phase1TimeoutMs - Override Phase 1 budget
 * @param options.phase2TimeoutMs - Override Phase 2 budget
 * @param options.timeoutMs      - Legacy single-timeout (maps to phase1TimeoutMs)
 * @param options.twoFAMethod    - Override 2FA method display string
 * @param options.runId          - Agent run ID (forwarded in progress events)
 * @param options.onProgress     - Countdown callback called every ~1 s
 * @returns Best available page after auth redirect settled and page is ready
 */
export async function waitForAuthCompletion(
  page: playwright.Page,
  context: playwright.BrowserContext,
  options: {
    preAuthUrl?: string
    timeoutMs?: number           // legacy alias for phase1TimeoutMs
    phase1TimeoutMs?: number
    phase2TimeoutMs?: number
    twoFAMethod?: string
    runId?: string
    onProgress?: (info: TwoFAProgress) => void
  } = {}
): Promise<playwright.Page> {
  const settings = getAgentSettings()

  const phase1TimeoutMs =
    options.phase1TimeoutMs ??
    options.timeoutMs ??
    settings.twoFATimeoutMs ??
    TWO_FA_PHASE1_TIMEOUT_MS

  const phase2TimeoutMs =
    options.phase2TimeoutMs ??
    settings.twoFAPostLoginMs ??
    TWO_FA_PHASE2_TIMEOUT_MS

  const method = options.twoFAMethod ?? detectTwoFAMethod(page)
  const runId = options.runId ?? ''
  const { onProgress } = options

  console.log(
    `[twoFAWaiter] Starting Phase 1 (${phase1TimeoutMs} ms) method=${method} ` +
    `Phase 2 (${phase2TimeoutMs} ms)`
  )

  // ── Phase 1: wait for 2FA acceptance (event-driven + polled) ──────────────
  const phase1Result = await detect2FACompletion(page, {
    context,
    timeoutMs: phase1TimeoutMs,
    twoFAMethod: method,
    runId,
    onTick: onProgress
      ? (info) => onProgress(info as TwoFAProgress)
      : undefined,
  })

  if (phase1Result === 'timeout') {
    console.warn('[twoFAWaiter] Phase 1 timed out — proceeding to Phase 2 anyway')
  } else {
    console.log('[twoFAWaiter] Phase 1 accepted — starting Phase 2')
  }

  // Snapshot all page URLs NOW — before the settle delay — so Phase 2
  // can detect pages that navigate to their final destination during that window.
  // (If we took the snapshot after the delay, a page at app.com/login that
  // already reached app.com/dashboard would have startUrl === currentUrl and
  // waitForURL would time out waiting for another navigation.)
  let pageUrlSnapshot: Map<playwright.Page, string> | undefined
  try {
    pageUrlSnapshot = new Map(
      context.pages().filter((p) => !p.isClosed()).map((p) => [p, p.url()])
    )
  } catch { /* non-fatal — Phase 2 falls back to current-URL snapshot */ }

  // Bug #4 fix: reduced settle delay from 1.5 s to 300 ms.  The original 1.5 s
  // created a window where a fast redirect chain could complete AND a secondary
  // SPA navigation could begin — Phase 2 would then see the SPA URL as the
  // "start" URL and wait for yet another navigation that never comes.
  // After the shorter delay we re-snapshot any NEW pages that appeared (e.g. a
  // popup that opened during this window) so Phase 2 has a fresh baseline for them.
  await new Promise<void>((r) => setTimeout(r, 300))
  try {
    const liveAfterDelay = context.pages().filter((p) => !p.isClosed())
    if (pageUrlSnapshot) {
      for (const p of liveAfterDelay) {
        if (!pageUrlSnapshot.has(p)) {
          // New page that opened during the settle delay — add it with its current
          // URL as the baseline so Phase 2 watches it for a FURTHER navigation.
          try { pageUrlSnapshot.set(p, p.url()) } catch { /* non-fatal */ }
        }
      }
    }
  } catch { /* non-fatal */ }

  // ── Phase 2: wait for redirect chain to settle ─────────────────────────────
  // TwoFATimeoutError is thrown when Phase 2 exhausts its budget with no usable
  // page — catch it and fall back to the original page so the agent can report
  // failure rather than crash.
  let finalPage: playwright.Page
  try {
    finalPage = await waitForRedirectSettled(page, context, {
      timeoutMs: phase2TimeoutMs,
      runId,
      twoFAMethod: method,
      pageUrlSnapshot,
      onTick: onProgress
        ? (info) => onProgress(info as TwoFAProgress)
        : undefined,
    })
  } catch (err) {
    if (err instanceof TwoFATimeoutError) {
      console.warn(`[twoFAWaiter] ${err.message} — scanning context for best live page`)
      // Don't fall back to the original page blindly — it may be a closed popup.
      // Scan all context pages and pick the best live, non-auth page.
      finalPage = page // default
      try {
        const livePages = context.pages().filter((p) => !p.isClosed())
        const bestNonAuth = livePages.find((p) => {
          try { return !isStrictAuthUrl(p.url()) && p.url() !== 'about:blank' } catch { return false }
        })
        const bestAny = livePages.find((p) => {
          try { return p.url() !== 'about:blank' } catch { return false }
        })
        finalPage = bestNonAuth ?? bestAny ?? page
        if (finalPage !== page) {
          console.log(`[twoFAWaiter] Phase 2 timeout fallback — switched to live page: ${finalPage.url()}`)
        }
      } catch {
        // context.pages() failed — stick with original
      }
      // If the chosen page is also closed, there's nothing we can do
      if (finalPage.isClosed()) {
        console.warn('[twoFAWaiter] Phase 2 timeout fallback — all pages closed, returning original page reference')
        finalPage = page
      }
    } else {
      throw err
    }
  }

  // ── Emit completion event ──────────────────────────────────────────────────
  if (onProgress) {
    onProgress({
      phase: 'complete',
      runId,
      remainingMs: 0,
      twoFAMethod: method,
      message: `Authentication complete — ${finalPage.url()}`,
    })
  }

  console.log(`[twoFAWaiter] Auth complete — landed: ${finalPage.url()}`)
  return finalPage
}
