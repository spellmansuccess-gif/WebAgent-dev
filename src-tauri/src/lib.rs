mod db;
mod commands;

use db::{DbState, init_db, app_data_dir};
use commands::ai::ActiveRunsState;
use std::sync::Mutex;
use std::collections::HashMap;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let data_dir = app_data_dir();
    std::fs::create_dir_all(&data_dir).expect("Failed to create data dir");
    let db_path = data_dir.join("webagent.db");
    let db_arc = init_db(&db_path.to_string_lossy());

    tauri::Builder::default()
        .manage(DbState(db_arc))
        .manage(ActiveRunsState(Mutex::new(HashMap::new())))
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::agents::get_agent_configs,
            commands::agents::create_agent_config,
            commands::agents::update_agent_config,
            commands::agents::delete_agent_config,
            commands::agents::get_agent_runs,
            commands::agents::get_recent_runs,
            commands::agents::delete_run,
            commands::agents::clear_all_runs,
            commands::agents::toggle_pin,
            commands::teams::get_teams,
            commands::teams::create_team,
            commands::teams::update_team,
            commands::teams::delete_team,
            commands::teams::get_team_members,
            commands::teams::add_team_member,
            commands::teams::remove_team_member,
            commands::contacts::get_contacts,
            commands::contacts::create_contact,
            commands::contacts::update_contact,
            commands::contacts::delete_contact,
            commands::courses::get_courses,
            commands::courses::create_course,
            commands::courses::update_course,
            commands::courses::delete_course,
            commands::projects::get_projects,
            commands::projects::create_project,
            commands::projects::update_project,
            commands::projects::delete_project,
            commands::todos::get_tasks,
            commands::todos::create_task,
            commands::todos::update_task,
            commands::todos::delete_task,
            commands::todos::toggle_task,
            commands::credentials::get_credentials,
            commands::credentials::create_credential,
            commands::credentials::update_credential,
            commands::credentials::delete_credential,
            commands::calendar::get_calendar_events,
            commands::calendar::create_calendar_event,
            commands::calendar::update_calendar_event,
            commands::calendar::delete_calendar_event,
            commands::calendar::get_trip_itinerary,
            commands::calendar::create_itinerary_item,
            commands::calendar::update_itinerary_item,
            commands::calendar::delete_itinerary_item,
            commands::calendar::delete_itinerary_by_trip,
            commands::portfolio::get_portfolio_photos,
            commands::portfolio::add_portfolio_photo,
            commands::portfolio::read_portfolio_photo,
            commands::portfolio::delete_portfolio_photo,
            commands::finance::get_finance_accounts,
            commands::finance::create_finance_account,
            commands::finance::update_finance_account,
            commands::finance::delete_finance_account,
            commands::finance::get_finance_transactions,
            commands::finance::create_finance_transaction,
            commands::finance::update_finance_transaction,
            commands::finance::delete_finance_transaction,
            commands::schedules::get_schedules,
            commands::schedules::create_schedule,
            commands::schedules::delete_schedule,
            commands::workflows::get_workflows,
            commands::workflows::get_workflow,
            commands::workflows::create_workflow,
            commands::workflows::update_workflow,
            commands::workflows::delete_workflow,
            commands::workflows::get_workflow_steps,
            commands::workflows::add_workflow_step,
            commands::workflows::update_workflow_step,
            commands::workflows::delete_workflow_step,
            commands::workflows::reorder_workflow_steps,
            commands::workflows::get_workflow_runs,
            commands::workflows::get_workflow_step_runs,
            commands::settings::get_settings,
            commands::settings::save_settings,
            commands::ai::run_agent,
            commands::ai::cancel_run,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
