use crate::database::Database;
use serde::{Deserialize, Serialize};
use sqlx::{Sqlite, Transaction};
use std::{error::Error, fmt};
use url::Url;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum SocialIdentityKind {
    Personal,
    Page,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum SocialTargetKind {
    Page,
    Group,
    Profile,
    Channel,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum IdentityTargetPermissionState {
    NeedsConfirmation,
    UserConfirmed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum IdentityTargetPermissionSource {
    UserConfirmation,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SocialIdentity {
    pub id: String,
    pub account_id: String,
    pub platform: String,
    pub kind: SocialIdentityKind,
    pub external_id: String,
    pub display_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IdentityTarget {
    pub id: String,
    pub identity_id: String,
    pub target_id: String,
    pub platform: String,
    pub kind: SocialTargetKind,
    pub canonical_url: String,
    pub external_id: Option<String>,
    pub permission_state: IdentityTargetPermissionState,
    pub permission_source: Option<IdentityTargetPermissionSource>,
    pub permission_confirmed_at: Option<String>,
}

type IdentityTargetRow = (
    String,
    String,
    String,
    String,
    String,
    String,
    Option<String>,
    String,
    Option<String>,
);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SocialIdentityError {
    InvalidAccountReference,
    AccountNotFound,
    ProfileArchived,
    InvalidIdentityReference,
    IdentityNotFound,
    InvalidExternalId,
    InvalidDisplayName,
    DuplicateIdentity,
    InvalidTargetReference,
    InvalidTargetUrl,
    TargetConflict,
    DuplicateRelationship,
    IdentityTargetNotFound,
    PermissionNotConfirmed,
    PageIdentityMismatch,
    PageUrlNotConfirmed,
    AccountNotActionReady,
    PlatformMismatch,
    NoWorkspaceSelected,
    Database,
}

impl fmt::Display for SocialIdentityError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidAccountReference => "The requested social account reference is invalid.",
            Self::AccountNotFound => "The requested social account is no longer available.",
            Self::ProfileArchived => "Archived profiles cannot manage social identities.",
            Self::InvalidIdentityReference => "The requested social identity reference is invalid.",
            Self::IdentityNotFound => "The requested social identity is no longer available.",
            Self::InvalidExternalId => "Enter a valid identity or target ID.",
            Self::InvalidDisplayName => "Identity name must be between 1 and 100 characters.",
            Self::DuplicateIdentity => "That identity is already recorded for this account.",
            Self::InvalidTargetReference => "The requested target reference is invalid.",
            Self::InvalidTargetUrl => "Target must be a valid HTTPS URL without credentials.",
            Self::TargetConflict => "The saved target ID does not match this target URL.",
            Self::DuplicateRelationship => "That identity is already linked to this target.",
            Self::IdentityTargetNotFound => {
                "The requested identity and target link is unavailable."
            }
            Self::PermissionNotConfirmed => "This identity-target link needs user confirmation.",
            Self::PageIdentityMismatch => {
                "Enter the Facebook Page target ID that matches the selected Page identity."
            }
            Self::PageUrlNotConfirmed => {
                "Confirm that this Facebook Page URL belongs to the selected Page identity."
            }
            Self::AccountNotActionReady => "The linked social account is not verified and ready.",
            Self::PlatformMismatch => "The identity and target must use the same platform.",
            Self::NoWorkspaceSelected => {
                "Select a workspace before managing identities and targets."
            }
            Self::Database => "Social identity and target data is unavailable.",
        })
    }
}

impl Error for SocialIdentityError {}

impl From<sqlx::Error> for SocialIdentityError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

pub(crate) async fn list_social_identities(
    database: &Database,
) -> Result<Vec<SocialIdentity>, SocialIdentityError> {
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let rows = sqlx::query_as::<_, (String, String, String, String, String, String)>(
        "SELECT social_identities.id, social_identities.account_id, social_accounts.platform, \
                social_identities.kind, social_identities.external_id, social_identities.display_name \
         FROM social_identities \
         JOIN social_accounts ON social_accounts.id = social_identities.account_id \
         JOIN profiles ON profiles.id = social_accounts.profile_id \
         WHERE social_identities.workspace_id = ?1 AND profiles.workspace_id = ?1 \
         ORDER BY social_accounts.platform COLLATE NOCASE, social_identities.display_name COLLATE NOCASE, \
                  social_identities.id",
    )
    .bind(&workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    rows.into_iter().map(identity_from_row).collect()
}

pub(crate) async fn create_social_identity(
    database: &Database,
    account_id: &str,
    kind: SocialIdentityKind,
    external_id: &str,
    display_name: &str,
) -> Result<SocialIdentity, SocialIdentityError> {
    let account_id = validate_uuid(account_id, SocialIdentityError::InvalidAccountReference)?;
    let external_id = validate_text(external_id, 160, SocialIdentityError::InvalidExternalId)?;
    let display_name = validate_text(display_name, 100, SocialIdentityError::InvalidDisplayName)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let (platform, status) = sqlx::query_as::<_, (String, String)>(
        "SELECT social_accounts.platform, profiles.status FROM social_accounts \
         JOIN profiles ON profiles.id = social_accounts.profile_id \
         WHERE social_accounts.id = ?1 AND profiles.workspace_id = ?2",
    )
    .bind(&account_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(SocialIdentityError::AccountNotFound)?;
    if status == "archived" {
        return Err(SocialIdentityError::ProfileArchived);
    }
    if status != "active" {
        return Err(SocialIdentityError::Database);
    }

    let identity_id = Uuid::new_v4().to_string();
    let row = sqlx::query_as::<_, (String, String, String, String, String, String)>(
        "INSERT INTO social_identities \
             (id, workspace_id, account_id, kind, external_id, display_name, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         RETURNING id, account_id, ?7, kind, external_id, display_name",
    )
    .bind(&identity_id)
    .bind(&workspace_id)
    .bind(&account_id)
    .bind(identity_kind_name(kind))
    .bind(&external_id)
    .bind(&display_name)
    .bind(&platform)
    .fetch_one(&mut *transaction)
    .await;
    let row = match row {
        Ok(row) => row,
        Err(sqlx::Error::Database(error)) if error.is_unique_violation() => {
            return Err(SocialIdentityError::DuplicateIdentity);
        }
        Err(error) => return Err(error.into()),
    };
    transaction.commit().await?;
    identity_from_row(row)
}

pub(crate) async fn remove_social_identity(
    database: &Database,
    identity_id: &str,
) -> Result<(), SocialIdentityError> {
    let identity_id = validate_uuid(identity_id, SocialIdentityError::InvalidIdentityReference)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let deleted = sqlx::query("DELETE FROM social_identities WHERE id = ?1 AND workspace_id = ?2")
        .bind(&identity_id)
        .bind(&workspace_id)
        .execute(&mut *transaction)
        .await?;
    if deleted.rows_affected() == 0 {
        return Err(SocialIdentityError::IdentityNotFound);
    }
    transaction.commit().await?;
    Ok(())
}

pub(crate) async fn list_identity_targets(
    database: &Database,
) -> Result<Vec<IdentityTarget>, SocialIdentityError> {
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let rows = sqlx::query_as::<_, IdentityTargetRow>(
        "SELECT identity_targets.id, identity_targets.identity_id, social_targets.id, \
                social_targets.platform, social_targets.kind, social_targets.canonical_url, \
                social_targets.external_id, identity_targets.permissions_json, identity_targets.verified_at \
         FROM identity_targets \
         JOIN social_identities ON social_identities.id = identity_targets.identity_id \
         JOIN social_targets ON social_targets.id = identity_targets.target_id \
         JOIN social_accounts ON social_accounts.id = social_identities.account_id \
         JOIN profiles ON profiles.id = social_accounts.profile_id \
         WHERE identity_targets.workspace_id = ?1 AND social_identities.workspace_id = ?1 \
             AND social_targets.workspace_id = ?1 AND profiles.workspace_id = ?1 \
         ORDER BY social_targets.platform COLLATE NOCASE, social_targets.canonical_url COLLATE NOCASE, \
                  identity_targets.id",
    )
    .bind(&workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    rows.into_iter().map(identity_target_from_row).collect()
}

pub(crate) async fn create_identity_target(
    database: &Database,
    identity_id: &str,
    kind: SocialTargetKind,
    target_url: &str,
    external_id: Option<&str>,
) -> Result<IdentityTarget, SocialIdentityError> {
    let identity_id = validate_uuid(identity_id, SocialIdentityError::InvalidIdentityReference)?;
    let canonical_url = canonical_target_url(target_url)?;
    let external_id = external_id
        .map(|value| validate_text(value, 160, SocialIdentityError::InvalidExternalId))
        .transpose()?;

    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let (platform, profile_status, identity_kind, identity_external_id) =
        sqlx::query_as::<_, (String, String, String, String)>(
            "SELECT social_accounts.platform, profiles.status, social_identities.kind, \
                social_identities.external_id FROM social_identities \
         JOIN social_accounts ON social_accounts.id = social_identities.account_id \
         JOIN profiles ON profiles.id = social_accounts.profile_id \
         WHERE social_identities.id = ?1 AND social_identities.workspace_id = ?2 \
             AND profiles.workspace_id = ?2",
        )
        .bind(&identity_id)
        .bind(&workspace_id)
        .fetch_optional(&mut *transaction)
        .await?
        .ok_or(SocialIdentityError::IdentityTargetNotFound)?;
    if profile_status == "archived" {
        return Err(SocialIdentityError::ProfileArchived);
    }
    if profile_status != "active" {
        return Err(SocialIdentityError::Database);
    }
    let canonical_url = if platform == "facebook"
        && matches!(kind, SocialTargetKind::Page | SocialTargetKind::Group)
    {
        crate::facebook_targets::canonical_facebook_url(&canonical_url)
            .map_err(|_| SocialIdentityError::InvalidTargetUrl)?
    } else {
        canonical_url
    };
    if platform == "facebook"
        && kind == SocialTargetKind::Page
        && external_id
            .as_ref()
            .is_some_and(|target_id| identity_kind != "page" || target_id != &identity_external_id)
    {
        return Err(SocialIdentityError::PageIdentityMismatch);
    }

    let target_id = match sqlx::query_scalar::<_, String>(
        "INSERT INTO social_targets \
             (id, workspace_id, platform, kind, canonical_url, external_id, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         ON CONFLICT (workspace_id, platform, canonical_url) DO NOTHING \
         RETURNING id",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(&workspace_id)
    .bind(&platform)
    .bind(target_kind_name(kind))
    .bind(&canonical_url)
    .bind(&external_id)
    .fetch_optional(&mut *transaction)
    .await?
    {
        Some(id) => id,
        None => {
            let (id, saved_kind, saved_external_id): (String, String, Option<String>) = sqlx::query_as(
                "SELECT id, kind, external_id FROM social_targets \
                 WHERE workspace_id = ?1 AND platform = ?2 AND canonical_url = ?3",
            )
            .bind(&workspace_id)
            .bind(&platform)
            .bind(&canonical_url)
            .fetch_one(&mut *transaction)
            .await?;
            if saved_kind != target_kind_name(kind) {
                return Err(SocialIdentityError::TargetConflict);
            }
            if let (Some(new_id), Some(saved_id)) = (&external_id, &saved_external_id)
                && !new_id.eq_ignore_ascii_case(saved_id)
            {
                return Err(SocialIdentityError::TargetConflict);
            }
            if saved_external_id.is_none() && external_id.is_some() {
                sqlx::query(
                    "UPDATE social_targets SET external_id = ?1, \
                         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
                     WHERE id = ?2 AND workspace_id = ?3",
                )
                .bind(&external_id)
                .bind(&id)
                .bind(&workspace_id)
                .execute(&mut *transaction)
                .await?;
            }
            id
        }
    };

    if platform == "facebook" && kind == SocialTargetKind::Page {
        let target_external_id = sqlx::query_scalar::<_, Option<String>>(
            "SELECT external_id FROM social_targets WHERE id = ?1 AND workspace_id = ?2",
        )
        .bind(&target_id)
        .bind(&workspace_id)
        .fetch_one(&mut *transaction)
        .await?;
        if identity_kind != "page"
            || target_external_id.as_deref() != Some(identity_external_id.as_str())
        {
            return Err(SocialIdentityError::PageIdentityMismatch);
        }
    }

    let mapping_id = Uuid::new_v4().to_string();
    let row = sqlx::query_as::<_, IdentityTargetRow>(
        "INSERT INTO identity_targets \
             (id, workspace_id, identity_id, target_id, permissions_json, verified_at, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, '{}', NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         RETURNING id, identity_id, target_id, ?5, \
             (SELECT kind FROM social_targets WHERE id = ?4), \
             (SELECT canonical_url FROM social_targets WHERE id = ?4), \
             (SELECT external_id FROM social_targets WHERE id = ?4), permissions_json, verified_at",
    )
    .bind(&mapping_id)
    .bind(&workspace_id)
    .bind(&identity_id)
    .bind(&target_id)
    .bind(&platform)
    .fetch_one(&mut *transaction)
    .await;
    let row = match row {
        Ok(row) => row,
        Err(sqlx::Error::Database(error)) if error.is_unique_violation() => {
            return Err(SocialIdentityError::DuplicateRelationship);
        }
        Err(error) => return Err(error.into()),
    };
    transaction.commit().await?;
    identity_target_from_row(row)
}

pub(crate) async fn set_identity_target_permission(
    database: &Database,
    mapping_id: &str,
    permission_state: IdentityTargetPermissionState,
) -> Result<IdentityTarget, SocialIdentityError> {
    let mapping_id = validate_uuid(mapping_id, SocialIdentityError::InvalidTargetReference)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let (
        account_platform,
        identity_kind,
        identity_external_id,
        target_kind,
        target_external_id,
        target_url,
        profile_status,
    ) = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            String,
            Option<String>,
            String,
            String,
        ),
    >(
        "SELECT social_accounts.platform, social_identities.kind, social_identities.external_id, \
                    social_targets.kind, social_targets.external_id, social_targets.canonical_url, \
                    profiles.status FROM identity_targets \
             JOIN social_identities ON social_identities.id = identity_targets.identity_id \
             JOIN social_accounts ON social_accounts.id = social_identities.account_id \
             JOIN social_targets ON social_targets.id = identity_targets.target_id \
             JOIN profiles ON profiles.id = social_accounts.profile_id \
             WHERE identity_targets.id = ?1 AND identity_targets.workspace_id = ?2 \
                 AND social_identities.workspace_id = ?2 AND profiles.workspace_id = ?2",
    )
    .bind(&mapping_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(SocialIdentityError::IdentityTargetNotFound)?;
    if permission_state == IdentityTargetPermissionState::UserConfirmed
        && account_platform == "facebook"
        && matches!(target_kind.as_str(), "page" | "group")
    {
        let canonical = crate::facebook_targets::canonical_facebook_url(&target_url)
            .map_err(|_| SocialIdentityError::InvalidTargetUrl)?;
        if canonical != target_url {
            return Err(SocialIdentityError::InvalidTargetUrl);
        }
    }
    if permission_state == IdentityTargetPermissionState::UserConfirmed
        && account_platform == "facebook"
        && target_kind == "page"
        && (identity_kind != "page"
            || target_external_id.as_deref() != Some(identity_external_id.as_str()))
    {
        return Err(SocialIdentityError::PageIdentityMismatch);
    }
    match (permission_state, profile_status.as_str()) {
        (IdentityTargetPermissionState::UserConfirmed, "archived") => {
            return Err(SocialIdentityError::ProfileArchived);
        }
        (IdentityTargetPermissionState::UserConfirmed, "active")
        | (IdentityTargetPermissionState::NeedsConfirmation, "active")
        | (IdentityTargetPermissionState::NeedsConfirmation, "archived") => {}
        _ => return Err(SocialIdentityError::Database),
    }

    let (permission_json, state_name) = match permission_state {
        IdentityTargetPermissionState::NeedsConfirmation => ("{}", "needs_confirmation"),
        IdentityTargetPermissionState::UserConfirmed => (
            r#"{"state":"user_confirmed","source":"user_confirmation"}"#,
            "user_confirmed",
        ),
    };
    let updated = sqlx::query(
        "UPDATE identity_targets \
         SET permissions_json = ?1, \
             verified_at = CASE WHEN ?2 = 'user_confirmed' \
                 THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE NULL END, \
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?3 AND workspace_id = ?4",
    )
    .bind(permission_json)
    .bind(state_name)
    .bind(&mapping_id)
    .bind(&workspace_id)
    .execute(&mut *transaction)
    .await?;
    if updated.rows_affected() != 1 {
        return Err(SocialIdentityError::IdentityTargetNotFound);
    }
    let row = sqlx::query_as::<_, IdentityTargetRow>(
        "SELECT identity_targets.id, identity_targets.identity_id, social_targets.id, \
                social_accounts.platform, social_targets.kind, social_targets.canonical_url, \
                social_targets.external_id, identity_targets.permissions_json, identity_targets.verified_at \
         FROM identity_targets \
         JOIN social_identities ON social_identities.id = identity_targets.identity_id \
         JOIN social_targets ON social_targets.id = identity_targets.target_id \
         JOIN social_accounts ON social_accounts.id = social_identities.account_id \
         JOIN profiles ON profiles.id = social_accounts.profile_id \
         WHERE identity_targets.id = ?1 AND identity_targets.workspace_id = ?2 \
             AND profiles.workspace_id = ?2",
    )
    .bind(&mapping_id)
    .bind(&workspace_id)
    .fetch_one(&mut *transaction)
    .await?;
    transaction.commit().await?;
    identity_target_from_row(row)
}

pub(crate) async fn remove_identity_target(
    database: &Database,
    mapping_id: &str,
) -> Result<(), SocialIdentityError> {
    let mapping_id = validate_uuid(mapping_id, SocialIdentityError::InvalidTargetReference)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let deleted = sqlx::query("DELETE FROM identity_targets WHERE id = ?1 AND workspace_id = ?2")
        .bind(&mapping_id)
        .bind(&workspace_id)
        .execute(&mut *transaction)
        .await?;
    if deleted.rows_affected() == 0 {
        return Err(SocialIdentityError::IdentityTargetNotFound);
    }
    transaction.commit().await?;
    Ok(())
}

#[allow(dead_code)] // Used by action adapters; F01-06 itself performs no external actions.
pub(crate) async fn assert_identity_target_action_ready(
    database: &Database,
    identity_id: &str,
    target_id: &str,
) -> Result<(), SocialIdentityError> {
    let identity_id = validate_uuid(identity_id, SocialIdentityError::InvalidIdentityReference)?;
    let target_id = validate_uuid(target_id, SocialIdentityError::InvalidTargetReference)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let row = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            String,
            Option<String>,
            String,
            Option<String>,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            String,
        ),
    >(
        "SELECT social_accounts.platform, social_targets.platform, profiles.status, \
                social_accounts.health, social_accounts.verified_at, \
                identity_targets.permissions_json, identity_targets.verified_at, \
                social_identities.kind, social_identities.external_id, social_targets.kind, \
                social_targets.external_id, facebook_page_url_confirmations.confirmed_at, \
                social_targets.canonical_url \
         FROM identity_targets \
         JOIN social_identities ON social_identities.id = identity_targets.identity_id \
         JOIN social_targets ON social_targets.id = identity_targets.target_id \
         JOIN social_accounts ON social_accounts.id = social_identities.account_id \
         JOIN profiles ON profiles.id = social_accounts.profile_id \
         LEFT JOIN facebook_page_url_confirmations \
             ON facebook_page_url_confirmations.identity_target_id = identity_targets.id \
             AND facebook_page_url_confirmations.workspace_id = identity_targets.workspace_id \
         WHERE identity_targets.identity_id = ?1 AND identity_targets.target_id = ?2 \
             AND identity_targets.workspace_id = ?3 AND social_identities.workspace_id = ?3 \
             AND social_targets.workspace_id = ?3 AND profiles.workspace_id = ?3",
    )
    .bind(&identity_id)
    .bind(&target_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?;
    transaction.commit().await?;
    match row {
        Some((identity_platform, target_platform, _, _, _, _, _, _, _, _, _, _, _))
            if identity_platform != target_platform =>
        {
            Err(SocialIdentityError::PlatformMismatch)
        }
        Some((_, _, status, _, _, _, _, _, _, _, _, _, _)) if status == "archived" => {
            Err(SocialIdentityError::ProfileArchived)
        }
        Some((
            account_platform,
            _,
            status,
            health,
            account_verified_at,
            permissions,
            permission_confirmed_at,
            identity_kind,
            identity_external_id,
            target_kind,
            target_external_id,
            page_url_confirmed_at,
            target_url,
        )) if status == "active" => {
            if health != "verified" || account_verified_at.is_none() {
                return Err(SocialIdentityError::AccountNotActionReady);
            }
            let (permission_state, _, _) =
                permission_fields(&permissions, permission_confirmed_at)?;
            if permission_state == IdentityTargetPermissionState::UserConfirmed {
                if account_platform == "facebook"
                    && matches!(target_kind.as_str(), "page" | "group")
                {
                    let canonical = crate::facebook_targets::canonical_facebook_url(&target_url)
                        .map_err(|_| SocialIdentityError::InvalidTargetUrl)?;
                    if canonical != target_url {
                        return Err(SocialIdentityError::InvalidTargetUrl);
                    }
                }
                if account_platform == "facebook" && target_kind == "page" {
                    if identity_kind != "page"
                        || target_external_id.as_deref() != Some(identity_external_id.as_str())
                    {
                        return Err(SocialIdentityError::PageIdentityMismatch);
                    }
                    if page_url_confirmed_at.is_none() {
                        return Err(SocialIdentityError::PageUrlNotConfirmed);
                    }
                }
                Ok(())
            } else {
                Err(SocialIdentityError::PermissionNotConfirmed)
            }
        }
        Some(_) => Err(SocialIdentityError::Database),
        None => Err(SocialIdentityError::IdentityTargetNotFound),
    }
}

async fn selected_workspace_id(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<String, SocialIdentityError> {
    sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(SocialIdentityError::NoWorkspaceSelected)
}

fn validate_uuid(value: &str, error: SocialIdentityError) -> Result<String, SocialIdentityError> {
    let parsed = Uuid::parse_str(value).map_err(|_| error)?;
    if parsed.hyphenated().to_string() != value {
        return Err(error);
    }
    Ok(value.to_owned())
}

fn validate_text(
    value: &str,
    max_chars: usize,
    error: SocialIdentityError,
) -> Result<String, SocialIdentityError> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > max_chars || value.chars().any(char::is_control)
    {
        return Err(error);
    }
    Ok(value.to_owned())
}

fn canonical_target_url(value: &str) -> Result<String, SocialIdentityError> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > 2048 || value.chars().any(char::is_control) {
        return Err(SocialIdentityError::InvalidTargetUrl);
    }
    let authority_start = value
        .find("://")
        .map(|scheme_end| scheme_end + 3)
        .ok_or(SocialIdentityError::InvalidTargetUrl)?;
    let remainder = &value[authority_start..];
    let authority_end = remainder.find(['/', '?', '#']).unwrap_or(remainder.len());
    if remainder[..authority_end].contains('@') {
        return Err(SocialIdentityError::InvalidTargetUrl);
    }
    let mut url = Url::parse(value).map_err(|_| SocialIdentityError::InvalidTargetUrl)?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(SocialIdentityError::InvalidTargetUrl);
    }
    url.set_query(None);
    url.set_fragment(None);
    let canonical = url.to_string();
    if canonical.len() > 2048 {
        return Err(SocialIdentityError::InvalidTargetUrl);
    }
    Ok(canonical)
}

fn identity_kind_name(kind: SocialIdentityKind) -> &'static str {
    match kind {
        SocialIdentityKind::Personal => "personal",
        SocialIdentityKind::Page => "page",
    }
}

fn target_kind_name(kind: SocialTargetKind) -> &'static str {
    match kind {
        SocialTargetKind::Page => "page",
        SocialTargetKind::Group => "group",
        SocialTargetKind::Profile => "profile",
        SocialTargetKind::Channel => "channel",
        SocialTargetKind::Other => "other",
    }
}

fn identity_from_row(
    row: (String, String, String, String, String, String),
) -> Result<SocialIdentity, SocialIdentityError> {
    Ok(SocialIdentity {
        id: row.0,
        account_id: row.1,
        platform: row.2,
        kind: match row.3.as_str() {
            "personal" => SocialIdentityKind::Personal,
            "page" => SocialIdentityKind::Page,
            _ => return Err(SocialIdentityError::Database),
        },
        external_id: row.4,
        display_name: row.5,
    })
}

fn identity_target_from_row(row: IdentityTargetRow) -> Result<IdentityTarget, SocialIdentityError> {
    let (permission_state, permission_source, permission_confirmed_at) =
        permission_fields(&row.7, row.8)?;
    Ok(IdentityTarget {
        id: row.0,
        identity_id: row.1,
        target_id: row.2,
        platform: row.3,
        kind: match row.4.as_str() {
            "page" => SocialTargetKind::Page,
            "group" => SocialTargetKind::Group,
            "profile" => SocialTargetKind::Profile,
            "channel" => SocialTargetKind::Channel,
            "other" => SocialTargetKind::Other,
            _ => return Err(SocialIdentityError::Database),
        },
        canonical_url: row.5,
        external_id: row.6,
        permission_state,
        permission_source,
        permission_confirmed_at,
    })
}

fn permission_fields(
    permissions_json: &str,
    permission_confirmed_at: Option<String>,
) -> Result<
    (
        IdentityTargetPermissionState,
        Option<IdentityTargetPermissionSource>,
        Option<String>,
    ),
    SocialIdentityError,
> {
    let value: serde_json::Value =
        serde_json::from_str(permissions_json).map_err(|_| SocialIdentityError::Database)?;
    match (value, permission_confirmed_at) {
        (serde_json::Value::Object(fields), None) if fields.is_empty() => {
            Ok((IdentityTargetPermissionState::NeedsConfirmation, None, None))
        }
        (serde_json::Value::Object(fields), Some(confirmed_at))
            if fields.len() == 2
                && fields.get("state") == Some(&serde_json::json!("user_confirmed"))
                && fields.get("source") == Some(&serde_json::json!("user_confirmation")) =>
        {
            Ok((
                IdentityTargetPermissionState::UserConfirmed,
                Some(IdentityTargetPermissionSource::UserConfirmation),
                Some(confirmed_at),
            ))
        }
        _ => Err(SocialIdentityError::Database),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        IdentityTargetPermissionSource, IdentityTargetPermissionState, SocialIdentityError,
        SocialIdentityKind, SocialTargetKind, assert_identity_target_action_ready,
        create_identity_target, create_social_identity, list_identity_targets,
        list_social_identities, set_identity_target_permission,
    };
    use crate::{
        database::Database,
        facebook_targets::confirm_facebook_page_url,
        profiles::{archive_profile, create_profile},
        social_accounts::{SocialAccountHealth, create_social_account, set_social_account_health},
        workspace::{create_workspace, select_workspace},
    };
    use std::{
        fs,
        path::PathBuf,
        sync::atomic::{AtomicU64, Ordering},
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
            loop {
                let sequence = NEXT_TEMP_ID.fetch_add(1, Ordering::Relaxed);
                let path = std::env::temp_dir().join(format!(
                    "social-agent-studio-targets-{}-{nonce}-{sequence}",
                    std::process::id()
                ));
                match fs::create_dir(&path) {
                    Ok(()) => return Self(path),
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(error) => panic!("create isolated identity-target test directory: {error}"),
                }
            }
        }

        fn database_path(&self) -> PathBuf {
            self.0.join("private-test.sqlite3")
        }
    }

    impl Drop for TempDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    async fn fixture(temp: &TempDirectory) -> (Database, String) {
        let database = Database::open(temp.database_path())
            .await
            .expect("open isolated identity-target database");
        create_workspace(&database, "Identity target workspace", "UTC", "en")
            .await
            .expect("create workspace");
        let profile = create_profile(&database, "Identity target profile")
            .await
            .expect("create profile");
        let account = create_social_account(&database, &profile.id, "facebook", "@studio")
            .await
            .expect("create social account");
        set_social_account_health(&database, &account.id, SocialAccountHealth::Verified)
            .await
            .expect("confirm account health for readiness fixtures");
        (database, account.id)
    }

    #[test]
    fn one_account_can_own_multiple_page_identities_and_separate_targets() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let page_one = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Page,
                "page-one",
                "Page One",
            )
            .await
            .unwrap();
            let page_two = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Page,
                "page-two",
                "Page Two",
            )
            .await
            .unwrap();
            assert_ne!(page_one.id, page_two.id);
            assert_eq!(list_social_identities(&database).await.unwrap().len(), 2);

            let first_target = create_identity_target(
                &database,
                &page_one.id,
                SocialTargetKind::Group,
                "https://www.facebook.com/groups/one?access_token=private#posts",
                None,
            )
            .await
            .unwrap();
            let second_mapping = create_identity_target(
                &database,
                &page_two.id,
                SocialTargetKind::Group,
                "https://www.facebook.com/groups/one",
                None,
            )
            .await
            .unwrap();

            set_identity_target_permission(
                &database,
                &first_target.id,
                IdentityTargetPermissionState::UserConfirmed,
            )
            .await
            .unwrap();
            set_identity_target_permission(
                &database,
                &second_mapping.id,
                IdentityTargetPermissionState::UserConfirmed,
            )
            .await
            .unwrap();

            assert_eq!(
                first_target.canonical_url,
                "https://www.facebook.com/groups/one"
            );
            assert_eq!(first_target.target_id, second_mapping.target_id);
            assert_ne!(first_target.id, second_mapping.id);
            assert_identity_target_action_ready(&database, &page_one.id, &first_target.target_id)
                .await
                .unwrap();
            assert_identity_target_action_ready(&database, &page_two.id, &first_target.target_id)
                .await
                .unwrap();
            assert_eq!(list_identity_targets(&database).await.unwrap().len(), 2);

            assert_eq!(
                create_identity_target(
                    &database,
                    &page_one.id,
                    SocialTargetKind::Page,
                    "https://www.facebook.com/groups/one",
                    None,
                )
                .await,
                Err(SocialIdentityError::TargetConflict)
            );
        });
    }

    #[test]
    fn facebook_page_identity_cannot_link_to_a_different_page_id() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Page,
                "page-001",
                "Studio Page",
            )
            .await
            .unwrap();

            let result = create_identity_target(
                &database,
                &identity.id,
                SocialTargetKind::Page,
                "https://facebook.com/another-page",
                Some("page-999"),
            )
            .await;

            assert!(result.is_err(), "a mismatched Page ID must not be linked");
            let count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM social_targets WHERE canonical_url = 'https://facebook.com/another-page'",
            )
            .fetch_one(database.pool())
            .await
            .unwrap();
            assert_eq!(
                count, 0,
                "failed link creation must roll back its target row"
            );
        });
    }

    #[test]
    fn facebook_page_identity_requires_a_target_id_when_creating_a_link() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Page,
                "page-001",
                "Studio Page",
            )
            .await
            .unwrap();

            let result = create_identity_target(
                &database,
                &identity.id,
                SocialTargetKind::Page,
                "https://facebook.com/studio",
                None,
            )
            .await;

            assert!(
                result.is_err(),
                "a Facebook Page link needs its exact Page ID"
            );
        });
    }

    #[test]
    fn sqlite_rejects_mismatched_facebook_page_identity_target_rows() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Page,
                "page-001",
                "Studio Page",
            )
            .await
            .unwrap();
            let workspace_id: String = sqlx::query_scalar(
                "SELECT json_extract(value_json, '$') FROM app_metadata \
                 WHERE key = 'selected_workspace_id'",
            )
            .fetch_one(database.pool())
            .await
            .unwrap();
            let target_id = uuid::Uuid::new_v4().to_string();
            sqlx::query(
                "INSERT INTO social_targets \
                     (id, workspace_id, platform, kind, canonical_url, external_id, created_at, updated_at) \
                 VALUES (?1, ?2, 'facebook', 'page', 'https://facebook.com/another-page', 'page-999', \
                         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(&target_id)
            .bind(&workspace_id)
            .execute(database.pool())
            .await
            .unwrap();

            let mapping = sqlx::query(
                "INSERT INTO identity_targets \
                     (id, workspace_id, identity_id, target_id, permissions_json, verified_at, created_at, updated_at) \
                 VALUES (?1, ?2, ?3, ?4, '{\"state\":\"user_confirmed\",\"source\":\"user_confirmation\"}', \
                         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(uuid::Uuid::new_v4().to_string())
            .bind(&workspace_id)
            .bind(&identity.id)
            .bind(&target_id)
            .execute(database.pool())
            .await;

            assert!(
                mapping.is_err(),
                "SQLite must enforce the Page identity invariant"
            );

            let incomplete_target_id = uuid::Uuid::new_v4().to_string();
            sqlx::query(
                "INSERT INTO social_targets \
                     (id, workspace_id, platform, kind, canonical_url, external_id, created_at, updated_at) \
                 VALUES (?1, ?2, 'facebook', 'page', 'https://facebook.com/no-page-id', NULL, \
                         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(&incomplete_target_id)
            .bind(&workspace_id)
            .execute(database.pool())
            .await
            .unwrap();
            let incomplete_mapping = sqlx::query(
                "INSERT INTO identity_targets \
                     (id, workspace_id, identity_id, target_id, permissions_json, verified_at, created_at, updated_at) \
                 VALUES (?1, ?2, ?3, ?4, '{\"state\":\"user_confirmed\",\"source\":\"user_confirmation\"}', \
                         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(uuid::Uuid::new_v4().to_string())
            .bind(&workspace_id)
            .bind(&identity.id)
            .bind(&incomplete_target_id)
            .execute(database.pool())
            .await;
            assert!(
                incomplete_mapping.is_err(),
                "SQLite must reject Facebook Page links without an ID"
            );
        });
    }

    #[test]
    fn a_legacy_mismatched_page_target_cannot_be_user_confirmed() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Page,
                "page-001",
                "Studio Page",
            )
            .await
            .unwrap();
            let target = create_identity_target(
                &database,
                &identity.id,
                SocialTargetKind::Page,
                "https://facebook.com/studio",
                Some("page-001"),
            )
            .await
            .unwrap();
            set_identity_target_permission(
                &database,
                &target.id,
                IdentityTargetPermissionState::UserConfirmed,
            )
            .await
            .unwrap();
            sqlx::query("DROP TRIGGER IF EXISTS social_targets_facebook_page_update")
                .execute(database.pool())
                .await
                .unwrap();
            sqlx::query("UPDATE social_targets SET external_id = 'page-999' WHERE id = ?1")
                .bind(&target.target_id)
                .execute(database.pool())
                .await
                .unwrap();

            assert_eq!(
                set_identity_target_permission(
                    &database,
                    &target.id,
                    IdentityTargetPermissionState::UserConfirmed,
                )
                .await,
                Err(SocialIdentityError::PageIdentityMismatch)
            );
            let revoked = set_identity_target_permission(
                &database,
                &target.id,
                IdentityTargetPermissionState::NeedsConfirmation,
            )
            .await
            .unwrap();
            assert_eq!(
                revoked.permission_state,
                IdentityTargetPermissionState::NeedsConfirmation
            );
            assert_eq!(revoked.permission_confirmed_at, None);
        });
    }

    #[test]
    fn legacy_incomplete_facebook_page_link_cannot_be_user_confirmed() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Page,
                "page-001",
                "Studio Page",
            )
            .await
            .unwrap();
            sqlx::query("DROP TRIGGER IF EXISTS identity_targets_facebook_page_insert")
                .execute(database.pool())
                .await
                .unwrap();
            let workspace_id: String = sqlx::query_scalar(
                "SELECT json_extract(value_json, '$') FROM app_metadata \
                 WHERE key = 'selected_workspace_id'",
            )
            .fetch_one(database.pool())
            .await
            .unwrap();
            let target_id = uuid::Uuid::new_v4().to_string();
            sqlx::query(
                "INSERT INTO social_targets \
                     (id, workspace_id, platform, kind, canonical_url, external_id, created_at, updated_at) \
                 VALUES (?1, ?2, 'facebook', 'page', 'https://facebook.com/incomplete', NULL, \
                         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(&target_id)
            .bind(&workspace_id)
            .execute(database.pool())
            .await
            .unwrap();
            let mapping_id = uuid::Uuid::new_v4().to_string();
            sqlx::query(
                "INSERT INTO identity_targets \
                     (id, workspace_id, identity_id, target_id, permissions_json, verified_at, created_at, updated_at) \
                 VALUES (?1, ?2, ?3, ?4, '{\"state\":\"user_confirmed\",\"source\":\"user_confirmation\"}', \
                         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(&mapping_id)
            .bind(&workspace_id)
            .bind(&identity.id)
            .bind(&target_id)
            .execute(database.pool())
            .await
            .unwrap();

            assert_eq!(
                set_identity_target_permission(
                    &database,
                    &mapping_id,
                    IdentityTargetPermissionState::UserConfirmed,
                )
                .await,
                Err(SocialIdentityError::PageIdentityMismatch)
            );
            let revoked = set_identity_target_permission(
                &database,
                &mapping_id,
                IdentityTargetPermissionState::NeedsConfirmation,
            )
            .await
            .unwrap();
            assert_eq!(
                revoked.permission_state,
                IdentityTargetPermissionState::NeedsConfirmation
            );
            assert_eq!(revoked.permission_confirmed_at, None);
        });
    }

    #[test]
    fn legacy_off_host_facebook_group_cannot_be_action_ready() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Personal,
                "person-1",
                "Studio",
            )
            .await
            .unwrap();
            let workspace_id: String = sqlx::query_scalar(
                "SELECT json_extract(value_json, '$') FROM app_metadata \
                 WHERE key = 'selected_workspace_id'",
            )
            .fetch_one(database.pool())
            .await
            .unwrap();
            sqlx::query("DROP TRIGGER social_targets_facebook_url_insert")
                .execute(database.pool())
                .await
                .unwrap();
            sqlx::query("DROP TRIGGER identity_targets_facebook_url_insert")
                .execute(database.pool())
                .await
                .unwrap();
            sqlx::query(
                "INSERT INTO social_targets \
                     (id, workspace_id, platform, kind, canonical_url, external_id, created_at, updated_at) \
                 VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', ?1, 'facebook', 'group', \
                     'https://example.test/groups/legacy', 'group-legacy', \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(&workspace_id)
            .execute(database.pool())
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO identity_targets \
                     (id, workspace_id, identity_id, target_id, permissions_json, verified_at, created_at, updated_at) \
                 VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', ?1, ?2, \
                     'cccccccc-cccc-4ccc-8ccc-cccccccccccc', \
                     '{\"state\":\"user_confirmed\",\"source\":\"user_confirmation\"}', \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(&workspace_id)
            .bind(&identity.id)
            .execute(database.pool())
            .await
            .unwrap();

            assert_eq!(
                assert_identity_target_action_ready(
                    &database,
                    &identity.id,
                    "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
                )
                .await,
                Err(SocialIdentityError::InvalidTargetUrl)
            );
        });
    }

    #[test]
    fn facebook_page_action_readiness_requires_manual_url_attestation() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Page,
                "page-001",
                "Studio Page",
            )
            .await
            .unwrap();
            let target = create_identity_target(
                &database,
                &identity.id,
                SocialTargetKind::Page,
                "https://facebook.com/studio",
                Some("page-001"),
            )
            .await
            .unwrap();
            set_identity_target_permission(
                &database,
                &target.id,
                IdentityTargetPermissionState::UserConfirmed,
            )
            .await
            .unwrap();

            assert_eq!(
                assert_identity_target_action_ready(&database, &identity.id, &target.target_id)
                    .await,
                Err(SocialIdentityError::PageUrlNotConfirmed)
            );
        });
    }

    #[test]
    fn duplicate_identities_and_actor_target_pairs_are_rejected() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Personal,
                "person-1",
                "Studio",
            )
            .await
            .unwrap();
            assert_eq!(
                create_social_identity(
                    &database,
                    &account_id,
                    SocialIdentityKind::Personal,
                    "PERSON-1",
                    "Duplicate",
                )
                .await,
                Err(SocialIdentityError::DuplicateIdentity)
            );

            let target = create_identity_target(
                &database,
                &identity.id,
                SocialTargetKind::Group,
                "https://www.facebook.com/groups/1",
                None,
            )
            .await
            .unwrap();
            assert_eq!(
                create_identity_target(
                    &database,
                    &identity.id,
                    SocialTargetKind::Group,
                    "https://www.facebook.com/groups/1?ref=copy",
                    None,
                )
                .await,
                Err(SocialIdentityError::DuplicateRelationship)
            );
            assert_eq!(
                assert_identity_target_action_ready(
                    &database,
                    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                    &target.target_id,
                )
                .await,
                Err(SocialIdentityError::IdentityTargetNotFound)
            );
        });
    }

    #[test]
    fn an_identity_target_without_user_confirmation_is_not_action_ready() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Page,
                "page-one",
                "Page One",
            )
            .await
            .unwrap();
            let target = create_identity_target(
                &database,
                &identity.id,
                SocialTargetKind::Page,
                "https://facebook.com/page-one",
                Some("page-one"),
            )
            .await
            .unwrap();
            confirm_facebook_page_url(&database, &target.id, true)
                .await
                .unwrap();

            let result =
                assert_identity_target_action_ready(&database, &identity.id, &target.target_id)
                    .await;
            assert_eq!(
                result.map_err(|error| error.to_string()),
                Err("This identity-target link needs user confirmation.".to_owned())
            );
        });
    }

    #[test]
    fn a_user_can_confirm_and_url_changes_revoke_readiness() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Page,
                "page-one",
                "Page One",
            )
            .await
            .unwrap();
            let target = create_identity_target(
                &database,
                &identity.id,
                SocialTargetKind::Page,
                "https://facebook.com/page-one",
                Some("page-one"),
            )
            .await
            .unwrap();
            confirm_facebook_page_url(&database, &target.id, true)
                .await
                .unwrap();
            assert_eq!(
                target.permission_state,
                IdentityTargetPermissionState::NeedsConfirmation
            );
            assert_eq!(target.permission_source, None);
            assert_eq!(target.permission_confirmed_at, None);
            assert_eq!(
                assert_identity_target_action_ready(&database, &identity.id, &target.target_id)
                    .await,
                Err(SocialIdentityError::PermissionNotConfirmed)
            );

            let confirmed = set_identity_target_permission(
                &database,
                &target.id,
                IdentityTargetPermissionState::UserConfirmed,
            )
            .await
            .unwrap();
            assert_eq!(
                confirmed.permission_state,
                IdentityTargetPermissionState::UserConfirmed
            );
            assert_eq!(
                confirmed.permission_source,
                Some(IdentityTargetPermissionSource::UserConfirmation)
            );
            assert!(confirmed.permission_confirmed_at.is_some());
            assert_identity_target_action_ready(&database, &identity.id, &target.target_id)
                .await
                .unwrap();

            sqlx::query(
                "UPDATE social_targets SET canonical_url = 'https://facebook.com/studio-updated' \
                 WHERE id = ?1",
            )
            .bind(&target.target_id)
            .execute(database.pool())
            .await
            .unwrap();
            assert_eq!(
                assert_identity_target_action_ready(&database, &identity.id, &target.target_id)
                    .await,
                Err(SocialIdentityError::PageUrlNotConfirmed)
            );

            let revoked = set_identity_target_permission(
                &database,
                &target.id,
                IdentityTargetPermissionState::NeedsConfirmation,
            )
            .await
            .unwrap();
            assert_eq!(
                revoked.permission_state,
                IdentityTargetPermissionState::NeedsConfirmation
            );
            assert_eq!(revoked.permission_source, None);
            assert_eq!(revoked.permission_confirmed_at, None);
            assert_eq!(
                assert_identity_target_action_ready(&database, &identity.id, &target.target_id)
                    .await,
                Err(SocialIdentityError::PermissionNotConfirmed)
            );
        });
    }

    #[test]
    fn malformed_permission_metadata_fails_closed() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Page,
                "page-one",
                "Page One",
            )
            .await
            .unwrap();
            let target = create_identity_target(
                &database,
                &identity.id,
                SocialTargetKind::Page,
                "https://www.facebook.com/page-one",
                Some("page-one"),
            )
            .await
            .unwrap();
            sqlx::query("UPDATE identity_targets SET permissions_json = ?1 WHERE id = ?2")
                .bind(r#"{"state":"user_confirmed"}"#)
                .bind(&target.id)
                .execute(database.pool())
                .await
                .unwrap();

            assert_eq!(
                list_identity_targets(&database).await,
                Err(SocialIdentityError::Database)
            );
            assert_eq!(
                assert_identity_target_action_ready(&database, &identity.id, &target.target_id)
                    .await,
                Err(SocialIdentityError::Database)
            );
        });
    }

    #[test]
    fn action_readiness_requires_a_verified_social_account() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            set_social_account_health(&database, &account_id, SocialAccountHealth::Expired)
                .await
                .unwrap();
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Page,
                "page-one",
                "Page One",
            )
            .await
            .unwrap();
            let target = create_identity_target(
                &database,
                &identity.id,
                SocialTargetKind::Page,
                "https://www.facebook.com/page-one",
                Some("page-one"),
            )
            .await
            .unwrap();

            let result =
                assert_identity_target_action_ready(&database, &identity.id, &target.target_id)
                    .await;
            assert_eq!(
                result.map_err(|error| error.to_string()),
                Err("The linked social account is not verified and ready.".to_owned())
            );
        });
    }

    #[test]
    fn identities_and_targets_are_selected_workspace_scoped() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Personal,
                "person-1",
                "Studio",
            )
            .await
            .unwrap();
            let target = create_identity_target(
                &database,
                &identity.id,
                SocialTargetKind::Group,
                "https://www.facebook.com/groups/1",
                None,
            )
            .await
            .unwrap();

            let other = create_workspace(&database, "Other workspace", "UTC", "en")
                .await
                .unwrap();
            select_workspace(&database, &other.id).await.unwrap();
            create_profile(&database, "Other profile").await.unwrap();
            assert!(list_social_identities(&database).await.unwrap().is_empty());
            assert!(list_identity_targets(&database).await.unwrap().is_empty());
            assert_eq!(
                create_social_identity(
                    &database,
                    &account_id,
                    SocialIdentityKind::Page,
                    "foreign-page",
                    "Foreign",
                )
                .await,
                Err(SocialIdentityError::AccountNotFound)
            );
            let other_workspace_id: String = sqlx::query_scalar(
                "SELECT json_extract(value_json, '$') FROM app_metadata \
                 WHERE key = 'selected_workspace_id'",
            )
            .fetch_one(database.pool())
            .await
            .unwrap();
            assert!(sqlx::query(
                "INSERT INTO social_identities \
                     (id, workspace_id, account_id, kind, external_id, display_name, created_at, updated_at) \
                 VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', ?1, ?2, 'page', 'foreign-db-page', 'Foreign', \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(other_workspace_id)
            .bind(&account_id)
            .execute(database.pool())
            .await
            .is_err());
            assert_eq!(
                assert_identity_target_action_ready(&database, &identity.id, &target.target_id)
                    .await,
                Err(SocialIdentityError::IdentityTargetNotFound)
            );
        });
    }

    #[test]
    fn facebook_group_identity_target_rejects_non_facebook_urls() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Personal,
                "person-1",
                "Studio",
            )
            .await
            .unwrap();

            assert_eq!(
                create_identity_target(
                    &database,
                    &identity.id,
                    SocialTargetKind::Group,
                    "https://example.test/groups/not-facebook",
                    Some("group-1"),
                )
                .await,
                Err(SocialIdentityError::InvalidTargetUrl)
            );
        });
    }

    #[test]
    fn sqlite_rejects_non_facebook_group_target_urls_on_insert_and_update() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Personal,
                "person-1",
                "Studio",
            )
            .await
            .unwrap();
            let workspace_id: String = sqlx::query_scalar(
                "SELECT json_extract(value_json, '$') FROM app_metadata \
                 WHERE key = 'selected_workspace_id'",
            )
            .fetch_one(database.pool())
            .await
            .unwrap();
            assert!(sqlx::query(
                "INSERT INTO social_targets \
                     (id, workspace_id, platform, kind, canonical_url, external_id, created_at, updated_at) \
                 VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', ?1, 'facebook', 'group', \
                     'https://example.test/groups/legacy', 'group-legacy', \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(&workspace_id)
            .execute(database.pool())
            .await
            .is_err());

            sqlx::query(
                "INSERT INTO social_targets \
                     (id, workspace_id, platform, kind, canonical_url, external_id, created_at, updated_at) \
                 VALUES ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', ?1, 'facebook', 'group', \
                     'https://www.facebook.com/groups/unlinked', 'group-unlinked', \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(&workspace_id)
            .execute(database.pool())
            .await
            .unwrap();
            assert!(sqlx::query(
                "UPDATE social_targets SET canonical_url = 'https://example.test/groups/unlinked' \
                 WHERE id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'",
            )
            .execute(database.pool())
            .await
            .is_err());

            sqlx::query("DROP TRIGGER social_targets_facebook_url_insert")
                .execute(database.pool())
                .await
                .unwrap();
            sqlx::query(
                "INSERT INTO social_targets \
                     (id, workspace_id, platform, kind, canonical_url, external_id, created_at, updated_at) \
                 VALUES ('ffffffff-ffff-4fff-8fff-ffffffffffff', ?1, 'facebook', 'group', \
                     'https://example.test/groups/legacy', 'group-legacy', \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(&workspace_id)
            .execute(database.pool())
            .await
            .unwrap();
            assert!(
                sqlx::query(
                    "INSERT INTO identity_targets \
                     (id, workspace_id, identity_id, target_id, created_at, updated_at) \
                 VALUES ('abababab-abab-4bab-8bab-abababababab', ?1, ?2, \
                     'ffffffff-ffff-4fff-8fff-ffffffffffff', \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
                )
                .bind(&workspace_id)
                .bind(&identity.id)
                .execute(database.pool())
                .await
                .is_err()
            );

            let target = create_identity_target(
                &database,
                &identity.id,
                SocialTargetKind::Group,
                "https://www.facebook.com/groups/group-1",
                Some("group-1"),
            )
            .await
            .unwrap();
            assert!(sqlx::query(
                "UPDATE social_targets SET canonical_url = 'https://example.test/groups/legacy' \
                 WHERE id = ?1",
            )
            .bind(target.target_id)
            .execute(database.pool())
            .await
            .is_err());
        });
    }

    #[test]
    fn identity_target_urls_are_https_canonical_and_credential_free() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, account_id) = fixture(&temp).await;
            let identity = create_social_identity(
                &database,
                &account_id,
                SocialIdentityKind::Page,
                "page-1",
                "Page One",
            )
            .await
            .unwrap();

            for url in [
                "http://example.test/page/1",
                "https://@example.test/page/1",
                "https://user:secret@example.test/page/1",
                "not a URL",
            ] {
                assert_eq!(
                    create_identity_target(
                        &database,
                        &identity.id,
                        SocialTargetKind::Page,
                        url,
                        None,
                    )
                    .await,
                    Err(SocialIdentityError::InvalidTargetUrl)
                );
            }

            let workspace_id: String = sqlx::query_scalar(
                "SELECT json_extract(value_json, '$') FROM app_metadata \
                 WHERE key = 'selected_workspace_id'",
            )
            .fetch_one(database.pool())
            .await
            .unwrap();
            let foreign_platform_target = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
            sqlx::query(
                "INSERT INTO social_targets \
                     (id, workspace_id, platform, kind, canonical_url, created_at, updated_at) \
                 VALUES (?1, ?2, 'instagram', 'page', 'https://example.test/other', \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(foreign_platform_target)
            .bind(&workspace_id)
            .execute(database.pool())
            .await
            .unwrap();
            assert!(sqlx::query(
                "INSERT INTO identity_targets \
                     (id, workspace_id, identity_id, target_id, permissions_json, created_at, updated_at) \
                 VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', ?1, ?2, ?3, '{}', \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(&workspace_id)
            .bind(&identity.id)
            .bind(foreign_platform_target)
            .execute(database.pool())
            .await
            .is_err());
        });
    }

    #[test]
    fn archived_profiles_cannot_change_identity_or_target_records() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open isolated identity-target database");
            create_workspace(&database, "Identity target workspace", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Identity target profile")
                .await
                .expect("create profile");
            let account = create_social_account(&database, &profile.id, "facebook", "@studio")
                .await
                .expect("create social account");
            let identity = create_social_identity(
                &database,
                &account.id,
                SocialIdentityKind::Page,
                "page-1",
                "Page One",
            )
            .await
            .unwrap();
            let target = create_identity_target(
                &database,
                &identity.id,
                SocialTargetKind::Page,
                "https://www.facebook.com/page-1",
                Some("page-1"),
            )
            .await
            .unwrap();

            archive_profile(&database, &profile.id)
                .await
                .expect("archive profile");
            assert_eq!(
                create_social_identity(
                    &database,
                    &account.id,
                    SocialIdentityKind::Page,
                    "page-2",
                    "Page Two",
                )
                .await,
                Err(SocialIdentityError::ProfileArchived)
            );
            assert_eq!(
                set_identity_target_permission(
                    &database,
                    &target.id,
                    IdentityTargetPermissionState::UserConfirmed,
                )
                .await,
                Err(SocialIdentityError::ProfileArchived)
            );
            assert_eq!(
                create_identity_target(
                    &database,
                    &identity.id,
                    SocialTargetKind::Page,
                    "https://www.facebook.com/page-1",
                    Some("page-1"),
                )
                .await,
                Err(SocialIdentityError::ProfileArchived)
            );
        });
    }
}
