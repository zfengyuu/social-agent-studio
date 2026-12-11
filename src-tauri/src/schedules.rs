use chrono::{
    DateTime, Duration, LocalResult, NaiveDateTime, Offset, SecondsFormat, TimeZone, Utc,
};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Sqlite, Transaction};
use std::{error::Error, fmt};
use uuid::Uuid;

use crate::{
    browser::BrowserRuntime,
    database::Database,
    job_queue::{self, CreateReadBatchRequest},
    profile_leases::ProfileLeaseManager,
};

const MIN_SCHEDULE_LEAD: i64 = 60;
const MAX_SCHEDULE_LEAD: i64 = 90 * 24 * 60 * 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ScheduleError {
    Database,
    InvalidReference,
    InvalidName,
    InvalidTimezone,
    InvalidLocalDateTime,
    NonexistentLocalTime,
    AmbiguousLocalTime,
    TooSoon,
    TooFar,
    InvalidBatchSize,
    InvalidSourceUrl,
    DuplicateSourceUrl,
    ProfileNotFound,
    ProfileArchived,
    NoWorkspaceSelected,
    WorkspaceChanged,
    NotFound,
    InvalidTransition,
    WorkspaceTimezoneChanged,
}

impl fmt::Display for ScheduleError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Database => "Scheduled read data is unavailable.",
            Self::InvalidReference => "The requested schedule reference is invalid.",
            Self::InvalidName => "Schedule name must be between 1 and 80 characters.",
            Self::InvalidTimezone => "Choose a valid IANA timezone.",
            Self::InvalidLocalDateTime => "Choose a local date and time with minute precision.",
            Self::NonexistentLocalTime => {
                "That local time does not exist because of a clock change."
            }
            Self::AmbiguousLocalTime => "That local time occurs twice because of a clock change.",
            Self::TooSoon => "Schedule the read at least 60 seconds in the future.",
            Self::TooFar => "Schedules can be set up to 90 days in the future.",
            Self::InvalidBatchSize => "A scheduled read must contain between 1 and 20 URLs.",
            Self::InvalidSourceUrl => "A source URL cannot be safely stored for a read job.",
            Self::DuplicateSourceUrl => "A schedule cannot contain the same source URL twice.",
            Self::ProfileNotFound => "The requested profile is no longer available.",
            Self::ProfileArchived => "Archived profiles cannot have scheduled reads.",
            Self::NoWorkspaceSelected => "Select a workspace before managing schedules.",
            Self::WorkspaceChanged => {
                "The selected workspace changed. Reload schedules and try again."
            }
            Self::NotFound => "The requested schedule is no longer available.",
            Self::InvalidTransition => "Only a pending schedule can be cancelled.",
            Self::WorkspaceTimezoneChanged => {
                "The workspace timezone changed since preview. Review the selected time again."
            }
        })
    }
}

impl Error for ScheduleError {}

