package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func readUsage(t *testing.T, dir string) usageSnapshot {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(dir, usageFile))
	if err != nil {
		t.Fatal(err)
	}
	var s usageSnapshot
	if err := json.Unmarshal(raw, &s); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestPersistentCounters(t *testing.T) {
	dir := t.TempDir()
	a, err := loadAccounting(dir)
	if err != nil {
		t.Fatal(err)
	}
	u := a.start("Café")
	v := a.start("other")
	a.finish(v)
	w := countedWriter{io.Discard, a, &u.DownloadBytes}
	if n, err := w.Write([]byte("999")); n != 3 || err != nil {
		t.Fatal(n, err)
	}
	if err := a.flush(); err != nil {
		t.Fatal(err)
	}
	s := readUsage(t, dir)
	if len(s.Users) != 2 || s.Users[0].Username != "Café" || s.Users[0].ActiveConnections != 1 || s.Users[0].DownloadBytes != 3 || s.Users[1].Connections != 1 {
		t.Fatal(s)
	}
	if err := a.flush(); err != nil {
		t.Fatal(err)
	}
	if readUsage(t, dir).SampledAt != s.SampledAt {
		t.Fatal("rewrote idle counters")
	}
	restarted, err := loadAccounting(dir)
	if err != nil {
		t.Fatal(err)
	}
	s = readUsage(t, dir)
	if restarted.epoch != a.epoch || s.Users[0].ActiveConnections != 0 || s.Users[0].DownloadBytes != 3 || s.Users[0].Connections != 1 {
		t.Fatal(s)
	}
	if err := os.WriteFile(filepath.Join(dir, usageFile), []byte("damaged"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadAccounting(dir); err == nil {
		t.Fatal("would reset corrupted totals")
	}
}

func TestIdleHeartbeatAndFailedPublicationRetry(t *testing.T) {
	dir := t.TempDir()
	a, err := loadAccounting(dir)
	if err != nil {
		t.Fatal(err)
	}
	first := readUsage(t, dir)
	a.lastPublished = time.Now().Add(-heartbeatInterval)
	lastSuccess := a.lastPublished
	a.directory = filepath.Join(dir, "absent")
	if err := a.flush(); err == nil || !a.dirty || !a.lastPublished.Equal(lastSuccess) {
		t.Fatal("failed heartbeat must remain due")
	}
	a.directory = dir
	// Separate the publications even on a millisecond clock.
	time.Sleep(2 * time.Millisecond)
	if err := a.flush(); err != nil {
		t.Fatal(err)
	}
	second := readUsage(t, dir)
	if second.Epoch != first.Epoch || second.SampledAt <= first.SampledAt || len(second.Users) != 0 || !a.lastPublished.After(lastSuccess) {
		t.Fatal("idle heartbeat did not publish the same counters with a current timestamp")
	}
}

func TestMeterOnlySuccessfulConnectPayload(t *testing.T) {
	g := testGate(t)
	usage, err := loadAccounting(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	g.usage = usage
	g.audit, err = openSessionAudit(usage.directory, usage.epoch)
	if err != nil {
		t.Fatal(err)
	}
	defer g.audit.journal.Close()
	// Exercise all three legal address encodings, fragmented handshakes, and
	// a payload sent immediately after CONNECT in the same TCP write.
	for _, tc := range []struct {
		address []byte
		status  byte
	}{
		{[]byte{1, 1, 1, 1, 1, 0, 80}, 0},
		{[]byte{3, 5, 'l', 'o', 'c', 'a', 'l', 0, 80}, 0},
		{append([]byte{4}, make([]byte, 18)...), 2},
	} {
		up, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		g.backend = up.Addr().String()
		back := make(chan struct{})
		go func() {
			defer close(back)
			conn, err := up.Accept()
			if err != nil {
				t.Error(err)
				return
			}
			defer conn.Close()
			conn.SetDeadline(time.Now().Add(3 * time.Second))
			io.ReadFull(conn, make([]byte, 3))
			conn.Write([]byte{5, 2})
			io.ReadFull(conn, make([]byte, 8)) // user "one", password "pw"
			conn.Write([]byte{1, 0})
			req, err := addressFrame(conn)
			if err != nil || !bytes.Equal(req[3:], tc.address) {
				t.Error("backend request", req, err)
				return
			}
			for _, b := range append([]byte{5, tc.status, 0}, tc.address...) {
				conn.Write([]byte{b})
			}
			if tc.status != 0 {
				return
			}
			got := make([]byte, 6)
			if _, err := io.ReadFull(conn, got); err != nil || string(got) != "upload" {
				t.Error("wrong upstream data", err)
				return
			}
			conn.Write([]byte("response"))
		}()
		listener, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		done := make(chan struct{})
		go func() {
			defer close(done)
			conn, err := listener.Accept()
			if err == nil {
				g.handle(conn)
			}
		}()
		client, err := net.Dial("tcp4", listener.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		client.SetDeadline(time.Now().Add(3 * time.Second))
		header := append([]byte("\r\n\r\n\x00\r\nQUIT\n"), 0x21, 0x11, 0, 12, 203, 0, 113, 8, 127, 0, 0, 1, 1, 2, 4, 56)
		client.Write(append(header, 5, 1, 2))
		io.ReadFull(client, make([]byte, 2))
		client.Write([]byte{1, 3, 'o', 'n', 'e', 2, 'p', 'w'})
		var auth [2]byte
		if _, err := io.ReadFull(client, auth[:]); err != nil || auth != [2]byte{1, 0} {
			t.Fatal(auth, err)
		}
		client.Write(append(append([]byte{5, 1, 0}, tc.address...), []byte("upload")...))
		rep, err := addressFrame(client)
		if err != nil || rep[1] != tc.status {
			t.Fatal(rep, err)
		}
		if tc.status == 0 {
			payload := make([]byte, 8)
			if _, err := io.ReadFull(client, payload); err != nil || string(payload) != "response" {
				t.Fatal(string(payload), err)
			}
		}
		client.Close()
		<-done
		<-back
		listener.Close()
		up.Close()
	}
	if err := usage.flush(); err != nil {
		t.Fatal(err)
	}
	if err := g.audit.flush(); err != nil {
		t.Fatal(err)
	}
	rows := auditContents(t, g.audit.dir).Sessions
	if len(rows) != 2 || rows[0].ID == rows[1].ID {
		t.Fatal(rows)
	}
	for _, row := range rows {
		if row.State != "closed" || row.EndedAt == nil || row.UploadBytes != 6 || row.DownloadBytes != 8 ||
			row.SourceIP != "203.0.113.8" || row.Username == nil || *row.Username != "one" {
			t.Fatal(row)
		}
	}
	users := readUsage(t, usage.directory).Users
	if len(users) != 1 || users[0] != (userUsage{Username: "one", UploadBytes: 12, DownloadBytes: 16, Connections: 2}) {
		t.Fatal(users)
	}
}
