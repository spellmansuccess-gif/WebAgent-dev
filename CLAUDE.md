# WebAgent — Claude Code Guidelines

This file is loaded automatically at the start of every Claude Code session.
It documents critical fixes, invariants, and patterns that MUST NOT be reverted.

---

## Project Overview

- **Stack**: Electron + React + TypeScript + Tailwind + electron-vite
- **Dev command**: `npm run dev` (from this directory) — auto-kills any stale packaged `.app` first via `predev` script
- **IMPORTANT**: A stale `dist/mac-arm64/WebAgent.app` can shadow the dev server. If the user sees old UI after code changes, kill it (`pkill -f WebAgent.app`) and use `npm run dev` instead. Never leave a stale `.app` running alongside the dev server.
- **Agent service**: Fastify HTTP server embedded in the Electron main process via `ServiceManager`
- **Settings**: JSON file at `~/Library/Application Support/WebAgent/settings.json`
- **Database**: SQLite via `better-sqlite3` at `~/Library/Application Support/WebAgent/webagent.db`
- **IPC**: Renderer calls agent-service REST API via `agentClient` (`src/lib/agent-client.ts`). There is NO IPC for settings/CRUD — everything goes through HTTP.
- **Routing**: Zustand state-based (`ui.store.ts`), no React Router.

---

## Critical Fixes — DO NOT REVERT

### 1. `electron/main.ts` — Service must be awaited before window opens
```ts
// CORRECT — await is required
await serviceManager.start(dbPath).catch(err => console.error(...))
createWindow()

// WRONG — fire-and-forget causes API key to blank out every launch
serviceManager.start(dbPath).catch(...)
createWindow()
```
**Why**: Without `await`, the renderer opens before Fastify is listening. `SettingsPage` calls `GET /api/v1/settings` and gets `ECONNREFUSED`, silently leaving the API key field blank. User sees no API key on every launch even though it's saved on disk.

---

### 2. `electron/services/browser.service.ts` — CDP health monitor must be cleared in `finally`
```ts
} finally {
  if (timeoutHandle) clearTimeout(timeoutHandle)
  if (_healthMonitorHandle) { clearInterval(_healthMonitorHandle); _healthMonitorHandle = null }
  // ...
}
```
**Why**: `_healthMonitorHandle` is set when CDP connects. Without cleanup, the interval leaks after every task and keeps pinging a dead CDP port indefinitely.

---

### 3. `electron/services/browser.service.ts` — `resolveLocator` must combine `role` + `text`
```ts
// CORRECT — combines role and text for precise targeting
if (input.role && (input.text || input.name)) {
  return page.getByRole(input.role, { name: String(input.text ?? input.name), exact: false })
}
if (input.role) return page.getByRole(input.role)

// WRONG — role alone matches EVERY element of that role, ignoring text entirely
if (input.role) return page.getByRole(input.role)
```
**Why**: Claude often passes `{ role: 'button', text: 'Resume Track' }`. Without combining them, `page.getByRole('button')` matches all buttons and clicks the wrong one.

---

### 4. `electron/services/browser.service.ts` — `label` must also match `aria-label`
```ts
// CORRECT — catches both <label>-associated inputs AND aria-label on buttons/links
if (input.label) {
  const lbl = String(input.label).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return page.getByLabel(String(input.label), { exact: false })
    .or(page.locator(`[aria-label*="${lbl}" i]`))
}

// WRONG — getByLabel only finds <label>-associated inputs, misses aria-label on buttons
if (input.label) return page.getByLabel(String(input.label), { exact: false })
```
**Why**: Icon buttons (`<button aria-label="Close">`) are never found by `getByLabel()`. Using `.or()` catches both cases.

---

### 5. `electron/services/browser.service.ts` — Iframe search requires a match-count check
```ts
// CORRECT — check count because resolveLocator always returns non-null
const mainFrameCount = locator ? await locator.count().catch(() => 0) : 0
if (!locator || mainFrameCount === 0) {
  // search iframes
}

// WRONG — resolveLocator always returns non-null when a field is provided,
// so !locator is always false and iframe search is dead code
if (!locator) {
  // search iframes — NEVER RUNS
}
```
**Why**: `resolveLocator` returns a Playwright locator object even when no matching element exists. Checking `locator.count()` is the only way to know if it actually found anything.

---

### 6. `electron/services/browser.service.ts` — Scroll before click
```ts
// CORRECT — scroll element into view before clicking
await locator.nth(nth).scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {})
await locator.nth(nth).click({ timeout: 6000 })
```
**Why**: Elements below the fold or inside overflow containers fail to click without scrolling first.

---

### 7. `electron/services/browser.service.ts` — `scrollAndExtractFrame` re-reads height each step
```ts
// CORRECT — re-reads scrollHeight each iteration to catch lazy-loaded content
for (let guard = 0; guard < 200; guard++) {
  const currentHeight = await frame.evaluate(() => document.body?.scrollHeight ?? 0).catch(() => 0)
  if (pos >= currentHeight) break
  // scroll...
  pos += step
}

// WRONG — reads height once; misses content that loads as you scroll
const totalHeight = await frame.evaluate(() => document.body?.scrollHeight ?? 0)
for (let pos = 0; pos < totalHeight; pos += step) { ... }
```
**Why**: Pages like Codefinity load course cards only as the user scrolls. A static `totalHeight` stops too early.

---

### 8. `electron/services/browser.service.ts` — Selector cache keys must strip `#fragment`
```ts
// CORRECT
const clickUrlKey = page.url().split('?')[0].split('#')[0]

// WRONG — hash-based SPA routes share cache entries and click the wrong element
const clickUrlKey = page.url().split('?')[0]
```
**Why**: SPAs use `#/route` fragments. Without stripping `#`, `/app#settings` and `/app#profile` share the same cache key and reuse each other's selectors.

---

### 9. `agent-service/src/routes/browser.ts` — Task start response must be JSON object
```ts
// CORRECT
return reply.status(202).send({ runId })

// WRONG — bare UUID string like '5e234abc-...' fails JSON.parse at position 5
// because 'e' after a digit looks like scientific notation
return reply.status(202).send(runId)
```
**Why**: A UUID like `5e234abc-...` is interpreted as a number in scientific notation by `res.json()`, throwing "Unexpected non-whitespace character after JSON at position 5".

---

## Architecture Notes

- **Two settings services exist** but write to the same file:
  - `electron/services/settings.service.ts` — used by Electron-side code (browser.service, etc.)
  - `agent-service/src/services/settings.ts` — used by the Fastify HTTP routes
  - Both resolve to `~/Library/Application Support/WebAgent/settings.json`
  - Do NOT add a third settings path.

- **`resolveLocator` priority order** (testid → label+aria-label → placeholder → role+text → role → text) is intentional. Do not reorder.

- **`selectorCache` is cleared on every navigation** via `onNavigate()` calling `selectorCache.clear()`. This is intentional and correct — do not remove it.

- **`scrollAndExtractFrame` uses `try-finally`** to guarantee scroll position restoration even on frame detachment. Do not move the `frame.evaluate(scrollTo)` restore call outside the `finally` block.

- **`distillLesson` calls are intentionally fire-and-forget** in the slow/failure paths. They use the Anthropic API only (no browser), so browser context closing does not affect them. Do not add `await` to these calls.

- **`waitForPageLoad` spinner detection** uses `getBoundingClientRect` + computed style visibility checks. The selector `[class*="loading"]` is intentionally excluded because it matches permanently-present classes on React SPAs.
