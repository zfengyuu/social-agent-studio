use crate::{
    browser::{self, BrowserPageCompleteness, BrowserScreenshotResult},
    database::Database,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::{FromRow, Sqlite, Transaction};
use std::{
    error::Error,
    fmt, fs,
    io::{self, Cursor, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

const MAX_SCREENSHOT_BYTES: usize = 8 * 1024 * 1024;
const MAX_DECODE_BYTES: usize = 64 * 1024 * 1024;
const MAX_SCREENSHOT_WIDTH: u32 = 1_920;
const MAX_SCREENSHOT_HEIGHT: u32 = 1_080;
const MAX_PROFILE_EVIDENCE: i64 = 25;
const MAX_SOURCE_URL_BYTES: usize = 2_048;
const MAX_TITLE_CHARS: usize = 512;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum EvidenceError {
    InvalidProfileReference,
    InvalidEvidenceReference,
    UnsupportedSource,
    InvalidImage,
    LimitReached,
    NoWorkspaceSelected,
    ProfileNotFound,
    ProfileArchived,
    EvidenceNotFound,
    FileUnavailable,
    CorruptFile,
    StorageUnavailable,
}

impl fmt::Display for EvidenceError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidProfileReference => "The requested profile reference is invalid.",
            Self::InvalidEvidenceReference => "The requested evidence reference is invalid.",
            Self::UnsupportedSource => "Capture requires a supported HTTPS page in the browser.",
            Self::InvalidImage => "The browser screenshot is not a supported PNG image.",
            Self::LimitReached => "This profile has reached its 25 active evidence captures.",
            Self::NoWorkspaceSelected => "Select a workspace before viewing evidence.",
            Self::ProfileNotFound => "The requested profile is not in the selected workspace.",
            Self::ProfileArchived => "Archived profiles cannot capture new evidence.",
            Self::EvidenceNotFound => "The requested evidence is no longer available.",
            Self::FileUnavailable => "The saved screenshot file is missing or unavailable.",
            Self::CorruptFile => "The saved screenshot failed its integrity check.",
            Self::StorageUnavailable => "Local evidence storage is unavailable.",
        })
    }
}

impl Error for EvidenceError {}

