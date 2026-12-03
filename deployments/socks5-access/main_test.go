package main

import (
	"bytes"
	"io"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func testGate(t *testing.T) *gate {
	t.Helper()
	g := &gate{directory: t.TempDir(), active: make(map[*session]string)}
	if err := os.WriteFile(filepath.Join(g.directory, "policy-v1"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	return g
}

func TestAuthMethod(t *testing.T) {
	for _, tc := range []struct {
		methods []byte
		want    byte
	}{
		{[]byte{0}, 255},
		{[]byte{0, 2}, 2},
		{[]byte{2}, 2},
	} {
		c, server := net.Pipe()
		done := make(chan bool, 1)
		go func() { done <- negotiate(server); server.Close() }()
		c.SetDeadline(time.Now().Add(time.Second))
		c.Write(append([]byte{5, byte(len(tc.methods))}, tc.methods...))
		var reply [2]byte
		if _, err := io.ReadFull(c, reply[:]); err != nil || reply != [2]byte{5, tc.want} {
			t.Fatalf("unexpected method %v, %v", reply, err)
		}
		c.Close()
		if got := <-done; got != (tc.want == 2) {
			t.Fatalf("method result %v", got)
		}
	}
}

func TestCredentialIdentity(t *testing.T) {
	g := testGate(t)
	exact := []byte("Café")
	if key := markerName(exact); key == markerName([]byte("café")) || key == markerName([]byte("Cafe\u0301")) {
		t.Fatal("policy hash must preserve UTF-8 bytes")
	}
	for _, tc := range []struct {
		name      string
		user      []byte
		password  []byte
		deny      bool
		wantRelay bool
	}{
		{"exact UTF-8", exact, []byte("example"), false, true},
		{"marker", exact, []byte("example"), true, false},
		{"invalid encoding", []byte{0xfe}, []byte("example"), false, false},
		{"NUL identity", []byte("alice\x00bob"), []byte("example"), false, false},
		{"control identity", []byte("alice\r"), []byte("example"), false, false},
		{"oversized RADIUS identity", bytes.Repeat([]byte("a"), 254), []byte("example"), false, false},
		{"NUL password", []byte("alice"), []byte("test\x00tail"), false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if tc.deny {
				if err := os.WriteFile(filepath.Join(g.directory, markerName(tc.user)), []byte("disabled\n"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			c, gateClient := net.Pipe()
			gateBackend, b := net.Pipe()
			defer c.Close()
			defer b.Close()
			result := make(chan bool, 1)
			go func() {
				_, ok := authenticate(&session{gateClient, gateBackend}, g)
				result <- ok
				gateClient.Close()
				gateBackend.Close()
			}()
			deadline := time.Now().Add(time.Second)
			c.SetDeadline(deadline)
			b.SetDeadline(deadline)
			packet := append([]byte{1, byte(len(tc.user))}, tc.user...)
			packet = append(packet, byte(len(tc.password)))
			packet = append(packet, tc.password...)
			c.Write(packet)
			var greeting [3]byte
			_, err := io.ReadFull(b, greeting[:])
			if tc.wantRelay {
				if err != nil || greeting != [3]byte{5, 1, 2} {
					t.Fatalf("unexpected backend greeting %v, %v", greeting, err)
				}
				b.Write([]byte{5, 2})
				relayed := make([]byte, len(packet))
				if _, err := io.ReadFull(b, relayed); err != nil || !bytes.Equal(relayed, packet) {
					t.Fatal("backend received different credentials")
				}
				b.Write([]byte{1, 0})
			} else if err != io.EOF {
				t.Fatalf("denied identity contacted backend: %v", err)
			}
			if got := <-result; got != tc.wantRelay {
				t.Fatalf("granted=%v", got)
			}
		})
	}
}

func TestRecheckClosesOnlyDisabledSessions(t *testing.T) {
	g := testGate(t)
	peers := make([]net.Conn, 0, 3)
	for _, name := range []string{"alice", "bob", "alice"} {
		c, peer := net.Pipe()
		b, other := net.Pipe()
		t.Cleanup(func() { c.Close(); b.Close(); peer.Close(); other.Close() })
		g.active[&session{c, b}] = markerName([]byte(name))
		peers = append(peers, peer)
	}
	// A malformed marker also fails closed, including a broken symlink.
	if err := os.Symlink("missing-target", filepath.Join(g.directory, markerName([]byte("alice")))); err != nil {
		t.Fatal(err)
	}
	g.recheck()
	for i, peer := range peers {
		peer.SetReadDeadline(time.Now().Add(20 * time.Millisecond))
		_, err := peer.Read(make([]byte, 1))
		if i == 1 {
			if nerr, ok := err.(net.Error); !ok || !nerr.Timeout() {
				t.Fatalf("control session closed: %v", err)
			}
		} else if err != io.EOF {
			t.Fatalf("revoked session still open: %v", err)
		}
	}
	if err := os.Remove(filepath.Join(g.directory, "policy-v1")); err != nil {
		t.Fatal(err)
	}
	g.recheck()
	if _, err := peers[1].Read(make([]byte, 1)); err != io.EOF {
		t.Fatalf("missing sentinel left control session open: %v", err)
	}
}
