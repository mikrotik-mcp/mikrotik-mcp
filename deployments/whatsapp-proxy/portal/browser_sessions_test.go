package main

import (
	"bytes"
	"context"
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
		token, _, err := g.rememberLogin(a, "alice", policy, "", deadline, now.Add(time.Minute), signingBrowser{})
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
	token, _, err := g.rememberLogin(ip, "alice", g.policyStamp(userKey), "", now.Add(time.Hour), now.Add(time.Hour), signingBrowser{})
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
	if _, _, err := g.rememberLogin(ip, "alice", g.policyStamp(keyFor("alice")), "", now.Add(time.Hour), now.Add(time.Hour), signingBrowser{}); err == nil || g.activeLocked(ip, now) {
		t.Fatal("granted access using an unrecorded token")
	}
}

func TestPortalRememberedNetworkActions(t *testing.T) {
	g, _ := sessionGate(t)
	calls := 0
	p := loginPortal{gate: g, hostname: "portal.example.test", leaseTTL: time.Minute, slots: make(chan struct{}, 1), limits: make(map[netip.Addr]loginAttempt), login: func(context.Context, string, string) (time.Duration, error) { calls++; return time.Hour, nil }}
	const origin = "https://portal.example.test"
	a, b := netip.MustParseAddr("192.0.2.1"), netip.MustParseAddr("192.0.2.2")
	request := func(method string, ip netip.Addr, form url.Values, cookies ...*http.Cookie) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, origin+"/", strings.NewReader(form.Encode()))
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		r.Header.Set("Origin", origin)
		r.RemoteAddr = netip.AddrPortFrom(ip, 40000).String()
		for _, c := range cookies {
			r.AddCookie(c)
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		return w
	}
	csrf := request("GET", a, nil).Result().Cookies()[0]
	form := url.Values{"csrf": {csrf.Value}, "username": {"alice"}, "password": {"temporary-test-only"}, "remember": {"1"}}
	signed := request("POST", a, form, csrf)
	if signed.Code != 200 {
		t.Fatalf("HTTP %d on sign-in", signed.Code)
	}
	remember := signed.Result().Cookies()[0]
	if remember.Name != browserCookie || calls != 1 {
		t.Fatal("missing remembered login")
	}
	change := request("GET", b, nil, remember)
	if change.Code != 200 || !strings.Contains(change.Body.String(), `value="resume"`) || g.activeLocked(b, time.Now()) {
		t.Fatal("expected read-only network confirmation")
	}
	post := url.Values{"action": {"resume"}, "csrf": {"expired-csrf"}}
	expired := request("POST", b, post, remember)
	if expired.Code != 303 || g.activeLocked(b, time.Now()) {
		t.Fatal("stale tab submitted a grant instead of recovering")
	}
	post.Set("csrf", csrf.Value)
	if result := request("POST", b, post, csrf, remember); result.Code != 200 || !g.activeLocked(b, time.Now()) || g.activeLocked(a, time.Now()) || calls != 1 {
		t.Fatal("failed to move remembered network without RADIUS credentials")
	}
	if result := request("GET", b, nil, remember); !strings.Contains(result.Body.String(), "Open WhatsApp") {
		t.Fatal("reopening an authorized IP should show its receipt")
	}
	post.Set("action", "logout")
	if result := request("POST", b, post, csrf, remember); result.Code != 303 || g.activeLocked(b, time.Now()) {
		t.Fatal("logout retained access")
	}
	post.Set("action", "resume")
	if result := request("POST", a, post, csrf, remember); result.Code != 403 || g.activeLocked(a, time.Now()) {
		t.Fatal("logged-out token remained usable")
	}
	form.Del("remember")
	temporary := request("POST", a, form, csrf)
	if temporary.Code != 200 || len(temporary.Result().Cookies()) != 0 || !g.activeLocked(a, time.Now()) || calls != 2 {
		t.Fatal("opt-out did not produce only a temporary grant")
	}
}

