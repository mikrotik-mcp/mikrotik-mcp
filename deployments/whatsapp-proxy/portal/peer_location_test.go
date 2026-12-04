package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type locationTransport func(*http.Request) (*http.Response, error)

func (fn locationTransport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func locationResponse(status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}
}

func TestPortalUsesOnlyItsSocketPeerForLocation(t *testing.T) {
	const origin = "https://portal.example.net"
	p := loginPortal{hostname: "portal.example.net", locations: newPeerLocations()}
	calls := 0
	p.locations.client.Transport = locationTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.URL.String() != "https://ipu.revue.ir/8.8.8.8/json" || req.Header.Get("Accept-Language") != "en" {
			t.Fatalf("unexpected lookup %v", req.URL)
		}
		for _, name := range []string{"Cookie", "Authorization", "X-Forwarded-For", "Forwarded", "Origin", "Referer"} {
			if req.Header.Get(name) != "" {
				t.Fatalf("unexpected outgoing %s header", name)
			}
		}
		return locationResponse(200, `{"ip":"8.8.8.8","city":"Mountain View","country":"United States"}`), nil
	})
	request := func(method, url, peer string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, url, nil)
		r.RemoteAddr = peer
		r.Header.Set("X-Forwarded-For", "1.1.1.1")
		r.Header.Set("Forwarded", "for=1.1.1.1")
		r.Header.Set("Authorization", "test-only")
		r.Header.Set("Cookie", "ignored=test")
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		return w
	}
	const peer = "[::ffff:8.8.8.8]:2121"
	if got := request("GET", origin+"/", peer); got.Code != 200 || calls != 0 || !strings.Contains(got.Body.String(), ">8.8.8.8</code>") {
		t.Fatal("the form must show the normalized peer immediately without a provider call")
	}
	for _, invalid := range []string{origin + "/client-location?ip=1.1.1.1", "https://invalid.example/client-location"} {
		if got := request("GET", invalid, peer); got.Code != 404 {
			t.Errorf("unexpected status for disallowed target: %d", got.Code)
		}
	}
	if got := request("POST", origin+"/client-location", peer); got.Code != 405 || calls != 0 {
		t.Fatal("unsupported requests must not trigger lookups")
	}
	for i := 0; i < 2; i++ {
		got := request("GET", origin+"/client-location", peer)
		var data peerLocation
		if got.Code != 200 || got.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(got.Body.Bytes(), &data) != nil ||
			data != (peerLocation{IP: "8.8.8.8", City: "Mountain View", Country: "United States"}) || calls != 1 {
			t.Fatalf("unexpected response %d: %+v, lookups %d", got.Code, data, calls)
		}
	}
	for _, ip := range []string{"127.0.0.1", "10.1.2.3", "100.64.1.7", "192.0.2.1", "198.18.1.1", "169.254.1.2", "224.1.2.3", "::1", "2001:db8::1", "fd00::1", "fe80::1"} {
		peer := netip.AddrPortFrom(netip.MustParseAddr(ip), 2345)
		got := request("GET", origin+"/client-location", peer.String())
		var data peerLocation
		if got.Code != 200 || json.Unmarshal(got.Body.Bytes(), &data) != nil || data != (peerLocation{IP: ip}) || calls != 1 {
			t.Errorf("non-public peer %s received %+v, lookups %d", ip, data, calls)
		}
	}
}

func TestLocationProviderPartialResultsAndFailure(t *testing.T) {
	const ip = "2606:4700:4700::1111"
	peer := netip.MustParseAddr(ip)
	for _, tc := range []struct {
		name, body, city, country string
		status                    int
	}{
		{"IPv6 equivalent spelling", `{"ip":"2606:4700:4700:0:0:0:0:1111","city":null,"country":"  Australia "}`, "", "Australia", 200},
		{"city only", `{"ip":"2606:4700:4700::1111","city":"Sydney","country":null}`, "Sydney", "", 200},
		{"different address", `{"ip":"8.8.8.8","city":"Wrong City","country":"Wrong Country"}`, "", "", 200},
		{"missing address", `{"city":"Wrong City"}`, "", "", 200},
		{"malformed", `[]`, "", "", 200},
		{"too large", strings.Repeat("x", 16385), "", "", 200},
		{"rate limit", "", "", "", 429},
		{"redirect", "", "", "", 302},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := newPeerLocations()
			calls := 0
			s.client.Transport = locationTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.URL.String() != "https://ipu.revue.ir/"+ip+"/json" {
					t.Fatal("lookup followed redirect or queried a different peer")
				}
				resp := locationResponse(tc.status, tc.body)
				if tc.status == 302 {
					resp.Header.Set("Location", "https://other.invalid/")
				}
				return resp, nil
			})
			for i := 0; i < 2; i++ {
				if got := s.lookup(context.Background(), peer); got != (peerLocation{IP: ip, City: tc.city, Country: tc.country}) || calls != 1 {
					t.Fatalf("unexpected lookup %+v, calls %d", got, calls)
				}
			}
		})
	}
}

