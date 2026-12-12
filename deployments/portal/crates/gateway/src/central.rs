//! Public, account-scoped portal. Only this process holds the bridge credential.
mod activity;
mod passkeys;
use crate::network::{BrowserNetworks, Proof, RenewalError, Status};
use crate::{
    devices::browser_label,
    portal::{cookie, header, same_origin, Portal},
    radius,
    sessions::{
        cookie_id, digest, policy_stamp, random_token, resource_id, valid_credential, Browser,
        BrowserStore,
    },
};
use activity::ActivityOutbox;
use anyhow::{ensure, Context, Result};
use chrono::{DateTime, Utc};
use http::{Request, Response};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs, io,
    net::IpAddr,
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime},
};
use zeroize::Zeroizing;

const COOKIE: &str = "__Host-proxy-session";
const CSP:&str="default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
type Req = Request<Vec<u8>>;
type Reply = Response<Vec<u8>>;
fn reply(status: u16, data: &Value) -> Reply {
    Response::builder()
        .status(status)
        .header("content-type", "application/json")
        .body(serde_json::to_vec(data).unwrap())
        .unwrap()
}
fn error(status: u16) -> Reply {
    let message = match status {
        401 => "Sign in to continue.",
        403 => "Access is disabled for this account or service.",
        404 => "This resource is unavailable.",
        409 => "The settings are not ready or the connection has changed.",
        422 => "The account has reached its limit for this service.",
        429 => "Please wait before trying again.",
        503 => "The service is temporarily unavailable.",
        _ => "Invalid request.",
    };
    let mut res = reply(status, &json!({"error":message}));
    if status == 429 {
        res.headers_mut()
            .insert("retry-after", http::HeaderValue::from_static("60"));
    }
    res
}
/// A RADIUS Session-Timeout can shorten either window. Remembered identities use
/// an absolute deadline, independent of the shorter per-network proxy leases.
fn session_lifetimes(remember: bool) -> (Duration, Duration) {
    const DAY: u64 = 86_400;
    if remember {
        let lifetime = Duration::from_secs(30 * DAY);
        (lifetime, lifetime)
    } else {
        (Duration::from_secs(DAY), Duration::from_secs(7 * DAY))
    }
}

fn set_cookie(r: &mut Reply, value: &str, max_age: Option<u64>) {
    let lifetime = max_age
        .map(|seconds| format!("; Max-Age={seconds}"))
        .unwrap_or_default();
    r.headers_mut().insert(
        "set-cookie",
        format!("{COOKIE}={value}; Path=/; Secure; HttpOnly; SameSite=Strict{lifetime}")
            .parse()
            .unwrap(),
    );
}
const PROTOCOLS: [&str; 5] = ["openvpn", "wireguard", "mtproxy", "whatsapp", "socks5"];

#[derive(Clone)]
struct Bridge {
    agent: ureq::Agent,
    url: String,
    auth: Zeroizing<String>,
}
impl Bridge {
    fn new(url: &str, private: &Path) -> Result<Self> {
        let uri: http::Uri = url.parse()?;
        ensure!(
            uri.path() == "/internal/portal"
                && uri.query().is_none()
                && !url.contains('@')
                && !url.contains('#'),
            "Invalid portal bridge URL"
        );
        let secure = uri.scheme_str() == Some("https");
        ensure!(
            uri.host().is_some()
                && (secure
                    || (uri.scheme_str() == Some("http")
                        && matches!(uri.host(), Some("127.0.0.1" | "[::1]")))),
            "Use HTTPS for the remote portal bridge"
        );
        let mut config = ureq::Agent::config_builder()
            .max_redirects(0)
            .proxy(None)
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(35)));
        let ca = private.join("portal-ca.crt");
        if ca.try_exists()? {
            let cert = ureq::tls::Certificate::from_pem(&fs::read(ca)?)?;
            let tls = ureq::tls::TlsConfig::builder()
                .root_certs(ureq::tls::RootCerts::from([cert]))
                .build();
            config = config.tls_config(tls);
        }
        let raw = Zeroizing::new(fs::read_to_string(private.join("portal.token"))?);
        let token = raw.trim();
        ensure!(
            token.len() == 64
                && token
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)),
            "Invalid portal bridge token"
        );
        Ok(Self {
            agent: config.build().into(),
            url: url.into(),
            auth: Zeroizing::new(format!("Bearer {token}")),
        })
    }
    fn call(&self, action: &str, username: &str, mut data: Value) -> Result<Value, u16> {
        data["action"] = action.into();
        data["username"] = username.into();
        let payload = serde_json::to_vec(&data).map_err(|_| 503u16)?;
        let mut res = self
            .agent
            .post(&self.url)
            .header("authorization", self.auth.as_str())
            .header("content-type", "application/json")
            .send(&payload)
            .map_err(|_| 503u16)?;
        match res.status().as_u16() {
            200 => {
                let body = res
                    .body_mut()
                    .with_config()
                    .limit(2 << 20)
                    .read_to_vec()
                    .map_err(|_| 503u16)?;
                serde_json::from_slice(&body).map_err(|_| 503)
            }
            code @ (400 | 403 | 404 | 409 | 422 | 429) => Err(code),
            _ => Err(503),
        }
    }
}

