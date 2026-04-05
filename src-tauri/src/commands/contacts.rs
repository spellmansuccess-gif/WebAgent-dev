use tauri::State;
use crate::db::{DbState, query_rows, now, new_id};

#[tauri::command]
pub fn get_contacts(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM contacts ORDER BY name ASC", &[])
}

#[tauri::command]
pub fn create_contact(
    state: State<DbState>, name: String, email: Option<String>,
    phone: Option<String>, role: Option<String>, notes: Option<String>,
) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id(); let ts = now();
    db.execute(
        "INSERT INTO contacts (id,name,email,phone,role,notes,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        rusqlite::params![id, name, email.unwrap_or_default(), phone.unwrap_or_default(), role.unwrap_or_default(), notes.unwrap_or_default(), ts, ts],
    ).unwrap();
    id
}

#[tauri::command]
pub fn update_contact(
    state: State<DbState>, id: String, name: Option<String>, email: Option<String>,
    phone: Option<String>, role: Option<String>, notes: Option<String>,
) {
    let db = state.0.lock().unwrap();
    let mut sets = vec!["updated_at = ?1".to_string()];
    let ts = now();
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(ts)];
    if let Some(v) = name  { sets.push(format!("name = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = email { sets.push(format!("email = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = phone { sets.push(format!("phone = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = role  { sets.push(format!("role = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = notes { sets.push(format!("notes = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    params.push(Box::new(id));
    let sql = format!("UPDATE contacts SET {} WHERE id = ?{}", sets.join(", "), params.len());
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    db.execute(&sql, refs.as_slice()).unwrap();
}

#[tauri::command]
pub fn delete_contact(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM contacts WHERE id = ?1", rusqlite::params![id]).unwrap();
}
