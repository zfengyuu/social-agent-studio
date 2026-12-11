use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use http_body_util::{BodyExt, Empty, combinators::UnsyncBoxBody};
use hyper::{
    Method, Request, Response, StatusCode, Uri,
    body::{Bytes, Incoming},
    header::{self, HeaderValue},
    server::conn::http1,
    service::service_fn,
};
use hyper_util::rt::TokioIo;
use native_tls::TlsConnector as NativeTlsConnector;
use std::{
    error::Error,
    fmt,
    future::Future,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    pin::Pin,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, copy_bidirectional},
    net::{TcpListener, TcpStream},
    sync::{OwnedSemaphorePermit, Semaphore, mpsc},
    task::JoinSet,
    time::timeout,
};
use tokio_native_tls::TlsConnector;
use uuid::Uuid;
use zeroize::Zeroizing;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const RELAY_AUTH_TIMEOUT: Duration = Duration::from_secs(8);
const MAX_ACTIVE_RELAY_CLIENTS: usize = 128;
const MAX_CONNECT_RESPONSE_BYTES: usize = 16_384;

type RelayBody = UnsyncBoxBody<Bytes, hyper::Error>;
type RelayTask = Pin<Box<dyn Future<Output = ()> + Send + 'static>>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ProxyProtocol {
    Http,
    Https,
    Socks5,
}

impl ProxyProtocol {
    pub(crate) fn parse(value: &str) -> Result<Self, ProxyError> {
        match value {
            "http" => Ok(Self::Http),
            "https" => Ok(Self::Https),
            "socks5" => Ok(Self::Socks5),
            _ => Err(ProxyError::InvalidProtocol),
        }
    }
}

pub(crate) struct ProxyConfig {
    pub protocol: ProxyProtocol,
    pub host: String,
    pub port: u16,
    pub credentials: Option<Zeroizing<Vec<u8>>>,
    #[cfg(test)]
    test_tls_connector: Option<TlsConnector>,
}

impl ProxyConfig {
    pub(crate) fn new(
        protocol: ProxyProtocol,
        host: String,
        port: u16,
        credentials: Option<Zeroizing<Vec<u8>>>,
    ) -> Self {
        Self {
            protocol,
            host,
            port,
            credentials,
            #[cfg(test)]
            test_tls_connector: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ProxyError {
    InvalidProtocol,
    InvalidCredentials,
    ListenerUnavailable,
    UpstreamUnavailable,
    UpstreamRejected,
    InvalidSocksRequest,
}

impl fmt::Display for ProxyError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::InvalidProtocol => "The saved proxy protocol is invalid.",
            Self::InvalidCredentials => "The saved proxy credentials are invalid.",
            Self::ListenerUnavailable => "The local proxy relay could not be started.",
            Self::UpstreamUnavailable => "The configured proxy could not be reached.",
            Self::UpstreamRejected => "The configured proxy rejected the connection request.",
            Self::InvalidSocksRequest => "The browser sent an invalid proxy connection request.",
        })
    }
}

impl Error for ProxyError {}

pub(crate) struct ProxyRelay {
    address: SocketAddr,
    credentials: Arc<RelayCredentials>,
    task: tokio::task::JoinHandle<()>,
}

struct RelayCredentials {
    username: Zeroizing<String>,
    password: Zeroizing<String>,
}

impl ProxyRelay {
    pub(crate) async fn start(config: ProxyConfig) -> Result<Self, ProxyError> {
        Self::start_with_credentials(
            config,
            Zeroizing::new(Uuid::new_v4().to_string()),
            Zeroizing::new(Uuid::new_v4().to_string()),
        )
        .await
    }

    async fn start_with_credentials(
        config: ProxyConfig,
        username: Zeroizing<String>,
        password: Zeroizing<String>,
    ) -> Result<Self, ProxyError> {
        validate_relay_credential(&username, true)?;
        validate_relay_credential(&password, false)?;
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .map_err(|_| ProxyError::ListenerUnavailable)?;
        let address = listener
            .local_addr()
            .map_err(|_| ProxyError::ListenerUnavailable)?;
        if !address.ip().is_loopback() {
            return Err(ProxyError::ListenerUnavailable);
        }
        let config = Arc::new(config);
        let credentials = Arc::new(RelayCredentials { username, password });
        let relay_credentials = Arc::clone(&credentials);
        let client_limit = Arc::new(Semaphore::new(MAX_ACTIVE_RELAY_CLIENTS));
        let (accept_tunnel_tx, mut tunnel_rx) = mpsc::unbounded_channel::<RelayTask>();
        let task = tokio::spawn(async move {
            let mut clients = JoinSet::new();
            loop {
                tokio::select! {
                    accepted = listener.accept() => match accepted {
                        Ok((stream, _)) => {
                            let permit = match Arc::clone(&client_limit).try_acquire_owned() {
                                Ok(permit) => permit,
                                Err(_) => {
                                    drop(stream);
                                    continue;
                                }
                            };
                            let config = Arc::clone(&config);
                            let credentials = Arc::clone(&relay_credentials);
                            let tunnel_tx = accept_tunnel_tx.clone();
                            clients.spawn(async move {
                                serve_proxy_client(stream, config, credentials, tunnel_tx, permit).await;
                            });
                        }
                        Err(_) => break,
                    },
                    Some(tunnel) = tunnel_rx.recv() => {
                        clients.spawn(tunnel);
                    }
                    _ = clients.join_next(), if !clients.is_empty() => {}
                }
            }
        });
        Ok(Self {
            address,
            credentials,
            task,
        })
    }

    #[cfg(test)]
    pub(crate) fn local_addr(&self) -> SocketAddr {
        self.address
    }

    pub(crate) fn server_url(&self) -> String {
        format!("http://{}:{}", self.address.ip(), self.address.port())
    }

    pub(crate) fn relay_credentials(&self) -> (&str, &str) {
        (&self.credentials.username, &self.credentials.password)
    }
}

fn validate_relay_credential(value: &str, is_username: bool) -> Result<(), ProxyError> {
    if value.is_empty()
        || value.len() > u8::MAX as usize
        || value.chars().any(char::is_control)
        || (is_username && value.contains(':'))
    {
        return Err(ProxyError::InvalidCredentials);
    }
    Ok(())
}

impl Drop for ProxyRelay {
    fn drop(&mut self) {
        self.task.abort();
    }
}

pub(crate) async fn test_connection(config: ProxyConfig) -> Result<u64, ProxyError> {
    let started = Instant::now();
    timeout(
        CONNECT_TIMEOUT,
        connect_upstream(&config, "example.com", 443),
    )
    .await
    .map_err(|_| ProxyError::UpstreamUnavailable)??;
    Ok(started.elapsed().as_millis().min(u64::MAX as u128) as u64)
}

