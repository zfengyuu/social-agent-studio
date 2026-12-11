use crate::database::Database;
use serde::{Deserialize, Serialize};
use sqlx::{Sqlite, Transaction};
use std::{error::Error, fmt};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ProfileLeaseError {
    InvalidProfileReference,
    NoWorkspaceSelected,
    NotFound,
    Archived,
    Busy,
    NotOwner,
    WorkerInputBlocked,
    Database,
}

impl fmt::Display for ProfileLeaseError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidProfileReference => "The requested profile reference is invalid.",
            Self::NoWorkspaceSelected => "Select a workspace before managing profile sessions.",
            Self::NotFound => "The requested profile is no longer available.",
            Self::Archived => "Archived profiles cannot be opened.",
            Self::Busy => "The profile is open in another app instance.",
            Self::NotOwner => "This app instance does not own the profile session.",
            Self::WorkerInputBlocked => "Worker input is paused or under manual control.",
            Self::Database => "Profile session data is unavailable.",
        })
    }
}

impl Error for ProfileLeaseError {}

impl From<sqlx::Error> for ProfileLeaseError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ControlMode {
    Worker,
    Paused,
    Manual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum BrowserSessionStatus {
    Closed,
    Launching,
    Running,
    Busy,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProfileLeaseStatus {
    pub browser_status: BrowserSessionStatus,
    pub owner_label: Option<String>,
    pub control_mode: Option<ControlMode>,
}

#[derive(Debug, Clone)]
pub(crate) struct ProfileLeaseManager {
    owner_id: String,
}

impl ProfileLeaseManager {
    pub(crate) fn new() -> Self {
        Self {
            owner_id: Uuid::new_v4().to_string(),
        }
    }

    pub(crate) fn owner_id(&self) -> &str {
        &self.owner_id
    }

    #[cfg(test)]
    fn with_owner_id(owner_id: &str) -> Self {
        Self {
            owner_id: owner_id.to_owned(),
        }
    }

    pub(crate) async fn claim_open(
        &self,
        database: &Database,
        profile_id: &str,
    ) -> Result<(), ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        // Make the first statement a write so competing deferred SQLite transactions serialize
        // before taking a read snapshot and cannot fail during a read-to-write lock upgrade.
        delete_expired_profile_lease(&mut transaction, &profile_id).await?;

        let workspace_id = selected_workspace_id(&mut transaction).await?;
        let status = profile_status(&mut transaction, &workspace_id, &profile_id).await?;
        if status == "archived" {
            return Err(ProfileLeaseError::Archived);
        }

        let claimed = sqlx::query_scalar::<_, String>(
            "INSERT INTO profile_leases \
             (profile_id, owner_id, control_mode, heartbeat_at, expires_at) \
             VALUES (?1, ?2, 'worker', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+20 seconds')) \
             ON CONFLICT(profile_id) DO UPDATE SET \
                 heartbeat_at = excluded.heartbeat_at, expires_at = excluded.expires_at \
             WHERE profile_leases.owner_id = excluded.owner_id \
             RETURNING owner_id",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .fetch_optional(&mut *transaction)
        .await?;
        if claimed.is_none() {
            return Err(ProfileLeaseError::Busy);
        }

        sqlx::query(
            "INSERT INTO browser_sessions \
             (profile_id, owner_id, state, opened_at, heartbeat_at) \
             VALUES (?1, ?2, 'launching', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
             ON CONFLICT(profile_id) DO UPDATE SET \
                 owner_id = excluded.owner_id, \
                 state = CASE WHEN browser_sessions.state = 'running' \
                     THEN 'running' ELSE 'launching' END, \
                 heartbeat_at = excluded.heartbeat_at",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .execute(&mut *transaction)
        .await?;
        record_current_session_state(&mut transaction, &profile_id).await?;
        transaction.commit().await?;
        Ok(())
    }

    pub(crate) async fn mark_running(
        &self,
        database: &Database,
        profile_id: &str,
    ) -> Result<(), ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        delete_expired_profile_lease(&mut transaction, &profile_id).await?;
        let workspace_id = selected_workspace_id(&mut transaction).await?;
        if profile_status(&mut transaction, &workspace_id, &profile_id).await? == "archived" {
            return Err(ProfileLeaseError::Archived);
        }
        let updated = sqlx::query(
            "UPDATE browser_sessions SET state = 'running', \
                 heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE profile_id = ?1 AND owner_id = ?2 \
                 AND EXISTS (SELECT 1 FROM profile_leases \
                     WHERE profile_id = ?1 AND owner_id = ?2 \
                         AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .execute(&mut *transaction)
        .await?;
        if updated.rows_affected() == 0 {
            return Err(lease_owner_error(&mut transaction, &profile_id, &self.owner_id).await?);
        }
        touch_lease(&mut transaction, &profile_id, &self.owner_id).await?;
        record_current_session_state(&mut transaction, &profile_id).await?;
        transaction.commit().await?;
        Ok(())
    }

    pub(crate) async fn status(
        &self,
        database: &Database,
        profile_id: &str,
    ) -> Result<ProfileLeaseStatus, ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        delete_expired_profile_lease(&mut transaction, &profile_id).await?;
        let workspace_id = selected_workspace_id(&mut transaction).await?;
        ensure_profile_exists(&mut transaction, &workspace_id, &profile_id).await?;

        let row = sqlx::query_as::<_, (String, String, Option<String>)>(
            "SELECT profile_leases.owner_id, profile_leases.control_mode, browser_sessions.state \
             FROM profile_leases LEFT JOIN browser_sessions \
                 ON browser_sessions.profile_id = profile_leases.profile_id \
             WHERE profile_leases.profile_id = ?1",
        )
        .bind(&profile_id)
        .fetch_optional(&mut *transaction)
        .await?;
        let result = match row {
            None => ProfileLeaseStatus {
                browser_status: BrowserSessionStatus::Closed,
                owner_label: None,
                control_mode: None,
            },
            Some((_, _, None)) => {
                sqlx::query("DELETE FROM profile_leases WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .execute(&mut *transaction)
                    .await?;
                ProfileLeaseStatus {
                    browser_status: BrowserSessionStatus::Closed,
                    owner_label: None,
                    control_mode: None,
                }
            }
            Some((owner_id, control_mode, Some(state))) => {
                let control_mode = parse_control_mode(&control_mode)?;
                let owned_here = owner_id == self.owner_id;
                ProfileLeaseStatus {
                    browser_status: if !owned_here {
                        BrowserSessionStatus::Busy
                    } else {
                        match state.as_str() {
                            "launching" => BrowserSessionStatus::Launching,
                            "running" => BrowserSessionStatus::Running,
                            _ => return Err(ProfileLeaseError::Database),
                        }
                    },
                    owner_label: Some(if owned_here {
                        "This app".to_owned()
                    } else {
                        "Another app instance".to_owned()
                    }),
                    control_mode: Some(control_mode),
                }
            }
        };
        transaction.commit().await?;
        Ok(result)
    }

    pub(crate) async fn set_control_mode(
        &self,
        database: &Database,
        profile_id: &str,
        mode: ControlMode,
    ) -> Result<(), ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        delete_expired_profile_lease(&mut transaction, &profile_id).await?;
        let workspace_id = selected_workspace_id(&mut transaction).await?;
        if profile_status(&mut transaction, &workspace_id, &profile_id).await? == "archived"
            && mode == ControlMode::Worker
        {
            return Err(ProfileLeaseError::Archived);
        }
        let updated = sqlx::query(
            "UPDATE profile_leases SET control_mode = ?1, \
                 heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+20 seconds') \
             WHERE profile_id = ?2 AND owner_id = ?3 \
                 AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        )
        .bind(control_mode_name(mode))
        .bind(&profile_id)
        .bind(&self.owner_id)
        .execute(&mut *transaction)
        .await?;
        if updated.rows_affected() == 0 {
            return Err(lease_owner_error(&mut transaction, &profile_id, &self.owner_id).await?);
        }
        transaction.commit().await?;
        Ok(())
    }

    /// The automation worker introduced in P02 must call this before every input operation.
    #[allow(dead_code)]
    pub(crate) async fn assert_worker_input_allowed(
        &self,
        database: &Database,
        profile_id: &str,
    ) -> Result<(), ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        let workspace_id = selected_workspace_id(&mut transaction).await?;
        ensure_profile_exists(&mut transaction, &workspace_id, &profile_id).await?;
        let allowed = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM profile_leases \
             JOIN profiles ON profiles.id = profile_leases.profile_id \
             WHERE profile_leases.profile_id = ?1 AND profiles.workspace_id = ?2 \
                 AND profile_leases.owner_id = ?3 \
                 AND profiles.status = 'active' \
                 AND profile_leases.control_mode = 'worker' \
                 AND profile_leases.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        )
        .bind(&profile_id)
        .bind(&workspace_id)
        .bind(&self.owner_id)
        .fetch_one(&mut *transaction)
        .await?;
        transaction.commit().await?;
        if allowed {
            Ok(())
        } else {
            Err(ProfileLeaseError::WorkerInputBlocked)
        }
    }

    pub(crate) async fn stop(
        &self,
        database: &Database,
        profile_id: &str,
    ) -> Result<(), ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        delete_expired_profile_lease(&mut transaction, &profile_id).await?;
        let workspace_id = selected_workspace_id(&mut transaction).await?;
        ensure_profile_exists(&mut transaction, &workspace_id, &profile_id).await?;
        let owns_lease: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM profile_leases \
             WHERE profile_id = ?1 AND owner_id = ?2 \
                 AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .fetch_one(&mut *transaction)
        .await?;
        if owns_lease {
            insert_session_event(&mut transaction, &profile_id, &self.owner_id, "closed").await?;
        }
        let deleted =
            sqlx::query("DELETE FROM profile_leases WHERE profile_id = ?1 AND owner_id = ?2")
                .bind(&profile_id)
                .bind(&self.owner_id)
                .execute(&mut *transaction)
                .await?;
        if deleted.rows_affected() == 0 {
            let owner_exists = sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS(SELECT 1 FROM profile_leases WHERE profile_id = ?1 \
                 AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind(&profile_id)
            .fetch_one(&mut *transaction)
            .await?;
            if owner_exists {
                return Err(ProfileLeaseError::Busy);
            }
        } else {
            sqlx::query("DELETE FROM browser_sessions WHERE profile_id = ?1 AND owner_id = ?2")
                .bind(&profile_id)
                .bind(&self.owner_id)
                .execute(&mut *transaction)
                .await?;
        }
        transaction.commit().await?;
        Ok(())
    }

    pub(crate) async fn reconcile_expired(
        &self,
        database: &Database,
    ) -> Result<(), ProfileLeaseError> {
        let mut transaction = database.pool().begin().await?;
        sqlx::query(
            "INSERT INTO profile_session_history \
                 (profile_id, session_opened_at, observed_state, observed_at) \
             SELECT browser_sessions.profile_id, browser_sessions.opened_at, 'expired', \
                    strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             FROM browser_sessions JOIN profile_leases \
                 ON profile_leases.profile_id = browser_sessions.profile_id \
                    AND profile_leases.owner_id = browser_sessions.owner_id \
             WHERE profile_leases.expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
                 AND NOT EXISTS (SELECT 1 FROM profile_session_history AS history \
                     WHERE history.profile_id = browser_sessions.profile_id \
                         AND history.session_opened_at = browser_sessions.opened_at \
                         AND history.observed_state = 'expired')",
        )
        .execute(&mut *transaction)
        .await?;
        sqlx::query(
            "DELETE FROM profile_leases WHERE expires_at <= \
             strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        )
        .execute(&mut *transaction)
        .await?;
        sqlx::query(
            "DELETE FROM browser_sessions WHERE NOT EXISTS ( \
                 SELECT 1 FROM profile_leases \
                 WHERE profile_leases.profile_id = browser_sessions.profile_id \
                     AND profile_leases.owner_id = browser_sessions.owner_id)",
        )
        .execute(&mut *transaction)
        .await?;
        transaction.commit().await?;
        Ok(())
    }

    pub(crate) async fn heartbeat(
        &self,
        database: &Database,
    ) -> Result<Vec<String>, ProfileLeaseError> {
        let mut transaction = database.pool().begin().await?;
        sqlx::query(
            "INSERT INTO profile_session_history \
                 (profile_id, session_opened_at, observed_state, observed_at) \
             SELECT browser_sessions.profile_id, browser_sessions.opened_at, 'expired', \
                    strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             FROM browser_sessions JOIN profile_leases \
                 ON profile_leases.profile_id = browser_sessions.profile_id \
                    AND profile_leases.owner_id = browser_sessions.owner_id \
             WHERE profile_leases.owner_id = ?1 \
                 AND profile_leases.expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
                 AND NOT EXISTS (SELECT 1 FROM profile_session_history AS history \
                     WHERE history.profile_id = browser_sessions.profile_id \
                         AND history.session_opened_at = browser_sessions.opened_at \
                         AND history.observed_state = 'expired')",
        )
        .bind(&self.owner_id)
        .execute(&mut *transaction)
        .await?;
        let expired = sqlx::query_scalar::<_, String>(
            "DELETE FROM profile_leases WHERE owner_id = ?1 \
                 AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             RETURNING profile_id",
        )
        .bind(&self.owner_id)
        .fetch_all(&mut *transaction)
        .await?;
        for profile_id in &expired {
            sqlx::query("DELETE FROM browser_sessions WHERE profile_id = ?1 AND owner_id = ?2")
                .bind(profile_id)
                .bind(&self.owner_id)
                .execute(&mut *transaction)
                .await?;
        }
        sqlx::query(
            "UPDATE profile_leases SET heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+20 seconds') \
             WHERE owner_id = ?1 \
                 AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        )
        .bind(&self.owner_id)
        .execute(&mut *transaction)
        .await?;
        sqlx::query(
            "UPDATE browser_sessions SET heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE owner_id = ?1 AND EXISTS (SELECT 1 FROM profile_leases \
                 WHERE profile_leases.profile_id = browser_sessions.profile_id \
                     AND profile_leases.owner_id = ?1)",
        )
        .bind(&self.owner_id)
        .execute(&mut *transaction)
        .await?;
        transaction.commit().await?;
        Ok(expired)
    }
}

fn validate_profile_id(value: &str) -> Result<String, ProfileLeaseError> {
    let parsed = Uuid::parse_str(value).map_err(|_| ProfileLeaseError::InvalidProfileReference)?;
    if parsed.hyphenated().to_string() != value {
        return Err(ProfileLeaseError::InvalidProfileReference);
    }
    Ok(value.to_owned())
}

async fn delete_expired_profile_lease(
    transaction: &mut Transaction<'_, Sqlite>,
    profile_id: &str,
) -> Result<(), ProfileLeaseError> {
    sqlx::query(
        "INSERT INTO profile_session_history \
             (profile_id, session_opened_at, observed_state, observed_at) \
         SELECT browser_sessions.profile_id, browser_sessions.opened_at, 'expired', \
                strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         FROM browser_sessions JOIN profile_leases \
             ON profile_leases.profile_id = browser_sessions.profile_id \
                AND profile_leases.owner_id = browser_sessions.owner_id \
         WHERE browser_sessions.profile_id = ?1 \
             AND profile_leases.expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             AND EXISTS (SELECT 1 FROM profiles \
                 JOIN app_metadata ON app_metadata.key = 'selected_workspace_id' \
                 JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
                 WHERE profiles.id = ?1 AND profiles.workspace_id = workspaces.id) \
             AND NOT EXISTS (SELECT 1 FROM profile_session_history AS history \
                 WHERE history.profile_id = browser_sessions.profile_id \
                     AND history.session_opened_at = browser_sessions.opened_at \
                     AND history.observed_state = 'expired')",
    )
    .bind(profile_id)
    .execute(&mut **transaction)
    .await?;
    sqlx::query(
        "DELETE FROM browser_sessions WHERE profile_id = ?1 \
         AND EXISTS (SELECT 1 FROM profile_leases \
             WHERE profile_leases.profile_id = browser_sessions.profile_id \
                 AND profile_leases.owner_id = browser_sessions.owner_id \
                 AND profile_leases.expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         AND EXISTS (SELECT 1 FROM profiles \
             JOIN app_metadata ON app_metadata.key = 'selected_workspace_id' \
             JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
             WHERE profiles.id = ?1 AND profiles.workspace_id = workspaces.id)",
    )
    .bind(profile_id)
    .execute(&mut **transaction)
    .await?;
    sqlx::query(
        "DELETE FROM profile_leases WHERE profile_id = ?1 \
         AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         AND EXISTS (SELECT 1 FROM profiles \
             JOIN app_metadata ON app_metadata.key = 'selected_workspace_id' \
             JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
             WHERE profiles.id = ?1 AND profiles.workspace_id = workspaces.id)",
    )
    .bind(profile_id)
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

async fn record_current_session_state(
    transaction: &mut Transaction<'_, Sqlite>,
    profile_id: &str,
) -> Result<(), ProfileLeaseError> {
    let session = sqlx::query_as::<_, (String, String)>(
        "SELECT opened_at, state FROM browser_sessions WHERE profile_id = ?1",
    )
    .bind(profile_id)
    .fetch_optional(&mut **transaction)
    .await?;
    if let Some((opened_at, state)) = session {
        sqlx::query(
            "INSERT INTO profile_session_history \
                 (profile_id, session_opened_at, observed_state, observed_at) \
             SELECT ?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE NOT EXISTS (SELECT 1 FROM profile_session_history \
                 WHERE profile_id = ?1 AND session_opened_at = ?2 AND observed_state = ?3)",
        )
        .bind(profile_id)
        .bind(opened_at)
        .bind(state)
        .execute(&mut **transaction)
        .await?;
    }
    Ok(())
}

async fn insert_session_event(
    transaction: &mut Transaction<'_, Sqlite>,
    profile_id: &str,
    owner_id: &str,
    state: &str,
) -> Result<(), ProfileLeaseError> {
    sqlx::query(
        "INSERT INTO profile_session_history \
             (profile_id, session_opened_at, observed_state, observed_at) \
         SELECT profile_id, opened_at, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         FROM browser_sessions WHERE profile_id = ?1 AND owner_id = ?3 \
             AND NOT EXISTS (SELECT 1 FROM profile_session_history \
                 WHERE profile_id = ?1 AND session_opened_at = browser_sessions.opened_at \
                     AND observed_state = ?2)",
    )
    .bind(profile_id)
    .bind(state)
    .bind(owner_id)
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

async fn selected_workspace_id(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<String, ProfileLeaseError> {
    sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ProfileLeaseError::NoWorkspaceSelected)
}

async fn profile_status(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    profile_id: &str,
) -> Result<String, ProfileLeaseError> {
    sqlx::query_scalar::<_, String>(
        "SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(profile_id)
    .bind(workspace_id)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ProfileLeaseError::NotFound)
}

async fn ensure_profile_exists(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    profile_id: &str,
) -> Result<(), ProfileLeaseError> {
    profile_status(transaction, workspace_id, profile_id).await?;
    Ok(())
}

async fn lease_owner_error(
    transaction: &mut Transaction<'_, Sqlite>,
    profile_id: &str,
    expected_owner_id: &str,
) -> Result<ProfileLeaseError, ProfileLeaseError> {
    let current_owner = sqlx::query_scalar::<_, String>(
        "SELECT owner_id FROM profile_leases WHERE profile_id = ?1 \
         AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    )
    .bind(profile_id)
    .fetch_optional(&mut **transaction)
    .await?;
    Ok(
        if current_owner.is_some_and(|owner_id| owner_id != expected_owner_id) {
            ProfileLeaseError::Busy
        } else {
            ProfileLeaseError::NotOwner
        },
    )
}

async fn touch_lease(
    transaction: &mut Transaction<'_, Sqlite>,
    profile_id: &str,
    owner_id: &str,
) -> Result<(), ProfileLeaseError> {
    sqlx::query(
        "UPDATE profile_leases SET heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
             expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+20 seconds') \
         WHERE profile_id = ?1 AND owner_id = ?2",
    )
    .bind(profile_id)
    .bind(owner_id)
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

fn parse_control_mode(value: &str) -> Result<ControlMode, ProfileLeaseError> {
    match value {
        "worker" => Ok(ControlMode::Worker),
        "paused" => Ok(ControlMode::Paused),
        "manual" => Ok(ControlMode::Manual),
        _ => Err(ProfileLeaseError::Database),
    }
}

fn control_mode_name(mode: ControlMode) -> &'static str {
    match mode {
        ControlMode::Worker => "worker",
        ControlMode::Paused => "paused",
        ControlMode::Manual => "manual",
    }
}

#[cfg(test)]
mod tests {
    use super::{BrowserSessionStatus, ControlMode, ProfileLeaseError, ProfileLeaseManager};
    use crate::{
        database::Database,
        profiles::{archive_profile, create_profile},
        workspace::{create_workspace, select_workspace},
    };
    use std::{
        fs,
        path::PathBuf,
        sync::Barrier,
        sync::atomic::{AtomicU64, Ordering},
        thread,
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
                    "social-agent-studio-leases-{}-{nonce}-{sequence}",
                    std::process::id()
                ));
                match fs::create_dir(&path) {
                    Ok(()) => return Self(path),
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(error) => panic!("create isolated lease test directory: {error}"),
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

    async fn fixture(temp: &TempDirectory) -> (Database, String, String) {
        let database = Database::open(temp.database_path())
            .await
            .expect("open lease test database");
        let workspace = create_workspace(&database, "Lease test", "UTC", "en")
            .await
            .expect("create workspace");
        let profile = create_profile(&database, "Lease profile")
            .await
            .expect("create profile");
        (database, workspace.id, profile.id)
    }

    #[test]
    fn only_one_app_instance_can_open_a_profile_and_status_names_the_owner_safely() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, profile_id) = fixture(&temp).await;
            let owner = ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            let other = ProfileLeaseManager::with_owner_id("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");

            owner.claim_open(&database, &profile_id).await.unwrap();
            owner.mark_running(&database, &profile_id).await.unwrap();
            assert_eq!(
                other.claim_open(&database, &profile_id).await,
                Err(ProfileLeaseError::Busy)
            );
            let status = other.status(&database, &profile_id).await.unwrap();
            assert_eq!(status.browser_status, BrowserSessionStatus::Busy);
            assert_eq!(status.owner_label.as_deref(), Some("Another app instance"));
            assert_eq!(status.control_mode, Some(ControlMode::Worker));
            let serialized = serde_json::to_value(status).expect("serialize safe status");
            assert!(!serialized.to_string().contains("bbbbbbbb"));
            assert!(!serialized.to_string().contains("owner_id"));
        });
    }

    #[test]
    fn session_history_records_observed_lifecycle_and_expiry_without_owner_data() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, profile_id) = fixture(&temp).await;
            let manager =
                ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            manager.claim_open(&database, &profile_id).await.unwrap();
            manager.mark_running(&database, &profile_id).await.unwrap();
            manager.stop(&database, &profile_id).await.unwrap();

            manager.claim_open(&database, &profile_id).await.unwrap();
            manager.mark_running(&database, &profile_id).await.unwrap();
            sqlx::query(
                "UPDATE profile_leases SET expires_at = '2000-01-01T00:00:00.000Z' \
                 WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .execute(database.pool())
            .await
            .unwrap();
            manager.heartbeat(&database).await.unwrap();

            let history: Vec<(String, String)> = sqlx::query_as(
                "SELECT observed_state, session_opened_at FROM profile_session_history \
                 WHERE profile_id = ?1 ORDER BY id",
            )
            .bind(&profile_id)
            .fetch_all(database.pool())
            .await
            .unwrap();
            assert_eq!(
                history
                    .iter()
                    .map(|event| event.0.as_str())
                    .collect::<Vec<_>>(),
                vec![
                    "launching",
                    "running",
                    "closed",
                    "launching",
                    "running",
                    "expired"
                ]
            );
            assert_ne!(history[0].1, history[3].1);
            let history_columns: Vec<String> =
                sqlx::query_scalar("SELECT name FROM pragma_table_info('profile_session_history')")
                    .fetch_all(database.pool())
                    .await
                    .unwrap();
            assert!(!history_columns.iter().any(|column| column == "owner_id"));
        });
    }

    #[test]
    fn concurrent_open_claims_from_separate_database_pools_have_one_winner() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database_a, _, profile_id) = fixture(&temp).await;
            let database_b = Database::open(temp.database_path())
                .await
                .expect("open second app-instance connection");
            let owner_a =
                ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            let owner_b =
                ProfileLeaseManager::with_owner_id("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
            let barrier = Barrier::new(3);

            let (result_a, result_b) = thread::scope(|scope| {
                let first = scope.spawn(|| {
                    barrier.wait();
                    tauri::async_runtime::block_on(owner_a.claim_open(&database_a, &profile_id))
                });
                let second = scope.spawn(|| {
                    barrier.wait();
                    tauri::async_runtime::block_on(owner_b.claim_open(&database_b, &profile_id))
                });
                barrier.wait();
                (
                    first.join().expect("first lease contender did not panic"),
                    second.join().expect("second lease contender did not panic"),
                )
            });

            assert_ne!(result_a.is_ok(), result_b.is_ok());
            assert!(
                result_a == Err(ProfileLeaseError::Busy)
                    || result_b == Err(ProfileLeaseError::Busy),
                "the losing concurrent open must receive a safe busy result; got {result_a:?} and {result_b:?}"
            );
        });
    }

    #[test]
    fn pause_and_manual_takeover_block_worker_input_until_owner_resumes() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, profile_id) = fixture(&temp).await;
            let owner = ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            owner.claim_open(&database, &profile_id).await.unwrap();
            owner.mark_running(&database, &profile_id).await.unwrap();
            owner
                .assert_worker_input_allowed(&database, &profile_id)
                .await
                .unwrap();

            owner
                .set_control_mode(&database, &profile_id, ControlMode::Paused)
                .await
                .unwrap();
            assert_eq!(
                owner
                    .assert_worker_input_allowed(&database, &profile_id)
                    .await,
                Err(ProfileLeaseError::WorkerInputBlocked)
            );
            owner
                .set_control_mode(&database, &profile_id, ControlMode::Manual)
                .await
                .unwrap();
            assert_eq!(
                owner
                    .assert_worker_input_allowed(&database, &profile_id)
                    .await,
                Err(ProfileLeaseError::WorkerInputBlocked)
            );
            owner
                .set_control_mode(&database, &profile_id, ControlMode::Worker)
                .await
                .unwrap();
            owner
                .assert_worker_input_allowed(&database, &profile_id)
                .await
                .unwrap();
        });
    }

    #[test]
    fn archived_profiles_cannot_resume_worker_input() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, profile_id) = fixture(&temp).await;
            let manager =
                ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            manager.claim_open(&database, &profile_id).await.unwrap();
            manager.mark_running(&database, &profile_id).await.unwrap();
            archive_profile(&database, &profile_id)
                .await
                .expect("archive profile");

            assert_eq!(
                manager
                    .set_control_mode(&database, &profile_id, ControlMode::Worker)
                    .await,
                Err(ProfileLeaseError::Archived)
            );
            assert_eq!(
                manager
                    .assert_worker_input_allowed(&database, &profile_id)
                    .await,
                Err(ProfileLeaseError::WorkerInputBlocked)
            );
        });
    }

    #[test]
    fn stop_releases_the_session_for_the_next_app_instance() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, profile_id) = fixture(&temp).await;
            let owner = ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            let next = ProfileLeaseManager::with_owner_id("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
            owner.claim_open(&database, &profile_id).await.unwrap();
            owner.mark_running(&database, &profile_id).await.unwrap();
            owner.stop(&database, &profile_id).await.unwrap();

            next.claim_open(&database, &profile_id).await.unwrap();
            let status = next.status(&database, &profile_id).await.unwrap();
            assert_eq!(status.browser_status, BrowserSessionStatus::Launching);
            assert_eq!(status.owner_label.as_deref(), Some("This app"));
        });
    }

    #[test]
    fn restart_reconciliation_removes_expired_owner_and_allows_recovery() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, profile_id) = fixture(&temp).await;
            let owner = ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            owner.claim_open(&database, &profile_id).await.unwrap();
            owner.mark_running(&database, &profile_id).await.unwrap();
            sqlx::query(
                "UPDATE profile_leases SET expires_at = '2000-01-01T00:00:00.000Z' \
                 WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .execute(database.pool())
            .await
            .expect("expire prior owner for restart fixture");
            drop(database);

            let reopened = Database::open(temp.database_path())
                .await
                .expect("reopen database after app restart");
            let restarted =
                ProfileLeaseManager::with_owner_id("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
            restarted
                .reconcile_expired(&reopened)
                .await
                .expect("reconcile orphaned lease");
            let status = restarted.status(&reopened, &profile_id).await.unwrap();
            assert_eq!(status.browser_status, BrowserSessionStatus::Closed);
            restarted.claim_open(&reopened, &profile_id).await.unwrap();
        });
    }

    #[test]
    fn a_profile_from_an_unselected_workspace_cannot_be_leased() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, original_workspace_id, profile_id) = fixture(&temp).await;
            let original_owner =
                ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            original_owner
                .claim_open(&database, &profile_id)
                .await
                .unwrap();
            sqlx::query(
                "UPDATE profile_leases SET expires_at = '2000-01-01T00:00:00.000Z' \
                 WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .execute(database.pool())
            .await
            .expect("expire profile lease in original workspace");
            let second = create_workspace(&database, "Other workspace", "UTC", "en")
                .await
                .expect("create second workspace");
            select_workspace(&database, &second.id)
                .await
                .expect("select second workspace");
            let manager =
                ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

            assert_eq!(
                manager.claim_open(&database, &profile_id).await,
                Err(ProfileLeaseError::NotFound)
            );
            let retained: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM profile_leases WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .expect("confirm cross-workspace attempt did not mutate the lease");
            assert_eq!(retained, 1);
            select_workspace(&database, &original_workspace_id)
                .await
                .expect("restore original workspace");
        });
    }

    #[test]
    fn heartbeat_renews_owned_leases_and_reports_expired_sessions() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, profile_id) = fixture(&temp).await;
            let manager =
                ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            manager.claim_open(&database, &profile_id).await.unwrap();
            manager.mark_running(&database, &profile_id).await.unwrap();
            let lost = manager.heartbeat(&database).await.unwrap();
            assert!(lost.is_empty());
            let expiry_is_future: bool = sqlx::query_scalar(
                "SELECT expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
                 FROM profile_leases WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .fetch_one(database.pool())
            .await
            .expect("read lease expiration");
            assert!(expiry_is_future);
        });
    }

    #[test]
    fn heartbeat_reports_expired_profile_ids_for_browser_cleanup() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, profile_id) = fixture(&temp).await;
            let manager =
                ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            manager.claim_open(&database, &profile_id).await.unwrap();
            manager.mark_running(&database, &profile_id).await.unwrap();
            sqlx::query(
                "UPDATE profile_leases SET expires_at = '2000-01-01T00:00:00.000Z' \
                 WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .execute(database.pool())
            .await
            .expect("expire lease to exercise browser cleanup");

            let expired = manager.heartbeat(&database).await.unwrap();
            assert_eq!(expired.as_slice(), std::slice::from_ref(&profile_id));
            assert_eq!(
                manager
                    .status(&database, &profile_id)
                    .await
                    .unwrap()
                    .browser_status,
                BrowserSessionStatus::Closed
            );
        });
    }
}