impl From<sqlx::Error> for EvidenceError {
    fn from(_error: sqlx::Error) -> Self {
        Self::StorageUnavailable
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EvidenceSummary {
    pub id: String,
    pub profile_id: String,
    pub source_url: String,
    pub title: String,
    pub http_status: Option<u16>,
    pub completeness: String,
    pub captured_at: String,
    pub expires_at: String,
    pub byte_size: u64,
    pub available: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EvidenceDeleteResult {
    pub cleanup_pending: bool,
}

#[derive(Debug, FromRow)]
struct EvidenceRow {
    id: String,
    profile_id: String,
    relative_path: String,
    source_url: String,
    title: String,
    http_status: Option<i64>,
    completeness: String,
    captured_at: String,
    expires_at: String,
    byte_size: i64,
    sha256: String,
}

pub(crate) async fn capture_profile_evidence(
    database: &Database,
    app_data_dir: &Path,
    profile_id: &str,
    screenshot: BrowserScreenshotResult,
) -> Result<EvidenceSummary, EvidenceError> {
    let profile_id = validate_profile_id(profile_id)?;
    if screenshot.mime_type != "image/png" {
        return Err(EvidenceError::InvalidImage);
    }
    if screenshot
        .http_status
        .is_some_and(|status| !(100..=599).contains(&status))
    {
        return Err(EvidenceError::InvalidImage);
    }
    let source_url = redact_source_url(&screenshot.source_url)?;
    let encoded_limit = MAX_SCREENSHOT_BYTES.div_ceil(3) * 4;
    if screenshot.png_base64.len() > encoded_limit {
        return Err(EvidenceError::InvalidImage);
    }
    let png_bytes = STANDARD
        .decode(screenshot.png_base64.as_bytes())
        .map_err(|_| EvidenceError::InvalidImage)?;
    let (width, height) = validate_png_bytes(&png_bytes)?;
    if width > MAX_SCREENSHOT_WIDTH || height > MAX_SCREENSHOT_HEIGHT {
        return Err(EvidenceError::InvalidImage);
    }
    let title: String = screenshot.title.chars().take(MAX_TITLE_CHARS).collect();
    let completeness = match screenshot.completeness {
        BrowserPageCompleteness::Complete => "complete",
        BrowserPageCompleteness::Partial => "partial",
        BrowserPageCompleteness::Empty => "empty",
    };
    let sha256 = hex_digest(&png_bytes);
    cleanup_expired_and_retry(database, app_data_dir).await?;

    let mut transaction = database.pool().begin().await?;
    // Acquire SQLite's write reservation before reading the quota so parallel captures cannot
    // both observe the same remaining slot and exceed the per-profile cap.
    sqlx::query("DELETE FROM artifact_cleanup_queue WHERE 0")
        .execute(&mut *transaction)
        .await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    let status = profile_status(&mut transaction, &workspace_id, &profile_id).await?;
    if status == "archived" {
        return Err(EvidenceError::ProfileArchived);
    }
    let active_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM artifacts \
         WHERE workspace_id = ?1 AND profile_id = ?2 \
           AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    )
    .bind(&workspace_id)
    .bind(&profile_id)
    .fetch_one(&mut *transaction)
    .await?;
    if active_count >= MAX_PROFILE_EVIDENCE {
        return Err(EvidenceError::LimitReached);
    }

    let evidence_dir = ensure_evidence_dir(app_data_dir)?;
    let id = Uuid::new_v4().to_string();
    let relative_path = format!("{id}.png");
    let image_path = checked_image_path(&evidence_dir, &relative_path)?;
    if let Err(error) =
        write_private_file_with_permissions(&image_path, &png_bytes, set_owner_only_file)
    {
        let _ = transaction.rollback().await;
        cleanup_uncommitted_file(database, &evidence_dir, &relative_path).await;
        return Err(error);
    }

    let insert_result = sqlx::query(
        "INSERT INTO artifacts \
         (id, workspace_id, profile_id, relative_path, mime_type, byte_size, sha256, \
          source_url, title, http_status, completeness, captured_at, expires_at) \
         VALUES (?1, ?2, ?3, ?4, 'image/png', ?5, ?6, ?7, ?8, ?9, ?10, \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 days'))",
    )
    .bind(&id)
    .bind(&workspace_id)
    .bind(&profile_id)
    .bind(&relative_path)
    .bind(png_bytes.len() as i64)
    .bind(&sha256)
    .bind(&source_url)
    .bind(&title)
    .bind(screenshot.http_status.map(i64::from))
    .bind(completeness)
    .execute(&mut *transaction)
    .await;
    if insert_result.is_err() {
        let _ = transaction.rollback().await;
        cleanup_uncommitted_file(database, &evidence_dir, &relative_path).await;
        return Err(EvidenceError::StorageUnavailable);
    }

    let row = sqlx::query_as::<_, EvidenceRow>(
        "SELECT id, profile_id, relative_path, source_url, title, http_status, \
                completeness, captured_at, expires_at, byte_size, sha256 \
         FROM artifacts WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(&id)
    .bind(&workspace_id)
    .fetch_one(&mut *transaction)
    .await;
    let row = match row {
        Ok(row) => row,
        Err(_) => {
            let _ = transaction.rollback().await;
            cleanup_uncommitted_file(database, &evidence_dir, &relative_path).await;
            return Err(EvidenceError::StorageUnavailable);
        }
    };
    if transaction.commit().await.is_err() {
        cleanup_uncommitted_file(database, &evidence_dir, &relative_path).await;
        return Err(EvidenceError::StorageUnavailable);
    }
    Ok(row.into_summary(true))
}

pub(crate) async fn list_profile_evidence(
    database: &Database,
    app_data_dir: &Path,
    profile_id: &str,
) -> Result<Vec<EvidenceSummary>, EvidenceError> {
    let profile_id = validate_profile_id(profile_id)?;
    cleanup_expired_and_retry(database, app_data_dir).await?;
    let workspace_id = selected_workspace_id_pool(database).await?;
    profile_status_pool(database, &workspace_id, &profile_id).await?;
    let rows = sqlx::query_as::<_, EvidenceRow>(
        "SELECT id, profile_id, relative_path, source_url, title, http_status, \
                completeness, captured_at, expires_at, byte_size, sha256 \
         FROM artifacts WHERE workspace_id = ?1 AND profile_id = ?2 \
           AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         ORDER BY captured_at DESC, id DESC",
    )
    .bind(&workspace_id)
    .bind(&profile_id)
    .fetch_all(database.pool())
    .await?;
    let evidence_dir = ensure_evidence_dir(app_data_dir)?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let available = image_file_available(&evidence_dir, &row.relative_path, row.byte_size);
            row.into_summary(available)
        })
        .collect())
}

