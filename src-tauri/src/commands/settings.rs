use crate::db::app_data_dir;

fn settings_path() -> std::path::PathBuf {
    app_data_dir().join("settings.json")
}

#[tauri::command]
pub fn get_settings() -> serde_json::Value {
    let path = settings_path();
    if path.exists() {
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(v) = serde_json::from_str(&content) {
                return v;
            }
        }
    }
    serde_json::json!({})
}

#[tauri::command]
pub fn save_settings(updates: serde_json::Value) {
    let path = settings_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut current = get_settings();
    if let (Some(obj), Some(upd)) = (current.as_object_mut(), updates.as_object()) {
        for (k, v) in upd {
            obj.insert(k.clone(), v.clone());
        }
    }
    let _ = std::fs::write(&path, serde_json::to_string_pretty(&current).unwrap_or_default());
}
