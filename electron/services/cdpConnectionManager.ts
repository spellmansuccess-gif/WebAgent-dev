import * as http from 'http'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as child_process from 'child_process'
import * as playwright from 'playwright'

let _cdpBrowser: playwright.Browser | null = null

// ── Port probe ────────────────────────────────────────────────────────────────

export async function findCDPEndpoint(port: number, timeoutMs = 2000): Promise<string | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { req.destroy(); resolve(null) }, timeoutMs)
    const req = http.get(`http://127.0.0.1:${port}/json/version`, (res) => {
      clearTimeout(timer)
      if (res.statusCode === 200) {
        let data = ''
        res.on('data', (chunk) => { data += chunk })
        res.on('end', () => {
          try {
            const json = JSON.parse(data)
            resolve(json.webSocketDebuggerUrl ?? `ws://127.0.0.1:${port}`)
          } catch {
            resolve(`ws://127.0.0.1:${port}`)
          }
        })
      } else {
        res.resume()
        resolve(null)
      }
    })
    req.on('error', () => { clearTimeout(timer); resolve(null) })
  })
}

// ── Chrome launch ─────────────────────────────────────────────────────────────

export async function launchChromeWithCDP(profileDir: string, port: number): Promise<void> {
  const chromeCandidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    `${os.homedir()}/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`,
  ]
  const chromeBin = chromeCandidates.find((p) => fs.existsSync(p))

  const flags = [
    `--remote-debugging-port=${port}`,
    '--remote-allow-origins=*',           // Required by Chrome 94+ for WebSocket upgrade
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-features=TranslateUI',
    '--window-size=1280,800',
  ]

  if (chromeBin) {
    child_process.spawn(chromeBin, flags, { detached: true, stdio: 'ignore' }).unref()
  } else {
    // Fallback: open via macOS `open` command
    const flagStr = flags.map(f => `"${f}"`).join(' ')
    child_process.spawn('open', ['-na', 'Google Chrome', '--args', ...flags], {
      detached: true, stdio: 'ignore'
    }).unref()
    void flagStr // suppress unused warning
  }

  // Wait up to 8 s for Chrome to bind the port
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 200))
    const ep = await findCDPEndpoint(port)
    if (ep) return
  }
  // Port not bound within 8 s — caller will handle via connectCDP error
}

// ── Connect ───────────────────────────────────────────────────────────────────

export async function connectCDP(port: number, retries: number): Promise<playwright.Browser> {
  let lastErr: unknown
  for (let attempt = 0; attempt < retries; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 2000))
    try {
      const wsEndpoint = await findCDPEndpoint(port)
      if (!wsEndpoint) throw new Error(`CDP endpoint not found on port ${port}`)
      const browser = await playwright.chromium.connectOverCDP(wsEndpoint)
      _cdpBrowser = browser
      console.log(`[cdp] Connected to Chrome at ${wsEndpoint}`)
      return browser
    } catch (err) {
      lastErr = err
      console.warn(`[cdp] connectCDP attempt ${attempt + 1}/${retries} failed:`, err)
    }
  }
  throw lastErr
}

export function getCDPBrowser(): playwright.Browser | null {
  return _cdpBrowser
}

export async function reconnectCDP(port: number, retries: number): Promise<playwright.Browser> {
  if (_cdpBrowser) {
    try { await _cdpBrowser.close() } catch {}
    _cdpBrowser = null
  }
  return connectCDP(port, retries)
}

// ── Health monitor ────────────────────────────────────────────────────────────

export function createCDPHealthMonitor(
  port: number,
  intervalMs: number,
  onDead: () => void
): NodeJS.Timeout {
  return setInterval(async () => {
    const ep = await findCDPEndpoint(port)
    if (!ep) {
      console.warn('[cdp] Health check failed — CDP endpoint unreachable')
      onDead()
    }
  }, intervalMs)
}

export function isCDPAvailable(): boolean {
  return _cdpBrowser !== null && _cdpBrowser.isConnected()
}
