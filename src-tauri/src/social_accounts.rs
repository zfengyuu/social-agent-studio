use crate::database::Database;
use serde::{Deserialize, Serialize};
use sqlx::{Sqlite, Transaction};
use std::{error::Error, fmt};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum SocialAccountHealth {
    NeedsHuman,
    Verified,
    Expired,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SocialAccount {
    pub id: String,
    pub profile_id: String,
    pub platform: String,
    pub external_id: String,
    pub health: SocialAccountHealth,
    pub verified_at: Option<String>,
    pub checked_at: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SocialAccountError {
    InvalidProfileReference,
    InvalidAccountReference,
    InvalidPlatform,
    InvalidExternalId,
    NoWorkspaceSelected,
    ProfileNotFound,
    AccountNotFound,
    ProfileArchived,
    Duplicate,
    NotActionReady,
    Database,
}

impl fmt::Display for SocialAccountError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidProfileReference => "The requested profile reference is invalid.",
            Self::InvalidAccountReference => "The requested account reference is invalid.",
            Self::InvalidPlatform => "Enter a valid platform name.",
            Self::InvalidExternalId => "Enter a valid account name or ID.",
            Self::NoWorkspaceSelected => "Select a workspace before managing social accounts.",
            Self::ProfileNotFound => "The requested profile is no longer available.",
            Self::AccountNotFound => "The requested social account is no longer available.",
            Self::ProfileArchived => "Archived profiles cannot be verified.",
            Self::Duplicate => "This account is already recorded for the profile.",
            Self::NotActionReady => "The account needs human verification before an action.",
            Self::Database => "Social account data is unavailable.",
        })
    }
}

impl Error for SocialAccountError {}

impl From<sqlx::Error> for SocialAccountError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

pub(crate) async fn list_social_accounts(
    database: &Database,
) -> Result<Vec<SocialAccount>, SocialAccountError> {
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let rows = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
        ),
    >(
        "SELECT social_accounts.id, social_accounts.profile_id, social_accounts.platform, \
                social_accounts.external_id, social_accounts.health, \
                social_accounts.verified_at, social_accounts.checked_at \
         FROM social_accounts JOIN profiles ON profiles.id = social_accounts.profile_id \
         WHERE profiles.workspace_id = ?1 \
         ORDER BY social_accounts.platform COLLATE NOCASE, \
                  social_accounts.external_id COLLATE NOCASE, social_accounts.id",
    )
    .bind(&workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    rows.into_iter().map(account_from_row).collect()
}

pub(crate) async fn create_social_account(
    database: &Database,
    profile_id: &str,
    platform: &str,
    external_id: &str,
) -> Result<SocialAccount, SocialAccountError> {
    let profile_id = validate_uuid(profile_id, SocialAccountError::InvalidProfileReference)?;
    let platform = validate_platform(platform)?;
    let external_id = validate_external_id(external_id)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let status = profile_status(&mut transaction, &workspace_id, &profile_id).await?;
    match status.as_str() {
        "archived" => return Err(SocialAccountError::ProfileArchived),
        "active" => {}
        _ => return Err(SocialAccountError::Database),
    }
    let account_id = Uuid::new_v4().to_string();
    let result = sqlx::query_as::<_, (String, String, String, String, String, Option<String>, Option<String>)>(
        "INSERT INTO social_accounts \
             (id, profile_id, platform, external_id, health, verified_at, checked_at, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, 'needs_human', NULL, NULL, \
             strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         RETURNING id, profile_id, platform, external_id, health, verified_at, checked_at",
    )
    .bind(&account_id)
    .bind(&profile_id)
    .bind(&platform)
    .bind(&external_id)
    .fetch_one(&mut *transaction)
    .await;
    let account = match result {
        Ok(row) => account_from_row(row)?,
        Err(sqlx::Error::Database(error)) if error.is_unique_violation() => {
            return Err(SocialAccountError::Duplicate);
        }
        Err(error) => return Err(error.into()),
    };
    transaction.commit().await?;
    Ok(account)
}

