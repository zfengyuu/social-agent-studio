use crate::database::Database;
use serde::{Deserialize, Serialize};
use sqlx::{Sqlite, Transaction};
use std::{error::Error, fmt};
use url::Url;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum FacebookTargetKind {
    Page,
    Group,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum FacebookAccessState {
    Unverified,
    Public,
    Authorized,
    Denied,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum FacebookPostingPermission {
    Unknown,
    Allowed,
    Restricted,
    Denied,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum FacebookGroupMembershipState {
    Pending,
    Joined,
    NotMember,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FacebookTargetSummary {
    pub mapping_id: String,
    pub identity_id: String,
    pub identity_name: String,
    pub identity_external_id: String,
    pub target_id: String,
    pub kind: FacebookTargetKind,
    pub canonical_url: String,
    pub external_id: Option<String>,
    pub page_url_confirmed_at: Option<String>,
    pub link_permission_confirmed_at: Option<String>,
    pub access_state: FacebookAccessState,
    pub posting_permission: FacebookPostingPermission,
    pub review_source: Option<String>,
    pub reviewed_at: Option<String>,
    pub membership_state: Option<FacebookGroupMembershipState>,
    pub membership_source: Option<String>,
    pub membership_checked_at: Option<String>,
    pub relevance_note: Option<String>,
    pub read_ready: bool,
    pub posting_ready: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FacebookTargetError {
    InvalidIdentityReference,
    IdentityNotFound,
    WrongPageIdentity,
    InvalidFacebookUrl,
    InvalidExternalId,
    InvalidTargetReference,
    TargetNotFound,
    TargetConflict,
    DuplicateRelationship,
    ConfirmationRequired,
    InvalidMembershipResult,
    InvalidRelevanceNote,
    ProfileArchived,
    NoWorkspaceSelected,
    Database,
}

impl fmt::Display for FacebookTargetError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidIdentityReference => "The selected Facebook identity is invalid.",
            Self::IdentityNotFound => {
                "The selected Facebook identity is unavailable in this workspace."
            }
            Self::WrongPageIdentity => {
                "The Page target ID must exactly match the selected Page identity."
            }
            Self::InvalidFacebookUrl => "Enter a valid HTTPS Facebook Page or group URL.",
            Self::InvalidExternalId => "Enter a valid Facebook target ID.",
            Self::InvalidTargetReference => "The selected Facebook target reference is invalid.",
            Self::TargetNotFound => {
                "The selected Facebook target is unavailable in this workspace."
            }
            Self::TargetConflict => {
                "That Facebook URL is already saved with different target details."
            }
            Self::DuplicateRelationship => {
                "That identity is already linked to this Facebook target."
            }
            Self::ConfirmationRequired => {
                "Confirm that you checked this status manually in Facebook."
            }
            Self::InvalidMembershipResult => {
                "Choose joined or not a member for a manual group membership check."
            }
            Self::InvalidRelevanceNote => "The group relevance note must be 1 to 1000 characters.",
            Self::ProfileArchived => "Archived profiles cannot manage Facebook targets.",
            Self::NoWorkspaceSelected => "Select a workspace before managing Facebook targets.",
            Self::Database => "Facebook target data is unavailable.",
        })
    }
}

impl Error for FacebookTargetError {}

impl From<sqlx::Error> for FacebookTargetError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

#[derive(sqlx::FromRow)]
struct FacebookTargetRow {
    mapping_id: String,
    identity_id: String,
    identity_name: String,
    identity_external_id: String,
    target_id: String,
    kind: String,
    canonical_url: String,
    external_id: Option<String>,
    page_url_confirmed_at: Option<String>,
    link_permission_confirmed_at: Option<String>,
    access_state: Option<String>,
    posting_permission: Option<String>,
    review_source: Option<String>,
    reviewed_at: Option<String>,
    membership_state: Option<String>,
    membership_source: Option<String>,
    membership_checked_at: Option<String>,
    relevance_note: Option<String>,
}

pub(crate) async fn list_facebook_targets(
    database: &Database,
) -> Result<Vec<FacebookTargetSummary>, FacebookTargetError> {
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let rows = sqlx::query_as::<_, FacebookTargetRow>(
        "SELECT identity_targets.id AS mapping_id, social_identities.id AS identity_id, \
                social_identities.display_name AS identity_name, \
                social_identities.external_id AS identity_external_id, social_targets.id AS target_id, \
                social_targets.kind AS kind, social_targets.canonical_url AS canonical_url, \
                social_targets.external_id AS external_id, \
                facebook_page_url_confirmations.confirmed_at AS page_url_confirmed_at, \
                identity_targets.verified_at AS link_permission_confirmed_at, \
                facebook_target_reviews.access_state AS access_state, \
                facebook_target_reviews.posting_permission AS posting_permission, \
                facebook_target_reviews.source AS review_source, \
                facebook_target_reviews.reviewed_at AS reviewed_at, \
                group_memberships.membership_state AS membership_state, \
                group_memberships.source AS membership_source, \
                group_memberships.checked_at AS membership_checked_at, \
                group_memberships.relevance_note AS relevance_note \
         FROM identity_targets \
         JOIN social_identities ON social_identities.id = identity_targets.identity_id \
         JOIN social_accounts ON social_accounts.id = social_identities.account_id \
         JOIN profiles ON profiles.id = social_accounts.profile_id \
         JOIN social_targets ON social_targets.id = identity_targets.target_id \
         LEFT JOIN facebook_target_reviews \
             ON facebook_target_reviews.identity_target_id = identity_targets.id \
             AND facebook_target_reviews.workspace_id = identity_targets.workspace_id \
         LEFT JOIN facebook_page_url_confirmations \
             ON facebook_page_url_confirmations.identity_target_id = identity_targets.id \
             AND facebook_page_url_confirmations.workspace_id = identity_targets.workspace_id \
         LEFT JOIN group_memberships \
             ON group_memberships.identity_target_id = identity_targets.id \
             AND group_memberships.workspace_id = identity_targets.workspace_id \
         WHERE identity_targets.workspace_id = ?1 AND social_identities.workspace_id = ?1 \
             AND social_targets.workspace_id = ?1 AND profiles.workspace_id = ?1 \
             AND social_accounts.platform = 'facebook' AND social_targets.platform = 'facebook' \
             AND social_targets.kind IN ('page', 'group') \
             AND (social_targets.kind = 'group' OR (social_identities.kind = 'page' \
                 AND social_targets.external_id = social_identities.external_id)) \
         ORDER BY social_targets.kind, social_targets.canonical_url COLLATE NOCASE, identity_targets.id",
    )
    .bind(&workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    rows.into_iter().map(summary_from_row).collect()
}

pub(crate) async fn create_facebook_target(
    database: &Database,
    identity_id: &str,
    kind: FacebookTargetKind,
    target_url: &str,
    external_id: Option<&str>,
    confirm_page_url: bool,
    relevance_note: Option<&str>,
) -> Result<FacebookTargetSummary, FacebookTargetError> {
    let identity_id = validate_uuid(identity_id, FacebookTargetError::InvalidIdentityReference)?;
    let canonical_url = canonical_facebook_url(target_url)?;
    let external_id = external_id.map(validate_external_id).transpose()?;
    let relevance_note = validate_note(relevance_note)?;

    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let (identity_kind, identity_external_id, platform, profile_status) = sqlx::query_as::<
        _,
        (String, String, String, String),
    >(
        "SELECT social_identities.kind, social_identities.external_id, social_accounts.platform, profiles.status \
         FROM social_identities \
         JOIN social_accounts ON social_accounts.id = social_identities.account_id \
         JOIN profiles ON profiles.id = social_accounts.profile_id \
         WHERE social_identities.id = ?1 AND social_identities.workspace_id = ?2 \
             AND profiles.workspace_id = ?2",
    )
    .bind(&identity_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(FacebookTargetError::IdentityNotFound)?;
    if platform != "facebook" {
        return Err(FacebookTargetError::IdentityNotFound);
    }
    if profile_status == "archived" {
        return Err(FacebookTargetError::ProfileArchived);
    }
    if profile_status != "active" {
        return Err(FacebookTargetError::Database);
    }
    if kind == FacebookTargetKind::Page
        && (identity_kind != "page"
            || external_id.as_deref() != Some(identity_external_id.as_str()))
    {
        return Err(FacebookTargetError::WrongPageIdentity);
    }
    if kind == FacebookTargetKind::Page && !confirm_page_url {
        return Err(FacebookTargetError::ConfirmationRequired);
    }

    let target_kind = target_kind_name(kind);
    let target_id = match sqlx::query_scalar::<_, String>(
        "INSERT INTO social_targets \
             (id, workspace_id, platform, kind, canonical_url, external_id, created_at, updated_at) \
         VALUES (?1, ?2, 'facebook', ?3, ?4, ?5, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         ON CONFLICT (workspace_id, platform, canonical_url) DO NOTHING RETURNING id",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(&workspace_id)
    .bind(target_kind)
    .bind(&canonical_url)
    .bind(&external_id)
    .fetch_optional(&mut *transaction)
    .await?
    {
        Some(target_id) => target_id,
        None => {
            let (target_id, stored_kind, stored_external_id): (String, String, Option<String>) =
                sqlx::query_as(
                    "SELECT id, kind, external_id FROM social_targets \
                     WHERE workspace_id = ?1 AND platform = 'facebook' AND canonical_url = ?2",
                )
                .bind(&workspace_id)
                .bind(&canonical_url)
                .fetch_one(&mut *transaction)
                .await?;
            if stored_kind != target_kind
                || stored_external_id != external_id
            {
                return Err(FacebookTargetError::TargetConflict);
            }
            target_id
        }
    };

    let new_mapping_id = Uuid::new_v4().to_string();
    let insert_mapping = sqlx::query(
        "INSERT INTO identity_targets \
             (id, workspace_id, identity_id, target_id, permissions_json, verified_at, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, '{}', NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    )
    .bind(&new_mapping_id)
    .bind(&workspace_id)
    .bind(&identity_id)
    .bind(&target_id)
    .execute(&mut *transaction)
    .await;
    let mapping_id = match insert_mapping {
        Ok(_) => new_mapping_id,
        Err(sqlx::Error::Database(error)) if error.is_unique_violation() => {
            if kind != FacebookTargetKind::Page {
                return Err(FacebookTargetError::DuplicateRelationship);
            }
            sqlx::query_scalar::<_, String>(
                "SELECT id FROM identity_targets \
                 WHERE workspace_id = ?1 AND identity_id = ?2 AND target_id = ?3",
            )
            .bind(&workspace_id)
            .bind(&identity_id)
            .bind(&target_id)
            .fetch_optional(&mut *transaction)
            .await?
            .ok_or(FacebookTargetError::DuplicateRelationship)?
        }
        Err(error) => return Err(error.into()),
    };

    if kind == FacebookTargetKind::Page {
        sqlx::query(
            "INSERT INTO facebook_page_url_confirmations \
                 (identity_target_id, workspace_id, source, confirmed_at) \
             VALUES (?1, ?2, 'user_confirmation', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
             ON CONFLICT(identity_target_id, workspace_id) DO UPDATE SET \
                 source = excluded.source, confirmed_at = excluded.confirmed_at",
        )
        .bind(&mapping_id)
        .bind(&workspace_id)
        .execute(&mut *transaction)
        .await?;
    }

    if kind == FacebookTargetKind::Group {
        sqlx::query(
            "INSERT INTO group_memberships \
                 (identity_target_id, workspace_id, membership_state, source, checked_at, relevance_note) \
             VALUES (?1, ?2, 'pending', NULL, NULL, ?3)",
        )
        .bind(&mapping_id)
        .bind(&workspace_id)
        .bind(&relevance_note)
        .execute(&mut *transaction)
        .await?;
    }

    let row = load_target_row(&mut transaction, &workspace_id, &mapping_id).await?;
    transaction.commit().await?;
    summary_from_row(row)
}

pub(crate) async fn confirm_facebook_page_url(
    database: &Database,
    mapping_id: &str,
    confirm_manual_check: bool,
) -> Result<FacebookTargetSummary, FacebookTargetError> {
    if !confirm_manual_check {
        return Err(FacebookTargetError::ConfirmationRequired);
    }
    let mapping_id = validate_uuid(mapping_id, FacebookTargetError::InvalidTargetReference)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let row = sqlx::query_as::<_, (String, Option<String>, String, String, String, String)>(
        "SELECT social_targets.canonical_url, social_targets.external_id, \
                social_identities.kind, social_identities.external_id, profiles.status, social_targets.kind \
         FROM identity_targets \
         JOIN social_targets ON social_targets.id = identity_targets.target_id \
         JOIN social_identities ON social_identities.id = identity_targets.identity_id \
         JOIN social_accounts ON social_accounts.id = social_identities.account_id \
         JOIN profiles ON profiles.id = social_accounts.profile_id \
         WHERE identity_targets.id = ?1 AND identity_targets.workspace_id = ?2 \
             AND social_targets.workspace_id = ?2 AND social_targets.platform = 'facebook' \
             AND social_accounts.platform = 'facebook' AND profiles.workspace_id = ?2",
    )
    .bind(&mapping_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(FacebookTargetError::TargetNotFound)?;
    if row.5 != "page" {
        return Err(FacebookTargetError::TargetNotFound);
    }
    if row.2 != "page" || row.1.as_deref() != Some(row.3.as_str()) {
        return Err(FacebookTargetError::WrongPageIdentity);
    }
    if row.4 == "archived" {
        return Err(FacebookTargetError::ProfileArchived);
    }
    if row.4 != "active" {
        return Err(FacebookTargetError::Database);
    }
    if canonical_facebook_url(&row.0)? != row.0 {
        return Err(FacebookTargetError::InvalidFacebookUrl);
    }

    sqlx::query(
        "INSERT INTO facebook_page_url_confirmations \
             (identity_target_id, workspace_id, source, confirmed_at) \
         VALUES (?1, ?2, 'user_confirmation', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         ON CONFLICT(identity_target_id, workspace_id) DO UPDATE SET \
             source = excluded.source, confirmed_at = excluded.confirmed_at",
    )
    .bind(&mapping_id)
    .bind(&workspace_id)
    .execute(&mut *transaction)
    .await?;
    let row = load_target_row(&mut transaction, &workspace_id, &mapping_id).await?;
    transaction.commit().await?;
    summary_from_row(row)
}

pub(crate) async fn record_facebook_target_review(
    database: &Database,
    mapping_id: &str,
    access_state: FacebookAccessState,
    posting_permission: FacebookPostingPermission,
    confirm_manual_check: bool,
) -> Result<FacebookTargetSummary, FacebookTargetError> {
    if !confirm_manual_check {
        return Err(FacebookTargetError::ConfirmationRequired);
    }
    let mapping_id = validate_uuid(mapping_id, FacebookTargetError::InvalidTargetReference)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    ensure_target_editable(&mut transaction, &workspace_id, &mapping_id, None).await?;
    sqlx::query(
        "INSERT INTO facebook_target_reviews \
             (identity_target_id, workspace_id, access_state, posting_permission, source, reviewed_at) \
         VALUES (?1, ?2, ?3, ?4, 'user_confirmation', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         ON CONFLICT(identity_target_id, workspace_id) DO UPDATE SET \
             access_state = excluded.access_state, posting_permission = excluded.posting_permission, \
             source = excluded.source, reviewed_at = excluded.reviewed_at",
    )
    .bind(&mapping_id)
    .bind(&workspace_id)
    .bind(access_state_name(access_state))
    .bind(posting_permission_name(posting_permission))
    .execute(&mut *transaction)
    .await?;
    let row = load_target_row(&mut transaction, &workspace_id, &mapping_id).await?;
    transaction.commit().await?;
    summary_from_row(row)
}

pub(crate) async fn record_facebook_group_membership(
    database: &Database,
    mapping_id: &str,
    membership_state: FacebookGroupMembershipState,
    relevance_note: Option<&str>,
    confirm_manual_check: bool,
) -> Result<FacebookTargetSummary, FacebookTargetError> {
    if !confirm_manual_check {
        return Err(FacebookTargetError::ConfirmationRequired);
    }
    if membership_state == FacebookGroupMembershipState::Pending {
        return Err(FacebookTargetError::InvalidMembershipResult);
    }
    let mapping_id = validate_uuid(mapping_id, FacebookTargetError::InvalidTargetReference)?;
    let relevance_note = validate_note(relevance_note)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    ensure_target_editable(&mut transaction, &workspace_id, &mapping_id, Some("group")).await?;
    sqlx::query(
        "INSERT INTO group_memberships \
             (identity_target_id, workspace_id, membership_state, source, checked_at, relevance_note) \
         VALUES (?1, ?2, ?3, CASE WHEN ?3 = 'pending' THEN NULL ELSE 'user_confirmation' END, \
                 CASE WHEN ?3 = 'pending' THEN NULL ELSE strftime('%Y-%m-%dT%H:%M:%fZ', 'now') END, ?4) \
         ON CONFLICT(identity_target_id, workspace_id) DO UPDATE SET \
             membership_state = excluded.membership_state, source = excluded.source, \
             checked_at = excluded.checked_at, relevance_note = excluded.relevance_note",
    )
    .bind(&mapping_id)
    .bind(&workspace_id)
    .bind(membership_state_name(membership_state))
    .bind(&relevance_note)
    .execute(&mut *transaction)
    .await?;
    let row = load_target_row(&mut transaction, &workspace_id, &mapping_id).await?;
    transaction.commit().await?;
    summary_from_row(row)
}

async fn ensure_target_editable(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    mapping_id: &str,
    required_kind: Option<&str>,
) -> Result<(), FacebookTargetError> {
    let row = sqlx::query_as::<_, (String, String, String)>(
        "SELECT social_targets.kind, profiles.status, social_targets.canonical_url \
         FROM identity_targets \
         JOIN social_targets ON social_targets.id = identity_targets.target_id \
         JOIN social_identities ON social_identities.id = identity_targets.identity_id \
         JOIN social_accounts ON social_accounts.id = social_identities.account_id \
         JOIN profiles ON profiles.id = social_accounts.profile_id \
         WHERE identity_targets.id = ?1 AND identity_targets.workspace_id = ?2 \
             AND social_targets.workspace_id = ?2 AND social_targets.platform = 'facebook' \
             AND social_targets.kind IN ('page', 'group') AND profiles.workspace_id = ?2",
    )
    .bind(mapping_id)
    .bind(workspace_id)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(FacebookTargetError::TargetNotFound)?;
    if canonical_facebook_url(&row.2)? != row.2 {
        return Err(FacebookTargetError::InvalidFacebookUrl);
    }
    if let Some(required_kind) = required_kind
        && row.0 != required_kind
    {
        return Err(FacebookTargetError::TargetNotFound);
    }
    if row.1 == "archived" {
        return Err(FacebookTargetError::ProfileArchived);
    }
    if row.1 != "active" {
        return Err(FacebookTargetError::Database);
    }
    Ok(())
}

async fn selected_workspace_id(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<String, FacebookTargetError> {
    sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(FacebookTargetError::NoWorkspaceSelected)
}

async fn load_target_row(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    mapping_id: &str,
) -> Result<FacebookTargetRow, FacebookTargetError> {
    sqlx::query_as::<_, FacebookTargetRow>(
        "SELECT identity_targets.id AS mapping_id, social_identities.id AS identity_id, \
                social_identities.display_name AS identity_name, \
                social_identities.external_id AS identity_external_id, social_targets.id AS target_id, \
                social_targets.kind AS kind, social_targets.canonical_url AS canonical_url, \
                social_targets.external_id AS external_id, \
                facebook_page_url_confirmations.confirmed_at AS page_url_confirmed_at, \
                identity_targets.verified_at AS link_permission_confirmed_at, \
                facebook_target_reviews.access_state AS access_state, \
                facebook_target_reviews.posting_permission AS posting_permission, \
                facebook_target_reviews.source AS review_source, \
                facebook_target_reviews.reviewed_at AS reviewed_at, \
                group_memberships.membership_state AS membership_state, \
                group_memberships.source AS membership_source, \
                group_memberships.checked_at AS membership_checked_at, \
                group_memberships.relevance_note AS relevance_note \
         FROM identity_targets \
         JOIN social_identities ON social_identities.id = identity_targets.identity_id \
         JOIN social_targets ON social_targets.id = identity_targets.target_id \
         LEFT JOIN facebook_target_reviews \
             ON facebook_target_reviews.identity_target_id = identity_targets.id \
             AND facebook_target_reviews.workspace_id = identity_targets.workspace_id \
         LEFT JOIN facebook_page_url_confirmations \
             ON facebook_page_url_confirmations.identity_target_id = identity_targets.id \
             AND facebook_page_url_confirmations.workspace_id = identity_targets.workspace_id \
         LEFT JOIN group_memberships \
             ON group_memberships.identity_target_id = identity_targets.id \
             AND group_memberships.workspace_id = identity_targets.workspace_id \
         WHERE identity_targets.id = ?1 AND identity_targets.workspace_id = ?2 \
             AND social_targets.platform = 'facebook' AND social_targets.kind IN ('page', 'group')",
    )
    .bind(mapping_id)
    .bind(workspace_id)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(FacebookTargetError::TargetNotFound)
}

fn summary_from_row(row: FacebookTargetRow) -> Result<FacebookTargetSummary, FacebookTargetError> {
    let kind = match row.kind.as_str() {
        "page" => FacebookTargetKind::Page,
        "group" => FacebookTargetKind::Group,
        _ => return Err(FacebookTargetError::Database),
    };
    let access_state = match row.access_state.as_deref().unwrap_or("unverified") {
        "unverified" => FacebookAccessState::Unverified,
        "public" => FacebookAccessState::Public,
        "authorized" => FacebookAccessState::Authorized,
        "denied" => FacebookAccessState::Denied,
        _ => return Err(FacebookTargetError::Database),
    };
    let posting_permission = match row.posting_permission.as_deref().unwrap_or("unknown") {
        "unknown" => FacebookPostingPermission::Unknown,
        "allowed" => FacebookPostingPermission::Allowed,
        "restricted" => FacebookPostingPermission::Restricted,
        "denied" => FacebookPostingPermission::Denied,
        _ => return Err(FacebookTargetError::Database),
    };
    let membership_state = row
        .membership_state
        .as_deref()
        .map(|value| match value {
            "pending" => Ok(FacebookGroupMembershipState::Pending),
            "joined" => Ok(FacebookGroupMembershipState::Joined),
            "not_member" => Ok(FacebookGroupMembershipState::NotMember),
            _ => Err(FacebookTargetError::Database),
        })
        .transpose()?;
    let allowed_access = matches!(
        access_state,
        FacebookAccessState::Public | FacebookAccessState::Authorized
    );
    let link_confirmed = row.link_permission_confirmed_at.is_some();
    let page_url_confirmed =
        kind != FacebookTargetKind::Page || row.page_url_confirmed_at.is_some();
    let facebook_url_valid = canonical_facebook_url(&row.canonical_url)
        .is_ok_and(|canonical| canonical == row.canonical_url);
    let read_ready = facebook_url_valid && link_confirmed && page_url_confirmed && allowed_access;
    let posting_ready = facebook_url_valid
        && link_confirmed
        && page_url_confirmed
        && access_state == FacebookAccessState::Authorized
        && posting_permission == FacebookPostingPermission::Allowed
        && (kind == FacebookTargetKind::Page
            || membership_state == Some(FacebookGroupMembershipState::Joined));
    Ok(FacebookTargetSummary {
        mapping_id: row.mapping_id,
        identity_id: row.identity_id,
        identity_name: row.identity_name,
        identity_external_id: row.identity_external_id,
        target_id: row.target_id,
        kind,
        canonical_url: row.canonical_url,
        external_id: row.external_id,
        page_url_confirmed_at: row.page_url_confirmed_at,
        link_permission_confirmed_at: row.link_permission_confirmed_at,
        access_state,
        posting_permission,
        review_source: row.review_source,
        reviewed_at: row.reviewed_at,
        membership_state,
        membership_source: row.membership_source,
        membership_checked_at: row.membership_checked_at,
        relevance_note: row.relevance_note,
        read_ready,
        posting_ready,
    })
}

pub(crate) fn canonical_facebook_url(value: &str) -> Result<String, FacebookTargetError> {
    let value = value.trim();
    if value.is_empty() || value.len() > 2048 || value.chars().any(char::is_control) {
        return Err(FacebookTargetError::InvalidFacebookUrl);
    }
    let authority_start = value
        .find("://")
        .map(|scheme_end| scheme_end + 3)
        .ok_or(FacebookTargetError::InvalidFacebookUrl)?;
    let remainder = &value[authority_start..];
    let authority_end = remainder.find(['/', '?', '#']).unwrap_or(remainder.len());
    if remainder[..authority_end].contains('@') {
        return Err(FacebookTargetError::InvalidFacebookUrl);
    }
    let mut url = Url::parse(value).map_err(|_| FacebookTargetError::InvalidFacebookUrl)?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || !matches!(
            url.host_str(),
            Some("facebook.com" | "www.facebook.com" | "m.facebook.com")
        )
    {
        return Err(FacebookTargetError::InvalidFacebookUrl);
    }
    url.set_query(None);
    url.set_fragment(None);
    Ok(url.to_string())
}

fn validate_uuid(value: &str, error: FacebookTargetError) -> Result<String, FacebookTargetError> {
    let parsed = Uuid::parse_str(value).map_err(|_| error)?;
    if parsed.hyphenated().to_string() != value {
        return Err(error);
    }
    Ok(value.to_owned())
}

fn validate_external_id(value: &str) -> Result<String, FacebookTargetError> {
    let value = value.trim();
    if value.is_empty() || value.len() > 160 || value.chars().any(char::is_control) {
        return Err(FacebookTargetError::InvalidExternalId);
    }
    Ok(value.to_owned())
}

fn validate_note(value: Option<&str>) -> Result<Option<String>, FacebookTargetError> {
    value
        .map(|value| {
            let value = value.trim();
            if value.is_empty() {
                return Ok(None);
            }
            if value.chars().count() > 1000 || value.chars().any(char::is_control) {
                return Err(FacebookTargetError::InvalidRelevanceNote);
            }
            Ok(Some(value.to_owned()))
        })
        .transpose()
        .map(Option::flatten)
}

fn target_kind_name(value: FacebookTargetKind) -> &'static str {
    match value {
        FacebookTargetKind::Page => "page",
        FacebookTargetKind::Group => "group",
    }
}

fn access_state_name(value: FacebookAccessState) -> &'static str {
    match value {
        FacebookAccessState::Unverified => "unverified",
        FacebookAccessState::Public => "public",
        FacebookAccessState::Authorized => "authorized",
        FacebookAccessState::Denied => "denied",
    }
}

fn posting_permission_name(value: FacebookPostingPermission) -> &'static str {
    match value {
        FacebookPostingPermission::Unknown => "unknown",
        FacebookPostingPermission::Allowed => "allowed",
        FacebookPostingPermission::Restricted => "restricted",
        FacebookPostingPermission::Denied => "denied",
    }
}

fn membership_state_name(value: FacebookGroupMembershipState) -> &'static str {
    match value {
        FacebookGroupMembershipState::Pending => "pending",
        FacebookGroupMembershipState::Joined => "joined",
        FacebookGroupMembershipState::NotMember => "not_member",
    }
}

#[cfg(test)]
mod tests {
    use super::{
        FacebookAccessState, FacebookGroupMembershipState, FacebookPostingPermission,
        FacebookTargetError, FacebookTargetKind, canonical_facebook_url, confirm_facebook_page_url,
        create_facebook_target, list_facebook_targets, record_facebook_group_membership,
        record_facebook_target_review,
    };
    use crate::{
        database::Database,
        profiles::create_profile,
        social_accounts::create_social_account,
        social_identity_targets::{
            IdentityTargetPermissionState, SocialIdentityError, SocialIdentityKind,
            SocialTargetKind, create_identity_target, create_social_identity,
            set_identity_target_permission,
        },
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
            let sequence = NEXT_TEMP_ID.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "social-agent-studio-facebook-targets-{}-{nonce}-{sequence}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("create isolated test directory");
            Self(path)
        }
    }

    impl Drop for TempDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    async fn fixture(temp: &TempDirectory) -> (Database, String, String, String) {
        let database = Database::open(temp.0.join("private-test.sqlite3"))
            .await
            .expect("open isolated database");
        let workspace = create_workspace(&database, "Facebook targets", "UTC", "en")
            .await
            .expect("create workspace");
        let profile = create_profile(&database, "Facebook actor")
            .await
            .expect("create profile");
        let account = create_social_account(&database, &profile.id, "facebook", "@studio")
            .await
            .expect("create Facebook account");
        let page = create_social_identity(
            &database,
            &account.id,
            SocialIdentityKind::Page,
            "page-001",
            "Studio Page",
        )
        .await
        .expect("create Page identity");
        let personal = create_social_identity(
            &database,
            &account.id,
            SocialIdentityKind::Personal,
            "person-001",
            "Studio Profile",
        )
        .await
        .expect("create personal identity");
        (database, workspace.id, page.id, personal.id)
    }

    #[test]
    fn rejects_a_page_target_that_does_not_match_the_selected_page_identity() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, page_id, _) = fixture(&temp).await;
            let result = create_facebook_target(
                &database,
                &page_id,
                FacebookTargetKind::Page,
                "https://www.facebook.com/wrong-page",
                Some("page-999"),
                false,
                None,
            )
            .await;

            assert_eq!(result, Err(super::FacebookTargetError::WrongPageIdentity));
            assert!(list_facebook_targets(&database).await.unwrap().is_empty());
        });
    }

    #[test]
    fn facebook_urls_reject_empty_user_info_delimiter() {
        assert_eq!(
            canonical_facebook_url("https://@facebook.com/groups/one"),
            Err(FacebookTargetError::InvalidFacebookUrl)
        );
    }

    #[test]
    fn legacy_noncanonical_page_url_cannot_be_attested() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, workspace_id, page_id, _) = fixture(&temp).await;
            sqlx::query("DROP TRIGGER social_targets_facebook_url_insert")
                .execute(database.pool())
                .await
                .unwrap();
            sqlx::query("DROP TRIGGER identity_targets_facebook_url_insert")
                .execute(database.pool())
                .await
                .unwrap();
            let target_id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
            let mapping_id = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
            sqlx::query(
                "INSERT INTO social_targets \
                     (id, workspace_id, platform, kind, canonical_url, external_id, created_at, updated_at) \
                 VALUES (?1, ?2, 'facebook', 'page', 'https://facebook.com/studio?ref=legacy', \
                     'page-001', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(target_id)
            .bind(&workspace_id)
            .execute(database.pool())
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO identity_targets \
                     (id, workspace_id, identity_id, target_id, created_at, updated_at) \
                 VALUES (?1, ?2, ?3, ?4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(mapping_id)
            .bind(&workspace_id)
            .bind(&page_id)
            .bind(target_id)
            .execute(database.pool())
            .await
            .unwrap();

            assert_eq!(
                confirm_facebook_page_url(&database, mapping_id, true).await,
                Err(FacebookTargetError::InvalidFacebookUrl)
            );
            assert!(
                sqlx::query(
                    "INSERT INTO facebook_page_url_confirmations \
                     (identity_target_id, workspace_id, source, confirmed_at) \
                 VALUES (?1, ?2, 'user_confirmation', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
                )
                .bind(mapping_id)
                .bind(&workspace_id)
                .execute(database.pool())
                .await
                .is_err()
            );
        });
    }

    #[test]
    fn page_url_is_saved_only_after_matching_id_and_explicit_manual_confirmation() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, page_id, _) = fixture(&temp).await;
            assert_eq!(
                create_facebook_target(
                    &database,
                    &page_id,
                    FacebookTargetKind::Page,
                    "https://www.facebook.com/page-001",
                    Some("page-001"),
                    false,
                    None,
                )
                .await,
                Err(FacebookTargetError::ConfirmationRequired)
            );
            assert!(list_facebook_targets(&database).await.unwrap().is_empty());

            let target = create_facebook_target(
                &database,
                &page_id,
                FacebookTargetKind::Page,
                "https://www.facebook.com/page-001",
                Some("page-001"),
                true,
                None,
            )
            .await
            .unwrap();
            assert!(target.page_url_confirmed_at.is_some());
            assert_eq!(target.review_source, None);
        });
    }

    #[test]
    fn existing_page_link_can_be_manually_confirmed_without_recreating_it() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, page_id, _) = fixture(&temp).await;
            let existing = create_identity_target(
                &database,
                &page_id,
                SocialTargetKind::Page,
                "https://www.facebook.com/page-001",
                Some("page-001"),
            )
            .await
            .unwrap();
            let before = list_facebook_targets(&database).await.unwrap();
            assert_eq!(before.len(), 1);
            assert_eq!(before[0].mapping_id, existing.id);
            assert_eq!(before[0].page_url_confirmed_at, None);
            assert!(!before[0].read_ready);

            assert_eq!(
                confirm_facebook_page_url(&database, &existing.id, false).await,
                Err(FacebookTargetError::ConfirmationRequired)
            );
            let confirmed = confirm_facebook_page_url(&database, &existing.id, true)
                .await
                .unwrap();
            assert!(confirmed.page_url_confirmed_at.is_some());
            assert!(
                !confirmed.read_ready,
                "target access and actor allowlist remain separate gates"
            );
            assert_eq!(list_facebook_targets(&database).await.unwrap().len(), 1);
        });
    }

    #[test]
    fn group_membership_starts_pending_and_never_enables_posting_without_manual_checks() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, _, identity_id) = fixture(&temp).await;
            let target = create_facebook_target(
                &database,
                &identity_id,
                FacebookTargetKind::Group,
                "https://www.facebook.com/groups/group-001",
                Some("group-001"),
                false,
                Some("Discuss product fit before posting."),
            )
            .await
            .unwrap();

            assert_eq!(
                target.membership_state,
                Some(FacebookGroupMembershipState::Pending)
            );
            assert_eq!(target.membership_checked_at, None);
            assert!(!target.posting_ready);

            let reviewed = record_facebook_target_review(
                &database,
                &target.mapping_id,
                FacebookAccessState::Authorized,
                FacebookPostingPermission::Allowed,
                true,
            )
            .await
            .unwrap();
            assert_eq!(reviewed.review_source.as_deref(), Some("user_confirmation"));
            assert!(reviewed.reviewed_at.is_some());
            assert!(!reviewed.posting_ready);

            let joined = record_facebook_group_membership(
                &database,
                &target.mapping_id,
                FacebookGroupMembershipState::Joined,
                Some("Membership checked manually."),
                true,
            )
            .await
            .unwrap();
            assert!(joined.membership_checked_at.is_some());
            assert!(
                !joined.posting_ready,
                "identity-target allowlist is still unconfirmed"
            );

            set_identity_target_permission(
                &database,
                &target.mapping_id,
                IdentityTargetPermissionState::UserConfirmed,
            )
            .await
            .unwrap();
            let ready = list_facebook_targets(&database).await.unwrap();
            assert!(
                ready[0].posting_ready,
                "local readiness does not execute a social write"
            );
        });
    }

    #[test]
    fn legacy_non_facebook_group_url_cannot_be_read_or_post_ready() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, workspace_id, _, identity_id) = fixture(&temp).await;
            let target_id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
            let mapping_id = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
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
                 VALUES (?1, ?2, 'facebook', 'group', 'https://example.test/groups/legacy', \
                     'group-legacy', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(target_id)
            .bind(&workspace_id)
            .execute(database.pool())
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO identity_targets \
                     (id, workspace_id, identity_id, target_id, permissions_json, verified_at, created_at, updated_at) \
                 VALUES (?1, ?2, ?3, ?4, '{\"state\":\"user_confirmed\",\"source\":\"user_confirmation\"}', \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(mapping_id)
            .bind(&workspace_id)
            .bind(&identity_id)
            .bind(target_id)
            .execute(database.pool())
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO facebook_target_reviews \
                     (identity_target_id, workspace_id, access_state, posting_permission, source, reviewed_at) \
                 VALUES (?1, ?2, 'authorized', 'allowed', 'user_confirmation', \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(mapping_id)
            .bind(&workspace_id)
            .execute(database.pool())
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO group_memberships \
                     (identity_target_id, workspace_id, membership_state, source, checked_at) \
                 VALUES (?1, ?2, 'joined', 'user_confirmation', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(mapping_id)
            .bind(&workspace_id)
            .execute(database.pool())
            .await
            .unwrap();

            assert_eq!(
                set_identity_target_permission(
                    &database,
                    mapping_id,
                    IdentityTargetPermissionState::UserConfirmed,
                )
                .await,
                Err(SocialIdentityError::InvalidTargetUrl)
            );
            assert_eq!(
                record_facebook_target_review(
                    &database,
                    mapping_id,
                    FacebookAccessState::Authorized,
                    FacebookPostingPermission::Allowed,
                    true,
                )
                .await,
                Err(FacebookTargetError::InvalidFacebookUrl)
            );
            assert_eq!(
                record_facebook_group_membership(
                    &database,
                    mapping_id,
                    FacebookGroupMembershipState::Joined,
                    None,
                    true,
                )
                .await,
                Err(FacebookTargetError::InvalidFacebookUrl)
            );

            let targets = list_facebook_targets(&database).await.unwrap();
            assert_eq!(targets.len(), 1);
            assert!(!targets[0].read_ready);
            assert!(!targets[0].posting_ready);
        });
    }

    #[test]
    fn local_registry_is_selected_workspace_scoped_and_never_calls_external_services() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, first_workspace, page_id, _) = fixture(&temp).await;
            create_facebook_target(
                &database,
                &page_id,
                FacebookTargetKind::Page,
                "https://www.facebook.com/page-001",
                Some("page-001"),
                true,
                None,
            )
            .await
            .unwrap();
            assert_eq!(list_facebook_targets(&database).await.unwrap().len(), 1);

            let second_workspace = create_workspace(&database, "Other workspace", "UTC", "en")
                .await
                .unwrap();
            select_workspace(&database, &second_workspace.id)
                .await
                .unwrap();
            assert!(list_facebook_targets(&database).await.unwrap().is_empty());

            select_workspace(&database, &first_workspace).await.unwrap();
            let rows = list_facebook_targets(&database).await.unwrap();
            assert_eq!(rows.len(), 1);
            assert_eq!(rows[0].canonical_url, "https://www.facebook.com/page-001");
        });
    }

    #[test]
    fn explicit_manual_check_is_required_before_setting_joined_or_posting_allowed() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, page_id, _) = fixture(&temp).await;
            let group = create_facebook_target(
                &database,
                &page_id,
                FacebookTargetKind::Group,
                "https://www.facebook.com/groups/group-002",
                None,
                false,
                None,
            )
            .await
            .unwrap();
            assert!(
                record_facebook_target_review(
                    &database,
                    &group.mapping_id,
                    FacebookAccessState::Authorized,
                    FacebookPostingPermission::Allowed,
                    false,
                )
                .await
                .is_err()
            );
            assert!(
                record_facebook_group_membership(
                    &database,
                    &group.mapping_id,
                    FacebookGroupMembershipState::Joined,
                    None,
                    false,
                )
                .await
                .is_err()
            );
            let unchanged = list_facebook_targets(&database).await.unwrap();
            assert!(!unchanged[0].posting_ready);
            assert_eq!(
                unchanged[0].membership_state,
                Some(FacebookGroupMembershipState::Pending)
            );
        });
    }

    #[test]
    fn pending_membership_cannot_be_saved_as_a_manually_confirmed_check() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, page_id, _) = fixture(&temp).await;
            let group = create_facebook_target(
                &database,
                &page_id,
                FacebookTargetKind::Group,
                "https://www.facebook.com/groups/group-pending",
                None,
                false,
                None,
            )
            .await
            .unwrap();

            let result = record_facebook_group_membership(
                &database,
                &group.mapping_id,
                FacebookGroupMembershipState::Pending,
                None,
                true,
            )
            .await;
            assert_eq!(
                result,
                Err(FacebookTargetError::InvalidMembershipResult),
                "pending is an initial state, not a manual check result"
            );
            let unchanged = list_facebook_targets(&database).await.unwrap();
            assert_eq!(
                unchanged[0].membership_state,
                Some(FacebookGroupMembershipState::Pending)
            );
            assert_eq!(unchanged[0].membership_source, None);
            assert_eq!(unchanged[0].membership_checked_at, None);
        });
    }
}
