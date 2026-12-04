package main

import (
	"bufio"
	"io"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestWhatsAppSessionAuditFromAdmittedSocket(t *testing.T) {
	dir := t.TempDir()
	g := newGate(dir)
	var err error
	g.audit, err = openSessionAudit(dir, strings.Repeat("a", 32))
	if err != nil {
		t.Fatal(err)
	}
	defer g.audit.journal.Close()
	if err = os.WriteFile(filepath.Join(dir, "policy-v1"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	allow(t, dir, "alice")
	allow(t, dir, "bob")
	ip := netip.MustParseAddr("127.0.0.1")
	if !g.grant(ip, "alice", time.Now().Add(time.Hour)) {
		t.Fatal("grant")
	}
	listen := func() *net.TCPListener {
		l, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { l.Close() })
		return l
	}
	edge, backend := listen(), listen()
	go g.serve(edge, backend.Addr().String())
	for _, shared := range []bool{false, true} {
		if shared && !g.grant(ip, "bob", time.Now().Add(time.Hour)) {
			t.Fatal("grant")
		}
		client, err := net.DialTimeout("tcp4", edge.Addr().String(), time.Second)
		if err != nil {
			t.Fatal(err)
		}
		defer client.Close()
		client.SetDeadline(time.Now().Add(2 * time.Second))
		backend.SetDeadline(time.Now().Add(2 * time.Second))
		origin, err := backend.AcceptTCP()
		if err != nil {
			t.Fatal(err)
		}
		defer origin.Close()
		origin.SetDeadline(time.Now().Add(2 * time.Second))
		reader := bufio.NewReader(origin)
		header, err := reader.ReadString('\n')
		if err != nil || !strings.HasPrefix(header, "PROXY TCP4 127.0.0.1 ") {
			t.Fatal(header, err)
		}
		client.Write([]byte("uplink"))
		upload := make([]byte, 6)
		if _, err := io.ReadFull(reader, upload); err != nil || string(upload) != "uplink" {
			t.Fatal(err)
		}
		origin.Write([]byte("download"))
		download := make([]byte, 8)
		if _, err := io.ReadFull(client, download); err != nil || string(download) != "download" {
			t.Fatal(err)
		}
		if err := g.audit.flush(); err != nil {
			t.Fatal(err)
		}
		var id string
		for _, row := range auditContents(t, dir).Sessions {
			if row.State == "active" {
				id = row.ID
				if row.SourceIP != ip.String() || shared != (row.Username == nil) || !shared && *row.Username != "alice" {
					t.Fatal(row)
				}
			}
		}
		if id == "" {
			t.Fatal("live session missing")
		}
		client.Close()
		origin.Close()
		deadline := time.Now().Add(2 * time.Second)
		for {
			if err := g.audit.flush(); err != nil {
				t.Fatal(err)
			}
			closed := false
			for _, row := range auditContents(t, dir).Sessions {
				if row.ID == id && row.State == "closed" {
					if row.UploadBytes != 6 || row.DownloadBytes != 8 || row.EndedAt == nil {
						t.Fatal(row)
					}
					closed = true
				}
			}
			if closed {
				break
			}
			if time.Now().After(deadline) {
				t.Fatal("no final row")
			}
			time.Sleep(time.Millisecond)
		}
	}
}