pub(crate) async fn get_profile_evidence_data_uri(
    database: &Database,
    app_data_dir: &Path,
    profile_id: &str,
    evidence_id: &str,
) -> Result<String, EvidenceError> {
    let profile_id = validate_profile_id(profile_id)?;
    let evidence_id = validate_evidence_id(evidence_id)?;
    cleanup_expired_and_retry(database, app_data_dir).await?;
    let workspace_id = selected_workspace_id_pool(database).await?;
    profile_status_pool(database, &workspace_id, &profile_id).await?;
    let row = sqlx::query_as::<_, EvidenceRow>(
        "SELECT id, profile_id, relative_path, source_url, title, http_status, \
                completeness, captured_at, expires_at, byte_size, sha256 \
         FROM artifacts WHERE id = ?1 AND workspace_id = ?2 AND profile_id = ?3 \
           AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    )
    .bind(&evidence_id)
    .bind(&workspace_id)
    .bind(&profile_id)
    .fetch_optional(database.pool())
    .await?
    .ok_or(EvidenceError::EvidenceNotFound)?;
    let evidence_dir = ensure_evidence_dir(app_data_dir)?;
    let image_path = checked_image_path(&evidence_dir, &row.relative_path)?;
    let metadata = fs::symlink_metadata(&image_path).map_err(|error| {
        if error.kind() == io::ErrorKind::NotFound {
            EvidenceError::FileUnavailable
        } else {
            EvidenceError::StorageUnavailable
        }
    })?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(EvidenceError::FileUnavailable);
    }
    if metadata.len() != row.byte_size as u64 || metadata.len() > MAX_SCREENSHOT_BYTES as u64 {
        return Err(EvidenceError::CorruptFile);
    }
    let bytes = fs::read(&image_path).map_err(|_| EvidenceError::FileUnavailable)?;
    validate_png_bytes(&bytes).map_err(|_| EvidenceError::CorruptFile)?;
    if hex_digest(&bytes) != row.sha256 {
        return Err(EvidenceError::CorruptFile);
    }
    Ok(format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
}

pub(crate) async fn delete_profile_evidence(
    database: &Database,
    app_data_dir: &Path,
    profile_id: &str,
    evidence_id: &str,
) -> Result<EvidenceDeleteResult, EvidenceError> {
    let profile_id = validate_profile_id(profile_id)?;
    let evidence_id = validate_evidence_id(evidence_id)?;
    let mut transaction = database.pool().begin().await?;
    let workspace_id = selected_workspace_id(&mut transaction).await?;
    profile_status(&mut transaction, &workspace_id, &profile_id).await?;
    let exists: Option<String> = sqlx::query_scalar(
        "SELECT id FROM artifacts WHERE id = ?1 AND profile_id = ?2 AND workspace_id = ?3",
    )
    .bind(&evidence_id)
    .bind(&profile_id)
    .bind(&workspace_id)
    .fetch_optional(&mut *transaction)
    .await?;
    if exists.is_none() {
        return Err(EvidenceError::EvidenceNotFound);
    }
    sqlx::query("DELETE FROM artifacts WHERE id = ?1 AND profile_id = ?2 AND workspace_id = ?3")
        .bind(&evidence_id)
        .bind(&profile_id)
        .bind(&workspace_id)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;

    let _ = drain_cleanup_queue(database, app_data_dir).await;
    let relative_path = format!("{evidence_id}.png");
    let cleanup_pending = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM artifact_cleanup_queue WHERE relative_path = ?1)",
    )
    .bind(relative_path)
    .fetch_one(database.pool())
    .await
    .unwrap_or(true);
    Ok(EvidenceDeleteResult { cleanup_pending })
}

pub(crate) async fn cleanup_expired_and_retry(
    database: &Database,
    app_data_dir: &Path,
) -> Result<(), EvidenceError> {
    sqlx::query("DELETE FROM artifacts WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")
        .execute(database.pool())
        .await?;
    drain_cleanup_queue(database, app_data_dir).await
}

