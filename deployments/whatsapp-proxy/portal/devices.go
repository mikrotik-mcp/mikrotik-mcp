package main

import (
	"net/http"
	"net/netip"
	"slices"
	"sort"
	"strings"
	"time"
)

// These are the only session fields available to the login template.
type portalDevice struct {
	Label, SignedInAt, ExpiresAt string
	Current, Remembered, Active  bool
}

const legacyDeviceLabel = "Previously saved browser"

func (data *formData) describeRemembered(session browserSession, end time.Time, ua string) {
	data.Remembered = true
	data.Username = session.Username
	data.Expiry = deviceTime(end)
	data.Devices = session.devices
	// A legacy record has no agent metadata. This request identifies only
	// the browser presenting the token, independently of anyone sharing its IP.
	if len(data.Devices) > 0 && data.Devices[0].Current && data.Devices[0].Label == legacyDeviceLabel {
		if label := browserLabel(ua); label != "Browser" {
			data.Devices[0].Label = label
		}
	}
}

type browserDetails struct {
	Label string    `json:"device,omitempty"`
	Since time.Time `json:"signedInAt,omitzero"`
}

// Only coarse names survive the request. Never retain the user agent, device
// model, version, or a fingerprint assembled from browser hints.
func browserLabel(ua string) string {
	if len(ua) > 1024 {
		ua = ua[:1024]
	}
	browser := "Browser"
	switch {
	case strings.Contains(ua, "Edg/"), strings.Contains(ua, "EdgA/"), strings.Contains(ua, "EdgiOS/"):
		browser = "Edge"
	case strings.Contains(ua, "SamsungBrowser/"):
		browser = "Samsung Internet"
	case strings.Contains(ua, "OPR/"), strings.Contains(ua, "Opera/"):
		browser = "Opera"
	case strings.Contains(ua, "Firefox/"), strings.Contains(ua, "FxiOS/"):
		browser = "Firefox"
	case strings.Contains(ua, "Chrome/"), strings.Contains(ua, "CriOS/"):
		browser = "Chrome"
	case strings.Contains(ua, "Safari/") && strings.Contains(ua, "Version/"):
		browser = "Safari"
	}
	switch {
	case strings.Contains(ua, "iPhone"), strings.Contains(ua, "iPod"):
		return browser + " on iOS"
	case strings.Contains(ua, "iPad"), strings.Contains(ua, "Macintosh") && strings.Contains(ua, "Mobile/"):
		return browser + " on iPadOS"
	case strings.Contains(ua, "Android"):
		return browser + " on Android"
	case strings.Contains(ua, "CrOS"):
		return browser + " on ChromeOS"
	case strings.Contains(ua, "Windows"):
		return browser + " on Windows"
	case strings.Contains(ua, "Macintosh"):
		return browser + " on macOS"
	case strings.Contains(ua, "Linux"):
		return browser + " on Linux"
	}
	return browser
}

type signingBrowser struct {
	label, formID string
}

func browserForLogin(r *http.Request) signingBrowser {
	return signingBrowser{label: browserLabel(r.UserAgent()), formID: keyFor(cookieToken(r))}
}

func (g *gate) replaceTemporaryLocked(user, formID string) {
	g.temporary = slices.DeleteFunc(g.temporary, func(s temporaryBrowser) bool {
		return s.user == user && s.formID == formID
	})
}

type temporaryBrowser struct {
	user, policy, formID string
	ip                   netip.Addr
	expires              time.Time
	browserDetails
}

func (g *gate) pruneTemporaryLocked(now time.Time) {
	g.temporary = slices.DeleteFunc(g.temporary, func(s temporaryBrowser) bool {
		l := g.leases[s.ip][keyFor(s.user)]
		return !s.expires.After(now) || l.policy != s.policy || !l.owners[""].After(now)
	})
}

// Regular logins still have only an IP lease. The form ID deduplicates
// repeated sign-ins in one form session; it never authenticates a device list.
func (g *gate) temporaryLogin(ip netip.Addr, user, policy string, browser signingBrowser, now, end time.Time) ([]portalDevice, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.pruneTemporaryLocked(now)
	if !g.grantWithPolicyLocked(ip, user, policy, end) {
		return nil, false
	}
	g.replaceTemporaryLocked(user, browser.formID)
	// Keep the newest observations while preserving every authorized IP lease.
	seen := 0
	for i := len(g.temporary) - 1; i >= 0; i-- {
		if g.temporary[i].user == user {
			seen++
			if seen >= maxAccountBrowsers {
				g.temporary = slices.Delete(g.temporary, i, i+1)
				break
			}
		}
	}
	if len(g.temporary) == maxBrowserSessions {
		g.temporary = slices.Delete(g.temporary, 0, 1)
	}
	g.temporary = append(g.temporary, temporaryBrowser{
		user: user, policy: policy, ip: ip, formID: browser.formID, expires: end,
		browserDetails: browserDetails{Label: browser.label, Since: now},
	})
	return g.devicesLocked(user, policy, "", browser.formID, now), true
}

func deviceTime(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format("15:04 UTC, 2 Jan 2006")
}

func (g *gate) devicesLocked(user, policy, currentSession, currentForm string, now time.Time) []portalDevice {
	type row struct {
		portalDevice
		since, end time.Time
	}
	var rows []row
	add := func(details browserDetails, end time.Time, current, remembered, active bool) {
		label := details.Label
		if label == "" {
			label = legacyDeviceLabel
		}
		rows = append(rows, row{
			portalDevice: portalDevice{
				Label: label, SignedInAt: deviceTime(details.Since), ExpiresAt: deviceTime(end),
				Current: current, Remembered: remembered, Active: active,
			},
			since: details.Since, end: end,
		})
	}
	key := keyFor(user)
	if s := g.sessions; s != nil && !s.revocationPending && s.load() == nil {
		for id, entry := range s.records {
			if entry.Username == user && entry.Policy == policy && entry.Expires.After(now) {
				end := g.leases[entry.ip][key].owners[id]
				add(entry.browserDetails, entry.Expires, id == currentSession, true, end.After(now))
			}
		}
	}
	for _, entry := range g.temporary {
		if entry.user == user && entry.policy == policy && entry.expires.After(now) {
			l := g.leases[entry.ip][key]
			end := l.owners[""]
			if l.policy == policy && end.After(now) {
				add(entry.browserDetails, minTime(entry.expires, end), entry.formID == currentForm, false, true)
			}
		}
	}
	sort.Slice(rows, func(i, j int) bool {
		a, b := rows[i], rows[j]
		if a.Current != b.Current {
			return a.Current
		}
		if !a.since.Equal(b.since) {
			return a.since.After(b.since)
		}
		if !a.end.Equal(b.end) {
			return a.end.After(b.end)
		}
		return a.Label < b.Label
	})
	list := make([]portalDevice, 0, len(rows))
	saved := 0
	for _, entry := range rows {
		if entry.Remembered {
			if saved >= maxAccountBrowsers {
				continue
			}
			saved++
		}
		list = append(list, entry.portalDevice)
	}
	return list
}

func minTime(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}