trait AsyncStream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T> AsyncStream for T where T: AsyncRead + AsyncWrite + Unpin + Send {}

async fn serve_proxy_client(
    client: TcpStream,
    config: Arc<ProxyConfig>,
    credentials: Arc<RelayCredentials>,
    tunnel_tx: mpsc::UnboundedSender<RelayTask>,
    permit: OwnedSemaphorePermit,
) {
    let authenticated = Arc::new(AtomicBool::new(false));
    let service_authenticated = Arc::clone(&authenticated);
    let client_permit = Arc::new(Mutex::new(Some(permit)));
    let service = service_fn(move |request: Request<Incoming>| {
        let config = Arc::clone(&config);
        let credentials = Arc::clone(&credentials);
        let authenticated = Arc::clone(&service_authenticated);
        let client_permit = Arc::clone(&client_permit);
        let tunnel_tx = tunnel_tx.clone();
        async move {
            Ok::<_, std::convert::Infallible>(
                handle_proxy_request(
                    request,
                    config,
                    credentials,
                    authenticated,
                    client_permit,
                    tunnel_tx,
                )
                .await,
            )
        }
    });
    let connection = http1::Builder::new()
        .serve_connection(TokioIo::new(client), service)
        .with_upgrades();
    tokio::pin!(connection);
    let authentication_deadline = tokio::time::sleep(RELAY_AUTH_TIMEOUT);
    tokio::pin!(authentication_deadline);
    loop {
        if authenticated.load(Ordering::Acquire) {
            let _ = connection.as_mut().await;
            break;
        }
        tokio::select! {
            _ = connection.as_mut() => break,
            _ = &mut authentication_deadline => {
                if !authenticated.load(Ordering::Acquire) {
                    break;
                }
            }
        }
    }
}

async fn handle_proxy_request(
    mut request: Request<Incoming>,
    config: Arc<ProxyConfig>,
    credentials: Arc<RelayCredentials>,
    authenticated: Arc<AtomicBool>,
    client_permit: Arc<Mutex<Option<OwnedSemaphorePermit>>>,
    tunnel_tx: mpsc::UnboundedSender<RelayTask>,
) -> Response<RelayBody> {
    if !has_valid_relay_authorization(request.headers(), &credentials) {
        let mut response = proxy_error_response(StatusCode::PROXY_AUTHENTICATION_REQUIRED);
        response.headers_mut().insert(
            header::PROXY_AUTHENTICATE,
            HeaderValue::from_static("Basic realm=\"Social Agent Studio local relay\""),
        );
        return response;
    }
    authenticated.store(true, Ordering::Release);

    if request.method() == Method::CONNECT {
        let Some((host, port)) = request
            .uri()
            .authority()
            .and_then(|authority| target_from_authority(authority, 443))
        else {
            return proxy_error_response(StatusCode::BAD_REQUEST);
        };
        let upstream = match timeout(CONNECT_TIMEOUT, connect_upstream(&config, &host, port)).await
        {
            Ok(Ok(upstream)) => upstream,
            _ => return proxy_error_response(StatusCode::BAD_GATEWAY),
        };
        let on_upgrade = hyper::upgrade::on(&mut request);
        let permit = match client_permit.lock() {
            Ok(mut permit) => permit.take(),
            Err(_) => None,
        };
        let Some(permit) = permit else {
            return proxy_error_response(StatusCode::SERVICE_UNAVAILABLE);
        };
        let tunnel: RelayTask = Box::pin(async move {
            let _permit = permit;
            if let Ok(upgraded) = on_upgrade.await {
                let mut client = TokioIo::new(upgraded);
                let mut upstream = upstream;
                let _ = copy_bidirectional(&mut client, upstream.as_mut()).await;
            }
        });
        if tunnel_tx.send(tunnel).is_err() {
            return proxy_error_response(StatusCode::BAD_GATEWAY);
        }
        return empty_proxy_response(StatusCode::OK);
    }

    let Some((host, port)) = http_request_target(request.uri()) else {
        return proxy_error_response(StatusCode::BAD_REQUEST);
    };
    let (upstream, tunnel_to_origin) = match timeout(CONNECT_TIMEOUT, async {
        match config.protocol {
            ProxyProtocol::Http | ProxyProtocol::Https => connect_http_proxy(&config)
                .await
                .map(|stream| (stream, false)),
            ProxyProtocol::Socks5 => connect_upstream(&config, &host, port)
                .await
                .map(|stream| (stream, true)),
        }
    })
    .await
    {
        Ok(Ok(upstream)) => upstream,
        _ => return proxy_error_response(StatusCode::BAD_GATEWAY),
    };
    let (mut sender, connection) =
        match hyper::client::conn::http1::handshake(TokioIo::new(upstream)).await {
            Ok(connection) => connection,
            Err(_) => return proxy_error_response(StatusCode::BAD_GATEWAY),
        };
    let driver: RelayTask = Box::pin(async move {
        let _ = connection.await;
    });
    if tunnel_tx.send(driver).is_err() {
        return proxy_error_response(StatusCode::BAD_GATEWAY);
    }

    request.headers_mut().remove(header::PROXY_AUTHORIZATION);
    request
        .headers_mut()
        .remove(hyper::header::HeaderName::from_static("proxy-connection"));
    if config.protocol == ProxyProtocol::Https
        && let Some(credentials) = config.credentials.as_ref()
    {
        let encoded = match encode_basic_credentials(credentials) {
            Ok(encoded) => encoded,
            Err(_) => return proxy_error_response(StatusCode::BAD_GATEWAY),
        };
        let authorization = match HeaderValue::from_str(&format!("Basic {encoded}")) {
            Ok(value) => value,
            Err(_) => return proxy_error_response(StatusCode::BAD_GATEWAY),
        };
        request
            .headers_mut()
            .insert(header::PROXY_AUTHORIZATION, authorization);
    }
    if !request.headers().contains_key(header::HOST)
        && let Some(authority) = request.uri().authority()
        && let Ok(value) = HeaderValue::from_str(authority.as_str())
    {
        request.headers_mut().insert(header::HOST, value);
    }
    if tunnel_to_origin {
        let path_and_query = request
            .uri()
            .path_and_query()
            .map(|value| value.as_str())
            .filter(|value| !value.is_empty())
            .unwrap_or("/");
        let uri = match Uri::builder().path_and_query(path_and_query).build() {
            Ok(uri) => uri,
            Err(_) => return proxy_error_response(StatusCode::BAD_REQUEST),
        };
        *request.uri_mut() = uri;
    }
    match sender.send_request(request).await {
        Ok(response) => response.map(BodyExt::boxed_unsync),
        Err(_) => proxy_error_response(StatusCode::BAD_GATEWAY),
    }
}

