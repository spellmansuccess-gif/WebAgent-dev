import Database from 'better-sqlite3'
import { app } from 'electron'
import { join } from 'path'
import { existsSync, mkdirSync } from 'fs'

let db: Database.Database | null = null

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS agent_configs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'general',
    capabilities TEXT DEFAULT '[]',
    system_prompt TEXT DEFAULT '',
    browser_type TEXT DEFAULT 'chromium',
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
    contact_id TEXT,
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
`

export function getSqliteDb(): Database.Database {
  if (!db) throw new Error('Database not initialized')
  return db
}

export function persistDatabase(): void {
  db?.pragma('wal_checkpoint(FULL)')
}

export function dbAll(sql: string, params: unknown[] = []): Record<string, unknown>[] {
  if (!db) return []
  return db.prepare(sql).all(...(params as Parameters<Database.Statement['all']>)) as Record<string, unknown>[]
}

export function dbRun(sql: string, params: unknown[] = []): void {
  if (!db) return
  db.prepare(sql).run(...(params as Parameters<Database.Statement['run']>))
}

export async function getDatabase(): Promise<Database.Database> {
  if (db) return db

  const userDataPath = app.getPath('userData')
  if (!existsSync(userDataPath)) {
    mkdirSync(userDataPath, { recursive: true })
  }

  const dbPath = join(userDataPath, 'webagent.db')
  db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  db.exec(SCHEMA)

  // ── Idempotent migrations ──────────────────────────────────
  try { db.prepare('ALTER TABLE agent_runs ADD COLUMN pinned INTEGER DEFAULT 0').run() } catch {}
  try { db.prepare('ALTER TABLE agent_runs ADD COLUMN failure_summary TEXT DEFAULT ""').run() } catch {}
  try { db.prepare('ALTER TABLE agent_runs ADD COLUMN tokens_cache_write INTEGER DEFAULT 0').run() } catch {}
  try { db.prepare('ALTER TABLE agent_runs ADD COLUMN tokens_cache_read INTEGER DEFAULT 0').run() } catch {}
  try { db.prepare('ALTER TABLE agent_runs ADD COLUMN cost_usd REAL DEFAULT 0').run() } catch {}
  try { db.prepare('ALTER TABLE agent_configs ADD COLUMN browser_type TEXT DEFAULT "chromium"').run() } catch {}
  try { db.prepare('ALTER TABLE team_members ADD COLUMN contact_id TEXT').run() } catch {}

  db.exec(`CREATE TABLE IF NOT EXISTS scheduled_runs (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    task TEXT NOT NULL,
    cron_expr TEXT NOT NULL,
    enabled INTEGER DEFAULT 1,
    last_run TEXT,
    next_run TEXT,
    created_at TEXT NOT NULL
  )`)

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
  )`)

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
  )`)

  db.exec(`CREATE TABLE IF NOT EXISTS workflow_runs (
    id           TEXT PRIMARY KEY,
    workflow_id  TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'running',
    inputs       TEXT NOT NULL DEFAULT '{}',
    variables    TEXT NOT NULL DEFAULT '{}',
    error        TEXT DEFAULT '',
    started_at   TEXT NOT NULL,
    completed_at TEXT DEFAULT ''
  )`)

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
  )`)

  db.exec(`CREATE TABLE IF NOT EXISTS agent_lessons (
    id         TEXT PRIMARY KEY,
    agent_id   TEXT NOT NULL,
    hostname   TEXT NOT NULL DEFAULT '',
    lesson     TEXT NOT NULL,
    trigger    TEXT NOT NULL DEFAULT 'success',
    created_at TEXT NOT NULL
  )`)

  db.exec(`CREATE INDEX IF NOT EXISTS idx_agent_lessons_agent_host
    ON agent_lessons(agent_id, hostname)`)

  return db
}