func TestLocationDescribesPublicSocketPeerEvenWithoutGeography(t *testing.T) {
	p := loginPortal{hostname: "portal.example.net", locations: newPeerLocations()}
	calls := 0
	p.locations.client.Transport = locationTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		deadline, ok := req.Context().Deadline()
		if !ok || time.Until(deadline) <= 2*time.Second || time.Until(deadline) >= 12*time.Second {
			t.Fatal("lookup needs a bounded cold handshake budget within the portal response timeout")
		}
		return locationResponse(200, `{"ip":"8.8.8.8","city":null,"country":null,"publicPeer":false}`), nil
	})
	for _, tc := range []struct {
		peer   string
		public bool
	}{
		{"8.8.8.8", true},
		{"10.1.2.3", false},
		{"100.64.1.7", false},
	} {
		r := httptest.NewRequest(http.MethodGet, "https://portal.example.net/client-location", nil)
		r.RemoteAddr = netip.AddrPortFrom(netip.MustParseAddr(tc.peer), 1234).String()
		r.Header.Set("X-Forwarded-For", "1.1.1.1")
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		var data struct {
			peerLocation
			PublicPeer *bool `json:"publicPeer"`
		}
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &data) != nil ||
			data.peerLocation != (peerLocation{IP: tc.peer}) || data.PublicPeer == nil || *data.PublicPeer != tc.public {
			t.Fatalf("unexpected scope or geography for socket peer %s", tc.peer)
		}
	}
	if calls != 1 {
		t.Fatalf("looked up a nonpublic peer: %d requests", calls)
	}
}

func TestPublicLocationOnlyDisplaysAValidatedBrowserReport(t *testing.T) {
	const origin = "https://portal.example.net:8443"
	const body = `{"ip":"::ffff:8.8.8.8"}`
	g := newGate(t.TempDir())
	p := loginPortal{hostname: "portal.example.net", locations: newPeerLocations(), gate: g}
	calls := 0
	p.locations.client.Transport = locationTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.String() != "https://ipu.revue.ir/8.8.8.8/json" || r.Header.Get("Cookie") != "" || r.Header.Get("X-Forwarded-For") != "" || r.Header.Get("Origin") != "" {
			t.Fatal("invalid provider request")
		}
		return locationResponse(200, `{"ip":"8.8.8.8","city":"Mountain View","country":"United States"}`), nil
	})
	request := func(method, path, peer, originValue, site, content, payload string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, origin+path, strings.NewReader(payload))
		req.RemoteAddr = netip.AddrPortFrom(netip.MustParseAddr(peer), 1234).String()
		req.Header.Set("Origin", originValue)
		req.Header.Set("Sec-Fetch-Site", site)
		req.Header.Set("Content-Type", content)
		req.Header.Set("X-Forwarded-For", "8.8.8.8")
		req.Header.Set("Cookie", "test=ignored")
		w := httptest.NewRecorder()
		p.ServeHTTP(w, req)
		return w
	}
	for _, tc := range []struct {
		method, path, peer, origin, site, ctype, payload string
		code                                             int
	}{
		{"GET", "/public-location", "10.0.0.1", origin, "same-origin", "application/json", body, 405},
		{"POST", "/public-location?ip=8.8.8.8", "10.0.0.1", origin, "same-origin", "application/json", body, 404},
		{"POST", "/public-location", "10.0.0.1", "", "", "application/json", body, 403},
		{"POST", "/public-location", "10.0.0.1", "null", "same-origin", "application/json", body, 403},
		{"POST", "/public-location", "10.0.0.1", "https://other.invalid", "same-origin", "application/json", body, 403},
		{"POST", "/public-location", "10.0.0.1", origin, "same-site", "application/json", body, 403},
		{"POST", "/public-location", "8.8.4.4", origin, "same-origin", "application/json", body, 409},
		{"POST", "/public-location", "10.0.0.1", origin, "same-origin", "text/plain", body, 415},
	} {
		if w := request(tc.method, tc.path, tc.peer, tc.origin, tc.site, tc.ctype, tc.payload); w.Code != tc.code {
			t.Fatalf("%s %s expected %d, got %d", tc.method, tc.path, tc.code, w.Code)
		}
	}
	valid := func(peer, payload string) *httptest.ResponseRecorder {
		return request("POST", "/public-location", peer, origin, "same-origin", "application/json", payload)
	}
	for _, invalid := range []string{
		`{}`, `null`, `{"IP":"8.8.8.8"}`, `{"ip":"8.8.8.8","extra":"data"}`, body + " {}",
		strings.Repeat(" ", 256) + body, `{"ip":"example.org"}`, `{"ip":"http://8.8.8.8/"}`,
		`{"ip":"::ffff:127.0.0.1"}`, `{"ip":"192.168.0.1"}`, `{"ip":"100.64.0.1"}`,
		`{"ip":"203.0.113.1"}`, `{"ip":"fe80::1%eth0"}`, `{"ip":"2606:4700:4700::1111%eth0"}`,
	} {
		if w := valid("10.0.0.1", invalid); w.Code != 400 {
			t.Fatalf("invalid input accepted (%d)", w.Code)
		}
	}
	if calls != 0 {
		t.Fatal("invalid request contacted IPU")
	}
	for i := 0; i < maxPublicLocationReports+2; i++ {
		w := valid("10.0.0.1", body)
		var data map[string]string
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &data) != nil || len(data) != 3 || data["ip"] != "8.8.8.8" || data["city"] != "Mountain View" || data["country"] != "United States" ||
			w.Header().Get("Cache-Control") != "no-store" || len(w.Result().Cookies()) != 0 {
			t.Fatal("invalid display response")
		}
	}
	reporter := netip.MustParseAddr("10.0.0.1")
	for i := 1; i < maxPublicLocationReports; i++ {
		if !p.locations.admitReport(reporter, netip.MustParseAddr("1.1.1.1"), time.Now()) {
			t.Fatal("cached requests exhausted the shared peer's quota")
		}
	}
	if w := valid("10.0.0.1", `{"ip":"1.1.1.1"}`); w.Code != 429 || w.Header().Get("Retry-After") == "" {
		t.Fatal("per-peer throttle missing")
	}
	if w := valid("100.64.0.1", body); w.Code != 200 {
		t.Fatal("throttled an independent peer")
	}
	if calls != 1 {
		t.Fatal("bounded cache or rate limit bypassed")
	}
	w := request("GET", "/client-location", "10.0.0.1", origin, "same-origin", "", "")
	var socket peerLocation
	if json.Unmarshal(w.Body.Bytes(), &socket) != nil || socket != (peerLocation{IP: "10.0.0.1"}) || len(g.leases) != 0 || g.sessions != nil || p.limits != nil {
		t.Fatal("browser report affected the socket peer, login budget or authorization state")
	}
}

