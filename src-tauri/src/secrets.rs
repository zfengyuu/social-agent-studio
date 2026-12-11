use crate::database::Database;
use serde::Serialize;
use std::{error::Error, fmt, sync::Arc};
use uuid::Uuid;
use zeroize::Zeroizing;

const SECRET_SERVICE: &str = "com.zfengyuu.social-agent-studio";
const SECRET_SETTING_KEY: &str = "secret_ref.ai_provider_api_key";
const MAX_SECRET_BYTES: usize = 4096;
const MAX_OPAQUE_SECRET_BYTES: usize = 8193;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum SecretState {
    Saved,
    Missing,
    Unavailable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub(crate) struct SecretStatus {
    pub state: SecretState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CredentialError {
    Missing,
    Unavailable,
}

pub(crate) trait CredentialBackend: Send + Sync + 'static {
    fn write(&self, reference: &str, secret: &[u8]) -> Result<(), CredentialError>;
    fn read(&self, reference: &str) -> Result<Zeroizing<Vec<u8>>, CredentialError>;
    fn delete(&self, reference: &str) -> Result<(), CredentialError>;
}

struct OsKeyringBackend;

impl CredentialBackend for OsKeyringBackend {
    fn write(&self, reference: &str, secret: &[u8]) -> Result<(), CredentialError> {
        let entry = keyring::Entry::new(SECRET_SERVICE, reference)
            .map_err(|_| CredentialError::Unavailable)?;
        entry
            .set_secret(secret)
            .map_err(|_| CredentialError::Unavailable)
    }

    fn read(&self, reference: &str) -> Result<Zeroizing<Vec<u8>>, CredentialError> {
        let entry = keyring::Entry::new(SECRET_SERVICE, reference)
            .map_err(|_| CredentialError::Unavailable)?;
        entry
            .get_secret()
            .map(Zeroizing::new)
            .map_err(map_keyring_error)
    }

    fn delete(&self, reference: &str) -> Result<(), CredentialError> {
        let entry = keyring::Entry::new(SECRET_SERVICE, reference)
            .map_err(|_| CredentialError::Unavailable)?;
        entry.delete_credential().map_err(map_keyring_error)
    }
}

fn map_keyring_error(error: keyring::Error) -> CredentialError {
    match error {
        keyring::Error::NoEntry => CredentialError::Missing,
        _ => CredentialError::Unavailable,
    }
}

#[derive(Clone)]
pub(crate) struct SecretVault {
    backend: Arc<dyn CredentialBackend>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SecretError {
    InvalidSecret,
    NoWorkspaceSelected,
    #[allow(dead_code)] // Used by future trusted Rust provider adapters resolving a missing key.
    NoSavedKey,
    #[allow(dead_code)] // Used when future trusted Rust provider adapters resolve a saved key.
    InvalidReference,
    WorkspaceChanged,
    Database,
    KeychainUnavailable,
    SaveFailed,
    RemoveFailed,
}

impl fmt::Display for SecretError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidSecret => {
                "Enter a valid provider key (1–4096 bytes, without control characters)."
            }
            Self::NoWorkspaceSelected => "Select a workspace before managing provider credentials.",
            Self::NoSavedKey => "No provider key is saved for this workspace.",
            Self::InvalidReference => "Provider credential metadata is invalid.",
            Self::WorkspaceChanged => "The selected workspace changed. Retry the action.",
            Self::Database => "Provider credential metadata is unavailable.",
            Self::KeychainUnavailable => "The macOS Keychain is unavailable.",
            Self::SaveFailed => "The provider key could not be saved to Keychain.",
            Self::RemoveFailed => "The provider key could not be removed from Keychain.",
        })
    }
}

impl Error for SecretError {}

impl From<sqlx::Error> for SecretError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

impl SecretVault {
    pub(crate) fn from_system_keychain() -> Self {
        Self {
            backend: Arc::new(OsKeyringBackend),
        }
    }

    #[cfg(test)]
    pub(crate) fn with_backend(backend: Arc<dyn CredentialBackend>) -> Self {
        Self { backend }
    }

