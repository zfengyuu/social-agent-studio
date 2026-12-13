use crate::{
    action_approvals::ActionApprovalError, activity::ActivityError, ai_provider::ProviderError,
    browser::BrowserError, database::DatabaseError, extensions::ExtensionError,
    facebook_reader::FacebookReaderError, facebook_targets::FacebookTargetError,
    job_queue::JobQueueError, network_configs::NetworkConfigError, organization::OrganizationError,
    profile_details::ProfileDetailError, profile_leases::ProfileLeaseError, profiles::ProfileError,
    schedules::ScheduleError, secrets::SecretError, social_accounts::SocialAccountError,
    social_identity_targets::SocialIdentityError, workflow_registry::WorkflowError,
    workspace::WorkspaceError,
};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AppError {
    pub code: &'static str,
    pub message: &'static str,
    pub retryable: bool,
}

impl AppError {
    pub(crate) const fn database_unavailable() -> Self {
        Self {
            code: "database_unavailable",
            message: "The local database is unavailable. Check app data access and retry.",
            retryable: true,
        }
    }

    const fn new(code: &'static str, message: &'static str, retryable: bool) -> Self {
        Self {
            code,
            message,
            retryable,
        }
    }
}

impl From<DatabaseError> for AppError {
    fn from(_error: DatabaseError) -> Self {
        Self::database_unavailable()
    }
}

impl From<WorkflowError> for AppError {
    fn from(error: WorkflowError) -> Self {
        match error {
            WorkflowError::Database => Self::database_unavailable(),
            WorkflowError::InvalidSearch => Self::new(
                "invalid_workflow_search",
                "Search text must be 100 characters or fewer.",
                false,
            ),
            WorkflowError::InvalidPlatform => Self::new(
                "invalid_workflow_platform",
                "Choose a supported workflow platform.",
                false,
            ),
            WorkflowError::InvalidCategory => Self::new(
                "invalid_workflow_category",
                "Choose a supported workflow category.",
                false,
            ),
            WorkflowError::InvalidTemplate => Self::new(
                "workflow_template_unavailable",
                "The workflow template is unavailable.",
                false,
            ),
            WorkflowError::InvalidName => Self::new(
                "invalid_workflow_name",
                "Draft name must be between 1 and 80 characters.",
                false,
            ),
            WorkflowError::InvalidInputs => Self::new(
                "invalid_workflow_inputs",
                "Draft inputs do not match the template input schema.",
                false,
            ),
            WorkflowError::InvalidWorkspaceId => Self::new(
                "invalid_workflow_workspace",
                "The requested workspace reference is invalid.",
                false,
            ),
            WorkflowError::NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before saving a workflow draft.",
                false,
            ),
            WorkflowError::WorkspaceChanged => Self::new(
                "workspace_changed",
                "The selected workspace changed. Reload the workflow registry.",
                true,
            ),
            WorkflowError::InvalidRecording => Self::new(
                "workflow_recording_invalid",
                "The local fixture recording contains an unsupported step.",
                false,
            ),
            WorkflowError::RecordingNotFound => Self::new(
                "workflow_recording_unavailable",
                "The local fixture recording is unavailable.",
                false,
            ),
            WorkflowError::RecordingChanged => Self::new(
                "workflow_recording_changed",
                "This recording changed. Reload it before saving another version.",
                true,
            ),
        }
    }
}

impl From<ActionApprovalError> for AppError {
    fn from(error: ActionApprovalError) -> Self {
        use ActionApprovalError::*;

        match error {
            InvalidReference => Self::new(
                "invalid_action_approval_reference",
                "The requested action approval reference is invalid.",
                false,
            ),
            InvalidPayload => Self::new(
                "invalid_action_payload",
                "The action payload does not match the supported schema.",
                false,
            ),
            InvalidExpiry => Self::new(
                "invalid_action_approval_expiry",
                "Choose an expiry of 15 minutes, 1 hour, or 24 hours.",
                false,
            ),
            NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before managing approvals.",
                false,
            ),
            WorkspaceChanged => Self::new(
                "workspace_changed",
                "The selected workspace changed. Reload approvals and try again.",
                true,
            ),
            ActionNotReady => Self::new(
                "action_scope_not_ready",
                "The actor, account, and target are not currently ready for this action.",
                false,
            ),
            ApprovalNotFound => Self::new(
                "action_approval_not_found",
                "The requested approval is no longer available.",
                false,
            ),
            Expired => Self::new(
                "action_approval_expired",
                "This approval has expired; create a new request.",
                false,
            ),
            InvalidTransition => Self::new(
                "action_approval_transition_invalid",
                "This approval can no longer be changed.",
                false,
            ),
            ScopeMismatch => Self::new(
                "action_approval_scope_mismatch",
                "The requested actor, target, action, or payload differs from the approval.",
                false,
            ),
            AlreadyConsumed => Self::new(
                "action_approval_already_consumed",
                "This approval has already been used.",
                false,
            ),
            Database => Self::database_unavailable(),
        }
    }
}

impl From<ExtensionError> for AppError {
    fn from(error: ExtensionError) -> Self {
        match error {
            ExtensionError::NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before managing extensions.",
                false,
            ),
            ExtensionError::WorkspaceChanged => Self::new(
                "extension_workspace_changed",
                "The selected workspace changed. Retry the extension action.",
                true,
            ),
            ExtensionError::InvalidReference | ExtensionError::DuplicateAssignment => Self::new(
                "invalid_extension_reference",
                "The requested extension reference is invalid.",
                false,
            ),
            ExtensionError::NotFound => Self::new(
                "extension_not_found",
                "The requested extension is no longer available.",
                false,
            ),
            ExtensionError::UnsupportedManifestVersion | ExtensionError::InvalidManifest => {
                Self::new(
                    "invalid_extension_manifest",
                    "This folder does not contain a supported Manifest V3 extension.",
                    false,
                )
            }
            ExtensionError::UnsafeSource | ExtensionError::UnsafeManagedPath => Self::new(
                "unsafe_extension_path",
                "The extension folder contains an unsupported or unsafe file path.",
                false,
            ),
            ExtensionError::ContentChanged => Self::new(
                "extension_content_changed",
                "The extension files changed. Import and review the new version before using it.",
                false,
            ),
            ExtensionError::ResourceLimit => Self::new(
                "extension_limit_exceeded",
                "This extension exceeds the supported size or file-count limits.",
                false,
            ),
            ExtensionError::StorageUnavailable | ExtensionError::Database => Self::new(
                "extension_data_unavailable",
                "Extension library data is unavailable.",
                true,
            ),
            ExtensionError::ProfileNotFound => Self::new(
                "profile_not_found",
                "The requested profile is no longer available.",
                false,
            ),
            ExtensionError::ProfileArchived => Self::new(
                "extension_profile_archived",
                "Archived profiles cannot be assigned extensions.",
                false,
            ),
            ExtensionError::ProfileBusy => Self::new(
                "extension_profile_busy",
                "Close the browser profile before changing extension assignments or removing this extension.",
                false,
            ),
            ExtensionError::ExtensionNotApproved => Self::new(
                "extension_not_approved",
                "Review and approve this exact extension version before assigning it.",
                false,
            ),
        }
    }
}

