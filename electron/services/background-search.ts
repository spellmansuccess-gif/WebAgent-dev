/**
 * background-search.ts
 *
 * Performs autonomous web research as a non-blocking background task.
 * Uses bundled Playwright Chromium (separate from the CDP Chrome session
 * used by the main browser agent) so searches never interfere with ongoing
 * browser automation.
 *
 * Results are:
 *   1. Emitted on agentBus as 'search:started' / 'search:result' / 'search:error'
 *   2. Forwarded to the renderer via the existing 'agent:step' IPC channel
 *      (pushed to BrowserWindow.getAllWindows()[0] so no event sender needed)
 *   3. Persisted to the `background_searches` SQLite table
 *
 * Dependencies: playwright (bundled), @anthropic-ai/sdk, agent-bus, database.service,
 * settings.service, crypto (built-in).
 * No new npm packages required.
 */

import * as playwright from 'playwright'
import Anthropic from '@anthropic-ai/sdk'
import { BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { agentBus } from './agent-bus'
import { getSettings } from './settings.service'
import { getSqliteDb } from './database.service'

// ── Types ──────────────────────────────────────────────────────────────────

export interface SearchOptions {
  /** Associate this search with an active parent agent run (optional). */
  parentRunId?: string
  /** Maximum Anthropic search iterations. Default: 5 */
  maxIterations?: number
  /** AbortSignal to cancel the search. */
  signal?: AbortSignal
}

export interface SearchResult {
  searchId: string
  query: string
  summary: string
  sources: string[]
  tokensIn: number
  tokensOut: number
}

// ── Active search registry ─────────────────────────────────────────────────

const activeSearches = new Map<string, AbortController>()

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Starts a background web search and returns a structured result.
 * Runs a multi-turn Claude tool-use loop where the sole tool is `web_search`,
 * backed by a headless Playwright Chromium browser.
 *
 * The caller does NOT need to await this if they want it fully non-blocking —
 * all results are pushed via agentBus and IPC regardless.
 *
 * @param query    Natural-language search query
 * @param options  SearchOptions controlling parentRunId, iterations, signal
 * @returns        SearchResult with summary, sources, and token counts
 *
 * @example
 * const result = await startBackgroundSearch('latest React 19 features', { parentRunId: runId })
 * console.log(result.summary)
 */
export async function startBackgroundSearch(
  query: string,
  options: SearchOptions = {}
): Promise<SearchResult> {
  const { parentRunId, maxIterations = 5, signal: externalSignal } = options
  const searchId = `search_${Date.now()}_${randomUUID().slice(0, 8)}`

  const controller = new AbortController()
  activeSearches.set(searchId, controller)

  // Store the handler reference so we can remove it in the finally block,
  // preventing the listener from staying attached to the external signal
  // indefinitely when the search completes without being aborted.
  const abortHandler = () => controller.abort()
  if (externalSignal) {
    externalSignal.addEventListener('abort', abortHandler, { once: true })
  }

  const startedAt = new Date().toISOString()

  // Persist initial row
  _dbWriteSearch(searchId, query, parentRunId ?? '', 'running', '', '[]', 0, 0, startedAt, '')

  // Emit + forward to renderer
  agentBus.emitTyped('search:started', { searchId, query, parentRunId })
  _sendToRenderer('search:started', { searchId, query, parentRunId })

  try {
    const result = await _runSearchLoop(searchId, query, maxIterations, controller.signal)
    activeSearches.delete(searchId)

    const completedAt = new Date().toISOString()
    _dbWriteSearch(
      searchId, query, parentRunId ?? '', 'completed',
      result.summary, JSON.stringify(result.sources),
      result.tokensIn, result.tokensOut, startedAt, completedAt
    )

    agentBus.emitTyped('search:result', {
      searchId, query, summary: result.summary,
      sources: result.sources, tokensIn: result.tokensIn,
      tokensOut: result.tokensOut, parentRunId
    })
    _sendToRenderer('search:result', {
      searchId, query, summary: result.summary,
      sources: result.sources, parentRunId
    })

    return { searchId, query, ...result }

  } catch (err) {
    activeSearches.delete(searchId)
    const errorMsg = err instanceof Error ? err.message : String(err)

    _dbUpdateSearch(searchId, 'failed', '', '[]', 0, 0, new Date().toISOString())

    agentBus.emitTyped('search:error', { searchId, query, error: errorMsg, parentRunId })
    _sendToRenderer('search:error', { searchId, query, error: errorMsg, parentRunId })

    return {
      searchId, query,
      summary: `Search failed: ${errorMsg}`,
      sources: [], tokensIn: 0, tokensOut: 0
    }
  } finally {
    // Always remove the abort handler from the external signal to prevent
    // it from lingering on the signal object after the search finishes.
    if (externalSignal) {
      externalSignal.removeEventListener('abort', abortHandler)
    }
  }
}

/**
 * Cancels an in-progress background search.
 *
 * @param searchId  The searchId returned by startBackgroundSearch
 */
export function cancelBackgroundSearch(searchId: string): void {
  activeSearches.get(searchId)?.abort()
  activeSearches.delete(searchId)
}

// ── Core search loop ───────────────────────────────────────────────────────

async function _runSearchLoop(
  searchId: string,
  query: string,
  maxIterations: number,
  signal: AbortSignal
): Promise<{ summary: string; sources: string[]; tokensIn: number; tokensOut: number }> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) throw new Error('Anthropic API key not configured')

  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 60_000 })

  // Launch a headless Chromium context — isolated from the CDP Chrome session
  const browser = await playwright.chromium.launch({ headless: true })
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 800 },
  })
  const page = await context.newPage()

  let tokensIn = 0
  let tokensOut = 0
  const sources: string[] = []

  const webSearchTool: Anthropic.Tool = {
    name: 'web_search',
    description: `Searches the web for current information. Navigates to DuckDuckGo, performs the search, and returns the top result snippets and page text. Use this tool multiple times with different queries to gather comprehensive information. When you have enough information, stop calling the tool and provide your synthesis.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        query: { type: 'string', description: 'Search query to look up' },
        num_results: { type: 'number', description: 'Number of results to retrieve (1-5, default 3)' }
      },
      required: ['query']
    }
  }

  const messages: Anthropic.MessageParam[] = [
    {
      role: 'user',
      content: `Research the following topic thoroughly and provide a comprehensive summary with key facts and sources.\n\nTopic: ${query}\n\nUse the web_search tool to find current, accurate information. Search multiple times with different angles if needed. When done, provide a clear synthesis of what you found.`
    }
  ]

  try {
    for (let iteration = 0; iteration < maxIterations; iteration++) {
      if (signal.aborted) throw new Error('Search cancelled')

      const response = await client.messages.create({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 2048,
        system: `You are a research assistant performing background web searches. Use the web_search tool to find information, then synthesize your findings into a clear, factual summary. Always cite your sources. Be thorough but concise.`,
        tools: [webSearchTool],
        messages
      }, { signal })

      tokensIn += response.usage?.input_tokens ?? 0
      tokensOut += response.usage?.output_tokens ?? 0

      if (response.stop_reason === 'end_turn') {
        // Model finished — extract final text
        const finalText = response.content
          .filter((b) => b.type === 'text')
          .map((b) => (b as Anthropic.TextBlock).text)
          .join('\n')
        await browser.close()
        return { summary: finalText || 'No summary generated', sources, tokensIn, tokensOut }
      }

      // Process tool calls
      const toolUses = response.content.filter((b) => b.type === 'tool_use') as Anthropic.ToolUseBlock[]
      if (toolUses.length === 0) {
        const finalText = response.content
          .filter((b) => b.type === 'text')
          .map((b) => (b as Anthropic.TextBlock).text)
          .join('\n')
        await browser.close()
        return { summary: finalText || 'No summary generated', sources, tokensIn, tokensOut }
      }

      messages.push({ role: 'assistant', content: response.content })

      const toolResults: Anthropic.ToolResultBlockParam[] = []
      for (const toolUse of toolUses) {
        if (toolUse.name !== 'web_search') continue
        const input = toolUse.input as { query: string; num_results?: number }
        const numResults = Math.min(input.num_results ?? 3, 5)

        let searchContent = ''
        try {
          searchContent = await _performWebSearch(page, input.query, numResults, sources)
        } catch (e) {
          searchContent = `Search error: ${e instanceof Error ? e.message : String(e)}`
        }

        toolResults.push({
          type: 'tool_result',
          tool_use_id: toolUse.id,
          content: searchContent
        })
      }

      messages.push({ role: 'user', content: toolResults })
    }

    // Exhausted iterations — ask for a summary of what was gathered
    const finalResponse = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      system: 'Synthesize the information gathered and provide a final summary.',
      messages
    }, { signal })

    tokensIn += finalResponse.usage?.input_tokens ?? 0
    tokensOut += finalResponse.usage?.output_tokens ?? 0

    const summary = finalResponse.content
      .filter((b) => b.type === 'text')
      .map((b) => (b as Anthropic.TextBlock).text)
      .join('\n') || 'Research complete (max iterations reached)'

    return { summary, sources, tokensIn, tokensOut }

  } catch (err) {
    throw err
  } finally {
    // Always close the browser whether the loop succeeded or threw
    await browser.close().catch(() => {})
  }
}

// ── Playwright web fetcher ─────────────────────────────────────────────────

/**
 * Performs an actual web search via DuckDuckGo and returns extracted text.
 *
 * @param page        Playwright page (already open)
 * @param query       Search query string
 * @param numResults  How many result links to follow
 * @param sources     Mutable array to accumulate source URLs
 * @returns           Extracted text content as a single string
 */
async function _performWebSearch(
  page: playwright.Page,
  query: string,
  numResults: number,
  sources: string[]
): Promise<string> {
  const encoded = encodeURIComponent(query)
  await page.goto(`https://duckduckgo.com/?q=${encoded}&ia=web`, { timeout: 15_000 })
  await page.waitForLoadState('domcontentloaded', { timeout: 8_000 }).catch(() => {})

  // Extract result snippets from DDG SERP without following links (faster)
  const snippets = await page.evaluate((n: number) => {
    const results: Array<{ title: string; snippet: string; url: string }> = []
    // DuckDuckGo result selectors (as of 2024-2025)
    const articles = document.querySelectorAll('[data-testid="result"]')
    let count = 0
    for (const article of articles) {
      if (count >= n) break
      const titleEl = article.querySelector('[data-testid="result-title-a"], h2 a')
      const snippetEl = article.querySelector('[data-result="snippet"], [class*="snippet"], .result__snippet')
      const url = (titleEl as HTMLAnchorElement)?.href ?? ''
      const title = titleEl?.textContent?.trim() ?? ''
      const snippet = snippetEl?.textContent?.trim() ?? ''
      if (title || snippet) {
        results.push({ title, snippet, url })
        count++
      }
    }
    return results
  }, numResults).catch(() => [])

  // Accumulate sources
  for (const s of snippets) {
    if (s.url && !sources.includes(s.url)) sources.push(s.url)
  }

  if (snippets.length === 0) {
    // Fallback: grab visible page text
    const bodyText = await page.evaluate(
      () => (document.body as HTMLElement)?.innerText?.slice(0, 3000) ?? ''
    ).catch(() => '')
    return `Search results for "${query}":\n${bodyText}`
  }

  return snippets
    .map((s, i) => `[${i + 1}] ${s.title}\n${s.snippet}\nSource: ${s.url}`)
    .join('\n\n')
}

