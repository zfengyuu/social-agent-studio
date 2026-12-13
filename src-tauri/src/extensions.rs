use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{FromRow, Sqlite, Transaction};
use std::{
    error::Error,
    fmt,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    time::Duration,
};
use uuid::Uuid;

const MAX_EXTENSION_FILES: usize = 4096;
const MAX_EXTENSION_BYTES: u64 = 100 * 1024 * 1024;
const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;
const MAX_MANIFEST_LIST_ENTRIES: usize = 128;
const MAX_MANIFEST_STRING_BYTES: usize = 1024;
const MAX_EXTENSION_DEPTH: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ExtensionError {
    NoWorkspaceSelected,
    WorkspaceChanged,
    InvalidReference,
    NotFound,
    UnsupportedManifestVersion,
    InvalidManifest,
    UnsafeSource,
    UnsafeManagedPath,
    ContentChanged,
    ResourceLimit,
    StorageUnavailable,
    ProfileNotFound,
    ProfileArchived,
    ProfileBusy,
    ExtensionNotApproved,
    DuplicateAssignment,
    Database,
}

impl fmt::Display for ExtensionError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::NoWorkspaceSelected => "Select a workspace before managing extensions.",
            Self::WorkspaceChanged => "The selected workspace changed. Retry the operation.",
            Self::InvalidReference => "The requested extension or profile reference is invalid.",
            Self::NotFound => "The requested extension is no longer available.",
            Self::UnsupportedManifestVersion => "Only Manifest V3 extensions are supported.",
            Self::InvalidManifest => {
                "The selected folder does not contain a valid extension manifest."
            }
            Self::UnsafeSource => {
                "The selected extension folder contains an unsupported file or path."
            }
            Self::UnsafeManagedPath => "Managed extension storage is unavailable or unsafe.",
            Self::ContentChanged => {
                "Extension content changed after import. Reimport and approve it again."
            }
            Self::ResourceLimit => "The extension exceeds the supported file count or size limits.",
            Self::StorageUnavailable => "Extension storage is unavailable.",
            Self::ProfileNotFound => "The requested profile is no longer available.",
            Self::ProfileArchived => "Archived profiles cannot use extensions.",
            Self::ProfileBusy => "Close the profile browser before changing extension assignments.",
            Self::ExtensionNotApproved => "Review and approve this extension before assigning it.",
            Self::DuplicateAssignment => "An extension assignment is duplicated.",
            Self::Database => "Extension data is unavailable.",
        })
    }
}

impl Error for ExtensionError {}

impl From<sqlx::Error> for ExtensionError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExtensionSummary {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: Option<String>,
    pub content_hash: String,
    pub permissions: Vec<String>,
    pub optional_permissions: Vec<String>,
    pub host_permissions: Vec<String>,
    pub optional_host_permissions: Vec<String>,
    pub content_script_matches: Vec<String>,
    pub externally_connectable_matches: Vec<String>,
    pub approved_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ManifestDetails {
    name: String,
    version: String,
    description: Option<String>,
    permissions: Vec<String>,
    optional_permissions: Vec<String>,
    host_permissions: Vec<String>,
    optional_host_permissions: Vec<String>,
    content_script_matches: Vec<String>,
    externally_connectable_matches: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ImportedExtension {
    details: ManifestDetails,
    content_hash: String,
    path: PathBuf,
}

#[derive(Debug, Deserialize)]
struct ExtensionManifest {
    manifest_version: u64,
    name: String,
    version: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    permissions: Vec<String>,
    #[serde(default)]
    optional_permissions: Vec<String>,
    #[serde(default)]
    host_permissions: Vec<String>,
    #[serde(default)]
    optional_host_permissions: Vec<String>,
    #[serde(default)]
    content_scripts: Vec<ContentScript>,
    #[serde(default)]
    externally_connectable: Option<ExternallyConnectable>,
}

#[derive(Debug, Deserialize)]
struct ContentScript {
    #[serde(default)]
    matches: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct ExternallyConnectable {
    #[serde(default)]
    matches: Vec<String>,
}

fn inspect_extension_source(source: &Path) -> Result<ManifestDetails, ExtensionError> {
    let root = canonical_source_root(source)?;
    extension_files(&root, ExtensionError::UnsafeSource)?;
    let manifest_path = root.join("manifest.json");
    let metadata =
        fs::symlink_metadata(&manifest_path).map_err(|_| ExtensionError::InvalidManifest)?;
    if metadata.file_type().is_symlink()
        || !metadata.is_file()
        || metadata.len() > MAX_MANIFEST_BYTES
    {
        return Err(if metadata.len() > MAX_MANIFEST_BYTES {
            ExtensionError::ResourceLimit
        } else {
            ExtensionError::InvalidManifest
        });
    }

    let manifest_bytes = read_regular_file(&manifest_path, ExtensionError::UnsafeSource)?;
    let manifest: ExtensionManifest =
        serde_json::from_slice(&manifest_bytes).map_err(|_| ExtensionError::InvalidManifest)?;
    if manifest.manifest_version != 3 {
        return Err(ExtensionError::UnsupportedManifestVersion);
    }

    let name = validate_manifest_text(manifest.name, 256)?;
    let version = validate_manifest_text(manifest.version, 128)?;
    let description = manifest
        .description
        .map(|value| validate_manifest_text(value, 1024))
        .transpose()?;
    let mut content_script_matches = Vec::new();
    for script in manifest.content_scripts {
        content_script_matches.extend(script.matches);
    }
    let externally_connectable_matches = manifest
        .externally_connectable
        .map(|value| value.matches)
        .unwrap_or_default();

    Ok(ManifestDetails {
        name,
        version,
        description,
        permissions: normalize_manifest_list(manifest.permissions)?,
        optional_permissions: normalize_manifest_list(manifest.optional_permissions)?,
        host_permissions: normalize_manifest_list(manifest.host_permissions)?,
        optional_host_permissions: normalize_manifest_list(manifest.optional_host_permissions)?,
        content_script_matches: normalize_manifest_list(content_script_matches)?,
        externally_connectable_matches: normalize_manifest_list(externally_connectable_matches)?,
    })
}

fn validate_manifest_text(value: String, max_bytes: usize) -> Result<String, ExtensionError> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > max_bytes || trimmed.chars().any(char::is_control) {
        return Err(ExtensionError::InvalidManifest);
    }
    Ok(trimmed.to_owned())
}

fn normalize_manifest_list(values: Vec<String>) -> Result<Vec<String>, ExtensionError> {
    if values.len() > MAX_MANIFEST_LIST_ENTRIES {
        return Err(ExtensionError::ResourceLimit);
    }
    let mut normalized = values
        .into_iter()
        .map(|value| validate_manifest_text(value, MAX_MANIFEST_STRING_BYTES))
        .collect::<Result<Vec<_>, _>>()?;
    normalized.sort_unstable();
    normalized.dedup();
    Ok(normalized)
}

fn canonical_source_root(source: &Path) -> Result<PathBuf, ExtensionError> {
    let metadata = fs::symlink_metadata(source).map_err(|_| ExtensionError::UnsafeSource)?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err(ExtensionError::UnsafeSource);
    }
    source
        .canonicalize()
        .map_err(|_| ExtensionError::UnsafeSource)
}

fn read_regular_file(path: &Path, unsafe_error: ExtensionError) -> Result<Vec<u8>, ExtensionError> {
    let metadata = fs::symlink_metadata(path).map_err(|_| unsafe_error)?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(unsafe_error);
    }
    if metadata.len() > MAX_EXTENSION_BYTES {
        return Err(ExtensionError::ResourceLimit);
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC);
    }
    let mut file = options.open(path).map_err(|_| unsafe_error)?;
    if !file.metadata().map_err(|_| unsafe_error)?.is_file() {
        return Err(unsafe_error);
    }
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)
        .map_err(|_| ExtensionError::StorageUnavailable)?;
    if bytes.len() as u64 > MAX_EXTENSION_BYTES {
        return Err(ExtensionError::ResourceLimit);
    }
    Ok(bytes)
}

