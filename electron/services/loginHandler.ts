/**
 * loginHandler.ts — Bulletproof login orchestration for WebAgent browser automation.
 *
 * Provides 5 exported functions:
 *   1. securePasswordEntry      — fills & verifies password field (up to 3 retries)
 *   2. findLoginSubmitButton    — multi-strategy submit/Next button detection
 *   3. clickLoginButton         — safe click with navigation-state verification + Enter fallback
 *   4. detectLoginPageType      — single-step vs multi-step login detection
 *   5. performLogin             — master orchestrator (calls the above four)
 *
 * All functions are pure-Playwright; they receive a `page` object and never import
 * from browser.service.ts to avoid circular dependencies.
 * Lesson persistence is handled via the database.service helpers that are also used by
 * browser.service.ts.
 */

import * as playwright from 'playwright'
import { randomUUID } from 'crypto'
import { dbRun, dbAll } from './database.service'

// ── Public types ────────────────────────────────────────────────────────────

export interface LoginCredentials {
  username: string
  password: string
}

export interface LoginOptions {
  /** Agent ID for lesson persistence (optional). */
  agentId?: string
  /** Hostname for scoping lessons, e.g. "github.com" (optional). */
  hostname?: string
  /** Write debug lines to console (default false). */
  debug?: boolean
  /** How many times to retry the full login sequence (default 2). */
  maxRetries?: number
}

export interface LoginResult {
  success: boolean
  message: string
  pageType?: 'single' | 'multi'
  retries?: number
}

// ── FIX 1: Bulletproof Password Entry ──────────────────────────────────────

/**
 * Finds the password field, clears it, fills it, then reads back the value to
 * confirm the browser accepted the input.  Retries up to 3 times before giving up.
 * Searches the main frame and then all sub-frames (e.g. embedded payment iframes).
 *
 * @example
 * const result = await securePasswordEntry(page, 'MySecr3t!')
 * if (!result.success) throw new Error(result.message)
 */
export async function securePasswordEntry(
  page: playwright.Page,
  password: string
): Promise<{ success: boolean; message: string }> {
  const passwordSelectorFns: Array<() => playwright.Locator> = [
    () => page.getByLabel('password', { exact: false }),
    () => page.getByLabel('Password', { exact: false }),
    () => page.locator('input[type="password"]'),
    () => page.getByPlaceholder('password', { exact: false }),
    () => page.getByPlaceholder('Password', { exact: false }),
  ]

  let field: playwright.Locator | null = null

  for (const fn of passwordSelectorFns) {
    try {
      const loc = fn().first()
      if (await loc.isVisible({ timeout: 1500 }).catch(() => false)) {
        field = loc
        break
      }
    } catch { /* try next */ }
  }

  // Search sub-frames when not found in the main frame
  if (!field) {
    outerLoop:
    for (const frame of page.frames().slice(1)) {
      const frameFns: Array<() => playwright.Locator> = [
        () => frame.locator('input[type="password"]'),
        () => frame.getByLabel('password', { exact: false }),
        () => frame.getByPlaceholder('password', { exact: false }),
      ]
      for (const fn of frameFns) {
        try {
          const loc = fn().first()
          if (await loc.isVisible({ timeout: 1000 }).catch(() => false)) {
            field = loc
            break outerLoop
          }
        } catch { /* try next */ }
      }
    }
  }

  if (!field) return { success: false, message: 'Password field not found' }

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await field.click({ timeout: 3000 })
      // selectText selects existing value so the subsequent fill replaces it cleanly
      await field.selectText({ timeout: 1000 }).catch(() => {})
      // Explicit empty-fill first ensures the field is clear even if selectText failed
      await field.fill('', { timeout: 3000 })
      await field.fill(password, { timeout: 3000 })

      const actualValue = await field.inputValue({ timeout: 1000 }).catch(() => null)
      if (actualValue === password) {
        return { success: true, message: `Password entered successfully (attempt ${attempt + 1})` }
      }

      // Value mismatch — short pause then retry
      await page.waitForTimeout(300)
    } catch (err) {
      if (attempt === 2) {
        return {
          success: false,
          message: `Password entry failed: ${err instanceof Error ? err.message : String(err)}`
        }
      }
      await page.waitForTimeout(500)
    }
  }

  return { success: false, message: 'Password verification failed after 3 attempts' }
}

