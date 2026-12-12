use crate::database::Database;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use sqlx::{Sqlite, Transaction};
use std::{error::Error, fmt};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ActionKind {
    PublishPost,
    ReplyComment,
}

impl ActionKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::PublishPost => "publish_post",
            Self::ReplyComment => "reply_comment",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ActionApprovalDecision {
    Approved,
    Rejected,
}

impl ActionApprovalDecision {
    fn as_str(self) -> &'static str {
        match self {
            Self::Approved => "approved",
            Self::Rejected => "rejected",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ActionApprovalSummary {
    pub id: String,
    pub identity_id: String,
    pub target_id: String,
    pub actor_name: String,
    pub actor_external_id: String,
    pub platform: String,
    pub target_url: String,
    pub action: ActionKind,
    pub payload_version: i64,
    pub payload_json: String,
    pub payload_hash: String,
    pub state: String,
    pub created_at: String,
    pub expires_at: String,
    pub decided_at: Option<String>,
    pub consumed_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ClaimedActionApproval {
    pub id: String,
    pub workspace_id: String,
    pub identity_id: String,
    pub target_id: String,
    pub action: ActionKind,
    pub payload_version: i64,
    pub payload: Value,
    pub payload_hash: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ActionApprovalError {
    InvalidReference,
    InvalidPayload,
    InvalidExpiry,
    NoWorkspaceSelected,
    WorkspaceChanged,
    ActionNotReady,
    ApprovalNotFound,
    Expired,
    InvalidTransition,
    ScopeMismatch,
    AlreadyConsumed,
    Database,
}

impl fmt::Display for ActionApprovalError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidReference => "The requested action approval reference is invalid.",
            Self::InvalidPayload => "The action payload does not match the supported schema.",
            Self::InvalidExpiry => "Choose an expiry of 15 minutes, 1 hour, or 24 hours.",
            Self::NoWorkspaceSelected => "Select a workspace before managing approvals.",
            Self::WorkspaceChanged => {
                "The selected workspace changed; reload approvals and try again."
            }
            Self::ActionNotReady => {
                "The actor, account, and target are not currently ready for this action."
            }
            Self::ApprovalNotFound => "The requested approval is no longer available.",
            Self::Expired => "This approval has expired; create a new request.",
            Self::InvalidTransition => "This approval can no longer be changed.",
            Self::ScopeMismatch => {
                "The requested actor, target, action, or payload differs from the approval."
            }
            Self::AlreadyConsumed => "This approval has already been used.",
            Self::Database => "Action approval data is unavailable.",
        })
    }
}

impl Error for ActionApprovalError {}

impl From<sqlx::Error> for ActionApprovalError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

type ActionApprovalRow = (
    String,
    String,
    String,
    String,
    String,
    String,
    String,
    String,
    i64,
    String,
    String,
    String,
    String,
    String,
    Option<String>,
    Option<String>,
);

const ACTION_APPROVAL_SELECT: &str = "SELECT approvals.id, approvals.identity_id, approvals.target_id, identities.display_name, \
            accounts.external_id, accounts.platform, targets.canonical_url, approvals.action, \
            approvals.payload_version, approvals.payload_json, approvals.payload_hash, \
            approvals.state, approvals.created_at, approvals.expires_at, approvals.decided_at, \
            approvals.consumed_at \
     FROM action_approvals approvals \
     JOIN social_identities identities ON identities.id = approvals.identity_id \
     JOIN social_accounts accounts ON accounts.id = identities.account_id \
     JOIN social_targets targets ON targets.id = approvals.target_id \
     WHERE approvals.workspace_id = ?1 AND (?2 IS NULL OR approvals.id = ?2) \
     ORDER BY approvals.created_at DESC, approvals.id";

