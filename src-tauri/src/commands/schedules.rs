use tauri::State;
use crate::db::{DbState, query_rows, now, new_id};

#[tauri::command]
pub fn get_schedules(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM scheduled_runs ORDER BY created_at DESC", &[])
}

#[tauri::command]
pub fn create_schedule(
    state: State<DbState>, agent_id: String, task: String,
    cron_expr: Option<String>, enabled: Option<i64>,
) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id();
    db.execute(
        "INSERT INTO scheduled_runs (id,agent_id,task,cron_expr,enabled,last_run,next_run,created_at) VALUES (?1,?2,?3,?4,?5,NULL,NULL,?6)",
        rusqlite::params![id, agent_id, task, cron_expr.unwrap_or_else(|| "daily".into()), enabled.unwrap_or(1), now()],
    ).unwrap();
    id
}

#[tauri::command]
pub fn delete_schedule(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM scheduled_runs WHERE id = ?1", rusqlite::params![id]).unwrap();
}