impl From<NetworkConfigError> for AppError {
    fn from(error: NetworkConfigError) -> Self {
        match error {
            NetworkConfigError::InvalidName => Self::new(
                "invalid_network_name",
                "Proxy name must be between 1 and 80 characters.",
                false,
            ),
            NetworkConfigError::InvalidProtocol => Self::new(
                "invalid_network_protocol",
                "Choose HTTP, HTTPS, or SOCKS5.",
                false,
            ),
            NetworkConfigError::InvalidHost => Self::new(
                "invalid_network_host",
                "Enter a valid proxy host without a scheme, credentials, path, or port.",
                false,
            ),
            NetworkConfigError::InvalidPort => Self::new(
                "invalid_network_port",
                "Proxy port must be between 1 and 65,535.",
                false,
            ),
            NetworkConfigError::InvalidLocation => Self::new(
                "invalid_network_location",
                "Proxy location must be 120 characters or fewer.",
                false,
            ),
            NetworkConfigError::CredentialsRequireHttps
            | NetworkConfigError::IncompleteCredentials
            | NetworkConfigError::InvalidCredentials => Self::new(
                "invalid_network_credentials",
                "Credentials require a valid HTTPS proxy username and password.",
                false,
            ),
            NetworkConfigError::NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before managing network settings.",
                false,
            ),
            NetworkConfigError::WorkspaceChanged => Self::new(
                "workspace_changed",
                "The selected workspace changed. Retry the network settings action.",
                true,
            ),
            NetworkConfigError::NotFound => Self::new(
                "network_resource_not_found",
                "The requested network configuration or profile is no longer available.",
                false,
            ),
            NetworkConfigError::ConfigurationChanged => Self::new(
                "network_configuration_changed",
                "The proxy configuration changed while the connection test was running. Run the test again.",
                true,
            ),
            NetworkConfigError::DuplicateName => Self::new(
                "duplicate_network_name",
                "A network configuration with this name already exists in the workspace.",
                false,
            ),
            NetworkConfigError::ProfileActive => Self::new(
                "network_profile_active",
                "Close the assigned browser profile before changing its network configuration.",
                false,
            ),
            NetworkConfigError::ProfileArchived => Self::new(
                "network_profile_archived",
                "Archived profiles cannot be assigned a network configuration.",
                false,
            ),
            NetworkConfigError::SecretUnavailable => Self::new(
                "keychain_unavailable",
                "Proxy credentials could not be stored securely in macOS Keychain.",
                true,
            ),
            NetworkConfigError::Database => Self::database_unavailable(),
        }
    }
}

impl From<WorkspaceError> for AppError {
    fn from(error: WorkspaceError) -> Self {
        match error {
            WorkspaceError::InvalidName => Self::new(
                "invalid_workspace_name",
                "Workspace name must be between 1 and 80 characters.",
                false,
            ),
            WorkspaceError::InvalidTimezone => {
                Self::new("invalid_timezone", "Choose a valid IANA timezone.", false)
            }
            WorkspaceError::UnsupportedLanguage => Self::new(
                "unsupported_content_language",
                "Choose English or Vietnamese.",
                false,
            ),
            WorkspaceError::NotFound => Self::new(
                "workspace_not_found",
                "The requested workspace is no longer available.",
                false,
            ),
            WorkspaceError::NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before changing its settings.",
                false,
            ),
            WorkspaceError::Database => Self::database_unavailable(),
        }
    }
}

impl From<ProfileError> for AppError {
    fn from(error: ProfileError) -> Self {
        match error {
            ProfileError::InvalidName => Self::new(
                "invalid_profile_name",
                "Profile name must be between 1 and 80 characters.",
                false,
            ),
            ProfileError::NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before managing profiles.",
                false,
            ),
            ProfileError::NotFound => Self::new(
                "profile_not_found",
                "The requested profile is no longer available.",
                false,
            ),
            ProfileError::Archived => Self::new(
                "profile_archived",
                "Archived profiles cannot be changed.",
                false,
            ),
            ProfileError::InvalidOrganizationReference => Self::new(
                "invalid_profile_organization_reference",
                "A folder or tag reference is invalid.",
                false,
            ),
            ProfileError::FolderNotFound => Self::new(
                "folder_not_found",
                "The requested folder is no longer available.",
                false,
            ),
            ProfileError::TagNotFound => Self::new(
                "tag_not_found",
                "The requested tag is no longer available.",
                false,
            ),
            ProfileError::Database => Self::database_unavailable(),
        }
    }
}

