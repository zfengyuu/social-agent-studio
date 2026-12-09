use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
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
    ProfileArchived,
    UnsafeDirectory,
    DirectoryUnavailable,
    RuntimeUnavailable,
    SidecarUnavailable,
    Protocol,
    TimedOut,
    LaunchFailed,
    OperationFailed,
}

#[derive(Clone)]
pub(crate) struct BrowserRuntime(Arc<BrowserRuntimeInner>);

struct BrowserRuntimeInner {
    paths: Option<RuntimePaths>,
    client: Mutex<Option<SidecarClient>>,
}

#[derive(Debug, Clone)]
struct RuntimePaths {
    root: PathBuf,
    node: PathBuf,
    worker: PathBuf,
    playwright_core: PathBuf,
}

struct SidecarClient {
    child: Child,
    stdin: BufWriter<std::process::ChildStdin>,
    responses: mpsc::Receiver<Result<Value, ()>>,
    next_id: u64,
    profile_root: PathBuf,
}

#[derive(Debug, Deserialize)]
struct RpcResponse {
    id: Option<u64>,
    version: Option<u32>,
    result: Option<RpcResult>,
    error: Option<RpcFailure>,
}

#[derive(Debug, Deserialize)]
struct RpcResult {
    state: String,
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
    ) -> Result<BrowserStatus, BrowserError> {
        validate_uuid(profile_id)?;
        validate_uuid(storage_key)?;
        let root = profile_root
            .canonicalize()
            .map_err(|_| BrowserError::DirectoryUnavailable)?;
        self.request(
            Some(&root),
            "launch_profile",
            json!({ "profileId": profile_id, "storageKey": storage_key }),
            true,
        )
    }

    pub(crate) fn close_profile(&self, profile_id: &str) -> Result<BrowserStatus, BrowserError> {
        validate_uuid(profile_id)?;
        self.request(
            None,
            "close_profile",
            json!({ "profileId": profile_id }),
            false,
        )
    }

    pub(crate) fn get_profile_status(
        &self,
        profile_id: &str,
    ) -> Result<BrowserStatus, BrowserError> {
        validate_uuid(profile_id)?;
        self.request(
            None,
            "get_profile_status",
            json!({ "profileId": profile_id }),
            false,
        )
    }

    fn request(
        &self,
        profile_root: Option<&Path>,
        method: &str,
        params: Value,
        start_if_missing: bool,
    ) -> Result<BrowserStatus, BrowserError> {
        let mut guard = self
            .0
            .client
            .lock()
            .map_err(|_| BrowserError::OperationFailed)?;
        if guard.is_none() && !start_if_missing {
            return Ok(BrowserStatus::Closed);
        }
        if guard.is_none() {
            let paths = self
                .0
                .paths
                .as_ref()
                .ok_or(BrowserError::RuntimeUnavailable)?;
            let profile_root = profile_root.ok_or(BrowserError::DirectoryUnavailable)?;
            *guard = Some(SidecarClient::spawn(paths, profile_root)?);
        }
        let client = guard.as_mut().ok_or(BrowserError::SidecarUnavailable)?;
        if let Some(profile_root) = profile_root
            && client.profile_root != profile_root
        {
            return Err(BrowserError::DirectoryUnavailable);
        }
        client.request(method, params)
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
        let paths = Self {
            node: root.join("node/bin/node"),
            worker: root.join("sidecar/worker.mjs"),
            playwright_core: root.join("sidecar/node_modules/playwright-core/index.mjs"),
            root,
        };
        if !paths.node.is_file() || !paths.worker.is_file() || !paths.playwright_core.is_file() {
            return Err(BrowserError::RuntimeUnavailable);
        }
        Ok(paths)
    }
}

impl SidecarClient {
    fn spawn(paths: &RuntimePaths, profile_root: &Path) -> Result<Self, BrowserError> {
        let profile_root = profile_root
            .canonicalize()
            .map_err(|_| BrowserError::DirectoryUnavailable)?;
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
        command.env("SOCIAL_AGENT_BROWSER_ROOT", &profile_root);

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
        })
    }

    fn request(&mut self, method: &str, params: Value) -> Result<BrowserStatus, BrowserError> {
        self.request_with_timeout(method, params, REQUEST_TIMEOUT)
    }

    fn request_with_timeout(
        &mut self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<BrowserStatus, BrowserError> {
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
                "profile_identity_conflict" => BrowserError::OperationFailed,
                _ => BrowserError::Protocol,
            });
        }
        match response
            .result
            .map(|result| result.state.as_str().to_owned())
            .as_deref()
        {
            Some("closed") => Ok(BrowserStatus::Closed),
            Some("running") => Ok(BrowserStatus::Running),
            _ => Err(BrowserError::Protocol),
        }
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