func TestBrowserSessionLimits(t *testing.T) {
	g, _ := sessionGate(t)
	key := keyFor("alice")
	policy := g.policyStamp(key)
	now := time.Now()
	a, b := netip.MustParseAddr("192.0.2.1"), netip.MustParseAddr("192.0.2.2")
	signin := func() string {
		t.Helper()
		token, _, err := g.rememberLogin(a, "alice", policy, "", now.Add(time.Hour), now.Add(time.Minute), signingBrowser{})
		if err != nil {
			t.Fatal(err)
		}
		return keyFor(token)
	}
	first := signin()
	for i := 1; i < maxAccountBrowsers; i++ {
		signin()
	}
	if _, _, err := g.rememberLogin(b, "alice", policy, "", now.Add(time.Hour), now.Add(time.Minute), signingBrowser{}); err != errRememberCapacity || g.activeLocked(b, now) {
		t.Fatal("account cap was not isolated from network grants")
	}
	s := g.sessions.records[first]
	s.Expires = now.Add(-time.Hour)
	g.sessions.records[first] = s
	id := signin()
	s = g.sessions.records[id]
	s.Policy = "revoked grant generation"
	g.sessions.records[id] = s
	fresh := signin()
	if _, ok := g.sessions.records[id]; ok {
		t.Fatal("stale policy counted against device limit")
	}
	p := loginPortal{gate: g, hostname: "portal.example.test", leaseTTL: time.Minute, slots: make(chan struct{}, 1), limits: make(map[netip.Addr]loginAttempt), login: func(context.Context, string, string) (time.Duration, error) { return time.Hour, nil }}
	form := url.Values{"csrf": {strings.Repeat("a", 48)}, "username": {"alice"}, "password": {"test"}, "remember": {"1"}}
	r := httptest.NewRequest("POST", "https://portal.example.test/", strings.NewReader(form.Encode()))
	r.RemoteAddr = netip.AddrPortFrom(b, 40000).String()
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.AddCookie(&http.Cookie{Name: formCookie, Value: form.Get("csrf")})
	w := httptest.NewRecorder()
	p.ServeHTTP(w, r)
	if w.Code != 200 || !g.activeLocked(b, now) || len(w.Result().Cookies()) != 0 || len(g.sessions.records) != maxAccountBrowsers {
		t.Fatal("capped account lost ordinary login or was issued extra token")
	}
	third := netip.MustParseAddr("198.51.100.1")
	for i := 2; len(g.leases) < 1024; i++ {
		ip := netip.AddrFrom4([4]byte{10, 0, byte(i >> 8), byte(i)})
		g.leases[ip] = grantSet{key: {username: "alice", policy: policy, owners: map[string]time.Time{"": now.Add(time.Hour)}}}
	}
	if _, _, err := g.remembered(fresh, third, now, true, time.Hour); err == nil || !g.activeLocked(a, now) {
		t.Fatal("transfer evicted another device or disrupted the previous grant")
	}
	for owner := range g.leases[a][key].owners {
		if owner != fresh {
			delete(g.leases[a][key].owners, owner)
		}
	}
	if _, _, err := g.remembered(fresh, third, now, true, time.Hour); err != nil || len(g.leases) != 1024 || g.activeLocked(a, now) || !g.activeLocked(third, now) {
		t.Fatal("exclusive move failed at IP capacity")
	}
}

func TestRememberedDisconnectRetriesPersistence(t *testing.T) {
	g, _ := sessionGate(t)
	ip := netip.MustParseAddr("192.0.2.1")
	now := time.Now()
	user := keyFor("alice")
	token, _, err := g.rememberLogin(ip, "alice", g.policyStamp(user), "", now.Add(time.Hour), now.Add(time.Minute), signingBrowser{})
	if err != nil {
		t.Fatal(err)
	}
	dir := g.sessions.directory
	g.sessions.directory = filepath.Join(dir, "missing")
	if err = g.disconnect(user); err == nil || g.activeLocked(ip, now) {
		t.Fatal("disconnect acknowledged a failed commit or kept its IP grant")
	}
	if _, _, err = g.remembered(keyFor(token), ip, now, true, time.Minute); err == nil || g.activeLocked(ip, now) {
		t.Fatal("uncommitted revocation permitted reactivation")
	}
	g.sessions.directory = dir
	if err = g.disconnect(user); err != nil {
		t.Fatal(err)
	}
	g.sessions = &browserSessions{directory: dir}
	if session, _, err := g.remembered(keyFor(token), ip, now, true, time.Minute); err != nil || session.Username != "" {
		t.Fatal("retry did not persist revocation")
	}
}

func TestRememberedBrowsersBehindOneNATKeepPasswordBudget(t *testing.T) {
	g, _ := sessionGate(t)
	calls := 0
	p := loginPortal{gate: g, hostname: "portal.example.test", leaseTTL: time.Minute, slots: make(chan struct{}, 1), limits: make(map[netip.Addr]loginAttempt), login: func(context.Context, string, string) (time.Duration, error) { calls++; return time.Hour, nil }}
	oldIP, carrierIP := netip.MustParseAddr("192.0.2.1"), netip.MustParseAddr("198.51.100.1")
	now := time.Now()
	csrf := strings.Repeat("a", 48)
	post := func(form url.Values, token string) int {
		t.Helper()
		form.Set("csrf", csrf)
		r := httptest.NewRequest("POST", "https://portal.example.test/", strings.NewReader(form.Encode()))
		r.RemoteAddr = netip.AddrPortFrom(carrierIP, 44321).String()
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		r.AddCookie(&http.Cookie{Name: formCookie, Value: csrf})
		if token != "" {
			r.AddCookie(&http.Cookie{Name: browserCookie, Value: token})
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		return w.Code
	}
	for i := 0; i < 8; i++ {
		token, _, err := g.rememberLogin(oldIP, "alice", g.policyStamp(keyFor("alice")), "", now.Add(time.Hour), now.Add(time.Minute), signingBrowser{})
		if err != nil {
			t.Fatal(err)
		}
		if status := post(url.Values{"action": {"resume"}}, token); status != http.StatusOK {
			t.Fatalf("browser %d got HTTP %d on a shared NAT", i, status)
		}
	}
	if calls != 0 || p.limits[carrierIP].count != 0 {
		t.Fatal("remembered sessions consumed the password login budget")
	}
	for i := 0; i < 7; i++ {
		want := http.StatusOK
		if i == 6 {
			want = http.StatusTooManyRequests
		}
		if status := post(url.Values{"username": {"alice"}, "password": {"test"}}, ""); status != want {
			t.Fatalf("attempt %d got HTTP %d", i, status)
		}
	}
	if calls != 6 {
		t.Fatal("incorrect RADIUS request count")
	}
}
