use crate::database::Database;
use serde::Serialize;
use sqlx::FromRow;
use std::{error::Error, fmt};
use uuid::Uuid;

const SELECTED_WORKSPACE_KEY: &str = "selected_workspace_id";
const SELECTED_WORKSPACE_QUERY: &str = "SELECT workspaces.id, workspaces.name, workspaces.timezone, \
        COALESCE(json_extract(settings.value_json, '$'), 'en') AS content_language \
    FROM app_metadata \
    JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
    LEFT JOIN settings ON settings.workspace_id = workspaces.id \
        AND settings.key = 'content_language' \
    WHERE app_metadata.key = 'selected_workspace_id'";

#[derive(Debug, FromRow, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceSummary {
    pub id: String,
    pub name: String,
    pub is_selected: bool,
}

#[derive(Debug, FromRow, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceSettings {
    pub id: String,
    pub name: String,
    pub timezone: String,
    pub content_language: String,
}

#[derive(Debug)]
pub(crate) enum WorkspaceError {
    InvalidName,
    InvalidTimezone,
    UnsupportedLanguage,
    NotFound,
    NoWorkspaceSelected,
    Database,
}

impl fmt::Display for WorkspaceError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidName => "Workspace name must be between 1 and 80 characters.",
            Self::InvalidTimezone => "Choose a valid IANA timezone.",
            Self::UnsupportedLanguage => "Choose English or Vietnamese.",
            Self::NotFound => "The requested workspace is no longer available.",
            Self::NoWorkspaceSelected => "Select a workspace before changing its settings.",
            Self::Database => "Workspace data is unavailable.",
        })
    }
}

impl Error for WorkspaceError {}

impl From<sqlx::Error> for WorkspaceError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

fn validate_name(name: &str) -> Result<String, WorkspaceError> {
    let name = name.trim();
    let length = name.chars().count();
    if !(1..=80).contains(&length) || name.chars().any(char::is_control) {
        return Err(WorkspaceError::InvalidName);
    }
    Ok(name.to_owned())
}

fn validate_timezone(timezone: &str) -> Result<String, WorkspaceError> {
    let timezone = timezone.trim();
    timezone
        .parse::<chrono_tz::Tz>()
        .map(|_| timezone.to_owned())
        .map_err(|_| WorkspaceError::InvalidTimezone)
}

fn validate_language(language: &str) -> Result<String, WorkspaceError> {
    match language {
        "en" | "vi" => Ok(language.to_owned()),
        _ => Err(WorkspaceError::UnsupportedLanguage),
    }
}

fn validate_workspace_id(workspace_id: &str) -> Result<String, WorkspaceError> {
    Uuid::parse_str(workspace_id)
        .map(|id| id.hyphenated().to_string())
        .map_err(|_| WorkspaceError::NotFound)
}

pub(crate) async fn list_workspaces(
    database: &Database,
) -> Result<Vec<WorkspaceSummary>, WorkspaceError> {
    sqlx::query_as::<_, WorkspaceSummary>(
        "SELECT workspaces.id, workspaces.name, \
            COALESCE((SELECT json_extract(value_json, '$') \
                FROM app_metadata WHERE key = 'selected_workspace_id') = workspaces.id, 0) \
            AS is_selected \
         FROM workspaces ORDER BY workspaces.created_at, workspaces.name COLLATE NOCASE",
    )
    .fetch_all(database.pool())
    .await
    .map_err(WorkspaceError::from)
}

pub(crate) async fn get_selected_workspace(
    database: &Database,
) -> Result<Option<WorkspaceSettings>, WorkspaceError> {
    sqlx::query_as::<_, WorkspaceSettings>(SELECTED_WORKSPACE_QUERY)
        .fetch_optional(database.pool())
        .await
        .map_err(WorkspaceError::from)
}