impl From<ProfileDetailError> for AppError {
    fn from(error: ProfileDetailError) -> Self {
        match error {
            ProfileDetailError::InvalidProfileReference => Self::new(
                "invalid_profile_reference",
                "The requested profile reference is invalid.",
                false,
            ),
            ProfileDetailError::InvalidIncidentReference => Self::new(
                "invalid_incident_reference",
                "The requested incident reference is invalid.",
                false,
            ),
            ProfileDetailError::NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before viewing profile details.",
                false,
            ),
            ProfileDetailError::NotFound => Self::new(
                "profile_detail_not_found",
                "The requested profile or incident is no longer available.",
                false,
            ),
            ProfileDetailError::Archived => Self::new(
                "profile_archived",
                "Archived profiles cannot be changed.",
                false,
            ),
            ProfileDetailError::InvalidNotes => Self::new(
                "invalid_profile_notes",
                "Profile notes must be 2,000 characters or fewer.",
                false,
            ),
            ProfileDetailError::IncidentNotOpen => Self::new(
                "incident_not_open",
                "The incident is already resolved.",
                false,
            ),
            ProfileDetailError::FreshCheckRequired => Self::new(
                "fresh_health_check_required",
                "Record a new manual verified health check before resolving this incident.",
                false,
            ),
            ProfileDetailError::Database => Self::database_unavailable(),
        }
    }
}

impl From<ProfileLeaseError> for AppError {
    fn from(error: ProfileLeaseError) -> Self {
        match error {
            ProfileLeaseError::InvalidProfileReference => Self::new(
                "invalid_profile_reference",
                "The requested profile reference is invalid.",
                false,
            ),
            ProfileLeaseError::NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before managing profile sessions.",
                false,
            ),
            ProfileLeaseError::NotFound => Self::new(
                "profile_not_found",
                "The requested profile is no longer available.",
                false,
            ),
            ProfileLeaseError::Archived => Self::new(
                "profile_archived",
                "Archived profiles cannot be opened.",
                false,
            ),
            ProfileLeaseError::Busy => Self::new(
                "profile_busy",
                "This profile is busy in another app instance.",
                true,
            ),
            ProfileLeaseError::NotOwner => Self::new(
                "profile_lease_not_owned",
                "This app instance does not own the profile session.",
                false,
            ),
            ProfileLeaseError::WorkerInputBlocked => Self::new(
                "worker_input_blocked",
                "Worker input is paused or under manual control.",
                false,
            ),
            ProfileLeaseError::Database => Self::database_unavailable(),
        }
    }
}

impl From<SocialAccountError> for AppError {
    fn from(error: SocialAccountError) -> Self {
        match error {
            SocialAccountError::InvalidProfileReference => Self::new(
                "invalid_profile_reference",
                "The requested profile reference is invalid.",
                false,
            ),
            SocialAccountError::InvalidAccountReference => Self::new(
                "invalid_social_account_reference",
                "The requested social account reference is invalid.",
                false,
            ),
            SocialAccountError::InvalidPlatform => Self::new(
                "invalid_social_platform",
                "Enter a valid platform name.",
                false,
            ),
            SocialAccountError::InvalidExternalId => Self::new(
                "invalid_social_account_name",
                "Enter a valid account name or ID.",
                false,
            ),
            SocialAccountError::NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before managing social accounts.",
                false,
            ),
            SocialAccountError::ProfileNotFound => Self::new(
                "profile_not_found",
                "The requested profile is no longer available.",
                false,
            ),
            SocialAccountError::AccountNotFound => Self::new(
                "social_account_not_found",
                "The requested social account is no longer available.",
                false,
            ),
            SocialAccountError::ProfileArchived => Self::new(
                "profile_archived",
                "Archived profiles cannot be verified.",
                false,
            ),
            SocialAccountError::Duplicate => Self::new(
                "duplicate_social_account",
                "This account is already recorded for the profile.",
                false,
            ),
            SocialAccountError::NotActionReady => Self::new(
                "social_account_not_action_ready",
                "The account needs human verification before an action.",
                false,
            ),
            SocialAccountError::Database => Self::new(
                "social_account_data_unavailable",
                "Social account data is unavailable.",
                true,
            ),
        }
    }
}

impl From<SocialIdentityError> for AppError {
    fn from(error: SocialIdentityError) -> Self {
        use SocialIdentityError::*;

        match error {
            InvalidAccountReference => Self::new(
                "invalid_social_account_reference",
                "The requested social account reference is invalid.",
                false,
            ),
            AccountNotFound => Self::new(
                "social_account_not_found",
                "The requested social account is no longer available.",
                false,
            ),
            ProfileArchived => Self::new(
                "profile_archived",
                "Archived profiles cannot manage social identities.",
                false,
            ),
            InvalidIdentityReference => Self::new(
                "invalid_social_identity_reference",
                "The requested social identity reference is invalid.",
                false,
            ),
            IdentityNotFound => Self::new(
                "social_identity_not_found",
                "The requested social identity is no longer available.",
                false,
            ),
            InvalidExternalId => Self::new(
                "invalid_social_identity_or_target_id",
                "Enter a valid identity or target ID.",
                false,
            ),
            InvalidDisplayName => Self::new(
                "invalid_social_identity_name",
                "Identity name must be between 1 and 100 characters.",
                false,
            ),
            DuplicateIdentity => Self::new(
                "duplicate_social_identity",
                "That identity is already recorded for this account.",
                false,
            ),
            InvalidTargetReference => Self::new(
                "invalid_social_target_reference",
                "The requested target reference is invalid.",
                false,
            ),
            InvalidTargetUrl => Self::new(
                "invalid_social_target_url",
                "Target must be a valid HTTPS URL without credentials.",
                false,
            ),
            TargetConflict => Self::new(
                "social_target_conflict",
                "The saved target details conflict with this URL.",
                false,
            ),
            DuplicateRelationship => Self::new(
                "duplicate_identity_target",
                "That identity is already linked to this target.",
                false,
            ),
            IdentityTargetNotFound => Self::new(
                "identity_target_not_found",
                "The requested identity and target link is unavailable.",
                false,
            ),
            PermissionNotConfirmed => Self::new(
                "identity_target_permission_not_confirmed",
                "Confirm access for this identity and target before an action.",
                false,
            ),
            PageIdentityMismatch => Self::new(
                "facebook_page_identity_mismatch",
                "Enter the Facebook Page target ID that matches the selected Page identity.",
                false,
            ),
            PageUrlNotConfirmed => Self::new(
                "facebook_page_url_unconfirmed",
                "Confirm that this Facebook Page URL belongs to the selected Page identity.",
                false,
            ),
            AccountNotActionReady => Self::new(
                "identity_target_account_not_action_ready",
                "The linked social account is not verified and ready.",
                false,
            ),
            PlatformMismatch => Self::new(
                "social_identity_platform_mismatch",
                "The identity and target must use the same platform.",
                false,
            ),
            NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before managing identities and targets.",
                false,
            ),
            Database => Self::new(
                "social_identity_data_unavailable",
                "Social identity and target data is unavailable.",
                true,
            ),
        }
    }
}