async fn drain_cleanup_queue(
    database: &Database,
    app_data_dir: &Path,
) -> Result<(), EvidenceError> {
    let evidence_dir = ensure_evidence_dir(app_data_dir)?;
    let queued: Vec<String> = sqlx::query_scalar(
        "SELECT relative_path FROM artifact_cleanup_queue ORDER BY queued_at, relative_path",
    )
    .fetch_all(database.pool())
    .await?;
    for relative_path in queued {
        let artifact_exists: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM artifacts WHERE relative_path = ?1)")
                .bind(&relative_path)
                .fetch_one(database.pool())
                .await?;
        if artifact_exists {
            // A commit response can be ambiguous; never unlink bytes still referenced by metadata.
            sqlx::query("DELETE FROM artifact_cleanup_queue WHERE relative_path = ?1")
                .bind(relative_path)
                .execute(database.pool())
                .await?;
            continue;
        }
        let Ok(image_path) = checked_image_path(&evidence_dir, &relative_path) else {
            continue;
        };
        let removed = match fs::symlink_metadata(&image_path) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => true,
            Err(_) => false,
            Ok(metadata) if metadata.is_dir() && !metadata.file_type().is_symlink() => false,
            Ok(_) => fs::remove_file(&image_path).is_ok(),
        };
        if removed {
            sqlx::query("DELETE FROM artifact_cleanup_queue WHERE relative_path = ?1")
                .bind(relative_path)
                .execute(database.pool())
                .await?;
        }
    }
    Ok(())
}

