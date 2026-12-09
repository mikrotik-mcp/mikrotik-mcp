//! Propagate half-close in each direction and count only successful writes.
use std::io::{self, Read, Write};
use std::net::{Shutdown, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;

const RELAY_BUF_SIZE: usize = 32 * 1024;

#[derive(Default)]
pub struct Counters {
    pub upload: AtomicU64,
    pub download: AtomicU64,
}

fn pump(
    mut source: &TcpStream,
    mut dest: &TcpStream,
    user: &AtomicU64,
    session: &AtomicU64,
) -> io::Result<()> {
    let mut buf = [0u8; RELAY_BUF_SIZE];
    let result = loop {
        match source.read(&mut buf) {
            Ok(0) => break Ok(()),
            Ok(read_n) => {
                let mut written = 0;
                while written < read_n {
                    match dest.write(&buf[written..read_n]) {
                        Ok(0) => {
                            break;
                        }
                        Ok(n) => {
                            written += n;
                            user.fetch_add(n as u64, Ordering::Relaxed);
                            session.fetch_add(n as u64, Ordering::Relaxed);
                        }
                        Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                        Err(e) => {
                            let _ = source.shutdown(Shutdown::Both);
                            let _ = dest.shutdown(Shutdown::Both);
                            return Err(e);
                        }
                    }
                }
                if written < read_n {
                    let _ = source.shutdown(Shutdown::Both);
                    let _ = dest.shutdown(Shutdown::Both);
                    return Err(io::Error::new(
                        io::ErrorKind::WriteZero,
                        "failed to write whole buffer",
                    ));
                }
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => break Err(e),
        }
    };
    match result {
        Ok(()) => dest.shutdown(Shutdown::Write),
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
    let _ = client.set_nodelay(true);
    let _ = backend.set_nodelay(true);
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
