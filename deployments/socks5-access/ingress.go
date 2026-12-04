package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"net/netip"
)

// Only the private TCP listener receives PROXY v2 from the local HAProxy.
// The public port never accepts caller-supplied forwarding headers.
func forwardedPeer(conn net.Conn) (netip.Addr, error) {
	peer, ok := conn.RemoteAddr().(*net.TCPAddr)
	if !ok || !peer.IP.IsLoopback() {
		return netip.Addr{}, errors.New("untrusted SOCKS ingress")
	}
	var header [16]byte
	if _, err := io.ReadFull(conn, header[:]); err != nil {
		return netip.Addr{}, err
	}
	if !bytes.Equal(header[:12], []byte("\r\n\r\n\x00\r\nQUIT\n")) || header[12] != 0x21 {
		return netip.Addr{}, errors.New("invalid PROXY v2 header")
	}
	var ipSize, addrSize int
	switch header[13] {
	case 0x11:
		ipSize, addrSize = 4, 12
	case 0x21:
		ipSize, addrSize = 16, 36
	default:
		return netip.Addr{}, errors.New("expected TCP address")
	}
	length := int(binary.BigEndian.Uint16(header[14:]))
	if length < addrSize || length > 512 {
		return netip.Addr{}, errors.New("invalid address length")
	}
	var data [512]byte
	if _, err := io.ReadFull(conn, data[:length]); err != nil {
		return netip.Addr{}, err
	}
	addr, _ := netip.AddrFromSlice(data[:ipSize])
	return addr.Unmap(), nil
}
