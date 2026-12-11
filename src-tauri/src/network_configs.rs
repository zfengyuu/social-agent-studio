use crate::{
    database::Database,
    secrets::{SecretError, SecretVault},
};
use serde::Serialize;
use sqlx::{FromRow, Sqlite, Transaction};
use std::{error::Error, fmt, future::Future, net::IpAddr};
use uuid::Uuid;
use zeroize::Zeroizing;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum NetworkProtocol {
    Http,
    Https,
    Socks5,
}

impl NetworkProtocol {
    pub(crate) fn parse(value: &str) -> Result<Self, NetworkConfigError> {
        match value.trim().to_ascii_lowercase().as_str() {
            "http" => Ok(Self::Http),
            "https" => Ok(Self::Https),
            "socks5" => Ok(Self::Socks5),
            _ => Err(NetworkConfigError::InvalidProtocol),
        }
    }

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Http => "http",
            Self::Https => "https",
            Self::Socks5 => "socks5",
        }
    }
}

pub(crate) struct NetworkCredentials {
    pub username: Zeroizing<String>,
    pub password: Zeroizing<String>,
}

pub(crate) struct ValidatedNetworkConfig {
    pub name: String,
    pub protocol: NetworkProtocol,
    pub host: String,
    pub port: u16,
    pub location: Option<String>,
    pub credentials: Option<NetworkCredentials>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum NetworkConfigError {
    InvalidName,
    InvalidProtocol,
    InvalidHost,
    InvalidPort,
    InvalidLocation,
    CredentialsRequireHttps,
    IncompleteCredentials,
    InvalidCredentials,
    NoWorkspaceSelected,
    WorkspaceChanged,
    NotFound,
    ConfigurationChanged,
    DuplicateName,
    ProfileActive,
    ProfileArchived,
    SecretUnavailable,
    Database,
}

impl fmt::Display for NetworkConfigError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidName => "Proxy name must be between 1 and 80 characters.",
            Self::InvalidProtocol => "Choose HTTP, HTTPS, or SOCKS5.",
            Self::InvalidHost => {
                "Enter a valid proxy host without a scheme, credentials, path, or port."
            }
            Self::InvalidPort => "Proxy port must be between 1 and 65,535.",
            Self::InvalidLocation => "Proxy location must be 120 characters or fewer.",
            Self::CredentialsRequireHttps => "Proxy credentials require an HTTPS proxy connection.",
            Self::IncompleteCredentials => {
                "Enter both proxy username and password, or leave both empty."
            }
            Self::InvalidCredentials => {
                "Proxy credentials contain invalid characters or exceed the supported length."
            }
            Self::NoWorkspaceSelected => "Select a workspace before managing network settings.",
            Self::WorkspaceChanged => {
                "The selected workspace changed. Retry the network settings action."
            }
            Self::NotFound => {
                "The requested network configuration or profile is no longer available."
            }
            Self::ConfigurationChanged => {
                "The proxy configuration changed while the connection test was running. Run the test again."
            }
            Self::DuplicateName => {
                "A network configuration with this name already exists in the workspace."
            }
            Self::ProfileActive => {
                "Close the assigned browser profile before changing its network configuration."
            }
            Self::ProfileArchived => {
                "Archived profiles cannot be assigned a network configuration."
            }
            Self::SecretUnavailable => {
                "Proxy credentials could not be stored securely in macOS Keychain."
            }
            Self::Database => "Network settings are unavailable.",
        })
    }
}

impl Error for NetworkConfigError {}

impl From<sqlx::Error> for NetworkConfigError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

impl From<SecretError> for NetworkConfigError {
    fn from(_error: SecretError) -> Self {
        Self::SecretUnavailable
    }
}

#[derive(Debug, Clone, FromRow, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NetworkConfigSummary {
    pub id: String,
    pub name: String,
    pub protocol: String,
    pub host: String,
    pub port: i64,
    pub location: Option<String>,
    pub credentials_saved: bool,
    pub last_test_at: Option<String>,
    pub last_test_state: Option<String>,
    pub last_test_latency_ms: Option<i64>,
    pub assigned_profile_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NetworkConfigList {
    pub configs: Vec<NetworkConfigSummary>,
    pub credential_cleanup_pending: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NetworkConfigUpdateResult {
    pub config: NetworkConfigSummary,
    pub credential_cleanup_pending: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NetworkConfigDeleteResult {
    pub credential_cleanup_pending: bool,
}

#[derive(Debug, Clone, FromRow, PartialEq, Eq)]
pub(crate) struct AssignedNetworkProxy {
    pub id: String,
    pub protocol: String,
    pub host: String,
    pub port: i64,
    pub secret_ref: Option<String>,
    pub revision: i64,
}

pub(crate) async fn list_network_configs(
    database: &Database,
    vault: &SecretVault,
    expected_workspace_id: &str,
) -> Result<NetworkConfigList, NetworkConfigError> {
    let credential_cleanup_pending = reconcile_pending_secret_cleanup(database, vault).await;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction, Some(expected_workspace_id)).await?;
    let rows = sqlx::query_as::<_, ConfigRow>(
        "SELECT id, name, protocol, host, port, location, secret_ref, last_test_at, \
                last_test_state, last_test_latency_ms, revision \
         FROM network_configs WHERE workspace_id = ?1 \
         ORDER BY name COLLATE NOCASE, id",
    )
    .bind(&workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    let mut configs = Vec::with_capacity(rows.len());
    for row in rows {
        configs.push(summary_from_row(&mut transaction, &workspace_id, row).await?);
    }
    transaction.commit().await?;
    Ok(NetworkConfigList {
        configs,
        credential_cleanup_pending,
    })
}

pub(crate) async fn create_network_config(
    database: &Database,
    vault: &SecretVault,
    expected_workspace_id: &str,
    config: ValidatedNetworkConfig,
) -> Result<NetworkConfigSummary, NetworkConfigError> {
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction, Some(expected_workspace_id)).await?;
    let id = Uuid::new_v4().to_string();
    let secret_ref = if let Some(credentials) = config.credentials {
        let reference = Uuid::new_v4().to_string();
        if let Err(error) = vault
            .store_opaque_secret(&reference, encode_credentials(credentials))
            .await
        {
            rollback_and_reconcile_created_secret(transaction, database, vault, Some(&reference))
                .await;
            return Err(error.into());
        }
        Some(reference)
    } else {
        None
    };
    let result = sqlx::query(
        "INSERT INTO network_configs \
         (id, workspace_id, name, protocol, host, port, location, secret_ref, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, \
             strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
    )
    .bind(&id)
    .bind(&workspace_id)
    .bind(config.name)
    .bind(config.protocol.as_str())
    .bind(config.host)
    .bind(config.port)
    .bind(config.location)
    .bind(&secret_ref)
    .execute(&mut *transaction)
    .await;
    if let Err(error) = result {
        rollback_and_reconcile_created_secret(transaction, database, vault, secret_ref.as_deref())
            .await;
        return Err(map_insert_error(error));
    }
    let row = match config_row(&mut transaction, &workspace_id, &id).await {
        Ok(row) => row,
        Err(error) => {
            rollback_and_reconcile_created_secret(
                transaction,
                database,
                vault,
                secret_ref.as_deref(),
            )
            .await;
            return Err(error);
        }
    };
    let summary = match summary_from_row(&mut transaction, &workspace_id, row).await {
        Ok(summary) => summary,
        Err(error) => {
            rollback_and_reconcile_created_secret(
                transaction,
                database,
                vault,
                secret_ref.as_deref(),
            )
            .await;
            return Err(error);
        }
    };
    if let Err(error) = transaction.commit().await {
        let visibility = network_config_commit_is_visible(
            database,
            &workspace_id,
            &id,
            1,
            secret_ref.as_deref(),
        )
        .await;
        match reconcile_ambiguous_secret_commit(database, vault, visibility, secret_ref.as_deref())
            .await
        {
            Ok(true) => return Ok(summary),
            Ok(false) => {}
            Err(error) => return Err(error),
        }
        return Err(map_insert_error(error));
    }
    Ok(summary)
}

pub(crate) async fn update_network_config(
    database: &Database,
    vault: &SecretVault,
    expected_workspace_id: &str,
    id: &str,
    config: ValidatedNetworkConfig,
    clear_credentials: bool,
) -> Result<NetworkConfigUpdateResult, NetworkConfigError> {
    let id = validate_reference(id)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction, Some(expected_workspace_id)).await?;
    let existing = config_row(&mut transaction, &workspace_id, &id)
        .await
        .map_err(|_| NetworkConfigError::NotFound)?;
    ensure_config_not_in_use(&mut transaction, &workspace_id, &id).await?;
    let expected_revision = existing
        .revision
        .checked_add(1)
        .ok_or(NetworkConfigError::Database)?;

    let mut next_reference = existing.secret_ref.clone();
    let credentials_allowed = config.protocol == NetworkProtocol::Https;
    let created_reference = if let Some(credentials) = config.credentials {
        let reference = Uuid::new_v4().to_string();
        if let Err(error) = vault
            .store_opaque_secret(&reference, encode_credentials(credentials))
            .await
        {
            rollback_and_reconcile_created_secret(transaction, database, vault, Some(&reference))
                .await;
            return Err(error.into());
        }
        next_reference = Some(reference.clone());
        Some(reference)
    } else if clear_credentials || !credentials_allowed {
        next_reference = None;
        None
    } else {
        existing.secret_ref.clone()
    };

    if let Some(old_reference) = existing.secret_ref.as_deref()
        && Some(old_reference) != next_reference.as_deref()
    {
        let queue_result = sqlx::query(
            "INSERT INTO network_secret_cleanup_queue (secret_ref, queued_at) \
             VALUES (?1, strftime('%Y-%m-%dT%H:%M:%fZ','now')) \
             ON CONFLICT(secret_ref) DO NOTHING",
        )
        .bind(old_reference)
        .execute(&mut *transaction)
        .await;
        if let Err(error) = queue_result {
            rollback_and_reconcile_created_secret(
                transaction,
                database,
                vault,
                created_reference.as_deref(),
            )
            .await;
            return Err(error.into());
        }
    }

    let result = sqlx::query(
        "UPDATE network_configs SET name = ?1, protocol = ?2, host = ?3, port = ?4, \
             location = ?5, secret_ref = ?6, last_test_at = NULL, last_test_state = NULL, \
             last_test_latency_ms = NULL, revision = revision + 1, \
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') \
         WHERE id = ?7 AND workspace_id = ?8 AND revision = ?9",
    )
    .bind(config.name)
    .bind(config.protocol.as_str())
    .bind(config.host)
    .bind(config.port)
    .bind(config.location)
    .bind(&next_reference)
    .bind(&id)
    .bind(&workspace_id)
    .bind(existing.revision)
    .execute(&mut *transaction)
    .await;
    match result {
        Err(error) => {
            rollback_and_reconcile_created_secret(
                transaction,
                database,
                vault,
                created_reference.as_deref(),
            )
            .await;
            return Err(map_insert_error(error));
        }
        Ok(result) if result.rows_affected() != 1 => {
            rollback_and_reconcile_created_secret(
                transaction,
                database,
                vault,
                created_reference.as_deref(),
            )
            .await;
            return Err(NetworkConfigError::ConfigurationChanged);
        }
        Ok(_) => {}
    }
    let row = match config_row(&mut transaction, &workspace_id, &id).await {
        Ok(row) => row,
        Err(error) => {
            rollback_and_reconcile_created_secret(
                transaction,
                database,
                vault,
                created_reference.as_deref(),
            )
            .await;
            return Err(error);
        }
    };
    let summary = match summary_from_row(&mut transaction, &workspace_id, row).await {
        Ok(summary) => summary,
        Err(error) => {
            rollback_and_reconcile_created_secret(
                transaction,
                database,
                vault,
                created_reference.as_deref(),
            )
            .await;
            return Err(error);
        }
    };
    if let Err(error) = transaction.commit().await {
        let visibility = network_config_commit_is_visible(
            database,
            &workspace_id,
            &id,
            expected_revision,
            next_reference.as_deref(),
        )
        .await;
        match reconcile_ambiguous_secret_commit(
            database,
            vault,
            visibility,
            created_reference.as_deref(),
        )
        .await
        {
            Ok(true) => {}
            Ok(false) => return Err(map_insert_error(error)),
            Err(error) => return Err(error),
        }
    }
    let credential_cleanup_pending = reconcile_pending_secret_cleanup(database, vault).await;
    Ok(NetworkConfigUpdateResult {
        config: summary,
        credential_cleanup_pending,
    })
}

