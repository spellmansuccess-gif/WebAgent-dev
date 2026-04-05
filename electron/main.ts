import { app, shell, BrowserWindow, WebContentsView } from 'electron'
import { join } from 'path'
import { setupIPC } from './ipc-handlers'
import { setupSubAgentIPC } from './ipc-subagent-handlers'
import { setupWorkflowIPC } from './ipc-workflow-handlers'
import { setupReplanIPC } from './ipc-replan-handlers'
import { setupCodeGuardIPC } from './ipc-codeguard-handlers'
import { setupPulseIPC } from './ipc-pulse-handlers'
import { setupAssistantIPC } from './ipc-assistant-handlers'
import { initBrowserView } from './services/browser.service'
import { persistDatabase } from './services/database.service'
import { probeScreenPermission } from './services/desktop.service'
import { resourceGuard } from './services/resource-guard'

// Pin userData to a fixed stable path BEFORE the ready event.
// Must be called before app.whenReady() — Electron requires this for app.setPath().
// Without this, the path can vary between 'web-agent' and 'WebAgent' depending
// on when app.setName() runs relative to app.getPath() calls, causing data loss.
app.setPath('userData', join(app.getPath('appData'), 'WebAgent'))

// Enforce single instance — second launch focuses the existing window
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}

const isDev = process.env.NODE_ENV === 'development' || process.env.ELECTRON_RENDERER_URL !== undefined

let mainWindow: BrowserWindow | null = null
let browserView: WebContentsView | null = null

export function getMainWindow(): BrowserWindow | null { return mainWindow }
export function getBrowserView(): WebContentsView | null { return browserView }

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#09090B',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 14 },
    vibrancy: 'under-window',
    visualEffectState: 'active',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    }
  })

  // Create embedded browser view (initially hidden)
  browserView = new WebContentsView({
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  })
  mainWindow.contentView.addChildView(browserView)
  browserView.setVisible(false)
  browserView.webContents.loadURL('about:blank')

  mainWindow.on('ready-to-show', () => {
    mainWindow!.show()
  })

  // Notify renderer when window resizes so browser bounds can be re-reported
  mainWindow.on('resize', () => {
    mainWindow?.webContents.send('window:resize')
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// Poll every 2s until screen capture is granted (max 5 min).
// Sends an IPC push to the renderer so the PermissionGate auto-transitions.
let permPoller: ReturnType<typeof setInterval> | null = null

function startPermissionPolling(): void {
  if (permPoller) return
  let elapsed = 0
  const INTERVAL = 2000
  const MAX = 5 * 60 * 1000
  permPoller = setInterval(async () => {
    elapsed += INTERVAL
    if (elapsed > MAX) {
      clearInterval(permPoller!)
      permPoller = null
      return
    }
    const result = await probeScreenPermission().catch(() => ({ granted: false as const }))
    if (result.granted) {
      clearInterval(permPoller!)
      permPoller = null
      getMainWindow()?.webContents.send('permission:screenCaptureChanged', result)
    }
  }, INTERVAL)
}

// Flush DB to disk on any quit path (Cmd+Q, window close, SIGTERM, etc.)
app.on('before-quit', () => {
  if (permPoller) { clearInterval(permPoller); permPoller = null }
  resourceGuard.destroy()
  persistDatabase()
})

app.whenReady().then(async () => {
  app.setName('WebAgent')

  app.on('browser-window-created', (_, window) => {
    // Remove default menu
    window.setMenu(null)
  })

  await setupIPC()
  setupSubAgentIPC()
  setupWorkflowIPC()
  setupReplanIPC()
  setupCodeGuardIPC()
  setupPulseIPC()
  setupAssistantIPC()
  createWindow()
  // Init browser view after window is created
  if (browserView) initBrowserView(browserView)
  setTimeout(async () => {
    const initial = await probeScreenPermission().catch(() => ({ granted: false as const }))
    if (!initial.granted) startPermissionPolling()
  }, 500)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
      // Re-probe permission and restart polling for the new window
      setTimeout(async () => {
        if (permPoller) { clearInterval(permPoller); permPoller = null }
        const initial = await probeScreenPermission().catch(() => ({ granted: false as const }))
        if (!initial.granted) startPermissionPolling()
      }, 500)
    }
  })
})

process.on('unhandledRejection', (reason) => {
  console.error('[Electron] Unhandled Promise rejection:', reason)
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
