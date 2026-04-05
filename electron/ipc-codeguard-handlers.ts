/**
 * ipc-codeguard-handlers.ts
 *
 * Registers all IPC channels for the CodeGuard code-review agent.
 * Must be called once at startup via setupCodeGuardIPC().
 *
 * Channels:
 *   codeguard:getReviews      — list all reviews (newest first)
 *   codeguard:getReview       — get single review by id
 *   codeguard:createReview    — create a review record manually
 *   codeguard:updateReview    — update fields on a review
 *   codeguard:deleteReview    — hard delete a review
 *   codeguard:dismissReview   — set status = 'dismissed'
 *   codeguard:getScans        — list all scan records
 *   codeguard:runScan         — trigger a full/incremental/targeted scan
 *   codeguard:applyPatch      — apply proposed_diff for a review
 *   codeguard:revertPatch     — revert applied patch from backup
 *   codeguard:getSourceFile   — read a source file by relative path
 *
 * Events pushed to renderer:
 *   codeguard:scanProgress    — { scanId, message, progress }
 *   codeguard:scanComplete    — { scanId, findingsCount, summary }
 *   codeguard:patchApplied    — { reviewId, success, error? }
 */

import { ipcMain, BrowserWindow } from 'electron'
import { eq, desc, asc } from 'drizzle-orm'
import { randomUUID } from 'crypto'
import { readFile, access } from 'fs/promises'
import { getDatabase } from './services/database.service'
import { getDrizzleDb } from './db/client'
import { codeguardReviews, codeguardScans, codeguardConversations, codeguardChatMessages, agentRuns } from './db/schema'
import {
  analyzeRuns,
  applySearchReplace,
  revertFromBackup,
  runCodeGuardChat,
  cancelCodeGuardChat,
  checkScanRateLimit,
  markScanStarted,
  resetScanRateLimit,
  safeResolve,
  registerInSharedMemory,
} from './services/codeguard.service'

let registered = false