struct State {
    last_seen: std::collections::HashMap<String, SystemTime>,
    browsers: BrowserStore,
    networks: BrowserNetworks,
}
pub struct Central {
    pub(crate) portal: Arc<Portal>,
    bridge: Bridge,
    passkeys: passkeys::Passkeys,
    activity: ActivityOutbox,
    state: Mutex<State>,
}
struct SessionGrant<'a> {
    username: &'a str,
    issued_at: SystemTime,
    expires: SystemTime,
    remember: bool,
    subject: Option<&'a str>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Login {
    username: String,
    password: String,
    remember: Option<bool>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Revoke {
    id: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Issue {
    protocol: String,
    label: String,
    request_id: String,
}
fn selected_resource(r: &Req) -> Result<String, u16> {
    let target: Revoke = serde_json::from_slice(r.body()).map_err(|_| 400u16)?;
    resource_id(&target.id).then_some(target.id).ok_or(400)
}
fn active(state: &mut State, id: &str) -> Result<Option<Browser>, u16> {
    let now = DateTime::<Utc>::from(SystemTime::now());
    Ok(state
        .browsers
        .records()
        .map_err(|_| 503u16)?
        .get(id)
        .filter(|b| b.expires > now)
        .cloned())
}
fn public_id(id: &str) -> String {
    format!("browser:{}", digest(id))
}

impl Central {
    fn public_whatsapp(&self) -> bool {
        self.portal.leases.lock().unwrap().is_public()
    }

    fn permits(&self, user: &str, protocol: &str) -> Result<bool, u16> {
        let data = self.bridge.call("access", user, json!({}))?;
        Ok(data["allowed"]
            .as_array()
            .is_some_and(|list| list.iter().any(|v| v.as_str() == Some(protocol))))
    }
    pub(crate) fn permits_openvpn(&self, user: &str) -> bool {
        self.bridge
            .call("connectionAccess", user, json!({"protocol":"openvpn"}))
            .is_ok_and(|value| value["allowed"] == true)
    }
    fn network(
        &self,
        r: &Req,
        ip: IpAddr,
        id: &str,
        user: &str,
        renew: bool,
    ) -> Result<Reply, u16> {
        if self.public_whatsapp() {
            return if renew {
                Err(403)
            } else {
                Ok(reply(200, &json!({"state":"signed-out"})))
            };
        }
        match self.permits(user, "whatsapp") {
            Ok(true) => {}
            Ok(false) | Err(403) if !renew => {
                return Ok(reply(200, &json!({"state":"signed-out"})))
            }
            Ok(false) => return Err(403),
            Err(status) => return Err(status),
        }
        let proof: Option<Proof> = if renew {
            Some(serde_json::from_slice(r.body()).map_err(|_| 400u16)?)
        } else {
            None
        };
        let State {
            browsers, networks, ..
        } = &mut *self.state.lock().unwrap();
        let now = SystemTime::now();
        let mut leases = self.portal.leases.lock().unwrap();
        let snapshot = |leases: &crate::leases::Leases, mut data: Value| {
            data["networks"] = json!(leases.authorized_ips(user, SystemTime::now()));
            data["peer"] = json!(ip.to_canonical());
            data["username"] = json!(user);
            reply(200, &data)
        };
        // A pre-upgrade session must open one of its issued grants before renewing a network.
        if browsers
            .records()
            .map_err(|_| 503u16)?
            .get(id)
            .is_none_or(|b| b.resource_id.is_none())
        {
            return if renew {
                Err(403)
            } else {
                Ok(snapshot(&leases, json!({"state":"signed-out"})))
            };
        }
        // A browser that lost its lease to another device must not take it back automatically.
        let moving = networks.peer(id).is_some_and(|old| {
            old != ip.to_canonical()
                && leases
                    .expires(old, user, id)
                    .is_some_and(|until| until > now)
        });
        if renew && header(r, "x-portal-auto") == "1" && !moving {
            return Err(409);
        }
        let status = networks
            .check(
                browsers,
                &mut leases,
                &self.portal.policy,
                id,
                ip,
                SystemTime::now(),
                self.portal.ttl,
                proof.as_ref(),
            )
            .map_err(|err| match err {
                RenewalError::Storage(_) => 503u16,
                RenewalError::InvalidCsrf => 403,
                RenewalError::Capacity | RenewalError::Stale => 409,
            })?;
        let mut data = serde_json::to_value(&status).map_err(|_| 503u16)?;
        if moving
            && matches!(
                status,
                Status::Changed {
                    reason: "network-changed",
                    ..
                }
            )
        {
            data["autoRenew"] = json!(true);
        }
        let response = snapshot(&leases, data);
        drop(leases);
        if renew {
            if matches!(status, Status::SignedOut) {
                return Err(403);
            }
            self.activity
                .record(user, "network.renew")
                .map_err(|_| 503u16)?;
        }
        Ok(response)
    }
    pub fn open(
        portal: Arc<Portal>,
        url: &str,
        dir: &Path,
        private: &Path,
        public_origin: &str,
    ) -> Result<Self> {
        let dir = dir.join("central");
        use std::os::unix::fs::DirBuilderExt;
        fs::DirBuilder::new()
            .mode(0o700)
            .recursive(true)
            .create(&dir)?;
        let bridge = Bridge::new(url, private).context("configure private account bridge")?;
        let sender = bridge.clone();
        let activity = ActivityOutbox::open(&dir, move |user, event, event_id, at| {
            sender
                .call(
                    "activity",
                    user,
                    json!({"event":event,"eventId":event_id,"at":at}),
                )
                .is_ok()
        })?;
        Ok(Self {
            portal,
            bridge,
            passkeys: passkeys::Passkeys::open(&dir, public_origin),
            activity,
            state: Mutex::new(State {
                last_seen: Default::default(),
                browsers: BrowserStore::open(&dir)?,
                networks: BrowserNetworks::default(),
            }),
        })
    }
    fn remove(&self, state: &mut State, id: &str, user: &str) -> io::Result<()> {
        if let Some(ip) = state.networks.peer(id) {
            self.portal.leases.lock().unwrap().release(ip, user, id);
        }
        state.networks.forget(id);
        state.last_seen.remove(id);
        state.browsers.revoke(|k, b| k == id && b.username == user)
    }
    fn login(&self, r: &Req, ip: IpAddr, previous: &str) -> Result<Reply, u16> {
        let form: Login = serde_json::from_slice(r.body()).map_err(|_| 400u16)?;
        let password = Zeroizing::new(form.password);
        if !valid_credential(&form.username, 253) || !valid_credential(&password, 128) {
            return Err(400);
        }
        if !self.portal.admit_login(ip, &form.username) {
            return Err(429);
        }
        let _slot = self.portal.slots.try_acquire().map_err(|_| 503u16)?;
        let (default_ttl, maximum) = session_lifetimes(form.remember.unwrap_or(true));
        let ttl = radius::login(
            self.portal.server,
            &self.portal.secret,
            &form.username,
            password.as_bytes(),
            default_ttl,
            maximum,
        )
        .map_err(|_| 401u16)?;
        drop(password);
        let issued_at = SystemTime::now();
        let authorized_until = issued_at + ttl;
        self.portal.authenticated(&form.username);
        self.bridge.call("access", &form.username, json!({}))?;
        self.refresh_passkeys_after_password(&form.username, authorized_until);
        self.issue_session(
            r,
            previous,
            SessionGrant {
                username: &form.username,
                issued_at,
                expires: authorized_until,
                remember: form.remember.unwrap_or(true),
                subject: None,
            },
        )
    }
    fn issue_session(
        &self,
        r: &Req,
        previous: &str,
        grant: SessionGrant<'_>,
    ) -> Result<Reply, u16> {
        let SessionGrant {
            username,
            issued_at,
            expires,
            remember,
            subject,
        } = grant;
        let token = random_token::<32>().map_err(|_| 503u16)?;
        let id = digest(&token);
        let now = SystemTime::now();
        let ttl = expires.duration_since(now).map_err(|_| 401u16)?;
        let mut state = self.state.lock().unwrap();
        let mut rows = state.browsers.records().map_err(|_| 503u16)?.clone();
        let previous_browser = rows.remove(previous);
        rows.retain(|_, row| SystemTime::from(row.expires) > now);
        if rows.len() >= 1024 || rows.values().filter(|row| row.username == username).count() >= 64
        {
            return Err(429);
        }
        rows.insert(
            id,
            Browser {
                portal_subject: subject.map(str::to_owned),
                resource_id: None,
                username: username.to_owned(),
                expires: expires.into(),
                policy: "central-v1".into(),
                device: browser_label(header(r, "user-agent")),
                signed_in_at: Some(issued_at.into()),
            },
        );
        state.browsers.save(rows).map_err(|_| 503u16)?;
        let State {
            browsers,
            last_seen,
            ..
        } = &mut *state;
        let saved = browsers.records().map_err(|_| 503u16)?;
        last_seen.retain(|key, _| saved.contains_key(key));
        if let Some(old) = previous_browser {
            if let Some(ip) = state.networks.peer(previous) {
                self.portal
                    .leases
                    .lock()
                    .unwrap()
                    .release(ip, &old.username, previous);
            }
            state.networks.forget(previous);
        }
        let State {
            browsers, networks, ..
        } = &mut *state;
        networks.prune(browsers, now).map_err(|_| 503u16)?;

        if self.activity.record(username, "login").is_err() {
            self.remove(&mut state, &digest(&token), username)
                .map_err(|_| 503u16)?;
            return Err(503);
        }
        let mut res = reply(200, &json!({"ok":true}));
        set_cookie(
            &mut res,
            &token,
            remember.then_some(ttl.as_secs() + u64::from(ttl.subsec_nanos() != 0)),
        );
        Ok(res)
    }
    pub fn handle(&self, r: Req, ip: IpAddr) -> Reply {
        let mut res = self.route(&r, ip).unwrap_or_else(error);
        res.headers_mut().insert(
            "content-security-policy",
            http::HeaderValue::from_static(CSP),
        );
        res
    }
    fn route(&self, r: &Req, ip: IpAddr) -> Result<Reply, u16> {
        let path = r.uri().path();
        let get = r.method() == http::Method::GET;
        let post = r.method() == http::Method::POST;
        if !accepts_uri(r.method(), r.uri()) {
            return Err(404);
        }
        if get && path == "/healthz" {
            return Ok(reply(
                200,
                &json!({
                    "ok": true,
                    "version": env!("CARGO_PKG_VERSION"),
                    "build": env!("PORTAL_BUILD_ID"),
                    "publicWhatsApp": self.public_whatsapp().then_some(&self.portal.endpoint),
                }),
            ));
        }
        if get && !path.starts_with("/api/") && path != "/network-status" {
            return asset_for_request(r, path);
        }
        let readable = matches!(
            path,
            "/api/me"
                | "/api/resources"
                | "/api/health"
                | "/network-status"
                | "/api/passkeys"
                | "/api/passkeys/status"
        );
        if !(post || get && readable) {
            return Err(405);
        }
        if post
            && (!same_origin(r)
                || header(r, "x-portal-request") != "1"
                || !header(r, "content-type")
                    .split(';')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .eq_ignore_ascii_case("application/json"))
        {
            return Err(403);
        }
        let id = cookie_id(cookie(r, COOKIE)).unwrap_or_default();
        if path == "/api/passkeys" || path.starts_with("/api/passkeys/") {
            return self.passkey_route(r, ip, &id);
        }
        if post && path == "/api/login" {
            return self.login(r, ip, &id);
        }
        let browser = active(&mut self.state.lock().unwrap(), &id)?;
        if post && path == "/api/logout" {
            if let Some(b) = browser {
                self.remove(&mut self.state.lock().unwrap(), &id, &b.username)
                    .map_err(|_| 503u16)?;
                if self.activity.record(&b.username, "logout").is_err() {
                    eprintln!("unable to persist portal logout activity");
                }
            }
            let mut res = reply(200, &json!({"ok":true}));
            set_cookie(&mut res, "", Some(0));
            return Ok(res);
        }
        if get && path == "/network-status" && browser.is_none() {
            return Ok(reply(200, &json!({"state":"signed-out"})));
        }
        let browser = browser.ok_or(401u16)?;
        self.verify_bound_account(&browser)?;
        let user = browser.username;
        if get && path == "/network-status" || post && path == "/network-renew" {
            return self.network(r, ip, &id, &user, post);
        }
        if post && path == "/api/whatsapp/location" {
            let address: IpAddr = serde_json::from_slice(r.body()).map_err(|_| 400u16)?;
            if !self.permits(&user, "whatsapp")? {
                return Err(403);
            }
            let allowed = || {
                self.portal
                    .leases
                    .lock()
                    .unwrap()
                    .authorized_ips(&user, SystemTime::now())
                    .contains(&address)
            };
            if !allowed() {
                return Err(404);
            }
            // IPU can take seconds. Never hold the relay or browser lock across this call.
            let place = self.portal.locations.lookup(address);
            if active(&mut self.state.lock().unwrap(), &id)?.is_none() || !allowed() {
                return Err(403);
            }
            return Ok(reply(200, &json!(place)));
        }
        let body =
            if post && path == "/api/devices/revoke" {
                let target: Revoke = serde_json::from_slice(r.body()).map_err(|_| 400u16)?;
                if target.id.starts_with("browser:") {
                    self.bridge.call("access", &user, json!({}))?;
                    let mut state = self.state.lock().unwrap();
                    active(&mut state, &id)?.ok_or(401u16)?;
                    let key = state
                        .browsers
                        .records()
                        .map_err(|_| 503u16)?
                        .iter()
                        .find(|(k, b)| b.username == user && public_id(k) == target.id)
                        .map(|(k, _)| k.clone())
                        .ok_or(404u16)?;
                    self.remove(&mut state, &key, &user).map_err(|_| 503u16)?;
                    self.activity
                        .record(&user, "session.revoke")
                        .map_err(|_| 503u16)?;
                    json!({"ok":true})
                } else {
                    self.bridge.call("revoke", &user, json!({"id":target.id}))?
                }
            } else if post && path == "/api/devices/revoke-all" {
                self.bridge.call("access", &user, json!({}))?;
                let mut state = self.state.lock().unwrap();
                active(&mut state, &id)?.ok_or(401u16)?;
                let keys: Vec<String> = state
                    .browsers
                    .records()
                    .map_err(|_| 503u16)?
                    .iter()
                    .filter(|(k, b)| b.username == user && k.as_str() != id)
                    .map(|(k, _)| k.clone())
                    .collect();
                let mut revoked = 0usize;
                for key in keys {
                    self.remove(&mut state, &key, &user).map_err(|_| 503u16)?;
                    revoked += 1;
                }
                if revoked > 0 {
                    self.activity
                        .record(&user, "session.revoke")
                        .map_err(|_| 503u16)?;
                }
                json!({"ok":true, "revoked": revoked})
            } else if get && path == "/api/health" {
                let started = std::time::Instant::now();
                let access = self.bridge.call("access", &user, json!({}));
                let bridge_ms = started.elapsed().as_millis() as u64;
                let (bridge_ok, services) = match access {
                    Ok(data) => {
                        let allowed: Vec<String> = data["allowed"]
                            .as_array()
                            .map(|list| {
                                list.iter()
                                    .filter_map(|v| v.as_str().map(str::to_owned))
                                    .collect()
                            })
                            .unwrap_or_default();
                        (true, allowed)
                    }
                    Err(_) => (false, Vec::new()),
                };
                json!({
                    "ok": true,
                    "portalVersion": env!("CARGO_PKG_VERSION"),
                    "portalBuild": env!("PORTAL_BUILD_ID"),
                    "bridgeOk": bridge_ok,
                    "bridgeMs": bridge_ms,
                    "services": services,
                    "clientIp": ip.to_string(),
                    "checkedAt": DateTime::<Utc>::from(SystemTime::now()),
                })
            } else if get && path == "/api/resources" {
                self.bridge.call("resources", &user, json!({}))?
            } else if post && path == "/api/resources/issue" {
                let item: Issue = serde_json::from_slice(r.body()).map_err(|_| 400u16)?;
                if item.protocol == "whatsapp" && self.public_whatsapp() {
                    return Err(409);
                }
                if !PROTOCOLS.contains(&item.protocol.as_str())
                    || !valid_credential(item.label.trim(), 64)
                    || !resource_id(&item.request_id)
                {
                    return Err(400);
                }
                self.bridge.call("issueResource", &user, json!({
                "protocol":item.protocol, "label":item.label.trim(), "requestId":item.request_id
            }))?
            } else if post && path == "/api/resources/revoke" {
                let target = selected_resource(r)?;
                self.bridge
                    .call("revokeResource", &user, json!({"id":target}))?
            } else if post && (path == "/api/resources/open" || path.starts_with("/api/profiles/"))
            {
                let profile = if path == "/api/resources/open" {
                    self.bridge
                        .call("openResource", &user, json!({"id":selected_resource(r)?}))?
                } else {
                    let protocol = path.trim_start_matches("/api/profiles/");
                    if !PROTOCOLS.contains(&protocol) {
                        return Err(404);
                    }
                    self.bridge
                        .call("profile", &user, json!({"protocol":protocol}))?
                };
                let mut state = self.state.lock().unwrap();
                let b = active(&mut state, &id)?.ok_or(401u16)?;
                if profile["protocol"] == "whatsapp" && !self.public_whatsapp() {
                    let resource = profile["resourceId"]
                        .as_str()
                        .filter(|v| resource_id(v))
                        .ok_or(409u16)?;
                    let stamp = policy_stamp(&self.portal.policy, &digest(&user)).ok_or(403u16)?;
                    let end = SystemTime::from(b.expires).min(SystemTime::now() + self.portal.ttl);
                    let mut leases = self.portal.leases.lock().unwrap();
                    let mut next = leases.clone();
                    let prev = state
                        .networks
                        .peer(&id)
                        .map(|old| (old, user.as_str(), id.as_str()));
                    if !next.transfer_resource(ip, &user, &id, &stamp, end, prev, Some(resource)) {
                        return Err(409);
                    }
                    if b.policy != stamp || b.resource_id.as_deref() != Some(resource) {
                        let mut rows = state.browsers.records().map_err(|_| 503u16)?.clone();
                        let browser = rows.get_mut(&id).ok_or(401u16)?;
                        browser.policy = stamp;
                        browser.resource_id = Some(resource.to_owned());
                        state.browsers.save(rows).map_err(|_| 503u16)?;
                    }
                    *leases = next;
                    state.networks.signed_in(id.clone(), ip);
                }
                profile
            } else if get && path == "/api/me" {
                let days = match r.uri().query() {
                    None | Some("days=30") => 30,
                    Some("days=1") => 1,
                    Some("days=7") => 7,
                    Some("days=90") => 90,
                    _ => return Err(400),
                };
                let mut me = self.bridge.call("overview", &user, json!({"days":days}))?;
                let mut state = self.state.lock().unwrap();
                active(&mut state, &id)?.ok_or(401u16)?;
                let now = SystemTime::now();
                state.last_seen.insert(id.clone(), now);
                let State {
                    browsers,
                    last_seen,
                    ..
                } = &mut *state;
                let sessions: Vec<_> = browsers
                    .records()
                    .map_err(|_| 503u16)?
                    .iter()
                    .filter(|(_, browser)| {
                        browser.username == user && SystemTime::from(browser.expires) > now
                    })
                    .map(|(key, browser)| {
                        let seen = last_seen
                            .get(key)
                            .copied()
                            .or(browser.signed_in_at.map(SystemTime::from));
                        let recent = seen
                            .and_then(|t| now.duration_since(t).ok())
                            .is_some_and(|age| age <= Duration::from_secs(300));
                        json!({
                            "id":public_id(key),"label":browser.device,"current":key==&id,
                            "startedAt":browser.signed_in_at,"expiresAt":browser.expires,
                            "active":recent,"lastSeenAt":seen.map(DateTime::<Utc>::from)
                        })
                    })
                    .collect();
                if self.public_whatsapp() {
                    if let Some(services) = me["services"].as_array_mut() {
                        services.retain(|s| s["protocol"] != "whatsapp");
                    }
                    me["publicWhatsApp"] = json!(&self.portal.endpoint);
                }
                me["sessions"] = sessions.into();
                me
            } else {
                return Err(404);
            };
        // Long-running bridge reads may finish after a parallel logout.
        if path != "/api/devices/revoke" && path != "/api/devices/revoke-all" {
            active(&mut self.state.lock().unwrap(), &id)?.ok_or(401u16)?;
        }
        Ok(reply(200, &body))
    }
}
// The TLS listener and central router must agree on query-bearing requests.
// The asset router separately allowlists every filename under /icons/.
pub(crate) fn accepts_uri(method: &http::Method, uri: &http::Uri) -> bool {
    let Some(query) = uri.query() else {
        return true;
    };
    uri.path() == "/api/me"
        || (method == http::Method::GET
            && uri.path().starts_with("/icons/")
            && query
                .strip_prefix("v=")
                .is_some_and(|v| v.len() == 16 && v.bytes().all(|c| c.is_ascii_hexdigit())))
}

const ASSET_ETAG: &str = concat!("\"", env!("PORTAL_BUILD_ID"), "\"");

fn accepts_gzip(r: &Req) -> bool {
    header(r, "accept-encoding").split(',').any(|part| {
        let mut segments = part.split(';');
        let encoding = segments.next().unwrap_or("").trim();
        if !encoding.eq_ignore_ascii_case("gzip") {
            return false;
        }
        for param in segments {
            if let Some((k, v)) = param.split_once('=') {
                if k.trim().eq_ignore_ascii_case("q") {
                    return v.trim().parse::<f32>().map_or(true, |q| q > 0.0);
                }
            }
        }
        true
    })
}

fn etag_matches(r: &Req, etag: &str) -> bool {
    let inm = header(r, "if-none-match").trim();
    if inm.is_empty() {
        return false;
    }
    inm == "*"
        || inm.split(',').any(|candidate| {
            let tag = candidate.trim();
            tag == etag || tag.strip_prefix("W/") == Some(etag)
        })
}

struct AssetEntry {
    kind: &'static str,
    raw: &'static [u8],
    gzip: Option<&'static [u8]>,
}

fn lookup_asset(path: &str) -> Result<AssetEntry, u16> {
    let entry = match path {
        "/" => AssetEntry {
            kind: "text/html; charset=utf-8",
            raw: include_bytes!(concat!(env!("OUT_DIR"), "/central-index.html")),
            gzip: Some(include_bytes!(concat!(
                env!("OUT_DIR"),
                "/central-index.html.gz"
            ))),
        },
        "/portal.js" => AssetEntry {
            kind: "text/javascript; charset=utf-8",
            raw: include_bytes!("../central/portal.js"),
            gzip: Some(include_bytes!(concat!(
                env!("OUT_DIR"),
                "/central-portal.js.gz"
            ))),
        },
        "/qr.js" => AssetEntry {
            kind: "text/javascript; charset=utf-8",
            raw: include_bytes!("../central/qr.js"),
            gzip: Some(include_bytes!(concat!(
                env!("OUT_DIR"),
                "/central-qr.js.gz"
            ))),
        },
        "/passkeys.js" => AssetEntry {
            kind: "text/javascript; charset=utf-8",
            raw: include_bytes!("../central/passkeys.js"),
            gzip: Some(include_bytes!(concat!(
                env!("OUT_DIR"),
                "/central-passkeys.js.gz"
            ))),
        },
        "/locale.js" => AssetEntry {
            kind: "text/javascript; charset=utf-8",
            raw: include_bytes!("../central/locale.js"),
            gzip: Some(include_bytes!(concat!(
                env!("OUT_DIR"),
                "/central-locale.js.gz"
            ))),
        },
        "/fonts/estedad-9fe77153.woff2" => AssetEntry {
            kind: "font/woff2",
            raw: include_bytes!("../central/fonts/estedad-9fe77153.woff2"),
            gzip: None,
        },
        "/fonts/Estedad-OFL.txt" => AssetEntry {
            kind: "text/plain; charset=utf-8",
            raw: include_bytes!("../central/fonts/OFL.txt"),
            gzip: None,
        },
        "/portal.css" => AssetEntry {
            kind: "text/css; charset=utf-8",
            raw: include_bytes!("../central/portal.css"),
            gzip: Some(include_bytes!(concat!(
                env!("OUT_DIR"),
                "/central-portal.css.gz"
            ))),
        },
        "/manifest.webmanifest" => AssetEntry {
            kind: "application/manifest+json",
            raw: include_bytes!(concat!(env!("OUT_DIR"), "/central-manifest.webmanifest")),
            gzip: Some(include_bytes!(concat!(
                env!("OUT_DIR"),
                "/central-manifest.webmanifest.gz"
            ))),
        },
        "/portal-app.js" => AssetEntry {
            kind: "text/javascript; charset=utf-8",
            raw: include_bytes!("../central/portal-app.js"),
            gzip: Some(include_bytes!(concat!(
                env!("OUT_DIR"),
                "/central-portal-app.js.gz"
            ))),
        },
        "/sw.js" => AssetEntry {
            kind: "text/javascript; charset=utf-8",
            raw: include_bytes!(concat!(env!("OUT_DIR"), "/central-worker.js")),
            gzip: Some(include_bytes!(concat!(
                env!("OUT_DIR"),
                "/central-worker.js.gz"
            ))),
        },
        "/icons/portal.svg" => AssetEntry {
            kind: "image/svg+xml",
            raw: include_bytes!("../central/icons/portal.svg"),
            gzip: Some(include_bytes!(concat!(
                env!("OUT_DIR"),
                "/central-portal.svg.gz"
            ))),
        },
        "/icons/icon-180.png" | "/icon-180.png" => AssetEntry {
            kind: "image/png",
            raw: include_bytes!("../central/icons/icon-180.png"),
            gzip: None,
        },
        "/icons/icon-192.png" | "/icon-192.png" => AssetEntry {
            kind: "image/png",
            raw: include_bytes!("../central/icons/icon-192.png"),
            gzip: None,
        },
        "/icons/icon-512.png" | "/icon-512.png" => AssetEntry {
            kind: "image/png",
            raw: include_bytes!("../central/icons/icon-512.png"),
            gzip: None,
        },
        "/icons/badge-96.png" | "/badge-96.png" => AssetEntry {
            kind: "image/png",
            raw: include_bytes!("../central/icons/badge-96.png"),
            gzip: None,
        },
        "/robots.txt" => AssetEntry {
            kind: "text/plain",
            raw: b"User-agent: *\nDisallow: /\n",
            gzip: None,
        },
        _ => return Err(404),
    };
    Ok(entry)
}

fn build_asset_response(
    path: &str,
    entry: AssetEntry,
    use_gzip: bool,
    not_modified: bool,
) -> Reply {
    let mut builder = Response::builder()
        .header("content-type", entry.kind)
        .header("etag", ASSET_ETAG);
    if entry.gzip.is_some() {
        builder = builder.header("vary", "accept-encoding");
    }
    builder = match path {
        "/fonts/estedad-9fe77153.woff2" => {
            builder.header("cache-control", "public, max-age=31536000, immutable")
        }
        "/icons/portal.svg"
        | "/icons/icon-180.png"
        | "/icon-180.png"
        | "/icons/icon-192.png"
        | "/icon-192.png"
        | "/icons/icon-512.png"
        | "/icon-512.png"
        | "/icons/badge-96.png"
        | "/badge-96.png"
        | "/fonts/Estedad-OFL.txt" => builder.header("cache-control", "public, max-age=86400"),
        "/" => builder.header("content-language", "en, fa"),
        _ => builder,
    };
    if not_modified {
        return builder.status(304).body(Vec::new()).unwrap();
    }
    if use_gzip {
        if let Some(gz) = entry.gzip {
            return builder
                .header("content-encoding", "gzip")
                .body(gz.into())
                .unwrap();
        }
    }
    builder.body(entry.raw.into()).unwrap()
}

fn asset_for_request(r: &Req, path: &str) -> Result<Reply, u16> {
    let entry = lookup_asset(path)?;
    let not_modified = etag_matches(r, ASSET_ETAG);
    let use_gzip = !not_modified && accepts_gzip(r);
    Ok(build_asset_response(path, entry, use_gzip, not_modified))
}

#[cfg(test)]
fn asset(path: &str) -> Result<Reply, u16> {
    let entry = lookup_asset(path)?;
    Ok(build_asset_response(path, entry, false, false))
}

#[cfg(test)]
mod tests;
