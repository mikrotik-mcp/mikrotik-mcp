package main

import (
	"encoding/json"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func auditContents(t *testing.T, dir string) auditSnapshot {
	t.Helper()
	f, err := os.Open(filepath.Join(dir, auditFile))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if info, err := f.Stat(); err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("audit permissions")
	}
	var snap auditSnapshot
	if err := json.NewDecoder(f).Decode(&snap); err != nil {
		t.Fatal(err)
	}
	return snap
}

func TestAuditRecoversSessionsBetweenPolls(t *testing.T) {
	dir := t.TempDir()
	a, err := openSessionAudit(dir, strings.Repeat("a", 32))
	if err != nil {
		t.Fatal(err)
	}
	ip := netip.MustParseAddr("2001:db8::1")
	active := a.start("exactName", ip)
	active.upload.Add(1234)
	if err = a.flush(); err != nil {
		t.Fatal(err)
	}
	seen := auditContents(t, dir).Sessions[0]
	if seen.State != "active" || seen.EndedAt != nil || seen.UploadBytes != 1234 {
		t.Fatal(seen)
	}
	quick := a.start("", ip)
	quick.download.Add(89)
	a.finish(quick)
	// Simulate a process crash mid-append after the fully recorded short session.
	a.journal.Write([]byte(`{"sequence":`))
	a.journal.Close()
	b, err := openSessionAudit(dir, strings.Repeat("b", 32))
	if err != nil {
		t.Fatal(err)
	}
	defer b.journal.Close()
	s := auditContents(t, dir)
	if s.Generation == a.generation || len(s.Sessions) != 2 || s.Sequence != 3 || s.Sessions[0].ID == s.Sessions[1].ID {
		t.Fatal(s)
	}
	for _, row := range s.Sessions {
		if row.SourceIP != ip.String() {
			t.Fatal(row)
		}
		switch row.ID {
		case quick.row.ID:
			if row.Username != nil || row.State != "closed" || row.EndedAt == nil || row.DownloadBytes != 89 || row.LastSeenAt != *row.EndedAt {
				t.Fatal(row)
			}
		case active.row.ID:
			if row.Username == nil || *row.Username != "exactName" || row.LastSeenAt != seen.LastSeenAt || row.State != "interrupted" || row.EndedAt != nil || row.UploadBytes != 1234 {
				t.Fatal(row)
			}
		default:
			t.Fatal(row)
		}
	}
	info, err := b.journal.Stat()
	if err != nil || info.Size() != 0 {
		t.Fatal("journal was not compacted")
	}
}

func TestAuditRingRetainsLatestAndEvictions(t *testing.T) {
	a := sessionAudit{}
	for i := 0; i < auditClosedLimit+37; i++ {
		a.retain(auditRow{StartedAt: int64(i)})
	}
	if len(a.closed) != auditClosedLimit || a.evicted != 37 || a.closed[a.head].StartedAt != 37 {
		t.Fatal("closed ring dropped incorrect row")
	}
}

func TestAuditRejectsSymlink(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "other")
	if err := os.WriteFile(target, []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, filepath.Join(dir, auditJournal)); err != nil {
		t.Fatal(err)
	}
	if _, err := openSessionAudit(dir, strings.Repeat("a", 32)); err == nil {
		t.Fatal("opened unsafe audit journal")
	}
	raw, err := os.ReadFile(target)
	if err != nil || string(raw) != "original" {
		t.Fatal("changed link target")
	}
}
