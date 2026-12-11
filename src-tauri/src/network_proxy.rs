use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use native_tls::TlsConnector as NativeTlsConnector;
use std::{
    error::Error,
    fmt,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, copy_bidirectional},
    net::{TcpListener, TcpStream},
    task::JoinSet,
    time::timeout,
};
use tokio_native_tls::TlsConnector;
use zeroize::Zeroizing;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const MAX_CONNECT_RESPONSE_BYTES: usize = 16_384;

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
    task: tokio::task::JoinHandle<()>,
}

impl ProxyRelay {
    pub(crate) async fn start(config: ProxyConfig) -> Result<Self, ProxyError> {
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
        let task = tokio::spawn(async move {
            let mut clients = JoinSet::new();
            loop {
                tokio::select! {
                    accepted = listener.accept() => match accepted {
                        Ok((stream, _)) => {
                            let config = Arc::clone(&config);
                            clients.spawn(async move { let _ = handle_client(stream, config).await; });
                        }
                        Err(_) => break,
                    },
                    _ = clients.join_next(), if !clients.is_empty() => {}
                }
            }
        });
        Ok(Self { address, task })
    }

    #[cfg(test)]
    pub(crate) fn local_addr(&self) -> SocketAddr {
        self.address
    }

    pub(crate) fn server_url(&self) -> String {
        format!("socks5://{}:{}", self.address.ip(), self.address.port())
    }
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

async fn handle_client(mut client: TcpStream, config: Arc<ProxyConfig>) -> Result<(), ProxyError> {
    let upstream = timeout(CONNECT_TIMEOUT, async {
        let mut greeting = [0u8; 2];
        client
            .read_exact(&mut greeting)
            .await
            .map_err(|_| ProxyError::InvalidSocksRequest)?;
        if greeting[0] != 5 || greeting[1] == 0 {
            return Err(ProxyError::InvalidSocksRequest);
        }
        let mut methods = vec![0u8; greeting[1] as usize];
        client
            .read_exact(&mut methods)
            .await
            .map_err(|_| ProxyError::InvalidSocksRequest)?;
        if methods.contains(&0) {
            client
                .write_all(&[5, 0])
                .await
                .map_err(|_| ProxyError::InvalidSocksRequest)?;
        } else {
            client
                .write_all(&[5, 0xff])
                .await
                .map_err(|_| ProxyError::InvalidSocksRequest)?;
            return Err(ProxyError::InvalidSocksRequest);
        }

        let destination = match read_socks_request(&mut client).await {
            Ok(destination) => destination,
            Err(error) => {
                let _ = client.write_all(&[5, 8, 0, 1, 0, 0, 0, 0, 0, 0]).await;
                return Err(error);
            }
        };
        let upstream = match timeout(
            CONNECT_TIMEOUT,
            connect_upstream(&config, &destination.0, destination.1),
        )
        .await
        {
            Ok(Ok(stream)) => stream,
            _ => {
                let _ = client.write_all(&[5, 1, 0, 1, 0, 0, 0, 0, 0, 0]).await;
                return Err(ProxyError::UpstreamUnavailable);
            }
        };
        client
            .write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0])
            .await
            .map_err(|_| ProxyError::InvalidSocksRequest)?;
        Ok::<Box<dyn AsyncStream>, ProxyError>(upstream)
    })
    .await
    .map_err(|_| ProxyError::UpstreamUnavailable)??;
    let mut upstream = upstream;
    let _ = copy_bidirectional(&mut client, upstream.as_mut()).await;
    Ok(())
}

