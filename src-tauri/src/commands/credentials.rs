use tauri::State;
use crate::db::{DbState, query_rows, now, new_id};

#[tauri::command]
pub fn get_credentials(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM site_credentials ORDER BY site_name ASC", &[])
}

#[tauri::command]
pub fn create_credential(
    state: State<DbState>, site_name: String, site_url: Option<String>,
    username: Option<String>, password: Option<String>, notes: Option<String>,
) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id(); let ts = now();
    db.execute(
        "INSERT INTO site_credentials (id,site_name,site_url,username,password,notes,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        rusqlite::params![id, site_name, site_url.unwrap_or_default(), username.unwrap_or_default(), password.unwrap_or_default(), notes.unwrap_or_default(), ts, ts],
    ).unwrap();
    id
}

#[tauri::command]
pub fn update_credential(
    state: State<DbState>, id: String, site_name: Option<String>, site_url: Option<String>,
    username: Option<String>, password: Option<String>, notes: Option<String>,
) {
    let db = state.0.lock().unwrap();
    let mut sets = vec!["updated_at = ?1".to_string()];
    let ts = now();
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(ts)];
    if let Some(v) = site_name { sets.push(format!("site_name = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = site_url  { sets.push(format!("site_url = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = username  { sets.push(format!("username = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = password  { sets.push(format!("password = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = notes     { sets.push(format!("notes = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    params.push(Box::new(id));
    let sql = format!("UPDATE site_credentials SET {} WHERE id = ?{}", sets.join(", "), params.len());
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    db.execute(&sql, refs.as_slice()).unwrap();
}

#[tauri::command]
pub fn delete_credential(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM site_credentials WHERE id = ?1", rusqlite::params![id]).unwrap();
}
