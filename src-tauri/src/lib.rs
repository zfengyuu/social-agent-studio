pub mod database;
mod diagnostics;
mod errors;
mod profiles;
mod secrets;
mod workspace;

#[tauri::command]
async fn get_database_info(
    state: tauri::State<'_, diagnostics::DatabaseState>,
) -> Result<database::DatabaseInfo, errors::AppError> {
    let database = state.database().await?;
    database.info().await.map_err(errors::AppError::from)
}

#[tauri::command]
async fn list_workspaces(
    state: tauri::State<'_, diagnostics::DatabaseState>,
) -> Result<Vec<workspace::WorkspaceSummary>, errors::AppError> {
    let database = state.database().await?;
    workspace::list_workspaces(&database)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command]
async fn get_selected_workspace(
    state: tauri::State<'_, diagnostics::DatabaseState>,
) -> Result<Option<workspace::WorkspaceSettings>, errors::AppError> {
    let database = state.database().await?;
    workspace::get_selected_workspace(&database)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn create_workspace(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    name: String,
    timezone: String,
    content_language: String,
) -> Result<workspace::WorkspaceSettings, errors::AppError> {
    let database = state.database().await?;
    workspace::create_workspace(&database, &name, &timezone, &content_language)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn select_workspace(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
) -> Result<workspace::WorkspaceSettings, errors::AppError> {
    let database = state.database().await?;
    workspace::select_workspace(&database, &workspace_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn update_selected_workspace_settings(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    timezone: String,
    content_language: String,
) -> Result<workspace::WorkspaceSettings, errors::AppError> {
    let database = state.database().await?;
    workspace::update_selected_workspace_settings(&database, &timezone, &content_language)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn list_profiles(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    archived: bool,
) -> Result<Vec<profiles::ProfileSummary>, errors::AppError> {
    let database = state.database().await?;
    profiles::list_profiles(&database, archived)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command]
async fn create_profile(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    name: String,
) -> Result<profiles::ProfileSummary, errors::AppError> {
    let database = state.database().await?;
    profiles::create_profile(&database, &name)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn update_profile(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    profile_id: String,
    name: String,
) -> Result<profiles::ProfileSummary, errors::AppError> {
    let database = state.database().await?;
    profiles::update_profile(&database, &profile_id, &name)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn archive_profile(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    profile_id: String,
) -> Result<profiles::ProfileSummary, errors::AppError> {
    let database = state.database().await?;
    profiles::archive_profile(&database, &profile_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn get_ai_provider_key_status(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    vault: tauri::State<'_, secrets::SecretVault>,
    workspace_id: String,
) -> Result<Option<secrets::SecretStatus>, errors::AppError> {
    let database = state.database().await?;
    vault
        .status(&database, &workspace_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn save_ai_provider_key(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    vault: tauri::State<'_, secrets::SecretVault>,
    workspace_id: String,
    api_key: String,
) -> Result<secrets::SecretStatus, errors::AppError> {
    let database = state.database().await?;
    vault
        .save_ai_provider_key(&database, &workspace_id, api_key)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn remove_ai_provider_key(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    vault: tauri::State<'_, secrets::SecretVault>,
    workspace_id: String,
) -> Result<secrets::SecretStatus, errors::AppError> {
    let database = state.database().await?;
    vault
        .remove_ai_provider_key(&database, &workspace_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command]
async fn get_diagnostics(
    state: tauri::State<'_, diagnostics::DatabaseState>,
) -> Result<diagnostics::AppDiagnostics, errors::AppError> {
    Ok(diagnostics::AppDiagnostics::collect(state.inner()).await)
}

#[tauri::command]
async fn retry_database(
    app: tauri::AppHandle,
    state: tauri::State<'_, diagnostics::DatabaseState>,
) -> Result<diagnostics::AppDiagnostics, errors::AppError> {
    use tauri::Manager;

    let data_directory = app
        .path()
        .app_data_dir()
        .map_err(|_| errors::AppError::database_unavailable())?;
    state
        .retry(data_directory.join("social-agent-studio.sqlite3"))
        .await?;
    Ok(diagnostics::AppDiagnostics::collect(state.inner()).await)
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
            list_profiles,
            create_profile,
            update_profile,
            archive_profile,
            get_ai_provider_key_status,
            save_ai_provider_key,
            remove_ai_provider_key,
            get_diagnostics,
            retry_database
        ])
        .setup(|app| {
            use tauri::Manager;

            let database = app
                .path()
                .app_data_dir()
                .ok()
                .map(|data_directory| {
                    tauri::async_runtime::block_on(database::Database::open(
                        data_directory.join("social-agent-studio.sqlite3"),
                    ))
                })
                .and_then(Result::ok);
            app.manage(diagnostics::DatabaseState::new(database));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Social Agent Studio");
}