fn extension_files(
    root: &Path,
    unsafe_error: ExtensionError,
) -> Result<(PathBuf, Vec<PathBuf>), ExtensionError> {
    let root_metadata = fs::symlink_metadata(root).map_err(|_| unsafe_error)?;
    if root_metadata.file_type().is_symlink() || !root_metadata.is_dir() {
        return Err(unsafe_error);
    }
    let canonical_root = root.canonicalize().map_err(|_| unsafe_error)?;
    let mut files = Vec::new();
    let mut total_bytes = 0_u64;
    collect_extension_files(
        &canonical_root,
        &canonical_root,
        0,
        &mut files,
        &mut total_bytes,
        unsafe_error,
    )?;
    files.sort_by(|left, right| {
        left.strip_prefix(&canonical_root)
            .unwrap_or(left)
            .to_string_lossy()
            .cmp(
                &right
                    .strip_prefix(&canonical_root)
                    .unwrap_or(right)
                    .to_string_lossy(),
            )
    });
    Ok((canonical_root, files))
}

fn collect_extension_files(
    root: &Path,
    directory: &Path,
    depth: usize,
    files: &mut Vec<PathBuf>,
    total_bytes: &mut u64,
    unsafe_error: ExtensionError,
) -> Result<(), ExtensionError> {
    if depth > MAX_EXTENSION_DEPTH {
        return Err(ExtensionError::ResourceLimit);
    }
    let entries = fs::read_dir(directory).map_err(|_| unsafe_error)?;
    for entry in entries {
        let entry = entry.map_err(|_| unsafe_error)?;
        let path = entry.path();
        let file_type = entry.file_type().map_err(|_| unsafe_error)?;
        if file_type.is_symlink() {
            return Err(unsafe_error);
        }
        if file_type.is_dir() {
            let canonical = path.canonicalize().map_err(|_| unsafe_error)?;
            if !canonical.starts_with(root) {
                return Err(unsafe_error);
            }
            collect_extension_files(
                root,
                &canonical,
                depth + 1,
                files,
                total_bytes,
                unsafe_error,
            )?;
            continue;
        }
        if !file_type.is_file() {
            return Err(unsafe_error);
        }
        let relative = path.strip_prefix(root).map_err(|_| unsafe_error)?;
        if relative
            .components()
            .any(|component| !matches!(component, Component::Normal(_)))
            || relative.to_str().is_none()
        {
            return Err(unsafe_error);
        }
        let metadata = fs::symlink_metadata(&path).map_err(|_| unsafe_error)?;
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(unsafe_error);
        }
        *total_bytes = total_bytes
            .checked_add(metadata.len())
            .ok_or(ExtensionError::ResourceLimit)?;
        if *total_bytes > MAX_EXTENSION_BYTES || files.len() >= MAX_EXTENSION_FILES {
            return Err(ExtensionError::ResourceLimit);
        }
        files.push(path);
    }
    Ok(())
}

fn hash_extension_tree(
    root: &Path,
    unsafe_error: ExtensionError,
) -> Result<String, ExtensionError> {
    let (canonical_root, files) = extension_files(root, unsafe_error)?;
    let mut hasher = Sha256::new();
    for file_path in files {
        let relative = file_path
            .strip_prefix(&canonical_root)
            .map_err(|_| unsafe_error)?
            .to_str()
            .ok_or(unsafe_error)?;
        let bytes = read_regular_file(&file_path, unsafe_error)?;
        hasher.update((relative.len() as u64).to_be_bytes());
        hasher.update(relative.as_bytes());
        hasher.update((bytes.len() as u64).to_be_bytes());
        hasher.update(bytes);
    }
    let mut digest_hex = String::with_capacity(64);
    for byte in hasher.finalize() {
        use std::fmt::Write as _;
        let _ = write!(&mut digest_hex, "{byte:02x}");
    }
    Ok(digest_hex)
}

fn ensure_managed_root(root: &Path) -> Result<PathBuf, ExtensionError> {
    fs::create_dir_all(root).map_err(|_| ExtensionError::StorageUnavailable)?;
    let metadata = fs::symlink_metadata(root).map_err(|_| ExtensionError::UnsafeManagedPath)?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err(ExtensionError::UnsafeManagedPath);
    }
    let canonical = root
        .canonicalize()
        .map_err(|_| ExtensionError::UnsafeManagedPath)?;
    set_directory_permissions(&canonical, 0o700)?;
    Ok(canonical)
}

#[cfg(unix)]
struct ManagedStoreLock(File);

#[cfg(not(unix))]
struct ManagedStoreLock;

impl ManagedStoreLock {
    async fn acquire(root: &Path) -> Result<Self, ExtensionError> {
        let root = ensure_managed_root(root)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            use std::os::unix::io::AsRawFd;

            let path = root.join(".store.lock");
            let mut options = OpenOptions::new();
            options.read(true).write(true).create(true).mode(0o600);
            options.custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC);
            let file = options
                .open(path)
                .map_err(|_| ExtensionError::UnsafeManagedPath)?;
            if !file
                .metadata()
                .map_err(|_| ExtensionError::UnsafeManagedPath)?
                .is_file()
            {
                return Err(ExtensionError::UnsafeManagedPath);
            }
            set_file_permissions(root.join(".store.lock").as_path(), 0o600)?;
            loop {
                let result =
                    unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
                if result == 0 {
                    return Ok(Self(file));
                }
                let error = std::io::Error::last_os_error();
                if !matches!(error.kind(), std::io::ErrorKind::WouldBlock) {
                    return Err(ExtensionError::StorageUnavailable);
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }
        #[cfg(not(unix))]
        {
            let _ = root;
            Ok(Self)
        }
    }
}

#[cfg(unix)]
impl Drop for ManagedStoreLock {
    fn drop(&mut self) {
        use std::os::unix::io::AsRawFd;
        let _ = unsafe { libc::flock(self.0.as_raw_fd(), libc::LOCK_UN) };
    }
}

fn copy_extension_tree(
    source: &Path,
    managed_root: &Path,
) -> Result<ImportedExtension, ExtensionError> {
    copy_extension_tree_with_hook(source, managed_root, || {})
}

