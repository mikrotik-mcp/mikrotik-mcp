package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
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

func TestDeviceListIsPrivateEvenWhenAccountsShareAnIP(t *testing.T) {
	g, _ := sessionGate(t)
	allow(t, g.directory, "bob")
	p := loginPortal{
		gate: g, hostname: "portal.example.test", leaseTTL: time.Minute,
		slots: make(chan struct{}, 1), limits: make(map[netip.Addr]loginAttempt),
		login: func(_ context.Context, _, password string) (time.Duration, error) {
			if password != "test-password" {
				return 0, nil
			}
			return time.Hour, nil
		},
	}
	const origin = "https://portal.example.test"
	request := func(method, ua string, fields url.Values, cookies ...*http.Cookie) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, origin+"/", strings.NewReader(fields.Encode()))
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		r.Header.Set("Origin", origin)
		r.Header.Set("User-Agent", ua)
		r.RemoteAddr = "192.0.2.1:40333"
		for _, c := range cookies {
			r.AddCookie(c)
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		return w
	}
	login := func(user, ua string, remember bool) (*httptest.ResponseRecorder, *http.Cookie) {
		csrf := request("GET", ua, nil).Result().Cookies()[0]
		f := url.Values{"username": {user}, "password": {"test-password"}, "csrf": {csrf.Value}}
		if remember {
			f.Set("remember", "1")
		}
		w := request("POST", ua, f, csrf)
		if w.Code != 200 {
			t.Fatalf("login %s: %d", user, w.Code)
		}
		return w, csrf
	}
	const firefox = "Mozilla/5.0 (X11; Linux) Firefox/137.9 private-agent-marker"
	const chrome = "Mozilla/5.0 (Linux; Android) Chrome/133.0"
	const safari = "Mozilla/5.0 (iPhone) Version/18.0 Mobile/9 Safari/600.1"
	a, _ := login("alice", firefox, true)
	b, _ := login("bob", chrome, true)
	temp, csrf := login("alice", safari, false)
	ac := a.Result().Cookies()[0]
	bc := b.Result().Cookies()[0]
	assertRows := func(w *httptest.ResponseRecorder, included, excluded []string) {
		t.Helper()
		s := w.Body.String()
		if !strings.Contains(w.Header().Get("Cache-Control"), "no-store") {
			t.Fatal("cacheable account response")
		}
		for _, value := range included {
			if !strings.Contains(s, value) {
				t.Fatalf("missing %q", value)
			}
		}
		for _, value := range append(excluded, ac.Value, bc.Value, keyFor(ac.Value), keyFor(bc.Value), "private-agent-marker") {
			if strings.Contains(s, value) {
				t.Fatalf("exposed unexpected session detail %q", value)
			}
		}
	}
	assertRows(temp, []string{"Firefox on Linux", "Safari on iOS"}, []string{"Chrome on Android"})
	if strings.Index(temp.Body.String(), "Safari on iOS") > strings.Index(temp.Body.String(), "Firefox on Linux") || strings.Count(temp.Body.String(), ">This device<") != 1 || len(temp.Result().Cookies()) != 0 {
		t.Fatal("temporary login should identify this device first without creating a reusable session")
	}
	assertRows(request("GET", "", nil, ac), []string{"Firefox on Linux", "Safari on iOS"}, []string{"Chrome on Android"})
	assertRows(request("GET", "", nil, bc), []string{"Chrome on Android"}, []string{"Firefox on Linux", "Safari on iOS"})
	assertRows(request("GET", safari, nil, csrf), nil, []string{"Firefox on Linux", "Safari on iOS", "Chrome on Android"})
	bad := request("POST", safari, url.Values{"username": {"alice"}, "password": {"wrong"}, "csrf": {csrf.Value}}, csrf)
	if bad.Code != 403 {
		t.Fatal("invalid credentials accepted")
	}
	assertRows(bad, nil, []string{"Firefox on Linux", "Safari on iOS", "Chrome on Android"})
	raw, err := os.ReadFile(filepath.Join(g.sessions.directory, browserSessionFile))
	if err != nil || bytes.Contains(raw, []byte("private-agent-marker")) || bytes.Contains(raw, []byte("Safari on iOS")) || bytes.Contains(raw, []byte("192.0.2.1")) || !bytes.Contains(raw, []byte("Firefox on Linux")) {
		t.Fatal("saved store includes temporary data or lacks coarse saved browser metadata")
	}
	if err := g.disconnect(keyFor("alice")); err != nil {
		t.Fatal(err)
	}
	assertRows(request("GET", "", nil, ac), nil, []string{"Firefox on Linux", "Safari on iOS"})
	assertRows(request("GET", "", nil, bc), []string{"Chrome on Android"}, []string{"Firefox on Linux", "Safari on iOS"})
}