impl From<FacebookTargetError> for AppError {
    fn from(error: FacebookTargetError) -> Self {
        use FacebookTargetError::*;

        match error {
            InvalidIdentityReference => Self::new(
                "facebook_identity_reference_invalid",
                "The selected Facebook identity is invalid.",
                false,
            ),
            IdentityNotFound => Self::new(
                "facebook_identity_unavailable",
                "The selected Facebook identity is unavailable in this workspace.",
                false,
            ),
            WrongPageIdentity => Self::new(
                "facebook_page_identity_mismatch",
                "Enter the Page target ID that matches the selected Page identity.",
                false,
            ),
            InvalidFacebookUrl => Self::new(
                "facebook_target_url_invalid",
                "Enter a valid HTTPS Facebook Page or group URL.",
                false,
            ),
            InvalidExternalId => Self::new(
                "facebook_target_id_invalid",
                "Enter a valid Facebook target ID.",
                false,
            ),
            InvalidTargetReference => Self::new(
                "facebook_target_reference_invalid",
                "The selected Facebook target reference is invalid.",
                false,
            ),
            TargetNotFound => Self::new(
                "facebook_target_unavailable",
                "The selected Facebook target is unavailable in this workspace.",
                false,
            ),
            TargetConflict => Self::new(
                "facebook_target_conflict",
                "That Facebook URL is already saved with different target details.",
                false,
            ),
            DuplicateRelationship => Self::new(
                "facebook_target_already_linked",
                "That identity is already linked to this Facebook target.",
                false,
            ),
            ConfirmationRequired => Self::new(
                "facebook_manual_confirmation_required",
                "Confirm that you checked this status manually in Facebook.",
                false,
            ),
            InvalidMembershipResult => Self::new(
                "facebook_membership_result_invalid",
                "Choose joined or not a member for a manual group membership check.",
                false,
            ),
            InvalidRelevanceNote => Self::new(
                "facebook_group_note_invalid",
                "The group relevance note must be 1 to 1000 characters.",
                false,
            ),
            ProfileArchived => Self::new(
                "facebook_profile_archived",
                "Archived profiles cannot manage Facebook targets.",
                false,
            ),
            NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before managing Facebook targets.",
                false,
            ),
            Database => Self::database_unavailable(),
        }
    }
}

impl From<FacebookReaderError> for AppError {
    fn from(error: FacebookReaderError) -> Self {
        use FacebookReaderError::*;

        match error {
            TargetUnavailable => Self::new(
                "facebook_read_target_unavailable",
                "The selected Facebook Page is unavailable in this workspace.",
                false,
            ),
            TargetNotReady => Self::new(
                "facebook_read_target_not_ready",
                "Confirm this Page identity and its local read access checklist before reading.",
                false,
            ),
            UnsupportedTarget => Self::new(
                "facebook_read_target_unsupported",
                "This reader supports Facebook Pages only. Facebook Groups are not supported by the current API scope.",
                false,
            ),
            InvalidPageId => Self::new(
                "facebook_read_page_id_invalid",
                "The selected Page ID cannot be used with the Facebook Graph API.",
                false,
            ),
            InvalidPostReference => Self::new(
                "facebook_read_post_invalid",
                "Choose a post returned for the selected Facebook Page.",
                false,
            ),
            PostNotRead => Self::new(
                "facebook_read_post_not_loaded",
                "Read comments only for a post returned by this Page in the current view.",
                false,
            ),
            InvalidAccessToken => Self::new(
                "facebook_read_token_invalid",
                "Enter a valid Facebook access token without spaces or line breaks.",
                false,
            ),
            InvalidLimit => Self::new(
                "facebook_read_limit_invalid",
                "Facebook reads are limited to 25 results per request.",
                false,
            ),
            TokenRejected => Self::new(
                "facebook_read_token_rejected",
                "Meta rejected this access token. Check its validity in Facebook.",
                false,
            ),
            PermissionDenied => Self::new(
                "facebook_read_permission_denied",
                "Meta denied this read under its access or platform rules. Check Page visibility, task access, and approved read permissions.",
                false,
            ),
            RateLimited => Self::new(
                "facebook_read_rate_limited",
                "Meta rate-limited this read. Wait before trying again.",
                true,
            ),
            Unavailable => Self::new(
                "facebook_read_unavailable",
                "Meta could not be reached. No read result was saved; retry when available.",
                true,
            ),
            InvalidResponse => Self::new(
                "facebook_read_response_invalid",
                "Meta returned data this reader could not safely process.",
                false,
            ),
            Database => Self::database_unavailable(),
        }
    }
}

impl From<OrganizationError> for AppError {
    fn from(error: OrganizationError) -> Self {
        use OrganizationError::*;

        match error {
            InvalidFolderName => Self::new(
                "invalid_folder_name",
                "Folder name must be between 1 and 80 characters.",
                false,
            ),
            InvalidTagName => Self::new(
                "invalid_tag_name",
                "Tag name must be between 1 and 80 characters.",
                false,
            ),
            InvalidFolderReference => Self::new(
                "invalid_folder_reference",
                "The requested folder reference is invalid.",
                false,
            ),
            InvalidTagReference => Self::new(
                "invalid_tag_reference",
                "The requested tag reference is invalid.",
                false,
            ),
            FolderNotFound => Self::new(
                "folder_not_found",
                "The requested folder is no longer available.",
                false,
            ),
            TagNotFound => Self::new(
                "tag_not_found",
                "The requested tag is no longer available.",
                false,
            ),
            DuplicateFolderName => Self::new(
                "duplicate_folder_name",
                "A folder with that name already exists in this workspace.",
                false,
            ),
            DuplicateTagName => Self::new(
                "duplicate_tag_name",
                "A tag with that name already exists in this workspace.",
                false,
            ),
            NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before managing folders and tags.",
                false,
            ),
            Database => Self::new(
                "organization_data_unavailable",
                "Folder and tag data is unavailable.",
                true,
            ),
        }
    }
}

