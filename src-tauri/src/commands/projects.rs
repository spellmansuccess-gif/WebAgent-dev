use tauri::State;
use crate::db::{DbState, query_rows, now, new_id};

#[tauri::command]
pub fn get_projects(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM projects ORDER BY created_at DESC", &[])
}

#[tauri::command]
pub fn create_project(state: State<DbState>, name: String, description: Option<String>) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id(); let ts = now();
    db.execute(
        "INSERT INTO projects (id,name,description,status,created_at,updated_at) VALUES (?1,?2,?3,'active',?4,?5)",
        rusqlite::params![id, name, description.unwrap_or_default(), ts, ts],
    ).unwrap();
    id
}

#[tauri::command]
pub fn update_project(
    state: State<DbState>, id: String, name: Option<String>,
    description: Option<String>, status: Option<String>, team_id: Option<String>,
) {
    let db = state.0.lock().unwrap();
    let mut sets = vec!["updated_at = ?1".to_string()];
    let ts = now();
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(ts)];
    if let Some(v) = name        { sets.push(format!("name = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = description { sets.push(format!("description = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = status      { sets.push(format!("status = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = team_id     { sets.push(format!("team_id = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    params.push(Box::new(id));
    let sql = format!("UPDATE projects SET {} WHERE id = ?{}", sets.join(", "), params.len());
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    db.execute(&sql, refs.as_slice()).unwrap();
}

#[tauri::command]
pub fn delete_project(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM projects WHERE id = ?1", rusqlite::params![id]).unwrap();
}
