//! Metadata for admitted client transports. No MTProto messages or credentials are retained.
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::fs::{File, OpenOptions};
use std::io::{self, BufReader, BufWriter, IoSlice, Read, Write};
use std::net::IpAddr;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::sync::{Arc, LazyLock};
use std::task::{Context, Poll};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};

const PATH: &str = "/data/mcp-session-audit-v1.json";
const MAX_ACTIVE: usize = 2048;
const MAX_CLOSED: usize = 2048;
const MAX_FILE: u64 = 8 * 1024 * 1024;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn nonce() -> String {
    format!("{:032x}", rand::random::<u128>())
}

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
enum State {
    Active,
    Closed,
    Interrupted,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    id: String,
    username: String,
    source_ip: IpAddr,
    started_at: u64,
    last_seen_at: u64,
    ended_at: Option<u64>,
    upload_bytes: u64,
    download_bytes: u64,
    state: State,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    version: u8,
    sampled_at: u64,
    generation: String,
    sessions: Vec<Row>,
    evicted: u64,
}

struct Live {
    id: String,
    username: String,
    source_ip: IpAddr,
    started_at: u64,
    upload: AtomicU64,
    download: AtomicU64,
}
impl Live {
    fn row(&self, now: u64, state: State) -> Row {
        let observed = now.max(self.started_at);
        Row {
            id: self.id.clone(),
            username: self.username.clone(),
            source_ip: self.source_ip,
            started_at: self.started_at,
            last_seen_at: observed,
            ended_at: (state == State::Closed).then_some(observed),
            upload_bytes: self.upload.load(Relaxed),
            download_bytes: self.download.load(Relaxed),
            state,
        }
    }
}

#[derive(Default)]
struct Registry {
    active: HashMap<String, Arc<Live>>,
    closed: VecDeque<Row>,
    evicted: u64,
    dirty: bool,
}
impl Registry {
    fn finish(&mut self, row: Row) {
        if self.closed.len() == MAX_CLOSED {
            self.closed.pop_front();
            self.evicted = self.evicted.saturating_add(1);
        }
        self.closed.push_back(row);
        self.dirty = true;
    }
    fn restore(&mut self, snapshot: Snapshot) {
        self.evicted = snapshot.evicted;
        for mut row in snapshot.sessions {
            if row.state == State::Active {
                // A restart gives us a lower bound, never a fabricated disconnect timestamp.
                row.state = State::Interrupted;
                row.ended_at = None;
            }
            self.finish(row);
        }
    }
}
struct Store {
    generation: String,
    registry: Mutex<Registry>,
}
impl Store {
    fn snapshot(&self, for_checkpoint: bool) -> Option<Snapshot> {
        let mut registry = self.registry.lock();
        if for_checkpoint {
            if registry.active.is_empty() && !registry.dirty {
                return None;
            }
            registry.dirty = false;
        }
        let sampled_at = now_ms();
        let mut sessions: Vec<Row> = registry.closed.iter().cloned().collect();
        sessions.extend(
            registry
                .active
                .values()
                .map(|live| live.row(sampled_at, State::Active)),
        );
        Some(Snapshot {
            version: 1,
            generation: self.generation.clone(),
            sampled_at,
            sessions,
            evicted: registry.evicted,
        })
    }
}

fn read_snapshot(path: &Path) -> io::Result<Snapshot> {
    let file = File::open(path)?;
    if file.metadata()?.len() > MAX_FILE {
        return Err(io::Error::other("audit checkpoint exceeds limit"));
    }
    let snapshot: Snapshot = serde_json::from_reader(BufReader::new(file.take(MAX_FILE + 1)))?;
    if snapshot.version != 1 || snapshot.sessions.len() > MAX_CLOSED + MAX_ACTIVE {
        return Err(io::Error::other("invalid audit checkpoint"));
    }
    Ok(snapshot)
}
fn write_snapshot(path: &Path, snapshot: &Snapshot) -> io::Result<()> {
    let temp = path.with_extension(format!("{}.tmp", nonce()));
    let file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temp)?;
    let result = (|| {
        let mut writer = BufWriter::new(file);
        serde_json::to_writer(&mut writer, snapshot)?;
        writer.flush()?;
        writer.get_ref().sync_data()?;
        std::fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(temp);
    }
    result
}
static STORE: LazyLock<Store> = LazyLock::new(|| {
    let mut registry = Registry::default();
    match read_snapshot(Path::new(PATH)) {
        Ok(snapshot) => registry.restore(snapshot),
        Err(error) if error.kind() == io::ErrorKind::NotFound => (),
        Err(_) => tracing::warn!("Could not restore the MTProxy session audit checkpoint"),
    }
    tokio::spawn(async {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            if let Some(snapshot) = STORE.snapshot(true) {
                let result =
                    tokio::task::spawn_blocking(move || write_snapshot(Path::new(PATH), &snapshot))
                        .await;
                if !matches!(result, Ok(Ok(()))) {
                    STORE.registry.lock().dirty = true;
                    tracing::warn!("Could not save the MTProxy session audit checkpoint");
                }
            }
        }
    });
    Store {
        generation: nonce(),
        registry: Mutex::new(registry),
    }
});
pub(crate) fn snapshot() -> Snapshot {
    STORE
        .snapshot(false)
        .expect("an explicit audit read always produces a snapshot")
}