impl From<BrowserError> for AppError {
    fn from(error: BrowserError) -> Self {
        match error {
            BrowserError::InvalidProfileReference => Self::new(
                "invalid_profile_reference",
                "The requested profile reference is invalid.",
                false,
            ),
            BrowserError::InvalidUrl => Self::new(
                "browser_read_url_not_allowed",
                "Use an HTTPS URL from a supported platform.",
                false,
            ),
            BrowserError::ProfileArchived => Self::new(
                "profile_archived",
                "Archived profiles cannot launch a browser.",
                false,
            ),
            BrowserError::ProfileNotRunning => Self::new(
                "browser_profile_not_running",
                "Open the profile browser before using read tools.",
                false,
            ),
            BrowserError::ProfileBusy => Self::new(
                "browser_profile_busy",
                "The profile is open in another app instance.",
                false,
            ),
            BrowserError::ProfileNotOwned => Self::new(
                "browser_profile_not_owned",
                "This app instance does not own the browser session.",
                false,
            ),
            BrowserError::WorkerInputBlocked => Self::new(
                "browser_worker_input_blocked",
                "Resume worker control before using browser read tools.",
                false,
            ),
            BrowserError::UnsafeDirectory | BrowserError::DirectoryUnavailable => Self::new(
                "browser_profile_storage_unavailable",
                "Browser profile storage is unavailable.",
                true,
            ),
            BrowserError::RuntimeUnavailable => Self::new(
                "browser_runtime_unavailable",
                "The bundled browser runtime is unavailable.",
                true,
            ),
            BrowserError::SidecarUnavailable => Self::new(
                "browser_service_unavailable",
                "The local browser service could not start.",
                true,
            ),
            BrowserError::Protocol => Self::new(
                "browser_service_protocol_error",
                "The local browser service returned an invalid response.",
                true,
            ),
            BrowserError::TimedOut => Self::new(
                "browser_state_unconfirmed",
                "Browser state could not be confirmed. Check its window and refresh status.",
                true,
            ),
            BrowserError::LaunchFailed => Self::new(
                "browser_launch_failed",
                "The browser could not launch. Check the local app and try again.",
                true,
            ),
            BrowserError::ScreenshotLimit => Self::new(
                "evidence_capture_limit",
                "The current browser viewport or screenshot exceeds the supported size.",
                false,
            ),
            BrowserError::ScreenshotFailed => Self::new(
                "evidence_capture_failed",
                "The current browser page could not be captured.",
                true,
            ),
            BrowserError::OperationFailed => Self::new(
                "browser_operation_failed",
                "The browser action could not be completed.",
                true,
            ),
        }
    }
}

impl From<JobQueueError> for AppError {
    fn from(error: JobQueueError) -> Self {
        match error {
            JobQueueError::Database => Self::new(
                "job_queue_unavailable",
                "The local job queue is unavailable.",
                true,
            ),
            JobQueueError::NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before using the job queue.",
                false,
            ),
            JobQueueError::WorkspaceChanged => Self::new(
                "workspace_changed",
                "The selected workspace changed. Reload the job queue.",
                true,
            ),
            JobQueueError::InvalidReference => Self::new(
                "invalid_job_reference",
                "The requested job or profile reference is invalid.",
                false,
            ),
            JobQueueError::InvalidName => Self::new(
                "invalid_job_batch_name",
                "Batch name must be between 1 and 80 characters.",
                false,
            ),
            JobQueueError::InvalidIdempotencyKey => Self::new(
                "invalid_job_idempotency_key",
                "The request idempotency key is invalid.",
                false,
            ),
            JobQueueError::InvalidBatchSize => Self::new(
                "invalid_job_batch_size",
                "A read batch must contain between 1 and 20 URLs.",
                false,
            ),
            JobQueueError::InvalidSourceUrl => Self::new(
                "invalid_job_source_url",
                "Use a supported HTTPS URL without credentials, fragments, or sensitive query values.",
                false,
            ),
            JobQueueError::DuplicateSourceUrl => Self::new(
                "duplicate_job_source_url",
                "A batch cannot contain the same source URL twice.",
                false,
            ),
            JobQueueError::ProfileNotFound => Self::new(
                "profile_not_found",
                "The requested profile is no longer available.",
                false,
            ),
            JobQueueError::ProfileArchived => Self::new(
                "profile_archived",
                "Archived profiles cannot run read jobs.",
                false,
            ),
            JobQueueError::IdempotencyConflict => Self::new(
                "job_idempotency_conflict",
                "This idempotency key was already used for a different batch.",
                false,
            ),
            JobQueueError::InvalidTransition => Self::new(
                "invalid_job_transition",
                "The job batch cannot make that state transition.",
                false,
            ),
            JobQueueError::ProfileBusy => Self::new(
                "profile_busy",
                "A read is still running for this profile. Retry after it reaches a safe boundary.",
                true,
            ),
            JobQueueError::WorkerUnavailable => Self::new(
                "worker_unavailable",
                "Open this profile in worker mode before running read jobs.",
                false,
            ),
        }
    }
}

impl From<ActivityError> for AppError {
    fn from(error: ActivityError) -> Self {
        match error {
            ActivityError::Database => Self::new(
                "activity_unavailable",
                "The local activity history is unavailable.",
                true,
            ),
            ActivityError::NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before viewing activity.",
                false,
            ),
            ActivityError::WorkspaceChanged => Self::new(
                "workspace_changed",
                "The selected workspace changed. Reload activity.",
                true,
            ),
            ActivityError::InvalidReference | ActivityError::InvalidFilter => Self::new(
                "invalid_activity_filter",
                "One or more activity filters are not supported.",
                false,
            ),
            ActivityError::RunNotFound => Self::new(
                "activity_run_not_found",
                "The requested run is no longer available.",
                false,
            ),
            ActivityError::InvalidSourceUrl => Self::new(
                "invalid_activity_source",
                "The saved source is not an approved read-only page URL.",
                false,
            ),
            ActivityError::SourceNotFound => Self::new(
                "activity_source_not_found",
                "The source is no longer available in this workspace.",
                false,
            ),
            ActivityError::OpenFailed => Self::new(
                "activity_source_open_failed",
                "The source page could not be opened by the system browser.",
                true,
            ),
        }
    }
}