fn copy_extension_tree_with_hook<F>(
    source: &Path,
    managed_root: &Path,
    before_hash: F,
) -> Result<ImportedExtension, ExtensionError>
where
    F: FnOnce(),
{
    inspect_extension_source(source)?;
    before_hash();
    let expected_hash = hash_extension_tree(source, ExtensionError::UnsafeSource)?;
    let canonical_root = ensure_managed_root(managed_root)?;
    let destination = canonical_root.join(&expected_hash);
    if destination.exists() {
        let path = verify_managed_extension(&canonical_root, &expected_hash)?;
        let details = inspect_extension_source(&path)?;
        return Ok(ImportedExtension {
            details,
            content_hash: expected_hash,
            path,
        });
    }

    let staging = canonical_root.join(format!(".import-{}", Uuid::new_v4()));
    fs::create_dir(&staging).map_err(|_| ExtensionError::StorageUnavailable)?;
    let copy_result = (|| {
        let (canonical_source, files) = extension_files(source, ExtensionError::UnsafeSource)?;
        for source_file in files {
            let relative = source_file
                .strip_prefix(&canonical_source)
                .map_err(|_| ExtensionError::UnsafeSource)?;
            let output = staging.join(relative);
            let parent = output.parent().ok_or(ExtensionError::UnsafeSource)?;
            fs::create_dir_all(parent).map_err(|_| ExtensionError::StorageUnavailable)?;
            let bytes = read_regular_file(&source_file, ExtensionError::UnsafeSource)?;
            let mut output_file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&output)
                .map_err(|_| ExtensionError::StorageUnavailable)?;
            output_file
                .write_all(&bytes)
                .map_err(|_| ExtensionError::StorageUnavailable)?;
            set_file_permissions(&output, 0o400)?;
        }
        set_tree_read_only(&staging)?;
        if hash_extension_tree(&staging, ExtensionError::UnsafeManagedPath)? != expected_hash {
            return Err(ExtensionError::ContentChanged);
        }
        match fs::rename(&staging, &destination) {
            Ok(()) => Ok(()),
            Err(_) if destination.exists() => {
                verify_managed_extension(&canonical_root, &expected_hash)?;
                Ok(())
            }
            Err(_) => Err(ExtensionError::StorageUnavailable),
        }
    })();
    if copy_result.is_err() && staging.exists() {
        let _ = make_tree_writable(&staging);
        let _ = fs::remove_dir_all(&staging);
    }
    copy_result?;

    let path = verify_managed_extension(&canonical_root, &expected_hash)?;
    let details = inspect_extension_source(&path)?;
    Ok(ImportedExtension {
        details,
        content_hash: expected_hash,
        path,
    })
}

fn verify_managed_extension(
    managed_root: &Path,
    content_hash: &str,
) -> Result<PathBuf, ExtensionError> {
    if content_hash.len() != 64
        || !content_hash
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err(ExtensionError::UnsafeManagedPath);
    }
    let root_metadata =
        fs::symlink_metadata(managed_root).map_err(|_| ExtensionError::UnsafeManagedPath)?;
    if root_metadata.file_type().is_symlink() || !root_metadata.is_dir() {
        return Err(ExtensionError::UnsafeManagedPath);
    }
    let canonical_root = managed_root
        .canonicalize()
        .map_err(|_| ExtensionError::UnsafeManagedPath)?;
    let expected = canonical_root.join(content_hash);
    let metadata = fs::symlink_metadata(&expected).map_err(|_| ExtensionError::NotFound)?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err(ExtensionError::UnsafeManagedPath);
    }
    let canonical = expected
        .canonicalize()
        .map_err(|_| ExtensionError::UnsafeManagedPath)?;
    if canonical.parent() != Some(canonical_root.as_path()) {
        return Err(ExtensionError::UnsafeManagedPath);
    }
    let actual_hash = hash_extension_tree(&canonical, ExtensionError::UnsafeManagedPath)?;
    if actual_hash != content_hash {
        return Err(ExtensionError::ContentChanged);
    }
    Ok(canonical)
}

fn remove_managed_extension(managed_root: &Path, content_hash: &str) -> Result<(), ExtensionError> {
    let directory = verify_managed_directory(managed_root, content_hash)?;
    make_tree_writable(&directory)?;
    fs::remove_dir_all(directory).map_err(|_| ExtensionError::StorageUnavailable)
}

fn verify_managed_directory(
    managed_root: &Path,
    content_hash: &str,
) -> Result<PathBuf, ExtensionError> {
    if content_hash.len() != 64
        || !content_hash
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err(ExtensionError::UnsafeManagedPath);
    }
    let root_metadata =
        fs::symlink_metadata(managed_root).map_err(|_| ExtensionError::UnsafeManagedPath)?;
    if root_metadata.file_type().is_symlink() || !root_metadata.is_dir() {
        return Err(ExtensionError::UnsafeManagedPath);
    }
    let canonical_root = managed_root
        .canonicalize()
        .map_err(|_| ExtensionError::UnsafeManagedPath)?;
    let expected = canonical_root.join(content_hash);
    let metadata = fs::symlink_metadata(&expected).map_err(|_| ExtensionError::NotFound)?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err(ExtensionError::UnsafeManagedPath);
    }
    let canonical = expected
        .canonicalize()
        .map_err(|_| ExtensionError::UnsafeManagedPath)?;
    if canonical.parent() != Some(canonical_root.as_path()) {
        return Err(ExtensionError::UnsafeManagedPath);
    }
    Ok(canonical)
}

fn set_tree_read_only(root: &Path) -> Result<(), ExtensionError> {
    let (canonical_root, files) = extension_files(root, ExtensionError::UnsafeManagedPath)?;
    for file in files {
        set_file_permissions(&file, 0o400)?;
    }
    let mut directories = vec![canonical_root.clone()];
    let mut pending = vec![canonical_root.clone()];
    while let Some(directory) = pending.pop() {
        for entry in fs::read_dir(&directory).map_err(|_| ExtensionError::StorageUnavailable)? {
            let entry = entry.map_err(|_| ExtensionError::StorageUnavailable)?;
            if entry
                .file_type()
                .map_err(|_| ExtensionError::UnsafeManagedPath)?
                .is_dir()
            {
                directories.push(entry.path());
                pending.push(entry.path());
            }
        }
    }
    directories.sort_by_key(|path| std::cmp::Reverse(path.components().count()));
    for directory in directories {
        set_directory_permissions(&directory, 0o500)?;
    }
    Ok(())
}

fn make_tree_writable(root: &Path) -> Result<(), ExtensionError> {
    let (canonical_root, files) = extension_files(root, ExtensionError::UnsafeManagedPath)?;
    for file in files {
        set_file_permissions(&file, 0o600)?;
    }
    let mut directories = vec![canonical_root.clone()];
    let mut pending = vec![canonical_root.clone()];
    while let Some(directory) = pending.pop() {
        for entry in fs::read_dir(&directory).map_err(|_| ExtensionError::StorageUnavailable)? {
            let entry = entry.map_err(|_| ExtensionError::StorageUnavailable)?;
            if entry
                .file_type()
                .map_err(|_| ExtensionError::UnsafeManagedPath)?
                .is_dir()
            {
                directories.push(entry.path());
                pending.push(entry.path());
            }
        }
    }
    for directory in directories {
        set_directory_permissions(&directory, 0o700)?;
    }
    Ok(())
}

pub(crate) fn extension_store_root(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("extensions")
}

pub(crate) async fn list_extensions(
    database: &crate::database::Database,
    expected_workspace_id: &str,
) -> Result<Vec<ExtensionSummary>, ExtensionError> {
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction, expected_workspace_id).await?;
    let rows = sqlx::query_as::<_, ExtensionRow>(
        "SELECT id, name, version, description, content_hash, permissions_json, \
                optional_permissions_json, host_permissions_json, optional_host_permissions_json, \
                content_script_matches_json, externally_connectable_matches_json, approved_at \
         FROM extensions WHERE workspace_id = ?1 ORDER BY name COLLATE NOCASE, id",
    )
    .bind(workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    rows.into_iter().map(ExtensionSummary::try_from).collect()
}

