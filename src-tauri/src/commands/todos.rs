use tauri::State;
use crate::db::{DbState, query_rows, now, new_id};

#[tauri::command]
pub fn get_tasks(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM todo_tasks ORDER BY completed ASC, created_at DESC", &[])
}

#[tauri::command]
pub fn create_task(
    state: State<DbState>, title: String, description: Option<String>,
    priority: Option<String>, due_date: Option<String>, project_id: Option<String>,
) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id(); let ts = now();
    db.execute(
        "INSERT INTO todo_tasks (id,title,description,completed,priority,due_date,project_id,created_at,updated_at) VALUES (?1,?2,?3,0,?4,?5,?6,?7,?8)",
        rusqlite::params![id, title, description.unwrap_or_default(), priority.unwrap_or_else(|| "medium".into()), due_date.unwrap_or_default(), project_id.unwrap_or_default(), ts, ts],
    ).unwrap();
    id
}

#[tauri::command]
pub fn update_task(
    state: State<DbState>, id: String, title: Option<String>, description: Option<String>,
    completed: Option<i64>, priority: Option<String>, due_date: Option<String>, project_id: Option<String>,
) {
    let db = state.0.lock().unwrap();
    let mut sets = vec!["updated_at = ?1".to_string()];
    let ts = now();
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(ts)];
    if let Some(v) = title       { sets.push(format!("title = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = description { sets.push(format!("description = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = completed   { sets.push(format!("completed = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = priority    { sets.push(format!("priority = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = due_date    { sets.push(format!("due_date = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = project_id  { sets.push(format!("project_id = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    params.push(Box::new(id));
    let sql = format!("UPDATE todo_tasks SET {} WHERE id = ?{}", sets.join(", "), params.len());
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    db.execute(&sql, refs.as_slice()).unwrap();
}

#[tauri::command]
pub fn delete_task(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM todo_tasks WHERE id = ?1", rusqlite::params![id]).unwrap();
}

#[tauri::command]
pub fn toggle_task(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    let current: i64 = db.query_row(
        "SELECT completed FROM todo_tasks WHERE id = ?1", rusqlite::params![id], |r| r.get(0)
    ).unwrap_or(0);
    db.execute(
        "UPDATE todo_tasks SET completed = ?1, updated_at = ?2 WHERE id = ?3",
        rusqlite::params![if current != 0 { 0i64 } else { 1i64 }, now(), id],
    ).unwrap();
}