pub(crate) async fn delete_network_config(
    database: &Database,
    vault: &SecretVault,
    expected_workspace_id: &str,
    id: &str,
) -> Result<NetworkConfigDeleteResult, NetworkConfigError> {
    let id = validate_reference(id)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction, Some(expected_workspace_id)).await?;
    let row = config_row(&mut transaction, &workspace_id, &id)
        .await
        .map_err(|_| NetworkConfigError::NotFound)?;
    ensure_config_not_in_use(&mut transaction, &workspace_id, &id).await?;
    if let Some(reference) = row.secret_ref.as_deref() {
        sqlx::query(
            "INSERT INTO network_secret_cleanup_queue (secret_ref, queued_at) \
             VALUES (?1, strftime('%Y-%m-%dT%H:%M:%fZ','now')) \
             ON CONFLICT(secret_ref) DO NOTHING",
        )
        .bind(reference)
        .execute(&mut *transaction)
        .await?;
    }
    sqlx::query("DELETE FROM network_configs WHERE id = ?1 AND workspace_id = ?2")
        .bind(&id)
        .bind(&workspace_id)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    let credential_cleanup_pending = reconcile_pending_secret_cleanup(database, vault).await;
    Ok(NetworkConfigDeleteResult {
        credential_cleanup_pending,
    })
}

async fn enqueue_secret_cleanup(
    database: &Database,
    secret_ref: &str,
) -> Result<(), NetworkConfigError> {
    sqlx::query(
        "INSERT INTO network_secret_cleanup_queue (secret_ref, queued_at) \
         VALUES (?1, strftime('%Y-%m-%dT%H:%M:%fZ','now')) \
         ON CONFLICT(secret_ref) DO NOTHING",
    )
    .bind(secret_ref)
    .execute(database.pool())
    .await?;
    Ok(())
}

async fn network_config_commit_is_visible(
    database: &Database,
    workspace_id: &str,
    id: &str,
    expected_revision: i64,
    expected_secret_ref: Option<&str>,
) -> Result<bool, NetworkConfigError> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM network_configs \
         WHERE workspace_id = ?1 AND id = ?2 AND revision = ?3 \
           AND secret_ref IS ?4)",
    )
    .bind(workspace_id)
    .bind(id)
    .bind(expected_revision)
    .bind(expected_secret_ref)
    .fetch_one(database.pool())
    .await?)
}

async fn reconcile_ambiguous_secret_commit(
    database: &Database,
    vault: &SecretVault,
    visibility: Result<bool, NetworkConfigError>,
    new_reference: Option<&str>,
) -> Result<bool, NetworkConfigError> {
    match visibility {
        Ok(true) => Ok(true),
        Ok(false) => {
            if let Some(reference) = new_reference {
                retain_ambiguous_secret(database, vault, reference).await;
            }
            Ok(false)
        }
        Err(_) => {
            if let Some(reference) = new_reference {
                retain_ambiguous_secret(database, vault, reference).await;
            }
            Err(NetworkConfigError::Database)
        }
    }
}

async fn retain_ambiguous_secret(database: &Database, vault: &SecretVault, reference: &str) {
    // A commit error plus an unavailable visibility query does not prove rollback.
    // Keep a durable intent and let the reconciler inspect all current references before delete.
    if enqueue_secret_cleanup(database, reference).await.is_ok() {
        let _ = reconcile_pending_secret_cleanup(database, vault).await;
    }
}

async fn rollback_and_reconcile_created_secret(
    transaction: Transaction<'_, Sqlite>,
    database: &Database,
    vault: &SecretVault,
    secret_ref: Option<&str>,
) {
    let _ = transaction.rollback().await;
    if let Some(secret_ref) = secret_ref {
        if enqueue_secret_cleanup(database, secret_ref).await.is_ok() {
            let _ = reconcile_pending_secret_cleanup(database, vault).await;
        } else {
            // If SQLite cannot retain the reference, still try to remove the new item now.
            let _ = vault.delete_opaque_secret(secret_ref).await;
        }
    }
}

/// Best-effort cleanup never changes the outcome of an already committed config mutation.
/// References remain queued until Keychain confirms deletion (or confirms they are missing).
async fn reconcile_pending_secret_cleanup(database: &Database, vault: &SecretVault) -> bool {
    reconcile_pending_secret_cleanup_with_hook(database, vault, || async {}).await
}

