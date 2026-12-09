use crate::database::Database;
use serde::Serialize;
use sqlx::{Sqlite, Transaction};
use std::{error::Error, fmt};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ProfileDetailError {
    InvalidProfileReference,
    InvalidIncidentReference,
    NoWorkspaceSelected,
    NotFound,
    Archived,
    InvalidNotes,
    IncidentNotOpen,
    FreshCheckRequired,
    Database,
}

impl fmt::Display for ProfileDetailError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidProfileReference => "The requested profile reference is invalid.",
            Self::InvalidIncidentReference => "The requested incident reference is invalid.",
            Self::NoWorkspaceSelected => "Select a workspace before viewing profile details.",
            Self::NotFound => "The requested profile or incident is no longer available.",
            Self::Archived => "Archived profiles cannot be changed.",
            Self::InvalidNotes => "Profile notes must be 2,000 characters or fewer.",
            Self::IncidentNotOpen => "The incident is already resolved.",
            Self::FreshCheckRequired => {
                "Record a new manual verified health check before resolving this incident."
            }
            Self::Database => "Profile detail data is unavailable.",
        })
    }
}

impl Error for ProfileDetailError {}

impl From<sqlx::Error> for ProfileDetailError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProfileDetail {
    pub id: String,
    pub name: String,
    pub status: String,
    pub archived_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub notes: String,
    pub folder_name: Option<String>,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProfileIncident {
    pub id: String,
    pub social_account_id: Option<String>,
    pub account_label: Option<String>,
    pub kind: String,
    pub status: String,
    pub opened_at: String,
    pub resolved_at: Option<String>,
    pub user_reported: bool,
    pub can_resolve: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProfileSessionEvent {
    pub id: i64,
    pub session_opened_at: String,
    pub observed_state: String,
    pub observed_at: String,
}

pub(crate) async fn get_profile_detail(
    database: &Database,
    profile_id: &str,
) -> Result<ProfileDetail, ProfileDetailError> {
    let profile_id = validate_uuid(profile_id, ProfileDetailError::InvalidProfileReference)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let detail = detail_in_workspace(&mut transaction, &workspace_id, &profile_id).await?;
    transaction.commit().await?;
    Ok(detail)
}

pub(crate) async fn update_profile_notes(
    database: &Database,
    profile_id: &str,
    notes: &str,
) -> Result<ProfileDetail, ProfileDetailError> {
    let profile_id = validate_uuid(profile_id, ProfileDetailError::InvalidProfileReference)?;
    let notes = notes.trim();
    if notes.chars().count() > 2000 {
        return Err(ProfileDetailError::InvalidNotes);
    }
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let status = profile_status(&mut transaction, &workspace_id, &profile_id).await?;
    if status == "archived" {
        return Err(ProfileDetailError::Archived);
    }
    sqlx::query(
        "UPDATE profiles SET notes = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?2 AND workspace_id = ?3 AND status = 'active'",
    )
    .bind(notes)
    .bind(&profile_id)
    .bind(&workspace_id)
    .execute(&mut *transaction)
    .await?;
    let detail = detail_in_workspace(&mut transaction, &workspace_id, &profile_id).await?;
    transaction.commit().await?;
    Ok(detail)
}

pub(crate) async fn list_profile_incidents(
    database: &Database,
    profile_id: &str,
) -> Result<Vec<ProfileIncident>, ProfileDetailError> {
    let profile_id = validate_uuid(profile_id, ProfileDetailError::InvalidProfileReference)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    profile_status(&mut transaction, &workspace_id, &profile_id).await?;
    let rows = sqlx::query_as::<_, IncidentRow>(
        "SELECT incidents.id, incidents.social_account_id, \
                CASE WHEN social_accounts.id IS NULL THEN NULL \
                     ELSE social_accounts.platform || ' · ' || social_accounts.external_id END \
                     AS account_label, \
                incidents.kind, incidents.status, incidents.opened_at, incidents.resolved_at, \
                CASE WHEN incidents.status = 'open' \
                    AND profiles.status = 'active' \
                    AND social_accounts.health = 'verified' \
                    AND EXISTS (SELECT 1 FROM social_account_health_checks AS checks \
                        WHERE checks.account_id = social_accounts.id \
                            AND checks.health = 'verified' \
                            AND checks.id > incidents.opening_check_sequence \
                            AND checks.id = (SELECT MAX(latest.id) \
                                FROM social_account_health_checks AS latest \
                                WHERE latest.account_id = social_accounts.id)) \
                    THEN 1 ELSE 0 END AS can_resolve \
         FROM profile_incidents AS incidents \
         JOIN profiles ON profiles.id = incidents.profile_id \
         LEFT JOIN social_accounts ON social_accounts.id = incidents.social_account_id \
         WHERE incidents.profile_id = ?1 AND profiles.workspace_id = ?2 \
         ORDER BY incidents.opened_at DESC, incidents.id",
    )
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(rows.into_iter().map(IncidentRow::into_incident).collect())
}

pub(crate) async fn resolve_profile_incident(
    database: &Database,
    incident_id: &str,
) -> Result<ProfileIncident, ProfileDetailError> {
    let incident_id = validate_uuid(incident_id, ProfileDetailError::InvalidIncidentReference)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let row = sqlx::query_as::<_, (String, String, Option<String>, i64)>(
        "SELECT incidents.profile_id, profiles.status, incidents.social_account_id, \
                incidents.opening_check_sequence \
         FROM profile_incidents AS incidents \
         JOIN profiles ON profiles.id = incidents.profile_id \
         WHERE incidents.id = ?1 AND profiles.workspace_id = ?2 \
             AND incidents.status = 'open'",
    )
    .bind(&incident_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?;
    let Some((profile_id, profile_state, account_id, opening_sequence)) = row else {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM profile_incidents AS incidents \
             JOIN profiles ON profiles.id = incidents.profile_id \
             WHERE incidents.id = ?1 AND profiles.workspace_id = ?2)",
        )
        .bind(&incident_id)
        .bind(&workspace_id)
        .fetch_one(&mut *transaction)
        .await?;
        return Err(if exists {
            ProfileDetailError::IncidentNotOpen
        } else {
            ProfileDetailError::NotFound
        });
    };
    if profile_state == "archived" {
        return Err(ProfileDetailError::Archived);
    }
    let Some(account_id) = account_id else {
        return Err(ProfileDetailError::FreshCheckRequired);
    };
    let fresh_verified: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM social_accounts \
         JOIN social_account_health_checks AS checks \
             ON checks.account_id = social_accounts.id \
         WHERE social_accounts.id = ?1 AND social_accounts.profile_id = ?2 \
             AND social_accounts.health = 'verified' AND checks.health = 'verified' \
             AND checks.id > ?3 AND checks.id = (SELECT MAX(latest.id) \
                 FROM social_account_health_checks AS latest \
                 WHERE latest.account_id = social_accounts.id))",
    )
    .bind(&account_id)
    .bind(&profile_id)
    .bind(opening_sequence)
    .fetch_one(&mut *transaction)
    .await?;
    if !fresh_verified {
        return Err(ProfileDetailError::FreshCheckRequired);
    }
    sqlx::query(
        "UPDATE profile_incidents SET status = 'resolved', \
             resolved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?1 AND status = 'open'",
    )
    .bind(&incident_id)
    .execute(&mut *transaction)
    .await?;
    let result = incident_in_workspace(&mut transaction, &workspace_id, &incident_id).await?;
    transaction.commit().await?;
    Ok(result)
}