export function setupCodeGuardIPC(): void {
  if (registered) return
  registered = true

  // Run migration to create tables if they don't exist (async — DB may not be open yet)
  runCodeGuardMigration().then(() => registerInSharedMemory())

  // ── Helper: get Drizzle ORM instance ─────────────────────────
  async function orm() {
    const db = await getDatabase()
    return getDrizzleDb(db)
  }

  // ── Helper: send to all renderer windows ─────────────────────
  function broadcast(channel: string, payload: unknown): void {
    BrowserWindow.getAllWindows().forEach((w) => {
      if (!w.webContents.isDestroyed()) {
        w.webContents.send(channel, payload)
      }
    })
  }

  // ── codeguard:getReviews ─────────────────────────────────────
  ipcMain.handle('codeguard:getReviews', async () => {
    try {
      const db = await orm()
      return db.select().from(codeguardReviews).orderBy(desc(codeguardReviews.created_at)).all()
    } catch (err) {
      console.error('[CodeGuard] getReviews error:', err)
      return []
    }
  })

  // ── codeguard:getReview ──────────────────────────────────────
  ipcMain.handle('codeguard:getReview', async (_e, id: string) => {
    try {
      const db = await orm()
      const rows = db.select().from(codeguardReviews).where(eq(codeguardReviews.id, id)).all()
      return rows[0] ?? null
    } catch (err) {
      console.error('[CodeGuard] getReview error:', err)
      return null
    }
  })

  // ── codeguard:createReview ───────────────────────────────────
  ipcMain.handle('codeguard:createReview', async (_e, data: Partial<{
    title: string; severity: string; status: string; category: string
    description: string; affected_files: string; proposed_diff: string
    source_run_ids: string; evidence: string
  }>) => {
    try {
      const db = await orm()
      const id = randomUUID()
      const now = new Date().toISOString()
      db.insert(codeguardReviews).values({
        id,
        title: data.title ?? 'Untitled',
        severity: data.severity ?? 'suggestion',
        status: data.status ?? 'pending',
        category: data.category ?? 'bug',
        description: data.description ?? '',
        affected_files: data.affected_files ?? '[]',
        proposed_diff: data.proposed_diff ?? '',
        source_run_ids: data.source_run_ids ?? '[]',
        evidence: data.evidence ?? '',
        applied_at: '',
        created_at: now,
        updated_at: now,
      }).run()
      return id
    } catch (err) {
      console.error('[CodeGuard] createReview error:', err)
      throw err
    }
  })

  // ── codeguard:updateReview ───────────────────────────────────
  ipcMain.handle('codeguard:updateReview', async (_e, id: string, updates: Record<string, unknown>) => {
    try {
      const db = await orm()
      db.update(codeguardReviews)
        .set({ ...updates, updated_at: new Date().toISOString() })
        .where(eq(codeguardReviews.id, id))
        .run()
    } catch (err) {
      console.error('[CodeGuard] updateReview error:', err)
      throw err
    }
  })

  // ── codeguard:deleteReview ───────────────────────────────────
  ipcMain.handle('codeguard:deleteReview', async (_e, id: string) => {
    try {
      const db = await orm()
      db.delete(codeguardReviews).where(eq(codeguardReviews.id, id)).run()
    } catch (err) {
      console.error('[CodeGuard] deleteReview error:', err)
      throw err
    }
  })

  // ── codeguard:dismissReview ──────────────────────────────────
  ipcMain.handle('codeguard:dismissReview', async (_e, id: string) => {
    try {
      const db = await orm()
      db.update(codeguardReviews)
        .set({ status: 'dismissed', updated_at: new Date().toISOString() })
        .where(eq(codeguardReviews.id, id))
        .run()
    } catch (err) {
      console.error('[CodeGuard] dismissReview error:', err)
      throw err
    }
  })

  // ── codeguard:getScans ───────────────────────────────────────
  ipcMain.handle('codeguard:getScans', async () => {
    try {
      const db = await orm()
      return db.select().from(codeguardScans).orderBy(desc(codeguardScans.started_at)).all()
    } catch (err) {
      console.error('[CodeGuard] getScans error:', err)
      return []
    }
  })

  // ── codeguard:runScan ────────────────────────────────────────
  // Returns scanId immediately; the actual analysis runs in the background
  // and communicates via scanProgress / scanComplete broadcast events.
  ipcMain.handle('codeguard:runScan', async (_e, scanType: 'full' | 'incremental' | 'targeted') => {
    // Rate limit guard — throws if too soon, but does NOT stamp the clock yet
    checkScanRateLimit()

    const scanId = randomUUID()
    const now = new Date().toISOString()

    const db = await orm()

    // Insert scan record as 'running'
    db.insert(codeguardScans).values({
      id: scanId,
      scan_type: scanType,
      status: 'running',
      runs_analyzed: 0,
      findings_count: 0,
      summary: '',
      error: '',
      started_at: now,
      completed_at: '',
    }).run()

    // Stamp the rate-limit clock now that the scan is committed
    markScanStarted()

    // Fire-and-forget: run the analysis in the background
    runScanBackground(scanId, scanType).catch(() => {})

    // Return immediately so the renderer can add the scan to its store
    return scanId
  })

  // ── Background scan worker ──────────────────────────────────
  async function runScanBackground(scanId: string, scanType: string): Promise<void> {
    try {
      const db = await orm()

      broadcast('codeguard:scanProgress', { scanId, message: 'Fetching recent runs…', progress: 5 })

      // Fetch recent agent runs for analysis
      const limit = scanType === 'full' ? 30 : scanType === 'incremental' ? 10 : 5
      const runs = db
        .select({
          id: agentRuns.id,
          input: agentRuns.input,
          output: agentRuns.output,
          error: agentRuns.error,
        })
        .from(agentRuns)
        .orderBy(desc(agentRuns.created_at))
        .limit(limit)
        .all()

      if (runs.length === 0) {
        db.update(codeguardScans)
          .set({ status: 'completed', runs_analyzed: 0, findings_count: 0, summary: 'No agent runs to analyse.', completed_at: new Date().toISOString() })
          .where(eq(codeguardScans.id, scanId))
          .run()
        broadcast('codeguard:scanComplete', { scanId, findingsCount: 0, summary: 'No agent runs to analyse.' })
        return
      }

      broadcast('codeguard:scanProgress', { scanId, message: `Analysing ${runs.length} runs with Claude…`, progress: 20 })

      const findings = await analyzeRuns(
        runs.map((r) => ({ id: r.id, input: r.input, output: r.output ?? '', error: r.error ?? '' })),
        (msg, progress) => broadcast('codeguard:scanProgress', { scanId, message: msg, progress })
      )

      broadcast('codeguard:scanProgress', { scanId, message: 'Persisting findings…', progress: 90 })

      // Persist each finding as a review (v2: search-and-replace format)
      const insertNow = new Date().toISOString()
      for (const f of findings) {
        const reviewId = randomUUID()
        db.insert(codeguardReviews).values({
          id: reviewId,
          title: (f.title ?? 'Untitled').slice(0, 200),
          severity: (['critical', 'warning', 'suggestion', 'optimization'].includes(f.severity) ? f.severity : 'suggestion'),
          status: 'pending',
          category: (['bug', 'performance', 'reliability', 'ux', 'security'].includes(f.category) ? f.category : 'bug'),
          description: f.description ?? '',
          affected_files: JSON.stringify([f.affected_file ?? '']),
          proposed_diff: '',
          old_text: f.old_text ?? '',
          new_text: f.new_text ?? '',
          patch_format: 'search_replace',
          source_run_ids: JSON.stringify(runs.map((r) => r.id)),
          evidence: f.evidence ?? '',
          applied_at: '',
          created_at: insertNow,
          updated_at: insertNow,
        }).run()
      }

      const summary = `Analysed ${runs.length} runs. Found ${findings.length} item${findings.length !== 1 ? 's' : ''}.`

      db.update(codeguardScans)
        .set({
          status: 'completed',
          runs_analyzed: runs.length,
          findings_count: findings.length,
          summary,
          completed_at: new Date().toISOString(),
        })
        .where(eq(codeguardScans.id, scanId))
        .run()

      broadcast('codeguard:scanComplete', { scanId, findingsCount: findings.length, summary })
    } catch (err) {
      // Allow immediate retry after a failed scan
      resetScanRateLimit()
      const errorMsg = err instanceof Error ? err.message : String(err)
      console.error('[CodeGuard] runScan background error:', errorMsg)
      try {
        const db = await orm()
        db.update(codeguardScans)
          .set({ status: 'failed', error: errorMsg, completed_at: new Date().toISOString() })
          .where(eq(codeguardScans.id, scanId))
          .run()
      } catch { /* best-effort */ }
      broadcast('codeguard:scanComplete', { scanId, findingsCount: 0, summary: `Scan failed: ${errorMsg}` })
    }
  }

  // ── codeguard:applyPatch ─────────────────────────────────────
  ipcMain.handle('codeguard:applyPatch', async (_e, reviewId: string) => {
    const db = await orm()
    const rows = db.select().from(codeguardReviews).where(eq(codeguardReviews.id, reviewId)).all()
    const review = rows[0]
    if (!review) return { success: false, error: 'Review not found' }

    const files: string[] = JSON.parse(review.affected_files ?? '[]')
    if (files.length === 0) return { success: false, error: 'No affected files specified' }

    if (review.patch_format === 'search_replace') {
      if (!review.old_text || !review.new_text) {
        return { success: false, error: 'No old_text/new_text to apply' }
      }
      const result = await applySearchReplace(files[0], review.old_text, review.new_text)
      if (!result.success) {
        db.update(codeguardReviews)
          .set({ status: 'failed', updated_at: new Date().toISOString() })
          .where(eq(codeguardReviews.id, reviewId)).run()
        broadcast('codeguard:patchApplied', { reviewId, success: false, error: result.error })
        return result
      }
      db.update(codeguardReviews)
        .set({ status: 'applied', applied_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .where(eq(codeguardReviews.id, reviewId)).run()
      broadcast('codeguard:patchApplied', { reviewId, success: true })
      return { success: true }
    } else {
      return { success: false, error: 'Legacy unified-diff format cannot be applied safely. Run a new scan to generate search-and-replace patches.' }
    }
  })

  // ── codeguard:previewPatch ──────────────────────────────────
  ipcMain.handle('codeguard:previewPatch', async (_e, reviewId: string) => {
    const db = await orm()
    const rows = db.select().from(codeguardReviews).where(eq(codeguardReviews.id, reviewId)).all()
    const review = rows[0]
    if (!review) return { success: false, error: 'Review not found' }
    if (review.patch_format !== 'search_replace') {
      return { success: false, error: 'Preview only available for search-and-replace patches' }
    }
    const files: string[] = JSON.parse(review.affected_files ?? '[]')
    if (files.length === 0) return { success: false, error: 'No affected files' }
    return applySearchReplace(files[0], review.old_text ?? '', review.new_text ?? '', true)
  })

  // ── codeguard:revertPatch ────────────────────────────────────
  ipcMain.handle('codeguard:revertPatch', async (_e, reviewId: string) => {
    try {
      const db = await orm()
      const rows = db.select().from(codeguardReviews).where(eq(codeguardReviews.id, reviewId)).all()
      const review = rows[0]
      if (!review) return { success: false, error: 'Review not found' }

      const files: string[] = JSON.parse(review.affected_files ?? '[]')
      if (files.length === 0) return { success: false, error: 'No affected files specified' }

      await revertFromBackup(files[0])

      db.update(codeguardReviews)
        .set({ status: 'pending', applied_at: '', updated_at: new Date().toISOString() })
        .where(eq(codeguardReviews.id, reviewId))
        .run()

      return { success: true }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      console.error('[CodeGuard] revertPatch error:', error)
      return { success: false, error }
    }
  })

  // ── codeguard:getSourceFile ──────────────────────────────────
  ipcMain.handle('codeguard:getSourceFile', async (_e, relativePath: string) => {
    try {
      const fullPath = safeResolve(relativePath)
      await access(fullPath)
      const content = await readFile(fullPath, 'utf-8')
      return content
    } catch {
      return null
    }
  })

  // ══════════════════════════════════════════════════════════════
  // CODEGUARD CHAT — Conversational code editing
  // ══════════════════════════════════════════════════════════════

  ipcMain.handle('codeguard:getConversations', async () => {
    try {
      const db = await orm()
      return db.select().from(codeguardConversations).orderBy(desc(codeguardConversations.updated_at)).all()
    } catch { return [] }
  })

  ipcMain.handle('codeguard:createConversation', async () => {
    const db = await orm()
    const id = randomUUID()
    const now = new Date().toISOString()
    db.insert(codeguardConversations).values({ id, title: 'New conversation', created_at: now, updated_at: now }).run()
    return id
  })

  ipcMain.handle('codeguard:deleteConversation', async (_e, id: string) => {
    const db = await orm()
    db.delete(codeguardChatMessages).where(eq(codeguardChatMessages.conversation_id, id)).run()
    db.delete(codeguardConversations).where(eq(codeguardConversations.id, id)).run()
  })

  ipcMain.handle('codeguard:getChatMessages', async (_e, conversationId: string) => {
    try {
      const db = await orm()
      return db.select().from(codeguardChatMessages)
        .where(eq(codeguardChatMessages.conversation_id, conversationId))
        .orderBy(asc(codeguardChatMessages.created_at))
        .all()
    } catch { return [] }
  })

  ipcMain.handle('codeguard:chatSend', async (_e, conversationId: string, message: string, history: Array<{role: string; content: string}>) => {
    const db = await orm()
    const now = new Date().toISOString()

    // Persist the user message
    const userMsgId = randomUUID()
    db.insert(codeguardChatMessages).values({
      id: userMsgId, conversation_id: conversationId, role: 'user',
      content: message, proposals: '[]', created_at: now,
    }).run()

    // Auto-title: use first 60 chars of first user message
    const existingMsgs = db.select().from(codeguardChatMessages)
      .where(eq(codeguardChatMessages.conversation_id, conversationId)).all()
    if (existingMsgs.length <= 1) {
      db.update(codeguardConversations)
        .set({ title: message.slice(0, 60), updated_at: now })
        .where(eq(codeguardConversations.id, conversationId)).run()
    }

    // Run the chat in the background
    const assistantMsgId = randomUUID()
    runCodeGuardChat(broadcast, message, history)
      .then((result) => {
        db.insert(codeguardChatMessages).values({
          id: assistantMsgId, conversation_id: conversationId, role: 'assistant',
          content: result.content, proposals: '[]', created_at: new Date().toISOString(),
        }).run()
        db.update(codeguardConversations)
          .set({ updated_at: new Date().toISOString() })
          .where(eq(codeguardConversations.id, conversationId)).run()
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err)
        if (err?.name !== 'AbortError') {
          broadcast('codeguard:chatError', msg)
        }
      })
  })

  ipcMain.handle('codeguard:chatCancel', () => cancelCodeGuardChat())

  ipcMain.handle('codeguard:applyProposal', async (_e, affected_file: string, old_text: string, new_text: string) => {
    return applySearchReplace(affected_file, old_text, new_text)
  })

  console.log('[ipc-codeguard] All CodeGuard IPC channels registered')
}

// ── DB Migration ──────────────────────────────────────────────
async function runCodeGuardMigration(): Promise<void> {
  try {
    const db = await getDatabase()

    db.exec(`
      CREATE TABLE IF NOT EXISTS codeguard_reviews (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        severity TEXT DEFAULT 'suggestion',
        status TEXT DEFAULT 'pending',
        category TEXT DEFAULT 'bug',
        description TEXT DEFAULT '',
        affected_files TEXT DEFAULT '[]',
        proposed_diff TEXT DEFAULT '',
        source_run_ids TEXT DEFAULT '[]',
        evidence TEXT DEFAULT '',
        applied_at TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS codeguard_scans (
        id TEXT PRIMARY KEY,
        scan_type TEXT NOT NULL,
        status TEXT DEFAULT 'running',
        runs_analyzed INTEGER DEFAULT 0,
        findings_count INTEGER DEFAULT 0,
        summary TEXT DEFAULT '',
        error TEXT DEFAULT '',
        started_at TEXT NOT NULL,
        completed_at TEXT DEFAULT ''
      );
    `)
    // Add new columns for search-and-replace format (idempotent)
    try { db.prepare('ALTER TABLE codeguard_reviews ADD COLUMN old_text TEXT DEFAULT ""').run() } catch {}
    try { db.prepare('ALTER TABLE codeguard_reviews ADD COLUMN new_text TEXT DEFAULT ""').run() } catch {}
    try { db.prepare('ALTER TABLE codeguard_reviews ADD COLUMN patch_format TEXT DEFAULT "unified"').run() } catch {}

    // Chat conversation tables
    db.exec(`
      CREATE TABLE IF NOT EXISTS codeguard_conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT 'New conversation',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS codeguard_chat_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        proposals TEXT DEFAULT '[]',
        created_at TEXT NOT NULL
      );
    `)

    console.log('[CodeGuard] Migration complete — tables ready')
  } catch (err) {
    console.error('[CodeGuard] Migration error:', err)
  }
}
