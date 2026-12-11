use crate::{database::Database, job_queue::validate_persistable_read_url};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Sqlite, Transaction};
use std::{error::Error, fmt};
use uuid::Uuid;

const MAX_ACTIVITY_ROWS: u16 = 250;
const EVENT_TYPES: &[&str] = &[
    "batch_created",
    "batch_state_changed",
    "job_created",
    "job_state_changed",
    "run_started",
    "run_finished",
    "step_state_changed",
    "migration_snapshot",
    "batch_paused",
    "batch_resumed",
    "batch_cancelled",
];
const OUTCOMES: &[&str] = &[
    "success",
    "failure",
    "unknown_result",
    "interrupted",
    "active",
    "cancelled",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ActivityError {
    Database,
    NoWorkspaceSelected,
    WorkspaceChanged,
    InvalidReference,
    InvalidFilter,
    RunNotFound,
    InvalidSourceUrl,
    SourceNotFound,
    OpenFailed,
}

impl fmt::Display for ActivityError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Database => "The local activity history is unavailable.",
            Self::NoWorkspaceSelected => "Select a workspace before viewing activity.",
            Self::WorkspaceChanged => "The selected workspace changed. Reload activity.",
            Self::InvalidReference => "The requested activity reference is invalid.",
            Self::InvalidFilter => "One or more activity filters are not supported.",
            Self::RunNotFound => "The requested run is no longer available.",
            Self::InvalidSourceUrl => "The saved source is not an approved read-only page URL.",
            Self::SourceNotFound => "The source is no longer available in this workspace.",
            Self::OpenFailed => "The source page could not be opened by the system browser.",
        })
    }
}

impl Error for ActivityError {}

impl From<sqlx::Error> for ActivityError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ActivityFilterInput {
    pub workspace_id: String,
    pub profile_id: Option<String>,
    pub event_type: Option<String>,
    pub outcome: Option<String>,
    pub limit: Option<u16>,
}

struct ValidatedActivityFilters {
    workspace_id: String,
    profile_id: Option<String>,
    event_type: Option<String>,
    outcome: Option<String>,
    limit: u16,
}