pub(crate) async fn import_extension_from_path(
    database: &crate::database::Database,
    app_data_dir: &Path,
    expected_workspace_id: &str,
    source: &Path,
) -> Result<ExtensionSummary, ExtensionError> {
    let store_root = extension_store_root(app_data_dir);
    let _store_lock = ManagedStoreLock::acquire(&store_root).await?;
    let imported = copy_extension_tree(source, &store_root)?;
    let id = Uuid::new_v4().to_string();
    let result = async {
        let mut transaction = database.pool().begin().await?;
        sqlx::query(
            "UPDATE workspaces SET updated_at = updated_at \
             WHERE id = ?1 AND id = (SELECT workspaces.id FROM app_metadata \
                 JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
                 WHERE app_metadata.key = 'selected_workspace_id')",
        )
        .bind(expected_workspace_id)
        .execute(&mut *transaction)
        .await?;
        let workspace_id = selected_workspace_id(&mut transaction, expected_workspace_id).await?;
        sqlx::query(
            "INSERT INTO extensions \
         (id, workspace_id, content_hash, name, version, description, permissions_json, \
          optional_permissions_json, host_permissions_json, optional_host_permissions_json, \
          content_script_matches_json, externally_connectable_matches_json, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, \
                 strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')) \
         ON CONFLICT(workspace_id, content_hash) DO NOTHING",
        )
        .bind(&id)
        .bind(&workspace_id)
        .bind(&imported.content_hash)
        .bind(&imported.details.name)
        .bind(&imported.details.version)
        .bind(&imported.details.description)
        .bind(serde_json::to_string(&imported.details.permissions).map_err(|_| ExtensionError::InvalidManifest)?)
        .bind(serde_json::to_string(&imported.details.optional_permissions).map_err(|_| ExtensionError::InvalidManifest)?)
        .bind(serde_json::to_string(&imported.details.host_permissions).map_err(|_| ExtensionError::InvalidManifest)?)
        .bind(serde_json::to_string(&imported.details.optional_host_permissions).map_err(|_| ExtensionError::InvalidManifest)?)
        .bind(serde_json::to_string(&imported.details.content_script_matches).map_err(|_| ExtensionError::InvalidManifest)?)
        .bind(serde_json::to_string(&imported.details.externally_connectable_matches).map_err(|_| ExtensionError::InvalidManifest)?)
        .execute(&mut *transaction)
        .await?;
        let row = extension_row_by_hash(&mut transaction, &workspace_id, &imported.content_hash).await?;
        transaction.commit().await?;
        ExtensionSummary::try_from(row)
    }
    .await;
    if result.is_err() {
        let referenced = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM extensions WHERE content_hash = ?1)",
        )
        .bind(&imported.content_hash)
        .fetch_one(database.pool())
        .await;
        if matches!(referenced, Ok(false)) {
            let _ = remove_managed_extension(&store_root, &imported.content_hash);
        }
    }
    result
}

pub(crate) async fn approve_extension(
    database: &crate::database::Database,
    app_data_dir: &Path,
    expected_workspace_id: &str,
    extension_id: &str,
    expected_content_hash: &str,
) -> Result<ExtensionSummary, ExtensionError> {
    let extension_id = validate_reference(extension_id)?;
    validate_content_hash(expected_content_hash)?;
    verify_managed_extension(&extension_store_root(app_data_dir), expected_content_hash)?;
    let mut transaction = database.pool().begin().await?;
    let updated = sqlx::query(
        "UPDATE extensions SET approved_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), \
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') \
         WHERE id = ?1 AND workspace_id = ?2 AND content_hash = ?3 \
           AND workspace_id = (SELECT workspaces.id FROM app_metadata \
             JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
             WHERE app_metadata.key = 'selected_workspace_id')",
    )
    .bind(&extension_id)
    .bind(expected_workspace_id)
    .bind(expected_content_hash)
    .execute(&mut *transaction)
    .await?;
    let workspace_id = selected_workspace_id(&mut transaction, expected_workspace_id).await?;
    if updated.rows_affected() == 0 {
        return Err(ExtensionError::NotFound);
    }
    let row = extension_row_by_id(&mut transaction, &workspace_id, &extension_id).await?;
    transaction.commit().await?;
    ExtensionSummary::try_from(row)
}

pub(crate) async fn remove_extension(
    database: &crate::database::Database,
    app_data_dir: &Path,
    expected_workspace_id: &str,
    extension_id: &str,
    expected_content_hash: &str,
) -> Result<(), ExtensionError> {
    let extension_id = validate_reference(extension_id)?;
    validate_content_hash(expected_content_hash)?;
    let store_root = extension_store_root(app_data_dir);
    let _store_lock = ManagedStoreLock::acquire(&store_root).await?;
    let mut transaction = database.pool().begin().await?;
    let lock = sqlx::query(
        "UPDATE extensions SET updated_at = updated_at \
         WHERE id = ?1 AND workspace_id = ?2 AND content_hash = ?3 \
           AND workspace_id = (SELECT workspaces.id FROM app_metadata \
             JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
             WHERE app_metadata.key = 'selected_workspace_id')",
    )
    .bind(&extension_id)
    .bind(expected_workspace_id)
    .bind(expected_content_hash)
    .execute(&mut *transaction)
    .await?;
    let workspace_id = selected_workspace_id(&mut transaction, expected_workspace_id).await?;
    if lock.rows_affected() == 0 {
        return Err(ExtensionError::NotFound);
    }
    let assigned_active: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM profile_extensions \
         JOIN profile_leases ON profile_leases.profile_id = profile_extensions.profile_id \
         WHERE profile_extensions.workspace_id = ?1 AND profile_extensions.extension_id = ?2 \
           AND profile_leases.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
    )
    .bind(&workspace_id)
    .bind(&extension_id)
    .fetch_one(&mut *transaction)
    .await?;
    if assigned_active {
        return Err(ExtensionError::ProfileBusy);
    }
    sqlx::query("DELETE FROM extensions WHERE id = ?1 AND workspace_id = ?2")
        .bind(&extension_id)
        .bind(&workspace_id)
        .execute(&mut *transaction)
        .await?;
    let still_referenced: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM extensions WHERE content_hash = ?1)")
            .bind(expected_content_hash)
            .fetch_one(&mut *transaction)
            .await?;
    transaction.commit().await?;
    if !still_referenced {
        remove_managed_extension(&extension_store_root(app_data_dir), expected_content_hash)?;
    }
    Ok(())
}

pub(crate) async fn get_profile_extension_assignments(
    database: &crate::database::Database,
    expected_workspace_id: &str,
    profile_id: &str,
) -> Result<Vec<String>, ExtensionError> {
    let profile_id = validate_reference(profile_id)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction, expected_workspace_id).await?;
    ensure_profile(&mut transaction, &workspace_id, &profile_id).await?;
    let ids = sqlx::query_scalar::<_, String>(
        "SELECT extension_id FROM profile_extensions WHERE workspace_id = ?1 AND profile_id = ?2 \
         ORDER BY extension_id",
    )
    .bind(workspace_id)
    .bind(profile_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(ids)
}