pub(crate) async fn list_profile_session_history(
    database: &Database,
    profile_id: &str,
) -> Result<Vec<ProfileSessionEvent>, ProfileDetailError> {
    let profile_id = validate_uuid(profile_id, ProfileDetailError::InvalidProfileReference)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    profile_status(&mut transaction, &workspace_id, &profile_id).await?;
    let rows = sqlx::query_as::<_, (i64, String, String, String)>(
        "SELECT history.id, history.session_opened_at, history.observed_state, history.observed_at \
         FROM profile_session_history AS history \
         JOIN profiles ON profiles.id = history.profile_id \
         WHERE history.profile_id = ?1 AND profiles.workspace_id = ?2 \
         ORDER BY history.observed_at DESC, history.id DESC LIMIT 50",
    )
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(rows
        .into_iter()
        .map(|row| ProfileSessionEvent {
            id: row.0,
            session_opened_at: row.1,
            observed_state: row.2,
            observed_at: row.3,
        })
        .collect())
}

#[derive(sqlx::FromRow)]
struct IncidentRow {
    id: String,
    social_account_id: Option<String>,
    account_label: Option<String>,
    kind: String,
    status: String,
    opened_at: String,
    resolved_at: Option<String>,
    can_resolve: bool,
}

impl IncidentRow {
    fn into_incident(self) -> ProfileIncident {
        ProfileIncident {
            id: self.id,
            social_account_id: self.social_account_id,
            account_label: self.account_label,
            kind: self.kind,
            status: self.status,
            opened_at: self.opened_at,
            resolved_at: self.resolved_at,
            user_reported: true,
            can_resolve: self.can_resolve,
        }
    }
}

