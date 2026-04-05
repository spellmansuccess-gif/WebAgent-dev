/**
 * ipc-pulse-handlers.ts — IPC channels for the Pulse intelligence feed.
 */

import { ipcMain, BrowserWindow } from 'electron'
import { eq, desc } from 'drizzle-orm'
import { randomUUID } from 'crypto'
import { getDatabase } from './services/database.service'
import { getDrizzleDb } from './db/client'
import { pulseFindings, pulseChecks } from './db/schema'
import {
  fetchAllSources,
  computeDedupHash,
  shouldRunCheck,
  markCheckComplete,
  getCreditStats,
  getCreditHistory,
  saveCreditSnapshot,
  startBackgroundMonitoring,
  stopBackgroundMonitoring,
  autoDismissStale,
  checkBudgetAlerts,
  detectDependencyChains,
  detectTrends,
} from './services/pulse.service'
import { applySearchReplace, BASE_DIR } from './services/codeguard.service'

let registered = false

export function setupPulseIPC(): void {
  if (registered) return
  registered = true

  const migrationReady = runPulseMigration()

  async function orm() {
    await migrationReady
    const db = await getDatabase()
    return getDrizzleDb(db)
  }

  function broadcast(channel: string, payload: unknown): void {
    BrowserWindow.getAllWindows().forEach((w) => {
      if (!w.webContents.isDestroyed()) w.webContents.send(channel, payload)
    })
  }

  // ── pulse:getFindings ───────────────────────────────────────
  ipcMain.handle('pulse:getFindings', async () => {
    try {
      const db = await orm()
      return db.select().from(pulseFindings).orderBy(desc(pulseFindings.created_at)).all()
    } catch { return [] }
  })

  // ── pulse:updateFinding ─────────────────────────────────────
  ipcMain.handle('pulse:updateFinding', async (_e, id: string, updates: Record<string, unknown>) => {
    const db = await orm()
    db.update(pulseFindings).set({ ...updates, updated_at: new Date().toISOString() }).where(eq(pulseFindings.id, id)).run()
  })

  // ── pulse:dismissFinding ────────────────────────────────────
  ipcMain.handle('pulse:dismissFinding', async (_e, id: string) => {
    const db = await orm()
    db.update(pulseFindings).set({ status: 'dismissed', updated_at: new Date().toISOString() }).where(eq(pulseFindings.id, id)).run()
  })

  // ── pulse:runCheck ──────────────────────────────────────────
  ipcMain.handle('pulse:runCheck', async (_e, checkType: string) => {
    const checkId = randomUUID()
    const now = new Date().toISOString()
    const db = await orm()
    db.insert(pulseChecks).values({ id: checkId, check_type: checkType, status: 'running', findings_count: 0, error: '', started_at: now, completed_at: '' }).run()
    runCheckBackground(checkId).catch(() => {})
    return checkId
  })

  // ── pulse:checkOnLaunch ─────────────────────────────────────
  ipcMain.handle('pulse:checkOnLaunch', async () => {
    if (!shouldRunCheck()) return null
    const checkId = randomUUID()
    const now = new Date().toISOString()
    const db = await orm()
    db.insert(pulseChecks).values({ id: checkId, check_type: 'launch', status: 'running', findings_count: 0, error: '', started_at: now, completed_at: '' }).run()
    runCheckBackground(checkId).catch(() => {})
    return checkId
  })

  // ── pulse:applyPatch ────────────────────────────────────────
  ipcMain.handle('pulse:applyPatch', async (_e, findingId: string) => {
    const db = await orm()
    const rows = db.select().from(pulseFindings).where(eq(pulseFindings.id, findingId)).all()
    const finding = rows[0]
    if (!finding) return { success: false, error: 'Finding not found' }

    // For npm_audit findings without a specific patch, run npm audit fix
    if (finding.source === 'npm_audit' && (!finding.old_text || !finding.new_text)) {
      try {
        const { execFile: ef } = require('child_process')
        const { promisify: pf } = require('util')
        const run = pf(ef)
        const { stdout } = await run('npm', ['audit', 'fix', '--force'], { cwd: BASE_DIR, timeout: 120_000 })
        db.update(pulseFindings).set({ status: 'applied', updated_at: new Date().toISOString() }).where(eq(pulseFindings.id, findingId)).run()
        broadcast('pulse:patchApplied', { findingId, success: true, needsNpmInstall: true })
        return { success: true, needsNpmInstall: true }
      } catch (err: any) {
        return { success: false, error: `npm audit fix failed: ${(err.stderr ?? err.message ?? '').slice(0, 300)}` }
      }
    }

    if (!finding.old_text || !finding.new_text || !finding.affected_file) {
      return { success: false, error: 'No patch available for this finding' }
    }

    // Try to apply — if old_text is stale, regenerate the patch and retry
    let result = await applySearchReplace(finding.affected_file, finding.old_text, finding.new_text)
    if (!result.success && result.error?.includes('not found in file')) {
      // Regenerate: read current file, ask Claude for updated patch
      try {
        const { readFile: rf } = require('fs/promises')
        const { join: j } = require('path')
        const Anthropic = require('@anthropic-ai/sdk').default
        const { getSettings: gs } = require('./services/settings.service')
        const { anthropicApiKey } = gs()
        if (anthropicApiKey) {
          const fileContent = await rf(j(BASE_DIR, finding.affected_file), 'utf-8')
          const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 30_000 })
          const resp = await client.messages.create({
            model: 'claude-haiku-4-5-20251001', max_tokens: 1000,
            messages: [{ role: 'user', content: `The file ${finding.affected_file} has changed. Generate an updated patch.\n\nOriginal intent: ${finding.title}\nOld patch that no longer matches:\n  old_text: ${finding.old_text}\n  new_text: ${finding.new_text}\n\nCurrent file (first 3000 chars):\n${fileContent.slice(0, 3000)}\n\nOutput ONLY JSON: {"old_text": "exact text from current file", "new_text": "replacement"}. No markdown.` }],
          })
          const text = resp.content.find((b: any) => b.type === 'text')?.text ?? ''
          try {
            const patch = JSON.parse(text)
            if (patch.old_text && patch.new_text) {
              result = await applySearchReplace(finding.affected_file, patch.old_text, patch.new_text)
              if (result.success) {
                // Update the finding with the new patch for future reference
                db.update(pulseFindings).set({ old_text: patch.old_text, new_text: patch.new_text, updated_at: new Date().toISOString() }).where(eq(pulseFindings.id, findingId)).run()
              }
            }
          } catch {}
        }
      } catch {}
    }
    if (result.success) {
      db.update(pulseFindings).set({ status: 'applied', updated_at: new Date().toISOString() }).where(eq(pulseFindings.id, findingId)).run()
    }
    // Signal whether npm install is needed + check dependency chains
    const needsNpmInstall = result.success && finding.affected_file === 'package.json'
    let depChainCount = 0
    if (needsNpmInstall && finding.new_text) {
      // Extract package name and version from the new_text
      const match = finding.new_text.match(/"([^"]+)":\s*"[^"]*?(\d+\.\d+\.\d+)"/)
      if (match) {
        const chains = await detectDependencyChains(match[1], match[2])
        if (chains.length > 0) {
          const now = new Date().toISOString()
          for (const c of chains) {
            const hash = computeDedupHash(c.source_url, c.title)
            db.insert(pulseFindings).values({
              id: randomUUID(), source: c.source, source_url: c.source_url, title: c.title.slice(0, 200),
              summary: c.summary, relevance: c.relevance, relevance_reason: c.relevance_reason,
              affected_file: c.affected_file, old_text: c.old_text, new_text: c.new_text,
              status: 'new', dedup_hash: hash, created_at: now, updated_at: now,
            }).run()
          }
          depChainCount = chains.length
        }
      }
    }
    broadcast('pulse:patchApplied', { findingId, success: result.success, error: result.error, needsNpmInstall, depChainCount })
    return { ...result, needsNpmInstall }
  })

  // ── pulse:runNpmInstall ─────────────────────────────────────
  ipcMain.handle('pulse:runNpmInstall', async () => {
    const { execFile: ef } = require('child_process')
    const { promisify: pf } = require('util')
    const run = pf(ef)
    try {
      const { stdout, stderr } = await run('npm', ['install', '--ignore-scripts'], { cwd: BASE_DIR, timeout: 120_000 })
      return { success: true, output: (stdout + (stderr ? '\n' + stderr : '')).slice(0, 3000) }
    } catch (err: any) {
      return { success: false, error: (err.stderr ?? err.message ?? String(err)).slice(0, 1000) }
    }
  })

  // ── pulse:runFullPipeline — apply + install + build + repackage ──
  ipcMain.handle('pulse:runFullPipeline', async (_e, findingId: string) => {
    const { execFile: ef } = require('child_process')
    const { promisify: pf } = require('util')
    const run = pf(ef)
    const steps: Array<{ step: string; status: string; output?: string }> = []

    // Step 1: Apply the patch
    broadcast('pulse:pipelineProgress', { step: 'apply', message: 'Applying patch…' })
    const db = await orm()
    const rows = db.select().from(pulseFindings).where(eq(pulseFindings.id, findingId)).all()
    const finding = rows[0]
    if (!finding?.old_text || !finding?.new_text || !finding?.affected_file) {
      return { success: false, steps: [{ step: 'apply', status: 'error', output: 'No patch available' }] }
    }
    const applyResult = await applySearchReplace(finding.affected_file, finding.old_text, finding.new_text)
    if (!applyResult.success) {
      return { success: false, steps: [{ step: 'apply', status: 'error', output: applyResult.error }] }
    }
    db.update(pulseFindings).set({ status: 'applied', updated_at: new Date().toISOString() }).where(eq(pulseFindings.id, findingId)).run()
    steps.push({ step: 'apply', status: 'done', output: 'Patch applied' })

    // Step 2: npm install (only for package.json changes)
    if (finding.affected_file === 'package.json') {
      broadcast('pulse:pipelineProgress', { step: 'install', message: 'Running npm install…' })
      try {
        const { stdout } = await run('npm', ['install', '--ignore-scripts'], { cwd: BASE_DIR, timeout: 180_000 })
        steps.push({ step: 'install', status: 'done', output: stdout.slice(0, 500) })
      } catch (err: any) {
        steps.push({ step: 'install', status: 'error', output: (err.stderr ?? err.message ?? '').slice(0, 500) })
        broadcast('pulse:pipelineProgress', { step: 'install', message: 'npm install failed' })
        return { success: false, steps }
      }
    }

    // Step 3: Build
    broadcast('pulse:pipelineProgress', { step: 'build', message: 'Building WebAgent…' })
    try {
      const { stdout } = await run('npm', ['run', 'build'], { cwd: BASE_DIR, timeout: 120_000 })
      steps.push({ step: 'build', status: 'done', output: stdout.slice(0, 500) })
    } catch (err: any) {
      steps.push({ step: 'build', status: 'error', output: (err.stderr ?? err.message ?? '').slice(0, 500) })
      broadcast('pulse:pipelineProgress', { step: 'build', message: 'Build failed' })
      return { success: false, steps }
    }

    // Step 4: Repackage .app
    broadcast('pulse:pipelineProgress', { step: 'package', message: 'Rebuilding WebAgent.app…' })
    try {
      const { stdout } = await run('npx', ['electron-builder', '--mac', '--dir', '--config.npmRebuild=false'], {
        cwd: BASE_DIR, timeout: 600_000,
        env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
      })
      steps.push({ step: 'package', status: 'done', output: stdout.slice(0, 500) })
    } catch (err: any) {
      steps.push({ step: 'package', status: 'warning', output: 'Repackage skipped — use dev mode or rebuild manually' })
    }

    broadcast('pulse:pipelineProgress', { step: 'done', message: 'Pipeline complete' })
    return { success: true, steps }
  })

  // ── pulse:getCreditStats ────────────────────────────────────
  ipcMain.handle('pulse:getCreditStats', () => getCreditStats())

  // ── Background check worker ─────────────────────────────────
  async function runCheckBackground(checkId: string): Promise<void> {
    try {
      const db = await orm()

      const scored = await fetchAllSources((msg, progress) => {
        broadcast('pulse:checkProgress', { checkId, message: msg, progress })
      })

      // Dedup against existing findings
      const existing = db.select({ hash: pulseFindings.dedup_hash }).from(pulseFindings).all()
      const existingHashes = new Set(existing.map(r => r.hash))

      const now = new Date().toISOString()
      let newCount = 0
      for (const f of scored) {
        const hash = computeDedupHash(f.source_url, f.title)
        if (existingHashes.has(hash)) continue
        db.insert(pulseFindings).values({
          id: randomUUID(),
          source: f.source,
          source_url: f.source_url,
          title: f.title.slice(0, 200),
          summary: f.summary,
          relevance: f.relevance,
          relevance_reason: f.relevance_reason,
          affected_file: f.affected_file,
          old_text: f.old_text,
          new_text: f.new_text,
          status: 'new',
          dedup_hash: hash,
          created_at: now,
          updated_at: now,
        }).run()
        newCount++
      }

      markCheckComplete()

      const summary = `Found ${newCount} new findings from ${scored.length} total.`
      db.update(pulseChecks).set({
        status: 'completed', findings_count: newCount, summary, completed_at: new Date().toISOString(),
      }).where(eq(pulseChecks.id, checkId)).run()

      broadcast('pulse:checkComplete', { checkId, findingsCount: newCount, summary })
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err)
      console.error('[Pulse] check error:', errorMsg)
      try {
        const db = await orm()
        db.update(pulseChecks).set({ status: 'failed', error: errorMsg, completed_at: new Date().toISOString() }).where(eq(pulseChecks.id, checkId)).run()
      } catch {}
      broadcast('pulse:checkComplete', { checkId, findingsCount: 0, summary: `Check failed: ${errorMsg}` })
    }
  }

  // ── pulse:getCreditHistory ───────────────────────────────────
  ipcMain.handle('pulse:getCreditHistory', (_e, days?: number) => getCreditHistory(days ?? 30))

  // ── pulse:getBudgetAlerts ───────────────────────────────────
  ipcMain.handle('pulse:getBudgetAlerts', (_e, dailyLimit?: number, monthlyLimit?: number) =>
    checkBudgetAlerts(dailyLimit ?? 5, monthlyLimit ?? 50))

  // ── pulse:checkDependencyChain ──────────────────────────────
  ipcMain.handle('pulse:checkDependencyChain', async (_e, pkg: string, version: string) =>
    detectDependencyChains(pkg, version))

  // ── pulse:getTrends ─────────────────────────────────────────
  ipcMain.handle('pulse:getTrends', () => detectTrends())

  // ── Start background monitoring + auto-dismiss stale ────────
  startBackgroundMonitoring((count) => {
    broadcast('pulse:newFindings', { count })
  })

  // Save daily credit snapshot and auto-dismiss stale findings
  setInterval(() => { saveCreditSnapshot(); autoDismissStale() }, 60 * 60 * 1000) // every hour
  saveCreditSnapshot() // initial snapshot

  console.log('[ipc-pulse] All Pulse IPC channels registered')
}

