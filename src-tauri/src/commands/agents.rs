use tauri::State;
use crate::db::{DbState, query_rows, now, new_id};

#[tauri::command]
pub fn get_agent_configs(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM agent_configs ORDER BY created_at DESC", &[])
}

#[tauri::command]
pub fn create_agent_config(
    state: State<DbState>,
    name: String,
    r#type: String,
    capabilities: Option<String>,
    system_prompt: Option<String>,
) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id();
    let ts = now();
    db.execute(
        "INSERT INTO agent_configs (id,name,type,capabilities,system_prompt,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7)",
        rusqlite::params![id, name, r#type, capabilities.unwrap_or_else(|| "[]".into()), system_prompt.unwrap_or_default(), ts, ts],
    ).unwrap();
    id
}

#[tauri::command]
pub fn update_agent_config(
    state: State<DbState>,
    id: String,
    name: Option<String>,
    r#type: Option<String>,
    capabilities: Option<String>,
    system_prompt: Option<String>,
) {
    let db = state.0.lock().unwrap();
    let mut sets = vec!["updated_at = ?1".to_string()];
    let ts = now();
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(ts)];
    if let Some(v) = name       { sets.push(format!("name = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = r#type     { sets.push(format!("type = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = capabilities { sets.push(format!("capabilities = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = system_prompt { sets.push(format!("system_prompt = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    params.push(Box::new(id));
    let sql = format!("UPDATE agent_configs SET {} WHERE id = ?{}", sets.join(", "), params.len());
    let param_refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    db.execute(&sql, param_refs.as_slice()).unwrap();
}

#[tauri::command]
pub fn delete_agent_config(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM agent_configs WHERE id = ?1", rusqlite::params![id]).unwrap();
}

#[tauri::command]
pub fn get_agent_runs(state: State<DbState>, agent_id: String) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM agent_runs WHERE agent_id = ?1 ORDER BY created_at DESC LIMIT 50", &[&agent_id])
}

#[tauri::command]
pub fn get_recent_runs(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM agent_runs ORDER BY created_at DESC LIMIT 20", &[])
}

#[tauri::command]
pub fn delete_run(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM agent_runs WHERE id = ?1", rusqlite::params![id]).unwrap();
}

#[tauri::command]
pub fn clear_all_runs(state: State<DbState>) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM agent_runs", []).unwrap();
}

#[tauri::command]
pub fn toggle_pin(state: State<DbState>, run_id: String, pinned: i64) {
    let db = state.0.lock().unwrap();
    let next = if pinned != 0 { 0i64 } else { 1i64 };
    db.execute("UPDATE agent_runs SET pinned=?1 WHERE id=?2", rusqlite::params![next, run_id]).unwrap();
}