#[derive(Debug, FromRow)]
struct ActivityRow {
    event_id: String,
    record_kind: String,
    event_type: String,
    workspace_id: String,
    profile_id: String,
    profile_name: String,
    batch_id: String,
    batch_name: String,
    job_id: Option<String>,
    job_run_id: Option<String>,
    from_state: Option<String>,
    to_state: String,
    error_code: Option<String>,
    occurred_at: String,
    duration_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ActivityEvent {
    pub id: String,
    pub record_kind: String,
    pub event_type: String,
    pub workspace_id: String,
    pub profile_id: String,
    pub profile_name: String,
    pub batch_id: String,
    pub batch_name: String,
    pub job_id: Option<String>,
    pub job_run_id: Option<String>,
    pub from_state: Option<String>,
    pub to_state: String,
    pub error_code: Option<String>,
    pub occurred_at: String,
    pub duration_ms: Option<i64>,
}

#[derive(Debug, FromRow)]
struct RunDetailRow {
    run_id: String,
    attempt: i64,
    state: String,
    error_code: Option<String>,
    started_at: String,
    finished_at: Option<String>,
    job_id: String,
    profile_id: String,
    profile_name: String,
    batch_id: String,
    batch_name: String,
    source_url: String,
}

#[derive(Debug, FromRow)]
struct StepDetailRow {
    step_key: String,
    state: String,
    error_code: Option<String>,
    started_at: Option<String>,
    finished_at: Option<String>,
    completeness: Option<String>,
    result_byte_count: Option<i64>,
    result_character_count: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ActivityStepDetail {
    pub step_key: String,
    pub state: String,
    pub error_code: Option<String>,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub duration_ms: Option<i64>,
    pub completeness: Option<String>,
    pub result_byte_count: Option<i64>,
    pub result_character_count: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ActivityRunDetail {
    pub run_id: String,
    pub attempt: i64,
    pub state: String,
    pub error_code: Option<String>,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub duration_ms: Option<i64>,
    pub job_id: String,
    pub profile_id: String,
    pub profile_name: String,
    pub batch_id: String,
    pub batch_name: String,
    pub source_url: Option<String>,
    pub steps: Vec<ActivityStepDetail>,
}

fn validate_uuid(value: &str) -> Result<String, ActivityError> {
    Uuid::parse_str(value)
        .map(|id| id.hyphenated().to_string())
        .map_err(|_| ActivityError::InvalidReference)
}

fn validate_filters(
    input: &ActivityFilterInput,
) -> Result<ValidatedActivityFilters, ActivityError> {
    let workspace_id = validate_uuid(&input.workspace_id)?;
    let profile_id = input.profile_id.as_deref().map(validate_uuid).transpose()?;
    let event_type = input.event_type.as_deref().map(str::trim);
    if event_type.is_some_and(|value| !EVENT_TYPES.contains(&value)) {
        return Err(ActivityError::InvalidFilter);
    }
    let outcome = input.outcome.as_deref().map(str::trim);
    if outcome.is_some_and(|value| !OUTCOMES.contains(&value)) {
        return Err(ActivityError::InvalidFilter);
    }
    let limit = input.limit.unwrap_or(MAX_ACTIVITY_ROWS);
    if !(1..=MAX_ACTIVITY_ROWS).contains(&limit) {
        return Err(ActivityError::InvalidFilter);
    }
    Ok(ValidatedActivityFilters {
        workspace_id,
        profile_id,
        event_type: event_type.map(str::to_owned),
        outcome: outcome.map(str::to_owned),
        limit,
    })
}

async fn selected_workspace_id(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<String, ActivityError> {
    sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ActivityError::NoWorkspaceSelected)
}

async fn ensure_workspace(
    transaction: &mut Transaction<'_, Sqlite>,
    requested: &str,
) -> Result<(), ActivityError> {
    if selected_workspace_id(transaction).await? != requested {
        return Err(ActivityError::WorkspaceChanged);
    }
    Ok(())
}

fn duration_ms(started_at: Option<&str>, finished_at: Option<&str>) -> Option<i64> {
    let start = DateTime::parse_from_rfc3339(started_at?).ok()?;
    let end = match finished_at {
        Some(value) => DateTime::parse_from_rfc3339(value).ok()?,
        None => Utc::now().into(),
    };
    Some(end.signed_duration_since(start).num_milliseconds().max(0))
}

pub(crate) async fn list_activity_events(
    database: &Database,
    input: ActivityFilterInput,
) -> Result<Vec<ActivityEvent>, ActivityError> {
    let ValidatedActivityFilters {
        workspace_id,
        profile_id,
        event_type,
        outcome,
        limit,
    } = validate_filters(&input)?;
    let mut transaction = database.pool().begin().await?;
    ensure_workspace(&mut transaction, &workspace_id).await?;
    if let Some(profile_id) = profile_id.as_deref() {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM profiles WHERE id = ?1 AND workspace_id = ?2)",
        )
        .bind(profile_id)
        .bind(&workspace_id)
        .fetch_one(&mut *transaction)
        .await?;
        if !exists {
            return Err(ActivityError::InvalidReference);
        }
    }
    let rows = sqlx::query_as::<_, ActivityRow>(
        "WITH timeline AS ( \
             SELECT 'activity:' || activity_logs.id AS event_id, 'activity' AS record_kind, \
                    activity_logs.event_type, activity_logs.workspace_id, activity_logs.profile_id, \
                    profiles.name AS profile_name, activity_logs.batch_id, job_batches.name AS batch_name, \
                    activity_logs.job_id, activity_logs.job_run_id, activity_logs.from_state, \
                    activity_logs.to_state, activity_logs.error_code, activity_logs.occurred_at, \
                    CASE WHEN job_runs.started_at IS NOT NULL THEN MAX(0, CAST( \
                        (julianday(COALESCE(job_runs.finished_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))) \
                         - julianday(job_runs.started_at)) * 86400000 AS INTEGER)) END AS duration_ms \
             FROM activity_logs \
             JOIN profiles ON profiles.id = activity_logs.profile_id \
                 AND profiles.workspace_id = activity_logs.workspace_id \
             JOIN job_batches ON job_batches.id = activity_logs.batch_id \
                 AND job_batches.workspace_id = activity_logs.workspace_id \
                 AND job_batches.profile_id = activity_logs.profile_id \
             LEFT JOIN job_runs ON job_runs.id = activity_logs.job_run_id \
             UNION ALL \
             SELECT 'audit:' || audit_logs.id AS event_id, 'audit' AS record_kind, \
                    audit_logs.action AS event_type, audit_logs.workspace_id, audit_logs.profile_id, \
                    profiles.name AS profile_name, audit_logs.batch_id, job_batches.name AS batch_name, \
                    NULL AS job_id, NULL AS job_run_id, NULL AS from_state, 'accepted' AS to_state, \
                    NULL AS error_code, audit_logs.occurred_at, NULL AS duration_ms \
             FROM audit_logs \
             JOIN profiles ON profiles.id = audit_logs.profile_id \
                 AND profiles.workspace_id = audit_logs.workspace_id \
             JOIN job_batches ON job_batches.id = audit_logs.batch_id \
                 AND job_batches.workspace_id = audit_logs.workspace_id \
                 AND job_batches.profile_id = audit_logs.profile_id \
         ) \
         SELECT event_id, record_kind, event_type, workspace_id, profile_id, profile_name, \
                batch_id, batch_name, job_id, job_run_id, from_state, to_state, error_code, \
                occurred_at, duration_ms \
         FROM timeline WHERE workspace_id = ?1 \
           AND (?2 IS NULL OR profile_id = ?2) \
           AND (?3 IS NULL OR event_type = ?3) \
           AND (?4 IS NULL OR \
                CASE ?4 \
                    WHEN 'success' THEN to_state IN ('completed', 'succeeded', 'accepted') \
                    WHEN 'failure' THEN to_state = 'failed' \
                    WHEN 'unknown_result' THEN to_state = 'unknown_result' \
                    WHEN 'interrupted' THEN to_state = 'interrupted' \
                    WHEN 'active' THEN to_state IN ('queued', 'running', 'paused') \
                    WHEN 'cancelled' THEN to_state = 'cancelled' \
                    ELSE 0 \
                END) \
         ORDER BY occurred_at DESC, event_id DESC LIMIT ?5",
    )
    .bind(&workspace_id)
    .bind(profile_id)
    .bind(event_type)
    .bind(outcome)
    .bind(i64::from(limit))
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(rows
        .into_iter()
        .map(|row| ActivityEvent {
            id: row.event_id,
            record_kind: row.record_kind,
            event_type: row.event_type,
            workspace_id: row.workspace_id,
            profile_id: row.profile_id,
            profile_name: row.profile_name,
            batch_id: row.batch_id,
            batch_name: row.batch_name,
            job_id: row.job_id,
            job_run_id: row.job_run_id,
            from_state: row.from_state,
            to_state: row.to_state,
            error_code: row.error_code,
            occurred_at: row.occurred_at,
            duration_ms: row.duration_ms,
        })
        .collect())
}

pub(crate) async fn get_activity_run_detail(
    database: &Database,
    workspace_id: &str,
    run_id: &str,
) -> Result<ActivityRunDetail, ActivityError> {
    let workspace_id = validate_uuid(workspace_id)?;
    let run_id = validate_uuid(run_id)?;
    let mut transaction = database.pool().begin().await?;
    ensure_workspace(&mut transaction, &workspace_id).await?;
    let row = sqlx::query_as::<_, RunDetailRow>(
        "SELECT job_runs.id AS run_id, job_runs.attempt, job_runs.state, job_runs.error_code, \
                job_runs.started_at, job_runs.finished_at, jobs.id AS job_id, jobs.profile_id, \
                profiles.name AS profile_name, job_batches.id AS batch_id, job_batches.name AS batch_name, \
                jobs.source_url \
         FROM job_runs JOIN jobs ON jobs.id = job_runs.job_id \
         JOIN job_batches ON job_batches.id = jobs.batch_id \
         JOIN profiles ON profiles.id = jobs.profile_id AND profiles.workspace_id = jobs.workspace_id \
         WHERE job_runs.id = ?1 AND jobs.workspace_id = ?2 \
           AND job_batches.workspace_id = ?2 AND profiles.workspace_id = ?2",
    )
    .bind(&run_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(ActivityError::RunNotFound)?;
    let step_rows = sqlx::query_as::<_, StepDetailRow>(
        "SELECT step_key, state, error_code, started_at, finished_at, completeness, \
                result_byte_count, result_character_count \
         FROM step_runs WHERE job_run_id = ?1 ORDER BY ordinal",
    )
    .bind(&run_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    let source_url = validate_persistable_read_url(&row.source_url).ok();
    let steps = step_rows
        .into_iter()
        .map(|step| ActivityStepDetail {
            duration_ms: duration_ms(step.started_at.as_deref(), step.finished_at.as_deref()),
            step_key: step.step_key,
            state: step.state,
            error_code: step.error_code,
            started_at: step.started_at,
            finished_at: step.finished_at,
            completeness: step.completeness,
            result_byte_count: step.result_byte_count,
            result_character_count: step.result_character_count,
        })
        .collect();
    Ok(ActivityRunDetail {
        duration_ms: duration_ms(Some(&row.started_at), row.finished_at.as_deref()),
        run_id: row.run_id,
        attempt: row.attempt,
        state: row.state,
        error_code: row.error_code,
        started_at: row.started_at,
        finished_at: row.finished_at,
        job_id: row.job_id,
        profile_id: row.profile_id,
        profile_name: row.profile_name,
        batch_id: row.batch_id,
        batch_name: row.batch_name,
        source_url,
        steps,
    })
}

pub(crate) async fn resolve_activity_source_url(
    database: &Database,
    workspace_id: &str,
    job_id: &str,
) -> Result<String, ActivityError> {
    let workspace_id = validate_uuid(workspace_id)?;
    let job_id = validate_uuid(job_id)?;
    let mut transaction = database.pool().begin().await?;
    ensure_workspace(&mut transaction, &workspace_id).await?;
    let source_url = sqlx::query_scalar::<_, String>(
        "SELECT jobs.source_url FROM jobs \
         JOIN job_batches ON job_batches.id = jobs.batch_id \
             AND job_batches.workspace_id = jobs.workspace_id \
             AND job_batches.profile_id = jobs.profile_id \
         WHERE jobs.id = ?1 AND jobs.workspace_id = ?2",
    )
    .bind(&job_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(ActivityError::SourceNotFound)?;
    let source_url =
        validate_persistable_read_url(&source_url).map_err(|_| ActivityError::InvalidSourceUrl)?;
    transaction.commit().await?;
    Ok(source_url)
}

pub(crate) async fn open_activity_source(
    app: &tauri::AppHandle,
    database: &Database,
    workspace_id: &str,
    job_id: &str,
) -> Result<(), ActivityError> {
    use tauri_plugin_opener::OpenerExt;

    let source_url = resolve_activity_source_url(database, workspace_id, job_id).await?;
    app.opener()
        .open_url(&source_url, None::<&str>)
        .map_err(|_| ActivityError::OpenFailed)
}

#[cfg(test)]
mod tests {
    use super::{
        ActivityError, ActivityFilterInput, get_activity_run_detail, list_activity_events,
        resolve_activity_source_url,
    };
    use crate::{
        database::Database,
        job_queue::{CreateReadBatchRequest, create_profile_read_batch},
        profiles::create_profile,
        workspace::{create_workspace, select_workspace},
    };
    use std::{
        fs,
        path::{Path, PathBuf},
        time::{SystemTime, UNIX_EPOCH},
    };

    const STARTED_AT: &str = "2026-12-11T10:00:00.000Z";
    const FINISHED_AT: &str = "2026-12-11T10:00:03.000Z";
    const SOURCE_URL: &str = "https://www.facebook.com/groups/123?view=posts";

    struct TempDirectory(PathBuf);

    impl TempDirectory {
        fn new(label: &str) -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock is after Unix epoch")
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "social-agent-studio-activity-{label}-{}-{nonce}",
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

    struct SeededRun {
        workspace_id: String,
        profile_id: String,
        job_id: String,
        run_id: String,
    }

    async fn seed_run(database: &Database, run_state: &str) -> SeededRun {
        let workspace = create_workspace(database, "Activity workspace", "UTC", "en")
            .await
            .expect("create workspace");
        let profile = create_profile(database, "Activity profile")
            .await
            .expect("create profile");
        let batch = create_profile_read_batch(
            database,
            CreateReadBatchRequest {
                workspace_id: workspace.id.clone(),
                profile_id: profile.id.clone(),
                name: "Activity read".to_owned(),
                idempotency_key: uuid::Uuid::new_v4().to_string(),
                source_urls: vec![SOURCE_URL.to_owned()],
            },
        )
        .await
        .expect("create read batch");
        let job_id = batch.jobs[0].id.clone();
        let run_id = uuid::Uuid::new_v4().to_string();
        let job_state = if run_state == "succeeded" {
            "succeeded"
        } else {
            run_state
        };
        let batch_state = match run_state {
            "succeeded" => "completed",
            "unknown_result" => "unknown_result",
            _ => "failed",
        };
        sqlx::query("UPDATE job_batches SET state = 'running', updated_at = ?1 WHERE id = ?2")
            .bind(STARTED_AT)
            .bind(&batch.id)
            .execute(database.pool())
            .await
            .expect("start batch");
        sqlx::query("UPDATE jobs SET state = 'running', updated_at = ?1 WHERE id = ?2")
            .bind(STARTED_AT)
            .bind(&job_id)
            .execute(database.pool())
            .await
            .expect("start job");
        sqlx::query(
            "INSERT INTO job_runs \
             (id, job_id, attempt, lease_owner_id, state, started_at) \
             VALUES (?1, ?2, 1, ?3, 'running', ?4)",
        )
        .bind(&run_id)
        .bind(&job_id)
        .bind(uuid::Uuid::new_v4().to_string())
        .bind(STARTED_AT)
        .execute(database.pool())
        .await
        .expect("insert run");
        let step_id = uuid::Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO step_runs (id, job_run_id, ordinal, step_key, state) \
             VALUES (?1, ?2, 0, 'read', 'queued')",
        )
        .bind(&step_id)
        .bind(&run_id)
        .execute(database.pool())
        .await
        .expect("insert read step");
        sqlx::query("UPDATE step_runs SET state = 'running', started_at = ?1 WHERE id = ?2")
            .bind(STARTED_AT)
            .bind(&step_id)
            .execute(database.pool())
            .await
            .expect("start read step");
        sqlx::query(
            "UPDATE step_runs SET state = 'succeeded', completeness = 'complete', \
             result_byte_count = 10, result_character_count = 8, finished_at = ?1 WHERE id = ?2",
        )
        .bind(FINISHED_AT)
        .bind(&step_id)
        .execute(database.pool())
        .await
        .expect("finish read step");
        let error_code = (run_state == "failed").then_some("read_failed");
        sqlx::query(
            "UPDATE job_runs SET state = ?1, error_code = ?2, finished_at = ?3 WHERE id = ?4",
        )
        .bind(run_state)
        .bind(error_code)
        .bind(FINISHED_AT)
        .bind(&run_id)
        .execute(database.pool())
        .await
        .expect("finish run");
        sqlx::query("UPDATE jobs SET state = ?1, updated_at = ?2 WHERE id = ?3")
            .bind(job_state)
            .bind(FINISHED_AT)
            .bind(&job_id)
            .execute(database.pool())
            .await
            .expect("finish job");
        sqlx::query("UPDATE job_batches SET state = ?1, updated_at = ?2 WHERE id = ?3")
            .bind(batch_state)
            .bind(FINISHED_AT)
            .bind(&batch.id)
            .execute(database.pool())
            .await
            .expect("finish batch");
        SeededRun {
            workspace_id: workspace.id,
            profile_id: profile.id,
            job_id,
            run_id,
        }
    }

    #[test]
    fn activity_filters_are_bounded_and_workspace_scoped() {
        let temp = TempDirectory::new("workspace-filter");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let first = seed_run(&database, "succeeded").await;
            let second = seed_run(&database, "unknown_result").await;
            let events = list_activity_events(
                &database,
                ActivityFilterInput {
                    workspace_id: second.workspace_id.clone(),
                    profile_id: Some(second.profile_id.clone()),
                    event_type: Some("run_finished".to_owned()),
                    outcome: Some("unknown_result".to_owned()),
                    limit: Some(250),
                },
            )
            .await
            .expect("list selected workspace activity");
            assert!(!events.is_empty());
            assert!(events.iter().all(|event| {
                event.profile_id == second.profile_id && event.to_state == "unknown_result"
            }));
            assert_eq!(
                list_activity_events(
                    &database,
                    ActivityFilterInput {
                        workspace_id: "not-a-uuid".to_owned(),
                        profile_id: None,
                        event_type: None,
                        outcome: None,
                        limit: Some(250),
                    },
                )
                .await,
                Err(ActivityError::InvalidReference)
            );
            assert_eq!(
                list_activity_events(
                    &database,
                    ActivityFilterInput {
                        workspace_id: second.workspace_id.clone(),
                        profile_id: Some("not-a-uuid".to_owned()),
                        event_type: None,
                        outcome: None,
                        limit: Some(250),
                    },
                )
                .await,
                Err(ActivityError::InvalidReference)
            );
            assert_eq!(
                list_activity_events(
                    &database,
                    ActivityFilterInput {
                        workspace_id: second.workspace_id.clone(),
                        profile_id: None,
                        event_type: Some("arbitrary_sql".to_owned()),
                        outcome: None,
                        limit: Some(250),
                    },
                )
                .await,
                Err(ActivityError::InvalidFilter)
            );
            assert_eq!(
                list_activity_events(
                    &database,
                    ActivityFilterInput {
                        workspace_id: second.workspace_id.clone(),
                        profile_id: None,
                        event_type: None,
                        outcome: Some("arbitrary_state".to_owned()),
                        limit: Some(250),
                    },
                )
                .await,
                Err(ActivityError::InvalidFilter)
            );
            assert_eq!(
                list_activity_events(
                    &database,
                    ActivityFilterInput {
                        workspace_id: first.workspace_id,
                        profile_id: None,
                        event_type: None,
                        outcome: None,
                        limit: Some(250),
                    },
                )
                .await,
                Err(ActivityError::WorkspaceChanged)
            );
            assert_eq!(
                list_activity_events(
                    &database,
                    ActivityFilterInput {
                        workspace_id: second.workspace_id,
                        profile_id: None,
                        event_type: None,
                        outcome: None,
                        limit: Some(251),
                    },
                )
                .await,
                Err(ActivityError::InvalidFilter)
            );
        });
    }

    #[test]
    fn activity_outcome_filter_keeps_success_failure_and_unknown_distinct() {
        let temp = TempDirectory::new("outcome-filter");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let succeeded = seed_run(&database, "succeeded").await;
            let failed = seed_run(&database, "failed").await;
            let unknown = seed_run(&database, "unknown_result").await;

            for (workspace_id, outcome, state) in [
                (succeeded.workspace_id.as_str(), "success", "succeeded"),
                (failed.workspace_id.as_str(), "failure", "failed"),
                (
                    unknown.workspace_id.as_str(),
                    "unknown_result",
                    "unknown_result",
                ),
            ] {
                select_workspace(&database, workspace_id)
                    .await
                    .expect("select outcome fixture workspace");
                let events = list_activity_events(
                    &database,
                    ActivityFilterInput {
                        workspace_id: workspace_id.to_owned(),
                        profile_id: None,
                        event_type: Some("run_finished".to_owned()),
                        outcome: Some(outcome.to_owned()),
                        limit: Some(250),
                    },
                )
                .await
                .expect("filter run outcome");
                assert!(!events.is_empty(), "{outcome} event should be present");
                assert!(events.iter().all(|event| event.to_state == state));
            }
        });
    }

