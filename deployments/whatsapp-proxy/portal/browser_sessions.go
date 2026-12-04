package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

const browserCookie = "__Host-wa-session"
const browserSessionFile = "browser-sessions-v1.json"
const maxBrowserSessions = 1024
const maxAccountBrowsers = 16

var errRememberCapacity = errors.New("saved browser limit reached")

const maxBrowserLifetime = 7 * 24 * time.Hour

type browserSession struct {
	browserDetails
	Username string    `json:"username"`
	Expires  time.Time `json:"expires"`
	Policy   string    `json:"policy"`
	// Network leases are deliberately ephemeral, including across relay restarts.
	ip      netip.Addr
	devices []portalDevice // Rendered only for the authenticated request.
	change  networkChange
}

// Access, including commits to disk, is serialized by the owning gate's mutex.
type browserSessions struct {
	directory         string
	records           map[string]browserSession
	revocationPending bool
}

func (s *browserSessions) load() error {
	if s.revocationPending {
		return s.save(s.records)
	}
	if s.records != nil {
		return nil
	}
	path := filepath.Join(s.directory, browserSessionFile)
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if errors.Is(err, os.ErrNotExist) {
		s.records = make(map[string]browserSession)
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Sys().(*syscall.Stat_t).Nlink != 1 || info.Mode().Perm()&0077 != 0 || info.Size() > 2<<20 {
		return errors.New("invalid remembered session store")
	}
	raw, err := io.ReadAll(io.LimitReader(f, (2<<20)+1))
	if err != nil {
		return err
	}
	var records map[string]browserSession
	if err := json.Unmarshal(raw, &records); err != nil || records == nil || len(records) > maxBrowserSessions {
		return errors.New("invalid remembered sessions")
	}
	for id, session := range records {
		if !hexToken(id, 64) || !validCredential(session.Username, 253) || session.Expires.IsZero() || (session.Label != "" && !validCredential(session.Label, 64)) || len(session.Policy) == 0 || len(session.Policy) > 160 {
			return errors.New("invalid remembered session")
		}
	}
	s.records = records
	return nil
}

func (s *browserSessions) save(records map[string]browserSession) error {
	raw, err := json.Marshal(records)
	if err != nil {
		return err
	}
	if err = publishFile(s.directory, browserSessionFile, raw); err != nil {
		return err
	}
	s.records = records
	s.revocationPending = false
	return nil
}

// Keep a failed revocation effective in memory. All subsequent remembered
// actions retry the commit, and the dashboard acknowledges only a durable revoke.
func (s *browserSessions) revoke(records map[string]browserSession) error {
	s.records = records
	s.revocationPending = true
	return s.save(records)
}

// A managed allow file carries a random grant generation. Empty allow files from
// older installations remain valid and are tied to the file's inode and mtime.
func (g *gate) policyStamp(key string) string {
	sentinel, err := os.Lstat(filepath.Join(g.directory, "policy-v1"))
	if err != nil || !sentinel.Mode().IsRegular() {
		return ""
	}
	f, err := os.OpenFile(filepath.Join(g.directory, "allow-"+key), os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return ""
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return ""
	}
	var generation string
	if info.Size() == 32 {
		raw, err := io.ReadAll(io.LimitReader(f, 33))
		if err != nil || len(raw) != 32 {
			return ""
		}
		if hexToken(string(raw), 32) {
			generation = string(raw)
		}
	}
	return fmt.Sprintf("%x.%x/%x.%x/%s", sentinel.Sys().(*syscall.Stat_t).Ino, sentinel.ModTime().UnixNano(), info.Sys().(*syscall.Stat_t).Ino, info.ModTime().UnixNano(), generation)
}

func browserID(r *http.Request) string {
	c, err := r.Cookie(browserCookie)
	if err != nil || !hexToken(c.Value, 64) {
		return ""
	}
	return keyFor(c.Value)
}

func setBrowserCookie(w http.ResponseWriter, token string, expires time.Time) {
	cookie := &http.Cookie{Name: browserCookie, Value: token, Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode, Expires: expires.UTC(), MaxAge: -1}
	if token != "" {
		cookie.MaxAge = max(1, int(time.Until(expires).Seconds()))
	}
	http.SetCookie(w, cookie)
}

// A browser owns one grant at a time. Two browsers behind the same NAT retain
// independent grants even when both were signed in with the same username.
func (g *gate) releaseBrowserLocked(id string, session browserSession) {
	ip := session.ip
	key := keyFor(session.Username)
	users := g.leases[ip]
	l := users[key]
	delete(l.owners, id)
	if len(l.owners) == 0 {
		delete(users, key)
	}
	if len(users) == 0 {
		delete(g.leases, ip)
	}
	g.closeExpiredLocked()
}

// At capacity, a move can reuse an IP or account slot only when the old
// browser exclusively owns it. A rejected transfer leaves its old lease intact.
func (g *gate) canTransferLocked(ip netip.Addr, key, id string, previous browserSession) bool {
	if g.canGrantLocked(ip, key) {
		return true
	}
	previousUsers := g.leases[previous.ip]
	owners := previousUsers[keyFor(previous.Username)].owners
	if _, ok := owners[id]; !ok || len(owners) != 1 {
		return false
	}
	if previous.ip == ip {
		return previous.Username != "" && keyFor(previous.Username) != key
	}
	return g.leases[ip] == nil && len(previousUsers) == 1
}

func (g *gate) rememberLogin(ip netip.Addr, user, policy, previousID string, expires, leaseEnd time.Time, browser signingBrowser) (string, []portalDevice, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	s := g.sessions
	if s == nil || g.policyStamp(keyFor(user)) != policy || policy == "" {
		return "", nil, errors.New("cannot remember account")
	}
	if err := s.load(); err != nil {
		return "", nil, err
	}
	records := maps.Clone(s.records)
	now := time.Now()
	accountBrowsers := 0
	for id, session := range records {
		if !session.Expires.After(now) || id == previousID || (session.Username == user && session.Policy != policy) {
			delete(records, id)
		} else if session.Username == user {
			accountBrowsers++
		}
	}
	if len(records) >= maxBrowserSessions || accountBrowsers >= maxAccountBrowsers {
		return "", nil, errRememberCapacity
	}
	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", nil, err
	}
	token := hex.EncodeToString(raw[:])
	digest := keyFor(token)
	session := browserSession{Username: user, Policy: policy, Expires: expires, ip: ip, browserDetails: browserDetails{Label: browser.label, Since: now}}
	records[digest] = session
	old, replacing := s.records[previousID]
	if !g.canTransferLocked(ip, keyFor(user), previousID, old) {
		return "", nil, errors.New("lease capacity reached")
	}
	if err := s.save(records); err != nil {
		return "", nil, err
	}
	if replacing {
		g.releaseBrowserLocked(previousID, old)
	}
	g.grantLocked(ip, user, digest, policy, leaseEnd)
	g.replaceTemporaryLocked(user, browser.formID)
	return token, g.devicesLocked(user, policy, digest, "", now), nil
}

