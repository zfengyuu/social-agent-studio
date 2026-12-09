fn main() {
    println!("cargo:rerun-if-changed=migrations");
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "get_database_info",
            "list_workspaces",
            "get_selected_workspace",
            "create_workspace",
            "select_workspace",
            "update_selected_workspace_settings",
            "list_profiles",
            "create_profile",
            "update_profile",
            "archive_profile",
            "launch_profile_browser",
            "close_profile_browser",
            "get_profile_browser_status",
            "get_ai_provider_key_status",
            "save_ai_provider_key",
            "remove_ai_provider_key",
            "get_diagnostics",
            "retry_database",
        ]),
    ))
    .expect("failed to run tauri-build");
}
