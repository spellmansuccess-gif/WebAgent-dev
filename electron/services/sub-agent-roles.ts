/**
 * sub-agent-roles.ts
 *
 * Defines the six built-in specialized roles a sub-agent can be assigned.
 * Each role encapsulates a specific area of browser/research expertise and
 * exposes a uniform execute(task) interface that returns
 * { success, result, error }.
 *
 * Roles emit 'subagent:progress' events on agentBus as they work so the UI
 * can show real-time step descriptions and completion percentages.
 *
 * Roles are implemented as plain classes (not Playwright pages), receiving
 * the page object injected by sub-agent-manager.ts.
 * ResearcherAgent is the exception — it operates headlessly via the
 * background-search service (no page injection).
 */

import * as playwright from 'playwright'
import { agentBus } from './agent-bus'
import { startBackgroundSearch } from './background-search'
import { performLogin } from './loginHandler'
import type { LoginCredentials } from './loginHandler'

// ── Shared return type ─────────────────────────────────────────────────────

export interface RoleResult {
  success: boolean
  result: unknown
  error?: string
  /** Human-readable summary for display in the step log */
  summary: string
}

// ── Progress helper ────────────────────────────────────────────────────────

function emitProgress(
  subRunId: string,
  role: string,
  parentRunId: string,
  progress: number,
  currentStep: string
): void {
  agentBus.emitTyped('subagent:progress', { parentRunId, subRunId, role, progress, currentStep })
}

// ── ROLE 1: FormFillerAgent ────────────────────────────────────────────────

export interface FormFieldSpec {
  /** Selector strategy: label | placeholder | testid | role | css */
  by: 'label' | 'placeholder' | 'testid' | 'role' | 'css'
  selector: string
  value: string
  /** Field type hint: text | email | password | select | checkbox | radio | textarea */
  type?: string
}

export interface FormFillConfig {
  fields: FormFieldSpec[]
  /** Selector for the submit button (optional — auto-detected if omitted) */
  submitSelector?: string
  /** Wait for navigation after submit */
  waitForNav?: boolean
}

/**
 * FormFillerAgent — specialist in locating, mapping, and filling complex
 * forms including multi-step and dynamic fields.
 *
 * @example
 * const agent = new FormFillerAgent(page, { fields: [...] }, subRunId, parentRunId)
 * const result = await agent.execute()
 */
export class FormFillerAgent {
  constructor(
    private page: playwright.Page,
    private config: FormFillConfig,
    private subRunId: string,
    private parentRunId: string
  ) {}

  async execute(): Promise<RoleResult> {
    const role = 'form_filler'
    const total = this.config.fields.length
    const filled: string[] = []
    const errors: string[] = []

    try {
      for (let i = 0; i < this.config.fields.length; i++) {
        const field = this.config.fields[i]
        const progress = Math.round(((i + 1) / (total + 1)) * 90)
        emitProgress(this.subRunId, role, this.parentRunId, progress, `Filling: ${field.selector}`)

        try {
          let locator: playwright.Locator | null = null

          switch (field.by) {
            case 'label':
              locator = this.page.getByLabel(field.selector, { exact: false })
              break
            case 'placeholder':
              locator = this.page.getByPlaceholder(field.selector, { exact: false })
              break
            case 'testid':
              locator = this.page.getByTestId(field.selector)
              break
            case 'role':
              locator = this.page.getByRole('textbox', { name: field.selector })
              break
            case 'css':
              locator = this.page.locator(field.selector)
              break
          }

          if (!locator || !(await locator.first().isVisible({ timeout: 3000 }).catch(() => false))) {
            // Try iframe search
            for (const frame of this.page.frames().slice(1)) {
              const fl = frame.locator(field.selector)
              if (await fl.first().isVisible({ timeout: 1000 }).catch(() => false)) {
                locator = fl
                break
              }
            }
          }

          if (!locator) throw new Error(`Field not found: ${field.selector}`)

          if (field.type === 'select') {
            await locator.first().selectOption(field.value, { timeout: 5000 })
          } else if (field.type === 'checkbox' || field.type === 'radio') {
            const checked = field.value === 'true' || field.value === '1'
            if (checked) {
              await locator.first().check({ timeout: 5000 })
            } else {
              await locator.first().uncheck({ timeout: 5000 })
            }
          } else {
            await locator.first().click({ timeout: 3000 })
            await locator.first().fill(field.value, { timeout: 5000 })
          }

          filled.push(field.selector)
        } catch (fieldErr) {
          const msg = fieldErr instanceof Error ? fieldErr.message : String(fieldErr)
          errors.push(`${field.selector}: ${msg}`)
        }
      }

      // Submit if configured
      if (this.config.submitSelector) {
        emitProgress(this.subRunId, role, this.parentRunId, 95, 'Submitting form')
        await this.page.locator(this.config.submitSelector).first().click({ timeout: 6000 })
        if (this.config.waitForNav !== false) {
          await this.page.waitForLoadState('domcontentloaded', { timeout: 10_000 }).catch(() => {})
        }
      }

      emitProgress(this.subRunId, role, this.parentRunId, 100, 'Form fill complete')
      const success = errors.length === 0
      return {
        success,
        result: { filled, errors, currentUrl: this.page.url() },
        summary: success
          ? `Filled ${filled.length} field(s) successfully`
          : `Filled ${filled.length} field(s) with ${errors.length} error(s): ${errors.join('; ')}`
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { success: false, result: null, error: msg, summary: `Form fill failed: ${msg}` }
    }
  }
}

// ── ROLE 2: ScraperAgent ───────────────────────────────────────────────────

export interface ScrapeConfig {
  /** CSS selector for the container holding each result item */
  itemSelector: string
  /** Map of output field names to selectors (relative to each item) */
  fields: Record<string, string>
  /** If present, click this selector between pages for pagination */
  nextPageSelector?: string
  /** Max pages to scrape (default 1) */
  maxPages?: number
}

/**
 * ScraperAgent — specialist in extracting structured data from pages including
 * tables, lists, dynamic content, and paginated results.
 *
 * @example
 * const agent = new ScraperAgent(page, { itemSelector: '.product', fields: { name: 'h2', price: '.price' } }, subRunId, parentRunId)
 * const result = await agent.execute()
 */
export class ScraperAgent {
  constructor(
    private page: playwright.Page,
    private config: ScrapeConfig,
    private subRunId: string,
    private parentRunId: string
  ) {}

