use crate::{
    form::{Endpoint, Form},
    identity::{Identity, Login, SessionView},
    leases::Leases,
    location::{geographic, Locations},
    network::{Proof, RenewalError, Status},
    pwa, radius,
    sessions::*,
};
use chrono::{DateTime, Utc};
use http::{Request, Response};
use serde::Serialize;
use std::{
    collections::HashMap,
    hash::Hash,
    io,
    net::{IpAddr, SocketAddrV4},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime},
};
use subtle::ConstantTimeEq;
use tokio::sync::Semaphore;
use zeroize::Zeroizing;
type Reply = Response<Vec<u8>>;
type Req = Request<Vec<u8>>;
fn msg(n: u16, s: &str) -> Reply {
    Response::builder()
        .status(n)
        .body(s.as_bytes().into())
        .unwrap()
}
fn json(n: u16, v: impl Serialize) -> Reply {
    Response::builder()
        .status(n)
        .header("content-type", "application/json; charset=utf-8")
        .body(serde_json::to_vec(&v).unwrap())
        .unwrap()
}
pub(crate) fn header<'a>(r: &'a Req, k: &str) -> &'a str {
    r.headers()
        .get(k)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
}
pub(crate) fn cookie<'a>(r: &'a Req, k: &str) -> &'a str {
    header(r, "cookie")
        .split(';')
        .filter_map(|s| s.trim().split_once('='))
        .find(|(name, _)| *name == k)
        .map(|(_, v)| v)
        .unwrap_or("")
}
pub(crate) fn same_origin(r: &Req) -> bool {
    let origin = header(r, "origin");
    let host = header(r, "host");
    origin
        .get(..8)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("https://"))
        && origin[8..].eq_ignore_ascii_case(host)
}
fn browser_cookie(r: &mut Reply, t: &str, age: u64) {
    r.headers_mut().append(
        "set-cookie",
        format!("__Host-wa-session={t}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age={age}")
            .parse()
            .unwrap(),
    );
}
fn redirect() -> Reply {
    Response::builder()
        .status(303)
        .header("location", "/")
        .body(vec![])
        .unwrap()
}
#[derive(Default)]
pub struct LoginAttempts {
    networks: HashMap<IpAddr, (Instant, u8)>,
    accounts: HashMap<String, (Instant, u8)>,
}

#[test]
fn password_limits_cover_accounts_and_network_prefixes_and_expire() {
    let mut attempts = LoginAttempts::default();
    let now = Instant::now();
    for suffix in 1..=12 {
        assert!(attempts.admit(format!("192.0.2.{suffix}").parse().unwrap(), "alice", now));
    }
    let new_ip = "198.51.100.1".parse().unwrap();
    assert!(!attempts.admit(new_ip, "alice", now));
    assert!(attempts.admit(new_ip, "bob", now));
    assert!(attempts.admit(new_ip, "alice", now + Duration::from_secs(60)));
    let later = now + Duration::from_secs(61);
    for suffix in 1..=6 {
        assert!(attempts.admit(
            format!("2001:db8:1::{suffix}").parse().unwrap(),
            "bob",
            later
        ));
    }
    assert!(!attempts.admit("2001:db8:1::7".parse().unwrap(), "bob", later));
}

impl LoginAttempts {
    fn admit(&mut self, ip: IpAddr, username: &str, now: Instant) -> bool {
        fn charge<K: Eq + Hash>(
            buckets: &mut HashMap<K, (Instant, u8)>,
            key: K,
            ceiling: u8,
            now: Instant,
        ) -> bool {
            buckets.retain(|_, (start, _)| now.duration_since(*start) < Duration::from_secs(60));
            if buckets.len() >= 2048 && !buckets.contains_key(&key) {
                return false;
            }
            let (_, count) = buckets.entry(key).or_insert((now, 0));
            if *count >= ceiling {
                return false;
            }
            *count += 1;
            true
        }
        let network = match ip.to_canonical() {
            IpAddr::V6(v6) => IpAddr::V6((u128::from(v6) & (u128::MAX << 64)).into()),
            v4 => v4,
        };
        charge(&mut self.networks, network, 6, now)
            && charge(&mut self.accounts, digest(username), 12, now)
    }
}

