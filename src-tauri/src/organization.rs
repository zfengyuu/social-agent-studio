use crate::database::Database;
use serde::Serialize;
use sqlx::{FromRow, Sqlite, Transaction};
use std::{error::Error, fmt};
use uuid::Uuid;

#[derive(Debug, Clone, FromRow, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FolderSummary {
    pub id: String,
    pub parent_id: Option<String>,
    pub name: String,
}

#[derive(Debug, Clone, FromRow, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TagSummary {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum OrganizationError {
    InvalidFolderName,
    InvalidTagName,
    InvalidFolderReference,
    InvalidTagReference,
    FolderNotFound,
    TagNotFound,
    DuplicateFolderName,
    DuplicateTagName,
    NoWorkspaceSelected,
    Database,
}

impl fmt::Display for OrganizationError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidFolderName => "Folder name must be between 1 and 80 characters.",
            Self::InvalidTagName => "Tag name must be between 1 and 80 characters.",
            Self::InvalidFolderReference => "The requested folder reference is invalid.",
            Self::InvalidTagReference => "The requested tag reference is invalid.",
            Self::FolderNotFound => "The requested folder is no longer available.",
            Self::TagNotFound => "The requested tag is no longer available.",
            Self::DuplicateFolderName => {
                "A folder with that name already exists in this workspace."
            }
            Self::DuplicateTagName => "A tag with that name already exists in this workspace.",
            Self::NoWorkspaceSelected => "Select a workspace before managing folders and tags.",
            Self::Database => "Folder and tag data is unavailable.",
        })
    }
}

impl Error for OrganizationError {}

impl From<sqlx::Error> for OrganizationError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

fn validate_id(value: &str, folder: bool) -> Result<String, OrganizationError> {
    let invalid = if folder {
        OrganizationError::InvalidFolderReference
    } else {
        OrganizationError::InvalidTagReference
    };
    let parsed = Uuid::parse_str(value).map_err(|_| invalid)?;
    if parsed.hyphenated().to_string() != value {
        return Err(invalid);
    }
    Ok(value.to_owned())
}

fn validate_name(value: &str, folder: bool) -> Result<String, OrganizationError> {
    let invalid = if folder {
        OrganizationError::InvalidFolderName
    } else {
        OrganizationError::InvalidTagName
    };
    if value.chars().any(char::is_control) {
        return Err(invalid);
    }
    let name = value.trim();
    if !(1..=80).contains(&name.chars().count()) {
        return Err(invalid);
    }
    Ok(name.to_owned())
}

async fn selected_workspace_id(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<String, OrganizationError> {
    sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(OrganizationError::NoWorkspaceSelected)
}

fn is_unique_violation(error: &sqlx::Error) -> bool {
    error
        .as_database_error()
        .is_some_and(|database_error| database_error.is_unique_violation())
}

pub(crate) async fn list_folders(
    database: &Database,
) -> Result<Vec<FolderSummary>, OrganizationError> {
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let folders = sqlx::query_as::<_, FolderSummary>(
        "SELECT id, parent_id, name FROM folders \
         WHERE workspace_id = ?1 ORDER BY created_at, name COLLATE NOCASE, id",
    )
    .bind(workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(folders)
}

pub(crate) async fn create_folder(
    database: &Database,
    name: &str,
    parent_id: Option<&str>,
) -> Result<FolderSummary, OrganizationError> {
    let name = validate_name(name, true)?;
    let parent_id = parent_id.map(|id| validate_id(id, true)).transpose()?;
    let id = Uuid::new_v4().to_string();
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;

    if let Some(parent_id) = &parent_id {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM folders WHERE id = ?1 AND workspace_id = ?2)",
        )
        .bind(parent_id)
        .bind(&workspace_id)
        .fetch_one(&mut *transaction)
        .await?;
        if !exists {
            return Err(OrganizationError::FolderNotFound);
        }
    }

    let folder = sqlx::query_as::<_, FolderSummary>(
        "INSERT INTO folders \
         (id, workspace_id, parent_id, name, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
            strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         RETURNING id, parent_id, name",
    )
    .bind(id)
    .bind(workspace_id)
    .bind(parent_id)
    .bind(name)
    .fetch_one(&mut *transaction)
    .await
    .map_err(|error| {
        if is_unique_violation(&error) {
            OrganizationError::DuplicateFolderName
        } else {
            OrganizationError::Database
        }
    })?;
    transaction.commit().await?;
    Ok(folder)
}