fn validate_uuid(value: &str) -> Result<(), BrowserError> {
    let parsed = Uuid::parse_str(value).map_err(|_| BrowserError::InvalidProfileReference)?;
    if parsed.hyphenated().to_string() != value {
        return Err(BrowserError::InvalidProfileReference);
    }
    Ok(())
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
    use super::{BrowserError, BrowserStatus, RuntimePaths, SidecarClient, profile_directory};
    use serde_json::json;
    use std::{
        fs,
        path::{Path, PathBuf},
        time::{Duration, SystemTime, UNIX_EPOCH},
    };

    const STORAGE_KEY: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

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
    printf '{"id":%s,"version":1,"error":{"code":"browser_operation_failed"}}\n' "$count"
  else
    printf '{"id":%s,"version":1,"result":{"state":"%s"}}\n' "$count" "$state"
  fi
  if [ "$count" -eq 3 ]; then break; fi
  count=$((count + 1))
done
"##;
        let temp = TempDirectory::new("stdio");
        let worker = temp.path().join("worker.fixture");
        let fixture = temp.path().join("sidecar-fixture");
        let playwright_core = temp.path().join("playwright-core.fixture");
        let profile_root = temp.path().join("browser-profiles");
        fs::write(&worker, "protocol fixture only").expect("write local worker placeholder");
        fs::write(&playwright_core, "protocol fixture only")
            .expect("write local module placeholder");
        fs::write(&fixture, FIXTURE).expect("write local stdio fixture");
        fs::set_permissions(&fixture, fs::Permissions::from_mode(0o700))
            .expect("make fixture executable");
        fs::create_dir(&profile_root).expect("create isolated profile root");
        let paths = RuntimePaths {
            root: temp
                .path()
                .canonicalize()
                .expect("canonicalize fixture root"),
            node: fixture,
            worker,
            playwright_core,
        };
        let mut client = SidecarClient::spawn(&paths, &profile_root).expect("spawn fixed sidecar");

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
  printf '{"id":%s,"version":1,"result":{"state":"%s"}}\n' "$count" "$state"
  if [ "$count" -eq 3 ]; then break; fi
  count=$((count + 1))
done
"##;
        let temp = TempDirectory::new("late-response");
        let worker = temp.path().join("worker.fixture");
        let fixture = temp.path().join("sidecar-fixture");
        let playwright_core = temp.path().join("playwright-core.fixture");
        let profile_root = temp.path().join("browser-profiles");
        fs::write(&worker, "protocol fixture only").expect("write local worker placeholder");
        fs::write(&playwright_core, "protocol fixture only")
            .expect("write local module placeholder");
        fs::write(&fixture, FIXTURE).expect("write local stdio fixture");
        fs::set_permissions(&fixture, fs::Permissions::from_mode(0o700))
            .expect("make fixture executable");
        fs::create_dir(&profile_root).expect("create isolated profile root");
        let paths = RuntimePaths {
            root: temp
                .path()
                .canonicalize()
                .expect("canonicalize fixture root"),
            node: fixture,
            worker,
            playwright_core,
        };
        let mut client = SidecarClient::spawn(&paths, &profile_root).expect("spawn fixed sidecar");

        assert_eq!(
            client.request_with_timeout("launch_profile", json!({}), Duration::from_millis(10)),
            Err(BrowserError::TimedOut)
        );
        assert_eq!(
            client.request_with_timeout("get_profile_status", json!({}), Duration::from_secs(1)),
            Ok(BrowserStatus::Closed)
        );
        client.shutdown();
    }

    #[test]
    fn bundled_worker_answers_status_and_shuts_down_over_stdio() {
        const PROFILE_ID: &str = "11111111-1111-4111-8111-111111111111";

        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("runtime-generated");
        let paths = RuntimePaths::from_root(&root)
            .expect("run npm run prepare:sidecar before the Rust integration tests");
        let temp = TempDirectory::new("bundled-worker");
        let profile_root = temp.path().join("browser-profiles");
        fs::create_dir(&profile_root).expect("create isolated profile root");
        let mut client = SidecarClient::spawn(&paths, &profile_root).expect("spawn bundled worker");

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
