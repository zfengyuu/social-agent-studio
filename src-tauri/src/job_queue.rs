use crate::browser;
use crate::database::Database;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{FromRow, Sqlite, Transaction};
use std::{error::Error, fmt};
use uuid::Uuid;

const MAX_BATCH_SIZE: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum JobQueueError {
    Database,
    NoWorkspaceSelected,
    WorkspaceChanged,
    InvalidReference,
    InvalidName,
    InvalidIdempotencyKey,
    InvalidBatchSize,
    InvalidSourceUrl,
    DuplicateSourceUrl,
    ProfileNotFound,
    ProfileArchived,
    IdempotencyConflict,
    InvalidTransition,
    ProfileBusy,
    WorkerUnavailable,
}

impl fmt::Display for JobQueueError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Database => "The local job queue is unavailable.",
            Self::NoWorkspaceSelected => "Select a workspace before using the job queue.",
            Self::WorkspaceChanged => "The selected workspace changed. Reload the job queue.",
            Self::InvalidReference => "The requested job or profile reference is invalid.",
            Self::InvalidName => "Batch name must be between 1 and 80 characters.",
            Self::InvalidIdempotencyKey => "The idempotency key is invalid.",
            Self::InvalidBatchSize => "A read batch must contain between 1 and 20 URLs.",
            Self::InvalidSourceUrl => "A source URL cannot be safely stored for a read job.",
            Self::DuplicateSourceUrl => "A batch cannot contain the same source URL twice.",
            Self::ProfileNotFound => "The requested profile is no longer available.",
            Self::ProfileArchived => "Archived profiles cannot run read jobs.",
            Self::IdempotencyConflict => {
                "This idempotency key was already used for a different batch."
            }
            Self::InvalidTransition => "The job batch cannot make that state transition.",
            Self::ProfileBusy => {
                "A read is still running for this profile. Retry after it reaches a safe boundary."
            }
            Self::WorkerUnavailable => "Open this profile in worker mode before running read jobs.",
        })
    }
}

impl Error for JobQueueError {}