pub(crate) async fn rename_folder(
    database: &Database,
    folder_id: &str,
    name: &str,
) -> Result<FolderSummary, OrganizationError> {
    let folder_id = validate_id(folder_id, true)?;
    let name = validate_name(name, true)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let folder = sqlx::query_as::<_, FolderSummary>(
        "UPDATE folders SET name = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?2 AND workspace_id = ?3 \
         RETURNING id, parent_id, name",
    )
    .bind(name)
    .bind(folder_id)
    .bind(workspace_id)
    .fetch_optional(&mut *transaction)
    .await
    .map_err(|error| {
        if is_unique_violation(&error) {
            OrganizationError::DuplicateFolderName
        } else {
            OrganizationError::Database
        }
    })?
    .ok_or(OrganizationError::FolderNotFound)?;
    transaction.commit().await?;
    Ok(folder)
}

pub(crate) async fn remove_folder(
    database: &Database,
    folder_id: &str,
) -> Result<(), OrganizationError> {
    let folder_id = validate_id(folder_id, true)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let parent_id = sqlx::query_scalar::<_, Option<String>>(
        "SELECT parent_id FROM folders WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&folder_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(OrganizationError::FolderNotFound)?;

    sqlx::query(
        "UPDATE folders SET parent_id = ?1, \
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE workspace_id = ?2 AND parent_id = ?3",
    )
    .bind(parent_id)
    .bind(&workspace_id)
    .bind(&folder_id)
    .execute(&mut *transaction)
    .await?;
    sqlx::query(
        "UPDATE profiles SET folder_id = NULL, \
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE workspace_id = ?1 AND folder_id = ?2",
    )
    .bind(&workspace_id)
    .bind(&folder_id)
    .execute(&mut *transaction)
    .await?;
    sqlx::query("DELETE FROM folders WHERE id = ?1 AND workspace_id = ?2")
        .bind(folder_id)
        .bind(workspace_id)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    Ok(())
}

pub(crate) async fn list_tags(database: &Database) -> Result<Vec<TagSummary>, OrganizationError> {
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let tags = sqlx::query_as::<_, TagSummary>(
        "SELECT id, name FROM tags WHERE workspace_id = ?1 \
         ORDER BY created_at, name COLLATE NOCASE, id",
    )
    .bind(workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(tags)
}

pub(crate) async fn create_tag(
    database: &Database,
    name: &str,
) -> Result<TagSummary, OrganizationError> {
    let name = validate_name(name, false)?;
    let id = Uuid::new_v4().to_string();
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let tag = sqlx::query_as::<_, TagSummary>(
        "INSERT INTO tags (id, workspace_id, name, created_at, updated_at) \
         VALUES (?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
            strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         RETURNING id, name",
    )
    .bind(id)
    .bind(workspace_id)
    .bind(name)
    .fetch_one(&mut *transaction)
    .await
    .map_err(|error| {
        if is_unique_violation(&error) {
            OrganizationError::DuplicateTagName
        } else {
            OrganizationError::Database
        }
    })?;
    transaction.commit().await?;
    Ok(tag)
}

pub(crate) async fn rename_tag(
    database: &Database,
    tag_id: &str,
    name: &str,
) -> Result<TagSummary, OrganizationError> {
    let tag_id = validate_id(tag_id, false)?;
    let name = validate_name(name, false)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let tag = sqlx::query_as::<_, TagSummary>(
        "UPDATE tags SET name = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?2 AND workspace_id = ?3 \
         RETURNING id, name",
    )
    .bind(name)
    .bind(tag_id)
    .bind(workspace_id)
    .fetch_optional(&mut *transaction)
    .await
    .map_err(|error| {
        if is_unique_violation(&error) {
            OrganizationError::DuplicateTagName
        } else {
            OrganizationError::Database
        }
    })?
    .ok_or(OrganizationError::TagNotFound)?;
    transaction.commit().await?;
    Ok(tag)
}

pub(crate) async fn remove_tag(database: &Database, tag_id: &str) -> Result<(), OrganizationError> {
    let tag_id = validate_id(tag_id, false)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let result = sqlx::query("DELETE FROM tags WHERE id = ?1 AND workspace_id = ?2")
        .bind(tag_id)
        .bind(workspace_id)
        .execute(&mut *transaction)
        .await?;
    if result.rows_affected() == 0 {
        return Err(OrganizationError::TagNotFound);
    }
    transaction.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        OrganizationError, create_folder, create_tag, list_folders, list_tags, remove_folder,
        remove_tag, rename_folder, rename_tag,
    };
    use crate::{
        database::Database,
        profiles::create_profile,
        workspace::{create_workspace, select_workspace},
    };
    use std::{
        fs,
        path::{Path, PathBuf},
        sync::atomic::{AtomicU64, Ordering},
        time::{SystemTime, UNIX_EPOCH},
    };

    static NEXT_TEMP_ID: AtomicU64 = AtomicU64::new(0);

    struct TempDirectory(PathBuf);

    impl TempDirectory {
        fn new() -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("clock is after Unix epoch")
                .as_nanos();
            loop {
                let sequence = NEXT_TEMP_ID.fetch_add(1, Ordering::Relaxed);
                let path = std::env::temp_dir().join(format!(
                    "social-agent-studio-organization-{}-{nonce}-{sequence}",
                    std::process::id()
                ));
                match fs::create_dir(&path) {
                    Ok(()) => return Self(path),
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(error) => panic!("create isolated organization test directory: {error}"),
                }
            }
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
    fn nested_folders_are_workspace_scoped_and_removal_preserves_profiles() {
        let temp = TempDirectory::new();

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("organization.sqlite3"))
                .await
                .expect("open database");
            let workspace_a = create_workspace(&database, "Workspace A", "UTC", "en")
                .await
                .expect("create workspace A");
            let profile = create_profile(&database, "Profile A")
                .await
                .expect("create profile");
            let root = create_folder(&database, "Campaigns", None)
                .await
                .expect("create root folder");
            let child = create_folder(&database, "Winter", Some(&root.id))
                .await
                .expect("create child folder");
            sqlx::query("UPDATE profiles SET folder_id = ?1 WHERE id = ?2")
                .bind(&root.id)
                .bind(&profile.id)
                .execute(database.pool())
                .await
                .expect("assign profile fixture to removed folder");

            assert_eq!(
                list_folders(&database).await.expect("list nested folders"),
                vec![root.clone(), child.clone()]
            );
            remove_folder(&database, &root.id)
                .await
                .expect("remove root folder");

            let child_after_removal = list_folders(&database)
                .await
                .expect("list promoted child folders");
            assert_eq!(child_after_removal[0].id, child.id);
            assert_eq!(child_after_removal[0].parent_id, None);
            let retained_profile: (String, Option<String>) =
                sqlx::query_as("SELECT id, folder_id FROM profiles WHERE id = ?1")
                    .bind(&profile.id)
                    .fetch_one(database.pool())
                    .await
                    .expect("read profile after folder removal");
            assert_eq!(retained_profile.0, profile.id);
            assert_eq!(retained_profile.1, None);

            let workspace_b = create_workspace(&database, "Workspace B", "UTC", "en")
                .await
                .expect("create workspace B");
            let foreign_parent = create_folder(&database, "Foreign", None)
                .await
                .expect("create folder in workspace B");
            select_workspace(&database, &workspace_a.id)
                .await
                .expect("select workspace A");
            let workspace_a_folders = list_folders(&database)
                .await
                .expect("list workspace A folders");
            assert_eq!(workspace_a_folders.len(), 1);
            assert_eq!(workspace_a_folders[0].id, child.id);
            assert_eq!(workspace_a_folders[0].parent_id, None);
            assert!(matches!(
                create_folder(&database, "Invalid child", Some(&foreign_parent.id)).await,
                Err(OrganizationError::FolderNotFound)
            ));
            assert_ne!(workspace_a.id, workspace_b.id);
        });
    }

    #[test]
    fn folder_and_tag_names_are_trimmed_validated_and_unique_in_a_workspace() {
        let temp = TempDirectory::new();

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("organization.sqlite3"))
                .await
                .expect("open database");
            create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create selected workspace");

            let folder = create_folder(&database, "  Campaigns  ", None)
                .await
                .expect("trim folder name");
            assert_eq!(folder.name, "Campaigns");
            assert!(matches!(
                create_folder(&database, "campaigns", None).await,
                Err(OrganizationError::DuplicateFolderName)
            ));
            let renamed_folder = rename_folder(&database, &folder.id, " Seasonals ")
                .await
                .expect("rename folder");
            assert_eq!(renamed_folder.name, "Seasonals");
            assert!(matches!(
                create_folder(&database, "  ", None).await,
                Err(OrganizationError::InvalidFolderName)
            ));

            let tag = create_tag(&database, "  VIP  ")
                .await
                .expect("trim tag name");
            assert_eq!(tag.name, "VIP");
            assert!(matches!(
                create_tag(&database, "vip").await,
                Err(OrganizationError::DuplicateTagName)
            ));
            let renamed_tag = rename_tag(&database, &tag.id, "  Priority  ")
                .await
                .expect("rename tag");
            assert_eq!(renamed_tag.name, "Priority");
            assert!(matches!(
                create_tag(&database, "line\nbreak").await,
                Err(OrganizationError::InvalidTagName)
            ));
            assert_eq!(
                list_tags(&database).await.expect("list tags"),
                vec![renamed_tag]
            );
            assert!(matches!(
                rename_folder(&database, "../../outside", "Invalid").await,
                Err(OrganizationError::InvalidFolderReference)
            ));
            assert!(matches!(
                rename_tag(&database, "../../outside", "Invalid").await,
                Err(OrganizationError::InvalidTagReference)
            ));
        });
    }

    #[test]
    fn removing_a_tag_deletes_only_its_assignments() {
        let temp = TempDirectory::new();

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("organization.sqlite3"))
                .await
                .expect("open database");
            let workspace_a = create_workspace(&database, "Workspace A", "UTC", "en")
                .await
                .expect("create selected workspace");
            let profile = create_profile(&database, "Retained profile")
                .await
                .expect("create profile");
            let tag = create_tag(&database, "Priority").await.expect("create tag");
            sqlx::query(
                "INSERT INTO profile_tags (profile_id, tag_id, created_at) \
                 VALUES (?1, ?2, '2026-12-09T00:00:00.000Z')",
            )
            .bind(&profile.id)
            .bind(&tag.id)
            .execute(database.pool())
            .await
            .expect("insert profile tag fixture");

            create_workspace(&database, "Workspace B", "UTC", "en")
                .await
                .expect("create workspace B");
            let tag_b = create_tag(&database, "Other priority")
                .await
                .expect("create tag in workspace B");
            select_workspace(&database, &workspace_a.id)
                .await
                .expect("select workspace A");
            assert_eq!(
                list_tags(&database).await.expect("list workspace A tags"),
                vec![tag.clone()]
            );
            assert!(matches!(
                remove_tag(&database, &tag_b.id).await,
                Err(OrganizationError::TagNotFound)
            ));

            remove_tag(&database, &tag.id)
                .await
                .expect("remove workspace tag");
            let profile_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM profiles WHERE id = ?1")
                    .bind(&profile.id)
                    .fetch_one(database.pool())
                    .await
                    .expect("count retained profiles");
            let assignment_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM profile_tags WHERE profile_id = ?1")
                    .bind(&profile.id)
                    .fetch_one(database.pool())
                    .await
                    .expect("count remaining assignments");
            assert_eq!(profile_count, 1);
            assert_eq!(assignment_count, 0);
            assert!(
                list_tags(&database)
                    .await
                    .expect("list remaining tags")
                    .is_empty()
            );
        });
    }
}
