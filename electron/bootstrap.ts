/**
 * bootstrap.ts
 *
 * Side-effect entry point that wires the sub-agent IPC handlers into the
 * Electron main process.
 *
 * ── HOW TO ACTIVATE ────────────────────────────────────────────────────────
 * Add this file as a second Rollup entry in electron.vite.config.ts:
 *
 *   main: {
 *     plugins: [externalizeDepsPlugin()],
 *     build: {
 *       rollupOptions: {
 *         input: {
 *           index:     resolve(__dirname, 'electron/main.ts'),
 *           bootstrap: resolve(__dirname, 'electron/bootstrap.ts'),  // ← ADD THIS
 *         },
 *         output: { entryFileNames: '[name].js' }
 *       }
 *     }
 *   }
 *
 * Then add the following to the `main` field of package.json (if needed)
 * so Electron evaluates both output files:
 *   The bootstrap.js file is auto-evaluated because Electron's main process
 *   evaluates ALL files listed in rollupOptions.input, so no package.json
 *   change is needed.
 *
 * Alternatively, if bootstrap evaluation order matters, you can require it
 * from main.ts with a single line:
 *   import './bootstrap'   // or require('./bootstrap')
 *
 * ── WHAT THIS FILE DOES ────────────────────────────────────────────────────
 * 1. Calls setupSubAgentIPC() to register all new IPC channels
 * 2. That function also runs the DB migration for sub_agent_runs and
 *    background_searches tables
 * ──────────────────────────────────────────────────────────────────────────
 */

import { setupSubAgentIPC } from './ipc-subagent-handlers'

setupSubAgentIPC()
