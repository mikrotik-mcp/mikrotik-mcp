//! Exercise the same negotiation and policy gate used by the local HAProxy listener.
use sha2::{Digest, Sha256};
use socks5_access::{audit::nonce, gate::Gate, protocol};
use std::fs;
use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::os::unix::fs::symlink;
use std::path::PathBuf;
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::Duration;

fn digest(user: &[u8]) -> String {
    Sha256::digest(user)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

struct Policy(PathBuf);
impl Policy {
    fn new() -> Self {
        let path = std::env::temp_dir().join(nonce().unwrap());
        fs::create_dir(&path).unwrap();
        fs::write(path.join("policy-v1"), []).unwrap();
        Self(path)
    }
    fn marker(&self, user: &[u8]) -> PathBuf {
        self.0.join(format!("deny-{}", digest(user)))
    }
}
impl Drop for Policy {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct Wire<'a> {
    input: &'a [u8],
    output: Vec<u8>,
}
impl<'a> Wire<'a> {
    fn new(input: &'a [u8]) -> Self {
        Self {
            input,
            output: Vec::new(),
        }
    }
}
impl Read for Wire<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.input.read(buf)
    }
}
impl Write for Wire<'_> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.output.write(buf)
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn credentials(username: &[u8], password: &[u8]) -> Vec<u8> {
    let mut packet = vec![1, username.len() as u8];
    packet.extend_from_slice(username);
    packet.push(password.len() as u8);
    packet.extend_from_slice(password);
    packet
}

#[test]
fn selects_only_username_password_and_explicitly_rejects_unusable_method_lists() {
    for (packet, expected, accepted) in [
        (&[5, 1, 0][..], &[5, 255][..], false),
        (&[5, 0][..], &[5, 255][..], false),
        (&[5, 2, 2][..], &[5, 255][..], false),
        (&[5, 2, 0, 2][..], &[5, 2][..], true),
        (&[5, 1, 2][..], &[5, 2][..], true),
        (&[4, 1, 2][..], &[][..], false),
    ] {
        let mut wire = Wire::new(packet);
        assert_eq!(protocol::negotiate(&mut wire).is_ok(), accepted);
        assert_eq!(wire.output, expected, "method reply for {packet:?}");
    }
}

#[test]
fn radius_sees_the_exact_authorized_identity_and_credentials() {
    let dir = Policy::new();
    let exact = "Café".as_bytes();
    fs::write(dir.marker(exact), []).unwrap();
    for username in [
        exact,
        &[][..],
        &[0xfe],
        b"alice\0bob",
        b"alice\r",
        &[b'a'; 254],
    ] {
        let auth = credentials(username, b"example");
        let mut backend = Wire::new(&[5, 2, 1, 0]);
        assert!(protocol::authenticate(&mut &auth[..], &mut backend, &dir.0).is_err());
        assert!(backend.output.is_empty());
    }
    for password in [&[][..], &b"test\0tail"[..]] {
        let mut backend = Wire::new(&[5, 2, 1, 0]);
        assert!(protocol::authenticate(
            &mut &credentials(b"alice", password)[..],
            &mut backend,
            &dir.0
        )
        .is_err());
        assert!(backend.output.is_empty());
    }
    for username in ["café".as_bytes(), "Cafe\u{301}".as_bytes(), &[b'a'; 253]] {
        let auth = credentials(username, b"example");
        let mut backend = Wire::new(&[5, 2, 1, 0]);
        let principal = protocol::authenticate(&mut &auth[..], &mut backend, &dir.0).unwrap();
        assert_eq!(principal.username.as_bytes(), username);
        assert_eq!(principal.digest, digest(username));
        assert_eq!(backend.output, [&[5, 1, 2][..], &auth].concat());
    }
    let mut no_auth_backend = Wire::new(&[5, 0]);
    assert!(protocol::authenticate(
        &mut &credentials(b"alice", b"example")[..],
        &mut no_auth_backend,
        &dir.0
    )
    .is_err());
    assert_eq!(no_auth_backend.output, [5, 1, 2]);
}

