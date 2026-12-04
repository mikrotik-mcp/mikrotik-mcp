package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestNetworkStatusAndClickTransfer(t *testing.T) {
	g, policyFile := sessionGate(t)
	a, b, c := netip.MustParseAddr("192.0.2.1"), netip.MustParseAddr("198.51.100.2"), netip.MustParseAddr("203.0.113.3")
	now := time.Now()
	deadline := now.Add(5 * time.Minute)
	username, key := "alice", keyFor("alice")
	token, _, err := g.rememberLogin(a, username, g.policyStamp(key), "", deadline, now.Add(time.Minute), signingBrowser{})
	if err != nil {
		t.Fatal(err)
	}
	p := loginPortal{gate: g, hostname: "portal.example.net", leaseTTL: time.Hour}
	const origin = "https://portal.example.net:8443"
	status := func(ip netip.Addr, token string) (networkState, *http.Cookie) {
		t.Helper()
		r := httptest.NewRequest("GET", origin+"/network-status", nil)
		r.RemoteAddr = netip.AddrPortFrom(ip, 54321).String()
		r.Header.Set("X-Forwarded-For", a.String())
		r.Header.Set("Sec-Fetch-Site", "same-origin")
		r.AddCookie(&http.Cookie{Name: browserCookie, Value: token})
		r.AddCookie(&http.Cookie{Name: formCookie, Value: strings.Repeat("a", 48)})
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		var s networkState
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &s) != nil || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("unexpected status reply: %d", w.Code)
		}
		var cookie *http.Cookie
		for _, k := range w.Result().Cookies() {
			if k.Name != renewCookie || !k.HttpOnly || !k.Secure || k.Domain != "" || k.Path != "/" || k.SameSite != http.SameSiteStrictMode || k.Value != s.CSRF {
				t.Fatal("wrong portal cookie modified by polling")
			}
			cookie = k
		}
		if s.State == "changed" {
			if !hexToken(s.ChangeID, 32) || !hexToken(s.CSRF, 48) || cookie == nil {
				t.Fatal("invalid challenge")
			}
		} else if s.ChangeID != "" || s.CSRF != "" || cookie != nil {
			t.Fatal("unexpected challenge for unchanged status")
		}
		return s, cookie
	}
	renew := func(ip netip.Addr, token string, proof networkProof, cookie *http.Cookie, originHeader string) int {
		t.Helper()
		raw, _ := json.Marshal(proof)
		r := httptest.NewRequest("POST", origin+"/network-renew", bytes.NewReader(raw))
		r.RemoteAddr = netip.AddrPortFrom(ip, 54321).String()
		r.Header.Set("Origin", originHeader)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Forwarded-For", b.String())
		r.AddCookie(&http.Cookie{Name: browserCookie, Value: token})
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("cacheable renewal")
		}
		if w.Code == 200 && strings.TrimSpace(w.Body.String()) != "{\"state\":\"current\"}" {
			t.Fatal("unexpected renewal receipt")
		}
		return w.Code
	}
	if s, _ := status(a, ""); s.State != "signed-out" {
		t.Fatal("missing remembered session recognized")
	}
	if s, _ := status(a, token); s.State != "current" {
		t.Fatal("active owned lease missing")
	}
	before, _ := os.ReadFile(filepath.Join(g.sessions.directory, browserSessionFile))
	s, cookie := status(b, token)
	if again, _ := status(b, token); s.Reason != "network-changed" || again != s {
		t.Fatal("same network changed its challenge")
	}
	if other, _ := status(c, token); other.ChangeID == s.ChangeID {
		t.Fatal("two peers shared a change ID")
	}
	if renew(c, token, s.networkProof, cookie, origin) != 409 {
		t.Fatal("stale click granted a different peer")
	}
	next, ck := status(b, token)
	if next.ChangeID == s.ChangeID || renew(b, token, s.networkProof, cookie, origin) != 409 {
		t.Fatal("returning to a network replayed an old notification")
	}
	if renew(b, token, next.networkProof, ck, "") != 403 || renew(b, token, next.networkProof, ck, "https://other.invalid") != 403 || renew(b, token, next.networkProof, nil, origin) != 403 {
		t.Fatal("origin and CSRF cookie must both be verified")
	}
	allow(t, g.directory, "bob")
	foreignToken, _, err := g.rememberLogin(a, "bob", g.policyStamp(keyFor("bob")), "", deadline, now.Add(time.Minute), signingBrowser{})
	if err != nil {
		t.Fatal(err)
	}
	if renew(b, foreignToken, next.networkProof, ck, origin) != 409 {
		t.Fatal("another remembered browser reused a challenge")
	}
	if err := g.forgetBrowser(keyFor(foreignToken)); err != nil {
		t.Fatal(err)
	}
	after, _ := os.ReadFile(filepath.Join(g.sessions.directory, browserSessionFile))
	if !bytes.Equal(before, after) || !g.activeLocked(a, now) || g.activeLocked(b, now) || g.activeLocked(c, now) {
		t.Fatal("polling or rejected clicks changed authorization")
	}
	if renew(b, token, next.networkProof, ck, origin) != 200 || g.activeLocked(a, now) || !g.activeLocked(b, now) {
		t.Fatal("valid click did not move only the original lease")
	}
	if end := g.leases[b][key].owners[keyFor(token)]; !end.Equal(deadline) {
		t.Fatal("extended original RADIUS authorization deadline")
	}
	if s, _ := status(b, token); s.State != "current" || renew(b, token, next.networkProof, ck, origin) != 409 {
		t.Fatal("replayed click extended the new lease")
	}
	g.leases[b][key].owners[keyFor(token)] = now.Add(-time.Second)
	if s, _ := status(b, token); s.Reason != "lease-expired" {
		t.Fatal("same-IP lease expiry looked like an IP change")
	}
	restarted := newGate(g.directory)
	restarted.sessions = &browserSessions{directory: g.sessions.directory}
	p.gate = restarted
	s, cookie = status(c, token)
	if s.Reason != "lease-missing" {
		t.Fatal("restart manufactured a previous IP")
	}
	if expired, err := restarted.browserNetwork(keyFor(token), c, deadline, time.Hour, &s.networkProof); err != nil || expired.State != "signed-out" || len(restarted.leases) != 0 {
		t.Fatal("a pending notification outlived its RADIUS deadline")
	}
	if err := os.Remove(policyFile); err != nil {
		t.Fatal(err)
	}
	if renew(c, token, s.networkProof, cookie, origin) != 401 {
		t.Fatal("revoked policy allowed a pending renewal")
	}
	if s, _ := status(c, token); s.State != "signed-out" {
		t.Fatal("revoked account remained remembered")
	}
}

