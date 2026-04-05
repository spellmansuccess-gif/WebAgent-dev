use rusqlite::Connection;
use std::sync::{Arc, Mutex};

pub struct DbState(pub Arc<Mutex<Connection>>);

const SCHEMA: &str = r#"
  CREATE TABLE IF NOT EXISTS agent_configs (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'general',
    capabilities TEXT DEFAULT '[]', system_prompt TEXT DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS team_members (
    id TEXT PRIMARY KEY, team_id TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL,
    email TEXT DEFAULT '', status TEXT DEFAULT 'active', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT DEFAULT '', phone TEXT DEFAULT '',
    role TEXT DEFAULT '', notes TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS courses (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT DEFAULT '',
    category TEXT DEFAULT '', difficulty TEXT DEFAULT 'beginner', status TEXT DEFAULT 'not_started',
    progress INTEGER DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '',
    status TEXT DEFAULT 'active', team_id TEXT DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS todo_tasks (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT DEFAULT '',
    completed INTEGER DEFAULT 0, priority TEXT DEFAULT 'medium', due_date TEXT DEFAULT '',
    project_id TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agent_runs (
    id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, input TEXT NOT NULL,
    output TEXT NOT NULL DEFAULT '', status TEXT DEFAULT 'running',
    tokens_input INTEGER DEFAULT 0, tokens_output INTEGER DEFAULT 0,
    latency_ms INTEGER DEFAULT 0, error TEXT DEFAULT '', created_at TEXT NOT NULL,
    pinned INTEGER DEFAULT 0, failure_summary TEXT DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS site_credentials (
    id TEXT PRIMARY KEY, site_name TEXT NOT NULL, site_url TEXT NOT NULL DEFAULT '',
    username TEXT NOT NULL DEFAULT '', password TEXT NOT NULL DEFAULT '',
    notes TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS calendar_events (
    id TEXT PRIMARY KEY, type TEXT NOT NULL DEFAULT 'appointment', title TEXT NOT NULL,
    date TEXT NOT NULL DEFAULT '', end_date TEXT DEFAULT '', time TEXT DEFAULT '',
    location TEXT DEFAULT '', notes TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS portfolio_photos (
    id TEXT PRIMARY KEY, title TEXT DEFAULT '', description TEXT DEFAULT '',
    file_path TEXT NOT NULL, original_name TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS trip_itinerary (
    id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, day INTEGER NOT NULL DEFAULT 1,
    time TEXT DEFAULT '', activity TEXT NOT NULL, location TEXT DEFAULT '',
    notes TEXT DEFAULT '', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS finance_accounts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL,
    balance REAL DEFAULT 0, currency TEXT DEFAULT 'USD', color TEXT DEFAULT '#F59E0B',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS finance_transactions (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL, type TEXT NOT NULL,
    category TEXT NOT NULL, description TEXT NOT NULL, amount REAL NOT NULL,
    date TEXT NOT NULL, notes TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS scheduled_runs (
    id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, task TEXT NOT NULL,
    cron_expr TEXT NOT NULL, enabled INTEGER DEFAULT 1, last_run TEXT, next_run TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS workflows (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '',
    trigger_type TEXT NOT NULL DEFAULT 'manual', trigger_config TEXT DEFAULT '{}',
    input_schema TEXT DEFAULT '[]', enabled INTEGER DEFAULT 1,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS workflow_steps (
    id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, step_order INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', config TEXT NOT NULL DEFAULT '{}',
    on_failure TEXT NOT NULL DEFAULT 'stop', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS workflow_runs (
    id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running',
    inputs TEXT NOT NULL DEFAULT '{}', variables TEXT NOT NULL DEFAULT '{}',
    error TEXT DEFAULT '', started_at TEXT NOT NULL, completed_at TEXT DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS workflow_step_runs (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL, step_id TEXT NOT NULL,
    step_order INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
    output TEXT DEFAULT '{}', error TEXT DEFAULT '',
    started_at TEXT DEFAULT '', completed_at TEXT DEFAULT ''
  );
"#;

/// macOS app data directory: ~/Library/Application Support/com.webagent.app
pub fn app_data_dir() -> std::path::PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| "/tmp".into());
    std::path::PathBuf::from(home).join("Library/Application Support/com.webagent.app")
}

pub fn init_db(path: &str) -> Arc<Mutex<Connection>> {
    let conn = Connection::open(path).expect("Failed to open database");
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")
        .expect("Failed to set pragmas");
    conn.execute_batch(SCHEMA).expect("Failed to create schema");
    let _ = conn.execute("UPDATE agent_runs SET status='cancelled' WHERE status='running'", []);
    Arc::new(Mutex::new(conn))
}

pub fn query_rows(conn: &Connection, sql: &str, params: &[&dyn rusqlite::ToSql]) -> Vec<serde_json::Value> {
    let mut stmt = match conn.prepare(sql) {
        Ok(s) => s,
        Err(_) => return vec![],
    };
    let col_names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let rows = stmt.query_map(rusqlite::params_from_iter(params.iter()), |row| {
        let mut obj = serde_json::Map::new();
        for (i, name) in col_names.iter().enumerate() {
            let val: rusqlite::types::Value = row.get(i).unwrap_or(rusqlite::types::Value::Null);
            obj.insert(name.clone(), rusqlite_to_json(val));
        }
        Ok(serde_json::Value::Object(obj))
    });
    match rows {
        Ok(r) => r.filter_map(|v| v.ok()).collect(),
        Err(_) => vec![],
    }
}

fn rusqlite_to_json(v: rusqlite::types::Value) -> serde_json::Value {
    match v {
        rusqlite::types::Value::Null => serde_json::Value::Null,
        rusqlite::types::Value::Integer(i) => serde_json::Value::Number(i.into()),
        rusqlite::types::Value::Real(f) => {
            serde_json::Number::from_f64(f)
                .map(serde_json::Value::Number)
                .unwrap_or(serde_json::Value::Null)
        }
        rusqlite::types::Value::Text(s) => serde_json::Value::String(s),
        rusqlite::types::Value::Blob(b) => serde_json::Value::String(b64(&b)),
    }
}

pub fn b64(data: &[u8]) -> String {
    const C: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut r = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = if chunk.len() > 1 { chunk[1] as usize } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as usize } else { 0 };
        r.push(C[(b0 >> 2) & 0x3F] as char);
        r.push(C[((b0 << 4) | (b1 >> 4)) & 0x3F] as char);
        r.push(if chunk.len() > 1 { C[((b1 << 2) | (b2 >> 6)) & 0x3F] as char } else { '=' });
        r.push(if chunk.len() > 2 { C[b2 & 0x3F] as char } else { '=' });
    }
    r
}

pub fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}
