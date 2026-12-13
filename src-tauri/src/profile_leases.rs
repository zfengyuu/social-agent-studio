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

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum BrowserLaunchClaim {
    Attempt(String),
    AlreadyRunning,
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

    #[allow(dead_code)] // Generic lease entry point remains for schedules and jobs.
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

    pub(crate) async fn claim_browser_launch(
        &self,
        database: &Database,
        profile_id: &str,
    ) -> Result<BrowserLaunchClaim, ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let attempt_token = Uuid::new_v4().to_string();
        let mut transaction = database.pool().begin().await?;

        let workspace_id = selected_workspace_id(&mut transaction).await?;
        if profile_status(&mut transaction, &workspace_id, &profile_id).await? == "archived" {
            return Err(ProfileLeaseError::Archived);
        }

        let current = sqlx::query_as::<_, (String, Option<String>, bool)>(
            "SELECT profile_leases.owner_id, browser_sessions.state, \
                 EXISTS(SELECT 1 FROM browser_launch_attempts \
                     WHERE browser_launch_attempts.profile_id = profile_leases.profile_id) \
             FROM profile_leases LEFT JOIN browser_sessions \
                 ON browser_sessions.profile_id = profile_leases.profile_id \
             WHERE profile_leases.profile_id = ?1 \
                 AND profile_leases.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        )
        .bind(&profile_id)
        .fetch_optional(&mut *transaction)
        .await?;
        if let Some((owner_id, session_state, has_attempt)) = current {
            if owner_id != self.owner_id || has_attempt {
                return Err(ProfileLeaseError::Busy);
            }
            if session_state.as_deref() == Some("running") {
                sqlx::query(
                    "UPDATE profile_leases SET heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                         expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+20 seconds') \
                     WHERE profile_id = ?1 AND owner_id = ?2",
                )
                .bind(&profile_id)
                .bind(&self.owner_id)
                .execute(&mut *transaction)
                .await?;
                transaction.commit().await?;
                return Ok(BrowserLaunchClaim::AlreadyRunning);
            }
            return Err(ProfileLeaseError::Busy);
        }

        let has_unreconciled_lease: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM profile_leases WHERE profile_id = ?1)")
                .bind(&profile_id)
                .fetch_one(&mut *transaction)
                .await?;
        if has_unreconciled_lease {
            return Err(ProfileLeaseError::Busy);
        }

        sqlx::query(
            "INSERT INTO profile_leases \
             (profile_id, owner_id, control_mode, heartbeat_at, expires_at) \
             VALUES (?1, ?2, 'worker', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+20 seconds')) \
             ON CONFLICT(profile_id) DO UPDATE SET \
                 heartbeat_at = excluded.heartbeat_at, expires_at = excluded.expires_at \
             WHERE profile_leases.owner_id = excluded.owner_id",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .execute(&mut *transaction)
        .await?;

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
        sqlx::query(
            "INSERT INTO browser_launch_attempts(profile_id, owner_id, attempt_token, stage) \
             VALUES (?1, ?2, ?3, 'preflight')",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .bind(&attempt_token)
        .execute(&mut *transaction)
        .await?;
        record_current_session_state(&mut transaction, &profile_id).await?;
        transaction.commit().await?;
        Ok(BrowserLaunchClaim::Attempt(attempt_token))
    }

    pub(crate) async fn mark_browser_launch_started(
        &self,
        database: &Database,
        captured_workspace_id: &str,
        profile_id: &str,
        attempt_token: &str,
    ) -> Result<(), ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        let updated = sqlx::query(
            "UPDATE browser_launch_attempts SET stage = 'started' \
             WHERE profile_id = ?1 AND owner_id = ?2 AND attempt_token = ?3 \
                 AND stage = 'preflight' AND EXISTS ( \
                     SELECT 1 FROM profile_leases \
                     WHERE profile_leases.profile_id = ?1 \
                         AND profile_leases.owner_id = ?2 \
                         AND profile_leases.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .bind(attempt_token)
        .execute(&mut *transaction)
        .await?;
        if updated.rows_affected() == 0 {
            return Err(lease_owner_error(&mut transaction, &profile_id, &self.owner_id).await?);
        }
        if profile_status(&mut transaction, captured_workspace_id, &profile_id).await? == "archived"
        {
            return Err(ProfileLeaseError::Archived);
        }
        touch_lease(&mut transaction, &profile_id, &self.owner_id).await?;
        record_current_session_state(&mut transaction, &profile_id).await?;
        transaction.commit().await?;
        Ok(())
    }

    pub(crate) async fn mark_browser_launch_running(
        &self,
        database: &Database,
        captured_workspace_id: &str,
        profile_id: &str,
        attempt_token: &str,
    ) -> Result<(), ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        let updated = sqlx::query(
            "UPDATE browser_sessions SET state = 'running', \
                 heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE profile_id = ?1 AND owner_id = ?2 \
                 AND EXISTS (SELECT 1 FROM profile_leases \
                     WHERE profile_id = ?1 AND owner_id = ?2 \
                         AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
                 AND EXISTS (SELECT 1 FROM browser_launch_attempts \
                     WHERE profile_id = ?1 AND owner_id = ?2 AND attempt_token = ?3 \
                         AND stage = 'started')",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .bind(attempt_token)
        .execute(&mut *transaction)
        .await?;
        if updated.rows_affected() == 0 {
            return Err(lease_owner_error(&mut transaction, &profile_id, &self.owner_id).await?);
        }
        if profile_status(&mut transaction, captured_workspace_id, &profile_id).await? == "archived"
        {
            return Err(ProfileLeaseError::Archived);
        }
        touch_lease(&mut transaction, &profile_id, &self.owner_id).await?;
        sqlx::query(
            "DELETE FROM browser_launch_attempts \
             WHERE profile_id = ?1 AND owner_id = ?2 AND attempt_token = ?3 AND stage = 'started'",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .bind(attempt_token)
        .execute(&mut *transaction)
        .await?;
        record_current_session_state(&mut transaction, &profile_id).await?;
        transaction.commit().await?;
        Ok(())
    }

    #[allow(dead_code)] // Generic schedule/job claimers do not use native launch tokens.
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
        let workspace_id = selected_workspace_id(&mut transaction).await?;
        ensure_profile_exists(&mut transaction, &workspace_id, &profile_id).await?;

        let result =
            read_profile_lease_status(&mut transaction, &self.owner_id, &profile_id).await?;
        transaction.commit().await?;
        Ok(result)
    }

    pub(crate) async fn status_for_workspace(
        &self,
        database: &Database,
        workspace_id: &str,
        profile_id: &str,
    ) -> Result<ProfileLeaseStatus, ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        ensure_profile_exists(&mut transaction, workspace_id, &profile_id).await?;

        let result =
            read_profile_lease_status(&mut transaction, &self.owner_id, &profile_id).await?;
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

    pub(crate) async fn cleanup_failed_browser_launch(
        &self,
        database: &Database,
        captured_workspace_id: &str,
        profile_id: &str,
        attempt_token: &str,
    ) -> Result<bool, ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        let owned_lease = sqlx::query(
            "UPDATE profile_leases SET heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+20 seconds') \
             WHERE profile_id = ?1 AND owner_id = ?2 AND EXISTS ( \
                 SELECT 1 FROM browser_launch_attempts \
                 WHERE profile_id = ?1 AND owner_id = ?2 AND attempt_token = ?3 \
                     AND stage = 'preflight')",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .bind(attempt_token)
        .execute(&mut *transaction)
        .await?;
        if owned_lease.rows_affected() == 0 {
            transaction.commit().await?;
            return Ok(false);
        }
        ensure_profile_exists(&mut transaction, captured_workspace_id, &profile_id).await?;
        let session_state = sqlx::query_scalar::<_, String>(
            "SELECT state FROM browser_sessions WHERE profile_id = ?1 AND owner_id = ?2",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .fetch_optional(&mut *transaction)
        .await?;
        if session_state.as_deref() == Some("running") {
            sqlx::query(
                "DELETE FROM browser_launch_attempts \
                 WHERE profile_id = ?1 AND owner_id = ?2 AND attempt_token = ?3 \
                     AND stage = 'preflight'",
            )
            .bind(&profile_id)
            .bind(&self.owner_id)
            .bind(attempt_token)
            .execute(&mut *transaction)
            .await?;
        } else {
            insert_session_event(&mut transaction, &profile_id, &self.owner_id, "closed").await?;
            sqlx::query(
                "DELETE FROM profile_leases WHERE profile_id = ?1 AND owner_id = ?2 \
                 AND EXISTS (SELECT 1 FROM browser_launch_attempts \
                     WHERE profile_id = ?1 AND owner_id = ?2 AND attempt_token = ?3 \
                         AND stage = 'preflight')",
            )
            .bind(&profile_id)
            .bind(&self.owner_id)
            .bind(attempt_token)
            .execute(&mut *transaction)
            .await?;
        }
        transaction.commit().await?;
        Ok(true)
    }

    pub(crate) async fn begin_failed_browser_launch_cleanup(
        &self,
        database: &Database,
        captured_workspace_id: &str,
        profile_id: &str,
        attempt_token: &str,
    ) -> Result<bool, ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        let updated = sqlx::query(
            "UPDATE browser_launch_attempts SET stage = 'closing' \
             WHERE profile_id = ?1 AND owner_id = ?2 AND attempt_token = ?3 \
                 AND stage = 'started'",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .bind(attempt_token)
        .execute(&mut *transaction)
        .await?;
        if updated.rows_affected() == 0 {
            transaction.commit().await?;
            return Ok(false);
        }
        ensure_profile_exists(&mut transaction, captured_workspace_id, &profile_id).await?;
        touch_lease(&mut transaction, &profile_id, &self.owner_id).await?;
        transaction.commit().await?;
        Ok(true)
    }

    pub(crate) async fn finish_failed_browser_launch_cleanup(
        &self,
        database: &Database,
        captured_workspace_id: &str,
        profile_id: &str,
        attempt_token: &str,
    ) -> Result<bool, ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        let owned_lease = sqlx::query(
            "UPDATE profile_leases SET heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+20 seconds') \
             WHERE profile_id = ?1 AND owner_id = ?2 AND EXISTS ( \
                 SELECT 1 FROM browser_launch_attempts \
                 WHERE profile_id = ?1 AND owner_id = ?2 AND attempt_token = ?3 \
                     AND stage = 'closing')",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .bind(attempt_token)
        .execute(&mut *transaction)
        .await?;
        if owned_lease.rows_affected() == 0 {
            transaction.commit().await?;
            return Ok(false);
        }
        ensure_profile_exists(&mut transaction, captured_workspace_id, &profile_id).await?;
        insert_session_event(&mut transaction, &profile_id, &self.owner_id, "closed").await?;
        let deleted = sqlx::query(
            "DELETE FROM profile_leases WHERE profile_id = ?1 AND owner_id = ?2 \
             AND EXISTS (SELECT 1 FROM browser_launch_attempts \
                 WHERE profile_id = ?1 AND owner_id = ?2 AND attempt_token = ?3 \
                     AND stage = 'closing')",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .bind(attempt_token)
        .execute(&mut *transaction)
        .await?;
        transaction.commit().await?;
        Ok(deleted.rows_affected() > 0)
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
        let expired = sqlx::query_scalar::<_, String>(
            "SELECT profile_leases.profile_id FROM profile_leases \
             WHERE profile_leases.owner_id = ?1 AND ( \
                 profile_leases.expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
                 OR EXISTS (SELECT 1 FROM browser_launch_attempts \
                     WHERE browser_launch_attempts.profile_id = profile_leases.profile_id \
                         AND browser_launch_attempts.owner_id = profile_leases.owner_id \
                         AND browser_launch_attempts.stage = 'closing'))",
        )
        .bind(&self.owner_id)
        .fetch_all(&mut *transaction)
        .await?;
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

    pub(crate) async fn begin_expired_browser_cleanup(
        &self,
        database: &Database,
        profile_id: &str,
    ) -> Result<Option<String>, ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        sqlx::query(
            "INSERT INTO profile_session_history \
                 (profile_id, session_opened_at, observed_state, observed_at) \
             SELECT browser_sessions.profile_id, browser_sessions.opened_at, 'expired', \
                    strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             FROM browser_sessions JOIN profile_leases \
                 ON profile_leases.profile_id = browser_sessions.profile_id \
                    AND profile_leases.owner_id = browser_sessions.owner_id \
             WHERE browser_sessions.profile_id = ?1 AND profile_leases.owner_id = ?2 \
                 AND profile_leases.expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
                 AND NOT EXISTS (SELECT 1 FROM profile_session_history AS history \
                     WHERE history.profile_id = browser_sessions.profile_id \
                         AND history.session_opened_at = browser_sessions.opened_at \
                         AND history.observed_state = 'expired')",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .execute(&mut *transaction)
        .await?;
        let existing_cleanup_token = sqlx::query_scalar::<_, String>(
            "SELECT browser_launch_attempts.attempt_token \
             FROM browser_launch_attempts JOIN profile_leases \
                 ON profile_leases.profile_id = browser_launch_attempts.profile_id \
                    AND profile_leases.owner_id = browser_launch_attempts.owner_id \
             WHERE browser_launch_attempts.profile_id = ?1 \
                 AND browser_launch_attempts.owner_id = ?2 \
                 AND browser_launch_attempts.stage = 'closing'",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .fetch_optional(&mut *transaction)
        .await?;
        if let Some(token) = existing_cleanup_token {
            sqlx::query(
                "UPDATE profile_leases SET heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                     expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+20 seconds') \
                 WHERE profile_id = ?1 AND owner_id = ?2 AND EXISTS ( \
                     SELECT 1 FROM browser_launch_attempts \
                     WHERE profile_id = ?1 AND owner_id = ?2 AND attempt_token = ?3 \
                         AND stage = 'closing')",
            )
            .bind(&profile_id)
            .bind(&self.owner_id)
            .bind(&token)
            .execute(&mut *transaction)
            .await?;
            transaction.commit().await?;
            return Ok(Some(token));
        }
        let reserved = sqlx::query(
            "UPDATE profile_leases SET heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+20 seconds') \
             WHERE profile_id = ?1 AND owner_id = ?2 \
                 AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .execute(&mut *transaction)
        .await?;
        if reserved.rows_affected() == 0 {
            transaction.commit().await?;
            return Ok(None);
        }
        let token = Uuid::new_v4().to_string();
        let token = sqlx::query_scalar::<_, String>(
            "INSERT INTO browser_launch_attempts(profile_id, owner_id, attempt_token, stage) \
             VALUES (?1, ?2, ?3, 'closing') \
             ON CONFLICT(profile_id) DO UPDATE SET stage = 'closing' \
                 WHERE browser_launch_attempts.owner_id = excluded.owner_id \
             RETURNING attempt_token",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .bind(token)
        .fetch_optional(&mut *transaction)
        .await?;
        let Some(token) = token else {
            return Err(ProfileLeaseError::Database);
        };
        transaction.commit().await?;
        Ok(Some(token))
    }

    pub(crate) async fn finish_expired_browser_cleanup(
        &self,
        database: &Database,
        profile_id: &str,
        attempt_token: &str,
    ) -> Result<bool, ProfileLeaseError> {
        let profile_id = validate_profile_id(profile_id)?;
        let mut transaction = database.pool().begin().await?;
        let deleted = sqlx::query(
            "DELETE FROM profile_leases WHERE profile_id = ?1 AND owner_id = ?2 \
                 AND EXISTS (SELECT 1 FROM browser_launch_attempts \
                     WHERE profile_id = ?1 AND owner_id = ?2 AND attempt_token = ?3 \
                         AND stage = 'closing')",
        )
        .bind(&profile_id)
        .bind(&self.owner_id)
        .bind(attempt_token)
        .execute(&mut *transaction)
        .await?;
        if deleted.rows_affected() == 0 {
            transaction.commit().await?;
            return Ok(false);
        }
        sqlx::query("DELETE FROM browser_sessions WHERE profile_id = ?1 AND owner_id = ?2")
            .bind(&profile_id)
            .bind(&self.owner_id)
            .execute(&mut *transaction)
            .await?;
        transaction.commit().await?;
        Ok(true)
    }
}

async fn read_profile_lease_status(
    transaction: &mut Transaction<'_, Sqlite>,
    owner_id: &str,
    profile_id: &str,
) -> Result<ProfileLeaseStatus, ProfileLeaseError> {
    let row = sqlx::query_as::<_, (String, String, Option<String>, bool, bool)>(
        "SELECT profile_leases.owner_id, profile_leases.control_mode, browser_sessions.state, \
                 profile_leases.expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 EXISTS (SELECT 1 FROM browser_launch_attempts \
                     WHERE browser_launch_attempts.profile_id = profile_leases.profile_id \
                         AND browser_launch_attempts.owner_id = profile_leases.owner_id \
                         AND browser_launch_attempts.stage = 'closing') \
         FROM profile_leases LEFT JOIN browser_sessions \
             ON browser_sessions.profile_id = profile_leases.profile_id \
         WHERE profile_leases.profile_id = ?1",
    )
    .bind(profile_id)
    .fetch_optional(&mut **transaction)
    .await?;
    match row {
        None => Ok(ProfileLeaseStatus {
            browser_status: BrowserSessionStatus::Closed,
            owner_label: None,
            control_mode: None,
        }),
        Some((session_owner_id, control_mode, state, is_expired, is_closing)) => {
            let control_mode = parse_control_mode(&control_mode)?;
            let owned_here = session_owner_id == owner_id;
            Ok(ProfileLeaseStatus {
                browser_status: if !owned_here {
                    BrowserSessionStatus::Busy
                } else if is_expired || is_closing || state.is_none() {
                    BrowserSessionStatus::Launching
                } else {
                    match state.as_deref() {
                        Some("launching") => BrowserSessionStatus::Launching,
                        Some("running") => BrowserSessionStatus::Running,
                        _ => return Err(ProfileLeaseError::Database),
                    }
                },
                owner_label: Some(if owned_here {
                    "This app".to_owned()
                } else {
                    "Another app instance".to_owned()
                }),
                control_mode: Some(control_mode),
            })
        }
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
            let expired = manager.heartbeat(&database).await.unwrap();
            assert_eq!(expired.as_slice(), std::slice::from_ref(&profile_id));
            let cleanup_token = manager
                .begin_expired_browser_cleanup(&database, &profile_id)
                .await
                .expect("reserve expired session cleanup")
                .expect("expired lease remains available for cleanup");
            manager
                .finish_expired_browser_cleanup(&database, &profile_id, &cleanup_token)
                .await
                .expect("finish expired session cleanup");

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
    fn failed_launch_cleanup_releases_owned_session_after_workspace_switch() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, workspace_id, profile_id) = fixture(&temp).await;
            let owner = ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            let claim = owner
                .claim_browser_launch(&database, &profile_id)
                .await
                .expect("claim native browser launch attempt");
            let super::BrowserLaunchClaim::Attempt(token) = claim else {
                panic!("new profile must create a browser launch attempt");
            };
            let other_owner =
                ProfileLeaseManager::with_owner_id("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
            let other_workspace = create_workspace(&database, "Other workspace", "UTC", "en")
                .await
                .expect("create another workspace");
            select_workspace(&database, &other_workspace.id)
                .await
                .expect("switch workspace during browser launch");

            assert!(
                !other_owner
                    .cleanup_failed_browser_launch(&database, &workspace_id, &profile_id, &token)
                    .await
                    .expect("another owner must treat cleanup as a no-op")
            );
            let current_owner: String =
                sqlx::query_scalar("SELECT owner_id FROM profile_leases WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .expect("retain the original owner lease");
            assert_eq!(current_owner, owner.owner_id());

            assert!(
                owner
                    .cleanup_failed_browser_launch(&database, &workspace_id, &profile_id, &token)
                    .await
                    .expect("clean up the failed launch using its captured workspace")
            );

            let lease_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM profile_leases WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .expect("count remaining profile leases");
            let session_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM browser_sessions WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .expect("count remaining browser sessions");
            assert_eq!(lease_count, 0);
            assert_eq!(session_count, 0);
            let closed_history_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM profile_session_history \
                 WHERE profile_id = ?1 AND observed_state = 'closed'",
            )
            .bind(&profile_id)
            .fetch_one(database.pool())
            .await
            .expect("count failed-launch close history");
            assert_eq!(closed_history_count, 1);
        });
    }

    #[test]
    fn captured_workspace_status_survives_workspace_switch_during_launch() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, original_workspace_id, profile_id) = fixture(&temp).await;
            let owner = ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            owner.claim_open(&database, &profile_id).await.unwrap();
            owner.mark_running(&database, &profile_id).await.unwrap();
            let other_workspace = create_workspace(&database, "Other workspace", "UTC", "en")
                .await
                .expect("create another workspace");
            select_workspace(&database, &other_workspace.id)
                .await
                .expect("switch workspace during browser launch");

            assert_eq!(
                owner.status(&database, &profile_id).await,
                Err(ProfileLeaseError::NotFound),
                "the selected workspace no longer identifies the captured profile"
            );
            let status = owner
                .status_for_workspace(&database, &original_workspace_id, &profile_id)
                .await
                .expect("read status from the workspace captured before launch");
            assert_eq!(status.browser_status, BrowserSessionStatus::Running);
            assert_eq!(status.owner_label.as_deref(), Some("This app"));
            assert_eq!(status.control_mode, Some(ControlMode::Worker));
        });
    }

    #[test]
    fn browser_launch_claim_returns_an_existing_running_session_without_a_new_attempt() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _workspace_id, profile_id) = fixture(&temp).await;
            let owner = ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            owner.claim_open(&database, &profile_id).await.unwrap();
            owner.mark_running(&database, &profile_id).await.unwrap();

            let claim = owner
                .claim_browser_launch(&database, &profile_id)
                .await
                .expect("observe existing native browser session");
            assert_eq!(claim, super::BrowserLaunchClaim::AlreadyRunning);

            let lease_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM profile_leases WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .expect("count profile lease");
            let session_state: String =
                sqlx::query_scalar("SELECT state FROM browser_sessions WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .expect("read existing browser session");
            let closed_history_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM profile_session_history \
                 WHERE profile_id = ?1 AND observed_state = 'closed'",
            )
            .bind(&profile_id)
            .fetch_one(database.pool())
            .await
            .expect("count closed session history");
            assert_eq!(lease_count, 1);
            assert_eq!(session_state, "running");
            assert_eq!(closed_history_count, 0);
        });
    }

    #[test]
    fn a_second_active_browser_launch_claim_is_rejected_without_replacing_the_token() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, workspace_id, profile_id) = fixture(&temp).await;
            let owner = ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            let first_attempt = owner
                .claim_browser_launch(&database, &profile_id)
                .await
                .expect("claim native browser launch attempt");
            let super::BrowserLaunchClaim::Attempt(first_token) = first_attempt else {
                panic!("new profile must create a browser launch attempt");
            };

            assert_eq!(
                owner.claim_browser_launch(&database, &profile_id).await,
                Err(ProfileLeaseError::Busy)
            );
            owner
                .mark_browser_launch_started(&database, &workspace_id, &profile_id, &first_token)
                .await
                .expect("begin the current browser launch");
            owner
                .mark_browser_launch_running(&database, &workspace_id, &profile_id, &first_token)
                .await
                .expect("the active claim remains current");
        });
    }

    #[test]
    fn stale_browser_launch_attempt_cannot_mark_or_clean_up_after_expiry_and_reclaim() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, workspace_id, profile_id) = fixture(&temp).await;
            let owner = ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            let first_claim = owner
                .claim_browser_launch(&database, &profile_id)
                .await
                .expect("claim first native browser launch attempt");
            let super::BrowserLaunchClaim::Attempt(stale_attempt) = first_claim else {
                panic!("new profile must create a browser launch attempt");
            };
            owner
                .mark_browser_launch_started(&database, &workspace_id, &profile_id, &stale_attempt)
                .await
                .expect("start the first launch before its lease expires");
            sqlx::query(
                "UPDATE profile_leases SET expires_at = \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 second') WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .execute(database.pool())
            .await
            .expect("expire the first browser lease");

            let cleanup_token = owner
                .begin_expired_browser_cleanup(&database, &profile_id)
                .await
                .expect("reserve expired browser for cleanup")
                .expect("expired browser must remain reserved until runtime cleanup");
            owner
                .finish_expired_browser_cleanup(&database, &profile_id, &cleanup_token)
                .await
                .expect("finish cleanup before reclaiming the profile");

            let second_claim = owner
                .claim_browser_launch(&database, &profile_id)
                .await
                .expect("reclaim after lease expiry");
            let super::BrowserLaunchClaim::Attempt(current_attempt) = second_claim else {
                panic!("expired lease must create a new browser launch attempt");
            };
            assert_ne!(stale_attempt, current_attempt);

            assert_eq!(
                owner
                    .mark_browser_launch_running(
                        &database,
                        &workspace_id,
                        &profile_id,
                        &stale_attempt,
                    )
                    .await,
                Err(ProfileLeaseError::NotOwner)
            );
            assert!(
                !owner
                    .begin_failed_browser_launch_cleanup(
                        &database,
                        &workspace_id,
                        &profile_id,
                        &stale_attempt,
                    )
                    .await
                    .expect("stale cleanup must not begin a runtime close")
            );
            assert!(
                !owner
                    .cleanup_failed_browser_launch(
                        &database,
                        &workspace_id,
                        &profile_id,
                        &stale_attempt,
                    )
                    .await
                    .expect("stale cleanup is harmless")
            );
            owner
                .mark_browser_launch_started(
                    &database,
                    &workspace_id,
                    &profile_id,
                    &current_attempt,
                )
                .await
                .expect("current attempt can begin after reclaim");
            owner
                .mark_browser_launch_running(
                    &database,
                    &workspace_id,
                    &profile_id,
                    &current_attempt,
                )
                .await
                .expect("current attempt can mark its lease running");

            let owner_id: String =
                sqlx::query_scalar("SELECT owner_id FROM profile_leases WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .expect("current browser lease remains");
            let session_state: String =
                sqlx::query_scalar("SELECT state FROM browser_sessions WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .expect("current browser session remains");
            assert_eq!(owner_id, owner.owner_id());
            assert_eq!(session_state, "running");
        });
    }

    #[test]
    fn started_browser_launch_stays_reserved_until_runtime_cleanup_finishes() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, workspace_id, profile_id) = fixture(&temp).await;
            let owner = ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            let claim = owner
                .claim_browser_launch(&database, &profile_id)
                .await
                .expect("claim native browser launch attempt");
            let super::BrowserLaunchClaim::Attempt(token) = claim else {
                panic!("new profile must create a browser launch attempt");
            };
            owner
                .mark_browser_launch_started(&database, &workspace_id, &profile_id, &token)
                .await
                .expect("mark the point where runtime mutation can begin");

            assert!(
                owner
                    .begin_failed_browser_launch_cleanup(
                        &database,
                        &workspace_id,
                        &profile_id,
                        &token,
                    )
                    .await
                    .expect("begin token-bound cleanup")
            );
            assert_eq!(
                owner.claim_browser_launch(&database, &profile_id).await,
                Err(ProfileLeaseError::Busy),
                "a new attempt cannot start while the old runtime is closing"
            );
            assert!(
                owner
                    .finish_failed_browser_launch_cleanup(
                        &database,
                        &workspace_id,
                        &profile_id,
                        &token,
                    )
                    .await
                    .expect("finish token-bound cleanup")
            );

            let replacement = owner
                .claim_browser_launch(&database, &profile_id)
                .await
                .expect("claim after the previous cleanup completes");
            assert!(matches!(replacement, super::BrowserLaunchClaim::Attempt(_)));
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
            let lease_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM profile_leases WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .expect("heartbeat must defer lease deletion until the browser lock is held");
            assert_eq!(lease_count, 1);
            let cleanup_token = manager
                .begin_expired_browser_cleanup(&database, &profile_id)
                .await
                .expect("reserve the still-stale owned lease")
                .expect("expired lease receives a closing reservation");
            assert!(
                manager
                    .finish_expired_browser_cleanup(&database, &profile_id, &cleanup_token)
                    .await
                    .expect("finish cleanup after runtime close")
            );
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

    #[test]
    fn heartbeat_reports_live_closing_attempts_for_cleanup_retry() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, workspace_id, profile_id) = fixture(&temp).await;
            let manager =
                ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            let claim = manager
                .claim_browser_launch(&database, &profile_id)
                .await
                .expect("claim native browser launch attempt");
            let super::BrowserLaunchClaim::Attempt(token) = claim else {
                panic!("new profile must create a launch attempt");
            };
            manager
                .mark_browser_launch_started(&database, &workspace_id, &profile_id, &token)
                .await
                .expect("start browser launch");
            manager
                .begin_failed_browser_launch_cleanup(&database, &workspace_id, &profile_id, &token)
                .await
                .expect("reserve failed launch for runtime cleanup");
            sqlx::query("UPDATE browser_sessions SET state = 'running' WHERE profile_id = ?1")
                .bind(&profile_id)
                .execute(database.pool())
                .await
                .expect("simulate an expired running browser during close");

            assert_eq!(
                manager
                    .status(&database, &profile_id)
                    .await
                    .unwrap()
                    .browser_status,
                super::BrowserSessionStatus::Launching,
                "reads must not treat a runtime reserved for close as still running"
            );

            let is_unexpired: bool = sqlx::query_scalar(
                "SELECT expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
                 FROM profile_leases WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .fetch_one(database.pool())
            .await
            .expect("read closing reservation expiration");
            assert!(is_unexpired, "cleanup reservation must still be live");

            let retry_ids = manager.heartbeat(&database).await.unwrap();
            assert_eq!(retry_ids.as_slice(), std::slice::from_ref(&profile_id));
            let retry_token = manager
                .begin_expired_browser_cleanup(&database, &profile_id)
                .await
                .expect("reuse the failed-started cleanup reservation")
                .expect("closing attempt remains reserved for retry");
            assert_eq!(
                retry_token, token,
                "retry must keep the original claim token"
            );
            let other_app =
                ProfileLeaseManager::with_owner_id("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
            assert_eq!(
                other_app.claim_browser_launch(&database, &profile_id).await,
                Err(ProfileLeaseError::Busy)
            );
            assert!(
                manager
                    .finish_expired_browser_cleanup(&database, &profile_id, &retry_token)
                    .await
                    .expect("finish the retried cleanup with the original token")
            );
        });
    }

    #[test]
    fn status_keeps_expired_browser_lease_visible_for_runtime_cleanup() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, workspace_id, profile_id) = fixture(&temp).await;
            let manager =
                ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            let claim = manager
                .claim_browser_launch(&database, &profile_id)
                .await
                .expect("claim native browser launch attempt");
            let super::BrowserLaunchClaim::Attempt(token) = claim else {
                panic!("new profile must create a browser launch attempt");
            };
            manager
                .mark_browser_launch_started(&database, &workspace_id, &profile_id, &token)
                .await
                .expect("mark runtime mutation started");
            manager
                .mark_browser_launch_running(&database, &workspace_id, &profile_id, &token)
                .await
                .expect("mark browser running");
            sqlx::query(
                "UPDATE profile_leases SET expires_at = '2000-01-01T00:00:00.000Z' \
                 WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .execute(database.pool())
            .await
            .expect("expire browser lease");

            let status = manager.status(&database, &profile_id).await.unwrap();
            assert_eq!(status.browser_status, BrowserSessionStatus::Launching);
            let lease_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM profile_leases WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .unwrap();
            assert_eq!(lease_count, 1, "status must not delete cleanup work");
            assert_eq!(
                manager.heartbeat(&database).await.unwrap(),
                vec![profile_id],
                "heartbeat must still discover the expired runtime for token-bound cleanup"
            );
        });
    }

    #[test]
    fn browser_launch_claim_cannot_reclaim_an_expired_lease_before_runtime_cleanup() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, workspace_id, profile_id) = fixture(&temp).await;
            let manager =
                ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            let claim = manager
                .claim_browser_launch(&database, &profile_id)
                .await
                .expect("claim native browser launch attempt");
            let super::BrowserLaunchClaim::Attempt(token) = claim else {
                panic!("new profile must create a browser launch attempt");
            };
            manager
                .mark_browser_launch_started(&database, &workspace_id, &profile_id, &token)
                .await
                .expect("mark runtime mutation started");
            manager
                .mark_browser_launch_running(&database, &workspace_id, &profile_id, &token)
                .await
                .expect("mark browser running");
            sqlx::query(
                "UPDATE profile_leases SET expires_at = '2000-01-01T00:00:00.000Z' \
                 WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .execute(database.pool())
            .await
            .expect("expire browser lease");

            assert_eq!(
                manager.claim_browser_launch(&database, &profile_id).await,
                Err(ProfileLeaseError::Busy),
                "expired runtime must be closed before the profile can be claimed again"
            );
            let lease_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM profile_leases WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .unwrap();
            assert_eq!(lease_count, 1, "claim must retain pending cleanup work");
        });
    }

    #[test]
    fn status_does_not_report_running_while_expired_cleanup_is_closing_runtime() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, workspace_id, profile_id) = fixture(&temp).await;
            let manager =
                ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            let claim = manager
                .claim_browser_launch(&database, &profile_id)
                .await
                .expect("claim native browser launch attempt");
            let super::BrowserLaunchClaim::Attempt(token) = claim else {
                panic!("new profile must create a browser launch attempt");
            };
            manager
                .mark_browser_launch_started(&database, &workspace_id, &profile_id, &token)
                .await
                .expect("mark runtime mutation started");
            manager
                .mark_browser_launch_running(&database, &workspace_id, &profile_id, &token)
                .await
                .expect("mark browser running");
            sqlx::query(
                "UPDATE profile_leases SET expires_at = '2000-01-01T00:00:00.000Z' \
                 WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .execute(database.pool())
            .await
            .expect("expire browser lease");
            manager
                .begin_expired_browser_cleanup(&database, &profile_id)
                .await
                .expect("reserve runtime close")
                .expect("expired browser receives a closing token");

            assert_eq!(
                manager
                    .status(&database, &profile_id)
                    .await
                    .unwrap()
                    .browser_status,
                BrowserSessionStatus::Launching,
                "status must not authorize reads while runtime close is in progress"
            );
        });
    }

    #[test]
    fn foreign_expired_lease_stays_busy_until_restart_reconciliation() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, workspace_id, profile_id) = fixture(&temp).await;
            let previous_owner =
                ProfileLeaseManager::with_owner_id("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
            let claim = previous_owner
                .claim_browser_launch(&database, &profile_id)
                .await
                .expect("claim native browser launch attempt");
            let super::BrowserLaunchClaim::Attempt(token) = claim else {
                panic!("new profile must create a browser launch attempt");
            };
            previous_owner
                .mark_browser_launch_started(&database, &workspace_id, &profile_id, &token)
                .await
                .expect("mark runtime mutation started");
            previous_owner
                .mark_browser_launch_running(&database, &workspace_id, &profile_id, &token)
                .await
                .expect("mark browser running");
            sqlx::query(
                "UPDATE profile_leases SET expires_at = '2000-01-01T00:00:00.000Z' \
                 WHERE profile_id = ?1",
            )
            .bind(&profile_id)
            .execute(database.pool())
            .await
            .expect("expire previous app instance lease");

            let current_app =
                ProfileLeaseManager::with_owner_id("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
            let status = current_app.status(&database, &profile_id).await.unwrap();
            assert_eq!(status.browser_status, BrowserSessionStatus::Busy);
            assert_eq!(status.owner_label.as_deref(), Some("Another app instance"));
            assert_eq!(
                current_app
                    .claim_browser_launch(&database, &profile_id)
                    .await,
                Err(ProfileLeaseError::Busy),
                "a different app instance must not claim a runtime it cannot close"
            );

            drop(previous_owner);
            current_app
                .reconcile_expired(&database)
                .await
                .expect("startup reconciliation recovers the expired lease");
            assert_eq!(
                current_app
                    .status(&database, &profile_id)
                    .await
                    .unwrap()
                    .browser_status,
                BrowserSessionStatus::Closed
            );
            assert!(matches!(
                current_app
                    .claim_browser_launch(&database, &profile_id)
                    .await,
                Ok(super::BrowserLaunchClaim::Attempt(_))
            ));
        });
    }
}