pub(crate) async fn set_social_account_health(
    database: &Database,
    account_id: &str,
    health: SocialAccountHealth,
) -> Result<SocialAccount, SocialAccountError> {
    let account_id = validate_uuid(account_id, SocialAccountError::InvalidAccountReference)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let profile = sqlx::query_as::<_, (String, String)>(
        "SELECT profiles.id, profiles.status FROM social_accounts \
         JOIN profiles ON profiles.id = social_accounts.profile_id \
         WHERE social_accounts.id = ?1 AND profiles.workspace_id = ?2",
    )
    .bind(&account_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(SocialAccountError::AccountNotFound)?;
    if profile.1 == "archived" {
        return Err(SocialAccountError::ProfileArchived);
    }
    if profile.1 != "active" {
        return Err(SocialAccountError::Database);
    }
    let name = health_name(health);
    let row = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
        ),
    >(
        "UPDATE social_accounts SET health = ?1, \
             verified_at = CASE WHEN ?1 = 'verified' \
                 THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE NULL END, \
             checked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE id = ?2 AND profile_id = ?3 \
         RETURNING id, profile_id, platform, external_id, health, verified_at, checked_at",
    )
    .bind(name)
    .bind(&account_id)
    .bind(&profile.0)
    .fetch_one(&mut *transaction)
    .await?;
    let checked_at = row.6.as_deref().ok_or(SocialAccountError::Database)?;
    let check_sequence = sqlx::query_scalar::<_, i64>(
        "INSERT INTO social_account_health_checks (account_id, health, checked_at, source) \
         VALUES (?1, ?2, ?3, 'user_confirmation') RETURNING id",
    )
    .bind(&account_id)
    .bind(name)
    .bind(checked_at)
    .fetch_one(&mut *transaction)
    .await?;
    if health == SocialAccountHealth::Expired {
        sqlx::query(
            "INSERT INTO profile_incidents \
                 (id, profile_id, social_account_id, opening_check_sequence, kind, status, opened_at) \
             SELECT ?1, ?2, ?3, ?4, 'login_failure', 'open', ?5 \
             WHERE NOT EXISTS (SELECT 1 FROM profile_incidents \
                 WHERE social_account_id = ?3 AND kind = 'login_failure' AND status = 'open')",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&profile.0)
        .bind(&account_id)
        .bind(check_sequence)
        .bind(checked_at)
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await?;
    account_from_row(row)
}

pub(crate) async fn remove_social_account(
    database: &Database,
    account_id: &str,
) -> Result<(), SocialAccountError> {
    let account_id = validate_uuid(account_id, SocialAccountError::InvalidAccountReference)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let deleted = sqlx::query(
        "DELETE FROM social_accounts WHERE id = ?1 AND EXISTS ( \
             SELECT 1 FROM profiles WHERE profiles.id = social_accounts.profile_id \
                 AND profiles.workspace_id = ?2)",
    )
    .bind(&account_id)
    .bind(&workspace_id)
    .execute(&mut *transaction)
    .await?;
    if deleted.rows_affected() == 0 {
        return Err(SocialAccountError::AccountNotFound);
    }
    transaction.commit().await?;
    Ok(())
}

#[allow(dead_code)]
pub(crate) async fn assert_action_ready(
    database: &Database,
    profile_id: &str,
    account_id: &str,
) -> Result<(), SocialAccountError> {
    let profile_id = validate_uuid(profile_id, SocialAccountError::InvalidProfileReference)?;
    let account_id = validate_uuid(account_id, SocialAccountError::InvalidAccountReference)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let status = sqlx::query_as::<_, (String, String)>(
        "SELECT social_accounts.health, profiles.status FROM social_accounts \
         JOIN profiles ON profiles.id = social_accounts.profile_id \
         WHERE social_accounts.id = ?1 AND social_accounts.profile_id = ?2 \
             AND profiles.workspace_id = ?3",
    )
    .bind(&account_id)
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?;
    transaction.commit().await?;
    match status {
        Some((health, profile_status)) if health == "verified" && profile_status == "active" => {
            Ok(())
        }
        Some(_) => Err(SocialAccountError::NotActionReady),
        None => Err(SocialAccountError::AccountNotFound),
    }
}

fn validate_uuid(value: &str, error: SocialAccountError) -> Result<String, SocialAccountError> {
    let parsed = Uuid::parse_str(value).map_err(|_| error)?;
    if parsed.hyphenated().to_string() != value {
        return Err(error);
    }
    Ok(value.to_owned())
}

fn validate_platform(value: &str) -> Result<String, SocialAccountError> {
    let platform = value.trim().to_ascii_lowercase();
    let bytes = platform.as_bytes();
    if bytes.is_empty()
        || bytes.len() > 40
        || !bytes[0].is_ascii_alphanumeric()
        || !bytes
            .iter()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || b"._-".contains(byte))
    {
        return Err(SocialAccountError::InvalidPlatform);
    }
    Ok(platform)
}

fn validate_external_id(value: &str) -> Result<String, SocialAccountError> {
    let external_id = value.trim();
    if external_id.is_empty()
        || external_id.chars().count() > 160
        || external_id.chars().any(char::is_control)
    {
        return Err(SocialAccountError::InvalidExternalId);
    }
    Ok(external_id.to_owned())
}

