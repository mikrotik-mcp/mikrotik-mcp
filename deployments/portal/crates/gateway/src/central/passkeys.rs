//! RP-bound WebAuthn credentials and one-use, browser-bound ceremonies.
//! The private bridge remains authoritative for account identity and service eligibility.
use super::*;
use crate::audit::publish;
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashMap},
    fs::OpenOptions,
    io::Read,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::PathBuf,
    time::Instant,
};
use webauthn_rs::prelude::*;

const CHALLENGE_COOKIE: &str = "__Host-atlas-webauthn";
const WINDOW: Duration = Duration::from_secs(180);
const MAX_PENDING: usize = 256;
const MAX_KEYS: usize = 2048;
const ACCOUNT_LIMIT: usize = 16;
const MAX_FILE: u64 = 8 * 1024 * 1024;
const FILE: &str = "passkeys-v1.json";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Key {
    username: String,
    subject: String,
    handle: Uuid,
    label: String,
    created_at: DateTime<Utc>,
    authorized_until: DateTime<Utc>,
    credential: Passkey,
}
type Keys = BTreeMap<String, Key>;

fn read_keys(dir: &Path) -> Result<Keys> {
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(dir.join(FILE))
    {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Keys::new()),
        Err(e) => return Err(e.into()),
    };
    let meta = file.metadata()?;
    ensure!(
        meta.is_file() && meta.nlink() == 1 && meta.mode() & 0o077 == 0 && meta.len() <= MAX_FILE,
        "invalid passkey store"
    );
    let mut raw = Vec::new();
    file.take(MAX_FILE + 1).read_to_end(&mut raw)?;
    ensure!(raw.len() as u64 <= MAX_FILE, "oversized passkey store");
    let keys: Keys = serde_json::from_slice(&raw)?;
    ensure!(
        keys.len() <= MAX_KEYS
            && keys.iter().all(|(id, k)| cookie_id(id).is_some()
                && cookie_id(&k.subject).is_some()
                && valid_credential(&k.username, 253)),
        "invalid passkey records"
    );
    Ok(keys)
}