pub struct Portal {
    pub identity: Mutex<Identity>,
    pub leases: Arc<Mutex<Leases>>,
    pub policy: PathBuf,
    pub endpoint: Endpoint,
    pub server: SocketAddrV4,
    pub secret: Zeroizing<Vec<u8>>,
    pub ttl: Duration,
    pub locations: Locations,
    pub attempts: Mutex<LoginAttempts>,
    pub slots: Semaphore,
}
impl Portal {
    pub(crate) fn admit_login(&self, ip: IpAddr, username: &str) -> bool {
        self.attempts
            .lock()
            .unwrap()
            .admit(ip, username, Instant::now())
    }
    pub(crate) fn authenticated(&self, username: &str) {
        self.attempts
            .lock()
            .unwrap()
            .accounts
            .remove(&digest(username));
    }
    pub fn handle(&self, r: Req, ip: IpAddr) -> Reply {
        let mut response = self
            .route(&r, ip)
            .unwrap_or_else(|_| msg(503, "Portal temporarily unavailable"));
        if response.status() == 429 {
            response
                .headers_mut()
                .insert("retry-after", http::HeaderValue::from_static("60"));
        }
        response
    }
    fn route(&self, r: &Req, ip: IpAddr) -> io::Result<Reply> {
        let id = cookie_id(cookie(r, "__Host-wa-session")).unwrap_or_default();
        let method = r.method().as_str();
        let path = r.uri().path();
        let json_type = header(r, "content-type")
            .split(';')
            .next()
            .is_some_and(|s| s.trim().eq_ignore_ascii_case("application/json"));
        let site = header(r, "sec-fetch-site");
        if path == "/client-location" {
            if method != "GET" {
                return Ok(msg(405, "GET required"));
            }
            let mut data = serde_json::to_value(self.locations.lookup(ip))?;
            data["publicPeer"] = geographic(ip).into();
            return Ok(json(200, data));
        }
        if path == "/public-location" {
            if method != "POST" {
                return Ok(msg(405, "POST required"));
            }
            if !same_origin(r) || !matches!(site, "" | "same-origin") {
                return Ok(msg(403, "Same-origin request required"));
            }
            if geographic(ip) {
                return Ok(msg(409, "Refresh the client location"));
            }
            if !json_type {
                return Ok(msg(415, "JSON request required"));
            }
            #[derive(serde::Deserialize)]
            #[serde(deny_unknown_fields)]
            struct Report {
                ip: IpAddr,
            }
            let Ok(report) = serde_json::from_slice::<Report>(r.body()) else {
                return Ok(msg(400, "Invalid location request"));
            };
            let reported = report.ip.to_canonical();
            if r.body().len() > 256 || !geographic(reported) {
                return Ok(msg(400, "A public IP address is required"));
            }
            if !self.locations.admit_report(ip, reported) {
                return Ok(msg(429, "Too many requests"));
            }
            return Ok(json(200, self.locations.lookup(reported)));
        }
        if matches!(path, "/network-status" | "/network-renew") {
            let renew = path == "/network-renew";
            if method != if renew { "POST" } else { "GET" } {
                return Ok(msg(405, "Method unavailable"));
            }
            if !matches!(site, "" | "same-origin")
                || ((renew || !header(r, "origin").is_empty()) && !same_origin(r))
            {
                return Ok(msg(403, "Same-origin request required"));
            }
            if id.is_empty() {
                return Ok(json(if renew { 401 } else { 200 }, Status::SignedOut));
            }
            let proof = if renew {
                if !json_type {
                    return Ok(msg(415, "JSON request required"));
                }
                match serde_json::from_slice::<Proof>(r.body()) {
                    Ok(p)
                        if r.body().len() <= 1024
                            && p.change_id.len() == 32
                            && p.change_id.bytes().all(|c| c.is_ascii_hexdigit()) =>
                    {
                        if p.csrf.len() != 48
                            || !bool::from(
                                cookie(r, "__Host-wa-renew")
                                    .as_bytes()
                                    .ct_eq(p.csrf.as_bytes()),
                            )
                        {
                            return Ok(msg(403, "Invalid request token"));
                        }
                        Some(p)
                    }
                    Ok(_) => return Ok(msg(400, "Invalid renewal request")),
                    Err(_) => return Ok(msg(400, "Invalid request token")),
                }
            } else {
                None
            };
            let mut identity = self.identity.lock().unwrap();
            let state = identity.network(
                &mut self.leases.lock().unwrap(),
                &id,
                ip,
                self.ttl,
                proof.as_ref(),
            );
            return Ok(match state {
                Ok(s) => {
                    let csrf = match &s {
                        Status::Changed { proof, .. } => Some(proof.csrf.clone()),
                        _ => None,
                    };
                    let mut reply = json(
                        if renew && matches!(s, Status::SignedOut) {
                            401
                        } else {
                            200
                        },
                        s,
                    );
                    if let Some(csrf) = csrf {
                        reply.headers_mut().append("set-cookie",format!("__Host-wa-renew={csrf}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=600").parse().unwrap());
                    }
                    reply
                }
                Err(RenewalError::Stale) => msg(409, "Network changed"),
                Err(RenewalError::InvalidCsrf) => msg(403, "Invalid request token"),
                Err(_) => msg(503, "Temporarily unavailable"),
            });
        }
        if path != "/" {
            return Ok(pwa::serve(path, r.method()).map(|b| b.to_vec()));
        }
        self.root(r, ip, &id)
    }
    fn root(&self, r: &Req, ip: IpAddr, id: &str) -> io::Result<Reply> {
        let old = cookie(r, "__Host-wa-form");
        let csrf = if old.len() == 48 && old.bytes().all(|c| c.is_ascii_hexdigit()) {
            old.into()
        } else {
            random_token::<24>()?
        };
        let agent = header(r, "user-agent");
        let mut view: Option<SessionView> = None;
        let mut status = 200;
        let mut denied = false;
        let mut forget = false;
        let mut user = "";
        let mut clear = false;
        let fields: HashMap<String, String>;
        match r.method().as_str() {
            "GET" => {
                if !id.is_empty() {
                    view = self.identity.lock().unwrap().saved(
                        &mut self.leases.lock().unwrap(),
                        id,
                        ip,
                        agent,
                        false,
                        self.ttl,
                    )?;
                    clear = view.is_none();
                }
            }
            "POST" => {
                fields = match serde_urlencoded::from_bytes(r.body()) {
                    Ok(f) => f,
                    Err(_) => return Ok(msg(400, "Invalid form")),
                };
                let get = |key: &str| fields.get(key).map(String::as_str).unwrap_or("");
                user = get("username");
                if !valid_credential(user, 253) {
                    user = ""
                }
                let action = get("action");
                forget = get("remember") != "1";
                if !header(r, "origin").is_empty() && !same_origin(r) {
                    status = 403;
                } else if old != csrf || !bool::from(old.as_bytes().ct_eq(get("csrf").as_bytes())) {
                    if !id.is_empty() && matches!(action, "resume" | "logout") {
                        return Ok(redirect());
                    }
                    status = 403;
                } else {
                    match action {
                        "logout" => {
                            self.identity
                                .lock()
                                .unwrap()
                                .logout(&mut self.leases.lock().unwrap(), id)?;
                            let mut response = redirect();
                            browser_cookie(&mut response, "", 0);
                            return Ok(response);
                        }
                        "resume" => {
                            view = self.identity.lock().unwrap().saved(
                                &mut self.leases.lock().unwrap(),
                                id,
                                ip,
                                agent,
                                true,
                                self.ttl,
                            )?;
                            if view.is_none() {
                                clear = true;
                                status = 403;
                                denied = true;
                            }
                        }
                        "" => {
                            if !self.admit_login(ip, user) {
                                return Ok(msg(429, "Please wait before signing in again"));
                            }
                            let Ok(_slot) = self.slots.try_acquire() else {
                                return Ok(msg(503, "Please try again shortly"));
                            };
                            let pass = get("password");
                            let stamp = policy_stamp(&self.policy, &digest(user));
                            if let Some(stamp) =
                                stamp.filter(|_| !user.is_empty() && valid_credential(pass, 128))
                            {
                                if let Ok(authorized) = radius::login(
                                    self.server,
                                    &self.secret,
                                    user,
                                    pass.as_bytes(),
                                    self.ttl,
                                    Duration::from_secs(7 * 86400),
                                ) {
                                    self.authenticated(user);
                                    view = Some(self.identity.lock().unwrap().login(
                                        &mut self.leases.lock().unwrap(),
                                        Login {
                                            user,
                                            stamp: &stamp,
                                            previous: id,
                                            form: &digest(old),
                                            agent,
                                            remember: !forget,
                                            peer: ip,
                                            authorized,
                                            ttl: self.ttl,
                                        },
                                    )?);
                                    clear =
                                        !id.is_empty() && view.as_ref().unwrap().token.is_none();
                                }
                            }
                            if view.is_none() {
                                status = 403;
                                denied = true;
                            }
                        }
                        _ => return Ok(msg(400, "Invalid action")),
                    }
                }
            }
            _ => return Ok(msg(405, "Method unavailable")),
        }
        let v = view.as_ref();
        let expiry = v
            .and_then(|v| v.grant_end)
            .map(|t| {
                DateTime::<Utc>::from(t)
                    .format("%H:%M UTC, %-d %b %Y")
                    .to_string()
            })
            .unwrap_or_default();
        let body = Form {
            devices: v.map_or(&[][..], |s| &s.devices),
            peerip: ip,
            token: &csrf,
            retry: status == 403 && !denied,
            denied,
            forget,
            remembered: v.is_some_and(|s| s.browser_end.is_some()),
            rememberunavailable: v.is_some_and(|s| s.capacity),
            username: v.map_or(user, |s| &s.user),
            expiry: &expiry,
            endpoint: &self.endpoint,
        }
        .render()
        .map_err(io::Error::other)?;
        let mut reply = Response::builder()
            .status(status)
            .header("content-type", "text/html; charset=utf-8")
            .header(
                "set-cookie",
                format!(
                    "__Host-wa-form={csrf}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=600"
                ),
            )
            .body(body.into_bytes())
            .unwrap();
        if let Some((token, end)) = v.and_then(|s| s.token.as_ref().zip(s.browser_end)) {
            browser_cookie(
                &mut reply,
                token,
                end.duration_since(SystemTime::now())
                    .unwrap_or_default()
                    .as_secs()
                    .max(1),
            );
        } else if clear {
            browser_cookie(&mut reply, "", 0);
        }
        Ok(reply)
    }
}