async fn incident_in_workspace(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    incident_id: &str,
) -> Result<ProfileIncident, ProfileDetailError> {
    sqlx::query_as::<_, IncidentRow>(
        "SELECT incidents.id, incidents.social_account_id, \
                CASE WHEN social_accounts.id IS NULL THEN NULL \
                     ELSE social_accounts.platform || ' · ' || social_accounts.external_id END \
                     AS account_label, \
                incidents.kind, incidents.status, incidents.opened_at, incidents.resolved_at, \
                0 AS can_resolve \
         FROM profile_incidents AS incidents \
         JOIN profiles ON profiles.id = incidents.profile_id \
         LEFT JOIN social_accounts ON social_accounts.id = incidents.social_account_id \
         WHERE incidents.id = ?1 AND profiles.workspace_id = ?2",
    )
    .bind(incident_id)
    .bind(workspace_id)
    .fetch_optional(&mut **transaction)
    .await?
    .map(IncidentRow::into_incident)
    .ok_or(ProfileDetailError::NotFound)
}

async fn detail_in_workspace(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    profile_id: &str,
) -> Result<ProfileDetail, ProfileDetailError> {
    let row = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            Option<String>,
            String,
            String,
            String,
            Option<String>,
        ),
    >(
        "SELECT profiles.id, profiles.name, profiles.status, profiles.archived_at, \
                profiles.created_at, profiles.updated_at, profiles.notes, folders.name \
         FROM profiles LEFT JOIN folders ON folders.id = profiles.folder_id \
         WHERE profiles.id = ?1 AND profiles.workspace_id = ?2",
    )
    .bind(profile_id)
    .bind(workspace_id)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ProfileDetailError::NotFound)?;
    let tags: Vec<String> = sqlx::query_scalar(
        "SELECT tags.name FROM profile_tags \
         JOIN tags ON tags.id = profile_tags.tag_id \
         WHERE profile_tags.profile_id = ?1 \
         ORDER BY tags.name COLLATE NOCASE, tags.id",
    )
    .bind(profile_id)
    .fetch_all(&mut **transaction)
    .await?;
    Ok(ProfileDetail {
        id: row.0,
        name: row.1,
        status: row.2,
        archived_at: row.3,
        created_at: row.4,
        updated_at: row.5,
        notes: row.6,
        folder_name: row.7,
        tags,
    })
}

async fn profile_status(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    profile_id: &str,
) -> Result<String, ProfileDetailError> {
    sqlx::query_scalar::<_, String>(
        "SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(profile_id)
    .bind(workspace_id)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ProfileDetailError::NotFound)
}

async fn selected_workspace_id(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<String, ProfileDetailError> {
    sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ProfileDetailError::NoWorkspaceSelected)
}

fn validate_uuid(value: &str, error: ProfileDetailError) -> Result<String, ProfileDetailError> {
    let id = Uuid::parse_str(value).map_err(|_| error)?;
    if id.hyphenated().to_string() != value {
        return Err(error);
    }
    Ok(value.to_owned())
}