impl From<sqlx::Error> for ScheduleError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ResolvedScheduleTime {
    pub timezone: String,
    pub local_datetime: String,
    pub scheduled_for_utc: DateTime<Utc>,
    pub offset_seconds: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScheduleTimePreview {
    pub timezone: String,
    #[serde(rename = "localDateTime")]
    pub local_datetime: String,
    pub scheduled_for_utc: String,
    pub offset_seconds: i32,
}

impl From<ResolvedScheduleTime> for ScheduleTimePreview {
    fn from(resolved: ResolvedScheduleTime) -> Self {
        Self {
            timezone: resolved.timezone,
            local_datetime: resolved.local_datetime,
            scheduled_for_utc: resolved
                .scheduled_for_utc
                .to_rfc3339_opts(SecondsFormat::Secs, true),
            offset_seconds: resolved.offset_seconds,
        }
    }
}

fn parse_local_datetime(value: &str) -> Result<NaiveDateTime, ScheduleError> {
    let parsed = NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M")
        .map_err(|_| ScheduleError::InvalidLocalDateTime)?;
    if parsed.format("%Y-%m-%dT%H:%M").to_string() != value {
        return Err(ScheduleError::InvalidLocalDateTime);
    }
    Ok(parsed)
}

pub(crate) fn resolve_local_schedule_time(
    local_datetime: &str,
    timezone: &str,
) -> Result<ResolvedScheduleTime, ScheduleError> {
    let local = parse_local_datetime(local_datetime)?;
    let timezone = timezone
        .parse::<Tz>()
        .map_err(|_| ScheduleError::InvalidTimezone)?;
    let resolved = match timezone.from_local_datetime(&local) {
        LocalResult::Single(value) => value,
        LocalResult::None => return Err(ScheduleError::NonexistentLocalTime),
        LocalResult::Ambiguous(_, _) => return Err(ScheduleError::AmbiguousLocalTime),
    };
    Ok(ResolvedScheduleTime {
        timezone: timezone.to_string(),
        local_datetime: local_datetime.to_owned(),
        scheduled_for_utc: resolved.with_timezone(&Utc),
        offset_seconds: resolved.offset().fix().local_minus_utc(),
    })
}

pub(crate) fn validate_schedule_window(
    scheduled_for_utc: DateTime<Utc>,
    now: DateTime<Utc>,
) -> Result<(), ScheduleError> {
    let lead = scheduled_for_utc - now;
    if lead < Duration::seconds(MIN_SCHEDULE_LEAD) {
        return Err(ScheduleError::TooSoon);
    }
    if lead > Duration::seconds(MAX_SCHEDULE_LEAD) {
        return Err(ScheduleError::TooFar);
    }
    Ok(())
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CreateScheduleRequest {
    pub workspace_id: String,
    pub profile_id: String,
    pub name: String,
    pub expected_timezone: String,
    #[serde(rename = "localDateTime")]
    pub local_datetime: String,
    pub source_urls: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScheduleSummary {
    pub id: String,
    pub profile_id: String,
    pub name: String,
    pub timezone: String,
    #[serde(rename = "localDateTime")]
    pub local_datetime: String,
    pub scheduled_for_utc: String,
    pub offset_seconds: i64,
    pub source_count: i64,
    pub state: String,
    pub job_batch_id: Option<String>,
    pub missed_reason: Option<String>,
    pub failure_reason: Option<String>,
    pub created_at: String,
}

#[derive(Debug, FromRow)]
struct ScheduleRow {
    id: String,
    profile_id: String,
    name: String,
    timezone: String,
    local_datetime: String,
    scheduled_for_utc: String,
    offset_seconds: i64,
    source_count: i64,
    state: String,
    job_batch_id: Option<String>,
    missed_reason: Option<String>,
    failure_reason: Option<String>,
    created_at: String,
}

#[derive(Debug, FromRow)]
struct DueSchedule {
    id: String,
    occurrence_id: String,
    workspace_id: String,
    profile_id: String,
    name: String,
    source_urls_json: String,
}

#[derive(Debug, FromRow)]
struct RunningOccurrence {
    id: String,
    schedule_id: String,
    workspace_id: String,
    job_batch_id: Option<String>,
    batch_state: Option<String>,
}

fn validate_uuid(value: &str) -> Result<String, ScheduleError> {
    Uuid::parse_str(value)
        .map(|id| id.hyphenated().to_string())
        .map_err(|_| ScheduleError::InvalidReference)
}

fn validate_name(name: &str) -> Result<String, ScheduleError> {
    if !(1..=80).contains(&name.chars().count())
        || name.trim() != name
        || name.chars().any(char::is_control)
    {
        return Err(ScheduleError::InvalidName);
    }
    Ok(name.to_owned())
}

fn validate_source_urls(source_urls: &[String]) -> Result<Vec<String>, ScheduleError> {
    if !(1..=20).contains(&source_urls.len()) {
        return Err(ScheduleError::InvalidBatchSize);
    }
    let mut validated = Vec::with_capacity(source_urls.len());
    for value in source_urls {
        let normalized = job_queue::validate_persistable_read_url(value)
            .map_err(|_| ScheduleError::InvalidSourceUrl)?;
        if validated.contains(&normalized) {
            return Err(ScheduleError::DuplicateSourceUrl);
        }
        validated.push(normalized);
    }
    Ok(validated)
}

async fn acquire_write_lock(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<(), ScheduleError> {
    sqlx::query(
        "UPDATE app_metadata SET updated_at = updated_at \
         WHERE key = 'selected_workspace_id'",
    )
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

async fn selected_workspace(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<(String, String), ScheduleError> {
    sqlx::query_as::<_, (String, String)>(
        "SELECT workspaces.id, workspaces.timezone FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ScheduleError::NoWorkspaceSelected)
}

async fn ensure_workspace(
    transaction: &mut Transaction<'_, Sqlite>,
    requested_workspace: &str,
) -> Result<(String, String), ScheduleError> {
    let requested_workspace = validate_uuid(requested_workspace)?;
    let selected = selected_workspace(transaction).await?;
    if selected.0 != requested_workspace {
        return Err(ScheduleError::WorkspaceChanged);
    }
    Ok(selected)
}

async fn schedule_summary(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    schedule_id: &str,
) -> Result<ScheduleSummary, ScheduleError> {
    sqlx::query_as::<_, ScheduleRow>(
        "SELECT schedules.id, schedules.profile_id, schedules.name, schedules.timezone, \
            schedules.local_datetime, schedules.scheduled_for_utc, schedules.offset_seconds, \
            json_array_length(schedules.source_urls_json) AS source_count, \
            schedule_occurrences.state, schedule_occurrences.job_batch_id, \
            schedule_occurrences.missed_reason, schedule_occurrences.failure_reason, \
            schedules.created_at \
         FROM schedules JOIN schedule_occurrences \
            ON schedule_occurrences.schedule_id = schedules.id \
                AND schedule_occurrences.workspace_id = schedules.workspace_id \
         WHERE schedules.id = ?1 AND schedules.workspace_id = ?2",
    )
    .bind(schedule_id)
    .bind(workspace_id)
    .fetch_optional(&mut **transaction)
    .await?
    .map(|row| ScheduleSummary {
        id: row.id,
        profile_id: row.profile_id,
        name: row.name,
        timezone: row.timezone,
        local_datetime: row.local_datetime,
        scheduled_for_utc: row.scheduled_for_utc,
        offset_seconds: row.offset_seconds,
        source_count: row.source_count,
        state: row.state,
        job_batch_id: row.job_batch_id,
        missed_reason: row.missed_reason,
        failure_reason: row.failure_reason,
        created_at: row.created_at,
    })
    .ok_or(ScheduleError::NotFound)
}

pub(crate) async fn preview_schedule_time(
    database: &Database,
    workspace_id: &str,
    local_datetime: &str,
) -> Result<ScheduleTimePreview, ScheduleError> {
    parse_local_datetime(local_datetime)?;
    let mut transaction = database.pool().begin().await?;
    let (_, timezone) = ensure_workspace(&mut transaction, workspace_id).await?;
    transaction.commit().await?;
    let resolved = resolve_local_schedule_time(local_datetime, &timezone)?;
    validate_schedule_window(resolved.scheduled_for_utc, Utc::now())?;
    Ok(resolved.into())
}

pub(crate) async fn create_one_time_schedule(
    database: &Database,
    request: CreateScheduleRequest,
) -> Result<ScheduleSummary, ScheduleError> {
    let workspace_id = validate_uuid(&request.workspace_id)?;
    let profile_id = validate_uuid(&request.profile_id)?;
    let name = validate_name(&request.name)?;
    let source_urls = validate_source_urls(&request.source_urls)?;
    let local_datetime = request.local_datetime;
    parse_local_datetime(&local_datetime)?;

    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    let (workspace_id, timezone) = ensure_workspace(&mut transaction, &workspace_id).await?;
    if timezone != request.expected_timezone {
        return Err(ScheduleError::WorkspaceTimezoneChanged);
    }
    let profile_status = sqlx::query_scalar::<_, String>(
        "SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(ScheduleError::ProfileNotFound)?;
    if profile_status != "active" {
        return Err(ScheduleError::ProfileArchived);
    }

    let resolved = resolve_local_schedule_time(&local_datetime, &timezone)?;
    validate_schedule_window(resolved.scheduled_for_utc, Utc::now())?;
    let schedule_id = Uuid::new_v4().to_string();
    let occurrence_id = Uuid::new_v4().to_string();
    let source_urls_json =
        serde_json::to_string(&source_urls).map_err(|_| ScheduleError::Database)?;
    sqlx::query(
        "INSERT INTO schedules \
         (id, workspace_id, profile_id, name, timezone, local_datetime, scheduled_for_utc, \
          offset_seconds, source_urls_json, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, \
            strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    )
    .bind(&schedule_id)
    .bind(&workspace_id)
    .bind(&profile_id)
    .bind(&name)
    .bind(&resolved.timezone)
    .bind(&resolved.local_datetime)
    .bind(
        resolved
            .scheduled_for_utc
            .to_rfc3339_opts(SecondsFormat::Secs, true),
    )
    .bind(resolved.offset_seconds)
    .bind(source_urls_json)
    .execute(&mut *transaction)
    .await?;
    sqlx::query(
        "INSERT INTO schedule_occurrences \
         (id, schedule_id, workspace_id, profile_id, state, updated_at) \
         VALUES (?1, ?2, ?3, ?4, 'scheduled', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    )
    .bind(&occurrence_id)
    .bind(&schedule_id)
    .bind(&workspace_id)
    .bind(&profile_id)
    .execute(&mut *transaction)
    .await?;
    let summary = schedule_summary(&mut transaction, &workspace_id, &schedule_id).await?;
    transaction.commit().await?;
    Ok(summary)
}

pub(crate) async fn list_schedules(
    database: &Database,
    workspace_id: &str,
) -> Result<Vec<ScheduleSummary>, ScheduleError> {
    let mut transaction = database.pool().begin().await?;
    let (workspace_id, _) = ensure_workspace(&mut transaction, workspace_id).await?;
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT schedules.id FROM schedules JOIN schedule_occurrences \
            ON schedule_occurrences.schedule_id = schedules.id \
         WHERE schedules.workspace_id = ?1 \
         ORDER BY schedules.scheduled_for_utc DESC, schedules.created_at DESC LIMIT 100",
    )
    .bind(&workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    let mut summaries = Vec::with_capacity(ids.len());
    for id in ids {
        summaries.push(schedule_summary(&mut transaction, &workspace_id, &id).await?);
    }
    transaction.commit().await?;
    Ok(summaries)
}

pub(crate) async fn cancel_schedule(
    database: &Database,
    workspace_id: &str,
    schedule_id: &str,
) -> Result<ScheduleSummary, ScheduleError> {
    let schedule_id = validate_uuid(schedule_id)?;
    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    let (workspace_id, _) = ensure_workspace(&mut transaction, workspace_id).await?;
    let cancelled = sqlx::query(
        "UPDATE schedule_occurrences SET state = 'cancelled', \
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE schedule_id = ?1 AND workspace_id = ?2 AND state = 'scheduled'",
    )
    .bind(&schedule_id)
    .bind(&workspace_id)
    .execute(&mut *transaction)
    .await?;
    if cancelled.rows_affected() != 1 {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM schedule_occurrences \
             WHERE schedule_id = ?1 AND workspace_id = ?2)",
        )
        .bind(&schedule_id)
        .bind(&workspace_id)
        .fetch_one(&mut *transaction)
        .await?;
        return Err(if exists {
            ScheduleError::InvalidTransition
        } else {
            ScheduleError::NotFound
        });
    }
    sqlx::query(
        "UPDATE schedules SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&schedule_id)
    .bind(&workspace_id)
    .execute(&mut *transaction)
    .await?;
    let summary = schedule_summary(&mut transaction, &workspace_id, &schedule_id).await?;
    transaction.commit().await?;
    Ok(summary)
}

async fn mark_missed(
    transaction: &mut Transaction<'_, Sqlite>,
    schedule_id: &str,
    workspace_id: &str,
    reason: &str,
) -> Result<(), ScheduleError> {
    sqlx::query(
        "UPDATE schedule_occurrences SET state = 'missed', missed_reason = ?1, failure_reason = NULL, \
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE schedule_id = ?2 AND workspace_id = ?3 AND state = 'scheduled'",
    )
    .bind(reason)
    .bind(schedule_id)
    .bind(workspace_id)
    .execute(&mut **transaction)
    .await?;
    sqlx::query(
        "UPDATE schedules SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(schedule_id)
    .bind(workspace_id)
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

async fn current_worker_ready(
    transaction: &mut Transaction<'_, Sqlite>,
    profile_id: &str,
    owner_id: &str,
) -> Result<bool, ScheduleError> {
    sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM profile_leases \
         JOIN browser_sessions ON browser_sessions.profile_id = profile_leases.profile_id \
             AND browser_sessions.owner_id = profile_leases.owner_id \
         WHERE profile_leases.profile_id = ?1 AND profile_leases.owner_id = ?2 \
           AND profile_leases.control_mode = 'worker' \
           AND profile_leases.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
           AND browser_sessions.state = 'running')",
    )
    .bind(profile_id)
    .bind(owner_id)
    .fetch_one(&mut **transaction)
    .await
    .map_err(ScheduleError::from)
}

async fn profile_has_queued_or_running_read(
    transaction: &mut Transaction<'_, Sqlite>,
    profile_id: &str,
) -> Result<bool, ScheduleError> {
    sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM job_batches WHERE profile_id = ?1 \
             AND state IN ('queued', 'running', 'paused')) \
         OR EXISTS(SELECT 1 FROM jobs WHERE profile_id = ?1 AND state = 'running')",
    )
    .bind(profile_id)
    .fetch_one(&mut **transaction)
    .await
    .map_err(ScheduleError::from)
}

async fn finalize_occurrence(
    database: &Database,
    schedule_id: &str,
    workspace_id: &str,
    state: &str,
    missed_reason: Option<&str>,
    failure_reason: Option<&str>,
) -> Result<(), ScheduleError> {
    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    sqlx::query(
        "UPDATE schedule_occurrences SET state = ?1, missed_reason = ?2, failure_reason = ?3, \
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE schedule_id = ?4 AND workspace_id = ?5 AND state = 'running'",
    )
    .bind(state)
    .bind(missed_reason)
    .bind(failure_reason)
    .bind(schedule_id)
    .bind(workspace_id)
    .execute(&mut *transaction)
    .await?;
    sqlx::query(
        "UPDATE schedules SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(schedule_id)
    .bind(workspace_id)
    .execute(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(())
}

async fn safe_batch_failure_reason(
    transaction: &mut Transaction<'_, Sqlite>,
    batch_id: Option<&str>,
    batch_state: Option<&str>,
) -> Result<&'static str, ScheduleError> {
    match batch_state {
        Some("cancelled") => return Ok("batch_cancelled"),
        Some("unknown_result") => return Ok("unknown_result"),
        Some("failed") => {}
        _ => return Ok("dispatch_failed"),
    }
    let error_code: Option<String> = match batch_id {
        Some(batch_id) => {
            sqlx::query_scalar(
                "SELECT job_runs.error_code FROM job_runs \
             JOIN jobs ON jobs.id = job_runs.job_id \
             WHERE jobs.batch_id = ?1 AND job_runs.error_code IS NOT NULL \
             ORDER BY job_runs.attempt DESC LIMIT 1",
            )
            .bind(batch_id)
            .fetch_optional(&mut **transaction)
            .await?
        }
        None => None,
    };
    Ok(match error_code.as_deref() {
        Some("unsupported_source") => "unsupported_source",
        Some("profile_not_running") => "profile_not_running",
        Some("profile_busy") => "profile_busy",
        Some("profile_not_owned") => "profile_not_owned",
        Some("worker_input_blocked") => "worker_input_blocked",
        Some("read_timed_out") => "read_timed_out",
        Some("process_interrupted") => "process_interrupted",
        Some("read_failed") => "read_failed",
        _ => "read_failed",
    })
}

async fn reconcile_after_run(
    database: &Database,
    schedule_id: &str,
    workspace_id: &str,
) -> Result<(), ScheduleError> {
    let row: Option<(Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT schedule_occurrences.job_batch_id, job_batches.state \
         FROM schedule_occurrences LEFT JOIN job_batches \
            ON job_batches.id = schedule_occurrences.job_batch_id \
         WHERE schedule_occurrences.schedule_id = ?1 \
             AND schedule_occurrences.workspace_id = ?2",
    )
    .bind(schedule_id)
    .bind(workspace_id)
    .fetch_optional(database.pool())
    .await?;
    let (batch_id, batch_state) = row.unwrap_or_default();
    let mut transaction = database.pool().begin().await?;
    let (state, missed_reason, failure_reason) = match batch_state.as_deref() {
        Some("completed") => ("completed", None, None),
        Some("failed" | "cancelled" | "unknown_result") | None => (
            "failed",
            None,
            Some(
                safe_batch_failure_reason(
                    &mut transaction,
                    batch_id.as_deref(),
                    batch_state.as_deref(),
                )
                .await?,
            ),
        ),
        Some("queued" | "paused" | "running") => {
            ("missed", Some("interrupted_after_enqueue"), None)
        }
        Some(_) => ("failed", None, Some("dispatch_failed")),
    };
    transaction.rollback().await?;
    finalize_occurrence(
        database,
        schedule_id,
        workspace_id,
        state,
        missed_reason,
        failure_reason,
    )
    .await
}

async fn reconcile_after_restart_at(
    database: &Database,
    now: DateTime<Utc>,
) -> Result<(), ScheduleError> {
    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    sqlx::query(
        "UPDATE schedule_occurrences SET state = 'missed', missed_reason = 'app_closed', \
            failure_reason = NULL, \
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE state = 'scheduled' AND EXISTS ( \
             SELECT 1 FROM schedules WHERE schedules.id = schedule_occurrences.schedule_id \
                 AND schedules.scheduled_for_utc <= ?1)",
    )
    .bind(now.to_rfc3339_opts(SecondsFormat::Secs, true))
    .execute(&mut *transaction)
    .await?;
    let running = sqlx::query_as::<_, RunningOccurrence>(
        "SELECT schedule_occurrences.id, schedule_occurrences.schedule_id, \
            schedule_occurrences.workspace_id, schedule_occurrences.job_batch_id, \
            job_batches.state AS batch_state \
         FROM schedule_occurrences LEFT JOIN job_batches \
            ON job_batches.id = schedule_occurrences.job_batch_id \
         WHERE schedule_occurrences.state = 'running'",
    )
    .fetch_all(&mut *transaction)
    .await?;
    for occurrence in running {
        let (state, missed_reason, failure_reason): (&str, Option<&str>, Option<&str>) =
            match occurrence.batch_state.as_deref() {
                Some("completed") => ("completed", None, None),
                Some("failed" | "cancelled" | "unknown_result") | None => (
                    "failed",
                    None,
                    Some(
                        safe_batch_failure_reason(
                            &mut transaction,
                            occurrence.job_batch_id.as_deref(),
                            occurrence.batch_state.as_deref(),
                        )
                        .await?,
                    ),
                ),
                Some("queued" | "paused" | "running") => {
                    ("missed", Some("interrupted_after_enqueue"), None)
                }
                Some(_) => ("failed", None, Some("dispatch_failed")),
            };
        sqlx::query(
            "UPDATE schedule_occurrences SET state = ?1, missed_reason = ?2, failure_reason = ?3, \
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE id = ?4 AND state = 'running'",
        )
        .bind(state)
        .bind(missed_reason)
        .bind(failure_reason)
        .bind(&occurrence.id)
        .execute(&mut *transaction)
        .await?;
        sqlx::query(
            "UPDATE schedules SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE workspace_id = ?1 AND id = ?2",
        )
        .bind(&occurrence.workspace_id)
        .bind(&occurrence.schedule_id)
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await?;
    Ok(())
}

async fn reconcile_terminal_occurrences(database: &Database) -> Result<(), ScheduleError> {
    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    let terminal = sqlx::query_as::<_, RunningOccurrence>(
        "SELECT schedule_occurrences.id, schedule_occurrences.schedule_id, \
            schedule_occurrences.workspace_id, schedule_occurrences.job_batch_id, \
            job_batches.state AS batch_state \
         FROM schedule_occurrences LEFT JOIN job_batches \
            ON job_batches.id = schedule_occurrences.job_batch_id \
         WHERE schedule_occurrences.state = 'running' \
             AND (job_batches.state IN ('completed', 'failed', 'cancelled', 'unknown_result') \
                  OR job_batches.id IS NULL)",
    )
    .fetch_all(&mut *transaction)
    .await?;
    for occurrence in terminal {
        let (state, missed_reason, failure_reason): (&str, Option<&str>, Option<&str>) =
            match occurrence.batch_state.as_deref() {
                Some("completed") => ("completed", None, None),
                Some("failed" | "cancelled" | "unknown_result") | None => (
                    "failed",
                    None,
                    Some(
                        safe_batch_failure_reason(
                            &mut transaction,
                            occurrence.job_batch_id.as_deref(),
                            occurrence.batch_state.as_deref(),
                        )
                        .await?,
                    ),
                ),
                _ => continue,
            };
        sqlx::query(
            "UPDATE schedule_occurrences SET state = ?1, missed_reason = ?2, failure_reason = ?3, \
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE id = ?4 AND state = 'running'",
        )
        .bind(state)
        .bind(missed_reason)
        .bind(failure_reason)
        .bind(&occurrence.id)
        .execute(&mut *transaction)
        .await?;
        sqlx::query(
            "UPDATE schedules SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE id = ?1 AND workspace_id = ?2",
        )
        .bind(&occurrence.schedule_id)
        .bind(&occurrence.workspace_id)
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await?;
    Ok(())
}

pub(crate) async fn reconcile_after_restart(database: &Database) -> Result<(), ScheduleError> {
    reconcile_after_restart_at(database, Utc::now()).await
}

async fn ensure_startup_reconciled(
    database: &Database,
    startup_reconciled: &mut bool,
) -> Result<(), ScheduleError> {
    if *startup_reconciled {
        return Ok(());
    }
    reconcile_after_restart(database).await?;
    *startup_reconciled = true;
    Ok(())
}

async fn claim_due_schedules(
    database: &Database,
    leases: &ProfileLeaseManager,
    now: DateTime<Utc>,
) -> Result<Vec<(String, String, String)>, ScheduleError> {
    let mut transaction = database.pool().begin().await?;
    acquire_write_lock(&mut transaction).await?;
    let selected = sqlx::query_scalar::<_, String>(
        "SELECT json_extract(value_json, '$') FROM app_metadata \
         WHERE key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut *transaction)
    .await?;
    let due = sqlx::query_as::<_, DueSchedule>(
        "SELECT schedules.id, schedule_occurrences.id AS occurrence_id, schedules.workspace_id, \
            schedules.profile_id, schedules.name, \
            schedules.source_urls_json \
         FROM schedules JOIN schedule_occurrences \
            ON schedule_occurrences.schedule_id = schedules.id \
         WHERE schedule_occurrences.state = 'scheduled' \
             AND schedules.scheduled_for_utc <= ?1 \
         ORDER BY schedules.scheduled_for_utc, schedules.created_at LIMIT 100",
    )
    .bind(now.to_rfc3339_opts(SecondsFormat::Secs, true))
    .fetch_all(&mut *transaction)
    .await?;
    let mut claimed_batches = Vec::new();
    for schedule in due {
        if selected.as_deref() != Some(schedule.workspace_id.as_str()) {
            mark_missed(
                &mut transaction,
                &schedule.id,
                &schedule.workspace_id,
                "workspace_not_selected",
            )
            .await?;
            continue;
        }
        let profile_is_active: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM profiles WHERE id = ?1 AND workspace_id = ?2 \
                AND status = 'active')",
        )
        .bind(&schedule.profile_id)
        .bind(&schedule.workspace_id)
        .fetch_one(&mut *transaction)
        .await?;
        if !profile_is_active {
            mark_missed(
                &mut transaction,
                &schedule.id,
                &schedule.workspace_id,
                "profile_inactive",
            )
            .await?;
            continue;
        }
        if !current_worker_ready(&mut transaction, &schedule.profile_id, leases.owner_id()).await? {
            mark_missed(
                &mut transaction,
                &schedule.id,
                &schedule.workspace_id,
                "worker_unavailable",
            )
            .await?;
            continue;
        }
        if profile_has_queued_or_running_read(&mut transaction, &schedule.profile_id).await? {
            mark_missed(
                &mut transaction,
                &schedule.id,
                &schedule.workspace_id,
                "profile_busy",
            )
            .await?;
            continue;
        }
        let source_urls: Vec<String> = match serde_json::from_str(&schedule.source_urls_json) {
            Ok(urls) => urls,
            Err(_) => {
                mark_missed(
                    &mut transaction,
                    &schedule.id,
                    &schedule.workspace_id,
                    "invalid_schedule_data",
                )
                .await?;
                continue;
            }
        };
        let idempotency_key = format!("schedule:{}", schedule.occurrence_id);
        let batch = job_queue::enqueue_profile_read_batch_in_transaction(
            &mut transaction,
            CreateReadBatchRequest {
                workspace_id: schedule.workspace_id.clone(),
                profile_id: schedule.profile_id,
                name: schedule.name,
                idempotency_key,
                source_urls,
            },
        )
        .await
        .map_err(|_| ScheduleError::Database)?;
        let claimed = sqlx::query(
            "UPDATE schedule_occurrences SET state = 'running', job_batch_id = ?1, \
                claimed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE schedule_id = ?2 AND workspace_id = ?3 AND state = 'scheduled'",
        )
        .bind(&batch.id)
        .bind(&schedule.id)
        .bind(&schedule.workspace_id)
        .execute(&mut *transaction)
        .await?;
        if claimed.rows_affected() == 1 {
            claimed_batches.push((schedule.id, schedule.workspace_id, batch.id));
        }
    }
    transaction.commit().await?;
    Ok(claimed_batches)
}

async fn dispatch_due_schedules(
    database: &Database,
    runtime: &BrowserRuntime,
    leases: &ProfileLeaseManager,
) -> Result<(), ScheduleError> {
    reconcile_terminal_occurrences(database).await?;
    let claimed_batches = claim_due_schedules(database, leases, Utc::now()).await?;
    for (schedule_id, workspace_id, batch_id) in claimed_batches {
        let _ = job_queue::run_job_batch(database, runtime, leases, &workspace_id, &batch_id).await;
        reconcile_after_run(database, &schedule_id, &workspace_id).await?;
    }
    Ok(())
}

pub(crate) fn start_scheduler(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(5));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut startup_reconciled = false;
        loop {
            interval.tick().await;
            use tauri::Manager;
            let state = app.state::<crate::diagnostics::DatabaseState>();
            let runtime = app.state::<BrowserRuntime>();
            let leases = app.state::<ProfileLeaseManager>();
            if let Ok(database) = state.database().await
                && ensure_startup_reconciled(&database, &mut startup_reconciled)
                    .await
                    .is_ok()
            {
                let _ = dispatch_due_schedules(&database, runtime.inner(), leases.inner()).await;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{
        CreateScheduleRequest, ScheduleError, cancel_schedule, claim_due_schedules,
        create_one_time_schedule, ensure_startup_reconciled, list_schedules, preview_schedule_time,
        reconcile_after_restart, reconcile_after_restart_at, reconcile_after_run,
        reconcile_terminal_occurrences, resolve_local_schedule_time, validate_schedule_window,
    };
    use chrono::{Duration, TimeZone, Utc};
    use std::{fs, path::PathBuf};

    struct TempDirectory(PathBuf);

    impl TempDirectory {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "social-agent-studio-schedule-test-{}-{}",
                std::process::id(),
                uuid::Uuid::new_v4()
            ));
            fs::create_dir_all(&path).expect("create isolated scheduler test directory");
            Self(path)
        }
    }

    impl Drop for TempDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    async fn fixture(timezone: &str) -> (TempDirectory, crate::database::Database, String, String) {
        let temp = TempDirectory::new();
        let database = crate::database::Database::open(temp.0.join("test.sqlite3"))
            .await
            .expect("open isolated scheduler database");
        let workspace = crate::workspace::create_workspace(
            &database,
            "Scheduler test workspace",
            timezone,
            "en",
        )
        .await
        .expect("create selected workspace");
        let profile = crate::profiles::create_profile(&database, "Scheduler test profile")
            .await
            .expect("create active profile");
        (temp, database, workspace.id, profile.id)
    }

    fn request(
        workspace_id: &str,
        profile_id: &str,
        source_urls: Vec<&str>,
    ) -> CreateScheduleRequest {
        let local_datetime = (Utc::now() + Duration::minutes(20))
            .format("%Y-%m-%dT%H:%M")
            .to_string();
        CreateScheduleRequest {
            workspace_id: workspace_id.to_owned(),
            profile_id: profile_id.to_owned(),
            name: "Morning research".to_owned(),
            expected_timezone: "UTC".to_owned(),
            local_datetime,
            source_urls: source_urls.into_iter().map(str::to_owned).collect(),
        }
    }

    #[test]
    fn resolves_unique_iana_local_time_to_utc_and_offset() {
        let resolved = resolve_local_schedule_time("2026-11-01T03:30", "America/New_York")
            .expect("resolve unambiguous local time after fall-back");

        assert_eq!(resolved.timezone, "America/New_York");
        assert_eq!(resolved.local_datetime, "2026-11-01T03:30");
        assert_eq!(
            resolved.scheduled_for_utc.to_rfc3339(),
            "2026-11-01T08:30:00+00:00"
        );
        assert_eq!(resolved.offset_seconds, -5 * 60 * 60);
    }

    #[test]
    fn rejects_nonexistent_and_ambiguous_dst_wall_times() {
        assert!(matches!(
            resolve_local_schedule_time("2026-03-08T02:30", "America/New_York"),
            Err(ScheduleError::NonexistentLocalTime)
        ));
        assert!(matches!(
            resolve_local_schedule_time("2026-11-01T01:30", "America/New_York"),
            Err(ScheduleError::AmbiguousLocalTime)
        ));
    }

    #[test]
    fn rejects_invalid_timezone_and_local_datetime_precision() {
        assert!(matches!(
            resolve_local_schedule_time("2026-11-01T03:30", "Not/A_Timezone"),
            Err(ScheduleError::InvalidTimezone)
        ));
        assert!(matches!(
            resolve_local_schedule_time("2026-11-01T03:30:00", "America/New_York"),
            Err(ScheduleError::InvalidLocalDateTime)
        ));
    }

    #[test]
    fn schedule_window_requires_one_to_ninety_days_ahead() {
        let now = Utc.with_ymd_and_hms(2026, 6, 1, 0, 0, 0).unwrap();
        assert!(validate_schedule_window(now + Duration::seconds(60), now).is_ok());
        assert!(matches!(
            validate_schedule_window(now + Duration::seconds(59), now),
            Err(ScheduleError::TooSoon)
        ));
        assert!(validate_schedule_window(now + Duration::days(90), now).is_ok());
        assert!(matches!(
            validate_schedule_window(now + Duration::days(90) + Duration::seconds(1), now),
            Err(ScheduleError::TooFar)
        ));
    }

    #[test]
    fn create_preview_list_and_cancel_preserve_timezone_snapshot() {
        let (_temp, database, workspace_id, profile_id) =
            tauri::async_runtime::block_on(fixture("UTC"));
        tauri::async_runtime::block_on(async {
            let create = request(
                &workspace_id,
                &profile_id,
                vec!["https://www.facebook.com/groups/123"],
            );
            let preview = preview_schedule_time(&database, &workspace_id, &create.local_datetime)
                .await
                .expect("preview selected workspace timezone");
            assert_eq!(preview.timezone, "UTC");
            assert_eq!(preview.local_datetime, create.local_datetime);

            let created = create_one_time_schedule(&database, create)
                .await
                .expect("create one-time schedule");
            assert_eq!(created.state, "scheduled");
            assert_eq!(created.timezone, "UTC");
            assert_eq!(created.source_count, 1);
            let serialized = serde_json::to_value(&created).expect("serialize summary");
            assert!(serialized.get("localDateTime").is_some());
            assert!(serialized.get("localDatetime").is_none());
            assert!(
                sqlx::query("UPDATE schedules SET timezone = 'Europe/Paris' WHERE id = ?1")
                    .bind(&created.id)
                    .execute(database.pool())
                    .await
                    .is_err()
            );
            assert!(
                sqlx::query(
                    "UPDATE schedule_occurrences SET state = 'completed' WHERE schedule_id = ?1",
                )
                .bind(&created.id)
                .execute(database.pool())
                .await
                .is_err()
            );

            crate::workspace::update_selected_workspace_settings(
                &database,
                "Asia/Ho_Chi_Minh",
                "en",
            )
            .await
            .expect("change workspace timezone after creation");
            let listed = list_schedules(&database, &workspace_id)
                .await
                .expect("list schedules after timezone change");
            assert_eq!(listed[0].timezone, "UTC");

            let cancelled = cancel_schedule(&database, &workspace_id, &created.id)
                .await
                .expect("cancel pending schedule");
            assert_eq!(cancelled.state, "cancelled");
            assert!(matches!(
                cancel_schedule(&database, &workspace_id, &created.id).await,
                Err(ScheduleError::InvalidTransition)
            ));
        });
    }

    #[test]
    fn scheduled_url_validation_rejects_secrets_and_duplicate_sources() {
        let (_temp, database, workspace_id, profile_id) =
            tauri::async_runtime::block_on(fixture("UTC"));
        tauri::async_runtime::block_on(async {
            let mut request = request(
                &workspace_id,
                &profile_id,
                vec!["https://www.facebook.com/groups/123?token=private"],
            );
            assert!(matches!(
                create_one_time_schedule(&database, request.clone()).await,
                Err(ScheduleError::InvalidSourceUrl)
            ));
            request.source_urls = vec![
                "https://www.facebook.com/groups/123".to_owned(),
                "https://www.facebook.com/groups/123".to_owned(),
            ];
            assert!(matches!(
                create_one_time_schedule(&database, request).await,
                Err(ScheduleError::DuplicateSourceUrl)
            ));
        });
    }

    #[test]
    fn create_rejects_workspace_timezone_changes_since_preview() {
        let (_temp, database, workspace_id, profile_id) =
            tauri::async_runtime::block_on(fixture("UTC"));
        tauri::async_runtime::block_on(async {
            let create = request(
                &workspace_id,
                &profile_id,
                vec!["https://www.facebook.com/groups/123"],
            );
            let preview = preview_schedule_time(&database, &workspace_id, &create.local_datetime)
                .await
                .expect("preview time in UTC");
            assert_eq!(preview.timezone, "UTC");
            crate::workspace::update_selected_workspace_settings(
                &database,
                "Asia/Ho_Chi_Minh",
                "en",
            )
            .await
            .expect("change timezone in another settings action");

            assert!(matches!(
                create_one_time_schedule(&database, create).await,
                Err(ScheduleError::WorkspaceTimezoneChanged)
            ));
            let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM schedules")
                .fetch_one(database.pool())
                .await
                .expect("count schedules after timezone change rejection");
            assert_eq!(count, 0);
        });
    }

    #[test]
    fn due_tick_claims_one_batch_once_and_restart_never_runs_it_automatically() {
        let (_temp, database, workspace_id, profile_id) =
            tauri::async_runtime::block_on(fixture("UTC"));
        let leases = crate::profile_leases::ProfileLeaseManager::new();
        tauri::async_runtime::block_on(async {
            leases
                .claim_open(&database, &profile_id)
                .await
                .expect("claim worker profile");
            leases
                .mark_running(&database, &profile_id)
                .await
                .expect("mark worker ready");
            let created = create_one_time_schedule(
                &database,
                request(
                    &workspace_id,
                    &profile_id,
                    vec![
                        "https://www.facebook.com/groups/123",
                        "https://www.facebook.com/groups/456",
                    ],
                ),
            )
            .await
            .expect("create schedule");
            let due_at = Utc::now() + Duration::hours(1);

            let other_database = crate::database::Database::open(_temp.0.join("test.sqlite3"))
                .await
                .expect("open second connection pool");
            let (first, second) = tokio::join!(
                claim_due_schedules(&database, &leases, due_at),
                claim_due_schedules(&other_database, &leases, due_at),
            );
            let first = first.expect("first concurrent due claim");
            let second = second.expect("second concurrent due claim");
            assert_eq!(first.len() + second.len(), 1);
            let claimed = first
                .into_iter()
                .chain(second)
                .next()
                .expect("one batch claim");
            assert_eq!(claimed.0, created.id);
            let occurrence_id: String =
                sqlx::query_scalar("SELECT id FROM schedule_occurrences WHERE schedule_id = ?1")
                    .bind(&created.id)
                    .fetch_one(database.pool())
                    .await
                    .expect("read occurrence id");
            let idempotency_key: String =
                sqlx::query_scalar("SELECT idempotency_key FROM job_batches WHERE id = ?1")
                    .bind(&claimed.2)
                    .fetch_one(database.pool())
                    .await
                    .expect("read batch idempotency key");
            assert_eq!(idempotency_key, format!("schedule:{occurrence_id}"));
            let duplicate_tick = claim_due_schedules(&database, &leases, due_at)
                .await
                .expect("later duplicate tick");
            assert!(duplicate_tick.is_empty());

            let batch_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM job_batches WHERE workspace_id = ?1")
                    .bind(&workspace_id)
                    .fetch_one(database.pool())
                    .await
                    .expect("count queued batches");
            let job_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM jobs WHERE profile_id = ?1")
                    .bind(&profile_id)
                    .fetch_one(database.pool())
                    .await
                    .expect("count queued read jobs");
            assert_eq!(batch_count, 1);
            assert_eq!(job_count, 2);
            let running = list_schedules(&database, &workspace_id)
                .await
                .expect("read claimed occurrence");
            assert_eq!(running[0].state, "running");
            assert_eq!(running[0].job_batch_id.as_deref(), Some(claimed.2.as_str()));

            reconcile_after_restart(&database)
                .await
                .expect("reconcile queued batch after simulated restart");
            let after_restart = list_schedules(&database, &workspace_id)
                .await
                .expect("read missed occurrence");
            assert_eq!(after_restart[0].state, "missed");
            assert_eq!(
                after_restart[0].missed_reason.as_deref(),
                Some("interrupted_after_enqueue")
            );
            let preserved_batch_state: String =
                sqlx::query_scalar("SELECT state FROM job_batches WHERE id = ?1")
                    .bind(&claimed.2)
                    .fetch_one(database.pool())
                    .await
                    .expect("preserve queued batch for an explicit user action");
            assert_eq!(preserved_batch_state, "queued");
        });
    }

    #[test]
    fn due_tick_marks_schedule_missed_when_worker_is_not_ready() {
        let (_temp, database, workspace_id, profile_id) =
            tauri::async_runtime::block_on(fixture("UTC"));
        let leases = crate::profile_leases::ProfileLeaseManager::new();
        tauri::async_runtime::block_on(async {
            create_one_time_schedule(
                &database,
                request(
                    &workspace_id,
                    &profile_id,
                    vec!["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("create schedule");
            let claimed = claim_due_schedules(&database, &leases, Utc::now() + Duration::hours(1))
                .await
                .expect("tick without a worker");
            assert!(claimed.is_empty());
            let schedules = list_schedules(&database, &workspace_id)
                .await
                .expect("read missed schedule");
            assert_eq!(schedules[0].state, "missed");
            assert_eq!(
                schedules[0].missed_reason.as_deref(),
                Some("worker_unavailable")
            );
            let batch_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM job_batches")
                .fetch_one(database.pool())
                .await
                .expect("count queued batches");
            assert_eq!(batch_count, 0);
        });
    }

    #[test]
    fn due_tick_marks_schedule_missed_when_profile_queue_is_not_idle() {
        let (_temp, database, workspace_id, profile_id) =
            tauri::async_runtime::block_on(fixture("UTC"));
        let leases = crate::profile_leases::ProfileLeaseManager::new();
        tauri::async_runtime::block_on(async {
            leases
                .claim_open(&database, &profile_id)
                .await
                .expect("claim worker profile");
            leases
                .mark_running(&database, &profile_id)
                .await
                .expect("mark worker ready");
            crate::job_queue::create_profile_read_batch(
                &database,
                crate::job_queue::CreateReadBatchRequest {
                    workspace_id: workspace_id.clone(),
                    profile_id: profile_id.clone(),
                    name: "Existing read".to_owned(),
                    idempotency_key: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa".to_owned(),
                    source_urls: vec!["https://www.facebook.com/groups/123".to_owned()],
                },
            )
            .await
            .expect("create existing queued read");
            create_one_time_schedule(
                &database,
                request(
                    &workspace_id,
                    &profile_id,
                    vec!["https://www.facebook.com/groups/456"],
                ),
            )
            .await
            .expect("create schedule");

            let claimed = claim_due_schedules(&database, &leases, Utc::now() + Duration::hours(1))
                .await
                .expect("tick while a batch is queued");
            assert!(claimed.is_empty());
            let schedules = list_schedules(&database, &workspace_id)
                .await
                .expect("read missed schedule");
            assert_eq!(schedules[0].state, "missed");
            assert_eq!(schedules[0].missed_reason.as_deref(), Some("profile_busy"));
            let batch_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM job_batches")
                .fetch_one(database.pool())
                .await
                .expect("count queued batches");
            assert_eq!(batch_count, 1);
        });
    }

    #[test]
    fn due_tick_misses_when_profile_has_a_paused_batch() {
        let (_temp, database, workspace_id, profile_id) =
            tauri::async_runtime::block_on(fixture("UTC"));
        let leases = crate::profile_leases::ProfileLeaseManager::new();
        tauri::async_runtime::block_on(async {
            leases
                .claim_open(&database, &profile_id)
                .await
                .expect("claim worker profile");
            leases
                .mark_running(&database, &profile_id)
                .await
                .expect("mark worker ready");
            let existing = crate::job_queue::create_profile_read_batch(
                &database,
                crate::job_queue::CreateReadBatchRequest {
                    workspace_id: workspace_id.clone(),
                    profile_id: profile_id.clone(),
                    name: "Paused read".to_owned(),
                    idempotency_key: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb".to_owned(),
                    source_urls: vec!["https://www.facebook.com/groups/123".to_owned()],
                },
            )
            .await
            .expect("create queued read");
            sqlx::query("UPDATE job_batches SET state = 'paused' WHERE id = ?1")
                .bind(&existing.id)
                .execute(database.pool())
                .await
                .expect("pause existing read");
            create_one_time_schedule(
                &database,
                request(
                    &workspace_id,
                    &profile_id,
                    vec!["https://www.facebook.com/groups/456"],
                ),
            )
            .await
            .expect("create schedule");

            let claimed = claim_due_schedules(&database, &leases, Utc::now() + Duration::hours(1))
                .await
                .expect("tick while another batch is paused");
            assert!(claimed.is_empty());
            let schedules = list_schedules(&database, &workspace_id)
                .await
                .expect("read missed schedule");
            assert_eq!(schedules[0].state, "missed");
            assert_eq!(schedules[0].missed_reason.as_deref(), Some("profile_busy"));
        });
    }

    #[test]
    fn cancellation_racing_due_claim_has_only_one_winner() {
        let (_temp, database, workspace_id, profile_id) =
            tauri::async_runtime::block_on(fixture("UTC"));
        let leases = crate::profile_leases::ProfileLeaseManager::new();
        tauri::async_runtime::block_on(async {
            leases
                .claim_open(&database, &profile_id)
                .await
                .expect("claim worker profile");
            leases
                .mark_running(&database, &profile_id)
                .await
                .expect("mark worker ready");
            let schedule = create_one_time_schedule(
                &database,
                request(
                    &workspace_id,
                    &profile_id,
                    vec!["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("create schedule");
            let due_at = Utc::now() + Duration::hours(1);
            let (cancelled, claimed) = tokio::join!(
                cancel_schedule(&database, &workspace_id, &schedule.id),
                claim_due_schedules(&database, &leases, due_at),
            );
            let claimed = claimed.expect("due claim result");
            match cancelled {
                Ok(cancelled) => {
                    assert_eq!(cancelled.state, "cancelled");
                    assert!(claimed.is_empty());
                }
                Err(ScheduleError::InvalidTransition) => {
                    assert_eq!(claimed.len(), 1);
                    assert_eq!(claimed[0].0, schedule.id);
                }
                Err(error) => panic!("unexpected cancellation race result: {error}"),
            }
            let batch_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM job_batches")
                .fetch_one(database.pool())
                .await
                .expect("count schedule-created batches");
            assert_eq!(batch_count, i64::from(!claimed.is_empty()));
        });
    }

    #[test]
    fn startup_misses_overdue_schedule_without_creating_a_batch() {
        let (_temp, database, workspace_id, profile_id) =
            tauri::async_runtime::block_on(fixture("UTC"));
        tauri::async_runtime::block_on(async {
            let schedule = create_one_time_schedule(
                &database,
                request(
                    &workspace_id,
                    &profile_id,
                    vec!["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("create pending schedule");
            let scheduled_time = chrono::DateTime::parse_from_rfc3339(&schedule.scheduled_for_utc)
                .expect("parse stored due time")
                .with_timezone(&Utc);
            reconcile_after_restart_at(&database, scheduled_time + Duration::seconds(1))
                .await
                .expect("mark overdue schedule missed at startup");
            let schedules = list_schedules(&database, &workspace_id)
                .await
                .expect("read overdue schedule");
            assert_eq!(schedules[0].state, "missed");
            assert_eq!(schedules[0].missed_reason.as_deref(), Some("app_closed"));
            let batch_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM job_batches")
                .fetch_one(database.pool())
                .await
                .expect("count batches after startup reconciliation");
            assert_eq!(batch_count, 0);
        });
    }

    #[test]
    fn due_tick_misses_when_workspace_changed() {
        let (_temp, database, workspace_id, profile_id) =
            tauri::async_runtime::block_on(fixture("UTC"));
        let leases = crate::profile_leases::ProfileLeaseManager::new();
        tauri::async_runtime::block_on(async {
            let changed = create_one_time_schedule(
                &database,
                request(
                    &workspace_id,
                    &profile_id,
                    vec!["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("create schedule before switching workspace");
            crate::workspace::create_workspace(&database, "Other workspace", "UTC", "en")
                .await
                .expect("select another workspace");
            let claimed = claim_due_schedules(&database, &leases, Utc::now() + Duration::hours(1))
                .await
                .expect("tick after workspace switch");
            assert!(claimed.is_empty());
            let result: (String, Option<String>) = sqlx::query_as(
                "SELECT state, missed_reason FROM schedule_occurrences WHERE schedule_id = ?1",
            )
            .bind(&changed.id)
            .fetch_one(database.pool())
            .await
            .expect("read schedule after workspace switch");
            assert_eq!(result.0, "missed");
            assert_eq!(result.1.as_deref(), Some("workspace_not_selected"));
            let batch_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM job_batches")
                .fetch_one(database.pool())
                .await
                .expect("count batches after workspace switch");
            assert_eq!(batch_count, 0);
        });
    }

    #[test]
    fn dispatcher_records_completed_and_failed_queue_results() {
        let (_temp, database, workspace_id, profile_id) =
            tauri::async_runtime::block_on(fixture("UTC"));
        let leases = crate::profile_leases::ProfileLeaseManager::new();
        tauri::async_runtime::block_on(async {
            leases
                .claim_open(&database, &profile_id)
                .await
                .expect("claim worker profile");
            leases
                .mark_running(&database, &profile_id)
                .await
                .expect("mark worker ready");
            let completed = create_one_time_schedule(
                &database,
                request(
                    &workspace_id,
                    &profile_id,
                    vec!["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("create schedule");
            let completed_claim =
                claim_due_schedules(&database, &leases, Utc::now() + Duration::hours(1))
                    .await
                    .expect("claim completed occurrence");
            let completed_batch = &completed_claim[0].2;
            sqlx::query("UPDATE job_batches SET state = 'completed' WHERE id = ?1")
                .bind(completed_batch)
                .execute(database.pool())
                .await
                .expect("simulate completed read batch");
            reconcile_after_run(&database, &completed.id, &workspace_id)
                .await
                .expect("reconcile completed batch result");

            let failed = create_one_time_schedule(
                &database,
                request(
                    &workspace_id,
                    &profile_id,
                    vec!["https://www.facebook.com/groups/456"],
                ),
            )
            .await
            .expect("create another schedule after completed read");
            let failed_claim =
                claim_due_schedules(&database, &leases, Utc::now() + Duration::hours(1))
                    .await
                    .expect("claim failed occurrence");
            let failed_batch = &failed_claim[0].2;
            sqlx::query("UPDATE job_batches SET state = 'failed' WHERE id = ?1")
                .bind(failed_batch)
                .execute(database.pool())
                .await
                .expect("simulate failed read batch");
            reconcile_after_run(&database, &failed.id, &workspace_id)
                .await
                .expect("reconcile failed batch result");

            let states: Vec<String> = sqlx::query_scalar(
                "SELECT schedule_occurrences.state \
                 FROM schedules JOIN schedule_occurrences \
                    ON schedule_occurrences.schedule_id = schedules.id \
                 WHERE schedules.workspace_id = ?1 ORDER BY schedule_occurrences.state",
            )
            .bind(&workspace_id)
            .fetch_all(database.pool())
            .await
            .expect("read terminal schedule states");
            assert_eq!(states, ["completed", "failed"]);
            let failed_reason: Option<String> = sqlx::query_scalar(
                "SELECT failure_reason FROM schedule_occurrences WHERE schedule_id = ?1",
            )
            .bind(&failed.id)
            .fetch_one(database.pool())
            .await
            .expect("read safe failed reason");
            assert_eq!(failed_reason.as_deref(), Some("read_failed"));
        });
    }

    #[test]
    fn startup_reconciliation_retries_after_transient_failure_before_dispatch() {
        let (_temp, database, workspace_id, profile_id) =
            tauri::async_runtime::block_on(fixture("UTC"));
        let leases = crate::profile_leases::ProfileLeaseManager::new();
        tauri::async_runtime::block_on(async {
            leases
                .claim_open(&database, &profile_id)
                .await
                .expect("claim worker profile");
            leases
                .mark_running(&database, &profile_id)
                .await
                .expect("mark worker ready");
            let schedule = create_one_time_schedule(
                &database,
                request(
                    &workspace_id,
                    &profile_id,
                    vec!["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("create one-time schedule");
            let claimed = claim_due_schedules(&database, &leases, Utc::now() + Duration::hours(1))
                .await
                .expect("simulate an already-dispatched schedule");
            assert_eq!(claimed.len(), 1);
            sqlx::query(
                "CREATE TRIGGER fail_startup_schedule_reconcile \
                 BEFORE UPDATE ON schedule_occurrences \
                 WHEN OLD.state = 'running' AND NEW.state = 'missed' \
                 BEGIN SELECT RAISE(ABORT, 'transient startup reconciliation failure'); END",
            )
            .execute(database.pool())
            .await
            .expect("install transient startup failure injector");

            let mut startup_reconciled = false;
            assert!(
                ensure_startup_reconciled(&database, &mut startup_reconciled)
                    .await
                    .is_err()
            );
            assert!(
                !startup_reconciled,
                "a failed recovery must keep dispatch gated"
            );
            let state: String =
                sqlx::query_scalar("SELECT state FROM schedule_occurrences WHERE schedule_id = ?1")
                    .bind(&schedule.id)
                    .fetch_one(database.pool())
                    .await
                    .expect("read occurrence after rolled-back reconciliation");
            assert_eq!(state, "running");

            sqlx::query("DROP TRIGGER fail_startup_schedule_reconcile")
                .execute(database.pool())
                .await
                .expect("remove transient startup failure injector");
            ensure_startup_reconciled(&database, &mut startup_reconciled)
                .await
                .expect("retry startup reconciliation on the next tick");
            assert!(startup_reconciled);
            let recovered: (String, Option<String>) = sqlx::query_as(
                "SELECT state, missed_reason FROM schedule_occurrences WHERE schedule_id = ?1",
            )
            .bind(&schedule.id)
            .fetch_one(database.pool())
            .await
            .expect("read occurrence after successful retry");
            assert_eq!(
                recovered,
                ("missed".into(), Some("interrupted_after_enqueue".into()))
            );
        });
    }

    #[test]
    fn next_tick_reconciles_terminal_batch_after_one_finalization_failure() {
        let (_temp, database, workspace_id, profile_id) =
            tauri::async_runtime::block_on(fixture("UTC"));
        let leases = crate::profile_leases::ProfileLeaseManager::new();
        tauri::async_runtime::block_on(async {
            leases
                .claim_open(&database, &profile_id)
                .await
                .expect("claim worker profile");
            leases
                .mark_running(&database, &profile_id)
                .await
                .expect("mark worker ready");
            let schedule = create_one_time_schedule(
                &database,
                request(
                    &workspace_id,
                    &profile_id,
                    vec!["https://www.facebook.com/groups/123"],
                ),
            )
            .await
            .expect("create schedule");
            let claimed = claim_due_schedules(&database, &leases, Utc::now() + Duration::hours(1))
                .await
                .expect("claim occurrence");
            sqlx::query("UPDATE job_batches SET state = 'completed' WHERE id = ?1")
                .bind(&claimed[0].2)
                .execute(database.pool())
                .await
                .expect("simulate terminal read result");
            sqlx::query(
                "CREATE TRIGGER fail_schedule_finalization \
                 BEFORE UPDATE ON schedule_occurrences \
                 WHEN OLD.state = 'running' AND NEW.state = 'completed' \
                 BEGIN SELECT RAISE(ABORT, 'transient finalization failure'); END",
            )
            .execute(database.pool())
            .await
            .expect("install transient failure injector");
            assert!(
                reconcile_after_run(&database, &schedule.id, &workspace_id)
                    .await
                    .is_err()
            );
            sqlx::query("DROP TRIGGER fail_schedule_finalization")
                .execute(database.pool())
                .await
                .expect("remove transient failure injector");

            reconcile_terminal_occurrences(&database)
                .await
                .expect("next tick reconciles terminal batch");
            let state: String =
                sqlx::query_scalar("SELECT state FROM schedule_occurrences WHERE schedule_id = ?1")
                    .bind(&schedule.id)
                    .fetch_one(database.pool())
                    .await
                    .expect("read recovered occurrence");
            assert_eq!(state, "completed");
        });
    }
}
