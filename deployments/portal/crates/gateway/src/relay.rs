//! WhatsApp chat and media listeners share access leases and account counters.
use crate::{
    audit::{nonce, now, publish, Audit},
    leases::{Attribution, Leases},
    stream::{self, Counters},
};
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashMap},
    io::{self, Write},
    net::{IpAddr, Shutdown, SocketAddrV4, TcpStream},
    path::Path,
    sync::{atomic::Ordering, Arc, Mutex},
    time::{Duration, SystemTime},
};

// HAProxy can reject an incomplete PROXY v1 line on its first read.
// Format first so the loopback socket never sees separate formatting fragments.
fn send_proxy_header(
    upstream: &mut impl Write,
    src: std::net::SocketAddr,
    dst: std::net::SocketAddr,
) -> io::Result<()> {
    let line = format!(
        "PROXY TCP4 {} {} {} {}\r\n",
        src.ip().to_canonical(),
        dst.ip().to_canonical(),
        src.port(),
        dst.port()
    );
    upstream.write_all(line.as_bytes())
}

#[derive(Default)]
struct Account {
    bytes: Arc<Counters>,
    connections: u64,
    active: u64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Totals {
    upload_bytes: u64,
    download_bytes: u64,
    connections: u64,
    active_connections: u64,
}
impl Account {
    fn totals(&self) -> Totals {
        Totals {
            upload_bytes: self.bytes.upload.load(Ordering::Relaxed),
            download_bytes: self.bytes.download.load(Ordering::Relaxed),
            connections: self.connections,
            active_connections: self.active,
        }
    }
}
#[derive(Serialize)]
struct User<'a> {
    username: &'a str,
    #[serde(flatten)]
    totals: Totals,
}
struct Active {
    peer: IpAddr,
    who: Attribution,
    client: TcpStream,
    upstream: Option<TcpStream>,
}
#[derive(Default)]
struct State {
    closing: bool,
    accounts: BTreeMap<String, Account>,
    shared: Account,
    active: HashMap<String, Active>,
}
impl State {
    fn account(&mut self, who: &Attribution) -> &mut Account {
        match who {
            Attribution::Shared => &mut self.shared,
            Attribution::Account(name) => self.accounts.entry(name.clone()).or_default(),
        }
    }
    fn finish(&mut self, id: &str) {
        if let Some(row) = self.active.remove(id) {
            self.account(&row.who).active -= 1;
        }
    }
}
pub struct Relay {
    pub leases: Arc<Mutex<Leases>>,
    audit: Option<Mutex<Audit>>,
    state: Mutex<State>,
}
impl Relay {
    pub fn new(leases: Arc<Mutex<Leases>>, audit: Option<Audit>) -> Self {
        Self {
            leases,
            audit: audit.map(Mutex::new),
            state: Mutex::default(),
        }
    }
    pub fn shutdown(&self) {
        let mut state = self.state.lock().unwrap();
        state.closing = true;
        for row in state.active.values() {
            let _ = row.client.shutdown(Shutdown::Both);
            if let Some(upstream) = &row.upstream {
                let _ = upstream.shutdown(Shutdown::Both);
            }
        }
    }
    pub fn active_count(&self) -> usize {
        self.state.lock().unwrap().active.len()
    }
    pub fn sweep(&self, at: SystemTime) {
        let mut leases = self.leases.lock().unwrap();
        leases.sweep(at);
        let mut state = self.state.lock().unwrap();
        let revoked: Vec<_> = state
            .active
            .iter()
            .filter(|(_, r)| !leases.retains(r.peer, &r.who))
            .map(|(id, _)| id.clone())
            .collect();
        for id in revoked {
            if let Some(row) = state.active.get(&id) {
                let _ = row.client.shutdown(Shutdown::Both);
                if let Some(upstream) = &row.upstream {
                    let _ = upstream.shutdown(Shutdown::Both);
                }
            }
            state.finish(&id);
        }
    }
    pub fn serve_client(&self, client: TcpStream, backend: SocketAddrV4) -> io::Result<()> {
        let src = client.peer_addr()?;
        let dst = client.local_addr()?;
        let ip = src.ip().to_canonical();
        if !ip.is_ipv4() || !dst.ip().to_canonical().is_ipv4() {
            return Err(io::Error::other("expected IPv4 chat or media listener"));
        }
        let id = nonce()?;
        let (who, bytes) = {
            let mut leases = self.leases.lock().unwrap();
            let who = leases.attribution(ip, SystemTime::now()).ok_or_else(|| {
                io::Error::new(io::ErrorKind::PermissionDenied, "network lease required")
            })?;
            let mut state = self.state.lock().unwrap();
            if state.closing || state.active.len() >= 512 {
                return Err(io::Error::other("stream limit"));
            }
            let row = Active {
                peer: ip,
                who: who.clone(),
                client: client.try_clone()?,
                upstream: None,
            };
            let account = state.account(&who);
            account.active += 1;
            account.connections += 1;
            let bytes = account.bytes.clone();
            state.active.insert(id.clone(), row);
            (who, bytes)
        };
        let result = (|| {
            let mut upstream = TcpStream::connect_timeout(&backend.into(), Duration::from_secs(3))?;
            {
                let mut state = self.state.lock().unwrap();
                let row = state
                    .active
                    .get_mut(&id)
                    .ok_or_else(|| io::Error::other("network access revoked"))?;
                row.upstream = Some(upstream.try_clone()?);
            }
            upstream.set_write_timeout(Some(Duration::from_secs(3)))?;
            send_proxy_header(&mut upstream, src, dst)?;
            upstream.set_write_timeout(None)?;
            let name = match &who {
                Attribution::Shared => "",
                Attribution::Account(name) => name,
            };
            let audited = self
                .audit
                .as_ref()
                .map(|a| a.lock().unwrap().start(name, ip))
                .transpose()?;
            let session = audited.as_ref().map(|(_, c)| c.clone()).unwrap_or_default();
            let result = stream::relay(&client, &upstream, &bytes, &session);
            if let (Some(a), Some((id, _))) = (&self.audit, audited) {
                a.lock().unwrap().finish(&id)?;
            }
            result
        })();
        self.state.lock().unwrap().finish(&id);
        result
    }
    pub fn flush(&self, dir: &Path, epoch: &str) -> io::Result<()> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Snapshot<'a> {
            version: u8,
            epoch: &'a str,
            sampled_at: u64,
            users: Vec<User<'a>>,
            shared: Totals,
        }
        let data = {
            let state = self.state.lock().unwrap();
            let users = state
                .accounts
                .iter()
                .map(|(name, a)| User {
                    username: name,
                    totals: a.totals(),
                })
                .collect();
            serde_json::to_vec(&Snapshot {
                version: 1,
                epoch,
                sampled_at: now(),
                users,
                shared: state.shared.totals(),
            })?
        };
        let accounts = publish(dir, "accounts.json", &data);
        if let Some(a) = &self.audit {
            a.lock().unwrap().flush()?
        }
        accounts
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn haproxy_receives_complete_preface_on_first_write() {
        struct FirstRead;
        impl Write for FirstRead {
            fn write(&mut self, data: &[u8]) -> io::Result<usize> {
                assert_eq!(data, b"PROXY TCP4 192.0.2.1 192.0.2.2 49000 5222\r\n");
                Ok(data.len())
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }
        send_proxy_header(
            &mut FirstRead,
            "192.0.2.1:49000".parse().unwrap(),
            "192.0.2.2:5222".parse().unwrap(),
        )
        .unwrap();
    }

    use crate::sessions::{digest, policy_stamp};
    use std::{
        fs,
        io::{BufRead, BufReader, Read},
        net::{SocketAddr, TcpListener},
        sync::mpsc,
        thread,
    };
    #[test]
    fn shared_stream_excludes_proxy_header_and_keeps_final_reply() {
        let dir = std::env::temp_dir().join(nonce().unwrap());
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("policy-v1"), "").unwrap();
        let mut leases = Leases::new(&dir);
        for username in ["alice", "ben"] {
            let key = digest(username);
            fs::write(dir.join(format!("allow-{key}")), "").unwrap();
            assert!(leases.transfer(
                "127.0.0.1".parse().unwrap(),
                username,
                username,
                &policy_stamp(&dir, &key).unwrap(),
                SystemTime::now() + Duration::from_secs(30),
                None
            ));
        }
        let generation = nonce().unwrap();
        let relay = Relay::new(
            Arc::new(Mutex::new(leases)),
            Some(Audit::open(&dir, generation.clone()).unwrap()),
        );
        let origin = TcpListener::bind("127.0.0.1:0").unwrap();
        let SocketAddr::V4(backend) = origin.local_addr().unwrap() else {
            panic!()
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let (observed, rx) = mpsc::channel();
        thread::scope(|s| {
            s.spawn(|| {
                let (mut socket, _) = origin.accept().unwrap();
                let mut reader = BufReader::new(&socket);
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                assert!(line.starts_with("PROXY TCP4 127.0.0.1 127.0.0.1 "));
                let mut payload = Vec::new();
                reader.read_to_end(&mut payload).unwrap();
                observed.send(payload).unwrap();
                socket.write_all(b"delivered").unwrap();
            });
            s.spawn(|| {
                relay
                    .serve_client(listener.accept().unwrap().0, backend)
                    .unwrap()
            });
            client.write_all(b"media").unwrap();
            client.shutdown(Shutdown::Write).unwrap();
            let mut reply = Vec::new();
            client.read_to_end(&mut reply).unwrap();
            assert_eq!(reply, b"delivered");
            assert_eq!(rx.recv().unwrap(), b"media");
        });
        relay.flush(&dir, &generation).unwrap();
        let read = |name: &str| {
            serde_json::from_slice::<serde_json::Value>(&fs::read(dir.join(name)).unwrap()).unwrap()
        };
        let accounts = read("accounts.json");
        assert_eq!(accounts["shared"]["uploadBytes"], 5);
        assert_eq!(accounts["shared"]["downloadBytes"], 9);
        assert_eq!(accounts["shared"]["activeConnections"], 0);
        assert_eq!(accounts["users"].as_array().unwrap().len(), 0);
        let audit = read("sessions-v1.json");
        let row = &audit["sessions"][0];
        assert!(row["username"].is_null());
        assert_eq!(row["sourceIp"], "127.0.0.1");
        assert_eq!(row["state"], "closed");
        assert_eq!(row["downloadBytes"], 9);
        fs::remove_dir_all(dir).unwrap();
    }
}
