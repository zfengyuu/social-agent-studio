use serde::Serialize;
use sqlx::{
    SqlitePool,
    migrate::{MigrateError, Migrator},
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions},
};
use std::{
    error::Error,
    fmt, fs, io,
    path::{Path, PathBuf},
    time::Duration,
};

pub(crate) static MIGRATOR: Migrator = sqlx::migrate!("./migrations");

pub struct Database {
    pool: SqlitePool,
    path: PathBuf,
}

#[derive(Debug, Serialize)]
pub struct DatabaseInfo {
    pub path: String,
    pub schema_version: i64,
    pub journal_mode: String,
}

#[derive(Debug)]
pub enum DatabaseError {
    Directory(io::Error),
    Connect(sqlx::Error),
    Migration(MigrateError),
    WorkflowRegistrySeed,
    Diagnostics(sqlx::Error),
}

impl fmt::Display for DatabaseError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Directory(_) => "Unable to prepare the application database directory.",
            Self::Connect(_) => "Unable to connect to the application database.",
            Self::Migration(_) => "Unable to migrate the application database.",
            Self::WorkflowRegistrySeed => "Unable to seed the workflow registry.",
            Self::Diagnostics(_) => "Unable to read application database diagnostics.",
        })
    }
}

impl Error for DatabaseError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::Directory(error) => Some(error),
            Self::Connect(error) | Self::Diagnostics(error) => Some(error),
            Self::Migration(error) => Some(error),
            Self::WorkflowRegistrySeed => None,
        }
    }
}

impl Database {
    pub(crate) fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    pub async fn open(path: impl AsRef<Path>) -> Result<Self, DatabaseError> {
        let path = path.as_ref().to_path_buf();
        if let Some(parent) = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
        {
            fs::create_dir_all(parent).map_err(DatabaseError::Directory)?;
        }

        let options = SqliteConnectOptions::new()
            .filename(&path)
            .create_if_missing(true)
            .foreign_keys(true)
            .journal_mode(SqliteJournalMode::Wal)
            .busy_timeout(Duration::from_secs(5));
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await
            .map_err(DatabaseError::Connect)?;

        MIGRATOR
            .run(&pool)
            .await
            .map_err(DatabaseError::Migration)?;
        crate::workflow_registry::seed_catalog(&pool)
            .await
            .map_err(|_| DatabaseError::WorkflowRegistrySeed)?;

        Ok(Self { pool, path })
    }

    pub async fn info(&self) -> Result<DatabaseInfo, DatabaseError> {
        let schema_version = sqlx::query_scalar::<_, i64>(
            "SELECT COALESCE(MAX(version), 0) FROM _sqlx_migrations WHERE success = TRUE",
        )
        .fetch_one(&self.pool)
        .await
        .map_err(DatabaseError::Diagnostics)?;
        let journal_mode = sqlx::query_scalar::<_, String>("PRAGMA journal_mode")
            .fetch_one(&self.pool)
            .await
            .map_err(DatabaseError::Diagnostics)?;

        Ok(DatabaseInfo {
            path: self.path.to_string_lossy().into_owned(),
            schema_version,
            journal_mode,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{Database, MIGRATOR};
    use sqlx::{
        Row,
        migrate::Migrator,
        sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions},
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
                "social-agent-studio-{label}-{}-{nonce}",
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

    #[test]
    fn fresh_database_enables_foreign_keys_and_wal() {
        let temp = TempDirectory::new("fresh");
        let path = temp.path().join("workspace.sqlite3");

        tauri::async_runtime::block_on(async {
            let database = Database::open(&path).await.expect("open fresh database");
            let info = database.info().await.expect("read database info");
            assert_eq!(info.schema_version, 20);
            assert_eq!(info.path, path.to_string_lossy());
            assert_eq!(info.journal_mode.to_ascii_lowercase(), "wal");
            assert_eq!(database.pool.options().get_max_connections(), 1);

            let invalid_timestamp = sqlx::query(
                "INSERT INTO app_metadata \
                 (key, value_json, created_at, updated_at) \
                 VALUES (?1, ?2, ?3, ?3)",
            )
            .bind("invalid.timestamp")
            .bind("null")
            .bind("2026-12-09 00:00:00");
            assert!(invalid_timestamp.execute(&database.pool).await.is_err());

            let foreign_keys: i64 = sqlx::query_scalar("PRAGMA foreign_keys")
                .fetch_one(&database.pool)
                .await
                .expect("read foreign-key pragma");
            assert_eq!(foreign_keys, 1);
        });
    }

    #[test]
    fn fresh_database_creates_persistent_job_queue_schema() {
        let temp = TempDirectory::new("job-queue");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open fresh database");
            let info = database.info().await.expect("read schema version");
            assert_eq!(
                info.schema_version, 20,
                "schema includes scheduled reads, activity logs and local recordings"
            );

            let tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' \
                 AND name IN ('job_batches', 'jobs', 'job_runs', 'step_runs') ORDER BY name",
            )
            .fetch_all(database.pool())
            .await
            .expect("list job queue tables");
            assert_eq!(tables, ["job_batches", "job_runs", "jobs", "step_runs"]);
        });
    }

    #[test]
    fn fresh_database_creates_activity_log_schema() {
        let temp = TempDirectory::new("activity-log-schema");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open fresh database");
            let info = database.info().await.expect("read schema version");
            assert_eq!(
                info.schema_version, 20,
                "migration 20 follows the local workflow recorder with AI provider storage"
            );

            let tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' \
                 AND name IN ('activity_logs', 'audit_logs') ORDER BY name",
            )
            .fetch_all(database.pool())
            .await
            .expect("list activity tables");
            assert_eq!(tables, ["activity_logs", "audit_logs"]);

