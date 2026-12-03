package main

import (
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSessionDisconnectIsScopedAndOneShot(t *testing.T) {
	dir := t.TempDir()
	token, err := newControl(dir)
	if err != nil {
		t.Fatal(err)
	}
	g := gate{active: map[*session]string{}}
	add := func(user string) (*session, net.Conn) {
		client, peer := net.Pipe()
		backend, up := net.Pipe()
		t.Cleanup(func() { client.Close(); peer.Close(); backend.Close(); up.Close() })
		s := &session{client, backend}
		g.active[s] = markerName([]byte(user))
		return s, peer
	}
	_, alice := add("alice")
	_, bob := add("bob")
	now := time.Now()
	if err := token.poll(now, g.disconnect); err != nil {
		t.Fatal(err)
	}
	command := filepath.Join(dir, fmt.Sprintf("disconnect-%d-%032x-%s", now.UnixMilli(), 1, strings.TrimPrefix(markerName([]byte("alice")), "deny-")))
	if err := os.WriteFile(command, []byte(strings.Repeat("0", 32)), 0600); err != nil {
		t.Fatal(err)
	}
	if err := token.poll(now, g.disconnect); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(command); err != nil {
		t.Fatal("acknowledged request for a different boot")
	}
	if err := os.WriteFile(command, []byte(token.boot), 0600); err != nil {
		t.Fatal(err)
	}
	if err := token.poll(now, g.disconnect); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(command); !os.IsNotExist(err) {
		t.Fatal("missing disconnect acknowledgement")
	}
	if _, err := alice.Read(make([]byte, 1)); err == nil {
		t.Fatal("target session remained open")
	}
	_, newAlice := add("alice")
	if err := token.poll(now, g.disconnect); err != nil {
		t.Fatal(err)
	}
	for _, c := range []net.Conn{bob, newAlice} {
		c.SetReadDeadline(time.Now().Add(5 * time.Millisecond))
		_, err := c.Read(make([]byte, 1))
		if e, ok := err.(net.Error); !ok || !e.Timeout() {
			t.Fatal("unrelated or new session was closed")
		}
	}
}