async fn reconcile_pending_secret_cleanup_with_hook<F, Fut>(
    database: &Database,
    vault: &SecretVault,
    mut after_reference_check: F,
) -> bool
where
    F: FnMut() -> Fut,
    Fut: Future<Output = ()>,
{
    let references = match sqlx::query_scalar::<_, String>(
        "SELECT secret_ref FROM network_secret_cleanup_queue ORDER BY queued_at, secret_ref",
    )
    .fetch_all(database.pool())
    .await
    {
        Ok(references) => references,
        Err(_) => return true,
    };

    for reference in references {
        let mut transaction = match database.pool().begin().await {
            Ok(transaction) => transaction,
            Err(_) => return true,
        };
        // Take SQLite's writer lock before checking the config reference. This serializes
        // queue removal with concurrent config mutations across app instances.
        let lock = match sqlx::query(
            "UPDATE network_secret_cleanup_queue SET queued_at = queued_at WHERE secret_ref = ?1",
        )
        .bind(&reference)
        .execute(&mut *transaction)
        .await
        {
            Ok(lock) => lock,
            Err(_) => {
                let _ = transaction.rollback().await;
                return true;
            }
        };
        if lock.rows_affected() == 0 {
            let _ = transaction.rollback().await;
            continue;
        }
        let referenced = match sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM network_configs WHERE secret_ref = ?1)",
        )
        .bind(&reference)
        .fetch_one(&mut *transaction)
        .await
        {
            Ok(referenced) => referenced,
            Err(_) => {
                let _ = transaction.rollback().await;
                return true;
            }
        };
        after_reference_check().await;
        if referenced {
            if sqlx::query("DELETE FROM network_secret_cleanup_queue WHERE secret_ref = ?1")
                .bind(&reference)
                .execute(&mut *transaction)
                .await
                .is_err()
            {
                let _ = transaction.rollback().await;
                return true;
            }
        } else if vault.delete_opaque_secret(&reference).await.is_ok()
            && sqlx::query("DELETE FROM network_secret_cleanup_queue WHERE secret_ref = ?1")
                .bind(&reference)
                .execute(&mut *transaction)
                .await
                .is_err()
        {
            let _ = transaction.rollback().await;
            return true;
        }
        if transaction.commit().await.is_err() {
            return true;
        }
    }

    sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM network_secret_cleanup_queue)")
        .fetch_one(database.pool())
        .await
        .unwrap_or(true)
}

pub(crate) async fn set_profile_network_config(
    database: &Database,
    expected_workspace_id: &str,
    profile_id: &str,
    network_config_id: Option<&str>,
) -> Result<Option<String>, NetworkConfigError> {
    let profile_id = validate_reference(profile_id)?;
    let network_config_id = network_config_id.map(validate_reference).transpose()?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction, Some(expected_workspace_id)).await?;
    let profile = sqlx::query_as::<_, (String, String)>(
        "SELECT id, status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(NetworkConfigError::NotFound)?;
    if profile.1 == "archived" {
        return Err(NetworkConfigError::ProfileArchived);
    }
    ensure_profile_inactive(&mut transaction, &workspace_id, &profile_id).await?;
    if let Some(config_id) = &network_config_id {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM network_configs WHERE id = ?1 AND workspace_id = ?2)",
        )
        .bind(config_id)
        .bind(&workspace_id)
        .fetch_one(&mut *transaction)
        .await?;
        if !exists {
            return Err(NetworkConfigError::NotFound);
        }
        sqlx::query(
            "INSERT INTO profile_network_assignments \
             (profile_id, workspace_id, network_config_id, assigned_at) \
             VALUES (?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ','now')) \
             ON CONFLICT(profile_id) DO UPDATE SET workspace_id = excluded.workspace_id, \
                 network_config_id = excluded.network_config_id, assigned_at = excluded.assigned_at",
        )
        .bind(&profile_id)
        .bind(&workspace_id)
        .bind(config_id)
        .execute(&mut *transaction)
        .await?;
    } else {
        sqlx::query(
            "DELETE FROM profile_network_assignments WHERE profile_id = ?1 AND workspace_id = ?2",
        )
        .bind(&profile_id)
        .bind(&workspace_id)
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await?;
    Ok(network_config_id)
}

pub(crate) async fn get_profile_network_proxy(
    database: &Database,
    expected_workspace_id: &str,
    profile_id: &str,
) -> Result<Option<AssignedNetworkProxy>, NetworkConfigError> {
    let profile_id = validate_reference(profile_id)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction, Some(expected_workspace_id)).await?;
    let proxy = sqlx::query_as::<_, AssignedNetworkProxy>(
        "SELECT network_configs.id, network_configs.protocol, network_configs.host, \
                network_configs.port, network_configs.secret_ref, network_configs.revision \
         FROM profile_network_assignments \
         JOIN network_configs ON network_configs.id = profile_network_assignments.network_config_id \
         WHERE profile_network_assignments.profile_id = ?1 \
           AND profile_network_assignments.workspace_id = ?2",
    )
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(proxy)
}

pub(crate) async fn persist_network_test(
    database: &Database,
    expected_workspace_id: &str,
    id: &str,
    expected_revision: i64,
    connected: bool,
    latency_ms: Option<u64>,
) -> Result<(), NetworkConfigError> {
    let id = validate_reference(id)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction, Some(expected_workspace_id)).await?;
    let result = sqlx::query(
        "UPDATE network_configs SET last_test_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), \
             last_test_state = ?1, last_test_latency_ms = ?2 \
         WHERE id = ?3 AND workspace_id = ?4 AND revision = ?5",
    )
    .bind(if connected { "connected" } else { "failed" })
    .bind(latency_ms.map(|value| value.min(i64::MAX as u64) as i64))
    .bind(id)
    .bind(workspace_id)
    .bind(expected_revision)
    .execute(&mut *transaction)
    .await?;
    if result.rows_affected() == 0 {
        return Err(NetworkConfigError::ConfigurationChanged);
    }
    transaction.commit().await?;
    Ok(())
}

pub(crate) async fn get_network_proxy_by_id(
    database: &Database,
    expected_workspace_id: &str,
    config_id: &str,
) -> Result<AssignedNetworkProxy, NetworkConfigError> {
    let config_id = validate_reference(config_id)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction, Some(expected_workspace_id)).await?;
    let row = sqlx::query_as::<_, AssignedNetworkProxy>(
        "SELECT id, protocol, host, port, secret_ref, revision FROM network_configs \
         WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(config_id)
    .bind(workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(NetworkConfigError::NotFound)?;
    transaction.commit().await?;
    Ok(row)
}

#[derive(Debug, FromRow)]
struct ConfigRow {
    id: String,
    name: String,
    protocol: String,
    host: String,
    port: i64,
    location: Option<String>,
    secret_ref: Option<String>,
    last_test_at: Option<String>,
    last_test_state: Option<String>,
    last_test_latency_ms: Option<i64>,
    revision: i64,
}

async fn selected_workspace_id(
    transaction: &mut Transaction<'_, Sqlite>,
    expected_workspace_id: Option<&str>,
) -> Result<String, NetworkConfigError> {
    let selected = sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(NetworkConfigError::NoWorkspaceSelected)?;
    if expected_workspace_id.is_some_and(|expected| expected != selected) {
        return Err(NetworkConfigError::WorkspaceChanged);
    }
    Ok(selected)
}

async fn config_row(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    id: &str,
) -> Result<ConfigRow, NetworkConfigError> {
    sqlx::query_as::<_, ConfigRow>(
        "SELECT id, name, protocol, host, port, location, secret_ref, last_test_at, \
                last_test_state, last_test_latency_ms, revision \
         FROM network_configs WHERE workspace_id = ?1 AND id = ?2",
    )
    .bind(workspace_id)
    .bind(id)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(NetworkConfigError::NotFound)
}

async fn summary_from_row(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    row: ConfigRow,
) -> Result<NetworkConfigSummary, NetworkConfigError> {
    let assigned_profile_ids = sqlx::query_scalar::<_, String>(
        "SELECT profile_id FROM profile_network_assignments \
         WHERE workspace_id = ?1 AND network_config_id = ?2 ORDER BY profile_id",
    )
    .bind(workspace_id)
    .bind(&row.id)
    .fetch_all(&mut **transaction)
    .await?;
    Ok(NetworkConfigSummary {
        id: row.id,
        name: row.name,
        protocol: row.protocol,
        host: row.host,
        port: row.port,
        location: row.location,
        credentials_saved: row.secret_ref.is_some(),
        last_test_at: row.last_test_at,
        last_test_state: row.last_test_state,
        last_test_latency_ms: row.last_test_latency_ms,
        assigned_profile_ids,
    })
}

fn encode_credentials(credentials: NetworkCredentials) -> Zeroizing<Vec<u8>> {
    let mut secret = Zeroizing::new(Vec::with_capacity(
        credentials.username.len() + credentials.password.len() + 1,
    ));
    secret.extend_from_slice(credentials.username.as_bytes());
    secret.push(0);
    secret.extend_from_slice(credentials.password.as_bytes());
    secret
}

fn validate_reference(value: &str) -> Result<String, NetworkConfigError> {
    let id = Uuid::parse_str(value).map_err(|_| NetworkConfigError::NotFound)?;
    let canonical = id.hyphenated().to_string();
    if canonical != value {
        return Err(NetworkConfigError::NotFound);
    }
    Ok(canonical)
}

async fn ensure_profile_inactive(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    profile_id: &str,
) -> Result<(), NetworkConfigError> {
    let active: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM profile_leases \
         JOIN profiles ON profiles.id = profile_leases.profile_id \
         WHERE profiles.workspace_id = ?1 AND profiles.id = ?2 \
           AND profile_leases.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
    )
    .bind(workspace_id)
    .bind(profile_id)
    .fetch_one(&mut **transaction)
    .await?;
    if active {
        Err(NetworkConfigError::ProfileActive)
    } else {
        Ok(())
    }
}