            for table in ["activity_logs", "audit_logs"] {
                let columns: Vec<String> =
                    sqlx::query_scalar("SELECT name FROM pragma_table_info(?1) ORDER BY cid")
                        .bind(table)
                        .fetch_all(database.pool())
                        .await
                        .expect("list activity table columns");
                assert!(columns.contains(&"workspace_id".to_owned()));
                assert!(columns.contains(&"profile_id".to_owned()));
                assert!(!columns.iter().any(|column| matches!(
                    column.as_str(),
                    "payload"
                        | "page_text"
                        | "aria_snapshot"
                        | "screenshot_bytes"
                        | "cookie"
                        | "secret"
                )));
            }
        });
    }

    #[test]
    fn fresh_database_creates_scoped_ai_provider_schema_and_curated_model() {
        let temp = TempDirectory::new("ai-provider-schema");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open fresh database");
            let info = database.info().await.expect("read schema version");
            assert_eq!(info.schema_version, 20);

            let tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' \
                 AND name IN ('ai_providers', 'ai_models', 'ai_usage') ORDER BY name",
            )
            .fetch_all(database.pool())
            .await
            .expect("list AI provider tables");
            assert_eq!(tables, ["ai_models", "ai_providers", "ai_usage"]);

            let model = sqlx::query_as::<_, (String, String, i64)>(
                "SELECT provider_key, model_id, max_output_tokens FROM ai_models \
                 WHERE model_id = 'gpt-5.4-mini'",
            )
            .fetch_one(database.pool())
            .await
            .expect("read curated model");
            assert_eq!(model, ("openai".to_owned(), "gpt-5.4-mini".to_owned(), 16));

            let provider_columns: Vec<String> =
                sqlx::query_scalar("SELECT name FROM pragma_table_info('ai_providers')")
                    .fetch_all(database.pool())
                    .await
                    .expect("read provider columns");
            assert!(provider_columns.contains(&"workspace_id".to_owned()));
            assert!(!provider_columns.contains(&"secret_ref".to_owned()));
        });
    }

    #[test]
    fn version_nineteen_upgrade_adds_ai_provider_schema_and_preserves_existing_workspace() {
        let temp = TempDirectory::new("v19-ai-provider-upgrade");
        let path = temp.path().join("workspace.sqlite3");
        const WORKSPACE_ID: &str = "a5ca6f3a-32bc-4a93-9b88-1e5a53304431";
        const CREATED_AT: &str = "2026-12-12T00:00:00.000Z";

        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true)
                        .foreign_keys(true)
                        .journal_mode(SqliteJournalMode::Wal),
                )
                .await
                .expect("create v19 database");
            MIGRATOR
                .run_to(19, &pool)
                .await
                .expect("apply migrations through v19");
            sqlx::query(
                "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) \
                 VALUES (?1, 'Retained workspace', 'UTC', ?2, ?2)",
            )
            .bind(WORKSPACE_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v19 workspace");
            pool.close().await;

            let upgraded = Database::open(&path).await.expect("upgrade v19 to v20");
            assert_eq!(upgraded.info().await.unwrap().schema_version, 20);
            let model_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ai_models")
                .fetch_one(upgraded.pool())
                .await
                .unwrap();
            assert_eq!(model_count, 1);
            let workspace_name: String =
                sqlx::query_scalar("SELECT name FROM workspaces WHERE id = ?1")
                    .bind(WORKSPACE_ID)
                    .fetch_one(upgraded.pool())
                    .await
                    .expect("read retained v19 workspace");
            assert_eq!(workspace_name, "Retained workspace");
        });
    }

    #[test]
    fn version_eighteen_upgrade_creates_local_workflow_recording_schema() {
        let temp = TempDirectory::new("v18-workflow-recording-upgrade");
        let path = temp.path().join("workspace.sqlite3");
        const WORKSPACE_ID: &str = "3783d332-9dfa-49f1-88ba-6fa50820dd6f";
        const CREATED_AT: &str = "2026-12-11T00:00:00.000Z";

        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true)
                        .foreign_keys(true)
                        .journal_mode(SqliteJournalMode::Wal),
                )
                .await
                .expect("create v18 database");
            MIGRATOR
                .run_to(18, &pool)
                .await
                .expect("apply migrations through v18");
            sqlx::query(
                "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) \
                 VALUES (?1, 'Recorder workspace', 'UTC', ?2, ?2)",
            )
            .bind(WORKSPACE_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v18 workspace");
            pool.close().await;

            let upgraded = Database::open(&path).await.expect("upgrade v18 to v20");
            assert_eq!(
                upgraded
                    .info()
                    .await
                    .expect("read upgraded schema")
                    .schema_version,
                20
            );
            let tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' \
                 AND name IN ('workflow_recordings', 'workflow_recording_versions', 'workflow_steps') \
                 ORDER BY name",
            )
            .fetch_all(upgraded.pool())
            .await
            .expect("list recording tables");
            assert_eq!(
                tables,
                [
                    "workflow_recording_versions",
                    "workflow_recordings",
                    "workflow_steps"
                ]
            );
            let columns: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM pragma_table_info('workflow_steps') ORDER BY cid",
            )
            .fetch_all(upgraded.pool())
            .await
            .expect("list workflow step columns");
            assert!(columns.contains(&"action".to_owned()));
            assert!(columns.contains(&"target_key".to_owned()));
            assert!(columns.contains(&"option_key".to_owned()));
            assert!(!columns.iter().any(|column| matches!(
                column.as_str(),
                "value" | "payload" | "selector" | "url" | "page_text" | "password"
            )));
            let retained_workspace: String =
                sqlx::query_scalar("SELECT name FROM workspaces WHERE id = ?1")
                    .bind(WORKSPACE_ID)
                    .fetch_one(upgraded.pool())
                    .await
                    .expect("read retained v18 workspace");
            assert_eq!(retained_workspace, "Recorder workspace");
        });
    }

    #[test]
    fn version_seventeen_upgrade_preserves_queue_and_backfills_activity() {
        let temp = TempDirectory::new("v17-activity-upgrade");
        let path = temp.path().join("workspace.sqlite3");
        const WORKSPACE_ID: &str = "21d12c7e-37a6-4e23-9134-6d1eab3c1052";
        const PROFILE_ID: &str = "71ca713a-c7e0-4e5b-a8d7-0db8723aaae2";
        const STORAGE_KEY: &str = "816aa8ed-45b0-4f33-987f-c09e0b49e112";
        const BATCH_ID: &str = "5b0a9e67-b6c2-4298-93bf-87ee1c1ea652";
        const JOB_ID: &str = "d3848bb5-a46f-4a9b-a77a-4d6f23bd2faf";
        const RUN_ID: &str = "579e3598-3fd7-46a9-96f4-350f6a74ad13";
        const LEASE_OWNER_ID: &str = "3b1e9b57-4327-4890-94e4-9ee7d71f10c5";
        const CREATED_AT: &str = "2026-12-11T00:00:00.000Z";
        const FINISHED_AT: &str = "2026-12-11T00:00:03.000Z";

        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true)
                        .foreign_keys(true)
                        .journal_mode(SqliteJournalMode::Wal),
                )
                .await
                .expect("create v17 database");
            MIGRATOR
                .run_to(17, &pool)
                .await
                .expect("apply migrations through v17");
            sqlx::query(
                "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) \
                 VALUES (?1, 'Activity workspace', 'UTC', ?2, ?2)",
            )
            .bind(WORKSPACE_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v17 workspace");
            sqlx::query(
                "INSERT INTO profiles \
                 (id, workspace_id, name, storage_key, status, archived_at, created_at, updated_at) \
                 VALUES (?1, ?2, 'Activity profile', ?3, 'active', NULL, ?4, ?4)",
            )
            .bind(PROFILE_ID)
            .bind(WORKSPACE_ID)
            .bind(STORAGE_KEY)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v17 profile");
            sqlx::query(
                "INSERT INTO app_metadata (key, value_json, created_at, updated_at) \
                 VALUES ('selected_workspace_id', json_quote(?1), ?2, ?2)",
            )
            .bind(WORKSPACE_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("select v17 workspace");
            sqlx::query(
                "INSERT INTO job_batches \
                 (id, workspace_id, profile_id, name, idempotency_key, payload_hash, state, created_at, updated_at) \
                 VALUES (?1, ?2, ?3, 'Historical read', 'a4fcf86d-192c-4849-a92d-2d13b4bf8f07', \
                         ?4, 'completed', ?5, ?6)",
            )
            .bind(BATCH_ID)
            .bind(WORKSPACE_ID)
            .bind(PROFILE_ID)
            .bind("a".repeat(64))
            .bind(CREATED_AT)
            .bind(FINISHED_AT)
            .execute(&pool)
            .await
            .expect("insert v17 batch");
            sqlx::query(
                "INSERT INTO jobs \
                 (id, batch_id, workspace_id, profile_id, ordinal, kind, source_url, state, created_at, updated_at) \
                 VALUES (?1, ?2, ?3, ?4, 0, 'profile_read', 'https://www.facebook.com/groups/123', \
                         'succeeded', ?5, ?6)",
            )
            .bind(JOB_ID)
            .bind(BATCH_ID)
            .bind(WORKSPACE_ID)
            .bind(PROFILE_ID)
            .bind(CREATED_AT)
            .bind(FINISHED_AT)
            .execute(&pool)
            .await
            .expect("insert v17 job");
            sqlx::query(
                "INSERT INTO job_runs \
                 (id, job_id, attempt, lease_owner_id, state, started_at, finished_at) \
                 VALUES (?1, ?2, 1, ?3, 'succeeded', ?4, ?5)",
            )
            .bind(RUN_ID)
            .bind(JOB_ID)
            .bind(LEASE_OWNER_ID)
            .bind(CREATED_AT)
            .bind(FINISHED_AT)
            .execute(&pool)
            .await
            .expect("insert v17 run");
            for (ordinal, step_key) in ["navigate", "read", "snapshot"].into_iter().enumerate() {
                sqlx::query(
                    "INSERT INTO step_runs \
                     (id, job_run_id, ordinal, step_key, state, completeness, result_byte_count, \
                      result_character_count, started_at, finished_at) \
                     VALUES (?1, ?2, ?3, ?4, 'succeeded', 'complete', 10, 8, ?5, ?6)",
                )
                .bind(uuid::Uuid::new_v4().to_string())
                .bind(RUN_ID)
                .bind(ordinal as i64)
                .bind(step_key)
                .bind(CREATED_AT)
                .bind(FINISHED_AT)
                .execute(&pool)
                .await
                .expect("insert v17 step");
            }
            pool.close().await;

            let upgraded = Database::open(&path).await.expect("upgrade v17 to v18");
            assert_eq!(
                upgraded
                    .info()
                    .await
                    .expect("read upgraded version")
                    .schema_version,
                20
            );
            let queue_rows: i64 = sqlx::query_scalar(
                "SELECT (SELECT COUNT(*) FROM job_batches WHERE id = ?1) \
                 + (SELECT COUNT(*) FROM jobs WHERE id = ?2) \
                 + (SELECT COUNT(*) FROM job_runs WHERE id = ?3) \
                 + (SELECT COUNT(*) FROM step_runs WHERE job_run_id = ?3)",
            )
            .bind(BATCH_ID)
            .bind(JOB_ID)
            .bind(RUN_ID)
            .fetch_one(upgraded.pool())
            .await
            .expect("count retained queue rows");
            assert_eq!(queue_rows, 6, "batch, job, run and three steps survive");
            let event_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM activity_logs WHERE workspace_id = ?1")
                    .bind(WORKSPACE_ID)
                    .fetch_one(upgraded.pool())
                    .await
                    .expect("count backfilled activity");
            assert_eq!(
                event_count, 9,
                "only reconstructible lifecycle facts are backfilled"
            );
            let snapshots: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM activity_logs WHERE event_type = 'migration_snapshot' \
                 AND to_state IN ('completed', 'succeeded') AND job_run_id IS NULL",
            )
            .fetch_one(upgraded.pool())
            .await
            .expect("count labeled historical state snapshots");
            assert_eq!(
                snapshots, 2,
                "current batch/job state is labeled as a snapshot"
            );
            let audit_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs")
                .fetch_one(upgraded.pool())
                .await
                .expect("count newly created audit rows");
            assert_eq!(audit_count, 0, "v17 has no user-action history to backfill");
        });
    }

    #[test]
    fn fresh_database_creates_workspace_scoped_action_approval_schema() {
        let temp = TempDirectory::new("action-approvals");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open fresh database");
            let info = database.info().await.expect("read schema version");
            assert_eq!(
                info.schema_version, 20,
                "schema includes action approvals, scheduled reads and local recordings"
            );
            let tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'action_approvals'",
            )
            .fetch_all(database.pool())
            .await
            .expect("list action approval table");
            assert_eq!(tables, ["action_approvals"]);
        });
    }

    #[test]
    fn version_sixteen_upgrade_preserves_profiles_and_creates_scheduler_schema() {
        let temp = TempDirectory::new("v16-scheduler-upgrade");
        let path = temp.path().join("workspace.sqlite3");
        const WORKSPACE_ID: &str = "89c11e25-0a36-40c2-a458-b65c8540abaf";
        const PROFILE_ID: &str = "d09be33f-f4e3-469e-9da6-efc08aa31bf4";
        const STORAGE_KEY: &str = "740fe513-aa93-46d8-af59-326650521aa8";
        const CREATED_AT: &str = "2026-12-11T00:00:00.000Z";

        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true)
                        .foreign_keys(true)
                        .journal_mode(SqliteJournalMode::Wal),
                )
                .await
                .expect("create v16 database");
            MIGRATOR
                .run_to(16, &pool)
                .await
                .expect("apply migrations through v16");
            sqlx::query(
                "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) \
                 VALUES (?1, 'Retained scheduler workspace', 'UTC', ?2, ?2)",
            )
            .bind(WORKSPACE_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert existing v16 workspace");
            sqlx::query(
                "INSERT INTO profiles \
                 (id, workspace_id, name, storage_key, status, archived_at, created_at, updated_at) \
                 VALUES (?1, ?2, 'Retained scheduler profile', ?3, 'active', NULL, ?4, ?4)",
            )
            .bind(PROFILE_ID)
            .bind(WORKSPACE_ID)
            .bind(STORAGE_KEY)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert existing v16 profile");
            pool.close().await;

            let upgraded = Database::open(&path).await.expect("upgrade v16 to v17");
            assert_eq!(
                upgraded
                    .info()
                    .await
                    .expect("read schema version")
                    .schema_version,
                20
            );
            let retained: String = sqlx::query_scalar("SELECT name FROM profiles WHERE id = ?1")
                .bind(PROFILE_ID)
                .fetch_one(upgraded.pool())
                .await
                .expect("read retained profile");
            assert_eq!(retained, "Retained scheduler profile");
            let tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' \
                 AND name IN ('schedules', 'schedule_occurrences') ORDER BY name",
            )
            .fetch_all(upgraded.pool())
            .await
            .expect("list scheduled read tables");
            assert_eq!(tables, ["schedule_occurrences", "schedules"]);
        });
    }

    #[test]
    fn version_fifteen_upgrade_preserves_identity_target_readiness() {
        let temp = TempDirectory::new("v15-action-approval-upgrade");
        let path = temp.path().join("workspace.sqlite3");
        const WORKSPACE_ID: &str = "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f";
        const PROFILE_ID: &str = "06fd34be-af58-4a93-9288-01fb25b39b9a";
        const STORAGE_KEY: &str = "9e5d113d-2ac0-488b-89a0-3bcdb2c31421";
        const ACCOUNT_ID: &str = "c4b4adce-46b4-4dad-9829-91149c866c22";
        const IDENTITY_ID: &str = "b86aeb30-43bb-4a95-a510-3ef821b36fa0";
        const TARGET_ID: &str = "57a1271e-b11b-4f43-92d9-8c67b1ea62bc";
        const LINK_ID: &str = "772abb3e-bbe4-46e7-a8ea-62313d3e9eab";
        const CREATED_AT: &str = "2026-12-11T00:00:00.000Z";

        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true)
                        .foreign_keys(true)
                        .journal_mode(SqliteJournalMode::Wal),
                )
                .await
                .expect("create v15 database");
            MIGRATOR
                .run_to(15, &pool)
                .await
                .expect("apply migrations through v15");
            sqlx::query(
                "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) \
                 VALUES (?1, 'Retained approval workspace', 'UTC', ?2, ?2)",
            )
            .bind(WORKSPACE_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v15 workspace");
            sqlx::query(
                "INSERT INTO app_metadata (key, value_json, created_at, updated_at) \
                 VALUES ('selected_workspace_id', json_quote(?1), ?2, ?2)",
            )
            .bind(WORKSPACE_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert selected workspace");
            sqlx::query(
                "INSERT INTO profiles \
                 (id, workspace_id, name, storage_key, status, archived_at, created_at, updated_at) \
                 VALUES (?1, ?2, 'Retained profile', ?3, 'active', NULL, ?4, ?4)",
            )
            .bind(PROFILE_ID)
            .bind(WORKSPACE_ID)
            .bind(STORAGE_KEY)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v15 profile");
            sqlx::query(
                "INSERT INTO social_accounts \
                 (id, profile_id, platform, external_id, health, verified_at, checked_at, created_at, updated_at) \
                 VALUES (?1, ?2, 'facebook', '@retained', 'verified', ?3, ?3, ?3, ?3)",
            )
            .bind(ACCOUNT_ID)
            .bind(PROFILE_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v15 account");
            sqlx::query(
                "INSERT INTO social_identities \
                 (id, workspace_id, account_id, kind, external_id, display_name, created_at, updated_at) \
                 VALUES (?1, ?2, ?3, 'page', 'page-001', 'Retained Page', ?4, ?4)",
            )
            .bind(IDENTITY_ID)
            .bind(WORKSPACE_ID)
            .bind(ACCOUNT_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v15 identity");
            sqlx::query(
                "INSERT INTO social_targets \
                 (id, workspace_id, platform, kind, canonical_url, external_id, created_at, updated_at) \
                 VALUES (?1, ?2, 'facebook', 'page', 'https://facebook.com/retained', 'target-001', ?3, ?3)",
            )
            .bind(TARGET_ID)
            .bind(WORKSPACE_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v15 target");
            sqlx::query(
                "INSERT INTO identity_targets \
                 (id, workspace_id, identity_id, target_id, permissions_json, verified_at, created_at, updated_at) \
                 VALUES (?1, ?2, ?3, ?4, '{\"state\":\"user_confirmed\",\"source\":\"user_confirmation\"}', ?5, ?5, ?5)",
            )
            .bind(LINK_ID)
            .bind(WORKSPACE_ID)
            .bind(IDENTITY_ID)
            .bind(TARGET_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v15 confirmed actor-target link");
            pool.close().await;

            let upgraded = Database::open(&path).await.expect("upgrade v15 to v17");
            assert_eq!(
                upgraded
                    .info()
                    .await
                    .expect("read schema version")
                    .schema_version,
                20
            );
            let retained: (String, String, String, String) = sqlx::query_as(
                "SELECT profiles.name, social_identities.display_name, social_targets.canonical_url, \
                        identity_targets.permissions_json \
                 FROM profiles \
                 JOIN social_accounts ON social_accounts.profile_id = profiles.id \
                 JOIN social_identities ON social_identities.account_id = social_accounts.id \
                 JOIN identity_targets ON identity_targets.identity_id = social_identities.id \
                 JOIN social_targets ON social_targets.id = identity_targets.target_id \
                 WHERE identity_targets.id = ?1",
            )
            .bind(LINK_ID)
            .fetch_one(upgraded.pool())
            .await
            .expect("read preserved identity-target scope");
            assert_eq!(retained.0, "Retained profile");
            assert_eq!(retained.1, "Retained Page");
            assert_eq!(retained.2, "https://facebook.com/retained");
            assert!(retained.3.contains("user_confirmed"));
        });
    }

    #[test]
    fn version_fourteen_upgrade_preserves_workspace_profile_and_workflow_data() {
        let temp = TempDirectory::new("v14-job-queue-upgrade");
        let path = temp.path().join("workspace.sqlite3");
        const WORKSPACE_ID: &str = "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f";
        const PROFILE_ID: &str = "06fd34be-af58-4a93-9288-01fb25b39b9a";
        const STORAGE_KEY: &str = "9e5d113d-2ac0-488b-89a0-3bcdb2c31421";
        const WORKFLOW_ID: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
        const CREATED_AT: &str = "2026-12-11T00:00:00.000Z";

        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true)
                        .foreign_keys(true)
                        .journal_mode(SqliteJournalMode::Wal),
                )
                .await
                .expect("create a version-14 database");
            MIGRATOR
                .run_to(14, &pool)
                .await
                .expect("apply migrations through v14");

            sqlx::query(
                "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) \
                 VALUES (?1, 'Retained workspace', 'UTC', ?2, ?2)",
            )
            .bind(WORKSPACE_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v14 workspace");
            sqlx::query(
                "INSERT INTO app_metadata (key, value_json, created_at, updated_at) \
                 VALUES ('selected_workspace_id', json_quote(?1), ?2, ?2)",
            )
            .bind(WORKSPACE_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v14 selected workspace");
            sqlx::query(
                "INSERT INTO profiles \
                 (id, workspace_id, name, storage_key, status, archived_at, created_at, updated_at) \
                 VALUES (?1, ?2, 'Retained profile', ?3, 'active', NULL, ?4, ?4)",
            )
            .bind(PROFILE_ID)
            .bind(WORKSPACE_ID)
            .bind(STORAGE_KEY)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v14 profile");
            sqlx::query(
                "INSERT INTO workflow_templates \
                 (template_key, platform, category, title, reference_status, capability_status, \
                  template_version, dependencies_json, objective, safeguards, source_path, \
                  input_schema_json, updated_at) \
                 VALUES ('W001', 'facebook', 'publish', 'Facebook reference', 'BLOCKED', \
                  'catalog_only', 1, '[]', 'Read-only reference', 'No execution', \
                  'docs/phases/P05/W001.md', \
                  '{\"type\":\"object\",\"properties\":{},\"additionalProperties\":false}', ?1)",
            )
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v14 workflow template");
            sqlx::query(
                "INSERT INTO workflows \
                 (id, workspace_id, template_key, name, state, created_at, updated_at) \
                 VALUES (?1, ?2, 'W001', 'Retained draft', 'draft', ?3, ?3)",
            )
            .bind(WORKFLOW_ID)
            .bind(WORKSPACE_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v14 workflow draft");
            sqlx::query(
                "INSERT INTO workflow_versions \
                 (workflow_id, version, inputs_json, input_schema_json, created_at) \
                 VALUES (?1, 1, '{}', \
                  '{\"type\":\"object\",\"properties\":{},\"additionalProperties\":false}', ?2)",
            )
            .bind(WORKFLOW_ID)
            .bind(CREATED_AT)
            .execute(&pool)
            .await
            .expect("insert v14 immutable workflow version");
            pool.close().await;

            let upgraded = Database::open(&path)
                .await
                .expect("upgrade v14 database to v17");
            assert_eq!(
                upgraded
                    .info()
                    .await
                    .expect("read schema version")
                    .schema_version,
                20
            );
            let profile_name: String =
                sqlx::query_scalar("SELECT name FROM profiles WHERE id = ?1 AND workspace_id = ?2")
                    .bind(PROFILE_ID)
                    .bind(WORKSPACE_ID)
                    .fetch_one(upgraded.pool())
                    .await
                    .expect("read preserved profile");
            assert_eq!(profile_name, "Retained profile");
            let retained_workflow: (String, i64) = sqlx::query_as(
                "SELECT workflows.name, workflow_versions.version FROM workflows \
                 JOIN workflow_versions ON workflow_versions.workflow_id = workflows.id \
                 WHERE workflows.id = ?1",
            )
            .bind(WORKFLOW_ID)
            .fetch_one(upgraded.pool())
            .await
            .expect("read preserved workflow draft and version");
            assert_eq!(retained_workflow, ("Retained draft".to_owned(), 1));
        });
    }

    #[test]
    fn fresh_database_creates_profile_owned_evidence_and_cleanup_queue() {
        let temp = TempDirectory::new("profile-evidence");

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open fresh database");
            let info = database.info().await.expect("read current schema version");
            assert_eq!(info.schema_version, 20);

            let tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' \
                 AND name IN ('artifacts', 'artifact_cleanup_queue') ORDER BY name",
            )
            .fetch_all(database.pool())
            .await
            .expect("list evidence tables");
            assert_eq!(tables, ["artifact_cleanup_queue", "artifacts"]);

            let artifact_columns: Vec<String> = sqlx::query("PRAGMA table_info(artifacts)")
                .fetch_all(database.pool())
                .await
                .expect("inspect artifact columns")
                .into_iter()
                .map(|row| row.get("name"))
                .collect();
            assert_eq!(
                artifact_columns,
                [
                    "id",
                    "workspace_id",
                    "profile_id",
                    "relative_path",
                    "mime_type",
                    "byte_size",
                    "sha256",
                    "source_url",
                    "title",
                    "http_status",
                    "completeness",
                    "captured_at",
                    "expires_at"
                ]
            );

            let foreign_key_columns: Vec<String> =
                sqlx::query("PRAGMA foreign_key_list(artifacts)")
                    .fetch_all(database.pool())
                    .await
                    .expect("inspect artifact foreign keys")
                    .into_iter()
                    .filter(|row| row.get::<String, _>("table") == "profiles")
                    .map(|row| row.get("from"))
                    .collect();
            assert_eq!(foreign_key_columns, ["workspace_id", "profile_id"]);
        });
    }

    #[test]
    fn fresh_database_seeds_all_workflow_references_with_source_statuses() {
        let temp = TempDirectory::new("workflow-registry");

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open fresh database");
            let statuses: Vec<(String, i64)> = sqlx::query_as(
                "SELECT reference_status, COUNT(*) FROM workflow_templates \
                 GROUP BY reference_status ORDER BY reference_status",
            )
            .fetch_all(database.pool())
            .await
            .expect("read seeded workflow reference statuses");
            assert_eq!(
                statuses,
                [("BLOCKED".to_string(), 37), ("DEFERRED".to_string(), 20)]
            );

            let catalog_only: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM workflow_templates WHERE capability_status != 'catalog_only'",
            )
            .fetch_one(database.pool())
            .await
            .expect("read workflow capability states");
            assert_eq!(catalog_only, 0);

            for malformed in [
                r#"{"type":"object","properties":{}}"#,
                r#"{"type":"object","properties":{},"additionalProperties":null}"#,
            ] {
                let malformed_schema = sqlx::query(
                    "UPDATE workflow_templates SET input_schema_json = ?1 WHERE template_key = 'W001'",
                )
                .bind(malformed)
                .execute(database.pool())
                .await;
                assert!(
                    malformed_schema.is_err(),
                    "template schemas require an explicit additionalProperties policy"
                );
            }
        });
    }

    #[test]
    fn fresh_database_creates_profile_lease_and_browser_session_tables() {
        let temp = TempDirectory::new("profile-leases");

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open fresh database");
            let tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' \
                 AND name IN ('browser_sessions', 'profile_leases') ORDER BY name",
            )
            .fetch_all(database.pool())
            .await
            .expect("list profile session tables");

            assert_eq!(tables, ["browser_sessions", "profile_leases"]);
        });
    }

    #[test]
    fn fresh_database_creates_profile_detail_and_history_schema() {
        let temp = TempDirectory::new("profile-details");

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open fresh database");
            let info = database.info().await.expect("read current schema version");
            assert_eq!(info.schema_version, 20);

            let tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' \
                 AND name IN ('social_account_health_checks', 'profile_incidents', \
                              'profile_session_history') ORDER BY name",
            )
            .fetch_all(database.pool())
            .await
            .expect("list profile detail and history tables");
            assert_eq!(
                tables,
                [
                    "profile_incidents",
                    "profile_session_history",
                    "social_account_health_checks"
                ]
            );

            let notes: (String, String) = sqlx::query_as(
                "SELECT name, dflt_value FROM pragma_table_info('profiles') WHERE name = 'notes'",
            )
            .fetch_one(database.pool())
            .await
            .expect("inspect profile notes field");
            assert_eq!(notes, ("notes".to_owned(), "''".to_owned()));
        });
    }

    #[test]
    fn fresh_database_creates_workspace_scoped_network_configuration_schema() {
        let temp = TempDirectory::new("network-configs");

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open fresh database");
            let info = database.info().await.expect("read current schema version");
            assert_eq!(info.schema_version, 20);

            let tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' \
                 AND name IN ('network_configs', 'profile_network_assignments', \
                    'network_secret_cleanup_queue') ORDER BY name",
            )
            .fetch_all(database.pool())
            .await
            .expect("list network configuration tables");
            assert_eq!(
                tables,
                [
                    "network_configs",
                    "network_secret_cleanup_queue",
                    "profile_network_assignments"
                ]
            );
            let cleanup_foreign_keys: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM pragma_foreign_key_list('network_secret_cleanup_queue')",
            )
            .fetch_one(database.pool())
            .await
            .expect("inspect cleanup queue foreign keys");
            assert_eq!(cleanup_foreign_keys, 0);

            let columns: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM pragma_table_info('network_configs') ORDER BY cid",
            )
            .fetch_all(database.pool())
            .await
            .expect("inspect network configuration columns");
            assert!(columns.iter().any(|column| column == "secret_ref"));
            assert!(
                !columns
                    .iter()
                    .any(|column| column == "username" || column == "password")
            );
            let revision: (String, Option<String>) = sqlx::query_as(
                "SELECT name, dflt_value FROM pragma_table_info('network_configs') \
                 WHERE name = 'revision'",
            )
            .fetch_one(database.pool())
            .await
            .expect("inspect network config revision");
            assert_eq!(revision, ("revision".to_owned(), Some("1".to_owned())));
        });
    }

    #[test]
    fn version_ten_upgrade_adds_extension_schema_and_preserves_proxy_configuration() {
        let temp = TempDirectory::new("extensions-upgrade");
        let path = temp.path().join("workspace.sqlite3");
        let workspace_id = "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f";
        let config_id = "9e5d113d-2ac0-488b-89a0-3bcdb2c31421";
        let created_at = "2026-12-09T10:00:00.000Z";

        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true)
                        .foreign_keys(true)
                        .journal_mode(SqliteJournalMode::Wal),
                )
                .await
                .expect("create version-ten fixture database");
            MIGRATOR
                .run_to(10, &pool)
                .await
                .expect("apply version-ten schema");
            sqlx::query(
                "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) \
                 VALUES (?1, 'Retained workspace', 'UTC', ?2, ?2)",
            )
            .bind(workspace_id)
            .bind(created_at)
            .execute(&pool)
            .await
            .expect("insert retained workspace");
            sqlx::query(
                "INSERT INTO network_configs \
                 (id, workspace_id, name, protocol, host, port, created_at, updated_at) \
                 VALUES (?1, ?2, 'Retained proxy', 'https', 'proxy.example.test', 8443, ?3, ?3)",
            )
            .bind(config_id)
            .bind(workspace_id)
            .bind(created_at)
            .execute(&pool)
            .await
            .expect("insert retained F01-08 proxy config");
            pool.close().await;

            let upgraded = Database::open(&path)
                .await
                .expect("upgrade version-ten database");
            assert_eq!(
                upgraded
                    .info()
                    .await
                    .expect("read upgraded schema version")
                    .schema_version,
                20
            );
            let retained: (String, String, i64) =
                sqlx::query_as("SELECT name, host, port FROM network_configs WHERE id = ?1")
                    .bind(config_id)
                    .fetch_one(upgraded.pool())
                    .await
                    .expect("read retained F01-08 proxy config");
            assert_eq!(
                retained,
                ("Retained proxy".into(), "proxy.example.test".into(), 8443)
            );

            let extension_tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' \
                 AND name IN ('extensions', 'profile_extensions') ORDER BY name",
            )
            .fetch_all(upgraded.pool())
            .await
            .expect("list F01-09 extension tables");
            assert_eq!(extension_tables, ["extensions", "profile_extensions"]);

            let extension_triggers: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'trigger' \
                 AND name IN ('extensions_content_immutable', 'profile_extensions_insert_guard', \
                              'profile_extensions_delete_guard', 'extensions_delete_guard') \
                 ORDER BY name",
            )
            .fetch_all(upgraded.pool())
            .await
            .expect("list F01-09 extension triggers");
            assert_eq!(
                extension_triggers,
                [
                    "extensions_content_immutable",
                    "extensions_delete_guard",
                    "profile_extensions_delete_guard",
                    "profile_extensions_insert_guard"
                ]
            );

            let violations: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM pragma_foreign_key_check")
                    .fetch_one(upgraded.pool())
                    .await
                    .expect("check upgraded foreign keys");
            assert_eq!(violations, 0);
        });
    }

    #[test]
    fn version_nine_upgrade_preserves_existing_profiles() {
        let temp = TempDirectory::new("network-config-upgrade");
        let path = temp.path().join("workspace.sqlite3");
        let workspace_id = "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f";
        let profile_id = "06fd34be-af58-4a93-9288-01fb25b39b9a";
        let created_at = "2026-12-09T10:00:00.000Z";

        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true)
                        .foreign_keys(true)
                        .journal_mode(SqliteJournalMode::Wal),
                )
                .await
                .expect("create version-nine fixture database");
            MIGRATOR
                .run_to(9, &pool)
                .await
                .expect("apply version-nine schema");
            sqlx::query(
                "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) \
                 VALUES (?1, 'Retained workspace', 'UTC', ?2, ?2)",
            )
            .bind(workspace_id)
            .bind(created_at)
            .execute(&pool)
            .await
            .expect("insert existing workspace");
            sqlx::query(
                "INSERT INTO profiles \
                 (id, workspace_id, name, storage_key, status, archived_at, created_at, updated_at) \
                 VALUES (?1, ?2, 'Retained profile', ?3, 'active', NULL, ?4, ?4)",
            )
            .bind(profile_id)
            .bind(workspace_id)
            .bind("9e5d113d-2ac0-488b-89a0-3bcdb2c31421")
            .bind(created_at)
            .execute(&pool)
            .await
            .expect("insert existing profile");
            pool.close().await;

            let upgraded = Database::open(&path)
                .await
                .expect("upgrade version-nine DB");
            assert_eq!(
                upgraded.info().await.expect("database info").schema_version,
                20
            );
            let retained: (String, String) =
                sqlx::query_as("SELECT name, workspace_id FROM profiles WHERE id = ?1")
                    .bind(profile_id)
                    .fetch_one(upgraded.pool())
                    .await
                    .expect("read retained profile");
            assert_eq!(retained, ("Retained profile".into(), workspace_id.into()));
        });
    }

    #[test]
    fn version_eight_upgrade_preserves_accounts_and_backfills_incident_and_session_history() {
        let temp = TempDirectory::new("profile-detail-upgrade");
        let path = temp.path().join("workspace.sqlite3");
        let workspace_id = "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f";
        let profile_id = "06fd34be-af58-4a93-9288-01fb25b39b9a";
        let owner_id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        let checked_at = "2026-12-09T10:00:00.000Z";

        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true)
                        .foreign_keys(true)
                        .journal_mode(SqliteJournalMode::Wal),
                )
                .await
                .expect("create version-eight fixture database");
            MIGRATOR
                .run_to(8, &pool)
                .await
                .expect("apply version-eight schema");
            sqlx::query(
                "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) \
                 VALUES (?1, 'Retained workspace', 'UTC', ?2, ?2)",
            )
            .bind(workspace_id)
            .bind(checked_at)
            .execute(&pool)
            .await
            .expect("insert existing workspace");
            sqlx::query(
                "INSERT INTO profiles \
                 (id, workspace_id, name, storage_key, status, archived_at, created_at, updated_at) \
                 VALUES (?1, ?2, 'Retained profile', ?3, 'active', NULL, ?4, ?4)",
            )
            .bind(profile_id)
            .bind(workspace_id)
            .bind("9e5d113d-2ac0-488b-89a0-3bcdb2c31421")
            .bind(checked_at)
            .execute(&pool)
            .await
            .expect("insert existing profile");
            sqlx::query(
                "INSERT INTO social_accounts \
                 (id, profile_id, platform, external_id, health, verified_at, checked_at, created_at, updated_at) \
                 VALUES (?1, ?2, 'instagram', '@studio', 'expired', NULL, ?3, ?3, ?3)",
            )
            .bind("3cd35e0f-12a1-4271-8ea7-cd24a3a07b75")
            .bind(profile_id)
            .bind(checked_at)
            .execute(&pool)
            .await
            .expect("insert existing expired account");
            sqlx::query(
                "INSERT INTO profile_leases \
                 (profile_id, owner_id, control_mode, heartbeat_at, expires_at) \
                 VALUES (?1, ?2, 'worker', ?3, '2026-12-09T10:00:20.000Z')",
            )
            .bind(profile_id)
            .bind(owner_id)
            .bind(checked_at)
            .execute(&pool)
            .await
            .expect("insert existing profile lease");
            sqlx::query(
                "INSERT INTO browser_sessions \
                 (profile_id, owner_id, state, opened_at, heartbeat_at) \
                 VALUES (?1, ?2, 'running', ?3, ?3)",
            )
            .bind(profile_id)
            .bind(owner_id)
            .bind(checked_at)
            .execute(&pool)
            .await
            .expect("insert existing browser session");
            pool.close().await;

            let upgraded = Database::open(&path)
                .await
                .expect("upgrade version-eight DB");
            assert_eq!(
                upgraded.info().await.expect("database info").schema_version,
                20
            );
            let health_check: (String, String, String) = sqlx::query_as(
                "SELECT health, checked_at, source FROM social_account_health_checks \
                 WHERE account_id = ?1",
            )
            .bind("3cd35e0f-12a1-4271-8ea7-cd24a3a07b75")
            .fetch_one(&upgraded.pool)
            .await
            .expect("backfill existing account health");
            assert_eq!(
                health_check,
                (
                    "expired".into(),
                    checked_at.into(),
                    "user_confirmation".into()
                )
            );
            let incident: (String, String, i64) = sqlx::query_as(
                "SELECT status, opened_at, opening_check_sequence FROM profile_incidents \
                 WHERE social_account_id = ?1",
            )
            .bind("3cd35e0f-12a1-4271-8ea7-cd24a3a07b75")
            .fetch_one(&upgraded.pool)
            .await
            .expect("backfill user-reported incident");
            assert_eq!(incident.0, "open");
            assert_eq!(incident.1, checked_at);
            assert_eq!(incident.2, 1);
            let history: (String, String) = sqlx::query_as(
                "SELECT observed_state, observed_at FROM profile_session_history \
                 WHERE profile_id = ?1",
            )
            .bind(profile_id)
            .fetch_one(&upgraded.pool)
            .await
            .expect("backfill existing browser-session state");
            assert_eq!(history, ("running".into(), checked_at.into()));
            let notes: String = sqlx::query_scalar("SELECT notes FROM profiles WHERE id = ?1")
                .bind(profile_id)
                .fetch_one(&upgraded.pool)
                .await
                .expect("read migrated notes default");
            assert!(notes.is_empty());
        });
    }

    #[test]
    fn fresh_database_creates_social_accounts_table_with_manual_health_fields() {
        let temp = TempDirectory::new("social-accounts");

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open fresh database");
            let columns: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM pragma_table_info('social_accounts') ORDER BY cid",
            )
            .fetch_all(database.pool())
            .await
            .expect("inspect manual account fields");

            assert_eq!(
                columns,
                [
                    "id",
                    "profile_id",
                    "platform",
                    "external_id",
                    "health",
                    "verified_at",
                    "checked_at",
                    "created_at",
                    "updated_at"
                ]
            );
        });
    }

    #[test]
    fn fresh_database_creates_workspace_scoped_social_identity_and_target_tables() {
        let temp = TempDirectory::new("social-identities-targets");

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("workspace.sqlite3"))
                .await
                .expect("open fresh database");
            let tables: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN \
                 ('social_identities', 'social_targets', 'identity_targets') ORDER BY name",
            )
            .fetch_all(database.pool())
            .await
            .expect("inspect identity and target tables");
            assert_eq!(
                tables,
                ["identity_targets", "social_identities", "social_targets"]
            );

            let identity_columns: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM pragma_table_info('social_identities') ORDER BY cid",
            )
            .fetch_all(database.pool())
            .await
            .expect("inspect identity columns");
            assert_eq!(
                identity_columns,
                [
                    "id",
                    "workspace_id",
                    "account_id",
                    "kind",
                    "external_id",
                    "display_name",
                    "created_at",
                    "updated_at"
                ]
            );

            let target_columns: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM pragma_table_info('social_targets') ORDER BY cid",
            )
            .fetch_all(database.pool())
            .await
            .expect("inspect target columns");
            assert_eq!(
                target_columns,
                [
                    "id",
                    "workspace_id",
                    "platform",
                    "kind",
                    "canonical_url",
                    "external_id",
                    "created_at",
                    "updated_at"
                ]
            );

            let mapping_columns: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM pragma_table_info('identity_targets') ORDER BY cid",
            )
            .fetch_all(database.pool())
            .await
            .expect("inspect identity-target mapping columns");
            assert_eq!(
                mapping_columns,
                [
                    "id",
                    "workspace_id",
                    "identity_id",
                    "target_id",
                    "permissions_json",
                    "verified_at",
                    "created_at",
                    "updated_at"
                ]
            );
        });
    }

    #[test]
    fn upgrade_from_version_one_preserves_metadata_and_adds_timestamps() {
        let temp = TempDirectory::new("upgrade");
        let path = temp.path().join("workspace.sqlite3");

        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true)
                        .foreign_keys(true)
                        .journal_mode(SqliteJournalMode::Wal),
                )
                .await
                .expect("create version-one fixture database");
            MIGRATOR
                .run_to(1, &pool)
                .await
                .expect("apply legacy version-one schema");
            sqlx::query(
                "INSERT INTO app_metadata (key, value_json, updated_at) \
                 VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind("fixture.version")
            .bind("{\"version\":1}")
            .execute(&pool)
            .await
            .expect("insert existing metadata row");
            pool.close().await;

            let upgraded = Database::open(&path).await.expect("upgrade fixture");
            let info = upgraded.info().await.expect("read upgraded database info");
            assert_eq!(info.schema_version, 20);

            let row = sqlx::query(
                "SELECT value_json, created_at, updated_at \
                 FROM app_metadata WHERE key = ?1",
            )
            .bind("fixture.version")
            .fetch_one(&upgraded.pool)
            .await
            .expect("read preserved metadata");
            assert_eq!(row.get::<String, _>("value_json"), "{\"version\":1}");
            let created_at: String = row.get("created_at");
            let updated_at: String = row.get("updated_at");
            assert_eq!(created_at, updated_at);
            assert!(created_at.ends_with('Z'));
        });
    }

    #[test]
    fn version_three_upgrade_preserves_workspace_and_adds_profile_schema() {
        let temp = TempDirectory::new("profiles-upgrade");
        let path = temp.path().join("workspace.sqlite3");

        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true)
                        .foreign_keys(true)
                        .journal_mode(SqliteJournalMode::Wal),
                )
                .await
                .expect("create version-three fixture database");
            MIGRATOR
                .run_to(3, &pool)
                .await
                .expect("apply version-three schema");
            sqlx::query(
                "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) \
                 VALUES (?1, 'Retained workspace', 'UTC', \
                    '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z')",
            )
            .bind("54cc45d8-c3ee-4381-89bc-9ee10a6ab05f")
            .execute(&pool)
            .await
            .expect("insert existing workspace");
            pool.close().await;

            let upgraded = Database::open(&path)
                .await
                .expect("upgrade version-three DB");
            assert_eq!(
                upgraded.info().await.expect("database info").schema_version,
                20
            );
            let retained_name: String =
                sqlx::query_scalar("SELECT name FROM workspaces WHERE id = ?1")
                    .bind("54cc45d8-c3ee-4381-89bc-9ee10a6ab05f")
                    .fetch_one(&upgraded.pool)
                    .await
                    .expect("read retained workspace");
            assert_eq!(retained_name, "Retained workspace");

            let profile_columns: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM pragma_table_info('profiles') \
                 WHERE name IN ('id', 'workspace_id', 'name', 'storage_key', \
                    'status', 'archived_at', 'created_at', 'updated_at')",
            )
            .fetch_one(&upgraded.pool)
            .await
            .expect("inspect profile columns");
            assert_eq!(profile_columns, 8);
        });
    }

    #[test]
    fn version_four_upgrade_preserves_profiles_and_adds_organization_schema() {
        let temp = TempDirectory::new("organization-upgrade");
        let path = temp.path().join("workspace.sqlite3");

        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true)
                        .foreign_keys(true)
                        .journal_mode(SqliteJournalMode::Wal),
                )
                .await
                .expect("create version-four fixture database");
            MIGRATOR
                .run_to(4, &pool)
                .await
                .expect("apply version-four schema");
            sqlx::query(
                "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) \
                 VALUES (?1, 'Retained workspace', 'UTC', \
                    '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z')",
            )
            .bind("54cc45d8-c3ee-4381-89bc-9ee10a6ab05f")
            .execute(&pool)
            .await
            .expect("insert workspace");
            sqlx::query(
                "INSERT INTO profiles \
                 (id, workspace_id, name, storage_key, status, archived_at, created_at, updated_at) \
                 VALUES (?1, ?2, 'Retained profile', ?3, 'active', NULL, \
                    '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z')",
            )
            .bind("06fd34be-af58-4a93-9288-01fb25b39b9a")
            .bind("54cc45d8-c3ee-4381-89bc-9ee10a6ab05f")
            .bind("9e5d113d-2ac0-488b-89a0-3bcdb2c31421")
            .execute(&pool)
            .await
            .expect("insert existing profile");
            pool.close().await;

            let upgraded = Database::open(&path)
                .await
                .expect("upgrade version-four DB");
            assert_eq!(
                upgraded.info().await.expect("database info").schema_version,
                20
            );
            let retained_profile: (String, String) =
                sqlx::query_as("SELECT name, storage_key FROM profiles WHERE id = ?1")
                    .bind("06fd34be-af58-4a93-9288-01fb25b39b9a")
                    .fetch_one(&upgraded.pool)
                    .await
                    .expect("read retained profile");
            assert_eq!(retained_profile.0, "Retained profile");
            assert_eq!(retained_profile.1, "9e5d113d-2ac0-488b-89a0-3bcdb2c31421");

            for (table, column) in [
                ("profiles", "folder_id"),
                ("folders", "parent_id"),
                ("folders", "workspace_id"),
                ("tags", "workspace_id"),
                ("profile_tags", "profile_id"),
                ("profile_tags", "tag_id"),
            ] {
                let column_exists: i64 = sqlx::query_scalar(
                    "SELECT COUNT(*) FROM pragma_table_info(?1) WHERE name = ?2",
                )
                .bind(table)
                .bind(column)
                .fetch_one(&upgraded.pool)
                .await
                .expect("inspect organization schema");
                assert_eq!(column_exists, 1, "missing {table}.{column}");
            }
        });
    }

    #[test]
    fn profile_storage_keys_are_unique_and_workspace_ids_are_foreign_keys() {
        let temp = TempDirectory::new("profile-constraints");
        let path = temp.path().join("workspace.sqlite3");

        tauri::async_runtime::block_on(async {
            let database = Database::open(&path).await.expect("open database");
            sqlx::query(
                "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) \
                 VALUES (?1, 'Workspace', 'UTC', \
                    '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z')",
            )
            .bind("54cc45d8-c3ee-4381-89bc-9ee10a6ab05f")
            .execute(&database.pool)
            .await
            .expect("insert workspace");

            let insert = |id: &'static str, workspace_id: &'static str| {
                sqlx::query(
                    "INSERT INTO profiles \
                     (id, workspace_id, name, storage_key, status, archived_at, created_at, updated_at) \
                     VALUES (?1, ?2, 'Profile', '9e5d113d-2ac0-488b-89a0-3bcdb2c31421', \
                        'active', NULL, '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z')",
                )
                .bind(id)
                .bind(workspace_id)
            };
            insert(
                "06fd34be-af58-4a93-9288-01fb25b39b9a",
                "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f",
            )
            .execute(&database.pool)
            .await
            .expect("insert first profile");

            assert!(
                insert(
                    "69b9bed5-b735-48aa-929b-6cf54efcc45c",
                    "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f",
                )
                .execute(&database.pool)
                .await
                .is_err()
            );
            assert!(
                insert(
                    "87bd77ec-8f18-4c2a-9a34-26b403403180",
                    "f4d5d1d8-02c4-42d2-b629-40c9aa685dda",
                )
                .execute(&database.pool)
                .await
                .is_err()
            );
        });
    }

    #[test]
    fn failed_migration_rolls_back_its_changes_and_keeps_prior_version() {
        let temp = TempDirectory::new("rollback");
        let migrations = temp.path().join("migrations");
        fs::create_dir_all(&migrations).expect("create test migrations directory");
        fs::write(
            migrations.join("1_base.sql"),
            "CREATE TABLE migration_survivor (id INTEGER PRIMARY KEY);",
        )
        .expect("write base migration");
        fs::write(
            migrations.join("2_fail_after_write.sql"),
            "CREATE TABLE rollback_probe (id INTEGER PRIMARY KEY);\
             INSERT INTO rollback_probe (id) VALUES (1);\
             THIS IS NOT VALID SQL;",
        )
        .expect("write failing migration");
        let db_path = temp.path().join("rollback.sqlite3");

        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&db_path)
                        .create_if_missing(true)
                        .foreign_keys(true)
                        .journal_mode(SqliteJournalMode::Wal),
                )
                .await
                .expect("create rollback test database");
            let migrator = Migrator::new(migrations.as_path())
                .await
                .expect("load failure test migrations");

            assert!(migrator.run(&pool).await.is_err());

            let prior_version_exists: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM sqlite_master \
                 WHERE type = 'table' AND name = 'migration_survivor'",
            )
            .fetch_one(&pool)
            .await
            .expect("verify previous migration remains applied");
            assert_eq!(prior_version_exists, 1);

            let failed_version_table_exists: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM sqlite_master \
                 WHERE type = 'table' AND name = 'rollback_probe'",
            )
            .fetch_one(&pool)
            .await
            .expect("verify failed migration DDL rolled back");
            assert_eq!(failed_version_table_exists, 0);

            let applied_versions: Vec<i64> =
                sqlx::query_scalar("SELECT version FROM _sqlx_migrations ORDER BY version")
                    .fetch_all(&pool)
                    .await
                    .expect("read applied migrations");
            assert_eq!(applied_versions, vec![1]);
            pool.close().await;
        });
    }

    #[test]
    fn metadata_row_survives_closing_and_reopening_database() {
        let temp = TempDirectory::new("restart");
        let path = temp.path().join("workspace.sqlite3");

        tauri::async_runtime::block_on(async {
            let database = Database::open(&path).await.expect("open database");
            sqlx::query(
                "INSERT INTO app_metadata (key, value_json, created_at, updated_at) \
                 VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            )
            .bind("restart.persisted")
            .bind("true")
            .execute(&database.pool)
            .await
            .expect("insert persistent metadata");
            database.pool.close().await;

            let reopened = Database::open(&path).await.expect("reopen database");
            let value: String =
                sqlx::query_scalar("SELECT value_json FROM app_metadata WHERE key = ?1")
                    .bind("restart.persisted")
                    .fetch_one(&reopened.pool)
                    .await
                    .expect("read persistent metadata after restart");
            assert_eq!(value, "true");
        });
    }

    #[test]
    fn database_errors_hide_internal_details_from_the_renderer() {
        let error = super::DatabaseError::Diagnostics(sqlx::Error::Protocol(
            "private database detail".to_owned(),
        ));

        assert_eq!(
            error.to_string(),
            "Unable to read application database diagnostics."
        );
        assert!(!error.to_string().contains("private database detail"));
    }
}
