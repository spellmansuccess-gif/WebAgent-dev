use tauri::State;
use crate::db::{DbState, query_rows, now, new_id};

fn recalc_balance(db: &rusqlite::Connection, account_id: &str) {
    db.execute(
        "UPDATE finance_accounts SET balance = (
            SELECT COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE -amount END), 0)
            FROM finance_transactions WHERE account_id = ?1
        ), updated_at = ?2 WHERE id = ?1",
        rusqlite::params![account_id, now()],
    ).unwrap();
}

#[tauri::command]
pub fn get_finance_accounts(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM finance_accounts ORDER BY name ASC", &[])
}

#[tauri::command]
pub fn create_finance_account(
    state: State<DbState>, name: String, account_type: String,
    balance: Option<f64>, currency: Option<String>, color: Option<String>,
) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id(); let ts = now();
    db.execute(
        "INSERT INTO finance_accounts (id,name,type,balance,currency,color,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        rusqlite::params![id, name, account_type, balance.unwrap_or(0.0), currency.unwrap_or_else(|| "USD".into()), color.unwrap_or_else(|| "#F59E0B".into()), ts, ts],
    ).unwrap();
    id
}

#[tauri::command]
pub fn update_finance_account(
    state: State<DbState>, id: String, name: Option<String>, account_type: Option<String>,
    currency: Option<String>, color: Option<String>,
) {
    let db = state.0.lock().unwrap();
    let mut sets = vec!["updated_at = ?1".to_string()];
    let ts = now();
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(ts)];
    if let Some(v) = name         { sets.push(format!("name = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = account_type { sets.push(format!("type = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = currency     { sets.push(format!("currency = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = color        { sets.push(format!("color = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    params.push(Box::new(id));
    let sql = format!("UPDATE finance_accounts SET {} WHERE id = ?{}", sets.join(", "), params.len());
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    db.execute(&sql, refs.as_slice()).unwrap();
}

#[tauri::command]
pub fn delete_finance_account(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    db.execute("DELETE FROM finance_transactions WHERE account_id = ?1", rusqlite::params![id]).unwrap();
    db.execute("DELETE FROM finance_accounts WHERE id = ?1", rusqlite::params![id]).unwrap();
}

#[tauri::command]
pub fn get_finance_transactions(state: State<DbState>) -> Vec<serde_json::Value> {
    let db = state.0.lock().unwrap();
    query_rows(&db, "SELECT * FROM finance_transactions ORDER BY date DESC", &[])
}

#[tauri::command]
pub fn create_finance_transaction(
    state: State<DbState>, account_id: String, tx_type: String, category: String,
    description: String, amount: f64, date: String, notes: Option<String>,
) -> String {
    let db = state.0.lock().unwrap();
    let id = new_id(); let ts = now();
    db.execute(
        "INSERT INTO finance_transactions (id,account_id,type,category,description,amount,date,notes,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        rusqlite::params![id, account_id, tx_type, category, description, amount, date, notes.unwrap_or_default(), ts, ts],
    ).unwrap();
    recalc_balance(&db, &db.query_row("SELECT account_id FROM finance_transactions WHERE id=?1", rusqlite::params![id], |r| r.get::<_, String>(0)).unwrap_or_default());
    id
}

#[tauri::command]
pub fn update_finance_transaction(
    state: State<DbState>, id: String, account_id: Option<String>, tx_type: Option<String>,
    category: Option<String>, description: Option<String>, amount: Option<f64>,
    date: Option<String>, notes: Option<String>,
) {
    let db = state.0.lock().unwrap();
    let old_account: String = db.query_row(
        "SELECT account_id FROM finance_transactions WHERE id=?1", rusqlite::params![id], |r| r.get(0)
    ).unwrap_or_default();
    let mut sets = vec!["updated_at = ?1".to_string()];
    let ts = now();
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(ts)];
    if let Some(v) = account_id.clone() { sets.push(format!("account_id = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = tx_type    { sets.push(format!("type = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = category   { sets.push(format!("category = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = description{ sets.push(format!("description = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = amount     { sets.push(format!("amount = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = date       { sets.push(format!("date = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    if let Some(v) = notes      { sets.push(format!("notes = ?{}", params.len() + 1)); params.push(Box::new(v)); }
    params.push(Box::new(id.clone()));
    let sql = format!("UPDATE finance_transactions SET {} WHERE id = ?{}", sets.join(", "), params.len());
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    db.execute(&sql, refs.as_slice()).unwrap();
    recalc_balance(&db, &old_account);
    if let Some(new_acc) = account_id {
        if new_acc != old_account { recalc_balance(&db, &new_acc); }
    }
}

#[tauri::command]
pub fn delete_finance_transaction(state: State<DbState>, id: String) {
    let db = state.0.lock().unwrap();
    let account_id: String = db.query_row(
        "SELECT account_id FROM finance_transactions WHERE id=?1", rusqlite::params![id], |r| r.get(0)
    ).unwrap_or_default();
    db.execute("DELETE FROM finance_transactions WHERE id = ?1", rusqlite::params![id]).unwrap();
    if !account_id.is_empty() { recalc_balance(&db, &account_id); }
}
