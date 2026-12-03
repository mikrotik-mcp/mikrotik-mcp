// socks5-access enforces per-user access before Dante authenticates against RADIUS.
package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"log"
	"net"
	"os"
	"path/filepath"
	"sync"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"
)

const policyPath = "/run/socks-access"
const maxSessions = 512

type session struct{ client, backend net.Conn }

func (s session) close() {
	s.client.Close()
	s.backend.Close()
}

type gate struct {
	directory string
	backend   string
	mu        sync.Mutex
	active    map[*session]string
}

func markerName(username []byte) string {
	sum := sha256.Sum256(username)
	return "deny-" + hex.EncodeToString(sum[:])
}

func (g *gate) ready() bool {
	info, err := os.Lstat(filepath.Join(g.directory, "policy-v1"))
	return err == nil && info.Mode().IsRegular()
}

func (g *gate) allowed(key string) bool {
	_, err := os.Lstat(filepath.Join(g.directory, key))
	return errors.Is(err, os.ErrNotExist)
}

func (g *gate) recheck() {
	g.mu.Lock()
	users := make(map[string][]*session)
	for s, key := range g.active {
		users[key] = append(users[key], s)
	}
	g.mu.Unlock()
	ready := g.ready()
	for key, sessions := range users {
		if !ready || !g.allowed(key) {
			for _, s := range sessions {
				s.close()
			}
		}
	}
}

func sized(r io.Reader) ([]byte, error) {
	var n [1]byte
	if _, err := io.ReadFull(r, n[:]); err != nil {
		return nil, err
	}
	if n[0] == 0 {
		return nil, errors.New("empty field")
	}
	b := make([]byte, int(n[0]))
	_, err := io.ReadFull(r, b)
	return b, err
}

// Only the username/password method has a trustworthy username for the policy.
func negotiate(c net.Conn) bool {
	var v [1]byte
	if _, err := io.ReadFull(c, v[:]); err != nil || v[0] != 5 {
		return false
	}
	methods, err := sized(c)
	if err != nil || !bytes.Contains(methods, []byte{2}) {
		c.Write([]byte{5, 255})
		return false
	}
	_, err = c.Write([]byte{5, 2})
	return err == nil
}

func authenticate(s *session, g *gate) (string, bool) {
	c, b := s.client, s.backend
	var v [1]byte
	if _, err := io.ReadFull(c, v[:]); err != nil || v[0] != 1 {
		return "", false
	}
	user, err := sized(c)
	if err != nil {
		return "", false
	}
	password, err := sized(c)
	if err != nil {
		return "", false
	}
	defer clear(password)
	// PAM receives C strings. A NUL must never let the policy and RADIUS see different names.
	key := markerName(user)
	// A RADIUS User-Name attribute has at most 253 bytes of data.
	if len(user) > 253 || !utf8.Valid(user) || bytes.IndexFunc(user, unicode.IsControl) >= 0 ||
		bytes.IndexByte(password, 0) >= 0 || !g.ready() || !g.allowed(key) {
		return "", false
	}
	if _, err = b.Write([]byte{5, 1, 2}); err != nil {
		return "", false
	}
	var reply [2]byte
	if _, err = io.ReadFull(b, reply[:]); err != nil || reply != [2]byte{5, 2} {
		return "", false
	}
	auth := make([]byte, 0, len(user)+len(password)+3)
	auth = append(auth, 1, byte(len(user)))
	auth = append(auth, user...)
	auth = append(auth, byte(len(password)))
	auth = append(auth, password...)
	_, err = b.Write(auth)
	clear(auth)
	if err != nil {
		return "", false
	}
	if _, err = io.ReadFull(b, reply[:]); err != nil || reply != [2]byte{1, 0} {
		return "", false
	}
	return key, true
}

func (g *gate) handle(client net.Conn) {
	defer client.Close()
	deadline := time.Now().Add(15 * time.Second)
	client.SetDeadline(deadline)
	if !negotiate(client) {
		return
	}
	backend, err := net.DialTimeout("tcp4", g.backend, 3*time.Second)
	if err != nil {
		client.Write([]byte{1, 1})
		return
	}
	defer backend.Close()
	backend.SetDeadline(deadline)
	s := &session{client, backend}
	key, ok := authenticate(s, g)
	if !ok {
		client.Write([]byte{1, 1})
		return
	}
	g.mu.Lock()
	g.active[s] = key
	g.mu.Unlock()
	defer func() {
		g.mu.Lock()
		delete(g.active, s)
		g.mu.Unlock()
	}()
	if !g.ready() || !g.allowed(key) {
		client.Write([]byte{1, 1})
		return
	}
	if _, err = client.Write([]byte{1, 0}); err != nil {
		return
	}
	client.SetDeadline(time.Time{})
	backend.SetDeadline(time.Time{})
	done := make(chan struct{})
	go func() {
		io.Copy(backend, client)
		backend.(*net.TCPConn).CloseWrite()
		close(done)
	}()
	io.Copy(client, backend)
	client.(*net.TCPConn).CloseWrite()
	<-done
}

func main() {
	if os.Geteuid() == 0 {
		if err := syscall.Setgroups(nil); err != nil {
			log.Fatal(err)
		}
		if err := syscall.Setgid(65534); err != nil {
			log.Fatal(err)
		}
		if err := syscall.Setuid(65534); err != nil {
			log.Fatal(err)
		}
	}
	g := &gate{directory: policyPath, backend: "127.0.0.1:1081", active: make(map[*session]string)}
	l, err := net.Listen("tcp4", "127.0.0.1:1082")
	if err != nil {
		log.Fatal(err)
	}
	go func() {
		for range time.Tick(time.Second) {
			g.recheck()
		}
	}()
	slots := make(chan struct{}, maxSessions)
	for {
		c, err := l.Accept()
		if err != nil {
			log.Fatal(err)
		}
		select {
		case slots <- struct{}{}:
			go func() {
				defer func() { <-slots }()
				g.handle(c)
			}()
		default:
			c.Close()
		}
	}
}
