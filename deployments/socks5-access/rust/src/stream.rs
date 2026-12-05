//! Propagate half-close in each direction and count only successful writes.
use std::io::{self, Write};
use std::net::{Shutdown, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;

#[derive(Default)]
pub struct Counters {
    pub upload: AtomicU64,
    pub download: AtomicU64,
}

struct Meter<'a> {
    socket: &'a TcpStream,
    user: &'a AtomicU64,
    session: &'a AtomicU64,
}
impl Write for Meter<'_> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let n = self.socket.write(buf)?;
        self.user.fetch_add(n as u64, Ordering::Relaxed);
        self.session.fetch_add(n as u64, Ordering::Relaxed);
        Ok(n)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.socket.flush()
    }
}

fn pump(
    mut source: &TcpStream,
    dest: &TcpStream,
    user: &AtomicU64,
    session: &AtomicU64,
) -> io::Result<()> {
    let result = io::copy(
        &mut source,
        &mut Meter {
            socket: dest,
            user,
            session,
        },
    );
    match result {
        Ok(_) => dest.shutdown(Shutdown::Write),
        Err(e) => {
            let _ = source.shutdown(Shutdown::Both);
            let _ = dest.shutdown(Shutdown::Both);
            Err(e)
        }
    }
}

pub fn relay(
    client: &TcpStream,
    backend: &TcpStream,
    user: &Counters,
    session: &Counters,
) -> io::Result<()> {
    thread::scope(|s| {
        let upload = s.spawn(|| pump(client, backend, &user.upload, &session.upload));
        let download = pump(backend, client, &user.download, &session.download);
        upload
            .join()
            .map_err(|_| io::Error::other("upload thread panicked"))??;
        download
    })
}

#[test]
fn final_response_survives_upload_eof() {
    use std::{io::Read, net::TcpListener};
    fn pair() -> (TcpStream, TcpStream) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let a = TcpStream::connect(l.local_addr().unwrap()).unwrap();
        (a, l.accept().unwrap().0)
    }
    let (mut caller, client) = pair();
    let (backend, mut destination) = pair();
    let user = Counters::default();
    let session = Counters::default();
    thread::scope(|scope| {
        let task = scope.spawn(|| relay(&client, &backend, &user, &session));
        caller.write_all(b"upload").unwrap();
        caller.shutdown(Shutdown::Write).unwrap();
        let mut bytes = Vec::new();
        destination.read_to_end(&mut bytes).unwrap();
        assert_eq!(bytes, b"upload");
        destination.write_all(b"received").unwrap();
        destination.shutdown(Shutdown::Write).unwrap();
        bytes.clear();
        caller.read_to_end(&mut bytes).unwrap();
        assert_eq!(bytes, b"received");
        task.join().unwrap().unwrap();
    });
    for c in [&user, &session] {
        assert_eq!(c.upload.load(Ordering::Relaxed), 6);
        assert_eq!(c.download.load(Ordering::Relaxed), 8);
    }
}
