package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"log"
	"maps"
	"net"
	"net/netip"
	"os"
	"sync"
	"time"
)

type lease struct {
	username string
	policy   string
	owners   map[string]time.Time
}
type grantSet map[string]lease
type stream struct {
	ip       netip.Addr
	upstream *net.TCPConn
	account  *trafficAccount
	ownerKey string
}
type gate struct {
	temporary []temporaryBrowser
	mu        sync.Mutex
	directory string
	accounts  map[string]*trafficAccount
	shared    trafficAccount
	control   *sessionControl
	sessions  *browserSessions
	audit     *sessionAudit
	leases    map[netip.Addr]grantSet
	streams   map[*net.TCPConn]*stream
}

func newGate(dir string) *gate {
	return &gate{directory: dir, accounts: make(map[string]*trafficAccount), leases: make(map[netip.Addr]grantSet), streams: make(map[*net.TCPConn]*stream)}
}
func keyFor(user string) string {
	digest := sha256.Sum256([]byte(user))
	return hex.EncodeToString(digest[:])
}
func regular(path string) bool {
	fi, err := os.Lstat(path)
	return err == nil && fi.Mode().IsRegular()
}
func (g *gate) canGrantLocked(ip netip.Addr, key string) bool {
	users := g.leases[ip]
	if users == nil {
		return len(g.leases) < 1024
	}
	_, already := users[key]
	return already || len(users) < 64
}

func (g *gate) grantLocked(ip netip.Addr, username, owner, policy string, expiry time.Time) {
	key := keyFor(username)
	users := g.leases[ip]
	if users == nil {
		users = grantSet{}
		g.leases[ip] = users
	}
	l := users[key]
	if l.policy != policy {
		if l.policy != "" {
			delete(users, key)
			g.closeExpiredLocked()
		}
		l = lease{username: username, policy: policy, owners: make(map[string]time.Time)}
	}
	l.owners[owner] = expiry
	users[key] = l
}

func (g *gate) grant(ip netip.Addr, username string, expiry time.Time) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.grantWithPolicyLocked(ip, username, g.policyStamp(keyFor(username)), expiry)
}

func (g *gate) grantWithPolicyLocked(ip netip.Addr, username, policy string, expiry time.Time) bool {
	key := keyFor(username)
	if policy == "" || policy != g.policyStamp(key) || !g.canGrantLocked(ip, key) {
		return false
	}
	g.grantLocked(ip, username, "", policy, expiry)
	return true
}
func (g *gate) activeLocked(ip netip.Addr, now time.Time) bool {
	users := g.leases[ip]
	for key, grant := range users {
		for owner, end := range grant.owners {
			if !end.After(now) {
				delete(grant.owners, owner)
			}
		}
		if len(grant.owners) == 0 || grant.policy != g.policyStamp(key) {
			delete(users, key)
		}
	}
	if len(users) == 0 {
		delete(g.leases, ip)
		return false
	}
	return true
}

// Closed streams leave the live gauge immediately. Deferred cleanup is idempotent.
func (g *gate) closeExpiredLocked() {
	for client, s := range g.streams {
		users := g.leases[s.ip]
		_, ownerValid := users[s.ownerKey]
		if len(users) > 0 && (s.ownerKey == "" || ownerValid) {
			continue
		}
		client.Close()
		if s.upstream != nil {
			s.upstream.Close()
		}
		g.finishLocked(client)
	}
}

func (g *gate) finishLocked(client *net.TCPConn) {
	if s := g.streams[client]; s != nil {
		s.account.active--
		delete(g.streams, client)
	}
}

func (g *gate) disconnect(key string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	for ip, users := range g.leases {
		delete(users, key)
		if len(users) == 0 {
			delete(g.leases, ip)
		}
	}
	g.closeExpiredLocked()
	g.pruneTemporaryLocked(time.Now())
	if g.sessions != nil {
		s := g.sessions
		if err := s.load(); err != nil {
			return err
		}
		records := maps.Clone(s.records)
		for id, session := range records {
			if keyFor(session.Username) == key {
				delete(records, id)
			}
		}
		if len(records) != len(s.records) {
			return s.revoke(records)
		}
	}
	return nil
}
func (g *gate) sweep(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	var lastSample time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			g.mu.Lock()
			for ip := range g.leases {
				g.activeLocked(ip, now)
			}
			g.closeExpiredLocked()
			g.pruneTemporaryLocked(now)
			g.mu.Unlock()
			if g.control != nil {
				_ = g.control.poll(now, g.disconnect)
				if now.Sub(lastSample) >= 5*time.Second {
					if g.audit != nil {
						if err := g.audit.flush(); err != nil {
							log.Printf("persist session audit: %v", err)
						}
					}
					if g.publishAccounts(g.control, now) == nil {
						lastSample = now
					}
				}
			}
		}
	}
}
func (g *gate) serve(listener *net.TCPListener, backend string) error {
	for {
		client, err := listener.AcceptTCP()
		if err != nil {
			return err
		}
		ip := client.RemoteAddr().(*net.TCPAddr).AddrPort().Addr().Unmap()
		g.mu.Lock()
		ok := len(g.streams) < 512 && g.activeLocked(ip, time.Now())
		if ok {
			grants := g.leases[ip]
			s := &stream{ip: ip, account: g.admitStream(grants)}
			if len(grants) == 1 {
				for key := range grants {
					s.ownerKey = key
				}
			}
			g.streams[client] = s
		}
		g.mu.Unlock()
		if !ok {
			client.Close()
			continue
		}
		go func() {
			defer func() { client.Close(); g.mu.Lock(); g.finishLocked(client); g.mu.Unlock() }()
			upstream, err := net.DialTimeout("tcp4", backend, 3*time.Second)
			if err != nil {
				return
			}
			defer upstream.Close()
			g.mu.Lock()
			stream, open := g.streams[client]
			if open {
				stream.upstream = upstream.(*net.TCPConn)
			}
			g.mu.Unlock()
			if !open {
				return
			}
			dst := client.LocalAddr().(*net.TCPAddr).AddrPort()
			src := client.RemoteAddr().(*net.TCPAddr).AddrPort()
			upstream.SetWriteDeadline(time.Now().Add(3 * time.Second))
			if _, err = fmt.Fprintf(upstream, "PROXY TCP4 %s %s %d %d\r\n", src.Addr(), dst.Addr(), src.Port(), dst.Port()); err != nil {
				return
			}
			upstream.SetWriteDeadline(time.Time{})
			// A client may finish sending before the backend finishes replying.
			var upload, download io.Writer = trafficWriter{upstream, &stream.account.upload}, trafficWriter{client, &stream.account.download}
			if g.audit != nil {
				s := g.audit.start(stream.account.username, ip)
				defer g.audit.finish(s)
				upload = auditWriter{upload, &s.upload}
				download = auditWriter{download, &s.download}
			}
			done := make(chan struct{})
			go func() {
				io.Copy(upload, client)
				upstream.(*net.TCPConn).CloseWrite()
				close(done)
			}()
			io.Copy(download, upstream)
			client.CloseWrite()
			<-done
		}()
	}
}