/// The final client half closes the record even when the owner task is cancelled.
pub(crate) struct Session(Arc<Live>);
impl Drop for Session {
    fn drop(&mut self) {
        let mut registry = STORE.registry.lock();
        registry.active.remove(&self.0.id);
        registry.finish(self.0.row(now_ms(), State::Closed));
    }
}
pub(crate) fn begin(username: &str, ip: IpAddr) -> Option<Arc<Session>> {
    let mut registry = STORE.registry.lock();
    if registry.active.len() == MAX_ACTIVE {
        registry.evicted = registry.evicted.saturating_add(1);
        registry.dirty = true;
        return None;
    }
    let live = Arc::new(Live {
        id: nonce(),
        username: username.to_owned(),
        source_ip: ip.to_canonical(),
        started_at: now_ms(),
        upload: AtomicU64::default(),
        download: AtomicU64::default(),
    });
    registry.active.insert(live.id.clone(), live.clone());
    registry.dirty = true;
    Some(Arc::new(Session(live)))
}
pub(crate) struct Metered<T> {
    inner: T,
    session: Option<Arc<Session>>,
}
impl<T> Metered<T> {
    pub(crate) fn new(inner: T, session: Option<Arc<Session>>) -> Self {
        Self { inner, session }
    }
}
impl<T: AsyncRead + Unpin> AsyncRead for Metered<T> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let before = buf.filled().len();
        let result = Pin::new(&mut self.inner).poll_read(cx, buf);
        if matches!(result, Poll::Ready(Ok(())))
            && let Some(s) = &self.session
        {
            s.0.upload
                .fetch_add((buf.filled().len() - before) as u64, Relaxed);
        }
        result
    }
}
impl<T: AsyncWrite + Unpin> AsyncWrite for Metered<T> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        let result = Pin::new(&mut self.inner).poll_write(cx, buf);
        if let Poll::Ready(Ok(n)) = result
            && let Some(s) = &self.session
        {
            s.0.download.fetch_add(n as u64, Relaxed);
        }
        result
    }
    fn is_write_vectored(&self) -> bool {
        self.inner.is_write_vectored()
    }
    fn poll_write_vectored(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        bufs: &[IoSlice<'_>],
    ) -> Poll<io::Result<usize>> {
        let result = Pin::new(&mut self.inner).poll_write_vectored(cx, bufs);
        if let Poll::Ready(Ok(n)) = result
            && let Some(s) = &self.session
        {
            s.0.download.fetch_add(n as u64, Relaxed);
        }
        result
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn checkpoint_restores_last_observation_without_inventing_a_disconnect() {
        let live = Live {
            id: nonce(),
            username: "local-fixture".into(),
            source_ip: "2001:db8::2".parse().unwrap(),
            started_at: 100,
            upload: AtomicU64::new(73),
            download: AtomicU64::new(119),
        };
        let row = live.row(113, State::Active);
        let path = std::env::temp_dir().join(format!("telemt-audit-{}.json", nonce()));
        let snapshot = Snapshot {
            version: 1,
            generation: nonce(),
            sampled_at: 113,
            sessions: vec![row],
            evicted: 3,
        };
        write_snapshot(&path, &snapshot).unwrap();
        assert_eq!(
            std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        let mut recovered = Registry::default();
        recovered.restore(read_snapshot(&path).unwrap());
        std::fs::remove_file(path).unwrap();
        let recovered_row = &recovered.closed[0];
        assert_eq!(recovered_row.id, live.id);
        assert_eq!(recovered_row.state, State::Interrupted);
        assert_eq!(recovered_row.last_seen_at, 113);
        assert_eq!(recovered_row.ended_at, None);
        assert_eq!(
            (recovered_row.upload_bytes, recovered_row.download_bytes),
            (73, 119)
        );
        assert_eq!(recovered.evicted, 3);

        for n in 0..MAX_CLOSED {
            recovered.finish(live.row(200 + n as u64, State::Closed));
        }
        assert_eq!(recovered.closed.len(), MAX_CLOSED);
        assert_eq!(recovered.evicted, 4);
        assert_eq!(recovered.closed[0].ended_at, Some(200));
    }
}
