use tauri::State;
use std::path::Path;
use crate::db::{DbState, query_rows, now, new_id, b64, app_data_dir};

#[tauri::command]
pub fn get_portfolio_photos(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM portfolio_photos ORDER BY created_at DESC", &[])
}

#[tauri::command]
pub fn add_portfolio_photo(state: State<DbState>, src_path: String) -> Result<serde_json::Value, String> {
    let db = state.0.lock().unwrap();
    let src = Path::new(&src_path);
    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("jpg");
    let id = new_id();
    let dest_dir = app_data_dir().join("portfolio");
    std::fs::create_dir_all(&dest_dir).map_err(|e| e.to_string())?;
    let dest = dest_dir.join(format!("{}.{}", id, ext));
    std::fs::copy(src, &dest).map_err(|e| e.to_string())?;

    let original_name = src.file_name().and_then(|n| n.to_str()).unwrap_or("photo").to_string();
    let title = src.file_stem().and_then(|n| n.to_str()).unwrap_or("photo").to_string();
    let file_path = dest.to_string_lossy().to_string();
    let ts = now();
    db.execute(
        "INSERT INTO portfolio_photos (id,title,description,file_path,original_name,created_at) VALUES (?1,?2,'',?3,?4,?5)",
        rusqlite::params![id, title, file_path, original_name, ts],
    ).map_err(|e| e.to_string())?;
    Ok(serde_json::json!({
        "id": id, "title": title, "description": "",
        "file_path": file_path, "original_name": original_name, "created_at": ts
    }))
}

#[tauri::command]
pub fn read_portfolio_photo(state: State<DbState>, id: String) -> Option<String> {
    let db = state.0.lock().unwrap();
    let rows = query_rows(&db, "SELECT file_path FROM portfolio_photos WHERE id = ?1", &[&id]);
    let file_path = rows.first()?.get("file_path")?.as_str()?.to_string();
    if !Path::new(&file_path).exists() { return None; }
    let ext = Path::new(&file_path).extension().and_then(|e| e.to_str()).unwrap_or("jpg");
    let mime = match ext { "png" => "image/png", "gif" => "image/gif", "webp" => "image/webp", _ => "image/jpeg" };
    let data = std::fs::read(&file_path).ok()?;
    Some(format!("data:{};base64,{}", mime, b64(&data)))
}

#[tauri::command]
pub fn delete_portfolio_photo(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    let rows = query_rows(&db, "SELECT file_path FROM portfolio_photos WHERE id = ?1", &[&id]);
    if let Some(row) = rows.first() {
        if let Some(fp) = row.get("file_path").and_then(|v| v.as_str()) {
            let _ = std::fs::remove_file(fp);
        }
    }
    db.execute("DELETE FROM portfolio_photos WHERE id = ?1", rusqlite::params![id]).unwrap();
}