// ── FIX 2: Reliable Submit/Next Button Detection ────────────────────────────

/**
 * Searches the page (including sub-frames) for a visible submit or Next button using
 * progressively broader strategies.  Returns the first visible locator, or null if none.
 *
 * @example
 * const btn = await findLoginSubmitButton(page)
 * if (btn) await clickLoginButton(page, btn)
 */
export async function findLoginSubmitButton(
  page: playwright.Page
): Promise<playwright.Locator | null> {
  const strategies: Array<() => playwright.Locator> = [
    // Strict label patterns (most precise)
    () => page.getByRole('button', { name: /^(sign in|log in|login|continue|next|submit)$/i }),
    () => page.getByRole('button', { name: /sign.?in/i }),
    () => page.getByRole('button', { name: /log.?in/i }),
    () => page.getByRole('button', { name: /continue/i }),
    () => page.getByRole('button', { name: /next/i }),
    () => page.getByRole('button', { name: /submit/i }),
    // HTML attribute fallbacks
    () => page.locator('input[type="submit"]'),
    () => page.locator('button[type="submit"]'),
    () => page.locator('form button:not([type="button"])'),
    // Last resort: last button inside a form
    () => page.locator('form button').last(),
  ]

  for (const fn of strategies) {
    try {
      const loc = fn().first()
      if (await loc.isVisible({ timeout: 1000 }).catch(() => false)) {
        return loc
      }
    } catch { /* try next */ }
  }

  // Search sub-frames
  for (const frame of page.frames().slice(1)) {
    const frameFns: Array<() => playwright.Locator> = [
      () => frame.getByRole('button', { name: /sign.?in|log.?in|continue|next|submit/i }),
      () => frame.locator('input[type="submit"]'),
      () => frame.locator('button[type="submit"]'),
    ]
    for (const fn of frameFns) {
      try {
        const loc = fn().first()
        if (await loc.isVisible({ timeout: 800 }).catch(() => false)) {
          return loc
        }
      } catch { /* try next */ }
    }
  }

  return null
}

// ── FIX 3: Safe Button Click With State Verification ───────────────────────

/**
 * Clicks a button locator and waits for either a URL change or a domcontentloaded event.
 * Falls back to pressing Enter if the click itself throws.
 * Returns whether a page navigation was detected, so the caller can branch on it.
 *
 * @example
 * const result = await clickLoginButton(page, submitLocator)
 * if (!result.success) throw new Error(result.message)
 */
export async function clickLoginButton(
  page: playwright.Page,
  buttonLocator: playwright.Locator
): Promise<{ success: boolean; message: string; navigated: boolean }> {
  const urlBefore = page.url()

  try {
    // Wait for the button to become enabled (some SPAs enable it after typing)
    const isDisabled = await buttonLocator.isDisabled({ timeout: 1000 }).catch(() => false)
    if (isDisabled) {
      await page.waitForFunction(
        () => {
          const btns = document.querySelectorAll<HTMLButtonElement>(
            'button[type="submit"], input[type="submit"]'
          )
          return Array.from(btns).some((b) => !b.disabled)
        },
        { timeout: 3000 }
      ).catch(() => { /* proceed anyway */ })
    }

    await buttonLocator.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {})
    await buttonLocator.click({ timeout: 6000 })

    // Phase 1: wait for the submit to trigger a URL change or first domcontentloaded.
    // Resolves on whichever fires first (URL hop or initial load event).
    await Promise.race([
      page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {}),
      page.waitForURL((url) => url.toString() !== urlBefore, { timeout: 5000 }).catch(() => {}),
    ])

    // Phase 2: let the full redirect chain complete (session cookie issuance → 302 →
    // final dashboard). Without this, callers get the intermediate callback URL.
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {})
    // Small grace period for any final in-flight redirects after network idle
    await new Promise(res => setTimeout(res, 300))

    const urlAfter = page.url()
    const navigated = urlAfter !== urlBefore

    return {
      success: true,
      message: navigated ? `Clicked submit, navigated to: ${urlAfter}` : 'Clicked submit button (no navigation)',
      navigated
    }
  } catch (err) {
    // Fallback: submit via Enter key
    try {
      await page.keyboard.press('Enter')
      await page.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => {})
      const urlAfter = page.url()
      const navigated = urlAfter !== urlBefore
      return {
        success: true,
        message: `Submitted via Enter key${navigated ? `, navigated to: ${urlAfter}` : ''}`,
        navigated
      }
    } catch (enterErr) {
      return {
        success: false,
        message: `Button click failed: ${err instanceof Error ? err.message : String(err)}`,
        navigated: false
      }
    }
  }
}

