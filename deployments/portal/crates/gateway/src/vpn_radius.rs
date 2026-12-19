//! An optional authentication hop for a dedicated OpenVPN NAS. Preserve the request
//! authenticator and upstream keying attributes by using the same secret on both hops.
use crate::{central::Central, sessions::valid_credential};
use anyhow::{ensure, Result};
use hmac::{Hmac, KeyInit, Mac};
use md5::{Digest, Md5};
use std::{
    io,
    net::{IpAddr, SocketAddr, UdpSocket},
    sync::Arc,
    time::Duration,
};
use subtle::ConstantTimeEq;
use tokio::sync::Semaphore;

fn signature(secret: &[u8], packet: &[u8]) -> [u8; 16] {
    let mut mac = Hmac::<Md5>::new_from_slice(secret).expect("arbitrary key");
    mac.update(packet);
    mac.finalize().into_bytes().into()
}
struct Attributes<'a> {
    user: Option<&'a str>,
    mac: usize,
}
fn attributes(packet: &[u8]) -> Option<Attributes<'_>> {
    if !(20..=4096).contains(&packet.len())
        || usize::from(u16::from_be_bytes([packet[2], packet[3]])) != packet.len()
    {
        return None;
    }
    let mut user = None;
    let mut mac = None;
    let mut offset = 20;
    while offset < packet.len() {
        let len = usize::from(*packet.get(offset + 1)?);
        if len < 2 {
            return None;
        }
        let value = packet.get(offset + 2..offset + len)?;
        match packet[offset] {
            1 if user.is_none() => {
                let s = std::str::from_utf8(value).ok()?;
                if !valid_credential(s, 253) {
                    return None;
                }
                user = Some(s);
            }
            80 if len == 18 && mac.is_none() => mac = Some(offset + 2),
            1 | 80 => return None,
            // Tunnelled EAP identity can differ from the User-Name visible to this hop.
            79 => return None,
            _ => {}
        }
        offset += len;
    }
    Some(Attributes { user, mac: mac? })
}
fn valid_mac(packet: &[u8], at: usize, secret: &[u8], auth: Option<&[u8]>) -> bool {
    let mut signed = packet.to_vec();
    if let Some(auth) = auth {
        signed[4..20].copy_from_slice(auth)
    }
    signed[at..at + 16].fill(0);
    bool::from(signature(secret, &signed).ct_eq(&packet[at..at + 16]))
}
fn response_digest(packet: &[u8], auth: &[u8], secret: &[u8]) -> [u8; 16] {
    Md5::new()
        .chain_update(&packet[..4])
        .chain_update(auth)
        .chain_update(&packet[20..])
        .chain_update(secret)
        .finalize()
        .into()
}
fn reject(request: &[u8], secret: &[u8]) -> Vec<u8> {
    let mut p = vec![3, request[1], 0, 38];
    p.extend_from_slice(&request[4..20]);
    p.extend_from_slice(&[80, 18]);
    p.resize(38, 0);
    let mac = signature(secret, &p);
    p[22..].copy_from_slice(&mac);
    let digest = response_digest(&p, &request[4..20], secret);
    p[4..20].copy_from_slice(&digest);
    p
}

fn exchange(upstream: SocketAddr, request: &[u8]) -> io::Result<Vec<u8>> {
    let sock = UdpSocket::bind("0.0.0.0:0")?;
    sock.connect(upstream)?;
    sock.set_read_timeout(Some(Duration::from_secs(3)))?;
    sock.send(request)?;
    let mut buf = [0; 4097];
    let count = sock.recv(&mut buf)?;
    Ok(buf[..count].to_vec())
}

fn authorize(
    request: &[u8],
    secret: &[u8],
    upstream: SocketAddr,
    allowed: impl FnOnce(&str) -> bool,
) -> Option<Vec<u8>> {
    if request.first() != Some(&1) {
        return None;
    }
    let attrs = attributes(request)?;
    if !valid_mac(request, attrs.mac, secret, None) {
        return None;
    }
    let name = attrs.user?;
    let denied = || Some(reject(request, secret));
    let Ok(reply) = exchange(upstream, request) else {
        return denied();
    };
    let Some(attrs) = attributes(&reply) else {
        return denied();
    };
    if reply[1] != request[1]
        || !matches!(reply[0], 2 | 3 | 11)
        || !bool::from(response_digest(&reply, &request[4..20], secret).ct_eq(&reply[4..20]))
        || !valid_mac(&reply, attrs.mac, secret, Some(&request[4..20]))
    {
        return denied();
    }
    if reply[0] == 2 && (attrs.user.is_some_and(|u| u != name) || !allowed(name)) {
        return denied();
    }
    Some(reply)
}
pub async fn listen(bind: SocketAddr, nas: IpAddr, central: Arc<Central>) -> Result<()> {
    ensure!(
        !bind.ip().is_unspecified() && !nas.is_unspecified() && bind.port() > 0,
        "Specify the private OVPN listener address and NAS"
    );
    let listener = Arc::new(tokio::net::UdpSocket::bind(bind).await?);
    let slots = Arc::new(Semaphore::new(16));
    let mut buf = [0; 4097];
    loop {
        let (size, from) = listener.recv_from(&mut buf).await?;
        if from.ip() != nas || size > 4096 {
            continue;
        }
        let Ok(slot) = slots.clone().try_acquire_owned() else {
            continue;
        };
        let packet = buf[..size].to_vec();
        let service = central.clone();
        let socket = listener.clone();
        tokio::spawn(async move {
            let _slot = slot;
            let response = tokio::task::spawn_blocking(move || {
                authorize(
                    &packet,
                    &service.portal.secret,
                    service.portal.server.into(),
                    |username| service.permits_openvpn(username),
                )
            })
            .await;
            if let Ok(Some(reply)) = response {
                let _ = socket.send_to(&reply, from).await;
            }
        });
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_accept_requires_signed_original_identity_and_live_policy() {
        let key = b"fixture-shared-secret";
        let mut req = vec![1, 46, 0, 45];
        req.extend([7; 16]);
        req.extend([1, 7]);
        req.extend(b"alice");
        req.extend([80, 18]);
        req.extend([0; 16]);
        let mac = signature(key, &req);
        req[29..].copy_from_slice(&mac);
        let upstream = UdpSocket::bind("127.0.0.1:0").unwrap();
        let addr = upstream.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            for _ in 0..2 {
                let mut buf = [0; 4096];
                let (n, from) = upstream.recv_from(&mut buf).unwrap();
                let mut answer = reject(&buf[..n], key);
                answer[0] = 2;
                answer[4..20].copy_from_slice(&buf[4..20]);
                answer[22..].fill(0);
                let mac = signature(key, &answer);
                answer[22..].copy_from_slice(&mac);
                let digest = response_digest(&answer, &buf[4..20], key);
                answer[4..20].copy_from_slice(&digest);
                upstream.send_to(&answer, from).unwrap();
            }
        });
        assert_eq!(authorize(&req, key, addr, |u| u == "alice").unwrap()[0], 2);
        let rejected = authorize(&req, key, addr, |_| false).unwrap();
        assert_eq!(rejected[0], 3);
        assert!(valid_mac(&rejected, 22, key, Some(&req[4..20])));
        req[4] ^= 1;
        assert!(authorize(&req, key, addr, |_| true).is_none());
        server.join().unwrap();
    }
}
