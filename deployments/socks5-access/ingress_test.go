package main

import (
	"bytes"
	"net"
	"testing"
)

type ingressFixture struct {
	net.Conn
	peer  *net.TCPAddr
	input *bytes.Reader
}

func (c ingressFixture) RemoteAddr() net.Addr       { return c.peer }
func (c ingressFixture) Read(p []byte) (int, error) { return c.input.Read(p) }

func TestForwardedSocketPeer(t *testing.T) {
	header := []byte("\r\n\r\n\x00\r\nQUIT\n")
	ipv6 := append(net.ParseIP("2001:db8::1").To16(), make([]byte, 20)...)
	for _, tc := range []struct {
		label, peer  string
		prefix, body []byte
		want         string
	}{
		{"ipv6 with extension", "127.0.0.1", []byte{0x21, 0x21, 0, 39}, append(ipv6, 0x04, 0, 0), "2001:db8::1"},
		{"external forwarder", "198.51.100.8", []byte{0x21, 0x21, 0, 36}, ipv6, ""},
		{"unknown address type", "127.0.0.1", []byte{0x21, 0x00, 0, 0}, nil, ""},
		{"local command", "127.0.0.1", []byte{0x20, 0x21, 0, 36}, ipv6, ""},
		{"udp", "127.0.0.1", []byte{0x21, 0x22, 0, 36}, ipv6, ""},
		{"truncated header", "127.0.0.1", []byte{0x21, 0x21, 0, 36}, []byte{0}, ""},
		{"oversized TLVs", "127.0.0.1", []byte{0x21, 0x21, 0xff, 0xff}, nil, ""},
	} {
		t.Run(tc.label, func(t *testing.T) {
			wire := append(append(bytes.Clone(header), tc.prefix...), tc.body...)
			buf := bytes.NewReader(append(wire, 5))
			c := ingressFixture{peer: &net.TCPAddr{IP: net.ParseIP(tc.peer)}, input: buf}
			got, err := forwardedPeer(c)
			if tc.want == "" {
				if err == nil {
					t.Fatal("accepted invalid peer or header")
				}
				return
			}
			if err != nil || got.String() != tc.want || buf.Len() != 1 {
				t.Fatal(got, err, buf.Len())
			}
		})
	}
}
