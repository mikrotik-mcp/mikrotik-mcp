//! Public portal assets, embedded so the service worker retains origin-wide scope.
use http::{header, Method, Response, StatusCode};
macro_rules! asset {
    ($file:literal) => {
        include_bytes!(concat!("../../../assets/pwa/", $file)).as_slice()
    };
}

pub fn serve(path: &str, method: &Method) -> Response<&'static [u8]> {
    let (kind, body) = match path {
        "/manifest.webmanifest" => ("application/manifest+json", asset!("manifest.webmanifest")),
        "/sw.js" => ("text/javascript; charset=utf-8", asset!("sw.js")),
        "/icon-180.png" => ("image/png", asset!("icon-180.png")),
        "/icon-192.png" => ("image/png", asset!("icon-192.png")),
        "/icon-512.png" => ("image/png", asset!("icon-512.png")),
        "/badge-96.png" => ("image/png", asset!("badge-96.png")),
        _ => {
            return Response::builder()
                .status(StatusCode::NOT_FOUND)
                .body(&[][..])
                .unwrap()
        }
    };
    let mut builder = Response::builder();
    if path == "/sw.js" {
        builder = builder.header(
            header::CONTENT_SECURITY_POLICY,
            "default-src 'none'; connect-src 'self'",
        );
    }
    if method != Method::GET && method != Method::HEAD {
        return builder
            .status(StatusCode::METHOD_NOT_ALLOWED)
            .header(header::ALLOW, "GET, HEAD")
            .body(&[][..])
            .unwrap();
    }
    builder
        .header(header::CONTENT_TYPE, kind)
        .header(header::CONTENT_LENGTH, body.len())
        .body(if method == Method::HEAD {
            &[][..]
        } else {
            body
        })
        .unwrap()
}

#[test]
fn head_matches_worker_and_paths_are_allowlisted() {
    let get = serve("/sw.js", &Method::GET);
    let head = serve("/sw.js", &Method::HEAD);
    assert_eq!(get.headers(), head.headers());
    assert!(head.body().is_empty());
    assert!(!get.body().is_empty());
    assert!(get.headers().contains_key(header::CONTENT_SECURITY_POLICY));
    assert_eq!(serve("/sw.js", &Method::POST).status(), 405);
    assert_eq!(serve("/../form.html", &Method::GET).status(), 404);
}