pub(crate) async fn create_workspace(
    database: &Database,
    name: &str,
    timezone: &str,
    content_language: &str,
) -> Result<WorkspaceSettings, WorkspaceError> {
    let name = validate_name(name)?;
    let timezone = validate_timezone(timezone)?;
    let content_language = validate_language(content_language)?;
    let id = Uuid::new_v4().to_string();
    let mut transaction = database.pool().begin().await?;

    sqlx::query(
        "INSERT INTO workspaces (id, name, timezone, created_at, updated_at) \
         VALUES (?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    )
    .bind(&id)
    .bind(&name)
    .bind(&timezone)
    .execute(&mut *transaction)
    .await?;

    sqlx::query(
        "INSERT INTO settings \
         (workspace_id, key, value_json, created_at, updated_at) \
         VALUES (?1, 'content_language', json_quote(?2), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    )
    .bind(&id)
    .bind(&content_language)
    .execute(&mut *transaction)
    .await?;
    set_selected_workspace(&mut transaction, &id).await?;
    transaction.commit().await?;

    Ok(WorkspaceSettings {
        id,
        name,
        timezone,
        content_language,
    })
}

pub(crate) async fn select_workspace(
    database: &Database,
    workspace_id: &str,
) -> Result<WorkspaceSettings, WorkspaceError> {
    let workspace_id = validate_workspace_id(workspace_id)?;
    let mut transaction = database.pool().begin().await?;
    let workspace = sqlx::query_as::<_, WorkspaceSettings>(
        "SELECT workspaces.id, workspaces.name, workspaces.timezone, \
            COALESCE(json_extract(settings.value_json, '$'), 'en') AS content_language \
         FROM workspaces \
         LEFT JOIN settings ON settings.workspace_id = workspaces.id \
            AND settings.key = 'content_language' \
         WHERE workspaces.id = ?1",
    )
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(WorkspaceError::NotFound)?;

    set_selected_workspace(&mut transaction, &workspace_id).await?;
    transaction.commit().await?;
    Ok(workspace)
}

pub(crate) async fn update_selected_workspace_settings(
    database: &Database,
    timezone: &str,
    content_language: &str,
) -> Result<WorkspaceSettings, WorkspaceError> {
    let timezone = validate_timezone(timezone)?;
    let content_language = validate_language(content_language)?;
    let mut transaction = database.pool().begin().await?;
    let selected_id = sqlx::query_scalar::<_, Option<String>>(
        "SELECT json_extract(value_json, '$') FROM app_metadata \
         WHERE key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut *transaction)
    .await?
    .flatten()
    .ok_or(WorkspaceError::NoWorkspaceSelected)?;
    let selected_id = validate_workspace_id(&selected_id)?;

    let name = sqlx::query_scalar::<_, String>("SELECT name FROM workspaces WHERE id = ?1")
        .bind(&selected_id)
        .fetch_optional(&mut *transaction)
        .await?
        .ok_or(WorkspaceError::NotFound)?;

    sqlx::query(
        "UPDATE workspaces SET timezone = ?1, \
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?2",
    )
    .bind(&timezone)
    .bind(&selected_id)
    .execute(&mut *transaction)
    .await?;
    sqlx::query(
        "INSERT INTO settings \
         (workspace_id, key, value_json, created_at, updated_at) \
         VALUES (?1, 'content_language', json_quote(?2), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         ON CONFLICT(workspace_id, key) DO UPDATE SET \
            value_json = excluded.value_json, updated_at = excluded.updated_at",
    )
    .bind(&selected_id)
    .bind(&content_language)
    .execute(&mut *transaction)
    .await?;
    transaction.commit().await?;

    Ok(WorkspaceSettings {
        id: selected_id,
        name,
        timezone,
        content_language,
    })
}

async fn set_selected_workspace(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    workspace_id: &str,
) -> Result<(), WorkspaceError> {
    sqlx::query(
        "INSERT INTO app_metadata (key, value_json, created_at, updated_at) \
         VALUES (?1, json_quote(?2), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         ON CONFLICT(key) DO UPDATE SET \
            value_json = excluded.value_json, updated_at = excluded.updated_at",
    )
    .bind(SELECTED_WORKSPACE_KEY)
    .bind(workspace_id)
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        create_workspace, get_selected_workspace, list_workspaces, select_workspace,
        update_selected_workspace_settings,
    };
    use crate::database::Database;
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
                "social-agent-studio-workspace-{label}-{}-{nonce}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("create isolated test directory");
            Self(path)
        }

        fn database_path(&self) -> PathBuf {
            self.path().join("workspace.sqlite3")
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
    fn selected_workspace_and_settings_survive_database_restart() {
        let temp = TempDirectory::new("restart");
        let path = temp.database_path();

        tauri::async_runtime::block_on(async {
            let database = Database::open(&path).await.expect("open database");
            let created = create_workspace(&database, "Marketing", "Asia/Ho_Chi_Minh", "vi")
                .await
                .expect("create workspace");
            assert_eq!(created.name, "Marketing");
            assert_eq!(created.timezone, "Asia/Ho_Chi_Minh");
            assert_eq!(created.content_language, "vi");

            let selected = get_selected_workspace(&database)
                .await
                .expect("read selected workspace")
                .expect("new workspace is selected");
            assert_eq!(selected.id, created.id);
            drop(database);

            let reopened = Database::open(&path).await.expect("reopen database");
            let restored = get_selected_workspace(&reopened)
                .await
                .expect("read persisted selected workspace")
                .expect("selected workspace persists");
            assert_eq!(restored, created);
        });
    }

    #[test]
    fn settings_updates_are_scoped_to_the_selected_workspace() {
        let temp = TempDirectory::new("scope");
        let path = temp.database_path();

        tauri::async_runtime::block_on(async {
            let database = Database::open(&path).await.expect("open database");
            let workspace_a = create_workspace(&database, "Workspace A", "Asia/Ho_Chi_Minh", "vi")
                .await
                .expect("create workspace A");
            let workspace_b = create_workspace(&database, "Workspace B", "Asia/Tokyo", "en")
                .await
                .expect("create workspace B");

            select_workspace(&database, &workspace_a.id)
                .await
                .expect("select workspace A");
            let updated_a = update_selected_workspace_settings(&database, "Europe/London", "en")
                .await
                .expect("update selected workspace A");
            assert_eq!(updated_a.timezone, "Europe/London");

            let selected_b = select_workspace(&database, &workspace_b.id)
                .await
                .expect("select workspace B");
            assert_eq!(selected_b.timezone, "Asia/Tokyo");
            assert_eq!(selected_b.content_language, "en");

            let workspaces = list_workspaces(&database)
                .await
                .expect("list workspace names");
            assert_eq!(workspaces.len(), 2);
            assert!(
                workspaces
                    .iter()
                    .any(|item| item.id == workspace_a.id && !item.is_selected)
            );
            assert!(
                workspaces
                    .iter()
                    .any(|item| item.id == workspace_b.id && item.is_selected)
            );
        });
    }

    #[test]
    fn invalid_timezone_language_and_name_are_rejected_before_writes() {
        let temp = TempDirectory::new("validation");
        let path = temp.database_path();

        tauri::async_runtime::block_on(async {
            let database = Database::open(&path).await.expect("open database");

            assert!(
                create_workspace(&database, "Invalid zone", "Mars/Olympus_Mons", "vi")
                    .await
                    .is_err()
            );
            assert!(
                create_workspace(&database, "Invalid language", "UTC", "fr")
                    .await
                    .is_err()
            );
            assert!(
                create_workspace(&database, "   ", "UTC", "en")
                    .await
                    .is_err()
            );
            assert!(
                create_workspace(&database, &"x".repeat(81), "UTC", "en")
                    .await
                    .is_err()
            );

            assert!(
                list_workspaces(&database)
                    .await
                    .expect("list after validation failures")
                    .is_empty()
            );
            assert!(
                get_selected_workspace(&database)
                    .await
                    .expect("read selection after validation failures")
                    .is_none()
            );
        });
    }
}
