use crate::database::Database;
use serde::Serialize;
use sqlx::{FromRow, Sqlite, Transaction};
use std::{collections::BTreeSet, error::Error, fmt};
use uuid::Uuid;

#[derive(Debug, Clone, FromRow, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProfileSummary {
    pub id: String,
    pub name: String,
    pub status: String,
    pub archived_at: Option<String>,
}

#[derive(Debug, Clone, FromRow, PartialEq, Eq)]
pub(crate) struct BrowserProfile {
    pub id: String,
    pub workspace_id: String,
    pub storage_key: String,
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProfileOrganization {
    pub profile_id: String,
    pub folder_id: Option<String>,
    pub tag_ids: Vec<String>,
}

#[derive(Debug, FromRow)]
struct ProfileOrganizationRow {
    profile_id: String,
    folder_id: Option<String>,
    tag_id: Option<String>,
}

#[derive(Debug)]
pub(crate) enum ProfileError {
    InvalidName,
    NoWorkspaceSelected,
    NotFound,
    Archived,
    InvalidOrganizationReference,
    FolderNotFound,
    TagNotFound,
    Database,
}

impl fmt::Display for ProfileError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidName => "Profile name must be between 1 and 80 characters.",
            Self::NoWorkspaceSelected => "Select a workspace before managing profiles.",
            Self::NotFound => "The requested profile is no longer available.",
            Self::Archived => "Archived profiles cannot be changed.",
            Self::InvalidOrganizationReference => "A folder or tag reference is invalid.",
            Self::FolderNotFound => "The requested folder is no longer available.",
            Self::TagNotFound => "The requested tag is no longer available.",
            Self::Database => "Profile data is unavailable.",
        })
    }
}

impl Error for ProfileError {}

impl From<sqlx::Error> for ProfileError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

pub(crate) async fn list_profile_organizations(
    database: &Database,
) -> Result<Vec<ProfileOrganization>, ProfileError> {
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let rows = sqlx::query_as::<_, ProfileOrganizationRow>(
        "SELECT profiles.id AS profile_id, profiles.folder_id, profile_tags.tag_id \
         FROM profiles LEFT JOIN profile_tags ON profile_tags.profile_id = profiles.id \
         WHERE profiles.workspace_id = ?1 \
         ORDER BY profiles.id, profile_tags.tag_id",
    )
    .bind(workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    let mut organizations: Vec<ProfileOrganization> = Vec::new();
    for row in rows {
        if organizations
            .last()
            .is_none_or(|item| item.profile_id != row.profile_id)
        {
            organizations.push(ProfileOrganization {
                profile_id: row.profile_id,
                folder_id: row.folder_id,
                tag_ids: Vec::new(),
            });
        }
        if let Some(tag_id) = row.tag_id {
            organizations
                .last_mut()
                .expect("a profile organization was just added")
                .tag_ids
                .push(tag_id);
        }
    }
    transaction.commit().await?;
    Ok(organizations)
}

pub(crate) async fn update_profile_organization(
    database: &Database,
    profile_id: &str,
    folder_id: Option<&str>,
    tag_ids: &[String],
) -> Result<ProfileOrganization, ProfileError> {
    let profile_id = validate_profile_id(profile_id)?;
    let folder_id = folder_id.map(validate_organization_id).transpose()?;
    let tag_ids = tag_ids
        .iter()
        .map(|tag_id| validate_organization_id(tag_id))
        .collect::<Result<BTreeSet<_>, _>>()?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let status = sqlx::query_scalar::<_, String>(
        "SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(ProfileError::NotFound)?;
    if status == "archived" {
        return Err(ProfileError::Archived);
    }

    if let Some(folder_id) = &folder_id {
        let folder_exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM folders WHERE id = ?1 AND workspace_id = ?2)",
        )
        .bind(folder_id)
        .bind(&workspace_id)
        .fetch_one(&mut *transaction)
        .await?;
        if !folder_exists {
            return Err(ProfileError::FolderNotFound);
        }
    }
    for tag_id in &tag_ids {
        let tag_exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM tags WHERE id = ?1 AND workspace_id = ?2)",
        )
        .bind(tag_id)
        .bind(&workspace_id)
        .fetch_one(&mut *transaction)
        .await?;
        if !tag_exists {
            return Err(ProfileError::TagNotFound);
        }
    }

    sqlx::query(
        "UPDATE profiles SET folder_id = ?1, \
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?2 AND workspace_id = ?3",
    )
    .bind(folder_id)
    .bind(&profile_id)
    .bind(&workspace_id)
    .execute(&mut *transaction)
    .await?;
    sqlx::query("DELETE FROM profile_tags WHERE profile_id = ?1")
        .bind(&profile_id)
        .execute(&mut *transaction)
        .await?;
    for tag_id in tag_ids {
        sqlx::query(
            "INSERT INTO profile_tags (profile_id, tag_id, created_at) \
             VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        )
        .bind(&profile_id)
        .bind(tag_id)
        .execute(&mut *transaction)
        .await?;
    }

    let result = profile_organization(&mut transaction, &workspace_id, &profile_id).await?;
    transaction.commit().await?;
    Ok(result)
}

