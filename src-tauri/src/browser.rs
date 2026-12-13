use crate::network_proxy::ProxyRelay;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    io::{self, BufRead, BufReader, BufWriter, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};
#[cfg(not(debug_assertions))]
use tauri::Manager;
#[cfg(not(debug_assertions))]
use tauri::path::BaseDirectory;
use url::Url;
use uuid::Uuid;

const PROTOCOL_VERSION: u32 = 1;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum BrowserStatus {
    Closed,
    Running,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BrowserError {
    InvalidProfileReference,
    InvalidUrl,
    ProfileArchived,
    ProfileNotRunning,
    ProfileBusy,
    ProfileNotOwned,
    WorkerInputBlocked,
    UnsafeDirectory,
    DirectoryUnavailable,
    RuntimeUnavailable,
    SidecarUnavailable,
    Protocol,
    TimedOut,
    LaunchFailed,
    ScreenshotLimit,
    ScreenshotFailed,
    OperationFailed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum BrowserPageCompleteness {
    Complete,
    Partial,
    Empty,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum BrowserContentTrust {
    Untrusted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum BrowserPageWarning {
    UnsupportedRedirect,
    UnsupportedSource,
    RedirectLimit,
    NavigationTimeout,
    NavigationFailed,
    ResponseTooLarge,
    HttpErrorStatus,
    BodyMissing,
    BodyUnavailable,
    TextTruncated,
    SnapshotUnavailable,
    SnapshotTruncated,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BrowserNavigationResult {
    pub requested_url: String,
    pub source_url: String,
    pub title: String,
    pub captured_at: String,
    pub http_status: Option<u16>,
    pub completeness: BrowserPageCompleteness,
    pub warnings: Vec<BrowserPageWarning>,
    pub content_trust: BrowserContentTrust,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BrowserReadResult {
    pub source_url: String,
    pub title: String,
    pub captured_at: String,
    pub http_status: Option<u16>,
    pub visible_text: String,
    pub completeness: BrowserPageCompleteness,
    pub warnings: Vec<BrowserPageWarning>,
    pub content_trust: BrowserContentTrust,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BrowserSnapshotResult {
    pub source_url: String,
    pub title: String,
    pub captured_at: String,
    pub http_status: Option<u16>,
    pub aria_snapshot: String,
    pub completeness: BrowserPageCompleteness,
    pub warnings: Vec<BrowserPageWarning>,
    pub content_trust: BrowserContentTrust,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BrowserScreenshotResult {
    pub source_url: String,
    pub title: String,
    pub captured_at: String,
    pub http_status: Option<u16>,
    pub completeness: BrowserPageCompleteness,
    pub warnings: Vec<BrowserPageWarning>,
    pub mime_type: String,
    pub png_base64: String,
}

#[derive(Clone)]
pub(crate) struct BrowserRuntime(Arc<BrowserRuntimeInner>);

struct BrowserRuntimeInner {
    paths: Option<RuntimePaths>,
    client: Mutex<Option<SidecarClient>>,
    relays: Mutex<HashMap<String, ProxyRelay>>,
    proxy_routes: Mutex<HashMap<String, Option<(String, i64)>>>,
    extension_assignments: Mutex<HashMap<String, Vec<String>>>,
    launch_lock: Mutex<()>,
}

pub(crate) struct ProxyRoute {
    relay: ProxyRelay,
    config_id: String,
    revision: i64,
}

impl ProxyRoute {
    pub(crate) fn new(relay: ProxyRelay, config_id: String, revision: i64) -> Self {
        Self {
            relay,
            config_id,
            revision,
        }
    }

    fn identity(&self) -> (String, i64) {
        (self.config_id.clone(), self.revision)
    }
}

#[derive(Debug, Clone)]
struct RuntimePaths {
    root: PathBuf,
    node: PathBuf,
    worker: PathBuf,
    playwright_core: PathBuf,
    browsers: PathBuf,
}

struct SidecarClient {
    child: Child,
    stdin: BufWriter<std::process::ChildStdin>,
    responses: mpsc::Receiver<Result<Value, ()>>,
    next_id: u64,
    profile_root: PathBuf,
    extension_root: PathBuf,
}

#[derive(Debug, Deserialize)]
struct RpcResponse {
    id: Option<u64>,
    version: Option<u32>,
    result: Option<Value>,
    error: Option<RpcFailure>,
}

#[derive(Debug, Deserialize)]
struct RpcFailure {
    code: String,
}

impl BrowserRuntime {
    fn from_root(root: Option<&Path>) -> Self {
        let paths = root.and_then(|root| RuntimePaths::from_root(root).ok());
        Self(Arc::new(BrowserRuntimeInner {
            paths,
            client: Mutex::new(None),
            relays: Mutex::new(HashMap::new()),
            proxy_routes: Mutex::new(HashMap::new()),
            extension_assignments: Mutex::new(HashMap::new()),
            launch_lock: Mutex::new(()),
        }))
    }

    pub(crate) fn from_app(app: &tauri::AppHandle) -> Self {
        #[cfg(debug_assertions)]
        {
            let _ = app;
            let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("runtime-generated");
            Self::from_root(Some(&root))
        }
        #[cfg(not(debug_assertions))]
        {
            let root = app
                .path()
                .resolve("runtime-generated", BaseDirectory::Resource)
                .ok();
            Self::from_root(root.as_deref())
        }
    }

    pub(crate) fn launch_profile(
        &self,
        profile_root: &Path,
        profile_id: &str,
        storage_key: &str,
        proxy_route: Option<ProxyRoute>,
        extension_hashes: &[String],
        extension_root: &Path,
    ) -> Result<BrowserStatus, BrowserError> {
        validate_uuid(profile_id)?;
        validate_uuid(storage_key)?;
        let _launch_guard = self
            .0
            .launch_lock
            .lock()
            .map_err(|_| BrowserError::OperationFailed)?;
        let proxy_route_identity = proxy_route.as_ref().map(ProxyRoute::identity);
        let mut extension_assignment_identity = extension_hashes.to_vec();
        extension_assignment_identity.sort_unstable();
        if self.get_profile_status(profile_id)? == BrowserStatus::Running {
            let unchanged_route = self
                .0
                .proxy_routes
                .lock()
                .map_err(|_| BrowserError::OperationFailed)?
                .get(profile_id)
                .is_some_and(|active| active == &proxy_route_identity);
            let unchanged_extensions = self
                .0
                .extension_assignments
                .lock()
                .map_err(|_| BrowserError::OperationFailed)?
                .get(profile_id)
                .is_some_and(|active| active == &extension_assignment_identity);
            if unchanged_route && unchanged_extensions {
                return Ok(BrowserStatus::Running);
            }
            self.close_profile(profile_id)?;
        }
        let root = profile_root
            .canonicalize()
            .map_err(|_| BrowserError::DirectoryUnavailable)?;
        let proxy_server = proxy_route.as_ref().map(|route| route.relay.server_url());
        let mut params = json!({ "profileId": profile_id, "storageKey": storage_key });
        params["extensionHashes"] = json!(extension_assignment_identity);
        if let Some(proxy_server) = &proxy_server {
            params["proxyServer"] = json!(proxy_server);
            let (username, password) = proxy_route
                .as_ref()
                .map(|route| route.relay.relay_credentials())
                .ok_or(BrowserError::OperationFailed)?;
            params["proxyUsername"] = json!(username);
            params["proxyPassword"] = json!(password);
        }
        let extension_root = resolve_extension_root(extension_root)?;
        let result = self.request(
            Some(&root),
            Some(&extension_root),
            "launch_profile",
            params,
            true,
        );
        match result {
            Ok(BrowserStatus::Running) => {
                let mut relays = self
                    .0
                    .relays
                    .lock()
                    .map_err(|_| BrowserError::OperationFailed)?;
                if let Some(route) = proxy_route {
                    relays.insert(profile_id.to_owned(), route.relay);
                } else {
                    relays.remove(profile_id);
                }
                self.0
                    .proxy_routes
                    .lock()
                    .map_err(|_| BrowserError::OperationFailed)?
                    .insert(profile_id.to_owned(), proxy_route_identity);
                self.0
                    .extension_assignments
                    .lock()
                    .map_err(|_| BrowserError::OperationFailed)?
                    .insert(profile_id.to_owned(), extension_assignment_identity);
                Ok(BrowserStatus::Running)
            }
            Ok(status) => Ok(status),
            Err(error) => Err(error),
        }
    }

    pub(crate) fn close_profile(&self, profile_id: &str) -> Result<BrowserStatus, BrowserError> {
        validate_uuid(profile_id)?;
        let status = self.request(
            None,
            None,
            "close_profile",
            json!({ "profileId": profile_id }),
            false,
        )?;
        if status == BrowserStatus::Closed {
            self.0
                .relays
                .lock()
                .map_err(|_| BrowserError::OperationFailed)?
                .remove(profile_id);
            self.0
                .proxy_routes
                .lock()
                .map_err(|_| BrowserError::OperationFailed)?
                .remove(profile_id);
            self.0
                .extension_assignments
                .lock()
                .map_err(|_| BrowserError::OperationFailed)?
                .remove(profile_id);
        }
        Ok(status)
    }

    pub(crate) fn get_profile_status(
        &self,
        profile_id: &str,
    ) -> Result<BrowserStatus, BrowserError> {
        validate_uuid(profile_id)?;
        let status = self.request(
            None,
            None,
            "get_profile_status",
            json!({ "profileId": profile_id }),
            false,
        )?;
        if status == BrowserStatus::Closed {
            self.0
                .relays
                .lock()
                .map_err(|_| BrowserError::OperationFailed)?
                .remove(profile_id);
            self.0
                .proxy_routes
                .lock()
                .map_err(|_| BrowserError::OperationFailed)?
                .remove(profile_id);
            self.0
                .extension_assignments
                .lock()
                .map_err(|_| BrowserError::OperationFailed)?
                .remove(profile_id);
        }
        Ok(status)
    }

    pub(crate) fn navigate_profile_page(
        &self,
        profile_id: &str,
        url: &str,
    ) -> Result<BrowserNavigationResult, BrowserError> {
        validate_uuid(profile_id)?;
        let url = validate_read_url(url)?.to_string();
        self.request_page_result("navigate", json!({ "profileId": profile_id, "url": url }))
    }

    pub(crate) fn read_profile_page(
        &self,
        profile_id: &str,
    ) -> Result<BrowserReadResult, BrowserError> {
        validate_uuid(profile_id)?;
        self.request_page_result("read", json!({ "profileId": profile_id }))
    }

    pub(crate) fn snapshot_profile_page(
        &self,
        profile_id: &str,
    ) -> Result<BrowserSnapshotResult, BrowserError> {
        validate_uuid(profile_id)?;
        self.request_page_result("snapshot", json!({ "profileId": profile_id }))
    }

    pub(crate) fn capture_profile_screenshot(
        &self,
        profile_id: &str,
    ) -> Result<BrowserScreenshotResult, BrowserError> {
        validate_uuid(profile_id)?;
        self.request_page_result("capture", json!({ "profileId": profile_id }))
    }

    fn request_page_result<T: for<'de> Deserialize<'de>>(
        &self,
        method: &str,
        params: Value,
    ) -> Result<T, BrowserError> {
        let response = self.request_value(None, None, method, params, false)?;
        let Some(response) = response else {
            return Err(BrowserError::ProfileNotRunning);
        };
        serde_json::from_value(response).map_err(|_| BrowserError::Protocol)
    }

    fn request(
        &self,
        profile_root: Option<&Path>,
        extension_root: Option<&Path>,
        method: &str,
        params: Value,
        start_if_missing: bool,
    ) -> Result<BrowserStatus, BrowserError> {
        let response = self.request_value(
            profile_root,
            extension_root,
            method,
            params,
            start_if_missing,
        )?;
        let Some(response) = response else {
            return Ok(BrowserStatus::Closed);
        };
        match response.get("state").and_then(Value::as_str) {
            Some("closed") => Ok(BrowserStatus::Closed),
            Some("running") => Ok(BrowserStatus::Running),
            _ => Err(BrowserError::Protocol),
        }
    }

    fn request_value(
        &self,
        profile_root: Option<&Path>,
        extension_root: Option<&Path>,
        method: &str,
        params: Value,
        start_if_missing: bool,
    ) -> Result<Option<Value>, BrowserError> {
        let mut guard = self
            .0
            .client
            .lock()
            .map_err(|_| BrowserError::OperationFailed)?;
        if guard.is_none() && !start_if_missing {
            return Ok(None);
        }
        if guard.is_none() {
            let paths = self
                .0
                .paths
                .as_ref()
                .ok_or(BrowserError::RuntimeUnavailable)?;
            let profile_root = profile_root.ok_or(BrowserError::DirectoryUnavailable)?;
            let extension_root = extension_root.ok_or(BrowserError::DirectoryUnavailable)?;
            *guard = Some(SidecarClient::spawn(paths, profile_root, extension_root)?);
        }
        let client = guard.as_mut().ok_or(BrowserError::SidecarUnavailable)?;
        if let Some(profile_root) = profile_root
            && client.profile_root != profile_root
        {
            return Err(BrowserError::DirectoryUnavailable);
        }
        if let Some(extension_root) = extension_root
            && client.extension_root != resolve_extension_root(extension_root)?
        {
            return Err(BrowserError::DirectoryUnavailable);
        }
        client.request_value(method, params).map(Some)
    }
}

impl Drop for BrowserRuntimeInner {
    fn drop(&mut self) {
        if let Ok(client) = self.client.get_mut()
            && let Some(mut client) = client.take()
        {
            client.shutdown();
        }
    }
}

impl RuntimePaths {
    fn from_root(root: &Path) -> Result<Self, BrowserError> {
        let root = root
            .canonicalize()
            .map_err(|_| BrowserError::RuntimeUnavailable)?;
        let marker: Value = serde_json::from_slice(
            &fs::read(root.join("runtime.json")).map_err(|_| BrowserError::RuntimeUnavailable)?,
        )
        .map_err(|_| BrowserError::RuntimeUnavailable)?;
        if marker.get("target").and_then(Value::as_str) != Some("aarch64-apple-darwin")
            || marker.get("playwright").and_then(Value::as_str) != Some("1.65.0")
            || marker.get("browser").and_then(Value::as_str) != Some("bundled-chromium")
        {
            return Err(BrowserError::RuntimeUnavailable);
        }
        let executable_relative = marker
            .get("chromiumExecutable")
            .and_then(Value::as_str)
            .ok_or(BrowserError::RuntimeUnavailable)?;
        let executable_relative = Path::new(executable_relative);
        if executable_relative.is_absolute()
            || executable_relative
                .components()
                .any(|component| matches!(component, std::path::Component::ParentDir))
        {
            return Err(BrowserError::RuntimeUnavailable);
        }
        let chromium_executable = root.join(executable_relative);
        let paths = Self {
            node: root.join("node/bin/node"),
            worker: root.join("sidecar/worker.mjs"),
            playwright_core: root.join("sidecar/node_modules/playwright-core/index.mjs"),
            browsers: root.join("browsers"),
            root,
        };
        if !paths.node.is_file()
            || !paths.worker.is_file()
            || !paths.playwright_core.is_file()
            || !paths.browsers.is_dir()
            || !chromium_executable.is_file()
        {
            return Err(BrowserError::RuntimeUnavailable);
        }
        Ok(paths)
    }
}

impl SidecarClient {
    fn spawn(
        paths: &RuntimePaths,
        profile_root: &Path,
        extension_root: &Path,
    ) -> Result<Self, BrowserError> {
        let profile_root = profile_root
            .canonicalize()
            .map_err(|_| BrowserError::DirectoryUnavailable)?;
        let extension_root = resolve_extension_root(extension_root)?;
        let mut command = Command::new(&paths.node);
        command
            .arg(&paths.worker)
            .current_dir(&paths.root)
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        for name in ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL"] {
            if let Some(value) = std::env::var_os(name) {
                command.env(name, value);
            }
        }
        command
            .env("SOCIAL_AGENT_BROWSER_ROOT", &profile_root)
            .env("SOCIAL_AGENT_EXTENSION_ROOT", &extension_root)
            .env("PLAYWRIGHT_BROWSERS_PATH", &paths.browsers);

        let mut child = command
            .spawn()
            .map_err(|_| BrowserError::SidecarUnavailable)?;
        let stdin = child.stdin.take().ok_or(BrowserError::SidecarUnavailable)?;
        let stdout = child
            .stdout
            .take()
            .ok_or(BrowserError::SidecarUnavailable)?;
        if let Some(stderr) = child.stderr.take() {
            thread::spawn(move || discard_stderr(stderr));
        }

        let (sender, responses) = mpsc::channel();
        thread::spawn(move || read_responses(stdout, sender));
        Ok(Self {
            child,
            stdin: BufWriter::new(stdin),
            responses,
            next_id: 1,
            profile_root,
            extension_root,
        })
    }

    #[cfg(test)]
    fn request(&mut self, method: &str, params: Value) -> Result<BrowserStatus, BrowserError> {
        self.request_with_timeout(method, params, REQUEST_TIMEOUT)
    }

    fn request_with_timeout(
        &mut self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<BrowserStatus, BrowserError> {
        let result = self.request_value_with_timeout(method, params, timeout)?;
        match result.get("state").and_then(Value::as_str) {
            Some("closed") => Ok(BrowserStatus::Closed),
            Some("running") => Ok(BrowserStatus::Running),
            _ => Err(BrowserError::Protocol),
        }
    }

    fn request_value(&mut self, method: &str, params: Value) -> Result<Value, BrowserError> {
        self.request_value_with_timeout(method, params, REQUEST_TIMEOUT)
    }

    fn request_value_with_timeout(
        &mut self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, BrowserError> {
        let id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1).max(1);
        let request = json!({
            "id": id,
            "version": PROTOCOL_VERSION,
            "method": method,
            "params": params,
        });
        serde_json::to_writer(&mut self.stdin, &request).map_err(|_| BrowserError::Protocol)?;
        self.stdin
            .write_all(b"\n")
            .and_then(|()| self.stdin.flush())
            .map_err(|_| BrowserError::SidecarUnavailable)?;

        let deadline = Instant::now() + timeout;
        let response: RpcResponse = loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            let response = self
                .responses
                .recv_timeout(remaining)
                .map_err(|error| match error {
                    mpsc::RecvTimeoutError::Timeout => BrowserError::TimedOut,
                    mpsc::RecvTimeoutError::Disconnected => BrowserError::SidecarUnavailable,
                })?
                .map_err(|()| BrowserError::Protocol)?;
            let response: RpcResponse =
                serde_json::from_value(response).map_err(|_| BrowserError::Protocol)?;
            if response.id == Some(id) {
                break response;
            }
        };
        if response.version != Some(PROTOCOL_VERSION) {
            return Err(BrowserError::Protocol);
        }
        if let Some(error) = response.error {
            return Err(match error.code.as_str() {
                "browser_launch_failed" => BrowserError::LaunchFailed,
                "browser_operation_failed" => BrowserError::OperationFailed,
                "invalid_profile_reference" => BrowserError::InvalidProfileReference,
                "invalid_url" => BrowserError::InvalidUrl,
                "profile_not_running" => BrowserError::ProfileNotRunning,
                "unsupported_source" => BrowserError::InvalidUrl,
                "screenshot_viewport_unsupported" | "screenshot_too_large" => {
                    BrowserError::ScreenshotLimit
                }
                "screenshot_failed" => BrowserError::ScreenshotFailed,
                "profile_identity_conflict" => BrowserError::OperationFailed,
                _ => BrowserError::Protocol,
            });
        }
        response.result.ok_or(BrowserError::Protocol)
    }

    fn shutdown(&mut self) {
        let _ = self.request_with_timeout("shutdown", json!({}), SHUTDOWN_TIMEOUT);
        let deadline = Instant::now() + SHUTDOWN_TIMEOUT;
        loop {
            match self.child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(25)),
                _ => {
                    let _ = self.child.kill();
                    let _ = self.child.wait();
                    break;
                }
            }
        }
    }
}

impl Drop for SidecarClient {
    fn drop(&mut self) {
        if matches!(self.child.try_wait(), Ok(None)) {
            let _ = self.child.kill();
        }
        let _ = self.child.wait();
    }
}

fn read_responses(stdout: std::process::ChildStdout, sender: mpsc::Sender<Result<Value, ()>>) {
    for line in BufReader::new(stdout).lines() {
        let value = line
            .ok()
            .and_then(|line| serde_json::from_str::<Value>(&line).ok())
            .ok_or(());
        if sender.send(value).is_err() {
            break;
        }
    }
}

fn discard_stderr(stderr: std::process::ChildStderr) {
    let _ = io::copy(&mut BufReader::new(stderr), &mut io::sink());
}

pub(crate) fn validate_read_access(
    status: &crate::profile_leases::ProfileLeaseStatus,
) -> Result<(), BrowserError> {
    use crate::profile_leases::{BrowserSessionStatus, ControlMode};

    if status.browser_status == BrowserSessionStatus::Busy {
        return Err(BrowserError::ProfileBusy);
    }
    if status.browser_status != BrowserSessionStatus::Running {
        return Err(BrowserError::ProfileNotRunning);
    }
    if status.owner_label.as_deref() != Some("This app") {
        return Err(BrowserError::ProfileNotOwned);
    }
    if status.control_mode != Some(ControlMode::Worker) {
        return Err(BrowserError::WorkerInputBlocked);
    }
    Ok(())
}

pub(crate) fn validate_read_url(value: &str) -> Result<Url, BrowserError> {
    const SUPPORTED_HOSTS: [&str; 14] = [
        "facebook.com",
        "fb.watch",
        "instagram.com",
        "tiktok.com",
        "youtube.com",
        "youtu.be",
        "threads.net",
        "x.com",
        "twitter.com",
        "reddit.com",
        "redd.it",
        "whatsapp.com",
        "linkedin.com",
        "wordpress.com",
    ];

    if value.len() > 2_048 || value.trim() != value || value.chars().any(char::is_control) {
        return Err(BrowserError::InvalidUrl);
    }
    let parsed = Url::parse(value).map_err(|_| BrowserError::InvalidUrl)?;
    if parsed.scheme() != "https"
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port().is_some_and(|port| port != 443)
    {
        return Err(BrowserError::InvalidUrl);
    }
    let Some(authority) = value
        .split_once("://")
        .map(|(_, rest)| rest.split(['/', '?', '#']).next().unwrap_or_default())
    else {
        return Err(BrowserError::InvalidUrl);
    };
    if authority.contains('@') {
        return Err(BrowserError::InvalidUrl);
    }
    let hostname = parsed
        .host_str()
        .ok_or(BrowserError::InvalidUrl)?
        .to_ascii_lowercase();
    if !SUPPORTED_HOSTS
        .iter()
        .any(|host| hostname == *host || hostname.ends_with(&format!(".{host}")))
    {
        return Err(BrowserError::InvalidUrl);
    }
    Ok(parsed)
}

fn validate_uuid(value: &str) -> Result<(), BrowserError> {
    let parsed = Uuid::parse_str(value).map_err(|_| BrowserError::InvalidProfileReference)?;
    if parsed.hyphenated().to_string() != value {
        return Err(BrowserError::InvalidProfileReference);
    }
    Ok(())
}

fn resolve_extension_root(path: &Path) -> Result<PathBuf, BrowserError> {
    if path.exists() {
        return path
            .canonicalize()
            .map_err(|_| BrowserError::DirectoryUnavailable);
    }
    let parent = path
        .parent()
        .ok_or(BrowserError::DirectoryUnavailable)?
        .canonicalize()
        .map_err(|_| BrowserError::DirectoryUnavailable)?;
    let name = path.file_name().ok_or(BrowserError::DirectoryUnavailable)?;
    Ok(parent.join(name))
}

pub(crate) fn profile_directory(
    app_data_dir: &Path,
    storage_key: &str,
) -> Result<PathBuf, BrowserError> {
    validate_uuid(storage_key)?;
    let app_data_dir = app_data_dir
        .canonicalize()
        .map_err(|_| BrowserError::DirectoryUnavailable)?;
    let root = app_data_dir.join("browser-profiles");
    ensure_directory(&root)?;
    let canonical_root = root
        .canonicalize()
        .map_err(|_| BrowserError::DirectoryUnavailable)?;
    if canonical_root.parent() != Some(app_data_dir.as_path()) {
        return Err(BrowserError::UnsafeDirectory);
    }

    let profile_path = canonical_root.join(storage_key);
    ensure_directory(&profile_path)?;
    let canonical_profile = profile_path
        .canonicalize()
        .map_err(|_| BrowserError::DirectoryUnavailable)?;
    if canonical_profile.parent() != Some(canonical_root.as_path()) {
        return Err(BrowserError::UnsafeDirectory);
    }
    Ok(canonical_profile)
}

fn ensure_directory(path: &Path) -> Result<(), BrowserError> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_dir() => {
            return Err(BrowserError::UnsafeDirectory);
        }
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            fs::create_dir(path).map_err(|_| BrowserError::DirectoryUnavailable)?;
        }
        Err(_) => return Err(BrowserError::DirectoryUnavailable),
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))
            .map_err(|_| BrowserError::DirectoryUnavailable)?;
    }
    let metadata = fs::symlink_metadata(path).map_err(|_| BrowserError::DirectoryUnavailable)?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err(BrowserError::UnsafeDirectory);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        BrowserError, BrowserRuntime, BrowserStatus, RuntimePaths, SidecarClient,
        profile_directory, validate_read_access, validate_read_url,
    };
    use crate::network_proxy::{ProxyConfig, ProxyProtocol, ProxyRelay};
    use crate::profile_leases::{BrowserSessionStatus, ControlMode, ProfileLeaseStatus};
    use serde_json::json;
    use std::{
        fs,
        io::{Read, Write},
        net::{SocketAddr, TcpStream},
        path::{Path, PathBuf},
        thread,
        time::{Duration, Instant, SystemTime, UNIX_EPOCH},
    };

    const STORAGE_KEY: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    #[test]
    fn browser_read_urls_require_supported_https_platform_origins_without_credentials() {
        assert_eq!(
            validate_read_url("https://www.facebook.com/groups/123")
                .expect("supported platform host")
                .as_str(),
            "https://www.facebook.com/groups/123"
        );
        assert_eq!(
            validate_read_url("https://reddit.com/r/studio")
                .expect("supported platform host")
                .as_str(),
            "https://reddit.com/r/studio"
        );
        for value in [
            "not a URL",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "http://facebook.com/",
            "https://user:secret@facebook.com/",
            "https://facebook.com.evil.invalid/",
            "https://example.com/",
            "https://127.0.0.1/",
        ] {
            assert!(
                matches!(validate_read_url(value), Err(BrowserError::InvalidUrl)),
                "unexpectedly accepted {value}"
            );
        }
        assert!(matches!(
            validate_read_url(&format!("https://facebook.com/{}", "x".repeat(2048))),
            Err(BrowserError::InvalidUrl)
        ));
    }

    #[test]
    fn browser_read_tools_require_an_active_owned_running_worker_session() {
        let owned_worker = ProfileLeaseStatus {
            browser_status: BrowserSessionStatus::Running,
            owner_label: Some("This app".to_owned()),
            control_mode: Some(ControlMode::Worker),
        };
        assert_eq!(validate_read_access(&owned_worker), Ok(()));

        let closed = ProfileLeaseStatus {
            browser_status: BrowserSessionStatus::Closed,
            owner_label: None,
            control_mode: None,
        };
        assert_eq!(
            validate_read_access(&closed),
            Err(BrowserError::ProfileNotRunning)
        );

        let busy = ProfileLeaseStatus {
            browser_status: BrowserSessionStatus::Busy,
            owner_label: Some("Another app instance".to_owned()),
            control_mode: Some(ControlMode::Worker),
        };
        assert_eq!(validate_read_access(&busy), Err(BrowserError::ProfileBusy));

        for mode in [ControlMode::Paused, ControlMode::Manual] {
            let status = ProfileLeaseStatus {
                browser_status: BrowserSessionStatus::Running,
                owner_label: Some("This app".to_owned()),
                control_mode: Some(mode),
            };
            assert_eq!(
                validate_read_access(&status),
                Err(BrowserError::WorkerInputBlocked)
            );
        }

        let runtime = BrowserRuntime::from_root(None);
        assert_eq!(
            runtime.read_profile_page("11111111-1111-4111-8111-111111111111"),
            Err(BrowserError::ProfileNotRunning)
        );
    }

    struct TempDirectory(PathBuf);

    impl TempDirectory {
        fn new(label: &str) -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("clock is after Unix epoch")
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "social-agent-studio-browser-{label}-{}-{nonce}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("create isolated browser test directory");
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

    fn runtime_fixture(temp: &TempDirectory, fail_launch: bool) -> (BrowserRuntime, PathBuf) {
        use std::os::unix::fs::PermissionsExt;

        let root = temp.path().join("runtime");
        let node_dir = root.join("node/bin");
        let sidecar_dir = root.join("sidecar/node_modules/playwright-core");
        let browsers_dir = root.join("browsers");
        let profile_root = temp.path().join("browser-profiles");
        fs::create_dir_all(&node_dir).expect("create fixture node directory");
        fs::create_dir_all(&sidecar_dir).expect("create fixture sidecar directory");
        fs::create_dir_all(&browsers_dir).expect("create fixture browser directory");
        fs::create_dir_all(&profile_root).expect("create fixture profile root");
        fs::write(
            root.join("runtime.json"),
            r#"{"target":"aarch64-apple-darwin","node":"26.14.0","playwright":"1.65.0","browser":"bundled-chromium","chromiumExecutable":"browsers/chrome"}"#,
        )
        .expect("write runtime marker fixture");
        fs::write(browsers_dir.join("chrome"), "browser fixture")
            .expect("write browser executable placeholder");
        let fixture = if fail_launch {
            r##"#!/bin/sh
while IFS= read -r line; do
  echo '{"id":1,"version":1,"error":{"code":"browser_operation_failed"}}'
  break
done
"##
        } else {
            r##"#!/bin/sh
count=1
while IFS= read -r line; do
  state=closed
  if [ "$count" -eq 1 ]; then state=running; fi
  echo "{\"id\":$count,\"version\":1,\"result\":{\"state\":\"$state\"}}"
  count=$((count + 1))
done
"##
        };
        let node = node_dir.join("node");
        fs::write(&node, fixture).expect("write fixed sidecar fixture");
        fs::set_permissions(&node, fs::Permissions::from_mode(0o700))
            .expect("make fixed sidecar fixture executable");
        fs::write(root.join("sidecar/worker.mjs"), "fixture").expect("write worker placeholder");
        fs::write(sidecar_dir.join("index.mjs"), "fixture").expect("write Playwright placeholder");
        (BrowserRuntime::from_root(Some(&root)), profile_root)
    }

    #[cfg(unix)]
    #[test]
    fn browser_runtime_parses_typed_navigation_read_snapshot_and_screenshot_results() {
        use std::os::unix::fs::PermissionsExt;

        const PROFILE_ID: &str = "11111111-1111-4111-8111-111111111111";
        const STORAGE_KEY: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        const FIXTURE: &str = r##"#!/bin/sh
count=1
while IFS= read -r line; do
  case "$count" in
    1) echo '{"id":1,"version":1,"result":{"state":"running"}}' ;;
    2) echo '{"id":2,"version":1,"result":{"requestedUrl":"https://www.facebook.com/groups/123","sourceUrl":"https://www.facebook.com/groups/123","title":"Fixture","capturedAt":"2026-12-11T00:00:00.000Z","httpStatus":200,"completeness":"complete","warnings":[],"contentTrust":"untrusted"}}' ;;
    3) echo '{"id":3,"version":1,"result":{"sourceUrl":"https://www.facebook.com/groups/123","title":"Fixture","capturedAt":"2026-12-11T00:00:01.000Z","httpStatus":200,"visibleText":"fixture text","completeness":"complete","warnings":[],"contentTrust":"untrusted"}}' ;;
    4) echo '{"id":4,"version":1,"result":{"sourceUrl":"https://www.facebook.com/groups/123","title":"Fixture","capturedAt":"2026-12-11T00:00:02.000Z","httpStatus":200,"ariaSnapshot":"- heading Fixture","completeness":"complete","warnings":[],"contentTrust":"untrusted"}}' ;;
    5) echo '{"id":5,"version":1,"result":{"sourceUrl":"https://www.facebook.com/groups/123","title":"Fixture","capturedAt":"2026-12-11T00:00:03.000Z","httpStatus":200,"completeness":"complete","warnings":[],"mimeType":"image/png","pngBase64":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhp8AAAAASUVORK5CYII="}}' ;;
    6) echo '{"id":6,"version":1,"result":{"state":"closed"}}'; break ;;
  esac
  count=$((count + 1))
