package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"sync"
	"time"
)

type grantSet map[string]time.Time
type stream struct {
	ip       netip.Addr
	upstream *net.TCPConn
}
type gate struct {
	mu        sync.Mutex
	directory string
	leases    map[netip.Addr]grantSet
	streams   map[*net.TCPConn]*stream
}

func newGate(dir string) *gate {
	return &gate{directory: dir, leases: make(map[netip.Addr]grantSet), streams: make(map[*net.TCPConn]*stream)}
}
func keyFor(user string) string {
	digest := sha256.Sum256([]byte(user))
	return hex.EncodeToString(digest[:])
}
func regular(path string) bool {
	fi, err := os.Lstat(path)
	return err == nil && fi.Mode().IsRegular()
}
func (g *gate) eligible(key string) bool {
	return regular(filepath.Join(g.directory, "policy-v1")) && regular(filepath.Join(g.directory, "allow-"+key))
}
func (g *gate) grant(ip netip.Addr, key string, expiry time.Time) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.eligible(key) {
		return false
	}
	users := g.leases[ip]
	if users == nil {
		if len(g.leases) >= 1024 {
			return false
		}
		users = grantSet{}
		g.leases[ip] = users
	}
	if _, ok := users[key]; !ok && len(users) >= 64 {
		return false
	}
	users[key] = expiry
	return true
}
func (g *gate) activeLocked(ip netip.Addr, now time.Time) bool {
	users := g.leases[ip]
	for key, expiry := range users {
		if !expiry.After(now) || !g.eligible(key) {
			delete(users, key)
		}
	}
	if len(users) == 0 {
		delete(g.leases, ip)
		return false
	}
	return true
}
func (g *gate) sweep(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			g.mu.Lock()
			for ip := range g.leases {
				g.activeLocked(ip, now)
			}
			for client, stream := range g.streams {
				if len(g.leases[stream.ip]) == 0 {
					client.Close()
					if stream.upstream != nil {
						stream.upstream.Close()
					}
					delete(g.streams, client)
				}
			}
			g.mu.Unlock()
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
			g.streams[client] = &stream{ip: ip}
		}
		g.mu.Unlock()
		if !ok {
			client.Close()
			continue
		}
		go func() {
			defer func() { client.Close(); g.mu.Lock(); delete(g.streams, client); g.mu.Unlock() }()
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
			done := make(chan struct{})
			go func() { io.Copy(upstream, client); upstream.(*net.TCPConn).CloseWrite(); close(done) }()
			io.Copy(client, upstream)
			client.CloseWrite()
			<-done
		}()
	}
}