func TestLegacyDeviceListReadsExistingRecordsWithoutRewriting(t *testing.T) {
	g, _ := sessionGate(t)
	now := time.Now()
	policy := g.policyStamp(keyFor("alice"))
	old := func(user, stamp string, end time.Time) map[string]any {
		return map[string]any{"username": user, "policy": stamp, "expires": end}
	}
	token := strings.Repeat("c", 64)
	id := keyFor(token)
	raw, err := json.Marshal(map[string]any{
		keyFor("second valid browser"): old("alice", policy, now.Add(time.Hour)),
		id:                             old("alice", policy, now.Add(time.Hour)),
		keyFor("expired"):              old("alice", policy, now.Add(-time.Hour)),
		keyFor("stale policy"):         old("alice", "previous policy", now.Add(time.Hour)),
		keyFor("other account"):        old("bob", policy, now.Add(time.Hour)),
	})
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(g.sessions.directory, browserSessionFile)
	if err = os.WriteFile(path, raw, 0600); err != nil {
		t.Fatal(err)
	}
	before, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	s, _, err := g.remembered(id, netip.MustParseAddr("192.0.2.4"), now, false, time.Hour)
	if err != nil || len(s.devices) != 2 {
		t.Fatalf("legacy read returned %d rows: %v", len(s.devices), err)
	}
	d := s.devices[0]
	if !d.Current || !d.Remembered || d.Active || d.Label != legacyDeviceLabel || d.SignedInAt != "" || d.ExpiresAt == "" {
		t.Fatalf("unexpected legacy row %#v", d)
	}
	p := loginPortal{gate: g, hostname: "portal.example.test", leaseTTL: time.Minute}
	csrf := &http.Cookie{Name: formCookie, Value: strings.Repeat("d", 48)}
	for _, method := range []string{"GET", "POST"} {
		form := url.Values{"action": {"resume"}, "csrf": {csrf.Value}}
		r := httptest.NewRequest(method, "https://portal.example.test/", strings.NewReader(form.Encode()))
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		r.Header.Set("User-Agent", "Mozilla/5.0 (Android) Firefox/137")
		r.AddCookie(&http.Cookie{Name: browserCookie, Value: token})
		r.AddCookie(csrf)
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Code != 200 || strings.Count(w.Body.String(), "Firefox on Android") != 1 || strings.Count(w.Body.String(), legacyDeviceLabel) != 1 {
			t.Fatalf("%s did not limit the live agent label to the current legacy browser", method)
		}
	}
	after, err := os.Stat(path)
	if err != nil || !os.SameFile(before, after) || after.ModTime() != before.ModTime() {
		t.Fatal("read rewrote saved sessions")
	}
}

func TestTemporaryDeviceRetentionAndExpiry(t *testing.T) {
	g, _ := sessionGate(t)
	now := time.Now()
	ip := netip.MustParseAddr("192.0.2.1")
	policy := g.policyStamp(keyFor("alice"))
	add := func(id int, expires time.Time) []portalDevice {
		b := signingBrowser{label: fmt.Sprintf("Device %d", id), formID: fmt.Sprint(id)}
		rows, ok := g.temporaryLogin(ip, "alice", policy, b, now, expires)
		if !ok {
			t.Fatal("temporary observation refused the lease")
		}
		return rows
	}
	for i := 0; i <= maxAccountBrowsers; i++ {
		rows := add(i, now.Add(time.Hour))
		if len(rows) > maxAccountBrowsers || !rows[0].Current || !rows[0].Active || rows[0].ExpiresAt == "" {
			t.Fatal("device view was not bounded or current")
		}
	}
	rows := add(maxAccountBrowsers, now.Add(time.Minute))
	if len(rows) != maxAccountBrowsers {
		t.Fatal("repeated form created a device row")
	}
	if err := g.disconnect(keyFor("alice")); err != nil {
		t.Fatal(err)
	}
	if rows = add(42, now.Add(time.Minute)); len(rows) != 1 {
		t.Fatal("an old temporary sign-in reappeared after disconnect and login")
	}
	later := now.Add(2 * time.Minute)
	g.pruneTemporaryLocked(later)
	if len(g.temporary) != 0 || len(g.devicesLocked("alice", policy, "", "", later)) != 0 {
		t.Fatal("expired temporary device remained visible")
	}
}