func TestNetworkRequestBoundaries(t *testing.T) {
	const origin = "https://portal.example.net"
	g, _ := sessionGate(t)
	p := loginPortal{gate: g, hostname: "portal.example.net", leaseTTL: time.Hour}
	for _, tc := range []struct {
		path, method, site, content, body string
		status                            int
	}{
		{"/network-status", "POST", "same-origin", "", "", 405},
		{"/network-renew", "GET", "same-origin", "", "", 405},
		{"/network-status", "GET", "cross-site", "", "", 403},
		{"/network-renew", "POST", "same-site", "application/json", "{}", 403},
		{"/network-renew?ip=192.0.2.2", "POST", "same-origin", "application/json", "{}", 404},
		{"/network-renew", "POST", "same-origin", "text/plain", "{}", 415},
		{"/network-renew", "POST", "same-origin", "application/json", `{"ip":"192.0.2.2"}`, 400},
		{"/network-renew", "POST", "same-origin", "application/json", `{"changeId":"` + strings.Repeat("a", 32) + `"} {}`, 400},
		{"/network-renew", "POST", "same-origin", "application/json", strings.Repeat(" ", 1024) + "{}", 400},
	} {
		r := httptest.NewRequest(tc.method, origin+tc.path, strings.NewReader(tc.body))
		r.Header.Set("Origin", origin)
		r.Header.Set("Sec-Fetch-Site", tc.site)
		r.Header.Set("Content-Type", tc.content)
		r.AddCookie(&http.Cookie{Name: browserCookie, Value: strings.Repeat("a", 64)})
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Code != tc.status {
			t.Errorf("%s %s expected %d, got %d", tc.method, tc.path, tc.status, w.Code)
		}
		if w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Fatal("exposed network response")
		}
	}
}