pub(crate) async fn set_profile_extension_assignments(
    database: &crate::database::Database,
    expected_workspace_id: &str,
    profile_id: &str,
    extension_ids: &[String],
) -> Result<Vec<String>, ExtensionError> {
    let profile_id = validate_reference(profile_id)?;
    let ids = extension_ids
        .iter()
        .map(|id| validate_reference(id))
        .collect::<Result<Vec<_>, _>>()?;
    let unique_ids = ids.iter().collect::<std::collections::BTreeSet<_>>();
    if unique_ids.len() != ids.len() {
        return Err(ExtensionError::DuplicateAssignment);
    }
    let mut transaction = database.pool().begin().await?;
    let lock = sqlx::query(
        "UPDATE profiles SET updated_at = updated_at \
         WHERE id = ?1 AND workspace_id = ?2 AND workspace_id = (SELECT workspaces.id \
             FROM app_metadata JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
             WHERE app_metadata.key = 'selected_workspace_id')",
    )
    .bind(&profile_id)
    .bind(expected_workspace_id)
    .execute(&mut *transaction)
    .await?;
    let workspace_id = selected_workspace_id(&mut transaction, expected_workspace_id).await?;
    if lock.rows_affected() == 0 {
        return Err(ExtensionError::ProfileNotFound);
    }
    let status = sqlx::query_scalar::<_, String>(
        "SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_one(&mut *transaction)
    .await?;
    if status != "active" {
        return Err(ExtensionError::ProfileArchived);
    }
    ensure_profile_inactive(&mut transaction, &workspace_id, &profile_id).await?;
    for extension_id in &ids {
        let approved: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM extensions WHERE id = ?1 AND workspace_id = ?2 \
             AND approved_at IS NOT NULL)",
        )
        .bind(extension_id)
        .bind(&workspace_id)
        .fetch_one(&mut *transaction)
        .await?;
        if !approved {
            return Err(ExtensionError::ExtensionNotApproved);
        }
    }
    sqlx::query("DELETE FROM profile_extensions WHERE profile_id = ?1 AND workspace_id = ?2")
        .bind(&profile_id)
        .bind(&workspace_id)
        .execute(&mut *transaction)
        .await?;
    for extension_id in &ids {
        sqlx::query(
            "INSERT INTO profile_extensions (profile_id, workspace_id, extension_id, assigned_at) \
             VALUES (?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
        )
        .bind(&profile_id)
        .bind(&workspace_id)
        .bind(extension_id)
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await?;
    Ok(ids)
}

pub(crate) async fn extension_hashes_for_launch(
    database: &crate::database::Database,
    expected_workspace_id: &str,
    profile_id: &str,
    app_data_dir: &Path,
) -> Result<Vec<String>, ExtensionError> {
    let profile_id = validate_reference(profile_id)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction, expected_workspace_id).await?;
    let status = sqlx::query_scalar::<_, String>(
        "SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(ExtensionError::ProfileNotFound)?;
    if status != "active" {
        return Err(ExtensionError::ProfileArchived);
    }
    let rows = sqlx::query_as::<_, (String, Option<String>)>(
        "SELECT extensions.content_hash, extensions.approved_at FROM profile_extensions \
         JOIN extensions ON extensions.id = profile_extensions.extension_id \
             AND extensions.workspace_id = profile_extensions.workspace_id \
         WHERE profile_extensions.profile_id = ?1 AND profile_extensions.workspace_id = ?2 \
         ORDER BY extensions.content_hash",
    )
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    let mut hashes = Vec::with_capacity(rows.len());
    for (hash, approved_at) in rows {
        if approved_at.is_none() {
            return Err(ExtensionError::ExtensionNotApproved);
        }
        let path = verify_managed_extension(&extension_store_root(app_data_dir), &hash)?;
        if path.to_string_lossy().contains(',') {
            return Err(ExtensionError::UnsafeManagedPath);
        }
        hashes.push(hash);
    }
    Ok(hashes)
}

fn validate_reference(value: &str) -> Result<String, ExtensionError> {
    let id = Uuid::parse_str(value).map_err(|_| ExtensionError::InvalidReference)?;
    let canonical = id.hyphenated().to_string();
    if canonical != value {
        return Err(ExtensionError::InvalidReference);
    }
    Ok(canonical)
}

fn validate_content_hash(value: &str) -> Result<(), ExtensionError> {
    if value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        Ok(())
    } else {
        Err(ExtensionError::InvalidReference)
    }
}

async fn selected_workspace_id(
    transaction: &mut Transaction<'_, Sqlite>,
    expected_workspace_id: &str,
) -> Result<String, ExtensionError> {
    let selected = sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ExtensionError::NoWorkspaceSelected)?;
    if selected != expected_workspace_id {
        return Err(ExtensionError::WorkspaceChanged);
    }
    Ok(selected)
}

async fn ensure_profile(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    profile_id: &str,
) -> Result<(), ExtensionError> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM profiles WHERE id = ?1 AND workspace_id = ?2)",
    )
    .bind(profile_id)
    .bind(workspace_id)
    .fetch_one(&mut **transaction)
    .await?;
    if exists {
        Ok(())
    } else {
        Err(ExtensionError::ProfileNotFound)
    }
}

async fn ensure_profile_inactive(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    profile_id: &str,
) -> Result<(), ExtensionError> {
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
        Err(ExtensionError::ProfileBusy)
    } else {
        Ok(())
    }
}

async fn extension_row_by_id(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    id: &str,
) -> Result<ExtensionRow, ExtensionError> {
    sqlx::query_as::<_, ExtensionRow>(
        "SELECT id, name, version, description, content_hash, permissions_json, \
                optional_permissions_json, host_permissions_json, optional_host_permissions_json, \
                content_script_matches_json, externally_connectable_matches_json, approved_at \
         FROM extensions WHERE workspace_id = ?1 AND id = ?2",
    )
    .bind(workspace_id)
    .bind(id)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ExtensionError::NotFound)
}

async fn extension_row_by_hash(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    content_hash: &str,
) -> Result<ExtensionRow, ExtensionError> {
    sqlx::query_as::<_, ExtensionRow>(
        "SELECT id, name, version, description, content_hash, permissions_json, \
                optional_permissions_json, host_permissions_json, optional_host_permissions_json, \
                content_script_matches_json, externally_connectable_matches_json, approved_at \
         FROM extensions WHERE workspace_id = ?1 AND content_hash = ?2",
    )
    .bind(workspace_id)
    .bind(content_hash)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ExtensionError::NotFound)
}

#[derive(Debug, FromRow)]
struct ExtensionRow {
    id: String,
    name: String,
    version: String,
    description: Option<String>,
    content_hash: String,
    permissions_json: String,
    optional_permissions_json: String,
    host_permissions_json: String,
    optional_host_permissions_json: String,
    content_script_matches_json: String,
    externally_connectable_matches_json: String,
    approved_at: Option<String>,
}

impl TryFrom<ExtensionRow> for ExtensionSummary {
    type Error = ExtensionError;

