//! Decode the source address passed by the local HAProxy TCP frontend.
use std::io::{self, Read};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, TcpStream};

pub fn forwarded_peer(mut client: &TcpStream) -> io::Result<IpAddr> {
    if !client.peer_addr()?.ip().is_loopback() {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "untrusted SOCKS ingress",
        ));
    }
    decode(&mut client)
}

fn decode(input: &mut impl Read) -> io::Result<IpAddr> {
    let invalid = || io::Error::new(io::ErrorKind::InvalidData, "invalid TCP PROXY header");
    let mut header = [0; 16];
    input.read_exact(&mut header)?;
    if &header[..12] != b"\r\n\r\n\0\r\nQUIT\n" || header[12] != 0x21 {
        return Err(invalid());
    }
    let minimum = match header[13] {
        0x11 => 12,
        0x21 => 36,
        _ => return Err(invalid()),
    };
    let length = usize::from(u16::from_be_bytes([header[14], header[15]]));
    if !(minimum..=512).contains(&length) {
        return Err(invalid());
    }
    let mut body = [0; 512];
    input.read_exact(&mut body[..length])?;
    if minimum == 12 {
        return Ok(Ipv4Addr::new(body[0], body[1], body[2], body[3]).into());
    }
    let mut addr = [0; 16];
    addr.copy_from_slice(&body[..16]);
    Ok(IpAddr::V6(Ipv6Addr::from(addr)).to_canonical())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn packet(family: u8, len: u16) -> Vec<u8> {
        let mut v = b"\r\n\r\n\0\r\nQUIT\n".to_vec();
        v.extend([0x21, family]);
        v.extend(len.to_be_bytes());
        v.resize(16 + usize::from(len), 0);
        v
    }
    #[test]
    fn reads_only_declared_frame() {
        let mut bytes = packet(0x11, 18);
        bytes[16..20].copy_from_slice(&[192, 0, 2, 1]);
        bytes.push(5);
        let mut stream = &bytes[..];
        assert_eq!(decode(&mut stream).unwrap().to_string(), "192.0.2.1");
        assert_eq!(stream, &[5]);
    }
    #[test]
    fn normalizes_mapped_v6() {
        let mut bytes = packet(0x21, 36);
        bytes[26..32].copy_from_slice(&[255, 255, 192, 0, 2, 3]);
        assert_eq!(decode(&mut &bytes[..]).unwrap().to_string(), "192.0.2.3");
    }
    #[test]
    fn rejects_invalid_lengths_family_and_truncation() {
        for bytes in [
            packet(0x12, 12),
            packet(0x21, 35),
            packet(0x11, 513),
            packet(0x11, 12)[..27].to_vec(),
        ] {
            assert!(decode(&mut &bytes[..]).is_err());
        }
    }
}
