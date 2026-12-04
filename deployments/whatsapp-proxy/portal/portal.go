package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"errors"
	"fmt"
	"html/template"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

//go:embed form.html
var formHTML string
var loginForm = template.Must(template.New("login").Parse(formHTML))

type proxyEndpoint struct {
	Host  string
	Chat  int
	Media int
	Link  string
}
type formData struct {
	Persian  bool
	Token    string
	Retry    bool
	Username string
	Expiry   string
	Endpoint proxyEndpoint
}

func phoneEndpoint(host, chat, media string) (proxyEndpoint, error) {
	if err := publicHost(host); err != nil {
		return proxyEndpoint{}, err
	}
	parse := func(s string, defaultPort int) (int, error) {
		if s == "" {
			return defaultPort, nil
		}
		n, e := strconv.Atoi(s)
		if e != nil || n < 1 || n > 65535 {
			return 0, errors.New("invalid public WhatsApp port")
		}
		return n, nil
	}
	chatPort, e := parse(chat, 443)
	if e != nil {
		return proxyEndpoint{}, e
	}
	mediaPort, e := parse(media, 587)
	if e != nil {
		return proxyEndpoint{}, e
	}
	if chatPort == mediaPort {
		return proxyEndpoint{}, errors.New("chat and media ports must differ")
	}
	q := url.Values{"host": {host}, "chatPort": {strconv.Itoa(chatPort)}, "mediaPort": {strconv.Itoa(mediaPort)}, "chatTLS": {strconv.FormatBool(chatPort == 443)}}
	return proxyEndpoint{Host: host, Chat: chatPort, Media: mediaPort, Link: "https://wa.me/proxy?" + q.Encode()}, nil
}

type loginAttempt struct {
	since time.Time
	count int
}
type loginPortal struct {
	endpoint proxyEndpoint
	gate     *gate
	hostname string
	login    func(context.Context, string, string) (time.Duration, error)
	slots    chan struct{}
	mu       sync.Mutex
	limits   map[netip.Addr]loginAttempt
}

func (p *loginPortal) admit(ip netip.Addr, now time.Time) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	limit := p.limits[ip]
	if now.Sub(limit.since) >= time.Minute {
		if len(p.limits) >= 2048 {
			for addr, v := range p.limits {
				if now.Sub(v.since) >= time.Minute {
					delete(p.limits, addr)
				}
			}
			if len(p.limits) >= 2048 {
				return false
			}
		}
		limit = loginAttempt{since: now}
	}
	if limit.count >= 6 {
		return false
	}
	limit.count++
	p.limits[ip] = limit
	return true
}
func validCredential(s string, maxBytes int) bool {
	return len(s) > 0 && len(s) <= maxBytes && utf8.ValidString(s) && strings.IndexFunc(s, unicode.IsControl) == -1
}

const formCookie = "__Host-wa-form"

func cookieToken(r *http.Request) string {
	cookie, err := r.Cookie(formCookie)
	if err != nil || len(cookie.Value) != 48 {
		return ""
	}
	if _, err := hex.DecodeString(cookie.Value); err != nil {
		return ""
	}
	return cookie.Value
}

func showSignIn(w http.ResponseWriter, r *http.Request, data formData, status int) {
	// Other open tabs can still submit their form until this browser cookie expires.
	data.Token = cookieToken(r)
	if data.Token == "" {
		var token [24]byte
		if _, err := rand.Read(token[:]); err != nil {
			http.Error(w, "Unavailable", http.StatusServiceUnavailable)
			return
		}
		data.Token = hex.EncodeToString(token[:])
	}
	http.SetCookie(w, &http.Cookie{Name: formCookie, Value: data.Token, Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: 600})
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	data.Retry = status == http.StatusForbidden
	w.WriteHeader(status)
	loginForm.Execute(w, data)
}

func (p *loginPortal) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet")
	w.Header().Set("Cache-Control", "no-store")
	// A native form POST under no-referrer can send Origin: null, even to itself.
	w.Header().Set("Referrer-Policy", "same-origin")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'sha256-BOd93siz1yE89xWk8f3+StG6EC2B3GAApZTeKaaiywM='; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
	host := r.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	if !strings.EqualFold(host, p.hostname) || r.URL.RawQuery != "" || r.URL.ForceQuery {
		http.NotFound(w, r)
		return
	}
	if r.URL.Path != "/" {
		servePortalAsset(w, r)
		return
	}
	addr, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil {
		http.Error(w, "Invalid client address", 400)
		return
	}
	ip := addr.Addr().Unmap()
	data := formData{Persian: strings.HasPrefix(strings.ToLower(r.Header.Get("Accept-Language")), "fa"), Endpoint: p.endpoint}
	switch r.Method {
	case http.MethodGet:
		showSignIn(w, r, data, http.StatusOK)
	case http.MethodPost:
		if origin := r.Header.Get("Origin"); origin != "" {
			if !strings.EqualFold(origin, "https://"+r.Host) {
				showSignIn(w, r, data, http.StatusForbidden)
				return
			}
		}
		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		if err := r.ParseForm(); err != nil {
			http.Error(w, "Invalid form", 400)
			return
		}
		token := cookieToken(r)
		if token == "" || subtle.ConstantTimeCompare([]byte(token), []byte(r.PostForm.Get("csrf"))) != 1 {
			if username := r.PostForm.Get("username"); validCredential(username, 253) {
				data.Username = username
			}
			showSignIn(w, r, data, http.StatusForbidden)
			return
		}
		if !p.admit(ip, time.Now()) {
			w.Header().Set("Retry-After", "60")
			http.Error(w, "Please wait before signing in again", 429)
			return
		}
		select {
		case p.slots <- struct{}{}:
			defer func() { <-p.slots }()
		default:
			http.Error(w, "Please try again shortly", 503)
			return
		}
		user, password := r.PostForm.Get("username"), r.PostForm.Get("password")
		key := keyFor(user)
		if !validCredential(user, 253) || !validCredential(password, 128) || p.gate.policyStamp(key) == "" {
			http.Error(w, "Access was not granted", 403)
			return
		}
		ttl, err := p.login(r.Context(), user, password)
		expires := time.Now().Add(ttl)
		if err != nil || !p.gate.grant(ip, user, expires) {
			http.Error(w, "Access was not granted", 403)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		data.Expiry = expires.UTC().Format("15:04 UTC, 2 Jan 2006")
		loginForm.Execute(w, data)
	default:
		w.Header().Set("Allow", "GET, POST")
		http.Error(w, "Method unavailable", 405)
	}
}
func seconds(s string) (time.Duration, error) {
	if s == "" {
		return time.Hour, nil
	}
	n, e := strconv.Atoi(s)
	if e != nil || n < 1 || n > 86400 {
		return 0, errors.New("WA_LEASE_SECONDS must be an integer from 1 to 86400")
	}
	return time.Duration(n) * time.Second, nil
}
func publicHost(host string) error {
	if host == "" || len(host) > 253 || net.ParseIP(host) != nil || strings.ToLower(host) != host {
		return fmt.Errorf("provide the lowercase portal DNS hostname")
	}
	labels := strings.Split(host, ".")
	if len(labels) < 2 {
		return errors.New("portal host must be a DNS name")
	}
	for _, l := range labels {
		if len(l) == 0 || len(l) > 63 || l[0] == '-' || l[len(l)-1] == '-' {
			return errors.New("invalid portal hostname")
		}
		for _, c := range l {
			if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') {
				return errors.New("invalid portal hostname")
			}
		}
	}
	return nil
}