async fn ensure_config_not_in_use(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    config_id: &str,
) -> Result<(), NetworkConfigError> {
    let active: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM profile_network_assignments \
         JOIN profile_leases ON profile_leases.profile_id = profile_network_assignments.profile_id \
         WHERE profile_network_assignments.workspace_id = ?1 \
           AND profile_network_assignments.network_config_id = ?2 \
           AND profile_leases.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
    )
    .bind(workspace_id)
    .bind(config_id)
    .fetch_one(&mut **transaction)
    .await?;
    if active {
        Err(NetworkConfigError::ProfileActive)
    } else {
        Ok(())
    }
}

fn map_insert_error(error: sqlx::Error) -> NetworkConfigError {
    if matches!(&error, sqlx::Error::Database(database_error) if database_error.is_unique_violation())
    {
        NetworkConfigError::DuplicateName
    } else {
        NetworkConfigError::Database
    }
}

pub(crate) fn validate_network_config(
    name: &str,
    protocol: &str,
    host: &str,
    port: u32,
    location: Option<&str>,
    username: Option<&str>,
    password: Option<&str>,
) -> Result<ValidatedNetworkConfig, NetworkConfigError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
        return Err(NetworkConfigError::InvalidName);
    }
    let protocol = NetworkProtocol::parse(protocol)?;
    if !(1..=u16::MAX as u32).contains(&port) {
        return Err(NetworkConfigError::InvalidPort);
    }

    let host = host.trim();
    if host.is_empty() {
        return Err(NetworkConfigError::InvalidHost);
    }
    let host = match host.parse::<IpAddr>() {
        Ok(address) => address.to_string(),
        Err(_) => {
            let parsed_host = url::Url::parse(&format!("http://{host}"))
                .map_err(|_| NetworkConfigError::InvalidHost)?;
            if parsed_host.host_str().is_none()
                || !parsed_host.username().is_empty()
                || parsed_host.password().is_some()
                || parsed_host.port().is_some()
                || parsed_host.path() != "/"
                || parsed_host.query().is_some()
                || parsed_host.fragment().is_some()
            {
                return Err(NetworkConfigError::InvalidHost);
            }
            parsed_host
                .host_str()
                .ok_or(NetworkConfigError::InvalidHost)?
                .to_owned()
        }
    };

    let location = location
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    if location
        .as_ref()
        .is_some_and(|value| value.chars().count() > 120 || value.chars().any(char::is_control))
    {
        return Err(NetworkConfigError::InvalidLocation);
    }

    let credentials = match (username, password) {
        (None, None) | (Some(""), Some("")) => None,
        (Some(username), Some(password)) => {
            if protocol != NetworkProtocol::Https {
                return Err(NetworkConfigError::CredentialsRequireHttps);
            }
            if username.is_empty()
                || password.is_empty()
                || username.contains(':')
                || username.len() > 4096
                || password.len() > 4096
                || username.chars().any(char::is_control)
                || password.chars().any(char::is_control)
            {
                return Err(NetworkConfigError::InvalidCredentials);
            }
            Some(NetworkCredentials {
                username: Zeroizing::new(username.to_owned()),
                password: Zeroizing::new(password.to_owned()),
            })
        }
        _ => return Err(NetworkConfigError::IncompleteCredentials),
    };

    Ok(ValidatedNetworkConfig {
        name: name.to_owned(),
        protocol,
        host,
        port: port as u16,
        location,
        credentials,
    })
}

#[cfg(test)]
mod tests {
    use super::{
        NetworkConfigError, NetworkProtocol, create_network_config, delete_network_config,
        enqueue_secret_cleanup, get_network_proxy_by_id, get_profile_network_proxy,
        list_network_configs, persist_network_test, reconcile_ambiguous_secret_commit,
        reconcile_pending_secret_cleanup, reconcile_pending_secret_cleanup_with_hook,
        set_profile_network_config, update_network_config, validate_network_config,
    };
    use crate::{
        database::Database,
        profile_leases::ProfileLeaseManager,
        profiles::create_profile,
        secrets::{CredentialBackend, CredentialError, SecretVault},
        workspace::create_workspace,
    };
    use std::{
        collections::HashMap,
        fs,
        path::PathBuf,
        sync::{
            Arc, Mutex,
            atomic::{AtomicBool, Ordering},
        },
        time::{SystemTime, UNIX_EPOCH},
    };
    use zeroize::Zeroizing;

    #[derive(Clone, Default)]
    struct MemoryKeychain(
        Arc<Mutex<HashMap<String, Vec<u8>>>>,
        Arc<AtomicBool>,
        Arc<AtomicBool>,
        Arc<AtomicBool>,
    );

    impl CredentialBackend for MemoryKeychain {
        fn write(&self, reference: &str, secret: &[u8]) -> Result<(), CredentialError> {
            self.0
                .lock()
                .expect("memory keychain lock")
                .insert(reference.to_owned(), secret.to_vec());
            if self.3.swap(false, Ordering::SeqCst) {
                return Err(CredentialError::Unavailable);
            }
            Ok(())
        }

        fn read(&self, reference: &str) -> Result<Zeroizing<Vec<u8>>, CredentialError> {
            if self.2.load(Ordering::SeqCst) {
                return Err(CredentialError::Unavailable);
            }
            self.0
                .lock()
                .expect("memory keychain lock")
                .get(reference)
                .cloned()
                .map(Zeroizing::new)
                .ok_or(CredentialError::Missing)
        }

        fn delete(&self, reference: &str) -> Result<(), CredentialError> {
            if self.1.load(Ordering::Relaxed) {
                return Err(CredentialError::Unavailable);
            }
            self.0
                .lock()
                .expect("memory keychain lock")
                .remove(reference)
                .map(|_| ())
                .ok_or(CredentialError::Missing)
        }
    }

    struct Fixture {
        _directory: PathBuf,
        database: Database,
        vault: SecretVault,
        keychain: MemoryKeychain,
    }

