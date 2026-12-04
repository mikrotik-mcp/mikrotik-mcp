package main

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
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

	"golang.org/x/net/html"
)

func allow(t *testing.T, dir, user string) string {
	t.Helper()
	path := filepath.Join(dir, "allow-"+keyFor(user))
	if err := os.WriteFile(path, nil, 0644); err != nil {
		t.Fatal(err)
	}
	return path
}
func assertRobots(t *testing.T, out *httptest.ResponseRecorder, htmlPage bool) {
	t.Helper()
	const directives = "noindex, nofollow, noarchive, nosnippet"
	if got := out.Header().Get("X-Robots-Tag"); got != directives {
		t.Fatalf("missing robots directives on HTTP %d", out.Code)
	}
	if htmlPage && !strings.Contains(out.Body.String(), `<meta name="robots" content="`+directives+`"`) {
		t.Fatal("HTML page missing robots metadata")
	}
	if htmlPage && out.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("sign-in, recovery and grant responses must not be cached")
	}
}

func TestLeaseUnionAndPolicyLoss(t *testing.T) {
	dir := t.TempDir()
	g := newGate(dir)
	ip := netip.MustParseAddr("192.0.2.1")
	now := time.Now()
	a := allow(t, dir, "Ali")
	b := allow(t, dir, "ali")
	if g.grant(ip, "ali", now.Add(time.Hour)) {
		t.Fatal("missing sentinel allowed grant")
	}
	sentinel := filepath.Join(dir, "policy-v1")
	if err := os.WriteFile(sentinel, nil, 0644); err != nil {
		t.Fatal(err)
	}
	for _, user := range []string{"Ali", "ali"} {
		if !g.grant(ip, user, now.Add(time.Hour)) {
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
	assertRobots(t, out, true)
	cookie := out.Result().Cookies()[0]
	form := url.Values{"username": {"alice"}, "password": {"good"}, "csrf": {cookie.Value}}
	post := httptest.NewRequest("POST", "https://portal.example.net/", strings.NewReader(form.Encode()))
	post.RemoteAddr = "192.0.2.1:2332"
	post.Header.Set("X-Forwarded-For", "192.0.2.2")
	post.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	post.AddCookie(cookie)
	out = httptest.NewRecorder()
	p.ServeHTTP(out, post)
	assertRobots(t, out, true)
	body, _ := io.ReadAll(out.Result().Body)
	if out.Code != http.StatusOK || !strings.Contains(string(body), "chatTLS=false") || !strings.Contains(string(body), "Open WhatsApp") || !strings.Contains(string(body), `id="install-app"`) {
		t.Fatalf("missing success link: %d", out.Code)
	}
	if !strings.Contains(string(body), ">192.0.2.1</code>") || strings.Contains(string(body), "192.0.2.2") {
		t.Fatal("receipt did not show the actual source of its IP grant")
	}
	if !g.activeLocked(netip.MustParseAddr("192.0.2.1"), time.Now()) || g.activeLocked(netip.MustParseAddr("192.0.2.2"), time.Now()) {
		t.Fatal("unexpected IP grant")
	}
	post = httptest.NewRequest("POST", "https://portal.example.net/?password=ignored", strings.NewReader(form.Encode()))
	out = httptest.NewRecorder()
	p.ServeHTTP(out, post)
	assertRobots(t, out, false)
	if out.Code != 404 {
		t.Fatal("query string accepted")
	}
}

func TestBrowserFormAndCSRFRecovery(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "policy-v1"), nil, 0644); err != nil {
		t.Fatal(err)
	}
	allow(t, dir, "alice")
	calls := 0
	p := loginPortal{gate: newGate(dir), hostname: "portal.example.net", slots: make(chan struct{}, 1), limits: make(map[netip.Addr]loginAttempt), login: func(context.Context, string, string) (time.Duration, error) {
		calls++
		return time.Hour, nil
	}}
	const origin = "https://portal.example.net:8443"
	request := func(method, from, token string, cookie *http.Cookie) *httptest.ResponseRecorder {
		form := url.Values{"username": {"alice"}, "password": {"private-test-password"}, "csrf": {token}}
		r := httptest.NewRequest(method, origin+"/", strings.NewReader(form.Encode()))
		r.Header.Set("Accept-Language", "fa")
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		if from != "" {
			r.Header.Set("Origin", from)
		}
		if cookie != nil {
			r.AddCookie(cookie)
		}
		out := httptest.NewRecorder()
		p.ServeHTTP(out, r)
		return out
	}
	formCookieFrom := func(out *httptest.ResponseRecorder) *http.Cookie {
		t.Helper()
		cookies := out.Result().Cookies()
		if len(cookies) != 1 || cookies[0].Name != formCookie || !cookies[0].Secure || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode || cookies[0].MaxAge != 600 {
			t.Fatal("expected a secure, short-lived form cookie")
		}
		if !strings.Contains(out.Body.String(), `name="csrf" value="`+cookies[0].Value+`"`) {
			t.Fatal("rendered token does not match cookie")
		}
		return cookies[0]
	}
	first := request(http.MethodGet, "", "", nil)
	if first.Header().Get("Referrer-Policy") != "same-origin" {
		t.Fatal("a native same-origin form submission must retain its origin")
	}
	cookie := formCookieFrom(first)
	second := formCookieFrom(request(http.MethodGet, "", "", cookie))
	if cookie.Value != second.Value {
		t.Fatal("opening a second tab invalidated the first form")
	}
	for _, tc := range []struct {
		name, origin, token string
		cookie              *http.Cookie
	}{
		{"missing cookie", origin, cookie.Value, nil},
		{"old tab token", origin, strings.Repeat("0", 48), cookie},
		{"missing origin and cookie", "", cookie.Value, nil},
		{"opaque origin", "null", cookie.Value, cookie},
		{"other origin", "https://outside.example", cookie.Value, cookie},
		{"different port", "https://portal.example.net", cookie.Value, cookie},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := calls
			out := request(http.MethodPost, tc.origin, tc.token, tc.cookie)
			assertRobots(t, out, true)
			body := out.Body.String()
			if out.Code != http.StatusForbidden || calls != before || !strings.Contains(body, "The sign-in form has been refreshed") || strings.Contains(body, "private-test-password") {
				t.Fatal("expected the English retry form before authentication")
			}
			retry := formCookieFrom(out)
			if tc.origin == origin && !strings.Contains(body, `value="alice"`) {
				t.Fatal("missing username on same-origin retry")
			}
			if tc.name == "missing cookie" {
				out = request(http.MethodPost, origin, retry.Value, retry)
				if out.Code != http.StatusOK || calls != before+1 || !strings.Contains(out.Body.String(), "Open WhatsApp") {
					t.Fatal("submission from the recovered form failed")
				}
			}
		})
	}
	for _, from := range []string{origin, ""} {
		before := calls
		out := request(http.MethodPost, from, cookie.Value, second)
		if out.Code != http.StatusOK || calls != before+1 || !strings.Contains(out.Body.String(), "Open WhatsApp") {
			t.Fatal("valid form did not open the WhatsApp receipt")
		}
		if len(out.Result().Cookies()) != 0 {
			t.Fatal("successful submission replaced the other tab's form cookie")
		}
	}
}

