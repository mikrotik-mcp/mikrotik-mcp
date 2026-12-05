//! Persistent per-user counters in the format consumed by the dashboard.
use crate::{
    audit::{nonce, now, publish},
    stream::Counters,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::File,
    io::{self, Read},
    path::{Path, PathBuf},
    sync::{atomic::Ordering, Arc},
    time::{Duration, Instant},
};

const NAME: &str = "usage-v1.json";
const MAX: u64 = 16 << 20;
#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    username: String,
    upload_bytes: u64,
    download_bytes: u64,
    connections: u64,
    active_connections: u64,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    version: u8,
    epoch: String,
    sampled_at: u64,
    users: Vec<Row>,
}
#[derive(Default)]
struct User {
    traffic: Arc<Counters>,
    connections: u64,
    active: u64,
}
pub struct Accounting {
    dir: PathBuf,
    epoch: String,
    users: BTreeMap<String, User>,
    last: Option<(Instant, Vec<Row>)>,
}
fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "invalid usage snapshot")
}
impl Accounting {
    pub fn open(dir: &Path) -> io::Result<Self> {
        let mut users = BTreeMap::new();
        let epoch = match File::open(dir.join(NAME)) {
            Ok(f) => {
                let mut raw = Vec::new();
                f.take(MAX + 1).read_to_end(&mut raw)?;
                if raw.len() as u64 > MAX {
                    return Err(invalid());
                }
                let state: Snapshot = serde_json::from_slice(&raw)?;
                if state.version != 1
                    || state.sampled_at == 0
                    || state.epoch.len() != 32
                    || !state.epoch.bytes().all(|b| b.is_ascii_hexdigit())
                {
                    return Err(invalid());
                }
                for row in state.users {
                    if row.username.is_empty() || row.active_connections > row.connections {
                        return Err(invalid());
                    }
                    let user = User {
                        traffic: Arc::new(Counters {
                            upload: row.upload_bytes.into(),
                            download: row.download_bytes.into(),
                        }),
                        connections: row.connections,
                        active: 0,
                    };
                    if users.insert(row.username, user).is_some() {
                        return Err(invalid());
                    }
                }
                state.epoch
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => nonce()?,
            Err(e) => return Err(e),
        };
        let mut this = Self {
            dir: dir.into(),
            epoch,
            users,
            last: None,
        };
        this.flush()?;
        Ok(this)
    }
    pub fn start(&mut self, username: &str) -> Arc<Counters> {
        let u = self.users.entry(username.to_owned()).or_default();
        u.connections += 1;
        u.active += 1;
        u.traffic.clone()
    }
    pub fn finish(&mut self, username: &str) {
        if let Some(u) = self.users.get_mut(username) {
            u.active = u.active.saturating_sub(1);
        }
    }
    pub fn flush(&mut self) -> io::Result<()> {
        let users: Vec<_> = self
            .users
            .iter()
            .map(|(name, u)| Row {
                username: name.clone(),
                upload_bytes: u.traffic.upload.load(Ordering::Relaxed),
                download_bytes: u.traffic.download.load(Ordering::Relaxed),
                connections: u.connections,
                active_connections: u.active,
            })
            .collect();
        if self
            .last
            .as_ref()
            .is_some_and(|(t, rows)| t.elapsed() < Duration::from_secs(60) && rows == &users)
        {
            return Ok(());
        }
        let state = Snapshot {
            version: 1,
            epoch: self.epoch.clone(),
            sampled_at: now(),
            users,
        };
        let raw = serde_json::to_vec(&state)?;
        if raw.len() as u64 > MAX {
            return Err(io::Error::other("usage snapshot exceeds size limit"));
        }
        publish(&self.dir, NAME, &raw)?;
        self.last = Some((Instant::now(), state.users));
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recovers_active_go_snapshot_and_keeps_epoch() {
        let dir = std::env::temp_dir().join(nonce().unwrap());
        std::fs::create_dir(&dir).unwrap();
        let epoch = "ab".repeat(16);
        let fixture = serde_json::json!({"version":1,"epoch":epoch,"sampledAt":100,"users":[{"username":"guest","uploadBytes":42,"downloadBytes":7,"connections":3,"activeConnections":2}]});
        std::fs::write(dir.join(NAME), fixture.to_string()).unwrap();
        let mut accounting = Accounting::open(&dir).unwrap();
        let user = accounting.start("guest");
        user.download.fetch_add(12, Ordering::Relaxed);
        accounting.finish("guest");
        accounting.flush().unwrap();
        let state: Snapshot =
            serde_json::from_slice(&std::fs::read(dir.join(NAME)).unwrap()).unwrap();
        assert_eq!(state.epoch, epoch);
        let u = &state.users[0];
        assert_eq!(
            (
                u.upload_bytes,
                u.download_bytes,
                u.connections,
                u.active_connections
            ),
            (42, 19, 4, 0)
        );
        std::fs::remove_dir_all(dir).unwrap();
    }
}