    pub(crate) async fn status(
        &self,
        database: &Database,
        expected_workspace_id: &str,
    ) -> Result<Option<SecretStatus>, SecretError> {
        let Some((selected_workspace_id, reference)) = selected_secret_reference(database).await?
        else {
            return Ok(None);
        };
        ensure_workspace_matches(expected_workspace_id, &selected_workspace_id)?;
        let state = match reference {
            None => SecretState::Missing,
            Some(reference) => {
                let backend = Arc::clone(&self.backend);
                match tauri::async_runtime::spawn_blocking(move || backend.read(&reference))
                    .await
                    .map_err(|_| SecretError::KeychainUnavailable)?
                {
                    Ok(secret) => {
                        drop(secret);
                        SecretState::Saved
                    }
                    Err(CredentialError::Missing) => SecretState::Missing,
                    Err(CredentialError::Unavailable) => SecretState::Unavailable,
                }
            }
        };
        Ok(Some(SecretStatus { state }))
    }

    pub(crate) async fn save_ai_provider_key(
        &self,
        database: &Database,
        expected_workspace_id: &str,
        secret: String,
    ) -> Result<SecretStatus, SecretError> {
        let secret = Zeroizing::new(secret);
        validate_secret(&secret)?;
        let secret_bytes = Zeroizing::new(secret.as_bytes().to_vec());
        let reference = ensure_secret_reference(database, expected_workspace_id).await?;

        let backend = Arc::clone(&self.backend);
        let expected = Zeroizing::new(secret_bytes.to_vec());
        let reference_for_reconciliation = reference.clone();
        let write_result =
            tauri::async_runtime::spawn_blocking(move || backend.write(&reference, &secret_bytes))
                .await
                .map_err(|_| SecretError::SaveFailed)?;
        if write_result.is_err() {
            let backend = Arc::clone(&self.backend);
            let observed = tauri::async_runtime::spawn_blocking(move || {
                backend.read(&reference_for_reconciliation)
            })
            .await
            .map_err(|_| SecretError::SaveFailed)?;
            match observed {
                Ok(observed) if observed.as_slice() == expected.as_slice() => {}
                _ => return Err(SecretError::SaveFailed),
            }
        }

        Ok(SecretStatus {
            state: SecretState::Saved,
        })
    }

    pub(crate) async fn remove_ai_provider_key(
        &self,
        database: &Database,
        expected_workspace_id: &str,
    ) -> Result<SecretStatus, SecretError> {
        let Some((workspace_id, reference)) = selected_secret_reference(database).await? else {
            return Err(SecretError::NoWorkspaceSelected);
        };
        ensure_workspace_matches(expected_workspace_id, &workspace_id)?;
        let Some(reference) = reference else {
            return Ok(SecretStatus {
                state: SecretState::Missing,
            });
        };

        let backend = Arc::clone(&self.backend);
        let reference_for_reconciliation = reference.clone();
        let delete_result =
            tauri::async_runtime::spawn_blocking(move || backend.delete(&reference))
                .await
                .map_err(|_| SecretError::RemoveFailed)?;
        let deletion_confirmed = match delete_result {
            Ok(()) | Err(CredentialError::Missing) => true,
            Err(CredentialError::Unavailable) => {
                let backend = Arc::clone(&self.backend);
                let observed = tauri::async_runtime::spawn_blocking(move || {
                    backend.read(&reference_for_reconciliation)
                })
                .await
                .map_err(|_| SecretError::RemoveFailed)?;
                matches!(observed, Err(CredentialError::Missing))
            }
        };
        if deletion_confirmed {
            remove_secret_reference(database, &workspace_id).await?;
        } else {
            return Err(SecretError::RemoveFailed);
        }
        Ok(SecretStatus {
            state: SecretState::Missing,
        })
    }

    /// Resolve the selected workspace's key for trusted Rust services only.
    /// This function must never be registered as a Tauri command.
    #[allow(dead_code)] // Reserved for future trusted Rust provider adapters; never an IPC command.
    pub(crate) async fn resolve_ai_provider_key(
        &self,
        database: &Database,
        expected_workspace_id: &str,
    ) -> Result<Zeroizing<Vec<u8>>, SecretError> {
        let Some((workspace_id, reference)) = selected_secret_reference(database).await? else {
            return Err(SecretError::NoWorkspaceSelected);
        };
        ensure_workspace_matches(expected_workspace_id, &workspace_id)?;
        let reference = reference.ok_or(SecretError::NoSavedKey)?;
        let backend = Arc::clone(&self.backend);
        tauri::async_runtime::spawn_blocking(move || backend.read(&reference))
            .await
            .map_err(|_| SecretError::KeychainUnavailable)?
            .map_err(|error| match error {
                CredentialError::Missing => SecretError::NoSavedKey,
                CredentialError::Unavailable => SecretError::KeychainUnavailable,
            })
    }