impl From<ScheduleError> for AppError {
    fn from(error: ScheduleError) -> Self {
        use ScheduleError::*;
        match error {
            Database => Self::new(
                "schedule_unavailable",
                "Scheduled read data is unavailable.",
                true,
            ),
            InvalidReference => Self::new(
                "invalid_schedule_reference",
                "The requested schedule reference is invalid.",
                false,
            ),
            InvalidName => Self::new(
                "invalid_schedule_name",
                "Schedule name must be between 1 and 80 characters.",
                false,
            ),
            InvalidTimezone => Self::new(
                "invalid_schedule_timezone",
                "Choose a valid IANA timezone.",
                false,
            ),
            InvalidLocalDateTime => Self::new(
                "invalid_schedule_time",
                "Choose a local date and time with minute precision.",
                false,
            ),
            NonexistentLocalTime => Self::new(
                "schedule_time_does_not_exist",
                "That local time does not exist because of a clock change.",
                false,
            ),
            AmbiguousLocalTime => Self::new(
                "schedule_time_is_ambiguous",
                "That local time occurs twice because of a clock change.",
                false,
            ),
            TooSoon => Self::new(
                "schedule_time_too_soon",
                "Schedule the read at least 60 seconds in the future.",
                false,
            ),
            TooFar => Self::new(
                "schedule_time_too_far",
                "Schedules can be set up to 90 days in the future.",
                false,
            ),
            InvalidBatchSize => Self::new(
                "invalid_schedule_url_count",
                "A scheduled read must contain between 1 and 20 URLs.",
                false,
            ),
            InvalidSourceUrl => Self::new(
                "invalid_schedule_source_url",
                "Use a supported HTTPS URL without credentials, fragments, or sensitive query values.",
                false,
            ),
            DuplicateSourceUrl => Self::new(
                "duplicate_schedule_source_url",
                "A schedule cannot contain the same source URL twice.",
                false,
            ),
            ProfileNotFound => Self::new(
                "profile_not_found",
                "The requested profile is no longer available.",
                false,
            ),
            ProfileArchived => Self::new(
                "profile_archived",
                "Archived profiles cannot have scheduled reads.",
                false,
            ),
            NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before managing schedules.",
                false,
            ),
            WorkspaceChanged => Self::new(
                "workspace_changed",
                "The selected workspace changed. Reload schedules and try again.",
                true,
            ),
            NotFound => Self::new(
                "schedule_not_found",
                "The requested schedule is no longer available.",
                false,
            ),
            InvalidTransition => Self::new(
                "schedule_not_cancellable",
                "Only a pending schedule can be cancelled.",
                false,
            ),
            WorkspaceTimezoneChanged => Self::new(
                "schedule_timezone_changed",
                "The workspace timezone changed since preview. Review the selected time again.",
                true,
            ),
        }
    }
}

impl From<crate::evidence::EvidenceError> for AppError {
    fn from(error: crate::evidence::EvidenceError) -> Self {
        use crate::evidence::EvidenceError;

        match error {
            EvidenceError::InvalidProfileReference => Self::new(
                "invalid_profile_reference",
                "The requested profile reference is invalid.",
                false,
            ),
            EvidenceError::InvalidEvidenceReference => Self::new(
                "invalid_evidence_reference",
                "The requested evidence reference is invalid.",
                false,
            ),
            EvidenceError::UnsupportedSource => Self::new(
                "browser_read_url_not_allowed",
                "Capture requires a supported HTTPS page in the browser.",
                false,
            ),
            EvidenceError::InvalidImage => Self::new(
                "invalid_evidence_image",
                "The browser screenshot is not a supported PNG image.",
                false,
            ),
            EvidenceError::LimitReached => Self::new(
                "evidence_limit_reached",
                "This profile has reached its 25 active evidence captures.",
                false,
            ),
            EvidenceError::NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before viewing evidence.",
                false,
            ),
            EvidenceError::ProfileNotFound => Self::new(
                "profile_not_found",
                "The requested profile is not in the selected workspace.",
                false,
            ),
            EvidenceError::ProfileArchived => Self::new(
                "profile_archived",
                "Archived profiles cannot capture new evidence.",
                false,
            ),
            EvidenceError::EvidenceNotFound => Self::new(
                "evidence_not_found",
                "The requested evidence is no longer available.",
                false,
            ),
            EvidenceError::FileUnavailable => Self::new(
                "evidence_file_unavailable",
                "The saved screenshot file is missing or unavailable.",
                false,
            ),
            EvidenceError::CorruptFile => Self::new(
                "evidence_file_corrupt",
                "The saved screenshot failed its integrity check.",
                false,
            ),
            EvidenceError::StorageUnavailable => Self::new(
                "evidence_storage_unavailable",
                "Local evidence storage is unavailable.",
                true,
            ),
        }
    }
}

impl From<SecretError> for AppError {
    fn from(error: SecretError) -> Self {
        match error {
            SecretError::InvalidSecret => Self::new(
                "invalid_provider_key",
                "Enter a valid provider key (1–4096 bytes, without control characters).",
                false,
            ),
            SecretError::NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before managing provider credentials.",
                false,
            ),
            SecretError::NoSavedKey => Self::new(
                "provider_key_missing",
                "No provider key is saved for this workspace.",
                false,
            ),
            SecretError::InvalidReference => Self::new(
                "provider_key_metadata_invalid",
                "Provider credential metadata is invalid.",
                false,
            ),
            SecretError::WorkspaceChanged => Self::new(
                "workspace_changed",
                "The selected workspace changed. Retry the action.",
                true,
            ),
            SecretError::Database => Self::database_unavailable(),
            SecretError::KeychainUnavailable => Self::new(
                "keychain_unavailable",
                "The macOS Keychain is unavailable.",
                true,
            ),
            SecretError::SaveFailed => Self::new(
                "provider_key_save_failed",
                "The provider key could not be saved to Keychain.",
                true,
            ),
            SecretError::RemoveFailed => Self::new(
                "provider_key_remove_failed",
                "The provider key could not be removed from Keychain.",
                true,
            ),
        }
    }
}

