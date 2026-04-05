use tauri::State;
use crate::db::{DbState, query_rows, now, new_id};

#[tauri::command]
pub fn get_courses(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM courses ORDER BY created_at DESC", &[])
}

#[tauri::command]
pub fn create_course(
    state: State<DbState>, title: String, description: Option<String>,
    category: Option<String>, difficulty: Option<String>,
) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id(); let ts = now();
    db.execute(
        "INSERT INTO courses (id,title,description,category,difficulty,status,progress,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,'not_started',0,?6,?7)",
        rusqlite::params![id, title, description.unwrap_or_default(), category.unwrap_or_default(), difficulty.unwrap_or_else(|| "beginner".into()), ts, ts],
    ).unwrap();
    id
}

#[tauri::command]
pub fn update_course(
    state: State<DbState>, id: String, title: Option<String>, description: Option<String>,
    category: Option<String>, difficulty: Option<String>, status: Option<String>, progress: Option<i64>,
) {
    let db = state.0.lock().unwrap();
    let mut sets = vec!["updated_at = ?1".to_string()];
    let ts = now();
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(ts)];
    if let Some(v) = title       { sets.push(format!("title = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = description { sets.push(format!("description = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = category    { sets.push(format!("category = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = difficulty  { sets.push(format!("difficulty = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = status      { sets.push(format!("status = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = progress    { sets.push(format!("progress = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    params.push(Box::new(id));
    let sql = format!("UPDATE courses SET {} WHERE id = ?{}", sets.join(", "), params.len());
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    db.execute(&sql, refs.as_slice()).unwrap();
}

#[tauri::command]
pub fn delete_course(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM courses WHERE id = ?1", rusqlite::params![id]).unwrap();
}
