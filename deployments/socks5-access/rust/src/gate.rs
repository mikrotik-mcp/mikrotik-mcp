//! Register both sockets before acknowledging an authenticated principal so revocation
//! also closes authenticated clients that are waiting to issue CONNECT.
use crate::{
    audit::{nonce, Audit},
    ingress::forwarded_peer,
    protocol::{self, Principal},
    stream::{self, Counters},
    usage::Accounting,
};
use std::{
    collections::HashMap,
    io::{self, Write},
    net::{Shutdown, SocketAddrV4, TcpStream},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};

struct Session {
    digest: String,
    client: TcpStream,
    backend: TcpStream,
}
impl Session {
    fn close(&self) {
        let _ = self.client.shutdown(Shutdown::Both);
        let _ = self.backend.shutdown(Shutdown::Both);
    }
}
pub struct Gate {
    directory: PathBuf,
    backend: SocketAddrV4,
    active: Mutex<HashMap<String, Session>>,
    usage: Option<Mutex<Accounting>>,
    audit: Option<Mutex<Audit>>,
}
impl Gate {
    pub fn new(
        directory: PathBuf,
        backend: SocketAddrV4,
        usage: Option<Accounting>,
        audit: Option<Audit>,
    ) -> Self {
        Self {
            directory,
            backend,
            usage: usage.map(Mutex::new),
            audit: audit.map(Mutex::new),
            active: Mutex::default(),
        }
    }
    pub fn recheck(&self) {
        for session in self.active.lock().unwrap().values() {
            if !protocol::allowed(&self.directory, &session.digest) {
                session.close();
            }
        }
    }
    pub fn disconnect(&self, digest: &str) {
        for session in self
            .active
            .lock()
            .unwrap()
            .values()
            .filter(|s| s.digest == digest)
        {
            session.close();
        }
    }
    pub fn flush(&self) -> io::Result<()> {
        let audit = self
            .audit
            .as_ref()
            .map(|a| a.lock().unwrap().flush())
            .transpose();
        let usage = self
            .usage
            .as_ref()
            .map(|a| a.lock().unwrap().flush())
            .transpose();
        audit.and(usage).map(|_| ())
    }
    pub fn handle(&self, mut client: TcpStream) -> io::Result<()> {
        let timeout = Some(Duration::from_secs(15));
        client.set_read_timeout(timeout)?;
        client.set_write_timeout(timeout)?;
        let ip = forwarded_peer(&client)?;
        protocol::negotiate(&mut client)?;
        let mut backend =
            match TcpStream::connect_timeout(&self.backend.into(), Duration::from_secs(3)) {
                Ok(b) => b,
                Err(e) => {
                    client.write_all(&[1, 1])?;
                    return Err(e);
                }
            };
        backend.set_read_timeout(timeout)?;
        backend.set_write_timeout(timeout)?;
        let principal = match protocol::authenticate(&mut client, &mut backend, &self.directory) {
            Ok(p) => p,
            Err(e) => {
                client.write_all(&[1, 1])?;
                return Err(e);
            }
        };
        let id = nonce()?;
        let session = Session {
            digest: principal.digest.clone(),
            client: client.try_clone()?,
            backend: backend.try_clone()?,
        };
        self.active.lock().unwrap().insert(id.clone(), session);
        let result = self.forward(client, backend, principal, ip);
        self.active.lock().unwrap().remove(&id);
        result
    }
    fn forward(
        &self,
        mut client: TcpStream,
        mut backend: TcpStream,
        principal: Principal,
        ip: std::net::IpAddr,
    ) -> io::Result<()> {
        if !protocol::allowed(&self.directory, &principal.digest) {
            return client.write_all(&[1, 1]);
        }
        client.write_all(&[1, 0])?;
        for socket in [&client, &backend] {
            socket.set_read_timeout(None)?;
            socket.set_write_timeout(None)?;
        }
        let request = match protocol::address_frame(&mut client) {
            Ok(r) => r,
            Err(e) => {
                client.write_all(&[5, 1, 0, 1, 0, 0, 0, 0, 0, 0])?;
                return Err(e);
            }
        };
        backend.write_all(&request)?;
        let reply = protocol::address_frame(&mut backend)?;
        client.write_all(&reply)?;
        if reply[1] != 0 {
            return Ok(());
        }
        if request[1] != 1 {
            return stream::relay(
                &client,
                &backend,
                &Counters::default(),
                &Counters::default(),
            );
        }
        let audited = self
            .audit
            .as_ref()
            .map(|a| a.lock().unwrap().start(&principal.username, ip))
            .transpose()?;
        let user = self
            .usage
            .as_ref()
            .map(|a| a.lock().unwrap().start(&principal.username))
            .unwrap_or_default();
        let counters = audited
            .as_ref()
            .map(|(_, c)| Arc::clone(c))
            .unwrap_or_default();
        let transfer = stream::relay(&client, &backend, &user, &counters);
        if let Some(usage) = &self.usage {
            usage.lock().unwrap().finish(&principal.username);
        }
        if let (Some(audit), Some((id, _))) = (&self.audit, audited) {
            audit.lock().unwrap().finish(&id)?;
        }
        transfer
    }
}
