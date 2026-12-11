use crate::{
    database::Database,
    secrets::{SecretError, SecretVault},
};
use reqwest::{
    Client, StatusCode,
    header::{AUTHORIZATION, HeaderValue},
};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use std::{
    error::Error,
    fmt,
    time::{Duration, Instant},
};
use uuid::Uuid;
use zeroize::Zeroizing;

const OPENAI_PROVIDER: &str = "openai";
const OPENAI_MODEL: &str = "gpt-5.4-mini";
const OPENAI_RESPONSES_URL: &str = "https://api.openai.com/v1/responses";
const TEST_PROMPT: &str = "Reply with exactly: OK";
const TEST_MAX_OUTPUT_TOKENS: i64 = 16;
const MAX_TEST_INPUT_TOKENS: i64 = 8_192;
const MAX_RESPONSE_BYTES: usize = 256 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const USAGE_HISTORY_LIMIT: i64 = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ProviderStatus {
    NotTested,
    Connected,
    InvalidKey,
    Forbidden,
    RateLimited,
    Unavailable,
    Timeout,
    InvalidResponse,
}

impl ProviderStatus {
    fn as_db_value(self) -> &'static str {
        match self {
            Self::NotTested => "not_tested",
            Self::Connected => "connected",
            Self::InvalidKey => "invalid_key",
            Self::Forbidden => "forbidden",
            Self::RateLimited => "rate_limited",
            Self::Unavailable => "unavailable",
            Self::Timeout => "timeout",
            Self::InvalidResponse => "invalid_response",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderModel {
    pub provider_key: String,
    pub model_id: String,
    pub display_name: String,
    pub max_output_tokens: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderConfiguration {
    pub provider_key: String,
    pub model_id: String,
    pub display_name: String,
    pub last_test_state: ProviderStatus,
    pub last_test_at: Option<String>,
}

#[derive(FromRow)]
struct ProviderConfigurationRow {
    provider_key: String,
    model_id: String,
    display_name: String,
    last_test_state: String,
    last_test_at: Option<String>,
}

impl From<ProviderConfigurationRow> for ProviderConfiguration {
    fn from(row: ProviderConfigurationRow) -> Self {
        let last_test_state = match row.last_test_state.as_str() {
            "connected" => ProviderStatus::Connected,
            "invalid_key" => ProviderStatus::InvalidKey,
            "forbidden" => ProviderStatus::Forbidden,
            "rate_limited" => ProviderStatus::RateLimited,
            "unavailable" => ProviderStatus::Unavailable,
            "timeout" => ProviderStatus::Timeout,
            "invalid_response" => ProviderStatus::InvalidResponse,
            _ => ProviderStatus::NotTested,
        };
        Self {
            provider_key: row.provider_key,
            model_id: row.model_id,
            display_name: row.display_name,
            last_test_state,
            last_test_at: row.last_test_at,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderUsage {
    pub id: String,
    pub model_id: String,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub total_tokens: i64,
    pub latency_ms: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderTestResult {
    pub status: ProviderStatus,
    pub usage: Option<ProviderTestUsage>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderTestUsage {
    pub model_id: String,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub total_tokens: i64,
    pub latency_ms: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ProviderError {
    InvalidWorkspaceId,
    NoWorkspaceSelected,
    WorkspaceChanged,
    InvalidProvider,
    InvalidModel,
    NotConfigured,
    Database,
    ClientUnavailable,
    Secret(SecretError),
}

impl fmt::Display for ProviderError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidWorkspaceId => "The requested workspace reference is invalid.",
            Self::NoWorkspaceSelected => "Select a workspace before configuring an AI provider.",
            Self::WorkspaceChanged => {
                "The selected workspace changed. Reload integrations and retry."
            }
            Self::InvalidProvider => "Choose a supported AI provider.",
            Self::InvalidModel => "Choose a supported AI model.",
            Self::NotConfigured => "Save an AI provider and model before testing the connection.",
            Self::Database => "AI provider configuration is unavailable.",
            Self::ClientUnavailable => "The AI provider connection test could not be initialized.",
            Self::Secret(_) => "The saved AI provider credential is unavailable.",
        })
    }
}

impl Error for ProviderError {}

impl From<sqlx::Error> for ProviderError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

impl From<SecretError> for ProviderError {
    fn from(error: SecretError) -> Self {
        Self::Secret(error)
    }
}

pub(crate) async fn list_models(
    database: &Database,
    expected_workspace_id: &str,
) -> Result<Vec<ProviderModel>, ProviderError> {
    let mut transaction = database.pool().begin().await?;
    ensure_selected_workspace(&mut transaction, expected_workspace_id).await?;
    let models = sqlx::query_as::<_, ProviderModel>(
        "SELECT provider_key, model_id, display_name, max_output_tokens FROM ai_models \
         WHERE enabled = 1 ORDER BY provider_key, display_name",
    )
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(models)
}

pub(crate) async fn get_configuration(
    database: &Database,
    expected_workspace_id: &str,
) -> Result<Option<ProviderConfiguration>, ProviderError> {
    let mut transaction = database.pool().begin().await?;
    ensure_selected_workspace(&mut transaction, expected_workspace_id).await?;
    let configuration = sqlx::query_as::<_, ProviderConfigurationRow>(
        "SELECT ai_providers.provider_key, ai_providers.model_id, ai_models.display_name, \
                ai_providers.last_test_state, ai_providers.last_test_at \
         FROM ai_providers JOIN ai_models ON ai_models.model_id = ai_providers.model_id \
         WHERE ai_providers.workspace_id = ?1",
    )
    .bind(expected_workspace_id)
    .fetch_optional(&mut *transaction)
    .await?
    .map(ProviderConfiguration::from);
    transaction.commit().await?;
    Ok(configuration)
}

pub(crate) async fn configure_provider(
    database: &Database,
    expected_workspace_id: &str,
    provider_key: &str,
    model_id: &str,
) -> Result<ProviderConfiguration, ProviderError> {
    if provider_key != OPENAI_PROVIDER {
        return Err(ProviderError::InvalidProvider);
    }
    if model_id != OPENAI_MODEL {
        return Err(ProviderError::InvalidModel);
    }
    let mut transaction = database.pool().begin().await?;
    ensure_selected_workspace(&mut transaction, expected_workspace_id).await?;
    let model = sqlx::query_as::<_, ProviderModel>(
        "SELECT provider_key, model_id, display_name, max_output_tokens FROM ai_models \
         WHERE provider_key = ?1 AND model_id = ?2 AND enabled = 1",
    )
    .bind(provider_key)
    .bind(model_id)
    .fetch_optional(&mut *transaction)
    .await?
    .ok_or(ProviderError::InvalidModel)?;
    sqlx::query(
        "INSERT INTO ai_providers \
         (workspace_id, provider_key, model_id, last_test_state, last_test_at, created_at, updated_at) \
         VALUES (?1, ?2, ?3, 'not_tested', NULL, \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), \
                 strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
         ON CONFLICT(workspace_id) DO UPDATE SET \
             provider_key = excluded.provider_key, model_id = excluded.model_id, \
             last_test_state = 'not_tested', last_test_at = NULL, \
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    )
    .bind(expected_workspace_id)
    .bind(provider_key)
    .bind(model_id)
    .execute(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(ProviderConfiguration {
        provider_key: model.provider_key,
        model_id: model.model_id,
        display_name: model.display_name,
        last_test_state: ProviderStatus::NotTested,
        last_test_at: None,
    })
}

pub(crate) async fn list_usage(
    database: &Database,
    expected_workspace_id: &str,
) -> Result<Vec<ProviderUsage>, ProviderError> {
    let mut transaction = database.pool().begin().await?;
    ensure_selected_workspace(&mut transaction, expected_workspace_id).await?;
    let usage = sqlx::query_as::<_, ProviderUsage>(
        "SELECT id, model_id, input_tokens, output_tokens, total_tokens, latency_ms, created_at \
         FROM ai_usage WHERE workspace_id = ?1 \
         ORDER BY created_at DESC, id DESC LIMIT ?2",
    )
    .bind(expected_workspace_id)
    .bind(USAGE_HISTORY_LIMIT)
    .fetch_all(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(usage)
}

pub(crate) async fn test_connection(
    database: &Database,
    vault: &SecretVault,
    expected_workspace_id: &str,
) -> Result<ProviderTestResult, ProviderError> {
    test_connection_with_client(
        database,
        vault,
        expected_workspace_id,
        &OpenAiResponsesClient::new().map_err(|_| ProviderError::ClientUnavailable)?,
    )
    .await
}

async fn test_connection_with_client(
    database: &Database,
    vault: &SecretVault,
    expected_workspace_id: &str,
    provider: &OpenAiResponsesClient,
) -> Result<ProviderTestResult, ProviderError> {
    let configuration = get_configuration(database, expected_workspace_id)
        .await?
        .ok_or(ProviderError::NotConfigured)?;
    let api_key = vault
        .resolve_ai_provider_key(database, expected_workspace_id)
        .await?;
    let probe = provider.probe(&api_key, &configuration.model_id).await;
    let tested_at = sqlx::query_scalar::<_, String>("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")
        .fetch_one(database.pool())
        .await?;

    let mut transaction = database.pool().begin().await?;
    ensure_selected_workspace(&mut transaction, expected_workspace_id).await?;
    sqlx::query(
        "UPDATE ai_providers SET last_test_state = ?2, last_test_at = ?3, \
             updated_at = ?3 WHERE workspace_id = ?1",
    )
    .bind(expected_workspace_id)
    .bind(probe.status.as_db_value())
    .bind(&tested_at)
    .execute(&mut *transaction)
    .await?;

    let usage = if probe.status == ProviderStatus::Connected {
        let usage = probe.usage.ok_or(ProviderError::Database)?;
        sqlx::query(
            "INSERT INTO ai_usage \
             (id, workspace_id, provider_key, model_id, input_tokens, output_tokens, \
              total_tokens, latency_ms, created_at) \
             VALUES (?1, ?2, 'openai', ?3, ?4, ?5, ?6, ?7, ?8)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(expected_workspace_id)
        .bind(&configuration.model_id)
        .bind(usage.input_tokens)
        .bind(usage.output_tokens)
        .bind(usage.total_tokens)
        .bind(usage.latency_ms)
        .bind(&tested_at)
        .execute(&mut *transaction)
        .await?;
        Some(ProviderTestUsage {
            model_id: configuration.model_id,
            input_tokens: usage.input_tokens,
            output_tokens: usage.output_tokens,
            total_tokens: usage.total_tokens,
            latency_ms: usage.latency_ms,
            created_at: tested_at,
        })
    } else {
        None
    };
    transaction.commit().await?;
    Ok(ProviderTestResult {
        status: probe.status,
        usage,
    })
}

async fn ensure_selected_workspace(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    expected_workspace_id: &str,
) -> Result<(), ProviderError> {
    let expected = Uuid::parse_str(expected_workspace_id)
        .map_err(|_| ProviderError::InvalidWorkspaceId)?
        .hyphenated()
        .to_string();
    if expected != expected_workspace_id {
        return Err(ProviderError::InvalidWorkspaceId);
    }
    let selected = sqlx::query_scalar::<_, String>(
        "SELECT workspaces.id FROM app_metadata \
         JOIN workspaces ON workspaces.id = json_extract(app_metadata.value_json, '$') \
         WHERE app_metadata.key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await?
    .ok_or(ProviderError::NoWorkspaceSelected)?;
    if selected != expected_workspace_id {
        return Err(ProviderError::WorkspaceChanged);
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
struct ProbeUsage {
    input_tokens: i64,
    output_tokens: i64,
    total_tokens: i64,
    latency_ms: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
struct ProbeResult {
    status: ProviderStatus,
    usage: Option<ProbeUsage>,
}

struct OpenAiResponsesClient {
    client: Client,
    endpoint: String,
}

impl OpenAiResponsesClient {
    fn new() -> Result<Self, reqwest::Error> {
        Self::build(OPENAI_RESPONSES_URL, REQUEST_TIMEOUT, true)
    }

    #[cfg(test)]
    fn for_test(endpoint: String, timeout: Duration) -> Result<Self, reqwest::Error> {
        Self::build(&endpoint, timeout, false)
    }

    fn build(endpoint: &str, timeout: Duration, https_only: bool) -> Result<Self, reqwest::Error> {
        let client = Client::builder()
            .timeout(timeout)
            .connect_timeout(Duration::from_secs(10).min(timeout))
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .no_proxy()
            .https_only(https_only)
            .user_agent("SocialAgentStudio/0.1.0")
            .build()?;
        Ok(Self {
            client,
            endpoint: endpoint.to_owned(),
        })
    }

    async fn probe(&self, api_key: &[u8], model_id: &str) -> ProbeResult {
        if model_id != OPENAI_MODEL {
            return ProbeResult {
                status: ProviderStatus::InvalidResponse,
                usage: None,
            };
        }
        let mut authorization_bytes = Zeroizing::new(b"Bearer ".to_vec());
        authorization_bytes.extend_from_slice(api_key);
        let Ok(mut authorization) = HeaderValue::from_bytes(&authorization_bytes) else {
            return ProbeResult {
                status: ProviderStatus::InvalidKey,
                usage: None,
            };
        };
        authorization.set_sensitive(true);
        let request_body = serde_json::json!({
            "model": OPENAI_MODEL,
            "input": TEST_PROMPT,
            "max_output_tokens": TEST_MAX_OUTPUT_TOKENS,
            "reasoning": { "effort": "none" },
            "store": false,
            "tools": []
        });
        let started = Instant::now();
        let response = match self
            .client
            .post(&self.endpoint)
            .header(AUTHORIZATION, authorization)
            .json(&request_body)
            .send()
            .await
        {
            Ok(response) => response,
            Err(error) => {
                return ProbeResult {
                    status: if error.is_timeout() {
                        ProviderStatus::Timeout
                    } else {
                        ProviderStatus::Unavailable
                    },
                    usage: None,
                };
            }
        };
        let status = response.status();
        if !status.is_success() {
            return ProbeResult {
                status: map_http_status(status),
                usage: None,
            };
        }
        if response
            .content_length()
            .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
        {
            return ProbeResult {
                status: ProviderStatus::InvalidResponse,
                usage: None,
            };
        }
        let mut response = response;
        let mut body = Zeroizing::new(Vec::with_capacity(
            response
                .content_length()
                .unwrap_or(1024)
                .min(MAX_RESPONSE_BYTES as u64) as usize,
        ));
        loop {
            let chunk = match response.chunk().await {
                Ok(Some(chunk)) => chunk,
                Ok(None) => break,
                Err(error) => {
                    return ProbeResult {
                        status: if error.is_timeout() {
                            ProviderStatus::Timeout
                        } else {
                            ProviderStatus::Unavailable
                        },
                        usage: None,
                    };
                }
            };
            if body.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
                return ProbeResult {
                    status: ProviderStatus::InvalidResponse,
                    usage: None,
                };
            }
            body.extend_from_slice(&chunk);
        }
        let Ok(provider_response) = serde_json::from_slice::<OpenAiResponse>(&body) else {
            return ProbeResult {
                status: ProviderStatus::InvalidResponse,
                usage: None,
            };
        };
        let Some(usage) = provider_response.usage else {
            return ProbeResult {
                status: ProviderStatus::InvalidResponse,
                usage: None,
            };
        };
        if provider_response.status != "completed"
            || !(0..=MAX_TEST_INPUT_TOKENS).contains(&usage.input_tokens)
            || !(0..=TEST_MAX_OUTPUT_TOKENS).contains(&usage.output_tokens)
            || usage.total_tokens != usage.input_tokens.saturating_add(usage.output_tokens)
        {
            return ProbeResult {
                status: ProviderStatus::InvalidResponse,
                usage: None,
            };
        }
        let latency_ms = i64::try_from(started.elapsed().as_millis())
            .unwrap_or(i64::MAX)
            .min(30_000);
        ProbeResult {
            status: ProviderStatus::Connected,
            usage: Some(ProbeUsage {
                input_tokens: usage.input_tokens,
                output_tokens: usage.output_tokens,
                total_tokens: usage.total_tokens,
                latency_ms,
            }),
        }
    }
}

fn map_http_status(status: StatusCode) -> ProviderStatus {
    match status {
        StatusCode::UNAUTHORIZED => ProviderStatus::InvalidKey,
        StatusCode::FORBIDDEN => ProviderStatus::Forbidden,
        StatusCode::TOO_MANY_REQUESTS => ProviderStatus::RateLimited,
        StatusCode::REQUEST_TIMEOUT | StatusCode::GATEWAY_TIMEOUT => ProviderStatus::Timeout,
        status if status.is_server_error() => ProviderStatus::Unavailable,
        _ => ProviderStatus::InvalidResponse,
    }
}

#[derive(Debug, Deserialize)]
struct OpenAiResponse {
    status: String,
    usage: Option<OpenAiUsage>,
}

#[derive(Debug, Deserialize)]
struct OpenAiUsage {
    input_tokens: i64,
    output_tokens: i64,
    total_tokens: i64,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        secrets::{CredentialBackend, CredentialError},
        workspace::create_workspace,
    };
    use std::{
        collections::HashMap,
        fs, io,
        path::PathBuf,
        sync::{Arc, Mutex},
        time::SystemTime,
    };
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::{TcpListener, TcpStream},
        task::JoinHandle,
    };

    #[derive(Default)]
    struct MemoryKeychain(Mutex<HashMap<String, Vec<u8>>>);

    impl CredentialBackend for MemoryKeychain {
        fn write(&self, reference: &str, secret: &[u8]) -> Result<(), CredentialError> {
            self.0
                .lock()
                .map_err(|_| CredentialError::Unavailable)?
                .insert(reference.to_owned(), secret.to_vec());
            Ok(())
        }
        fn read(&self, reference: &str) -> Result<Zeroizing<Vec<u8>>, CredentialError> {
            self.0
                .lock()
                .map_err(|_| CredentialError::Unavailable)?
                .get(reference)
                .cloned()
                .map(Zeroizing::new)
                .ok_or(CredentialError::Missing)
        }
        fn delete(&self, reference: &str) -> Result<(), CredentialError> {
            self.0
                .lock()
                .map_err(|_| CredentialError::Unavailable)?
                .remove(reference)
                .map(|_| ())
                .ok_or(CredentialError::Missing)
        }
    }

    struct TempDatabase(PathBuf);

    impl TempDatabase {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "social-agent-studio-ai-provider-{}-{}.sqlite3",
                std::process::id(),
                SystemTime::now()
                    .duration_since(SystemTime::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            Self(path)
        }
    }

    impl Drop for TempDatabase {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
            let _ = fs::remove_file(self.0.with_extension("sqlite3-shm"));
            let _ = fs::remove_file(self.0.with_extension("sqlite3-wal"));
        }
    }

    async fn read_request(stream: &mut TcpStream) -> io::Result<Vec<u8>> {
        let mut bytes = Vec::new();
        let mut chunk = [0; 8192];
        loop {
            let count = stream.read(&mut chunk).await?;
            if count == 0 {
                break;
            }
            bytes.extend_from_slice(&chunk[..count]);
            let Some(header_end) = bytes.windows(4).position(|window| window == b"\r\n\r\n") else {
                continue;
            };
            let headers = String::from_utf8_lossy(&bytes[..header_end]);
            let content_length = headers
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse::<usize>().ok())
                        .flatten()
                })
                .unwrap_or(0);
            if bytes.len() >= header_end + 4 + content_length {
                break;
            }
        }
        Ok(bytes)
    }

    async fn fixture(response: Vec<u8>, delay: Duration) -> (String, JoinHandle<Vec<u8>>) {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind local provider fixture");
        let address = listener.local_addr().expect("fixture address");
        let worker = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.expect("accept provider probe");
            let request = read_request(&mut socket)
                .await
                .expect("read provider request");
            if !delay.is_zero() {
                tokio::time::sleep(delay).await;
            }
            let _ = socket.write_all(&response).await;
            request
        });
        (format!("http://{address}/v1/responses"), worker)
    }

    fn response(status: u16, body: &[u8], extra_headers: &str) -> Vec<u8> {
        let reason = match status {
            200 => "OK",
            302 => "Found",
            401 => "Unauthorized",
            403 => "Forbidden",
            429 => "Too Many Requests",
            _ => "Fixture",
        };
        let mut head = format!(
            "HTTP/1.1 {status} {reason}\r\nContent-Length: {}\r\nConnection: close\r\n",
            body.len()
        );
        head.push_str(extra_headers);
        if !extra_headers.is_empty() && !extra_headers.ends_with("\r\n") {
            head.push_str("\r\n");
        }
        head.push_str("\r\n");
        [head.as_bytes(), body].concat()
    }

    #[test]
    fn probe_sends_fixed_small_request_and_returns_usage_without_output_or_key() {
        tauri::async_runtime::block_on(async {
            let body = br#"{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"private-output-canary"}]}],"usage":{"input_tokens":12,"output_tokens":2,"total_tokens":14}}"#;
            let (endpoint, worker) = fixture(response(200, body, ""), Duration::ZERO).await;
            let client = OpenAiResponsesClient::for_test(endpoint, Duration::from_secs(2)).unwrap();
            let result = client.probe(b"key-canary", OPENAI_MODEL).await;
            let request = worker.await.expect("fixture task");
            let request_text = String::from_utf8(request.clone()).expect("HTTP request");
            let header_end = request
                .windows(4)
                .position(|window| window == b"\r\n\r\n")
                .unwrap()
                + 4;
            let request_body: serde_json::Value =
                serde_json::from_slice(&request[header_end..]).unwrap();
            assert!(request_text.starts_with("POST /v1/responses HTTP/1.1\r\n"));
            assert!(
                request_text
                    .to_ascii_lowercase()
                    .contains("authorization: bearer key-canary")
            );
            assert_eq!(request_body["model"], OPENAI_MODEL);
            assert_eq!(request_body["input"], TEST_PROMPT);
            assert_eq!(request_body["max_output_tokens"], TEST_MAX_OUTPUT_TOKENS);
            assert_eq!(request_body["store"], false);
            assert_eq!(request_body["tools"], serde_json::json!([]));
            assert_eq!(request_body["reasoning"]["effort"], "none");
            let serialized = serde_json::to_string(&result).unwrap();
            assert_eq!(result.status, ProviderStatus::Connected);
            assert_eq!(result.usage.unwrap().total_tokens, 14);
            assert!(!serialized.contains("key-canary"));
            assert!(!serialized.contains("private-output-canary"));
        });
    }

    #[test]
    fn provider_errors_are_mapped_without_reading_or_returning_provider_body() {
        tauri::async_runtime::block_on(async {
            for (status_code, expected) in [
                (401, ProviderStatus::InvalidKey),
                (403, ProviderStatus::Forbidden),
                (429, ProviderStatus::RateLimited),
                (503, ProviderStatus::Unavailable),
            ] {
                let body = b"provider error includes secret-canary and raw details";
                let (endpoint, worker) =
                    fixture(response(status_code, body, ""), Duration::ZERO).await;
                let client =
                    OpenAiResponsesClient::for_test(endpoint, Duration::from_secs(2)).unwrap();
                let result = client.probe(b"secret-canary", OPENAI_MODEL).await;
                let request = worker.await.expect("fixture task");
                assert!(!String::from_utf8_lossy(&request).contains("provider error includes"));
                let serialized = serde_json::to_string(&result).unwrap();
                assert_eq!(result.status, expected);
                assert!(result.usage.is_none());
                assert!(!serialized.contains("secret-canary"));
                assert!(!serialized.contains("raw details"));
            }
        });
    }

    #[test]
    fn provider_probe_does_not_follow_redirects() {
        tauri::async_runtime::block_on(async {
            let body = br#"{"status":"completed","usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}"#;
            let (endpoint, worker) = fixture(
                response(
                    302,
                    body,
                    "Location: https://127.0.0.1:1/redirect-target\r\n",
                ),
                Duration::ZERO,
            )
            .await;
            let client = OpenAiResponsesClient::for_test(endpoint, Duration::from_secs(2)).unwrap();
            let result = client.probe(b"key-canary", OPENAI_MODEL).await;
            worker.await.expect("fixture task");
            assert_eq!(result.status, ProviderStatus::InvalidResponse);
            assert!(result.usage.is_none());
        });
    }

    #[test]
    fn provider_probe_rejects_oversized_and_malformed_success_responses() {
        tauri::async_runtime::block_on(async {
            let large = vec![b'x'; MAX_RESPONSE_BYTES + 1];
            let (endpoint, worker) = fixture(response(200, &large, ""), Duration::ZERO).await;
            let client = OpenAiResponsesClient::for_test(endpoint, Duration::from_secs(2)).unwrap();
            let oversized = client.probe(b"key-canary", OPENAI_MODEL).await;
            worker.await.expect("oversize fixture task");
            assert_eq!(oversized.status, ProviderStatus::InvalidResponse);

            let (endpoint, worker) = fixture(response(200, b"not-json", ""), Duration::ZERO).await;
            let client = OpenAiResponsesClient::for_test(endpoint, Duration::from_secs(2)).unwrap();
            let malformed = client.probe(b"key-canary", OPENAI_MODEL).await;
            worker.await.expect("malformed fixture task");
            assert_eq!(malformed.status, ProviderStatus::InvalidResponse);
        });
    }

    #[test]
    fn provider_probe_times_out_without_automatic_retry() {
        tauri::async_runtime::block_on(async {
            let body = br#"{"status":"completed","usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}"#;
            let (endpoint, worker) =
                fixture(response(200, body, ""), Duration::from_millis(120)).await;
            let client =
                OpenAiResponsesClient::for_test(endpoint, Duration::from_millis(30)).unwrap();
            let result = client.probe(b"key-canary", OPENAI_MODEL).await;
            worker.await.expect("timeout fixture task");
            assert_eq!(result.status, ProviderStatus::Timeout);
            assert!(result.usage.is_none());
        });
    }

    #[test]
    fn key_resolution_checks_the_expected_workspace_before_provider_egress() {
        tauri::async_runtime::block_on(async {
            let temp = TempDatabase::new();
            let database = Database::open(&temp.0).await.expect("open database");
            let keychain = Arc::new(MemoryKeychain::default());
            let vault = SecretVault::with_backend(keychain);
            let first = create_workspace(&database, "First", "UTC", "en")
                .await
                .unwrap();
            vault
                .save_ai_provider_key(&database, &first.id, "test-key".to_owned())
                .await
                .unwrap();
            let second = create_workspace(&database, "Second", "UTC", "en")
                .await
                .unwrap();
            assert_eq!(
                vault
                    .resolve_ai_provider_key(&database, &first.id)
                    .await
                    .unwrap_err(),
                SecretError::WorkspaceChanged,
            );
            assert_eq!(
                vault
                    .resolve_ai_provider_key(&database, &second.id)
                    .await
                    .unwrap_err(),
                SecretError::NoSavedKey,
            );
        });
    }

    #[test]
    fn provider_configuration_is_workspace_scoped_and_successful_test_usage_is_persisted_safely() {
        tauri::async_runtime::block_on(async {
            let temp = TempDatabase::new();
            let database = Database::open(&temp.0).await.expect("open database");
            let vault = SecretVault::with_backend(Arc::new(MemoryKeychain::default()));
            let first = create_workspace(&database, "First", "UTC", "en")
                .await
                .unwrap();
            let models = list_models(&database, &first.id).await.unwrap();
            assert_eq!(models.len(), 1);
            assert_eq!(models[0].model_id, OPENAI_MODEL);
            assert!(
                get_configuration(&database, &first.id)
                    .await
                    .unwrap()
                    .is_none()
            );
            assert_eq!(
                configure_provider(&database, &first.id, "other", OPENAI_MODEL)
                    .await
                    .unwrap_err(),
                ProviderError::InvalidProvider,
            );
            configure_provider(&database, &first.id, OPENAI_PROVIDER, OPENAI_MODEL)
                .await
                .expect("save curated provider/model");
            vault
                .save_ai_provider_key(&database, &first.id, "private-key-canary".to_owned())
                .await
                .expect("save test key in fake Keychain");

            let response_body = br#"{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"private-output-canary"}]}],"usage":{"input_tokens":19,"output_tokens":2,"total_tokens":21}}"#;
            let (endpoint, worker) =
                fixture(response(200, response_body, ""), Duration::ZERO).await;
            let client = OpenAiResponsesClient::for_test(endpoint, Duration::from_secs(2)).unwrap();
            let result = test_connection_with_client(&database, &vault, &first.id, &client)
                .await
                .expect("run local provider fixture");
            let request = worker.await.expect("fixture task");
            assert!(String::from_utf8_lossy(&request).contains("private-key-canary"));
            assert_eq!(result.status, ProviderStatus::Connected);
            assert_eq!(result.usage.as_ref().unwrap().total_tokens, 21);
            let configuration = get_configuration(&database, &first.id)
                .await
                .unwrap()
                .unwrap();
            assert_eq!(configuration.last_test_state, ProviderStatus::Connected);
            assert!(configuration.last_test_at.is_some());
            let history = list_usage(&database, &first.id).await.unwrap();
            assert_eq!(history.len(), 1);
            assert_eq!(history[0].total_tokens, 21);
            let serialized = serde_json::to_string(&result).unwrap();
            assert!(!serialized.contains("private-key-canary"));
            assert!(!serialized.contains("private-output-canary"));

            let second = create_workspace(&database, "Second", "UTC", "en")
                .await
                .unwrap();
            assert_eq!(
                list_usage(&database, &first.id).await.unwrap_err(),
                ProviderError::WorkspaceChanged,
            );
            assert!(
                get_configuration(&database, &second.id)
                    .await
                    .unwrap()
                    .is_none()
            );
        });
    }

    #[test]
    fn workspace_switch_during_test_discards_late_usage_result() {
        tauri::async_runtime::block_on(async {
            let temp = TempDatabase::new();
            let database = Database::open(&temp.0).await.expect("open database");
            let vault = SecretVault::with_backend(Arc::new(MemoryKeychain::default()));
            let first = create_workspace(&database, "First", "UTC", "en")
                .await
                .unwrap();
            configure_provider(&database, &first.id, OPENAI_PROVIDER, OPENAI_MODEL)
                .await
                .unwrap();
            vault
                .save_ai_provider_key(&database, &first.id, "private-key-canary".to_owned())
                .await
                .unwrap();
            let second = create_workspace(&database, "Second", "UTC", "en")
                .await
                .unwrap();
            crate::workspace::select_workspace(&database, &first.id)
                .await
                .unwrap();
            let response_body = br#"{"status":"completed","usage":{"input_tokens":8,"output_tokens":1,"total_tokens":9}}"#;
            let (endpoint, worker) =
                fixture(response(200, response_body, ""), Duration::from_millis(120)).await;
            let client = OpenAiResponsesClient::for_test(endpoint, Duration::from_secs(2)).unwrap();
            let call = test_connection_with_client(&database, &vault, &first.id, &client);
            let switch = async {
                tokio::time::sleep(Duration::from_millis(20)).await;
                crate::workspace::select_workspace(&database, &second.id).await
            };
            let (result, switch_result) = tokio::join!(call, switch);
            worker.await.expect("fixture task");
            switch_result.expect("switch selected workspace during provider wait");
            assert_eq!(result.unwrap_err(), ProviderError::WorkspaceChanged);
            let usage_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ai_usage")
                .fetch_one(database.pool())
                .await
                .unwrap();
            assert_eq!(usage_count, 0);
        });
    }
}