  async execute(): Promise<RoleResult> {
    const role = 'scraper'
    const maxPages = this.config.maxPages ?? 1
    const allItems: Record<string, string>[] = []
    let currentPage = 0

    try {
      while (currentPage < maxPages) {
        const progress = Math.round((currentPage / maxPages) * 90)
        emitProgress(this.subRunId, role, this.parentRunId, progress, `Scraping page ${currentPage + 1}`)

        const items = await this.page.evaluate(
          ({ itemSel, fieldMap }: { itemSel: string; fieldMap: Record<string, string> }) => {
            const containers = document.querySelectorAll(itemSel)
            return Array.from(containers).map((container) => {
              const item: Record<string, string> = {}
              for (const [key, sel] of Object.entries(fieldMap)) {
                item[key] = (container.querySelector(sel) as HTMLElement)?.innerText?.trim() ?? ''
              }
              return item
            })
          },
          { itemSel: this.config.itemSelector, fieldMap: this.config.fields }
        )

        allItems.push(...items)
        currentPage++

        if (currentPage < maxPages && this.config.nextPageSelector) {
          const hasNext = await this.page
            .locator(this.config.nextPageSelector)
            .first()
            .isVisible({ timeout: 2000 })
            .catch(() => false)

          if (!hasNext) break

          await this.page.locator(this.config.nextPageSelector).first().click({ timeout: 5000 })
          await this.page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {})
        } else {
          break
        }
      }

      emitProgress(this.subRunId, role, this.parentRunId, 100, `Scraped ${allItems.length} items`)
      return {
        success: true,
        result: { items: allItems, pageCount: currentPage },
        summary: `Scraped ${allItems.length} item(s) across ${currentPage} page(s)`
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { success: false, result: allItems, error: msg, summary: `Scrape failed: ${msg}` }
    }
  }
}

// ── ROLE 3: NavigatorAgent ─────────────────────────────────────────────────

export interface NavigationStep {
  /** Action: goto | click | wait | fill | assert */
  action: 'goto' | 'click' | 'wait' | 'fill' | 'assert'
  /** URL for 'goto', selector or text for others */
  target: string
  /** Value for 'fill' action */
  value?: string
  /** Timeout override in ms */
  timeout?: number
}

/**
 * NavigatorAgent — specialist in multi-step navigation sequences, handling
 * redirects, SPAs, and reaching deep URLs.
 *
 * @example
 * const agent = new NavigatorAgent(page, [{ action: 'goto', target: 'https://example.com' }, { action: 'click', target: 'button:text("Accept")' }], subRunId, parentRunId)
 * const result = await agent.execute()
 */
export class NavigatorAgent {
  constructor(
    private page: playwright.Page,
    private steps: NavigationStep[],
    private subRunId: string,
    private parentRunId: string
  ) {}