pub(crate) async fn create_action_approval(
    database: &Database,
    identity_id: &str,
    target_id: &str,
    action: ActionKind,
    payload: &Value,
    expires_in_seconds: i64,
) -> Result<ActionApprovalSummary, ActionApprovalError> {
    if !matches!(expires_in_seconds, 900 | 3_600 | 86_400) {
        return Err(ActionApprovalError::InvalidExpiry);
    }
    let identity_id = validate_uuid(identity_id)?;
    let target_id = validate_uuid(target_id)?;
    let payload_json = validate_payload(action, payload)?;
    let id = Uuid::new_v4().hyphenated().to_string();
    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let identity_target_id =
        ensure_action_ready(&mut transaction, &workspace_id, &identity_id, &target_id).await?;
    let payload_hash = payload_hash(
        &workspace_id,
        &identity_id,
        &target_id,
        action,
        1,
        &payload_json,
    )?;
    sqlx::query(
        "INSERT INTO action_approvals \
             (id, workspace_id, identity_target_id, identity_id, target_id, action, \
              payload_version, payload_json, payload_hash, state, expires_at, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8, 'pending', \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || ?9 || ' seconds'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    )
    .bind(&id)
    .bind(&workspace_id)
    .bind(identity_target_id)
    .bind(&identity_id)
    .bind(&target_id)
    .bind(action.as_str())
    .bind(&payload_json)
    .bind(&payload_hash)
    .bind(expires_in_seconds)
    .execute(&mut *transaction)
    .await?;
    let summary = get_summary(&mut transaction, &workspace_id, &id).await?;
    transaction.commit().await?;
    Ok(summary)
}

pub(crate) async fn list_action_approvals(
    database: &Database,
    requested_workspace_id: &str,
) -> Result<Vec<ActionApprovalSummary>, ActionApprovalError> {
    let requested_workspace_id = validate_uuid(requested_workspace_id)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    if requested_workspace_id != workspace_id {
        return Err(ActionApprovalError::WorkspaceChanged);
    }
    let rows = sqlx::query_as::<_, ActionApprovalRow>(ACTION_APPROVAL_SELECT)
        .bind(&workspace_id)
        .bind(Option::<String>::None)
        .fetch_all(&mut *transaction)
        .await?;
    transaction.commit().await?;
    rows.into_iter().map(summary_from_row).collect()
}

pub(crate) async fn decide_action_approval(
    database: &Database,
    approval_id: &str,
    decision: ActionApprovalDecision,
) -> Result<ActionApprovalSummary, ActionApprovalError> {
    let approval_id = validate_uuid(approval_id)?;
    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let record = sqlx::query_as::<_, (String, String, String, String, String, String)>(
        "SELECT identity_id, target_id, identity_target_id, state, expires_at, action \
         FROM action_approvals WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&approval_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(ActionApprovalError::ApprovalNotFound)?;
    if record.3 != "pending" {
        return Err(ActionApprovalError::InvalidTransition);
    }
    let expired: bool = sqlx::query_scalar("SELECT ?1 <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")
        .bind(&record.4)
        .fetch_one(&mut *transaction)
        .await?;
    if expired {
        return Err(ActionApprovalError::Expired);
    }
    ensure_action_ready(&mut transaction, &workspace_id, &record.0, &record.1).await?;
    let updated = sqlx::query(
        "UPDATE action_approvals SET state = ?1, \
             decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?2 AND workspace_id = ?3 AND state = 'pending' \
             AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    )
    .bind(decision.as_str())
    .bind(&approval_id)
    .bind(&workspace_id)
    .execute(&mut *transaction)
    .await?;
    if updated.rows_affected() != 1 {
        return Err(ActionApprovalError::InvalidTransition);
    }
    let summary = get_summary(&mut transaction, &workspace_id, &approval_id).await?;
    transaction.commit().await?;
    Ok(summary)
}

#[allow(dead_code)] // Reserved for trusted Rust action adapters; deliberately not an IPC command.
pub(crate) async fn claim_action_approval(
    database: &Database,
    approval_id: &str,
    identity_id: &str,
    target_id: &str,
    action: ActionKind,
    payload_version: i64,
    payload: &Value,
) -> Result<ClaimedActionApproval, ActionApprovalError> {
    let approval_id = validate_uuid(approval_id)?;
    let identity_id = validate_uuid(identity_id)?;
    let target_id = validate_uuid(target_id)?;
    if payload_version != 1 {
        return Err(ActionApprovalError::ScopeMismatch);
    }
    let payload_json = validate_payload(action, payload)?;
    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let row = sqlx::query_as::<_, (String, String, String, String, i64, String, String, String)>(
        "SELECT workspace_id, identity_id, target_id, action, payload_version, payload_json, \
                payload_hash, state \
         FROM action_approvals WHERE id = ?1",
    )
    .bind(&approval_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(ActionApprovalError::ApprovalNotFound)?;
    if row.0 != workspace_id
        || row.1 != identity_id
        || row.2 != target_id
        || row.3 != action.as_str()
        || row.4 != payload_version
        || row.5 != payload_json
    {
        return Err(ActionApprovalError::ScopeMismatch);
    }
    if row.7 == "consumed" {
        return Err(ActionApprovalError::AlreadyConsumed);
    }
    if row.7 != "approved" {
        return Err(ActionApprovalError::InvalidTransition);
    }
    let expected_hash = payload_hash(
        &workspace_id,
        &identity_id,
        &target_id,
        action,
        payload_version,
        &payload_json,
    )?;
    if row.6 != expected_hash {
        return Err(ActionApprovalError::ScopeMismatch);
    }
    let expires_at: String = sqlx::query_scalar(
        "SELECT expires_at FROM action_approvals WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&approval_id)
    .bind(&workspace_id)
    .fetch_one(&mut *transaction)
    .await?;
    let expired: bool = sqlx::query_scalar("SELECT ?1 <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")
        .bind(&expires_at)
        .fetch_one(&mut *transaction)
        .await?;
    if expired {
        return Err(ActionApprovalError::Expired);
    }
    ensure_action_ready(&mut transaction, &workspace_id, &identity_id, &target_id).await?;
    let updated = sqlx::query(
        "UPDATE action_approvals SET state = 'consumed', \
             consumed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?1 AND workspace_id = ?2 AND state = 'approved' \
             AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             AND payload_hash = ?3",
    )
    .bind(&approval_id)
    .bind(&workspace_id)
    .bind(&expected_hash)
    .execute(&mut *transaction)
    .await?;
    if updated.rows_affected() != 1 {
        return Err(ActionApprovalError::AlreadyConsumed);
    }
    transaction.commit().await?;
    Ok(ClaimedActionApproval {
        id: approval_id,
        workspace_id,
        identity_id,
        target_id,
        action,
        payload_version,
        payload: serde_json::from_str(&payload_json)
            .map_err(|_| ActionApprovalError::InvalidPayload)?,
        payload_hash: expected_hash,
    })
}

fn validate_payload(action: ActionKind, payload: &Value) -> Result<String, ActionApprovalError> {
    let object = payload
        .as_object()
        .ok_or(ActionApprovalError::InvalidPayload)?;
    let normalized = match action {
        ActionKind::PublishPost => {
            if object
                .keys()
                .any(|key| key != "text" && key != "media_asset_id")
            {
                return Err(ActionApprovalError::InvalidPayload);
            }
            let text = validate_content_text(object.get("text").and_then(Value::as_str), 20_000)?;
            let mut result = Map::new();
            result.insert("text".to_owned(), Value::String(text));
            if let Some(media_asset) = object.get("media_asset_id") {
                let id = media_asset
                    .as_str()
                    .ok_or(ActionApprovalError::InvalidPayload)?;
                let normalized_id = validate_uuid(id)?;
                result.insert("media_asset_id".to_owned(), Value::String(normalized_id));
            }
            Value::Object(result)
        }
        ActionKind::ReplyComment => {
            if object
                .keys()
                .any(|key| key != "text" && key != "parent_comment_id")
            {
                return Err(ActionApprovalError::InvalidPayload);
            }
            let text = validate_content_text(object.get("text").and_then(Value::as_str), 10_000)?;
            let parent_comment_id = object
                .get("parent_comment_id")
                .and_then(Value::as_str)
                .ok_or(ActionApprovalError::InvalidPayload)?;
            let parent_comment_id = validate_external_id(parent_comment_id)?;
            let mut result = Map::new();
            result.insert(
                "parent_comment_id".to_owned(),
                Value::String(parent_comment_id),
            );
            result.insert("text".to_owned(), Value::String(text));
            Value::Object(result)
        }
    };
    serde_json::to_string(&canonicalize(normalized))
        .map_err(|_| ActionApprovalError::InvalidPayload)
}

fn validate_content_text(
    value: Option<&str>,
    max_chars: usize,
) -> Result<String, ActionApprovalError> {
    let text = value.ok_or(ActionApprovalError::InvalidPayload)?;
    if text.trim() != text
        || text.chars().count() == 0
        || text.chars().count() > max_chars
        || text.chars().any(|character| character == '\0')
    {
        return Err(ActionApprovalError::InvalidPayload);
    }
    Ok(text.to_owned())
}

fn validate_external_id(value: &str) -> Result<String, ActionApprovalError> {
    if value.trim() != value
        || value.is_empty()
        || value.chars().count() > 160
        || value.chars().any(char::is_control)
    {
        return Err(ActionApprovalError::InvalidPayload);
    }
    Ok(value.to_owned())
}

fn canonicalize(value: Value) -> Value {
    match value {
        Value::Array(values) => Value::Array(values.into_iter().map(canonicalize).collect()),
        Value::Object(values) => {
            let mut keys: Vec<_> = values.keys().cloned().collect();
            keys.sort();
            let mut canonical = Map::new();
            for key in keys {
                if let Some(value) = values.get(&key) {
                    canonical.insert(key, canonicalize(value.clone()));
                }
            }
            Value::Object(canonical)
        }
        other => other,
    }
}

fn payload_hash(
    workspace_id: &str,
    identity_id: &str,
    target_id: &str,
    action: ActionKind,
    payload_version: i64,
    payload_json: &str,
) -> Result<String, ActionApprovalError> {
    let material = serde_json::to_vec(&(
        workspace_id,
        identity_id,
        target_id,
        action.as_str(),
        payload_version,
        payload_json,
    ))
    .map_err(|_| ActionApprovalError::Database)?;
    Ok(Sha256::digest(material)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn validate_uuid(value: &str) -> Result<String, ActionApprovalError> {
    Uuid::parse_str(value)
        .map(|id| id.hyphenated().to_string())
        .map_err(|_| ActionApprovalError::InvalidReference)
}

async fn ensure_action_ready(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    identity_id: &str,
    target_id: &str,
) -> Result<String, ActionApprovalError> {
    let row = sqlx::query_as::<
        _,
        (
            String,
            String,
            Option<String>,
            String,
            Option<String>,
            String,
            String,
            String,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            String,
        ),
    >(
        "SELECT identity_targets.id, profiles.status, social_accounts.verified_at, \
                identity_targets.permissions_json, identity_targets.verified_at, \
                social_accounts.health, social_accounts.platform, social_targets.platform, \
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
    .bind(identity_id)
    .bind(target_id)
    .bind(workspace_id)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ActionApprovalError::ActionNotReady)?;
    let (
        mapping_id,
        profile_status,
        account_verified_at,
        permissions,
        permission_verified_at,
        health,
        account_platform,
        target_platform,
        identity_kind,
        identity_external_id,
        target_kind,
        target_external_id,
        page_url_confirmed_at,
        target_url,
    ) = row;
    let permission: Value =
        serde_json::from_str(&permissions).map_err(|_| ActionApprovalError::ActionNotReady)?;
    if profile_status != "active"
        || health != "verified"
        || account_verified_at.is_none()
        || permission_verified_at.is_none()
        || account_platform != target_platform
        || permission.get("state").and_then(Value::as_str) != Some("user_confirmed")
        || permission.get("source").and_then(Value::as_str) != Some("user_confirmation")
    {
        return Err(ActionApprovalError::ActionNotReady);
    }
    if account_platform == "facebook"
        && matches!(target_kind.as_str(), "page" | "group")
        && !crate::facebook_targets::canonical_facebook_url(&target_url)
            .is_ok_and(|canonical| canonical == target_url)
    {
        return Err(ActionApprovalError::ActionNotReady);
    }
    if account_platform == "facebook"
        && target_kind == "page"
        && (identity_kind != "page"
            || target_external_id.as_deref() != Some(identity_external_id.as_str())
            || page_url_confirmed_at.is_none())
    {
        return Err(ActionApprovalError::ActionNotReady);
    }
    Ok(mapping_id)
}

async fn selected_workspace_id(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<String, ActionApprovalError> {
    sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ActionApprovalError::NoWorkspaceSelected)
}

async fn acquire_write_lock(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<(), ActionApprovalError> {
    sqlx::query(
        "UPDATE app_metadata SET updated_at = updated_at \
         WHERE key = 'selected_workspace_id'",
    )
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

async fn get_summary(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    id: &str,
) -> Result<ActionApprovalSummary, ActionApprovalError> {
    let row = sqlx::query_as::<_, ActionApprovalRow>(ACTION_APPROVAL_SELECT)
        .bind(workspace_id)
        .bind(Some(id.to_owned()))
        .fetch_optional(&mut **transaction)
        .await?
        .ok_or(ActionApprovalError::ApprovalNotFound)?;
    summary_from_row(row)
}

fn summary_from_row(row: ActionApprovalRow) -> Result<ActionApprovalSummary, ActionApprovalError> {
    let action = match row.7.as_str() {
        "publish_post" => ActionKind::PublishPost,
        "reply_comment" => ActionKind::ReplyComment,
        _ => return Err(ActionApprovalError::Database),
    };
    Ok(ActionApprovalSummary {
        id: row.0,
        identity_id: row.1,
        target_id: row.2,
        actor_name: row.3,
        actor_external_id: row.4,
        platform: row.5,
        target_url: row.6,
        action,
        payload_version: row.8,
        payload_json: row.9,
        payload_hash: row.10,
        state: row.11,
        created_at: row.12,
        expires_at: row.13,
        decided_at: row.14,
        consumed_at: row.15,
    })
}

#[cfg(test)]
mod tests {
    use super::{
        ActionApprovalDecision, ActionApprovalError, ActionKind, claim_action_approval,
        create_action_approval, decide_action_approval, validate_payload,
    };
    use crate::{
        database::Database,
        facebook_targets::confirm_facebook_page_url,
        profiles::create_profile,
        social_accounts::{SocialAccountHealth, create_social_account, set_social_account_health},
        social_identity_targets::{
            IdentityTargetPermissionState, SocialIdentityKind, SocialTargetKind,
            create_identity_target, create_social_identity, set_identity_target_permission,
        },
        workspace::create_workspace,
    };
    use serde_json::{Value, json};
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
                "social-agent-studio-approvals-{}-{nonce}-{sequence}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("create isolated approval test directory");
            Self(path)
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

    struct Fixture {
        database: Database,
        identity_id: String,
        target_id: String,
        mapping_id: String,
        account_id: String,
    }

    async fn fixture(temp: &TempDirectory) -> Fixture {
        let database = Database::open(temp.database_path())
            .await
            .expect("open isolated approval database");
        create_workspace(&database, "Approval workspace", "UTC", "en")
            .await
            .expect("create workspace");
        let profile = create_profile(&database, "Approval profile")
            .await
            .expect("create profile");
        let account = create_social_account(&database, &profile.id, "facebook", "@studio")
            .await
            .expect("create social account");
        set_social_account_health(&database, &account.id, SocialAccountHealth::Verified)
            .await
            .expect("verify account for local readiness fixture");
        let identity = create_social_identity(
            &database,
            &account.id,
            SocialIdentityKind::Page,
            "page-001",
            "Studio Page",
        )
        .await
        .expect("create social identity");
        let target = create_identity_target(
            &database,
            &identity.id,
            SocialTargetKind::Page,
            "https://facebook.com/studio",
            Some("page-001"),
        )
        .await
        .expect("create target");
        let confirmed = set_identity_target_permission(
            &database,
            &target.id,
            IdentityTargetPermissionState::UserConfirmed,
        )
        .await
        .expect("confirm identity-target link");
        confirm_facebook_page_url(&database, &confirmed.id, true)
            .await
            .expect("confirm the Facebook Page URL to its ID");
        Fixture {
            database,
            identity_id: identity.id,
            target_id: target.target_id,
            mapping_id: confirmed.id,
            account_id: account.id,
        }
    }

    fn publish_payload() -> Value {
        json!({"text": "Approved announcement"})
    }

    async fn request(fixture: &Fixture, payload: &Value) -> String {
        create_action_approval(
            &fixture.database,
            &fixture.identity_id,
            &fixture.target_id,
            ActionKind::PublishPost,
            payload,
            900,
        )
        .await
        .expect("create action approval")
        .id
    }

    async fn approve(fixture: &Fixture, id: &str) {
        decide_action_approval(&fixture.database, id, ActionApprovalDecision::Approved)
            .await
            .expect("approve exact action request");
    }

    async fn expired_approval(fixture: &Fixture, payload: &Value) -> String {
        let workspace_id: String = sqlx::query_scalar(
            "SELECT json_extract(value_json, '$') FROM app_metadata \
             WHERE key = 'selected_workspace_id'",
        )
        .fetch_one(fixture.database.pool())
        .await
        .expect("read selected workspace");
        let payload_json = validate_payload(ActionKind::PublishPost, payload)
            .expect("validate expired approval payload");
        let payload_hash = super::payload_hash(
            &workspace_id,
            &fixture.identity_id,
            &fixture.target_id,
            ActionKind::PublishPost,
            1,
            &payload_json,
        )
        .expect("hash expired approval payload");
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO action_approvals \
                 (id, workspace_id, identity_target_id, identity_id, target_id, action, \
                  payload_version, payload_json, payload_hash, state, expires_at, created_at, decided_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, 'publish_post', 1, ?6, ?7, 'approved', \
                     '2000-01-01T00:00:00.000Z', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        )
        .bind(&id)
        .bind(workspace_id)
        .bind(&fixture.mapping_id)
        .bind(&fixture.identity_id)
        .bind(&fixture.target_id)
        .bind(payload_json)
        .bind(payload_hash)
        .execute(fixture.database.pool())
        .await
        .expect("insert expired approval fixture");
        id
    }

    #[test]
    fn payload_validation_is_typed_bounded_and_canonical() {
        let first: Value = serde_json::from_str(
            r#"{"text":"A post","media_asset_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}"#,
        )
        .unwrap();
        let second: Value = serde_json::from_str(
            r#"{"media_asset_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","text":"A post"}"#,
        )
        .unwrap();
        assert_eq!(
            validate_payload(ActionKind::PublishPost, &first).unwrap(),
            validate_payload(ActionKind::PublishPost, &second).unwrap()
        );
        assert!(validate_payload(ActionKind::PublishPost, &json!({"text": "  "})).is_err());
        assert!(
            validate_payload(
                ActionKind::PublishPost,
                &json!({"text": "ok", "token": "x"})
            )
            .is_err()
        );
        assert!(
            validate_payload(
                ActionKind::PublishPost,
                &json!({"text": "ok", "unexpected": true})
            )
            .is_err()
        );
        assert!(validate_payload(ActionKind::ReplyComment, &json!({"text": "reply"})).is_err());
        assert!(
            validate_payload(
                ActionKind::ReplyComment,
                &json!({"text": "reply", "parent_comment_id": "comment-17"})
            )
            .is_ok()
        );
    }

    #[test]
    fn mismatched_facebook_page_id_cannot_create_action_approval() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let fixture = fixture(&temp).await;
            sqlx::query("DROP TRIGGER IF EXISTS social_targets_facebook_page_update")
                .execute(fixture.database.pool())
                .await
                .expect("simulate a pre-guard legacy Page row");
            sqlx::query("UPDATE social_targets SET external_id = 'page-999' WHERE id = ?1")
                .bind(&fixture.target_id)
                .execute(fixture.database.pool())
                .await
                .expect("create mismatched legacy Page row");

            let result = create_action_approval(
                &fixture.database,
                &fixture.identity_id,
                &fixture.target_id,
                ActionKind::PublishPost,
                &publish_payload(),
                900,
            )
            .await;

            assert!(matches!(result, Err(ActionApprovalError::ActionNotReady)));
        });
    }

    #[test]
    fn facebook_page_approval_requires_manual_url_attestation() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let fixture = fixture(&temp).await;
            sqlx::query(
                "DELETE FROM facebook_page_url_confirmations WHERE identity_target_id = ?1",
            )
            .bind(&fixture.mapping_id)
            .execute(fixture.database.pool())
            .await
            .unwrap();

            let result = create_action_approval(
                &fixture.database,
                &fixture.identity_id,
                &fixture.target_id,
                ActionKind::PublishPost,
                &publish_payload(),
                900,
            )
            .await;

            assert!(matches!(result, Err(ActionApprovalError::ActionNotReady)));
        });
    }

    #[test]
    fn facebook_page_url_change_requires_a_fresh_manual_attestation_for_approval() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let fixture = fixture(&temp).await;
            sqlx::query(
                "UPDATE social_targets SET canonical_url = 'https://facebook.com/studio-updated' \
                 WHERE id = ?1",
            )
            .bind(&fixture.target_id)
            .execute(fixture.database.pool())
            .await
            .unwrap();

            let result = create_action_approval(
                &fixture.database,
                &fixture.identity_id,
                &fixture.target_id,
                ActionKind::PublishPost,
                &publish_payload(),
                900,
            )
            .await;

            assert!(matches!(result, Err(ActionApprovalError::ActionNotReady)));
        });
    }

    #[test]
    fn legacy_off_host_facebook_group_cannot_receive_action_approval() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let fixture = fixture(&temp).await;
            let identity = create_social_identity(
                &fixture.database,
                &fixture.account_id,
                SocialIdentityKind::Personal,
                "person-legacy",
                "Studio Profile",
            )
            .await
            .unwrap();
            let target = create_identity_target(
                &fixture.database,
                &identity.id,
                SocialTargetKind::Group,
                "https://www.facebook.com/groups/group-legacy",
                Some("group-legacy"),
            )
            .await
            .unwrap();
            set_identity_target_permission(
                &fixture.database,
                &target.id,
                IdentityTargetPermissionState::UserConfirmed,
            )
            .await
            .unwrap();
            sqlx::query("DROP TRIGGER social_targets_facebook_url_update")
                .execute(fixture.database.pool())
                .await
                .unwrap();
            sqlx::query(
                "UPDATE social_targets SET canonical_url = 'https://example.test/groups/group-legacy' \
                 WHERE id = ?1",
            )
            .bind(&target.target_id)
            .execute(fixture.database.pool())
            .await
            .unwrap();

            let result = create_action_approval(
                &fixture.database,
                &identity.id,
                &target.target_id,
                ActionKind::PublishPost,
                &publish_payload(),
                900,
            )
            .await;

            assert!(matches!(result, Err(ActionApprovalError::ActionNotReady)));
        });
    }

    #[test]
    fn capability_and_tauri_surface_expose_no_action_executor_or_claim_command() {
        let capability: Value = serde_json::from_str(include_str!("../capabilities/default.json"))
            .expect("parse default capabilities");
        let permissions = capability["permissions"]
            .as_array()
            .expect("capability permission array");
        for permission in [
            "allow-create-action-approval",
            "allow-list-action-approvals",
            "allow-approve-action-approval",
            "allow-reject-action-approval",
        ] {
            assert!(permissions.iter().any(|item| item == permission));
        }
        for permission in permissions {
            let permission = permission.as_str().expect("permission string");
            assert!(!permission.contains("claim-action-approval"));
            assert!(!permission.contains("publish-post"));
            assert!(!permission.contains("reply-comment"));
            assert!(!permission.contains("send-message"));
        }
        let source = include_str!("lib.rs");
        let handlers = source
            .split("tauri::generate_handler![")
            .nth(1)
            .expect("Tauri command handler")
            .split("])")
            .next()
            .expect("command list body");
        for command in [
            "create_action_approval",
            "list_action_approvals",
            "approve_action_approval",
            "reject_action_approval",
        ] {
            assert!(handlers.contains(command));
        }
        for command in [
            "claim_action_approval",
            "publish_post",
            "reply_comment",
            "send_message",
        ] {
            assert!(!handlers.contains(command));
        }
    }

    #[test]
    fn decisions_are_persisted_and_terminal_requests_cannot_change() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let fixture = fixture(&temp).await;
            let workspace_id: String = sqlx::query_scalar(
                "SELECT json_extract(value_json, '$') FROM app_metadata \
                 WHERE key = 'selected_workspace_id'",
            )
            .fetch_one(fixture.database.pool())
            .await
            .expect("read selected workspace");
            let rejected_id = request(&fixture, &publish_payload()).await;
            let listed = super::list_action_approvals(&fixture.database, &workspace_id)
                .await
                .expect("list pending approval");
            assert_eq!(listed.len(), 1);
            assert_eq!(listed[0].state, "pending");
            assert_eq!(listed[0].actor_name, "Studio Page");
            assert_eq!(listed[0].target_url, "https://facebook.com/studio");

            let rejected = super::decide_action_approval(
                &fixture.database,
                &rejected_id,
                ActionApprovalDecision::Rejected,
            )
            .await
            .expect("reject request");
            assert_eq!(rejected.state, "rejected");
            assert!(matches!(
                super::decide_action_approval(
                    &fixture.database,
                    &rejected_id,
                    ActionApprovalDecision::Approved,
                )
                .await,
                Err(ActionApprovalError::InvalidTransition)
            ));
            let persisted = super::list_action_approvals(&fixture.database, &workspace_id)
                .await
                .expect("read persisted decision");
            assert_eq!(persisted[0].state, "rejected");

            crate::workspace::create_workspace(&fixture.database, "Second workspace", "UTC", "en")
                .await
                .expect("select a second workspace");
            assert!(matches!(
                super::list_action_approvals(&fixture.database, &workspace_id).await,
                Err(ActionApprovalError::WorkspaceChanged)
            ));
        });
    }

    #[test]
    fn approval_schema_rejects_scope_mutation_and_illegal_transitions() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let fixture = fixture(&temp).await;
            let id = request(&fixture, &publish_payload()).await;
            let payload_update = sqlx::query(
                "UPDATE action_approvals SET payload_json = '{\"text\":\"changed\"}' WHERE id = ?1",
            )
            .bind(&id)
            .execute(fixture.database.pool())
            .await;
            assert!(payload_update.is_err());

            let illegal_transition = sqlx::query(
                "UPDATE action_approvals SET state = 'consumed', \
                     decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                     consumed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
            )
            .bind(&id)
            .execute(fixture.database.pool())
            .await;
            assert!(illegal_transition.is_err());
        });
    }

    #[test]
    fn approval_schema_rejects_unknown_actions_versions_and_non_object_payloads() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let fixture = fixture(&temp).await;
            let id = request(&fixture, &publish_payload()).await;
            for (new_id, action, version, payload) in [
                (
                    uuid::Uuid::new_v4().to_string(),
                    "delete_account",
                    1,
                    "{\"text\":\"ok\"}",
                ),
                (
                    uuid::Uuid::new_v4().to_string(),
                    "publish_post",
                    2,
                    "{\"text\":\"ok\"}",
                ),
                (
                    uuid::Uuid::new_v4().to_string(),
                    "publish_post",
                    1,
                    "[\"not an object\"]",
                ),
            ] {
                let result = sqlx::query(
                    "INSERT INTO action_approvals \
                         (id, workspace_id, identity_target_id, identity_id, target_id, action, \
                          payload_version, payload_json, payload_hash, state, expires_at, created_at) \
                     SELECT ?2, workspace_id, identity_target_id, identity_id, target_id, ?3, \
                            ?4, ?5, payload_hash, state, expires_at, created_at \
                     FROM action_approvals WHERE id = ?1",
                )
                .bind(&id)
                .bind(new_id)
                .bind(action)
                .bind(version)
                .bind(payload)
                .execute(fixture.database.pool())
                .await;
                assert!(
                    result.is_err(),
                    "schema accepted action={action}, version={version}, payload={payload}"
                );
            }
        });
    }

    #[test]
    fn deleting_an_identity_target_link_cascades_its_approval_records() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let fixture = fixture(&temp).await;
            let id = request(&fixture, &publish_payload()).await;
            sqlx::query("DELETE FROM identity_targets WHERE id = ?1")
                .bind(&fixture.mapping_id)
                .execute(fixture.database.pool())
                .await
                .expect("delete identity-target relationship");
            let remaining: i64 =
                sqlx::query_scalar("SELECT count(*) FROM action_approvals WHERE id = ?1")
                    .bind(id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("query cascade result");
            assert_eq!(remaining, 0);
        });
    }

    #[test]
    fn approval_claim_requires_exact_scope_payload_readiness_and_expiry() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let fixture = fixture(&temp).await;
            let payload = publish_payload();
            let id = request(&fixture, &payload).await;
            approve(&fixture, &id).await;

            let wrong_identity = uuid::Uuid::new_v4().to_string();
            assert!(
                claim_action_approval(
                    &fixture.database,
                    &id,
                    &wrong_identity,
                    &fixture.target_id,
                    ActionKind::PublishPost,
                    1,
                    &payload,
                )
                .await
                .is_err()
            );
            assert!(
                claim_action_approval(
                    &fixture.database,
                    &id,
                    &fixture.identity_id,
                    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                    ActionKind::PublishPost,
                    1,
                    &payload,
                )
                .await
                .is_err()
            );
            assert!(
                claim_action_approval(
                    &fixture.database,
                    &id,
                    &fixture.identity_id,
                    &fixture.target_id,
                    ActionKind::ReplyComment,
                    1,
                    &payload,
                )
                .await
                .is_err()
            );
            assert!(
                claim_action_approval(
                    &fixture.database,
                    &id,
                    &fixture.identity_id,
                    &fixture.target_id,
                    ActionKind::PublishPost,
                    1,
                    &json!({"text": "Changed after approval"}),
                )
                .await
                .is_err()
            );

            let claimed = claim_action_approval(
                &fixture.database,
                &id,
                &fixture.identity_id,
                &fixture.target_id,
                ActionKind::PublishPost,
                1,
                &payload,
            )
            .await
            .expect("claim exact approved scope");
            assert_eq!(claimed.id, id);
            assert_eq!(claimed.payload, payload);
            assert!(
                claim_action_approval(
                    &fixture.database,
                    &id,
                    &fixture.identity_id,
                    &fixture.target_id,
                    ActionKind::PublishPost,
                    1,
                    &payload,
                )
                .await
                .is_err()
            );
        });
    }

    #[test]
    fn approval_claim_rejects_wrong_payload_version_and_changed_workspace() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let fixture = fixture(&temp).await;
            let payload = publish_payload();
            let id = request(&fixture, &payload).await;
            approve(&fixture, &id).await;

            assert!(matches!(
                claim_action_approval(
                    &fixture.database,
                    &id,
                    &fixture.identity_id,
                    &fixture.target_id,
                    ActionKind::PublishPost,
                    2,
                    &payload,
                )
                .await,
                Err(ActionApprovalError::ScopeMismatch)
            ));

            crate::workspace::create_workspace(&fixture.database, "Changed workspace", "UTC", "en")
                .await
                .expect("select a different workspace");
            assert!(matches!(
                claim_action_approval(
                    &fixture.database,
                    &id,
                    &fixture.identity_id,
                    &fixture.target_id,
                    ActionKind::PublishPost,
                    1,
                    &payload,
                )
                .await,
                Err(ActionApprovalError::ScopeMismatch)
            ));
        });
    }

    #[test]
    fn approval_decision_and_consumption_survive_database_reopen() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let fixture = fixture(&temp).await;
            let payload = publish_payload();
            let id = request(&fixture, &payload).await;
            approve(&fixture, &id).await;
            claim_action_approval(
                &fixture.database,
                &id,
                &fixture.identity_id,
                &fixture.target_id,
                ActionKind::PublishPost,
                1,
                &payload,
            )
            .await
            .expect("consume approved request");
            let rejected_id = request(&fixture, &json!({"text": "Rejected announcement"})).await;
            decide_action_approval(
                &fixture.database,
                &rejected_id,
                ActionApprovalDecision::Rejected,
            )
            .await
            .expect("reject second request before restart");

            fixture.database.pool().close().await;
            let reopened = Database::open(temp.database_path())
                .await
                .expect("reopen approval database after restart");
            let workspace_id: String = sqlx::query_scalar(
                "SELECT json_extract(value_json, '$') FROM app_metadata \
                 WHERE key = 'selected_workspace_id'",
            )
            .fetch_one(reopened.pool())
            .await
            .expect("read selected workspace after restart");
            let persisted = super::list_action_approvals(&reopened, &workspace_id)
                .await
                .expect("list persisted approval after restart");
            assert_eq!(persisted.len(), 2);
            let consumed = persisted
                .iter()
                .find(|approval| approval.id == id)
                .expect("find consumed approval after restart");
            assert_eq!(consumed.state, "consumed");
            assert!(consumed.decided_at.is_some());
            assert!(consumed.consumed_at.is_some());
            let rejected = persisted
                .iter()
                .find(|approval| approval.id == rejected_id)
                .expect("find rejected approval after restart");
            assert_eq!(rejected.state, "rejected");
            assert!(rejected.decided_at.is_some());
            assert!(rejected.consumed_at.is_none());
            assert!(matches!(
                claim_action_approval(
                    &reopened,
                    &id,
                    &fixture.identity_id,
                    &fixture.target_id,
                    ActionKind::PublishPost,
                    1,
                    &payload,
                )
                .await,
                Err(ActionApprovalError::AlreadyConsumed)
            ));
        });
    }

    #[test]
    fn expired_or_revoked_approval_cannot_be_claimed() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let fixture = fixture(&temp).await;
            let payload = publish_payload();
            let expired = expired_approval(&fixture, &payload).await;
            assert!(matches!(
                claim_action_approval(
                    &fixture.database,
                    &expired,
                    &fixture.identity_id,
                    &fixture.target_id,
                    ActionKind::PublishPost,
                    1,
                    &payload,
                )
                .await,
                Err(ActionApprovalError::Expired)
            ));

            let revoked = request(&fixture, &payload).await;
            approve(&fixture, &revoked).await;
            set_identity_target_permission(
                &fixture.database,
                &fixture.mapping_id,
                IdentityTargetPermissionState::NeedsConfirmation,
            )
            .await
            .expect("revoke identity-target confirmation");
            assert!(
                claim_action_approval(
                    &fixture.database,
                    &revoked,
                    &fixture.identity_id,
                    &fixture.target_id,
                    ActionKind::PublishPost,
                    1,
                    &payload,
                )
                .await
                .is_err()
            );

            set_identity_target_permission(
                &fixture.database,
                &fixture.mapping_id,
                IdentityTargetPermissionState::UserConfirmed,
            )
            .await
            .expect("restore fixture confirmation");
            let unverified = request(&fixture, &payload).await;
            approve(&fixture, &unverified).await;
            set_social_account_health(
                &fixture.database,
                &fixture.account_id,
                SocialAccountHealth::Expired,
            )
            .await
            .expect("expire social account readiness");
            assert!(
                claim_action_approval(
                    &fixture.database,
                    &unverified,
                    &fixture.identity_id,
                    &fixture.target_id,
                    ActionKind::PublishPost,
                    1,
                    &payload,
                )
                .await
                .is_err()
            );
        });
    }

    #[test]
    fn approval_is_consumed_once_across_database_pools() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let fixture = fixture(&temp).await;
            let second_database = Database::open(temp.database_path())
                .await
                .expect("open a second connection pool");
            let payload = publish_payload();
            let id = request(&fixture, &payload).await;
            approve(&fixture, &id).await;
            let first = claim_action_approval(
                &fixture.database,
                &id,
                &fixture.identity_id,
                &fixture.target_id,
                ActionKind::PublishPost,
                1,
                &payload,
            );
            let second = claim_action_approval(
                &second_database,
                &id,
                &fixture.identity_id,
                &fixture.target_id,
                ActionKind::PublishPost,
                1,
                &payload,
            );
            let (first, second) = tokio::join!(first, second);
            assert_ne!(first.is_ok(), second.is_ok());
        });
    }
}
