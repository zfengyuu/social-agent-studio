use crate::{
    database::Database,
    facebook_targets::{
        FacebookTargetError, FacebookTargetKind, FacebookTargetSummary, list_facebook_targets,
    },
};
use reqwest::{Client, StatusCode};
use serde::Serialize;
use serde_json::{Map, Value};
use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};
use tokio::sync::Mutex;
use url::Url;
use zeroize::Zeroizing;

const GRAPH_API_BASE: &str = "https://graph.facebook.com/v27.0";
const GRAPH_API_USER_AGENT: &str = "SocialAgentStudio/0.1.0";
const MAX_READ_LIMIT: u8 = 25;
const MAX_ACCESS_TOKEN_BYTES: usize = 8_192;
const MAX_GRAPH_RESPONSE_BYTES: usize = 512 * 1024;
const GRAPH_REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_ACTIVE_READ_GRANTS: usize = 32;
const READ_GRANT_TTL: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FacebookReaderError {
    TargetUnavailable,
    TargetNotReady,
    UnsupportedTarget,
    InvalidPageId,
    InvalidPostReference,
    PostNotRead,
    InvalidAccessToken,
    InvalidLimit,
    TokenRejected,
    PermissionDenied,
    RateLimited,
    Unavailable,
    InvalidResponse,
    Database,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FacebookReadBatch<T> {
    pub items: Vec<T>,
    pub has_more: bool,
    pub duplicate_count: usize,
    pub incomplete_count: usize,
    pub truncated_count: usize,
    pub read_id: Option<String>,
}

#[derive(Default)]
pub(crate) struct FacebookReaderState {
    grants: Mutex<HashMap<String, PageReadGrant>>,
}

struct PageReadGrant {
    mapping_id: String,
    post_ids: HashSet<String>,
    created_at: Instant,
    expires_at: Instant,
}

impl FacebookReaderState {
    async fn register_feed_read(&self, mapping_id: &str, post_ids: HashSet<String>) -> String {
        let now = Instant::now();
        let mut grants = self.grants.lock().await;
        grants.retain(|_, grant| grant.expires_at > now);
        if grants.len() >= MAX_ACTIVE_READ_GRANTS
            && let Some(oldest_id) = grants
                .iter()
                .min_by_key(|(_, grant)| grant.created_at)
                .map(|(read_id, _)| read_id.clone())
        {
            grants.remove(&oldest_id);
        }
        let read_id = uuid::Uuid::new_v4().to_string();
        grants.insert(
            read_id.clone(),
            PageReadGrant {
                mapping_id: mapping_id.to_owned(),
                post_ids,
                created_at: now,
                expires_at: now + READ_GRANT_TTL,
            },
        );
        read_id
    }

    async fn contains_post(&self, read_id: &str, mapping_id: &str, post_id: &str) -> bool {
        let now = Instant::now();
        let mut grants = self.grants.lock().await;
        grants.retain(|_, grant| grant.expires_at > now);
        grants
            .get(read_id)
            .is_some_and(|grant| grant.mapping_id == mapping_id && grant.post_ids.contains(post_id))
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FacebookObservedPost {
    pub external_id: String,
    pub canonical_url: Option<String>,
    pub message: Option<String>,
    pub created_at: Option<String>,
    pub raw_source: Value,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FacebookObservedComment {
    pub external_id: String,
    pub parent_external_id: String,
    pub message: Option<String>,
    pub created_at: Option<String>,
    pub raw_source: Value,
}

pub(crate) async fn read_page_posts(
    reader_state: &FacebookReaderState,
    database: &Database,
    mapping_id: &str,
    access_token: Zeroizing<String>,
    limit: u8,
) -> Result<FacebookReadBatch<FacebookObservedPost>, FacebookReaderError> {
    validate_limit(limit)?;
    let target = find_readable_page_target(database, mapping_id).await?;
    let page_id = target
        .external_id
        .as_deref()
        .filter(|value| is_numeric_graph_id(value))
        .ok_or(FacebookReaderError::InvalidPageId)?;
    validate_access_token(access_token.as_bytes())?;
    let body = request_graph_page(
        &format!("{page_id}/feed"),
        access_token.as_bytes(),
        "id,message,created_time,permalink_url",
        None,
        limit,
    )
    .await?;
    let mut batch = parse_page_feed(&body, page_id, limit)?;
    let post_ids = batch
        .items
        .iter()
        .map(|post| post.external_id.clone())
        .collect();
    batch.read_id = Some(reader_state.register_feed_read(mapping_id, post_ids).await);
    Ok(batch)
}

pub(crate) async fn read_post_comments(
    reader_state: &FacebookReaderState,
    database: &Database,
    mapping_id: &str,
    read_id: &str,
    post_external_id: &str,
    access_token: Zeroizing<String>,
    limit: u8,
) -> Result<FacebookReadBatch<FacebookObservedComment>, FacebookReaderError> {
    validate_limit(limit)?;
    let target = find_readable_page_target(database, mapping_id).await?;
    let page_id = target
        .external_id
        .as_deref()
        .filter(|value| is_numeric_graph_id(value))
        .ok_or(FacebookReaderError::InvalidPageId)?;
    if !is_page_post_id(page_id, post_external_id) {
        return Err(FacebookReaderError::InvalidPostReference);
    }
    if !reader_state
        .contains_post(read_id, mapping_id, post_external_id)
        .await
    {
        return Err(FacebookReaderError::PostNotRead);
    }
    validate_access_token(access_token.as_bytes())?;
    let body = request_graph_page(
        &format!("{post_external_id}/comments"),
        access_token.as_bytes(),
        "id,message,created_time,permalink_url",
        Some("toplevel"),
        limit,
    )
    .await?;
    parse_post_comments(&body, page_id, post_external_id, limit)
}

async fn find_readable_page_target(
    database: &Database,
    mapping_id: &str,
) -> Result<FacebookTargetSummary, FacebookReaderError> {
    if uuid::Uuid::parse_str(mapping_id).is_err() {
        return Err(FacebookReaderError::TargetUnavailable);
    }
    let targets = list_facebook_targets(database)
        .await
        .map_err(|error| match error {
            FacebookTargetError::Database => FacebookReaderError::Database,
            _ => FacebookReaderError::TargetUnavailable,
        })?;
    let target = targets
        .into_iter()
        .find(|target| target.mapping_id == mapping_id)
        .ok_or(FacebookReaderError::TargetUnavailable)?;
    if target.kind != FacebookTargetKind::Page {
        return Err(FacebookReaderError::UnsupportedTarget);
    }
    if target.external_id.as_deref() != Some(target.identity_external_id.as_str()) {
        return Err(FacebookReaderError::TargetUnavailable);
    }
    if target.page_url_confirmed_at.is_none()
        || target.link_permission_confirmed_at.is_none()
        || !target.read_ready
    {
        return Err(FacebookReaderError::TargetNotReady);
    }
    Ok(target)
}

async fn request_graph_page(
    path: &str,
    access_token: &[u8],
    fields: &str,
    filter: Option<&str>,
    limit: u8,
) -> Result<Zeroizing<Vec<u8>>, FacebookReaderError> {
    let client = build_graph_client(true)?;
    request_graph_page_with_client(
        &client,
        GRAPH_API_BASE,
        path,
        access_token,
        fields,
        filter,
        limit,
    )
    .await
}

fn build_graph_client(https_only: bool) -> Result<Client, FacebookReaderError> {
    Client::builder()
        .timeout(GRAPH_REQUEST_TIMEOUT)
        .connect_timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .no_proxy()
        .https_only(https_only)
        .user_agent(GRAPH_API_USER_AGENT)
        .build()
        .map_err(|_| FacebookReaderError::Unavailable)
}

async fn request_graph_page_with_client(
    client: &Client,
    api_base: &str,
    path: &str,
    access_token: &[u8],
    fields: &str,
    filter: Option<&str>,
    limit: u8,
) -> Result<Zeroizing<Vec<u8>>, FacebookReaderError> {
    validate_limit(limit)?;
    let token = validate_access_token(access_token)?;
    let mut endpoint =
        Url::parse(&format!("{api_base}/{path}")).map_err(|_| FacebookReaderError::Unavailable)?;
    let limit_string = limit.to_string();
    {
        let mut query = endpoint.query_pairs_mut();
        query
            .append_pair("fields", fields)
            .append_pair("limit", &limit_string)
            .append_pair("access_token", token);
        if let Some(filter) = filter {
            query.append_pair("filter", filter);
        }
    }
    let mut response = client
        .get(endpoint)
        .send()
        .await
        .map_err(|_| FacebookReaderError::Unavailable)?;
    if response
        .content_length()
        .is_some_and(|length| length > MAX_GRAPH_RESPONSE_BYTES as u64)
    {
        return Err(FacebookReaderError::InvalidResponse);
    }
    let status = response.status();
    let mut body = Zeroizing::new(Vec::with_capacity(
        response
            .content_length()
            .unwrap_or(4096)
            .min(MAX_GRAPH_RESPONSE_BYTES as u64) as usize,
    ));
    loop {
        let chunk = response
            .chunk()
            .await
            .map_err(|_| FacebookReaderError::Unavailable)?;
        let Some(chunk) = chunk else { break };
        if body.len().saturating_add(chunk.len()) > MAX_GRAPH_RESPONSE_BYTES {
            return Err(FacebookReaderError::InvalidResponse);
        }
        body.extend_from_slice(&chunk);
    }
    if !status.is_success() {
        return Err(map_graph_error(status, &body));
    }
    Ok(body)
}

fn map_graph_error(status: StatusCode, body: &[u8]) -> FacebookReaderError {
    let code = serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|value| value.get("error")?.get("code")?.as_i64());
    match (status, code) {
        (_, Some(190)) | (StatusCode::UNAUTHORIZED, _) => FacebookReaderError::TokenRejected,
        (_, Some(200 | 210 | 283 | 368)) | (StatusCode::FORBIDDEN, _) => {
            FacebookReaderError::PermissionDenied
        }
        (_, Some(613 | 80001 | 80002)) => FacebookReaderError::RateLimited,
        (StatusCode::TOO_MANY_REQUESTS, _) => FacebookReaderError::RateLimited,
        (status, _) if status.is_server_error() => FacebookReaderError::Unavailable,
        // Unknown Graph errors stay generic; provider messages are untrusted and never surfaced.
        _ => FacebookReaderError::InvalidResponse,
    }
}

fn parse_page_feed(
    source: &[u8],
    page_id: &str,
    limit: u8,
) -> Result<FacebookReadBatch<FacebookObservedPost>, FacebookReaderError> {
    validate_limit(limit)?;
    if !is_numeric_graph_id(page_id) {
        return Err(FacebookReaderError::InvalidPageId);
    }
    let response = parse_graph_response(source)?;
    let mut batch = FacebookReadBatch {
        items: Vec::new(),
        has_more: response_has_next(&response),
        duplicate_count: 0,
        incomplete_count: 0,
        truncated_count: 0,
        read_id: None,
    };
    let mut seen = HashSet::new();
    for item in response_data(&response)? {
        let Some(external_id) = item.get("id").and_then(Value::as_str) else {
            batch.incomplete_count += 1;
            continue;
        };
        if !is_page_post_id(page_id, external_id) {
            batch.incomplete_count += 1;
            continue;
        }
        if !seen.insert(external_id.to_owned()) {
            batch.duplicate_count += 1;
            continue;
        }
        if batch.items.len() >= usize::from(limit) {
            batch.truncated_count += 1;
            continue;
        }
        let canonical_url = item
            .get("permalink_url")
            .and_then(Value::as_str)
            .and_then(canonical_facebook_url);
        if canonical_url.is_none() {
            batch.incomplete_count += 1;
        }
        batch.items.push(FacebookObservedPost {
            external_id: external_id.to_owned(),
            canonical_url: canonical_url.clone(),
            message: item
                .get("message")
                .and_then(Value::as_str)
                .map(str::to_owned),
            created_at: item
                .get("created_time")
                .and_then(Value::as_str)
                .map(str::to_owned),
            raw_source: project_raw_source(&item, canonical_url.as_deref()),
        });
    }
    Ok(batch)
}

fn parse_post_comments(
    source: &[u8],
    page_id: &str,
    post_external_id: &str,
    limit: u8,
) -> Result<FacebookReadBatch<FacebookObservedComment>, FacebookReaderError> {
    validate_limit(limit)?;
    if !is_numeric_graph_id(page_id) {
        return Err(FacebookReaderError::InvalidPageId);
    }
    if !is_page_post_id(page_id, post_external_id) {
        return Err(FacebookReaderError::InvalidPostReference);
    }
    let response = parse_graph_response(source)?;
    let mut batch = FacebookReadBatch {
        items: Vec::new(),
        has_more: response_has_next(&response),
        duplicate_count: 0,
        incomplete_count: 0,
        truncated_count: 0,
        read_id: None,
    };
    let mut seen = HashSet::new();
    for item in response_data(&response)? {
        let Some(external_id) = item.get("id").and_then(Value::as_str) else {
            batch.incomplete_count += 1;
            continue;
        };
        if !is_stable_graph_id(external_id) {
            batch.incomplete_count += 1;
            continue;
        }
        if !seen.insert(external_id.to_owned()) {
            batch.duplicate_count += 1;
            continue;
        }
        if batch.items.len() >= usize::from(limit) {
            batch.truncated_count += 1;
            continue;
        }
        let canonical_url = item
            .get("permalink_url")
            .and_then(Value::as_str)
            .and_then(canonical_facebook_url);
        if canonical_url.is_none() {
            batch.incomplete_count += 1;
        }
        batch.items.push(FacebookObservedComment {
            external_id: external_id.to_owned(),
            parent_external_id: post_external_id.to_owned(),
            message: item
                .get("message")
                .and_then(Value::as_str)
                .map(str::to_owned),
            created_at: item
                .get("created_time")
                .and_then(Value::as_str)
                .map(str::to_owned),
            raw_source: project_raw_source(&item, canonical_url.as_deref()),
        });
    }
    Ok(batch)
}

fn parse_graph_response(source: &[u8]) -> Result<Value, FacebookReaderError> {
    let response = serde_json::from_slice::<Value>(source)
        .map_err(|_| FacebookReaderError::InvalidResponse)?;
    if !response.is_object() {
        return Err(FacebookReaderError::InvalidResponse);
    }
    Ok(response)
}

fn response_data(response: &Value) -> Result<Vec<Value>, FacebookReaderError> {
    response
        .get("data")
        .and_then(Value::as_array)
        .cloned()
        .ok_or(FacebookReaderError::InvalidResponse)
}

fn response_has_next(response: &Value) -> bool {
    response
        .get("paging")
        .and_then(Value::as_object)
        .and_then(|paging| paging.get("next"))
        .and_then(Value::as_str)
        .is_some_and(|next| !next.is_empty())
}

fn project_raw_source(item: &Value, canonical_url: Option<&str>) -> Value {
    let mut projected = Map::new();
    if let Some(id) = item.get("id").and_then(Value::as_str) {
        projected.insert("id".to_owned(), Value::String(id.to_owned()));
    }
    if let Some(message) = item.get("message").and_then(Value::as_str) {
        projected.insert("message".to_owned(), Value::String(message.to_owned()));
    }
    if let Some(created_at) = item.get("created_time").and_then(Value::as_str) {
        projected.insert(
            "created_time".to_owned(),
            Value::String(created_at.to_owned()),
        );
    }
    if let Some(canonical_url) = canonical_url {
        projected.insert(
            "permalink_url".to_owned(),
            Value::String(canonical_url.to_owned()),
        );
    }
    Value::Object(projected)
}

fn canonical_facebook_url(value: &str) -> Option<String> {
    let parsed = Url::parse(value).ok()?;
    if parsed.scheme() != "https"
        || !matches!(
            parsed.host_str(),
            Some("facebook.com" | "www.facebook.com" | "m.facebook.com")
        )
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || parsed.path() == "/"
    {
        return None;
    }
    Some(parsed.to_string())
}

fn validate_access_token(access_token: &[u8]) -> Result<&str, FacebookReaderError> {
    if access_token.is_empty()
        || access_token.len() > MAX_ACCESS_TOKEN_BYTES
        || access_token.iter().any(u8::is_ascii_whitespace)
        || access_token.iter().any(u8::is_ascii_control)
    {
        return Err(FacebookReaderError::InvalidAccessToken);
    }
    std::str::from_utf8(access_token).map_err(|_| FacebookReaderError::InvalidAccessToken)
}

fn validate_limit(limit: u8) -> Result<(), FacebookReaderError> {
    if (1..=MAX_READ_LIMIT).contains(&limit) {
        Ok(())
    } else {
        Err(FacebookReaderError::InvalidLimit)
    }
}

fn is_numeric_graph_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 32 && value.bytes().all(|byte| byte.is_ascii_digit())
}

fn is_page_post_id(page_id: &str, post_id: &str) -> bool {
    post_id
        .strip_prefix(&format!("{page_id}_"))
        .is_some_and(is_stable_graph_id)
}

fn is_stable_graph_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 160
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

#[cfg(test)]
mod tests {
    use super::{
        FacebookReaderError, FacebookReaderState, MAX_ACTIVE_READ_GRANTS, build_graph_client,
        map_graph_error, parse_page_feed, parse_post_comments, request_graph_page_with_client,
        validate_access_token, validate_limit,
    };
    use serde_json::{Value, json};
    use std::time::{Duration, Instant};
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    const PAGE_ID: &str = "123456789";
    const POST_ID: &str = "123456789_1111";

    #[test]
    fn page_feed_deduplicates_stable_ids_and_marks_more_results_partial() {
        let source = json!({
            "data": [
                {"id": POST_ID, "message": "First copy", "created_time": "2026-12-12T10:00:00Z", "permalink_url": "https://www.facebook.com/studio/posts/one", "from": {"name": "not requested"}},
                {"id": POST_ID, "message": "Duplicate copy", "permalink_url": "https://www.facebook.com/studio/posts/one"}
            ],
            "paging": {"next": "https://graph.facebook.com/v27.0/page/feed?after=opaque"}
        });

        let batch = parse_page_feed(source.to_string().as_bytes(), PAGE_ID, 25).unwrap();

        assert_eq!(batch.items.len(), 1);
        assert_eq!(batch.items[0].external_id, POST_ID);
        assert_eq!(batch.items[0].message.as_deref(), Some("First copy"));
        assert_eq!(
            batch.items[0].canonical_url.as_deref(),
            Some("https://www.facebook.com/studio/posts/one")
        );
        assert_eq!(batch.duplicate_count, 1);
        assert_eq!(batch.incomplete_count, 0);
        assert!(batch.has_more);
        assert_eq!(batch.items[0].raw_source.get("from"), None);
    }

    #[test]
    fn page_feed_does_not_trust_off_host_permalinks_or_extra_fields() {
        let source = json!({
            "data": [{"id": POST_ID, "message": "text", "permalink_url": "https://evil.example/post", "unexpected": "not retained"}],
            "paging": {}
        });

        let batch = parse_page_feed(source.to_string().as_bytes(), PAGE_ID, 25).unwrap();

        assert_eq!(batch.items[0].canonical_url, None);
        assert_eq!(batch.items[0].raw_source.get("unexpected"), None);
        assert_eq!(batch.incomplete_count, 1);
        assert!(!batch.has_more);
    }

    #[test]
    fn comments_are_bound_to_the_selected_page_post_and_deduplicated() {
        let source = json!({
            "data": [
                {"id": "comment001", "message": "A comment"},
                {"id": "comment001", "message": "duplicate"}
            ],
            "paging": {}
        });

        let batch =
            parse_post_comments(source.to_string().as_bytes(), PAGE_ID, POST_ID, 25).unwrap();

        assert_eq!(batch.items.len(), 1);
        assert_eq!(batch.items[0].parent_external_id, POST_ID);
        assert_eq!(batch.duplicate_count, 1);
    }

    #[test]
    fn comments_reject_a_post_id_from_another_page() {
        let source = json!({"data": [], "paging": {}});
        assert_eq!(
            parse_post_comments(source.to_string().as_bytes(), PAGE_ID, "999999999_2222", 25,)
                .unwrap_err(),
            FacebookReaderError::InvalidPostReference
        );
    }

    #[test]
    fn read_limits_are_bounded() {
        assert!(validate_limit(1).is_ok());
        assert!(validate_limit(25).is_ok());
        assert_eq!(validate_limit(0), Err(FacebookReaderError::InvalidLimit));
        assert_eq!(validate_limit(26), Err(FacebookReaderError::InvalidLimit));
    }

    #[test]
    fn page_feed_never_returns_more_than_the_requested_limit() {
        let data = (0..26)
            .map(|index| {
                json!({
                    "id": format!("{PAGE_ID}_{index}"),
                    "message": format!("post {index}"),
                    "permalink_url": format!("https://www.facebook.com/studio/posts/{index}"),
                })
            })
            .collect::<Vec<_>>();
        let source = json!({"data": data, "paging": {}});

        let batch = parse_page_feed(source.to_string().as_bytes(), PAGE_ID, 25).unwrap();

        assert_eq!(batch.items.len(), 25);
        assert_eq!(batch.truncated_count, 1);
    }

    #[test]
    fn comment_edge_never_returns_more_than_the_requested_limit() {
        let data = (0..26)
            .map(|index| json!({"id": format!("comment{index}"), "message": format!("comment {index}")}))
            .collect::<Vec<_>>();
        let source = json!({"data": data, "paging": {}});

        let batch =
            parse_post_comments(source.to_string().as_bytes(), PAGE_ID, POST_ID, 25).unwrap();

        assert_eq!(batch.items.len(), 25);
        assert_eq!(batch.truncated_count, 1);
    }

    #[test]
    fn access_tokens_are_ephemeral_valid_utf8_without_whitespace_or_controls() {
        assert_eq!(validate_access_token(b"test-token").unwrap(), "test-token");
        assert_eq!(
            validate_access_token(b"  token").unwrap_err(),
            FacebookReaderError::InvalidAccessToken
        );
        assert_eq!(
            validate_access_token(b"token\n").unwrap_err(),
            FacebookReaderError::InvalidAccessToken
        );
        assert_eq!(
            validate_access_token(&[0xff]).unwrap_err(),
            FacebookReaderError::InvalidAccessToken
        );
    }

    #[tokio::test]
    async fn graph_reader_sends_a_bounded_get_to_the_pinned_page_edge() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            let mut chunk = [0; 2048];
            loop {
                let read = socket.read(&mut chunk).await.unwrap();
                if read == 0 {
                    break;
                }
                request.extend_from_slice(&chunk[..read]);
                if request.windows(4).any(|window| window == b"\r\n\r\n") {
                    break;
                }
            }
            let body = br#"{"data":[],"paging":{}}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            socket.write_all(response.as_bytes()).await.unwrap();
            socket.write_all(body).await.unwrap();
            String::from_utf8_lossy(&request).into_owned()
        });
        let client = build_graph_client(false).unwrap();
        let base = format!("http://{address}/v27.0");

        let body = request_graph_page_with_client(
            &client,
            &base,
            "123456789/feed",
            b"fixture-token",
            "id,message,created_time,permalink_url",
            None,
            25,
        )
        .await
        .unwrap();
        let request = server.await.unwrap();

        assert!(request.starts_with("GET /v27.0/123456789/feed?"));
        assert!(request.contains("access_token=fixture-token"));
        assert!(request.contains("limit=25"));
        assert!(request.contains("fields=id%2Cmessage%2Ccreated_time%2Cpermalink_url"));
        assert!(!request.to_ascii_lowercase().contains("cookie:"));
        assert_eq!(body.as_slice(), br#"{"data":[],"paging":{}}"#);
    }

    #[test]
    fn graph_errors_are_mapped_without_returning_provider_text() {
        let permission = map_graph_error(
            reqwest::StatusCode::BAD_REQUEST,
            br#"{"error":{"code":200,"message":"private provider detail"}}"#,
        );
        let token = map_graph_error(
            reqwest::StatusCode::BAD_REQUEST,
            br#"{"error":{"code":190,"message":"private provider detail"}}"#,
        );
        let rate_limit = map_graph_error(
            reqwest::StatusCode::BAD_REQUEST,
            br#"{"error":{"code":613,"message":"private provider detail"}}"#,
        );
        let restricted = map_graph_error(
            reqwest::StatusCode::BAD_REQUEST,
            br#"{"error":{"code":368,"message":"private provider detail"}}"#,
        );
        let unknown = map_graph_error(
            reqwest::StatusCode::BAD_REQUEST,
            br#"{"error":{"code":9999,"message":"private provider detail"}}"#,
        );

        assert_eq!(permission, FacebookReaderError::PermissionDenied);
        assert_eq!(token, FacebookReaderError::TokenRejected);
        assert_eq!(rate_limit, FacebookReaderError::RateLimited);
        assert_eq!(restricted, FacebookReaderError::PermissionDenied);
        assert_eq!(unknown, FacebookReaderError::InvalidResponse);
    }

    #[test]
    fn facebook_target_commands_are_registered_and_granted_to_the_main_window() {
        let command_manifest = include_str!("../build.rs");
        let capability: Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        let permissions = capability["permissions"].as_array().unwrap();
        for command in [
            "list_facebook_targets",
            "create_facebook_target",
            "confirm_facebook_page_url",
            "record_facebook_target_review",
            "record_facebook_group_membership",
            "read_facebook_page_posts",
            "read_facebook_post_comments",
        ] {
            let permission = format!("allow-{}", command.replace('_', "-"));
            assert!(
                command_manifest.contains(&format!("\"{command}\"")),
                "{command} must be listed in the generated command manifest"
            );
            assert!(
                permissions
                    .iter()
                    .any(|entry| entry.as_str() == Some(&permission)),
                "{permission} must be granted to the main-window capability"
            );
        }
    }

    #[tokio::test]
    async fn comment_reads_require_a_post_from_the_same_recent_page_read() {
        let state = FacebookReaderState::default();
        let read_id = state
            .register_feed_read("mapping-a", [POST_ID.to_owned()].into_iter().collect())
            .await;

        assert!(state.contains_post(&read_id, "mapping-a", POST_ID).await);
        assert!(!state.contains_post(&read_id, "mapping-b", POST_ID).await);
        assert!(
            !state
                .contains_post(&read_id, "mapping-a", "123456789_2222")
                .await
        );
        assert!(
            !state
                .contains_post("unknown-read", "mapping-a", POST_ID)
                .await
        );
    }

    #[tokio::test]
    async fn comment_read_grants_expire_and_the_in_memory_grant_table_stays_bounded() {
        let state = FacebookReaderState::default();
        let expired_id = state
            .register_feed_read("mapping-a", [POST_ID.to_owned()].into_iter().collect())
            .await;
        {
            let mut grants = state.grants.lock().await;
            grants.get_mut(&expired_id).unwrap().expires_at =
                Instant::now() - Duration::from_secs(1);
        }
        assert!(!state.contains_post(&expired_id, "mapping-a", POST_ID).await);

        for index in 0..=MAX_ACTIVE_READ_GRANTS {
            state
                .register_feed_read(
                    &format!("mapping-{index}"),
                    [POST_ID.to_owned()].into_iter().collect(),
                )
                .await;
        }
        assert!(state.grants.lock().await.len() <= MAX_ACTIVE_READ_GRANTS);
    }
}
