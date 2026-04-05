/**
 * add-subagent-tables.ts
 *
 * Idempotent migration that creates the two tables used by the sub-agent and
 * background-search systems.  Safe to call on every app start — uses
 * CREATE TABLE IF NOT EXISTS throughout.
 *
 * Called from ipc-subagent-handlers.ts inside setupSubAgentIPC() before
 * any IPC handle is registered.
 */

import { getSqliteDb } from '../../services/database.service'

/**
 * Creates `sub_agent_runs` and `background_searches` tables if they don't
 * already exist.  Extends `sub_agent_runs` with any missing columns using
 * ALTER TABLE … ADD COLUMN IF NOT EXISTS (SQLite ≥ 3.37 / Electron 25+).
 *
 * @returns void — throws only on catastrophic DB failure
 */
export function runSubAgentMigration(): void {
  const db = getSqliteDb()
  if (!db) {
    console.error('[subagent-migration] DB not ready — migration skipped')
    return
  }

  try {
    // ── sub_agent_runs ─────────────────────────────────────────────────────
    db.exec(`
      CREATE TABLE IF NOT EXISTS sub_agent_runs (
        id            TEXT PRIMARY KEY,
        parent_run_id TEXT NOT NULL DEFAULT '',
        role          TEXT NOT NULL DEFAULT 'generic',
        task          TEXT NOT NULL DEFAULT '',
        agent_type    TEXT NOT NULL DEFAULT 'browser',
        status        TEXT NOT NULL DEFAULT 'running',
        result        TEXT         DEFAULT '',
        error         TEXT         DEFAULT '',
        tokens_in     INTEGER      DEFAULT 0,
        tokens_out    INTEGER      DEFAULT 0,
        latency_ms    INTEGER      DEFAULT 0,
        spawned_at    TEXT NOT NULL,
        completed_at  TEXT         DEFAULT ''
      );
    `)

    // Extend sub_agent_runs with any columns added after initial release
    const subAgentColumns = db
      .prepare(`PRAGMA table_info(sub_agent_runs)`)
      .all() as Array<{ name: string }>
    const subAgentColNames = new Set(subAgentColumns.map((c) => c.name))

    if (!subAgentColNames.has('role')) {
      db.exec(`ALTER TABLE sub_agent_runs ADD COLUMN role TEXT DEFAULT 'generic'`)
    }
    if (!subAgentColNames.has('agent_type')) {
      db.exec(`ALTER TABLE sub_agent_runs ADD COLUMN agent_type TEXT DEFAULT 'browser'`)
    }

    // ── background_searches ────────────────────────────────────────────────
    db.exec(`
      CREATE TABLE IF NOT EXISTS background_searches (
        id             TEXT PRIMARY KEY,
        query          TEXT NOT NULL DEFAULT '',
        parent_run_id  TEXT         DEFAULT '',
        status         TEXT NOT NULL DEFAULT 'running',
        summary        TEXT         DEFAULT '',
        sources        TEXT         DEFAULT '[]',
        tokens_in      INTEGER      DEFAULT 0,
        tokens_out     INTEGER      DEFAULT 0,
        started_at     TEXT NOT NULL,
        completed_at   TEXT         DEFAULT ''
      );
    `)

    // ── Indexes ────────────────────────────────────────────────────────────
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_sar_parent
        ON sub_agent_runs (parent_run_id);
      CREATE INDEX IF NOT EXISTS idx_bs_parent
        ON background_searches (parent_run_id);
    `)

    console.log('[subagent-migration] Tables ready')
  } catch (err) {
    console.error('[subagent-migration] Error:', err)
  }
}
