//! Durable delivery of account activity to the private MCP bridge. The bridge deduplicates by ID.
use crate::audit::{nonce, now, publish};
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    fs::{self, DirBuilder, File, OpenOptions},
    io::{self, Read},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex},
    thread::{self, JoinHandle},
    time::Duration,
};

const MAX_RECORDS: usize = 2048;
const MAX_RECORD_BYTES: u64 = 2048;
const RETRY_MIN: Duration = Duration::from_secs(2);
const RETRY_MAX: Duration = Duration::from_secs(60);

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Event {
    id: String,
    username: String,
    action: String,
    occurred_at: i64,
}

fn valid_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn valid_fields(user: &str, action: &str) -> bool {
    !user.is_empty()
        && user.len() <= 253
        && !user.chars().any(char::is_control)
        && !action.is_empty()
        && action.len() <= 64
        && action
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
}

fn invalid() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "invalid private portal activity queue",
    )
}

struct State {
    pending: VecDeque<Event>,
    stopped: bool,
}

struct Queue {
    dir: PathBuf,
    // One writer/drainer per spool, including a handover between relay processes.
    directory: File,
    state: Mutex<State>,
    wake: Condvar,
}

pub(super) struct ActivityOutbox {
    queue: Arc<Queue>,
    worker: Option<JoinHandle<()>>,
}

impl ActivityOutbox {
    pub(super) fn open(
        dir: &Path,
        deliver: impl Fn(&str, &str, &str, i64) -> bool + Send + 'static,
    ) -> io::Result<Self> {
        let dir = dir.join("activity-outbox");
        match DirBuilder::new().mode(0o700).create(&dir) {
            Ok(()) => File::open(dir.parent().unwrap())?.sync_all()?,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => (),
            Err(e) => return Err(e),
        }
        let directory = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_DIRECTORY)
            .open(&dir)?;
        let metadata = directory.metadata()?;
        // SAFETY: geteuid has no arguments or preconditions.
        let uid = unsafe { libc::geteuid() };
        if metadata.uid() != uid || metadata.mode() & 0o077 != 0 {
            return Err(invalid());
        }
        directory.try_lock()?;
        let mut events = Vec::new();
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            let name = entry.file_name().into_string().map_err(|_| invalid())?;
            if name.strip_prefix(".publish-").is_some_and(valid_id) {
                // A crash before publish could leave an uncommitted temporary file.
                fs::remove_file(entry.path())?;
                continue;
            }
            if !valid_id(&name) || events.len() >= MAX_RECORDS {
                return Err(invalid());
            }
            let file = OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
                .open(entry.path())?;
            let metadata = file.metadata()?;
            if !metadata.is_file()
                || metadata.nlink() != 1
                || metadata.uid() != uid
                || metadata.mode() & 0o077 != 0
                || metadata.len() > MAX_RECORD_BYTES
            {
                return Err(invalid());
            }
            let event: Event = serde_json::from_reader(file.take(MAX_RECORD_BYTES + 1))?;
            if event.id != name
                || event.occurred_at <= 0
                || !valid_fields(&event.username, &event.action)
            {
                return Err(invalid());
            }
            events.push(event);
        }
        events.sort_unstable_by(|a, b| {
            a.occurred_at
                .cmp(&b.occurred_at)
                .then_with(|| a.id.cmp(&b.id))
        });
        let queue = Arc::new(Queue {
            dir,
            directory,
            state: Mutex::new(State {
                pending: events.into(),
                stopped: false,
            }),
            wake: Condvar::new(),
        });
        let sender = Arc::clone(&queue);
        let worker = thread::Builder::new()
            .name("portal-activity".into())
            .spawn(move || sender.drain(deliver))?;
        Ok(Self {
            queue,
            worker: Some(worker),
        })
    }

    pub(super) fn record(&self, user: &str, action: &str) -> io::Result<()> {
        if !valid_fields(user, action) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "invalid portal activity fields",
            ));
        }
        let mut state = self.queue.state.lock().unwrap();
        if state.pending.len() >= MAX_RECORDS {
            return Err(io::Error::new(
                io::ErrorKind::StorageFull,
                "portal activity queue is full",
            ));
        }
        let event = Event {
            id: nonce()?,
            username: user.to_owned(),
            action: action.to_owned(),
            occurred_at: now() as i64,
        };
        publish(&self.queue.dir, &event.id, &serde_json::to_vec(&event)?)?;
        state.pending.push_back(event);
        self.queue.wake.notify_one();
        Ok(())
    }
}

