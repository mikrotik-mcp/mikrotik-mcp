//! Redirect only the installation's public host and root path.
use http::{header, uri::Authority, Method, Response, StatusCode};
use std::net::IpAddr;

pub struct PortalRedirect {
    host: String,
    target: String,
}

impl PortalRedirect {
    pub fn new(host: &str, port: &str) -> Result<Self, &'static str> {
        if host.len() > 253
            || !host.contains('.')
            || host.parse::<IpAddr>().is_ok()
            || host.split('.').any(|label| {
                label.is_empty()
                    || label.len() > 63
                    || label.starts_with('-')
                    || label.ends_with('-')
                    || !label
                        .bytes()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
            })
        {
            return Err("invalid portal DNS hostname");
        }
        let port = if port.is_empty() {
            8443
        } else {
            port.parse::<u16>().map_err(|_| "invalid portal port")?
        };
        if port == 0 {
            return Err("invalid portal port");
        }
        let target = if port == 443 {
            format!("https://{host}/")
        } else {
            format!("https://{host}:{port}/")
        };
        Ok(Self {
            host: host.to_owned(),
            target,
        })
    }

    pub fn target(&self) -> &str {
        &self.target
    }

    pub fn serve(&self, authority: &str, path: &str, method: &Method) -> Response<()> {
        let response = Response::builder()
            .header("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet")
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::REFERRER_POLICY, "no-referrer");
        if path != "/"
            || !authority.parse::<Authority>().is_ok_and(|a| {
                !a.as_str().contains('@') && a.host().eq_ignore_ascii_case(&self.host)
            })
        {
            return response.status(StatusCode::NOT_FOUND).body(()).unwrap();
        }
        if method != Method::GET && method != Method::HEAD {
            return response
                .status(StatusCode::METHOD_NOT_ALLOWED)
                .header(header::ALLOW, "GET, HEAD")
                .body(())
                .unwrap();
        }
        response
            .status(StatusCode::PERMANENT_REDIRECT)
            .header(header::LOCATION, &self.target)
            .body(())
            .unwrap()
    }
}

#[test]
fn redirect_uses_only_configured_authority() {
    for (port, target) in [
        ("", "https://wa.example.net:8443/"),
        ("443", "https://wa.example.net/"),
        ("9453", "https://wa.example.net:9453/"),
    ] {
        let r = PortalRedirect::new("wa.example.net", port).unwrap();
        let reply = r.serve("WA.example.net:8443", "/", &Method::HEAD);
        assert_eq!(reply.status(), 308);
        assert_eq!(reply.headers()[header::LOCATION], target);
        assert_eq!(r.serve("else.example.net", "/", &Method::GET).status(), 404);
        assert_eq!(
            r.serve("wa.example.net", "/other", &Method::GET).status(),
            404
        );
        assert_eq!(r.serve("wa.example.net", "/", &Method::POST).status(), 405);
    }
    assert!(PortalRedirect::new("wa.example.net", "65536").is_err());
    assert!(PortalRedirect::new("127.0.0.1", "443").is_err());
}
