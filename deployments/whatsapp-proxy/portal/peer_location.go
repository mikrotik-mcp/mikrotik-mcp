package main

import (
	"context"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
	"unicode"
)

type peerLocation struct {
	IP      string `json:"ip"`
	City    string `json:"city"`
	Country string `json:"country"`
}

func writePeerLocation(w http.ResponseWriter, peer netip.Addr, location peerLocation) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(struct {
		peerLocation
		PublicPeer bool `json:"publicPeer"`
	}{location, geographicPeer(peer.Unmap())})
}

// IsGlobalUnicast also accepts private, documentation and some special-use ranges.
var nonGeographicRanges = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("192.88.99.0/24"), netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"), netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("2001::/23"), netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"), netip.MustParsePrefix("3fff::/20"),
}
var globalIPv6Space = netip.MustParsePrefix("2000::/3")

func geographicPeer(ip netip.Addr) bool {
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.Zone() != "" || ip.Is6() && !globalIPv6Space.Contains(ip) {
		return false
	}
	for _, block := range nonGeographicRanges {
		if block.Contains(ip) {
			return false
		}
	}
	return true
}

const (
	maxLocationRequests      = 4
	maxCachedLocations       = 256
	maxLocationReporters     = 256
	maxPublicLocationReports = 6 // Per socket peer per minute.
)

type locationEntry struct {
	result  peerLocation
	expires time.Time
	ready   chan struct{} // Non-nil while this address has a lookup in progress.
}

type peerLocations struct {
	client       *http.Client
	mu           sync.Mutex
	entries      map[netip.Addr]*locationEntry
	pending      int
	reportWindow time.Time
	reports      map[netip.Addr]int
}

func newPeerLocations() *peerLocations {
	return &peerLocations{
		client: &http.Client{
			Timeout:       6 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
			Transport: &http.Transport{
				MaxConnsPerHost: maxLocationRequests, MaxIdleConnsPerHost: maxLocationRequests,
				IdleConnTimeout: time.Minute, ForceAttemptHTTP2: true,
			},
		},
		entries: make(map[netip.Addr]*locationEntry),
		reports: make(map[netip.Addr]int),
	}
}

func (s *peerLocations) admitReport(peer, reported netip.Addr, now time.Time) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	// Browsers behind one NAT often report the same address. Serving its
	// cached or in-flight lookup does not consume another upstream request.
	if entry := s.entries[reported]; entry != nil && (entry.ready != nil || now.Before(entry.expires)) {
		return true
	}
	if now.Sub(s.reportWindow) >= time.Minute {
		clear(s.reports)
		s.reportWindow = now
	}
	count := s.reports[peer]
	if count >= maxPublicLocationReports || (count == 0 && len(s.reports) >= maxLocationReporters) {
		return false
	}
	s.reports[peer] = count + 1
	return true
}

// Only the portal display uses this browser-reported address. Access grants
// and remembered sessions continue to use the incoming connection's peer.
func (s *peerLocations) publicLocation(w http.ResponseWriter, r *http.Request, peer netip.Addr) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		http.Error(w, "POST required", http.StatusMethodNotAllowed)
		return
	}
	site := r.Header.Get("Sec-Fetch-Site")
	if !strings.EqualFold(r.Header.Get("Origin"), "https://"+r.Host) || (site != "" && site != "same-origin") {
		http.Error(w, "Same-origin request required", http.StatusForbidden)
		return
	}
	if geographicPeer(peer) {
		http.Error(w, "Refresh the client location", http.StatusConflict)
		return
	}
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		http.Error(w, "JSON request required", http.StatusUnsupportedMediaType)
		return
	}
	var report map[string]string
	r.Body = http.MaxBytesReader(w, r.Body, 256)
	dec := json.NewDecoder(r.Body)
	if dec.Decode(&report) != nil || dec.Decode(new(any)) != io.EOF || len(report) != 1 {
		http.Error(w, "Invalid location request", http.StatusBadRequest)
		return
	}
	ip, err := netip.ParseAddr(report["ip"])
	if err != nil || ip.Zone() != "" || !geographicPeer(ip.Unmap()) {
		http.Error(w, "A public IP address is required", http.StatusBadRequest)
		return
	}
	if s == nil {
		http.Error(w, "Location unavailable", http.StatusServiceUnavailable)
		return
	}
	if !s.admitReport(peer, ip.Unmap(), time.Now()) {
		w.Header().Set("Retry-After", "60")
		http.Error(w, "Too many location requests", http.StatusTooManyRequests)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(s.lookup(r.Context(), ip.Unmap()))
}

// Browsers behind the same NAT share one lookup. A surge of new addresses
// gets the peer IP immediately while the existing lookups finish.
func (s *peerLocations) lookup(ctx context.Context, ip netip.Addr) peerLocation {
	ip = ip.Unmap()
	fallback := peerLocation{IP: ip.String()}
	if s == nil || !geographicPeer(ip) {
		return fallback
	}
	s.mu.Lock()
	if entry := s.entries[ip]; entry != nil {
		if done := entry.ready; done != nil {
			s.mu.Unlock()
			select {
			case <-done:
				return entry.result
			case <-ctx.Done():
				return fallback
			}
		}
		if time.Now().Before(entry.expires) {
			s.mu.Unlock()
			return entry.result
		}
		delete(s.entries, ip)
	}
	if s.pending >= maxLocationRequests {
		s.mu.Unlock()
		return fallback
	}
	if len(s.entries) >= maxCachedLocations {
		var oldest netip.Addr
		var expiry time.Time
		for addr, cached := range s.entries {
			if cached.ready == nil && (!oldest.IsValid() || cached.expires.Before(expiry)) {
				oldest, expiry = addr, cached.expires
			}
		}
		delete(s.entries, oldest)
	}
	entry := &locationEntry{ready: make(chan struct{})}
	s.entries[ip] = entry
	s.pending++
	s.mu.Unlock()

	result, completed := s.fetch(ctx, ip)
	ttl := 30 * time.Minute
	if !completed {
		// Let the page's bounded retry recover a failed upstream connection.
		ttl = 2 * time.Second
	} else if result.City == "" && result.Country == "" {
		ttl = time.Minute
	}
	s.mu.Lock()
	entry.result, entry.expires = result, time.Now().Add(ttl)
	if ctx.Err() != nil {
		delete(s.entries, ip)
	}
	s.pending--
	close(entry.ready)
	entry.ready = nil
	s.mu.Unlock()
	return result
}

func placeName(value string) string {
	value = strings.TrimSpace(value)
	if len(value) > 256 || strings.IndexFunc(value, unicode.IsControl) >= 0 {
		return ""
	}
	return value
}

func (s *peerLocations) fetch(ctx context.Context, ip netip.Addr) (peerLocation, bool) {
	fallback := peerLocation{IP: ip.String()}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://ipu.revue.ir/"+ip.String()+"/json", nil)
	if err != nil {
		return fallback, false
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Accept-Language", "en")
	resp, err := s.client.Do(req)
	if err != nil {
		return fallback, false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fallback, false
	}
	const maxBody = 16 << 10
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxBody+1))
	var result peerLocation
	if err != nil || len(raw) > maxBody || json.Unmarshal(raw, &result) != nil {
		return fallback, false
	}
	returned, err := netip.ParseAddr(result.IP)
	if err != nil || returned.Unmap() != ip {
		return fallback, false
	}
	return peerLocation{IP: fallback.IP, City: placeName(result.City), Country: placeName(result.Country)}, true
}
