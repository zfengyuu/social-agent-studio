use crate::{database::Database, errors::AppError};
use serde::Serialize;
use std::{path::PathBuf, sync::Arc};
use tauri::async_runtime::RwLock;

pub(crate) struct DatabaseState {
    database: RwLock<Option<Arc<Database>>>,
}

impl DatabaseState {
    pub(crate) fn new(database: Option<Database>) -> Self {
        Self {
            database: RwLock::new(database.map(Arc::new)),
        }
    }

    pub(crate) async fn database(&self) -> Result<Arc<Database>, AppError> {
        self.database
            .read()
            .await
            .clone()
            .ok_or_else(AppError::database_unavailable)
    }

    pub(crate) async fn retry(&self, database_path: PathBuf) -> Result<(), AppError> {
        let mut database = self.database.write().await;
        *database = None;
        let opened = Database::open(database_path)
            .await
            .map_err(AppError::from)?;
        *database = Some(Arc::new(opened));
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AppDiagnostics {
    app_version: &'static str,
    operating_system: &'static str,
    architecture: &'static str,
    database: DatabaseHealth,
}

impl AppDiagnostics {
    pub(crate) async fn collect(state: &DatabaseState) -> Self {
        let database = match state.database().await {
            Ok(database) => match database.info().await {
                Ok(info) => DatabaseHealth::Available {
                    schema_version: info.schema_version,
                    journal_mode: JournalMode::from(info.journal_mode.as_str()),
                },
                Err(_) => DatabaseHealth::Unavailable,
            },
            Err(_) => DatabaseHealth::Unavailable,
        };
        Self {
            app_version: env!("CARGO_PKG_VERSION"),
            operating_system: std::env::consts::OS,
            architecture: std::env::consts::ARCH,
            database,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub(crate) enum DatabaseHealth {
    Available {
        #[serde(rename = "schemaVersion")]
        schema_version: i64,
        #[serde(rename = "journalMode")]
        journal_mode: JournalMode,
    },
    Unavailable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum JournalMode {
    Delete,
    Truncate,
    Persist,
    Memory,
    Wal,
    Off,
    Unknown,
}

impl From<&str> for JournalMode {
    fn from(value: &str) -> Self {
        match value.to_ascii_lowercase().as_str() {
            "delete" => Self::Delete,
            "truncate" => Self::Truncate,
            "persist" => Self::Persist,
            "memory" => Self::Memory,
            "wal" => Self::Wal,
            "off" => Self::Off,
            _ => Self::Unknown,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{AppDiagnostics, DatabaseHealth, DatabaseState};
    use crate::{database::Database, workspace::create_workspace};
    use std::{
        fs,
        path::PathBuf,
        time::{SystemTime, UNIX_EPOCH},
    };

    const CANARY: &str = "diagnostics-must-never-copy-this-private-value";

    struct TempDirectory(PathBuf);

    impl TempDirectory {
        fn new(label: &str) -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock is after Unix epoch")
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "social-agent-studio-diagnostics-{label}-{}-{nonce}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("create isolated test directory");
            Self(path)
        }

        fn database_path(&self) -> PathBuf {
            self.0.join("private-path.sqlite3")
        }
    }

    impl Drop for TempDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn report_contains_only_allowlisted_health_fields() {
        let temp = TempDirectory::new("redaction");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open database");
            create_workspace(&database, CANARY, "UTC", "en")
                .await
                .expect("create private workspace fixture");
            let state = DatabaseState::new(Some(database));
            let report = AppDiagnostics::collect(&state).await;
            let value = serde_json::to_value(&report).expect("serialize diagnostics");
            let serialized = value.to_string();

            assert!(matches!(report.database, DatabaseHealth::Available { .. }));
            assert_eq!(
                value
                    .as_object()
                    .expect("report object")
                    .keys()
                    .map(String::as_str)
                    .collect::<std::collections::BTreeSet<_>>(),
                std::collections::BTreeSet::from([
                    "appVersion",
                    "architecture",
                    "database",
                    "operatingSystem"
                ])
            );
            assert_eq!(value["database"]["status"], "available");
            assert!(serialized.contains("schemaVersion"));
            assert!(serialized.contains("journalMode"));
            assert!(!serialized.contains(CANARY));
            assert!(!serialized.contains("private-path.sqlite3"));
            assert!(!serialized.contains("path"));
        });
    }

    #[test]
    fn diagnostics_work_when_startup_database_is_unavailable() {
        let state = DatabaseState::new(None);
        let report = tauri::async_runtime::block_on(AppDiagnostics::collect(&state));

        assert_eq!(report.database, DatabaseHealth::Unavailable);
        let serialized = serde_json::to_string(&report).expect("serialize unavailable report");
        assert!(serialized.contains("unavailable"));
        assert!(!serialized.contains("path"));
    }

    #[test]
    fn retry_recovers_after_database_becomes_writable_and_hides_open_errors() {
        let temp = TempDirectory::new("retry");
        let state = DatabaseState::new(None);
        let invalid_path = temp.0.clone();

        tauri::async_runtime::block_on(async {
            let error = state
                .retry(invalid_path)
                .await
                .expect_err("directory is not a SQLite file");
            assert_eq!(error.code, "database_unavailable");
            assert!(!error.message.contains(temp.0.to_string_lossy().as_ref()));
            assert_eq!(
                AppDiagnostics::collect(&state).await.database,
                DatabaseHealth::Unavailable
            );

            state
                .retry(temp.database_path())
                .await
                .expect("retry with a valid path");
            assert!(matches!(
                AppDiagnostics::collect(&state).await.database,
                DatabaseHealth::Available {
                    schema_version: 17,
                    ..
                }
            ));
        });
    }
}