    fn try_from(row: ExtensionRow) -> Result<Self, Self::Error> {
        Ok(Self {
            id: row.id,
            name: row.name,
            version: row.version,
            description: row.description,
            content_hash: row.content_hash,
            permissions: serde_json::from_str(&row.permissions_json)
                .map_err(|_| ExtensionError::Database)?,
            optional_permissions: serde_json::from_str(&row.optional_permissions_json)
                .map_err(|_| ExtensionError::Database)?,
            host_permissions: serde_json::from_str(&row.host_permissions_json)
                .map_err(|_| ExtensionError::Database)?,
            optional_host_permissions: serde_json::from_str(&row.optional_host_permissions_json)
                .map_err(|_| ExtensionError::Database)?,
            content_script_matches: serde_json::from_str(&row.content_script_matches_json)
                .map_err(|_| ExtensionError::Database)?,
            externally_connectable_matches: serde_json::from_str(
                &row.externally_connectable_matches_json,
            )
            .map_err(|_| ExtensionError::Database)?,
            approved_at: row.approved_at,
        })
    }
}

#[cfg(unix)]
fn set_file_permissions(path: &Path, mode: u32) -> Result<(), ExtensionError> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode))
        .map_err(|_| ExtensionError::StorageUnavailable)
}

#[cfg(not(unix))]
fn set_file_permissions(path: &Path, _mode: u32) -> Result<(), ExtensionError> {
    let mut permissions = fs::metadata(path)
        .map_err(|_| ExtensionError::StorageUnavailable)?
        .permissions();
    permissions.set_readonly(true);
    fs::set_permissions(path, permissions).map_err(|_| ExtensionError::StorageUnavailable)
}

#[cfg(unix)]
fn set_directory_permissions(path: &Path, mode: u32) -> Result<(), ExtensionError> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode))
        .map_err(|_| ExtensionError::StorageUnavailable)
}

#[cfg(not(unix))]
fn set_directory_permissions(path: &Path, _mode: u32) -> Result<(), ExtensionError> {
    let mut permissions = fs::metadata(path)
        .map_err(|_| ExtensionError::StorageUnavailable)?
        .permissions();
    permissions.set_readonly(true);
    fs::set_permissions(path, permissions).map_err(|_| ExtensionError::StorageUnavailable)
}

#[cfg(test)]
mod tests {
    use super::{
        ExtensionError, MAX_EXTENSION_BYTES, MAX_EXTENSION_DEPTH, MAX_EXTENSION_FILES,
        approve_extension, copy_extension_tree, extension_hashes_for_launch, extension_store_root,
        get_profile_extension_assignments, hash_extension_tree, import_extension_from_path,
        inspect_extension_source, list_extensions, remove_extension,
        set_profile_extension_assignments, verify_managed_extension,
    };
    use crate::{
        database::Database,
        profile_leases::ProfileLeaseManager,
        profiles::{archive_profile, create_profile},
        workspace::{create_workspace, select_workspace},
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
                "social-agent-studio-extension-{label}-{}-{nonce}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("create isolated extension test directory");
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }

        fn make_writable(&self) {
            fn visit(path: &Path) {
                let Ok(metadata) = fs::symlink_metadata(path) else {
                    return;
                };
                if metadata.file_type().is_symlink() {
                    return;
                }
                if metadata.is_dir() {
                    let _ = set_permissions(path, 0o700);
                    if let Ok(entries) = fs::read_dir(path) {
                        for entry in entries.flatten() {
                            visit(&entry.path());
                        }
                    }
                } else if metadata.is_file() {
                    let _ = set_permissions(path, 0o600);
                }
            }

            #[cfg(unix)]
            fn set_permissions(path: &Path, mode: u32) -> std::io::Result<()> {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(path, fs::Permissions::from_mode(mode))
            }

            #[cfg(not(unix))]
            fn set_permissions(path: &Path, _mode: u32) -> std::io::Result<()> {
                let mut permissions = fs::metadata(path)?.permissions();
                permissions.set_readonly(false);
                fs::set_permissions(path, permissions)
            }

            visit(&self.0);
        }
    }

    impl Drop for TempDirectory {
        fn drop(&mut self) {
            self.make_writable();
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn manifest(version: u8) -> String {
        serde_json::json!({
            "manifest_version": version,
            "name": "Local Review Fixture",
            "version": "1.2.3",
            "description": "A local test extension",
            "permissions": ["storage", "tabs"],
            "optional_permissions": ["scripting"],
            "host_permissions": ["https://example.com/*"],
            "optional_host_permissions": ["https://*.example.net/*"],
            "content_scripts": [{
                "matches": ["https://example.com/*"],
                "js": ["content.js"]
            }],
            "externally_connectable": {"matches": ["https://example.net/*"]}
        })
        .to_string()
    }

    fn create_extension(path: &Path, manifest_json: &str) {
        fs::create_dir_all(path).expect("create extension fixture");
        fs::write(path.join("manifest.json"), manifest_json).expect("write extension manifest");
        fs::write(
            path.join("content.js"),
            "document.documentElement.dataset.fixture = 'loaded';",
        )
        .expect("write extension content script");
    }

    #[test]
    fn inspects_manifest_v3_permissions_and_host_matches() {
        let temp = TempDirectory::new("manifest");
        let source = temp.path().join("source");
        create_extension(&source, &manifest(3));

        let details = inspect_extension_source(&source).expect("inspect valid MV3 extension");

        assert_eq!(details.name, "Local Review Fixture");
        assert_eq!(details.version, "1.2.3");
        assert_eq!(details.permissions, ["storage", "tabs"]);
        assert_eq!(details.optional_permissions, ["scripting"]);
        assert_eq!(details.host_permissions, ["https://example.com/*"]);
        assert_eq!(
            details.optional_host_permissions,
            ["https://*.example.net/*"]
        );
        assert_eq!(details.content_script_matches, ["https://example.com/*"]);
        assert_eq!(
            details.externally_connectable_matches,
            ["https://example.net/*"]
        );
    }

    #[test]
    fn rejects_manifest_v2_and_malformed_manifests() {
        let temp = TempDirectory::new("unsupported-manifest");
        let source = temp.path().join("source");
        create_extension(&source, &manifest(2));
        assert_eq!(
            inspect_extension_source(&source),
            Err(ExtensionError::UnsupportedManifestVersion)
        );

        fs::write(source.join("manifest.json"), "{not json").expect("replace manifest");
        assert_eq!(
            inspect_extension_source(&source),
            Err(ExtensionError::InvalidManifest)
        );
    }

    #[test]
    fn rejects_extension_resource_limit_file_count_bytes_and_depth() {
        use std::fs::OpenOptions;

        let temp = TempDirectory::new("resource-limits");

        let too_many_files = temp.path().join("too-many-files");
        create_extension(&too_many_files, &manifest(3));
        for index in 0..MAX_EXTENSION_FILES {
            fs::write(too_many_files.join(format!("file-{index}.bin")), b"x")
                .expect("write file-count fixture");
        }
        assert_eq!(
            inspect_extension_source(&too_many_files),
            Err(ExtensionError::ResourceLimit),
            "file-count limit should be enforced"
        );

        let too_many_bytes = temp.path().join("too-many-bytes");
        create_extension(&too_many_bytes, &manifest(3));
        let oversized_file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(too_many_bytes.join("oversized.bin"))
            .expect("create sparse oversized fixture");
        oversized_file
            .set_len(MAX_EXTENSION_BYTES + 1)
            .expect("set oversized fixture length");
        assert_eq!(
            inspect_extension_source(&too_many_bytes),
            Err(ExtensionError::ResourceLimit),
            "total-byte limit should be enforced"
        );

        let too_deep = temp.path().join("too-deep");
        create_extension(&too_deep, &manifest(3));
        let mut nested = too_deep.clone();
        for index in 0..=MAX_EXTENSION_DEPTH {
            nested.push(format!("level-{index}"));
            fs::create_dir(&nested).expect("create depth-limit fixture");
        }
        assert_eq!(
            inspect_extension_source(&too_deep),
            Err(ExtensionError::ResourceLimit),
            "directory-depth limit should be enforced"
        );
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symbolic_links_in_extension_source() {
        use std::os::unix::fs::symlink;

        let temp = TempDirectory::new("source-symlink");
        let source = temp.path().join("source");
        create_extension(&source, &manifest(3));
        let outside = temp.path().join("outside.js");
        fs::write(&outside, "outside").expect("write external fixture");
        fs::remove_file(source.join("content.js")).expect("remove regular fixture");
        symlink(&outside, source.join("content.js")).expect("link external fixture");

        assert_eq!(
            inspect_extension_source(&source),
            Err(ExtensionError::UnsafeSource)
        );
    }

    #[test]
    fn imports_content_addressed_copy_and_detects_changed_managed_content() {
        let temp = TempDirectory::new("integrity");
        let source = temp.path().join("source");
        let store = temp.path().join("managed-extensions");
        create_extension(&source, &manifest(3));

        let imported = copy_extension_tree(&source, &store).expect("copy valid extension");
        assert_eq!(imported.content_hash.len(), 64);
        assert!(
            imported
                .path
                .starts_with(store.canonicalize().expect("canonicalize store"))
        );
        assert_eq!(
            verify_managed_extension(&store, &imported.content_hash),
            Ok(imported.path.clone())
        );

        let script = imported.path.join("content.js");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&script, fs::Permissions::from_mode(0o600))
                .expect("allow tamper fixture");
        }
        #[cfg(not(unix))]
        {
            let mut permissions = fs::metadata(&script)
                .expect("read managed file metadata")
                .permissions();
            permissions.set_readonly(false);
            fs::set_permissions(&script, permissions).expect("allow tamper fixture");
        }
        fs::write(&script, "changed after approval").expect("tamper managed content");

        assert_eq!(
            verify_managed_extension(&store, &imported.content_hash),
            Err(ExtensionError::ContentChanged)
        );
    }

    #[test]
    fn imported_permission_metadata_matches_hash_when_manifest_changes_during_import() {
        let temp = TempDirectory::new("manifest-snapshot");
        let source = temp.path().join("source");
        let store = temp.path().join("managed-extensions");
        create_extension(&source, &manifest(3));
        let manifest_path = source.join("manifest.json");
        let mut changed_manifest: serde_json::Value =
            serde_json::from_str(&manifest(3)).expect("parse manifest fixture");
        changed_manifest["permissions"] = serde_json::json!(["debugger"]);
        let changed_manifest = changed_manifest.to_string();

        let imported = super::copy_extension_tree_with_hook(&source, &store, || {
            fs::write(&manifest_path, &changed_manifest).expect("change source manifest");
        })
        .expect("import manifest snapshot after source mutation");

        assert_eq!(imported.details.permissions, ["debugger"]);
        assert_eq!(
            inspect_extension_source(&imported.path)
                .expect("inspect stored manifest")
                .permissions,
            imported.details.permissions
        );
        assert_eq!(
            hash_extension_tree(&imported.path, ExtensionError::UnsafeManagedPath)
                .expect("hash stored manifest"),
            imported.content_hash
        );
    }

    #[cfg(unix)]
    #[test]
    fn hashes_backslash_filenames_distinctly_from_nested_paths() {
        let temp = TempDirectory::new("path-hash-collision");
        let backslash_source = temp.path().join("backslash-source");
        let nested_source = temp.path().join("nested-source");
        create_extension(&backslash_source, &manifest(3));
        create_extension(&nested_source, &manifest(3));
        fs::remove_file(backslash_source.join("content.js")).expect("remove original script");
        fs::remove_file(nested_source.join("content.js")).expect("remove original script");
        fs::write(backslash_source.join("nested\\content.js"), "same bytes")
            .expect("write backslash filename");
        fs::create_dir(nested_source.join("nested")).expect("create nested directory");
        fs::write(nested_source.join("nested/content.js"), "same bytes")
            .expect("write nested script");

        let backslash_hash = hash_extension_tree(&backslash_source, ExtensionError::UnsafeSource)
            .expect("hash backslash fixture");
        let nested_hash = hash_extension_tree(&nested_source, ExtensionError::UnsafeSource)
            .expect("hash nested fixture");

        assert_ne!(backslash_hash, nested_hash);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinked_managed_store_root() {
        use std::os::unix::fs::symlink;

        let temp = TempDirectory::new("managed-root-symlink");
        let outside = temp.path().join("outside");
        fs::create_dir_all(&outside).expect("create external directory");
        let root = temp.path().join("managed-extensions");
        symlink(&outside, &root).expect("create managed-root symlink");

        assert_eq!(
            verify_managed_extension(&root, &"a".repeat(64)),
            Err(ExtensionError::UnsafeManagedPath)
        );
    }

    #[test]
    fn workspace_import_approval_assignment_and_active_lease_guards_hold() {
        let temp = TempDirectory::new("database-acceptance");
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("database.sqlite3"))
                .await
                .expect("open extension test database");
            let workspace_a = create_workspace(&database, "Workspace A", "UTC", "en")
                .await
                .expect("create first workspace");
            let profile_a = create_profile(&database, "Extension profile")
                .await
                .expect("create first profile");
            assert_eq!(
                get_profile_extension_assignments(
                    &database,
                    &workspace_a.id,
                    "00000000-0000-4000-8000-000000000000",
                )
                .await,
                Err(ExtensionError::ProfileNotFound)
            );
            let source = temp.path().join("source");
            let app_data = temp.path().join("app-data");
            create_extension(&source, &manifest(3));

            let imported =
                import_extension_from_path(&database, &app_data, &workspace_a.id, &source)
                    .await
                    .expect("import extension");
            let repeated_import =
                import_extension_from_path(&database, &app_data, &workspace_a.id, &source)
                    .await
                    .expect("repeat import of the same content");
            assert_eq!(repeated_import.id, imported.id);
            assert_eq!(
                list_extensions(&database, &workspace_a.id)
                    .await
                    .unwrap()
                    .len(),
                1
            );
            assert_eq!(
                set_profile_extension_assignments(
                    &database,
                    &workspace_a.id,
                    &profile_a.id,
                    std::slice::from_ref(&imported.id),
                )
                .await,
                Err(ExtensionError::ExtensionNotApproved)
            );

            let approved = approve_extension(
                &database,
                &app_data,
                &workspace_a.id,
                &imported.id,
                &imported.content_hash,
            )
            .await
            .expect("approve exact extension hash");
            assert!(approved.approved_at.is_some());
            assert_eq!(
                set_profile_extension_assignments(
                    &database,
                    &workspace_a.id,
                    &profile_a.id,
                    std::slice::from_ref(&imported.id),
                )
                .await
                .unwrap(),
                std::slice::from_ref(&imported.id)
            );
            assert_eq!(
                extension_hashes_for_launch(&database, &workspace_a.id, &profile_a.id, &app_data,)
                    .await
                    .unwrap(),
                std::slice::from_ref(&imported.content_hash)
            );
            let managed_script = extension_store_root(&app_data)
                .join(&imported.content_hash)
                .join("content.js");
            let original_script = fs::read(&managed_script).expect("read managed fixture script");
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&managed_script, fs::Permissions::from_mode(0o600))
                    .expect("allow managed content tamper fixture");
            }
            #[cfg(not(unix))]
            {
                let mut permissions = fs::metadata(&managed_script)
                    .expect("read managed file permissions")
                    .permissions();
                permissions.set_readonly(false);
                fs::set_permissions(&managed_script, permissions)
                    .expect("allow managed content tamper fixture");
            }
            fs::write(&managed_script, "changed after approval")
                .expect("tamper with managed extension");
            assert_eq!(
                extension_hashes_for_launch(&database, &workspace_a.id, &profile_a.id, &app_data)
                    .await,
                Err(ExtensionError::ContentChanged)
            );
            fs::write(&managed_script, original_script).expect("restore managed test fixture");
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&managed_script, fs::Permissions::from_mode(0o400))
                    .expect("restore read-only managed permissions");
            }
            #[cfg(not(unix))]
            {
                let mut permissions = fs::metadata(&managed_script)
                    .expect("read managed file permissions")
                    .permissions();
                permissions.set_readonly(true);
                fs::set_permissions(&managed_script, permissions)
                    .expect("restore read-only managed permissions");
            }

            fs::write(source.join("content.js"), "changed before reimport")
                .expect("change source extension content");
            let changed_import =
                import_extension_from_path(&database, &app_data, &workspace_a.id, &source)
                    .await
                    .expect("reimport changed content");
            assert_ne!(changed_import.content_hash, imported.content_hash);
            assert_ne!(changed_import.id, imported.id);
            assert!(changed_import.approved_at.is_none());
            assert_eq!(
                set_profile_extension_assignments(
                    &database,
                    &workspace_a.id,
                    &profile_a.id,
                    std::slice::from_ref(&changed_import.id),
                )
                .await,
                Err(ExtensionError::ExtensionNotApproved)
            );
            let reapproved = approve_extension(
                &database,
                &app_data,
                &workspace_a.id,
                &changed_import.id,
                &changed_import.content_hash,
            )
            .await
            .expect("approve reimported content hash explicitly");
            assert!(reapproved.approved_at.is_some());
            remove_extension(
                &database,
                &app_data,
                &workspace_a.id,
                &changed_import.id,
                &changed_import.content_hash,
            )
            .await
            .expect("remove the separately approved changed revision");
            fs::write(
                source.join("content.js"),
                "document.documentElement.dataset.fixture = 'loaded';",
            )
            .expect("restore original source extension content");

            let workspace_b = create_workspace(&database, "Workspace B", "UTC", "en")
                .await
                .expect("create second workspace");
            let profile_b = create_profile(&database, "Other profile")
                .await
                .expect("create second profile");
            let imported_b =
                import_extension_from_path(&database, &app_data, &workspace_b.id, &source)
                    .await
                    .expect("import identical content into a second workspace");
            assert_eq!(imported_b.content_hash, imported.content_hash);
            assert_eq!(
                list_extensions(&database, &workspace_a.id).await,
                Err(ExtensionError::WorkspaceChanged)
            );
            let workspace_b_extensions = list_extensions(&database, &workspace_b.id)
                .await
                .expect("list only the second workspace extensions");
            assert_eq!(workspace_b_extensions.len(), 1);
            assert_eq!(workspace_b_extensions[0].id, imported_b.id);
            assert_eq!(
                set_profile_extension_assignments(
                    &database,
                    &workspace_b.id,
                    &profile_b.id,
                    std::slice::from_ref(&imported.id),
                )
                .await,
                Err(ExtensionError::ExtensionNotApproved)
            );
            select_workspace(&database, &workspace_a.id)
                .await
                .expect("return to first workspace");

            let lease = ProfileLeaseManager::new();
            lease.claim_open(&database, &profile_a.id).await.unwrap();
            assert_eq!(
                set_profile_extension_assignments(&database, &workspace_a.id, &profile_a.id, &[])
                    .await,
                Err(ExtensionError::ProfileBusy)
            );
            assert_eq!(
                remove_extension(
                    &database,
                    &app_data,
                    &workspace_a.id,
                    &imported.id,
                    &imported.content_hash,
                )
                .await,
                Err(ExtensionError::ProfileBusy)
            );
            lease.stop(&database, &profile_a.id).await.unwrap();
            remove_extension(
                &database,
                &app_data,
                &workspace_a.id,
                &imported.id,
                &imported.content_hash,
            )
            .await
            .expect("remove extension after close");
            assert!(
                extension_store_root(&app_data)
                    .join(&imported.content_hash)
                    .exists()
            );
            assert!(
                list_extensions(&database, &workspace_a.id)
                    .await
                    .unwrap()
                    .is_empty()
            );
            assert!(
                get_profile_extension_assignments(&database, &workspace_a.id, &profile_a.id)
                    .await
                    .unwrap()
                    .is_empty(),
                "removing an extension should cascade its profile assignment"
            );

            select_workspace(&database, &workspace_b.id)
                .await
                .expect("select second workspace to remove its shared content reference");
            remove_extension(
                &database,
                &app_data,
                &workspace_b.id,
                &imported_b.id,
                &imported_b.content_hash,
            )
            .await
            .expect("remove final shared extension reference");
            assert!(
                !extension_store_root(&app_data)
                    .join(&imported.content_hash)
                    .exists()
            );
            archive_profile(&database, &profile_b.id)
                .await
                .expect("archive second profile");
            assert_eq!(
                set_profile_extension_assignments(&database, &workspace_b.id, &profile_b.id, &[])
                    .await,
                Err(ExtensionError::ProfileArchived)
            );
        });
    }

    #[test]
    fn concurrent_import_and_remove_keep_database_and_managed_files_consistent() {
        let temp = TempDirectory::new("concurrent-store-lifecycle");
        tauri::async_runtime::block_on(async {
            let database_path = temp.path().join("database.sqlite3");
            let database_a = Database::open(&database_path)
                .await
                .expect("open first connection pool");
            let workspace = create_workspace(&database_a, "Lifecycle", "UTC", "en")
                .await
                .expect("create lifecycle workspace");
            let source = temp.path().join("source");
            let app_data = temp.path().join("app-data");
            create_extension(&source, &manifest(3));
            let imported =
                import_extension_from_path(&database_a, &app_data, &workspace.id, &source)
                    .await
                    .expect("create initial stored extension");
            let database_b = Database::open(&database_path)
                .await
                .expect("open separate connection pool");

            let (import_result, remove_result) = tokio::join!(
                import_extension_from_path(&database_b, &app_data, &workspace.id, &source),
                remove_extension(
                    &database_a,
                    &app_data,
                    &workspace.id,
                    &imported.id,
                    &imported.content_hash,
                ),
            );
            assert!(import_result.is_ok(), "import result: {import_result:?}");
            assert!(remove_result.is_ok(), "remove result: {remove_result:?}");

            let rows = list_extensions(&database_a, &workspace.id)
                .await
                .expect("read final extension rows");
            let managed_copy_exists = extension_store_root(&app_data)
                .join(&imported.content_hash)
                .exists();
            assert_eq!(
                !rows.is_empty(),
                managed_copy_exists,
                "a persisted extension row and its content-addressed files must exist together"
            );
        });
    }
}