struct Tunnel {
    client: TcpStream,
    upstream: TcpStream,
    handler: JoinHandle<io::Result<()>>,
}

fn open_tunnel(gate: &Arc<Gate>, backend: &TcpListener, name: &str) -> Tunnel {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
    let socket = listener.accept().unwrap().0;
    let gate = Arc::clone(gate);
    let handler = thread::spawn(move || gate.handle(socket));
    let deadline = Some(Duration::from_secs(3));
    client.set_read_timeout(deadline).unwrap();
    // Model HAProxy's PROXYv2 header for a TCP/IPv4 client.
    client
        .write_all(
            b"\r\n\r\n\0\r\nQUIT\n\x21\x11\x00\x0c\xc0\x00\x02\x01\x7f\x00\x00\x01\x10\x00\x04\x38",
        )
        .unwrap();
    client.write_all(&[5, 1, 2]).unwrap();
    expect_frame(&mut client, &[5, 2]);
    let auth = credentials(name.as_bytes(), b"example");
    client.write_all(&auth).unwrap();
    let mut upstream = backend.accept().unwrap().0;
    upstream.set_read_timeout(deadline).unwrap();
    expect_frame(&mut upstream, &[5, 1, 2]);
    upstream.write_all(&[5, 2]).unwrap();
    expect_frame(&mut upstream, &auth);
    upstream.write_all(&[1, 0]).unwrap();
    expect_frame(&mut client, &[1, 0]);
    let connect = [5, 1, 0, 1, 192, 0, 2, 2, 0, 80];
    let connected = [5, 0, 0, 1, 127, 0, 0, 1, 4, 56];
    client.write_all(&connect).unwrap();
    expect_frame(&mut upstream, &connect);
    upstream.write_all(&connected).unwrap();
    expect_frame(&mut client, &connected);
    Tunnel {
        client,
        upstream,
        handler,
    }
}

fn expect_frame(stream: &mut TcpStream, expected: &[u8]) {
    let mut buffer = vec![0; expected.len()];
    stream.read_exact(&mut buffer).unwrap();
    assert_eq!(buffer, expected);
}

fn expect_closed(mut tunnel: Tunnel) {
    for stream in [&mut tunnel.client, &mut tunnel.upstream] {
        assert_eq!(stream.read(&mut [0]).unwrap(), 0);
    }
    // Shutting down both halves can interrupt the relay's final half-close.
    if let Err(error) = tunnel.handler.join().unwrap() {
        assert!(matches!(
            error.kind(),
            io::ErrorKind::NotConnected
                | io::ErrorKind::BrokenPipe
                | io::ErrorKind::ConnectionReset
        ));
    }
}

#[test]
fn policy_recheck_closes_both_ends_of_only_the_revoked_accounts_tunnels() {
    let dir = Policy::new();
    let backend = TcpListener::bind("127.0.0.1:0").unwrap();
    let SocketAddr::V4(address) = backend.local_addr().unwrap() else {
        unreachable!()
    };
    let gate = Arc::new(Gate::new(dir.0.clone(), address, None, None));
    let first = open_tunnel(&gate, &backend, "alice");
    let mut control = open_tunnel(&gate, &backend, "bob");
    let second = open_tunnel(&gate, &backend, "alice");

    // Any marker, including a dangling symlink, denies just its exact identity.
    symlink("missing", dir.marker(b"alice")).unwrap();
    gate.recheck();
    expect_closed(first);
    expect_closed(second);
    control.client.write_all(b"upload").unwrap();
    expect_frame(&mut control.upstream, b"upload");
    control.upstream.write_all(b"download").unwrap();
    expect_frame(&mut control.client, b"download");

    // Without an initialized policy all accounts fail closed.
    fs::remove_file(dir.0.join("policy-v1")).unwrap();
    gate.recheck();
    expect_closed(control);
}