async fn cleanup_uncommitted_file(database: &Database, evidence_dir: &Path, relative_path: &str) {
    let queued = sqlx::query(
        "INSERT OR IGNORE INTO artifact_cleanup_queue(relative_path, queued_at) \
         VALUES (?1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    )
    .bind(relative_path)
    .execute(database.pool())
    .await
    .is_ok();
    if queued {
        let _ = drain_cleanup_queue(database, evidence_dir.parent().unwrap_or(evidence_dir)).await;
    } else if let Ok(path) = checked_image_path(evidence_dir, relative_path) {
        let _ = fs::remove_file(path);
    }
}

async fn selected_workspace_id(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<String, EvidenceError> {
    sqlx::query_scalar::<_, String>(
        "SELECT json_extract(value_json, '$') FROM app_metadata \
         WHERE key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(EvidenceError::NoWorkspaceSelected)
}

async fn selected_workspace_id_pool(database: &Database) -> Result<String, EvidenceError> {
    sqlx::query_scalar::<_, String>(
        "SELECT json_extract(value_json, '$') FROM app_metadata \
         WHERE key = 'selected_workspace_id'",
    )
    .fetch_optional(database.pool())
    .await?
    .ok_or(EvidenceError::NoWorkspaceSelected)
}

async fn profile_status(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
    profile_id: &str,
) -> Result<String, EvidenceError> {
    sqlx::query_scalar::<_, String>(
        "SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(profile_id)
    .bind(workspace_id)
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(EvidenceError::ProfileNotFound)
}

async fn profile_status_pool(
    database: &Database,
    workspace_id: &str,
    profile_id: &str,
) -> Result<String, EvidenceError> {
    sqlx::query_scalar::<_, String>(
        "SELECT status FROM profiles WHERE id = ?1 AND workspace_id = ?2",
    )
    .bind(profile_id)
    .bind(workspace_id)
    .fetch_optional(database.pool())
    .await?
    .ok_or(EvidenceError::ProfileNotFound)
}

fn validate_profile_id(value: &str) -> Result<String, EvidenceError> {
    validate_uuid_text(value).map_err(|_| EvidenceError::InvalidProfileReference)
}

fn validate_evidence_id(value: &str) -> Result<String, EvidenceError> {
    validate_uuid_text(value).map_err(|_| EvidenceError::InvalidEvidenceReference)
}

fn validate_uuid_text(value: &str) -> Result<String, ()> {
    let parsed = Uuid::parse_str(value).map_err(|_| ())?;
    if parsed.to_string() != value {
        return Err(());
    }
    Ok(value.to_owned())
}

fn validate_png_bytes(bytes: &[u8]) -> Result<(u32, u32), EvidenceError> {
    if bytes.is_empty() || bytes.len() > MAX_SCREENSHOT_BYTES {
        return Err(EvidenceError::InvalidImage);
    }
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    decoder.set_ignore_text_chunk(true);
    decoder.set_ignore_iccp_chunk(true);
    let limits = png::Limits {
        bytes: MAX_DECODE_BYTES,
    };
    decoder.set_limits(limits);
    let mut reader = decoder
        .read_info()
        .map_err(|_| EvidenceError::InvalidImage)?;
    let width = reader.info().width;
    let height = reader.info().height;
    if width == 0 || height == 0 || width > MAX_SCREENSHOT_WIDTH || height > MAX_SCREENSHOT_HEIGHT {
        return Err(EvidenceError::InvalidImage);
    }
    let output_size = reader
        .output_buffer_size()
        .filter(|size| *size <= MAX_DECODE_BYTES)
        .ok_or(EvidenceError::InvalidImage)?;
    let mut output = vec![0; output_size];
    reader
        .next_frame(&mut output)
        .map_err(|_| EvidenceError::InvalidImage)?;
    Ok((width, height))
}

fn redact_source_url(value: &str) -> Result<String, EvidenceError> {
    let mut url =
        browser::validate_read_url(value).map_err(|_| EvidenceError::UnsupportedSource)?;
    let retained: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(key, _)| !is_sensitive_query_key(key))
        .map(|(key, value)| (key.into_owned(), value.into_owned()))
        .collect();
    url.set_query(None);
    if !retained.is_empty() {
        url.query_pairs_mut().extend_pairs(retained);
    }
    url.set_fragment(None);
    let output = url.to_string();
    if output.len() > MAX_SOURCE_URL_BYTES {
        return Err(EvidenceError::UnsupportedSource);
    }
    Ok(output)
}

pub(crate) fn is_sensitive_query_key(key: &str) -> bool {
    let key = key.to_ascii_lowercase();
    [
        "token",
        "secret",
        "password",
        "credential",
        "jwt",
        "bearer",
        "ticket",
        "signature",
        "auth",
        "api_key",
        "api-key",
        "apikey",
        "session",
        "code",
        "state",
    ]
    .iter()
    .any(|needle| key.contains(needle))
}

fn hex_digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn ensure_evidence_dir(app_data_dir: &Path) -> Result<PathBuf, EvidenceError> {
    fs::create_dir_all(app_data_dir).map_err(|_| EvidenceError::StorageUnavailable)?;
    let app_root = fs::canonicalize(app_data_dir).map_err(|_| EvidenceError::StorageUnavailable)?;
    let evidence_dir = app_root.join("evidence");
    match fs::create_dir(&evidence_dir) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
        Err(_) => return Err(EvidenceError::StorageUnavailable),
    }
    let metadata =
        fs::symlink_metadata(&evidence_dir).map_err(|_| EvidenceError::StorageUnavailable)?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err(EvidenceError::StorageUnavailable);
    }
    let canonical =
        fs::canonicalize(&evidence_dir).map_err(|_| EvidenceError::StorageUnavailable)?;
    if canonical.parent() != Some(app_root.as_path()) {
        return Err(EvidenceError::StorageUnavailable);
    }
    set_owner_only_dir(&canonical)?;
    Ok(canonical)
}

fn checked_image_path(evidence_dir: &Path, relative_path: &str) -> Result<PathBuf, EvidenceError> {
    if !valid_generated_png_name(relative_path) {
        return Err(EvidenceError::StorageUnavailable);
    }
    let path = evidence_dir.join(relative_path);
    if path.parent() != Some(evidence_dir) {
        return Err(EvidenceError::StorageUnavailable);
    }
    if let Ok(metadata) = fs::symlink_metadata(&path)
        && metadata.file_type().is_symlink()
    {
        return Err(EvidenceError::FileUnavailable);
    }
    Ok(path)
}

fn valid_generated_png_name(value: &str) -> bool {
    let Some(id) = value.strip_suffix(".png") else {
        return false;
    };
    validate_uuid_text(id).is_ok() && value.len() == 40
}

#[cfg(test)]
async fn write_managed_evidence_file_with<F>(
    database: &Database,
    evidence_dir: &Path,
    relative_path: &str,
    bytes: &[u8],
    set_permissions: F,
) -> Result<(), EvidenceError>
where
    F: FnOnce(&Path) -> Result<(), EvidenceError>,
{
    let image_path = checked_image_path(evidence_dir, relative_path)?;
    if let Err(error) = write_private_file_with_permissions(&image_path, bytes, set_permissions) {
        cleanup_uncommitted_file(database, evidence_dir, relative_path).await;
        return Err(error);
    }
    Ok(())
}

fn write_private_file_with_permissions<F>(
    path: &Path,
    bytes: &[u8],
    set_permissions: F,
) -> Result<(), EvidenceError>
where
    F: FnOnce(&Path) -> Result<(), EvidenceError>,
{
    use std::fs::OpenOptions;
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(path)
        .map_err(|_| EvidenceError::StorageUnavailable)?;
    if file.write_all(bytes).is_err() || file.sync_all().is_err() {
        drop(file);
        let _ = fs::remove_file(path);
        return Err(EvidenceError::StorageUnavailable);
    }
    set_permissions(path)?;
    Ok(())
}

fn set_owner_only_dir(path: &Path) -> Result<(), EvidenceError> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))
            .map_err(|_| EvidenceError::StorageUnavailable)?;
    }
    Ok(())
}