// ── FIX 4: Multi-Step Login Page Handling ───────────────────────────────────

/**
 * Examines the current page to detect whether it is a single-step form (username +
 * password visible at once) or a multi-step form (username only, password appears
 * after clicking Next).
 *
 * @example
 * const info = await detectLoginPageType(page)
 * if (info.type === 'multi') { // fill username first, click Next, then fill password }
 */
export async function detectLoginPageType(
  page: playwright.Page
): Promise<{ type: 'single' | 'multi'; hasUsernameField: boolean; hasPasswordField: boolean }> {
  const [hasUsername, hasPassword] = await Promise.all([
    page.locator(
      'input[type="email"], input[type="text"][name*="user" i], input[type="text"][name*="email" i], input[name*="username" i]'
    ).first().isVisible({ timeout: 1000 }).catch(() => false),
    page.locator('input[type="password"]').first().isVisible({ timeout: 1000 }).catch(() => false),
  ])

  return {
    type: hasUsername && hasPassword ? 'single' : (hasUsername && !hasPassword ? 'multi' : 'single'),
    hasUsernameField: hasUsername,
    hasPasswordField: hasPassword,
  }
}

// ── FIX 5: Login Flow Orchestrator ──────────────────────────────────────────

/**
 * Master login function.  Detects page type, fills username, handles multi-step
 * forms, verifies password entry, and clicks submit.  Retries the full sequence
 * up to `maxRetries` times (default 2) and persists lessons on both success and failure.
 *
 * @example
 * const result = await performLogin(page, { username: 'me@example.com', password: 'secret' }, {
 *   agentId, hostname: 'example.com', debug: true
 * })
 * if (!result.success) console.error(result.message)
 */
