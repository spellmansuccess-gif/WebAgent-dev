use tauri::State;
use crate::db::{DbState, query_rows, now, new_id};

#[tauri::command]
pub fn get_calendar_events(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM calendar_events ORDER BY date ASC, time ASC", &[])
}

#[tauri::command]
pub fn create_calendar_event(
    state: State<DbState>, event_type: String, title: String, date: Option<String>,
    end_date: Option<String>, time: Option<String>, location: Option<String>, notes: Option<String>,
) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id(); let ts = now();
    db.execute(
        "INSERT INTO calendar_events (id,type,title,date,end_date,time,location,notes,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        rusqlite::params![id, event_type, title, date.unwrap_or_default(), end_date.unwrap_or_default(), time.unwrap_or_default(), location.unwrap_or_default(), notes.unwrap_or_default(), ts, ts],
    ).unwrap();
    id
}

#[tauri::command]
pub fn update_calendar_event(
    state: State<DbState>, id: String, event_type: Option<String>, title: Option<String>,
    date: Option<String>, end_date: Option<String>, time: Option<String>,
    location: Option<String>, notes: Option<String>,
) {
    let db = state.0.lock().unwrap();
    let mut sets = vec!["updated_at = ?1".to_string()];
    let ts = now();
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(ts)];
    if let Some(v) = event_type { sets.push(format!("type = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = title      { sets.push(format!("title = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = date       { sets.push(format!("date = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = end_date   { sets.push(format!("end_date = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = time       { sets.push(format!("time = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = location   { sets.push(format!("location = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = notes      { sets.push(format!("notes = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    params.push(Box::new(id.clone()));
    let sql = format!("UPDATE calendar_events SET {} WHERE id = ?{}", sets.join(", "), params.len());
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    db.execute(&sql, refs.as_slice()).unwrap();
}

#[tauri::command]
pub fn delete_calendar_event(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM trip_itinerary WHERE trip_id = ?1", rusqlite::params![id]).unwrap();
    db.execute("DELETE FROM calendar_events WHERE id = ?1", rusqlite::params![id]).unwrap();
}

// ── Itinerary ──────────────────────────────────────

#[tauri::command]
pub fn get_trip_itinerary(state: State<DbState>, trip_id: String) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM trip_itinerary WHERE trip_id = ?1 ORDER BY day ASC, time ASC, created_at ASC", &[&trip_id])
}

#[tauri::command]
pub fn create_itinerary_item(
    state: State<DbState>, trip_id: String, day: Option<i64>, time: Option<String>,
    activity: String, location: Option<String>, notes: Option<String>,
) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id();
    db.execute(
        "INSERT INTO trip_itinerary (id,trip_id,day,time,activity,location,notes,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        rusqlite::params![id, trip_id, day.unwrap_or(1), time.unwrap_or_default(), activity, location.unwrap_or_default(), notes.unwrap_or_default(), now()],
    ).unwrap();
    id
}

#[tauri::command]
pub fn update_itinerary_item(
    state: State<DbState>, id: String, day: Option<i64>, time: Option<String>,
    activity: Option<String>, location: Option<String>, notes: Option<String>,
) {
    let db = state.0.lock().unwrap();
    let mut sets: Vec<String> = vec![];
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![];
    if let Some(v) = day      { sets.push(format!("day = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = time     { sets.push(format!("time = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = activity { sets.push(format!("activity = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = location { sets.push(format!("location = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = notes    { sets.push(format!("notes = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if sets.is_empty() { return; }
    params.push(Box::new(id));
    let sql = format!("UPDATE trip_itinerary SET {} WHERE id = ?{}", sets.join(", "), params.len());
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    db.execute(&sql, refs.as_slice()).unwrap();
}

#[tauri::command]
pub fn delete_itinerary_item(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM trip_itinerary WHERE id = ?1", rusqlite::params![id]).unwrap();
}

#[tauri::command]
pub fn delete_itinerary_by_trip(state: State<DbState>, trip_id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM trip_itinerary WHERE trip_id = ?1", rusqlite::params![trip_id]).unwrap();
}