  async execute(): Promise<RoleResult> {
    const role = 'navigator'
    const completedSteps: string[] = []

    try {
      for (let i = 0; i < this.steps.length; i++) {
        const step = this.steps[i]
        const progress = Math.round(((i + 1) / this.steps.length) * 100)
        emitProgress(this.subRunId, role, this.parentRunId, progress, `${step.action}: ${step.target}`)

        const timeout = step.timeout ?? 10_000

        switch (step.action) {
          case 'goto':
            await this.page.goto(step.target, { timeout, waitUntil: 'domcontentloaded' })
            break
          case 'click':
            await this.page.locator(step.target).first().click({ timeout })
            await this.page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {})
            break
          case 'wait':
            await this.page.locator(step.target).first().waitFor({ timeout })
            break
          case 'fill':
            await this.page.locator(step.target).first().fill(step.value ?? '', { timeout })
            break
          case 'assert': {
            const visible = await this.page.locator(step.target).first().isVisible({ timeout }).catch(() => false)
            if (!visible) throw new Error(`Assert failed: "${step.target}" not visible`)
            break
          }
        }

        completedSteps.push(`${step.action}:${step.target}`)
      }

      return {
        success: true,
        result: { completedSteps, finalUrl: this.page.url() },
        summary: `Navigated ${completedSteps.length} step(s). Final URL: ${this.page.url()}`
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        success: false,
        result: { completedSteps, finalUrl: this.page.url() },
        error: msg,
        summary: `Navigation failed at step ${completedSteps.length + 1}: ${msg}`
      }
    }
  }
}

// ── ROLE 4: AuthenticatorAgent ─────────────────────────────────────────────

/**
 * AuthenticatorAgent — specialist in login flows, 2FA handling, CAPTCHA
 * detection, and session management.
 * Delegates to performLogin() from loginHandler.ts for the core flow.
 *
 * @example
 * const agent = new AuthenticatorAgent(page, { username: 'me@example.com', password: 'secret' }, subRunId, parentRunId)
 * const result = await agent.execute()
 */
export class AuthenticatorAgent {
  constructor(
    private page: playwright.Page,
    private credentials: LoginCredentials,
    private subRunId: string,
    private parentRunId: string,
    private agentId?: string
  ) {}

  async execute(): Promise<RoleResult> {
    const role = 'authenticator'
    emitProgress(this.subRunId, role, this.parentRunId, 10, 'Detecting login page type')

    try {
      const hostname = new URL(this.page.url()).hostname

      emitProgress(this.subRunId, role, this.parentRunId, 40, 'Executing login flow')

      const loginResult = await performLogin(
        this.page,
        this.credentials,
        { agentId: this.agentId, hostname, debug: false, maxRetries: 2 }
      )

      emitProgress(this.subRunId, role, this.parentRunId, 90, 'Verifying session')

      // Check for 2FA / CAPTCHA patterns
      const needsHuman = await this._detectHumanNeeded()

      emitProgress(this.subRunId, role, this.parentRunId, 100, 'Auth complete')

      return {
        success: loginResult.success,
        result: {
          loginResult,
          needsHuman,
          finalUrl: this.page.url()
        },
        error: loginResult.success ? undefined : loginResult.message,
        summary: loginResult.success
          ? `Authenticated successfully (${loginResult.pageType ?? 'unknown'}-step form)`
          : `Authentication failed: ${loginResult.message}`
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { success: false, result: null, error: msg, summary: `Auth error: ${msg}` }
    }
  }

  private async _detectHumanNeeded(): Promise<boolean> {
    const captchaPatterns = [
      'iframe[src*="recaptcha"]',
      'iframe[src*="hcaptcha"]',
      '[class*="captcha"]',
      '[id*="captcha"]'
    ]
    for (const sel of captchaPatterns) {
      if (await this.page.locator(sel).first().isVisible({ timeout: 500 }).catch(() => false)) {
        return true
      }
    }
    // Check page title/URL for 2FA patterns
    const url = this.page.url().toLowerCase()
    return url.includes('2fa') || url.includes('verify') || url.includes('challenge')
  }
}

// ── ROLE 5: ResearcherAgent ────────────────────────────────────────────────

export interface ResearchConfig {
  /** Max search iterations (default 5) */
  maxIterations?: number
  /** AbortSignal for cancellation */
  signal?: AbortSignal
}

/**
 * ResearcherAgent — specialist in internet search tasks. Does NOT control
 * a shared browser page. Operates headlessly in its own Chromium context via
 * background-search.ts.
 *
 * @example
 * const agent = new ResearcherAgent('React 19 release date', {}, subRunId, parentRunId)
 * const result = await agent.execute()
 */
export class ResearcherAgent {
  constructor(
    private searchQuery: string,
    private config: ResearchConfig,
    private subRunId: string,
    private parentRunId: string
  ) {}