    #[test]
    fn run_details_preserve_unknown_result_steps_and_duration_after_restart() {
        let temp = TempDirectory::new("run-detail-restart");
        let path = temp.path().join("workspace.sqlite3");
        tauri::async_runtime::block_on(async {
            let database = Database::open(&path).await.expect("open database");
            let seeded = seed_run(&database, "unknown_result").await;
            database.pool().close().await;

            let reopened = Database::open(&path).await.expect("reopen database");
            let detail = get_activity_run_detail(&reopened, &seeded.workspace_id, &seeded.run_id)
                .await
                .expect("read durable run detail");
            assert_eq!(detail.run_id, seeded.run_id);
            assert_eq!(detail.state, "unknown_result");
            assert_eq!(detail.started_at, STARTED_AT);
            assert_eq!(detail.finished_at.as_deref(), Some(FINISHED_AT));
            assert_eq!(detail.duration_ms, Some(3_000));
            assert_eq!(detail.source_url.as_deref(), Some(SOURCE_URL));
            assert_eq!(detail.steps.len(), 1);
            assert_eq!(detail.steps[0].step_key, "read");
            assert_eq!(detail.steps[0].result_byte_count, Some(10));
            assert_eq!(detail.steps[0].result_character_count, Some(8));
            assert!(detail.steps[0].error_code.is_none());
        });
    }