// ── Renderer IPC helper ────────────────────────────────────────────────────

/**
 * Pushes an event to the renderer via the existing 'agent:step' channel.
 * Uses BrowserWindow.getAllWindows() so no IpcMainInvokeEvent is needed.
 */
function _sendToRenderer(type: string, data: unknown): void {
  try {
    const wins = BrowserWindow.getAllWindows()
    if (wins.length === 0) return
    const win = wins[0]
    if (!win.isDestroyed()) {
      // Use a dedicated searchId or a fixed runId for search events
      const payload = { runId: (data as any)?.searchId ?? 'background-search', type, data }
      win.webContents.send('agent:step', payload)
    }
  } catch { /* best-effort */ }
}

// ── DB helpers ─────────────────────────────────────────────────────────────

function _dbWriteSearch(
  id: string, query: string, parentRunId: string, status: string,
  summary: string, sources: string,
  tokensIn: number, tokensOut: number,
  startedAt: string, completedAt: string
): void {
  try {
    const db = getSqliteDb()
    if (!db) return
    db.prepare(`
      INSERT OR REPLACE INTO background_searches
        (id, query, parent_run_id, status, summary, sources, tokens_in, tokens_out, started_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, query, parentRunId, status, summary, sources, tokensIn, tokensOut, startedAt, completedAt)
  } catch (err) {
    console.warn('[background-search] DB write error:', err)
  }
}

function _dbUpdateSearch(
  id: string, status: string, summary: string, sources: string,
  tokensIn: number, tokensOut: number, completedAt: string
): void {
  try {
    const db = getSqliteDb()
    if (!db) return
    db.prepare(`
      UPDATE background_searches
      SET status=?, summary=?, sources=?, tokens_in=?, tokens_out=?, completed_at=?
      WHERE id=?
    `).run(status, summary, sources, tokensIn, tokensOut, completedAt, id)
  } catch (err) {
    console.warn('[background-search] DB update error:', err)
  }
}

/**
 * Retrieves recent background searches from the DB.
 * @param limit  Max rows to return (default 20)
 */
export function getRecentSearches(limit = 20): unknown[] {
  try {
    const db = getSqliteDb()
    if (!db) return []
    return db.prepare(
      'SELECT * FROM background_searches ORDER BY started_at DESC LIMIT ?'
    ).all(limit)
  } catch {
    return []
  }
}