fn validate_organization_id(value: &str) -> Result<String, ProfileError> {
    let id = Uuid::parse_str(value).map_err(|_| ProfileError::InvalidOrganizationReference)?;
    if id.hyphenated().to_string() != value {
        return Err(ProfileError::InvalidOrganizationReference);
    }
    Ok(value.to_owned())
}

async fn profile_organization(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    profile_id: &str,
) -> Result<ProfileOrganization, ProfileError> {
    let rows = sqlx::query_as::<_, ProfileOrganizationRow>(
        "SELECT profiles.id AS profile_id, profiles.folder_id, profile_tags.tag_id \
         FROM profiles LEFT JOIN profile_tags ON profile_tags.profile_id = profiles.id \
         WHERE profiles.id = ?1 AND profiles.workspace_id = ?2 \
         ORDER BY profile_tags.tag_id",
    )
    .bind(profile_id)
    .bind(workspace_id)
    .fetch_all(&mut **transaction)
    .await?;
    let mut rows = rows.into_iter();
    let first = rows.next().ok_or(ProfileError::NotFound)?;
    let mut organization = ProfileOrganization {
        profile_id: first.profile_id,
        folder_id: first.folder_id,
        tag_ids: first.tag_id.into_iter().collect(),
    };
    organization
        .tag_ids
        .extend(rows.filter_map(|row| row.tag_id));
    Ok(organization)
}

fn validate_name(name: &str) -> Result<String, ProfileError> {
    if name.chars().any(char::is_control) {
        return Err(ProfileError::InvalidName);
    }
    let name = name.trim();
    let length = name.chars().count();
    if !(1..=80).contains(&length) {
        return Err(ProfileError::InvalidName);
    }
    Ok(name.to_owned())
}

fn validate_profile_id(profile_id: &str) -> Result<String, ProfileError> {
    Uuid::parse_str(profile_id)
        .map(|id| id.hyphenated().to_string())
        .map_err(|_| ProfileError::NotFound)
}

async fn selected_workspace_id(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
) -> Result<String, ProfileError> {
    sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ProfileError::NoWorkspaceSelected)
}

pub(crate) async fn list_profiles(
    database: &Database,
    archived: bool,
) -> Result<Vec<ProfileSummary>, ProfileError> {
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let status = if archived { "archived" } else { "active" };
    let profiles = sqlx::query_as::<_, ProfileSummary>(
        "SELECT id, name, status, archived_at FROM profiles \
         WHERE workspace_id = ?1 AND status = ?2 \
         ORDER BY created_at, name COLLATE NOCASE",
    )
    .bind(workspace_id)
    .bind(status)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(profiles)
}

