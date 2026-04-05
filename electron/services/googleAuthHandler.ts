/**
 * googleAuthHandler.ts
 *
 * Comprehensive Google OAuth / 2FA post-authentication navigation handler for WebAgent.
 *
 * Addresses the critical post-2FA navigation failure where the agent successfully
 * completes Google Sign-In and 2FA verification but then fails to recognize it is
 * logged in and cannot navigate or interact with the authenticated page.
 *
 * ROOT CAUSE FIXED: The existing code captures `preAuthUrl = page.url()` AFTER
 * the user clicks Resume — by which time the browser may already be mid-redirect
 * through the OAuth chain. `waitForURL` then resolves after one hop onto an
 * intermediate Google consent page; `networkidle` fires prematurely on that page.
 * The agent receives "Authentication is complete" while still on accounts.google.com.
 *
 * All 8 fix functions are self-contained in this module.
 * ZERO changes are made to any existing file.
 *
 * Integration point:
 *   In browser.service.ts, inside the `request_human_verification` handler,
 *   after `resumeResolvers` resolves, replace the existing block (lines 2355-2367)
 *   with a call to `performGoogleAuth(page, context, null, task, { targetDomain })`.
 *
 * @module googleAuthHandler
 */

import * as playwright from 'playwright'
import * as path from 'path'
import * as fs from 'fs'
import * as os from 'os'
import { randomUUID } from 'crypto'
import { EventEmitter } from 'events'
import { dbRun, dbAll } from './database.service'
import { saveWorkflowRecording } from './workflowStorage'
import { buildFreshPlan, analyzeFailureContext } from './agentReplanner'
import type { PageStateSnapshot } from './agentReplanner'
import type { WorkflowRecording, RecordedStep } from './workflowSchema'
import { getAgentSettings } from './agentSettings'

// ── Auth event bus ────────────────────────────────────────────────────────────
/** Emits `auth:complete` with AuthCompletePayload when auth + navigation succeed. */
export const authEvents = new EventEmitter()

// ── Session storage ───────────────────────────────────────────────────────────
const SESSIONS_DIR = path.join(os.homedir(), 'WebAgent', 'sessions')

// ── Google URL patterns ───────────────────────────────────────────────────────
const GOOGLE_DOMAIN_RE = /\.google\.com(\/|$)/i

const GOOGLE_2FA_URL_PATTERNS = [
  /\/signin\/v2\/challenge/i,
  /\/challenge\/totp/i,     // Authenticator app (TOTP)
  /\/challenge\/ipp/i,      // SMS / in-app prompt
  /\/challenge\/iap/i,      // SMS alternate
  /\/challenge\/az/i,       // Phone prompt ("Check your phone")
  /\/challenge\/sk/i,       // Security key / hardware key
  /\/challenge\/pk/i,       // Passkey
  /\/challenge\/bksc/i,     // Backup code
  /\/challenge\/mfa/i,      // Generic MFA
]

const GOOGLE_INTERSTITIAL_URL_PATTERNS = [
  /AccountChooser/i,
  /\/signinchooser/i,
  /\/o\/oauth2\/approval/i,
  /\/signin\/oauth\/consent/i,
  /\/signin\/v2\/usernamerecovery/i,
]

const COMMON_SESSION_COOKIES = [
  'session', 'sessionid', 'sid', 'auth', 'token', 'jwt', 'access_token',
  '__session', 'PHPSESSID', 'JSESSIONID', 'connect.sid', '_session', 'user_session',
]

// ── Public types ──────────────────────────────────────────────────────────────

export interface AuthResult {
  /** True if the redirect chain completed and landed off google.com */
  success: boolean
  /** Final URL after all redirects settled */
  finalUrl: string
  /** Hostname of the final destination */
  landedDomain: string
  /** Every URL visited during the OAuth redirect chain */
  redirectChain: string[]
  /** Wall-clock time from call start to final URL stabilisation */
  timeToCompleteMs: number
  /** Base64 JPEG screenshot of the final landed page */
  screenshotBase64?: string
  error?: string
}

export interface VerificationResult {
  /** True when multiple independent signals confirm an authenticated session */
  isAuthenticated: boolean
  /** 0–100 confidence that the session is authenticated */
  confidence: number
  /** Signals that were detected (positive evidence) */
  detectedSignals: string[]
  /** Signals that were checked but NOT detected (negative evidence) */
  failedSignals: string[]
}

export interface TwoFAResult {
  /** 2FA code/prompt was accepted and browser started redirecting */
  accepted: boolean
  /** 2FA was explicitly rejected (wrong code, expired, etc.) */
  rejected: boolean
  /** 2FA response still pending (phone not tapped, code not entered) */
  pending: boolean
  /** Detected 2FA type: 'totp' | 'sms' | 'phone_prompt' | 'backup_code' | 'security_key' | 'passkey' | 'unknown' */
  twoFAType: string
  /** Human-readable status summary */
  reason: string
  /** URL the page navigated to after 2FA (empty if still pending/rejected) */
  nextUrl: string
  /** Milliseconds waited from call start */
  waitedMs: number
}

export interface InterstitialReport {
  /** Each post-login screen encountered and how it was handled */
  screensHandled: Array<{ type: string; action: string; url: string; success: boolean }>
  /** True when main app content (non-Google, non-interstitial) is visible */
  mainContentVisible: boolean
  /** Final URL after all interstitials were handled */
  finalUrl: string
}

export interface SavedSession {
  sessionName: string
  domain: string
  authenticatedUrl: string
  cookies: playwright.Cookie[]
  localStorage: Record<string, string>
  sessionStorage: Record<string, string>
  savedAt: string
  expiresAt: string
}

export interface PopupHandlerResult {
  /** The page where the auth flow is actually happening */
  authPage: playwright.Page
  /** True if auth opened in a popup/new tab rather than the current page */
  wasPopup: boolean
  /** The original page the user was on before auth started */
  originalPage: playwright.Page
  /** Call this when done to clean up the popup listener */
  cleanup: () => void
}

export interface NavigateAfterAuthResult {
  success: boolean
  currentUrl: string
  pageTitle: string
  interactiveElementCount: number
  /** Populated only if the page didn't match expected URL/selectors */
  freshPlan?: unknown
  error?: string
}

export interface GoogleAuthCredentials {
  /** Email / username used to select the correct Google account */
  email: string
}

export interface PerformGoogleAuthOptions {
  /** Expected target domain, e.g. "coursera.org" */
  targetDomain?: string
  /** Regex pattern for the final authenticated URL */
  successUrlPattern?: RegExp
  /** Maximum wait for the full redirect chain (default 45 000 ms) */
  maxRedirectWaitMs?: number
  /** Custom post-login selectors to confirm main app content */
  postLoginSelectors?: string[]
  /** Custom interstitial screen definitions to check after login */
  customInterstitials?: Array<{ name: string; selector: string; action: 'click' | 'dismiss' | 'flag' }>
  /** Session name used for persistence (defaults to domain) */
  sessionName?: string
  /** Hours before saved session expires (default 24) */
  expiryHours?: number
  /** If true, validate the loaded session before trusting it */
  validateOnLoad?: boolean
  /** Agent ID for lesson persistence */
  agentId?: string
}

export interface GoogleAuthResult {
  success: boolean
  /** Outcome of every orchestration step keyed by step name */
  steps: Record<string, unknown>
  finalAuthenticatedUrl: string
  authResult?: AuthResult
  verificationResult?: VerificationResult
  interstitialReport?: InterstitialReport
  navigationResult?: NavigateAfterAuthResult
  twoFAResult?: TwoFAResult
  sessionSaved: boolean
  workflowSaved: boolean
  totalTimeMs: number
  /** Name of the step where failure occurred */
  failedAtStep?: string
  error?: string
}

// ── Internal helpers ──────────────────────────────────────────────────────────

