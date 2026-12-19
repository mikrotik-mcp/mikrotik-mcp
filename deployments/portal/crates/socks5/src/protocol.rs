//! SOCKS5 negotiation between a client and the local RADIUS-backed Dante service.
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Read, Write};
use std::path::Path;
use zeroize::Zeroizing;

fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "invalid SOCKS5 frame")
}
fn field(r: &mut impl Read) -> io::Result<Vec<u8>> {
    let mut n = [0];
    r.read_exact(&mut n)?;
    if n[0] == 0 {
        return Err(invalid());
    }
    let mut data = vec![0; n[0] as usize];
    r.read_exact(&mut data)?;
    Ok(data)
}
pub fn negotiate(s: &mut (impl Read + Write)) -> io::Result<()> {
    let mut version = [0];
    s.read_exact(&mut version)?;
    if version != [5] {
        return Err(invalid());
    }
    if !field(s).is_ok_and(|methods| methods.contains(&2)) {
        s.write_all(&[5, 255])?;
        return Err(invalid());
    }
    s.write_all(&[5, 2])
}
pub fn allowed(directory: &Path, key: &str) -> bool {
    fs::symlink_metadata(directory.join("policy-v1")).is_ok_and(|m| m.is_file())
        && matches!(fs::symlink_metadata(directory.join(format!("deny-{key}"))),Err(e) if e.kind()==io::ErrorKind::NotFound)
}
pub struct Principal {
    pub username: String,
    pub digest: String,
}
pub fn authenticate(
    client: &mut impl Read,
    backend: &mut (impl Read + Write),
    directory: &Path,
) -> io::Result<Principal> {
    let mut ver = [0];
    client.read_exact(&mut ver)?;
    if ver != [1] {
        return Err(invalid());
    }
    let username = String::from_utf8(field(client)?).map_err(|_| invalid())?;
    let password = Zeroizing::new(field(client)?);
    if username.len() > 253 || username.chars().any(char::is_control) || password.contains(&0) {
        return Err(invalid());
    }
    let digest: String = Sha256::digest(username.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let denied = || io::Error::new(io::ErrorKind::PermissionDenied, "access denied");
    if !allowed(directory, &digest) {
        return Err(denied());
    }
    backend.write_all(&[5, 1, 2])?;
    let mut reply = [0; 2];
    backend.read_exact(&mut reply)?;
    if reply != [5, 2] {
        return Err(denied());
    }
    let mut auth = Zeroizing::new(Vec::with_capacity(username.len() + password.len() + 3));
    auth.extend([1, username.len() as u8]);
    auth.extend_from_slice(username.as_bytes());
    auth.push(password.len() as u8);
    auth.extend_from_slice(&password);
    backend.write_all(&auth)?;
    drop(auth);
    drop(password);
    backend.read_exact(&mut reply)?;
    if reply != [1, 0] || !allowed(directory, &digest) {
        return Err(denied());
    }
    Ok(Principal { username, digest })
}
pub fn address_frame(r: &mut impl Read) -> io::Result<Vec<u8>> {
    let mut frame = vec![0; 4];
    r.read_exact(&mut frame)?;
    if frame[0] != 5 || frame[2] != 0 {
        return Err(invalid());
    }
    let len = match frame[3] {
        1 => 4,
        4 => 16,
        3 => {
            let mut n = [0];
            r.read_exact(&mut n)?;
            if n[0] == 0 {
                return Err(invalid());
            };
            frame.push(n[0]);
            usize::from(n[0])
        }
        _ => return Err(invalid()),
    };
    let start = frame.len();
    frame.resize(start + len + 2, 0);
    r.read_exact(&mut frame[start..])?;
    Ok(frame)
}

#[test]
fn connect_frames_preserve_pipelined_data() {
    for (kind, len) in [(1, 4), (4, 16), (3, 255)] {
        let mut bytes = vec![5, 1, 0, kind];
        if kind == 3 {
            bytes.push(len as u8);
        }
        bytes.resize(bytes.len() + len + 2, 1);
        let length = bytes.len();
        bytes.push(42);
        let mut r = &bytes[..];
        assert_eq!(address_frame(&mut r).unwrap(), bytes[..length]);
        assert_eq!(r, &[42]);
    }
}