impl Queue {
    fn acknowledge(&self, id: &str) -> io::Result<()> {
        match fs::remove_file(self.dir.join(id)) {
            Ok(()) => (),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e),
        }
        self.directory.sync_all()
    }

    fn drain(&self, deliver: impl Fn(&str, &str, &str, i64) -> bool) {
        let mut delay = RETRY_MIN;
        let mut state = self.state.lock().unwrap();
        loop {
            state = self
                .wake
                .wait_while(state, |s| s.pending.is_empty() && !s.stopped)
                .unwrap();
            if state.stopped {
                return;
            }
            let event = state.pending.front().unwrap().clone();
            drop(state);
            let accepted = deliver(&event.username, &event.action, &event.id, event.occurred_at)
                && self.acknowledge(&event.id).is_ok();
            state = self.state.lock().unwrap();
            if accepted {
                state.pending.pop_front();
                delay = RETRY_MIN;
            } else {
                // Keep a permanently unavailable account from blocking activity for other users.
                state.pending.rotate_left(1);
                (state, _) = self
                    .wake
                    .wait_timeout_while(state, delay, |s| !s.stopped)
                    .unwrap();
                delay = (delay * 2).min(RETRY_MAX);
            }
        }
    }
}

impl Drop for ActivityOutbox {
    fn drop(&mut self) {
        self.queue.state.lock().unwrap().stopped = true;
        self.queue.wake.notify_one();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{os::unix::fs::PermissionsExt, sync::mpsc};

    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let path = std::env::temp_dir().join(nonce().unwrap());
            DirBuilder::new().mode(0o700).create(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    #[test]
    fn replays_unacknowledged_activity_with_the_original_identity_and_time() {
        let tmp = Temp::new();
        let (first_tx, first_rx) = mpsc::channel();
        let outbox = ActivityOutbox::open(&tmp.0, move |u, a, id, t| {
            first_tx
                .send((u.to_owned(), a.to_owned(), id.to_owned(), t))
                .unwrap();
            false
        })
        .unwrap();
        assert!(ActivityOutbox::open(&tmp.0, |_, _, _, _| true).is_err());
        outbox.record("alice", "session.logout").unwrap();
        let first = first_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        drop(outbox);
        assert_eq!((&first.0[..], &first.1[..]), ("alice", "session.logout"));
        assert!(valid_id(&first.2));
        assert!(first.3 > 0);
        let spool = tmp.0.join("activity-outbox");
        assert_eq!(
            spool.metadata().unwrap().permissions().mode() & 0o777,
            0o700
        );
        let item = spool.join(&first.2);
        assert_eq!(item.metadata().unwrap().permissions().mode() & 0o777, 0o600);
        let (replay_tx, replay_rx) = mpsc::channel();
        let outbox = ActivityOutbox::open(&tmp.0, move |u, a, id, t| {
            replay_tx
                .send((u.to_owned(), a.to_owned(), id.to_owned(), t))
                .unwrap();
            true
        })
        .unwrap();
        assert_eq!(
            first,
            replay_rx.recv_timeout(Duration::from_secs(3)).unwrap()
        );
        drop(outbox);
        assert_eq!(fs::read_dir(spool).unwrap().count(), 0);
    }

    #[test]
    fn a_blocked_bridge_does_not_hold_the_enqueue_lock() {
        let tmp = Temp::new();
        let (seen_tx, seen_rx) = mpsc::channel();
        let (continue_tx, continue_rx) = mpsc::channel();
        let outbox = ActivityOutbox::open(&tmp.0, move |_, a, _, _| {
            seen_tx.send(a.to_owned()).unwrap();
            if a == "login" {
                assert!(continue_rx.recv_timeout(Duration::from_secs(3)).is_ok());
            }
            true
        })
        .unwrap();
        outbox.record("alice", "login").unwrap();
        assert_eq!(
            seen_rx.recv_timeout(Duration::from_secs(3)).unwrap(),
            "login"
        );
        outbox.record("alice", "logout").unwrap();
        continue_tx.send(()).unwrap();
        assert_eq!(
            seen_rx.recv_timeout(Duration::from_secs(3)).unwrap(),
            "logout"
        );
    }

    #[test]
    fn bounds_pending_activity_and_rejects_malformed_input_and_linked_storage() {
        let tmp = Temp::new();
        let outbox = ActivityOutbox::open(&tmp.0, |_, _, _, _| false).unwrap();
        assert!(outbox.record("alice\n", "login").is_err());
        assert!(outbox.record("alice", "logout\0").is_err());
        let event = Event {
            id: nonce().unwrap(),
            username: "alice".into(),
            action: "login".into(),
            occurred_at: 1,
        };
        outbox
            .queue
            .state
            .lock()
            .unwrap()
            .pending
            .resize(MAX_RECORDS, event);
        assert_eq!(
            outbox.record("alice", "logout").unwrap_err().kind(),
            io::ErrorKind::StorageFull
        );
        drop(outbox);
        let spool = tmp.0.join("activity-outbox");
        let file = tmp.0.join("untouched");
        fs::write(&file, b"unrelated").unwrap();
        std::os::unix::fs::symlink(&file, spool.join(nonce().unwrap())).unwrap();
        assert!(ActivityOutbox::open(&tmp.0, |_, _, _, _| true).is_err());
        assert_eq!(fs::read(file).unwrap(), b"unrelated");
    }
}