async fn selected_workspace_id(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<String, SocialAccountError> {
    sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(SocialAccountError::NoWorkspaceSelected)
}

async fn profile_status(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    profile_id: &str,
) -> Result<String, SocialAccountError> {
    sqlx::query_scalar::<_, String>(
        "SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(profile_id)
    .bind(workspace_id)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(SocialAccountError::ProfileNotFound)
}

fn account_from_row(
    row: (
        String,
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
    ),
) -> Result<SocialAccount, SocialAccountError> {
    Ok(SocialAccount {
        id: row.0,
        profile_id: row.1,
        platform: row.2,
        external_id: row.3,
        health: parse_health(&row.4)?,
        verified_at: row.5,
        checked_at: row.6,
    })
}

fn parse_health(value: &str) -> Result<SocialAccountHealth, SocialAccountError> {
    match value {
        "needs_human" => Ok(SocialAccountHealth::NeedsHuman),
        "verified" => Ok(SocialAccountHealth::Verified),
        "expired" => Ok(SocialAccountHealth::Expired),
        _ => Err(SocialAccountError::Database),
    }
}

fn health_name(health: SocialAccountHealth) -> &'static str {
    match health {
        SocialAccountHealth::NeedsHuman => "needs_human",
        SocialAccountHealth::Verified => "verified",
        SocialAccountHealth::Expired => "expired",
    }
}

#[cfg(test)]
mod tests {
    use super::{
        SocialAccountError, SocialAccountHealth, assert_action_ready, create_social_account,
        list_social_accounts, remove_social_account, set_social_account_health,
    };
    use crate::{
        database::Database,
        profiles::{archive_profile, create_profile},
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
                    "social-agent-studio-accounts-{}-{nonce}-{sequence}",
                    std::process::id()
                ));
                match fs::create_dir(&path) {
                    Ok(()) => return Self(path),
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(error) => panic!("create isolated social-account test directory: {error}"),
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

    async fn fixture(temp: &TempDirectory) -> (Database, String, String) {
        let database = Database::open(temp.database_path())
            .await
            .expect("open isolated account test database");
        let workspace = create_workspace(&database, "Account test", "UTC", "en")
            .await
            .expect("create account workspace");
        let profile = create_profile(&database, "Account profile")
            .await
            .expect("create account profile");
        (database, workspace.id, profile.id)
    }

    #[test]
    fn two_accounts_require_human_confirmation_and_expired_health_blocks_actions() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, profile_id) = fixture(&temp).await;
            let first = create_social_account(&database, &profile_id, " Instagram ", " @Studio ")
                .await
                .unwrap();
            let second = create_social_account(&database, &profile_id, "facebook", "studio_page")
                .await
                .unwrap();

            assert_eq!(first.platform, "instagram");
            assert_eq!(first.external_id, "@Studio");
            assert_eq!(first.health, SocialAccountHealth::NeedsHuman);
            assert_eq!(first.verified_at, None);
            assert_eq!(first.checked_at, None);
            assert_ne!(first.id, second.id);
            assert_eq!(
                list_social_accounts(&database).await.unwrap().len(),
                2,
                "one profile may contain multiple authorized social accounts"
            );
            assert_eq!(
                assert_action_ready(&database, &profile_id, &first.id).await,
                Err(SocialAccountError::NotActionReady)
            );

            let verified =
                set_social_account_health(&database, &first.id, SocialAccountHealth::Verified)
                    .await
                    .unwrap();
            assert_eq!(verified.health, SocialAccountHealth::Verified);
            assert!(verified.verified_at.is_some());
            assert!(verified.checked_at.is_some());
            assert_action_ready(&database, &profile_id, &first.id)
                .await
                .unwrap();
            let second_verified =
                set_social_account_health(&database, &second.id, SocialAccountHealth::Verified)
                    .await
                    .unwrap();
            assert_eq!(second_verified.health, SocialAccountHealth::Verified);
            assert_action_ready(&database, &profile_id, &second.id)
                .await
                .unwrap();

            let expired =
                set_social_account_health(&database, &first.id, SocialAccountHealth::Expired)
                    .await
                    .unwrap();
            assert_eq!(expired.health, SocialAccountHealth::Expired);
            assert_eq!(expired.verified_at, None);
            assert!(expired.checked_at.is_some());
            assert_eq!(
                assert_action_ready(&database, &profile_id, &first.id).await,
                Err(SocialAccountError::NotActionReady)
            );
            let health_checks: Vec<(i64, String, String)> = sqlx::query_as(
                "SELECT id, health, source FROM social_account_health_checks \
                 WHERE account_id = ?1 ORDER BY id",
            )
            .bind(&first.id)
            .fetch_all(database.pool())
            .await
            .unwrap();
            assert_eq!(health_checks.len(), 2);
            assert_eq!(health_checks[0].1, "verified");
            assert_eq!(health_checks[1].1, "expired");
            assert!(
                health_checks
                    .iter()
                    .all(|check| check.2 == "user_confirmation")
            );

            let incident: (String, String, i64) = sqlx::query_as(
                "SELECT status, opened_at, opening_check_sequence FROM profile_incidents \
                 WHERE social_account_id = ?1 AND kind = 'login_failure'",
            )
            .bind(&first.id)
            .fetch_one(database.pool())
            .await
            .unwrap();
            assert_eq!(incident.0, "open");
            assert_eq!(incident.1, expired.checked_at.unwrap());
            assert_eq!(incident.2, health_checks[1].0);
            assert_eq!(second.health, SocialAccountHealth::NeedsHuman);
        });
    }

    #[test]
    fn account_identifiers_are_unique_per_profile_case_insensitively() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, profile_id) = fixture(&temp).await;
            create_social_account(&database, &profile_id, "linkedin", "@Example")
                .await
                .unwrap();

            assert_eq!(
                create_social_account(&database, &profile_id, "LINKEDIN", "@example").await,
                Err(SocialAccountError::Duplicate)
            );
        });
    }

    #[test]
    fn account_commands_cannot_read_or_mutate_a_different_workspace() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, first_workspace_id, first_profile_id) = fixture(&temp).await;
            let first_account =
                create_social_account(&database, &first_profile_id, "facebook", "first")
                    .await
                    .unwrap();
            let other_workspace =
                create_workspace(&database, "Other account workspace", "UTC", "en")
                    .await
                    .expect("create other workspace");
            select_workspace(&database, &other_workspace.id)
                .await
                .expect("select other workspace");
            let other_profile = create_profile(&database, "Other profile")
                .await
                .expect("create profile in other workspace");

            assert!(list_social_accounts(&database).await.unwrap().is_empty());
            assert_eq!(
                create_social_account(&database, &first_profile_id, "facebook", "hidden").await,
                Err(SocialAccountError::ProfileNotFound)
            );
            assert_eq!(
                set_social_account_health(
                    &database,
                    &first_account.id,
                    SocialAccountHealth::Expired
                )
                .await,
                Err(SocialAccountError::AccountNotFound)
            );

            let visible = create_social_account(&database, &other_profile.id, "facebook", "second")
                .await
                .unwrap();
            assert_eq!(visible.profile_id, other_profile.id);
            select_workspace(&database, &first_workspace_id)
                .await
                .expect("restore first workspace");
            assert_eq!(
                list_social_accounts(&database).await.unwrap()[0].id,
                first_account.id
            );
        });
    }

    #[test]
    fn archived_profiles_cannot_confirm_account_health() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, profile_id) = fixture(&temp).await;
            let account = create_social_account(&database, &profile_id, "instagram", "@studio")
                .await
                .unwrap();
            archive_profile(&database, &profile_id)
                .await
                .expect("archive profile");

            assert_eq!(
                set_social_account_health(&database, &account.id, SocialAccountHealth::Verified)
                    .await,
                Err(SocialAccountError::ProfileArchived)
            );
            assert_eq!(
                assert_action_ready(&database, &profile_id, &account.id).await,
                Err(SocialAccountError::NotActionReady)
            );
        });
    }

    #[test]
    fn invalid_platform_and_account_references_are_rejected_before_storage() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, profile_id) = fixture(&temp).await;

            assert_eq!(
                create_social_account(&database, &profile_id, "", "account").await,
                Err(SocialAccountError::InvalidPlatform)
            );
            assert_eq!(
                create_social_account(&database, &profile_id, "bad platform", "account").await,
                Err(SocialAccountError::InvalidPlatform)
            );
            assert_eq!(
                create_social_account(&database, &profile_id, "x", "bad\naccount").await,
                Err(SocialAccountError::InvalidExternalId)
            );
            assert_eq!(
                create_social_account(&database, "not-a-uuid", "facebook", "account").await,
                Err(SocialAccountError::InvalidProfileReference)
            );
        });
    }

    #[test]
    fn remove_deletes_only_the_selected_workspace_account() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let (database, _, profile_id) = fixture(&temp).await;
            let account = create_social_account(&database, &profile_id, "facebook", "studio")
                .await
                .unwrap();
            remove_social_account(&database, &account.id).await.unwrap();
            assert!(list_social_accounts(&database).await.unwrap().is_empty());
            assert_eq!(
                assert_action_ready(&database, &profile_id, &account.id).await,
                Err(SocialAccountError::AccountNotFound)
            );
        });
    }
}
