use tauri::{AppHandle, Emitter, State};
use std::sync::Mutex;
use std::collections::HashMap;
use crate::db::{DbState, now};

pub struct ActiveRunsState(pub Mutex<HashMap<String, tokio::sync::oneshot::Sender<()>>>);

#[tauri::command]
pub async fn run_agent(
    app: AppHandle,
    db_state: State<'_, DbState>,
    active_runs: State<'_, ActiveRunsState>,
    agent_id: String,
    agent_name: String,
    system_prompt: String,
    capabilities: Vec<String>,
    input: String,
    run_id: String,
) -> Result<String, String> {
    // Get API key from settings
    let data_dir = crate::db::app_data_dir();
    let settings_path = data_dir.join("settings.json");
    let api_key: String = if settings_path.exists() {
        std::fs::read_to_string(&settings_path)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| v.get("anthropicApiKey").and_then(|k| k.as_str()).map(|s| s.to_string()))
            .unwrap_or_default()
    } else {
        String::new()
    };

    if api_key.is_empty() {
        app.emit("agent:runError", serde_json::json!({ "runId": run_id, "error": "API key not set." })).ok();
        return Ok(run_id);
    }

    // Insert run record
    {
        let db = db_state.0.lock().unwrap();
        db.execute(
            "INSERT INTO agent_runs (id,agent_id,input,output,status,tokens_input,tokens_output,latency_ms,error,created_at) VALUES (?1,?2,?3,'','running',0,0,0,'',?4)",
            rusqlite::params![run_id, agent_id, input, now()],
        ).unwrap();
    }

    let (cancel_tx, mut cancel_rx) = tokio::sync::oneshot::channel::<()>();
    {
        active_runs.0.lock().unwrap().insert(run_id.clone(), cancel_tx);
    }

    let app_clone = app.clone();
    let run_id_clone = run_id.clone();
    let db_arc = std::sync::Arc::clone(&db_state.0);

    tokio::spawn(async move {
        let cap_list = if !capabilities.is_empty() {
            format!("\n\nEnabled capabilities: {}.", capabilities.join(", "))
        } else {
            String::new()
        };
        let full_system = format!(
            "{}{}",
            if system_prompt.is_empty() { format!("You are {}, a helpful AI agent.", agent_name) } else { system_prompt },
            cap_list
        );

        let client = reqwest::Client::new();
        let start = std::time::Instant::now();
        let mut full_output = String::new();
        let mut total_in = 0u64;
        let mut total_out = 0u64;

        let body = serde_json::json!({
            "model": "claude-sonnet-4-6",
            "max_tokens": 4096,
            "system": full_system,
            "stream": true,
            "messages": [{ "role": "user", "content": input }]
        });

        let response = client
            .post("https://api.anthropic.com/v1/messages")
            .header("x-api-key", &api_key)
            .header("anthropic-version", "2023-06-01")
            .header("content-type", "application/json")
            .json(&body)
            .send()
            .await;

        match response {
            Ok(resp) => {
                use futures_util::StreamExt;
                let mut stream = resp.bytes_stream();
                let mut buf = String::new();

                loop {
                    tokio::select! {
                        _ = &mut cancel_rx => {
                            let latency = start.elapsed().as_millis() as i64;
                            let db = db_arc.lock().unwrap();
                            db.execute(
                                "UPDATE agent_runs SET output=?1,status='cancelled',latency_ms=?2 WHERE id=?3",
                                rusqlite::params![full_output, latency, run_id_clone],
                            ).unwrap();
                            app_clone.emit("agent:runComplete", serde_json::json!({
                                "runId": run_id_clone, "tokensIn": 0, "tokensOut": 0, "latency": latency
                            })).ok();
                            return;
                        }
                        chunk = stream.next() => {
                            match chunk {
                                None => break,
                                Some(Err(_)) => break,
                                Some(Ok(bytes)) => {
                                    buf.push_str(&String::from_utf8_lossy(&bytes));
                                    while let Some(pos) = buf.find('\n') {
                                        let line = buf[..pos].trim().to_string();
                                        buf = buf[pos + 1..].to_string();
                                        if line.starts_with("data: ") {
                                            let data = &line[6..];
                                            if data == "[DONE]" { continue; }
                                            if let Ok(event) = serde_json::from_str::<serde_json::Value>(data) {
                                                let ev_type = event.get("type").and_then(|t| t.as_str()).unwrap_or("");
                                                if ev_type == "content_block_delta" {
                                                    if let Some(delta) = event.get("delta") {
                                                        if delta.get("type").and_then(|t| t.as_str()) == Some("text_delta") {
                                                            if let Some(text) = delta.get("text").and_then(|t| t.as_str()) {
                                                                full_output.push_str(text);
                                                                app_clone.emit("agent:runChunk", serde_json::json!({
                                                                    "runId": run_id_clone, "text": text
                                                                })).ok();
                                                            }
                                                        }
                                                    }
                                                } else if ev_type == "message_delta" {
                                                    if let Some(usage) = event.get("usage") {
                                                        total_out += usage.get("output_tokens").and_then(|t| t.as_u64()).unwrap_or(0);
                                                    }
                                                } else if ev_type == "message_start" {
                                                    if let Some(msg) = event.get("message") {
                                                        if let Some(usage) = msg.get("usage") {
                                                            total_in += usage.get("input_tokens").and_then(|t| t.as_u64()).unwrap_or(0);
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                let latency = start.elapsed().as_millis() as i64;
                {
                    let db = db_arc.lock().unwrap();
                    db.execute(
                        "UPDATE agent_runs SET output=?1,status='completed',tokens_input=?2,tokens_output=?3,latency_ms=?4 WHERE id=?5",
                        rusqlite::params![full_output, total_in as i64, total_out as i64, latency, run_id_clone],
                    ).unwrap();
                }
                app_clone.emit("agent:runComplete", serde_json::json!({
                    "runId": run_id_clone, "tokensIn": total_in, "tokensOut": total_out, "latency": latency
                })).ok();
            }
            Err(e) => {
                let latency = start.elapsed().as_millis() as i64;
                let err_msg = e.to_string();
                {
                    let db = db_arc.lock().unwrap();
                    db.execute(
                        "UPDATE agent_runs SET status='error',error=?1,latency_ms=?2 WHERE id=?3",
                        rusqlite::params![err_msg, latency, run_id_clone],
                    ).unwrap();
                }
                app_clone.emit("agent:runError", serde_json::json!({ "runId": run_id_clone, "error": err_msg })).ok();
            }
        }
    });

    Ok(run_id)
}

#[tauri::command]
pub fn cancel_run(active_runs: State<'_, ActiveRunsState>, run_id: String) {
    if let Some(tx) = active_runs.0.lock().unwrap().remove(&run_id) {
        let _ = tx.send(());
    }
}