    /// Store a secret by an opaque UUID reference for trusted Rust services only.
    /// Never register this method as a Tauri command or forward its value to the renderer/sidecar.
    pub(crate) async fn store_opaque_secret(
        &self,
        reference: &str,
        secret: Zeroizing<Vec<u8>>,
    ) -> Result<(), SecretError> {
        validate_canonical_reference(reference)?;
        if secret.is_empty() || secret.len() > MAX_OPAQUE_SECRET_BYTES {
            return Err(SecretError::InvalidSecret);
        }

        let reference = reference.to_owned();
        let expected = Zeroizing::new(secret.to_vec());
        let backend = Arc::clone(&self.backend);
        let reference_for_reconciliation = reference.clone();
        let write_result =
            tauri::async_runtime::spawn_blocking(move || backend.write(&reference, &secret)).await;
        if !matches!(write_result, Ok(Ok(()))) {
            let backend = Arc::clone(&self.backend);
            let observed = tauri::async_runtime::spawn_blocking(move || {
                backend.read(&reference_for_reconciliation)
            })
            .await
            .map_err(|_| SecretError::SaveFailed)?;
            if !matches!(observed, Ok(value) if value.as_slice() == expected.as_slice()) {
                return Err(SecretError::SaveFailed);
            }
        }
        Ok(())
    }

    /// Resolve an opaque secret for trusted Rust proxy services only.
    pub(crate) async fn resolve_opaque_secret(
        &self,
        reference: &str,
    ) -> Result<Zeroizing<Vec<u8>>, SecretError> {
        validate_canonical_reference(reference)?;
        let reference = reference.to_owned();
        let backend = Arc::clone(&self.backend);
        tauri::async_runtime::spawn_blocking(move || backend.read(&reference))
            .await
            .map_err(|_| SecretError::KeychainUnavailable)?
            .map_err(|error| match error {
                CredentialError::Missing => SecretError::NoSavedKey,
                CredentialError::Unavailable => SecretError::KeychainUnavailable,
            })
    }

    /// Delete an opaque secret and reconcile an ambiguous Keychain result.
    pub(crate) async fn delete_opaque_secret(&self, reference: &str) -> Result<(), SecretError> {
        validate_canonical_reference(reference)?;
        let reference = reference.to_owned();
        let reference_for_reconciliation = reference.clone();
        let backend = Arc::clone(&self.backend);
        let delete_result =
            tauri::async_runtime::spawn_blocking(move || backend.delete(&reference)).await;
        match delete_result {
            Ok(Ok(())) | Ok(Err(CredentialError::Missing)) => Ok(()),
            Ok(Err(CredentialError::Unavailable)) | Err(_) => {
                let backend = Arc::clone(&self.backend);
                let observed = tauri::async_runtime::spawn_blocking(move || {
                    backend.read(&reference_for_reconciliation)
                })
                .await
                .map_err(|_| SecretError::RemoveFailed)?;
                if matches!(observed, Err(CredentialError::Missing)) {
                    Ok(())
                } else {
                    Err(SecretError::RemoveFailed)
                }
            }
        }
    }
}

fn validate_secret(secret: &str) -> Result<(), SecretError> {
    if secret.trim().is_empty()
        || secret.len() > MAX_SECRET_BYTES
        || secret.chars().any(char::is_control)
    {
        return Err(SecretError::InvalidSecret);
    }
    Ok(())
}

