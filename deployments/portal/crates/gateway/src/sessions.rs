//! Saved browser identities are durable. IP grants belong to the running relay.
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

const NAME: &str = "browser-sessions-v1.json";
const MAX_BYTES: u64 = 2 << 20;
pub type Records = BTreeMap<String, Browser>;
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Browser {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub portal_subject: Option<String>,
    pub username: String,
    pub expires: DateTime<Utc>,
    pub policy: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resource_id: Option<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub device: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signed_in_at: Option<DateTime<Utc>>,
}
pub fn digest(text: &str) -> String {
    hex_encode(&Sha256::digest(text.as_bytes()))
}
fn hex_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(TABLE[(b >> 4) as usize] as char);
        out.push(TABLE[(b & 0x0f) as usize] as char);
    }
    out
}
fn hex(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
pub fn resource_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_digit() || (b'a'..=b'f').contains(&b)
            }
        })
}

/// The marker binds one WhatsApp network grant to the exact RADIUS username.
pub fn owns_resource(dir: &Path, id: &str, user_digest: &str) -> bool {
    if !resource_id(id) {
        return false;
    }
    let Ok(file) = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(dir.join(format!("resource-{id}")))
    else {
        return false;
    };
    if !file
        .metadata()
        .is_ok_and(|m| m.is_file() && m.nlink() == 1 && m.len() == 64)
    {
        return false;
    }
    let mut bytes = Vec::with_capacity(65);
    file.take(65).read_to_end(&mut bytes).is_ok() && bytes == user_digest.as_bytes()
}
pub fn cookie_id(token: &str) -> Option<String> {
    hex(token, 64).then(|| digest(token))
}
pub fn random_token<const N: usize>() -> io::Result<String> {
    let mut bytes = [0; N];
    getrandom::getrandom(&mut bytes).map_err(|e| io::Error::other(e.to_string()))?;
    Ok(hex_encode(&bytes))
}
pub fn valid_credential(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && !s.chars().any(char::is_control)
}
fn invalid() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "invalid remembered session store",
    )
}
fn validate(records: &Records) -> io::Result<()> {
    if records.len() > 1024
        || records.iter().any(|(id, b)| {
            !hex(id, 64)
                || b.portal_subject
                    .as_ref()
                    .is_some_and(|subject| !hex(subject, 64))
                || !valid_credential(&b.username, 253)
                || b.resource_id.as_ref().is_some_and(|id| !resource_id(id))
                || b.policy.is_empty()
                || b.policy.len() > 160
                || (!b.device.is_empty() && !valid_credential(&b.device, 64))
                || b.expires.timestamp() == -62135596800 && b.expires.timestamp_subsec_nanos() == 0
        })
    {
        return Err(invalid());
    }
    Ok(())
}
pub struct BrowserStore {
    dir: PathBuf,
    records: Records,
    revoke_pending: bool,
}
impl BrowserStore {
    pub fn open(dir: &Path) -> io::Result<Self> {
        let records = match OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(dir.join(NAME))
        {
            Ok(file) => {
                let m = file.metadata()?;
                if !m.is_file() || m.nlink() != 1 || m.mode() & 0o077 != 0 || m.len() > MAX_BYTES {
                    return Err(invalid());
                }
                let mut raw = Vec::new();
                file.take(MAX_BYTES + 1).read_to_end(&mut raw)?;
                if raw.len() as u64 > MAX_BYTES {
                    return Err(invalid());
                }
                let records = serde_json::from_slice(&raw)?;
                validate(&records)?;
                records
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => Records::new(),
            Err(e) => return Err(e),
        };
        Ok(Self {
            dir: dir.into(),
            records,
            revoke_pending: false,
        })
    }
    fn persist(&self, records: &Records) -> io::Result<()> {
        validate(records)?;
        let bytes = serde_json::to_vec(records)?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err(invalid());
        }
        let tmp = self
            .dir
            .join(format!(".sessions-{}", random_token::<16>()?));
        let mut f = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&tmp)?;
        let result = (|| {
            f.write_all(&bytes)?;
            f.sync_all()?;
            fs::rename(&tmp, self.dir.join(NAME))?;
            File::open(&self.dir)?.sync_all()
        })();
        if result.is_err() {
            let _ = fs::remove_file(tmp);
        }
        result
    }
    pub fn records(&mut self) -> io::Result<&Records> {
        if self.revoke_pending {
            self.persist(&self.records)?;
            self.revoke_pending = false;
        }
        Ok(&self.records)
    }
    pub fn save(&mut self, records: Records) -> io::Result<()> {
        self.records()?;
        self.persist(&records)?;
        self.records = records;
        Ok(())
    }
    pub fn revoke(&mut self, mut remove: impl FnMut(&str, &Browser) -> bool) -> io::Result<()> {
        self.records.retain(|id, b| !remove(id, b));
        self.revoke_pending = true;
        self.records().map(|_| ())
    }
}
pub fn policy_stamp(dir: &Path, key: &str) -> Option<String> {
    if !hex(key, 64) {
        return None;
    }
    let sentinel = fs::symlink_metadata(dir.join("policy-v1")).ok()?;
    if !sentinel.is_file() {
        return None;
    }
    let f = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(dir.join(format!("allow-{key}")))
        .ok()?;
    let m = f.metadata().ok()?;
    if !m.is_file() {
        return None;
    }
    let mut generation = String::new();
    if m.len() == 32 {
        let mut buf = Vec::new();
        f.take(33).read_to_end(&mut buf).ok()?;
        if buf.len() != 32 {
            return None;
        }
        if let Ok(s) = std::str::from_utf8(&buf) {
            if hex(s, 32) {
                generation = s.into();
            }
        }
    }
    let nanos = |m: &fs::Metadata| m.mtime() as i128 * 1_000_000_000 + m.mtime_nsec() as i128;
    Some(format!(
        "{:x}.{:x}/{:x}.{:x}/{}",
        sentinel.ino(),
        nanos(&sentinel),
        m.ino(),
        nanos(&m),
        generation
    ))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_device_survives_reload_and_revocation() {
        let dir = std::env::temp_dir().join(random_token::<16>().unwrap());
        fs::create_dir(&dir).unwrap();
        let id = digest("existing cookie");
        let key = digest("alice");
        fs::write(dir.join("policy-v1"), "").unwrap();
        fs::write(dir.join(format!("allow-{key}")), "").unwrap();
        let stamp = policy_stamp(&dir, &key).unwrap();
        let fixture = serde_json::json!({id.clone():{"username":"alice","expires":"2030-01-02T03:04:05.123456789Z","policy":stamp}});
        let mut f = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(dir.join(NAME))
            .unwrap();
        f.write_all(fixture.to_string().as_bytes()).unwrap();
        let mut store = BrowserStore::open(&dir).unwrap();
        assert_eq!(store.records().unwrap()[&id].username, "alice");
        assert!(store.records().unwrap()[&id].signed_in_at.is_none());
        store.revoke(|k, _| k == id).unwrap();
        assert!(BrowserStore::open(&dir)
            .unwrap()
            .records()
            .unwrap()
            .is_empty());
        fs::remove_dir_all(dir).unwrap();
    }
}
