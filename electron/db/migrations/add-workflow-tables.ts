import { getSqliteDb } from '../../services/database.service'

export function runWorkflowMigration(): void {
  const db = getSqliteDb()

  db.exec(`
    CREATE TABLE IF NOT EXISTS workflow_recordings (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      tags TEXT DEFAULT '[]',
      trigger_pattern TEXT DEFAULT '',
      trigger_url TEXT DEFAULT '',
      run_count INTEGER DEFAULT 0,
      success_count INTEGER DEFAULT 0,
      avg_latency_ms INTEGER DEFAULT 0,
      last_run_at TEXT,
      source_agent_id TEXT,
      confidence REAL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)

  db.exec(`
    CREATE TABLE IF NOT EXISTS workflow_recorded_steps (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      step_number INTEGER NOT NULL,
      tool_name TEXT NOT NULL,
      tool_input TEXT DEFAULT '{}',
      primary_selector TEXT,
      selector_fallbacks TEXT DEFAULT '[]',
      screenshot_before TEXT,
      screenshot_after TEXT,
      timing_ms INTEGER DEFAULT 0,
      result TEXT DEFAULT '',
      url TEXT DEFAULT '',
      frame_context TEXT,
      replayable INTEGER DEFAULT 1
    )
  `)

  console.log('[workflow-migration] workflow_recordings + workflow_recorded_steps tables ready')
}
