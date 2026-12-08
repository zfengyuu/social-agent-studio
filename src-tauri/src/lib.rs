pub mod database;
mod secrets;
mod workspace;

#[tauri::command]
async fn get_database_info(
    database: tauri::State<'_, database::Database>,
) -> Result<database::DatabaseInfo, String> {
    database
        .info()
        .await
        .map_err(|_| "Database diagnostics are unavailable.".to_owned())
}

#[tauri::command]
async fn list_workspaces(
    database: tauri::State<'_, database::Database>,
) -> Result<Vec<workspace::WorkspaceSummary>, String> {
    workspace::list_workspaces(database.inner())
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn get_selected_workspace(
    database: tauri::State<'_, database::Database>,
) -> Result<Option<workspace::WorkspaceSettings>, String> {
    workspace::get_selected_workspace(database.inner())
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command(rename_all = "camelCase")]
async fn create_workspace(
    database: tauri::State<'_, database::Database>,
    name: String,
    timezone: String,
    content_language: String,
) -> Result<workspace::WorkspaceSettings, String> {
    workspace::create_workspace(database.inner(), &name, &timezone, &content_language)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command(rename_all = "camelCase")]
async fn select_workspace(
    database: tauri::State<'_, database::Database>,
    workspace_id: String,
) -> Result<workspace::WorkspaceSettings, String> {
    workspace::select_workspace(database.inner(), &workspace_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command(rename_all = "camelCase")]
async fn update_selected_workspace_settings(
    database: tauri::State<'_, database::Database>,
    timezone: String,
    content_language: String,
) -> Result<workspace::WorkspaceSettings, String> {
    workspace::update_selected_workspace_settings(database.inner(), &timezone, &content_language)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command(rename_all = "camelCase")]
async fn get_ai_provider_key_status(
    database: tauri::State<'_, database::Database>,
    vault: tauri::State<'_, secrets::SecretVault>,
    workspace_id: String,
) -> Result<Option<secrets::SecretStatus>, String> {
    vault
        .status(database.inner(), &workspace_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command(rename_all = "camelCase")]
async fn save_ai_provider_key(
    database: tauri::State<'_, database::Database>,
    vault: tauri::State<'_, secrets::SecretVault>,
    workspace_id: String,
    api_key: String,
) -> Result<secrets::SecretStatus, String> {
    vault
        .save_ai_provider_key(database.inner(), &workspace_id, api_key)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command(rename_all = "camelCase")]
async fn remove_ai_provider_key(
    database: tauri::State<'_, database::Database>,
    vault: tauri::State<'_, secrets::SecretVault>,
    workspace_id: String,
) -> Result<secrets::SecretStatus, String> {
    vault
        .remove_ai_provider_key(database.inner(), &workspace_id)
        .await
        .map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(secrets::SecretVault::from_system_keychain())
        .invoke_handler(tauri::generate_handler![
            get_database_info,
            list_workspaces,
            get_selected_workspace,
            create_workspace,
            select_workspace,
            update_selected_workspace_settings,
            get_ai_provider_key_status,
            save_ai_provider_key,
            remove_ai_provider_key
        ])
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