done
"##;
        let temp = TempDirectory::new("typed-read-tools");
        let (runtime, profile_root) = runtime_fixture(&temp, false);
        let node = temp.path().join("runtime/node/bin/node");
        fs::write(&node, FIXTURE).expect("write typed sidecar response fixture");
        fs::set_permissions(&node, fs::Permissions::from_mode(0o700))
            .expect("make typed fixture executable");

        assert_eq!(
            runtime.launch_profile(
                &profile_root,
                PROFILE_ID,
                STORAGE_KEY,
                None,
                &[],
                &temp.path().join("extensions"),
            ),
            Ok(BrowserStatus::Running)
        );
        let navigation = runtime
            .navigate_profile_page(PROFILE_ID, "https://www.facebook.com/groups/123")
            .expect("deserialize navigation result");
        let read = runtime
            .read_profile_page(PROFILE_ID)
            .expect("deserialize visible-text result");
        let snapshot = runtime
            .snapshot_profile_page(PROFILE_ID)
            .expect("deserialize accessibility result");
        let screenshot = runtime
            .capture_profile_screenshot(PROFILE_ID)
            .expect("deserialize screenshot result");

        assert_eq!(navigation.title, "Fixture");
        assert_eq!(
            navigation.completeness,
            super::BrowserPageCompleteness::Complete
        );
        assert_eq!(read.visible_text, "fixture text");
        assert_eq!(read.content_trust, super::BrowserContentTrust::Untrusted);
        assert_eq!(snapshot.aria_snapshot, "- heading Fixture");
        assert_eq!(screenshot.mime_type, "image/png");
        assert!(screenshot.png_base64.starts_with("iVBORw0KGgo"));
        assert_eq!(
            serde_json::from_value::<super::BrowserPageWarning>(json!("response_too_large"))
                .expect("deserialize oversized response warning"),
            super::BrowserPageWarning::ResponseTooLarge
        );
    }

    fn assert_relay_requires_authentication(address: SocketAddr) {
        let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(1))
            .expect("connect to retained loopback relay");
        stream
            .set_read_timeout(Some(Duration::from_secs(1)))
            .expect("set relay probe timeout");
        stream
            .write_all(b"CONNECT target.test:443 HTTP/1.1\r\nHost: target.test:443\r\n\r\n")
            .expect("send unauthenticated HTTP CONNECT");
        let mut response = Vec::new();
        stream
            .read_to_end(&mut response)
            .expect("read relay authentication challenge");
        assert!(
            String::from_utf8_lossy(&response).starts_with("HTTP/1.1 407"),
            "expected relay auth challenge, got {:?}",
            String::from_utf8_lossy(&response)
        );
    }

    fn assert_relay_stopped(address: SocketAddr) {
        let deadline = Instant::now() + Duration::from_secs(1);
        while Instant::now() < deadline {
            if TcpStream::connect_timeout(&address, Duration::from_millis(50)).is_err() {
                return;
            }
            thread::sleep(Duration::from_millis(10));
        }
        panic!("loopback relay remained available after browser cleanup");
    }

    #[test]
    fn creates_private_profile_directory_from_a_canonical_storage_key() {
        let temp = TempDirectory::new("directory");
        let directory =
            profile_directory(temp.path(), STORAGE_KEY).expect("resolve profile directory");

        assert_eq!(
            directory,
            temp.path()
                .canonicalize()
                .unwrap()
                .join("browser-profiles")
                .join(STORAGE_KEY)
        );
        assert!(directory.is_dir());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&directory).unwrap().permissions().mode() & 0o777,
                0o700
            );
        }
    }

    #[test]
    fn rejects_malformed_or_noncanonical_storage_keys() {
        let temp = TempDirectory::new("invalid-key");

        assert!(matches!(
            profile_directory(temp.path(), "../../outside"),
            Err(BrowserError::InvalidProfileReference)
        ));
        assert!(matches!(
            profile_directory(temp.path(), &STORAGE_KEY.to_uppercase()),
            Err(BrowserError::InvalidProfileReference)
        ));
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinked_browser_root_and_profile_directory() {
        use std::os::unix::fs::symlink;

        let temp = TempDirectory::new("symlink");
        let outside = temp.path().join("outside");
        fs::create_dir(&outside).expect("create external directory");
        let browser_root = temp.path().join("browser-profiles");
        symlink(&outside, &browser_root).expect("create root symlink");
        assert!(matches!(
            profile_directory(temp.path(), STORAGE_KEY),
            Err(BrowserError::UnsafeDirectory)
        ));

        fs::remove_file(&browser_root).expect("remove root symlink");
        fs::create_dir(&browser_root).expect("create trusted browser root");
        symlink(&outside, browser_root.join(STORAGE_KEY)).expect("create profile symlink");
        assert!(matches!(
            profile_directory(temp.path(), STORAGE_KEY),
            Err(BrowserError::UnsafeDirectory)
        ));
    }

    #[test]
    fn fixed_sidecar_client_uses_versioned_stdio_and_shuts_down_cleanly() {
        use std::os::unix::fs::PermissionsExt;

        const PROFILE_ID: &str = "11111111-1111-4111-8111-111111111111";
        const STORAGE_KEY: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        const FIXTURE: &str = r##"#!/bin/sh
count=1
while IFS= read -r line; do
  state=closed
  if [ "$count" -eq 1 ]; then state=running; fi
  if [ "$count" -eq 2 ]; then
    echo "{\"id\":$count,\"version\":1,\"error\":{\"code\":\"browser_operation_failed\"}}"
  else
    echo "{\"id\":$count,\"version\":1,\"result\":{\"state\":\"$state\"}}"
  fi
  if [ "$count" -eq 3 ]; then break; fi
  count=$((count + 1))
done
"##;
        let temp = TempDirectory::new("stdio");
        let worker = temp.path().join("worker.fixture");
        let fixture = temp.path().join("sidecar-fixture");
        let playwright_core = temp.path().join("playwright-core.fixture");
        let browsers = temp.path().join("browsers");
        let profile_root = temp.path().join("browser-profiles");
        fs::write(&worker, "protocol fixture only").expect("write local worker placeholder");
        fs::write(&playwright_core, "protocol fixture only")
            .expect("write local module placeholder");
        fs::write(&fixture, FIXTURE).expect("write local stdio fixture");
        fs::set_permissions(&fixture, fs::Permissions::from_mode(0o700))
            .expect("make fixture executable");
        fs::create_dir(&profile_root).expect("create isolated profile root");
        fs::create_dir(&browsers).expect("create isolated browser resource directory");
        let paths = RuntimePaths {
            root: temp
                .path()
                .canonicalize()
                .expect("canonicalize fixture root"),
            node: fixture,
            worker,
            playwright_core,
            browsers,
        };
        let extension_root = temp.path().join("extensions");
        let mut client = SidecarClient::spawn(&paths, &profile_root, &extension_root)
            .expect("spawn fixed sidecar");

        assert_eq!(
            client.request(
                "launch_profile",
                serde_json::json!({ "profileId": PROFILE_ID, "storageKey": STORAGE_KEY }),
            ),
            Ok(BrowserStatus::Running)
        );
        assert_eq!(
            client.request(
                "close_profile",
                serde_json::json!({ "profileId": PROFILE_ID })
            ),
            Err(BrowserError::OperationFailed)
        );
        client.shutdown();
    }

    #[test]
    fn late_sidecar_response_after_timeout_does_not_break_status_reconciliation() {
        use std::os::unix::fs::PermissionsExt;

        const FIXTURE: &str = r##"#!/bin/sh
count=1
while IFS= read -r line; do
  state=closed
  if [ "$count" -eq 1 ]; then
    state=running
    sleep 0.1
  fi
  echo "{\"id\":$count,\"version\":1,\"result\":{\"state\":\"$state\"}}"
  if [ "$count" -eq 3 ]; then break; fi
  count=$((count + 1))
done
"##;
        let temp = TempDirectory::new("late-response");
        let worker = temp.path().join("worker.fixture");
        let fixture = temp.path().join("sidecar-fixture");
        let playwright_core = temp.path().join("playwright-core.fixture");
        let browsers = temp.path().join("browsers");
        let profile_root = temp.path().join("browser-profiles");
        fs::write(&worker, "protocol fixture only").expect("write local worker placeholder");
        fs::write(&playwright_core, "protocol fixture only")
            .expect("write local module placeholder");
        fs::write(&fixture, FIXTURE).expect("write local stdio fixture");
        fs::set_permissions(&fixture, fs::Permissions::from_mode(0o700))
            .expect("make fixture executable");
        fs::create_dir(&profile_root).expect("create isolated profile root");
        fs::create_dir(&browsers).expect("create isolated browser resource directory");
        let paths = RuntimePaths {
            root: temp
                .path()
                .canonicalize()
                .expect("canonicalize fixture root"),
            node: fixture,
            worker,
            playwright_core,
            browsers,
        };
        let extension_root = temp.path().join("extensions");
        let mut client = SidecarClient::spawn(&paths, &profile_root, &extension_root)
            .expect("spawn fixed sidecar");

        assert_eq!(
            client.request_with_timeout("launch_profile", json!({}), Duration::from_millis(10)),
            Err(BrowserError::TimedOut)
        );
        assert_eq!(
            client.request_with_timeout("get_profile_status", json!({}), Duration::from_secs(5)),
            Ok(BrowserStatus::Closed)
        );
        client.shutdown();
    }

    #[test]
    fn browser_close_releases_its_retained_proxy_relay() {
        const PROFILE_ID: &str = "11111111-1111-4111-8111-111111111111";
        const STORAGE_KEY: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        let temp = TempDirectory::new("relay-close");
        let (runtime, profile_root) = runtime_fixture(&temp, false);

        tauri::async_runtime::block_on(async {
            let relay = ProxyRelay::start(ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                8080,
                None,
            ))
            .await
            .expect("start fixture relay");
            let address = relay.local_addr();
            assert_eq!(
                runtime.launch_profile(
                    &profile_root,
                    PROFILE_ID,
                    STORAGE_KEY,
                    Some(super::ProxyRoute::new(relay, "proxy-a".to_owned(), 1)),
                    &[],
                    &temp.path().join("extensions"),
                ),
                Ok(BrowserStatus::Running)
            );
            assert_relay_requires_authentication(address);
            assert_eq!(runtime.close_profile(PROFILE_ID), Ok(BrowserStatus::Closed));
            assert_relay_stopped(address);
        });
    }

    #[cfg(unix)]
    #[test]
    fn launching_with_changed_extension_assignments_restarts_the_browser_context() {
        use std::os::unix::fs::PermissionsExt;

        const PROFILE_ID: &str = "11111111-1111-4111-8111-111111111111";
        const STORAGE_KEY: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        const EXTENSION_A: &str =
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        const FIXTURE: &str = r##"#!/bin/sh
count=1
while IFS= read -r line; do
  state=closed
  case "$count" in
    1|2|4) state=running ;;
    3|5) state=closed ;;
  esac
  echo "{\"id\":$count,\"version\":1,\"result\":{\"state\":\"$state\"}}"
  count=$((count + 1))