fn has_valid_relay_authorization(headers: &hyper::HeaderMap, expected: &RelayCredentials) -> bool {
    let Some(value) = headers.get(header::PROXY_AUTHORIZATION) else {
        return false;
    };
    let Ok(value) = value.to_str() else {
        return false;
    };
    let Some((scheme, encoded)) = value.split_once(' ') else {
        return false;
    };
    if !scheme.eq_ignore_ascii_case("Basic") {
        return false;
    }
    let Ok(decoded) = BASE64.decode(encoded) else {
        return false;
    };
    let decoded = Zeroizing::new(decoded);
    let mut expected_pair = Zeroizing::new(Vec::with_capacity(
        expected.username.len() + expected.password.len() + 1,
    ));
    expected_pair.extend_from_slice(expected.username.as_bytes());
    expected_pair.push(b':');
    expected_pair.extend_from_slice(expected.password.as_bytes());
    constant_time_equal(&decoded, &expected_pair)
}

fn constant_time_equal(actual: &[u8], expected: &[u8]) -> bool {
    if actual.len() != expected.len() {
        return false;
    }
    actual
        .iter()
        .zip(expected)
        .fold(0u8, |difference, (actual, expected)| {
            difference | (actual ^ expected)
        })
        == 0
}

fn target_from_authority(
    authority: &hyper::http::uri::Authority,
    default_port: u16,
) -> Option<(String, u16)> {
    if authority.as_str().contains('@') {
        return None;
    }
    let host = authority.host().trim_matches(['[', ']']);
    let port = authority.port_u16().unwrap_or(default_port);
    if host.is_empty()
        || port == 0
        || !host.is_ascii()
        || host.bytes().any(|byte| byte.is_ascii_control())
    {
        return None;
    }
    Some((host.to_owned(), port))
}

fn http_request_target(uri: &Uri) -> Option<(String, u16)> {
    if uri.scheme_str() != Some("http") {
        return None;
    }
    let authority = uri.authority()?;
    target_from_authority(authority, 80)
}

async fn connect_http_proxy(config: &ProxyConfig) -> Result<Box<dyn AsyncStream>, ProxyError> {
    match config.protocol {
        ProxyProtocol::Http => Ok(Box::new(connect_proxy(config).await?)),
        ProxyProtocol::Https => {
            let stream = connect_proxy(config).await?;
            let connector = tls_connector(config)?;
            let stream = connector
                .connect(&config.host, stream)
                .await
                .map_err(|_| ProxyError::UpstreamUnavailable)?;
            Ok(Box::new(stream))
        }
        ProxyProtocol::Socks5 => Err(ProxyError::InvalidProtocol),
    }
}

fn empty_proxy_body() -> RelayBody {
    Empty::<Bytes>::new()
        .map_err(|never| match never {})
        .boxed_unsync()
}

fn empty_proxy_response(status: StatusCode) -> Response<RelayBody> {
    let mut response = Response::new(empty_proxy_body());
    *response.status_mut() = status;
    response
}

fn proxy_error_response(status: StatusCode) -> Response<RelayBody> {
    let mut response = empty_proxy_response(status);
    response
        .headers_mut()
        .insert(header::CONNECTION, HeaderValue::from_static("close"));
    response
}

async fn connect_upstream(
    config: &ProxyConfig,
    destination_host: &str,
    destination_port: u16,
) -> Result<Box<dyn AsyncStream>, ProxyError> {
    match config.protocol {
        ProxyProtocol::Http => {
            let mut stream = connect_proxy(config).await?;
            send_http_connect(&mut stream, destination_host, destination_port, None).await?;
            Ok(Box::new(stream))
        }
        ProxyProtocol::Https => {
            let stream = connect_proxy(config).await?;
            let connector = tls_connector(config)?;
            let mut stream = connector
                .connect(&config.host, stream)
                .await
                .map_err(|_| ProxyError::UpstreamUnavailable)?;
            send_http_connect(
                &mut stream,
                destination_host,
                destination_port,
                config.credentials.as_ref().map(|value| value.as_slice()),
            )
            .await?;
            Ok(Box::new(stream))
        }
        ProxyProtocol::Socks5 => {
            if config.credentials.is_some() {
                return Err(ProxyError::InvalidCredentials);
            }
            let mut stream = connect_proxy(config).await?;
            send_socks_connect(&mut stream, destination_host, destination_port).await?;
            Ok(Box::new(stream))
        }
    }
}

fn tls_connector(config: &ProxyConfig) -> Result<TlsConnector, ProxyError> {
    #[cfg(test)]
    if let Some(connector) = &config.test_tls_connector {
        return Ok(connector.clone());
    }
    #[cfg(not(test))]
    let _ = config;
    NativeTlsConnector::new()
        .map(TlsConnector::from)
        .map_err(|_| ProxyError::UpstreamUnavailable)
}

async fn connect_proxy(config: &ProxyConfig) -> Result<TcpStream, ProxyError> {
    timeout(
        CONNECT_TIMEOUT,
        TcpStream::connect((config.host.as_str(), config.port)),
    )
    .await
    .map_err(|_| ProxyError::UpstreamUnavailable)?
    .map_err(|_| ProxyError::UpstreamUnavailable)
}

async fn send_http_connect<S>(
    stream: &mut S,
    destination_host: &str,
    destination_port: u16,
    credentials: Option<&[u8]>,
) -> Result<(), ProxyError>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let mut request = Zeroizing::new(Vec::with_capacity(512));
    request.extend_from_slice(b"CONNECT ");
    if destination_host.contains(':') && !destination_host.starts_with('[') {
        request.extend_from_slice(b"[");
        request.extend_from_slice(destination_host.as_bytes());
        request.extend_from_slice(b"]");
    } else {
        request.extend_from_slice(destination_host.as_bytes());
    }
    let host_header = if destination_host.contains(':') && !destination_host.starts_with('[') {
        format!("[{destination_host}]")
    } else {
        destination_host.to_owned()
    };
    request.extend_from_slice(
        format!(":{destination_port} HTTP/1.1\r\nHost: {host_header}:{destination_port}\r\n")
            .as_bytes(),
    );
    if let Some(credentials) = credentials {
        let encoded = Zeroizing::new(encode_basic_credentials(credentials)?);
        request.extend_from_slice(b"Proxy-Authorization: Basic ");
        request.extend_from_slice(encoded.as_bytes());
        request.extend_from_slice(b"\r\n");
    }
    request.extend_from_slice(b"Proxy-Connection: Keep-Alive\r\n\r\n");
    stream
        .write_all(&request)
        .await
        .map_err(|_| ProxyError::UpstreamUnavailable)?;
    stream
        .flush()
        .await
        .map_err(|_| ProxyError::UpstreamUnavailable)?;

    let mut response = Zeroizing::new(Vec::with_capacity(256));
    let mut byte = [0u8; 1];
    while !response.ends_with(b"\r\n\r\n") && response.len() < MAX_CONNECT_RESPONSE_BYTES {
        stream
            .read_exact(&mut byte)
            .await
            .map_err(|_| ProxyError::UpstreamRejected)?;
        response.push(byte[0]);
    }
    if response.len() >= MAX_CONNECT_RESPONSE_BYTES {
        return Err(ProxyError::UpstreamRejected);
    }
    let status_line = response
        .split(|byte| *byte == b'\n')
        .next()
        .ok_or(ProxyError::UpstreamRejected)?;
    let status_line = std::str::from_utf8(status_line).map_err(|_| ProxyError::UpstreamRejected)?;
    let status = status_line
        .split_ascii_whitespace()
        .nth(1)
        .and_then(|value| value.parse::<u16>().ok())
        .ok_or(ProxyError::UpstreamRejected)?;
    if !(200..300).contains(&status) {
        return Err(ProxyError::UpstreamRejected);
    }
    Ok(())
}