func TestPublicLocationReportWindowIsBounded(t *testing.T) {
	locations := newPeerLocations()
	peer := netip.MustParseAddr("10.0.0.1")
	reported := netip.MustParseAddr("1.1.1.1")
	now := time.Now()
	for i := 0; i < maxLocationReporters; i++ {
		if !locations.admitReport(peer, reported, now) {
			t.Fatal("valid reporter rejected before limit")
		}
		peer = peer.Next()
	}
	if locations.admitReport(peer, reported, now) || !locations.admitReport(peer, reported, now.Add(time.Minute)) || len(locations.reports) != 1 {
		t.Fatal("reporter tracking exceeded its window or did not expire")
	}
}

func TestLocationConcurrencyBoundAndDuplicateLookup(t *testing.T) {
	s := newPeerLocations()
	var calls atomic.Int32
	started := make(chan struct{}, maxLocationRequests)
	release := make(chan struct{})
	s.client.Transport = locationTransport(func(r *http.Request) (*http.Response, error) {
		calls.Add(1)
		started <- struct{}{}
		<-release
		peer := strings.Split(r.URL.Path, "/")[1]
		return locationResponse(200, `{"ip":"`+peer+`","city":"Test"}`), nil
	})
	peer := netip.MustParseAddr("8.8.4.4")
	ips := peer
	done := make(chan peerLocation, maxLocationRequests+1)
	for i := 0; i < maxLocationRequests; i++ {
		go func(ip netip.Addr) { done <- s.lookup(context.Background(), ip) }(ips)
		<-started
		ips = ips.Next()
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if got := s.lookup(ctx, peer); got != (peerLocation{IP: peer.String()}) {
		t.Fatal("a cancelled waiter must not block")
	}
	go func() { done <- s.lookup(context.Background(), peer) }()
	excess := s.lookup(context.Background(), ips)
	close(release)
	if excess != (peerLocation{IP: ips.String()}) {
		t.Fatal("a saturated service must return only the new address")
	}
	for i := 0; i <= maxLocationRequests; i++ {
		if got := <-done; got.City != "Test" {
			t.Fatal("concurrent caller lost the location")
		}
	}
	if int(calls.Load()) != maxLocationRequests {
		t.Fatalf("duplicate lookup, requests %d", calls.Load())
	}
	s.entries[peer].expires = time.Now().Add(-time.Minute)
	if got := s.lookup(context.Background(), peer); got.City != "Test" || int(calls.Load()) != maxLocationRequests+1 {
		t.Fatal("expired cache entry was not refreshed")
	}
}
