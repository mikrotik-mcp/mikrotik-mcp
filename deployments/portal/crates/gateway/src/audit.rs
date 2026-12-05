//! Restart-compatible session snapshots and ordered start/close events.
use crate::stream::Counters;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::net::IpAddr;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::{atomic::Ordering, Arc};
use std::time::{SystemTime, UNIX_EPOCH};

const LIMIT: usize = 2048;
const MAX: u64 = 16 << 20;
fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "invalid audit data")
}
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn nonce() -> io::Result<String> {
    let mut a = [0u8; 16];
    getrandom::getrandom(&mut a).map_err(|e| io::Error::other(e.to_string()))?;
    Ok(format!("{:032x}", u128::from_be_bytes(a)))
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    id: String,
    username: Option<String>,
    source_ip: IpAddr,
    started_at: u64,
    last_seen_at: u64,
    ended_at: Option<u64>,
    upload_bytes: u64,
    download_bytes: u64,
    state: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    version: u8,
    generation: String,
    sampled_at: u64,
    sequence: u64,
    evicted: u64,
    sessions: Vec<Row>,
}
#[derive(Serialize, Deserialize)]
struct Event {
    sequence: u64,
    row: Row,
}
pub struct Audit {
    dir: PathBuf,
    generation: String,
    sequence: u64,
    evicted: u64,
    journal: File,
    closed: VecDeque<Row>,
    active: HashMap<String, (Row, Arc<Counters>)>,
}
fn file(path: &Path, append: bool) -> io::Result<File> {
    let f = OpenOptions::new()
        .read(true)
        .append(append)
        .create(append)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    let m = f.metadata()?;
    if !m.is_file() || m.nlink() != 1 || m.len() > MAX {
        return Err(invalid());
    }
    Ok(f)
}
pub fn publish(dir: &Path, name: &str, data: &[u8]) -> io::Result<()> {
    let path = dir.join(format!(".publish-{}", nonce()?));
    let mut f = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)?;
    let out = (|| {
        f.write_all(data)?;
        f.sync_all()?;
        std::fs::rename(&path, dir.join(name))?;
        File::open(dir)?.sync_all()
    })();
    if out.is_err() {
        let _ = std::fs::remove_file(path);
    }
    out
}
fn sample(row: &Row, c: &Counters) -> Row {
    let mut r = row.clone();
    r.last_seen_at = r.last_seen_at.max(now());
    r.upload_bytes = c.upload.load(Ordering::Relaxed);
    r.download_bytes = c.download.load(Ordering::Relaxed);
    r
}
impl Audit {
    pub fn open(dir: &Path, generation: String) -> io::Result<Self> {
        let journal = file(&dir.join(".sessions-v1.journal"), true)?;
        let mut a = Self {
            dir: dir.into(),
            generation,
            sequence: 0,
            evicted: 0,
            journal,
            closed: VecDeque::new(),
            active: HashMap::new(),
        };
        match file(&dir.join("sessions-v1.json"), false) {
            Ok(f) => {
                let s: Snapshot = serde_json::from_reader(f.take(MAX + 1))?;
                if s.version != 1 || s.sessions.len() > LIMIT + 512 {
                    return Err(invalid());
                }
                a.sequence = s.sequence;
                a.evicted = s.evicted;
                for row in s.sessions {
                    a.restore(row)?
                }
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e),
        }
        let mut log = Vec::new();
        (&a.journal).take(MAX + 1).read_to_end(&mut log)?;
        for line in log.split_inclusive(|&b| b == b'\n') {
            if !line.ends_with(b"\n") {
                break;
            }
            let e: Event = serde_json::from_slice(line)?;
            if e.sequence <= a.sequence {
                continue;
            }
            if Some(e.sequence) != a.sequence.checked_add(1) {
                return Err(invalid());
            }
            a.restore(e.row)?;
            a.sequence = e.sequence;
        }
        for (_, (mut row, _)) in std::mem::take(&mut a.active) {
            row.state = "interrupted".into();
            a.retain(row);
        }
        a.flush()?;
        Ok(a)
    }
    fn retain(&mut self, row: Row) {
        if self.closed.len() == LIMIT {
            self.closed.pop_front();
            self.evicted += 1;
        }
        self.closed.push_back(row);
    }
    fn restore(&mut self, row: Row) -> io::Result<()> {
        if row.id.len() != 32
            || !row
                .id
                .bytes()
                .all(|c| c.is_ascii_digit() || matches!(c, b'a'..=b'f'))
            || row.started_at == 0
            || row.last_seen_at < row.started_at
        {
            return Err(invalid());
        }
        match row.state.as_str() {
            "active" if row.ended_at.is_none() && self.active.len() < 512 => {
                let c = Arc::new(Counters::default());
                c.upload.store(row.upload_bytes, Ordering::Relaxed);
                c.download.store(row.download_bytes, Ordering::Relaxed);
                self.active.insert(row.id.clone(), (row, c));
            }
            "closed" if row.ended_at == Some(row.last_seen_at) => {
                self.active.remove(&row.id);
                self.retain(row);
            }
            "interrupted" if row.ended_at.is_none() => {
                self.active.remove(&row.id);
                self.retain(row);
            }
            _ => return Err(invalid()),
        }
        Ok(())
    }
    fn record(&mut self, row: &Row) -> io::Result<()> {
        let sequence = self.sequence.checked_add(1).ok_or_else(invalid)?;
        let mut data = serde_json::to_vec(&Event {
            sequence,
            row: row.clone(),
        })?;
        data.push(b'\n');
        self.journal.write_all(&data)?;
        self.journal.sync_all()?;
        self.sequence = sequence;
        Ok(())
    }
    pub fn start(&mut self, user: &str, ip: IpAddr) -> io::Result<(String, Arc<Counters>)> {
        let id = nonce()?;
        let t = now();
        let row = Row {
            id: id.clone(),
            username: (!user.is_empty()).then(|| user.into()),
            source_ip: ip,
            started_at: t,
            last_seen_at: t,
            ended_at: None,
            upload_bytes: 0,
            download_bytes: 0,
            state: "active".into(),
        };
        self.record(&row)?;
        let c = Arc::new(Counters::default());
        self.active.insert(id.clone(), (row, c.clone()));
        Ok((id, c))
    }
    pub fn finish(&mut self, id: &str) -> io::Result<()> {
        let (r, c) = self.active.get(id).ok_or_else(invalid)?;
        let mut row = sample(r, c);
        row.state = "closed".into();
        row.ended_at = Some(row.last_seen_at);
        self.record(&row)?;
        self.active.remove(id);
        self.retain(row);
        Ok(())
    }
    pub fn flush(&mut self) -> io::Result<()> {
        let sessions = self
            .closed
            .iter()
            .cloned()
            .chain(self.active.values().map(|(r, c)| sample(r, c)))
            .collect();
        let snap = Snapshot {
            version: 1,
            sampled_at: now(),
            generation: self.generation.clone(),
            sequence: self.sequence,
            evicted: self.evicted,
            sessions,
        };
        publish(&self.dir, "sessions-v1.json", &serde_json::to_vec(&snap)?)?;
        self.journal.set_len(0)?;
        Ok(())
    }
}
#[test]
fn journal_recovers_closed_and_interrupted() {
    let dir = std::env::temp_dir().join(nonce().unwrap());
    std::fs::create_dir(&dir).unwrap();
    {
        let mut a = Audit::open(&dir, nonce().unwrap()).unwrap();
        let (id, c) = a.start("alice", "127.0.0.1".parse().unwrap()).unwrap();
        c.upload.store(7, Ordering::Relaxed);
        a.finish(&id).unwrap();
        a.start("bob", "::1".parse().unwrap()).unwrap();
    }
    let a = Audit::open(&dir, nonce().unwrap()).unwrap();
    assert_eq!(a.closed.len(), 2);
    assert_eq!(a.closed[0].upload_bytes, 7);
    assert_eq!(a.closed[1].state, "interrupted");
    std::fs::remove_dir_all(dir).unwrap();
}
