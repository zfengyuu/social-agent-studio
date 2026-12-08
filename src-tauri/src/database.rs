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
    Diagnostics(sqlx::Error),
}

impl fmt::Display for DatabaseError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Directory(_) => "Unable to prepare the application database directory.",
            Self::Connect(_) => "Unable to connect to the application database.",
            Self::Migration(_) => "Unable to migrate the application database.",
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
            assert_eq!(info.schema_version, 3);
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
            assert_eq!(info.schema_version, 3);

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
