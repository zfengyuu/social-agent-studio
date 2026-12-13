mod action_approvals;
mod activity;
mod ai_provider;
mod browser;
pub mod database;
mod diagnostics;
mod errors;
mod evidence;
mod extensions;
mod facebook_reader;
mod facebook_targets;
mod job_queue;
mod network_configs;
mod network_proxy;
mod organization;
mod profile_details;
mod profile_leases;
mod profiles;
mod schedules;
mod secrets;
mod social_accounts;
mod social_identity_targets;
mod workflow_registry;
mod workspace;

use std::{collections::HashMap, sync::Arc};

#[derive(Default)]
struct BrowserCommandLocks(tokio::sync::Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>);

impl BrowserCommandLocks {
    async fn lock_profile(&self, profile_id: &str) -> tokio::sync::OwnedMutexGuard<()> {
        let lock = {
            let mut locks = self.0.lock().await;
            locks
                .entry(profile_id.to_owned())
                .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
                .clone()
        };
        lock.lock_owned().await
    }
}

async fn cleanup_expired_profile_browser<F, Fut>(
    command_locks: &BrowserCommandLocks,
    leases: &profile_leases::ProfileLeaseManager,
    database: &database::Database,
    profile_id: &str,
    close_runtime: F,
) -> Result<(), errors::AppError>
where
    F: FnOnce(String) -> Fut,
    Fut: std::future::Future<Output = Result<(), errors::AppError>>,
{
    let _browser_command_guard = command_locks.lock_profile(profile_id).await;
    let Some(attempt_token) = leases
        .begin_expired_browser_cleanup(database, profile_id)
        .await
        .map_err(errors::AppError::from)?
    else {
        return Ok(());
    };
    close_runtime(profile_id.to_owned()).await?;
    leases
        .finish_expired_browser_cleanup(database, profile_id, &attempt_token)
        .await
        .map_err(errors::AppError::from)?;
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CreateNetworkConfigInput {
    workspace_id: String,
    name: String,
    protocol: String,
    host: String,
    port: u32,
    location: Option<String>,
    username: Option<String>,
    password: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UpdateNetworkConfigInput {
    workspace_id: String,
    config_id: String,
    name: String,
    protocol: String,
    host: String,
    port: u32,
    location: Option<String>,
    username: Option<String>,
    password: Option<String>,
    clear_credentials: bool,
}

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

#[tauri::command(rename_all = "camelCase")]
async fn list_workflow_templates(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    search: Option<String>,
    platform: Option<String>,
    category: Option<String>,
) -> Result<Vec<workflow_registry::WorkflowTemplate>, errors::AppError> {
    let database = state.database().await?;
    workflow_registry::list_templates(
        &database,
        search.as_deref(),
        platform.as_deref(),
        category.as_deref(),
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn list_workflow_drafts(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
) -> Result<Vec<workflow_registry::WorkflowDraftSummary>, errors::AppError> {
    let database = state.database().await?;
    workflow_registry::list_drafts(&database, &workspace_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn create_workflow_draft(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    template_key: String,
    name: String,
    inputs: serde_json::Value,
) -> Result<workflow_registry::WorkflowDraftSummary, errors::AppError> {
    let database = state.database().await?;
    workflow_registry::create_draft(&database, &workspace_id, &template_key, &name, &inputs)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn create_workflow_recording(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    name: String,
) -> Result<workflow_registry::WorkflowRecordingSummary, errors::AppError> {
    let database = state.database().await?;
    workflow_registry::create_workflow_recording(&database, &workspace_id, &name)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn list_workflow_recordings(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
) -> Result<Vec<workflow_registry::WorkflowRecordingSummary>, errors::AppError> {
    let database = state.database().await?;
    workflow_registry::list_workflow_recordings(&database, &workspace_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn get_workflow_recording(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    recording_id: String,
) -> Result<workflow_registry::WorkflowRecording, errors::AppError> {
    let database = state.database().await?;
    workflow_registry::get_workflow_recording(&database, &workspace_id, &recording_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn save_workflow_recording(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    recording_id: String,
    expected_version: i64,
    steps: Vec<workflow_registry::WorkflowRecordingStepInput>,
) -> Result<workflow_registry::WorkflowRecording, errors::AppError> {
    let database = state.database().await?;
    workflow_registry::save_workflow_recording(
        &database,
        &workspace_id,
        &recording_id,
        expected_version,
        steps,
    )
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
async fn list_extensions(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
) -> Result<Vec<extensions::ExtensionSummary>, errors::AppError> {
    let database = state.database().await?;
    extensions::list_extensions(&database, &workspace_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn import_extension(
    app: tauri::AppHandle,
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
) -> Result<Option<extensions::ExtensionSummary>, errors::AppError> {
    use tauri::Manager;

    let database = state.database().await?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| errors::AppError::from(extensions::ExtensionError::StorageUnavailable))?;
    let selected_path = tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_dialog::DialogExt;

        let Some(file_path) = app.dialog().file().blocking_pick_folder() else {
            return Ok(None);
        };
        file_path
            .into_path()
            .map(Some)
            .map_err(|_| extensions::ExtensionError::UnsafeSource)
    })
    .await
    .map_err(|_| errors::AppError::from(extensions::ExtensionError::StorageUnavailable))?
    .map_err(errors::AppError::from)?;
    let Some(source) = selected_path else {
        return Ok(None);
    };
    let import_database = database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        tauri::async_runtime::block_on(extensions::import_extension_from_path(
            &import_database,
            &app_data_dir,
            &workspace_id,
            &source,
        ))
    })
    .await
    .map_err(|_| errors::AppError::from(extensions::ExtensionError::StorageUnavailable))?
    .map(Some)
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn approve_extension(
    app: tauri::AppHandle,
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    extension_id: String,
    content_hash: String,
) -> Result<extensions::ExtensionSummary, errors::AppError> {
    use tauri::Manager;

    let database = state.database().await?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| errors::AppError::from(extensions::ExtensionError::StorageUnavailable))?;
    extensions::approve_extension(
        &database,
        &app_data_dir,
        &workspace_id,
        &extension_id,
        &content_hash,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn remove_extension(
    app: tauri::AppHandle,
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    extension_id: String,
    content_hash: String,
) -> Result<(), errors::AppError> {
    use tauri::Manager;

    let database = state.database().await?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| errors::AppError::from(extensions::ExtensionError::StorageUnavailable))?;
    extensions::remove_extension(
        &database,
        &app_data_dir,
        &workspace_id,
        &extension_id,
        &content_hash,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn get_profile_extension_assignments(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    profile_id: String,
) -> Result<Vec<String>, errors::AppError> {
    let database = state.database().await?;
    extensions::get_profile_extension_assignments(&database, &workspace_id, &profile_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn set_profile_extension_assignments(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    profile_id: String,
    extension_ids: Vec<String>,
) -> Result<Vec<String>, errors::AppError> {
    let database = state.database().await?;
    extensions::set_profile_extension_assignments(
        &database,
        &workspace_id,
        &profile_id,
        &extension_ids,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command]
async fn list_folders(
    state: tauri::State<'_, diagnostics::DatabaseState>,
) -> Result<Vec<organization::FolderSummary>, errors::AppError> {
    let database = state.database().await?;
    organization::list_folders(&database)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn create_folder(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    name: String,
    parent_id: Option<String>,
) -> Result<organization::FolderSummary, errors::AppError> {
    let database = state.database().await?;
    organization::create_folder(&database, &name, parent_id.as_deref())
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn rename_folder(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    folder_id: String,
    name: String,
) -> Result<organization::FolderSummary, errors::AppError> {
    let database = state.database().await?;
    organization::rename_folder(&database, &folder_id, &name)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn remove_folder(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    folder_id: String,
) -> Result<(), errors::AppError> {
    let database = state.database().await?;
    organization::remove_folder(&database, &folder_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command]
async fn list_tags(
    state: tauri::State<'_, diagnostics::DatabaseState>,
) -> Result<Vec<organization::TagSummary>, errors::AppError> {
    let database = state.database().await?;
    organization::list_tags(&database)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command]
async fn create_tag(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    name: String,
) -> Result<organization::TagSummary, errors::AppError> {
    let database = state.database().await?;
    organization::create_tag(&database, &name)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn rename_tag(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    tag_id: String,
    name: String,
) -> Result<organization::TagSummary, errors::AppError> {
    let database = state.database().await?;
    organization::rename_tag(&database, &tag_id, &name)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn remove_tag(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    tag_id: String,
) -> Result<(), errors::AppError> {
    let database = state.database().await?;
    organization::remove_tag(&database, &tag_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command]
async fn list_profile_organizations(
    state: tauri::State<'_, diagnostics::DatabaseState>,
) -> Result<Vec<profiles::ProfileOrganization>, errors::AppError> {
    let database = state.database().await?;
    profiles::list_profile_organizations(&database)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn update_profile_organization(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    profile_id: String,
    folder_id: Option<String>,
    tag_ids: Vec<String>,
) -> Result<profiles::ProfileOrganization, errors::AppError> {
    let database = state.database().await?;
    profiles::update_profile_organization(&database, &profile_id, folder_id.as_deref(), &tag_ids)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn get_profile_detail(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    profile_id: String,
) -> Result<profile_details::ProfileDetail, errors::AppError> {
    let database = state.database().await?;
    profile_details::get_profile_detail(&database, &profile_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn update_profile_notes(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    profile_id: String,
    notes: String,
) -> Result<profile_details::ProfileDetail, errors::AppError> {
    let database = state.database().await?;
    profile_details::update_profile_notes(&database, &profile_id, &notes)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn list_profile_incidents(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    profile_id: String,
) -> Result<Vec<profile_details::ProfileIncident>, errors::AppError> {
    let database = state.database().await?;
    profile_details::list_profile_incidents(&database, &profile_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn resolve_profile_incident(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    incident_id: String,
) -> Result<profile_details::ProfileIncident, errors::AppError> {
    let database = state.database().await?;
    profile_details::resolve_profile_incident(&database, &incident_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn list_profile_session_history(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    profile_id: String,
) -> Result<Vec<profile_details::ProfileSessionEvent>, errors::AppError> {
    let database = state.database().await?;
    profile_details::list_profile_session_history(&database, &profile_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command]
async fn list_social_accounts(
    state: tauri::State<'_, diagnostics::DatabaseState>,
) -> Result<Vec<social_accounts::SocialAccount>, errors::AppError> {
    let database = state.database().await?;
    social_accounts::list_social_accounts(&database)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn create_social_account(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    profile_id: String,
    platform: String,
    external_id: String,
) -> Result<social_accounts::SocialAccount, errors::AppError> {
    let database = state.database().await?;
    social_accounts::create_social_account(&database, &profile_id, &platform, &external_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn set_social_account_health(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    account_id: String,
    health: social_accounts::SocialAccountHealth,
) -> Result<social_accounts::SocialAccount, errors::AppError> {
    let database = state.database().await?;
    social_accounts::set_social_account_health(&database, &account_id, health)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn remove_social_account(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    account_id: String,
) -> Result<(), errors::AppError> {
    let database = state.database().await?;
    social_accounts::remove_social_account(&database, &account_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command]
async fn list_social_identities(
    state: tauri::State<'_, diagnostics::DatabaseState>,
) -> Result<Vec<social_identity_targets::SocialIdentity>, errors::AppError> {
    let database = state.database().await?;
    social_identity_targets::list_social_identities(&database)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn create_social_identity(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    account_id: String,
    kind: social_identity_targets::SocialIdentityKind,
    external_id: String,
    display_name: String,
) -> Result<social_identity_targets::SocialIdentity, errors::AppError> {
    let database = state.database().await?;
    social_identity_targets::create_social_identity(
        &database,
        &account_id,
        kind,
        &external_id,
        &display_name,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn remove_social_identity(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    identity_id: String,
) -> Result<(), errors::AppError> {
    let database = state.database().await?;
    social_identity_targets::remove_social_identity(&database, &identity_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command]
async fn list_identity_targets(
    state: tauri::State<'_, diagnostics::DatabaseState>,
) -> Result<Vec<social_identity_targets::IdentityTarget>, errors::AppError> {
    let database = state.database().await?;
    social_identity_targets::list_identity_targets(&database)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn create_identity_target(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    identity_id: String,
    kind: social_identity_targets::SocialTargetKind,
    target_url: String,
    external_id: Option<String>,
) -> Result<social_identity_targets::IdentityTarget, errors::AppError> {
    let database = state.database().await?;
    social_identity_targets::create_identity_target(
        &database,
        &identity_id,
        kind,
        &target_url,
        external_id.as_deref(),
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn remove_identity_target(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    mapping_id: String,
) -> Result<(), errors::AppError> {
    let database = state.database().await?;
    social_identity_targets::remove_identity_target(&database, &mapping_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn set_identity_target_permission(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    mapping_id: String,
    permission_state: social_identity_targets::IdentityTargetPermissionState,
) -> Result<social_identity_targets::IdentityTarget, errors::AppError> {
    let database = state.database().await?;
    social_identity_targets::set_identity_target_permission(
        &database,
        &mapping_id,
        permission_state,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command]
async fn list_facebook_targets(
    state: tauri::State<'_, diagnostics::DatabaseState>,
) -> Result<Vec<facebook_targets::FacebookTargetSummary>, errors::AppError> {
    let database = state.database().await?;
    facebook_targets::list_facebook_targets(&database)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn read_facebook_page_posts(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    reader_state: tauri::State<'_, facebook_reader::FacebookReaderState>,
    mapping_id: String,
    access_token: String,
    limit: u8,
) -> Result<
    facebook_reader::FacebookReadBatch<facebook_reader::FacebookObservedPost>,
    errors::AppError,
> {
    let database = state.database().await?;
    facebook_reader::read_page_posts(
        reader_state.inner(),
        &database,
        &mapping_id,
        zeroize::Zeroizing::new(access_token),
        limit,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn read_facebook_post_comments(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    reader_state: tauri::State<'_, facebook_reader::FacebookReaderState>,
    mapping_id: String,
    read_id: String,
    post_external_id: String,
    access_token: String,
    limit: u8,
) -> Result<
    facebook_reader::FacebookReadBatch<facebook_reader::FacebookObservedComment>,
    errors::AppError,
> {
    let database = state.database().await?;
    facebook_reader::read_post_comments(
        reader_state.inner(),
        &database,
        &mapping_id,
        &read_id,
        &post_external_id,
        zeroize::Zeroizing::new(access_token),
        limit,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn create_facebook_target(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    identity_id: String,
    kind: facebook_targets::FacebookTargetKind,
    target_url: String,
    external_id: Option<String>,
    confirm_page_url: bool,
    relevance_note: Option<String>,
) -> Result<facebook_targets::FacebookTargetSummary, errors::AppError> {
    let database = state.database().await?;
    facebook_targets::create_facebook_target(
        &database,
        &identity_id,
        kind,
        &target_url,
        external_id.as_deref(),
        confirm_page_url,
        relevance_note.as_deref(),
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn record_facebook_target_review(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    mapping_id: String,
    access_state: facebook_targets::FacebookAccessState,
    posting_permission: facebook_targets::FacebookPostingPermission,
    confirm_manual_check: bool,
) -> Result<facebook_targets::FacebookTargetSummary, errors::AppError> {
    let database = state.database().await?;
    facebook_targets::record_facebook_target_review(
        &database,
        &mapping_id,
        access_state,
        posting_permission,
        confirm_manual_check,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn record_facebook_group_membership(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    mapping_id: String,
    membership_state: facebook_targets::FacebookGroupMembershipState,
    relevance_note: Option<String>,
    confirm_manual_check: bool,
) -> Result<facebook_targets::FacebookTargetSummary, errors::AppError> {
    let database = state.database().await?;
    facebook_targets::record_facebook_group_membership(
        &database,
        &mapping_id,
        membership_state,
        relevance_note.as_deref(),
        confirm_manual_check,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn create_action_approval(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    identity_id: String,
    target_id: String,
    action: action_approvals::ActionKind,
    payload: serde_json::Value,
    expires_in_seconds: i64,
) -> Result<action_approvals::ActionApprovalSummary, errors::AppError> {
    let database = state.database().await?;
    action_approvals::create_action_approval(
        &database,
        &identity_id,
        &target_id,
        action,
        &payload,
        expires_in_seconds,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn list_action_approvals(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
) -> Result<Vec<action_approvals::ActionApprovalSummary>, errors::AppError> {
    let database = state.database().await?;
    action_approvals::list_action_approvals(&database, &workspace_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn confirm_facebook_page_url(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    mapping_id: String,
    confirm_manual_check: bool,
) -> Result<facebook_targets::FacebookTargetSummary, errors::AppError> {
    let database = state.database().await?;
    facebook_targets::confirm_facebook_page_url(&database, &mapping_id, confirm_manual_check)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn approve_action_approval(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    approval_id: String,
) -> Result<action_approvals::ActionApprovalSummary, errors::AppError> {
    let database = state.database().await?;
    action_approvals::decide_action_approval(
        &database,
        &approval_id,
        action_approvals::ActionApprovalDecision::Approved,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn reject_action_approval(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    approval_id: String,
) -> Result<action_approvals::ActionApprovalSummary, errors::AppError> {
    let database = state.database().await?;
    action_approvals::decide_action_approval(
        &database,
        &approval_id,
        action_approvals::ActionApprovalDecision::Rejected,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn list_network_configs(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    vault: tauri::State<'_, secrets::SecretVault>,
    workspace_id: String,
) -> Result<network_configs::NetworkConfigList, errors::AppError> {
    let database = state.database().await?;
    network_configs::list_network_configs(&database, vault.inner(), &workspace_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn create_network_config(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    vault: tauri::State<'_, secrets::SecretVault>,
    input: CreateNetworkConfigInput,
) -> Result<network_configs::NetworkConfigSummary, errors::AppError> {
    let database = state.database().await?;
    let username = input.username.map(zeroize::Zeroizing::new);
    let password = input.password.map(zeroize::Zeroizing::new);
    let config = network_configs::validate_network_config(
        &input.name,
        &input.protocol,
        &input.host,
        input.port,
        input.location.as_deref(),
        username.as_ref().map(|value| value.as_str()),
        password.as_ref().map(|value| value.as_str()),
    )
    .map_err(errors::AppError::from)?;
    network_configs::create_network_config(&database, vault.inner(), &input.workspace_id, config)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn update_network_config(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    vault: tauri::State<'_, secrets::SecretVault>,
    input: UpdateNetworkConfigInput,
) -> Result<network_configs::NetworkConfigUpdateResult, errors::AppError> {
    let database = state.database().await?;
    let username = input.username.map(zeroize::Zeroizing::new);
    let password = input.password.map(zeroize::Zeroizing::new);
    let config = network_configs::validate_network_config(
        &input.name,
        &input.protocol,
        &input.host,
        input.port,
        input.location.as_deref(),
        username.as_ref().map(|value| value.as_str()),
        password.as_ref().map(|value| value.as_str()),
    )
    .map_err(errors::AppError::from)?;
    network_configs::update_network_config(
        &database,
        vault.inner(),
        &input.workspace_id,
        &input.config_id,
        config,
        input.clear_credentials,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn delete_network_config(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    vault: tauri::State<'_, secrets::SecretVault>,
    workspace_id: String,
    config_id: String,
) -> Result<network_configs::NetworkConfigDeleteResult, errors::AppError> {
    let database = state.database().await?;
    network_configs::delete_network_config(&database, vault.inner(), &workspace_id, &config_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn set_profile_network_config(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    profile_id: String,
    network_config_id: Option<String>,
) -> Result<Option<String>, errors::AppError> {
    let database = state.database().await?;
    network_configs::set_profile_network_config(
        &database,
        &workspace_id,
        &profile_id,
        network_config_id.as_deref(),
    )
    .await
    .map_err(errors::AppError::from)
}

#[derive(Debug, Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct NetworkConnectionTest {
    connected: bool,
    latency_ms: Option<u64>,
}

async fn resolve_proxy_config(
    record: network_configs::AssignedNetworkProxy,
    vault: &secrets::SecretVault,
) -> Result<network_proxy::ProxyConfig, errors::AppError> {
    let protocol = network_proxy::ProxyProtocol::parse(&record.protocol).map_err(|_| {
        errors::AppError::from(network_configs::NetworkConfigError::InvalidProtocol)
    })?;
    let port = u16::try_from(record.port)
        .ok()
        .filter(|port| *port > 0)
        .ok_or_else(|| errors::AppError::from(network_configs::NetworkConfigError::InvalidPort))?;
    let credentials = match record.secret_ref {
        Some(reference) => Some(
            vault
                .resolve_opaque_secret(&reference)
                .await
                .map_err(errors::AppError::from)?,
        ),
        None => None,
    };
    Ok(network_proxy::ProxyConfig::new(
        protocol,
        record.host,
        port,
        credentials,
    ))
}

#[tauri::command(rename_all = "camelCase")]
async fn test_network_config(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    vault: tauri::State<'_, secrets::SecretVault>,
    workspace_id: String,
    config_id: String,
) -> Result<NetworkConnectionTest, errors::AppError> {
    let database = state.database().await?;
    let record = network_configs::get_network_proxy_by_id(&database, &workspace_id, &config_id)
        .await
        .map_err(errors::AppError::from)?;
    let revision = record.revision;
    let proxy = resolve_proxy_config(record, vault.inner()).await;
    let test_result = match proxy {
        Ok(proxy) => network_proxy::test_connection(proxy).await.ok(),
        Err(_) => None,
    };
    let connected = test_result.is_some();
    network_configs::persist_network_test(
        &database,
        &workspace_id,
        &config_id,
        revision,
        connected,
        test_result,
    )
    .await
    .map_err(errors::AppError::from)?;
    Ok(NetworkConnectionTest {
        connected,
        latency_ms: test_result,
    })
}

async fn ensure_profile_browser_readable(
    database: &database::Database,
    leases: &profile_leases::ProfileLeaseManager,
    profile_id: &str,
) -> Result<(), errors::AppError> {
    let profile = profiles::get_browser_profile(database, profile_id)
        .await
        .map_err(errors::AppError::from)?;
    if profile.status != "active" {
        return Err(errors::AppError::from(
            browser::BrowserError::ProfileArchived,
        ));
    }
    let lease = leases
        .status(database, &profile.id)
        .await
        .map_err(errors::AppError::from)?;
    browser::validate_read_access(&lease).map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn navigate_profile_page(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    runtime: tauri::State<'_, browser::BrowserRuntime>,
    leases: tauri::State<'_, profile_leases::ProfileLeaseManager>,
    profile_id: String,
    url: String,
) -> Result<browser::BrowserNavigationResult, errors::AppError> {
    let database = state.database().await?;
    ensure_profile_browser_readable(&database, leases.inner(), &profile_id).await?;
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.navigate_profile_page(&profile_id, &url))
        .await
        .map_err(|_| errors::AppError::from(browser::BrowserError::OperationFailed))?
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn read_profile_page(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    runtime: tauri::State<'_, browser::BrowserRuntime>,
    leases: tauri::State<'_, profile_leases::ProfileLeaseManager>,
    profile_id: String,
) -> Result<browser::BrowserReadResult, errors::AppError> {
    let database = state.database().await?;
    ensure_profile_browser_readable(&database, leases.inner(), &profile_id).await?;
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.read_profile_page(&profile_id))
        .await
        .map_err(|_| errors::AppError::from(browser::BrowserError::OperationFailed))?
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn snapshot_profile_page(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    runtime: tauri::State<'_, browser::BrowserRuntime>,
    leases: tauri::State<'_, profile_leases::ProfileLeaseManager>,
    profile_id: String,
) -> Result<browser::BrowserSnapshotResult, errors::AppError> {
    let database = state.database().await?;
    ensure_profile_browser_readable(&database, leases.inner(), &profile_id).await?;
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.snapshot_profile_page(&profile_id))
        .await
        .map_err(|_| errors::AppError::from(browser::BrowserError::OperationFailed))?
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn create_profile_read_batch(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    input: job_queue::CreateReadBatchRequest,
) -> Result<job_queue::JobBatchSummary, errors::AppError> {
    let database = state.database().await?;
    job_queue::create_profile_read_batch(&database, input)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn list_job_batches(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
) -> Result<Vec<job_queue::JobBatchSummary>, errors::AppError> {
    let database = state.database().await?;
    job_queue::list_job_batches(&database, &workspace_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn run_job_batch(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    runtime: tauri::State<'_, browser::BrowserRuntime>,
    leases: tauri::State<'_, profile_leases::ProfileLeaseManager>,
    workspace_id: String,
    batch_id: String,
) -> Result<job_queue::JobBatchRunResult, errors::AppError> {
    let database = state.database().await?;
    job_queue::run_job_batch(
        &database,
        runtime.inner(),
        leases.inner(),
        &workspace_id,
        &batch_id,
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn pause_job_batch(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    batch_id: String,
) -> Result<job_queue::JobBatchSummary, errors::AppError> {
    let database = state.database().await?;
    job_queue::pause_job_batch(&database, &workspace_id, &batch_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn resume_job_batch(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    batch_id: String,
) -> Result<job_queue::JobBatchSummary, errors::AppError> {
    let database = state.database().await?;
    job_queue::resume_job_batch(&database, &workspace_id, &batch_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn cancel_job_batch(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    batch_id: String,
) -> Result<job_queue::JobBatchSummary, errors::AppError> {
    let database = state.database().await?;
    job_queue::cancel_job_batch(&database, &workspace_id, &batch_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn list_activity_events(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    profile_id: Option<String>,
    event_type: Option<String>,
    outcome: Option<String>,
    limit: Option<u16>,
) -> Result<Vec<activity::ActivityEvent>, errors::AppError> {
    let database = state.database().await?;
    activity::list_activity_events(
        &database,
        activity::ActivityFilterInput {
            workspace_id,
            profile_id,
            event_type,
            outcome,
            limit,
        },
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn get_activity_run_detail(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    run_id: String,
) -> Result<activity::ActivityRunDetail, errors::AppError> {
    let database = state.database().await?;
    activity::get_activity_run_detail(&database, &workspace_id, &run_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn open_activity_source(
    app: tauri::AppHandle,
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    job_id: String,
) -> Result<(), errors::AppError> {
    let database = state.database().await?;
    activity::open_activity_source(&app, &database, &workspace_id, &job_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn preview_schedule_time(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    local_date_time: String,
) -> Result<schedules::ScheduleTimePreview, errors::AppError> {
    let database = state.database().await?;
    schedules::preview_schedule_time(&database, &workspace_id, &local_date_time)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn create_one_time_schedule(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    profile_id: String,
    name: String,
    expected_timezone: String,
    local_date_time: String,
    source_urls: Vec<String>,
) -> Result<schedules::ScheduleSummary, errors::AppError> {
    let database = state.database().await?;
    schedules::create_one_time_schedule(
        &database,
        schedules::CreateScheduleRequest {
            workspace_id,
            profile_id,
            name,
            expected_timezone,
            local_datetime: local_date_time,
            source_urls,
        },
    )
    .await
    .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn list_schedules(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
) -> Result<Vec<schedules::ScheduleSummary>, errors::AppError> {
    let database = state.database().await?;
    schedules::list_schedules(&database, &workspace_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn cancel_schedule(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    schedule_id: String,
) -> Result<schedules::ScheduleSummary, errors::AppError> {
    let database = state.database().await?;
    schedules::cancel_schedule(&database, &workspace_id, &schedule_id)
        .await
        .map_err(errors::AppError::from)
}

fn evidence_app_data_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, errors::AppError> {
    use tauri::Manager;

    app.path()
        .app_data_dir()
        .map_err(|_| errors::AppError::from(evidence::EvidenceError::StorageUnavailable))
}

#[tauri::command(rename_all = "camelCase")]
async fn capture_profile_evidence(
    app: tauri::AppHandle,
    state: tauri::State<'_, diagnostics::DatabaseState>,
    runtime: tauri::State<'_, browser::BrowserRuntime>,
    leases: tauri::State<'_, profile_leases::ProfileLeaseManager>,
    profile_id: String,
) -> Result<evidence::EvidenceSummary, errors::AppError> {
    let database = state.database().await?;
    ensure_profile_browser_readable(&database, leases.inner(), &profile_id).await?;
    let runtime = runtime.inner().clone();
    let capture_profile_id = profile_id.clone();
    let screenshot = tauri::async_runtime::spawn_blocking(move || {
        runtime.capture_profile_screenshot(&capture_profile_id)
    })
    .await
    .map_err(|_| errors::AppError::from(browser::BrowserError::OperationFailed))?
    .map_err(errors::AppError::from)?;
    let app_data_dir = evidence_app_data_dir(&app)?;
    evidence::capture_profile_evidence(&database, &app_data_dir, &profile_id, screenshot)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn list_profile_evidence(
    app: tauri::AppHandle,
    state: tauri::State<'_, diagnostics::DatabaseState>,
    profile_id: String,
) -> Result<Vec<evidence::EvidenceSummary>, errors::AppError> {
    let database = state.database().await?;
    let app_data_dir = evidence_app_data_dir(&app)?;
    evidence::list_profile_evidence(&database, &app_data_dir, &profile_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn get_profile_evidence_preview(
    app: tauri::AppHandle,
    state: tauri::State<'_, diagnostics::DatabaseState>,
    profile_id: String,
    evidence_id: String,
) -> Result<String, errors::AppError> {
    let database = state.database().await?;
    let app_data_dir = evidence_app_data_dir(&app)?;
    evidence::get_profile_evidence_data_uri(&database, &app_data_dir, &profile_id, &evidence_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn delete_profile_evidence(
    app: tauri::AppHandle,
    state: tauri::State<'_, diagnostics::DatabaseState>,
    profile_id: String,
    evidence_id: String,
) -> Result<evidence::EvidenceDeleteResult, errors::AppError> {
    let database = state.database().await?;
    let app_data_dir = evidence_app_data_dir(&app)?;
    evidence::delete_profile_evidence(&database, &app_data_dir, &profile_id, &evidence_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn launch_profile_browser(
    app: tauri::AppHandle,
    state: tauri::State<'_, diagnostics::DatabaseState>,
    vault: tauri::State<'_, secrets::SecretVault>,
    runtime: tauri::State<'_, browser::BrowserRuntime>,
    leases: tauri::State<'_, profile_leases::ProfileLeaseManager>,
    command_locks: tauri::State<'_, BrowserCommandLocks>,
    profile_id: String,
) -> Result<profile_leases::ProfileLeaseStatus, errors::AppError> {
    use tauri::Manager;

    let database = state.database().await?;
    let profile = profiles::get_browser_profile(&database, &profile_id)
        .await
        .map_err(errors::AppError::from)?;
    if profile.status != "active" {
        return Err(errors::AppError::from(
            browser::BrowserError::ProfileArchived,
        ));
    }
    let cleanup_runtime = runtime.inner().clone();
    cleanup_expired_profile_browser(
        &command_locks,
        leases.inner(),
        &database,
        &profile.id,
        move |close_profile_id| async move {
            tauri::async_runtime::spawn_blocking(move || {
                cleanup_runtime.close_profile(&close_profile_id)
            })
            .await
            .map_err(|_| errors::AppError::from(browser::BrowserError::OperationFailed))?
            .map_err(errors::AppError::from)?;
            Ok(())
        },
    )
    .await?;
    let _browser_command_guard = command_locks.lock_profile(&profile.id).await;
    let lease_manager = leases.inner().clone();
    let attempt_token = match lease_manager
        .claim_browser_launch(&database, &profile.id)
        .await
    {
        Ok(profile_leases::BrowserLaunchClaim::Attempt(token)) => token,
        Ok(profile_leases::BrowserLaunchClaim::AlreadyRunning) => {
            return lease_manager
                .status_for_workspace(&database, &profile.workspace_id, &profile.id)
                .await
                .map_err(errors::AppError::from);
        }
        Err(error) => return Err(errors::AppError::from(error)),
    };
    let app_data_dir = match app.path().app_data_dir() {
        Ok(path) => path,
        Err(_) => {
            let _ = lease_manager
                .cleanup_failed_browser_launch(
                    &database,
                    &profile.workspace_id,
                    &profile.id,
                    &attempt_token,
                )
                .await;
            return Err(errors::AppError::from(
                browser::BrowserError::DirectoryUnavailable,
            ));
        }
    };
    let extension_hashes = match extensions::extension_hashes_for_launch(
        &database,
        &profile.workspace_id,
        &profile.id,
        &app_data_dir,
    )
    .await
    {
        Ok(hashes) => hashes,
        Err(error) => {
            let _ = lease_manager
                .cleanup_failed_browser_launch(
                    &database,
                    &profile.workspace_id,
                    &profile.id,
                    &attempt_token,
                )
                .await;
            return Err(errors::AppError::from(error));
        }
    };
    let assigned_proxy = match network_configs::get_profile_network_proxy(
        &database,
        &profile.workspace_id,
        &profile.id,
    )
    .await
    {
        Ok(proxy) => proxy,
        Err(error) => {
            let _ = lease_manager
                .cleanup_failed_browser_launch(
                    &database,
                    &profile.workspace_id,
                    &profile.id,
                    &attempt_token,
                )
                .await;
            return Err(errors::AppError::from(error));
        }
    };
    let proxy_route = match assigned_proxy {
        Some(proxy) => {
            let config_id = proxy.id.clone();
            let revision = proxy.revision;
            let proxy_config = match resolve_proxy_config(proxy, vault.inner()).await {
                Ok(proxy) => proxy,
                Err(error) => {
                    let _ = lease_manager
                        .cleanup_failed_browser_launch(
                            &database,
                            &profile.workspace_id,
                            &profile.id,
                            &attempt_token,
                        )
                        .await;
                    return Err(error);
                }
            };
            let relay = match network_proxy::ProxyRelay::start(proxy_config).await {
                Ok(relay) => relay,
                Err(_) => {
                    let _ = lease_manager
                        .cleanup_failed_browser_launch(
                            &database,
                            &profile.workspace_id,
                            &profile.id,
                            &attempt_token,
                        )
                        .await;
                    return Err(errors::AppError::from(
                        browser::BrowserError::OperationFailed,
                    ));
                }
            };
            Some(browser::ProxyRoute::new(relay, config_id, revision))
        }
        None => None,
    };
    let runtime = runtime.inner().clone();
    if let Err(error) = lease_manager
        .mark_browser_launch_started(
            &database,
            &profile.workspace_id,
            &profile.id,
            &attempt_token,
        )
        .await
    {
        let _ = lease_manager
            .cleanup_failed_browser_launch(
                &database,
                &profile.workspace_id,
                &profile.id,
                &attempt_token,
            )
            .await;
        return Err(errors::AppError::from(error));
    }
    let launch_runtime = runtime.clone();
    let launch_profile = profile.clone();
    let extension_root = extensions::extension_store_root(&app_data_dir);
    let launch_join = tauri::async_runtime::spawn_blocking(move || {
        let profile_directory =
            browser::profile_directory(&app_data_dir, &launch_profile.storage_key)?;
        let profile_root = profile_directory
            .parent()
            .ok_or(browser::BrowserError::DirectoryUnavailable)?;
        launch_runtime.launch_profile(
            profile_root,
            &launch_profile.id,
            &launch_profile.storage_key,
            proxy_route,
            &extension_hashes,
            &extension_root,
        )
    })
    .await;
    let launch_result = match launch_join {
        Ok(result) => result,
        Err(_) => {
            cleanup_started_browser_launch(
                &runtime,
                &lease_manager,
                &database,
                &profile.workspace_id,
                &profile.id,
                &attempt_token,
            )
            .await;
            return Err(errors::AppError::from(
                browser::BrowserError::OperationFailed,
            ));
        }
    };
    match launch_result {
        Ok(browser::BrowserStatus::Running) => {
            if let Err(error) = lease_manager
                .mark_browser_launch_running(
                    &database,
                    &profile.workspace_id,
                    &profile.id,
                    &attempt_token,
                )
                .await
            {
                cleanup_started_browser_launch(
                    &runtime,
                    &lease_manager,
                    &database,
                    &profile.workspace_id,
                    &profile.id,
                    &attempt_token,
                )
                .await;
                return Err(errors::AppError::from(error));
            }
            lease_manager
                .status_for_workspace(&database, &profile.workspace_id, &profile.id)
                .await
                .map_err(errors::AppError::from)
        }
        Ok(browser::BrowserStatus::Closed) => {
            cleanup_started_browser_launch(
                &runtime,
                &lease_manager,
                &database,
                &profile.workspace_id,
                &profile.id,
                &attempt_token,
            )
            .await;
            Err(errors::AppError::from(
                browser::BrowserError::OperationFailed,
            ))
        }
        Err(error) => {
            cleanup_started_browser_launch(
                &runtime,
                &lease_manager,
                &database,
                &profile.workspace_id,
                &profile.id,
                &attempt_token,
            )
            .await;
            Err(errors::AppError::from(error))
        }
    }
}

async fn cleanup_started_browser_launch(
    runtime: &browser::BrowserRuntime,
    lease_manager: &profile_leases::ProfileLeaseManager,
    database: &database::Database,
    captured_workspace_id: &str,
    profile_id: &str,
    attempt_token: &str,
) -> bool {
    let should_close = lease_manager
        .begin_failed_browser_launch_cleanup(
            database,
            captured_workspace_id,
            profile_id,
            attempt_token,
        )
        .await
        .unwrap_or(false);
    if !should_close {
        return false;
    }

    let runtime = runtime.clone();
    let close_profile_id = profile_id.to_owned();
    let close_succeeded =
        tauri::async_runtime::spawn_blocking(move || runtime.close_profile(&close_profile_id))
            .await
            .is_ok_and(|result| matches!(result, Ok(browser::BrowserStatus::Closed)));
    if !close_succeeded {
        return false;
    }

    lease_manager
        .finish_failed_browser_launch_cleanup(
            database,
            captured_workspace_id,
            profile_id,
            attempt_token,
        )
        .await
        .unwrap_or(false)
}

#[tauri::command(rename_all = "camelCase")]
async fn close_profile_browser(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    runtime: tauri::State<'_, browser::BrowserRuntime>,
    leases: tauri::State<'_, profile_leases::ProfileLeaseManager>,
    command_locks: tauri::State<'_, BrowserCommandLocks>,
    profile_id: String,
) -> Result<profile_leases::ProfileLeaseStatus, errors::AppError> {
    let database = state.database().await?;
    let profile = profiles::get_browser_profile(&database, &profile_id)
        .await
        .map_err(errors::AppError::from)?;
    let _browser_command_guard = command_locks.lock_profile(&profile.id).await;
    let lease_manager = leases.inner().clone();
    if lease_manager
        .status(&database, &profile.id)
        .await
        .map_err(errors::AppError::from)?
        .browser_status
        == profile_leases::BrowserSessionStatus::Busy
    {
        return Err(errors::AppError::from(
            profile_leases::ProfileLeaseError::Busy,
        ));
    }
    let runtime = runtime.inner().clone();
    let profile_id = profile.id.clone();
    tauri::async_runtime::spawn_blocking(move || runtime.close_profile(&profile_id))
        .await
        .map_err(|_| errors::AppError::from(browser::BrowserError::OperationFailed))?
        .map_err(errors::AppError::from)?;
    lease_manager
        .stop(&database, &profile.id)
        .await
        .map_err(errors::AppError::from)?;
    lease_manager
        .status(&database, &profile.id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn get_profile_browser_status(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    runtime: tauri::State<'_, browser::BrowserRuntime>,
    leases: tauri::State<'_, profile_leases::ProfileLeaseManager>,
    command_locks: tauri::State<'_, BrowserCommandLocks>,
    profile_id: String,
) -> Result<profile_leases::ProfileLeaseStatus, errors::AppError> {
    let database = state.database().await?;
    let profile = profiles::get_browser_profile(&database, &profile_id)
        .await
        .map_err(errors::AppError::from)?;
    let _browser_command_guard = command_locks.lock_profile(&profile.id).await;
    let lease_manager = leases.inner().clone();
    let status = lease_manager
        .status(&database, &profile.id)
        .await
        .map_err(errors::AppError::from)?;
    if status.browser_status == profile_leases::BrowserSessionStatus::Closed {
        let browser_runtime = runtime.inner().clone();
        let profile_id = profile.id.clone();
        match tauri::async_runtime::spawn_blocking(move || {
            browser_runtime.get_profile_status(&profile_id)
        })
        .await
        .map_err(|_| errors::AppError::from(browser::BrowserError::OperationFailed))?
        .map_err(errors::AppError::from)?
        {
            browser::BrowserStatus::Running => {
                let browser_runtime = runtime.inner().clone();
                let profile_id = profile.id.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    browser_runtime.close_profile(&profile_id)
                })
                .await
                .map_err(|_| errors::AppError::from(browser::BrowserError::OperationFailed))?
                .map_err(errors::AppError::from)?;
            }
            browser::BrowserStatus::Closed => {}
        }
        return Ok(status);
    }
    if status.owner_label.as_deref() != Some("This app")
        || status.browser_status != profile_leases::BrowserSessionStatus::Running
    {
        return Ok(status);
    }
    let runtime = runtime.inner().clone();
    let profile_id = profile.id.clone();
    match tauri::async_runtime::spawn_blocking(move || runtime.get_profile_status(&profile_id))
        .await
        .map_err(|_| errors::AppError::from(browser::BrowserError::OperationFailed))?
        .map_err(errors::AppError::from)?
    {
        browser::BrowserStatus::Running => Ok(status),
        browser::BrowserStatus::Closed => {
            lease_manager
                .stop(&database, &profile.id)
                .await
                .map_err(errors::AppError::from)?;
            lease_manager
                .status(&database, &profile.id)
                .await
                .map_err(errors::AppError::from)
        }
    }
}

#[tauri::command(rename_all = "camelCase")]
async fn set_profile_control_mode(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    leases: tauri::State<'_, profile_leases::ProfileLeaseManager>,
    profile_id: String,
    mode: profile_leases::ControlMode,
) -> Result<(), errors::AppError> {
    let database = state.database().await?;
    leases
        .set_control_mode(&database, &profile_id, mode)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command]
async fn heartbeat_profile_leases(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    runtime: tauri::State<'_, browser::BrowserRuntime>,
    leases: tauri::State<'_, profile_leases::ProfileLeaseManager>,
    command_locks: tauri::State<'_, BrowserCommandLocks>,
) -> Result<(), errors::AppError> {
    let database = state.database().await?;
    let expired = leases
        .heartbeat(&database)
        .await
        .map_err(errors::AppError::from)?;
    let runtime = runtime.inner().clone();
    for profile_id in expired {
        let runtime = runtime.clone();
        cleanup_expired_profile_browser(
            &command_locks,
            &leases,
            &database,
            &profile_id,
            move |close_profile_id| async move {
                tauri::async_runtime::spawn_blocking(move || {
                    runtime.close_profile(&close_profile_id)
                })
                .await
                .map_err(|_| errors::AppError::from(browser::BrowserError::OperationFailed))?
                .map_err(errors::AppError::from)?;
                Ok(())
            },
        )
        .await?;
    }
    Ok(())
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

#[tauri::command(rename_all = "camelCase")]
async fn list_ai_models(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
) -> Result<Vec<ai_provider::ProviderModel>, errors::AppError> {
    let database = state.database().await?;
    ai_provider::list_models(&database, &workspace_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn get_ai_provider_configuration(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
) -> Result<Option<ai_provider::ProviderConfiguration>, errors::AppError> {
    let database = state.database().await?;
    ai_provider::get_configuration(&database, &workspace_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn configure_ai_provider(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
    provider_key: String,
    model_id: String,
) -> Result<ai_provider::ProviderConfiguration, errors::AppError> {
    let database = state.database().await?;
    ai_provider::configure_provider(&database, &workspace_id, &provider_key, &model_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn list_ai_provider_usage(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    workspace_id: String,
) -> Result<Vec<ai_provider::ProviderUsage>, errors::AppError> {
    let database = state.database().await?;
    ai_provider::list_usage(&database, &workspace_id)
        .await
        .map_err(errors::AppError::from)
}

#[tauri::command(rename_all = "camelCase")]
async fn test_ai_provider(
    state: tauri::State<'_, diagnostics::DatabaseState>,
    vault: tauri::State<'_, secrets::SecretVault>,
    workspace_id: String,
) -> Result<ai_provider::ProviderTestResult, errors::AppError> {
    let database = state.database().await?;
    ai_provider::test_connection(&database, &vault, &workspace_id)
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
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(secrets::SecretVault::from_system_keychain())
        .manage(facebook_reader::FacebookReaderState::default())
        .manage(BrowserCommandLocks::default())
        .invoke_handler(tauri::generate_handler![
            get_database_info,
            list_workspaces,
            get_selected_workspace,
            create_workspace,
            select_workspace,
            update_selected_workspace_settings,
            list_profiles,
            list_workflow_templates,
            list_workflow_drafts,
            create_workflow_draft,
            create_workflow_recording,
            list_workflow_recordings,
            get_workflow_recording,
            save_workflow_recording,
            create_profile,
            update_profile,
            archive_profile,
            list_extensions,
            import_extension,
            approve_extension,
            remove_extension,
            get_profile_extension_assignments,
            set_profile_extension_assignments,
            list_folders,
            create_folder,
            rename_folder,
            remove_folder,
            list_tags,
            create_tag,
            rename_tag,
            remove_tag,
            list_profile_organizations,
            update_profile_organization,
            get_profile_detail,
            update_profile_notes,
            list_profile_incidents,
            resolve_profile_incident,
            list_profile_session_history,
            list_social_accounts,
            create_social_account,
            set_social_account_health,
            remove_social_account,
            list_social_identities,
            create_social_identity,
            remove_social_identity,
            list_identity_targets,
            create_identity_target,
            remove_identity_target,
            set_identity_target_permission,
            list_facebook_targets,
            read_facebook_page_posts,
            read_facebook_post_comments,
            create_facebook_target,
            confirm_facebook_page_url,
            record_facebook_target_review,
            record_facebook_group_membership,
            create_action_approval,
            list_action_approvals,
            approve_action_approval,
            reject_action_approval,
            list_network_configs,
            create_network_config,
            update_network_config,
            delete_network_config,
            set_profile_network_config,
            test_network_config,
            navigate_profile_page,
            read_profile_page,
            snapshot_profile_page,
            create_profile_read_batch,
            list_job_batches,
            run_job_batch,
            pause_job_batch,
            resume_job_batch,
            cancel_job_batch,
            list_activity_events,
            get_activity_run_detail,
            open_activity_source,
            preview_schedule_time,
            create_one_time_schedule,
            list_schedules,
            cancel_schedule,
            capture_profile_evidence,
            list_profile_evidence,
            get_profile_evidence_preview,
            delete_profile_evidence,
            launch_profile_browser,
            close_profile_browser,
            get_profile_browser_status,
            set_profile_control_mode,
            heartbeat_profile_leases,
            get_ai_provider_key_status,
            save_ai_provider_key,
            remove_ai_provider_key,
            list_ai_models,
            get_ai_provider_configuration,
            configure_ai_provider,
            list_ai_provider_usage,
            test_ai_provider,
            get_diagnostics,
            retry_database
        ])
        .setup(|app| {
            use tauri::Manager;

            let app_data_dir = app.path().app_data_dir().ok();
            let database = app_data_dir
                .as_ref()
                .map(|data_directory| {
                    tauri::async_runtime::block_on(database::Database::open(
                        data_directory.join("social-agent-studio.sqlite3"),
                    ))
                })
                .and_then(Result::ok);
            let lease_manager = profile_leases::ProfileLeaseManager::new();
            if let Some(database) = database.as_ref() {
                let _ = tauri::async_runtime::block_on(lease_manager.reconcile_expired(database));
                let _ =
                    tauri::async_runtime::block_on(job_queue::recover_interrupted_reads(database));
                if let Some(data_directory) = app_data_dir.as_deref() {
                    let _ = tauri::async_runtime::block_on(evidence::cleanup_expired_and_retry(
                        database,
                        data_directory,
                    ));
                }
            }
            app.manage(diagnostics::DatabaseState::new(database));
            app.manage(browser::BrowserRuntime::from_app(app.handle()));
            app.manage(lease_manager);
            schedules::start_scheduler(app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Social Agent Studio");
}

#[cfg(test)]
mod browser_lease_cleanup_tests {
    use super::{BrowserCommandLocks, cleanup_expired_profile_browser};
    use crate::{
        database::Database,
        profile_leases::{BrowserLaunchClaim, ProfileLeaseError, ProfileLeaseManager},
        profiles::create_profile,
        workspace::create_workspace,
    };
    use std::{
        fs,
        path::PathBuf,
        sync::{
            Arc, Mutex,
            atomic::{AtomicU64, Ordering},
        },
        time::{SystemTime, UNIX_EPOCH},
    };

    static NEXT_TEMP_ID: AtomicU64 = AtomicU64::new(0);

    struct TempDirectory(PathBuf);

    impl TempDirectory {
        fn new() -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock is after Unix epoch")
                .as_nanos();
            let sequence = NEXT_TEMP_ID.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "social-agent-studio-browser-cleanup-{}-{nonce}-{sequence}",
                std::process::id()
            ));
            fs::create_dir(&path).expect("create isolated browser cleanup test directory");
            Self(path)
        }
    }

    impl Drop for TempDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn expiry_cleanup_serializes_lease_deletion_and_runtime_close_before_relaunch() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let database = Arc::new(
                Database::open(temp.0.join("private-test.sqlite3"))
                    .await
                    .expect("open isolated browser cleanup database"),
            );
            create_workspace(&database, "Browser cleanup test", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Lease profile")
                .await
                .expect("create profile");
            let profile_id = profile.id;
            let manager = ProfileLeaseManager::new();
            manager.claim_open(&database, &profile_id).await.unwrap();
            manager.mark_running(&database, &profile_id).await.unwrap();
            sqlx::query(
                "UPDATE profile_leases SET expires_at = '2000-01-01T00:00:00.000Z' \
                 WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .execute(database.pool())
            .await
            .expect("expire lease for regression");
            let expired = manager.heartbeat(&database).await.unwrap();
            assert_eq!(expired.as_slice(), std::slice::from_ref(&profile_id));

            let command_locks = Arc::new(BrowserCommandLocks::default());
            let event_log = Arc::new(Mutex::new(Vec::new()));
            let (close_started_tx, close_started_rx) = tokio::sync::oneshot::channel();
            let (allow_close_tx, allow_close_rx) = tokio::sync::oneshot::channel();
            let cleanup_locks = command_locks.clone();
            let cleanup_manager = manager.clone();
            let cleanup_database = database.clone();
            let cleanup_profile_id = profile_id.clone();
            let cleanup_events = event_log.clone();
            let cleanup = tokio::spawn(async move {
                cleanup_expired_profile_browser(
                    &cleanup_locks,
                    &cleanup_manager,
                    &cleanup_database,
                    &cleanup_profile_id,
                    move |_| async move {
                        cleanup_events.lock().unwrap().push("runtime close started");
                        let _ = close_started_tx.send(());
                        let _ = allow_close_rx.await;
                        cleanup_events.lock().unwrap().push("runtime closed");
                        Ok(())
                    },
                )
                .await
            });
            close_started_rx
                .await
                .expect("cleanup enters runtime close while holding profile lock");

            let lease_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM profile_leases WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .expect("read expired lease during runtime close");
            assert_eq!(lease_count, 1, "closing reservation keeps lease visible");
            let closing_attempt: Option<String> = sqlx::query_scalar(
                "SELECT stage FROM browser_launch_attempts WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .fetch_optional(database.pool())
            .await
            .expect("read closing reservation stage");
            assert_eq!(closing_attempt.as_deref(), Some("closing"));
            let other_app = ProfileLeaseManager::new();
            assert_eq!(
                other_app.claim_browser_launch(&database, &profile_id).await,
                Err(ProfileLeaseError::Busy),
                "another app must not reclaim the profile while close is in progress"
            );

            let (launch_waiting_tx, launch_waiting_rx) = tokio::sync::oneshot::channel();
            let launch_locks = command_locks.clone();
            let launch_manager = manager.clone();
            let launch_database = database.clone();
            let launch_profile_id = profile_id.clone();
            let launch_events = event_log.clone();
            let launch = tokio::spawn(async move {
                let _ = launch_waiting_tx.send(());
                let _guard = launch_locks.lock_profile(&launch_profile_id).await;
                launch_events
                    .lock()
                    .unwrap()
                    .push("new launch acquired lock");
                launch_manager
                    .claim_browser_launch(&launch_database, &launch_profile_id)
                    .await
            });
            launch_waiting_rx
                .await
                .expect("new launch task is waiting for the profile lock");
            tokio::task::yield_now().await;
            assert!(
                !launch.is_finished(),
                "new launch must wait while expired runtime cleanup is unfinished"
            );

            let _ = allow_close_tx.send(());
            cleanup
                .await
                .expect("cleanup task completes")
                .expect("expired runtime cleanup succeeds");
            assert!(matches!(
                launch.await.expect("new launch task completes").unwrap(),
                BrowserLaunchClaim::Attempt(_)
            ));
            assert_eq!(
                *event_log.lock().unwrap(),
                [
                    "runtime close started",
                    "runtime closed",
                    "new launch acquired lock"
                ]
            );
        });
    }

    #[test]
    fn expired_cleanup_retries_after_runtime_close_error() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let database = Arc::new(
                Database::open(temp.0.join("private-test.sqlite3"))
                    .await
                    .expect("open isolated browser cleanup database"),
            );
            create_workspace(&database, "Browser cleanup retry test", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Lease profile")
                .await
                .expect("create profile");
            let profile_id = profile.id;
            let manager = ProfileLeaseManager::new();
            manager.claim_open(&database, &profile_id).await.unwrap();
            manager.mark_running(&database, &profile_id).await.unwrap();
            sqlx::query(
                "UPDATE profile_leases SET expires_at = '2000-01-01T00:00:00.000Z' \
                 WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .execute(database.pool())
            .await
            .expect("expire lease for retry regression");
            let expired = manager.heartbeat(&database).await.unwrap();
            assert_eq!(expired.as_slice(), std::slice::from_ref(&profile_id));

            let command_locks = BrowserCommandLocks::default();
            let failed_close = cleanup_expired_profile_browser(
                &command_locks,
                &manager,
                &database,
                &profile_id,
                |_| async {
                    Err(crate::errors::AppError::from(
                        crate::browser::BrowserError::OperationFailed,
                    ))
                },
            )
            .await;
            assert!(failed_close.is_err(), "first runtime close should fail");

            let lease_is_future: bool = sqlx::query_scalar(
                "SELECT expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
                 FROM profile_leases WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .fetch_one(database.pool())
            .await
            .expect("read lease after failed close");
            assert!(lease_is_future, "closing reservation must remain protected");
            let closing_token: String = sqlx::query_scalar(
                "SELECT attempt_token FROM browser_launch_attempts \
                 WHERE profile_id = ?1 AND stage = 'closing'",
            )
            .bind(&profile_id)
            .fetch_one(database.pool())
            .await
            .expect("retain the cleanup token after close failure");
            let other_app = ProfileLeaseManager::new();
            assert_eq!(
                other_app.claim_browser_launch(&database, &profile_id).await,
                Err(ProfileLeaseError::Busy),
                "another app cannot reclaim while cleanup will be retried"
            );

            let retry_ids = manager.heartbeat(&database).await.unwrap();
            assert_eq!(retry_ids.as_slice(), std::slice::from_ref(&profile_id));
            let retry_token: String = sqlx::query_scalar(
                "SELECT attempt_token FROM browser_launch_attempts \
                 WHERE profile_id = ?1 AND stage = 'closing'",
            )
            .bind(&profile_id)
            .fetch_one(database.pool())
            .await
            .expect("heartbeat keeps the existing closing token");
            assert_eq!(retry_token, closing_token);
            assert_eq!(
                other_app.claim_browser_launch(&database, &profile_id).await,
                Err(ProfileLeaseError::Busy),
                "the renewed reservation remains busy during retry"
            );
            cleanup_expired_profile_browser(
                &command_locks,
                &manager,
                &database,
                &profile_id,
                |_| async { Ok(()) },
            )
            .await
            .expect("retry runtime close and finalize the same token");

            let lease_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM profile_leases WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .expect("read finalized lease");
            let attempt_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM browser_launch_attempts \
                 WHERE profile_id = ?1 AND attempt_token = ?2",
            )
            .bind(&profile_id)
            .bind(&closing_token)
            .fetch_one(database.pool())
            .await
            .expect("read finalized cleanup token");
            assert_eq!(lease_count, 0);
            assert_eq!(attempt_count, 0);
        });
    }
}