done
"##;
        let temp = TempDirectory::new("extension-assignment-replacement");
        let (runtime, profile_root) = runtime_fixture(&temp, false);
        let node = temp.path().join("runtime/node/bin/node");
        fs::write(&node, FIXTURE).expect("write assignment replacement sidecar fixture");
        fs::set_permissions(&node, fs::Permissions::from_mode(0o700))
            .expect("make assignment replacement fixture executable");

        assert_eq!(
            runtime.launch_profile(
                &profile_root,
                PROFILE_ID,
                STORAGE_KEY,
                None,
                &[],
                &temp.path().join("extensions"),
            ),
            Ok(BrowserStatus::Running)
        );
        assert_eq!(
            runtime.launch_profile(
                &profile_root,
                PROFILE_ID,
                STORAGE_KEY,
                None,
                &[EXTENSION_A.to_owned()],
                &temp.path().join("extensions"),
            ),
            Ok(BrowserStatus::Running)
        );
        let next_id = runtime
            .0
            .client
            .lock()
            .expect("lock sidecar client")
            .as_ref()
            .expect("sidecar client exists")
            .next_id;
        assert_eq!(
            next_id, 5,
            "changed assignments close and relaunch the context"
        );
        assert_eq!(runtime.close_profile(PROFILE_ID), Ok(BrowserStatus::Closed));
    }

    #[cfg(unix)]
    #[test]
    fn launching_with_a_changed_proxy_replaces_the_active_relay() {
        use std::os::unix::fs::PermissionsExt;

        const PROFILE_ID: &str = "11111111-1111-4111-8111-111111111111";
        const STORAGE_KEY: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        const FIXTURE: &str = r##"#!/bin/sh
count=1
while IFS= read -r line; do
  state=closed
  case "$count" in
    1|4) state=running ;;
    2) state=running ;;
    3|5) state=closed ;;
  esac
  echo "{\"id\":$count,\"version\":1,\"result\":{\"state\":\"$state\"}}"
  count=$((count + 1))