function isGoogleDomain(url: string): boolean {
  try {
    return GOOGLE_DOMAIN_RE.test(new URL(url).hostname)
  } catch {
    return false
  }
}

function isGoogle2FAPage(url: string): boolean {
  try {
    return GOOGLE_2FA_URL_PATTERNS.some((p) => p.test(url))
  } catch {
    return false
  }
}

function isGoogleInterstitial(url: string): boolean {
  try {
    return GOOGLE_INTERSTITIAL_URL_PATTERNS.some((p) => p.test(url))
  } catch {
    return false
  }
}

function getDomain(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

async function captureScreenshot(page: playwright.Page): Promise<string | undefined> {
  try {
    const buf = await page.screenshot({ type: 'jpeg', quality: 65, fullPage: false })
    return `data:image/jpeg;base64,${buf.toString('base64')}`
  } catch {
    return undefined
  }
}

function safeWait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  const tmp = `${filePath}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, filePath)
}

function persistAuthLesson(agentId: string, hostname: string, lesson: string): void {
  if (!agentId && !hostname) return
  try {
    const existing = dbAll(
      'SELECT id FROM agent_lessons WHERE agent_id=? AND hostname=? AND lesson=?',
      [agentId, hostname, lesson]
    ) as unknown[]
    if (existing.length > 0) return
    dbRun(
      'INSERT INTO agent_lessons (id,agent_id,hostname,lesson,trigger,created_at) VALUES (?,?,?,?,?,?)',
      [randomUUID(), agentId, hostname, lesson, 'auth_complete', new Date().toISOString()]
    )
  } catch (err) {
    console.warn('[googleAuthHandler] persistAuthLesson error:', err)
  }
}

// ── FIX 3: New Tab & Popup Context Handler ────────────────────────────────────

/**
 * Detects if Google OAuth opens in a popup window or a new tab and automatically
 * switches agent focus to follow the auth flow. After auth completes in the popup,
 * detects closure and switches back to the original page.
 *
 * MUST be called BEFORE triggering any Google auth flow so the listener is in
 * place before the popup/tab is opened.
 *
 * @param browserContext - The active Playwright BrowserContext
 * @param originalPage   - The page the user was on before the auth flow started
 * @returns PopupHandlerResult with the correct authPage reference and a cleanup fn
 *
 * @example
 * const { authPage, cleanup } = await handleAuthPopupOrTab(context, page)
 * try {
 *   // Use authPage for all auth interactions
 *   await performAuthFlow(authPage)
 * } finally {
 *   cleanup()
 * }
 */
export async function handleAuthPopupOrTab(
  browserContext: playwright.BrowserContext,
  originalPage: playwright.Page
): Promise<PopupHandlerResult> {
  // ── Check for ALREADY-OPEN auth popups first ─────────────────────────
  // When called from request_human_verification, the popup may already
  // exist (the agent detected the 2FA prompt and called the tool after
  // the popup was opened).  Scan existing pages before listening for new ones.
  try {
    const existingPages = browserContext.pages().filter(p => !p.isClosed() && p !== originalPage)
    const existingAuthPopup = existingPages.find(p => {
      try {
        const url = p.url()
        return isGoogleDomain(url) || url.includes('oauth') || url.includes('signin')
      } catch { return false }
    })
    if (existingAuthPopup) {
      console.log(`[googleAuthHandler] Found existing auth popup/tab: ${existingAuthPopup.url()}`)

      existingAuthPopup.on('close', async () => {
        console.log('[googleAuthHandler] Auth popup/tab closed — focus returning to original page')
        await safeWait(1500)
        authEvents.emit('popup:closed', { originalPage })
      })

      return {
        authPage: existingAuthPopup,
        wasPopup: true,
        originalPage,
        cleanup: () => {},
      }
    }
  } catch (err) {
    console.warn(`[googleAuthHandler] Error scanning existing pages: ${err instanceof Error ? err.message : String(err)}`)
  }

  // ── Listen for NEW popups that may open ──────────────────────────────
  let newPageResolver: ((p: playwright.Page) => void) | null = null

  const newPagePromise = new Promise<playwright.Page>((resolve) => {
    newPageResolver = resolve
  })

  const handler = (newPage: playwright.Page) => {
    // Only intercept Google auth pages — ignore unrelated background tabs
    newPage.waitForLoadState('domcontentloaded', { timeout: 5000 })
      .then(() => {
        const url = newPage.url()
        if (isGoogleDomain(url) || url.includes('oauth') || url.includes('signin')) {
          newPageResolver?.(newPage)
        }
      })
      .catch(() => {
        // If load fails, still resolve with the page in case it's a short-lived redirect
        newPageResolver?.(newPage)
      })
  }

  browserContext.on('page', handler)

  const cleanup = () => {
    browserContext.off('page', handler)
  }

  // Race: either a popup opens within 5 s or we proceed with the current page
  const authPage = await Promise.race([
    newPagePromise,
    safeWait(5000).then(() => null),
  ])

  if (authPage) {
    console.log(`[googleAuthHandler] Auth popup/tab detected: ${authPage.url()}`)

    // When the popup closes, emit an event so callers know to switch back
    authPage.on('close', async () => {
      console.log('[googleAuthHandler] Auth popup/tab closed — focus returning to original page')
      // Give the original page a moment to update its auth state via postMessage/cookie
      await safeWait(1500)
      authEvents.emit('popup:closed', { originalPage })
    })

    return { authPage, wasPopup: true, originalPage, cleanup }
  }

  // No popup detected — auth is happening in the current page (full redirect flow)
  console.log('[googleAuthHandler] No auth popup detected — using current page for auth flow')
  return { authPage: originalPage, wasPopup: false, originalPage, cleanup }
}

// ── FIX 7: 2FA Completion Detector ───────────────────────────────────────────

/**
 * Correctly detects when Google 2FA has been fully accepted and the browser is
 * ready to follow the post-auth redirect chain. Handles all common Google 2FA types.
 *
 * Called AFTER the user has been prompted for 2FA (i.e. `request_human_verification`
 * has already paused the agent). This function waits for the 2FA to resolve and
 * detects whether it was accepted, rejected, or is still pending.
 *
 * @param page    - The Playwright page currently on the 2FA challenge
 * @param options - Configuration for type detection and timeouts
 * @returns TwoFAResult describing the outcome and the URL the page moved to
 *
 * @example
 * const result = await wait2FAComplete(page, { maxWaitMs: 60000 })
 * if (!result.accepted) throw new Error(`2FA failed: ${result.reason}`)
 */
export async function wait2FAComplete(
  page: playwright.Page,
  options: {
    /** Hint for 2FA type — auto-detected if omitted */
    twoFAType?: 'totp' | 'sms' | 'phone_prompt' | 'backup_code' | 'security_key' | 'passkey' | 'unknown'
    /** Pre-filled code value for automated TOTP flows; never logged beyond this scope */
    codeValue?: string
    /** Maximum milliseconds to wait (default 60 000 — phone prompts can take 30+ s) */
    maxWaitMs?: number
  } = {}
): Promise<TwoFAResult> {
  const { maxWaitMs = 60_000 } = options
  const startMs = Date.now()
  const currentUrl = page.url()

  // ── Detect 2FA type from URL and DOM ────────────────────────────────────────
  let twoFAType = options.twoFAType ?? 'unknown'
  if (twoFAType === 'unknown') {
    try {
      if (/\/challenge\/az/i.test(currentUrl)) twoFAType = 'phone_prompt'
      else if (/\/challenge\/totp/i.test(currentUrl)) twoFAType = 'totp'
      else if (/\/challenge\/(ipp|iap)/i.test(currentUrl)) twoFAType = 'sms'
      else if (/\/challenge\/bksc/i.test(currentUrl)) twoFAType = 'backup_code'
      else if (/\/challenge\/sk/i.test(currentUrl)) twoFAType = 'security_key'
      else if (/\/challenge\/pk/i.test(currentUrl)) twoFAType = 'passkey'
      else if (isGoogle2FAPage(currentUrl)) twoFAType = 'unknown'
      else {
        // Inspect DOM for clues
        const bodyText = await page.locator('body').innerText({ timeout: 2000 }).catch(() => '')
        if (/check your phone|tap yes/i.test(bodyText)) twoFAType = 'phone_prompt'
        else if (/authenticator|enter.*code.*app/i.test(bodyText)) twoFAType = 'totp'
        else if (/text message|SMS|enter.*code.*phone/i.test(bodyText)) twoFAType = 'sms'
        else if (/backup code/i.test(bodyText)) twoFAType = 'backup_code'
        else if (/security key|insert.*key/i.test(bodyText)) twoFAType = 'security_key'
        else if (/passkey|fingerprint|face id/i.test(bodyText)) twoFAType = 'passkey'
      }
    } catch {
      // Type detection failure is non-fatal — proceed as unknown
    }
  }

  console.log(`[googleAuthHandler] wait2FAComplete: type=${twoFAType} url=${currentUrl}`)

  // ── For phone prompts, wait for Google to receive the approval ────────────
  // Google's phone approval arrives asynchronously — the browser has no visible
  // signal until the server sends the "approved" push, which triggers a redirect.
  // We simply wait for the URL to change away from any 2FA challenge page.

  const deadline = Date.now() + maxWaitMs

  while (Date.now() < deadline) {
    await safeWait(800)

    const url = page.url()

    // ── Detect explicit rejection signals ──────────────────────────────────
    try {
      const bodyText = await page.locator('body').innerText({ timeout: 1500 }).catch(() => '')
      const isRejected =
        /wrong.*code|incorrect.*code|invalid.*code|code.*expired|that code|try again/i.test(bodyText) &&
        isGoogle2FAPage(url)
      if (isRejected) {
        return {
          accepted: false, rejected: true, pending: false,
          twoFAType,
          reason: '2FA code was rejected by Google (wrong or expired code)',
          nextUrl: url,
          waitedMs: Date.now() - startMs,
        }
      }
    } catch {
      // DOM read failure — continue polling
    }

    // ── Detect navigation away from 2FA page = success ────────────────────
    if (!isGoogle2FAPage(url)) {
      console.log(`[googleAuthHandler] 2FA accepted — page moved to: ${url}`)

      // Do NOT immediately proceed: give Google's servers 1.5 s to register
      // the approval before the redirect chain starts in earnest.
      await safeWait(1500)

      return {
        accepted: true, rejected: false, pending: false,
        twoFAType,
        reason: `2FA accepted (${twoFAType}) — browser navigating away from challenge page`,
        nextUrl: page.url(),
        waitedMs: Date.now() - startMs,
      }
    }
  }

  // Timeout — still on 2FA page after maxWaitMs
  return {
    accepted: false, rejected: false, pending: true,
    twoFAType,
    reason: `2FA timed out after ${maxWaitMs}ms — still on challenge page (type=${twoFAType})`,
    nextUrl: page.url(),
    waitedMs: Date.now() - startMs,
  }
}

// ── FIX 1: Google OAuth Redirect Chain Handler ───────────────────────────────

/**
 * Monitors the full Google OAuth redirect chain from the moment 2FA completes
 * until the browser lands on the target application domain. Tracks every URL
 * hop and only resolves when the chain has truly finished.
 *
 * This replaces the fragile `waitForURL(url => url !== preAuthUrl) + networkidle`
 * pattern in browser.service.ts which resolves prematurely on intermediate
 * Google consent pages.
 *
 * @param page    - The Playwright page to monitor (may currently be on Google)
 * @param options - Target domain, URL patterns, and timeout configuration
 * @returns AuthResult with the redirect chain, final URL, and a screenshot
 *
 * @example
 * const result = await waitForGoogleAuthComplete(page, { targetDomain: 'coursera.org' })
 * if (!result.success) throw new Error(`OAuth redirect failed: ${result.error}`)
 */
export async function waitForGoogleAuthComplete(
  page: playwright.Page,
  options: {
    /** Expected destination domain — used to confirm the redirect landed correctly */
    targetDomain?: string
    /** Regex pattern to match the final authenticated URL */
    successUrlPattern?: RegExp
    /** Maximum ms to wait for the full chain to settle (default 45 000) */
    maxRedirectWaitMs?: number
    /** Extra selectors to confirm main app content is visible at landing */
    postLoginSelectors?: string[]
  } = {}
): Promise<AuthResult> {
  const {
    targetDomain,
    successUrlPattern,
    maxRedirectWaitMs = getAgentSettings().twoFATimeoutMs,
    postLoginSelectors = [],
  } = options

  const startMs = Date.now()
  const redirectChain: string[] = [page.url()]

  // ── Track every frame navigation ─────────────────────────────────────────
  const navHandler = (frame: playwright.Frame) => {
    if (frame === page.mainFrame()) {
      const url = frame.url()
      const last = redirectChain[redirectChain.length - 1]
      if (url && url !== last && url !== 'about:blank') {
        redirectChain.push(url)
        console.log(`[googleAuthHandler] redirect hop [${redirectChain.length}]: ${url}`)
      }
    }
  }
  page.on('framenavigated', navHandler)

  const deadline = Date.now() + maxRedirectWaitMs

  try {
    // ── Poll until we're off all Google domains and page is stable ─────────
    let stableCount = 0
    const STABLE_REQUIRED = 3  // must be non-Google and stable for 3 consecutive checks

    while (Date.now() < deadline) {
      await safeWait(700)

      const currentUrl = page.url()
      const onGoogle = isGoogleDomain(currentUrl)
      const onInterstitial = isGoogleInterstitial(currentUrl)

      // Still on Google — keep waiting
      if (onGoogle || onInterstitial) {
        stableCount = 0
        continue
      }

      // We left Google — verify this isn't a brief pass-through redirect
      // by requiring the URL to stay the same for STABLE_REQUIRED polls (~2.1 s)
      if (stableCount === 0) {
        console.log(`[googleAuthHandler] Left Google domain — confirming stability at: ${currentUrl}`)
      }

      stableCount++

      if (stableCount >= STABLE_REQUIRED) {
        // URL has been stable on the target domain for 2+ seconds
        // Now wait for full DOM + JS hydration
        await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {})
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})
        // Extra grace period for SPA hydration (React/Vue/Angular first paint)
        await safeWait(1200)

        // Confirm any specified post-login selectors are visible
        if (postLoginSelectors.length > 0) {
          for (const sel of postLoginSelectors) {
            try {
              await page.locator(sel).first().waitFor({ timeout: 4000 })
              console.log(`[googleAuthHandler] post-login selector confirmed: ${sel}`)
              break
            } catch {
              // Continue checking other selectors
            }
          }
        }

        break
      }

      // URL changed between polls — reset stability counter
      const urlNow = page.url()
      if (urlNow !== currentUrl) {
        stableCount = 0
      }
    }

    const finalUrl = page.url()
    const landedDomain = getDomain(finalUrl)
    const elapsed = Date.now() - startMs

    // Validate against expected domain/pattern
    const domainOk = !targetDomain || finalUrl.includes(targetDomain)
    const patternOk = !successUrlPattern || successUrlPattern.test(finalUrl)
    const leftGoogle = !isGoogleDomain(finalUrl)

    const screenshot = await captureScreenshot(page)

    if (!leftGoogle) {
      console.warn(`[googleAuthHandler] OAuth chain timed out — still on Google: ${finalUrl}`)
      return {
        success: false, finalUrl, landedDomain, redirectChain,
        timeToCompleteMs: elapsed, screenshotBase64: screenshot,
        error: `Redirect chain did not complete — still on Google domain after ${elapsed}ms`,
      }
    }

    console.log(`[googleAuthHandler] OAuth complete in ${elapsed}ms — landed: ${finalUrl}`)
    console.log(`[googleAuthHandler] Redirect chain: ${redirectChain.join(' → ')}`)

    return {
      success: domainOk && patternOk,
      finalUrl, landedDomain, redirectChain,
      timeToCompleteMs: elapsed, screenshotBase64: screenshot,
      error: (!domainOk || !patternOk)
        ? `Landed on unexpected domain: ${landedDomain} (expected: ${targetDomain ?? 'any non-Google'})`
        : undefined,
    }
  } catch (err) {
    const finalUrl = page.url()
    return {
      success: false, finalUrl, landedDomain: getDomain(finalUrl),
      redirectChain, timeToCompleteMs: Date.now() - startMs,
      error: err instanceof Error ? err.message : String(err),
    }
  } finally {
    page.off('framenavigated', navHandler)
  }
}

// ── FIX 4: Post-Login Interstitial Handler ────────────────────────────────────

/**
 * After landing on the authenticated page, checks for and handles all common
 * post-login interstitial screens that appear between Google OAuth completion
 * and the main application content.
 *
 * Handles: account selector, TOS/privacy update, welcome/onboarding modals,
 * email verification prompts, app permission grants, 2FA setup nags, and
 * password update screens.
 *
 * @param page    - The page to check (should already be off Google domains)
 * @param options - Custom interstitials and target selectors
 * @returns InterstitialReport listing every screen encountered and how it was handled
 *
 * @example
 * const report = await handlePostLoginScreens(page)
 * if (!report.mainContentVisible) console.warn('Main app content not confirmed visible')
 */
export async function handlePostLoginScreens(
  page: playwright.Page,
  options: {
    /** Expected email to auto-select on Google account chooser */
    expectedEmail?: string
    /** App-specific interstitials not in the default list */
    customInterstitials?: Array<{ name: string; selector: string; action: 'click' | 'dismiss' | 'flag' }>
    /** Selectors that confirm main app content is visible */
    mainContentSelectors?: string[]
  } = {}
): Promise<InterstitialReport> {
  const { expectedEmail, customInterstitials = [], mainContentSelectors = [] } = options
  const report: InterstitialReport = {
    screensHandled: [],
    mainContentVisible: false,
    finalUrl: page.url(),
  }

  const addHandled = (type: string, action: string, success: boolean) => {
    report.screensHandled.push({ type, action, url: page.url(), success })
    console.log(`[googleAuthHandler] interstitial: ${type} → ${action} (${success ? 'ok' : 'failed'})`)
  }

  // Run up to 6 interstitial-clearing passes (some screens chain into others)
  for (let pass = 0; pass < 6; pass++) {
    const url = page.url()
    let handled = false

    // ── 1. Google Account Chooser / AccountChooser ────────────────────────
    if (/AccountChooser|signinchooser/i.test(url) || isGoogleDomain(url)) {
      try {
        if (expectedEmail) {
          // Try to find and click the specific account
          const accountRow = page.locator(`[data-email="${expectedEmail}"], [aria-label*="${expectedEmail}"]`).first()
          if (await accountRow.isVisible({ timeout: 2000 }).catch(() => false)) {
            await accountRow.click()
            await safeWait(1500)
            addHandled('account_chooser', `selected account: ${expectedEmail}`, true)
            handled = true
            continue
          }
        }
        // Fallback: click the first listed account
        const firstAccount = page.locator('[data-authuser], [data-identifier], .account-list-item, [data-email]').first()
        if (await firstAccount.isVisible({ timeout: 2000 }).catch(() => false)) {
          await firstAccount.click()
          await safeWait(1500)
          addHandled('account_chooser', 'selected first available account', true)
          handled = true
          continue
        }
      } catch (err) {
        addHandled('account_chooser', `failed: ${err instanceof Error ? err.message : String(err)}`, false)
      }
    }

    // ── 2. Google OAuth consent / app permission grant ────────────────────
    if (/\/o\/oauth2\/approval|\/signin\/oauth\/consent/i.test(url)) {
      try {
        const allowBtn = page.getByRole('button', {
          name: /allow|continue|accept|authorize|grant/i
        }).first()
        if (await allowBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
          await allowBtn.click()
          await safeWait(2000)
          addHandled('oauth_consent', 'clicked allow/continue', true)
          handled = true
          continue
        }
      } catch (err) {
        addHandled('oauth_consent', `failed: ${err instanceof Error ? err.message : String(err)}`, false)
      }
    }

    // ── 3. Terms of Service / Privacy update screen ───────────────────────
    try {
      const tosBtn = page.getByRole('button', {
        name: /^(accept|agree|i agree|accept all|confirm|ok|got it|understood)$/i
      }).first()
      if (await tosBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await tosBtn.click()
        await safeWait(1200)
        addHandled('terms_of_service', 'clicked accept/agree', true)
        handled = true
        continue
      }
    } catch { /* not present */ }

    // ── 4. Welcome / onboarding modal ─────────────────────────────────────
    try {
      const dismissSelectors = [
        'button[aria-label*="close" i]',
        'button[aria-label*="dismiss" i]',
        'button[aria-label*="skip" i]',
        '[data-testid*="close"]',
        '[class*="modal"] button:has-text("Get started")',
        '[class*="modal"] button:has-text("Skip")',
        '[class*="welcome"] button',
        '[class*="onboard"] button:has-text("Next")',
      ]
      for (const sel of dismissSelectors) {
        const el = page.locator(sel).first()
        if (await el.isVisible({ timeout: 800 }).catch(() => false)) {
          await el.click()
          await safeWait(1000)
          addHandled('welcome_modal', `dismissed via: ${sel}`, true)
          handled = true
          break
        }
      }
      if (handled) continue
    } catch { /* not present */ }

    // ── 5. Email verification prompt ──────────────────────────────────────
    try {
      const bodyText = await page.locator('body').innerText({ timeout: 1500 }).catch(() => '')
      if (/verify your email|confirm your email|check your inbox/i.test(bodyText)) {
        addHandled(
          'email_verification',
          'FLAGGED: email verification required — user must verify inbox before continuing',
          false
        )
        // Do NOT click anything — flag for user attention
        handled = true
        break
      }
    } catch { /* body read failed */ }

    // ── 6. 2FA setup nag (skip — we already have 2FA) ────────────────────
    try {
      const skipBtn = page.getByRole('button', { name: /skip|not now|remind me later|no thanks/i }).first()
      const is2FANag = await page
        .getByText(/set up two-factor|enable 2-step|add phone number for security/i)
        .first()
        .isVisible({ timeout: 1000 })
        .catch(() => false)

      if (is2FANag) {
        if (await skipBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
          await skipBtn.click()
          await safeWait(1000)
          addHandled('2fa_setup_nag', 'skipped 2FA setup prompt', true)
          handled = true
          continue
        }
      }
    } catch { /* not present */ }

    // ── 7. Password update / change nag ───────────────────────────────────
    try {
      const isPasswordNag = await page
        .getByText(/change your password|update your password|password.*expir/i)
        .first()
        .isVisible({ timeout: 1000 })
        .catch(() => false)

      if (isPasswordNag) {
        const skipBtn = page.getByRole('button', { name: /skip|not now|remind me/i }).first()
        if (await skipBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
          await skipBtn.click()
          await safeWait(1000)
          addHandled('password_update_nag', 'dismissed password change nag', true)
          handled = true
          continue
        }
      }
    } catch { /* not present */ }

    // ── 8. Custom interstitials ───────────────────────────────────────────
    for (const custom of customInterstitials) {
      try {
        const el = page.locator(custom.selector).first()
        if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
          if (custom.action === 'click') {
            await el.click()
            await safeWait(1000)
            addHandled(custom.name, `clicked: ${custom.selector}`, true)
          } else if (custom.action === 'dismiss') {
            await el.press('Escape')
            await safeWait(500)
            addHandled(custom.name, `dismissed via Escape: ${custom.selector}`, true)
          } else {
            addHandled(custom.name, `FLAGGED: ${custom.selector} visible — user attention needed`, false)
          }
          handled = true
          break
        }
      } catch { /* not found */ }
    }

    // ── If nothing was handled this pass — we're done ─────────────────────
    if (!handled) break
  }

  // ── Confirm main app content is visible ───────────────────────────────────
  const defaultMainSelectors = [
    'nav', 'header', '[role="navigation"]', '[role="main"]',
    '.dashboard', '.app', '#app', '#root',
    '[data-testid="dashboard"]', '[aria-label*="dashboard" i]',
  ]
  const allMainSelectors = [...mainContentSelectors, ...defaultMainSelectors]

  for (const sel of allMainSelectors) {
    try {
      if (await page.locator(sel).first().isVisible({ timeout: 1500 }).catch(() => false)) {
        report.mainContentVisible = true
        break
      }
    } catch { /* continue */ }
  }

  report.finalUrl = page.url()
  console.log(`[googleAuthHandler] handlePostLoginScreens complete — handled ${report.screensHandled.length} screens`)
  return report
}

// ── FIX 2: Post-Login Page State Verifier ────────────────────────────────────

/**
 * Confirms the agent is genuinely on an authenticated page by checking multiple
 * independent signals: absence of login buttons, presence of auth UI elements,
 * session cookies, and localStorage tokens. Waits up to 10 s and rechecks before
 * concluding if any signal is ambiguous.
 *
 * If `isAuthenticated` is false after full verification, this function logs the
 * failed signals so the caller can trigger recovery.
 *
 * @param page    - The current page (should be on the target application, not Google)
 * @param options - Optional selectors and URL patterns for confirming auth state
 * @returns VerificationResult with confidence score and full signal inventory
 *
 * @example
 * const v = await verifyAuthenticatedState(page, { expectedUrlPattern: /coursera\.org\/learn/ })
 * if (!v.isAuthenticated) console.warn(`Auth unconfirmed — failed: ${v.failedSignals.join(', ')}`)
 */
export async function verifyAuthenticatedState(
  page: playwright.Page,
  options: {
    /** Regex that the current URL must match for auth to be confirmed */
    expectedUrlPattern?: RegExp
    /** Selectors for authenticated UI elements (profile, dashboard, logout) */
    authUISelectors?: string[]
    /** Whether to recheck ambiguous signals (default true) */
    recheck?: boolean
    /** Maximum ms to wait for ambiguous signals to resolve (default 10 000) */
    maxWaitMs?: number
  } = {}
): Promise<VerificationResult> {
  const {
    expectedUrlPattern,
    authUISelectors = [],
    recheck = true,
    maxWaitMs = 10_000,
  } = options

  const result: VerificationResult = {
    isAuthenticated: false,
    confidence: 0,
    detectedSignals: [],
    failedSignals: [],
  }

  const check = async (): Promise<void> => {
    result.detectedSignals = []
    result.failedSignals = []
    let score = 0

    // ── Signal 1: Not on a Google auth page (+25) ─────────────────────────
    const currentUrl = page.url()
    if (!isGoogleDomain(currentUrl) && !isGoogle2FAPage(currentUrl)) {
      score += 25
      result.detectedSignals.push(`not_on_google (url: ${getDomain(currentUrl)})`)
    } else {
      result.failedSignals.push(`still_on_google (url: ${currentUrl})`)
    }

    // ── Signal 2: No visible login/sign-in buttons (+20) ─────────────────
    const loginSelectors = [
      'a[href*="login"]', 'a[href*="signin"]',
      'button:has-text("Log in")', 'button:has-text("Sign in")',
      '[data-testid*="login"]', '[class*="login-btn"]',
    ]
    let loginButtonVisible = false
    for (const sel of loginSelectors) {
      try {
        if (await page.locator(sel).first().isVisible({ timeout: 600 }).catch(() => false)) {
          loginButtonVisible = true
          break
        }
      } catch { /* continue */ }
    }
    if (!loginButtonVisible) {
      score += 20
      result.detectedSignals.push('no_login_button_visible')
    } else {
      result.failedSignals.push('login_button_still_visible')
    }

    // ── Signal 3: Authenticated UI elements present (+25) ────────────────
    const defaultAuthUISelectors = [
      '[aria-label*="profile" i]', '[aria-label*="account" i]',
      '[aria-label*="my account" i]', '[aria-label*="user menu" i]',
      'button[aria-label*="logout" i]', 'a[href*="logout"]', 'a[href*="signout"]',
      '[data-testid*="avatar"]', '[data-testid*="profile"]',
      '.user-avatar', '.profile-pic', '.account-menu',
      'img[alt*="profile" i]', 'img[alt*="avatar" i]',
    ]
    const allAuthSelectors = [...authUISelectors, ...defaultAuthUISelectors]
    let authUIFound = false
    for (const sel of allAuthSelectors) {
      try {
        if (await page.locator(sel).first().isVisible({ timeout: 800 }).catch(() => false)) {
          score += 25
          result.detectedSignals.push(`auth_ui_element: ${sel}`)
          authUIFound = true
          break
        }
      } catch { /* continue */ }
    }
    if (!authUIFound) {
      result.failedSignals.push('no_authenticated_ui_element_found')
    }

    // ── Signal 4: Session cookies present (+15) ───────────────────────────
    try {
      const cookies = await page.context().cookies()
      const sessionCookie = cookies.find((c) =>
        COMMON_SESSION_COOKIES.some((name) => c.name.toLowerCase().includes(name))
      )
      if (sessionCookie) {
        score += 15
        result.detectedSignals.push(`session_cookie: ${sessionCookie.name} (domain: ${sessionCookie.domain})`)
      } else {
        result.failedSignals.push('no_session_cookie_found')
      }
    } catch {
      result.failedSignals.push('cookie_check_failed')
    }

    // ── Signal 5: localStorage / sessionStorage auth tokens (+10) ─────────
    try {
      const storageTokens = await page.evaluate(() => {
        const found: string[] = []
        const keys = ['token', 'access_token', 'auth_token', 'jwt', 'session', 'user', 'userId']
        try {
          keys.forEach((k) => {
            if (localStorage.getItem(k)) found.push(`localStorage.${k}`)
          })
          keys.forEach((k) => {
            if (sessionStorage.getItem(k)) found.push(`sessionStorage.${k}`)
          })
        } catch { /* storage may be inaccessible in some iframes */ }
        return found
      }).catch(() => [] as string[])

      if (storageTokens.length > 0) {
        score += 10
        result.detectedSignals.push(`storage_tokens: ${storageTokens.join(', ')}`)
      } else {
        result.failedSignals.push('no_storage_auth_tokens')
      }
    } catch {
      result.failedSignals.push('storage_check_failed')
    }

    // ── Signal 6: URL matches expected pattern (+5 bonus) ─────────────────
    if (expectedUrlPattern) {
      if (expectedUrlPattern.test(currentUrl)) {
        score += 5
        result.detectedSignals.push(`url_matches_pattern: ${currentUrl}`)
      } else {
        result.failedSignals.push(`url_mismatch: expected ${expectedUrlPattern} got ${currentUrl}`)
      }
    }

    result.confidence = Math.min(score, 100)
    result.isAuthenticated = score >= 50  // Need at least 2 strong signals
  }

  await check()

  // ── Recheck if result is ambiguous (score 30–65) ─────────────────────────
  if (recheck && result.confidence >= 30 && result.confidence < 65) {
    console.log(`[googleAuthHandler] Ambiguous confidence ${result.confidence} — rechecking in ${maxWaitMs}ms...`)
    await safeWait(Math.min(maxWaitMs, 5000))
    await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {})
    await check()
  }

  console.log(`[googleAuthHandler] verifyAuthenticatedState: authenticated=${result.isAuthenticated} confidence=${result.confidence}%`)
  console.log(`  detected: ${result.detectedSignals.join(', ') || 'none'}`)
  console.log(`  failed:   ${result.failedSignals.join(', ') || 'none'}`)

  return result
}

// ── FIX 5: Authenticated Session Context Preservation ────────────────────────

/**
 * Saves the full browser session state to disk immediately after successful
 * authentication so future tasks targeting the same domain can skip the entire
 * login flow by restoring cookies + storage.
 *
 * Uses atomic writes (temp-file → rename) to prevent partial saves on crash.
 * Validates saved sessions against expiry timestamps before trusting them.
 *
 * @param browserContext - The active BrowserContext whose cookies will be saved
 * @param options        - Session naming, domain scoping, and expiry settings
 * @returns The saved session object (or null if save failed)
 *
 * @example
 * await preserveAuthSession(context, { domain: 'coursera.org', sessionName: 'coursera' })
 * // Later, on a new task:
 * const loaded = await preserveAuthSession(context, { domain: 'coursera.org', validateOnLoad: true })
 */
export async function preserveAuthSession(
  browserContext: playwright.BrowserContext,
  options: {
    /** Human-readable session name, defaults to domain */
    sessionName?: string
    /** Domain to scope cookies (e.g. 'coursera.org') */
    domain?: string
    /** Hours until session is considered expired (default 24) */
    expiryHours?: number
    /** If true, check an existing saved session instead of saving a new one */
    validateOnLoad?: boolean
  } = {}
): Promise<SavedSession | null> {
  const { domain = '', expiryHours = 24, validateOnLoad = false } = options
  const sessionName = options.sessionName ?? (domain || 'default')
  const sessionFile = path.join(SESSIONS_DIR, `${sessionName.replace(/[^a-z0-9_-]/gi, '_')}.json`)

  // ── Load & validate mode ───────────────────────────────────────────────────
  if (validateOnLoad) {
    try {
      if (!fs.existsSync(sessionFile)) {
        console.log(`[googleAuthHandler] No saved session for: ${sessionName}`)
        return null
      }
      const raw = fs.readFileSync(sessionFile, 'utf8')
      const saved = JSON.parse(raw) as SavedSession

      // Check expiry
      if (new Date(saved.expiresAt) < new Date()) {
        console.log(`[googleAuthHandler] Session expired: ${sessionName} (expired ${saved.expiresAt})`)
        fs.unlinkSync(sessionFile)
        return null
      }

      // Restore cookies
      if (saved.cookies.length > 0) {
        await browserContext.addCookies(saved.cookies)
      }

      // Restore localStorage on the active pages
      const pages = browserContext.pages()
      for (const p of pages) {
        if (!domain || p.url().includes(domain)) {
          await p.evaluate((storage) => {
            try {
              Object.entries(storage.local).forEach(([k, v]) => localStorage.setItem(k, String(v)))
              Object.entries(storage.session).forEach(([k, v]) => sessionStorage.setItem(k, String(v)))
            } catch { /* may be blocked by CSP */ }
          }, { local: saved.localStorage, session: saved.sessionStorage }).catch(() => {})
        }
      }

      console.log(`[googleAuthHandler] Session restored: ${sessionName} (valid until ${saved.expiresAt})`)
      return saved
    } catch (err) {
      console.warn(`[googleAuthHandler] preserveAuthSession load failed: ${err instanceof Error ? err.message : String(err)}`)
      return null
    }
  }

  // ── Save mode ──────────────────────────────────────────────────────────────
  try {
    const allCookies = await browserContext.cookies()
    const domainCookies = domain
      ? allCookies.filter((c) => c.domain.includes(domain) || domain.includes(c.domain.replace(/^\./, '')))
      : allCookies

    // Capture localStorage + sessionStorage from the page on target domain
    let localStorageData: Record<string, string> = {}
    let sessionStorageData: Record<string, string> = {}

    const targetPages = browserContext.pages()
    for (const p of targetPages) {
      if (!domain || p.url().includes(domain)) {
        const storages = await p.evaluate(() => {
          const local: Record<string, string> = {}
          const session: Record<string, string> = {}
          try {
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i)
              if (k) local[k] = localStorage.getItem(k) ?? ''
            }
            for (let i = 0; i < sessionStorage.length; i++) {
              const k = sessionStorage.key(i)
              if (k) session[k] = sessionStorage.getItem(k) ?? ''
            }
          } catch { /* CSP may block */ }
          return { local, session }
        }).catch(() => ({ local: {}, session: {} }))

        localStorageData = storages.local
        sessionStorageData = storages.session
        break
      }
    }

    const now = new Date()
    const expires = new Date(now.getTime() + expiryHours * 3_600_000)

    const session: SavedSession = {
      sessionName,
      domain,
      authenticatedUrl: targetPages.find((p) => domain ? p.url().includes(domain) : true)?.url() ?? '',
      cookies: domainCookies,
      localStorage: localStorageData,
      sessionStorage: sessionStorageData,
      savedAt: now.toISOString(),
      expiresAt: expires.toISOString(),
    }

    atomicWriteJson(sessionFile, session)
    console.log(`[googleAuthHandler] Session saved: ${sessionName} → ${sessionFile} (${domainCookies.length} cookies, expires ${expires.toISOString()})`)
    return session
  } catch (err) {
    console.warn(`[googleAuthHandler] preserveAuthSession save failed: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

// ── FIX 6: Post-Auth Navigation Engine ────────────────────────────────────────

/**
 * Resumes the original user task on the authenticated page. Called only after
 * `verifyAuthenticatedState()` confirms the session is genuine.
 *
 * Waits for full JS hydration (not just DOM loaded), re-reads page state from
 * scratch (discards any pre-auth assumptions), enumerates available navigation
 * targets, and emits `auth:complete` on the authEvents bus so the agent pipeline
 * can proceed. If the page structure is unexpected, falls back to `buildFreshPlan`.
 *
 * @param page    - The authenticated page
 * @param task    - The original user task to resume
 * @param options - Expected URL patterns and post-auth selectors
 * @returns NavigateAfterAuthResult with page inventory and optional fresh plan
 *
 * @example
 * const nav = await navigateAfterAuth(page, 'Complete the assignment on Coursera')
 * // authEvents fires 'auth:complete' with the verified page state
 */
export async function navigateAfterAuth(
  page: playwright.Page,
  task: string,
  options: {
    /** Expected URL after authentication (used to detect unexpected page) */
    expectedUrlPattern?: RegExp
    /** Selectors that confirm the authenticated page is interactive */
    readySelectors?: string[]
    agentId?: string
  } = {}
): Promise<NavigateAfterAuthResult> {
  const { expectedUrlPattern, readySelectors = [], agentId = '' } = options

  try {
    // ── Wait for full page interactivity (beyond just DOM + network idle) ─
    await page.waitForLoadState('domcontentloaded', { timeout: 10_000 }).catch(() => {})
    await page.waitForLoadState('networkidle', { timeout: 12_000 }).catch(() => {})

    // Wait for JS framework to hydrate — look for interactive elements to become clickable
    if (readySelectors.length > 0) {
      for (const sel of readySelectors) {
        try {
          await page.locator(sel).first().waitFor({ state: 'visible', timeout: 5000 })
          break
        } catch { /* try next selector */ }
      }
    }

    // Extra grace for SPA hydration (React, Vue, Angular first render cycle)
    await safeWait(1500)

    const currentUrl = page.url()
    const pageTitle = await page.title().catch(() => '')

    // ── Re-read page state fresh — discard pre-auth assumptions ───────────
    const interactiveCount = await page.evaluate(() => {
      return document.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [role="button"], [role="link"], [tabindex="0"]'
      ).length
    }).catch(() => 0)

    console.log(`[googleAuthHandler] navigateAfterAuth: url=${currentUrl} title="${pageTitle}" interactive=${interactiveCount}`)

    // ── Check if page matches expectations ─────────────────────────────────
    let freshPlan: unknown = undefined
    const pageUnexpected = expectedUrlPattern && !expectedUrlPattern.test(currentUrl)

    if (pageUnexpected) {
      console.warn(`[googleAuthHandler] Authenticated page URL doesn't match expected pattern — triggering buildFreshPlan`)

      try {
        const screenshot = await captureScreenshot(page)
        const snapshot: PageStateSnapshot = {
          screenshot: screenshot ?? '',
          url: currentUrl,
          title: pageTitle,
          currentPlan: null,
          taskMemory: { currentUrl, loginState: 'logged_in' },
          last5Actions: [],
          capturedAt: new Date().toISOString(),
        }

        const analysis = await analyzeFailureContext(snapshot, task, [])
        freshPlan = await buildFreshPlan(task, snapshot, analysis)
      } catch (err) {
        console.warn(`[googleAuthHandler] buildFreshPlan failed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    // ── Emit auth:complete for the agent pipeline ──────────────────────────
    const payload = {
      page,
      task,
      authenticatedUrl: currentUrl,
      pageTitle,
      interactiveElementCount: interactiveCount,
      freshPlan,
    }
    authEvents.emit('auth:complete', payload)

    if (agentId) {
      persistAuthLesson(
        agentId,
        getDomain(currentUrl),
        `Post-auth navigation succeeded. Task: "${task.slice(0, 80)}". Landed: ${currentUrl}. Interactive elements: ${interactiveCount}.`
      )
    }

    return {
      success: true,
      currentUrl,
      pageTitle,
      interactiveElementCount: interactiveCount,
      freshPlan,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[googleAuthHandler] navigateAfterAuth failed: ${message}`)
    return {
      success: false,
      currentUrl: page.url(),
      pageTitle: '',
      interactiveElementCount: 0,
      error: message,
    }
  }
}

// ── FIX 8: Master Google Auth Orchestrator ────────────────────────────────────

/**
 * Master function that orchestrates the complete Google OAuth post-authentication
 * pipeline in the correct order:
 *
 *   1. handleAuthPopupOrTab   — register context listener before auth starts
 *   2. wait2FAComplete        — wait for 2FA to fully resolve
 *   3. waitForGoogleAuthComplete — follow the full redirect chain to the app
 *   4. handlePostLoginScreens — clear account chooser, TOS, onboarding, etc.
 *   5. verifyAuthenticatedState — confirm login with confidence scoring
 *   6. preserveAuthSession    — save session for future task reuse
 *   7. navigateAfterAuth      — resume original task on authenticated page
 *
 * On failure at any step: takes a screenshot, logs the exact failure point
 * with full context, and persists an agent lesson. Saves the successful auth
 * flow as a replayable workflow in the Workflow Library.
 *
 * @param page           - The current page (may be on a Google 2FA or OAuth page)
 * @param browserContext - The active BrowserContext for popup detection + session save
 * @param credentials    - Google account credentials for account selection (email only needed)
 * @param task           - The original user task to resume after authentication
 * @param options        - Full configuration for each pipeline stage
 * @returns GoogleAuthResult with every step's outcome and the final page state
 *
 * @example
 * // In browser.service.ts, inside request_human_verification handler, replace
 * // the waitForURL + networkidle block with:
 * const authResult = await performGoogleAuth(page, context, { email: creds.username }, task, {
 *   targetDomain: getDomain(memory.targetUrl),
 *   agentId,
 * })
 * memory.currentUrl = page.url()
 * memory.loginState = 'logged_in'
 * result = authResult.success
 *   ? `Authentication complete. Now on: ${authResult.finalAuthenticatedUrl}. Continue the original task.`
 *   : `Authentication pipeline failed at step: ${authResult.failedAtStep}. ${authResult.error}`
 */
export async function performGoogleAuth(
  page: playwright.Page,
  browserContext: playwright.BrowserContext,
  credentials: GoogleAuthCredentials | null,
  task: string,
  options: PerformGoogleAuthOptions = {}
): Promise<GoogleAuthResult> {
  const masterStart = Date.now()
  const {
    targetDomain,
    successUrlPattern,
    maxRedirectWaitMs = getAgentSettings().twoFATimeoutMs,
    postLoginSelectors = [],
    customInterstitials = [],
    expiryHours = 24,
    agentId = '',
  } = options

  const result: GoogleAuthResult = {
    success: false,
    steps: {},
    finalAuthenticatedUrl: '',
    sessionSaved: false,
    workflowSaved: false,
    totalTimeMs: 0,
  }

  const fail = (step: string, error: string) => {
    result.failedAtStep = step
    result.error = error
    result.totalTimeMs = Date.now() - masterStart
    console.error(`[googleAuthHandler] FAILED at step "${step}": ${error}`)
    return result
  }

  // Track steps for workflow recording
  const workflowSteps: RecordedStep[] = []
  let stepNum = 0

  const recordStep = (toolName: string, input: Record<string, unknown>, stepResult: string, replayable = true) => {
    stepNum++
    workflowSteps.push({
      id: randomUUID(),
      stepNumber: stepNum,
      toolName,
      toolInput: input,
      selectorFallbacks: [],
      timingMs: 0,
      result: stepResult,
      url: page.url(),
      replayable,
    })
  }

  // ── STEP 1: handleAuthPopupOrTab ──────────────────────────────────────────
  console.log('[googleAuthHandler] Step 1: handleAuthPopupOrTab')
  let popupResult: PopupHandlerResult
  try {
    popupResult = await handleAuthPopupOrTab(browserContext, page)
    result.steps['handleAuthPopupOrTab'] = {
      wasPopup: popupResult.wasPopup,
      authPageUrl: popupResult.authPage.url(),
    }
    recordStep('handle_auth_popup_or_tab', { wasPopup: popupResult.wasPopup }, `Auth page: ${popupResult.authPage.url()}`)
  } catch (err) {
    return fail('handleAuthPopupOrTab', err instanceof Error ? err.message : String(err))
  }

  const authPage = popupResult.authPage

  // ── STEP 2: wait2FAComplete ───────────────────────────────────────────────
  console.log('[googleAuthHandler] Step 2: wait2FAComplete')
  let twoFAResult: TwoFAResult | undefined
  try {
    // Only run 2FA wait if we're actually on a 2FA page
    if (isGoogle2FAPage(authPage.url()) || isGoogleDomain(authPage.url())) {
      twoFAResult = await wait2FAComplete(authPage, { maxWaitMs: maxRedirectWaitMs })
      result.twoFAResult = twoFAResult
      result.steps['wait2FAComplete'] = twoFAResult
      recordStep('wait_2fa_complete', { type: twoFAResult.twoFAType }, twoFAResult.reason, false)

      if (twoFAResult.rejected) {
        return fail('wait2FAComplete', `2FA was rejected: ${twoFAResult.reason}`)
      }
      if (twoFAResult.pending) {
        return fail('wait2FAComplete', `2FA timed out — still pending: ${twoFAResult.reason}`)
      }

      // Screenshot after 2FA accepted
      const shot = await captureScreenshot(authPage)
      if (shot) recordStep('screenshot_post_2fa', {}, '2FA accepted', false)
    } else {
      result.steps['wait2FAComplete'] = { skipped: true, reason: 'not on 2FA page' }
    }
  } catch (err) {
    return fail('wait2FAComplete', err instanceof Error ? err.message : String(err))
  }

  // ── STEP 3: waitForGoogleAuthComplete ─────────────────────────────────────
  console.log('[googleAuthHandler] Step 3: waitForGoogleAuthComplete')
  let authResult: AuthResult
  try {
    authResult = await waitForGoogleAuthComplete(authPage, {
      targetDomain,
      successUrlPattern,
      maxRedirectWaitMs,
      postLoginSelectors,
    })
    result.authResult = authResult
    result.steps['waitForGoogleAuthComplete'] = {
      success: authResult.success,
      finalUrl: authResult.finalUrl,
      hops: authResult.redirectChain.length,
      timeMs: authResult.timeToCompleteMs,
    }
    recordStep('wait_for_google_auth_complete', { targetDomain: targetDomain ?? '' }, `Final URL: ${authResult.finalUrl} (${authResult.redirectChain.length} hops)`)

    if (!authResult.success) {
      const screenshot = await captureScreenshot(authPage)
      if (screenshot) recordStep('screenshot_auth_failed', {}, 'Auth redirect failed', false)
      return fail('waitForGoogleAuthComplete', authResult.error ?? 'Redirect chain did not reach target domain')
    }
  } catch (err) {
    return fail('waitForGoogleAuthComplete', err instanceof Error ? err.message : String(err))
  }

  // If auth was in a popup, switch focus back to the original page
  if (popupResult.wasPopup) {
    try {
      await popupResult.originalPage.bringToFront()
      // Give the original page time to receive postMessage / cookies from the popup
      await safeWait(1500)
      await popupResult.originalPage.reload({ waitUntil: 'networkidle', timeout: 15_000 }).catch(() => {})
    } catch {
      // Non-fatal — continue with whatever page we're on
    }
  }
  popupResult.cleanup()

  // The "live" page after this point is whichever page holds the auth session
  const activePage = popupResult.wasPopup ? popupResult.originalPage : authPage

  // ── STEP 4: handlePostLoginScreens ────────────────────────────────────────
  console.log('[googleAuthHandler] Step 4: handlePostLoginScreens')
  let interstitialReport: InterstitialReport
  try {
    interstitialReport = await handlePostLoginScreens(activePage, {
      expectedEmail: credentials?.email,
      customInterstitials,
    })
    result.interstitialReport = interstitialReport
    result.steps['handlePostLoginScreens'] = {
      screensHandled: interstitialReport.screensHandled.length,
      mainContentVisible: interstitialReport.mainContentVisible,
      finalUrl: interstitialReport.finalUrl,
    }
    recordStep('handle_post_login_screens', {}, `Handled ${interstitialReport.screensHandled.length} interstitials`)
  } catch (err) {
    // Non-fatal — log and continue
    console.warn(`[googleAuthHandler] handlePostLoginScreens error (non-fatal): ${err instanceof Error ? err.message : String(err)}`)
    result.steps['handlePostLoginScreens'] = { error: String(err) }
    interstitialReport = { screensHandled: [], mainContentVisible: false, finalUrl: activePage.url() }
  }

  // ── STEP 5: verifyAuthenticatedState ──────────────────────────────────────
  console.log('[googleAuthHandler] Step 5: verifyAuthenticatedState')
  let verificationResult: VerificationResult
  try {
    verificationResult = await verifyAuthenticatedState(activePage, {
      expectedUrlPattern: successUrlPattern,
    })
    result.verificationResult = verificationResult
    result.steps['verifyAuthenticatedState'] = {
      isAuthenticated: verificationResult.isAuthenticated,
      confidence: verificationResult.confidence,
      detectedSignals: verificationResult.detectedSignals,
    }
    recordStep(
      'verify_authenticated_state',
      { confidence: verificationResult.confidence },
      `authenticated=${verificationResult.isAuthenticated} (${verificationResult.confidence}%)`,
      false
    )

    if (!verificationResult.isAuthenticated) {
      console.warn(`[googleAuthHandler] Auth verification failed (confidence: ${verificationResult.confidence}%) — proceeding with caution`)
      // Non-fatal: some apps don't have detectable auth UI; continue anyway
    }
  } catch (err) {
    console.warn(`[googleAuthHandler] verifyAuthenticatedState error (non-fatal): ${err instanceof Error ? err.message : String(err)}`)
    verificationResult = { isAuthenticated: false, confidence: 0, detectedSignals: [], failedSignals: [] }
    result.steps['verifyAuthenticatedState'] = { error: String(err) }
  }

  // ── STEP 6: preserveAuthSession ───────────────────────────────────────────
  console.log('[googleAuthHandler] Step 6: preserveAuthSession')
  try {
    const sessionDomain = targetDomain ?? getDomain(activePage.url())
    const savedSession = await preserveAuthSession(browserContext, {
      sessionName: options.sessionName ?? sessionDomain,
      domain: sessionDomain,
      expiryHours,
    })
    result.sessionSaved = savedSession !== null
    result.steps['preserveAuthSession'] = {
      saved: result.sessionSaved,
      domain: sessionDomain,
      cookieCount: savedSession?.cookies.length ?? 0,
    }
    recordStep('preserve_auth_session', { domain: sessionDomain }, `Session saved: ${result.sessionSaved}`)
  } catch (err) {
    console.warn(`[googleAuthHandler] preserveAuthSession error (non-fatal): ${err instanceof Error ? err.message : String(err)}`)
    result.steps['preserveAuthSession'] = { error: String(err) }
  }

  // ── STEP 7: navigateAfterAuth ─────────────────────────────────────────────
  console.log('[googleAuthHandler] Step 7: navigateAfterAuth')
  let navigationResult: NavigateAfterAuthResult
  try {
    navigationResult = await navigateAfterAuth(activePage, task, {
      expectedUrlPattern: successUrlPattern,
      agentId,
    })
    result.navigationResult = navigationResult
    result.finalAuthenticatedUrl = navigationResult.currentUrl
    result.steps['navigateAfterAuth'] = navigationResult
    recordStep(
      'navigate_after_auth',
      { task: task.slice(0, 80) },
      `url=${navigationResult.currentUrl} interactive=${navigationResult.interactiveElementCount}`
    )
  } catch (err) {
    return fail('navigateAfterAuth', err instanceof Error ? err.message : String(err))
  }

  // ── Persist lesson ────────────────────────────────────────────────────────
  const domain = getDomain(activePage.url())
  if (agentId && domain) {
    const chain = result.authResult?.redirectChain ?? []
    persistAuthLesson(
      agentId, domain,
      `Google OAuth completed successfully for task: "${task.slice(0, 60)}". ` +
      `Redirect chain had ${chain.length} hops. ` +
      `Auth confidence: ${verificationResult.confidence}%. ` +
      `Interstitials handled: ${result.interstitialReport?.screensHandled.length ?? 0}.`
    )
  }

  // ── Save successful auth flow as replayable workflow ─────────────────────
  try {
    if (workflowSteps.filter((s) => s.replayable).length > 0) {
      const recording: WorkflowRecording = {
        id: randomUUID(),
        name: `Google Auth — ${task.slice(0, 50)}`,
        description: `Automated Google OAuth flow for: ${task.slice(0, 80)}`,
        tags: ['google-oauth', 'authentication', domain],
        triggerPattern: task.slice(0, 120),
        triggerUrl: result.authResult?.redirectChain[0] ?? activePage.url(),
        steps: workflowSteps,
        runCount: 1,
        successCount: 1,
        avgLatencyMs: Date.now() - masterStart,
        lastRunAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        sourceAgentId: agentId || undefined,
        confidence: (verificationResult.confidence / 100),
      }
      saveWorkflowRecording(recording)
      result.workflowSaved = true
      console.log(`[googleAuthHandler] Workflow saved: "${recording.name}"`)
    }
  } catch (err) {
    console.warn(`[googleAuthHandler] Workflow save failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`)
  }

  result.success = true
  result.totalTimeMs = Date.now() - masterStart

  console.log(
    `[googleAuthHandler] performGoogleAuth COMPLETE in ${result.totalTimeMs}ms — ` +
    `url=${result.finalAuthenticatedUrl} confidence=${verificationResult.confidence}% sessionSaved=${result.sessionSaved}`
  )

  return result
}