    impl Fixture {
        async fn new(label: &str) -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("clock is after Unix epoch")
                .as_nanos();
            let directory = std::env::temp_dir().join(format!(
                "social-agent-studio-network-{label}-{}-{nonce}",
                std::process::id()
            ));
            fs::create_dir(&directory).expect("create private test directory");
            let database = Database::open(directory.join("private.sqlite3"))
                .await
                .expect("open network test database");
            let keychain = MemoryKeychain::default();
            let vault = SecretVault::with_backend(Arc::new(keychain.clone()));
            Self {
                _directory: directory,
                database,
                vault,
                keychain,
            }
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self._directory);
        }
    }

    #[test]
    fn trims_names_and_normalizes_dns_hosts() {
        let config = validate_network_config(
            "  Office proxy  ",
            "http",
            "Proxy.Example.COM",
            8080,
            Some("  HQ  "),
            None,
            None,
        )
        .expect("valid unauthenticated HTTP proxy");

        assert_eq!(config.name, "Office proxy");
        assert_eq!(config.protocol, NetworkProtocol::Http);
        assert_eq!(config.host, "proxy.example.com");
        assert_eq!(config.port, 8080);
        assert_eq!(config.location.as_deref(), Some("HQ"));
        assert!(config.credentials.is_none());

        let ipv6 =
            validate_network_config("IPv6 proxy", "http", "2001:db8::1", 8080, None, None, None)
                .expect("valid IPv6 proxy endpoint");
        assert_eq!(ipv6.host, "2001:db8::1");
    }

    #[test]
    fn rejects_invalid_names_ports_and_endpoint_syntax() {
        assert!(matches!(
            validate_network_config("  ", "http", "proxy.example", 8080, None, None, None),
            Err(NetworkConfigError::InvalidName)
        ));
        assert!(matches!(
            validate_network_config(
                "Office\nProxy",
                "http",
                "proxy.example",
                8080,
                None,
                None,
                None
            ),
            Err(NetworkConfigError::InvalidName)
        ));
        for port in [0, 65_536] {
            assert!(matches!(
                validate_network_config("Office", "http", "proxy.example", port, None, None, None),
                Err(NetworkConfigError::InvalidPort)
            ));
        }
        for host in [
            "",
            "https://proxy.example",
            "user:pass@proxy.example",
            "proxy.example/path",
            "bad host",
        ] {
            assert!(matches!(
                validate_network_config("Office", "http", host, 8080, None, None, None),
                Err(NetworkConfigError::InvalidHost)
            ));
        }
    }

    #[test]
    fn accepts_credentials_only_for_https_upstreams() {
        assert!(matches!(
            validate_network_config(
                "Office",
                "http",
                "proxy.example",
                8080,
                None,
                Some("user"),
                Some("password")
            ),
            Err(NetworkConfigError::CredentialsRequireHttps)
        ));
        assert!(matches!(
            validate_network_config(
                "Office",
                "socks5",
                "proxy.example",
                1080,
                None,
                Some("user"),
                Some("password")
            ),
            Err(NetworkConfigError::CredentialsRequireHttps)
        ));
        assert!(matches!(
            validate_network_config(
                "Office",
                "https",
                "proxy.example",
                443,
                None,
                Some("user"),
                None
            ),
            Err(NetworkConfigError::IncompleteCredentials)
        ));

        let config = validate_network_config(
            "Office",
            "https",
            "proxy.example",
            443,
            None,
            Some("user"),
            Some("password"),
        )
        .expect("TLS-protected proxy credentials");
        assert_eq!(config.protocol, NetworkProtocol::Https);
        assert!(config.credentials.is_some());
    }

    #[test]
    fn rejects_header_injection_and_invalid_basic_auth_usernames() {
        for (username, password) in [
            ("user:other", "password"),
            ("user\r\nProxy-Authorization: forged", "password"),
            ("user", "password\nforged"),
            ("", "password"),
            ("user", ""),
        ] {
            assert!(matches!(
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some(username),
                    Some(password)
                ),
                Err(NetworkConfigError::InvalidCredentials)
            ));
        }
    }

    #[test]
    fn proxy_credentials_are_only_in_keychain_and_never_in_network_responses() {
        const CANARY: &str = "proxy-secret-canary-not-in-database-or-ipc";
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("secret-boundary").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            let draft = validate_network_config(
                "Office HTTPS",
                "https",
                "proxy.example",
                443,
                None,
                Some("proxy-user"),
                Some(CANARY),
            )
            .expect("validate HTTPS proxy credentials");
            let created =
                create_network_config(&fixture.database, &fixture.vault, &workspace.id, draft)
                    .await
                    .expect("store proxy config");
            let listed = list_network_configs(&fixture.database, &fixture.vault, &workspace.id)
                .await
                .expect("list network configs");
            let response =
                serde_json::to_string(&(&created, &listed)).expect("serialize network responses");

            assert!(created.credentials_saved);
            assert!(!response.contains(CANARY));
            assert!(!response.contains("proxy-user"));
            assert!(!response.contains("secretRef"));
            let stored: (Option<String>,) =
                sqlx::query_as("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read opaque secret reference");
            let reference = stored.0.expect("HTTPS config has a secret reference");
            assert!(!reference.contains(CANARY));
            assert_eq!(
                fixture
                    .vault
                    .resolve_opaque_secret(&reference)
                    .await
                    .expect("resolve only in trusted Rust")
                    .as_slice(),
                format!("proxy-user\0{CANARY}").as_bytes()
            );
            assert!(
                fixture
                    .keychain
                    .0
                    .lock()
                    .expect("memory keychain lock")
                    .contains_key(&reference)
            );
        });
    }

    #[test]
    fn duplicate_names_are_rejected_and_stale_workspace_requests_do_not_write() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("workspace-boundary").await;
            let workspace_a = create_workspace(&fixture.database, "Workspace A", "UTC", "en")
                .await
                .expect("create workspace A");
            let draft = || {
                validate_network_config("Office", "http", "proxy.example", 8080, None, None, None)
                    .expect("valid proxy configuration")
            };
            create_network_config(&fixture.database, &fixture.vault, &workspace_a.id, draft())
                .await
                .expect("create first proxy");
            assert!(matches!(
                create_network_config(&fixture.database, &fixture.vault, &workspace_a.id, draft())
                    .await,
                Err(NetworkConfigError::DuplicateName)
            ));

            let workspace_b = create_workspace(&fixture.database, "Workspace B", "UTC", "en")
                .await
                .expect("select workspace B");
            assert_eq!(
                create_network_config(&fixture.database, &fixture.vault, &workspace_a.id, draft())
                    .await,
                Err(NetworkConfigError::WorkspaceChanged)
            );
            assert!(
                list_network_configs(&fixture.database, &fixture.vault, &workspace_b.id)
                    .await
                    .expect("list workspace B proxies")
                    .configs
                    .is_empty()
            );
        });
    }

    #[test]
    fn connection_test_result_cannot_overwrite_a_changed_configuration() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("stale-test-result").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            let created = create_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                validate_network_config("Office", "http", "proxy.example", 8080, None, None, None)
                    .expect("validate initial proxy"),
            )
            .await
            .expect("create config");
            let started_test =
                get_network_proxy_by_id(&fixture.database, &workspace.id, &created.id)
                    .await
                    .expect("capture tested config revision");
            update_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                &created.id,
                validate_network_config(
                    "Office",
                    "http",
                    "new-proxy.example",
                    8080,
                    None,
                    None,
                    None,
                )
                .expect("validate edited proxy"),
                false,
            )
            .await
            .expect("edit config while old test is in flight");

            assert_eq!(
                persist_network_test(
                    &fixture.database,
                    &workspace.id,
                    &created.id,
                    started_test.revision,
                    true,
                    Some(12),
                )
                .await,
                Err(NetworkConfigError::ConfigurationChanged)
            );
            let current = list_network_configs(&fixture.database, &fixture.vault, &workspace.id)
                .await
                .expect("read edited config");
            assert_eq!(current.configs[0].host, "new-proxy.example");
            assert_eq!(current.configs[0].last_test_state, None);
        });
    }

    #[test]
    fn credential_rotation_and_protocol_downgrade_reconcile_keychain_state() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("credential-rotation").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            let created = create_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("first-secret-canary"),
                )
                .expect("validate HTTPS proxy"),
            )
            .await
            .expect("create authenticated proxy");
            let (old_reference,): (String,) =
                sqlx::query_as("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read first secret reference");
            let update_result = update_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                &created.id,
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("second-secret-canary"),
                )
                .expect("validate replacement credentials"),
                false,
            )
            .await
            .expect("rotate credentials");
            assert!(!update_result.credential_cleanup_pending);
            let updated = update_result.config;
            let (new_reference,): (String,) =
                sqlx::query_as("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&updated.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read replacement secret reference");
            assert_ne!(old_reference, new_reference);
            assert_eq!(
                fixture.vault.resolve_opaque_secret(&old_reference).await,
                Err(crate::secrets::SecretError::NoSavedKey)
            );
            assert_eq!(
                fixture
                    .vault
                    .resolve_opaque_secret(&new_reference)
                    .await
                    .expect("resolve current credential")
                    .as_slice(),
                b"proxy-user\0second-secret-canary"
            );

            update_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                &updated.id,
                validate_network_config("Office", "http", "proxy.example", 8080, None, None, None)
                    .expect("validate plaintext HTTP proxy"),
                false,
            )
            .await
            .expect("switch to HTTP and clear HTTPS credentials");
            let credentials: (Option<String>,) =
                sqlx::query_as("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&updated.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read HTTP proxy metadata");
            assert!(credentials.0.is_none());
            assert_eq!(
                fixture.vault.resolve_opaque_secret(&new_reference).await,
                Err(crate::secrets::SecretError::NoSavedKey)
            );
        });
    }

    #[test]
    fn credential_cleanup_failures_are_queued_and_retried_for_rotation_downgrade_and_delete() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("credential-cleanup-unavailable").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            let created = create_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("first-secret-canary"),
                )
                .expect("validate initial HTTPS proxy"),
            )
            .await
            .expect("create authenticated proxy");
            let (old_reference,): (String,) =
                sqlx::query_as("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read initial credential reference");
            fixture.keychain.1.store(true, Ordering::Relaxed);

            let update_result = update_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                &created.id,
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("second-secret-canary"),
                )
                .expect("validate replacement credentials"),
                false,
            )
            .await
            .expect("committed rotation remains successful while Keychain cleanup is unavailable");
            let (current_reference,): (String,) =
                sqlx::query_as("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read committed credential reference");

            assert_ne!(old_reference, current_reference);
            assert!(update_result.credential_cleanup_pending);
            assert_eq!(
                fixture
                    .vault
                    .resolve_opaque_secret(&old_reference)
                    .await
                    .expect("old credential remains available for retry")
                    .as_slice(),
                b"proxy-user\0first-secret-canary"
            );

            let downgrade_result = update_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                &created.id,
                validate_network_config("Office", "http", "proxy.example", 8080, None, None, None)
                    .expect("validate HTTP downgrade"),
                false,
            )
            .await
            .expect("committed downgrade remains successful while Keychain cleanup is unavailable");
            assert!(downgrade_result.credential_cleanup_pending);

            let to_delete = create_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                validate_network_config(
                    "Delete me",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("delete-secret-canary"),
                )
                .expect("validate config to delete"),
            )
            .await
            .expect("create config to delete");
            let (delete_reference,): (String,) =
                sqlx::query_as("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&to_delete.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read delete credential reference");
            let delete_result = delete_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                &to_delete.id,
            )
            .await
            .expect("committed delete remains successful while Keychain cleanup is unavailable");
            assert!(delete_result.credential_cleanup_pending);

            let queued: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM network_secret_cleanup_queue WHERE secret_ref IN (?1, ?2, ?3)",
            )
            .bind(&old_reference)
            .bind(&current_reference)
            .bind(&delete_reference)
            .fetch_one(fixture.database.pool())
            .await
            .expect("count durably queued cleanup references");
            assert_eq!(queued, 3);

            fixture.keychain.1.store(false, Ordering::Relaxed);
            let loaded = list_network_configs(&fixture.database, &fixture.vault, &workspace.id)
                .await
                .expect("reload settings and retry cleanup");
            assert!(!loaded.credential_cleanup_pending);
            let queued_count: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM network_secret_cleanup_queue")
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read remaining cleanup queue");
            assert_eq!(queued_count, 0);
            for reference in [&old_reference, &current_reference, &delete_reference] {
                assert_eq!(
                    fixture.vault.resolve_opaque_secret(reference).await,
                    Err(crate::secrets::SecretError::NoSavedKey)
                );
            }
        });
    }

    #[test]
    fn failed_config_insert_keeps_new_keychain_reference_for_retry() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("create-cleanup-unavailable").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            create_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("saved-secret-canary"),
                )
                .expect("validate initial proxy"),
            )
            .await
            .expect("create initial config");
            fixture.keychain.1.store(true, Ordering::Relaxed);

            assert!(matches!(
                create_network_config(
                    &fixture.database,
                    &fixture.vault,
                    &workspace.id,
                    validate_network_config(
                        "Office",
                        "https",
                        "proxy.example",
                        443,
                        None,
                        Some("proxy-user"),
                        Some("orphan-secret-canary"),
                    )
                    .expect("validate duplicate proxy"),
                )
                .await,
                Err(NetworkConfigError::DuplicateName)
            ));

            let (queued_reference,): (String,) =
                sqlx::query_as("SELECT secret_ref FROM network_secret_cleanup_queue LIMIT 1")
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("retain failed cleanup reference");
            assert!(
                fixture
                    .keychain
                    .0
                    .lock()
                    .expect("memory keychain lock")
                    .contains_key(&queued_reference)
            );

            fixture.keychain.1.store(false, Ordering::Relaxed);
            let loaded = list_network_configs(&fixture.database, &fixture.vault, &workspace.id)
                .await
                .expect("retry failed create cleanup on load");
            assert!(!loaded.credential_cleanup_pending);
            assert_eq!(loaded.configs.len(), 1);
            assert_eq!(
                fixture.vault.resolve_opaque_secret(&queued_reference).await,
                Err(crate::secrets::SecretError::NoSavedKey)
            );
        });
    }

    #[test]
    fn cleanup_reconciliation_retains_a_secret_still_referenced_by_a_config() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("cleanup-retains-referenced-secret").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            let created = create_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("still-in-use-secret"),
                )
                .expect("validate proxy"),
            )
            .await
            .expect("create proxy");
            let reference: String =
                sqlx::query_scalar("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read stored keychain reference");
            enqueue_secret_cleanup(&fixture.database, &reference)
                .await
                .expect("simulate a stale cleanup intent");

            let pending = reconcile_pending_secret_cleanup(&fixture.database, &fixture.vault).await;
            let queued: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM network_secret_cleanup_queue WHERE secret_ref = ?1",
            )
            .bind(&reference)
            .fetch_one(fixture.database.pool())
            .await
            .expect("inspect cleanup intent");

            assert!(!pending);
            assert_eq!(queued, 0, "referenced credentials are not cleanup work");
            assert!(
                fixture
                    .vault
                    .resolve_opaque_secret(&reference)
                    .await
                    .is_ok()
            );
        });
    }

    #[test]
    fn failed_commit_visibility_check_queues_and_preserves_a_still_referenced_secret() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("commit-visibility-error").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            let created = create_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("uncertain-commit-secret"),
                )
                .expect("validate proxy"),
            )
            .await
            .expect("create proxy");
            let reference: String =
                sqlx::query_scalar("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read stored keychain reference");

            let reconciled = reconcile_ambiguous_secret_commit(
                &fixture.database,
                &fixture.vault,
                Err(NetworkConfigError::Database),
                Some(&reference),
            )
            .await;

            assert!(matches!(reconciled, Err(NetworkConfigError::Database)));
            assert!(
                fixture
                    .vault
                    .resolve_opaque_secret(&reference)
                    .await
                    .is_ok()
            );
        });
    }

    #[test]
    fn cleanup_queue_removal_serializes_with_concurrent_config_mutation() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("cleanup-serialized-update").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            let created = create_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("concurrent-secret"),
                )
                .expect("validate proxy"),
            )
            .await
            .expect("create proxy");
            let reference: String =
                sqlx::query_scalar("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read stored keychain reference");
            enqueue_secret_cleanup(&fixture.database, &reference)
                .await
                .expect("seed stale cleanup intent");

            let reconcile_database = Database::open(fixture._directory.join("private.sqlite3"))
                .await
                .expect("open cleanup app-instance database");
            let writer_database = Database::open(fixture._directory.join("private.sqlite3"))
                .await
                .expect("open concurrent config app-instance database");
            let (checked_tx, checked_rx) = tokio::sync::oneshot::channel();
            let (resume_tx, resume_rx) = tokio::sync::oneshot::channel();
            let mut checked_tx = Some(checked_tx);
            let mut resume_rx = Some(resume_rx);
            let reconcile_vault = fixture.vault.clone();
            let cleanup = tokio::spawn(async move {
                reconcile_pending_secret_cleanup_with_hook(
                    &reconcile_database,
                    &reconcile_vault,
                    move || {
                        let checked = checked_tx.take();
                        let resume = resume_rx.take();
                        async move {
                            if let Some(checked) = checked {
                                let _ = checked.send(());
                            }
                            if let Some(resume) = resume {
                                let _ = resume.await;
                            }
                        }
                    },
                )
                .await
            });
            checked_rx
                .await
                .expect("cleanup finished its reference check");

            let (started_tx, started_rx) = tokio::sync::oneshot::channel();
            let writer_reference = reference.clone();
            let writer_config_id = created.id.clone();
            let writer_workspace_id = workspace.id.clone();
            let concurrent_write = tokio::spawn(async move {
                let _ = started_tx.send(());
                let mut transaction = writer_database
                    .pool()
                    .begin()
                    .await
                    .expect("begin concurrent config mutation");
                sqlx::query(
                    "INSERT INTO network_secret_cleanup_queue (secret_ref, queued_at) \
                     VALUES (?1, strftime('%Y-%m-%dT%H:%M:%fZ','now')) \
                     ON CONFLICT(secret_ref) DO NOTHING",
                )
                .bind(&writer_reference)
                .execute(&mut *transaction)
                .await
                .expect("queue cleanup inside concurrent mutation");
                sqlx::query(
                    "UPDATE network_configs SET secret_ref = NULL, revision = revision + 1 \
                     WHERE id = ?1 AND workspace_id = ?2",
                )
                .bind(&writer_config_id)
                .bind(&writer_workspace_id)
                .execute(&mut *transaction)
                .await
                .expect("remove credential reference in concurrent mutation");
                transaction
                    .commit()
                    .await
                    .expect("commit concurrent mutation");
            });
            started_rx.await.expect("concurrent mutation started");
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            resume_tx.send(()).expect("release cleanup transaction");

            let cleanup_pending = cleanup.await.expect("cleanup task completes");
            assert!(!cleanup_pending);
            concurrent_write
                .await
                .expect("serialized concurrent config mutation completes");
            let current_reference: Option<String> =
                sqlx::query_scalar("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read current proxy reference");
            assert_eq!(current_reference, None);
            let queued: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM network_secret_cleanup_queue WHERE secret_ref = ?1",
            )
            .bind(&reference)
            .fetch_one(fixture.database.pool())
            .await
            .expect("inspect serialized cleanup intent");
            let still_stored = fixture
                .vault
                .resolve_opaque_secret(&reference)
                .await
                .is_ok();
            assert!(
                !still_stored || queued == 1,
                "an unreferenced Keychain item must be deleted or remain durably queued"
            );

            let _ = reconcile_pending_secret_cleanup(&fixture.database, &fixture.vault).await;
            assert_eq!(
                fixture.vault.resolve_opaque_secret(&reference).await,
                Err(crate::secrets::SecretError::NoSavedKey)
            );
        });
    }

    #[test]
    fn ambiguous_keychain_write_is_queued_for_create_when_read_and_delete_are_unavailable() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("create-ambiguous-keychain-write").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            fixture.keychain.1.store(true, Ordering::SeqCst);
            fixture.keychain.2.store(true, Ordering::SeqCst);
            fixture.keychain.3.store(true, Ordering::SeqCst);

            assert!(
                create_network_config(
                    &fixture.database,
                    &fixture.vault,
                    &workspace.id,
                    validate_network_config(
                        "Office",
                        "https",
                        "proxy.example",
                        443,
                        None,
                        Some("proxy-user"),
                        Some("ambiguous-create-secret"),
                    )
                    .expect("validate proxy"),
                )
                .await
                .is_err()
            );

            let queued_reference: String =
                sqlx::query_scalar("SELECT secret_ref FROM network_secret_cleanup_queue LIMIT 1")
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("queue the reference after ambiguous write");
            assert!(
                fixture
                    .keychain
                    .0
                    .lock()
                    .expect("memory keychain lock")
                    .contains_key(&queued_reference)
            );
            let config_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM network_configs")
                .fetch_one(fixture.database.pool())
                .await
                .expect("count configs after failed create");
            assert_eq!(config_count, 0);

            fixture.keychain.1.store(false, Ordering::SeqCst);
            fixture.keychain.2.store(false, Ordering::SeqCst);
            let loaded = list_network_configs(&fixture.database, &fixture.vault, &workspace.id)
                .await
                .expect("retry cleanup after Keychain recovery");
            assert!(!loaded.credential_cleanup_pending);
            assert!(loaded.configs.is_empty());
            assert_eq!(
                fixture.vault.resolve_opaque_secret(&queued_reference).await,
                Err(crate::secrets::SecretError::NoSavedKey)
            );
        });
    }

    #[test]
    fn ambiguous_keychain_write_is_queued_for_update_when_read_and_delete_are_unavailable() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("update-ambiguous-keychain-write").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            let created = create_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("old-secret"),
                )
                .expect("validate initial config"),
            )
            .await
            .expect("create initial config");
            let old_reference: String =
                sqlx::query_scalar("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read initial credential reference");
            fixture.keychain.1.store(true, Ordering::SeqCst);
            fixture.keychain.2.store(true, Ordering::SeqCst);
            fixture.keychain.3.store(true, Ordering::SeqCst);

            assert!(
                update_network_config(
                    &fixture.database,
                    &fixture.vault,
                    &workspace.id,
                    &created.id,
                    validate_network_config(
                        "Office",
                        "https",
                        "proxy.example",
                        443,
                        None,
                        Some("proxy-user"),
                        Some("ambiguous-update-secret"),
                    )
                    .expect("validate replacement config"),
                    false,
                )
                .await
                .is_err()
            );

            let current_reference: String =
                sqlx::query_scalar("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read unchanged credential reference");
            assert_eq!(current_reference, old_reference);
            let queued_reference: String =
                sqlx::query_scalar("SELECT secret_ref FROM network_secret_cleanup_queue LIMIT 1")
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("queue the replacement reference after ambiguous write");
            assert_ne!(queued_reference, old_reference);
            assert!(
                fixture
                    .keychain
                    .0
                    .lock()
                    .expect("memory keychain lock")
                    .contains_key(&queued_reference)
            );

            fixture.keychain.1.store(false, Ordering::SeqCst);
            fixture.keychain.2.store(false, Ordering::SeqCst);
            let loaded = list_network_configs(&fixture.database, &fixture.vault, &workspace.id)
                .await
                .expect("retry cleanup after Keychain recovery");
            assert!(!loaded.credential_cleanup_pending);
            assert_eq!(
                fixture.vault.resolve_opaque_secret(&queued_reference).await,
                Err(crate::secrets::SecretError::NoSavedKey)
            );
            assert!(
                fixture
                    .vault
                    .resolve_opaque_secret(&old_reference)
                    .await
                    .is_ok()
            );
        });
    }

    #[test]
    fn create_commit_failure_reconciles_the_new_keychain_reference() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("create-commit-failure").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            sqlx::query(
                "CREATE TRIGGER force_network_config_create_commit_failure \
                 AFTER INSERT ON network_configs BEGIN \
                    INSERT INTO profile_network_assignments \
                        (profile_id, workspace_id, network_config_id, assigned_at) \
                    VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', NEW.workspace_id, NEW.id, \
                        strftime('%Y-%m-%dT%H:%M:%fZ','now')); \
                 END",
            )
            .execute(fixture.database.pool())
            .await
            .expect("create deferred-foreign-key commit failure fixture");
            sqlx::query("PRAGMA defer_foreign_keys = ON")
                .execute(fixture.database.pool())
                .await
                .expect("defer foreign-key checks to transaction commit");

            let result = create_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("commit-failure-secret"),
                )
                .expect("validate authenticated proxy"),
            )
            .await;

            assert!(matches!(result, Err(NetworkConfigError::Database)));
            let configs: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM network_configs")
                .fetch_one(fixture.database.pool())
                .await
                .expect("count configs after failed commit");
            assert_eq!(configs, 0);
            let queued: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM network_secret_cleanup_queue")
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("count cleanup references after failed commit");
            assert_eq!(queued, 0);
            assert!(
                fixture
                    .keychain
                    .0
                    .lock()
                    .expect("memory keychain lock")
                    .is_empty(),
                "failed create must not leave an unreferenced credential"
            );
        });
    }

    #[test]
    fn update_commit_failure_reconciles_the_replacement_keychain_reference() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("update-commit-failure").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            let created = create_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("original-secret"),
                )
                .expect("validate original proxy"),
            )
            .await
            .expect("create original proxy");
            let original_reference: String =
                sqlx::query_scalar("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read original key reference");
            sqlx::query(
                "CREATE TRIGGER force_network_config_update_commit_failure \
                 AFTER UPDATE ON network_configs BEGIN \
                    INSERT INTO profile_network_assignments \
                        (profile_id, workspace_id, network_config_id, assigned_at) \
                    VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', NEW.workspace_id, NEW.id, \
                        strftime('%Y-%m-%dT%H:%M:%fZ','now')); \
                 END",
            )
            .execute(fixture.database.pool())
            .await
            .expect("create deferred-foreign-key commit failure fixture");
            sqlx::query("PRAGMA defer_foreign_keys = ON")
                .execute(fixture.database.pool())
                .await
                .expect("defer foreign-key checks to transaction commit");

            let result = update_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                &created.id,
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("replacement-secret"),
                )
                .expect("validate replacement proxy"),
                false,
            )
            .await;

            assert!(matches!(result, Err(NetworkConfigError::Database)));
            let current_reference: String =
                sqlx::query_scalar("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read credential reference after failed update");
            assert_eq!(current_reference, original_reference);
            assert!(
                fixture
                    .vault
                    .resolve_opaque_secret(&original_reference)
                    .await
                    .is_ok()
            );
            let queued: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM network_secret_cleanup_queue")
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("count cleanup references after failed update");
            assert_eq!(queued, 0);
            let stored = fixture.keychain.0.lock().expect("memory keychain lock");
            assert_eq!(stored.len(), 1, "only the original credential remains");
            assert!(stored.contains_key(&original_reference));
        });
    }

    #[test]
    fn create_readback_failure_queues_the_new_keychain_reference() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("create-readback-cleanup").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            sqlx::query(
                "CREATE TRIGGER remove_inserted_network_config AFTER INSERT ON network_configs \
                 BEGIN DELETE FROM network_configs WHERE id = NEW.id; END",
            )
            .execute(fixture.database.pool())
            .await
            .expect("create readback failure fixture");
            fixture.keychain.1.store(true, Ordering::Relaxed);

            assert!(matches!(
                create_network_config(
                    &fixture.database,
                    &fixture.vault,
                    &workspace.id,
                    validate_network_config(
                        "Office",
                        "https",
                        "proxy.example",
                        443,
                        None,
                        Some("proxy-user"),
                        Some("readback-secret-canary"),
                    )
                    .expect("validate proxy"),
                )
                .await,
                Err(NetworkConfigError::NotFound)
            ));

            let queued: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM network_secret_cleanup_queue")
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("count queued references after readback failure");
            assert_eq!(queued, 1);
        });
    }

    #[test]
    fn update_readback_failure_queues_the_replacement_keychain_reference() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("update-readback-cleanup").await;
            let workspace = create_workspace(&fixture.database, "Network", "UTC", "en")
                .await
                .expect("create workspace");
            let created = create_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace.id,
                validate_network_config(
                    "Office",
                    "https",
                    "proxy.example",
                    443,
                    None,
                    Some("proxy-user"),
                    Some("old-secret-canary"),
                )
                .expect("validate initial proxy"),
            )
            .await
            .expect("create initial config");
            let (old_reference,): (String,) =
                sqlx::query_as("SELECT secret_ref FROM network_configs WHERE id = ?1")
                    .bind(&created.id)
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read current secret reference");
            sqlx::query(
                "CREATE TRIGGER remove_updated_network_config \
                 AFTER UPDATE OF secret_ref ON network_configs \
                 WHEN OLD.secret_ref IS NOT NULL AND NEW.secret_ref != OLD.secret_ref \
                 BEGIN DELETE FROM network_configs WHERE id = NEW.id; END",
            )
            .execute(fixture.database.pool())
            .await
            .expect("create update readback failure fixture");
            fixture.keychain.1.store(true, Ordering::Relaxed);

            assert!(matches!(
                update_network_config(
                    &fixture.database,
                    &fixture.vault,
                    &workspace.id,
                    &created.id,
                    validate_network_config(
                        "Office",
                        "https",
                        "proxy.example",
                        443,
                        None,
                        Some("proxy-user"),
                        Some("new-secret-canary"),
                    )
                    .expect("validate replacement proxy"),
                    false,
                )
                .await,
                Err(NetworkConfigError::NotFound)
            ));

            let (queued_reference,): (String,) =
                sqlx::query_as("SELECT secret_ref FROM network_secret_cleanup_queue LIMIT 1")
                    .fetch_one(fixture.database.pool())
                    .await
                    .expect("read queued replacement reference");
            assert_ne!(queued_reference, old_reference);
            assert!(
                fixture
                    .keychain
                    .0
                    .lock()
                    .expect("memory keychain lock")
                    .contains_key(&queued_reference)
            );

            fixture.keychain.1.store(false, Ordering::Relaxed);
            let loaded = list_network_configs(&fixture.database, &fixture.vault, &workspace.id)
                .await
                .expect("retry replacement secret cleanup");
            assert!(!loaded.credential_cleanup_pending);
            assert_eq!(
                fixture.vault.resolve_opaque_secret(&queued_reference).await,
                Err(crate::secrets::SecretError::NoSavedKey)
            );
            assert_eq!(
                fixture.vault.resolve_opaque_secret(&old_reference).await,
                Ok(Zeroizing::new(b"proxy-user\0old-secret-canary".to_vec()))
            );
        });
    }

    #[test]
    fn profile_proxy_assignments_are_workspace_scoped_and_closed_session_only() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new("assignment-scope").await;
            let workspace_a = create_workspace(&fixture.database, "A", "UTC", "en")
                .await
                .expect("create A");
            let profile_a = create_profile(&fixture.database, "Profile A")
                .await
                .expect("create profile A");
            let config = create_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace_a.id,
                validate_network_config(
                    "Office",
                    "http",
                    "proxy-a.example",
                    8080,
                    None,
                    None,
                    None,
                )
                .expect("validate HTTP proxy"),
            )
            .await
            .expect("create config in workspace A");

            let workspace_b = create_workspace(&fixture.database, "B", "UTC", "en")
                .await
                .expect("create B");
            let profile_b = create_profile(&fixture.database, "Profile B")
                .await
                .expect("create profile B");
            assert_eq!(
                set_profile_network_config(
                    &fixture.database,
                    &workspace_b.id,
                    &profile_b.id,
                    Some(&config.id),
                )
                .await,
                Err(NetworkConfigError::NotFound)
            );
            assert_eq!(
                get_profile_network_proxy(&fixture.database, &workspace_a.id, &profile_a.id).await,
                Err(NetworkConfigError::WorkspaceChanged)
            );

            crate::workspace::select_workspace(&fixture.database, &workspace_a.id)
                .await
                .expect("select A");
            let lease = ProfileLeaseManager::new();
            lease
                .claim_open(&fixture.database, &profile_a.id)
                .await
                .expect("open profile session");
            assert_eq!(
                set_profile_network_config(
                    &fixture.database,
                    &workspace_a.id,
                    &profile_a.id,
                    Some(&config.id),
                )
                .await,
                Err(NetworkConfigError::ProfileActive)
            );
            lease
                .stop(&fixture.database, &profile_a.id)
                .await
                .expect("close profile session");
            let assigned = set_profile_network_config(
                &fixture.database,
                &workspace_a.id,
                &profile_a.id,
                Some(&config.id),
            )
            .await
            .expect("assign proxy to closed profile");
            assert_eq!(assigned.as_deref(), Some(config.id.as_str()));
            let active_lease = ProfileLeaseManager::new();
            active_lease
                .claim_open(&fixture.database, &profile_a.id)
                .await
                .expect("claim the profile before proxy lookup");
            assert_eq!(
                set_profile_network_config(
                    &fixture.database,
                    &workspace_a.id,
                    &profile_a.id,
                    None,
                )
                .await,
                Err(NetworkConfigError::ProfileActive)
            );
            assert_eq!(
                update_network_config(
                    &fixture.database,
                    &fixture.vault,
                    &workspace_a.id,
                    &config.id,
                    validate_network_config(
                        "Office",
                        "http",
                        "changed.example",
                        8080,
                        None,
                        None,
                        None,
                    )
                    .expect("validate blocked proxy edit"),
                    false,
                )
                .await,
                Err(NetworkConfigError::ProfileActive)
            );
            active_lease
                .stop(&fixture.database, &profile_a.id)
                .await
                .expect("stop claimed profile");
            delete_network_config(
                &fixture.database,
                &fixture.vault,
                &workspace_a.id,
                &config.id,
            )
            .await
            .expect("delete config and cascade profile assignment");
            let assignments: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM profile_network_assignments WHERE profile_id = ?1",
            )
            .bind(&profile_a.id)
            .fetch_one(fixture.database.pool())
            .await
            .expect("count remaining assignments");
            assert_eq!(assignments, 0);
            assert!(workspace_b.id != workspace_a.id);
        });
    }
}