impl From<sqlx::Error> for JobQueueError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CreateReadBatchRequest {
    pub workspace_id: String,
    pub profile_id: String,
    pub name: String,
    pub idempotency_key: String,
    pub source_urls: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct JobSummary {
    pub id: String,
    pub ordinal: i64,
    pub source_url: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct JobBatchSummary {
    pub id: String,
    pub profile_id: String,
    pub name: String,
    pub state: String,
    pub created_at: String,
    pub updated_at: String,
    pub jobs: Vec<JobSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct JobReadOutput {
    pub job_id: String,
    pub state: String,
    pub title: Option<String>,
    pub source_url: Option<String>,
    pub visible_text: Option<String>,
    pub aria_snapshot: Option<String>,
    pub completeness: Option<String>,
    pub error_code: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct JobBatchRunResult {
    pub batch: JobBatchSummary,
    pub results: Vec<JobReadOutput>,
}

#[derive(Debug, FromRow)]
struct BatchRow {
    id: String,
    profile_id: String,
    name: String,
    state: String,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, FromRow)]
struct JobRow {
    id: String,
    ordinal: i64,
    source_url: String,
    state: String,
}

#[derive(Debug, FromRow)]
struct QueuedJob {
    id: String,
    profile_id: String,
    source_url: String,
}

pub(crate) fn validate_persistable_read_url(value: &str) -> Result<String, JobQueueError> {
    let url = browser::validate_read_url(value).map_err(|_| JobQueueError::InvalidSourceUrl)?;
    if url.fragment().is_some()
        || url
            .query_pairs()
            .any(|(key, _)| crate::evidence::is_sensitive_query_key(&key))
    {
        return Err(JobQueueError::InvalidSourceUrl);
    }
    Ok(url.to_string())
}

fn validate_uuid(value: &str) -> Result<String, JobQueueError> {
    Uuid::parse_str(value)
        .map(|id| id.hyphenated().to_string())
        .map_err(|_| JobQueueError::InvalidReference)
}

fn canonical_payload_hash(
    workspace_id: &str,
    profile_id: &str,
    name: &str,
    source_urls: &[String],
) -> Result<String, JobQueueError> {
    let payload = serde_json::to_vec(&(workspace_id, profile_id, name, source_urls))
        .map_err(|_| JobQueueError::Database)?;
    Ok(Sha256::digest(payload)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

async fn acquire_write_lock(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<(), JobQueueError> {
    // A no-op write serializes this transaction with profile lease claims and competing queue claims.
    sqlx::query(
        "UPDATE app_metadata SET updated_at = updated_at \
         WHERE key = 'selected_workspace_id'",
    )
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

async fn selected_workspace_id(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<String, JobQueueError> {
    sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(JobQueueError::NoWorkspaceSelected)
}

async fn ensure_workspace(
    transaction: &mut Transaction<'_, Sqlite>,
    requested: &str,
) -> Result<String, JobQueueError> {
    let requested = validate_uuid(requested)?;
    let selected = selected_workspace_id(transaction).await?;
    if requested != selected {
        return Err(JobQueueError::WorkspaceChanged);
    }
    Ok(selected)
}

fn validate_request(
    request: &CreateReadBatchRequest,
) -> Result<(String, String, String, String, Vec<String>), JobQueueError> {
    let workspace_id = validate_uuid(&request.workspace_id)?;
    let profile_id = validate_uuid(&request.profile_id)?;
    let name = request.name.trim();
    if !(1..=80).contains(&name.chars().count())
        || name.chars().any(char::is_control)
        || name != request.name
    {
        return Err(JobQueueError::InvalidName);
    }
    let idempotency_key = request.idempotency_key.trim();
    if !(36..=128).contains(&idempotency_key.len())
        || idempotency_key != request.idempotency_key
        || idempotency_key.chars().any(char::is_control)
    {
        return Err(JobQueueError::InvalidIdempotencyKey);
    }
    if !(1..=MAX_BATCH_SIZE).contains(&request.source_urls.len()) {
        return Err(JobQueueError::InvalidBatchSize);
    }
    let mut source_urls = Vec::with_capacity(request.source_urls.len());
    for value in &request.source_urls {
        let normalized = validate_persistable_read_url(value)?;
        if source_urls.contains(&normalized) {
            return Err(JobQueueError::DuplicateSourceUrl);
        }
        source_urls.push(normalized);
    }
    Ok((
        workspace_id,
        profile_id,
        name.to_owned(),
        idempotency_key.to_owned(),
        source_urls,
    ))
}

async fn batch_summary(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    batch_id: &str,
) -> Result<JobBatchSummary, JobQueueError> {
    let batch = sqlx::query_as::<_, BatchRow>(
        "SELECT id, profile_id, name, state, created_at, updated_at \
         FROM job_batches WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(batch_id)
    .bind(workspace_id)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(JobQueueError::InvalidReference)?;
    let jobs = sqlx::query_as::<_, JobRow>(
        "SELECT id, ordinal, source_url, state FROM jobs \
         WHERE batch_id = ?1 AND workspace_id = ?2 ORDER BY ordinal",
    )
    .bind(batch_id)
    .bind(workspace_id)
    .fetch_all(&mut **transaction)
    .await?
    .into_iter()
    .map(|job| JobSummary {
        id: job.id,
        ordinal: job.ordinal,
        source_url: job.source_url,
        state: job.state,
    })
    .collect();
    Ok(JobBatchSummary {
        id: batch.id,
        profile_id: batch.profile_id,
        name: batch.name,
        state: batch.state,
        created_at: batch.created_at,
        updated_at: batch.updated_at,
        jobs,
    })
}

pub(crate) async fn enqueue_profile_read_batch_in_transaction(
    transaction: &mut Transaction<'_, Sqlite>,
    request: CreateReadBatchRequest,
) -> Result<JobBatchSummary, JobQueueError> {
    let (workspace_id, profile_id, name, idempotency_key, source_urls) =
        validate_request(&request)?;
    let payload_hash = canonical_payload_hash(&workspace_id, &profile_id, &name, &source_urls)?;
    acquire_write_lock(transaction).await?;
    ensure_workspace(transaction, &workspace_id).await?;

    let profile_status = sqlx::query_scalar::<_, String>(
        "SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(JobQueueError::ProfileNotFound)?;
    if profile_status != "active" {
        return Err(JobQueueError::ProfileArchived);
    }

    if let Some((existing_id, existing_hash)) = sqlx::query_as::<_, (String, String)>(
        "SELECT id, payload_hash FROM job_batches \
         WHERE workspace_id = ?1 AND idempotency_key = ?2",
    )
    .bind(&workspace_id)
    .bind(&idempotency_key)
    .fetch_optional(&mut **transaction)
    .await?
    {
        if existing_hash != payload_hash {
            return Err(JobQueueError::IdempotencyConflict);
        }
        return batch_summary(transaction, &workspace_id, &existing_id).await;
    }

    let batch_id = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO job_batches \
         (id, workspace_id, profile_id, name, idempotency_key, payload_hash, state, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'queued', \
             strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
             strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    )
    .bind(&batch_id)
    .bind(&workspace_id)
    .bind(&profile_id)
    .bind(&name)
    .bind(&idempotency_key)
    .bind(&payload_hash)
    .execute(&mut **transaction)
    .await?;
    for (ordinal, source_url) in source_urls.iter().enumerate() {
        sqlx::query(
            "INSERT INTO jobs \
             (id, batch_id, workspace_id, profile_id, ordinal, kind, source_url, state, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, 'profile_read', ?6, 'queued', \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&batch_id)
        .bind(&workspace_id)
        .bind(&profile_id)
        .bind(ordinal as i64)
        .bind(source_url)
        .execute(&mut **transaction)
        .await?;
    }
    batch_summary(transaction, &workspace_id, &batch_id).await
}

pub(crate) async fn create_profile_read_batch(
    database: &Database,
    request: CreateReadBatchRequest,
) -> Result<JobBatchSummary, JobQueueError> {
    let workspace_id = validate_uuid(&request.workspace_id)?;
    let mut transaction = database.pool().begin().await?;
    let summary = enqueue_profile_read_batch_in_transaction(&mut transaction, request).await?;
    let has_create_audit: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM audit_logs WHERE workspace_id = ?1 \
         AND batch_id = ?2 AND action = 'batch_created')",
    )
    .bind(&workspace_id)
    .bind(&summary.id)
    .fetch_one(&mut *transaction)
    .await?;
    if !has_create_audit {
        record_user_batch_action(
            &mut transaction,
            &workspace_id,
            &summary.profile_id,
            &summary.id,
            "batch_created",
        )
        .await?;
    }
    transaction.commit().await?;
    Ok(summary)
}

pub(crate) async fn list_job_batches(
    database: &Database,
    workspace_id: &str,
) -> Result<Vec<JobBatchSummary>, JobQueueError> {
    recover_interrupted_reads(database).await?;
    let mut transaction = database.pool().begin().await?;
    ensure_workspace(&mut transaction, workspace_id).await?;
    let batch_ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM job_batches WHERE workspace_id = ?1 \
         ORDER BY created_at DESC, id DESC LIMIT 100",
    )
    .bind(workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    let mut batches = Vec::with_capacity(batch_ids.len());
    for id in batch_ids {
        batches.push(batch_summary(&mut transaction, workspace_id, &id).await?);
    }
    transaction.commit().await?;
    Ok(batches)
}

pub(crate) async fn pause_job_batch(
    database: &Database,
    workspace_id: &str,
    batch_id: &str,
) -> Result<JobBatchSummary, JobQueueError> {
    update_batch_state(database, workspace_id, batch_id, "pause").await
}

pub(crate) async fn resume_job_batch(
    database: &Database,
    workspace_id: &str,
    batch_id: &str,
) -> Result<JobBatchSummary, JobQueueError> {
    update_batch_state(database, workspace_id, batch_id, "resume").await
}

pub(crate) async fn cancel_job_batch(
    database: &Database,
    workspace_id: &str,
    batch_id: &str,
) -> Result<JobBatchSummary, JobQueueError> {
    update_batch_state(database, workspace_id, batch_id, "cancel").await
}

async fn update_batch_state(
    database: &Database,
    workspace_id: &str,
    batch_id: &str,
    action: &str,
) -> Result<JobBatchSummary, JobQueueError> {
    let workspace_id = validate_uuid(workspace_id)?;
    let batch_id = validate_uuid(batch_id)?;
    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    ensure_workspace(&mut transaction, &workspace_id).await?;
    let (profile_id, state) = sqlx::query_as::<_, (String, String)>(
        "SELECT profile_id, state FROM job_batches \
         WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&batch_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(JobQueueError::InvalidReference)?;
    let (new_state, job_state) = match (action, state.as_str()) {
        ("pause", "queued" | "running") => ("paused", Some(("queued", "paused"))),
        ("resume", "paused") => {
            let has_running_job: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM jobs WHERE profile_id = ?1 AND state = 'running')",
            )
            .bind(&profile_id)
            .fetch_one(&mut *transaction)
            .await?;
            if has_running_job {
                return Err(JobQueueError::ProfileBusy);
            }
            ("queued", Some(("paused", "queued")))
        }
        ("cancel", "queued" | "running" | "paused") => ("cancelled", None),
        _ => return Err(JobQueueError::InvalidTransition),
    };
    sqlx::query(
        "UPDATE job_batches SET state = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?2 AND workspace_id = ?3",
    )
    .bind(new_state)
    .bind(&batch_id)
    .bind(&workspace_id)
    .execute(&mut *transaction)
    .await?;
    if let Some((from, to)) = job_state {
        sqlx::query(
            "UPDATE jobs SET state = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE batch_id = ?2 AND state = ?3",
        )
        .bind(to)
        .bind(&batch_id)
        .bind(from)
        .execute(&mut *transaction)
        .await?;
    } else if action == "cancel" {
        sqlx::query(
            "UPDATE jobs SET state = 'cancelled', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE batch_id = ?1 AND state IN ('queued', 'paused')",
        )
        .bind(&batch_id)
        .execute(&mut *transaction)
        .await?;
    }
    let audit_action = match action {
        "pause" => "batch_paused",
        "resume" => "batch_resumed",
        "cancel" => "batch_cancelled",
        _ => return Err(JobQueueError::InvalidTransition),
    };
    record_user_batch_action(
        &mut transaction,
        &workspace_id,
        &profile_id,
        &batch_id,
        audit_action,
    )
    .await?;
    let summary = batch_summary(&mut transaction, &workspace_id, &batch_id).await?;
    transaction.commit().await?;
    Ok(summary)
}

async fn record_user_batch_action(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    profile_id: &str,
    batch_id: &str,
    action: &str,
) -> Result<(), JobQueueError> {
    sqlx::query(
        "INSERT INTO audit_logs \
         (workspace_id, profile_id, batch_id, action, actor, occurred_at) \
         VALUES (?1, ?2, ?3, ?4, 'user', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    )
    .bind(workspace_id)
    .bind(profile_id)
    .bind(batch_id)
    .bind(action)
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

pub(crate) async fn recover_interrupted_reads(database: &Database) -> Result<u64, JobQueueError> {
    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    let interrupted: Vec<(String, String, String, String)> = sqlx::query_as(
        "SELECT jobs.id, jobs.profile_id, jobs.batch_id, job_batches.state \
         FROM jobs JOIN job_batches ON job_batches.id = jobs.batch_id \
         WHERE jobs.state = 'running' \
           AND NOT EXISTS (SELECT 1 FROM profile_leases \
               WHERE profile_leases.profile_id = jobs.profile_id \
                 AND profile_leases.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    )
    .fetch_all(&mut *transaction)
    .await?;
    for (job_id, _profile_id, batch_id, parent_state) in &interrupted {
        sqlx::query(
            "UPDATE job_runs SET state = 'interrupted', finished_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 error_code = 'process_interrupted' \
             WHERE job_id = ?1 AND state = 'running'",
        )
        .bind(job_id)
        .execute(&mut *transaction)
        .await?;
        sqlx::query(
            "UPDATE step_runs SET state = 'interrupted', finished_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 error_code = 'process_interrupted' \
             WHERE job_run_id IN (SELECT id FROM job_runs WHERE job_id = ?1 AND state = 'interrupted') \
                 AND state IN ('queued', 'running')",
        )
        .bind(job_id)
        .execute(&mut *transaction)
        .await?;
        let recovered_state = match parent_state.as_str() {
            "running" => "queued",
            "paused" => "paused",
            "cancelled" => "cancelled",
            _ => "failed",
        };
        sqlx::query(
            "UPDATE jobs SET state = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE id = ?2 AND state = 'running'",
        )
        .bind(recovered_state)
        .bind(job_id)
        .execute(&mut *transaction)
        .await?;
        if parent_state == "running" {
            sqlx::query(
                "UPDATE job_batches SET state = 'queued', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
                 WHERE id = ?1 AND state = 'running'",
            )
            .bind(batch_id)
            .execute(&mut *transaction)
            .await?;
        }
    }
    transaction.commit().await?;
    Ok(interrupted.len() as u64)
}

async fn ensure_read_access(
    database: &Database,
    leases: &crate::profile_leases::ProfileLeaseManager,
    workspace_id: &str,
    profile_id: &str,
) -> Result<(), JobQueueError> {
    let selected: Option<String> = sqlx::query_scalar(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(database.pool())
    .await?;
    if selected.as_deref() != Some(workspace_id) {
        return Err(JobQueueError::WorkspaceChanged);
    }
    let profile_status: Option<String> =
        sqlx::query_scalar("SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2")
            .bind(profile_id)
            .bind(workspace_id)
            .fetch_optional(database.pool())
            .await?;
    match profile_status.as_deref() {
        None => return Err(JobQueueError::ProfileNotFound),
        Some("archived") => return Err(JobQueueError::ProfileArchived),
        Some("active") => {}
        _ => return Err(JobQueueError::Database),
    }
    let status = leases
        .status(database, profile_id)
        .await
        .map_err(|_| JobQueueError::WorkerUnavailable)?;
    match browser::validate_read_access(&status) {
        Ok(()) => {}
        Err(browser::BrowserError::ProfileBusy) => return Err(JobQueueError::ProfileBusy),
        Err(_) => return Err(JobQueueError::WorkerUnavailable),
    }
    leases
        .assert_worker_input_allowed(database, profile_id)
        .await
        .map_err(|_| JobQueueError::WorkerUnavailable)
}

async fn claim_batch(
    database: &Database,
    leases: &crate::profile_leases::ProfileLeaseManager,
    workspace_id: &str,
    batch_id: &str,
) -> Result<(String, Vec<QueuedJob>), JobQueueError> {
    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    ensure_workspace(&mut transaction, workspace_id).await?;
    let batch = sqlx::query_as::<_, (String, String)>(
        "SELECT profile_id, state FROM job_batches WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(batch_id)
    .bind(workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(JobQueueError::InvalidReference)?;
    let (profile_id, state) = batch;
    if state != "queued" {
        return Err(JobQueueError::InvalidTransition);
    }
    let profile_status = sqlx::query_scalar::<_, String>(
        "SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&profile_id)
    .bind(workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(JobQueueError::ProfileNotFound)?;
    if profile_status != "active" {
        return Err(JobQueueError::ProfileArchived);
    }
    let lease_is_current_worker: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM profile_leases \
         JOIN browser_sessions ON browser_sessions.profile_id = profile_leases.profile_id \
             AND browser_sessions.owner_id = profile_leases.owner_id \
         WHERE profile_leases.profile_id = ?1 AND profile_leases.owner_id = ?2 \
           AND profile_leases.control_mode = 'worker' \
           AND profile_leases.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
           AND browser_sessions.state = 'running')",
    )
    .bind(&profile_id)
    .bind(leases.owner_id())
    .fetch_one(&mut *transaction)
    .await?;
    if !lease_is_current_worker {
        return Err(JobQueueError::WorkerUnavailable);
    }
    let busy: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM job_batches WHERE profile_id = ?1 AND state = 'running') \
         OR EXISTS(SELECT 1 FROM jobs WHERE profile_id = ?1 AND state = 'running')",
    )
    .bind(&profile_id)
    .fetch_one(&mut *transaction)
    .await?;
    if busy {
        return Err(JobQueueError::ProfileBusy);
    }
    let claimed = sqlx::query(
        "UPDATE job_batches SET state = 'running', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?1 AND workspace_id = ?2 AND state = 'queued' \
           AND NOT EXISTS (SELECT 1 FROM jobs WHERE profile_id = ?3 AND state = 'running')",
    )
    .bind(batch_id)
    .bind(workspace_id)
    .bind(&profile_id)
    .execute(&mut *transaction)
    .await?;
    if claimed.rows_affected() != 1 {
        return Err(JobQueueError::ProfileBusy);
    }
    let jobs = sqlx::query_as::<_, QueuedJob>(
        "SELECT id, profile_id, source_url FROM jobs \
         WHERE batch_id = ?1 AND state = 'queued' ORDER BY ordinal",
    )
    .bind(batch_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok((profile_id, jobs))
}

async fn start_attempt(
    database: &Database,
    leases: &crate::profile_leases::ProfileLeaseManager,
    workspace_id: &str,
    batch_id: &str,
    job: &QueuedJob,
) -> Result<String, JobQueueError> {
    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    ensure_workspace(&mut transaction, workspace_id).await?;
    let live_lease: Option<String> = sqlx::query_scalar(
        "SELECT owner_id FROM profile_leases WHERE profile_id = ?1 AND owner_id = ?2 \
         AND control_mode = 'worker' AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    )
    .bind(&job.profile_id)
    .bind(leases.owner_id())
    .fetch_optional(&mut *transaction)
    .await?;
    let Some(owner_id) = live_lease else {
        return Err(JobQueueError::WorkerUnavailable);
    };
    let updated = sqlx::query(
        "UPDATE jobs SET state = 'running', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?1 AND batch_id = ?2 AND workspace_id = ?3 \
           AND state = 'queued' AND EXISTS (SELECT 1 FROM job_batches \
               WHERE id = ?2 AND state = 'running')",
    )
    .bind(&job.id)
    .bind(batch_id)
    .bind(workspace_id)
    .execute(&mut *transaction)
    .await?;
    if updated.rows_affected() != 1 {
        return Err(JobQueueError::InvalidTransition);
    }
    let attempt: i64 =
        sqlx::query_scalar("SELECT COALESCE(MAX(attempt), 0) + 1 FROM job_runs WHERE job_id = ?1")
            .bind(&job.id)
            .fetch_one(&mut *transaction)
            .await?;
    let run_id = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO job_runs (id, job_id, attempt, lease_owner_id, state, started_at) \
         VALUES (?1, ?2, ?3, ?4, 'running', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    )
    .bind(&run_id)
    .bind(&job.id)
    .bind(attempt)
    .bind(owner_id)
    .execute(&mut *transaction)
    .await?;
    for (ordinal, step_key) in ["navigate", "read", "snapshot"].into_iter().enumerate() {
        sqlx::query(
            "INSERT INTO step_runs (id, job_run_id, ordinal, step_key, state) \
             VALUES (?1, ?2, ?3, ?4, 'queued')",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&run_id)
        .bind(ordinal as i64)
        .bind(step_key)
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await?;
    Ok(run_id)
}

async fn mark_step_running(
    database: &Database,
    run_id: &str,
    step_key: &str,
) -> Result<(), JobQueueError> {
    sqlx::query(
        "UPDATE step_runs SET state = 'running', started_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE job_run_id = ?1 AND step_key = ?2 AND state = 'queued'",
    )
    .bind(run_id)
    .bind(step_key)
    .execute(database.pool())
    .await?;
    Ok(())
}

async fn finish_step(
    database: &Database,
    run_id: &str,
    step_key: &str,
    completeness: Option<&str>,
    byte_count: Option<usize>,
    character_count: Option<usize>,
    error_code: Option<&str>,
) -> Result<(), JobQueueError> {
    let state = if error_code.is_some() {
        "failed"
    } else {
        "succeeded"
    };
    sqlx::query(
        "UPDATE step_runs SET state = ?1, completeness = ?2, result_byte_count = ?3, \
             result_character_count = ?4, error_code = ?5, \
             finished_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE job_run_id = ?6 AND step_key = ?7 AND state = 'running'",
    )
    .bind(state)
    .bind(completeness)
    .bind(byte_count.map(|value| value.min(5_242_880) as i64))
    .bind(character_count.map(|value| value.min(80_000) as i64))
    .bind(error_code)
    .bind(run_id)
    .bind(step_key)
    .execute(database.pool())
    .await?;
    Ok(())
}

async fn fail_unstarted_steps(
    database: &Database,
    run_id: &str,
    error_code: &str,
) -> Result<(), JobQueueError> {
    sqlx::query(
        "UPDATE step_runs SET state = 'interrupted', error_code = ?1, \
             finished_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE job_run_id = ?2 AND state = 'queued'",
    )
    .bind(error_code)
    .bind(run_id)
    .execute(database.pool())
    .await?;
    Ok(())
}

async fn finish_attempt(
    database: &Database,
    workspace_id: &str,
    batch_id: &str,
    job_id: &str,
    run_id: &str,
    error_code: Option<&str>,
) -> Result<(), JobQueueError> {
    let run_state = if error_code.is_some() {
        "failed"
    } else {
        "succeeded"
    };
    let job_state = if error_code.is_some() {
        "failed"
    } else {
        "succeeded"
    };
    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    sqlx::query(
        "UPDATE job_runs SET state = ?1, error_code = ?2, \
             finished_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?3 AND state = 'running'",
    )
    .bind(run_state)
    .bind(error_code)
    .bind(run_id)
    .execute(&mut *transaction)
    .await?;
    sqlx::query(
        "UPDATE jobs SET state = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?2 AND workspace_id = ?3 AND state = 'running'",
    )
    .bind(job_state)
    .bind(job_id)
    .bind(workspace_id)
    .execute(&mut *transaction)
    .await?;
    sqlx::query(
        "UPDATE job_batches SET state = CASE \
             WHEN EXISTS (SELECT 1 FROM jobs WHERE batch_id = ?1 AND state = 'unknown_result') \
                 THEN 'unknown_result' \
             WHEN EXISTS (SELECT 1 FROM jobs WHERE batch_id = ?1 AND state = 'failed') \
                 THEN 'failed' ELSE 'completed' END, \
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?1 AND workspace_id = ?2 AND state = 'running' \
           AND NOT EXISTS (SELECT 1 FROM jobs WHERE batch_id = ?1 AND state IN ('queued', 'running'))",
    )
    .bind(batch_id)
    .bind(workspace_id)
    .execute(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(())
}

fn browser_error_code(error: browser::BrowserError) -> &'static str {
    match error {
        browser::BrowserError::InvalidUrl => "unsupported_source",
        browser::BrowserError::ProfileNotRunning => "profile_not_running",
        browser::BrowserError::ProfileBusy => "profile_busy",
        browser::BrowserError::ProfileNotOwned => "profile_not_owned",
        browser::BrowserError::WorkerInputBlocked => "worker_input_blocked",
        browser::BrowserError::TimedOut => "read_timed_out",
        _ => "read_failed",
    }
}

async fn run_one_job(
    database: &Database,
    runtime: &browser::BrowserRuntime,
    leases: &crate::profile_leases::ProfileLeaseManager,
    workspace_id: &str,
    batch_id: &str,
    job: &QueuedJob,
) -> Result<JobReadOutput, JobQueueError> {
    let run_id = start_attempt(database, leases, workspace_id, batch_id, job).await?;
    let mut output = JobReadOutput {
        job_id: job.id.clone(),
        state: "failed".to_owned(),
        title: None,
        source_url: None,
        visible_text: None,
        aria_snapshot: None,
        completeness: None,
        error_code: None,
    };
    let steps = ["navigate", "read", "snapshot"];
    let mut operation_error = None;
    for step_key in steps {
        mark_step_running(database, &run_id, step_key).await?;
        if let Err(error) =
            ensure_read_access(database, leases, workspace_id, &job.profile_id).await
        {
            let code = match error {
                JobQueueError::WorkspaceChanged => "workspace_changed",
                JobQueueError::ProfileBusy => "profile_busy",
                JobQueueError::ProfileArchived => "profile_archived",
                _ => "worker_unavailable",
            };
            finish_step(database, &run_id, step_key, None, None, None, Some(code)).await?;
            fail_unstarted_steps(database, &run_id, code).await?;
            operation_error = Some(code);
            break;
        }
        let browser_result = match step_key {
            "navigate" => {
                let runtime = runtime.clone();
                let profile_id = job.profile_id.clone();
                let source_url = job.source_url.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    runtime.navigate_profile_page(&profile_id, &source_url)
                })
                .await
                .map_err(|_| browser::BrowserError::OperationFailed)
                .and_then(|result| result)
                .map(|navigation| {
                    output.title = Some(navigation.title);
                    output.source_url = Some(navigation.source_url);
                    output.completeness =
                        Some(format!("{:?}", navigation.completeness).to_ascii_lowercase());
                })
            }
            "read" => {
                let runtime = runtime.clone();
                let profile_id = job.profile_id.clone();
                tauri::async_runtime::spawn_blocking(move || runtime.read_profile_page(&profile_id))
                    .await
                    .map_err(|_| browser::BrowserError::OperationFailed)
                    .and_then(|result| result)
                    .map(|read| {
                        output.title = Some(read.title);
                        output.source_url = Some(read.source_url);
                        output.completeness =
                            Some(format!("{:?}", read.completeness).to_ascii_lowercase());
                        output.visible_text = Some(read.visible_text);
                    })
            }
            "snapshot" => {
                let runtime = runtime.clone();
                let profile_id = job.profile_id.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    runtime.snapshot_profile_page(&profile_id)
                })
                .await
                .map_err(|_| browser::BrowserError::OperationFailed)
                .and_then(|result| result)
                .map(|snapshot| {
                    output.title = Some(snapshot.title);
                    output.source_url = Some(snapshot.source_url);
                    output.completeness =
                        Some(format!("{:?}", snapshot.completeness).to_ascii_lowercase());
                    output.aria_snapshot = Some(snapshot.aria_snapshot);
                })
            }
            _ => unreachable!("step keys are fixed"),
        };
        match browser_result {
            Ok(()) => {
                let (byte_count, character_count) = match step_key {
                    "read" => output
                        .visible_text
                        .as_ref()
                        .map(|text| (text.len(), text.chars().count())),
                    "snapshot" => output
                        .aria_snapshot
                        .as_ref()
                        .map(|text| (text.len(), text.chars().count())),
                    _ => None,
                }
                .map_or((None, None), |(bytes, chars)| (Some(bytes), Some(chars)));
                finish_step(
                    database,
                    &run_id,
                    step_key,
                    output.completeness.as_deref(),
                    byte_count,
                    character_count,
                    None,
                )
                .await?;
            }
            Err(error) => {
                let code = browser_error_code(error);
                finish_step(database, &run_id, step_key, None, None, None, Some(code)).await?;
                fail_unstarted_steps(database, &run_id, code).await?;
                operation_error = Some(code);
                break;
            }
        }
    }
    output.state = if operation_error.is_some() {
        "failed".to_owned()
    } else {
        "succeeded".to_owned()
    };
    output.error_code = operation_error.map(str::to_owned);
    finish_attempt(
        database,
        workspace_id,
        batch_id,
        &job.id,
        &run_id,
        operation_error,
    )
    .await?;
    Ok(output)
}

async fn batch_state(
    database: &Database,
    workspace_id: &str,
    batch_id: &str,
) -> Result<String, JobQueueError> {
    sqlx::query_scalar::<_, String>(
        "SELECT state FROM job_batches WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(batch_id)
    .bind(workspace_id)
    .fetch_optional(database.pool())
    .await?
    .ok_or(JobQueueError::InvalidReference)
}

pub(crate) async fn run_job_batch(
    database: &Database,
    runtime: &browser::BrowserRuntime,
    leases: &crate::profile_leases::ProfileLeaseManager,
    workspace_id: &str,
    batch_id: &str,
) -> Result<JobBatchRunResult, JobQueueError> {
    let workspace_id = validate_uuid(workspace_id)?;
    let batch_id = validate_uuid(batch_id)?;
    let (profile_id, _) = {
        let mut transaction = database.pool().begin().await?;
        ensure_workspace(&mut transaction, &workspace_id).await?;
        let profile_id = sqlx::query_scalar::<_, String>(
            "SELECT profile_id FROM job_batches WHERE id = ?1 AND workspace_id = ?2",
        )
        .bind(&batch_id)
        .bind(&workspace_id)
        .fetch_optional(&mut *transaction)
        .await?
        .ok_or(JobQueueError::InvalidReference)?;
        transaction.commit().await?;
        (profile_id, ())
    };
    ensure_read_access(database, leases, &workspace_id, &profile_id).await?;
    let (_, jobs) = claim_batch(database, leases, &workspace_id, &batch_id).await?;
    let mut results = Vec::with_capacity(jobs.len());
    for job in jobs {
        if batch_state(database, &workspace_id, &batch_id).await? != "running" {
            break;
        }
        match run_one_job(database, runtime, leases, &workspace_id, &batch_id, &job).await {
            Ok(result) => results.push(result),
            Err(JobQueueError::WorkerUnavailable | JobQueueError::ProfileBusy) => {
                let mut transaction = database.pool().begin().await?;
                acquire_write_lock(&mut transaction).await?;
                sqlx::query(
                    "UPDATE job_batches SET state = 'queued', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
                     WHERE id = ?1 AND state = 'running' \
                       AND NOT EXISTS (SELECT 1 FROM jobs WHERE batch_id = ?1 AND state = 'running')",
                )
                .bind(&batch_id)
                .execute(&mut *transaction)
                .await?;
                transaction.commit().await?;
                return Err(JobQueueError::WorkerUnavailable);
            }
            Err(error) => return Err(error),
        }
    }
    let mut transaction = database.pool().begin().await?;
    let batch = batch_summary(&mut transaction, &workspace_id, &batch_id).await?;
    transaction.commit().await?;
    Ok(JobBatchRunResult { batch, results })
}

#[cfg(test)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SimulatedWriteState {
    Ready,
    UnknownResult,
}

#[cfg(test)]
struct SimulatedWriteAdapter;

#[cfg(test)]
impl SimulatedWriteAdapter {
    fn timeout(&self, _state: SimulatedWriteState) -> SimulatedWriteState {
        SimulatedWriteState::UnknownResult
    }

    fn can_retry(&self, state: SimulatedWriteState) -> bool {
        state != SimulatedWriteState::UnknownResult
    }
}

#[cfg(test)]
mod tests {
    use super::{
        CreateReadBatchRequest, JobQueueError, cancel_job_batch, create_profile_read_batch,
        pause_job_batch, recover_interrupted_reads, resume_job_batch,
        validate_persistable_read_url,
    };
    use crate::{
        database::Database,
        profile_leases::{ControlMode, ProfileLeaseManager},
        profiles::{archive_profile, create_profile},
        workspace::{create_workspace, select_workspace},
    };
    use std::{
        fs,
        path::{Path, PathBuf},
        time::{SystemTime, UNIX_EPOCH},
    };

    struct TempDirectory(PathBuf);

    impl TempDirectory {
        fn new(label: &str) -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock is after Unix epoch")
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "social-agent-studio-job-queue-{label}-{}-{nonce}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("create isolated test directory");
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn request(
        workspace_id: &str,
        profile_id: &str,
        key: &str,
        urls: &[&str],
    ) -> CreateReadBatchRequest {
        CreateReadBatchRequest {
            workspace_id: workspace_id.to_owned(),
            profile_id: profile_id.to_owned(),
            name: "Read batch".to_owned(),
            idempotency_key: key.to_owned(),
            source_urls: urls.iter().map(|url| (*url).to_owned()).collect(),
        }
    }

    async fn seed_running_attempt(
        database: &Database,
        batch_id: &str,
        job_id: &str,
        parent_state: &str,
        job_state: &str,
        lease_owner_id: &str,
    ) {
        sqlx::query("UPDATE job_batches SET state = ?1 WHERE id = ?2")
            .bind(parent_state)
            .bind(batch_id)
            .execute(database.pool())
            .await
            .expect("set batch state");
        sqlx::query("UPDATE jobs SET state = ?1 WHERE id = ?2")
            .bind(job_state)
            .bind(job_id)
            .execute(database.pool())
            .await
            .expect("set job state");
        let run_id = uuid::Uuid::new_v4().to_string();
        let attempt: i64 = sqlx::query_scalar(
            "SELECT COALESCE(MAX(attempt), 0) + 1 FROM job_runs WHERE job_id = ?1",
        )
        .bind(job_id)
        .fetch_one(database.pool())
        .await
        .expect("read attempt number");
        sqlx::query(
            "INSERT INTO job_runs (id, job_id, attempt, lease_owner_id, state, started_at) \
             VALUES (?1, ?2, ?3, ?4, 'running', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        )
        .bind(&run_id)
        .bind(job_id)
        .bind(attempt)
        .bind(lease_owner_id)
        .execute(database.pool())
        .await
        .expect("insert running attempt");
        for (ordinal, step_key) in ["navigate", "read", "snapshot"].into_iter().enumerate() {
            sqlx::query(
                "INSERT INTO step_runs (id, job_run_id, ordinal, step_key, state) \
                 VALUES (?1, ?2, ?3, ?4, 'queued')",
            )
            .bind(uuid::Uuid::new_v4().to_string())
            .bind(&run_id)
            .bind(ordinal as i64)
            .bind(step_key)
            .execute(database.pool())
            .await
            .expect("insert queued step");
        }
    }

    #[test]
    fn persisted_urls_reject_credentials_fragments_and_sensitive_query_keys() {
        let accepted = "https://www.facebook.com/groups/123?view=posts";
        assert_eq!(
            validate_persistable_read_url(accepted),
            Ok(accepted.to_owned())
        );
        for rejected in [
            "https://person@example.com/groups/123",
            "https://www.facebook.com/groups/123#message",
            "https://www.facebook.com/groups/123?access_token=private",
            "https://www.facebook.com/groups/123?auth_code=private",
            "https://www.facebook.com/groups/123?session_id=private",
            "https://www.facebook.com/groups/123?jwt=private",
            "https://www.facebook.com/groups/123?bearer=private",
            "https://www.facebook.com/groups/123?ticket=private",
        ] {
            assert!(
                matches!(
                    validate_persistable_read_url(rejected),
                    Err(JobQueueError::InvalidSourceUrl)
                ),
                "URL with private material must be rejected: {rejected}"
            );
        }
    }

    #[test]
    fn user_queue_actions_are_audited_without_duplicate_idempotent_creates() {
        let temp = TempDirectory::new("idempotency");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let workspace = create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Profile")
                .await
                .expect("create profile");
            let idempotency_key = "7f98a145-eaec-4e47-a995-8c22907f6425";
            let first = create_profile_read_batch(
                &database,
                request(
                    &workspace.id,
                    &profile.id,
                    idempotency_key,
                    &["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("create batch");
            let replay = create_profile_read_batch(
                &database,
                request(
                    &workspace.id,
                    &profile.id,
                    idempotency_key,
                    &["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("replay idempotent request");
            assert_eq!(first.id, replay.id);
            assert_eq!(replay.jobs.len(), 1);

            let create_audit_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM audit_logs WHERE batch_id = ?1 AND action = 'batch_created'",
            )
            .bind(&first.id)
            .fetch_one(database.pool())
            .await
            .expect("count create audit rows");
            assert_eq!(create_audit_count, 1, "idempotent create is audited once");

            pause_job_batch(&database, &workspace.id, &first.id)
                .await
                .expect("pause batch");
            resume_job_batch(&database, &workspace.id, &first.id)
                .await
                .expect("resume batch");
            cancel_job_batch(&database, &workspace.id, &first.id)
                .await
                .expect("cancel batch");
            assert_eq!(
                create_profile_read_batch(
                    &database,
                    request(
                        &workspace.id,
                        &profile.id,
                        idempotency_key,
                        &["https://www.facebook.com/groups/456"],
                    ),
                )
                .await,
                Err(JobQueueError::IdempotencyConflict)
            );

            let actions: Vec<String> =
                sqlx::query_scalar("SELECT action FROM audit_logs WHERE batch_id = ?1 ORDER BY id")
                    .bind(&first.id)
                    .fetch_all(database.pool())
                    .await
                    .expect("read audit actions");
            assert_eq!(
                actions,
                [
                    "batch_created",
                    "batch_paused",
                    "batch_resumed",
                    "batch_cancelled"
                ]
            );
            let audit_columns: Vec<String> =
                sqlx::query_scalar("SELECT name FROM pragma_table_info('audit_logs')")
                    .fetch_all(database.pool())
                    .await
                    .expect("read audit table columns");
            assert!(!audit_columns.iter().any(|column| matches!(
                column.as_str(),
                "payload" | "page_text" | "source_url" | "cookie" | "secret"
            )));
        });
    }

    #[test]
    fn uppercase_workspace_uuid_creates_audit_with_canonical_id() {
        let temp = TempDirectory::new("uppercase-workspace-audit");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let workspace = create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Profile")
                .await
                .expect("create profile");
            let uppercase_workspace_id = workspace.id.to_uppercase();
            let batch = create_profile_read_batch(
                &database,
                request(
                    &uppercase_workspace_id,
                    &profile.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6440",
                    &["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("uppercase UUID spelling remains valid");
            let audited_workspace_id: String = sqlx::query_scalar(
                "SELECT workspace_id FROM audit_logs WHERE batch_id = ?1 AND action = 'batch_created'",
            )
            .bind(&batch.id)
            .fetch_one(database.pool())
            .await
            .expect("read canonical audit workspace");
            assert_eq!(audited_workspace_id, workspace.id);
        });
    }

    #[test]
    fn database_constraints_reject_write_kind_cross_profile_links_and_duplicate_runners() {
        let temp = TempDirectory::new("schema-constraints");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let workspace_a = create_workspace(&database, "Workspace A", "UTC", "en")
                .await
                .expect("create workspace A");
            let profile_a = create_profile(&database, "Profile A")
                .await
                .expect("create profile A");
            let batch_a = create_profile_read_batch(
                &database,
                request(
                    &workspace_a.id,
                    &profile_a.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6442",
                    &["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("create first batch");
            let workspace_b = create_workspace(&database, "Workspace B", "UTC", "en")
                .await
                .expect("create workspace B");
            let profile_b = create_profile(&database, "Profile B")
                .await
                .expect("create profile B");
            let batch_b = create_profile_read_batch(
                &database,
                request(
                    &workspace_b.id,
                    &profile_b.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6443",
                    &["https://www.facebook.com/groups/456"],
                ),
            )
            .await
            .expect("create second batch");

            let write_kind = sqlx::query("UPDATE jobs SET kind = 'write' WHERE id = ?1")
                .bind(&batch_a.jobs[0].id)
                .execute(database.pool())
                .await;
            assert!(
                write_kind.is_err(),
                "the schema permits only profile_read jobs"
            );

            let cross_profile =
                sqlx::query("UPDATE jobs SET workspace_id = ?1, profile_id = ?2 WHERE id = ?3")
                    .bind(&workspace_b.id)
                    .bind(&profile_b.id)
                    .bind(&batch_a.jobs[0].id)
                    .execute(database.pool())
                    .await;
            assert!(
                cross_profile.is_err(),
                "composite ownership foreign keys must reject cross-profile linkage"
            );

            sqlx::query("UPDATE jobs SET state = 'running' WHERE id = ?1")
                .bind(&batch_a.jobs[0].id)
                .execute(database.pool())
                .await
                .expect("mark first profile job running");
            let second_running_job = sqlx::query("UPDATE jobs SET state = 'running' WHERE id = ?1")
                .bind(&batch_b.jobs[0].id)
                .execute(database.pool())
                .await;
            assert!(
                second_running_job.is_ok(),
                "different profiles may run independently"
            );

            select_workspace(&database, &workspace_a.id)
                .await
                .expect("select workspace A");
            let batch_c = create_profile_read_batch(
                &database,
                request(
                    &workspace_a.id,
                    &profile_a.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6444",
                    &["https://www.facebook.com/groups/789"],
                ),
            )
            .await
            .expect("create another batch for profile A");
            sqlx::query("UPDATE job_batches SET state = 'running' WHERE id = ?1")
                .bind(&batch_a.id)
                .execute(database.pool())
                .await
                .expect("mark first profile batch running");
            let second_running_batch =
                sqlx::query("UPDATE job_batches SET state = 'running' WHERE id = ?1")
                    .bind(&batch_c.id)
                    .execute(database.pool())
                    .await;
            assert!(
                second_running_batch.is_err(),
                "one running batch is allowed per profile"
            );
            let second_running_job = sqlx::query("UPDATE jobs SET state = 'running' WHERE id = ?1")
                .bind(&batch_c.jobs[0].id)
                .execute(database.pool())
                .await;
            assert!(
                second_running_job.is_err(),
                "one running job is allowed per profile"
            );
        });
    }

    #[test]
    fn queue_state_transitions_pause_resume_and_cancel_queued_work() {
        let temp = TempDirectory::new("transitions");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let workspace = create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Profile")
                .await
                .expect("create profile");
            let batch = create_profile_read_batch(
                &database,
                request(
                    &workspace.id,
                    &profile.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6426",
                    &["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("enqueue batch");
            assert_eq!(
                pause_job_batch(&database, &workspace.id, &batch.id)
                    .await
                    .expect("pause queued batch")
                    .state,
                "paused"
            );
            assert_eq!(
                resume_job_batch(&database, &workspace.id, &batch.id)
                    .await
                    .expect("resume queued batch")
                    .state,
                "queued"
            );
            assert_eq!(
                cancel_job_batch(&database, &workspace.id, &batch.id)
                    .await
                    .expect("cancel queued batch")
                    .state,
                "cancelled"
            );
            assert_eq!(
                resume_job_batch(&database, &workspace.id, &batch.id).await,
                Err(JobQueueError::InvalidTransition)
            );
        });
    }

    #[test]
    fn cancelling_a_paused_batch_cancels_its_paused_jobs() {
        let temp = TempDirectory::new("cancel-paused");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let workspace = create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Profile")
                .await
                .expect("create profile");
            let batch = create_profile_read_batch(
                &database,
                request(
                    &workspace.id,
                    &profile.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6438",
                    &[
                        "https://www.facebook.com/groups/123",
                        "https://www.facebook.com/groups/456",
                    ],
                ),
            )
            .await
            .expect("enqueue batch");
            pause_job_batch(&database, &workspace.id, &batch.id)
                .await
                .expect("pause batch");
            let cancelled = cancel_job_batch(&database, &workspace.id, &batch.id)
                .await
                .expect("cancel paused batch");
            assert_eq!(cancelled.state, "cancelled");
            assert!(cancelled.jobs.iter().all(|job| job.state == "cancelled"));
        });
    }

    #[test]
    fn batch_size_and_duplicate_url_boundaries_are_enforced() {
        let temp = TempDirectory::new("bounds");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let workspace = create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Profile")
                .await
                .expect("create profile");
            let key = "7f98a145-eaec-4e47-a995-8c22907f6427";
            assert_eq!(
                create_profile_read_batch(&database, request(&workspace.id, &profile.id, key, &[]))
                    .await,
                Err(JobQueueError::InvalidBatchSize)
            );
            assert_eq!(
                create_profile_read_batch(
                    &database,
                    request(
                        &workspace.id,
                        &profile.id,
                        key,
                        &[
                            "https://www.facebook.com/groups/123",
                            "https://www.facebook.com/groups/123"
                        ],
                    ),
                )
                .await,
                Err(JobQueueError::DuplicateSourceUrl)
            );
        });
    }

    #[test]
    fn workspace_scope_is_checked_against_the_current_selection() {
        let temp = TempDirectory::new("workspace-scope");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let workspace_a = create_workspace(&database, "Workspace A", "UTC", "en")
                .await
                .expect("create workspace A");
            let profile_a = create_profile(&database, "Profile A")
                .await
                .expect("create profile A");
            let workspace_b = create_workspace(&database, "Workspace B", "UTC", "en")
                .await
                .expect("create workspace B");
            assert_eq!(
                create_profile_read_batch(
                    &database,
                    request(
                        &workspace_a.id,
                        &profile_a.id,
                        "7f98a145-eaec-4e47-a995-8c22907f6428",
                        &["https://www.facebook.com/groups/123"],
                    ),
                )
                .await,
                Err(JobQueueError::WorkspaceChanged)
            );
            assert_eq!(
                create_profile_read_batch(
                    &database,
                    request(
                        &workspace_b.id,
                        &profile_a.id,
                        "7f98a145-eaec-4e47-a995-8c22907f6439",
                        &["https://www.facebook.com/groups/123"],
                    ),
                )
                .await,
                Err(JobQueueError::ProfileNotFound),
                "a profile from workspace A cannot be queued in workspace B"
            );
            select_workspace(&database, &workspace_b.id)
                .await
                .expect("keep workspace B selected");
        });
    }

    #[test]
    fn read_jobs_require_active_profile_and_current_owned_worker_lease() {
        let temp = TempDirectory::new("worker-access");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let workspace = create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Profile")
                .await
                .expect("create profile");
            let owner = ProfileLeaseManager::new();
            let other_owner = ProfileLeaseManager::new();

            assert_eq!(
                super::ensure_read_access(&database, &owner, &workspace.id, &profile.id).await,
                Err(JobQueueError::WorkerUnavailable),
                "a closed profile cannot execute reads"
            );
            owner
                .claim_open(&database, &profile.id)
                .await
                .expect("claim profile");
            owner
                .mark_running(&database, &profile.id)
                .await
                .expect("start profile");
            assert_eq!(
                super::ensure_read_access(&database, &owner, &workspace.id, &profile.id).await,
                Ok(())
            );
            assert_eq!(
                super::ensure_read_access(&database, &other_owner, &workspace.id, &profile.id)
                    .await,
                Err(JobQueueError::ProfileBusy),
                "a foreign-owned profile cannot execute reads"
            );

            owner
                .set_control_mode(&database, &profile.id, ControlMode::Paused)
                .await
                .expect("pause worker input");
            assert_eq!(
                super::ensure_read_access(&database, &owner, &workspace.id, &profile.id).await,
                Err(JobQueueError::WorkerUnavailable),
                "paused worker control cannot execute reads"
            );
            owner
                .set_control_mode(&database, &profile.id, ControlMode::Manual)
                .await
                .expect("take manual control");
            assert_eq!(
                super::ensure_read_access(&database, &owner, &workspace.id, &profile.id).await,
                Err(JobQueueError::WorkerUnavailable),
                "manual control cannot execute reads"
            );
            owner
                .set_control_mode(&database, &profile.id, ControlMode::Worker)
                .await
                .expect("restore worker control");
            owner
                .stop(&database, &profile.id)
                .await
                .expect("close profile");
            assert_eq!(
                super::ensure_read_access(&database, &owner, &workspace.id, &profile.id).await,
                Err(JobQueueError::WorkerUnavailable),
                "a closed profile cannot execute reads"
            );

            archive_profile(&database, &profile.id)
                .await
                .expect("archive profile");
            assert_eq!(
                create_profile_read_batch(
                    &database,
                    request(
                        &workspace.id,
                        &profile.id,
                        "7f98a145-eaec-4e47-a995-8c22907f6440",
                        &["https://www.facebook.com/groups/123"],
                    ),
                )
                .await,
                Err(JobQueueError::ProfileArchived),
                "archived profiles cannot queue read work"
            );
        });
    }

    #[test]
    fn test_only_simulated_write_timeout_is_terminal_unknown_result() {
        let adapter = super::SimulatedWriteAdapter;
        let state = adapter.timeout(super::SimulatedWriteState::Ready);
        assert_eq!(state, super::SimulatedWriteState::UnknownResult);
        assert!(!adapter.can_retry(state));
    }

    #[test]
    fn queue_schema_stores_no_page_content_or_credentials() {
        let temp = TempDirectory::new("safe-columns");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            for table in ["job_batches", "jobs", "job_runs", "step_runs"] {
                let columns: Vec<String> =
                    sqlx::query_scalar("SELECT name FROM pragma_table_info(?1)")
                        .bind(table)
                        .fetch_all(database.pool())
                        .await
                        .expect("read queue table columns");
                for forbidden in [
                    "visible_text",
                    "aria_snapshot",
                    "screenshot",
                    "cookie",
                    "token",
                ] {
                    assert!(
                        !columns.iter().any(|column| column.contains(forbidden)),
                        "{table} must not persist {forbidden}"
                    );
                }
            }
            let job_kind_check: String = sqlx::query_scalar(
                "SELECT sql FROM sqlite_master WHERE type='table' AND name='jobs'",
            )
            .fetch_one(database.pool())
            .await
            .expect("read jobs table definition");
            assert!(job_kind_check.contains("kind = 'profile_read'"));
            assert!(!job_kind_check.contains("'write'"));
        });
    }

    #[test]
    fn recovery_does_not_touch_anything_without_running_jobs() {
        let temp = TempDirectory::new("recovery-empty");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            assert_eq!(
                recover_interrupted_reads(&database)
                    .await
                    .expect("recover empty queue"),
                0
            );
        });
    }

    #[test]
    fn two_pools_racing_for_a_batch_have_one_claim_winner_and_block_other_batch() {
        let temp = TempDirectory::new("claim-race");
        tauri::async_runtime::block_on(async {
            let path = temp.path().join("workspace.sqlite3");
            let database = Database::open(&path).await.expect("open primary database");
            let other_pool = Database::open(&path).await.expect("open second pool");
            let workspace = create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Profile")
                .await
                .expect("create profile");
            let leases = ProfileLeaseManager::new();
            leases
                .claim_open(&database, &profile.id)
                .await
                .expect("claim profile lease");
            leases
                .mark_running(&database, &profile.id)
                .await
                .expect("mark browser running");
            let first = create_profile_read_batch(
                &database,
                request(
                    &workspace.id,
                    &profile.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6431",
                    &["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("enqueue first batch");
            let second = create_profile_read_batch(
                &database,
                request(
                    &workspace.id,
                    &profile.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6432",
                    &["https://www.facebook.com/groups/456"],
                ),
            )
            .await
            .expect("enqueue second batch");

            let (left, right) = tokio::join!(
                super::claim_batch(&database, &leases, &workspace.id, &first.id),
                super::claim_batch(&other_pool, &leases, &workspace.id, &first.id),
            );
            assert_ne!(
                left.is_ok(),
                right.is_ok(),
                "only one concurrent claim may win"
            );
            let loser = if left.is_err() { left } else { right };
            assert!(matches!(
                loser,
                Err(JobQueueError::InvalidTransition | JobQueueError::ProfileBusy)
            ));
            assert!(
                matches!(
                    super::claim_batch(&other_pool, &leases, &workspace.id, &second.id).await,
                    Err(JobQueueError::ProfileBusy)
                ),
                "another batch stays queued while the profile has a running batch"
            );
        });
    }

    #[test]
    fn second_batch_waits_for_inflight_read_and_pause_survives_completion() {
        let temp = TempDirectory::new("pause-inflight");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let workspace = create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Profile")
                .await
                .expect("create profile");
            let leases = ProfileLeaseManager::new();
            leases
                .claim_open(&database, &profile.id)
                .await
                .expect("claim profile lease");
            leases
                .mark_running(&database, &profile.id)
                .await
                .expect("mark browser running");
            let first = create_profile_read_batch(
                &database,
                request(
                    &workspace.id,
                    &profile.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6435",
                    &["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("enqueue first batch");
            let second = create_profile_read_batch(
                &database,
                request(
                    &workspace.id,
                    &profile.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6436",
                    &["https://www.facebook.com/groups/456"],
                ),
            )
            .await
            .expect("enqueue second batch");
            let (_, first_jobs) = super::claim_batch(&database, &leases, &workspace.id, &first.id)
                .await
                .expect("claim first batch");
            let run_id =
                super::start_attempt(&database, &leases, &workspace.id, &first.id, &first_jobs[0])
                    .await
                    .expect("begin in-flight read");
            assert_eq!(
                pause_job_batch(&database, &workspace.id, &first.id)
                    .await
                    .expect("pause in-flight batch")
                    .state,
                "paused"
            );
            assert!(matches!(
                resume_job_batch(&database, &workspace.id, &first.id).await,
                Err(JobQueueError::ProfileBusy)
            ));
            assert!(matches!(
                super::claim_batch(&database, &leases, &workspace.id, &second.id).await,
                Err(JobQueueError::ProfileBusy)
            ));

            super::finish_attempt(
                &database,
                &workspace.id,
                &first.id,
                &first_jobs[0].id,
                &run_id,
                None,
            )
            .await
            .expect("finish the safe in-flight read boundary");
            let batch_state = super::batch_state(&database, &workspace.id, &first.id)
                .await
                .expect("read paused state");
            let job_state: String = sqlx::query_scalar("SELECT state FROM jobs WHERE id = ?1")
                .bind(&first_jobs[0].id)
                .fetch_one(database.pool())
                .await
                .expect("read finished job state");
            assert_eq!(batch_state, "paused", "completion must not overwrite pause");
            assert_eq!(
                job_state, "succeeded",
                "the in-flight read reaches its boundary"
            );
            assert_eq!(
                resume_job_batch(&database, &workspace.id, &first.id)
                    .await
                    .expect("resume after boundary")
                    .state,
                "queued"
            );
            assert!(
                super::claim_batch(&database, &leases, &workspace.id, &second.id)
                    .await
                    .is_ok(),
                "a different batch can start after the read reaches its boundary"
            );
        });
    }

    #[test]
    fn cancel_state_survives_inflight_read_completion() {
        let temp = TempDirectory::new("cancel-inflight");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let workspace = create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Profile")
                .await
                .expect("create profile");
            let leases = ProfileLeaseManager::new();
            leases
                .claim_open(&database, &profile.id)
                .await
                .expect("claim profile lease");
            leases
                .mark_running(&database, &profile.id)
                .await
                .expect("mark browser running");
            let batch = create_profile_read_batch(
                &database,
                request(
                    &workspace.id,
                    &profile.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6437",
                    &["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("enqueue batch");
            let next_batch = create_profile_read_batch(
                &database,
                request(
                    &workspace.id,
                    &profile.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6445",
                    &["https://www.facebook.com/groups/456"],
                ),
            )
            .await
            .expect("enqueue a second batch for the profile");
            let (_, jobs) = super::claim_batch(&database, &leases, &workspace.id, &batch.id)
                .await
                .expect("claim batch");
            let run_id =
                super::start_attempt(&database, &leases, &workspace.id, &batch.id, &jobs[0])
                    .await
                    .expect("begin in-flight read");
            cancel_job_batch(&database, &workspace.id, &batch.id)
                .await
                .expect("cancel in-flight batch");
            assert!(matches!(
                super::claim_batch(&database, &leases, &workspace.id, &next_batch.id).await,
                Err(JobQueueError::ProfileBusy)
            ));
            super::finish_attempt(
                &database,
                &workspace.id,
                &batch.id,
                &jobs[0].id,
                &run_id,
                None,
            )
            .await
            .expect("finish read boundary");
            let state = super::batch_state(&database, &workspace.id, &batch.id)
                .await
                .expect("read cancelled state");
            assert_eq!(state, "cancelled", "completion must not overwrite cancel");
        });
    }

    #[test]
    fn restart_recovery_requeues_running_jobs_and_preserves_paused_cancelled_parents() {
        let temp = TempDirectory::new("recovery-states");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let workspace = create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Profile")
                .await
                .expect("create profile");
            let batch = create_profile_read_batch(
                &database,
                request(
                    &workspace.id,
                    &profile.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6433",
                    &["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("enqueue batch");
            let job_id = batch.jobs[0].id.clone();
            let stale_owner = "99999999-9999-4999-8999-999999999999";
            let previous_lease_owner = ProfileLeaseManager::new();
            previous_lease_owner
                .claim_open(&database, &profile.id)
                .await
                .expect("create previous worker lease");
            previous_lease_owner
                .mark_running(&database, &profile.id)
                .await
                .expect("mark previous profile worker running");
            sqlx::query(
                "UPDATE profile_leases SET expires_at = '2000-01-01T00:00:00.000Z' \
                 WHERE profile_id = ?1",
            )
            .bind(&profile.id)
            .execute(database.pool())
            .await
            .expect("expire previous worker lease");
            previous_lease_owner
                .reconcile_expired(&database)
                .await
                .expect("reconcile expired lease at startup");

            seed_running_attempt(
                &database,
                &batch.id,
                &job_id,
                "running",
                "running",
                stale_owner,
            )
            .await;
            assert_eq!(
                recover_interrupted_reads(&database)
                    .await
                    .expect("recover running"),
                1
            );
            let (batch_state, job_state, run_state): (String, String, String) = sqlx::query_as(
                "SELECT job_batches.state, jobs.state, job_runs.state FROM job_batches \
                 JOIN jobs ON jobs.batch_id = job_batches.id \
                 JOIN job_runs ON job_runs.job_id = jobs.id WHERE job_batches.id = ?1 \
                 ORDER BY job_runs.attempt DESC LIMIT 1",
            )
            .bind(&batch.id)
            .fetch_one(database.pool())
            .await
            .expect("read recovered running state");
            assert_eq!(
                (batch_state.as_str(), job_state.as_str(), run_state.as_str()),
                ("queued", "queued", "interrupted")
            );

            seed_running_attempt(
                &database,
                &batch.id,
                &job_id,
                "paused",
                "running",
                stale_owner,
            )
            .await;
            assert_eq!(
                recover_interrupted_reads(&database)
                    .await
                    .expect("recover paused"),
                1
            );
            let states: (String, String) = sqlx::query_as(
                "SELECT job_batches.state, jobs.state FROM job_batches JOIN jobs ON jobs.batch_id = job_batches.id WHERE job_batches.id = ?1",
            )
            .bind(&batch.id)
            .fetch_one(database.pool())
            .await
            .expect("read recovered paused state");
            assert_eq!(states, ("paused".to_owned(), "paused".to_owned()));

            seed_running_attempt(
                &database,
                &batch.id,
                &job_id,
                "cancelled",
                "running",
                stale_owner,
            )
            .await;
            assert_eq!(
                recover_interrupted_reads(&database)
                    .await
                    .expect("recover cancelled"),
                1
            );
            let states: (String, String) = sqlx::query_as(
                "SELECT job_batches.state, jobs.state FROM job_batches JOIN jobs ON jobs.batch_id = job_batches.id WHERE job_batches.id = ?1",
            )
            .bind(&batch.id)
            .fetch_one(database.pool())
            .await
            .expect("read recovered cancelled state");
            assert_eq!(states, ("cancelled".to_owned(), "cancelled".to_owned()));

            seed_running_attempt(
                &database,
                &batch.id,
                &job_id,
                "completed",
                "running",
                stale_owner,
            )
            .await;
            assert_eq!(
                recover_interrupted_reads(&database)
                    .await
                    .expect("recover terminal parent"),
                1
            );
            let states: (String, String) = sqlx::query_as(
                "SELECT job_batches.state, jobs.state FROM job_batches JOIN jobs ON jobs.batch_id = job_batches.id WHERE job_batches.id = ?1",
            )
            .bind(&batch.id)
            .fetch_one(database.pool())
            .await
            .expect("read terminal-state recovery");
            assert_eq!(states, ("completed".to_owned(), "failed".to_owned()));
        });
    }

    #[test]
    fn restart_recovery_keeps_running_attempt_when_any_owner_has_live_lease() {
        let temp = TempDirectory::new("recovery-live-lease");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let workspace = create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Profile")
                .await
                .expect("create profile");
            let live_lease_owner = ProfileLeaseManager::new();
            live_lease_owner
                .claim_open(&database, &profile.id)
                .await
                .expect("claim live lease");
            live_lease_owner
                .mark_running(&database, &profile.id)
                .await
                .expect("run browser");
            let batch = create_profile_read_batch(
                &database,
                request(
                    &workspace.id,
                    &profile.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6434",
                    &["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("enqueue batch");
            let job_id = batch.jobs[0].id.clone();
            seed_running_attempt(
                &database,
                &batch.id,
                &job_id,
                "running",
                "running",
                "99999999-9999-4999-8999-999999999998",
            )
            .await;
            assert_eq!(
                recover_interrupted_reads(&database)
                    .await
                    .expect("recover with live lease"),
                0
            );
            let (batch_state, job_state): (String, String) = sqlx::query_as(
                "SELECT job_batches.state, jobs.state FROM job_batches JOIN jobs ON jobs.batch_id = job_batches.id WHERE job_batches.id = ?1",
            )
            .bind(&batch.id)
            .fetch_one(database.pool())
            .await
            .expect("read still-running state");
            assert_eq!(batch_state, "running");
            assert_eq!(job_state, "running");
        });
    }

    #[test]
    fn recovery_serializes_with_a_concurrent_profile_lease_claim() {
        let temp = TempDirectory::new("recovery-lease-race");
        tauri::async_runtime::block_on(async {
            let path = temp.path().join("workspace.sqlite3");
            let database = Database::open(&path).await.expect("open primary database");
            let other_pool = Database::open(&path).await.expect("open second pool");
            let workspace = create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Profile")
                .await
                .expect("create profile");
            let batch = create_profile_read_batch(
                &database,
                request(
                    &workspace.id,
                    &profile.id,
                    "7f98a145-eaec-4e47-a995-8c22907f6441",
                    &["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("enqueue batch");
            seed_running_attempt(
                &database,
                &batch.id,
                &batch.jobs[0].id,
                "running",
                "running",
                "99999999-9999-4999-8999-999999999997",
            )
            .await;
            let new_owner = ProfileLeaseManager::new();
            let (recovered, lease_claimed) = tokio::join!(
                recover_interrupted_reads(&database),
                new_owner.claim_open(&other_pool, &profile.id),
            );
            let recovered = recovered.expect("recover or observe the lease");
            lease_claimed.expect("claim profile lease");
            assert!(matches!(recovered, 0 | 1));
            let (batch_state, job_state, live_lease): (String, String, bool) = sqlx::query_as(
                "SELECT job_batches.state, jobs.state, EXISTS(SELECT 1 FROM profile_leases \
                 WHERE profile_id = jobs.profile_id AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
                 FROM job_batches JOIN jobs ON jobs.batch_id = job_batches.id WHERE job_batches.id = ?1",
            )
            .bind(&batch.id)
            .fetch_one(database.pool())
            .await
            .expect("read serialized queue and lease state");
            assert!(live_lease, "the new live lease must be preserved");
            if recovered == 1 {
                assert_eq!(
                    (batch_state.as_str(), job_state.as_str()),
                    ("queued", "queued")
                );
            } else {
                assert_eq!(
                    (batch_state.as_str(), job_state.as_str()),
                    ("running", "running")
                );
            }
        });
    }
}
