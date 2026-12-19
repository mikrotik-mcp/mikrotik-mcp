use super::*;
use crate::{form::Endpoint, identity::Identity, leases::Leases};
use hmac::{Hmac, KeyInit, Mac};
use md5::{Digest, Md5};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use tokio::sync::Semaphore;

fn request(path: &str, cookie: &str, body: Option<Value>) -> Req {
    let builder = Request::builder()
        .uri(path)
        .header("host", "portal.example")
        .header("origin", "https://portal.example")
        .header("cookie", cookie)
        .header("x-portal-request", "1")
        .header("content-type", "application/json");
    match body {
        Some(data) => builder
            .method("POST")
            .body(data.to_string().into_bytes())
            .unwrap(),
        None => builder.method("GET").body(vec![]).unwrap(),
    }
}
fn value(r: &Reply) -> Value {
    serde_json::from_slice(r.body()).unwrap()
}

#[test]
fn central_serves_precompressed_gzip_assets_and_etag_304() {
    let raw = asset("/portal.js").unwrap();
    let etag = raw.headers()["etag"].to_str().unwrap().to_owned();
    assert_eq!(etag, ASSET_ETAG);
    assert_eq!(raw.headers()["vary"], "accept-encoding");
    assert!(raw.headers().get("content-encoding").is_none());

    let gz_req = Request::builder()
        .method("GET")
        .uri("/portal.js")
        .header("accept-encoding", "gzip, deflate, br")
        .body(vec![])
        .unwrap();
    let gz = asset_for_request(&gz_req, "/portal.js").unwrap();
    assert_eq!(gz.headers()["content-encoding"], "gzip");
    assert_eq!(gz.headers()["etag"], ASSET_ETAG);
    assert!(gz.body().starts_with(&[0x1f, 0x8b]));
    assert!(gz.body().len() < raw.body().len() / 2);

    let inm_req = Request::builder()
        .method("GET")
        .uri("/portal.js")
        .header("if-none-match", &etag)
        .header("accept-encoding", "gzip")
        .body(vec![])
        .unwrap();
    let not_mod = asset_for_request(&inm_req, "/portal.js").unwrap();
    assert_eq!(not_mod.status(), 304);
    assert!(not_mod.body().is_empty());

    let qr = asset("/qr.js").unwrap();
    assert_eq!(
        qr.headers()["content-type"],
        "text/javascript; charset=utf-8"
    );
    assert!(!qr.body().is_empty());
}

#[test]
fn central_serves_the_english_app_manifest_and_local_persian_font() {
    let en = value(&asset("/manifest.webmanifest").unwrap());
    assert_eq!(en["lang"], "en");
    assert_eq!(en["name"], "Proxy Portal");
    assert_eq!(asset("/").unwrap().headers()["content-language"], "en, fa");
    let font = asset("/fonts/estedad-9fe77153.woff2").unwrap();
    assert_eq!(font.headers()["content-type"], "font/woff2");
    assert!(font.headers()["cache-control"]
        .to_str()
        .unwrap()
        .contains("immutable"));
    assert!(font.body().starts_with(b"wOF2"));
    assert!(
        String::from_utf8(asset("/fonts/Estedad-OFL.txt").unwrap().into_body())
            .unwrap()
            .contains("SIL OPEN FONT LICENSE")
    );
}