    #[test]
    fn source_resolution_uses_the_selected_workspace_job_and_read_url_policy() {
        let temp = TempDirectory::new("source-link");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open database");
            let seeded = seed_run(&database, "succeeded").await;
            assert_eq!(
                resolve_activity_source_url(&database, &seeded.workspace_id, &seeded.job_id).await,
                Ok(SOURCE_URL.to_owned())
            );

            for unsafe_url in [
                "https://example.invalid/private",
                "https://person@www.facebook.com/groups/123",
                "https://www.facebook.com/groups/123?access_token=private",
            ] {
                sqlx::query("UPDATE jobs SET source_url = ?1 WHERE id = ?2")
                    .bind(unsafe_url)
                    .bind(&seeded.job_id)
                    .execute(database.pool())
                    .await
                    .expect("install untrusted legacy URL fixture");
                assert_eq!(
                    resolve_activity_source_url(&database, &seeded.workspace_id, &seeded.job_id,)
                        .await,
                    Err(ActivityError::InvalidSourceUrl),
                    "unsafe stored URL must be rejected: {unsafe_url}"
                );
            }
            assert_eq!(
                resolve_activity_source_url(
                    &database,
                    "fc08a937-f14f-4df6-b999-84b4c5b765d0",
                    &seeded.job_id,
                )
                .await,
                Err(ActivityError::WorkspaceChanged)
            );
        });
    }
}
