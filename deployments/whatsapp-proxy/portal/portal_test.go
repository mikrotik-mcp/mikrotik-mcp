package main

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func allow(t *testing.T, dir, user string) string {
	t.Helper()
	path := filepath.Join(dir, "allow-"+keyFor(user))
	if err := os.WriteFile(path, nil, 0644); err != nil {
		t.Fatal(err)
	}
	return path
}
func TestLeaseUnionAndPolicyLoss(t *testing.T) {
	dir := t.TempDir()
	g := newGate(dir)
	ip := netip.MustParseAddr("192.0.2.1")
	now := time.Now()
	a := allow(t, dir, "Ali")
	b := allow(t, dir, "ali")
	if g.grant(ip, keyFor("ali"), now.Add(time.Hour)) {
		t.Fatal("missing sentinel allowed grant")
	}
	sentinel := filepath.Join(dir, "policy-v1")
	if err := os.WriteFile(sentinel, nil, 0644); err != nil {
		t.Fatal(err)
	}
	for _, user := range []string{"Ali", "ali"} {
		if !g.grant(ip, keyFor(user), now.Add(time.Hour)) {
			t.Fatal("expected grant")
		}
	}
	if err := os.Remove(a); err != nil {
		t.Fatal(err)
	}
	if !g.activeLocked(ip, now) {
		t.Fatal("another eligible user should retain the IP grant")
	}
	if err := os.Remove(b); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(sentinel, b); err != nil {
		t.Fatal(err)
	}
	if g.activeLocked(ip, now) {
		t.Fatal("symlink must not grant access")
	}
	if len(g.leases) != 0 {
		t.Fatal("revocation retained an IP grant")
	}
}
func TestLoginUsesSocketPeerAndSharesConfiguredEndpoint(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "policy-v1"), nil, 0644); err != nil {
		t.Fatal(err)
	}
	allow(t, dir, "alice")
	g := newGate(dir)
	ep, err := phoneEndpoint("chat.example.net", "5222", "587")
	if err != nil {
		t.Fatal(err)
	}
	p := loginPortal{gate: g, hostname: "portal.example.net", endpoint: ep, slots: make(chan struct{}, 1), limits: make(map[netip.Addr]loginAttempt), login: func(context.Context, string, string) (time.Duration, error) { return time.Hour, nil }}
	get := httptest.NewRequest("GET", "https://portal.example.net/", nil)
	out := httptest.NewRecorder()
	p.ServeHTTP(out, get)
	cookie := out.Result().Cookies()[0]
	form := url.Values{"username": {"alice"}, "password": {"good"}, "csrf": {cookie.Value}}
	post := httptest.NewRequest("POST", "https://portal.example.net/", strings.NewReader(form.Encode()))
	post.RemoteAddr = "192.0.2.1:2332"
	post.Header.Set("X-Forwarded-For", "192.0.2.2")
	post.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	post.AddCookie(cookie)
	out = httptest.NewRecorder()
	p.ServeHTTP(out, post)
	body, _ := io.ReadAll(out.Result().Body)
	if out.Code != http.StatusOK || !strings.Contains(string(body), "chatTLS=false") || !strings.Contains(string(body), "Open WhatsApp") {
		t.Fatalf("missing success link: %d", out.Code)
	}
	if !g.activeLocked(netip.MustParseAddr("192.0.2.1"), time.Now()) || g.activeLocked(netip.MustParseAddr("192.0.2.2"), time.Now()) {
		t.Fatal("unexpected IP grant")
	}
	post = httptest.NewRequest("POST", "https://portal.example.net/?password=ignored", strings.NewReader(form.Encode()))
	out = httptest.NewRecorder()
	p.ServeHTTP(out, post)
	if out.Code != 404 {
		t.Fatal("query string accepted")
	}
}
