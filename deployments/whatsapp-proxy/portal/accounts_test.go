package main

import (
	"encoding/json"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestExclusiveAndSharedStreamsAreAccountedOnce(t *testing.T) {
	dir := t.TempDir()
	g := newGate(dir)
	ctl, err := newControl(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, "policy-v1"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	allow(t, dir, "alice")
	allow(t, dir, "bob")
	ip := netip.MustParseAddr("192.0.2.1")
	now := time.Now()
	if !g.grant(ip, "alice", now.Add(time.Hour)) {
		t.Fatal("missing lease")
	}
	solo := g.admitStream(g.leases[ip])
	solo.upload.Add(80)
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	streamFor := func(account *trafficAccount, key string) *net.TCPConn {
		peer, err := net.Dial("tcp4", listener.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { peer.Close() })
		c, err := listener.AcceptTCP()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.Close() })
		g.streams[c] = &stream{ip: ip, account: account, ownerKey: key}
		return c
	}
	s1 := streamFor(solo, keyFor("alice"))
	if !g.grant(ip, "bob", now.Add(time.Hour)) {
		t.Fatal("missing shared lease")
	}
	shared := g.admitStream(g.leases[ip])
	shared.download.Add(120)
	s2 := streamFor(shared, "")
	g.disconnect(keyFor("alice"))
	if _, ok := g.streams[s1]; ok || g.streams[s2] == nil || len(g.leases[ip]) != 1 {
		t.Fatal("disconnect affected another account or retained targeted stream")
	}
	if err := g.publishAccounts(ctl, now); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "accounts.json"))
	if err != nil {
		t.Fatal(err)
	}
	var s struct {
		Users  []accountSample
		Shared trafficCounters
		Epoch  string
	}
	if err := json.Unmarshal(raw, &s); err != nil {
		t.Fatal(err)
	}
	if len(s.Users) != 1 || s.Users[0].Username != "alice" || s.Users[0].Upload != 80 || s.Users[0].Active != 0 || s.Shared.Download != 120 || s.Shared.Active != 1 || s.Epoch != ctl.boot {
		t.Fatalf("incorrect attribution: %+v", s)
	}
	g.disconnect(keyFor("bob"))
	if len(g.streams) != 0 {
		t.Fatal("last grant did not disconnect shared stream")
	}
	if !g.grant(ip, "alice", now.Add(time.Hour)) {
		t.Fatal("disconnect changed account eligibility")
	}
}
