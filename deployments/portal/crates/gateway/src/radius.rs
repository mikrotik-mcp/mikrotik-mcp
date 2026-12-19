//! PAP requests on the trusted RADIUS network require authenticated replies.
use hmac::{Hmac, KeyInit, Mac};
use md5::{Digest, Md5};
use std::io;
use std::net::{SocketAddrV4, UdpSocket};
use std::time::Duration;
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;
type HmacMd5 = Hmac<Md5>;
fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "invalid RADIUS message")
}
fn attribute(p: &mut Vec<u8>, kind: u8, value: &[u8]) -> io::Result<()> {
    if value.len() > 253 {
        return Err(invalid());
    }
    p.extend([kind, (value.len() + 2) as u8]);
    p.extend_from_slice(value);
    Ok(())
}
fn mac(secret: &[u8], p: &[u8]) -> [u8; 16] {
    let mut m = HmacMd5::new_from_slice(secret).expect("HMAC accepts arbitrary key lengths");
    m.update(p);
    m.finalize().into_bytes().into()
}
fn request(secret: &[u8], username: &str, password: &[u8], nonce: [u8; 17]) -> io::Result<Vec<u8>> {
    if username.is_empty() || password.is_empty() || password.len() > 128 {
        return Err(invalid());
    }
    let mut p = vec![1, nonce[0], 0, 0];
    p.extend_from_slice(&nonce[1..]);
    attribute(&mut p, 1, username.as_bytes())?;
    let mut hidden = Zeroizing::new(password.to_vec());
    hidden.resize(password.len().next_multiple_of(16), 0);
    let mut previous: [u8; 16] = nonce[1..].try_into().unwrap();
    for block in hidden.chunks_exact_mut(16) {
        let pad = Md5::new()
            .chain_update(secret)
            .chain_update(previous)
            .finalize();
        for (byte, mask) in block.iter_mut().zip(pad) {
            *byte ^= mask;
        }
        previous.copy_from_slice(block);
    }
    attribute(&mut p, 2, &hidden)?;
    attribute(&mut p, 32, b"whatsapp-portal")?;
    attribute(&mut p, 80, &[0; 16])?;
    let len = p.len();
    p[2..4].copy_from_slice(&(len as u16).to_be_bytes());
    let signature = mac(secret, &p);
    p[len - 16..].copy_from_slice(&signature);
    Ok(p)
}
fn verify(
    secret: &[u8],
    request: &[u8],
    reply: &[u8],
    username: &str,
    default_ttl: Duration,
    maximum: Duration,
) -> io::Result<Duration> {
    if reply.len() < 20 || reply[0] != 2 || reply[1] != request[1] {
        return Err(invalid());
    }
    let len = u16::from_be_bytes([reply[2], reply[3]]) as usize;
    if !(20..=4096).contains(&len) || len > reply.len() {
        return Err(invalid());
    }
    let mut bytes = reply[..len].to_vec();
    bytes[4..20].copy_from_slice(&request[4..20]);
    let signature = Md5::new()
        .chain_update(&bytes)
        .chain_update(secret)
        .finalize();
    if !bool::from(signature[..].ct_eq(&reply[4..20])) {
        return Err(invalid());
    }
    let mut i = 20;
    let mut pos = None;
    let mut timeout = None;
    let mut has_user = false;
    while i < len {
        if len - i < 2 {
            return Err(invalid());
        }
        let n = usize::from(bytes[i + 1]);
        if n < 2 || n > len - i {
            return Err(invalid());
        }
        match bytes[i] {
            1 if !has_user && &bytes[i + 2..i + n] == username.as_bytes() => has_user = true,
            80 if n == 18 && pos.is_none() => pos = Some(i + 2),
            27 if n == 6 && timeout.is_none() => {
                timeout = Some(Duration::from_secs(
                    u32::from_be_bytes(bytes[i + 2..i + 6].try_into().unwrap()).into(),
                ))
            }
            1 | 80 | 27 => return Err(invalid()),
            _ => (),
        }
        i += n;
    }
    let at = pos.ok_or_else(invalid)?;
    bytes[at..at + 16].fill(0);
    if !bool::from(mac(secret, &bytes)[..].ct_eq(&reply[at..at + 16])) {
        return Err(invalid());
    }
    let ttl = timeout.map_or(default_ttl, |v| v.min(maximum));
    if ttl.is_zero() {
        return Err(invalid());
    }
    Ok(ttl)
}
pub fn login(
    server: SocketAddrV4,
    secret: &[u8],
    username: &str,
    password: &[u8],
    default_ttl: Duration,
    maximum: Duration,
) -> io::Result<Duration> {
    if !(16..=253).contains(&secret.len()) || secret.iter().any(|b| matches!(b, 0 | 10 | 13)) {
        return Err(invalid());
    }
    let mut nonce = [0; 17];
    getrandom::fill(&mut nonce).map_err(|e| io::Error::other(e.to_string()))?;
    let p = request(secret, username, password, nonce)?;
    let sock = UdpSocket::bind("0.0.0.0:0")?;
    sock.connect(server)?;
    sock.set_read_timeout(Some(Duration::from_secs(4)))?;
    sock.send(&p)?;
    let mut reply = [0; 4097];
    let n = sock.recv(&mut reply)?;
    verify(secret, &p, &reply[..n], username, default_ttl, maximum)
}