pub(crate) async fn get_browser_profile(
    database: &Database,
    profile_id: &str,
) -> Result<BrowserProfile, ProfileError> {
    let profile_id = validate_profile_id(profile_id)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let profile = sqlx::query_as::<_, BrowserProfile>(
        "SELECT id, workspace_id, storage_key, status FROM profiles \
         WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(profile_id)
    .bind(workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(ProfileError::NotFound)?;
    transaction.commit().await?;
    Ok(profile)
}

pub(crate) async fn create_profile(
    database: &Database,
    name: &str,
) -> Result<ProfileSummary, ProfileError> {
    let name = validate_name(name)?;
    let id = Uuid::new_v4().to_string();
    let storage_key = Uuid::new_v4().to_string();
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let profile = sqlx::query_as::<_, ProfileSummary>(
        "INSERT INTO profiles \
         (id, workspace_id, name, storage_key, status, archived_at, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, 'active', NULL, \
            strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
            strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         RETURNING id, name, status, archived_at",
    )
    .bind(id)
    .bind(workspace_id)
    .bind(name)
    .bind(storage_key)
    .fetch_one(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(profile)
}

pub(crate) async fn update_profile(
    database: &Database,
    profile_id: &str,
    name: &str,
) -> Result<ProfileSummary, ProfileError> {
    let profile_id = validate_profile_id(profile_id)?;
    let name = validate_name(name)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let status = sqlx::query_scalar::<_, String>(
        "SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(ProfileError::NotFound)?;
    if status == "archived" {
        return Err(ProfileError::Archived);
    }

    let profile = sqlx::query_as::<_, ProfileSummary>(
        "UPDATE profiles SET name = ?1, \
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?2 AND workspace_id = ?3 AND status = 'active' \
         RETURNING id, name, status, archived_at",
    )
    .bind(name)
    .bind(profile_id)
    .bind(workspace_id)
    .fetch_one(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(profile)
}

pub(crate) async fn archive_profile(
    database: &Database,
    profile_id: &str,
) -> Result<ProfileSummary, ProfileError> {
    let profile_id = validate_profile_id(profile_id)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let status = sqlx::query_scalar::<_, String>(
        "SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(ProfileError::NotFound)?;
    if status == "archived" {
        return Err(ProfileError::Archived);
    }

    let profile = sqlx::query_as::<_, ProfileSummary>(
        "UPDATE profiles SET status = 'archived', \
            archived_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?1 AND workspace_id = ?2 AND status = 'active' \
         RETURNING id, name, status, archived_at",
    )
    .bind(profile_id)
    .bind(workspace_id)
    .fetch_one(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(profile)
}

#[cfg(test)]
mod tests {
    use super::{
        ProfileError, archive_profile, create_profile, get_browser_profile,
        list_profile_organizations, list_profiles, update_profile, update_profile_organization,
    };
    use crate::{
        database::Database,
        organization::{create_folder, create_tag},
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
                .expect("system clock is after Unix epoch")
                .as_nanos();
            loop {
                let sequence = NEXT_TEMP_ID.fetch_add(1, Ordering::Relaxed);
                let path = std::env::temp_dir().join(format!(
                    "social-agent-studio-profiles-{}-{nonce}-{sequence}",
                    std::process::id()
                ));
                match fs::create_dir(&path) {
                    Ok(()) => return Self(path),
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(error) => panic!("create isolated profile test directory: {error}"),
                }
            }
        }

        fn database_path(&self) -> PathBuf {
            self.path().join("profiles.sqlite3")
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
    fn create_edit_and_archive_persist_without_deleting_the_profile() {
        let temp = TempDirectory::new();
        let path = temp.database_path();

        tauri::async_runtime::block_on(async {
            let database = Database::open(path).await.expect("open database");
            create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create selected workspace");

            let created = create_profile(&database, "  Content Ops  ")
                .await
                .expect("create profile");
            assert_eq!(created.name, "Content Ops");
            assert_eq!(created.status, "active");
            assert_eq!(created.archived_at, None);
            assert!(uuid::Uuid::parse_str(&created.id).is_ok());
            let storage_key: String =
                sqlx::query_scalar("SELECT storage_key FROM profiles WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(database.pool())
                    .await
                    .expect("read internal storage key");
            assert!(uuid::Uuid::parse_str(&storage_key).is_ok());
            assert_ne!(storage_key, created.id);
            assert!(
                serde_json::to_value(&created)
                    .expect("serialize renderer summary")
                    .get("storageKey")
                    .is_none()
            );

            let renamed = update_profile(&database, &created.id, "Newsletter")
                .await
                .expect("rename profile");
            assert_eq!(renamed.name, "Newsletter");

            let archived = archive_profile(&database, &created.id)
                .await
                .expect("archive profile");
            assert_eq!(archived.status, "archived");
            assert!(archived.archived_at.is_some());
            assert!(
                list_profiles(&database, false)
                    .await
                    .expect("list active profiles")
                    .is_empty()
            );
            assert_eq!(
                list_profiles(&database, true)
                    .await
                    .expect("list archived profiles"),
                vec![archived]
            );

            let retained: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM profiles WHERE id = ?1")
                .bind(&created.id)
                .fetch_one(database.pool())
                .await
                .expect("check archived row retention");
            assert_eq!(retained, 1);
        });
    }

    #[test]
    fn profile_and_archive_state_survive_database_reopen() {
        let temp = TempDirectory::new();
        let path = temp.database_path();

        tauri::async_runtime::block_on(async {
            let database = Database::open(&path).await.expect("open database");
            create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create selected workspace");
            let created = create_profile(&database, "Durable profile")
                .await
                .expect("create profile");
            drop(database);

            let reopened = Database::open(&path).await.expect("reopen database");
            assert_eq!(
                list_profiles(&reopened, false)
                    .await
                    .expect("list persisted active profile"),
                vec![created.clone()]
            );
            let archived = archive_profile(&reopened, &created.id)
                .await
                .expect("archive persisted profile");
            drop(reopened);

            let reopened_again = Database::open(&path)
                .await
                .expect("reopen archived database");
            assert_eq!(
                list_profiles(&reopened_again, true)
                    .await
                    .expect("list persisted archived profile"),
                vec![archived]
            );
        });
    }

    #[test]
    fn profile_operations_are_scoped_to_the_selected_workspace() {
        let temp = TempDirectory::new();
        let path = temp.database_path();

        tauri::async_runtime::block_on(async {
            let database = Database::open(path).await.expect("open database");
            let workspace_a = create_workspace(&database, "Workspace A", "UTC", "en")
                .await
                .expect("create workspace A");
            let profile_a = create_profile(&database, "Profile A")
                .await
                .expect("create profile A");
            create_workspace(&database, "Workspace B", "UTC", "en")
                .await
                .expect("create workspace B");
            let profile_b = create_profile(&database, "Profile B")
                .await
                .expect("create profile B");

            assert_eq!(
                list_profiles(&database, false)
                    .await
                    .expect("list workspace B profiles"),
                vec![profile_b.clone()]
            );
            select_workspace(&database, &workspace_a.id)
                .await
                .expect("select workspace A");
            assert_eq!(
                list_profiles(&database, false)
                    .await
                    .expect("list workspace A profiles"),
                vec![profile_a]
            );

            assert!(matches!(
                update_profile(&database, &profile_b.id, "Cross-workspace edit").await,
                Err(ProfileError::NotFound)
            ));
            assert!(matches!(
                archive_profile(&database, &profile_b.id).await,
                Err(ProfileError::NotFound)
            ));
        });
    }

    #[test]
    fn browser_profile_lookup_keeps_storage_keys_internal_and_workspace_scoped() {
        let temp = TempDirectory::new();

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open database");
            let workspace_a = create_workspace(&database, "Workspace A", "UTC", "en")
                .await
                .expect("create workspace A");
            let profile_a = create_profile(&database, "Profile A")
                .await
                .expect("create profile A");
            create_workspace(&database, "Workspace B", "UTC", "en")
                .await
                .expect("create workspace B");

            assert!(matches!(
                get_browser_profile(&database, &profile_a.id).await,
                Err(ProfileError::NotFound)
            ));
            select_workspace(&database, &workspace_a.id)
                .await
                .expect("select workspace A");
            let browser_profile = get_browser_profile(&database, &profile_a.id)
                .await
                .expect("resolve internal browser profile");
            assert_eq!(browser_profile.id, profile_a.id);
            assert_eq!(browser_profile.status, "active");
            assert!(uuid::Uuid::parse_str(&browser_profile.storage_key).is_ok());
            assert!(
                !serde_json::to_string(&profile_a)
                    .expect("serialize renderer-facing profile")
                    .contains("storageKey")
            );
        });
    }

    #[test]
    fn profile_organization_assignments_are_workspace_scoped_and_persistent() {
        let temp = TempDirectory::new();
        let path = temp.database_path();

        tauri::async_runtime::block_on(async {
            let database = Database::open(&path).await.expect("open database");
            let workspace_a = create_workspace(&database, "Workspace A", "UTC", "en")
                .await
                .expect("create workspace A");
            let profile = create_profile(&database, "Profile A")
                .await
                .expect("create profile");
            let folder_a = create_folder(&database, "Campaigns", None)
                .await
                .expect("create folder in workspace A");
            let tag_a = create_tag(&database, "Priority")
                .await
                .expect("create first tag");
            let tag_b = create_tag(&database, "Seasonal")
                .await
                .expect("create second tag");
            let updated = update_profile_organization(
                &database,
                &profile.id,
                Some(&folder_a.id),
                &[tag_a.id.clone(), tag_b.id.clone(), tag_a.id.clone()],
            )
            .await
            .expect("assign folder and multiple tags");
            assert_eq!(updated.profile_id, profile.id);
            assert_eq!(updated.folder_id, Some(folder_a.id.clone()));
            assert_eq!(
                updated
                    .tag_ids
                    .iter()
                    .collect::<std::collections::BTreeSet<_>>(),
                [&tag_a.id, &tag_b.id].into_iter().collect()
            );

            update_profile(&database, &profile.id, "Renamed profile")
                .await
                .expect("rename profile");
            assert_eq!(
                list_profile_organizations(&database)
                    .await
                    .expect("read workspace A organization assignments"),
                vec![updated.clone()]
            );
            assert!(matches!(
                update_profile_organization(&database, &profile.id, Some("../../outside"), &[])
                    .await,
                Err(ProfileError::InvalidOrganizationReference)
            ));
            assert!(matches!(
                update_profile_organization(
                    &database,
                    &profile.id,
                    None,
                    &["../../outside".to_owned()],
                )
                .await,
                Err(ProfileError::InvalidOrganizationReference)
            ));

            let workspace_b = create_workspace(&database, "Workspace B", "UTC", "en")
                .await
                .expect("create workspace B");
            let profile_b = create_profile(&database, "Profile B")
                .await
                .expect("create profile in workspace B");
            let foreign_folder = create_folder(&database, "Foreign folder", None)
                .await
                .expect("create foreign folder");
            let foreign_tag = create_tag(&database, "Foreign tag")
                .await
                .expect("create foreign tag");
            let workspace_b_organizations = list_profile_organizations(&database)
                .await
                .expect("read only workspace B organization assignments");
            assert_eq!(workspace_b_organizations.len(), 1);
            assert_eq!(workspace_b_organizations[0].profile_id, profile_b.id);
            assert_eq!(workspace_b_organizations[0].folder_id, None);
            assert!(workspace_b_organizations[0].tag_ids.is_empty());
            select_workspace(&database, &workspace_a.id)
                .await
                .expect("select workspace A");
            assert!(matches!(
                update_profile_organization(&database, &profile.id, Some(&foreign_folder.id), &[],)
                    .await,
                Err(ProfileError::FolderNotFound)
            ));
            assert!(matches!(
                update_profile_organization(
                    &database,
                    &profile.id,
                    None,
                    std::slice::from_ref(&foreign_tag.id),
                )
                .await,
                Err(ProfileError::TagNotFound)
            ));
            assert_eq!(
                list_profile_organizations(&database)
                    .await
                    .expect("failed cross-workspace writes keep prior assignments"),
                vec![updated.clone()]
            );

            archive_profile(&database, &profile.id)
                .await
                .expect("archive profile");
            assert!(matches!(
                update_profile_organization(&database, &profile.id, None, &[]).await,
                Err(ProfileError::Archived)
            ));
            drop(database);

            let reopened = Database::open(&path).await.expect("reopen database");
            assert_eq!(
                list_profile_organizations(&reopened)
                    .await
                    .expect("read persisted archived assignments"),
                vec![updated]
            );
            assert_ne!(workspace_a.id, workspace_b.id);
        });
    }

    #[test]
    fn invalid_names_missing_workspace_and_archived_writes_are_rejected() {
        let temp = TempDirectory::new();
        let path = temp.database_path();

        tauri::async_runtime::block_on(async {
            let database = Database::open(path).await.expect("open database");
            assert!(matches!(
                create_profile(&database, "Profile").await,
                Err(ProfileError::NoWorkspaceSelected)
            ));
            create_workspace(&database, "Workspace", "UTC", "en")
                .await
                .expect("create selected workspace");

            for invalid_name in ["  ", "x\n", &"x".repeat(81)] {
                assert!(matches!(
                    create_profile(&database, invalid_name).await,
                    Err(ProfileError::InvalidName)
                ));
            }
            assert!(
                list_profiles(&database, false)
                    .await
                    .expect("list after invalid names")
                    .is_empty()
            );
            assert!(matches!(
                update_profile(&database, "not-a-uuid", "Name").await,
                Err(ProfileError::NotFound)
            ));

            let profile = create_profile(&database, "Retained")
                .await
                .expect("create profile");
            archive_profile(&database, &profile.id)
                .await
                .expect("archive profile");
            assert!(matches!(
                update_profile(&database, &profile.id, "Changed").await,
                Err(ProfileError::Archived)
            ));
            assert!(matches!(
                archive_profile(&database, &profile.id).await,
                Err(ProfileError::Archived)
            ));
        });
    }
}
