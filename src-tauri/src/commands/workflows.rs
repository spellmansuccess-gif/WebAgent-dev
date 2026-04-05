use tauri::State;
use crate::db::{DbState, query_rows, now, new_id};

#[tauri::command]
pub fn get_workflows(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM workflows ORDER BY created_at DESC", &[])
}

#[tauri::command]
pub fn get_workflow(state: State<DbState>, id: String) -> Option<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM workflows WHERE id=?1", &[&id]).into_iter().next()
}

#[tauri::command]
pub fn create_workflow(
    state: State<DbState>, name: String, description: Option<String>,
    trigger_type: Option<String>, trigger_config: Option<String>, input_schema: Option<String>,
) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id(); let ts = now();
    db.execute(
        "INSERT INTO workflows (id,name,description,trigger_type,trigger_config,input_schema,enabled,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,1,?7,?8)",
        rusqlite::params![id, name, description.unwrap_or_default(), trigger_type.unwrap_or_else(|| "manual".into()), trigger_config.unwrap_or_else(|| "{}".into()), input_schema.unwrap_or_else(|| "[]".into()), ts, ts],
    ).unwrap();
    id
}

#[tauri::command]
pub fn update_workflow(
    state: State<DbState>, id: String, name: Option<String>, description: Option<String>,
    trigger_type: Option<String>, trigger_config: Option<String>,
    input_schema: Option<String>, enabled: Option<i64>,
) {
    let db = state.0.lock().unwrap();
    let mut sets = vec!["updated_at = ?1".to_string()];
    let ts = now();
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(ts)];
    if let Some(v) = name          { sets.push(format!("name = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = description   { sets.push(format!("description = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = trigger_type  { sets.push(format!("trigger_type = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = trigger_config{ sets.push(format!("trigger_config = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = input_schema  { sets.push(format!("input_schema = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = enabled       { sets.push(format!("enabled = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    params.push(Box::new(id));
    let sql = format!("UPDATE workflows SET {} WHERE id = ?{}", sets.join(", "), params.len());
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    db.execute(&sql, refs.as_slice()).unwrap();
}

#[tauri::command]
pub fn delete_workflow(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM workflow_steps WHERE workflow_id=?1", rusqlite::params![id]).unwrap();
    db.execute("DELETE FROM workflows WHERE id=?1", rusqlite::params![id]).unwrap();
}

#[tauri::command]
pub fn get_workflow_steps(state: State<DbState>, workflow_id: String) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM workflow_steps WHERE workflow_id=?1 ORDER BY step_order ASC", &[&workflow_id])
}

#[tauri::command]
pub fn add_workflow_step(
    state: State<DbState>, workflow_id: String, step_type: String,
    label: Option<String>, config: Option<String>, on_failure: Option<String>,
) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id(); let ts = now();
    let max_order: i64 = db.query_row(
        "SELECT COALESCE(MAX(step_order), -1) FROM workflow_steps WHERE workflow_id=?1",
        rusqlite::params![workflow_id], |r| r.get(0)
    ).unwrap_or(-1);
    db.execute(
        "INSERT INTO workflow_steps (id,workflow_id,step_order,type,label,config,on_failure,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
        rusqlite::params![id, workflow_id, max_order + 1, step_type, label.unwrap_or_default(), config.unwrap_or_else(|| "{}".into()), on_failure.unwrap_or_else(|| "stop".into()), ts, ts],
    ).unwrap();
    id
}

#[tauri::command]
pub fn update_workflow_step(
    state: State<DbState>, id: String, step_type: Option<String>, label: Option<String>,
    config: Option<String>, on_failure: Option<String>, step_order: Option<i64>,
) {
    let db = state.0.lock().unwrap();
    let mut sets = vec!["updated_at = ?1".to_string()];
    let ts = now();
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(ts)];
    if let Some(v) = step_type  { sets.push(format!("type = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = label      { sets.push(format!("label = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = config     { sets.push(format!("config = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = on_failure { sets.push(format!("on_failure = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = step_order { sets.push(format!("step_order = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    params.push(Box::new(id));
    let sql = format!("UPDATE workflow_steps SET {} WHERE id = ?{}", sets.join(", "), params.len());
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    db.execute(&sql, refs.as_slice()).unwrap();
}

#[tauri::command]
pub fn delete_workflow_step(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM workflow_steps WHERE id=?1", rusqlite::params![id]).unwrap();
}

#[tauri::command]
pub fn reorder_workflow_steps(state: State<DbState>, ordered_ids: Vec<String>) {
    let db = state.0.lock().unwrap();
    let ts = now();
    for (idx, id) in ordered_ids.iter().enumerate() {
        db.execute(
            "UPDATE workflow_steps SET step_order=?1, updated_at=?2 WHERE id=?3",
            rusqlite::params![idx as i64, ts, id],
        ).unwrap();
    }
}

#[tauri::command]
pub fn get_workflow_runs(state: State<DbState>, workflow_id: String) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM workflow_runs WHERE workflow_id=?1 ORDER BY started_at DESC LIMIT 50", &[&workflow_id])
}

#[tauri::command]
pub fn get_workflow_step_runs(state: State<DbState>, run_id: String) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM workflow_step_runs WHERE run_id=?1 ORDER BY step_order ASC", &[&run_id])
}