done
"##;
        let temp = TempDirectory::new("proxy-route-replacement");
        let (runtime, profile_root) = runtime_fixture(&temp, false);
        let node = temp.path().join("runtime/node/bin/node");
        fs::write(&node, FIXTURE).expect("write route replacement sidecar fixture");
        fs::set_permissions(&node, fs::Permissions::from_mode(0o700))
            .expect("make route replacement fixture executable");

        tauri::async_runtime::block_on(async {
            let relay_a = ProxyRelay::start(ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                8080,
                None,
            ))
            .await
            .expect("start first relay");
            let address_a = relay_a.local_addr();
            assert_eq!(
                runtime.launch_profile(
                    &profile_root,
                    PROFILE_ID,
                    STORAGE_KEY,
                    Some(super::ProxyRoute::new(relay_a, "proxy-a".to_owned(), 1)),
                    &[],
                    &temp.path().join("extensions"),
                ),
                Ok(BrowserStatus::Running)
            );

            let relay_b = ProxyRelay::start(ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                8081,
                None,
            ))
            .await
            .expect("start replacement relay");
            let address_b = relay_b.local_addr();
            assert_eq!(
                runtime.launch_profile(
                    &profile_root,
                    PROFILE_ID,
                    STORAGE_KEY,
                    Some(super::ProxyRoute::new(relay_b, "proxy-b".to_owned(), 1)),
                    &[],
                    &temp.path().join("extensions"),
                ),
                Ok(BrowserStatus::Running)
            );

            assert_relay_stopped(address_a);
            assert_relay_requires_authentication(address_b);
            assert_eq!(runtime.close_profile(PROFILE_ID), Ok(BrowserStatus::Closed));
            assert_relay_stopped(address_b);
        });
    }

    #[test]
    fn failed_browser_launch_drops_the_unretained_proxy_relay() {
        const PROFILE_ID: &str = "11111111-1111-4111-8111-111111111111";
        const STORAGE_KEY: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        let temp = TempDirectory::new("relay-launch-failure");
        let (runtime, profile_root) = runtime_fixture(&temp, true);

        tauri::async_runtime::block_on(async {
            let relay = ProxyRelay::start(ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                8080,
                None,
            ))
            .await
            .expect("start fixture relay");
            let address = relay.local_addr();
            assert_eq!(
                runtime.launch_profile(
                    &profile_root,
                    PROFILE_ID,
                    STORAGE_KEY,
                    Some(super::ProxyRoute::new(relay, "proxy-a".to_owned(), 1)),
                    &[],
                    &temp.path().join("extensions"),
                ),
                Err(BrowserError::OperationFailed)
            );
            assert_relay_stopped(address);
        });
    }

    #[test]
    fn closed_status_releases_the_retained_proxy_relay() {
        const PROFILE_ID: &str = "11111111-1111-4111-8111-111111111111";
        const STORAGE_KEY: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        let temp = TempDirectory::new("relay-status-close");
        let (runtime, profile_root) = runtime_fixture(&temp, false);

        tauri::async_runtime::block_on(async {
            let relay = ProxyRelay::start(ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                8080,
                None,
            ))
            .await
            .expect("start fixture relay");
            let address = relay.local_addr();
            assert_eq!(
                runtime.launch_profile(
                    &profile_root,
                    PROFILE_ID,
                    STORAGE_KEY,
                    Some(super::ProxyRoute::new(relay, "proxy-a".to_owned(), 1)),
                    &[],
                    &temp.path().join("extensions"),
                ),
                Ok(BrowserStatus::Running)
            );
            assert_relay_requires_authentication(address);
            assert_eq!(
                runtime.get_profile_status(PROFILE_ID),
                Ok(BrowserStatus::Closed)
            );
            assert_relay_stopped(address);
        });
    }

    #[test]
    fn bundled_worker_answers_status_and_shuts_down_over_stdio() {
        const PROFILE_ID: &str = "11111111-1111-4111-8111-111111111111";

        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("runtime-generated");
        let paths = RuntimePaths::from_root(&root)
            .expect("run npm run prepare:sidecar before the Rust integration tests");
        let temp = TempDirectory::new("bundled-worker");
        let profile_root = temp.path().join("browser-profiles");
        let extension_root = temp.path().join("extensions");
        fs::create_dir(&profile_root).expect("create isolated profile root");
        let mut client = SidecarClient::spawn(&paths, &profile_root, &extension_root)
            .expect("spawn bundled worker");

        assert_eq!(
            client.request(
                "get_profile_status",
                serde_json::json!({ "profileId": PROFILE_ID }),
            ),
            Ok(BrowserStatus::Closed)
        );
        client.shutdown();
        assert!(
            client
                .child
                .try_wait()
                .expect("check worker exit")
                .is_some()
        );
    }
}
