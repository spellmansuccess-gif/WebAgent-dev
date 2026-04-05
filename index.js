"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const electron = require("electron");
const path = require("path");
const fs = require("fs");
const crypto$1 = require("crypto");
const playwright = require("playwright");
const Anthropic = require("@anthropic-ai/sdk");
const child_process = require("child_process");
const util = require("util");
const os = require("os");
const http = require("http");
const promises = require("fs/promises");
const events = require("events");
function _interopNamespaceDefault(e) {
  const n = Object.create(null, { [Symbol.toStringTag]: { value: "Module" } });
  if (e) {
    for (const k in e) {
      if (k !== "default") {
        const d = Object.getOwnPropertyDescriptor(e, k);
        Object.defineProperty(n, k, d.get ? d : {
          enumerable: true,
          get: () => e[k]
        });
      }
    }
  }
  n.default = e;
  return Object.freeze(n);
}
const path__namespace = /* @__PURE__ */ _interopNamespaceDefault(path);
const fs__namespace = /* @__PURE__ */ _interopNamespaceDefault(fs);
const playwright__namespace = /* @__PURE__ */ _interopNamespaceDefault(playwright);
const child_process__namespace = /* @__PURE__ */ _interopNamespaceDefault(child_process);
const util__namespace = /* @__PURE__ */ _interopNamespaceDefault(util);
const os__namespace = /* @__PURE__ */ _interopNamespaceDefault(os);
const http__namespace = /* @__PURE__ */ _interopNamespaceDefault(http);
const initSqlJs = require("sql.js");
let db = null;
let dbPath = "";
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS agent_configs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'general',
    capabilities TEXT DEFAULT '[]',
    system_prompt TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS team_members (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    email TEXT DEFAULT '',
    status TEXT DEFAULT 'active',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT DEFAULT '',
    phone TEXT DEFAULT '',
    role TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS courses (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    category TEXT DEFAULT '',
    difficulty TEXT DEFAULT 'beginner',
    status TEXT DEFAULT 'not_started',
    progress INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    status TEXT DEFAULT 'active',
    team_id TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS todo_tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    completed INTEGER DEFAULT 0,
    priority TEXT DEFAULT 'medium',
    due_date TEXT DEFAULT '',
    project_id TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS agent_runs (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    input TEXT NOT NULL,
    output TEXT NOT NULL DEFAULT '',
    status TEXT DEFAULT 'running',
    tokens_input INTEGER DEFAULT 0,
    tokens_output INTEGER DEFAULT 0,
    latency_ms INTEGER DEFAULT 0,
    error TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS site_credentials (
    id TEXT PRIMARY KEY,
    site_name TEXT NOT NULL,
    site_url TEXT NOT NULL DEFAULT '',
    username TEXT NOT NULL DEFAULT '',
    password TEXT NOT NULL DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS calendar_events (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL DEFAULT 'appointment',
    title TEXT NOT NULL,
    date TEXT NOT NULL DEFAULT '',
    end_date TEXT DEFAULT '',
    time TEXT DEFAULT '',
    location TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS portfolio_photos (
    id TEXT PRIMARY KEY,
    title TEXT DEFAULT '',
    description TEXT DEFAULT '',
    file_path TEXT NOT NULL,
    original_name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS trip_itinerary (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    day INTEGER NOT NULL DEFAULT 1,
    time TEXT DEFAULT '',
    activity TEXT NOT NULL,
    location TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS finance_accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('checking','savings','credit','investment','cash')),
    balance REAL DEFAULT 0,
    currency TEXT DEFAULT 'USD',
    color TEXT DEFAULT '#F59E0B',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS finance_transactions (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('income','expense','transfer')),
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    amount REAL NOT NULL,
    date TEXT NOT NULL,
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`;
function persist() {
  if (db && dbPath) {
    fs.writeFileSync(dbPath, Buffer.from(db.export()));
  }
}
function persistDatabase() {
  persist();
}
function dbAll(sql, params = []) {
  if (!db) return [];
  if (params.length > 0) {
    const stmt = db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
  }
  const results = db.exec(sql);
  if (!results || results.length === 0) return [];
  const { columns, values } = results[0];
  return values.map((row) => {
    const obj = {};
    columns.forEach((col, i) => {
      obj[col] = row[i];
    });
    return obj;
  });
}
function dbRun(sql, params = []) {
  if (!db) return;
  db.run(sql, params);
  persist();
}
async function getDatabase() {
  if (db) return db;
  const SQL = await initSqlJs();
  const userDataPath = electron.app.getPath("userData");
  if (!fs.existsSync(userDataPath)) {
    fs.mkdirSync(userDataPath, { recursive: true });
  }
  dbPath = path.join(userDataPath, "webagent.db");
  if (fs.existsSync(dbPath)) {
    const fileBuffer = fs.readFileSync(dbPath);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }
  db.exec(SCHEMA);
  try {
    db.run("ALTER TABLE agent_runs ADD COLUMN pinned INTEGER DEFAULT 0");
  } catch {
  }
  try {
    db.run('ALTER TABLE agent_runs ADD COLUMN failure_summary TEXT DEFAULT ""');
  } catch {
  }
  db.exec(`CREATE TABLE IF NOT EXISTS scheduled_runs (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    task TEXT NOT NULL,
    cron_expr TEXT NOT NULL,
    enabled INTEGER DEFAULT 1,
    last_run TEXT,
    next_run TEXT,
    created_at TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS workflows (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    description   TEXT DEFAULT '',
    trigger_type  TEXT NOT NULL DEFAULT 'manual',
    trigger_config TEXT DEFAULT '{}',
    input_schema   TEXT DEFAULT '[]',
    enabled        INTEGER DEFAULT 1,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS workflow_steps (
    id          TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL,
    step_order  INTEGER NOT NULL DEFAULT 0,
    type        TEXT NOT NULL,
    label       TEXT NOT NULL DEFAULT '',
    config      TEXT NOT NULL DEFAULT '{}',
    on_failure  TEXT NOT NULL DEFAULT 'stop',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS workflow_runs (
    id           TEXT PRIMARY KEY,
    workflow_id  TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'running',
    inputs       TEXT NOT NULL DEFAULT '{}',
    variables    TEXT NOT NULL DEFAULT '{}',
    error        TEXT DEFAULT '',
    started_at   TEXT NOT NULL,
    completed_at TEXT DEFAULT ''
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS workflow_step_runs (
    id           TEXT PRIMARY KEY,
    run_id       TEXT NOT NULL,
    step_id      TEXT NOT NULL,
    step_order   INTEGER NOT NULL DEFAULT 0,
    status       TEXT NOT NULL DEFAULT 'pending',
    output       TEXT DEFAULT '{}',
    error        TEXT DEFAULT '',
    started_at   TEXT DEFAULT '',
    completed_at TEXT DEFAULT ''
  )`);
  persist();
  return db;
}
let settingsPath = "";
let cache = null;
function getPath() {
  if (!settingsPath) settingsPath = path.join(electron.app.getPath("userData"), "settings.json");
  return settingsPath;
}
function getSettings() {
  if (cache) return cache;
  const p = getPath();
  if (!fs.existsSync(p)) return cache = {};
  try {
    return cache = JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch {
    return cache = {};
  }
}
function saveSettings(updates) {
  cache = { ...getSettings(), ...updates };
  fs.writeFileSync(getPath(), JSON.stringify(cache, null, 2), "utf-8");
}
const execAsync$1$1 = util__namespace.promisify(child_process__namespace.exec);
let _view = null;
let activeController$1$1 = null;
let activeBrowser = null;
let activeContext = null;
let resumeResolve = null;
let pendingUserMessages = [];
let isPaused = false;
let activeBreakpoints = /* @__PURE__ */ new Set();
let isCDPMode = false;
function initBrowserView(v) {
  _view = v;
}
function setBrowserBounds(_b) {
}
function showBrowser() {
}
function hideBrowser() {
  _view?.setVisible(false);
  _view?.webContents.loadURL("about:blank");
}
function browserNavigate(_url) {
}
function browserGoBack() {
}
function browserGoForward() {
}
function setBrowserBreakpoints(breakpoints) {
  activeBreakpoints = new Set(breakpoints);
}
function cancelBrowserTask() {
  activeController$1$1?.abort();
  activeController$1$1 = null;
  if (!isCDPMode) {
    activeContext?.close().catch(() => {
    });
    activeBrowser?.close().catch(() => {
    });
  }
  activeContext = null;
  activeBrowser = null;
  isCDPMode = false;
  resumeResolve?.();
  resumeResolve = null;
  pendingUserMessages = [];
  isPaused = false;
  activeBreakpoints = /* @__PURE__ */ new Set();
}
function pauseBrowserTask() {
  isPaused = true;
}
function sendUserMessage(msg) {
  pendingUserMessages.push(msg.trim());
}
function resumeBrowserTask() {
  resumeResolve?.();
  resumeResolve = null;
}
async function waitForPageLoad(page, includeNetworkIdle = true) {
  await page.waitForLoadState("domcontentloaded", { timeout: 1e3 }).catch(() => {
  });
  if (includeNetworkIdle) {
    await page.waitForLoadState("networkidle", { timeout: 2500 }).catch(() => {
    });
  }
}
function pruneOldestTurn(msgs) {
  for (let i = 1; i < msgs.length - 1; i++) {
    const curr = msgs[i];
    const next = msgs[i + 1];
    const nextIsToolResults = next.role === "user" && Array.isArray(next.content) && next.content.length > 0 && next.content[0]?.type === "tool_result";
    if (curr.role === "assistant" && nextIsToolResults) {
      msgs.splice(i, 2);
      return;
    }
  }
  if (msgs.length > 2) msgs.splice(1, 1);
}
async function takeScreenshot$1(page) {
  try {
    const viewport = page.viewportSize();
    const buf = await page.screenshot({
      type: "jpeg",
      quality: 60,
      ...viewport ? { clip: { x: 0, y: 0, width: viewport.width, height: viewport.height } } : {},
      timeout: 5e3
    });
    return buf.toString("base64");
  } catch {
    return "";
  }
}
function persistLesson$1(lesson, platform) {
  const entry = platform ? `[${platform}] ${lesson}` : lesson;
  const existing = getSettings().learnedLessons ?? [];
  const deduped = Array.from(/* @__PURE__ */ new Set([...existing, entry])).slice(-20);
  saveSettings({ learnedLessons: deduped });
}
function filterLessons(lessons, hostname) {
  return lessons.filter((l) => {
    const m = l.match(/^\[([^\]]+)\]/);
    if (!m) return true;
    return hostname.includes(m[1]) || m[1].includes(hostname);
  }).map((l) => l.replace(/^\[[^\]]+\]\s*/, ""));
}
async function distillLesson$1(client, context, signal) {
  try {
    const response = await client.messages.create(
      {
        model: "claude-haiku-4-5-20251001",
        max_tokens: 80,
        system: "You extract a single, concise, reusable lesson from an automation task outcome. Output only the lesson as a plain sentence (max 20 words). No preamble.",
        messages: [{ role: "user", content: context }]
      },
      { signal }
    );
    const text = response.content.find((b) => b.type === "text")?.text?.trim();
    return text && text.length > 10 ? text : null;
  } catch {
    return null;
  }
}
async function generatePlan(client, task, screenshot, signal, lastContext, historyContext) {
  try {
    const taskText = lastContext ? `Prior context — last task: "${lastContext.task}"
Ended at: ${lastContext.url}
Outcome: ${lastContext.summary}

If the current task is a continuation of or related to the above, include a first step to navigate to ${lastContext.url} to resume from where you left off.

Current task: ${task}` : `Task: ${task}`;
    const historyLine = historyContext ? `

Past runs on this site:
${historyContext}

Avoid steps that previously failed. Replicate patterns that succeeded.` : "";
    const response = await client.messages.create(
      {
        model: "claude-sonnet-4-6",
        max_tokens: 1024,
        system: `You are a web automation planner. Given a task description and initial browser screenshot,
output a JSON execution plan with 3–7 numbered steps. Each step must have:
- description: what action to perform (concise, imperative)
- doneCriteria: one concrete observable signal that proves this step is complete (what you will SEE)
Return ONLY valid JSON. No markdown, no explanation. Schema: {"steps":[{"description":"...","doneCriteria":"..."}]}`,
        messages: [
          {
            role: "user",
            content: [
              ...screenshot ? [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: screenshot } }] : [],
              { type: "text", text: `${taskText}${historyLine}

Generate execution plan as JSON.` }
            ]
          }
        ]
      },
      { signal }
    );
    const text = response.content.find((b) => b.type === "text")?.text ?? "{}";
    const match = text.match(/\{[\s\S]*\}/);
    const parsed = match ? JSON.parse(match[0]) : { steps: [] };
    const rawSteps = parsed.steps ?? [];
    return {
      totalSteps: rawSteps.length,
      currentStepIndex: 0,
      steps: rawSteps.map((s, i) => ({
        index: i + 1,
        description: s.description ?? `Step ${i + 1}`,
        doneCriteria: s.doneCriteria ?? "Task visible as complete",
        status: i === 0 ? "active" : "pending"
      }))
    };
  } catch {
    return {
      totalSteps: 1,
      currentStepIndex: 0,
      steps: [{ index: 1, description: task, doneCriteria: "Task completed", status: "active" }]
    };
  }
}
function buildStepPrompt$1(base, plan, stepIdx, memory, attempt, platformHint, filteredLessons, codeLanguage) {
  const step = plan.steps[stepIdx];
  const doneSteps = plan.steps.filter((s) => s.status === "done").map((s) => `  ✓ ${s.description}`).join("\n");
  const memLines = [
    memory.targetUrl ? `Target URL: ${memory.targetUrl}` : "",
    memory.currentUrl && memory.currentUrl !== memory.targetUrl ? `Current URL: ${memory.currentUrl}` : "",
    memory.loginState !== "unknown" ? `Login: ${memory.loginState}` : "",
    Object.keys(memory.filledFields).length ? `Filled: ${JSON.stringify(memory.filledFields)}` : "",
    memory.notes.length ? `Notes: ${memory.notes.slice(-3).join(" | ")}` : ""
  ].filter(Boolean).join("\n  ");
  const platformSection = platformHint ? `

Platform guidance: ${platformHint}` : "";
  const lessonsSection = filteredLessons && filteredLessons.length > 0 ? `

Lessons from previous runs:
${filteredLessons.map((l, i) => `${i + 1}. ${l}`).join("\n")}` : "";
  const codeErrorSection = codeLanguage && CODE_ERROR_HINTS[codeLanguage] ? `

## Language-Specific Error Guidance (${codeLanguage.toUpperCase()})
${CODE_ERROR_HINTS[codeLanguage]}` : "";
  return `${base}${platformSection}${codeErrorSection}${lessonsSection}

=== EXECUTE STEP ${step.index} of ${plan.totalSteps}${attempt > 0 ? ` — attempt ${attempt + 1}` : ""} ===
Action   : ${step.description}
Done when: ${step.doneCriteria}
${doneSteps ? `
Completed so far:
${doneSteps}
` : ""}
=== MEMORY ===
  ${memLines || "(empty)"}

FOLLOW THESE STEPS IN ORDER:
1. Check the current browser screenshot
2. If a cookie banner or popup is visible, call handle_popup first
3. Perform the action described above (prefer click_element / fill_field over coordinates)
4. Verify the result in the next screenshot
5. When "${step.doneCriteria}" is confirmed visible, call mark_step_done
6. Do NOT call complete() yet — only after ALL ${plan.totalSteps} steps are done
- If you see a CAPTCHA or bot challenge, call complete({result:"__CAPTCHA_DETECTED__"})`;
}
async function dismissPopup(page) {
  const selectors = [
    '[aria-label*="Close" i]',
    '[aria-label*="Dismiss" i]',
    'button:has-text("Accept all")',
    'button:has-text("Accept All")',
    'button:has-text("Accept cookies")',
    'button:has-text("Accept")',
    'button:has-text("Reject all")',
    'button:has-text("Reject")',
    'button:has-text("Decline")',
    'button:has-text("Close")',
    'button:has-text("Dismiss")',
    'button:has-text("No thanks")',
    'button:has-text("Not now")',
    '[class*="cookie"] button',
    '[id*="cookie"] button',
    '[class*="consent"] button',
    '[class*="banner"] button',
    '[class*="modal"] [class*="close" i]'
  ];
  const check = async (sel) => {
    const el = page.locator(sel).first();
    if (await el.isVisible({ timeout: 400 })) return { el, sel };
    return null;
  };
  const results = await Promise.allSettled(selectors.map(check));
  const match = results.find((r) => r.status === "fulfilled" && r.value);
  if (match?.status === "fulfilled" && match.value) {
    try {
      await match.value.el.click();
      return `Dismissed: ${match.value.sel}`;
    } catch {
    }
  }
  return "No popup found";
}
async function findCDPEndpoint() {
  for (const port of [9222, 9223, 9224, 9225]) {
    const found = await new Promise((resolve) => {
      const req = http__namespace.get(`http://localhost:${port}/json/version`, (res) => {
        resolve(res.statusCode === 200);
        res.resume();
      });
      req.on("error", () => resolve(false));
      req.setTimeout(500, () => {
        req.destroy();
        resolve(false);
      });
    });
    if (found) return `http://localhost:${port}`;
  }
  return null;
}
async function launchBrowser(type) {
  const stealthArgs = [
    "--window-size=1280,800",
    "--disable-blink-features=AutomationControlled",
    "--no-first-run",
    "--no-default-browser-check"
  ];
  if (type === "chrome-cdp") {
    let endpoint = await findCDPEndpoint();
    if (!endpoint) {
      const isRunning = await execAsync$1$1(
        'pgrep -f "Google Chrome.app/Contents/MacOS/Google Chrome"'
      ).then(({ stdout }) => !!stdout.trim()).catch(() => false);
      if (isRunning) {
        await execAsync$1$1(`osascript -e 'tell application "Google Chrome" to quit'`).catch(() => {
        });
        for (let i = 0; i < 16; i++) {
          await new Promise((r) => setTimeout(r, 500));
          const stillRunning = await execAsync$1$1(
            'pgrep -f "Google Chrome.app/Contents/MacOS/Google Chrome"'
          ).then(({ stdout }) => !!stdout.trim()).catch(() => false);
          if (!stillRunning) break;
        }
      }
      const chromeCandidates = [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        `${os__namespace.homedir()}/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`
      ];
      const chromeBin = chromeCandidates.find((p) => fs__namespace.existsSync(p));
      if (chromeBin) {
        child_process__namespace.spawn(
          chromeBin,
          ["--remote-debugging-port=9222", "--no-first-run", "--restore-last-session"],
          { detached: true, stdio: "ignore" }
        ).unref();
      } else {
        await execAsync$1$1(
          'open -a "Chromium" --args --remote-debugging-port=9222 --no-first-run'
        ).catch(() => {
        });
      }
      for (let i = 0; i < 24; i++) {
        await new Promise((r) => setTimeout(r, 500));
        endpoint = await findCDPEndpoint();
        if (endpoint) break;
      }
    }
    if (!endpoint)
      throw new Error(
        "Could not connect to Chrome via CDP. Make sure Google Chrome is installed at /Applications/Google Chrome.app"
      );
    isCDPMode = true;
    return playwright__namespace.chromium.connectOverCDP(endpoint);
  }
  if (type === "chrome") {
    return playwright__namespace.chromium.launch({
      channel: "chrome",
      headless: false,
      args: stealthArgs,
      ignoreDefaultArgs: ["--enable-automation"]
    });
  }
  if (type === "firefox") {
    return playwright__namespace.firefox.launch({ headless: false, args: ["--width=1280", "--height=800"] });
  }
  return playwright__namespace.chromium.launch({
    headless: false,
    args: stealthArgs,
    ignoreDefaultArgs: ["--enable-automation"]
  });
}
async function generateTaskSummary(client, task, plan, finalResult, signal) {
  try {
    const stepSummary = plan.steps.map((s) => `[${s.status.toUpperCase()}] ${s.description}`).join("\n");
    const response = await client.messages.create(
      {
        model: "claude-haiku-4-5-20251001",
        max_tokens: 200,
        system: "Summarize a web automation task outcome in 2-3 concise sentences. State what was accomplished or what failed. Be specific.",
        messages: [
          {
            role: "user",
            content: `Task: ${task}

Steps:
${stepSummary}

Agent result: ${finalResult || "No explicit result"}

Write a 2-3 sentence outcome summary.`
          }
        ]
      },
      { signal }
    );
    return response.content.find((b) => b.type === "text")?.text ?? (finalResult || "Task completed.");
  } catch {
    return finalResult || "Task completed.";
  }
}
async function recoverFailedStep(client, page, task, failedStep, remainingSteps, signal) {
  try {
    const screenshot = await takeScreenshot$1(page);
    const response = await client.messages.create(
      {
        model: "claude-sonnet-4-6",
        max_tokens: 1024,
        system: "You are a web automation recovery expert. A step failed. Analyze the page and decide how to recover. Respond with ONLY valid JSON — no markdown, no explanation.",
        messages: [
          {
            role: "user",
            content: [
              ...screenshot ? [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: screenshot } }] : [],
              {
                type: "text",
                text: `Task: ${task}
Failed step: "${failedStep.description}"
Done criteria: "${failedStep.doneCriteria}"
Remaining: ${remainingSteps.map((s) => s.description).join(", ") || "none"}

Choose A or B:
A) Retry differently: {"action":"retry","instruction":"revised single action to try"}
B) Replan remaining: {"action":"replan","steps":[{"description":"...","doneCriteria":"..."}]}

JSON only:`
              }
            ]
          }
        ]
      },
      { signal }
    );
    const text = response.content.find((b) => b.type === "text")?.text ?? "{}";
    const match = text.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    return { action: "retry", instruction: "Try an alternative approach to complete this step" };
  } catch {
    return { action: "retry", instruction: "Try an alternative approach to complete this step" };
  }
}
function resolveLocator(page, input) {
  if (input.testid) return page.getByTestId(String(input.testid));
  if (input.label) return page.getByLabel(String(input.label), { exact: false });
  if (input.placeholder) return page.getByPlaceholder(String(input.placeholder), { exact: false });
  if (input.role && input.name) return page.getByRole(input.role, { name: String(input.name) });
  if (input.role) return page.getByRole(input.role);
  if (input.text) return page.getByText(String(input.text), { exact: false });
  return null;
}
function resolveLocatorInFrame(frame, input) {
  if (input.testid) return frame.getByTestId(String(input.testid));
  if (input.label) return frame.getByLabel(String(input.label), { exact: false });
  if (input.placeholder) return frame.getByPlaceholder(String(input.placeholder), { exact: false });
  if (input.role && input.name) return frame.getByRole(input.role, { name: String(input.name) });
  if (input.role) return frame.getByRole(input.role);
  if (input.text) return frame.getByText(String(input.text), { exact: false });
  return null;
}
const PLATFORM_HINTS = {
  "gmail.com": `Gmail navigation and email tasks:
- To open Gmail: navigate to https://mail.google.com
- To compose: click the "Compose" button (pencil/pen icon, top-left area)
- To fill recipient: click the "To" field and type the email address, then press Tab
- To fill subject: click the Subject field and type
- To fill body: click the message body area and type
- To send: click the "Send" button (bottom of compose window)
- To search emails: use the search bar at the top
- To open an email: click on the email row in the inbox list
- To reply: open the email, then click "Reply" button
- To forward: open the email, then click "Forward" (may be under ⋮ menu)
- To delete: open email or select it, then click trash icon or press #
- To archive: click the archive (box with down arrow) icon
- Labels appear in the left sidebar — click to filter by label
- If login is needed, use get_saved_credentials with domain "gmail.com"
- Use browser_run_js as escape hatch for complex DOM interactions within Gmail`.trim(),
  "mail.google.com": `Gmail navigation and email tasks:
- To compose: click the "Compose" button (pencil/pen icon, top-left area)
- To fill recipient: click the "To" field and type the email address, then press Tab
- To fill subject: click the Subject field and type
- To fill body: click the message body area and type
- To send: click the "Send" button (bottom of compose window)
- To search emails: use the search bar at the top
- To open an email: click on the email row in the inbox list
- To reply: open the email, then click "Reply" button
- To forward: open the email, then click "Forward" (may be under ⋮ menu)
- To delete: open email or select it, then click trash icon or press #
- To archive: click the archive icon
- Use browser_run_js as escape hatch for complex DOM interactions within Gmail`.trim(),
  "outlook.com": `Outlook / Outlook.com email tasks:
- To compose a new email: click "New mail" or "+ New message" button
- To fill recipient: click the "To" field and type the address
- To fill subject: click the Subject field and type
- To fill body: click in the message body and type
- To send: click the "Send" button
- To search: use the search bar at the top
- To open an email: click on it in the email list
- To reply: open the email, click "Reply"
- To forward: open the email, click "Forward"
- To delete: select email and click Delete or press Delete key
- If login needed, use get_saved_credentials with domain "outlook.com"`.trim(),
  "live.com": `Outlook / Live.com email tasks:
- To compose: click "New mail" button
- To fill recipient: type in the "To" field
- To send: click the "Send" button
- If login needed, use get_saved_credentials with domain "live.com"`.trim(),
  "codefinity.com": `Two exercise types exist on Codefinity — detect from screenshot before acting:

CODE TASK (a .cm-editor or dark code editor is visible):
1. code_editor_get_language → code_editor_read → write solution → run_code → capture_test_output
2. Run button is labelled "Check" — run_code clicks it automatically
3. After clicking Check, WAIT — output takes 3–4 seconds to appear below the editor
4. Call capture_test_output to read the output panel below the editor
5. Fix errors using code_editor_replace_lines (surgical fixes only)

MCQ / THEORY TASK (radio buttons or option cards visible, no code editor):
1. Use extract_content to read the question and all options
2. Use click_element to select the correct answer radio button or option card
3. Click the "Check" or "Submit answer" button with click_element
4. Read the feedback with capture_test_output or extract_content

SUCCESS DETECTION: task is complete when you see a green checkmark, "Correct!", "Well done!", or the progress bar advances — check the screenshot after running.

NAVIGATION: after success, look for a "Next" button or right-arrow to advance to the next exercise.

Always use capture_test_output (NOT capture_console) to read check results.`.trim(),
  "codecademy.com": 'Output appears in the terminal pane at the bottom of the screen. Click "Run" to execute. Compiler errors show the line number and error message in the terminal. Use capture_test_output after running; fall back to capture_console for JS runtime errors.',
  "hackerrank.com": 'Use "Run Code" for testing, not "Submit". Results appear in the right panel below the editor. Compilation errors show line:column format in the result panel. Use capture_test_output to read the right panel; use capture_console if runtime errors are missing.',
  "codewars.com": 'Click "Test" first to see test failures; only click "Attempt" when all tests pass. Test output appears in the bottom panel with PASS/FAIL per case. Errors include the line number from the stack trace. Use capture_test_output to read results.',
  "leetcode.com": 'After clicking "Run Code", wait 3–5s for async results to load. Test output appears in the bottom drawer panel. Compile errors show the line number inline. Use capture_test_output to read results from the bottom drawer; do NOT use capture_console for compile errors.',
  "replit.com": "Click the Run button at the top of the page. Console output appears in the bottom pane to the right. Runtime errors from Node/Python print to the console pane. Use capture_console to read runtime output; use capture_test_output if a test framework output panel is visible."
};
const CODE_ERROR_HINTS = {
  cpp: `g++ error format: "file.cpp:LINE:COL: error: MESSAGE". Read first error first — later errors are often cascades. Common patterns: "undefined reference" → missing definition; "segmentation fault" → out-of-bounds or null dereference; "off-by-one" → loop condition. Fix: identify exact line number, call code_editor_replace_lines for ONLY that range. Do NOT rewrite the whole file.`,
  python: `Read the LAST line of the Traceback first. Common: IndentationError, NameError, TypeError. Fix only the offending lines.`,
  java: `"FILE.java:LINE: error:" format. NullPointerException → check the stack trace line. Fix only broken lines, preserve class structure.`,
  javascript: `Runtime only — use capture_console. SyntaxError shows line ref. TypeError → null/undefined. Fix only those lines.`,
  typescript: `"TS#### error" with line:col. Do not bypass with "as any". Fix flagged lines only.`
};
function getPlatformHint(url) {
  if (!url) return "";
  try {
    const host = new URL(url.startsWith("http") ? url : `https://${url}`).hostname;
    const entry = Object.entries(PLATFORM_HINTS).find(([k]) => host.includes(k));
    return entry ? entry[1] : "";
  } catch {
    return "";
  }
}
function getHostname(url) {
  if (!url) return "";
  try {
    return new URL(url.startsWith("http") ? url : `https://${url}`).hostname;
  } catch {
    return "";
  }
}
const STEALTH_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
async function runBrowserTask(event, agentId, _agentName, systemPrompt, task, runId, browserType, timeoutMinutes, parentRunId, parentSignal) {
  const { anthropicApiKey, lastTaskContext, learnedLessons = [] } = getSettings();
  if (!anthropicApiKey) {
    event.sender.send("agent:taskError", {
      runId,
      error: 'API key not set. Click "API Key" to configure.'
    });
    return;
  }
  pendingUserMessages = [];
  isCDPMode = false;
  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 9e4 });
  const controller = new AbortController();
  activeController$1$1 = controller;
  controller.signal.setMaxListeners?.(60);
  const send = (channel, data) => {
    event.sender.send(channel, data);
  };
  let timeoutHandle = null;
  if (timeoutMinutes && timeoutMinutes > 0) {
    timeoutHandle = setTimeout(() => {
      controller.abort();
    }, timeoutMinutes * 60 * 1e3);
  }
  const effectiveBrowserType = browserType ?? getSettings().browserType ?? "chromium";
  const browser = await launchBrowser(effectiveBrowserType);
  activeBrowser = browser;
  let context;
  if (isCDPMode) {
    context = browser.contexts()[0];
  } else {
    const isRealChrome = effectiveBrowserType === "chrome";
    context = await browser.newContext({
      userAgent: isRealChrome ? void 0 : STEALTH_UA,
      viewport: { width: 1280, height: 800 },
      locale: "en-US",
      timezoneId: "America/New_York"
    });
  }
  activeContext = context;
  const existingPages = isCDPMode ? context.pages() : [];
  const page = existingPages.length > 0 ? existingPages[existingPages.length - 1] : await context.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => void 0, configurable: true });
    if (!window.chrome) {
      window.chrome = {
        runtime: {
          onConnect: { addListener: () => {
          } },
          onMessage: { addListener: () => {
          } }
        }
      };
    }
    const pluginData = [
      { name: "Chrome PDF Plugin", filename: "internal-pdf-viewer", description: "Portable Document Format" },
      { name: "Chrome PDF Viewer", filename: "mhjfbmdgcfjbbpaeojofohoefgiehjai", description: "" },
      { name: "Native Client", filename: "internal-nacl-plugin", description: "" }
    ];
    const fakePlugins = Object.create(PluginArray.prototype);
    pluginData.forEach((p, i) => {
      const plugin = Object.create(Plugin.prototype);
      Object.defineProperty(plugin, "name", { get: () => p.name });
      Object.defineProperty(plugin, "filename", { get: () => p.filename });
      Object.defineProperty(plugin, "description", { get: () => p.description });
      fakePlugins[i] = plugin;
    });
    Object.defineProperty(fakePlugins, "length", { get: () => pluginData.length });
    Object.defineProperty(navigator, "plugins", { get: () => fakePlugins, configurable: true });
    Object.defineProperty(navigator, "languages", { get: () => ["en-US", "en"], configurable: true });
    window.__consoleLogs = [];
    for (const level of ["log", "error", "warn"]) {
      const orig = console[level].bind(console);
      console[level] = (...args) => {
        window.__consoleLogs.push({ level, msg: args.map(String).join(" ") });
        orig(...args);
      };
    }
    window.addEventListener("unhandledrejection", (e) => {
      window.__consoleLogs.push({ level: "error", msg: String(e.reason) });
    });
  });
  page.on("dialog", async (dialog) => {
    await dialog.accept().catch(() => {
    });
  });
  const onNavigate = () => send("browser:urlChange", { url: page.url() });
  page.on("load", onNavigate);
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) onNavigate();
  });
  const priorSessionLine = lastTaskContext ? `

Prior session context: The last completed task was "${lastTaskContext.task}", ending at ${lastTaskContext.url}. Use this if the current task is related.` : "";
  const baseSystem = (systemPrompt || `You are a web browser agent controlling a real browser window visible on the user's screen. You have a structured plan and memory — use them. Be methodical and verify each step is complete before moving on.

Login guidance: When a task requires logging in, use select_login to find and click the login button, then call get_saved_credentials with the site domain (e.g. "github.com") to retrieve saved credentials. If credentials are returned, use fill_field to enter the username and password. If no credentials are found, stop and inform the user.

Code editor guidance — STRICT PROTOCOL:
1. Call code_editor_get_language FIRST to detect the language.
2. Call code_editor_read SECOND — never write code without reading existing content first.
3. Write your solution preserving ALL boilerplate from the starter code (includes, class wrappers, main signatures).
4. Call run_code, then capture_test_output to read the full output panel.
5. On errors: read the line numbers from the compiler/interpreter output, then call code_editor_replace_lines for ONLY the broken lines. Do NOT touch passing lines.
6. Repeat run → read → fix cycle until all tests pass.
7. If errors are not visible in the UI output panel, call capture_console to check browser console runtime errors.
8. SURGICAL FIXES ONLY. Full file rewrite is an absolute last resort and requires exhausting all targeted fixes first.`) + `

Exercise type detection: If the current page shows radio buttons, checkboxes, or selectable option cards instead of a code editor, it is a theory/MCQ task — use extract_content to read the question and options, click_element to select the correct answer, then click the submit/check button.` + priorSessionLine;
  const startTime = Date.now();
  dbRun(
    "INSERT INTO agent_runs (id,agent_id,input,output,status,tokens_input,tokens_output,latency_ms,error,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
    [runId, agentId, task, "", "running", 0, 0, 0, "", (/* @__PURE__ */ new Date()).toISOString()]
  );
  const tools = [
    {
      name: "navigate",
      description: "Navigate to a URL",
      input_schema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] }
    },
    {
      name: "click",
      description: "Click at pixel coordinates (fallback when semantic targeting fails)",
      input_schema: {
        type: "object",
        properties: { x: { type: "number" }, y: { type: "number" } },
        required: ["x", "y"]
      }
    },
    {
      name: "type",
      description: "Type text into the currently focused element",
      input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] }
    },
    {
      name: "key",
      description: 'Press a keyboard key (e.g. "Return", "Tab", "Escape", "Control+a")',
      input_schema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] }
    },
    {
      name: "scroll",
      description: "Scroll the page up or down",
      input_schema: {
        type: "object",
        properties: {
          direction: { type: "string", enum: ["up", "down"] },
          amount: { type: "number", description: "Pixels to scroll (default 400)" }
        },
        required: ["direction"]
      }
    },
    {
      name: "extract_content",
      description: "Extract visible text content from the current page (max 12000 chars)",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "click_element",
      description: "Click an element by accessible label, role, placeholder, or data-testid. Preferred over coordinate click.",
      input_schema: {
        type: "object",
        properties: {
          label: { type: "string", description: "Visible text label or aria-label" },
          role: { type: "string", description: "ARIA role e.g. button, link, textbox, checkbox" },
          name: { type: "string", description: "Accessible name when combined with role" },
          placeholder: { type: "string", description: "Placeholder attribute value" },
          testid: { type: "string", description: "data-testid attribute value" },
          text: { type: "string", description: "Visible text content of the element" },
          nth: { type: "number", description: "Zero-based index if multiple match (default 0)" }
        }
      }
    },
    {
      name: "fill_field",
      description: "Clear and fill a form field by label, placeholder, or data-testid. Better than clicking+typing.",
      input_schema: {
        type: "object",
        properties: {
          label: { type: "string" },
          placeholder: { type: "string" },
          testid: { type: "string" },
          text: { type: "string", description: "Visible label text near the field" },
          value: { type: "string", description: "Text to fill in" }
        },
        required: ["value"]
      }
    },
    {
      name: "wait_for",
      description: "Wait until a specific element is visible on the page before continuing.",
      input_schema: {
        type: "object",
        properties: {
          selector: { type: "string", description: "CSS selector" },
          label: { type: "string", description: "Accessible label" },
          role: { type: "string", description: "ARIA role" },
          text: { type: "string", description: "Visible text to wait for" },
          timeout_ms: { type: "number", description: "Max wait in milliseconds (default 5000)" }
        }
      }
    },
    {
      name: "handle_popup",
      description: "Auto-detect and dismiss cookie banners, consent dialogs, and newsletter modals.",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "mark_step_done",
      description: "Mark the current plan step as completed and advance to the next step.",
      input_schema: {
        type: "object",
        properties: {
          verified_by: {
            type: "string",
            description: "What you observed that confirmed this step is complete"
          }
        },
        required: ["verified_by"]
      }
    },
    {
      name: "append_memory",
      description: "Save an important observation to task memory for use in future iterations.",
      input_schema: {
        type: "object",
        properties: { note: { type: "string" } },
        required: ["note"]
      }
    },
    {
      name: "complete",
      description: 'Signal task completion with a summary. Also use with result="__CAPTCHA_DETECTED__" if a CAPTCHA appears.',
      input_schema: {
        type: "object",
        properties: { result: { type: "string" } },
        required: ["result"]
      }
    },
    {
      name: "select_login",
      description: "Finds and clicks the Login or Sign-in link/button on the current page. Use this when you need to navigate to a login form.",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "get_saved_credentials",
      description: "Retrieves saved login credentials for a website. Call this before filling login forms.",
      input_schema: {
        type: "object",
        properties: {
          domain: { type: "string", description: 'Website domain, e.g. "github.com"' }
        },
        required: ["domain"]
      }
    },
    {
      name: "code_editor_read",
      description: "Read the current code from a Monaco or CodeMirror editor on the page. Returns all editor instances when multiple files are present. Use this before making changes.",
      input_schema: {
        type: "object",
        properties: {
          file_index: {
            type: "number",
            description: "Zero-based index of the editor instance to read (default 0). Use when multiple editors are present."
          }
        }
      }
    },
    {
      name: "code_editor_write",
      description: "Replace ALL code in a Monaco or CodeMirror editor. Always call code_editor_read first. For single-line or targeted fixes prefer code_editor_replace_lines.",
      input_schema: {
        type: "object",
        properties: {
          code: {
            type: "string",
            description: "The complete code to place in the editor, including any required boilerplate"
          },
          file_index: { type: "number", description: "Zero-based index of the editor to write (default 0)." }
        },
        required: ["code"]
      }
    },
    {
      name: "code_editor_replace_lines",
      description: "Replace a specific range of lines in the editor by line number. Use for targeted bug fixes without rewriting the entire file.",
      input_schema: {
        type: "object",
        properties: {
          start_line: { type: "number", description: "1-based start line number (inclusive)" },
          end_line: { type: "number", description: "1-based end line number (inclusive)" },
          new_code: { type: "string", description: "Replacement text for those lines" },
          file_index: { type: "number", description: "Zero-based editor index (default 0)" }
        },
        required: ["start_line", "end_line", "new_code"]
      }
    },
    {
      name: "code_editor_get_language",
      description: 'Detect the programming language set in the current code editor (e.g. "python", "javascript", "java"). Call this before writing code to ensure correct syntax.',
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "run_code",
      description: "Click the Run, Execute, Check, or Submit button to execute the code in the editor. Returns the actual test output text from the results panel.",
      input_schema: {
        type: "object",
        properties: {
          selector: {
            type: "string",
            description: "Optional CSS selector for a specific run button if the default detection fails"
          }
        }
      }
    },
    {
      name: "capture_test_output",
      description: "Read the current content of the test results or code output panel without clicking Run again. Use after run_code to re-read output, or when results load asynchronously.",
      input_schema: {
        type: "object",
        properties: {
          selector: {
            type: "string",
            description: "Optional CSS selector for the output container"
          }
        }
      }
    },
    {
      name: "capture_console",
      description: "Return all console.log, console.error, and unhandled promise rejection messages captured since the page loaded or since last call. Useful for seeing runtime errors not shown in the UI.",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "browser_run_js",
      description: "Execute JavaScript in the current browser page and return the result (string). Use as an escape hatch when standard tools fail — e.g. read iframe text, query elements by custom logic, or interact with complex dynamic UIs like Gmail. Code runs inside an IIFE.",
      input_schema: {
        type: "object",
        properties: {
          code: {
            type: "string",
            description: "JavaScript to execute. Use return to return a value. Example: return document.title"
          }
        },
        required: ["code"]
      }
    }
  ];
  const contextPrefix = lastTaskContext ? `[Prior session: "${lastTaskContext.task}" — ended at ${lastTaskContext.url}. Outcome: ${lastTaskContext.summary}]

` : "";
  const messages = [
    { role: "user", content: contextPrefix + task }
  ];
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let finalResult = "";
  const memory = {
    targetUrl: "",
    currentUrl: "",
    loginState: "unknown",
    captchaDetected: false,
    lastStablePageDescription: "",
    filledFields: {},
    clickedElements: [],
    notes: []
  };
  const selectorCache = /* @__PURE__ */ new Map();
  const SELECTOR_CACHE_MAX = 150;
  try {
    const taskUrl = task.match(/https?:\/\/[^\s]+/)?.[0];
    if (taskUrl) {
      const normalizedTaskUrl = taskUrl.startsWith("http") ? taskUrl : `https://${taskUrl}`;
      await page.goto(normalizedTaskUrl, { waitUntil: "domcontentloaded", timeout: 1e4 }).catch(() => {
      });
      await waitForPageLoad(page);
      memory.targetUrl = normalizedTaskUrl;
      memory.currentUrl = page.url();
    }
    const initShot = await takeScreenshot$1(page);
    if (initShot) send("agent:step", { runId, type: "screenshot", data: initShot });
    const targetHostname = (() => {
      try {
        return new URL(task.match(/https?:\/\/[^\s]+/)?.[0] ?? "").hostname;
      } catch {
        return "";
      }
    })();
    const recentRuns = targetHostname ? dbAll(
      `SELECT input, output, status FROM agent_runs
           WHERE agent_id = ? AND status IN ('completed','error')
           ORDER BY created_at DESC LIMIT 5`,
      [agentId]
    ).filter(
      (r) => (r.input ?? "").toLowerCase().includes(targetHostname.split(".")[0])
    ) : [];
    const historyContext = recentRuns.length ? recentRuns.map(
      (r, i) => `Run ${i + 1} [${r.status}]: "${r.input?.slice(0, 80)}" → ${r.output?.slice(0, 120)}`
    ).join("\n") : null;
    const plan = await generatePlan(
      client,
      task,
      initShot,
      controller.signal,
      lastTaskContext ?? null,
      historyContext
    );
    send("agent:planUpdate", { runId, plan: { ...plan } });
    const skipShot = /* @__PURE__ */ new Set([
      "extract_content",
      "append_memory",
      "mark_step_done",
      "wait_for",
      "code_editor_read",
      "type",
      "capture_test_output",
      "capture_console",
      "code_editor_get_language",
      "browser_run_js"
    ]);
    const recoveredSteps = /* @__PURE__ */ new Set();
    for (let stepIdx = 0; stepIdx < plan.steps.length; stepIdx++) {
      if (controller.signal.aborted) break;
      plan.steps[stepIdx].status = "active";
      plan.currentStepIndex = stepIdx;
      send("agent:planUpdate", { runId, plan: { ...plan } });
      const hasCodeEditor = await page.locator(".monaco-editor, .cm-editor, .CodeMirror").first().isVisible({ timeout: 500 }).catch(() => false);
      const MAX_ATTEMPTS_PER_STEP = hasCodeEditor ? 20 : 10;
      let stepComplete = false;
      let stepShot = await takeScreenshot$1(page);
      let prevAttemptHadCodeTool = false;
      let detectedLanguage;
      for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_STEP && !stepComplete; attempt++) {
        if (controller.signal.aborted) break;
        const currentHostname = getHostname(memory.currentUrl || page.url());
        const platformHint = getPlatformHint(memory.currentUrl || page.url());
        const filteredLessons = filterLessons(learnedLessons, currentHostname);
        if (hasCodeEditor) {
          try {
            const langRaw = await page.evaluate(() => {
              const monacoEditors = window.monaco?.editor?.getEditors?.();
              if (monacoEditors && monacoEditors.length > 0) {
                const model2 = monacoEditors[0].getModel();
                if (model2) return model2.getLanguageId();
              }
              const cmEl = document.querySelector(".cm-editor");
              if (cmEl) {
                const classes = Array.from(cmEl.classList);
                const langClass = classes.find(
                  (c) => c.startsWith("cm-lang-") || c.startsWith("language-")
                );
                if (langClass)
                  return langClass.replace("cm-lang-", "").replace("language-", "");
              }
              return null;
            });
            const normalizeMap = {
              cpp: "cpp",
              "c++": "cpp",
              python: "python",
              python3: "python",
              java: "java",
              javascript: "javascript",
              typescript: "typescript",
              js: "javascript",
              ts: "typescript"
            };
            if (langRaw) detectedLanguage = normalizeMap[langRaw.toLowerCase()] ?? langRaw.toLowerCase();
          } catch {
          }
        }
        const system = buildStepPrompt$1(
          baseSystem,
          plan,
          stepIdx,
          memory,
          attempt,
          platformHint,
          filteredLessons,
          detectedLanguage
        );
        const pageText = await page.evaluate(
          () => Array.from(
            document.querySelectorAll("a, button, input, h1, h2, label, [role]")
          ).map(
            (el) => el.getAttribute?.("placeholder")?.trim() || el.textContent?.trim() || ""
          ).filter((t) => t.length > 0 && t.length < 100).slice(0, 50).join(" | ")
        ).catch(() => "");
        const doneCriteria = plan.steps[stepIdx].doneCriteria ?? "";
        const needsScreenshot = attempt > 0 || pageText.length < 100 || /visible|appear|shown|color|image|icon|screenshot/i.test(doneCriteria);
        const stepContextText = attempt === 0 ? `Browser state — execute step ${stepIdx + 1} of ${plan.totalSteps}: "${plan.steps[stepIdx].description}"` : `Browser state after last action (attempt ${attempt + 1}). Continue step ${stepIdx + 1}: "${plan.steps[stepIdx].description}"`;
        const currentMessages = [
          ...messages,
          {
            role: "user",
            content: [
              ...needsScreenshot && stepShot ? [
                {
                  type: "image",
                  source: {
                    type: "base64",
                    media_type: "image/jpeg",
                    data: stepShot
                  }
                }
              ] : [],
              {
                type: "text",
                text: (!needsScreenshot && pageText.length >= 100 ? `Page interactive elements: ${pageText}

` : "") + stepContextText
              }
            ]
          }
        ];
        let hadUserMessages = false;
        if (pendingUserMessages.length > 0) {
          hadUserMessages = true;
          const incoming = pendingUserMessages.splice(0);
          for (const msg of incoming) {
            memory.notes = [...memory.notes.slice(-9), `[USER] ${msg}`];
            messages.push({
              role: "user",
              content: `[User command mid-task]: ${msg}

This is a direct instruction from the user. You MUST:
- If this changes the task goal, update your plan and redirect immediately.
- If this is a correction, apply it before your next action.
- If this is informational, acknowledge and continue.
Respond briefly to confirm you understood, then proceed.`
            });
            send("agent:step", { runId, type: "user_message", data: msg });
            const insertIdx = stepIdx + 1;
            const newStep = {
              index: insertIdx + 1,
              description: msg,
              doneCriteria: "The user instruction has been completed.",
              status: "pending"
            };
            plan.steps = [
              ...plan.steps.slice(0, insertIdx),
              newStep,
              ...plan.steps.slice(insertIdx).map((s) => ({ ...s, index: s.index + 1 }))
            ];
            plan.totalSteps = plan.steps.length;
            send("agent:planUpdate", { runId, plan: { ...plan } });
          }
        }
        if (controller.signal.aborted) break;
        if (isPaused) {
          send("agent:step", { runId, type: "thinking", data: "Paused — waiting for your command…" });
          await Promise.race([
            new Promise((resolve) => {
              resumeResolve = resolve;
            }),
            new Promise((_, reject) => {
              controller.signal.addEventListener(
                "abort",
                () => reject(new DOMException("AbortError", "AbortError")),
                { once: true }
              );
            })
          ]).catch((e) => {
            if (!(e instanceof DOMException && e.name === "AbortError")) throw e;
          });
          isPaused = false;
        }
        if (controller.signal.aborted) break;
        const descWordCount = plan.steps[stepIdx].description.split(/\s+/).length;
        const isSimpleStep = !prevAttemptHadCodeTool && descWordCount <= 8 && !/login|fill|submit|password|search|type|input|code|editor|write/i.test(
          plan.steps[stepIdx].description
        );
        const model = prevAttemptHadCodeTool || attempt === 0 && !isSimpleStep ? "claude-sonnet-4-6" : "claude-haiku-4-5-20251001";
        const response = await client.messages.create(
          { model, max_tokens: 4096, system, tools, messages: currentMessages },
          { signal: controller.signal }
        );
        totalInputTokens += response.usage.input_tokens;
        totalOutputTokens += response.usage.output_tokens;
        send("agent:tokenUpdate", { runId, tokensIn: totalInputTokens, tokensOut: totalOutputTokens });
        for (const block of response.content) {
          if (block.type === "text" && block.text) {
            const stepType = hadUserMessages ? "agent_reply" : "thinking";
            send("agent:step", { runId, type: stepType, data: block.text });
            hadUserMessages = false;
          }
        }
        const toolUses = response.content.filter((b) => b.type === "tool_use");
        if (toolUses.length === 0 || response.stop_reason === "end_turn") break;
        const toolResults = [];
        for (const toolUse of toolUses) {
          const input = toolUse.input;
          let result = "ok";
          send("agent:step", { runId, type: toolUse.name, data: input });
          try {
            if (toolUse.name === "navigate") {
              const url = String(input.url);
              const normalized = url.startsWith("http") ? url : `https://${url}`;
              await page.goto(normalized, { waitUntil: "domcontentloaded", timeout: 15e3 });
              await waitForPageLoad(page);
              memory.currentUrl = page.url();
              if (!memory.targetUrl) memory.targetUrl = normalized;
              result = `Navigated to ${normalized}`;
            } else if (toolUse.name === "click") {
              await page.mouse.click(Number(input.x), Number(input.y));
              await waitForPageLoad(page);
              memory.currentUrl = page.url();
              result = `Clicked (${input.x}, ${input.y})`;
            } else if (toolUse.name === "type") {
              await page.keyboard.type(String(input.text));
              result = `Typed: ${input.text}`;
            } else if (toolUse.name === "key") {
              const keyStr = String(input.key);
              const urlBefore = page.url();
              await page.keyboard.press(keyStr);
              if (keyStr === "Return" || keyStr === "Enter") {
                await waitForPageLoad(page);
              }
              memory.currentUrl = page.url();
              if (memory.currentUrl !== urlBefore) {
                const shot = await takeScreenshot$1(page);
                if (shot) stepShot = shot;
                if (shot) send("agent:step", { runId, type: "screenshot", data: shot });
              }
              result = `Pressed: ${keyStr}`;
            } else if (toolUse.name === "scroll") {
              const amount = Number(input.amount ?? 400);
              const delta = input.direction === "down" ? amount : -amount;
              await page.mouse.wheel(0, delta);
              result = `Scrolled ${input.direction}`;
            } else if (toolUse.name === "extract_content") {
              const content = await page.evaluate(() => {
                let text = document.body.innerText;
                for (const f of Array.from(document.querySelectorAll("iframe"))) {
                  try {
                    const t = f.contentDocument?.body?.innerText;
                    if (t) text += "\n" + t;
                  } catch {
                  }
                }
                return text.slice(0, 12e3);
              });
              result = String(content);
            } else if (toolUse.name === "click_element") {
              const nth = Number(input.nth ?? 0);
              const clickSemanticKey = String(
                input.label ?? input.text ?? input.role ?? input.testid ?? input.placeholder ?? ""
              );
              const clickUrlKey = page.url().split(/[?#]/)[0];
              const clickCacheKey = `${clickUrlKey}::click::${clickSemanticKey}`;
              const cachedClickInput = clickSemanticKey ? selectorCache.get(clickCacheKey) : void 0;
              let locator = resolveLocator(page, cachedClickInput ?? input);
              if (!locator && cachedClickInput) locator = resolveLocator(page, input);
              if (!locator) {
                for (const frame of page.frames().slice(1)) {
                  const fl = resolveLocatorInFrame(frame, input);
                  if (fl && await fl.first().isVisible({ timeout: 2e3 }).catch(() => false)) {
                    locator = fl;
                    break;
                  }
                }
              }
              if (locator) {
                await locator.nth(nth).click({ timeout: 6e3 });
                await waitForPageLoad(page);
                memory.currentUrl = page.url();
                const label = String(
                  input.label ?? input.role ?? input.testid ?? input.text ?? "element"
                );
                memory.clickedElements = [...memory.clickedElements.slice(-9), label];
                if (clickSemanticKey) {
                  if (selectorCache.size >= SELECTOR_CACHE_MAX) selectorCache.delete(selectorCache.keys().next().value);
                  selectorCache.set(clickCacheKey, input);
                }
                result = `Clicked element: ${label}`;
              } else {
                result = "Error: no element selector provided to click_element";
              }
            } else if (toolUse.name === "fill_field") {
              const fillSemanticKey = String(
                input.label ?? input.placeholder ?? input.testid ?? input.text ?? ""
              );
              const fillUrlKey = page.url().split(/[?#]/)[0];
              const fillCacheKey = `${fillUrlKey}::fill::${fillSemanticKey}`;
              const cachedFillInput = fillSemanticKey ? selectorCache.get(fillCacheKey) : void 0;
              let locator = resolveLocator(page, cachedFillInput ?? input);
              if (!locator && cachedFillInput) locator = resolveLocator(page, input);
              if (!locator) {
                for (const frame of page.frames().slice(1)) {
                  const fl = resolveLocatorInFrame(frame, input);
                  if (fl && await fl.first().isVisible({ timeout: 2e3 }).catch(() => false)) {
                    locator = fl;
                    break;
                  }
                }
              }
              if (locator) {
                await locator.first().fill(String(input.value), { timeout: 6e3 });
                const fieldName = String(
                  input.label ?? input.placeholder ?? input.testid ?? input.text ?? "field"
                );
                memory.filledFields[fieldName] = String(input.value);
                if (fillSemanticKey) {
                  if (selectorCache.size >= SELECTOR_CACHE_MAX) selectorCache.delete(selectorCache.keys().next().value);
                  selectorCache.set(fillCacheKey, input);
                }
                result = `Filled "${fieldName}" with: ${input.value}`;
              } else {
                result = "Error: no field selector provided to fill_field";
              }
            } else if (toolUse.name === "wait_for") {
              const timeout = Number(input.timeout_ms ?? 5e3);
              send("agent:step", { runId, type: "wait", data: input });
              try {
                if (input.selector) {
                  await page.waitForSelector(String(input.selector), { timeout });
                } else if (input.text) {
                  await page.getByText(String(input.text), { exact: false }).first().waitFor({ timeout });
                } else {
                  const locator = resolveLocator(page, input);
                  if (locator) await locator.first().waitFor({ timeout });
                }
                result = "Element found";
              } catch {
                let foundInFrame = false;
                for (const frame of page.frames().slice(1)) {
                  try {
                    const fl = resolveLocatorInFrame(frame, input);
                    if (fl) {
                      await fl.first().waitFor({ timeout: Math.min(timeout, 2e3) });
                      foundInFrame = true;
                      break;
                    }
                  } catch {
                  }
                }
                result = foundInFrame ? "Element found in frame" : "Element not found within timeout";
              }
            } else if (toolUse.name === "handle_popup") {
              result = await dismissPopup(page);
            } else if (toolUse.name === "mark_step_done") {
              plan.steps[stepIdx].status = "done";
              stepComplete = true;
              send("agent:planUpdate", { runId, plan: { ...plan } });
              send("agent:step", {
                runId,
                type: "mark_step_done",
                data: { step: stepIdx + 1, verified_by: input.verified_by }
              });
              result = `Step ${stepIdx + 1} done: ${input.verified_by}`;
              const nextIdx = stepIdx + 1;
              if (nextIdx < plan.steps.length && activeBreakpoints.has(nextIdx)) {
                const bpReason = `Breakpoint before step ${nextIdx + 1}: "${plan.steps[nextIdx]?.description}"`;
                send("agent:humanNeeded", { runId, reason: bpReason });
                await new Promise((resolve) => {
                  resumeResolve = resolve;
                });
              }
            } else if (toolUse.name === "append_memory") {
              const note = String(input.note);
              memory.notes = [...memory.notes.slice(-9), note];
              if (/logged.?in|signed.?in|authenticated/i.test(note))
                memory.loginState = "logged_in";
              if (/logged.?out|sign.?out|session.?expired/i.test(note))
                memory.loginState = "logged_out";
              send("agent:step", { runId, type: "memory_update", data: { ...memory } });
              result = "Memory updated";
            } else if (toolUse.name === "complete") {
              const resultStr = String(input.result);
              if (resultStr === "__CAPTCHA_DETECTED__") {
                memory.captchaDetected = true;
                send("agent:humanNeeded", {
                  runId,
                  reason: "CAPTCHA or bot-check detected. Please solve it manually in the browser window, then click Resume."
                });
                await new Promise((resolve) => {
                  resumeResolve = resolve;
                });
                memory.captchaDetected = false;
                memory.notes = [
                  ...memory.notes.slice(-9),
                  "CAPTCHA solved by user — continuing"
                ];
                send("agent:step", { runId, type: "memory_update", data: { ...memory } });
                result = "Resumed after CAPTCHA solved";
              } else {
                finalResult = resultStr;
                send("agent:step", { runId, type: "complete", data: finalResult });
                const finalShot = await takeScreenshot$1(page);
                if (finalShot) send("agent:step", { runId, type: "screenshot", data: finalShot });
                const summary = await generateTaskSummary(
                  client,
                  task,
                  plan,
                  finalResult,
                  controller.signal
                );
                send("agent:step", { runId, type: "outcome", data: summary });
                saveSettings({
                  lastTaskContext: {
                    task,
                    url: memory.currentUrl || memory.targetUrl || "",
                    summary,
                    completedAt: (/* @__PURE__ */ new Date()).toISOString()
                  }
                });
                try {
                  const successLesson = await distillLesson$1(
                    client,
                    `This task step SUCCEEDED. Distill a single reusable lesson about what worked — the navigation pattern, interaction approach, selector, or strategy — for future runs on this site.

Messages: ${JSON.stringify(messages.slice(-4))}`,
                    controller.signal
                  );
                  if (successLesson)
                    persistLesson$1(
                      successLesson,
                      getHostname(memory.currentUrl) || void 0
                    );
                } catch {
                }
                const latency = Date.now() - startTime;
                dbRun(
                  "UPDATE agent_runs SET output=?,status=?,tokens_input=?,tokens_output=?,latency_ms=? WHERE id=?",
                  [
                    summary,
                    "completed",
                    totalInputTokens,
                    totalOutputTokens,
                    latency,
                    runId
                  ]
                );
                send("agent:taskComplete", {
                  runId,
                  tokensIn: totalInputTokens,
                  tokensOut: totalOutputTokens,
                  latency
                });
                electron.ipcMain.emit("_internal:agentComplete", null, { runId });
                if (!isCDPMode) {
                  await context.close().catch(() => {
                  });
                  await browser.close();
                }
                activeContext = null;
                activeBrowser = null;
                isCDPMode = false;
                return;
              }
            } else if (toolUse.name === "select_login") {
              const hrefSelectors = [
                'a[href*="login"]',
                'a[href*="signin"]',
                'a[href*="sign-in"]',
                'a[href*="auth"]',
                'a[href*="account/login"]'
              ];
              const loginTexts = ["Log in", "Log In", "Login", "Sign in", "Sign In"];
              const candidates = [
                ...hrefSelectors.map((s) => ({
                  locator: page.locator(s).first(),
                  label: s
                })),
                ...loginTexts.flatMap(
                  (t) => ["link", "button"].map((r) => ({
                    locator: page.getByRole(r, { name: t }).first(),
                    label: `${r}:${t}`
                  }))
                )
              ];
              const loginResults = await Promise.allSettled(
                candidates.map(async (c) => {
                  if (await c.locator.isVisible({ timeout: 500 })) return c;
                  return null;
                })
              );
              const winner = loginResults.find((r) => r.status === "fulfilled" && r.value);
              if (winner?.status === "fulfilled" && winner.value) {
                await winner.value.locator.click();
                await page.waitForLoadState("domcontentloaded", { timeout: 1e3 }).catch(() => {
                });
                memory.currentUrl = page.url();
                result = `Clicked: ${winner.value.label}`;
              } else {
                result = "No login link or button found on this page";
              }
            } else if (toolUse.name === "get_saved_credentials") {
              const domain = String(input.domain || "");
              const creds = dbAll(
                "SELECT username, password FROM site_credentials WHERE site_url LIKE ? LIMIT 1",
                [`%${domain}%`]
              );
              if (creds.length > 0) {
                result = JSON.stringify({
                  username: creds[0].username,
                  password: creds[0].password
                });
              } else {
                result = "no credentials found";
              }
            } else if (toolUse.name === "code_editor_read") {
              const fileIdx = Number(input.file_index ?? 0);
              const editorLocator = page.locator(".monaco-editor, .cm-editor, .CodeMirror").nth(fileIdx);
              await editorLocator.scrollIntoViewIfNeeded({ timeout: 2e3 }).catch(() => {
              });
              await editorLocator.click({ timeout: 2e3 }).catch(() => {
              });
              const readResult = await page.evaluate((idx) => {
                const win = window;
                if (win.monaco?.editor) {
                  const models = win.monaco.editor.getModels();
                  if (models?.length > 0) {
                    const count = models.length;
                    const code = models[idx]?.getValue() ?? models[0].getValue();
                    return count > 1 ? {
                      code,
                      files: models.map((m, i) => ({
                        index: i,
                        label: m.uri?.path ?? `file${i}`,
                        preview: m.getValue().slice(0, 80)
                      }))
                    } : { code };
                  }
                  const editors = win.monaco.editor.getEditors?.();
                  if (editors?.length > 0)
                    return {
                      code: editors[idx]?.getModel()?.getValue() ?? editors[0].getModel()?.getValue() ?? null
                    };
                }
                const cm6Els = document.querySelectorAll(".cm-editor");
                if (cm6Els.length > 0) {
                  const el = cm6Els[idx] ?? cm6Els[0];
                  return { code: el?.cmView?.state.doc.toString() ?? null };
                }
                const cm5El = document.querySelector(".CodeMirror");
                if (cm5El?.CodeMirror) return { code: cm5El.CodeMirror.getValue() };
                const viewLines = document.querySelectorAll(".view-lines .view-line");
                if (viewLines.length > 0)
                  return {
                    code: Array.from(viewLines).map((l) => l.textContent ?? "").join("\n")
                  };
                return { code: null };
              }, fileIdx);
              if (readResult.code != null) {
                const filesInfo = readResult.files ? `

[${readResult.files.length} files detected: ${readResult.files.map((f) => `#${f.index} ${f.label}`).join(", ")}]` : "";
                result = String(readResult.code) + filesInfo;
              } else {
                result = "Could not read editor — no Monaco or CodeMirror instance found";
              }
            } else if (toolUse.name === "code_editor_write") {
              const code = String(input.code);
              const fileIdx = Number(input.file_index ?? 0);
              const editorLocatorW = page.locator(".monaco-editor, .cm-editor, .CodeMirror").nth(fileIdx);
              await editorLocatorW.scrollIntoViewIfNeeded({ timeout: 2e3 }).catch(() => {
              });
              await editorLocatorW.click({ timeout: 2e3 }).catch(() => {
              });
              const method = await page.evaluate(
                ([codeToWrite, idx]) => {
                  const win = window;
                  if (win.monaco?.editor) {
                    const models = win.monaco.editor.getModels();
                    if (models?.length > 0) {
                      ;
                      (models[idx] ?? models[0]).setValue(codeToWrite);
                      return "monaco-models";
                    }
                    const editors = win.monaco.editor.getEditors?.();
                    if (editors?.length > 0) {
                      ;
                      (editors[idx] ?? editors[0]).getModel()?.setValue(codeToWrite);
                      return "monaco-editors";
                    }
                  }
                  const cm6Els = document.querySelectorAll(".cm-editor");
                  const cm6El = cm6Els[idx] ?? cm6Els[0];
                  if (cm6El?.cmView) {
                    const rawCm = cm6El.cmView;
                    const view = rawCm.view && typeof rawCm.view.dispatch === "function" ? rawCm.view : typeof rawCm.dispatch === "function" ? rawCm : null;
                    if (view) {
                      view.dispatch({
                        changes: { from: 0, to: view.state.doc.length, insert: codeToWrite }
                      });
                      return "codemirror6";
                    }
                  }
                  const cm5El = document.querySelector(".CodeMirror");
                  if (cm5El?.CodeMirror) {
                    cm5El.CodeMirror.setValue(codeToWrite);
                    return "codemirror5";
                  }
                  return null;
                },
                [code, fileIdx]
              );
              if (method) {
                result = `Code written via ${method}`;
              } else {
                const pasted = await page.evaluate(async (codeStr) => {
                  try {
                    await navigator.clipboard.writeText(codeStr);
                    document.execCommand("selectAll");
                    document.execCommand("paste");
                    return true;
                  } catch {
                    return false;
                  }
                }, code);
                if (!pasted) {
                  const monacoInput = page.locator(".monaco-editor .inputarea").nth(fileIdx);
                  if (await monacoInput.count() > 0) {
                    await monacoInput.focus();
                  } else {
                    const cmContent = page.locator(".cm-content, .CodeMirror-code").nth(fileIdx);
                    if (await cmContent.count() > 0) {
                      await cmContent.click();
                    } else {
                      await page.locator(".monaco-editor, .cm-editor, .CodeMirror").nth(fileIdx).click();
                    }
                  }
                  await page.keyboard.press("Control+a");
                  await page.keyboard.type(code);
                  result = "Code written via keyboard fallback";
                } else {
                  result = "Code written via clipboard fallback";
                }
              }
            } else if (toolUse.name === "code_editor_replace_lines") {
              const startLine = Number(input.start_line);
              const endLine = Number(input.end_line);
              const newCode = String(input.new_code);
              const fileIdx = Number(input.file_index ?? 0);
              const replaceMethod = await page.evaluate(
                ([start, end, code, idx]) => {
                  const win = window;
                  if (win.monaco?.editor) {
                    const models = win.monaco.editor.getModels();
                    const model2 = models?.[idx] ?? models?.[0];
                    const editors = win.monaco.editor.getEditors?.();
                    const editor = editors?.[idx] ?? editors?.[0];
                    if (model2 && editor && win.monaco.Range) {
                      editor.executeEdits("agent", [
                        {
                          range: new win.monaco.Range(
                            start,
                            1,
                            end,
                            model2.getLineMaxColumn(end)
                          ),
                          text: code
                        }
                      ]);
                      return "monaco";
                    }
                  }
                  const cm6Els = document.querySelectorAll(".cm-editor");
                  const cm6El = cm6Els[idx] ?? cm6Els[0];
                  if (cm6El?.cmView) {
                    const rawCm = cm6El.cmView;
                    const view = rawCm.view && typeof rawCm.view.dispatch === "function" ? rawCm.view : typeof rawCm.dispatch === "function" ? rawCm : null;
                    if (view) {
                      const doc = view.state.doc;
                      const from = doc.line(Math.min(start, doc.lines)).from;
                      const to = doc.line(Math.min(end, doc.lines)).to;
                      view.dispatch({ changes: { from, to, insert: code } });
                      return "codemirror6";
                    }
                  }
                  return null;
                },
                [startLine, endLine, newCode, fileIdx]
              );
              result = replaceMethod ? `Replaced lines ${startLine}–${endLine} via ${replaceMethod}` : `Error: could not replace lines — editor not accessible`;
            } else if (toolUse.name === "code_editor_get_language") {
              const lang = await page.evaluate(() => {
                const win = window;
                if (win.monaco?.editor) {
                  const models = win.monaco.editor.getModels();
                  if (models?.length > 0) return models[0].getLanguageId();
                  const editors = win.monaco.editor.getEditors?.();
                  if (editors?.length > 0)
                    return editors[0].getModel()?.getLanguageId() ?? null;
                }
                const cm6El = document.querySelector(".cm-editor");
                if (cm6El) {
                  const cls = Array.from(cm6El.classList).find(
                    (c) => c.startsWith("cm-lang-")
                  );
                  if (cls) return cls.replace("cm-lang-", "");
                }
                const select = document.querySelector(
                  'select[id*="lang" i], select[name*="lang" i], select[class*="lang" i]'
                );
                if (select?.value) return select.value;
                return null;
              });
              result = lang ? `Language: ${lang}` : "Could not detect language — check the editor or page source";
            } else if (toolUse.name === "run_code") {
              const customSel = input.selector ? String(input.selector) : null;
              const runSelectors = customSel ? [customSel] : [
                'button:has-text("Run")',
                'button:has-text("Execute")',
                'button:has-text("Check")',
                'button:has-text("Submit")',
                'button:has-text("Test")',
                'button[aria-label*="Run" i]',
                'button[aria-label*="Execute" i]',
                '[data-cy*="run" i]',
                '[data-testid*="run" i]',
                ".run-button",
                "#run-button"
              ];
              let ran = false;
              for (const sel of runSelectors) {
                try {
                  const el = page.locator(sel).first();
                  if (await el.isVisible({ timeout: 400 })) {
                    await el.click();
                    await page.waitForLoadState("domcontentloaded", { timeout: 2e3 }).catch(() => {
                    });
                    ran = true;
                    const runWaitMs = page.url().includes("codefinity.com") ? 3500 : 2500;
                    await page.waitForTimeout(runWaitMs);
                    const outputText = await page.evaluate(() => {
                      const candidates = [
                        ".test-results",
                        ".output-panel",
                        '[data-testid="output"]',
                        "#result-state",
                        ".result-container",
                        ".testcase-results",
                        "#compile-output",
                        '[class*="output"]',
                        '[class*="result"]',
                        '[class*="console"]',
                        "pre"
                      ];
                      for (const s of candidates) {
                        const el2 = document.querySelector(s);
                        const text = el2?.textContent?.trim();
                        if (text) return text.slice(0, 2e3);
                      }
                      const editor = document.querySelector(
                        ".cm-editor, .CodeMirror, .monaco-editor"
                      );
                      if (editor) {
                        let sib = editor.closest("div, section, article")?.nextElementSibling;
                        while (sib) {
                          const text = sib.textContent?.trim();
                          if (text && text.length > 10) return text.slice(0, 2e3);
                          sib = sib.nextElementSibling;
                        }
                      }
                      return null;
                    });
                    result = outputText ? `Clicked run button: ${sel}

Output:
${outputText}` : `Clicked run button: ${sel}

(no output panel found — check screenshot)`;
                    break;
                  }
                } catch {
                }
              }
              if (!ran)
                result = "No run/execute button found — try using click_element with the button text";
              if (ran) {
                const outputEl = page.locator(
                  '[class*="output"],[class*="result"],[class*="testcase"],[class*="console"],[id*="output"],[id*="result"]'
                ).first();
                if (await outputEl.isVisible({ timeout: 1e3 }).catch(() => false)) {
                  try {
                    const buf = await outputEl.screenshot({ type: "jpeg", quality: 80 });
                    send("agent:step", {
                      runId,
                      type: "screenshot",
                      data: buf.toString("base64")
                    });
                  } catch {
                  }
                }
              }
            } else if (toolUse.name === "capture_test_output") {
              const customSel = input.selector ? String(input.selector) : null;
              const outputText = await page.evaluate((sel) => {
                const candidates = sel ? [sel] : [
                  ".test-results",
                  ".output-panel",
                  '[data-testid="output"]',
                  "#result-state",
                  ".result-container",
                  ".testcase-results",
                  "#compile-output",
                  '[class*="output"]',
                  '[class*="result"]',
                  '[class*="console"]',
                  "pre"
                ];
                for (const s of candidates) {
                  const el = document.querySelector(s);
                  const text = el?.textContent?.trim();
                  if (text) return text.slice(0, 3e3);
                }
                const editor = document.querySelector(
                  ".cm-editor, .CodeMirror, .monaco-editor"
                );
                if (editor) {
                  let sib = editor.closest("div, section, article")?.nextElementSibling;
                  while (sib) {
                    const text = sib.textContent?.trim();
                    if (text && text.length > 10) return text.slice(0, 3e3);
                    sib = sib.nextElementSibling;
                  }
                }
                return null;
              }, customSel);
              result = outputText ?? "(no output panel found — try extract_content for full page text)";
            } else if (toolUse.name === "capture_console") {
              const logs = await page.evaluate(() => {
                const buf = window.__consoleLogs ?? [];
                window.__consoleLogs = [];
                return buf;
              });
              result = logs.length ? logs.map((l) => `[${l.level}] ${l.msg}`).join("\n") : "No console output captured";
            } else if (toolUse.name === "browser_run_js") {
              const code = String(input.code ?? "");
              const jsResult = await page.evaluate(`(function(){ ${code} })()`).catch(
                (e) => `Error: ${e instanceof Error ? e.message : String(e)}`
              );
              result = (typeof jsResult === "string" ? jsResult : JSON.stringify(jsResult)).slice(0, 4e3);
            } else {
              result = `Error: unknown tool '${toolUse.name}' — no handler registered`;
            }
          } catch (toolErr) {
            result = `Error: ${toolErr instanceof Error ? toolErr.message : String(toolErr)}`;
          }
          toolResults.push({ type: "tool_result", tool_use_id: toolUse.id, content: result });
        }
        const hadVisualTool = toolUses.some((t) => !skipShot.has(t.name));
        if (hadVisualTool) {
          const shot = await takeScreenshot$1(page);
          if (shot) {
            stepShot = shot;
            send("agent:step", { runId, type: "screenshot", data: shot });
          }
        }
        prevAttemptHadCodeTool = toolUses.some(
          (t) => [
            "code_editor_write",
            "code_editor_read",
            "run_code",
            "code_editor_replace_lines"
          ].includes(t.name)
        );
        messages.push({ role: "assistant", content: response.content });
        let turnUserContent = toolResults;
        if (prevAttemptHadCodeTool) {
          const errorContent = toolResults.map(
            (r) => typeof r.content === "string" ? r.content : JSON.stringify(r.content)
          ).join("\n");
          if (/error|failed|exception|segfault|SIGSEGV|undefined reference|wrong answer/i.test(
            errorContent
          )) {
            const snippet = errorContent.slice(0, 300);
            turnUserContent = [
              ...toolResults,
              {
                type: "text",
                text: `ERROR ANALYSIS REQUIRED: Before writing any new code:
1. Identify the EXACT error type and line number from: "${snippet}"
2. Determine the minimal change needed (use code_editor_replace_lines)
3. State your fix hypothesis, then apply it
Do NOT rewrite the whole file.`
              }
            ];
          }
        }
        messages.push({ role: "user", content: turnUserContent });
        if (messages.length > 20) pruneOldestTurn(messages);
      }
      if (!stepComplete && !controller.signal.aborted) {
        if (!recoveredSteps.has(stepIdx)) {
          recoveredSteps.add(stepIdx);
          send("agent:step", {
            runId,
            type: "recovery",
            data: "Step failed — analyzing and attempting recovery…"
          });
          const remaining = plan.steps.slice(stepIdx + 1).map((s) => ({ description: s.description, doneCriteria: s.doneCriteria }));
          const recovery = await recoverFailedStep(
            client,
            page,
            task,
            plan.steps[stepIdx],
            remaining,
            controller.signal
          );
          if (recovery.action === "replan" && recovery.steps && recovery.steps.length > 0) {
            const newSteps = recovery.steps.map((s, i) => ({
              index: stepIdx + i + 1,
              description: s.description,
              doneCriteria: s.doneCriteria,
              status: "pending"
            }));
            plan.steps = [...plan.steps.slice(0, stepIdx), ...newSteps];
            plan.totalSteps = plan.steps.length;
            send("agent:planUpdate", { runId, plan: { ...plan } });
            send("agent:step", {
              runId,
              type: "recovery",
              data: `Replanned with ${newSteps.length} new steps`
            });
            stepIdx--;
          } else {
            if (recovery.instruction) {
              plan.steps[stepIdx].description = recovery.instruction;
              send("agent:planUpdate", { runId, plan: { ...plan } });
            }
            send("agent:step", {
              runId,
              type: "recovery",
              data: recovery.instruction ?? "Retrying with alternative approach…"
            });
            stepIdx--;
          }
        } else {
          plan.steps[stepIdx].status = "failed";
          send("agent:planUpdate", { runId, plan: { ...plan } });
          const failCtx = `Task: ${task}
Failed step: "${plan.steps[stepIdx].description}"
Done criteria: "${plan.steps[stepIdx].doneCriteria}"
This step failed even after recovery. What lesson should future runs remember?`;
          const failPlatform = getHostname(memory.currentUrl) || void 0;
          distillLesson$1(client, failCtx, controller.signal).then((lesson) => {
            if (lesson) persistLesson$1(lesson, failPlatform);
          }).catch(() => {
          });
        }
      }
    }
    if (!controller.signal.aborted) {
      const finalShot = await takeScreenshot$1(page);
      send("agent:step", {
        runId,
        type: "complete",
        data: finalResult || "All plan steps executed"
      });
      if (finalShot) send("agent:step", { runId, type: "screenshot", data: finalShot });
      const summary = await generateTaskSummary(
        client,
        task,
        plan,
        finalResult,
        controller.signal
      );
      send("agent:step", { runId, type: "outcome", data: summary });
      saveSettings({
        lastTaskContext: {
          task,
          url: memory.currentUrl || memory.targetUrl || "",
          summary,
          completedAt: (/* @__PURE__ */ new Date()).toISOString()
        }
      });
      try {
        const successLesson = await distillLesson$1(
          client,
          `This task SUCCEEDED. Distill a single reusable lesson about what worked — the navigation pattern, interaction approach, selector, or strategy — for future runs on this site.

Messages: ${JSON.stringify(messages.slice(-4))}`,
          controller.signal
        );
        if (successLesson)
          persistLesson$1(successLesson, getHostname(memory.currentUrl) || void 0);
      } catch {
      }
      const latency = Date.now() - startTime;
      dbRun(
        "UPDATE agent_runs SET output=?,status=?,tokens_input=?,tokens_output=?,latency_ms=? WHERE id=?",
        [summary, "completed", totalInputTokens, totalOutputTokens, latency, runId]
      );
      send("agent:taskComplete", {
        runId,
        tokensIn: totalInputTokens,
        tokensOut: totalOutputTokens,
        latency
      });
      electron.ipcMain.emit("_internal:agentComplete", null, { runId });
    }
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    const errorMsg = isAbort ? "Task cancelled." : err instanceof Error ? err.message : "Unknown error";
    const latency = Date.now() - startTime;
    dbRun(
      "UPDATE agent_runs SET output=?,status=?,latency_ms=?,error=? WHERE id=?",
      [finalResult, isAbort ? "cancelled" : "error", latency, errorMsg, runId]
    );
    if (isAbort) {
      send("agent:taskComplete", {
        runId,
        tokensIn: totalInputTokens,
        tokensOut: totalOutputTokens,
        latency
      });
      electron.ipcMain.emit("_internal:agentComplete", null, { runId });
    } else {
      send("agent:taskError", { runId, error: errorMsg });
      const errCtx = `Task: ${task}
Error: ${errorMsg}
What lesson should future runs remember to avoid this error?`;
      const errPlatform = getHostname(memory.currentUrl) || void 0;
      distillLesson$1(client, errCtx, new AbortController().signal).then((lesson) => {
        if (lesson) persistLesson$1(lesson, errPlatform);
      }).catch(() => {
      });
      const failureAbortCtrl = new AbortController();
      const lastStepsText = messages.slice(-6).map((m) => JSON.stringify(m.content)).join("\n");
      client.messages.create(
        {
          model: "claude-haiku-4-5-20251001",
          max_tokens: 200,
          messages: [
            {
              role: "user",
              content: `In 2–3 sentences, explain what went wrong in this browser automation run and why.
Task: ${task}
Error: ${errorMsg}
Last agent actions:
${lastStepsText}`
            }
          ]
        },
        { signal: failureAbortCtrl.signal }
      ).then((analysis) => {
        const summary = analysis.content[0].type === "text" ? analysis.content[0].text : "";
        if (summary)
          dbRun("UPDATE agent_runs SET failure_summary=? WHERE id=?", [summary, runId]);
      }).catch(() => {
      });
    }
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    if (activeController$1$1 === controller) activeController$1$1 = null;
    if (!isCDPMode) {
      if (activeContext) await activeContext.close().catch(() => {
      });
      if (activeBrowser) await activeBrowser.close().catch(() => {
      });
    }
    activeContext = null;
    activeBrowser = null;
    isCDPMode = false;
  }
}
async function clarifyBrowserTask(task, systemPrompt) {
  const settings = getSettings();
  if (!settings.anthropicApiKey) return { needsClarification: false };
  const client = new Anthropic({ apiKey: settings.anthropicApiKey, timeout: 9e4 });
  const clarifySystem = `You are a task pre-flight analyzer. Read the user's browser automation task.
If the task is clear and specific enough to execute without guessing, respond with exactly: {"needsClarification":false}
If the task is ambiguous, missing a critical detail, or could reasonably be interpreted in multiple different ways that would lead to very different actions, respond with: {"needsClarification":true,"questions":["concise question 1","concise question 2"]}
Rules: max 3 questions, only ask what genuinely matters for execution, do not ask for things you can figure out yourself. Do not wrap in markdown.`;
  try {
    const response = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 256,
      system: clarifySystem,
      messages: [
        {
          role: "user",
          content: `Task: ${task}

Additional context: ${systemPrompt}`
        }
      ]
    });
    const text = response.content.find((b) => b.type === "text")?.text ?? "";
    return JSON.parse(text);
  } catch {
    return { needsClarification: false };
  }
}
const browser_service = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.defineProperty({
  __proto__: null,
  browserGoBack,
  browserGoForward,
  browserNavigate,
  cancelBrowserTask,
  clarifyBrowserTask,
  hideBrowser,
  initBrowserView,
  pauseBrowserTask,
  resumeBrowserTask,
  runBrowserTask,
  sendUserMessage,
  setBrowserBounds,
  setBrowserBreakpoints,
  showBrowser
}, Symbol.toStringTag, { value: "Module" }));
function now$1() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
const activeRuns = /* @__PURE__ */ new Map();
function renderTemplate(t, vars) {
  return t.replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? ""));
}
function renderConfig(config, vars) {
  const serialized = JSON.stringify(config);
  const rendered = renderTemplate(serialized, vars);
  return JSON.parse(rendered);
}
function waitForAgentCompletion(agentRunId, signal) {
  return new Promise((resolve, reject) => {
    const handler = (_, d) => {
      if (d.runId !== agentRunId) return;
      electron.ipcMain.off("_internal:agentComplete", handler);
      resolve();
    };
    electron.ipcMain.on("_internal:agentComplete", handler);
    signal.addEventListener("abort", () => {
      electron.ipcMain.off("_internal:agentComplete", handler);
      reject(new Error("Cancelled"));
    });
  });
}
function pollUntilDone(check, intervalMs, timeoutMs) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = setInterval(() => {
      if (check()) {
        clearInterval(tick);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(tick);
        reject(new Error("Poll timeout"));
      }
    }, intervalMs);
  });
}
async function executeAgentStep(event, config, _variables, signal) {
  const agentId = config.agent_id;
  const prompt = config.prompt;
  const outputVar = config.output_var || "agent_output";
  const agentRows = dbAll("SELECT * FROM agent_configs WHERE id=?", [agentId]);
  if (!agentRows.length) throw new Error(`Agent not found: ${agentId}`);
  const agentConfig = agentRows[0];
  const agentRunId = crypto$1.randomUUID();
  runBrowserTask(
    event,
    agentId,
    agentConfig.name,
    agentConfig.system_prompt,
    prompt,
    agentRunId,
    "chromium"
  ).catch(console.error);
  await waitForAgentCompletion(agentRunId, signal);
  const runRows = dbAll("SELECT output FROM agent_runs WHERE id=?", [agentRunId]);
  return { [outputVar]: runRows[0]?.output ?? "" };
}
async function executeTaskStep(config) {
  const taskId = crypto$1.randomUUID();
  const ts = now$1();
  dbRun(
    "INSERT INTO todo_tasks (id,title,description,completed,priority,created_at,updated_at) VALUES (?,?,?,0,?,?,?)",
    [taskId, config.title, config.description ?? "", config.priority ?? "medium", ts, ts]
  );
  if (config.wait_for_completion) {
    await pollUntilDone(
      () => {
        const rows = dbAll("SELECT completed FROM todo_tasks WHERE id=?", [taskId]);
        return rows[0]?.completed === 1;
      },
      2e3,
      30 * 60 * 1e3
    );
  }
  return { task_id: taskId };
}
function executeConditionStep(config, variables) {
  const expr = renderTemplate(config.expression, variables);
  const result = new Function(...Object.keys(variables), `return !!(${expr})`)(...Object.values(variables));
  return { condition_result: result };
}
async function executeDelayStep(config, signal) {
  await new Promise((resolve, reject) => {
    const t = setTimeout(resolve, config.duration_ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new Error("Cancelled"));
    });
  });
  return {};
}
function executeNotifyStep(event, config, variables) {
  const message = renderTemplate(config.message, variables);
  event.sender.send("workflow:notify", { message });
  return {};
}
function executeTransformStep(config, variables) {
  const outputVar = config.output_var || "transform_output";
  const result = new Function(...Object.keys(variables), `return (${config.expression})`)(...Object.values(variables));
  return { [outputVar]: result };
}
async function executeStep(event, type, config, variables, signal) {
  switch (type) {
    case "agent":
      return executeAgentStep(event, config, variables, signal);
    case "task":
      return executeTaskStep(config);
    case "condition":
      return executeConditionStep(config, variables);
    case "delay":
      return executeDelayStep(config, signal);
    case "notify":
      return executeNotifyStep(event, config, variables);
    case "transform":
      return executeTransformStep(config, variables);
    default:
      throw new Error(`Unknown step type: ${type}`);
  }
}
async function executeWorkflowAsync(event, runId, workflowId, inputs, signal) {
  dbRun(
    "INSERT INTO workflow_runs (id,workflow_id,status,inputs,variables,error,started_at,completed_at) VALUES (?,?,?,?,?,?,?,?)",
    [runId, workflowId, "running", JSON.stringify(inputs), JSON.stringify(inputs), "", now$1(), ""]
  );
  const steps = dbAll(
    "SELECT * FROM workflow_steps WHERE workflow_id=? ORDER BY step_order ASC",
    [workflowId]
  );
  let variables = { ...inputs };
  for (const step of steps) {
    if (signal.aborted) {
      dbRun(
        "UPDATE workflow_runs SET status=?,error=?,completed_at=? WHERE id=?",
        ["cancelled", "Cancelled by user", now$1(), runId]
      );
      event.sender.send("workflow:runFailed", { runId, error: "Cancelled by user" });
      activeRuns.delete(runId);
      return;
    }
    const stepId = step.id;
    const stepOrder = step.step_order;
    const stepRunId = crypto$1.randomUUID();
    let config = {};
    try {
      const rawConfig = JSON.parse(step.config);
      config = renderConfig(rawConfig, variables);
    } catch {
      config = {};
    }
    dbRun(
      "INSERT INTO workflow_step_runs (id,run_id,step_id,step_order,status,output,error,started_at,completed_at) VALUES (?,?,?,?,?,?,?,?,?)",
      [stepRunId, runId, stepId, stepOrder, "running", "{}", "", now$1(), ""]
    );
    event.sender.send("workflow:stepStarted", { runId, stepId, stepOrder });
    try {
      const output = await executeStep(event, step.type, config, variables, signal);
      variables = { ...variables, ...output };
      dbRun(
        "UPDATE workflow_runs SET variables=? WHERE id=?",
        [JSON.stringify(variables), runId]
      );
      dbRun(
        "UPDATE workflow_step_runs SET status=?,output=?,completed_at=? WHERE id=?",
        ["completed", JSON.stringify(output), now$1(), stepRunId]
      );
      event.sender.send("workflow:stepCompleted", { runId, stepId, output });
    } catch (err) {
      const errMsg = err.message;
      dbRun(
        "UPDATE workflow_step_runs SET status=?,error=?,completed_at=? WHERE id=?",
        ["failed", errMsg, now$1(), stepRunId]
      );
      event.sender.send("workflow:stepFailed", { runId, stepId, error: errMsg });
      const onFailure = step.on_failure;
      if (onFailure === "stop") {
        dbRun(
          "UPDATE workflow_runs SET status=?,error=?,completed_at=? WHERE id=?",
          ["failed", errMsg, now$1(), runId]
        );
        event.sender.send("workflow:runFailed", { runId, error: errMsg });
        activeRuns.delete(runId);
        return;
      } else if (onFailure === "retry") {
        try {
          const output = await executeStep(event, step.type, config, variables, signal);
          variables = { ...variables, ...output };
          dbRun(
            "UPDATE workflow_runs SET variables=? WHERE id=?",
            [JSON.stringify(variables), runId]
          );
          dbRun(
            "UPDATE workflow_step_runs SET status=?,output=?,completed_at=? WHERE id=?",
            ["completed", JSON.stringify(output), now$1(), stepRunId]
          );
          event.sender.send("workflow:stepCompleted", { runId, stepId, output });
        } catch (retryErr) {
          const retryErrMsg = retryErr.message;
          dbRun(
            "UPDATE workflow_step_runs SET status=?,error=?,completed_at=? WHERE id=?",
            ["failed", retryErrMsg, now$1(), stepRunId]
          );
          dbRun(
            "UPDATE workflow_runs SET status=?,error=?,completed_at=? WHERE id=?",
            ["failed", retryErrMsg, now$1(), runId]
          );
          event.sender.send("workflow:runFailed", { runId, error: retryErrMsg });
          activeRuns.delete(runId);
          return;
        }
      }
    }
  }
  dbRun(
    "UPDATE workflow_runs SET status=?,completed_at=? WHERE id=?",
    ["completed", now$1(), runId]
  );
  event.sender.send("workflow:runCompleted", { runId });
  activeRuns.delete(runId);
}
function runWorkflow(event, workflowId, inputs) {
  const runId = crypto$1.randomUUID();
  const controller = new AbortController();
  activeRuns.set(runId, controller);
  executeWorkflowAsync(event, runId, workflowId, inputs, controller.signal).catch(console.error);
  return runId;
}
function cancelWorkflowRun(runId) {
  activeRuns.get(runId)?.abort();
  activeRuns.delete(runId);
}
const execAsync$1 = util.promisify(child_process.exec);
const sharedMemory = /* @__PURE__ */ new Map();
const getSharedMemory = () => Object.fromEntries(sharedMemory);
const setSharedMemory = (key, value) => sharedMemory.set(key, value.slice(0, 500));
const clearSharedMemory = () => sharedMemory.clear();
async function takeScreenshot() {
  const tmp = `/tmp/wa-collab-${Date.now()}.png`;
  try {
    await execAsync$1(`screencapture -x -t png "${tmp}"`, { timeout: 8e3 });
    await execAsync$1(`sips -Z 1280 "${tmp}"`, { timeout: 5e3 }).catch(() => {
    });
    const buf = await promises.readFile(tmp);
    return buf.toString("base64");
  } finally {
    promises.unlink(tmp).catch(() => {
    });
  }
}
async function askGeneralAgent(question, signal) {
  const { anthropicApiKey } = getSettings();
  if (!anthropicApiKey) return "Error: API key not configured";
  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 9e4 });
  const resp = await client.messages.create({
    model: "claude-sonnet-4-6",
    max_tokens: 2048,
    system: "You are a helpful AI assistant. You are being consulted mid-task by a macOS desktop automation agent. Answer concisely and practically.",
    messages: [{ role: "user", content: question }]
  }, { signal });
  return resp.content.find((b) => b.type === "text")?.text ?? "(no response)";
}
async function runBrowserSubtask(event, parentRunId, task, signal, startUrl) {
  const { runBrowserTask: runBrowserTask2 } = await Promise.resolve().then(() => browser_service);
  const subRunId = `sub_browser_${Date.now()}`;
  let finalResult = "Browser subtask completed";
  const fullTask = startUrl ? `You are taking over from a Desktop Agent. Navigate to ${startUrl} and then: ${task}` : task;
  event.sender.send("collaboration:subtaskStarted", { task: fullTask });
  await runBrowserTask2(
    event,
    "collaboration",
    "Browser Subtask",
    "",
    fullTask,
    subRunId,
    void 0,
    void 0,
    parentRunId,
    signal
  ).then(() => {
  }).catch((err) => {
    finalResult = `Browser subtask error: ${err.message}`;
  });
  event.sender.send("collaboration:subtaskComplete", {});
  return finalResult;
}
async function runDesktopSubtask(event, parentRunId, task, signal) {
  const { runDesktopTask: runDesktopTask2 } = await Promise.resolve().then(() => desktop_service);
  const subRunId = `sub_${Date.now()}`;
  let finalResult = "Desktop subtask completed";
  event.sender.send("collaboration:subtaskStarted", { task });
  await runDesktopTask2(event, "collaboration", "Desktop Subtask", "", task, subRunId, parentRunId, signal).then(() => {
  }).catch((err) => {
    finalResult = `Desktop subtask error: ${err.message}`;
  });
  event.sender.send("collaboration:subtaskComplete", {});
  return finalResult;
}
let activeController$1 = null;
let chatController = null;
function cancelCurrentRun() {
  activeController$1?.abort();
  activeController$1 = null;
}
function cancelChatStream() {
  chatController?.abort();
  chatController = null;
}
async function runAgentStream(event, agentId, agentName, systemPrompt, capabilities, input, runId) {
  const { anthropicApiKey } = getSettings();
  if (!anthropicApiKey) {
    event.sender.send("agent:runError", { runId, error: 'API key not set. Click "API Key" to configure.' });
    return;
  }
  clearSharedMemory();
  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 9e4 });
  activeController$1 = new AbortController();
  const capList = capabilities.length > 0 ? `

Enabled capabilities: ${capabilities.join(", ")}.` : "";
  const collaborationNote = `

AUTOMATION TOOLS (use when the task requires interacting with macOS apps, browsers, or the desktop):
- run_desktop_action(task): Automate anything on the desktop — open apps, fill forms, click UI, control macOS
- run_browser_action(task, url?): Automate a task in a real web browser — navigate, click, fill forms, extract data
- take_desktop_screenshot(): See what's currently on screen
- write_shared_memory(key, value) / read_shared_memory(): Share data between agents
Only use these tools when the user's task genuinely requires desktop or browser interaction.`;
  const fullSystem = (systemPrompt || `You are ${agentName}, a helpful AI agent.`) + capList + collaborationNote;
  const collaborationTools = [
    {
      name: "run_desktop_action",
      description: "Execute a task on the macOS desktop — interact with apps, fill forms, navigate browsers, take screenshots, automate any desktop workflow. Returns a result summary when done.",
      input_schema: {
        type: "object",
        properties: { task: { type: "string", description: "What to do on the desktop, described in plain language" } },
        required: ["task"]
      }
    },
    {
      name: "take_desktop_screenshot",
      description: "Capture the current macOS desktop as an image so you can see what is on screen.",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "read_shared_memory",
      description: "Read key-value notes written by the desktop automation agent.",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "write_shared_memory",
      description: "Write a note for the desktop agent to read.",
      input_schema: {
        type: "object",
        properties: {
          key: { type: "string" },
          value: { type: "string" }
        },
        required: ["key", "value"]
      }
    },
    {
      name: "run_browser_action",
      description: "Automate a task in a real web browser using Playwright — navigate pages, fill forms, click buttons, extract data. Returns a result summary when done.",
      input_schema: {
        type: "object",
        properties: {
          task: { type: "string", description: "What to do in the browser, described in plain language" },
          url: { type: "string", description: "Optional starting URL to navigate to first" }
        },
        required: ["task"]
      }
    }
  ];
  const startTime = Date.now();
  dbRun(
    "INSERT INTO agent_runs (id,agent_id,input,output,status,tokens_input,tokens_output,latency_ms,error,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
    [runId, agentId, input, "", "running", 0, 0, 0, "", (/* @__PURE__ */ new Date()).toISOString()]
  );
  let fullOutput = "";
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  try {
    const messages = [{ role: "user", content: input }];
    while (true) {
      const stream = client.messages.stream(
        {
          model: "claude-sonnet-4-6",
          max_tokens: 4096,
          system: fullSystem,
          tools: collaborationTools,
          messages
        },
        { signal: activeController$1.signal }
      );
      const pendingToolUse = /* @__PURE__ */ new Map();
      for await (const chunk of stream) {
        if (chunk.type === "content_block_start" && chunk.content_block.type === "tool_use") {
          pendingToolUse.set(chunk.index, { id: chunk.content_block.id, name: chunk.content_block.name, inputStr: "" });
        }
        if (chunk.type === "content_block_delta" && chunk.delta.type === "input_json_delta") {
          const tu = pendingToolUse.get(chunk.index);
          if (tu) tu.inputStr += chunk.delta.partial_json;
        }
        if (chunk.type === "content_block_delta" && chunk.delta.type === "text_delta") {
          fullOutput += chunk.delta.text;
          event.sender.send("agent:runChunk", { runId, text: chunk.delta.text });
        }
      }
      const finalMsg = await stream.finalMessage();
      totalInputTokens += finalMsg.usage.input_tokens;
      totalOutputTokens += finalMsg.usage.output_tokens;
      if (finalMsg.stop_reason !== "tool_use" || pendingToolUse.size === 0) break;
      messages.push({ role: "assistant", content: finalMsg.content });
      const toolResults = [];
      for (const [, tu] of pendingToolUse) {
        const toolInput = JSON.parse(tu.inputStr || "{}");
        event.sender.send("agent:step", { runId, type: tu.name, data: toolInput });
        let toolResult = "ok";
        try {
          if (tu.name === "run_desktop_action") {
            toolResult = await runDesktopSubtask(event, runId, toolInput.task, activeController$1.signal);
          } else if (tu.name === "take_desktop_screenshot") {
            const shot = await takeScreenshot();
            event.sender.send("agent:step", { runId, type: "screenshot", data: shot });
            toolResult = [{ type: "image", source: { type: "base64", media_type: "image/png", data: shot } }];
          } else if (tu.name === "read_shared_memory") {
            toolResult = JSON.stringify(getSharedMemory());
          } else if (tu.name === "write_shared_memory") {
            setSharedMemory(toolInput.key, toolInput.value);
            toolResult = "Memory written";
          } else if (tu.name === "run_browser_action") {
            toolResult = await runBrowserSubtask(event, runId, toolInput.task, activeController$1.signal, toolInput.url);
          }
        } catch (e) {
          toolResult = `Error: ${e instanceof Error ? e.message : String(e)}`;
        }
        toolResults.push({
          type: "tool_result",
          tool_use_id: tu.id,
          content: toolResult
        });
      }
      messages.push({ role: "user", content: toolResults });
    }
    const latency = Date.now() - startTime;
    dbRun(
      "UPDATE agent_runs SET output=?,status=?,tokens_input=?,tokens_output=?,latency_ms=? WHERE id=?",
      [fullOutput, "completed", totalInputTokens, totalOutputTokens, latency, runId]
    );
    event.sender.send("agent:runComplete", {
      runId,
      tokensIn: totalInputTokens,
      tokensOut: totalOutputTokens,
      latency
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    const errorMsg = isAbort ? "Run cancelled." : err instanceof Error ? err.message : "Unknown error";
    const latency = Date.now() - startTime;
    dbRun(
      "UPDATE agent_runs SET output=?,status=?,latency_ms=?,error=? WHERE id=?",
      [fullOutput, isAbort ? "cancelled" : "error", latency, errorMsg, runId]
    );
    if (isAbort) {
      event.sender.send("agent:runComplete", { runId, tokensIn: 0, tokensOut: 0, latency });
    } else {
      event.sender.send("agent:runError", { runId, error: errorMsg });
    }
  } finally {
    activeController$1 = null;
  }
}
async function runChatStream(event, systemPrompt, messages, runId) {
  const { anthropicApiKey } = getSettings();
  if (!anthropicApiKey) {
    event.sender.send("chat:error", 'API key not set. Click "API Key" to configure.', runId);
    return;
  }
  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 9e4 });
  chatController = new AbortController();
  try {
    const stream = client.messages.stream(
      {
        model: "claude-sonnet-4-6",
        max_tokens: 4096,
        system: systemPrompt,
        messages
      },
      { signal: chatController.signal }
    );
    for await (const chunk of stream) {
      if (chunk.type === "content_block_delta" && chunk.delta.type === "text_delta") {
        event.sender.send("chat:chunk", chunk.delta.text, runId);
      }
    }
    const final = await stream.finalMessage();
    event.sender.send("chat:complete", { in: final.usage.input_tokens, out: final.usage.output_tokens }, runId);
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    if (isAbort) {
      event.sender.send("chat:complete", { in: 0, out: 0 }, runId);
    } else {
      const errorMsg = err instanceof Error ? err.message : "Unknown error";
      event.sender.send("chat:error", errorMsg, runId);
    }
  } finally {
    chatController = null;
  }
}
function persistLesson(lesson, platform) {
  const entry = lesson;
  const existing = getSettings().learnedLessons ?? [];
  const deduped = Array.from(/* @__PURE__ */ new Set([...existing, entry])).slice(-20);
  saveSettings({ learnedLessons: deduped });
}
async function distillLesson(client, context, signal) {
  try {
    const response = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 80,
      system: "You extract a single, concise, reusable lesson from an automation task outcome. Output only the lesson as a plain sentence (max 20 words). No preamble.",
      messages: [{ role: "user", content: context }]
    }, { signal });
    const text = response.content.find((b) => b.type === "text")?.text?.trim();
    return text && text.length > 10 ? text : null;
  } catch {
    return null;
  }
}
const execAsync = util.promisify(child_process.exec);
let activeController = null;
function cancelDesktopTask() {
  activeController?.abort();
  activeController = null;
}
let pendingUserInputResolve = null;
function resolveDesktopUserInput(input) {
  pendingUserInputResolve?.(input);
  pendingUserInputResolve = null;
}
async function waitForUserInput(event, runId, question, signal) {
  event.sender.send("agent:needsInput", { runId, question });
  return new Promise((resolve) => {
    pendingUserInputResolve = resolve;
    signal.addEventListener("abort", () => {
      pendingUserInputResolve = null;
      resolve("(task cancelled)");
    }, { once: true });
  });
}
async function captureScreen() {
  const tmp = `/tmp/wa-cap-${Date.now()}.png`;
  try {
    await execAsync(`screencapture -x -t png "${tmp}"`, { timeout: 8e3 });
    await execAsync(`sips -Z 1280 "${tmp}"`, { timeout: 5e3 }).catch(() => {
    });
    const buf = await promises.readFile(tmp);
    if (buf.length < 1e3) throw new Error("screencapture produced empty output");
    return buf.toString("base64");
  } finally {
    promises.unlink(tmp).catch(() => {
    });
  }
}
async function takeDesktopScreenshot() {
  return captureScreen();
}
async function probeScreenPermission() {
  try {
    const screenshot = await captureScreen();
    return { granted: true, screenshot };
  } catch {
    return { granted: false };
  }
}
async function runAppleScript(script) {
  const escaped = script.replace(/'/g, "'\\''");
  const { stdout } = await execAsync(`osascript -e '${escaped}'`, { timeout: 1e4 });
  return stdout.trim();
}
async function runBrowserJS(code) {
  const asEscaped = code.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const tmpFile = `/tmp/wa-bjs-${Date.now()}.applescript`;
  const chromeBrowsers = ["Google Chrome", "Arc", "Brave Browser"];
  let jsResult = "";
  for (const b of chromeBrowsers) {
    try {
      await promises.writeFile(tmpFile, `tell application "${b}" to execute active tab of front window javascript "${asEscaped}"`);
      const { stdout } = await execAsync(`osascript "${tmpFile}"`, { timeout: 1e4 });
      jsResult = stdout.trim();
      break;
    } catch {
    }
  }
  if (!jsResult) {
    try {
      await promises.writeFile(tmpFile, `tell application "Safari" to do JavaScript "${asEscaped}" in current tab of front window`);
      const { stdout } = await execAsync(`osascript "${tmpFile}"`, { timeout: 1e4 });
      jsResult = stdout.trim();
    } catch (e2) {
      jsResult = `Error: ${e2.message}`;
    }
  }
  promises.unlink(tmpFile).catch(() => {
  });
  return jsResult || "(no return value)";
}
async function inspectUI() {
  const jxa = `(() => {
    const se = Application('System Events')
    const procs = se.processes.whose({ frontmost: true })
    if (!procs.length) return JSON.stringify({ app:'unknown', elements:[] })
    const p = procs[0], appName = p.name()
    const roles = new Set(['AXButton','AXTextField','AXTextArea','AXCheckBox',
      'AXRadioButton','AXPopUpButton','AXLink','AXComboBox','AXSearchField','AXStaticText'])
    function walk(container, depth) {
      if (depth > 4) return []
      const out = []
      try {
        for (const e of container.uiElements()) {
          try {
            const role = e.role()
            const label = (e.description()||e.title()||e.value()||'').toString().trim().slice(0,80)
            if (roles.has(role) && label) {
              try {
                const pos = e.position(), sz = e.size()
                out.push({ role: role.replace('AX',''), label, x:pos[0], y:pos[1], w:sz[0], h:sz[1] })
              } catch(_) {}
            }
            for (const c of walk(e, depth+1)) out.push(c)
          } catch(_) {}
        }
      } catch(_) {}
      return out
    }
    const wins = p.windows()
    if (!wins.length) return JSON.stringify({ app:appName, elements:[] })
    return JSON.stringify({ app:appName, elements: walk(wins[0],0).slice(0,60) })
  })()`;
  const { stdout } = await execAsync(`osascript -l JavaScript -e ${JSON.stringify(jxa)}`, { timeout: 15e3 });
  return stdout.trim();
}
async function generateDesktopPlan(client, task, screenshot, signal, frontmostApp, runningApps) {
  try {
    const lessons = getSettings().learnedLessons ?? [];
    const lessonText = lessons.length ? `

Learned lessons from past runs:
${lessons.slice(-10).map((l) => `- ${l}`).join("\n")}` : "";
    const contextText = [
      frontmostApp ? `Frontmost app: ${frontmostApp}` : "",
      runningApps ? `Running apps: ${runningApps}` : ""
    ].filter(Boolean).join("\n");
    const response = await client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 2048,
      system: `You are a macOS desktop automation planner. Given a task and current desktop screenshot, output a JSON execution plan with 3–10 numbered steps. Each step must have:
- description: what action to perform (concise, imperative)
- doneCriteria: one concrete observable signal that proves this step is complete (what you will SEE)
Return ONLY valid JSON. No markdown, no explanation. Schema: {"steps":[{"description":"...","doneCriteria":"..."}]}${lessonText}`,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/png", data: screenshot } },
            { type: "text", text: `Task: ${task}${contextText ? `

Current context:
${contextText}` : ""}

Generate execution plan as JSON.` }
          ]
        }
      ]
    }, { signal });
    const text = response.content.find((b) => b.type === "text")?.text ?? "{}";
    const match = text.match(/\{[\s\S]*\}/);
    const parsed = match ? JSON.parse(match[0]) : { steps: [] };
    const rawSteps = parsed.steps ?? [];
    return {
      totalSteps: rawSteps.length,
      currentStepIndex: 0,
      steps: rawSteps.map((s, i) => ({
        index: i + 1,
        description: s.description ?? `Step ${i + 1}`,
        doneCriteria: s.doneCriteria ?? "Task visible as complete",
        status: i === 0 ? "active" : "pending"
      }))
    };
  } catch {
    return {
      totalSteps: 1,
      currentStepIndex: 0,
      steps: [{ index: 1, description: task, doneCriteria: "Task completed", status: "active" }]
    };
  }
}
function buildStepPrompt(base, plan, stepIdx, memory, attempt, retryContext) {
  const step = plan.steps[stepIdx];
  const doneSteps = plan.steps.filter((s) => s.status === "done").map((s) => `  ✓ ${s.description}`).join("\n");
  const memNotes = memory.notes.length ? memory.notes.slice(-10).join(" | ") : "(none)";
  const lessons = getSettings().learnedLessons ?? [];
  const lessonText = lessons.length ? `
Learned lessons:
${lessons.slice(-10).map((l) => `- ${l}`).join("\n")}` : "";
  const retryText = retryContext ? `
${retryContext}` : "";
  return `${base}

=== EXECUTE STEP ${step.index} of ${plan.totalSteps}${attempt > 0 ? ` — attempt ${attempt + 1}` : ""} ===
Action   : ${step.description}
Done when: ${step.doneCriteria}
${doneSteps ? `
Completed so far:
${doneSteps}
` : ""}
Memory: ${memNotes}${lessonText}${retryText}

FOLLOW THESE STEPS IN ORDER:
1. Take a screenshot to see the current desktop state
2. Call activate_app on the target application BEFORE any click or keystroke
3. Perform the action described above using the available tools
4. Take another screenshot to confirm the result
5. When "${step.doneCriteria}" is confirmed visible, call mark_step_done
6. Do NOT call complete() until ALL ${plan.totalSteps} steps are finished`;
}
async function runDesktopTask(event, agentId, _agentName, systemPrompt, task, runId, parentRunId, parentSignal) {
  const { anthropicApiKey } = getSettings();
  if (!anthropicApiKey) {
    event.sender.send("agent:taskError", { runId, error: 'API key not set. Click "API Key" to configure.' });
    return;
  }
  const probe = await probeScreenPermission();
  if (!probe.granted) {
    event.sender.send("agent:taskError", { runId, error: "screen_permission_required" });
    return;
  }
  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 9e4 });
  const controller = new AbortController();
  activeController = controller;
  events.setMaxListeners(60, controller.signal);
  const send = (channel, data) => {
    {
      event.sender.send(channel, data);
    }
  };
  const baseSystem = systemPrompt || `You are an advanced macOS desktop automation agent.

PREFERRED APPROACH (most to least reliable):
1. inspect_ui → click_element(label)   ← use this first
2. browser_run_js / browser_click_text  ← for web content
3. left_click(x, y)                     ← fallback only

RULES:
- Always call inspect_ui before the first click in any new app or window
- Call ask_user if you've tried the same step twice with no visible progress
- Always activate_app before interacting with any application
- After typing, press key("tab") or key("return") to confirm

BROWSER TASKS (inspect_ui does NOT expose web content):
- Navigate: browser_navigate(url) — auto-opens Chrome if needed
- Fill forms: browser_fill_field(selector_hint, value) — finds by label/placeholder/name
- Click web elements: browser_click_text(text) — clicks links/buttons by visible text
- Read page: browser_get_page_text() or browser_run_js(code)
- Complex DOM: browser_run_js("document.querySelector('#id').click()")
- Login pattern: browser_navigate → browser_fill_field("Email", val) → browser_fill_field("Password", val) → browser_click_text("Sign in")
- Wait for page load: wait(2) after navigation before interacting

NATIVE APP TASKS:
- inspect_ui → click_element(label)  ← semantic clicks in native apps
- File picker: key("command+shift+g") → type path → key("return")
- Menu action: activate_app → key("command+...") or inspect_ui for menu items

COLLABORATION:
- ask_general_agent(question): Consult the AI assistant for reasoning, knowledge, or planning help
- write_shared_memory(key, value): Share data with the general agent
- get_shared_memory(): Read notes from the general agent`;
  const startTime = Date.now();
  {
    dbRun(
      "INSERT INTO agent_runs (id,agent_id,input,output,status,tokens_input,tokens_output,latency_ms,error,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [runId, agentId, task, "", "running", 0, 0, 0, "", (/* @__PURE__ */ new Date()).toISOString()]
    );
  }
  const tools = [
    {
      name: "screenshot",
      description: "Take a screenshot of the current Mac desktop to see its current state",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "activate_app",
      description: "Bring a running macOS application to the foreground so it receives keyboard and mouse input. ALWAYS call this before clicking or typing in any app.",
      input_schema: { type: "object", properties: { name: { type: "string", description: 'Application name e.g. "Safari", "TextEdit", "Finder"' } }, required: ["name"] }
    },
    {
      name: "get_frontmost_app",
      description: "Get the name of the currently active (frontmost) application",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "left_click",
      description: "Left-click at pixel coordinates. Call activate_app first.",
      input_schema: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x", "y"] }
    },
    {
      name: "right_click",
      description: "Right-click at pixel coordinates",
      input_schema: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x", "y"] }
    },
    {
      name: "double_click",
      description: "Double-click at pixel coordinates",
      input_schema: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x", "y"] }
    },
    {
      name: "type",
      description: "Type text using the keyboard into the currently focused element",
      input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] }
    },
    {
      name: "key",
      description: 'Press a key combination (e.g. "command+c", "return", "escape", "tab")',
      input_schema: { type: "object", properties: { combo: { type: "string" } }, required: ["combo"] }
    },
    {
      name: "scroll",
      description: "Scroll at coordinates in a direction",
      input_schema: {
        type: "object",
        properties: {
          x: { type: "number" },
          y: { type: "number" },
          direction: { type: "string", enum: ["up", "down"] }
        },
        required: ["x", "y", "direction"]
      }
    },
    {
      name: "open_app",
      description: "Open a macOS application by name and bring it to the foreground",
      input_schema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] }
    },
    {
      name: "run_command",
      description: "Run a shell command and return its output",
      input_schema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] }
    },
    {
      name: "get_clipboard",
      description: "Read the current macOS clipboard contents",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "set_clipboard",
      description: "Write text to the macOS clipboard",
      input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] }
    },
    {
      name: "mark_step_done",
      description: "Mark the current plan step as completed and advance to the next one. Call this once the doneCriteria is confirmed visible in the screenshot.",
      input_schema: {
        type: "object",
        properties: {
          verified_by: { type: "string", description: "What you observed in the screenshot that confirms this step is done" }
        },
        required: ["verified_by"]
      }
    },
    {
      name: "append_memory",
      description: "Save an important observation to memory for use in later steps",
      input_schema: {
        type: "object",
        properties: { note: { type: "string" } },
        required: ["note"]
      }
    },
    {
      name: "complete",
      description: "Signal that the entire task is fully complete. Only call this after ALL plan steps are done.",
      input_schema: { type: "object", properties: { result: { type: "string" } }, required: ["result"] }
    },
    {
      name: "get_browser_url",
      description: "Get the URL of the current tab in the frontmost browser window (Safari, Chrome, Arc, Firefox, Brave)",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "browser_navigate",
      description: "Navigate the frontmost open browser to a URL via AppleScript — does NOT open a new browser window",
      input_schema: { type: "object", properties: { url: { type: "string", description: 'Full URL to navigate to, e.g. "https://apple.com"' } }, required: ["url"] }
    },
    {
      name: "browser_get_page_text",
      description: "Get visible text content of the current page in the frontmost browser (first 4000 chars). Useful for reading page content without a screenshot.",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "list_open_browsers",
      description: "List currently running browser applications (Safari, Chrome, Arc, Firefox, Brave) and their frontmost tab URLs",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "inspect_ui",
      description: "Get accessibility tree of the frontmost app. Returns JSON array of interactive elements with role, label, and pixel coordinates. Use this before clicking to find the correct element.",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "click_element",
      description: "Click a UI element by its accessibility label. More reliable than left_click for named elements. Use inspect_ui first to discover available labels.",
      input_schema: {
        type: "object",
        properties: {
          label: { type: "string", description: "Visible label of the element to click (partial match OK)" }
        },
        required: ["label"]
      }
    },
    {
      name: "ask_user",
      description: "Pause and ask the user for input or clarification. Use this when you have tried the same step 2+ times without progress, or when you need credentials/information you do not have.",
      input_schema: {
        type: "object",
        properties: {
          question: { type: "string", description: "What you need from the user to continue" }
        },
        required: ["question"]
      }
    },
    {
      name: "drag",
      description: "Click and drag from one position to another.",
      input_schema: {
        type: "object",
        properties: {
          fromX: { type: "number" },
          fromY: { type: "number" },
          toX: { type: "number" },
          toY: { type: "number" }
        },
        required: ["fromX", "fromY", "toX", "toY"]
      }
    },
    {
      name: "wait",
      description: "Wait for a specified number of seconds. Use after actions that trigger animations or loading.",
      input_schema: {
        type: "object",
        properties: {
          seconds: { type: "number", description: "Seconds to wait (max 30)" }
        },
        required: ["seconds"]
      }
    },
    {
      name: "browser_run_js",
      description: "Execute JavaScript in the frontmost browser tab (Safari, Chrome, or Arc). Can query DOM, click elements, fill forms, read values.",
      input_schema: {
        type: "object",
        properties: {
          code: { type: "string", description: "JS expression to evaluate (return value is captured)" }
        },
        required: ["code"]
      }
    },
    {
      name: "browser_click_text",
      description: "Click a browser element by its visible text. Searches links, buttons, and clickable elements.",
      input_schema: {
        type: "object",
        properties: {
          text: { type: "string", description: "Visible text of the element to click" }
        },
        required: ["text"]
      }
    },
    {
      name: "get_running_apps",
      description: "List all visible running application names.",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "browser_fill_field",
      description: "Find an input field on the current web page by its label, placeholder, name, or id, and set its value. Use this for login forms, search boxes, and any web form input. More reliable than click+type for web forms.",
      input_schema: {
        type: "object",
        properties: {
          selector_hint: { type: "string", description: 'Label text, placeholder, field name, or aria-label (e.g. "Email", "Password", "username", "Search")' },
          value: { type: "string", description: "Value to fill in the field" }
        },
        required: ["selector_hint", "value"]
      }
    },
    {
      name: "ask_general_agent",
      description: "Ask the AI assistant for help — complex reasoning, knowledge lookup, planning advice, or analysis. Returns a text answer.",
      input_schema: {
        type: "object",
        properties: { question: { type: "string", description: "Your question or request for the general AI assistant" } },
        required: ["question"]
      }
    },
    {
      name: "get_shared_memory",
      description: "Read key-value notes shared between the desktop agent and general agent.",
      input_schema: { type: "object", properties: {} }
    },
    {
      name: "write_shared_memory",
      description: "Write a key-value note that the general agent can read.",
      input_schema: {
        type: "object",
        properties: {
          key: { type: "string" },
          value: { type: "string", description: "Up to 500 characters" }
        },
        required: ["key", "value"]
      }
    },
    {
      name: "delegate_to_browser_agent",
      description: "Hand off a web task to the Browser Agent, which uses a full Playwright browser for reliable web automation — complex forms, logins, dynamic JS pages, precise element targeting. Provide the URL to start from (defaults to the current frontmost browser URL if omitted). The Browser Agent runs and returns a result summary.",
      input_schema: {
        type: "object",
        properties: {
          task: { type: "string", description: "What to accomplish in the browser" },
          url: { type: "string", description: "URL to navigate to first. Omit to use the currently open browser URL." }
        },
        required: ["task"]
      }
    }
  ];
  const messages = [
    { role: "user", content: task }
  ];
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let finalResult = "";
  const memory = {
    targetUrl: "",
    currentUrl: "",
    loginState: "unknown",
    captchaDetected: false,
    lastStablePageDescription: "",
    filledFields: {},
    clickedElements: [],
    notes: []
  };
  const skipShot = /* @__PURE__ */ new Set([
    "screenshot",
    "complete",
    "append_memory",
    "mark_step_done",
    "get_clipboard",
    "get_frontmost_app",
    "get_browser_url",
    "browser_get_page_text",
    "list_open_browsers",
    "inspect_ui",
    "get_running_apps",
    "browser_run_js",
    "browser_click_text",
    "browser_fill_field",
    "wait",
    "ask_user",
    "ask_general_agent",
    "get_shared_memory",
    "write_shared_memory",
    "delegate_to_browser_agent"
  ]);
  try {
    const initShot = await takeDesktopScreenshot();
    send("agent:step", { runId, type: "screenshot", data: initShot });
    let frontmostApp = "";
    let runningApps = "";
    try {
      frontmostApp = await runAppleScript(
        'tell application "System Events" to get name of first application process whose frontmost is true'
      );
    } catch {
    }
    try {
      const { stdout } = await execAsync(
        `osascript -e 'tell application "System Events" to get name of every process whose background only is false'`,
        { timeout: 8e3 }
      );
      runningApps = stdout.trim();
    } catch {
    }
    const plan = await generateDesktopPlan(client, task, initShot, controller.signal, frontmostApp, runningApps);
    send("agent:planUpdate", { runId, plan: { ...plan } });
    const MAX_ATTEMPTS_PER_STEP = 10;
    for (let stepIdx = 0; stepIdx < plan.steps.length; stepIdx++) {
      if (activeController?.signal.aborted) break;
      plan.steps[stepIdx].status = "active";
      plan.currentStepIndex = stepIdx;
      send("agent:planUpdate", { runId, plan: { ...plan } });
      let stepComplete = false;
      const attemptSummaries = [];
      for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_STEP && !stepComplete; attempt++) {
        if (activeController?.signal.aborted) break;
        const screenshot = await takeDesktopScreenshot();
        let retryContext;
        if (attempt > 0 && attemptSummaries.length > 0) {
          retryContext = `Previous attempt (attempt ${attempt}) tried:
${attemptSummaries.join("\n")}
If the same approach failed, try a DIFFERENT approach (e.g. inspect_ui first, or ask_user).`;
        }
        const system = buildStepPrompt(baseSystem, plan, stepIdx, memory, attempt, retryContext);
        const currentMessages = [
          ...messages,
          {
            role: "user",
            content: [
              {
                type: "image",
                source: { type: "base64", media_type: "image/png", data: screenshot }
              },
              {
                type: "text",
                text: attempt === 0 ? `Current desktop. Execute step ${stepIdx + 1} of ${plan.totalSteps}: "${plan.steps[stepIdx].description}"` : `Desktop state after last action (attempt ${attempt + 1}). Continue step ${stepIdx + 1}: "${plan.steps[stepIdx].description}"`
              }
            ]
          }
        ];
        const response = await client.messages.create(
          { model: "claude-sonnet-4-6", max_tokens: 4096, system, tools, messages: currentMessages },
          { signal: controller.signal }
        );
        totalInputTokens += response.usage.input_tokens;
        totalOutputTokens += response.usage.output_tokens;
        for (const block of response.content) {
          if (block.type === "text" && block.text) {
            send("agent:step", { runId, type: "thinking", data: block.text });
          }
        }
        const toolUses = response.content.filter((b) => b.type === "tool_use");
        if (toolUses.length === 0 || response.stop_reason === "end_turn") break;
        const toolResults = [];
        for (const toolUse of toolUses) {
          const input = toolUse.input;
          let result = "ok";
          send("agent:step", { runId, type: toolUse.name, data: input });
          try {
            if (toolUse.name === "screenshot") {
              const shot = await takeDesktopScreenshot();
              send("agent:step", { runId, type: "screenshot", data: shot });
              result = "Screenshot taken";
            } else if (toolUse.name === "activate_app") {
              await runAppleScript(`tell application "${input.name}" to activate`);
              await new Promise((r) => setTimeout(r, 400));
              result = `Activated ${input.name}`;
            } else if (toolUse.name === "get_frontmost_app") {
              result = await runAppleScript(
                'tell application "System Events" to get name of first application process whose frontmost is true'
              );
            } else if (toolUse.name === "left_click") {
              await runAppleScript(`tell application "System Events" to click at {${input.x}, ${input.y}}`);
              await new Promise((r) => setTimeout(r, 300));
              result = `Clicked (${input.x}, ${input.y})`;
            } else if (toolUse.name === "right_click") {
              await runAppleScript(`tell application "System Events" to right click at {${input.x}, ${input.y}}`);
              await new Promise((r) => setTimeout(r, 300));
              result = `Right-clicked (${input.x}, ${input.y})`;
            } else if (toolUse.name === "double_click") {
              await runAppleScript(`tell application "System Events" to double click at {${input.x}, ${input.y}}`);
              await new Promise((r) => setTimeout(r, 300));
              result = `Double-clicked (${input.x}, ${input.y})`;
            } else if (toolUse.name === "type") {
              const lines = String(input.text).split("\n");
              for (let i = 0; i < lines.length; i++) {
                const safe = lines[i].replace(/\\/g, "\\\\").replace(/"/g, '\\"');
                if (safe) await runAppleScript(`tell application "System Events" to keystroke "${safe}"`);
                if (i < lines.length - 1) await runAppleScript(`tell application "System Events" to key code 36`);
              }
              result = `Typed: ${input.text}`;
            } else if (toolUse.name === "key") {
              const combo = String(input.combo).toLowerCase();
              const parts = combo.split("+").map((p) => p.trim());
              const key = parts[parts.length - 1];
              const modifiers = parts.slice(0, -1);
              const modMap = {
                command: "command down",
                cmd: "command down",
                shift: "shift down",
                option: "option down",
                alt: "option down",
                control: "control down",
                ctrl: "control down"
              };
              const keyCodeMap = {
                return: 36,
                enter: 36,
                tab: 48,
                escape: 53,
                space: 49,
                delete: 51,
                backspace: 51,
                up: 126,
                down: 125,
                left: 123,
                right: 124,
                f1: 122,
                f2: 120,
                f3: 99,
                f4: 118,
                f5: 96,
                f6: 97,
                f7: 98,
                f8: 100,
                f9: 101,
                f10: 109,
                f11: 103,
                f12: 111
              };
              const mods = modifiers.map((m) => modMap[m] ?? `${m} down`).join(", ");
              if (key in keyCodeMap) {
                const code = keyCodeMap[key];
                const usingClause = mods ? ` using {${mods}}` : "";
                await runAppleScript(`tell application "System Events" to key code ${code}${usingClause}`);
              } else {
                const usingClause = mods ? ` using {${mods}}` : "";
                await runAppleScript(`tell application "System Events" to keystroke "${key}"${usingClause}`);
              }
              result = `Pressed: ${combo}`;
            } else if (toolUse.name === "scroll") {
              await runAppleScript(`tell application "System Events" to set the mouse location to {${input.x}, ${input.y}}`);
              await new Promise((r) => setTimeout(r, 100));
              const scrollKeyCode = input.direction === "down" ? 121 : 116;
              await runAppleScript(`tell application "System Events" to key code ${scrollKeyCode}`);
              result = `Scrolled ${input.direction}`;
            } else if (toolUse.name === "open_app") {
              const { stderr } = await execAsync(`open -a "${input.name}"`, { timeout: 5e3 });
              await new Promise((r) => setTimeout(r, 2e3));
              await runAppleScript(`tell application "${input.name}" to activate`).catch(() => {
              });
              await new Promise((r) => setTimeout(r, 500));
              result = stderr ? `Warning: ${stderr}` : `Opened and activated ${input.name}`;
            } else if (toolUse.name === "run_command") {
              const { stdout, stderr } = await execAsync(String(input.command), { timeout: 15e3 });
              result = stdout || stderr || "Command executed";
            } else if (toolUse.name === "get_clipboard") {
              const { stdout } = await execAsync("pbpaste", { timeout: 3e3 });
              result = stdout || "(empty clipboard)";
            } else if (toolUse.name === "set_clipboard") {
              const tmpPath = "/tmp/wa-clipboard-in.txt";
              await promises.writeFile(tmpPath, String(input.text));
              await execAsync(`pbcopy < ${tmpPath}`, { timeout: 3e3 });
              promises.unlink(tmpPath).catch(() => {
              });
              result = "Clipboard set";
            } else if (toolUse.name === "mark_step_done") {
              plan.steps[stepIdx].status = "done";
              stepComplete = true;
              send("agent:planUpdate", { runId, plan: { ...plan } });
              send("agent:step", {
                runId,
                type: "mark_step_done",
                data: { step: stepIdx + 1, verified_by: input.verified_by }
              });
              result = `Step ${stepIdx + 1} done: ${input.verified_by}`;
            } else if (toolUse.name === "append_memory") {
              memory.notes = [...memory.notes.slice(-9), String(input.note)];
              send("agent:step", { runId, type: "memory_update", data: { ...memory } });
              result = "Memory updated";
            } else if (toolUse.name === "get_browser_url") {
              const browsers = ["Safari", "Google Chrome", "Arc", "Firefox", "Brave Browser"];
              let url = "";
              for (const b of browsers) {
                try {
                  if (b === "Safari") {
                    url = await runAppleScript(`tell application "Safari" to get URL of current tab of front window`);
                  } else {
                    url = await runAppleScript(`tell application "${b}" to get URL of active tab of front window`);
                  }
                  if (url) {
                    result = url;
                    break;
                  }
                } catch {
                }
              }
              if (!url) result = "No open browser window found";
            } else if (toolUse.name === "browser_navigate") {
              const url = String(input.url);
              const safeUrl = url.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
              const browsers = ["Safari", "Google Chrome", "Arc", "Firefox", "Brave Browser"];
              let navigated = false;
              for (const b of browsers) {
                try {
                  let script = "";
                  if (b === "Safari") {
                    script = `tell application "Safari" to set URL of current tab of front window to "${safeUrl}"`;
                  } else {
                    script = `tell application "${b}" to set URL of active tab of front window to "${safeUrl}"`;
                  }
                  await runAppleScript(script);
                  await new Promise((r) => setTimeout(r, 1500));
                  navigated = true;
                  result = `Navigated to ${url} in ${b}`;
                  break;
                } catch {
                }
              }
              if (!navigated) {
                for (const autoApp of ["Google Chrome", "Safari"]) {
                  try {
                    await execAsync(`open -a "${autoApp}"`, { timeout: 5e3 });
                    await new Promise((r) => setTimeout(r, 2500));
                    const script = autoApp === "Safari" ? `tell application "Safari" to set URL of current tab of front window to "${url}"` : `tell application "${autoApp}" to set URL of active tab of front window to "${url}"`;
                    await runAppleScript(script);
                    await new Promise((r) => setTimeout(r, 1500));
                    navigated = true;
                    result = `Opened ${autoApp} and navigated to ${url}`;
                    break;
                  } catch {
                  }
                }
                if (!navigated) result = "Could not open any browser. Please open Chrome or Safari manually.";
              }
            } else if (toolUse.name === "browser_get_page_text") {
              const jsExpr = "document.body ? document.body.innerText.substring(0, 4000) : document.documentElement.innerText.substring(0, 4000)";
              const browsers = ["Safari", "Google Chrome", "Arc"];
              let text = "";
              for (const b of browsers) {
                try {
                  if (b === "Safari") {
                    text = await runAppleScript(`tell application "Safari" to do JavaScript "${jsExpr.replace(/"/g, '\\"')}" in current tab of front window`);
                  } else {
                    text = await runAppleScript(`tell application "${b}" to execute active tab of front window javascript "${jsExpr.replace(/"/g, '\\"')}"`);
                  }
                  if (text) {
                    result = text;
                    break;
                  }
                } catch {
                }
              }
              if (!text) result = "Could not get page text — no supported browser open or JavaScript blocked";
            } else if (toolUse.name === "list_open_browsers") {
              const browsers = ["Safari", "Google Chrome", "Arc", "Firefox", "Brave Browser"];
              const found = [];
              for (const b of browsers) {
                try {
                  const running = await runAppleScript(`tell application "System Events" to (name of processes) contains "${b}"`);
                  if (running === "true") {
                    try {
                      let url = "";
                      if (b === "Safari") {
                        url = await runAppleScript(`tell application "Safari" to get URL of current tab of front window`);
                      } else {
                        url = await runAppleScript(`tell application "${b}" to get URL of active tab of front window`);
                      }
                      found.push(`${b}: ${url}`);
                    } catch {
                      found.push(`${b}: (running, URL unavailable)`);
                    }
                  }
                } catch {
                }
              }
              result = found.length ? found.join("\n") : "No browsers currently open";
            } else if (toolUse.name === "inspect_ui") {
              result = await inspectUI();
            } else if (toolUse.name === "click_element") {
              const label = input.label;
              const uiJson = await inspectUI();
              const ui = JSON.parse(uiJson);
              const el = ui.elements.find((e) => e.label.toLowerCase().includes(label.toLowerCase()));
              if (!el) {
                const available = ui.elements.slice(0, 20).map((e) => `${e.role}:"${e.label}"`).join(", ");
                result = `Element with label "${label}" not found. Available elements: ${available}`;
              } else {
                const cx = Math.round(el.x + el.w / 2);
                const cy = Math.round(el.y + el.h / 2);
                await execAsync(
                  `swift -e 'import CoreGraphics; let e=CGEvent(mouseEventSource:nil,mouseType:.leftMouseDown,mouseCursorPosition:CGPoint(x:${cx},y:${cy}),mouseButton:.left)!; e.post(tap:.cghidEventTap); let u=CGEvent(mouseEventSource:nil,mouseType:.leftMouseUp,mouseCursorPosition:CGPoint(x:${cx},y:${cy}),mouseButton:.left)!; u.post(tap:.cghidEventTap)'`,
                  { timeout: 8e3 }
                );
                result = `Clicked element "${el.label}" (${el.role}) at (${cx}, ${cy})`;
              }
            } else if (toolUse.name === "ask_user") {
              result = await waitForUserInput(event, runId, input.question, controller.signal);
            } else if (toolUse.name === "drag") {
              const fx = input.fromX, fy = input.fromY;
              const tx = input.toX, ty = input.toY;
              await execAsync(
                `swift -e 'import CoreGraphics; let d=CGEvent(mouseEventSource:nil,mouseType:.leftMouseDown,mouseCursorPosition:CGPoint(x:${fx},y:${fy}),mouseButton:.left)!; d.post(tap:.cghidEventTap); Thread.sleep(forTimeInterval:0.15); let g=CGEvent(mouseEventSource:nil,mouseType:.leftMouseDragged,mouseCursorPosition:CGPoint(x:${tx},y:${ty}),mouseButton:.left)!; g.post(tap:.cghidEventTap); Thread.sleep(forTimeInterval:0.15); let u=CGEvent(mouseEventSource:nil,mouseType:.leftMouseUp,mouseCursorPosition:CGPoint(x:${tx},y:${ty}),mouseButton:.left)!; u.post(tap:.cghidEventTap)'`,
                { timeout: 8e3 }
              );
              result = `Dragged from (${fx}, ${fy}) to (${tx}, ${ty})`;
            } else if (toolUse.name === "wait") {
              const secs = Math.min(input.seconds || 1, 30);
              await new Promise((r) => setTimeout(r, secs * 1e3));
              result = `Waited ${secs} seconds`;
            } else if (toolUse.name === "browser_run_js") {
              result = await runBrowserJS(input.code);
            } else if (toolUse.name === "browser_click_text") {
              const text = input.text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
              const jsCode = `(function(){var t="${text}";var el=Array.from(document.querySelectorAll('a,button,[role=button],[role=link],[type=submit],[type=button]')).find(function(e){return e.innerText&&e.innerText.trim().toLowerCase().includes(t.toLowerCase());});if(el){el.click();return 'clicked: '+el.tagName+' - '+el.innerText.trim().slice(0,50);}return 'not found: '+t;})()`;
              result = await runBrowserJS(jsCode);
            } else if (toolUse.name === "browser_fill_field") {
              const hint = input.selector_hint.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
              const val = input.value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
              const jsCode = `(function(){var h="${hint}".toLowerCase(),v="${val}";var inputs=Array.from(document.querySelectorAll('input:not([type=hidden]),textarea,select'));var el=inputs.find(function(i){return(i.placeholder||'').toLowerCase().includes(h)||(i.name||'').toLowerCase().includes(h)||(i.id||'').toLowerCase().includes(h)||(i.getAttribute('aria-label')||'').toLowerCase().includes(h)||(i.getAttribute('aria-labelledby')&&(document.getElementById(i.getAttribute('aria-labelledby'))||{}).textContent||'').toLowerCase().includes(h);});if(!el){var lbls=Array.from(document.querySelectorAll('label'));var lbl=lbls.find(function(l){return l.textContent.toLowerCase().includes(h);});if(lbl){el=lbl.control||document.getElementById(lbl.htmlFor)||lbl.querySelector('input,textarea,select');}}if(!el)return 'field not found: '+h;el.focus();var nativeInputValueSetter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value')||Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value');if(nativeInputValueSetter)nativeInputValueSetter.set.call(el,v);else el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return 'filled '+(el.name||el.id||el.placeholder||el.type)+' with value';})()`;
              result = await runBrowserJS(jsCode);
            } else if (toolUse.name === "get_running_apps") {
              const { stdout } = await execAsync(
                `osascript -e 'tell application "System Events" to get name of every process whose background only is false'`,
                { timeout: 8e3 }
              );
              result = stdout.trim();
            } else if (toolUse.name === "ask_general_agent") {
              result = await askGeneralAgent(input.question, controller.signal);
            } else if (toolUse.name === "get_shared_memory") {
              result = JSON.stringify(getSharedMemory());
            } else if (toolUse.name === "write_shared_memory") {
              setSharedMemory(input.key, input.value);
              result = `Saved "${input.key}" to shared memory`;
            } else if (toolUse.name === "delegate_to_browser_agent") {
              const browserTask = input.task;
              let startUrl = input.url;
              if (!startUrl) {
                const browsers = ["Safari", "Google Chrome", "Arc", "Firefox", "Brave Browser"];
                for (const b of browsers) {
                  try {
                    let url = "";
                    if (b === "Safari") {
                      url = await runAppleScript(`tell application "Safari" to get URL of current tab of front window`);
                    } else {
                      url = await runAppleScript(`tell application "${b}" to get URL of active tab of front window`);
                    }
                    if (url) {
                      startUrl = url;
                      break;
                    }
                  } catch {
                  }
                }
              }
              result = await runBrowserSubtask(event, runId, browserTask, controller.signal, startUrl);
            } else if (toolUse.name === "complete") {
              finalResult = String(input.result);
              send("agent:step", { runId, type: "complete", data: finalResult });
              const finalShot = await takeDesktopScreenshot();
              send("agent:step", { runId, type: "screenshot", data: finalShot });
              const latency = Date.now() - startTime;
              if (!parentRunId) {
                dbRun(
                  "UPDATE agent_runs SET output=?,status=?,tokens_input=?,tokens_output=?,latency_ms=? WHERE id=?",
                  [finalResult, "completed", totalInputTokens, totalOutputTokens, latency, runId]
                );
                send("agent:taskComplete", { runId, tokensIn: totalInputTokens, tokensOut: totalOutputTokens, latency });
              }
              distillLesson(
                client,
                `Desktop task SUCCEEDED: "${task}". Result: "${finalResult}". Distill a brief reusable lesson about the approach or sequence that worked.`,
                new AbortController().signal
              ).then((l) => {
                if (l) persistLesson(l);
              }).catch(() => {
              });
              return;
            }
          } catch (toolErr) {
            result = `Error: ${toolErr instanceof Error ? toolErr.message : String(toolErr)}`;
          }
          if (!skipShot.has(toolUse.name)) {
            const shot = await takeDesktopScreenshot();
            send("agent:step", { runId, type: "screenshot", data: shot });
          }
          toolResults.push({ type: "tool_result", tool_use_id: toolUse.id, content: result });
        }
        const stepSummary = toolUses.map((tu) => {
          const tr = toolResults.find((r) => r.tool_use_id === tu.id);
          const res = tr ? typeof tr.content === "string" ? tr.content.slice(0, 120) : "" : "";
          return `  ${tu.name}(${JSON.stringify(tu.input).slice(0, 80)}) → ${res}`;
        }).join("\n");
        if (stepSummary) attemptSummaries.push(stepSummary);
        messages.push({ role: "assistant", content: response.content });
        messages.push({ role: "user", content: toolResults });
        if (messages.length > 21) messages.splice(1, 2);
      }
      if (!stepComplete && !activeController?.signal.aborted) {
        plan.steps[stepIdx].status = "failed";
        send("agent:planUpdate", { runId, plan: { ...plan } });
      }
    }
    if (!activeController?.signal.aborted) {
      const finalShot = await takeDesktopScreenshot();
      const summary = finalResult || "All plan steps executed";
      send("agent:step", { runId, type: "complete", data: summary });
      send("agent:step", { runId, type: "screenshot", data: finalShot });
      const latency = Date.now() - startTime;
      if (!parentRunId) {
        dbRun(
          "UPDATE agent_runs SET output=?,status=?,tokens_input=?,tokens_output=?,latency_ms=? WHERE id=?",
          [summary, "completed", totalInputTokens, totalOutputTokens, latency, runId]
        );
        send("agent:taskComplete", { runId, tokensIn: totalInputTokens, tokensOut: totalOutputTokens, latency });
      }
      try {
        const lesson = await distillLesson(
          client,
          `Desktop task SUCCEEDED: "${task}". Result: "${summary}". Distill a brief reusable lesson about the approach or sequence that worked.`,
          new AbortController().signal
        );
        if (lesson) persistLesson(lesson);
      } catch {
      }
    }
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    const errorMsg = isAbort ? "Task cancelled." : err instanceof Error ? err.message : "Unknown error";
    const latency = Date.now() - startTime;
    {
      dbRun(
        "UPDATE agent_runs SET output=?,status=?,latency_ms=?,error=? WHERE id=?",
        [finalResult, isAbort ? "cancelled" : "error", latency, errorMsg, runId]
      );
      if (isAbort) {
        send("agent:taskComplete", { runId, tokensIn: totalInputTokens, tokensOut: totalOutputTokens, latency });
      } else {
        send("agent:taskError", { runId, error: errorMsg });
        distillLesson(
          client,
          `Desktop task failed: "${task}". Error: "${errorMsg}". What should future runs remember to avoid this?`,
          new AbortController().signal
        ).then((l) => {
          if (l) persistLesson(l);
        }).catch(() => {
        });
      }
    }
  } finally {
    if (activeController === controller) activeController = null;
  }
}
const desktop_service = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.defineProperty({
  __proto__: null,
  cancelDesktopTask,
  probeScreenPermission,
  resolveDesktopUserInput,
  runDesktopTask
}, Symbol.toStringTag, { value: "Module" }));
function now() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
function uuid() {
  return crypto.randomUUID();
}
async function setupIPC() {
  await getDatabase();
  dbRun("UPDATE agent_runs SET status='cancelled' WHERE status='running'");
  electron.ipcMain.handle("browser:setBounds", (_, bounds) => setBrowserBounds());
  electron.ipcMain.handle("browser:show", () => showBrowser());
  electron.ipcMain.handle("browser:hide", () => hideBrowser());
  electron.ipcMain.handle("browser:navigate", (_, url) => browserNavigate());
  electron.ipcMain.handle("browser:goBack", () => browserGoBack());
  electron.ipcMain.handle("browser:goForward", () => browserGoForward());
  electron.ipcMain.handle("browser:runTask", async (event, agentId, agentName, systemPrompt, task, browserType, timeoutMinutes) => {
    const runId = uuid();
    runBrowserTask(event, agentId, agentName, systemPrompt, task, runId, browserType, timeoutMinutes).catch(console.error);
    return runId;
  });
  electron.ipcMain.handle("browser:cancelTask", () => cancelBrowserTask());
  electron.ipcMain.handle("browser:resumeTask", () => resumeBrowserTask());
  electron.ipcMain.handle("browser:pauseTask", () => pauseBrowserTask());
  electron.ipcMain.handle("browser:sendUserMessage", (_event, msg) => sendUserMessage(msg));
  electron.ipcMain.handle(
    "browser:clarifyTask",
    async (_event, task, systemPrompt) => clarifyBrowserTask(task, systemPrompt)
  );
  electron.ipcMain.handle("desktop:runTask", async (event, agentId, agentName, systemPrompt, task) => {
    const runId = uuid();
    runDesktopTask(event, agentId, agentName, systemPrompt, task, runId).catch(console.error);
    return runId;
  });
  electron.ipcMain.handle("desktop:cancelTask", () => cancelDesktopTask());
  electron.ipcMain.handle("desktop:provideInput", (_, input) => resolveDesktopUserInput(input));
  electron.ipcMain.handle("desktop:probePermission", () => probeScreenPermission());
  electron.ipcMain.handle(
    "desktop:openScreenSettings",
    () => electron.shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")
  );
  electron.ipcMain.handle("agent:getConfigs", () => {
    return dbAll("SELECT * FROM agent_configs ORDER BY created_at DESC");
  });
  electron.ipcMain.handle("agent:createConfig", (_, config) => {
    const id = uuid();
    const ts = now();
    dbRun(
      "INSERT INTO agent_configs (id, name, type, capabilities, system_prompt, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
      [id, config.name, config.type, config.capabilities ?? "[]", config.system_prompt ?? "", ts, ts]
    );
    return id;
  });
  electron.ipcMain.handle("agent:updateConfig", (_, id, updates) => {
    const sets = [];
    const vals = [];
    if (updates.name !== void 0) {
      sets.push("name = ?");
      vals.push(updates.name);
    }
    if (updates.type !== void 0) {
      sets.push("type = ?");
      vals.push(updates.type);
    }
    if (updates.capabilities !== void 0) {
      sets.push("capabilities = ?");
      vals.push(updates.capabilities);
    }
    if (updates.system_prompt !== void 0) {
      sets.push("system_prompt = ?");
      vals.push(updates.system_prompt);
    }
    sets.push("updated_at = ?");
    vals.push(now());
    vals.push(id);
    if (sets.length > 1) dbRun(`UPDATE agent_configs SET ${sets.join(", ")} WHERE id = ?`, vals);
  });
  electron.ipcMain.handle("agent:deleteConfig", (_, id) => {
    dbRun("DELETE FROM agent_configs WHERE id = ?", [id]);
  });
  electron.ipcMain.handle("teams:getAll", () => {
    return dbAll("SELECT * FROM teams ORDER BY name ASC");
  });
  electron.ipcMain.handle("teams:create", (_, name, description) => {
    const id = uuid();
    const ts = now();
    dbRun(
      "INSERT INTO teams (id, name, description, created_at, updated_at) VALUES (?,?,?,?,?)",
      [id, name, description ?? "", ts, ts]
    );
    return id;
  });
  electron.ipcMain.handle("teams:update", (_, id, updates) => {
    const sets = [];
    const vals = [];
    if (updates.name !== void 0) {
      sets.push("name = ?");
      vals.push(updates.name);
    }
    if (updates.description !== void 0) {
      sets.push("description = ?");
      vals.push(updates.description);
    }
    sets.push("updated_at = ?");
    vals.push(now());
    vals.push(id);
    if (sets.length > 1) dbRun(`UPDATE teams SET ${sets.join(", ")} WHERE id = ?`, vals);
  });
  electron.ipcMain.handle("teams:delete", (_, id) => {
    dbRun("DELETE FROM team_members WHERE team_id = ?", [id]);
    dbRun("DELETE FROM teams WHERE id = ?", [id]);
  });
  electron.ipcMain.handle("teams:getMembers", (_, teamId) => {
    return dbAll("SELECT * FROM team_members WHERE team_id = ? ORDER BY name ASC", [teamId]);
  });
  electron.ipcMain.handle("teams:addMember", (_, teamId, member) => {
    const id = uuid();
    dbRun(
      "INSERT INTO team_members (id, team_id, name, role, email, status, created_at) VALUES (?,?,?,?,?,?,?)",
      [id, teamId, member.name, member.role, member.email ?? "", member.status ?? "active", now()]
    );
    return id;
  });
  electron.ipcMain.handle("teams:removeMember", (_, id) => {
    dbRun("DELETE FROM team_members WHERE id = ?", [id]);
  });
  electron.ipcMain.handle("people:getAll", () => {
    return dbAll("SELECT * FROM contacts ORDER BY name ASC");
  });
  electron.ipcMain.handle("people:create", (_, contact) => {
    const id = uuid();
    const ts = now();
    dbRun(
      "INSERT INTO contacts (id, name, email, phone, role, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
      [id, contact.name, contact.email ?? "", contact.phone ?? "", contact.role ?? "", contact.notes ?? "", ts, ts]
    );
    return id;
  });
  electron.ipcMain.handle("people:update", (_, id, updates) => {
    const fields = ["name", "email", "phone", "role", "notes"];
    const sets = [];
    const vals = [];
    fields.forEach((f) => {
      if (updates[f] !== void 0) {
        sets.push(`${f} = ?`);
        vals.push(updates[f]);
      }
    });
    sets.push("updated_at = ?");
    vals.push(now());
    vals.push(id);
    if (sets.length > 1) dbRun(`UPDATE contacts SET ${sets.join(", ")} WHERE id = ?`, vals);
  });
  electron.ipcMain.handle("people:delete", (_, id) => {
    dbRun("DELETE FROM contacts WHERE id = ?", [id]);
  });
  electron.ipcMain.handle("courses:getAll", () => {
    return dbAll("SELECT * FROM courses ORDER BY created_at DESC");
  });
  electron.ipcMain.handle("courses:create", (_, course) => {
    const id = uuid();
    const ts = now();
    dbRun(
      "INSERT INTO courses (id, title, description, category, difficulty, status, progress, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
      [id, course.title, course.description ?? "", course.category ?? "", course.difficulty ?? "beginner", "not_started", 0, ts, ts]
    );
    return id;
  });
  electron.ipcMain.handle("courses:update", (_, id, updates) => {
    const fields = ["title", "description", "category", "difficulty", "status", "progress"];
    const sets = [];
    const vals = [];
    fields.forEach((f) => {
      if (updates[f] !== void 0) {
        sets.push(`${f} = ?`);
        vals.push(updates[f]);
      }
    });
    sets.push("updated_at = ?");
    vals.push(now());
    vals.push(id);
    if (sets.length > 1) dbRun(`UPDATE courses SET ${sets.join(", ")} WHERE id = ?`, vals);
  });
  electron.ipcMain.handle("courses:delete", (_, id) => {
    dbRun("DELETE FROM courses WHERE id = ?", [id]);
  });
  electron.ipcMain.handle("projects:getAll", () => {
    return dbAll("SELECT * FROM projects ORDER BY created_at DESC");
  });
  electron.ipcMain.handle("projects:create", (_, name, description) => {
    const id = uuid();
    const ts = now();
    dbRun(
      "INSERT INTO projects (id, name, description, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
      [id, name, description ?? "", "active", ts, ts]
    );
    return id;
  });
  electron.ipcMain.handle("projects:update", (_, id, updates) => {
    const fields = ["name", "description", "status", "team_id"];
    const sets = [];
    const vals = [];
    fields.forEach((f) => {
      if (updates[f] !== void 0) {
        sets.push(`${f} = ?`);
        vals.push(updates[f]);
      }
    });
    sets.push("updated_at = ?");
    vals.push(now());
    vals.push(id);
    if (sets.length > 1) dbRun(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`, vals);
  });
  electron.ipcMain.handle("projects:delete", (_, id) => {
    dbRun("DELETE FROM projects WHERE id = ?", [id]);
  });
  electron.ipcMain.handle("todo:getAll", () => {
    return dbAll("SELECT * FROM todo_tasks ORDER BY completed ASC, created_at DESC");
  });
  electron.ipcMain.handle("todo:create", (_, task) => {
    const id = uuid();
    const ts = now();
    dbRun(
      "INSERT INTO todo_tasks (id, title, description, completed, priority, due_date, project_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
      [id, task.title, task.description ?? "", 0, task.priority ?? "medium", task.due_date ?? "", task.project_id ?? "", ts, ts]
    );
    return id;
  });
  electron.ipcMain.handle("todo:update", (_, id, updates) => {
    const fields = ["title", "description", "completed", "priority", "due_date", "project_id"];
    const sets = [];
    const vals = [];
    fields.forEach((f) => {
      if (updates[f] !== void 0) {
        sets.push(`${f} = ?`);
        vals.push(updates[f]);
      }
    });
    sets.push("updated_at = ?");
    vals.push(now());
    vals.push(id);
    if (sets.length > 1) dbRun(`UPDATE todo_tasks SET ${sets.join(", ")} WHERE id = ?`, vals);
  });
  electron.ipcMain.handle("todo:delete", (_, id) => {
    dbRun("DELETE FROM todo_tasks WHERE id = ?", [id]);
  });
  electron.ipcMain.handle("todo:toggle", (_, id) => {
    const row = dbAll("SELECT completed FROM todo_tasks WHERE id = ?", [id])[0];
    if (row) {
      const next = row.completed ? 0 : 1;
      dbRun("UPDATE todo_tasks SET completed = ?, updated_at = ? WHERE id = ?", [next, now(), id]);
    }
  });
  electron.ipcMain.handle("agent:run", async (event, agentId, agentName, systemPrompt, capabilities, input) => {
    const runId = uuid();
    runAgentStream(event, agentId, agentName, systemPrompt, capabilities, input, runId).catch(console.error);
    return runId;
  });
  electron.ipcMain.handle("agent:cancelRun", () => {
    cancelCurrentRun();
  });
  electron.ipcMain.handle("agent:chatStream", async (event, systemPrompt, messages, runId) => {
    runChatStream(event, systemPrompt, messages, runId).catch(console.error);
  });
  electron.ipcMain.handle("agent:cancelChat", () => {
    cancelChatStream();
  });
  electron.ipcMain.handle("agent:getRecentRuns", () => dbAll("SELECT * FROM agent_runs ORDER BY created_at DESC LIMIT 20"));
  electron.ipcMain.handle("agent:getRuns", (_, agentId) => dbAll("SELECT * FROM agent_runs WHERE agent_id = ? ORDER BY created_at DESC LIMIT 50", [agentId]));
  electron.ipcMain.handle("agent:deleteRun", (_, id) => {
    dbRun("DELETE FROM agent_runs WHERE id = ?", [id]);
  });
  electron.ipcMain.handle("agent:clearAllRuns", () => {
    dbRun("DELETE FROM agent_runs");
  });
  electron.ipcMain.handle("agent:togglePin", (_, runId, pinned) => {
    dbRun("UPDATE agent_runs SET pinned=? WHERE id=?", [pinned ? 0 : 1, runId]);
  });
  electron.ipcMain.handle("agent:exportRun", async (_, runId, format) => {
    const run = dbAll("SELECT * FROM agent_runs WHERE id=?", [runId])[0];
    if (!run) return null;
    const tokensTotal = Number(run.tokens_input ?? 0) + Number(run.tokens_output ?? 0);
    const content = format === "json" ? JSON.stringify(run, null, 2) : `# Agent Run — ${run.created_at}

**Task**: ${run.input}

**Output**:
${run.output}

**Status**: ${run.status}
**Tokens**: ${tokensTotal}
**Latency**: ${run.latency_ms}ms`;
    const { filePath } = await electron.dialog.showSaveDialog({
      defaultPath: `agent-run-${String(runId).slice(0, 8)}.${format === "json" ? "json" : "md"}`,
      filters: format === "json" ? [{ name: "JSON", extensions: ["json"] }] : [{ name: "Markdown", extensions: ["md"] }]
    });
    if (filePath) fs__namespace.writeFileSync(filePath, content, "utf8");
    return filePath ?? null;
  });
  electron.ipcMain.handle("schedule:getAll", () => {
    return dbAll("SELECT * FROM scheduled_runs ORDER BY created_at DESC");
  });
  electron.ipcMain.handle("schedule:create", (_, s) => {
    const id = uuid();
    const ts = now();
    dbRun(
      "INSERT INTO scheduled_runs (id, agent_id, task, cron_expr, enabled, last_run, next_run, created_at) VALUES (?,?,?,?,?,?,?,?)",
      [id, s.agent_id, s.task, s.cron_expr ?? "daily", s.enabled ?? 1, null, null, ts]
    );
    return id;
  });
  electron.ipcMain.handle("schedule:delete", (_, id) => {
    dbRun("DELETE FROM scheduled_runs WHERE id=?", [id]);
  });
  electron.ipcMain.handle("browser:setBreakpoints", (_, _runId, breakpoints) => {
    setBrowserBreakpoints(breakpoints);
  });
  electron.ipcMain.handle("credentials:getAll", () => {
    return dbAll("SELECT * FROM site_credentials ORDER BY site_name ASC");
  });
  electron.ipcMain.handle("credentials:create", (_, cred) => {
    const id = uuid();
    const ts = now();
    dbRun(
      "INSERT INTO site_credentials (id, site_name, site_url, username, password, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
      [id, cred.site_name, cred.site_url ?? "", cred.username ?? "", cred.password ?? "", cred.notes ?? "", ts, ts]
    );
    return id;
  });
  electron.ipcMain.handle("credentials:update", (_, id, updates) => {
    const fields = ["site_name", "site_url", "username", "password", "notes"];
    const sets = [];
    const vals = [];
    fields.forEach((f) => {
      if (updates[f] !== void 0) {
        sets.push(`${f} = ?`);
        vals.push(updates[f]);
      }
    });
    sets.push("updated_at = ?");
    vals.push(now());
    vals.push(id);
    if (sets.length > 1) dbRun(`UPDATE site_credentials SET ${sets.join(", ")} WHERE id = ?`, vals);
  });
  electron.ipcMain.handle("credentials:delete", (_, id) => {
    dbRun("DELETE FROM site_credentials WHERE id = ?", [id]);
  });
  electron.ipcMain.handle("calendar:getAll", () => {
    return dbAll("SELECT * FROM calendar_events ORDER BY date ASC, time ASC");
  });
  electron.ipcMain.handle("calendar:create", (_, event) => {
    const id = uuid();
    const ts = now();
    dbRun(
      "INSERT INTO calendar_events (id, type, title, date, end_date, time, location, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [id, event.type ?? "appointment", event.title, event.date ?? "", event.end_date ?? "", event.time ?? "", event.location ?? "", event.notes ?? "", ts, ts]
    );
    return id;
  });
  electron.ipcMain.handle("calendar:update", (_, id, updates) => {
    const fields = ["type", "title", "date", "end_date", "time", "location", "notes"];
    const sets = [];
    const vals = [];
    fields.forEach((f) => {
      if (updates[f] !== void 0) {
        sets.push(`${f} = ?`);
        vals.push(updates[f]);
      }
    });
    sets.push("updated_at = ?");
    vals.push(now());
    vals.push(id);
    if (sets.length > 1) dbRun(`UPDATE calendar_events SET ${sets.join(", ")} WHERE id = ?`, vals);
  });
  electron.ipcMain.handle("calendar:delete", (_, id) => {
    dbRun("DELETE FROM trip_itinerary WHERE trip_id = ?", [id]);
    dbRun("DELETE FROM calendar_events WHERE id = ?", [id]);
  });
  electron.ipcMain.handle("itinerary:getByTrip", (_, tripId) => {
    return dbAll("SELECT * FROM trip_itinerary WHERE trip_id = ? ORDER BY day ASC, time ASC, created_at ASC", [tripId]);
  });
  electron.ipcMain.handle("itinerary:create", (_, item) => {
    const id = uuid();
    const ts = now();
    dbRun(
      "INSERT INTO trip_itinerary (id, trip_id, day, time, activity, location, notes, created_at) VALUES (?,?,?,?,?,?,?,?)",
      [id, item.trip_id, item.day ?? 1, item.time ?? "", item.activity, item.location ?? "", item.notes ?? "", ts]
    );
    return id;
  });
  electron.ipcMain.handle("itinerary:update", (_, id, updates) => {
    const fields = ["day", "time", "activity", "location", "notes"];
    const sets = [];
    const vals = [];
    fields.forEach((f) => {
      if (updates[f] !== void 0) {
        sets.push(`${f} = ?`);
        vals.push(updates[f]);
      }
    });
    if (sets.length === 0) return;
    vals.push(id);
    dbRun(`UPDATE trip_itinerary SET ${sets.join(", ")} WHERE id = ?`, vals);
  });
  electron.ipcMain.handle("itinerary:delete", (_, id) => {
    dbRun("DELETE FROM trip_itinerary WHERE id = ?", [id]);
  });
  electron.ipcMain.handle("itinerary:deleteByTrip", (_, tripId) => {
    dbRun("DELETE FROM trip_itinerary WHERE trip_id = ?", [tripId]);
  });
  electron.ipcMain.handle("portfolio:getAll", () => {
    return dbAll("SELECT * FROM portfolio_photos ORDER BY created_at DESC");
  });
  electron.ipcMain.handle("portfolio:addPhoto", async () => {
    const { filePaths, canceled } = await electron.dialog.showOpenDialog({
      title: "Choose a photo",
      properties: ["openFile"],
      filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "gif", "webp", "heic", "heif"] }]
    });
    if (canceled || filePaths.length === 0) return null;
    const src = filePaths[0];
    const ext = path__namespace.extname(src).toLowerCase() || ".jpg";
    const id = uuid();
    const destDir = path__namespace.join(electron.app.getPath("userData"), "portfolio");
    if (!fs__namespace.existsSync(destDir)) fs__namespace.mkdirSync(destDir, { recursive: true });
    const dest = path__namespace.join(destDir, `${id}${ext}`);
    fs__namespace.copyFileSync(src, dest);
    const originalName = path__namespace.basename(src);
    const title = path__namespace.basename(src, path__namespace.extname(src));
    const ts = now();
    dbRun(
      "INSERT INTO portfolio_photos (id, title, description, file_path, original_name, created_at) VALUES (?,?,?,?,?,?)",
      [id, title, "", dest, originalName, ts]
    );
    return { id, title, description: "", file_path: dest, original_name: originalName, created_at: ts };
  });
  electron.ipcMain.handle("portfolio:readPhoto", (_, id) => {
    const rows = dbAll("SELECT file_path FROM portfolio_photos WHERE id = ?", [id]);
    if (!rows.length) return null;
    const filePath = rows[0].file_path;
    if (!fs__namespace.existsSync(filePath)) return null;
    const ext = path__namespace.extname(filePath).toLowerCase().replace(".", "");
    const mime = ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : ext === "webp" ? "image/webp" : "image/jpeg";
    const data = fs__namespace.readFileSync(filePath).toString("base64");
    return `data:${mime};base64,${data}`;
  });
  electron.ipcMain.handle("portfolio:deletePhoto", (_, id) => {
    const rows = dbAll("SELECT file_path FROM portfolio_photos WHERE id = ?", [id]);
    if (rows.length) {
      const filePath = rows[0].file_path;
      try {
        if (fs__namespace.existsSync(filePath)) fs__namespace.unlinkSync(filePath);
      } catch {
      }
    }
    dbRun("DELETE FROM portfolio_photos WHERE id = ?", [id]);
  });
  electron.ipcMain.handle("finance:getAccounts", () => {
    return dbAll("SELECT * FROM finance_accounts ORDER BY name ASC");
  });
  electron.ipcMain.handle("finance:createAccount", (_, account) => {
    const id = uuid();
    const ts = now();
    dbRun(
      "INSERT INTO finance_accounts (id, name, type, balance, currency, color, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
      [id, account.name, account.type, account.balance ?? 0, account.currency ?? "USD", account.color ?? "#F59E0B", ts, ts]
    );
    return id;
  });
  electron.ipcMain.handle("finance:updateAccount", (_, id, updates) => {
    const fields = ["name", "type", "currency", "color"];
    const sets = [];
    const vals = [];
    fields.forEach((f) => {
      if (updates[f] !== void 0) {
        sets.push(`${f} = ?`);
        vals.push(updates[f]);
      }
    });
    sets.push("updated_at = ?");
    vals.push(now());
    vals.push(id);
    if (sets.length > 1) dbRun(`UPDATE finance_accounts SET ${sets.join(", ")} WHERE id = ?`, vals);
  });
  electron.ipcMain.handle("finance:deleteAccount", (_, id) => {
    dbRun("DELETE FROM finance_transactions WHERE account_id = ?", [id]);
    dbRun("DELETE FROM finance_accounts WHERE id = ?", [id]);
  });
  electron.ipcMain.handle("finance:getTransactions", () => {
    return dbAll("SELECT * FROM finance_transactions ORDER BY date DESC");
  });
  function recalcBalance(accountId) {
    dbRun(
      `UPDATE finance_accounts SET balance = (
        SELECT COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE -amount END), 0)
        FROM finance_transactions WHERE account_id = ?
      ), updated_at = ? WHERE id = ?`,
      [accountId, now(), accountId]
    );
  }
  electron.ipcMain.handle("finance:createTransaction", (_, tx) => {
    const id = uuid();
    const ts = now();
    dbRun(
      "INSERT INTO finance_transactions (id, account_id, type, category, description, amount, date, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [id, tx.account_id, tx.type, tx.category, tx.description, tx.amount, tx.date, tx.notes ?? "", ts, ts]
    );
    recalcBalance(tx.account_id);
    return id;
  });
  electron.ipcMain.handle("finance:updateTransaction", (_, id, updates) => {
    const fields = ["account_id", "type", "category", "description", "amount", "date", "notes"];
    const sets = [];
    const vals = [];
    fields.forEach((f) => {
      if (updates[f] !== void 0) {
        sets.push(`${f} = ?`);
        vals.push(updates[f]);
      }
    });
    sets.push("updated_at = ?");
    vals.push(now());
    vals.push(id);
    if (sets.length > 1) {
      dbRun(`UPDATE finance_transactions SET ${sets.join(", ")} WHERE id = ?`, vals);
      const row = dbAll("SELECT account_id FROM finance_transactions WHERE id = ?", [id])[0];
      if (row) recalcBalance(row.account_id);
      if (updates.account_id && updates.account_id !== row?.account_id) {
        recalcBalance(updates.account_id);
      }
    }
  });
  electron.ipcMain.handle("finance:deleteTransaction", (_, id) => {
    const row = dbAll("SELECT account_id FROM finance_transactions WHERE id = ?", [id])[0];
    dbRun("DELETE FROM finance_transactions WHERE id = ?", [id]);
    if (row) recalcBalance(row.account_id);
  });
  electron.ipcMain.handle("settings:get", () => getSettings());
  electron.ipcMain.handle("settings:set", (_, updates) => {
    saveSettings(updates);
  });
  electron.ipcMain.handle("collaboration:clearMemory", () => clearSharedMemory());
  electron.ipcMain.handle("collaboration:getMemory", () => getSharedMemory());
  electron.ipcMain.handle("workflow:getAll", () => dbAll("SELECT * FROM workflows ORDER BY created_at DESC"));
  electron.ipcMain.handle("workflow:getById", (_, id) => dbAll("SELECT * FROM workflows WHERE id=?", [id])[0] ?? null);
  electron.ipcMain.handle("workflow:create", (_, w) => {
    const id = uuid();
    const ts = now();
    dbRun(
      "INSERT INTO workflows (id,name,description,trigger_type,trigger_config,input_schema,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,1,?,?)",
      [id, w.name, w.description ?? "", w.trigger_type ?? "manual", w.trigger_config ?? "{}", w.input_schema ?? "[]", ts, ts]
    );
    return id;
  });
  electron.ipcMain.handle("workflow:update", (_, id, updates) => {
    const fields = ["name", "description", "trigger_type", "trigger_config", "input_schema", "enabled"];
    const sets = [];
    const vals = [];
    fields.forEach((f) => {
      if (updates[f] !== void 0) {
        sets.push(`${f} = ?`);
        vals.push(updates[f]);
      }
    });
    sets.push("updated_at = ?");
    vals.push(now());
    vals.push(id);
    if (sets.length > 1) dbRun(`UPDATE workflows SET ${sets.join(", ")} WHERE id = ?`, vals);
  });
  electron.ipcMain.handle("workflow:delete", (_, id) => {
    dbRun("DELETE FROM workflow_steps WHERE workflow_id=?", [id]);
    dbRun("DELETE FROM workflows WHERE id=?", [id]);
  });
  electron.ipcMain.handle("workflow:getSteps", (_, wid) => dbAll("SELECT * FROM workflow_steps WHERE workflow_id=? ORDER BY step_order ASC", [wid]));
  electron.ipcMain.handle("workflow:addStep", (_, wid, step) => {
    const id = uuid();
    const ts = now();
    const rows = dbAll("SELECT MAX(step_order) as m FROM workflow_steps WHERE workflow_id=?", [wid]);
    const maxOrder = rows[0]?.m ?? -1;
    dbRun(
      "INSERT INTO workflow_steps (id,workflow_id,step_order,type,label,config,on_failure,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
      [id, wid, maxOrder + 1, step.type, step.label ?? "", step.config ?? "{}", step.on_failure ?? "stop", ts, ts]
    );
    return id;
  });
  electron.ipcMain.handle("workflow:updateStep", (_, id, updates) => {
    const fields = ["type", "label", "config", "on_failure", "step_order"];
    const sets = [];
    const vals = [];
    fields.forEach((f) => {
      if (updates[f] !== void 0) {
        sets.push(`${f} = ?`);
        vals.push(updates[f]);
      }
    });
    sets.push("updated_at = ?");
    vals.push(now());
    vals.push(id);
    if (sets.length > 1) dbRun(`UPDATE workflow_steps SET ${sets.join(", ")} WHERE id = ?`, vals);
  });
  electron.ipcMain.handle("workflow:deleteStep", (_, id) => {
    dbRun("DELETE FROM workflow_steps WHERE id=?", [id]);
  });
  electron.ipcMain.handle("workflow:reorderSteps", (_, wid, orderedIds) => {
    orderedIds.forEach((id, idx) => dbRun("UPDATE workflow_steps SET step_order=? WHERE id=?", [idx, id]));
  });
  electron.ipcMain.handle("workflow:run", (event, wid, inputs) => runWorkflow(event, wid, inputs ?? {}));
  electron.ipcMain.handle("workflow:cancelRun", (_, rid) => cancelWorkflowRun(rid));
  electron.ipcMain.handle("workflow:getRuns", (_, wid) => dbAll("SELECT * FROM workflow_runs WHERE workflow_id=? ORDER BY started_at DESC LIMIT 50", [wid]));
  electron.ipcMain.handle("workflow:getStepRuns", (_, rid) => dbAll("SELECT * FROM workflow_step_runs WHERE run_id=? ORDER BY step_order ASC", [rid]));
}
electron.app.setPath("userData", path.join(electron.app.getPath("appData"), "WebAgent"));
const isDev = process.env.NODE_ENV === "development" || process.env.ELECTRON_RENDERER_URL !== void 0;
let mainWindow = null;
let browserView = null;
function getMainWindow() {
  return mainWindow;
}
function getBrowserView() {
  return browserView;
}
function createWindow() {
  mainWindow = new electron.BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1e3,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#09090B",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 14 },
    vibrancy: "under-window",
    visualEffectState: "active",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false
    }
  });
  browserView = new electron.WebContentsView({
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  mainWindow.contentView.addChildView(browserView);
  browserView.setVisible(false);
  browserView.webContents.loadURL("about:blank");
  mainWindow.on("ready-to-show", () => {
    mainWindow.show();
  });
  mainWindow.on("resize", () => {
    mainWindow?.webContents.send("window:resize");
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    electron.shell.openExternal(url);
    return { action: "deny" };
  });
  if (isDev && process.env["ELECTRON_RENDERER_URL"]) {
    mainWindow.loadURL(process.env["ELECTRON_RENDERER_URL"]);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}
let permPoller = null;
function startPermissionPolling() {
  if (permPoller) return;
  let elapsed = 0;
  const INTERVAL = 2e3;
  const MAX = 5 * 60 * 1e3;
  permPoller = setInterval(async () => {
    elapsed += INTERVAL;
    if (elapsed > MAX) {
      clearInterval(permPoller);
      permPoller = null;
      return;
    }
    const result = await probeScreenPermission().catch(() => ({ granted: false }));
    if (result.granted) {
      clearInterval(permPoller);
      permPoller = null;
      getMainWindow()?.webContents.send("permission:screenCaptureChanged", result);
    }
  }, INTERVAL);
}
electron.app.on("before-quit", () => {
  if (permPoller) {
    clearInterval(permPoller);
    permPoller = null;
  }
  persistDatabase();
});
electron.app.whenReady().then(async () => {
  electron.app.setName("WebAgent");
  electron.app.on("browser-window-created", (_, window2) => {
    window2.setMenu(null);
  });
  await setupIPC();
  createWindow();
  if (browserView) initBrowserView(browserView);
  setTimeout(async () => {
    const initial = await probeScreenPermission().catch(() => ({ granted: false }));
    if (!initial.granted) startPermissionPolling();
  }, 500);
  electron.app.on("activate", () => {
    if (electron.BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});
electron.app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    electron.app.quit();
  }
});
exports.getBrowserView = getBrowserView;
exports.getMainWindow = getMainWindow;