async fn selected_secret_reference(
    database: &Database,
) -> Result<Option<(String, Option<String>)>, SecretError> {
    let selected = sqlx::query_as::<_, (String, Option<String>)>(
        "SELECT workspaces.id, json_extract(settings.value_json, '$') AS secret_ref \
         FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         LEFT JOIN settings ON settings.workspace_id = workspaces.id \
            AND settings.key = ?1 \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .bind(SECRET_SETTING_KEY)
    .fetch_optional(database.pool())
    .await?;

    match selected {
        Some((workspace_id, reference)) => {
            validate_uuid(&workspace_id)?;
            if let Some(reference) = &reference {
                validate_uuid(reference)?;
            }
            Ok(Some((workspace_id, reference)))
        }
        None => Ok(None),
    }
}

fn ensure_workspace_matches(expected: &str, selected: &str) -> Result<(), SecretError> {
    if expected == selected {
        Ok(())
    } else {
        Err(SecretError::WorkspaceChanged)
    }
}

async fn ensure_secret_reference(
    database: &Database,
    expected_workspace_id: &str,
) -> Result<String, SecretError> {
    let mut transaction = database.pool().begin().await?;
    let workspace_id = sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(SecretError::NoWorkspaceSelected)?;
    validate_uuid(&workspace_id)?;
    ensure_workspace_matches(expected_workspace_id, &workspace_id)?;

    let existing = sqlx::query_scalar::<_, String>(
        "SELECT json_extract(value_json, '$') FROM settings \
         WHERE workspace_id = ?1 AND key = ?2",
    )
    .bind(&workspace_id)
    .bind(SECRET_SETTING_KEY)
    .fetch_optional(&mut *transaction)
    .await?;
    let reference = match existing {
        Some(reference) => {
            validate_uuid(&reference)?;
            reference
        }
        None => {
            let reference = Uuid::new_v4().to_string();
            sqlx::query(
                "INSERT INTO settings \
                 (workspace_id,key,value_json,created_at,updated_at) \
                 VALUES (?1,?2,json_quote(?3), \
                    strftime('%Y-%m-%dT%H:%M:%fZ','now'), \
                    strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
            )
            .bind(&workspace_id)
            .bind(SECRET_SETTING_KEY)
            .bind(&reference)
            .execute(&mut *transaction)
            .await?;
            reference
        }
    };
    transaction.commit().await?;
    Ok(reference)
}

async fn remove_secret_reference(
    database: &Database,
    workspace_id: &str,
) -> Result<(), SecretError> {
    let mut transaction = database.pool().begin().await?;
    sqlx::query("DELETE FROM settings WHERE workspace_id = ?1 AND key = ?2")
        .bind(workspace_id)
        .bind(SECRET_SETTING_KEY)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    Ok(())
}

fn validate_uuid(reference: &str) -> Result<(), SecretError> {
    Uuid::parse_str(reference)
        .map(|_| ())
        .map_err(|_| SecretError::InvalidReference)
}

fn validate_canonical_reference(reference: &str) -> Result<(), SecretError> {
    let id = Uuid::parse_str(reference).map_err(|_| SecretError::InvalidReference)?;
    if id.hyphenated().to_string() != reference {
        return Err(SecretError::InvalidReference);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{CredentialBackend, CredentialError, SecretError, SecretState, SecretVault};
    use crate::{database::Database, workspace::create_workspace};
    use std::{
        collections::HashMap,
        fs,
        path::{Path, PathBuf},
        sync::{
            Arc, Mutex,
            atomic::{AtomicBool, AtomicUsize, Ordering},
        },
        time::{SystemTime, UNIX_EPOCH},
    };
    use zeroize::Zeroizing;

    const CANARY: &str = "provider-key-canary-never-store-or-render";

    #[derive(Clone, Default)]
    struct MemoryKeychain {
        values: Arc<Mutex<HashMap<String, Vec<u8>>>>,
        unavailable: Arc<AtomicBool>,
        writes: Arc<AtomicUsize>,
        write_then_fail: Arc<AtomicBool>,
        delete_then_fail: Arc<AtomicBool>,
        write_then_panic: Arc<AtomicBool>,
        delete_then_panic: Arc<AtomicBool>,
    }

    impl CredentialBackend for MemoryKeychain {
        fn write(&self, reference: &str, secret: &[u8]) -> Result<(), CredentialError> {
            self.writes.fetch_add(1, Ordering::SeqCst);
            if self.unavailable.load(Ordering::SeqCst) {
                return Err(CredentialError::Unavailable);
            }
            self.values
                .lock()
                .expect("memory keychain lock")
                .insert(reference.to_owned(), secret.to_vec());
            if self.write_then_panic.swap(false, Ordering::SeqCst) {
                panic!("fixture panic after writing keychain value");
            }
            if self.write_then_fail.swap(false, Ordering::SeqCst) {
                return Err(CredentialError::Unavailable);
            }
            Ok(())
        }

        fn read(&self, reference: &str) -> Result<Zeroizing<Vec<u8>>, CredentialError> {
            if self.unavailable.load(Ordering::SeqCst) {
                return Err(CredentialError::Unavailable);
            }
            self.values
                .lock()
                .expect("memory keychain lock")
                .get(reference)
                .cloned()
                .map(Zeroizing::new)
                .ok_or(CredentialError::Missing)
        }

        fn delete(&self, reference: &str) -> Result<(), CredentialError> {
            if self.unavailable.load(Ordering::SeqCst) {
                return Err(CredentialError::Unavailable);
            }
            let removed = self
                .values
                .lock()
                .expect("memory keychain lock")
                .remove(reference)
                .is_some();
            if removed && self.delete_then_panic.swap(false, Ordering::SeqCst) {
                panic!("fixture panic after deleting keychain value");
            }
            if removed && self.delete_then_fail.swap(false, Ordering::SeqCst) {
                return Err(CredentialError::Unavailable);
            }
            if removed {
                Ok(())
            } else {
                Err(CredentialError::Missing)
            }
        }
    }

    struct TempDirectory(PathBuf);

    impl TempDirectory {
        fn new(label: &str) -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock is after Unix epoch")
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "social-agent-studio-secret-{label}-{}-{nonce}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("create isolated test directory");
            Self(path)
        }

        fn database_path(&self) -> PathBuf {
            self.path().join("secrets.sqlite3")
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

    fn create_vault(keychain: MemoryKeychain) -> SecretVault {
        SecretVault::with_backend(Arc::new(keychain))
    }

    async fn selected_workspace_id(database: &Database) -> String {
        sqlx::query_scalar::<_, String>(
            "SELECT json_extract(value_json, '$') FROM app_metadata \
             WHERE key = 'selected_workspace_id'",
        )
        .fetch_one(database.pool())
        .await
        .expect("selected workspace id")
    }

    #[test]
    fn key_is_stored_outside_sqlite_and_only_status_crosses_the_ui_boundary() {
        let temp = TempDirectory::new("storage");
        let keychain = MemoryKeychain::default();
        let vault = create_vault(keychain.clone());

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open database");
            create_workspace(&database, "Provider test", "UTC", "en")
                .await
                .expect("create workspace");

            assert_eq!(
                vault
                    .status(&database, &selected_workspace_id(&database).await)
                    .await
                    .expect("status")
                    .unwrap()
                    .state,
                SecretState::Missing
            );
            let saved = vault
                .save_ai_provider_key(
                    &database,
                    &selected_workspace_id(&database).await,
                    CANARY.to_owned(),
                )
                .await
                .expect("save provider key");
            assert_eq!(saved.state, SecretState::Saved);
            assert!(
                !serde_json::to_string(&saved)
                    .expect("serialize status")
                    .contains(CANARY)
            );
            assert!(!format!("{saved:?}").contains(CANARY));

            let reference_json = sqlx::query_scalar::<_, String>(
                "SELECT value_json FROM settings WHERE key = 'secret_ref.ai_provider_api_key'",
            )
            .fetch_one(database.pool())
            .await
            .expect("read opaque reference");
            let reference: String =
                serde_json::from_str(&reference_json).expect("decode reference");
            assert!(uuid::Uuid::parse_str(&reference).is_ok());
            assert!(!reference_json.contains(CANARY));

            let resolved = vault
                .resolve_ai_provider_key(&database, &selected_workspace_id(&database).await)
                .await
                .expect("resolve internally");
            assert_eq!(resolved.as_slice(), CANARY.as_bytes());
            assert!(serde_json::to_string(&saved).unwrap().contains("saved"));
        });
    }

    #[test]
    fn opaque_network_secret_reconciles_keychain_writes_and_deletes() {
        const REFERENCE: &str = "4f74a0ce-1479-452e-9275-f109f6fe80c0";
        let keychain = MemoryKeychain::default();
        let vault = create_vault(keychain.clone());
        keychain.write_then_fail.store(true, Ordering::SeqCst);

        tauri::async_runtime::block_on(async {
            vault
                .store_opaque_secret(REFERENCE, Zeroizing::new(CANARY.as_bytes().to_vec()))
                .await
                .expect("reconcile a write that succeeded before its error");
            assert_eq!(
                vault
                    .resolve_opaque_secret(REFERENCE)
                    .await
                    .expect("resolve opaque value in Rust")
                    .as_slice(),
                CANARY.as_bytes()
            );

            keychain.delete_then_fail.store(true, Ordering::SeqCst);
            vault
                .delete_opaque_secret(REFERENCE)
                .await
                .expect("reconcile a delete that succeeded before its error");
            assert_eq!(
                vault.resolve_opaque_secret(REFERENCE).await,
                Err(SecretError::NoSavedKey)
            );
            assert!(matches!(
                vault
                    .store_opaque_secret("not-a-uuid", Zeroizing::new(b"value".to_vec()))
                    .await,
                Err(SecretError::InvalidReference)
            ));
        });
    }

    #[test]
    fn keychain_join_errors_reconcile_ambiguous_writes_and_deletes() {
        const REFERENCE: &str = "b9a0916b-4573-4695-b69b-70c4cc7a9716";
        let keychain = MemoryKeychain::default();
        let vault = create_vault(keychain.clone());
        keychain.write_then_panic.store(true, Ordering::SeqCst);

        tauri::async_runtime::block_on(async {
            vault
                .store_opaque_secret(REFERENCE, Zeroizing::new(CANARY.as_bytes().to_vec()))
                .await
                .expect("reconcile a write that completed before the worker panicked");
            keychain.delete_then_panic.store(true, Ordering::SeqCst);
            vault
                .delete_opaque_secret(REFERENCE)
                .await
                .expect("reconcile a delete that completed before the worker panicked");
            assert_eq!(
                vault.resolve_opaque_secret(REFERENCE).await,
                Err(SecretError::NoSavedKey)
            );
        });
    }

    #[test]
    fn key_status_and_resolution_are_scoped_to_the_selected_workspace_after_restart() {
        let temp = TempDirectory::new("workspace-scope");
        let keychain = MemoryKeychain::default();
        let vault = create_vault(keychain);

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open database");
            let workspace_a = create_workspace(&database, "Workspace A", "UTC", "en")
                .await
                .expect("create A");
            let workspace_b = create_workspace(&database, "Workspace B", "UTC", "en")
                .await
                .expect("create B");
            vault
                .save_ai_provider_key(
                    &database,
                    &selected_workspace_id(&database).await,
                    CANARY.to_owned(),
                )
                .await
                .expect("save key for selected B");
            crate::workspace::select_workspace(&database, &workspace_a.id)
                .await
                .expect("select A");
            assert_eq!(
                vault
                    .status(&database, &selected_workspace_id(&database).await)
                    .await
                    .expect("A status")
                    .unwrap()
                    .state,
                SecretState::Missing
            );
            assert!(
                vault
                    .resolve_ai_provider_key(&database, &workspace_a.id)
                    .await
                    .is_err()
            );
            crate::workspace::select_workspace(&database, &workspace_b.id)
                .await
                .expect("select B");
            drop(database);

            let reopened = Database::open(temp.database_path())
                .await
                .expect("reopen database");
            assert_eq!(
                vault
                    .status(&reopened, &workspace_b.id)
                    .await
                    .expect("B status")
                    .unwrap()
                    .state,
                SecretState::Saved
            );
            assert_eq!(
                vault
                    .resolve_ai_provider_key(&reopened, &workspace_b.id)
                    .await
                    .expect("B secret")
                    .as_slice(),
                CANARY.as_bytes()
            );
        });
    }

    #[test]
    fn stale_workspace_request_cannot_write_or_remove_another_workspaces_key() {
        let temp = TempDirectory::new("stale-workspace-request");
        let keychain = MemoryKeychain::default();
        let vault = create_vault(keychain.clone());

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open database");
            let workspace_a = create_workspace(&database, "Workspace A", "UTC", "en")
                .await
                .expect("create A");
            let workspace_b = create_workspace(&database, "Workspace B", "UTC", "en")
                .await
                .expect("create B");

            assert_eq!(
                vault
                    .save_ai_provider_key(&database, &workspace_a.id, CANARY.to_owned())
                    .await
                    .expect_err("reject stale workspace save"),
                SecretError::WorkspaceChanged
            );
            assert_eq!(keychain.writes.load(Ordering::SeqCst), 0);

            vault
                .save_ai_provider_key(&database, &workspace_b.id, CANARY.to_owned())
                .await
                .expect("save for selected B");
            assert_eq!(
                vault
                    .remove_ai_provider_key(&database, &workspace_a.id)
                    .await
                    .expect_err("reject stale workspace removal"),
                SecretError::WorkspaceChanged
            );
            assert_eq!(
                vault
                    .status(&database, &workspace_b.id)
                    .await
                    .expect("B status")
                    .expect("selected B workspace")
                    .state,
                SecretState::Saved
            );
        });
    }

    #[test]
    fn key_validation_rejects_empty_long_and_control_values_before_writes() {
        let temp = TempDirectory::new("validation");
        let keychain = MemoryKeychain::default();
        let vault = create_vault(keychain.clone());

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open database");
            create_workspace(&database, "Validation", "UTC", "en")
                .await
                .expect("create workspace");

            for invalid in [
                String::new(),
                "  \n".to_owned(),
                "x".repeat(4097),
                "bad\nkey".to_owned(),
            ] {
                let result = vault
                    .save_ai_provider_key(
                        &database,
                        &selected_workspace_id(&database).await,
                        invalid.clone(),
                    )
                    .await;
                let error = result.expect_err("invalid key must be rejected");
                if !invalid.is_empty() {
                    assert!(!error.to_string().contains(&invalid));
                }
            }
            assert_eq!(keychain.writes.load(Ordering::SeqCst), 0);
            let reference_count = sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM settings WHERE key = 'secret_ref.ai_provider_api_key'",
            )
            .fetch_one(database.pool())
            .await
            .expect("read reference count");
            assert_eq!(reference_count, 0);
        });
    }

    #[test]
    fn unavailable_keychain_is_not_reported_saved_and_remove_is_retryable() {
        let temp = TempDirectory::new("unavailable");
        let keychain = MemoryKeychain::default();
        let vault = create_vault(keychain.clone());

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open database");
            create_workspace(&database, "Unavailable", "UTC", "en")
                .await
                .expect("create workspace");
            keychain.unavailable.store(true, Ordering::SeqCst);

            let save_error = vault
                .save_ai_provider_key(
                    &database,
                    &selected_workspace_id(&database).await,
                    CANARY.to_owned(),
                )
                .await
                .expect_err("unavailable keychain must not claim success");
            assert!(!save_error.to_string().contains(CANARY));
            assert_eq!(
                vault
                    .status(&database, &selected_workspace_id(&database).await)
                    .await
                    .expect("status")
                    .unwrap()
                    .state,
                SecretState::Unavailable
            );
            assert_eq!(
                vault
                    .remove_ai_provider_key(&database, &selected_workspace_id(&database).await)
                    .await
                    .expect_err("unavailable deletion must be reported"),
                SecretError::RemoveFailed
            );

            let reference_count = sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM settings WHERE key = 'secret_ref.ai_provider_api_key'",
            )
            .fetch_one(database.pool())
            .await
            .expect("read reference count");
            assert_eq!(reference_count, 1, "keep reference for reconciliation");

            keychain.unavailable.store(false, Ordering::SeqCst);
            assert_eq!(
                vault
                    .remove_ai_provider_key(&database, &selected_workspace_id(&database).await)
                    .await
                    .expect("retry removal")
                    .state,
                SecretState::Missing
            );
            let reference_count = sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM settings WHERE key = 'secret_ref.ai_provider_api_key'",
            )
            .fetch_one(database.pool())
            .await
            .expect("read removed reference count");
            assert_eq!(reference_count, 0);
        });
    }

    #[test]
    fn ambiguous_keychain_write_is_reconciled_before_reporting_saved() {
        let temp = TempDirectory::new("write-reconciliation");
        let keychain = MemoryKeychain::default();
        let vault = create_vault(keychain.clone());

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open database");
            create_workspace(&database, "Write reconciliation", "UTC", "en")
                .await
                .expect("create workspace");
            keychain.write_then_fail.store(true, Ordering::SeqCst);

            let saved = vault
                .save_ai_provider_key(
                    &database,
                    &selected_workspace_id(&database).await,
                    CANARY.to_owned(),
                )
                .await
                .expect("confirm written key after uncertain response");
            assert_eq!(saved.state, SecretState::Saved);
            assert_eq!(
                vault
                    .status(&database, &selected_workspace_id(&database).await)
                    .await
                    .expect("status")
                    .unwrap()
                    .state,
                SecretState::Saved
            );
        });
    }

    #[test]
    fn ambiguous_keychain_delete_is_reconciled_before_reference_removal() {
        let temp = TempDirectory::new("delete-reconciliation");
        let keychain = MemoryKeychain::default();
        let vault = create_vault(keychain.clone());

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open database");
            create_workspace(&database, "Delete reconciliation", "UTC", "en")
                .await
                .expect("create workspace");
            vault
                .save_ai_provider_key(
                    &database,
                    &selected_workspace_id(&database).await,
                    CANARY.to_owned(),
                )
                .await
                .expect("save key");
            keychain.delete_then_fail.store(true, Ordering::SeqCst);

            let removed = vault
                .remove_ai_provider_key(&database, &selected_workspace_id(&database).await)
                .await
                .expect("confirm deletion after uncertain response");
            assert_eq!(removed.state, SecretState::Missing);
            let reference_count = sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM settings WHERE key = 'secret_ref.ai_provider_api_key'",
            )
            .fetch_one(database.pool())
            .await
            .expect("read reference count");
            assert_eq!(reference_count, 0);
        });
    }

    #[test]
    fn malformed_reference_is_rejected_without_reading_arbitrary_keychain_entries() {
        let temp = TempDirectory::new("reference");
        let keychain = MemoryKeychain::default();
        let vault = create_vault(keychain.clone());

        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.database_path())
                .await
                .expect("open database");
            let workspace = create_workspace(&database, "Reference", "UTC", "en")
                .await
                .expect("create workspace");
            sqlx::query(
                "INSERT INTO settings (workspace_id,key,value_json,created_at,updated_at) \
                 VALUES (?1,'secret_ref.ai_provider_api_key',json_quote('arbitrary-value'), \
                    strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
            )
            .bind(workspace.id)
            .execute(database.pool())
            .await
            .expect("insert corrupt fixture");

            assert!(
                vault
                    .status(&database, &selected_workspace_id(&database).await)
                    .await
                    .is_err()
            );
            assert_eq!(keychain.writes.load(Ordering::SeqCst), 0);
        });
    }

    #[test]
    fn no_secret_retrieval_command_or_capability_is_declared() {
        let source = include_str!("lib.rs");
        let build = include_str!("../build.rs");
        let capability = include_str!("../capabilities/default.json");
        let handler = source
            .split("invoke_handler")
            .nth(1)
            .expect("command handler");
        assert!(!handler.contains("get_ai_provider_key("));
        assert!(!handler.contains("resolve_ai_provider_key"));
        assert!(!build.contains("\"get_ai_provider_key\""));
        assert!(build.contains("AppManifest::new().commands"));
        let capability: serde_json::Value =
            serde_json::from_str(capability).expect("parse main capability");
        assert_eq!(capability["windows"][0], "main");
        let permissions = capability["permissions"]
            .as_array()
            .expect("permissions list");
        let app_commands = [
            "get_database_info",
            "list_workspaces",
            "get_selected_workspace",
            "create_workspace",
            "select_workspace",
            "update_selected_workspace_settings",
            "list_profiles",
            "create_profile",
            "update_profile",
            "archive_profile",
            "set_profile_control_mode",
            "heartbeat_profile_leases",
            "navigate_profile_page",
            "read_profile_page",
            "snapshot_profile_page",
            "list_social_accounts",
            "create_social_account",
            "set_social_account_health",
            "remove_social_account",
            "get_ai_provider_key_status",
            "save_ai_provider_key",
            "remove_ai_provider_key",
            "get_diagnostics",
            "retry_database",
        ];
        for command in app_commands {
            assert!(handler.contains(command), "handler missing {command}");
            assert!(
                build.contains(&format!("\"{command}\"")),
                "manifest missing {command}"
            );
            let permission = format!("allow-{}", command.replace('_', "-"));
            assert!(
                permissions
                    .iter()
                    .any(|item| item.as_str() == Some(permission.as_str())),
                "main capability missing {permission}"
            );
        }
        assert!(
            !permissions
                .iter()
                .any(|item| item.as_str() == Some("allow-get-ai-provider-key"))
        );
    }
}
