//! Plaintext connections can only reach the canonical redirect and HTTP-01.
use crate::{redirect::PortalRedirect, tls::Certificates};
use anyhow::Result;
use bytes::Bytes;
use http::{Request, Response};
use http_body_util::{BodyExt, Full, Limited};
use hyper::{body::Incoming, server::conn::http1, service::service_fn};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::{convert::Infallible, net::IpAddr, sync::Arc, time::Duration};
use tokio::{
    net::TcpListener,
    sync::{OwnedSemaphorePermit, Semaphore},
    time::timeout,
};
use tokio_rustls::TlsAcceptor;

pub type Handler = Arc<dyn Fn(Request<Vec<u8>>, IpAddr) -> Response<Vec<u8>> + Send + Sync>;
fn error(status: u16) -> Response<Vec<u8>> {
    Response::builder().status(status).body(Vec::new()).unwrap()
}
pub struct Web {
    pub host: String,
    pub redirect: PortalRedirect,
    pub certificates: Arc<Certificates>,
    pub portal: Handler,
}
impl Web {
    async fn dispatch(
        self: Arc<Self>,
        req: Request<Incoming>,
        ip: IpAddr,
        secure: bool,
        permit: Arc<OwnedSemaphorePermit>,
    ) -> Result<Response<Full<Bytes>>, Infallible> {
        let authority = req
            .headers()
            .get("host")
            .and_then(|h| h.to_str().ok())
            .unwrap_or("");
        let same_host = authority
            .parse::<http::uri::Authority>()
            .is_ok_and(|a| !a.as_str().contains('@') && a.host().eq_ignore_ascii_case(&self.host));
        let path = req.uri().path();
        let mut response = if !same_host {
            error(404)
        } else if !secure {
            if req.method() == http::Method::GET && req.uri().query().is_none() {
                if let Some(value) = self.certificates.challenge(path) {
                    Response::builder()
                        .header("Content-Type", "text/plain")
                        .body(value.into_bytes())
                        .unwrap()
                } else {
                    self.redirect
                        .serve(authority, path, req.method())
                        .map(|_| vec![])
                }
            } else {
                self.redirect
                    .serve(authority, path, req.method())
                    .map(|_| vec![])
            }
        } else if !crate::central::accepts_uri(req.method(), req.uri()) {
            error(404)
        } else {
            let (parts, body) = req.into_parts();
            let limit = if matches!(
                parts.uri.path(),
                "/api/passkeys/register/finish" | "/api/passkeys/login/finish"
            ) {
                32 * 1024
            } else {
                4096
            };
            match timeout(Duration::from_secs(12), Limited::new(body, limit).collect()).await {
                Ok(Ok(data)) => {
                    let handler = self.portal.clone();
                    tokio::task::spawn_blocking(move || {
                        // A socket timeout or disconnect cannot cancel a blocking RADIUS/bridge call.
                        // Charge the worker against this listener's capacity until it really exits.
                        let _permit = permit;
                        handler(Request::from_parts(parts, data.to_bytes().to_vec()), ip)
                    })
                    .await
                    .unwrap_or_else(|_| error(503))
                }
                Ok(Err(_)) => error(413),
                Err(_) => error(408),
            }
        };
        let headers = response.headers_mut();
        headers
            .entry("cache-control")
            .or_insert(http::HeaderValue::from_static("no-store"));
        headers.insert(
            "x-robots-tag",
            http::HeaderValue::from_static("noindex, nofollow, noarchive, nosnippet"),
        );
        if secure {
            headers.insert(
                "strict-transport-security",
                http::HeaderValue::from_static("max-age=31536000"),
            );
            headers.insert(
                "x-content-type-options",
                http::HeaderValue::from_static("nosniff"),
            );
            headers
                .entry("content-language")
                .or_insert(http::HeaderValue::from_static("en"));
            headers.insert(
                "referrer-policy",
                http::HeaderValue::from_static("same-origin"),
            );
            headers.entry("content-security-policy").or_insert(http::HeaderValue::from_static(concat!("default-src 'none'; script-src 'sha256-",env!("PORTAL_SCRIPT_HASH"),"'; style-src 'unsafe-inline'; connect-src 'self' https://ipu.revue.ir/ip; manifest-src 'self'; img-src 'self'; worker-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")));
        }
        Ok(response.map(|v| Full::new(Bytes::from(v))))
    }
    pub async fn listen(self: Arc<Self>, listener: TcpListener, allow_tls: bool) -> Result<()> {
        let slots = Arc::new(Semaphore::new(if allow_tls { 64 } else { 32 }));
        let tls = TlsAcceptor::from(Arc::new(self.certificates.configuration()?));
        loop {
            let permit = slots.clone().acquire_owned().await?;
            let (socket, addr) = listener.accept().await?;
            let this = self.clone();
            let tls = tls.clone();
            tokio::spawn(async move {
                let permit = Arc::new(permit);
                let mut first = [0u8];
                let secure = if allow_tls {
                    match timeout(Duration::from_secs(5), socket.peek(&mut first)).await {
                        Ok(Ok(1)) => first[0] == 22,
                        _ => return,
                    }
                } else {
                    false
                };
                let handler = service_fn(move |r| {
                    this.clone()
                        .dispatch(r, addr.ip().to_canonical(), secure, permit.clone())
                });
                let mut http = http1::Builder::new();
                http.keep_alive(false)
                    .max_buf_size(8192)
                    .timer(TokioTimer::new())
                    .header_read_timeout(Duration::from_secs(5));
                let _ = socket.set_nodelay(true);
                if secure {
                    if let Ok(Ok(stream)) =
                        timeout(Duration::from_secs(5), tls.accept(socket)).await
                    {
                        let _ = timeout(
                            Duration::from_secs(45),
                            http.serve_connection(TokioIo::new(stream), handler),
                        )
                        .await;
                    }
                } else {
                    let _ = timeout(
                        Duration::from_secs(15),
                        http.serve_connection(TokioIo::new(socket), handler),
                    )
                    .await;
                }
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rustls::{pki_types::ServerName, ClientConfig, RootCertStore};
    use std::fs;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    async fn tls_response(
        connector: &tokio_rustls::TlsConnector,
        addr: std::net::SocketAddr,
        name: &'static str,
        request: &[u8],
    ) -> String {
        let socket = tokio::net::TcpStream::connect(addr).await.unwrap();
        let mut tls = connector
            .connect(ServerName::try_from(name).unwrap(), socket)
            .await
            .unwrap();
        tls.write_all(request).await.unwrap();
        let mut response = String::new();
        tls.read_to_string(&mut response).await.unwrap();
        response
    }
    #[tokio::test]
    async fn plaintext_and_tls_share_port_but_only_tls_reaches_login() {
        let name = "wa.example.net";
        let dir = std::env::temp_dir().join(crate::audit::nonce().unwrap());
        fs::create_dir(&dir).unwrap();
        let rcgen::CertifiedKey { cert, signing_key } =
            rcgen::generate_simple_self_signed(vec![name.into()]).unwrap();
        fs::write(dir.join("server.crt"), cert.pem()).unwrap();
        fs::write(dir.join("server.key"), signing_key.serialize_pem()).unwrap();
        assert!(Certificates::fixed("wrong.example.net", &dir).is_err());
        let web = Arc::new(Web {
            host: name.into(),
            redirect: PortalRedirect::new(name, "443").unwrap(),
            certificates: Certificates::fixed(name, &dir).unwrap(),
            portal: Arc::new(|request, _| {
                Response::new(format!("portal-handler {}", request.uri()).into_bytes())
            }),
        });
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let task = tokio::spawn(web.listen(listener, true));
        let req = b"GET / HTTP/1.1\r\nHost: wa.example.net\r\nConnection: close\r\n\r\n";
        let mut plain = tokio::net::TcpStream::connect(addr).await.unwrap();
        plain.write_all(req).await.unwrap();
        let mut response = String::new();
        plain.read_to_string(&mut response).await.unwrap();
        assert!(response.starts_with("HTTP/1.1 308"));
        assert!(!response
            .to_ascii_lowercase()
            .contains("strict-transport-security"));
        assert!(!response.contains("portal-handler"));
        let mut roots = RootCertStore::empty();
        roots.add(cert.der().clone()).unwrap();
        let config =
            ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
                .with_safe_default_protocol_versions()
                .unwrap()
                .with_root_certificates(roots)
                .with_no_client_auth();
        let connector = tokio_rustls::TlsConnector::from(Arc::new(config));
        let response = tls_response(&connector, addr, name, req).await;
        assert!(response
            .to_ascii_lowercase()
            .contains("strict-transport-security: max-age=31536000"));
        assert!(response.ends_with("portal-handler /"));

        for url in [
            "/icons/portal.svg?v=1234567890abcdef",
            "/icons/icon-180.png?v=1234567890abcdef",
            "/icons/icon-192.png?v=1234567890abcdef",
            "/icons/icon-512.png?v=1234567890abcdef",
            "/icons/badge-96.png?v=1234567890abcdef",
            "/api/me?days=7",
        ] {
            let req = format!("GET {url} HTTP/1.1\r\nHost: {name}\r\nConnection: close\r\n\r\n");
            let response = tls_response(&connector, addr, name, req.as_bytes()).await;
            assert!(response.starts_with("HTTP/1.1 200"), "{url}");
            assert!(
                response.ends_with(&format!("portal-handler {url}")),
                "{url}"
            );
        }
        for (method, url) in [
            ("GET", "/icons/icon-192.png?v=invalid"),
            ("GET", "/icons/icon-192.png?v=1234567890abcdef&x=1"),
            ("POST", "/icons/icon-192.png?v=1234567890abcdef"),
            ("GET", "/icon-192.png?v=1234567890abcdef"),
            ("GET", "/network-status?v=1234567890abcdef"),
        ] {
            let req =
                format!("{method} {url} HTTP/1.1\r\nHost: {name}\r\nConnection: close\r\n\r\n");
            let response = tls_response(&connector, addr, name, req.as_bytes()).await;
            assert!(response.starts_with("HTTP/1.1 404"), "{method} {url}");
            assert!(!response.contains("portal-handler"));
        }
        task.abort();
        fs::remove_dir_all(dir).unwrap();
    }
}
