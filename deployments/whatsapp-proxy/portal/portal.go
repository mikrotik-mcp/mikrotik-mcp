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
func (p *loginPortal) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
	host := r.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	if !strings.EqualFold(host, p.hostname) || r.URL.Path != "/" || r.URL.RawQuery != "" {
		http.NotFound(w, r)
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
		var token [24]byte
		if _, err := rand.Read(token[:]); err != nil {
			http.Error(w, "Unavailable", 503)
			return
		}
		value := hex.EncodeToString(token[:])
		http.SetCookie(w, &http.Cookie{Name: "__Host-wa-form", Value: value, Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: 600})
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		data.Token = value
		loginForm.Execute(w, data)
	case http.MethodPost:
		if origin := r.Header.Get("Origin"); origin != "" {
			u, e := url.Parse(origin)
			if e != nil || u.Scheme != "https" || !strings.EqualFold(u.Host, r.Host) {
				http.Error(w, "Reload the sign-in form", 403)
				return
			}
		}
		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		if err := r.ParseForm(); err != nil {
			http.Error(w, "Invalid form", 400)
			return
		}
		cookie, e := r.Cookie("__Host-wa-form")
		if e != nil || len(cookie.Value) != 48 || subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(r.PostForm.Get("csrf"))) != 1 {
			http.Error(w, "Reload the sign-in form", 403)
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
		if !validCredential(user, 253) || !validCredential(password, 128) || !p.gate.eligible(key) {
			http.Error(w, "Access was not granted", 403)
			return
		}
		ttl, err := p.login(r.Context(), user, password)
		expires := time.Now().Add(ttl)
		if err != nil || !p.gate.grant(ip, key, expires) {
			http.Error(w, "Access was not granted", 403)
			return
		}
		http.SetCookie(w, &http.Cookie{Name: "__Host-wa-form", Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: -1})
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