#[cfg(test)]
mod tests {
    use crate::{
        database::Database,
        organization::{create_folder, create_tag},
        profile_details::{
            ProfileDetailError, get_profile_detail, list_profile_incidents,
            resolve_profile_incident, update_profile_notes,
        },
        profiles::{archive_profile, create_profile, update_profile_organization},
        social_accounts::{SocialAccountHealth, create_social_account, set_social_account_health},
        workspace::{create_workspace, select_workspace},
    };
    use std::{
        fs,
        path::PathBuf,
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
                    "social-agent-studio-profile-details-{}-{nonce}-{sequence}",
                    std::process::id()
                ));
                match fs::create_dir(&path) {
                    Ok(()) => return Self(path),
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(error) => panic!("create isolated profile-detail test directory: {error}"),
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

    #[test]
    fn detail_reads_workspace_organization_and_notes_and_blocks_archived_edits() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open profile-detail test database");
            create_workspace(&database, "Profile details", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Studio profile")
                .await
                .expect("create profile");
            let folder = create_folder(&database, "Clients", None)
                .await
                .expect("create folder");
            let tag = create_tag(&database, "priority").await.expect("create tag");
            update_profile_organization(
                &database,
                &profile.id,
                Some(&folder.id),
                std::slice::from_ref(&tag.id),
            )
            .await
            .expect("organize profile");

            let detail = update_profile_notes(&database, &profile.id, "  login notes  ")
                .await
                .expect("save local notes");
            assert_eq!(detail.notes, "login notes");
            assert_eq!(detail.folder_name.as_deref(), Some("Clients"));
            assert_eq!(detail.tags, vec!["priority"]);
            assert_eq!(detail.status, "active");
            assert_eq!(
                update_profile_notes(&database, &profile.id, &"x".repeat(2001)).await,
                Err(ProfileDetailError::InvalidNotes)
            );

            archive_profile(&database, &profile.id)
                .await
                .expect("archive profile");
            assert_eq!(
                update_profile_notes(&database, &profile.id, "cannot edit")
                    .await
                    .unwrap_err(),
                ProfileDetailError::Archived
            );
            assert_eq!(
                get_profile_detail(&database, &profile.id)
                    .await
                    .expect("archived detail remains readable")
                    .status,
                "archived"
            );
        });
    }

    #[test]
    fn login_incident_requires_a_later_manual_verified_check_and_explicit_resolution() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open profile-detail test database");
            create_workspace(&database, "Incident details", "UTC", "en")
                .await
                .expect("create workspace");
            let profile = create_profile(&database, "Incident profile")
                .await
                .expect("create profile");
            let account = create_social_account(&database, &profile.id, "instagram", "@studio")
                .await
                .expect("create account");
            set_social_account_health(&database, &account.id, SocialAccountHealth::Verified)
                .await
                .expect("record first manual check");
            set_social_account_health(&database, &account.id, SocialAccountHealth::Expired)
                .await
                .expect("record user-reported expiry");

            let incidents = list_profile_incidents(&database, &profile.id)
                .await
                .expect("list incident");
            assert_eq!(incidents.len(), 1);
            assert!(incidents[0].user_reported);
            assert_eq!(incidents[0].status, "open");
            assert!(!incidents[0].can_resolve);
            assert_eq!(
                resolve_profile_incident(&database, &incidents[0].id).await,
                Err(ProfileDetailError::FreshCheckRequired)
            );

            set_social_account_health(&database, &account.id, SocialAccountHealth::Verified)
                .await
                .expect("record later manual verification");
            assert!(
                list_profile_incidents(&database, &profile.id)
                    .await
                    .expect("list rechecked incident")[0]
                    .can_resolve
            );
            set_social_account_health(&database, &account.id, SocialAccountHealth::NeedsHuman)
                .await
                .expect("record an intervening human-review state");
            assert!(
                !list_profile_incidents(&database, &profile.id)
                    .await
                    .expect("list incident after human-review state")[0]
                    .can_resolve
            );
            assert_eq!(
                resolve_profile_incident(&database, &incidents[0].id).await,
                Err(ProfileDetailError::FreshCheckRequired)
            );
            set_social_account_health(&database, &account.id, SocialAccountHealth::Verified)
                .await
                .expect("record another later manual verification");
            let resolved = resolve_profile_incident(&database, &incidents[0].id)
                .await
                .expect("resolve after explicit recheck");
            assert_eq!(resolved.status, "resolved");
            assert!(!resolved.can_resolve);
            assert!(resolved.resolved_at.is_some());
            assert_eq!(
                resolve_profile_incident(&database, &incidents[0].id).await,
                Err(ProfileDetailError::IncidentNotOpen)
            );

            let archived_profile = create_profile(&database, "Archived incident profile")
                .await
                .expect("create archived incident profile");
            let archived_account =
                create_social_account(&database, &archived_profile.id, "facebook", "archived-page")
                    .await
                    .expect("create archived profile account");
            set_social_account_health(
                &database,
                &archived_account.id,
                SocialAccountHealth::Expired,
            )
            .await
            .expect("open archived profile incident");
            archive_profile(&database, &archived_profile.id)
                .await
                .expect("archive incident profile");
            let archived_incident = list_profile_incidents(&database, &archived_profile.id)
                .await
                .expect("read archived incident")
                .remove(0);
            assert!(!archived_incident.can_resolve);
            assert_eq!(
                resolve_profile_incident(&database, &archived_incident.id).await,
                Err(ProfileDetailError::Archived)
            );
        });
    }

    #[test]
    fn incident_and_profile_references_are_scoped_to_the_selected_workspace() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open profile-detail test database");
            let first_workspace = create_workspace(&database, "First", "UTC", "en")
                .await
                .expect("create first workspace");
            let profile = create_profile(&database, "Scoped profile")
                .await
                .expect("create profile");
            let second_workspace = create_workspace(&database, "Second", "UTC", "en")
                .await
                .expect("create second workspace");
            select_workspace(&database, &second_workspace.id)
                .await
                .expect("select second workspace");
            assert_eq!(
                get_profile_detail(&database, &profile.id).await,
                Err(ProfileDetailError::NotFound)
            );
            select_workspace(&database, &first_workspace.id)
                .await
                .expect("restore first workspace");
            assert_eq!(
                get_profile_detail(&database, &profile.id)
                    .await
                    .unwrap()
                    .name,
                "Scoped profile"
            );
        });
    }
}