#[test]
fn signed_pap_wire_vectors() {
    const REQ: [u8; 80] = [
        1, 0, 0, 80, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 1, 7, 97, 108, 105, 99,
        101, 2, 18, 23, 170, 80, 46, 59, 4, 197, 120, 194, 100, 169, 43, 181, 53, 143, 16, 32, 17,
        119, 104, 97, 116, 115, 97, 112, 112, 45, 112, 111, 114, 116, 97, 108, 80, 18, 189, 46,
        193, 8, 129, 71, 196, 45, 137, 230, 96, 65, 37, 84, 226, 214,
    ];
    const REPLY: [u8; 44] = [
        2, 0, 0, 44, 203, 213, 232, 85, 182, 114, 124, 54, 104, 80, 208, 96, 8, 128, 174, 151, 27,
        6, 0, 0, 0, 90, 80, 18, 16, 118, 36, 148, 194, 85, 85, 147, 170, 223, 110, 124, 84, 23, 92,
        182,
    ];
    let secret = b"radius-test-secret";
    let nonce = std::array::from_fn(|i| i as u8);
    let req = request(secret, "alice", b"password", nonce).unwrap();
    assert_eq!(req, REQ);
    let validate = |r: &[u8]| {
        verify(
            secret,
            &req,
            r,
            "alice",
            Duration::from_secs(5),
            Duration::from_secs(120),
        )
    };
    assert_eq!(validate(&REPLY).unwrap(), Duration::from_secs(90));
    // The portal indexes local policy and personal profiles by exact username.
    // Signed Access-Accepts may omit User-Name or affirm the submitted identity.
    for (names, accepted) in [
        (vec!["alice"], true),
        (vec!["another-account"], false),
        (vec!["alice", "alice"], false),
    ] {
        let mut reply = REPLY.to_vec();
        for name in names {
            attribute(&mut reply, 1, name.as_bytes()).unwrap();
        }
        let len = (reply.len() as u16).to_be_bytes();
        reply[2..4].copy_from_slice(&len);
        reply[4..20].copy_from_slice(&req[4..20]);
        reply[28..44].fill(0);
        let tag = mac(secret, &reply);
        reply[28..44].copy_from_slice(&tag);
        let signature = Md5::new()
            .chain_update(&reply)
            .chain_update(secret)
            .finalize();
        reply[4..20].copy_from_slice(&signature);
        assert_eq!(validate(&reply).is_ok(), accepted);
    }
    for pos in [0, 1, 2, 4, 19, 24, 30] {
        let mut r = REPLY;
        r[pos] ^= 1;
        assert!(validate(&r).is_err());
    }
}