  async execute(): Promise<RoleResult> {
    const role = 'researcher'
    emitProgress(this.subRunId, role, this.parentRunId, 5, `Starting search: "${this.searchQuery}"`)

    try {
      const searchResult = await startBackgroundSearch(this.searchQuery, {
        parentRunId: this.parentRunId,
        maxIterations: this.config.maxIterations ?? 5,
        signal: this.config.signal
      })

      emitProgress(this.subRunId, role, this.parentRunId, 100, 'Research complete')

      return {
        success: true,
        result: searchResult,
        summary: `Research complete: ${searchResult.summary.slice(0, 200)}${searchResult.summary.length > 200 ? '…' : ''}`
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { success: false, result: null, error: msg, summary: `Research failed: ${msg}` }
    }
  }
}

// ── ROLE 6: MonitorAgent ───────────────────────────────────────────────────

export interface WatchConfig {
  /** CSS selector to monitor */
  selector: string
  /** What change to watch for: 'visible' | 'text_change' | 'value_change' | 'disappear' */
  watchFor: 'visible' | 'text_change' | 'value_change' | 'disappear'
  /** Polling interval in ms (default 1000) */
  pollIntervalMs?: number
  /** Total watch timeout in ms (default 60000) */
  timeoutMs?: number
  /** Expected text/value (required for text_change and value_change) */
  expectedValue?: string
}

/**
 * MonitorAgent — watches a page for specific element changes, text updates,
 * or value changes and reports back when the condition is met.
 *
 * @example
 * const agent = new MonitorAgent(page, { selector: '#status', watchFor: 'text_change', expectedValue: 'Complete' }, subRunId, parentRunId)
 * const result = await agent.execute()
 */
export class MonitorAgent {
  constructor(
    private page: playwright.Page,
    private config: WatchConfig,
    private subRunId: string,
    private parentRunId: string
  ) {}

  async execute(): Promise<RoleResult> {
    const role = 'monitor'
    const pollMs = this.config.pollIntervalMs ?? 1000
    const timeoutMs = this.config.timeoutMs ?? 60_000
    const startTime = Date.now()
    let lastText = ''
    let iterations = 0

    emitProgress(this.subRunId, role, this.parentRunId, 0, `Watching: "${this.config.selector}" for ${this.config.watchFor}`)

    try {
      while (Date.now() - startTime < timeoutMs) {
        iterations++
        const elapsed = Date.now() - startTime
        const progress = Math.min(99, Math.round((elapsed / timeoutMs) * 100))
        emitProgress(
          this.subRunId, role, this.parentRunId, progress,
          `Watching (${Math.round(elapsed / 1000)}s elapsed)…`
        )

        const el = this.page.locator(this.config.selector).first()

        switch (this.config.watchFor) {
          case 'visible': {
            const visible = await el.isVisible({ timeout: 500 }).catch(() => false)
            if (visible) {
              emitProgress(this.subRunId, role, this.parentRunId, 100, 'Element appeared')
              return { success: true, result: { found: true, iterations }, summary: `Element "${this.config.selector}" appeared after ${Math.round(elapsed / 1000)}s` }
            }
            break
          }
          case 'disappear': {
            const visible = await el.isVisible({ timeout: 500 }).catch(() => false)
            if (!visible) {
              emitProgress(this.subRunId, role, this.parentRunId, 100, 'Element disappeared')
              return { success: true, result: { found: true, iterations }, summary: `Element "${this.config.selector}" disappeared after ${Math.round(elapsed / 1000)}s` }
            }
            break
          }
          case 'text_change': {
            const text = await el.textContent({ timeout: 500 }).catch(() => null) ?? ''
            if (lastText && text !== lastText) {
              emitProgress(this.subRunId, role, this.parentRunId, 100, `Text changed: "${text}"`)
              return { success: true, result: { found: true, text, previousText: lastText, iterations }, summary: `Text changed from "${lastText}" to "${text}"` }
            }
            if (this.config.expectedValue && text.includes(this.config.expectedValue)) {
              emitProgress(this.subRunId, role, this.parentRunId, 100, `Expected text found: "${text}"`)
              return { success: true, result: { found: true, text, iterations }, summary: `Expected text "${this.config.expectedValue}" found` }
            }
            lastText = text
            break
          }
          case 'value_change': {
            const value = await el.inputValue({ timeout: 500 }).catch(() => null) ?? ''
            if (this.config.expectedValue && value === this.config.expectedValue) {
              emitProgress(this.subRunId, role, this.parentRunId, 100, `Value matched: "${value}"`)
              return { success: true, result: { found: true, value, iterations }, summary: `Value matched "${this.config.expectedValue}"` }
            }
            break
          }
        }

        // Wait between polls
        await new Promise<void>((res) => setTimeout(res, pollMs))
      }

      return {
        success: false,
        result: { found: false, iterations },
        error: 'Timeout',
        summary: `Monitor timed out after ${Math.round(timeoutMs / 1000)}s watching "${this.config.selector}"`
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { success: false, result: null, error: msg, summary: `Monitor error: ${msg}` }
    }
  }
}
