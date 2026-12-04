package main

import (
	"context"
	"io"
	"net/http"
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
