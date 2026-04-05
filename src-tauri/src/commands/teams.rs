use tauri::State;
use crate::db::{DbState, query_rows, now, new_id};

#[tauri::command]
pub fn get_teams(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM teams ORDER BY name ASC", &[])
}

#[tauri::command]
pub fn create_team(state: State<DbState>, name: String, description: Option<String>) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id(); let ts = now();
    db.execute(
        "INSERT INTO teams (id,name,description,created_at,updated_at) VALUES (?1,?2,?3,?4,?5)",
        rusqlite::params![id, name, description.unwrap_or_default(), ts, ts],
    ).unwrap();
    id
}

#[tauri::command]
pub fn update_team(state: State<DbState>, id: String, name: Option<String>, description: Option<String>) {
    let db = state.0.lock().unwrap();
    let mut sets = vec!["updated_at = ?1".to_string()];
    let ts = now();
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(ts)];
    if let Some(v) = name        { sets.push(format!("name = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = description { sets.push(format!("description = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    params.push(Box::new(id));
    let sql = format!("UPDATE teams SET {} WHERE id = ?{}", sets.join(", "), params.len());
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    db.execute(&sql, refs.as_slice()).unwrap();
}

#[tauri::command]
pub fn delete_team(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM team_members WHERE team_id = ?1", rusqlite::params![id]).unwrap();
    db.execute("DELETE FROM teams WHERE id = ?1", rusqlite::params![id]).unwrap();
}

#[tauri::command]
pub fn get_team_members(state: State<DbState>, team_id: String) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM team_members WHERE team_id = ?1 ORDER BY name ASC", &[&team_id])
}

#[tauri::command]
pub fn add_team_member(
    state: State<DbState>, team_id: String, name: String, role: String,
    email: Option<String>, status: Option<String>,
) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id();
    db.execute(
        "INSERT INTO team_members (id,team_id,name,role,email,status,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7)",
        rusqlite::params![id, team_id, name, role, email.unwrap_or_default(), status.unwrap_or_else(|| "active".into()), now()],
    ).unwrap();
    id
}

#[tauri::command]
pub fn remove_team_member(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM team_members WHERE id = ?1", rusqlite::params![id]).unwrap();
}