func TestPasswordManagerFieldsAndRevealPolicy(t *testing.T) {
	p := loginPortal{hostname: "portal.example.net"}
	out := httptest.NewRecorder()
	p.ServeHTTP(out, httptest.NewRequest(http.MethodGet, "https://portal.example.net/", nil))
	doc, err := html.Parse(out.Body)
	if err != nil {
		t.Fatal(err)
	}
	elements := make(map[string]map[string]string)
	var scripts int
	for node := range doc.Descendants() {
		if node.Type != html.ElementNode {
			continue
		}
		attrs := make(map[string]string)
		for _, a := range node.Attr {
			attrs[a.Key] = a.Val
		}
		elements[node.Data+"#"+attrs["id"]+attrs["for"]] = attrs
		if node.Data == "script" {
			scripts++
			sum := sha256.Sum256([]byte(node.FirstChild.Data))
			allowed := "script-src 'sha256-" + base64.StdEncoding.EncodeToString(sum[:]) + "';"
			if !strings.Contains(out.Header().Get("Content-Security-Policy"), allowed) {
				t.Fatalf("pin the rendered reveal script with %s", allowed)
			}
		}
	}
	if scripts != 1 {
		t.Fatalf("expected one reveal script, got %d", scripts)
	}
	for selector, want := range map[string]map[string]string{
		"form#":                  {"autocomplete": "on", "action": "/", "method": "post", "novalidate": ""},
		"label#username":         {"for": "username"},
		"label#password":         {"for": "password"},
		"input#username":         {"name": "username", "autocomplete": "username"},
		"input#password":         {"name": "password", "autocomplete": "current-password", "type": "password"},
		"p#username-error":       {"hidden": ""},
		"p#password-error":       {"hidden": ""},
		"button#toggle-password": {"type": "button", "aria-controls": "password", "aria-label": "Show password", "data-hide": "Hide password", "hidden": ""},
		"svg#":                   {"aria-hidden": "true", "focusable": "false"},
	} {
		for attr, value := range want {
			if got, ok := elements[selector][attr]; !ok || got != value {
				t.Errorf("%s must have %s=%q", selector, attr, value)
			}
		}
	}
}