// ── DB Migration ──────────────────────────────────────────────
async function runPulseMigration(): Promise<void> {
  try {
    const db = await getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS pulse_findings (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        source_url TEXT DEFAULT '',
        title TEXT NOT NULL,
        summary TEXT DEFAULT '',
        relevance INTEGER DEFAULT 0,
        relevance_reason TEXT DEFAULT '',
        affected_file TEXT DEFAULT '',
        old_text TEXT DEFAULT '',
        new_text TEXT DEFAULT '',
        status TEXT DEFAULT 'new',
        dedup_hash TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pulse_checks (
        id TEXT PRIMARY KEY,
        check_type TEXT NOT NULL,
        status TEXT DEFAULT 'running',
        findings_count INTEGER DEFAULT 0,
        error TEXT DEFAULT '',
        started_at TEXT NOT NULL,
        completed_at TEXT DEFAULT ''
      );
    `)
    db.exec(`
      CREATE TABLE IF NOT EXISTS pulse_credit_history (
        date TEXT PRIMARY KEY,
        cost REAL DEFAULT 0,
        tokens_in INTEGER DEFAULT 0,
        tokens_out INTEGER DEFAULT 0,
        runs INTEGER DEFAULT 0
      );
    `)
    console.log('[Pulse] Migration complete — tables ready')
  } catch (err) {
    console.error('[Pulse] Migration error:', err)
  }
}
