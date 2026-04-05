/**
 * bootstrap-replan.ts
 *
 * Vite third-entry-point that wires the Replan IPC handlers into the
 * Electron main process at startup.
 *
 * Registered in electron.vite.config.ts as 'bootstrap-replan'.
 * Pattern mirrors the existing bootstrap.ts for sub-agent IPC.
 */

import { setupReplanIPC } from './ipc-replan-handlers'

setupReplanIPC()