impl From<ProviderError> for AppError {
    fn from(error: ProviderError) -> Self {
        match error {
            ProviderError::Secret(secret_error) => Self::from(secret_error),
            ProviderError::Database => Self::database_unavailable(),
            ProviderError::InvalidWorkspaceId => Self::new(
                "invalid_provider_workspace",
                "The requested workspace reference is invalid.",
                false,
            ),
            ProviderError::NoWorkspaceSelected => Self::new(
                "no_workspace_selected",
                "Select a workspace before configuring an AI provider.",
                false,
            ),
            ProviderError::WorkspaceChanged => Self::new(
                "workspace_changed",
                "The selected workspace changed. Reload integrations and retry.",
                true,
            ),
            ProviderError::InvalidProvider => Self::new(
                "invalid_ai_provider",
                "Choose a supported AI provider.",
                false,
            ),
            ProviderError::InvalidModel => {
                Self::new("invalid_ai_model", "Choose a supported AI model.", false)
            }
            ProviderError::NotConfigured => Self::new(
                "ai_provider_not_configured",
                "Save an AI provider and model before testing the connection.",
                false,
            ),
            ProviderError::ClientUnavailable => Self::new(
                "ai_provider_test_unavailable",
                "The AI provider connection test could not be initialized.",
                true,
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::AppError;
    use crate::{
        browser::BrowserError, facebook_targets::FacebookTargetError,
        organization::OrganizationError, profile_details::ProfileDetailError,
        profile_leases::ProfileLeaseError, profiles::ProfileError, secrets::SecretError,
        social_accounts::SocialAccountError, social_identity_targets::SocialIdentityError,
        workspace::WorkspaceError,
    };

    #[test]
    fn database_errors_serialize_to_a_safe_stable_envelope() {
        let error = AppError::database_unavailable();
        let serialized = serde_json::to_value(error).expect("serialize app error");

        assert_eq!(serialized["code"], "database_unavailable");
        assert_eq!(
            serialized["message"],
            "The local database is unavailable. Check app data access and retry."
        );
        assert_eq!(serialized["retryable"], true);
        assert_eq!(
            serialized
                .as_object()
                .expect("error envelope")
                .keys()
                .map(String::as_str)
                .collect::<std::collections::BTreeSet<_>>(),
            std::collections::BTreeSet::from(["code", "message", "retryable"])
        );
        assert!(!serialized.to_string().contains("sqlite"));
        assert!(!serialized.to_string().contains("token"));
    }

    #[test]
    fn workspace_and_secret_failures_use_safe_codes_not_source_details() {
        let workspace = AppError::from(WorkspaceError::InvalidTimezone);
        let secret = AppError::from(SecretError::SaveFailed);
        let workspace_json = serde_json::to_value(workspace).expect("workspace envelope");
        let secret_json = serde_json::to_value(secret).expect("secret envelope");

        assert_eq!(workspace_json["code"], "invalid_timezone");
        assert_eq!(workspace_json["retryable"], false);
        assert_eq!(secret_json["code"], "provider_key_save_failed");
        assert_eq!(secret_json["retryable"], true);
        assert!(!secret_json.to_string().contains("canary"));
    }

    #[test]
    fn profile_failures_use_stable_codes_without_database_details() {
        let invalid_name = AppError::from(ProfileError::InvalidName);
        let archived = AppError::from(ProfileError::Archived);
        let invalid_json = serde_json::to_value(invalid_name).expect("invalid name envelope");
        let archived_json = serde_json::to_value(archived).expect("archived envelope");

        assert_eq!(invalid_json["code"], "invalid_profile_name");
        assert_eq!(invalid_json["retryable"], false);
        assert_eq!(archived_json["code"], "profile_archived");
        assert_eq!(archived_json["retryable"], false);
        assert!(!archived_json.to_string().contains("sqlite"));
    }

    #[test]
    fn profile_detail_failures_use_safe_codes_for_manual_recheck_and_notes() {
        let fresh_check = AppError::from(ProfileDetailError::FreshCheckRequired);
        let invalid_notes = AppError::from(ProfileDetailError::InvalidNotes);
        let already_resolved = AppError::from(ProfileDetailError::IncidentNotOpen);
        let fresh_json = serde_json::to_value(fresh_check).expect("fresh-check envelope");
        let notes_json = serde_json::to_value(invalid_notes).expect("notes envelope");
        let resolved_json = serde_json::to_value(already_resolved).expect("incident envelope");

        assert_eq!(fresh_json["code"], "fresh_health_check_required");
        assert_eq!(fresh_json["retryable"], false);
        assert_eq!(notes_json["code"], "invalid_profile_notes");
        assert_eq!(resolved_json["code"], "incident_not_open");
        assert!(!fresh_json.to_string().contains("cookie"));
        assert!(!notes_json.to_string().contains("sqlite"));
    }

    #[test]
    fn profile_lease_failures_use_safe_owner_and_control_messages() {
        let busy = AppError::from(ProfileLeaseError::Busy);
        let blocked = AppError::from(ProfileLeaseError::WorkerInputBlocked);
        let busy_json = serde_json::to_value(busy).expect("busy envelope");
        let blocked_json = serde_json::to_value(blocked).expect("worker guard envelope");

        assert_eq!(busy_json["code"], "profile_busy");
        assert_eq!(busy_json["retryable"], true);
        assert_eq!(
            busy_json["message"],
            "This profile is busy in another app instance."
        );
        assert_eq!(blocked_json["code"], "worker_input_blocked");
        assert!(!busy_json.to_string().contains("aaaaaaaa"));
        assert!(!busy_json.to_string().contains("owner_id"));
    }

    #[test]
    fn browser_read_failures_use_safe_stable_errors() {
        let invalid_url = AppError::from(BrowserError::InvalidUrl);
        let not_running = AppError::from(BrowserError::ProfileNotRunning);
        let busy = AppError::from(BrowserError::ProfileBusy);
        let not_owned = AppError::from(BrowserError::ProfileNotOwned);
        let paused = AppError::from(BrowserError::WorkerInputBlocked);
        let invalid_json = serde_json::to_value(invalid_url).expect("invalid URL envelope");
        let not_running_json = serde_json::to_value(not_running).expect("closed profile envelope");
        let busy_json = serde_json::to_value(busy).expect("busy profile envelope");
        let not_owned_json = serde_json::to_value(not_owned).expect("ownership envelope");
        let paused_json = serde_json::to_value(paused).expect("control mode envelope");

        assert_eq!(invalid_json["code"], "browser_read_url_not_allowed");
        assert_eq!(not_running_json["code"], "browser_profile_not_running");
        assert_eq!(busy_json["code"], "browser_profile_busy");
        assert_eq!(not_owned_json["code"], "browser_profile_not_owned");
        assert_eq!(paused_json["code"], "browser_worker_input_blocked");
        assert!(!invalid_json.to_string().contains("secret"));
        assert!(!not_owned_json.to_string().contains("owner_id"));
    }

    #[test]
    fn social_account_failures_hide_identifiers_and_explain_manual_gate() {
        let duplicate = AppError::from(SocialAccountError::Duplicate);
        let not_ready = AppError::from(SocialAccountError::NotActionReady);
        let duplicate_json = serde_json::to_value(duplicate).expect("duplicate envelope");
        let not_ready_json = serde_json::to_value(not_ready).expect("health gate envelope");

        assert_eq!(duplicate_json["code"], "duplicate_social_account");
        assert_eq!(not_ready_json["code"], "social_account_not_action_ready");
        assert!(!duplicate_json.to_string().contains("@secret_handle"));
        assert!(!not_ready_json.to_string().contains("cookie"));
        assert!(!not_ready_json.to_string().contains("sqlite"));
    }

    #[test]
    fn identity_and_target_failures_use_safe_stable_envelopes() {
        let invalid_url = AppError::from(SocialIdentityError::InvalidTargetUrl);
        let mismatch = AppError::from(SocialIdentityError::PlatformMismatch);
        let permission = AppError::from(SocialIdentityError::PermissionNotConfirmed);
        let page_mismatch = AppError::from(SocialIdentityError::PageIdentityMismatch);
        let page_url_unconfirmed = AppError::from(SocialIdentityError::PageUrlNotConfirmed);
        let account = AppError::from(SocialIdentityError::AccountNotActionReady);
        let invalid_json = serde_json::to_value(invalid_url).expect("invalid URL envelope");
        let mismatch_json = serde_json::to_value(mismatch).expect("platform mismatch envelope");
        let permission_json = serde_json::to_value(permission).expect("permission envelope");
        let page_mismatch_json =
            serde_json::to_value(page_mismatch).expect("Page mismatch envelope");
        let page_url_json = serde_json::to_value(page_url_unconfirmed).expect("Page URL envelope");
        let account_json = serde_json::to_value(account).expect("account readiness envelope");

        assert_eq!(invalid_json["code"], "invalid_social_target_url");
        assert_eq!(invalid_json["retryable"], false);
        assert_eq!(mismatch_json["code"], "social_identity_platform_mismatch");
        assert_eq!(
            page_mismatch_json["code"],
            "facebook_page_identity_mismatch"
        );
        assert_eq!(page_url_json["code"], "facebook_page_url_unconfirmed");
        assert_eq!(
            permission_json["code"],
            "identity_target_permission_not_confirmed"
        );
        assert_eq!(
            account_json["code"],
            "identity_target_account_not_action_ready"
        );
        assert!(!invalid_json.to_string().contains("access_token"));
        assert!(!mismatch_json.to_string().contains("sqlite"));
        assert!(!permission_json.to_string().contains("cookie"));
        assert!(!account_json.to_string().contains("sqlite"));
    }

    #[test]
    fn facebook_membership_result_failure_uses_a_stable_safe_code() {
        let error = AppError::from(FacebookTargetError::InvalidMembershipResult);
        let serialized = serde_json::to_value(error).expect("Facebook membership error envelope");

        assert_eq!(serialized["code"], "facebook_membership_result_invalid");
        assert_eq!(serialized["retryable"], false);
        assert!(!serialized.to_string().contains("sqlite"));
    }

    #[test]
    fn browser_failures_use_safe_stable_envelopes() {
        let storage = AppError::from(BrowserError::UnsafeDirectory);
        let timeout = AppError::from(BrowserError::TimedOut);
        let storage_json = serde_json::to_value(storage).expect("storage error envelope");
        let timeout_json = serde_json::to_value(timeout).expect("timeout error envelope");

        assert_eq!(storage_json["code"], "browser_profile_storage_unavailable");
        assert_eq!(timeout_json["code"], "browser_state_unconfirmed");
        assert_eq!(timeout_json["retryable"], true);
        assert!(!storage_json.to_string().contains("/private/"));
        assert!(!timeout_json.to_string().contains("cookie"));
    }

    #[test]
    fn organization_failures_use_safe_stable_envelopes() {
        let duplicate = AppError::from(OrganizationError::DuplicateFolderName);
        let missing = AppError::from(OrganizationError::TagNotFound);
        let invalid_assignment = AppError::from(ProfileError::InvalidOrganizationReference);
        let duplicate_json = serde_json::to_value(duplicate).expect("duplicate envelope");
        let missing_json = serde_json::to_value(missing).expect("missing envelope");
        let invalid_json = serde_json::to_value(invalid_assignment).expect("invalid envelope");

        assert_eq!(duplicate_json["code"], "duplicate_folder_name");
        assert_eq!(missing_json["code"], "tag_not_found");
        assert_eq!(
            invalid_json["code"],
            "invalid_profile_organization_reference"
        );
        assert_eq!(invalid_json["retryable"], false);
        assert!(!duplicate_json.to_string().contains("sqlite"));
    }
}
