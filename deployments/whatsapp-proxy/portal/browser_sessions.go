package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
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
	Username string    `json:"username"`
	Expires  time.Time `json:"expires"`
	Policy   string    `json:"policy"`
	// Network leases are deliberately ephemeral, including across relay restarts.
	ip netip.Addr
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
		if !hexToken(id, 64) || !validCredential(session.Username, 253) || session.Expires.IsZero() || len(session.Policy) == 0 || len(session.Policy) > 160 {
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
