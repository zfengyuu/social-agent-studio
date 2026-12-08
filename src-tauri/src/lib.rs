pub mod database;

#[tauri::command]
async fn get_database_info(
    database: tauri::State<'_, database::Database>,
) -> Result<database::DatabaseInfo, String> {
    database
        .info()
        .await
        .map_err(|_| "Database diagnostics are unavailable.".to_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_database_info])
        .setup(|app| {
            use tauri::Manager;

            let database_path = app
                .path()
                .app_data_dir()?
                .join("social-agent-studio.sqlite3");
            let database = tauri::async_runtime::block_on(database::Database::open(database_path))?;
            app.manage(database);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Social Agent Studio");
}