enum Ceremony {
    Enroll {
        state: PasskeyRegistration,
        session: String,
        username: String,
        subject: String,
        handle: Uuid,
        label: String,
        authorized_until: DateTime<Utc>,
    },
    Login {
        state: DiscoverableAuthentication,
        username: String,
        remember: bool,
    },
}
struct Pending {
    expires: Instant,
    ceremony: Ceremony,
}
struct Vault {
    keys: Option<Keys>,
    pending: HashMap<String, Pending>,
    dir: PathBuf,
}
impl Vault {
    fn keys(&self) -> Result<&Keys, u16> {
        self.keys.as_ref().ok_or(503)
    }
    fn save(&mut self, keys: Keys) -> Result<(), u16> {
        let data = serde_json::to_vec(&keys).map_err(|_| 503u16)?;
        if data.len() as u64 > MAX_FILE {
            return Err(409);
        }
        if publish(&self.dir, FILE, &data).is_err() {
            // A directory fsync can fail after rename; never authorize from stale memory.
            self.keys = None;
            self.pending.clear();
            return Err(503);
        }
        self.keys = Some(keys);
        Ok(())
    }
    fn begin(&mut self, r: &Req, ceremony: Ceremony, options: Value) -> Result<Reply, u16> {
        self.keys()?;
        let now = Instant::now();
        self.pending.retain(|_, p| p.expires > now);
        if let Some(old) = cookie_id(cookie(r, CHALLENGE_COOKIE)) {
            self.pending.remove(&old);
        }
        if self.pending.len() >= MAX_PENDING {
            return Err(429);
        }
        let token = random_token::<32>().map_err(|_| 503u16)?;
        self.pending.insert(
            digest(&token),
            Pending {
                expires: now + WINDOW,
                ceremony,
            },
        );
        let mut res = reply(200, &options);
        res.headers_mut().append(
            "set-cookie",
            format!(
                "{CHALLENGE_COOKIE}={token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age={}",
                WINDOW.as_secs()
            )
            .parse()
            .unwrap(),
        );
        Ok(res)
    }
    fn take(&mut self, r: &Req) -> Result<Ceremony, u16> {
        let id = cookie_id(cookie(r, CHALLENGE_COOKIE)).ok_or(401u16)?;
        self.pending
            .remove(&id)
            .filter(|p| p.expires > Instant::now())
            .map(|p| p.ceremony)
            .ok_or(401)
    }
}
pub(super) struct Passkeys {
    rp: Option<(String, Webauthn)>,
    vault: Mutex<Vault>,
}
impl Passkeys {
    fn relying_party(public_origin: &str) -> Result<(String, Webauthn)> {
        let url = Url::parse(public_origin)?;
        ensure!(
            url.scheme() == "https"
                && url.path() == "/"
                && url.query().is_none()
                && url.fragment().is_none()
                && url.username().is_empty()
                && url.password().is_none(),
            "invalid public portal origin"
        );
        let host = url.domain().context("missing portal domain")?;
        let webauthn = WebauthnBuilder::new(host, &url)?
            .rp_name("Portal Atlas")
            .timeout(WINDOW)
            .build()?;
        Ok((url.origin().ascii_serialization(), webauthn))
    }
    pub(super) fn open(dir: &Path, public_origin: &str) -> Self {
        let rp = Self::relying_party(public_origin).ok();
        if rp.is_none() {
            eprintln!(
                "Passkeys unavailable for this portal origin; password sign-in remains available"
            );
        }
        let keys = match read_keys(dir) {
            Ok(keys) => Some(keys),
            Err(_) => {
                eprintln!("Passkey storage unavailable; password sign-in remains available");
                None
            }
        };
        Self {
            rp,
            vault: Mutex::new(Vault {
                keys,
                pending: HashMap::new(),
                dir: dir.into(),
            }),
        }
    }
    fn auth(&self) -> Result<&Webauthn, u16> {
        self.rp.as_ref().map(|(_, auth)| auth).ok_or(404)
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EnrollRequest {
    password: String,
    label: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StartLogin {
    username: String,
    remember: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Finish<T> {
    credential: T,
}

impl Central {
    fn passkey_subject(&self, user: &str) -> Result<String, u16> {
        let access = self.bridge.call("passkeyAccount", user, json!({}))?;
        let allowed = access["allowed"].as_array().is_some_and(|p| {
            p.iter()
                .any(|v| v.as_str().is_some_and(|s| PROTOCOLS.contains(&s)))
        });
        if !allowed {
            return Err(403);
        }
        access["subject"]
            .as_str()
            .filter(|id| cookie_id(id).is_some())
            .map(str::to_owned)
            .ok_or(503)
    }
    pub(super) fn verify_bound_account(&self, browser: &Browser) -> Result<(), u16> {
        if let Some(subject) = &browser.portal_subject {
            if self.passkey_subject(&browser.username)? != *subject {
                return Err(403);
            }
        }
        Ok(())
    }
    pub(super) fn refresh_passkeys_after_password(&self, user: &str, until: SystemTime) {
        let known = self
            .passkeys
            .vault
            .lock()
            .unwrap()
            .keys()
            .is_ok_and(|keys| keys.values().any(|k| k.username == user));
        if !known {
            return;
        }
        let Ok(subject) = self.passkey_subject(user) else {
            return;
        };
        let mut vault = self.passkeys.vault.lock().unwrap();
        let Ok(mut keys) = vault.keys().cloned() else {
            return;
        };
        let mut changed = false;
        for key in keys
            .values_mut()
            .filter(|k| k.username == user && k.subject == subject)
        {
            key.authorized_until = until.into();
            changed = true;
        }
        if changed && vault.save(keys).is_err() {
            eprintln!("Unable to refresh passkey authorization");
        }
    }
    fn current_passkey_session(&self, id: &str) -> Result<String, u16> {
        active(&mut self.state.lock().unwrap(), id)?
            .map(|b| b.username)
            .ok_or(401)
    }
    pub(super) fn passkey_route(&self, r: &Req, ip: IpAddr, id: &str) -> Result<Reply, u16> {
        let p = &self.passkeys;
        let host_origin = format!("https://{}", header(r, "host"));
        let canonical =
            p.rp.as_ref()
                .is_some_and(|(origin, _)| host_origin.eq_ignore_ascii_case(origin));
        let path = r.uri().path();
        if path == "/api/passkeys/status" && r.method() == http::Method::GET {
            return Ok(reply(
                200,
                &json!({"enabled":canonical && p.vault.lock().unwrap().keys.is_some()}),
            ));
        }
        if !canonical
            || (r.method() == http::Method::POST
                && !header(r, "origin").eq_ignore_ascii_case(&host_origin))
        {
            return Err(403);
        }
        if !matches!(
            path,
            "/api/passkeys/login/start" | "/api/passkeys/login/finish"
        ) {
            let session = active(&mut self.state.lock().unwrap(), id)?.ok_or(401u16)?;
            self.verify_bound_account(&session)?;
        }
        match (r.method().as_str(), path) {
            ("POST", "/api/passkeys/login/start") => {
                let form: StartLogin = serde_json::from_slice(r.body()).map_err(|_| 400u16)?;
                if !valid_credential(&form.username, 253) {
                    return Err(400);
                }
                if !self.portal.admit_login(ip, &form.username) {
                    return Err(429);
                }
                // The same options are returned even when this username has no registered key.
                let (mut opts, state) = p
                    .auth()?
                    .start_discoverable_authentication()
                    .map_err(|_| 503u16)?;
                opts.mediation = None;
                p.vault.lock().unwrap().begin(
                    r,
                    Ceremony::Login {
                        state,
                        username: form.username,
                        remember: form.remember,
                    },
                    json!(opts),
                )
            }
            ("POST", "/api/passkeys/login/finish") => self.passkey_login(r, id),
            ("POST", "/api/passkeys/register/start") => self.passkey_enroll_start(r, ip, id),
            ("POST", "/api/passkeys/register/finish") => self.passkey_enroll_finish(r, id),
            ("GET", "/api/passkeys") => {
                let user = self.current_passkey_session(id)?;
                let subject = self.passkey_subject(&user)?;
                let vault = p.vault.lock().unwrap();
                self.current_passkey_session(id)?;
                let keys: Vec<_> = vault
                    .keys()?
                    .iter()
                    .filter(|(_, k)| k.username == user && k.subject == subject)
                    .map(|(id, k)| json!({"id":id,"label":k.label,"createdAt":k.created_at}))
                    .collect();
                Ok(reply(200, &json!({"keys":keys})))
            }
            ("POST", "/api/passkeys/remove") => {
                let key: Revoke = serde_json::from_slice(r.body()).map_err(|_| 400u16)?;
                let user = self.current_passkey_session(id)?;
                let subject = self.passkey_subject(&user)?;
                let mut vault = p.vault.lock().unwrap();
                let mut state = self.state.lock().unwrap();
                active(&mut state, id)?.ok_or(401u16)?;
                let mut keys = vault.keys()?.clone();
                if !keys
                    .get(&key.id)
                    .is_some_and(|k| k.username == user && k.subject == subject)
                {
                    return Err(404);
                }
                keys.remove(&key.id);
                vault.save(keys)?;
                if self.activity.record(&user, "passkey.remove").is_err() {
                    eprintln!("Unable to persist passkey removal activity");
                }
                Ok(reply(200, &json!({"ok":true})))
            }
            _ => Err(404),
        }
    }

    fn passkey_enroll_start(&self, r: &Req, ip: IpAddr, id: &str) -> Result<Reply, u16> {
        let user = self.current_passkey_session(id)?;
        let form: EnrollRequest = serde_json::from_slice(r.body()).map_err(|_| 400u16)?;
        let password = Zeroizing::new(form.password);
        let label = form
            .label
            .unwrap_or_else(|| browser_label(header(r, "user-agent")));
        let label = label.trim();
        if !valid_credential(&password, 128)
            || label.is_empty()
            || label.chars().count() > 64
            || label.chars().any(char::is_control)
        {
            return Err(400);
        }
        if !self.portal.admit_login(ip, &user) {
            return Err(429);
        }
        let subject_before = self.passkey_subject(&user)?;
        let _slot = self.portal.slots.try_acquire().map_err(|_| 503u16)?;
        let (default, maximum) = session_lifetimes(true);
        let ttl = radius::login(
            self.portal.server,
            &self.portal.secret,
            &user,
            password.as_bytes(),
            default,
            maximum,
        )
        .map_err(|_| 401u16)?;
        drop(password);
        let until = (SystemTime::now() + ttl).into();
        self.portal.authenticated(&user);
        let subject = self.passkey_subject(&user)?;
        if subject != subject_before {
            return Err(403);
        }
        let p = &self.passkeys;
        let mut vault = p.vault.lock().unwrap();
        self.current_passkey_session(id)?;
        let keys = vault.keys()?;
        let owned: Vec<_> = keys
            .values()
            .filter(|k| k.subject == subject && k.username == user)
            .collect();
        if keys.len() >= MAX_KEYS || owned.len() >= ACCOUNT_LIMIT {
            return Err(409);
        }
        let handle = owned.first().map_or_else(Uuid::new_v4, |k| k.handle);
        let excluded = owned
            .iter()
            .map(|k| k.credential.cred_id().clone())
            .collect();
        let (opts, state) = p
            .auth()?
            .start_passkey_registration(handle, &user, &user, Some(excluded))
            .map_err(|_| 503u16)?;
        let mut options = json!(opts);
        // Discovery keeps login/start identical for every username, including unknown accounts.
        options["publicKey"]["authenticatorSelection"]["residentKey"] = "required".into();
        options["publicKey"]["authenticatorSelection"]["requireResidentKey"] = true.into();
        vault.begin(
            r,
            Ceremony::Enroll {
                state,
                session: id.into(),
                username: user,
                subject,
                handle,
                label: label.to_owned(),
                authorized_until: until,
            },
            options,
        )
    }

    fn passkey_enroll_finish(&self, r: &Req, id: &str) -> Result<Reply, u16> {
        let p = &self.passkeys;
        let c = p.vault.lock().unwrap().take(r)?;
        let Ceremony::Enroll {
            state,
            session,
            username,
            subject,
            handle,
            label,
            authorized_until,
        } = c
        else {
            return Err(401);
        };
        let current = self.current_passkey_session(id)?;
        if id != session
            || current != username
            || authorized_until <= DateTime::<Utc>::from(SystemTime::now())
        {
            return Err(401);
        }
        let response: Finish<RegisterPublicKeyCredential> =
            serde_json::from_slice(r.body()).map_err(|_| 400u16)?;
        let key = p
            .auth()?
            .finish_passkey_registration(&response.credential, &state)
            .map_err(|_| 401u16)?;
        if self.passkey_subject(&username)? != subject {
            return Err(403);
        }
        let mut vault = p.vault.lock().unwrap();
        let mut state = self.state.lock().unwrap();
        active(&mut state, id)?.ok_or(401u16)?;
        let mut keys = vault.keys()?.clone();
        if authorized_until <= DateTime::<Utc>::from(SystemTime::now())
            || keys.len() >= MAX_KEYS
            || keys
                .values()
                .any(|k| k.credential.cred_id() == key.cred_id())
        {
            return Err(409);
        }
        let owned: Vec<_> = keys
            .values()
            .filter(|k| k.username == username && k.subject == subject)
            .collect();
        if owned.len() >= ACCOUNT_LIMIT || owned.iter().any(|k| k.handle != handle) {
            return Err(409);
        }
        let key_id = random_token::<32>().map_err(|_| 503u16)?;
        keys.insert(
            key_id,
            Key {
                username: username.clone(),
                subject,
                handle,
                label,
                authorized_until,
                created_at: DateTime::<Utc>::from(SystemTime::now()),
                credential: key,
            },
        );
        vault.save(keys)?;
        if self.activity.record(&username, "passkey.enroll").is_err() {
            eprintln!("Unable to persist passkey enrollment activity");
        }
        Ok(reply(200, &json!({"ok":true})))
    }

    fn passkey_login(&self, r: &Req, previous: &str) -> Result<Reply, u16> {
        let p = &self.passkeys;
        let c = p.vault.lock().unwrap().take(r)?;
        let Ceremony::Login {
            state,
            username,
            remember,
        } = c
        else {
            return Err(401);
        };
        let response: Finish<PublicKeyCredential> =
            serde_json::from_slice(r.body()).map_err(|_| 400u16)?;
        let (handle, cred_id) = p
            .auth()?
            .identify_discoverable_authentication(&response.credential)
            .map_err(|_| 401u16)?;
        let (id, subject) = {
            let mut vault = p.vault.lock().unwrap();
            let (id, k) = vault
                .keys()?
                .iter()
                .find(|(_, k)| {
                    k.username == username
                        && k.handle == handle
                        && k.credential.cred_id().as_slice() == cred_id
                        && SystemTime::from(k.authorized_until) > SystemTime::now()
                })
                .ok_or(401u16)?;
            let result = p
                .auth()?
                .finish_discoverable_authentication_v2(&response.credential, state, &k.credential)
                .map_err(|_| 401u16)?;
            if !result.user_verified() {
                return Err(401);
            }
            let matched = (id.clone(), k.subject.clone());
            // Serialize signature-counter verification with its durable update.
            if result.needs_update() {
                let mut keys = vault.keys()?.clone();
                let key = keys.get_mut(&matched.0).ok_or(401u16)?;
                key.credential.update_credential(&result).ok_or(401u16)?;
                vault.save(keys)?;
            }
            matched
        };
        if self.passkey_subject(&username)? != subject {
            return Err(403);
        }
        // Hold the credential lock until issuing the session so an overlapping removal
        // or a shortened RADIUS authorization deadline wins before a later login.
        let vault = p.vault.lock().unwrap();
        let k = vault.keys()?.get(&id).ok_or(401u16)?;
        let issued_at = SystemTime::now();
        let expires =
            SystemTime::from(k.authorized_until).min(issued_at + session_lifetimes(remember).0);
        if expires <= SystemTime::now() {
            return Err(401);
        }
        let res = self.issue_session(
            r,
            previous,
            SessionGrant {
                username: &username,
                issued_at,
                expires,
                remember,
                subject: Some(&subject),
            },
        )?;
        self.portal.authenticated(&username);
        Ok(res)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn start(vault: &mut Vault, auth: &Webauthn, cookie: &str) -> (String, Value) {
        let (options, state) = auth.start_discoverable_authentication().unwrap();
        let request = Request::builder()
            .header("cookie", cookie)
            .body(vec![])
            .unwrap();
        let response = vault
            .begin(
                &request,
                Ceremony::Login {
                    state,
                    username: "alice".into(),
                    remember: false,
                },
                json!(options),
            )
            .unwrap();
        let set = response.headers()["set-cookie"].to_str().unwrap();
        assert!(set.contains("Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=180"));
        (
            set.split(';').next().unwrap().into(),
            serde_json::from_slice(response.body()).unwrap(),
        )
    }

    #[test]
    fn challenges_are_private_to_the_browser_replaced_on_retry_and_consumed_once() {
        let dir = std::env::temp_dir().join(random_token::<16>().unwrap());
        std::fs::create_dir(&dir).unwrap();
        let server = Passkeys::open(&dir, "https://portal.example");
        let mut vault = server.vault.lock().unwrap();
        let blank = Request::new(vec![]);
        let (first, options) = start(&mut vault, server.auth().unwrap(), "");
        assert_eq!(options["publicKey"]["userVerification"], "required");
        assert!(options["publicKey"]["allowCredentials"]
            .as_array()
            .is_none_or(|a| a.is_empty()));
        assert!(vault.take(&blank).is_err());
        let (second, _) = start(&mut vault, server.auth().unwrap(), &first);
        let req = |value: &str| {
            Request::builder()
                .header("cookie", value)
                .body(vec![])
                .unwrap()
        };
        assert!(vault.take(&req(&first)).is_err());
        assert!(vault.take(&req(&second)).is_ok());
        assert!(vault.take(&req(&second)).is_err());

        let (third, _) = start(&mut vault, server.auth().unwrap(), "");
        vault.pending.values_mut().next().unwrap().expires =
            Instant::now() - Duration::from_secs(1);
        assert!(vault.take(&req(&third)).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn unsupported_origin_only_disables_the_passkey_feature() {
        let dir = std::env::temp_dir().join(random_token::<16>().unwrap());
        std::fs::create_dir(&dir).unwrap();
        for origin in [
            "https://127.0.0.1",
            "http://portal.example",
            "https://portal.example/path",
        ] {
            let service = Passkeys::open(&dir, origin);
            assert!(service.rp.is_none());
            assert!(service.vault.lock().unwrap().keys().unwrap().is_empty());
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn invalid_or_linked_key_storage_does_not_replace_credentials_or_prevent_password_startup() {
        let dir = std::env::temp_dir().join(random_token::<16>().unwrap());
        std::fs::create_dir(&dir).unwrap();
        let reference = dir.join("fixture");
        std::fs::write(&reference, b"{}").unwrap();
        symlink(&reference, dir.join(FILE)).unwrap();
        let service = Passkeys::open(&dir, "https://portal.example");
        assert!(service.vault.lock().unwrap().keys().is_err());
        assert_eq!(std::fs::read(&reference).unwrap(), b"{}");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