async fn read_socks_request(client: &mut TcpStream) -> Result<(String, u16), ProxyError> {
    let mut header = [0u8; 4];
    client
        .read_exact(&mut header)
        .await
        .map_err(|_| ProxyError::InvalidSocksRequest)?;
    if header[0] != 5 || header[1] != 1 || header[2] != 0 {
        return Err(ProxyError::InvalidSocksRequest);
    }
    let host = match header[3] {
        1 => {
            let mut bytes = [0u8; 4];
            client
                .read_exact(&mut bytes)
                .await
                .map_err(|_| ProxyError::InvalidSocksRequest)?;
            IpAddr::V4(Ipv4Addr::from(bytes)).to_string()
        }
        4 => {
            let mut bytes = [0u8; 16];
            client
                .read_exact(&mut bytes)
                .await
                .map_err(|_| ProxyError::InvalidSocksRequest)?;
            IpAddr::V6(Ipv6Addr::from(bytes)).to_string()
        }
        3 => {
            let mut len = [0u8; 1];
            client
                .read_exact(&mut len)
                .await
                .map_err(|_| ProxyError::InvalidSocksRequest)?;
            if len[0] == 0 {
                return Err(ProxyError::InvalidSocksRequest);
            }
            let mut bytes = vec![0u8; len[0] as usize];
            client
                .read_exact(&mut bytes)
                .await
                .map_err(|_| ProxyError::InvalidSocksRequest)?;
            let host = String::from_utf8(bytes).map_err(|_| ProxyError::InvalidSocksRequest)?;
            if !host.is_ascii()
                || host
                    .bytes()
                    .any(|byte| byte.is_ascii_control() || byte == b' ')
            {
                return Err(ProxyError::InvalidSocksRequest);
            }
            host
        }
        _ => return Err(ProxyError::InvalidSocksRequest),
    };
    let mut port = [0u8; 2];
    client
        .read_exact(&mut port)
        .await
        .map_err(|_| ProxyError::InvalidSocksRequest)?;
    let port = u16::from_be_bytes(port);
    if port == 0 {
        return Err(ProxyError::InvalidSocksRequest);
    }
    Ok((host, port))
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
                .expect("start local SOCKS relay");
            let mut client = connect_via_relay(&relay, "target.test");
            client.write_all(b"ping").expect("write tunneled payload");
            let mut echoed = [0; 4];
            client.read_exact(&mut echoed).expect("read echoed payload");
            assert_eq!(&echoed, b"ping");
            let request = fixture.await.expect("HTTPS fixture completes");
            assert!(request.starts_with("CONNECT target.test:443 HTTP/1.1\r\n"));
            assert!(request.contains(&expected_auth));
            assert!(!request.contains("proxy-secret-canary"));
        });
    }

    fn start_http_proxy(status: u16) -> (u16, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind local HTTP proxy fixture");
        let port = listener.local_addr().expect("fixture address").port();
        let worker = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept relay upstream");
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

    fn connect_via_relay(relay: &ProxyRelay, destination: &str) -> TcpStream {
        let mut client = TcpStream::connect(relay.local_addr()).expect("connect local SOCKS relay");
        client
            .set_read_timeout(Some(Duration::from_secs(3)))
            .expect("set SOCKS test timeout");
        client.write_all(&[5, 1, 0]).expect("offer SOCKS no-auth");
        let mut method = [0; 2];
        client.read_exact(&mut method).expect("read SOCKS method");
        assert_eq!(method, [5, 0]);

        client
            .write_all(&[5, 1, 0, 3, destination.len() as u8])
            .expect("send SOCKS CONNECT header");
        client
            .write_all(destination.as_bytes())
            .expect("send destination");
        client
            .write_all(&443u16.to_be_bytes())
            .expect("send destination port");
        let mut reply = [0; 10];
        client
            .read_exact(&mut reply)
            .expect("read SOCKS CONNECT reply");
        assert_eq!(&reply[..2], &[5, 0]);
        client
    }

    #[test]
    fn loopback_socks_relay_connects_through_an_http_proxy() {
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
                .expect("start local SOCKS relay");
            assert!(relay.local_addr().ip().is_loopback());
            let mut client = connect_via_relay(&relay, "target.test");
            client.write_all(b"ping").expect("write test payload");
            let mut echoed = [0; 4];
            client.read_exact(&mut echoed).expect("read echoed payload");
            assert_eq!(&echoed, b"ping");
            let request = fixture.join().expect("HTTP fixture completes");
            assert!(request.starts_with("CONNECT target.test:443 HTTP/1.1\r\n"));
        });
    }

    #[test]
    fn loopback_socks_relay_supports_unauthenticated_socks5_upstreams() {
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
                .expect("start local SOCKS relay");
            let mut client = connect_via_relay(&relay, "target.test");
            client.write_all(b"ping").expect("write test payload");
            let mut echoed = [0; 4];
            client.read_exact(&mut echoed).expect("read echoed payload");
            assert_eq!(&echoed, b"ping");
            fixture.join().expect("SOCKS fixture completes");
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
    fn malformed_socks_requests_and_rejected_upstreams_fail_closed() {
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
                .expect("start local SOCKS relay");
            let mut client = TcpStream::connect(relay.local_addr()).expect("connect relay");
            client
                .write_all(&[4, 1, 0])
                .expect("send invalid SOCKS version");
            let mut byte = [0; 1];
            let closed = match client.read(&mut byte) {
                Ok(0) => true,
                Err(error) => error.kind() == std::io::ErrorKind::ConnectionReset,
                Ok(_) => false,
            };
            assert!(closed);

            let mut rejected = TcpStream::connect(relay.local_addr()).expect("reconnect relay");
            rejected.write_all(&[5, 1, 0]).expect("offer SOCKS no-auth");
            let mut method = [0; 2];
            rejected.read_exact(&mut method).expect("read SOCKS method");
            rejected
                .write_all(&[5, 1, 0, 3, 11])
                .expect("send destination request");
            rejected
                .write_all(b"blocked.test")
                .expect("send destination host");
            rejected
                .write_all(&443u16.to_be_bytes())
                .expect("send destination port");
            let mut reply = [0; 10];
            rejected
                .read_exact(&mut reply)
                .expect("read rejected SOCKS reply");
            assert_eq!(reply[1], 1);
            let _request = fixture.join().expect("HTTP proxy fixture completes");
        });
    }
}
