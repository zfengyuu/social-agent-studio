export const SAFE_ERROR_MESSAGES: Record<string, string> = {
  database_unavailable:
    "The local database is unavailable. Check app data access and retry.",
  workflow_recording_invalid: "The local fixture recording contains an unsupported step.",
  workflow_recording_unavailable: "The local fixture recording is unavailable.",
  workflow_recording_changed: "This recording changed. Reload it before saving another version.",
  invalid_workspace_name: "Workspace name must be between 1 and 80 characters.",
  invalid_profile_name: "Profile name must be between 1 and 80 characters.",
  profile_not_found: "The requested profile is no longer available.",
  profile_archived: "Archived profiles cannot be changed.",
  profile_busy: "This profile is busy in another app instance.",
  profile_lease_not_owned: "This app instance does not own the profile session.",
  worker_input_blocked: "Worker input is paused or under manual control.",
  invalid_folder_name: "Folder name must be between 1 and 80 characters.",
  invalid_tag_name: "Tag name must be between 1 and 80 characters.",
  invalid_folder_reference: "The requested folder reference is invalid.",
  invalid_tag_reference: "The requested tag reference is invalid.",
  folder_not_found: "The requested folder is no longer available.",
  tag_not_found: "The requested tag is no longer available.",
  duplicate_folder_name:
    "A folder with that name already exists in this workspace.",
  duplicate_tag_name: "A tag with that name already exists in this workspace.",
  invalid_profile_organization_reference:
    "A folder or tag reference is invalid.",
  organization_data_unavailable: "Folder and tag data is unavailable.",
  invalid_profile_reference: "The requested profile reference is invalid.",
  invalid_social_account_reference:
    "The requested social account reference is invalid.",
  invalid_social_platform: "Platform must be a valid lowercase identifier.",
  invalid_social_account_name:
    "Account name must be between 1 and 160 characters.",
  social_account_not_found:
    "The requested social account is no longer available.",
  duplicate_social_account: "That account is already saved for this profile.",
  social_account_not_action_ready:
    "Confirm this account manually before using it for an action.",
  social_account_data_unavailable: "Social account data is unavailable.",
  invalid_extension_reference: "The requested extension reference is invalid.",
  extension_not_found: "The requested extension is no longer available.",
  invalid_extension_manifest:
    "This folder does not contain a supported Manifest V3 extension.",
  unsafe_extension_path:
    "The extension folder contains an unsupported or unsafe file path.",
  extension_content_changed:
    "The extension files changed. Import and review the new version before using it.",
  extension_not_approved:
    "Review and approve this exact extension version before assigning it.",
  extension_profile_busy:
    "Close the browser profile before changing extension assignments or removing this extension.",
  extension_profile_archived:
    "Archived profiles cannot be assigned extensions.",
  extension_workspace_changed:
    "The selected workspace changed. Retry the extension action.",
  extension_limit_exceeded:
    "This extension exceeds the supported size or file-count limits.",
  extension_data_unavailable: "Extension library data is unavailable.",
  duplicate_extension: "This exact extension version is already imported.",
  identity_target_permission_not_confirmed:
    "Confirm access for this identity and target before an action.",
  identity_target_account_not_action_ready:
    "The linked social account is not verified and ready.",
  browser_profile_storage_unavailable:
    "Browser profile storage is unavailable.",
  browser_runtime_unavailable: "The bundled browser runtime is unavailable.",
  browser_service_unavailable: "The local browser service could not start.",
  browser_service_protocol_error:
    "The local browser service returned an invalid response.",
  browser_state_unconfirmed:
    "Browser state could not be confirmed. Check its window and refresh status.",
  browser_launch_failed:
    "The browser could not launch. Check the local app and try again.",
  browser_operation_failed: "The browser action could not be completed.",
  invalid_network_name: "Proxy name must be between 1 and 80 characters.",
  invalid_network_protocol: "Choose HTTP, HTTPS, or SOCKS5.",
  invalid_network_host:
    "Enter a valid proxy host without a scheme, credentials, path, or port.",
  invalid_network_port: "Proxy port must be between 1 and 65,535.",
  invalid_network_location: "Proxy location must be 120 characters or fewer.",
  invalid_network_credentials:
    "Credentials require a valid HTTPS proxy username and password.",
  duplicate_network_name:
    "A network configuration with this name already exists in the workspace.",
  network_resource_not_found:
    "The requested network configuration or profile is no longer available.",
  network_profile_active:
    "Close the assigned browser profile before changing its network configuration.",
  network_profile_archived:
    "Archived profiles cannot be assigned a network configuration.",
  invalid_timezone: "Choose a valid IANA timezone.",
  unsupported_content_language: "Choose English or Vietnamese.",
  workspace_not_found: "The requested workspace is no longer available.",
  no_workspace_selected: "Select a workspace before continuing.",
  workspace_changed: "The selected workspace changed. Retry the action.",
  workspace_unavailable: "Workspace data is unavailable.",
  invalid_provider_key:
    "Enter a valid provider key (1–4096 bytes, without control characters).",
  provider_key_missing: "No provider key is saved for this workspace.",
  provider_key_metadata_invalid: "Provider credential metadata is invalid.",
  keychain_unavailable: "The macOS Keychain is unavailable.",
  provider_key_save_failed: "The provider key could not be saved to Keychain.",
  provider_key_remove_failed:
    "The provider key could not be removed from Keychain.",
};

export const SAFE_ERROR_KEYS: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    Object.keys(SAFE_ERROR_MESSAGES).map((code) => [code, `backend.${code}`]),
  ),
);

export function appErrorKey(
  error: unknown,
  fallbackKey = "operationFailed",
): string {
  try {
    if (typeof error !== "object" || error === null || !Object.prototype.hasOwnProperty.call(error, "code")) {
      return fallbackKey;
    }
    const code = (error as { code?: unknown }).code;
    if (typeof code !== "string" || !Object.prototype.hasOwnProperty.call(SAFE_ERROR_KEYS, code)) {
      return fallbackKey;
    }
    return SAFE_ERROR_KEYS[code] ?? fallbackKey;
  } catch {
    return fallbackKey;
  }
}

export function appErrorMessage(
  error: unknown,
  fallback = "The requested operation could not be completed.",
): string {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return fallback;
  }
  const { code } = error;
  if (typeof code !== "string") return fallback;
  return SAFE_ERROR_MESSAGES[code] ?? fallback;
}