fn set_owner_only_file(path: &Path) -> Result<(), EvidenceError> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))
            .map_err(|_| EvidenceError::StorageUnavailable)?;
    }
    Ok(())
}

fn image_file_available(evidence_dir: &Path, relative_path: &str, byte_size: i64) -> bool {
    let Ok(path) = checked_image_path(evidence_dir, relative_path) else {
        return false;
    };
    fs::symlink_metadata(path)
        .is_ok_and(|metadata| metadata.is_file() && metadata.len() == byte_size as u64)
}

impl EvidenceRow {
    fn into_summary(self, available: bool) -> EvidenceSummary {
        EvidenceSummary {
            id: self.id,
            profile_id: self.profile_id,
            source_url: self.source_url,
            title: self.title,
            http_status: self
                .http_status
                .and_then(|status| u16::try_from(status).ok()),
            completeness: self.completeness,
            captured_at: self.captured_at,
            expires_at: self.expires_at,
            byte_size: self.byte_size.max(0) as u64,
            available,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        EvidenceError, MAX_PROFILE_EVIDENCE, capture_profile_evidence, cleanup_expired_and_retry,
        delete_profile_evidence, get_profile_evidence_data_uri, list_profile_evidence,
        redact_source_url, validate_png_bytes, write_managed_evidence_file_with,
    };
    use crate::{
        browser::{BrowserPageCompleteness, BrowserScreenshotResult},
        database::Database,
        profiles, workspace,
    };
    use base64::{Engine as _, engine::general_purpose::STANDARD};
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
                .expect("clock is after Unix epoch")
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "social-agent-studio-evidence-{label}-{}-{nonce}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("create isolated evidence test directory");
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

    fn fixture_png() -> Vec<u8> {
        let mut bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut bytes, 1, 1);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            let mut writer = encoder.write_header().expect("write fixture PNG header");
            writer
                .write_image_data(&[12, 34, 56, 255])
                .expect("write fixture PNG pixels");
        }
        bytes
    }

    fn screenshot() -> BrowserScreenshotResult {
        BrowserScreenshotResult {
            source_url: "https://www.facebook.com/post?access_token=hidden&story_fbid=9#private"
                .into(),
            title: "Fixture page".into(),
            captured_at: "2026-12-11T00:00:00.000Z".into(),
            http_status: Some(200),
            completeness: BrowserPageCompleteness::Complete,
            warnings: Vec::new(),
            mime_type: "image/png".into(),
            png_base64: STANDARD.encode(fixture_png()),
        }
    }

    async fn setup(label: &str) -> (TempDirectory, Database, String, String) {
        let temp = TempDirectory::new(label);
        let database = Database::open(temp.path().join("data.sqlite3"))
            .await
            .expect("open evidence fixture database");
        let workspace = workspace::create_workspace(&database, "Evidence", "UTC", "en")
            .await
            .expect("create evidence workspace");
        let profile = profiles::create_profile(&database, "Evidence profile")
            .await
            .expect("create evidence profile");
        (temp, database, workspace.id, profile.id)
    }

    #[test]
    fn validates_png_signature_dimensions_and_byte_limit() {
        let png = fixture_png();
        assert_eq!(validate_png_bytes(&png), Ok((1, 1)));

        let mut invalid_signature = png.clone();
        invalid_signature[0] = 0;
        assert!(validate_png_bytes(&invalid_signature).is_err());

        let mut oversized = png;
        oversized[16..20].copy_from_slice(&1_921_u32.to_be_bytes());
        assert!(validate_png_bytes(&oversized).is_err());
        assert!(validate_png_bytes(&vec![0_u8; 8 * 1024 * 1024 + 1]).is_err());
    }

    #[test]
    fn redacts_sensitive_source_query_values_and_fragment() {
        assert_eq!(
            redact_source_url(
                "https://www.facebook.com/post?story_fbid=9&access_token=hidden&code=oauth&state=csrf&apiKey=key-value#private"
            )
            .expect("redact source"),
            "https://www.facebook.com/post?story_fbid=9"
        );
        assert_eq!(
            redact_source_url("https://unsupported.invalid/path"),
            Err(EvidenceError::UnsupportedSource)
        );
    }

    #[test]
    fn permission_failure_queues_and_removes_partial_evidence_file() {
        tauri::async_runtime::block_on(async {
            let (temp, database, _workspace_id, _profile_id) = setup("file-permissions").await;
            let app_data_dir = temp.path().join("app-data");
            let evidence_dir = super::ensure_evidence_dir(&app_data_dir)
                .expect("create private evidence directory");
            let relative_path = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png";
            let result = write_managed_evidence_file_with(
                &database,
                &evidence_dir,
                relative_path,
                &fixture_png(),
                |_| Err(EvidenceError::StorageUnavailable),
            )
            .await;
            assert_eq!(result, Err(EvidenceError::StorageUnavailable));
            assert!(!evidence_dir.join(relative_path).exists());
            let queued: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM artifact_cleanup_queue")
                .fetch_one(database.pool())
                .await
                .expect("read orphan cleanup queue");
            assert_eq!(queued, 0);
        });
    }

    #[test]
    fn persists_private_profile_evidence_and_verifies_preview_hash_after_restart() {
        tauri::async_runtime::block_on(async {
            let (temp, database, _workspace_id, profile_id) = setup("persist").await;
            let data_dir = temp.path().join("app-data");
            let saved = capture_profile_evidence(&database, &data_dir, &profile_id, screenshot())
                .await
                .expect("store local evidence");
            assert!(saved.available);
            assert_eq!(
                saved.source_url,
                "https://www.facebook.com/post?story_fbid=9"
            );

            let image = get_profile_evidence_data_uri(&database, &data_dir, &profile_id, &saved.id)
                .await
                .expect("read verified preview");
            assert!(image.starts_with("data:image/png;base64,"));

            let stored_path = data_dir.join("evidence").join(format!("{}.png", saved.id));
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                assert_eq!(
                    fs::metadata(data_dir.join("evidence"))
                        .unwrap()
                        .permissions()
                        .mode()
                        & 0o777,
                    0o700
                );
                assert_eq!(
                    fs::metadata(&stored_path).unwrap().permissions().mode() & 0o777,
                    0o600
                );
            }

            database.pool().close().await;
            let reopened = Database::open(temp.path().join("data.sqlite3"))
                .await
                .expect("reopen evidence database");
            let items = list_profile_evidence(&reopened, &data_dir, &profile_id)
                .await
                .expect("list evidence after restart");
            assert_eq!(items.len(), 1);
            assert_eq!(items[0].id, saved.id);
            assert!(items[0].available);

            let pristine = fs::read(&stored_path).expect("read saved screenshot");
            fs::remove_file(&stored_path).expect("simulate missing screenshot");
            let missing_items = list_profile_evidence(&reopened, &data_dir, &profile_id)
                .await
                .expect("list evidence with missing screenshot");
            assert!(!missing_items[0].available);
            assert_eq!(
                get_profile_evidence_data_uri(&reopened, &data_dir, &profile_id, &saved.id).await,
                Err(EvidenceError::FileUnavailable)
            );
            fs::write(&stored_path, pristine).expect("restore saved screenshot");

            let mut corrupted = fs::read(&stored_path).expect("read screenshot");
            let last = corrupted.len() - 1;
            corrupted[last] ^= 1;
            fs::write(&stored_path, corrupted).expect("tamper screenshot fixture");
            assert_eq!(
                get_profile_evidence_data_uri(&reopened, &data_dir, &profile_id, &saved.id).await,
                Err(EvidenceError::CorruptFile)
            );
        });
    }

    #[test]
    fn selected_workspace_scope_and_failed_unlink_are_reconciled() {
        tauri::async_runtime::block_on(async {
            let (temp, database, _workspace_id, profile_id) = setup("cleanup").await;
            let data_dir = temp.path().join("app-data");
            let saved = capture_profile_evidence(&database, &data_dir, &profile_id, screenshot())
                .await
                .expect("store local evidence");
            let image_path = data_dir.join("evidence").join(format!("{}.png", saved.id));
            fs::remove_file(&image_path)
                .expect("remove screenshot before simulated unlink failure");
            fs::create_dir(&image_path).expect("create non-file obstruction");

            let deleted = delete_profile_evidence(&database, &data_dir, &profile_id, &saved.id)
                .await
                .expect("delete metadata and queue blocked unlink");
            assert!(deleted.cleanup_pending);
            assert!(
                list_profile_evidence(&database, &data_dir, &profile_id)
                    .await
                    .expect("list after delete")
                    .is_empty()
            );
            let queued: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM artifact_cleanup_queue")
                .fetch_one(database.pool())
                .await
                .expect("count queued cleanup");
            assert_eq!(queued, 1);

            fs::remove_dir(&image_path).expect("remove simulated obstruction");
            cleanup_expired_and_retry(&database, &data_dir)
                .await
                .expect("retry managed cleanup");
            let queued: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM artifact_cleanup_queue")
                .fetch_one(database.pool())
                .await
                .expect("count completed cleanup");
            assert_eq!(queued, 0);

            workspace::create_workspace(&database, "Other workspace", "UTC", "en")
                .await
                .expect("select another workspace");
            assert_eq!(
                list_profile_evidence(&database, &data_dir, &profile_id).await,
                Err(EvidenceError::ProfileNotFound)
            );
        });
    }

    #[test]
    fn profile_cascade_queues_managed_files_and_expiry_prunes_rows() {
        tauri::async_runtime::block_on(async {
            let (temp, database, _workspace_id, profile_id) = setup("cascade-expiry").await;
            let data_dir = temp.path().join("app-data");
            let saved = capture_profile_evidence(&database, &data_dir, &profile_id, screenshot())
                .await
                .expect("store local evidence");
            let image_path = data_dir.join("evidence").join(format!("{}.png", saved.id));

            sqlx::query("DELETE FROM profiles WHERE id = ?1")
                .bind(&profile_id)
                .execute(database.pool())
                .await
                .expect("cascade-delete profile and evidence row");
            let queued: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM artifact_cleanup_queue")
                .fetch_one(database.pool())
                .await
                .expect("count cascade cleanup");
            assert_eq!(queued, 1);
            cleanup_expired_and_retry(&database, &data_dir)
                .await
                .expect("remove cascaded screenshot");
            assert!(!image_path.exists());

            let profile = profiles::create_profile(&database, "Expiry profile")
                .await
                .expect("create profile after cascade");
            let expired = capture_profile_evidence(&database, &data_dir, &profile.id, screenshot())
                .await
                .expect("store expiring evidence");
            sqlx::query(
                "UPDATE artifacts SET captured_at = '1999-12-31T00:00:00.000Z', \
                     expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?1",
            )
            .bind(&expired.id)
            .execute(database.pool())
            .await
            .expect("mark evidence expired");
            assert!(
                list_profile_evidence(&database, &data_dir, &profile.id)
                    .await
                    .expect("prune expired evidence")
                    .is_empty()
            );
            assert!(
                !data_dir
                    .join("evidence")
                    .join(format!("{}.png", expired.id))
                    .exists()
            );

            let second_workspace =
                workspace::create_workspace(&database, "Cascade workspace", "UTC", "en")
                    .await
                    .expect("create workspace for cascade check");
            let workspace_profile =
                profiles::create_profile(&database, "Workspace cascade profile")
                    .await
                    .expect("create profile for workspace cascade check");
            let workspace_saved =
                capture_profile_evidence(&database, &data_dir, &workspace_profile.id, screenshot())
                    .await
                    .expect("store workspace-scoped evidence");
            let workspace_path = data_dir
                .join("evidence")
                .join(format!("{}.png", workspace_saved.id));
            sqlx::query("DELETE FROM workspaces WHERE id = ?1")
                .bind(&second_workspace.id)
                .execute(database.pool())
                .await
                .expect("cascade-delete workspace and profile evidence");
            let queued: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM artifact_cleanup_queue")
                .fetch_one(database.pool())
                .await
                .expect("count workspace cascade cleanup");
            assert_eq!(queued, 1);
            cleanup_expired_and_retry(&database, &data_dir)
                .await
                .expect("remove workspace-cascaded screenshot");
            assert!(!workspace_path.exists());
        });
    }

    #[test]
    fn profile_capture_quota_is_enforced() {
        tauri::async_runtime::block_on(async {
            let (temp, database, _workspace_id, profile_id) = setup("quota").await;
            let data_dir = temp.path().join("app-data");
            for _ in 0..MAX_PROFILE_EVIDENCE {
                capture_profile_evidence(&database, &data_dir, &profile_id, screenshot())
                    .await
                    .expect("store evidence under quota");
            }
            assert_eq!(
                capture_profile_evidence(&database, &data_dir, &profile_id, screenshot()).await,
                Err(EvidenceError::LimitReached)
            );
        });
    }
}