fn encode_basic_credentials(credentials: &[u8]) -> Result<String, ProxyError> {
    let separator = credentials
        .iter()
        .position(|byte| *byte == 0)
        .ok_or(ProxyError::InvalidCredentials)?;
    let username = &credentials[..separator];
    let password = &credentials[separator + 1..];
    if username.is_empty() || password.is_empty() || username.contains(&b':') {
        return Err(ProxyError::InvalidCredentials);
    }
    let mut user_pass = Zeroizing::new(Vec::with_capacity(username.len() + password.len() + 1));
    user_pass.extend_from_slice(username);
    user_pass.push(b':');
    user_pass.extend_from_slice(password);
    Ok(BASE64.encode(&user_pass))
}

async fn send_socks_connect(
    stream: &mut TcpStream,
    destination_host: &str,
    destination_port: u16,
) -> Result<(), ProxyError> {
    stream
        .write_all(&[5, 1, 0])
        .await
        .map_err(|_| ProxyError::UpstreamUnavailable)?;
    let mut method = [0u8; 2];
    stream
        .read_exact(&mut method)
        .await
        .map_err(|_| ProxyError::UpstreamUnavailable)?;
    if method != [5, 0] {
        return Err(ProxyError::UpstreamRejected);
    }
    let mut request = Vec::with_capacity(4 + destination_host.len() + 2);
    request.extend_from_slice(&[5, 1, 0]);
    if let Ok(address) = destination_host.parse::<IpAddr>() {
        match address {
            IpAddr::V4(address) => {
                request.push(1);
                request.extend_from_slice(&address.octets());
            }
            IpAddr::V6(address) => {
                request.push(4);
                request.extend_from_slice(&address.octets());
            }
        }
    } else {
        if destination_host.is_empty()
            || destination_host.len() > 255
            || !destination_host.is_ascii()
            || destination_host
                .bytes()
                .any(|byte| byte.is_ascii_control() || byte == b' ')
        {
            return Err(ProxyError::InvalidSocksRequest);
        }
        request.push(3);
        request.push(destination_host.len() as u8);
        request.extend_from_slice(destination_host.as_bytes());
    }
    request.extend_from_slice(&destination_port.to_be_bytes());
    stream
        .write_all(&request)
        .await
        .map_err(|_| ProxyError::UpstreamUnavailable)?;
    let mut reply = [0u8; 4];
    stream
        .read_exact(&mut reply)
        .await
        .map_err(|_| ProxyError::UpstreamRejected)?;
    if reply[0] != 5 || reply[1] != 0 {
        return Err(ProxyError::UpstreamRejected);
    }
    let tail_len = match reply[3] {
        1 => 4,
        3 => {
            let mut length = [0u8; 1];
            stream
                .read_exact(&mut length)
                .await
                .map_err(|_| ProxyError::UpstreamRejected)?;
            length[0] as usize
        }
        4 => 16,
        _ => return Err(ProxyError::UpstreamRejected),
    };
    let mut tail = vec![0u8; tail_len + 2];
    stream
        .read_exact(&mut tail)
        .await
        .map_err(|_| ProxyError::UpstreamRejected)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{ProxyConfig, ProxyProtocol, ProxyRelay, encode_basic_credentials};
    use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
    use rcgen::generate_simple_self_signed;
    use std::{
        io::{Read, Write},
        net::{TcpListener, TcpStream},
        thread,
        time::Duration,
    };
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio_native_tls::TlsConnector;
    use zeroize::Zeroizing;

    #[test]
    fn https_proxy_basic_auth_encodes_the_zeroized_username_password_pair() {
        let encoded = encode_basic_credentials(b"proxy-user\0proxy-secret-canary")
            .expect("encode valid HTTPS proxy credentials");
        assert_eq!(encoded, "cHJveHktdXNlcjpwcm94eS1zZWNyZXQtY2FuYXJ5");
        assert!(!encoded.contains("proxy-user"));
        assert!(!encoded.contains("proxy-secret-canary"));
        assert!(encode_basic_credentials(b"missing-separator").is_err());
    }

    #[test]
    fn https_proxy_authentication_is_sent_only_inside_verified_tls() {
        tauri::async_runtime::block_on(async {
            let credentials = Zeroizing::new(b"proxy-user\0proxy-secret-canary".to_vec());
            let expected_auth = format!(
                "Proxy-Authorization: Basic {}",
                encode_basic_credentials(&credentials).expect("encode fixture credentials")
            );
            let (upstream_port, certificate_pem, fixture) =
                start_https_proxy(expected_auth.clone()).await;
            let root = native_tls::Certificate::from_pem(certificate_pem.as_bytes())
                .expect("parse local test root certificate");
            let native_connector = native_tls::TlsConnector::builder()
                .add_root_certificate(root)
                .build()
                .expect("trust only the local HTTPS fixture certificate");
            let mut config = ProxyConfig::new(
                ProxyProtocol::Https,
                "127.0.0.1".to_owned(),
                upstream_port,
                Some(credentials),
            );
            config.test_tls_connector = Some(TlsConnector::from(native_connector));
            let relay = ProxyRelay::start(config)
                .await
                .expect("start authenticated local HTTP relay");
            let mut client = connect_via_relay(&relay, "target.test");
            client.write_all(b"ping").expect("write tunneled payload");
            let mut echoed = [0; 4];
            client.read_exact(&mut echoed).expect("read echoed payload");
            assert_eq!(&echoed, b"ping");
            let request = fixture.await.expect("HTTPS fixture completes");
            assert!(request.starts_with("CONNECT target.test:443 HTTP/1.1\r\n"));
            assert!(
                request.contains(&expected_auth),
                "upstream request did not contain expected auth: {request:?}"
            );
            assert!(!request.contains("proxy-secret-canary"));
        });
    }

    fn start_http_proxy(status: u16) -> (u16, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind local HTTP proxy fixture");
        listener
            .set_nonblocking(true)
            .expect("set fixture accept timeout");
        let port = listener.local_addr().expect("fixture address").port();
        let worker = thread::spawn(move || {
            let deadline = std::time::Instant::now() + Duration::from_secs(3);
            let (mut stream, _) = loop {
                match listener.accept() {
                    Ok(accepted) => break accepted,
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        if std::time::Instant::now() >= deadline {
                            return String::new();
                        }
                        thread::sleep(Duration::from_millis(10));
                    }
                    Err(error) => panic!("accept relay upstream: {error}"),
                }
            };
            stream
                .set_nonblocking(false)
                .expect("set accepted fixture stream blocking");
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .expect("set fixture timeout");
            let mut request = Vec::new();
            let mut byte = [0u8; 1];
            while !request.ends_with(b"\r\n\r\n") && request.len() < 16_384 {
                stream.read_exact(&mut byte).expect("read CONNECT header");
                request.push(byte[0]);
            }
            let request = String::from_utf8(request).expect("CONNECT header is ASCII");
            assert!(!request.to_ascii_lowercase().contains("proxy-authorization"));
            write!(
                stream,
                "HTTP/1.1 {status} Fixture\r\nContent-Length: 0\r\n\r\n"
            )
            .expect("write proxy response");
            if status == 200 {
                let mut payload = [0u8; 4];
                if stream.read_exact(&mut payload).is_ok() {
                    stream.write_all(&payload).expect("echo tunneled payload");
                }
            }
            request
        });
        (port, worker)
    }

    fn start_http_proxy_with_request() -> (u16, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind local HTTP proxy fixture");
        let port = listener.local_addr().expect("fixture address").port();
        let worker = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept relay upstream");
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .expect("set fixture timeout");
            let mut connect_request = Vec::new();
            let mut byte = [0u8; 1];
            while !connect_request.ends_with(b"\r\n\r\n") {
                stream.read_exact(&mut byte).expect("read upstream request");
                connect_request.push(byte[0]);
            }
            let request = String::from_utf8(connect_request).expect("HTTP request is ASCII");
            assert!(
                !request.starts_with("CONNECT "),
                "ordinary HTTP must not be tunneled with CONNECT: {request:?}"
            );
            assert!(!request.to_ascii_lowercase().contains("proxy-authorization"));
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok")
                .expect("write fixture response");
            request
        });
        (port, worker)
    }

    fn start_http_forward_benchmark_proxy(
        request_count: usize,
    ) -> (u16, thread::JoinHandle<usize>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind benchmark HTTP proxy");
        let port = listener
            .local_addr()
            .expect("benchmark proxy address")
            .port();
        let worker = thread::spawn(move || {
            let mut completed = 0;
            for _ in 0..request_count {
                let (mut stream, _) = listener.accept().expect("accept benchmark request");
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .expect("set benchmark request timeout");
                let mut request = Vec::new();
                let mut byte = [0u8; 1];
                while !request.ends_with(b"\r\n\r\n") {
                    stream
                        .read_exact(&mut byte)
                        .expect("read benchmark request headers");
                    request.push(byte[0]);
                }
                let request = String::from_utf8(request).expect("benchmark request is UTF-8");
                assert!(request.starts_with("GET http://origin.test/perf?sample=1 HTTP/1.1\r\n"));
                assert!(!request.to_ascii_lowercase().contains("proxy-authorization"));
                stream
                    .write_all(
                        b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok",
                    )
                    .expect("write benchmark response");
                completed += 1;
            }
            completed
        });
        (port, worker)
    }

    fn start_observable_tunnel_proxy() -> (u16, thread::JoinHandle<std::io::Result<usize>>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind tunnel proxy fixture");
        let port = listener.local_addr().expect("fixture address").port();
        let worker = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept relay tunnel");
            stream
                .set_read_timeout(Some(Duration::from_secs(2)))
                .expect("set tunnel fixture timeout");
            let mut request = Vec::new();
            let mut byte = [0u8; 1];
            while !request.ends_with(b"\r\n\r\n") {
                stream.read_exact(&mut byte).expect("read upstream CONNECT");
                request.push(byte[0]);
            }
            stream
                .write_all(b"HTTP/1.1 200 Connection established\r\n\r\n")
                .expect("accept upstream CONNECT");
            stream.read(&mut byte)
        });
        (port, worker)
    }

    fn start_tunnel_limit_proxy(
        max_connections: usize,
    ) -> (u16, thread::JoinHandle<Vec<TcpStream>>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind tunnel limit fixture");
        listener
            .set_nonblocking(true)
            .expect("set tunnel fixture accept timeout");
        let port = listener.local_addr().expect("fixture address").port();
        let worker = thread::spawn(move || {
            let mut streams = Vec::with_capacity(max_connections);
            let mut last_accept = std::time::Instant::now();
            loop {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        stream
                            .set_nonblocking(false)
                            .expect("set accepted tunnel fixture stream blocking");
                        stream
                            .set_read_timeout(Some(Duration::from_secs(2)))
                            .expect("set tunnel fixture timeout");
                        let mut request = Vec::new();
                        let mut byte = [0u8; 1];
                        while !request.ends_with(b"\r\n\r\n") {
                            stream.read_exact(&mut byte).expect("read upstream CONNECT");
                            request.push(byte[0]);
                        }
                        stream
                            .write_all(b"HTTP/1.1 200 Connection established\r\n\r\n")
                            .expect("accept upstream CONNECT");
                        streams.push(stream);
                        last_accept = std::time::Instant::now();
                        if streams.len() > max_connections {
                            return streams;
                        }
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        if last_accept.elapsed() >= Duration::from_millis(300) {
                            return streams;
                        }
                        thread::sleep(Duration::from_millis(2));
                    }
                    Err(error) => panic!("accept tunnel fixture: {error}"),
                }
            }
        });
        (port, worker)
    }

    async fn start_https_proxy(
        expected_auth: String,
    ) -> (u16, String, tokio::task::JoinHandle<String>) {
        let certified = generate_simple_self_signed(vec!["127.0.0.1".to_owned()])
            .expect("generate ephemeral HTTPS proxy certificate");
        let certificate_pem = certified.cert.pem();
        let server_config = tokio_rustls::rustls::ServerConfig::builder()
            .with_no_client_auth()
            .with_single_cert(
                vec![certified.cert.der().clone()],
                tokio_rustls::rustls::pki_types::PrivateKeyDer::Pkcs8(
                    tokio_rustls::rustls::pki_types::PrivatePkcs8KeyDer::from(
                        certified.signing_key.serialize_der(),
                    ),
                ),
            )
            .expect("build local HTTPS proxy TLS configuration");
        let acceptor = tokio_rustls::TlsAcceptor::from(std::sync::Arc::new(server_config));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind local HTTPS proxy fixture");
        let port = listener.local_addr().expect("HTTPS fixture address").port();
        let worker = tokio::spawn(async move {
            let (socket, _) = listener
                .accept()
                .await
                .expect("accept relay TLS connection");
            let mut stream = acceptor
                .accept(socket)
                .await
                .expect("accept client TLS connection");
            let mut request = Vec::new();
            let mut byte = [0u8; 1];
            while !request.ends_with(b"\r\n\r\n") && request.len() < 16_384 {
                stream
                    .read_exact(&mut byte)
                    .await
                    .expect("read encrypted CONNECT header");
                request.push(byte[0]);
            }
            let request = String::from_utf8(request).expect("CONNECT header is UTF-8");
            assert!(request.contains(&expected_auth));
            assert!(!request.contains("proxy-user"));
            assert!(!request.contains("proxy-secret-canary"));
            stream
                .write_all(b"HTTP/1.1 200 Connection established\r\n\r\n")
                .await
                .expect("accept CONNECT inside TLS");
            let mut payload = [0u8; 4];
            stream
                .read_exact(&mut payload)
                .await
                .expect("read tunneled payload");
            stream
                .write_all(&payload)
                .await
                .expect("echo tunneled payload");
            request
        });
        (port, certificate_pem, worker)
    }

    async fn start_https_forward_proxy(
        expected_auth: String,
    ) -> (u16, String, tokio::task::JoinHandle<String>) {
        let certified = generate_simple_self_signed(vec!["127.0.0.1".to_owned()])
            .expect("generate ephemeral HTTPS proxy certificate");
        let certificate_pem = certified.cert.pem();
        let server_config = tokio_rustls::rustls::ServerConfig::builder()
            .with_no_client_auth()
            .with_single_cert(
                vec![certified.cert.der().clone()],
                tokio_rustls::rustls::pki_types::PrivateKeyDer::Pkcs8(
                    tokio_rustls::rustls::pki_types::PrivatePkcs8KeyDer::from(
                        certified.signing_key.serialize_der(),
                    ),
                ),
            )
            .expect("build local HTTPS proxy TLS configuration");
        let acceptor = tokio_rustls::TlsAcceptor::from(std::sync::Arc::new(server_config));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind local HTTPS proxy fixture");
        let port = listener.local_addr().expect("HTTPS fixture address").port();
        let worker = tokio::spawn(async move {
            let (socket, _) = listener
                .accept()
                .await
                .expect("accept relay TLS connection");
            let mut stream = acceptor
                .accept(socket)
                .await
                .expect("accept client TLS connection");
            let mut request = Vec::new();
            let mut byte = [0u8; 1];
            while !request.ends_with(b"\r\n\r\n") && request.len() < 16_384 {
                stream
                    .read_exact(&mut byte)
                    .await
                    .expect("read encrypted forward-proxy request");
                request.push(byte[0]);
            }
            let request = String::from_utf8(request).expect("HTTP proxy request is UTF-8");
            assert!(request.starts_with("GET http://origin.test/secure?q=1 HTTP/1.1\r\n"));
            assert!(
                request.contains(&expected_auth),
                "upstream request did not contain expected auth: {request:?}"
            );
            assert!(!request.contains("proxy-user"));
            assert!(!request.contains("proxy-secret-canary"));
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok")
                .await
                .expect("write HTTPS proxy fixture response");
            request
        });
        (port, certificate_pem, worker)
    }

    fn start_socks_proxy() -> (u16, thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind local SOCKS fixture");
        let port = listener.local_addr().expect("fixture address").port();
        let worker = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept relay upstream");
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .expect("set fixture timeout");
            let mut greeting = [0u8; 3];
            stream
                .read_exact(&mut greeting)
                .expect("read upstream greeting");
            assert_eq!(greeting, [5, 1, 0]);
            stream.write_all(&[5, 0]).expect("accept no-auth mode");
            let mut request = [0u8; 10];
            stream
                .read_exact(&mut request)
                .expect("read upstream CONNECT");
            assert_eq!(&request[..4], &[5, 1, 0, 3]);
            assert_eq!(request[4], 11);
            assert_eq!(&request[5..], b"targe");
            let mut request_tail = [0u8; 8];
            stream
                .read_exact(&mut request_tail)
                .expect("read remaining CONNECT");
            assert_eq!(&request_tail[..6], b"t.test");
            assert_eq!(&request_tail[6..], &443u16.to_be_bytes());
            stream
                .write_all(&[5, 0, 0, 1, 127, 0, 0, 1, 0, 0])
                .expect("accept SOCKS CONNECT");
            let mut payload = [0u8; 4];
            stream
                .read_exact(&mut payload)
                .expect("read tunneled payload");
            stream.write_all(&payload).expect("echo tunneled payload");
        });
        (port, worker)
    }

    fn send_connect_via_relay(
        relay: &ProxyRelay,
        destination: &str,
        credentials: Option<(&str, &str)>,
    ) -> (TcpStream, String) {
        let mut client = TcpStream::connect(relay.local_addr()).expect("connect local HTTP relay");
        client
            .set_read_timeout(Some(Duration::from_secs(3)))
            .expect("set HTTP relay timeout");
        let mut request =
            format!("CONNECT {destination}:443 HTTP/1.1\r\nHost: {destination}:443\r\n");
        if let Some((username, password)) = credentials {
            let pair = format!("{username}:{password}");
            request.push_str("Proxy-Authorization: Basic ");
            request.push_str(&BASE64.encode(pair.as_bytes()));
            request.push_str("\r\n");
        }
        request.push_str("\r\n");
        client
            .write_all(request.as_bytes())
            .expect("send HTTP CONNECT");
        let response = read_http_headers(&mut client).expect("read HTTP proxy response");
        (client, response)
    }

    fn read_http_headers(stream: &mut TcpStream) -> std::io::Result<String> {
        let mut response = Vec::new();
        let mut byte = [0u8; 1];
        while !response.ends_with(b"\r\n\r\n") && response.len() < 16_384 {
            stream.read_exact(&mut byte)?;
            response.push(byte[0]);
        }
        String::from_utf8(response).map_err(std::io::Error::other)
    }

    fn connect_via_relay(relay: &ProxyRelay, destination: &str) -> TcpStream {
        let (client, response) =
            send_connect_via_relay(relay, destination, Some(relay.relay_credentials()));
        assert!(
            response.starts_with("HTTP/1.1 200"),
            "unexpected relay response: {response}"
        );
        client
    }

    #[test]
    fn local_relay_rejects_unauthenticated_http_connect_requests() {
        tauri::async_runtime::block_on(async {
            let (upstream_port, fixture) = start_http_proxy(200);
            let config = ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                upstream_port,
                None,
            );
            let relay = ProxyRelay::start(config)
                .await
                .expect("start local proxy relay");
            let (_client, response) = send_connect_via_relay(&relay, "target.test", None);
            assert!(
                response.starts_with("HTTP/1.1 407"),
                "expected proxy authentication challenge, got {response:?}"
            );
            assert!(
                fixture
                    .join()
                    .expect("unauthenticated fixture completes")
                    .is_empty(),
                "unauthenticated request reached upstream"
            );
        });
    }

    #[test]
    fn local_relay_drops_connections_above_the_active_client_limit() {
        tauri::async_runtime::block_on(async {
            let relay = ProxyRelay::start(ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                8080,
                None,
            ))
            .await
            .expect("start local HTTP relay");
            let mut clients = Vec::with_capacity(super::MAX_ACTIVE_RELAY_CLIENTS + 1);
            for _ in 0..=super::MAX_ACTIVE_RELAY_CLIENTS {
                clients.push(TcpStream::connect(relay.local_addr()).expect("connect relay"));
            }
            let excess = clients.last_mut().expect("excess client exists");
            excess
                .set_read_timeout(Some(Duration::from_secs(2)))
                .expect("set excess-client timeout");
            let mut byte = [0u8; 1];
            let closed = match excess.read(&mut byte) {
                Ok(0) => true,
                Err(error) => matches!(
                    error.kind(),
                    std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::BrokenPipe
                ),
                Ok(_) => false,
            };
            assert!(
                closed,
                "excess relay connection was not closed within its timeout"
            );
        });
    }

    #[test]
    fn established_connect_tunnels_count_toward_the_active_client_limit() {
        tauri::async_runtime::block_on(async {
            let max_connections = super::MAX_ACTIVE_RELAY_CLIENTS;
            let (upstream_port, upstream_worker) = start_tunnel_limit_proxy(max_connections);
            let relay = ProxyRelay::start(ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                upstream_port,
                None,
            ))
            .await
            .expect("start authenticated local relay");
            let (username, password) = relay.relay_credentials();
            let pair = format!("{username}:{password}");
            let authorization = BASE64.encode(pair.as_bytes());
            let mut clients = Vec::with_capacity(max_connections);
            let mut excess_rejected = false;

            for index in 0..=max_connections {
                let mut client = TcpStream::connect(relay.local_addr()).expect("connect relay");
                client
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .expect("set CONNECT response timeout");
                write!(
                    client,
                    "CONNECT tunnel-{index}.test:443 HTTP/1.1\r\nHost: tunnel-{index}.test:443\r\nProxy-Authorization: Basic {authorization}\r\n\r\n"
                )
                .expect("request authenticated tunnel");
                match read_http_headers(&mut client) {
                    Ok(response) if index < max_connections => {
                        assert!(response.starts_with("HTTP/1.1 200"), "got {response:?}");
                        clients.push(client);
                    }
                    Err(_) if index == max_connections => excess_rejected = true,
                    Ok(response) if index == max_connections => {
                        excess_rejected = response.starts_with("HTTP/1.1 503");
                    }
                    result => panic!("unexpected tunnel response at {index}: {result:?}"),
                }
            }

            let upstreams = upstream_worker.join().expect("tunnel fixture completes");
            let accepted = upstreams.len();
            drop(relay);
            drop(upstreams);
            drop(clients);
            assert!(
                excess_rejected,
                "the relay accepted a CONNECT beyond its limit"
            );
            assert_eq!(accepted, max_connections);
        });
    }

    #[test]
    fn dropping_relay_closes_an_established_connect_tunnel() {
        tauri::async_runtime::block_on(async {
            let (upstream_port, upstream_worker) = start_observable_tunnel_proxy();
            let relay = ProxyRelay::start(ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                upstream_port,
                None,
            ))
            .await
            .expect("start authenticated local relay");
            let (mut client, response) =
                send_connect_via_relay(&relay, "target.test", Some(relay.relay_credentials()));
            assert!(response.starts_with("HTTP/1.1 200"));
            client
                .set_read_timeout(Some(Duration::from_secs(2)))
                .expect("set local tunnel timeout");

            drop(relay);
            let mut byte = [0u8; 1];
            let client_closed = match client.read(&mut byte) {
                Ok(0) => true,
                Err(error) => matches!(
                    error.kind(),
                    std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::BrokenPipe
                ),
                Ok(_) => false,
            };
            let upstream_closed = matches!(
                upstream_worker.join().expect("upstream fixture completes"),
                Ok(0)
            );
            assert!(
                client_closed,
                "local browser tunnel stayed open after relay drop"
            );
            assert!(
                upstream_closed,
                "upstream tunnel stayed open after relay drop"
            );
        });
    }

    #[test]
    fn authenticated_local_http_relay_connects_through_an_http_proxy() {
        tauri::async_runtime::block_on(async {
            let (upstream_port, fixture) = start_http_proxy(200);
            let config = ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                upstream_port,
                None,
            );
            let relay = ProxyRelay::start(config)
                .await
                .expect("start authenticated local HTTP relay");
            assert!(relay.local_addr().ip().is_loopback());
            let mut client = connect_via_relay(&relay, "target.test");
            client.write_all(b"ping").expect("write test payload");
            let mut echoed = [0; 4];
            let echo_result = client.read_exact(&mut echoed);
            let request = fixture.join().expect("HTTP fixture completes");
            assert!(
                echo_result.is_ok(),
                "relay closed the tunnel; upstream saw {request:?}"
            );
            assert_eq!(&echoed, b"ping");
            assert!(request.starts_with("CONNECT target.test:443 HTTP/1.1\r\n"));
        });
    }

    #[test]
    fn authenticated_local_http_relay_supports_socks5_upstreams() {
        tauri::async_runtime::block_on(async {
            let (upstream_port, fixture) = start_socks_proxy();
            let config = ProxyConfig::new(
                ProxyProtocol::Socks5,
                "127.0.0.1".to_owned(),
                upstream_port,
                None,
            );
            let relay = ProxyRelay::start(config)
                .await
                .expect("start authenticated local HTTP relay");
            let mut client = connect_via_relay(&relay, "target.test");
            client.write_all(b"ping").expect("write test payload");
            let mut echoed = [0; 4];
            client.read_exact(&mut echoed).expect("read echoed payload");
            assert_eq!(&echoed, b"ping");
            fixture.join().expect("SOCKS fixture completes");
        });
    }

    #[test]
    fn authenticated_local_relay_forwards_plain_http_without_proxy_credentials() {
        tauri::async_runtime::block_on(async {
            let (upstream_port, fixture) = start_http_proxy_with_request();
            let relay = ProxyRelay::start(ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                upstream_port,
                None,
            ))
            .await
            .expect("start local HTTP relay");
            let (username, password) = relay.relay_credentials();
            let pair = format!("{username}:{password}");
            let authorization = BASE64.encode(pair.as_bytes());
            let mut client = TcpStream::connect(relay.local_addr()).expect("connect relay");
            client
                .set_read_timeout(Some(Duration::from_secs(3)))
                .expect("set relay timeout");
            write!(
                client,
                "GET http://origin.test/path?q=1 HTTP/1.1\r\nHost: origin.test\r\nProxy-Authorization: Basic {authorization}\r\nConnection: close\r\n\r\n"
            )
            .expect("send authenticated HTTP request");
            let mut response = String::new();
            client
                .read_to_string(&mut response)
                .expect("read forwarded HTTP response");
            assert!(response.starts_with("HTTP/1.1 200 OK"), "got {response:?}");
            assert!(response.ends_with("ok"), "got {response:?}");
            let request = fixture.join().expect("HTTP proxy fixture completes");
            assert!(request.starts_with("GET http://origin.test/path?q=1 HTTP/1.1\r\n"));
            assert!(
                request
                    .to_ascii_lowercase()
                    .contains("host: origin.test\r\n"),
                "upstream request was {request:?}"
            );
        });
    }

    #[test]
    #[ignore = "manual local-only HTTP relay latency benchmark"]
    fn local_relay_http_performance_baseline() {
        tauri::async_runtime::block_on(async {
            const REQUESTS: usize = 100;
            let (upstream_port, fixture) = start_http_forward_benchmark_proxy(REQUESTS);
            let relay = ProxyRelay::start(ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                upstream_port,
                None,
            ))
            .await
            .expect("start benchmark relay");
            let (username, password) = relay.relay_credentials();
            let authorization = BASE64.encode(format!("{username}:{password}").as_bytes());
            let mut samples = Vec::with_capacity(REQUESTS);
            let started = std::time::Instant::now();
            for _ in 0..REQUESTS {
                let mut client = TcpStream::connect(relay.local_addr()).expect("connect relay");
                client
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .expect("set benchmark relay timeout");
                let request_started = std::time::Instant::now();
                write!(
                    client,
                    "GET http://origin.test/perf?sample=1 HTTP/1.1\r\nHost: origin.test\r\nProxy-Authorization: Basic {authorization}\r\nConnection: close\r\n\r\n"
                )
                .expect("send benchmark request");
                let mut response = String::new();
                client
                    .read_to_string(&mut response)
                    .expect("read benchmark response");
                assert!(response.starts_with("HTTP/1.1 200 OK"));
                samples.push(request_started.elapsed());
            }
            let elapsed = started.elapsed();
            assert_eq!(
                fixture.join().expect("benchmark fixture completes"),
                REQUESTS
            );
            samples.sort_unstable();
            eprintln!(
                "local relay HTTP GET, n={REQUESTS}: median={}us p95={}us total={}ms",
                samples[REQUESTS / 2].as_micros(),
                samples[(REQUESTS * 95 / 100) - 1].as_micros(),
                elapsed.as_millis(),
            );
        });
    }

    #[test]
    fn authenticated_local_relay_sends_upstream_credentials_inside_https_proxy_tls() {
        tauri::async_runtime::block_on(async {
            let credentials = Zeroizing::new(b"proxy-user\0proxy-secret-canary".to_vec());
            let expected_auth = format!(
                "proxy-authorization: Basic {}",
                super::encode_basic_credentials(&credentials).expect("encode fixture credentials")
            );
            let (upstream_port, certificate_pem, fixture) =
                start_https_forward_proxy(expected_auth.clone()).await;
            let root = native_tls::Certificate::from_pem(certificate_pem.as_bytes())
                .expect("parse local test root certificate");
            let native_connector = native_tls::TlsConnector::builder()
                .add_root_certificate(root)
                .build()
                .expect("trust only the local HTTPS fixture certificate");
            let mut config = ProxyConfig::new(
                ProxyProtocol::Https,
                "127.0.0.1".to_owned(),
                upstream_port,
                Some(credentials),
            );
            config.test_tls_connector = Some(TlsConnector::from(native_connector));
            let relay = ProxyRelay::start(config)
                .await
                .expect("start authenticated local HTTP relay");
            let (username, password) = relay.relay_credentials();
            let local_auth = BASE64.encode(format!("{username}:{password}").as_bytes());
            let mut client = TcpStream::connect(relay.local_addr()).expect("connect relay");
            client
                .set_read_timeout(Some(Duration::from_secs(3)))
                .expect("set relay timeout");
            write!(
                client,
                "GET http://origin.test/secure?q=1 HTTP/1.1\r\nHost: origin.test\r\nProxy-Authorization: Basic {local_auth}\r\nConnection: close\r\n\r\n"
            )
            .expect("send authenticated HTTP request");
            let mut response = String::new();
            client
                .read_to_string(&mut response)
                .expect("read forwarded HTTPS proxy response");
            assert!(response.starts_with("HTTP/1.1 200 OK"), "got {response:?}");
            assert!(response.ends_with("ok"), "got {response:?}");
            let request = fixture.await.expect("HTTPS proxy fixture completes");
            assert!(request.contains(&expected_auth));
        });
    }

    #[test]
    fn explicit_connection_check_uses_the_fixed_connectivity_target() {
        tauri::async_runtime::block_on(async {
            let (upstream_port, fixture) = start_http_proxy(200);
            let config = ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                upstream_port,
                None,
            );
            let latency_ms = super::test_connection(config)
                .await
                .expect("proxy can establish the documented check tunnel");
            let request = fixture.join().expect("connectivity fixture completes");
            assert!(request.starts_with("CONNECT example.com:443 HTTP/1.1\r\n"));
            assert!(latency_ms < super::CONNECT_TIMEOUT.as_millis() as u64);
        });
    }

    #[test]
    fn missing_relay_auth_and_rejected_upstreams_fail_closed() {
        tauri::async_runtime::block_on(async {
            let (upstream_port, fixture) = start_http_proxy(407);
            let config = ProxyConfig::new(
                ProxyProtocol::Http,
                "127.0.0.1".to_owned(),
                upstream_port,
                None,
            );
            let relay = ProxyRelay::start(config)
                .await
                .expect("start authenticated local HTTP relay");
            let (_unauthenticated, unauthenticated_response) =
                send_connect_via_relay(&relay, "blocked.test", None);
            assert!(unauthenticated_response.starts_with("HTTP/1.1 407"));

            let (username, password) = relay.relay_credentials();
            let (_rejected, rejected_response) =
                send_connect_via_relay(&relay, "blocked.test", Some((username, password)));
            assert!(rejected_response.starts_with("HTTP/1.1 502"));
            let _request = fixture.join().expect("HTTP proxy fixture completes");
        });
    }
}