#[test]
fn central_page_and_worker_advertise_the_same_release() {
    let page = String::from_utf8(asset("/").unwrap().into_body()).unwrap();
    let worker = String::from_utf8(asset("/sw.js").unwrap().into_body()).unwrap();
    let metadata = worker
        .lines()
        .next()
        .unwrap()
        .strip_prefix("globalThis.PORTAL_RELEASE = ")
        .unwrap()
        .strip_suffix(';')
        .unwrap();
    let release: Value = serde_json::from_str(metadata).unwrap();
    let version = env!("CARGO_PKG_VERSION");
    let build = release["build"].as_str().unwrap();
    assert_eq!(release["version"], version);
    assert_eq!(build.len(), 16);
    assert!(build.bytes().all(|c| c.is_ascii_hexdigit()));
    assert!(page.contains(&format!(r#"name="portal-version" content="{version}""#)));
    assert!(page.contains(&format!(r#"name="portal-build" content="{build}""#)));
    assert!(!page.contains("__PORTAL_"));
    assert!(page.contains(&format!("data-portal-version>{version}<")));
    for name in ["portal.svg", "icon-180.png", "icon-192.png"] {
        assert!(page.contains(&format!(r#"/icons/{name}?v={build}""#)));
    }
    let manifest = value(&asset("/manifest.webmanifest").unwrap());
    assert_eq!(manifest["id"], "/");
    for icon in manifest["icons"].as_array().unwrap() {
        let url: http::Uri = icon["src"].as_str().unwrap().parse().unwrap();
        assert_eq!(url.query(), Some(format!("v={build}").as_str()));
        assert!(url.path().starts_with("/icons/"));
        let image = asset(url.path()).unwrap();
        assert_eq!(image.headers()["content-type"], "image/png");
        let body = image.body();
        assert!(body.starts_with(b"\x89PNG\r\n\x1a\n"));
        let width = u32::from_be_bytes(body[16..20].try_into().unwrap());
        let height = u32::from_be_bytes(body[20..24].try_into().unwrap());
        assert_eq!(icon["sizes"], format!("{width}x{height}"));
    }
    for name in [
        "icon-180.png",
        "icon-192.png",
        "icon-512.png",
        "badge-96.png",
    ] {
        let original_url = format!("/{name}");
        let bytes = asset(&format!("/icons/{name}")).unwrap().into_body();
        assert_eq!(asset(&original_url).unwrap().into_body(), bytes);
        assert_ne!(
            *crate::pwa::serve(&original_url, &http::Method::GET).body(),
            bytes.as_slice()
        );
    }
    // The standalone WhatsApp portal keeps its own update lifecycle.
    let standalone = crate::pwa::serve("/sw.js", &http::Method::GET);
    assert!(!standalone
        .body()
        .starts_with(b"globalThis.PORTAL_RELEASE ="));
}

#[test]
fn radius_logins_isolate_profiles_devices_and_network_renewals() {
    let dir = std::env::temp_dir().join(random_token::<16>().unwrap());
    fs::create_dir(&dir).unwrap();
    let secret = b"local-test-radius-secret";
    let token = "ab".repeat(32);
    fs::write(dir.join("policy-v1"), "").unwrap();
    fs::write(dir.join(format!("allow-{}", digest("alice"))), "").unwrap();
    fs::write(dir.join("portal.token"), &token).unwrap();
    const WA: &str = "a5053e66-0123-4567-89ab-111111111111";
    fs::write(dir.join(format!("resource-{WA}")), digest("alice")).unwrap();
    let radius = UdpSocket::bind("127.0.0.1:0").unwrap();
    let SocketAddr::V4(radius_addr) = radius.local_addr().unwrap() else {
        unreachable!()
    };
    let auth = thread::spawn(move || {
        for _ in 0..5 {
            let mut raw = [0; 4096];
            let (count, peer) = radius.recv_from(&mut raw).unwrap();
            let req = &raw[..count];
            let pass_offset = 20 + usize::from(req[21]) + 2;
            let pad = Md5::new()
                .chain_update(secret)
                .chain_update(&req[4..20])
                .finalize();
            let mut decrypted = [0; 16];
            for i in 0..16 {
                decrypted[i] = req[pass_offset + i] ^ pad[i];
            }
            let allowed = &decrypted[..8] == b"password";
            let mut ans = vec![if allowed { 2 } else { 3 }, req[1], 0, 0];
            ans.extend(&req[4..20]);
            if &req[22..20 + usize::from(req[21])] == b"alice" {
                ans.extend([27, 6, 0, 0, 0, 90]);
            }
            ans.extend([80, 18]);
            let mac_at = ans.len();
            ans.resize(mac_at + 16, 0);
            ans[3] = ans.len() as u8;
            let mut mac = Hmac::<Md5>::new_from_slice(secret).unwrap();
            mac.update(&ans);
            ans[mac_at..].copy_from_slice(&mac.finalize().into_bytes());
            let response = Md5::new()
                .chain_update(&ans)
                .chain_update(secret)
                .finalize();
            ans[4..20].copy_from_slice(&response);
            radius.send_to(&ans, peer).unwrap();
        }
    });
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = server.local_addr().unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    let disabled = Arc::new(AtomicBool::new(false));
    let stop_flag = stop.clone();
    let blocked = disabled.clone();
    let backend = thread::spawn(move || {
        for socket in server.incoming() {
            if stop_flag.load(Ordering::Acquire) {
                break;
            }
            let mut reader = BufReader::new(socket.unwrap());
            let mut n = 0;
            let mut authorized = false;
            loop {
                let mut line = String::new();
                assert!(reader.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
                if let Some((name, v)) = line.split_once(':') {
                    if name.eq_ignore_ascii_case("content-length") {
                        n = v.trim().parse().unwrap();
                    }
                    if name.eq_ignore_ascii_case("authorization") {
                        authorized = v.trim() == format!("Bearer {token}");
                    }
                }
            }
            assert!(authorized);
            let mut payload = vec![0; n];
            reader.read_exact(&mut payload).unwrap();
            let fields: Value = serde_json::from_slice(&payload).unwrap();
            assert!(fields.get("password").is_none());
            let user = &fields["username"];
            let body = match fields["action"].as_str().unwrap() {
                "overview" => json!({"username":user}),
                "profile" => json!({"protocol":fields["protocol"],"content":user,"resourceId":WA}),
                "resources" => json!({"items":[],"limits":{}}),
                "issueResource" => json!({"item":{"label":fields["label"],"protocol":fields["protocol"],"username":user}}),
                "openResource" => json!({"protocol":"whatsapp","content":user,"resourceId":fields["id"]}),
                "revokeResource" => json!({"item":{"id":fields["id"],"state":"revoked"}}),
                "activity" => json!({"ok":true}),
                "connectionAccess" => json!({"allowed":false}),
                "access" => json!({"allowed":["whatsapp","openvpn"]}),
                "passkeyAccount" => json!({"allowed":["openvpn"],"subject":"a".repeat(64)}),
                _ => unreachable!(),
            }
            .to_string();
            let status = if blocked.load(Ordering::Acquire) {
                "403 Forbidden"
            } else {
                "200 OK"
            };
            write!(reader.get_mut(),"HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
        }
    });
    let legacy = Arc::new(Portal {
        identity: Mutex::new(Identity::open(&dir, &dir).unwrap()),
        leases: Arc::new(Mutex::new(Leases::new(&dir))),
        policy: dir.clone(),
        endpoint: Endpoint::new("portal.example", 5222, 587).unwrap(),
        server: radius_addr,
        secret: Zeroizing::new(secret.to_vec()),
        ttl: Duration::from_secs(60),
        locations: Default::default(),
        attempts: Default::default(),
        slots: Semaphore::new(8),
    });
    let central = Central::open(
        legacy.clone(),
        &format!("http://{addr}/internal/portal"),
        &dir,
        &dir,
        "https://portal.example",
    )
    .unwrap();
    let ip = "127.0.0.10".parse().unwrap();
    let other = "127.0.0.11".parse().unwrap();
    assert_eq!(
        central
            .handle(
                request("/icons/portal.svg?v=1234567890abcdef", "", None),
                ip
            )
            .headers()["content-type"],
        "image/svg+xml"
    );
    for invalid in [
        "/icons/portal.svg?v=bad",
        "/icons/missing.png?v=1234567890abcdef",
        "/portal.css?v=1234567890abcdef",
    ] {
        assert_eq!(central.handle(request(invalid, "", None), ip).status(), 404);
    }
    let login = |user: &str, password: &str| {
        central.handle(
            request(
                "/api/login",
                "",
                Some(json!({"username":user,"password":password})),
            ),
            ip,
        )
    };
    assert_eq!(login("alice", "wrong").status(), 401);
    let logged = login("alice", "password");
    let cookie = |r: Reply, persistent| {
        assert_eq!(r.status(), 200);
        let v = r.headers()["set-cookie"].to_str().unwrap();
        assert!(v.contains("HttpOnly") && v.contains("Secure") && v.contains("SameSite=Strict"));
        if persistent {
            assert!(v.contains("Max-Age=90"));
        } else {
            assert!(!v.contains("Max-Age=") && !v.contains("Expires="));
        }
        v.split(';').next().unwrap().to_string()
    };
    let alice = cookie(logged, true);
    let remembered = login("carol", "password");
    assert_eq!(remembered.status(), 200);
    assert!(remembered.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .split("; ")
        .any(|part| part == "Max-Age=2592000"));
    let carol_cookie = remembered.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap();
    // A passkey-created session must not follow a recycled RADIUS username.
    {
        let mut state = central.state.lock().unwrap();
        let mut records = state.browsers.records().unwrap().clone();
        records
            .values_mut()
            .find(|r| r.username == "carol")
            .unwrap()
            .portal_subject = Some("b".repeat(64));
        state.browsers.save(records).unwrap();
    }
    assert_eq!(
        central
            .handle(request("/api/me", carol_cookie, None), ip)
            .status(),
        403
    );
    assert_eq!(
        central
            .handle(request("/api/passkeys", carol_cookie, None), ip)
            .status(),
        403
    );
    let status = central.handle(request("/api/passkeys/status", "", None), ip);
    assert_eq!(value(&status)["enabled"], true);
    let mut alias = request("/api/passkeys/status", "", None);
    alias
        .headers_mut()
        .insert("host", "portal.example:8443".parse().unwrap());
    assert_eq!(value(&central.handle(alias, ip))["enabled"], false);
    let bob = cookie(
        central.handle(
            request(
                "/api/login",
                "",
                Some(json!({"username":"bob","password":"password","remember":false})),
            ),
            ip,
        ),
        false,
    );
    {
        let mut state = central.state.lock().unwrap();
        let mut records = state.browsers.records().unwrap().clone();
        for (username, expected_seconds) in [("alice", 90), ("bob", 86_400), ("carol", 2_592_000)] {
            let session = records
                .values()
                .find(|row| row.username == username)
                .unwrap();
            let lifetime = (session.expires - session.signed_in_at.unwrap()).num_seconds();
            assert!((expected_seconds - 1..=expected_seconds).contains(&lifetime));
        }
        let sample = records
            .values()
            .find(|b| b.username == "bob")
            .unwrap()
            .clone();
        for n in 1..64 {
            records.insert(digest(&format!("fixture-{n}")), sample.clone());
        }
        state.browsers.save(records).unwrap();
    }
    let full = central.handle(
        request(
            "/api/login",
            &alice,
            Some(json!({"username":"bob","password":"password"})),
        ),
        ip,
    );
    assert_eq!(full.status(), 429);
    assert_eq!(full.headers()["retry-after"], "60");
    auth.join().unwrap();
    let account =
        |cookie: &str| value(&central.handle(request("/api/me?days=7", cookie, None), ip));
    let a = account(&alice);
    let b = account(&bob);
    assert_eq!(a["username"], "alice");
    assert_eq!(a["sessions"][0]["active"], true);
    assert!(a["sessions"][0]["lastSeenAt"].is_string());
    assert_eq!(a["sessions"].as_array().unwrap().len(), 1);
    let bob_device = &b["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["current"] == true)
        .unwrap()["id"];
    let revoke = |cookie: &str| {
        central.handle(
            request(
                "/api/devices/revoke",
                cookie,
                Some(json!({"id":bob_device})),
            ),
            ip,
        )
    };
    assert_eq!(revoke(&alice).status(), 404);
    let mut cross = request("/api/profiles/openvpn", &alice, Some(json!({})));
    cross
        .headers_mut()
        .insert("origin", "https://unrelated.example".parse().unwrap());
    assert_eq!(central.handle(cross, ip).status(), 403);
    let profile = central.handle(
        request(
            "/api/profiles/whatsapp",
            &alice,
            Some(json!({"username":"bob"})),
        ),
        ip,
    );
    assert_eq!(value(&profile)["content"], "alice");
    assert!(legacy
        .leases
        .lock()
        .unwrap()
        .attribution(ip, SystemTime::now())
        .is_some());
    let issued = json!({"protocol":"whatsapp","label":"Tablet","requestId":WA});
    let result = central.handle(
        request("/api/resources/issue", &alice, Some(issued.clone())),
        ip,
    );
    assert_eq!(result.status(), 200);
    assert_eq!(value(&result)["item"]["username"], "alice");
    assert_eq!(
        central
            .handle(
                request("/api/resources/issue", "", Some(issued.clone())),
                ip
            )
            .status(),
        401
    );
    let mut invalid = issued;
    invalid["username"] = "bob".into();
    assert_eq!(
        central
            .handle(request("/api/resources/issue", &alice, Some(invalid)), ip)
            .status(),
        400
    );
    assert_eq!(
        central
            .handle(
                request("/api/resources/open", &alice, Some(json!({"id":WA}))),
                ip
            )
            .status(),
        200
    );
    assert_eq!(
        central
            .handle(
                request(
                    "/api/resources/revoke",
                    &alice,
                    Some(json!({"id":"bad-id"}))
                ),
                ip
            )
            .status(),
        400
    );
    assert_eq!(
        central
            .handle(request("/api/resources", &alice, None), ip)
            .status(),
        200
    );
    assert!(!central.permits_openvpn("alice"));
    let proof = value(&central.handle(request("/network-status", &alice, None), other));
    assert_eq!(proof["reason"], "network-changed");
    assert_eq!(proof["autoRenew"], true);
    assert_eq!(proof["networks"], json!([ip]));
    let location = |cookie: &str, address: IpAddr| {
        request("/api/whatsapp/location", cookie, Some(json!(address)))
    };
    assert_eq!(central.handle(location(&bob, ip), ip).status(), 404);
    assert_eq!(central.handle(location(&alice, ip), ip).status(), 200);
    assert_eq!(revoke(&bob).status(), 200);
    assert_eq!(
        central.handle(request("/api/me", &bob, None), ip).status(),
        401
    );
    let renew = || {
        request(
            "/network-renew",
            &alice,
            Some(json!({"changeId":proof["changeId"],"csrf":proof["csrf"]})),
        )
    };
    let mut automatic = renew();
    automatic
        .headers_mut()
        .insert("x-portal-auto", "1".parse().unwrap());
    let moved = central.handle(automatic, other);
    assert_eq!(moved.status(), 200);
    assert_eq!(value(&moved)["networks"], json!([other]));
    assert_eq!(central.handle(location(&alice, ip), other).status(), 404);
    assert_eq!(central.handle(renew(), other).status(), 409);
    assert!(legacy
        .leases
        .lock()
        .unwrap()
        .attribution(ip, SystemTime::now())
        .is_none());
    disabled.store(true, Ordering::Release);
    assert_eq!(
        central
            .handle(
                request("/api/profiles/openvpn", &alice, Some(json!({}))),
                ip
            )
            .status(),
        403
    );
    assert_eq!(
        central
            .handle(request("/api/logout", &alice, Some(json!({}))), other)
            .status(),
        200
    );
    assert!(legacy
        .leases
        .lock()
        .unwrap()
        .attribution(other, SystemTime::now())
        .is_none());
    assert_eq!(
        central
            .handle(request("/api/me", &alice, None), ip)
            .status(),
        401
    );
    drop(central);
    stop.store(true, Ordering::Release);
    drop(std::net::TcpStream::connect(addr).unwrap());
    backend.join().unwrap();
    fs::remove_dir_all(dir).unwrap();
}