export async function performLogin(
  page: playwright.Page,
  credentials: LoginCredentials,
  options: LoginOptions = {}
): Promise<LoginResult> {
  const { agentId = '', hostname = '', debug = false, maxRetries = 2 } = options
  const log = debug ? (...args: unknown[]) => console.log('[login]', ...args) : () => {}

  let retries = 0
  let lastError = ''

  while (retries <= maxRetries) {
    try {
      log(`attempt ${retries + 1}`)

      // ── Step A: detect page structure ─────────────────────────────────
      const pageType = await detectLoginPageType(page)
      log(`type=${pageType.type} username=${pageType.hasUsernameField} password=${pageType.hasPasswordField}`)

      // ── Step B: fill username ─────────────────────────────────────────
      if (pageType.hasUsernameField) {
        const usernameSelectors: Array<() => playwright.Locator> = [
          () => page.locator('input[type="email"]'),
          () => page.locator('input[type="text"][name*="email" i]'),
          () => page.locator('input[type="text"][name*="user" i]'),
          () => page.locator('input[name*="username" i]'),
          () => page.getByLabel(/email|username|user/i),
          () => page.getByPlaceholder(/email|username/i),
        ]

        let usernameField: playwright.Locator | null = null
        for (const fn of usernameSelectors) {
          try {
            const loc = fn().first()
            if (await loc.isVisible({ timeout: 1000 }).catch(() => false)) {
              usernameField = loc
              break
            }
          } catch { /* try next */ }
        }

        if (usernameField) {
          await usernameField.click({ timeout: 3000 })
          await usernameField.fill(credentials.username, { timeout: 3000 })
          log(`filled username: ${credentials.username}`)
        }
      }

      // ── Step C: handle multi-step (click Next, wait for password field) ─
      if (pageType.type === 'multi' && !pageType.hasPasswordField) {
        const nextButton = await findLoginSubmitButton(page)
        if (nextButton) {
          await clickLoginButton(page, nextButton)
          // Wait up to 5 s for password field to appear
          await page.locator('input[type="password"]')
            .first()
            .waitFor({ timeout: 5000 })
            .catch(() => {})
          log('clicked Next, waiting for password field')
        }
      }

      // ── Step D: fill and verify password ─────────────────────────────
      const passwordResult = await securePasswordEntry(page, credentials.password)
      log(`password entry: ${passwordResult.message}`)

      if (!passwordResult.success) {
        lastError = passwordResult.message
        retries++
        await page.waitForTimeout(500)
        continue
      }

      // Brief pause to let any debounced field-validation settle before clicking submit
      await page.waitForTimeout(200)

      // ── Step E: find and click submit button ──────────────────────────
      const submitButton = await findLoginSubmitButton(page)

      if (!submitButton) {
        // No button found — try Enter as last resort
        await page.keyboard.press('Enter')
        await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {})
        const res: LoginResult = {
          success: true,
          message: 'Login submitted via Enter key (no submit button found)',
          pageType: pageType.type,
          retries,
        }
        _persistLoginLesson(agentId, hostname, `Login on ${hostname}: no submit button found, used Enter key successfully.`)
        return res
      }

      const clickResult = await clickLoginButton(page, submitButton)
      log(`click result: ${clickResult.message}`)

      if (!clickResult.success) {
        lastError = clickResult.message
        retries++
        await page.waitForTimeout(500)
        continue
      }

      // ── Success ──────────────────────────────────────────────────────
      const successMsg = `Login submitted (${pageType.type}-step form): ${clickResult.message}`
      _persistLoginLesson(
        agentId,
        hostname,
        `Login succeeded on ${hostname}: used ${pageType.type === 'multi' ? 'multi-step' : 'single-step'} form. Password verified before click. ${clickResult.navigated ? 'Page navigated after submit.' : ''}`
      )

      return { success: true, message: successMsg, pageType: pageType.type, retries }

    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
      log(`error on attempt ${retries + 1}: ${lastError}`)
      retries++
      if (retries <= maxRetries) await page.waitForTimeout(500)
    }
  }

  // All retries exhausted
  _persistLoginLesson(
    agentId,
    hostname,
    `Login failed on ${hostname} after ${retries} attempt(s). Last error: ${lastError}. Review credential selectors and submit button detection.`
  )

  return {
    success: false,
    message: `Login failed after ${retries} attempt(s). Last error: ${lastError}`,
    retries,
  }
}

// ── Internal: lesson persistence ───────────────────────────────────────────

function _persistLoginLesson(agentId: string, hostname: string, lesson: string): void {
  if (!agentId && !hostname) return
  try {
    const existing = dbAll(
      'SELECT id FROM agent_lessons WHERE agent_id=? AND hostname=? AND lesson=?',
      [agentId, hostname, lesson]
    ) as unknown[]
    if (existing.length > 0) return
    dbRun(
      'INSERT INTO agent_lessons (id,agent_id,hostname,lesson,trigger,created_at) VALUES (?,?,?,?,?,?)',
      [randomUUID(), agentId, hostname, lesson, 'step_fail', new Date().toISOString()]
    )
  } catch (err) {
    console.warn('[loginHandler] _persistLoginLesson error:', err)
  }
}
