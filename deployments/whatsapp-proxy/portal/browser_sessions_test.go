package main

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func sessionGate(t *testing.T) (*gate, string) {
	t.Helper()
	policy := t.TempDir()
	if err := os.WriteFile(filepath.Join(policy, "policy-v1"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	g := newGate(policy)
	g.sessions = &browserSessions{directory: t.TempDir()}
	return g, allow(t, policy, "alice")
}

func TestBrowserAuthorizationMigrationAndRestart(t *testing.T) {
	g, _ := sessionGate(t)
	key := keyFor("alice")
	policy := g.policyStamp(key)
	now := time.Now()
	deadline := now.Add(27 * time.Minute)
	a, b := netip.MustParseAddr("192.0.2.1"), netip.MustParseAddr("192.0.2.2")
	issue := func() string {
		t.Helper()
		token, err := g.rememberLogin(a, "alice", policy, "", deadline, now.Add(time.Minute))
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	token := issue()
	other := issue()
	response := httptest.NewRecorder()
	setBrowserCookie(response, token, deadline)
	cookie := response.Result().Cookies()[0]
	if cookie.Name != browserCookie || cookie.Path != "/" || cookie.Domain != "" || !cookie.Secure || !cookie.HttpOnly || cookie.SameSite != http.SameSiteLaxMode || cookie.MaxAge <= 0 || cookie.MaxAge > 27*60 {
		t.Fatal("invalid persistence cookie")
	}
	state := filepath.Join(g.sessions.directory, browserSessionFile)
	raw, err := os.ReadFile(state)
	if err != nil || bytes.Contains(raw, []byte(token)) || bytes.Contains(raw, []byte(a.String())) || !bytes.Contains(raw, []byte(keyFor(token))) {
		t.Fatal("invalid stored record")
	}
	info, err := os.Stat(state)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("invalid session store permissions")
	}
	view, end, err := g.remembered(keyFor(token), b, now, false, time.Hour)
	if err != nil || view.Username != "alice" || !end.IsZero() || g.activeLocked(b, now) {
		t.Fatal("view authorized the new IP")
	}
	_, end, err = g.remembered(keyFor(token), b, now, true, time.Hour)
	if err != nil || !end.Equal(deadline) {
		t.Fatalf("renewal exceeded original deadline: %v", err)
	}
	if _, ok := g.leases[a][key].owners[keyFor(token)]; ok || !g.activeLocked(a, now) || !g.activeLocked(b, now) {
		t.Fatal("migration disturbed another browser or retained the old binding")
	}
	if err := g.forgetBrowser(keyFor(other)); err != nil || g.activeLocked(a, now) || !g.activeLocked(b, now) {
		t.Fatal("logout did not remove exactly one browser")
	}
	restarted := newGate(g.directory)
	restarted.sessions = &browserSessions{directory: g.sessions.directory}
	view, end, err = restarted.remembered(keyFor(token), b, now, false, time.Minute)
	if err != nil || view.Username != "alice" || !end.IsZero() || restarted.activeLocked(b, now) {
		t.Fatal("bad recovery of remembered identity after restart")
	}
	_, end, err = restarted.remembered(keyFor(token), b, now, true, time.Minute)
	if err != nil || !end.Equal(now.Add(time.Minute)) {
		t.Fatal("failed to obtain a short lease after restart")
	}
	if view, _, err = restarted.remembered(keyFor(token), b, deadline, true, time.Minute); err != nil || view.Username != "" {
		t.Fatal("expired remembered identity granted access")
	}
	if err := restarted.disconnect(key); err != nil {
		t.Fatal(err)
	}
	restarted.sessions = &browserSessions{directory: g.sessions.directory}
	if view, _, err = restarted.remembered(keyFor(token), b, now, true, time.Minute); err != nil || view.Username != "" {
		t.Fatal("disconnected account recovered a remembered session")
	}
}

func TestRememberedPolicyRevokeAndRegrant(t *testing.T) {
	g, marker := sessionGate(t)
	ip := netip.MustParseAddr("192.0.2.1")
	userKey := keyFor("alice")
	now := time.Now()
	if err := os.WriteFile(marker, []byte(strings.Repeat("ordinary legacy marker ", 4)), 0600); err != nil {
		t.Fatal(err)
	}
	if g.policyStamp(userKey) == "" {
		t.Fatal("rejected a legacy regular allow file")
	}
	initial := strings.Repeat("a", 32)
	next := strings.Repeat("b", 32)
	if err := os.WriteFile(marker, []byte(initial), 0600); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(marker)
	if err != nil {
		t.Fatal(err)
	}
	token, err := g.rememberLogin(ip, "alice", g.policyStamp(userKey), "", now.Add(time.Hour), now.Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(marker, []byte(next), 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.Chtimes(marker, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	view, _, err := g.remembered(keyFor(token), ip, now, true, time.Hour)
	if err != nil || view.Username != "" || g.activeLocked(ip, now) {
		t.Fatal("a different allow generation restored a previous login")
	}
	if err = os.Remove(marker); err != nil {
		t.Fatal(err)
	}
	if view, _, err = g.remembered(keyFor(token), ip, now, true, time.Hour); err != nil || view.Username != "" {
		t.Fatal("missing policy permitted remembered access")
	}
}

func TestRememberedStorageFailureDoesNotGrantNetwork(t *testing.T) {
	g, _ := sessionGate(t)
	ip := netip.MustParseAddr("192.0.2.1")
	g.sessions.directory = filepath.Join(g.sessions.directory, "missing")
	now := time.Now()
	if _, err := g.rememberLogin(ip, "alice", g.policyStamp(keyFor("alice")), "", now.Add(time.Hour), now.Add(time.Hour)); err == nil || g.activeLocked(ip, now) {
		t.Fatal("granted access using an unrecorded token")
	}
}
