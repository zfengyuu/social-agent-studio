use crate::{
    database::DatabaseError, profiles::ProfileError, secrets::SecretError,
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
            ProfileError::Database => Self::database_unavailable(),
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

#[cfg(test)]
mod tests {
    use super::AppError;
    use crate::{profiles::ProfileError, secrets::SecretError, workspace::WorkspaceError};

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
}