// GET only describes an existing grant. A CSRF-checked POST explicitly authorizes
// the socket peer and transfers this browser's previous grant.
func (g *gate) remembered(id string, ip netip.Addr, now time.Time, renew bool, leaseTTL time.Duration) (browserSession, time.Time, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	session, err := g.validBrowserLocked(id, now)
	if err != nil || session.Username == "" {
		return browserSession{}, time.Time{}, err
	}
	end := g.leases[ip][keyFor(session.Username)].owners[id]
	if renew {
		session, end, err = g.renewBrowserLocked(id, session, ip, now, leaseTTL)
		if err != nil {
			return browserSession{}, time.Time{}, err
		}
	}
	if !end.After(now) {
		end = time.Time{}
	}
	session.devices = g.devicesLocked(session.Username, session.Policy, id, "", now)
	return session, end, nil
}

func (g *gate) validBrowserLocked(id string, now time.Time) (browserSession, error) {
	s := g.sessions
	if id == "" || s == nil {
		return browserSession{}, nil
	}
	if err := s.load(); err != nil {
		return browserSession{}, err
	}
	session, ok := s.records[id]
	if !ok || !session.Expires.After(now) || session.Policy != g.policyStamp(keyFor(session.Username)) {
		return browserSession{}, nil
	}
	return session, nil
}

func (g *gate) renewBrowserLocked(id string, session browserSession, ip netip.Addr, now time.Time, leaseTTL time.Duration) (browserSession, time.Time, error) {
	key := keyFor(session.Username)
	if !g.canTransferLocked(ip, key, id, session) {
		return browserSession{}, time.Time{}, errNetworkCapacity
	}
	if session.ip != ip {
		g.releaseBrowserLocked(id, session)
	}
	end := now.Add(leaseTTL)
	if end.After(session.Expires) {
		end = session.Expires
	}
	g.grantLocked(ip, session.Username, id, session.Policy, end)
	session.ip, session.change = ip, networkChange{}
	g.sessions.records[id] = session
	return session, end, nil
}

func (g *gate) forgetBrowser(id string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	s := g.sessions
	if id == "" || s == nil {
		return nil
	}
	if err := s.load(); err != nil {
		return err
	}
	session, ok := s.records[id]
	if !ok {
		return nil
	}
	records := maps.Clone(s.records)
	delete(records, id)
	g.releaseBrowserLocked(id, session)
	return s.revoke(records)
}
