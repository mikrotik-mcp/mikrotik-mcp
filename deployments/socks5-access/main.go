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
	"os/signal"
	"path/filepath"
	"strings"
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
	usage     *accounting
	audit     *sessionAudit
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

// Close only the existing sessions bound to this authenticated principal.
func (g *gate) disconnect(digest string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	for s, key := range g.active {
		if key == "deny-"+digest {
			s.close()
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
	return string(user), true
}

// A request and its reply use the same address framing (RFC 1928 section 4).
// Read exactly the handshake bytes, leaving any pipelined application data intact.
func addressFrame(r io.Reader) ([]byte, error) {
	frame := make([]byte, 4)
	if _, err := io.ReadFull(r, frame); err != nil {
		return nil, err
	}
	if frame[0] != 5 || frame[2] != 0 {
		return nil, errors.New("invalid SOCKS header")
	}
	var n int
	switch frame[3] {
	case 1:
		n = net.IPv4len
	case 4:
		n = net.IPv6len
	case 3:
		var length [1]byte
		if _, err := io.ReadFull(r, length[:]); err != nil || length[0] == 0 {
			return nil, errors.New("invalid domain length")
		}
		frame = append(frame, length[0])
		n = int(length[0])
	default:
		return nil, errors.New("invalid SOCKS address type")
	}
	tail := make([]byte, n+2)
	_, err := io.ReadFull(r, tail)
	return append(frame, tail...), err
}

func (g *gate) handle(client net.Conn) {
	defer client.Close()
	deadline := time.Now().Add(15 * time.Second)
	client.SetDeadline(deadline)
	sourceIP, err := forwardedPeer(client)
	if err != nil || !negotiate(client) {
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
	username, ok := authenticate(s, g)
	if !ok {
		client.Write([]byte{1, 1})
		return
	}
	g.mu.Lock()
	key := markerName([]byte(username))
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
	req, err := addressFrame(client)
	if err != nil {
		client.Write([]byte{5, 1, 0, 1, 0, 0, 0, 0, 0, 0})
		return
	}
	if _, err = backend.Write(req); err != nil {
		return
	}
	reply, err := addressFrame(backend)
	if err != nil {
		return
	}
	if _, err = client.Write(reply); err != nil || reply[1] != 0 {
		return
	}
	var upstream, downstream io.Writer = backend, client
	if g.usage != nil && req[1] == 1 {
		u := g.usage.start(username)
		defer g.usage.finish(u)
		upstream = countedWriter{backend, g.usage, &u.UploadBytes}
		downstream = countedWriter{client, g.usage, &u.DownloadBytes}
	}
	if g.audit != nil && req[1] == 1 {
		a := g.audit.start(username, sourceIP)
		defer g.audit.finish(a)
		upstream = auditWriter{upstream, &a.upload}
		downstream = auditWriter{downstream, &a.download}
	}
	done := make(chan struct{})
	go func() {
		io.Copy(upstream, client)
		backend.(*net.TCPConn).CloseWrite()
		close(done)
	}()
	io.Copy(downstream, backend)
	client.(*net.TCPConn).CloseWrite()
	<-done
}

func main() {
	mountInfo, err := os.ReadFile("/proc/self/mountinfo")
	if err != nil {
		log.Fatal(err)
	}
	withAccounting := false
	for _, line := range strings.Split(string(mountInfo), "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 5 && fields[4] == usageDirectory {
			withAccounting = true
			break
		}
	}
	if os.Geteuid() == 0 {
		if withAccounting {
			// Only the dedicated usage mount becomes writable; the policy remains read-only.
			if err := os.Chown(usageDirectory, 65534, 65534); err != nil {
				log.Fatal(err)
			}
			if err := os.Chmod(usageDirectory, 0700); err != nil {
				log.Fatal(err)
			}
			// Restoring the snapshot through the RouterOS SFTP server can change its
			// owner. Work on the opened regular file, never follow a link as root.
			for _, name := range []string{usageFile, auditFile, auditJournal} {
				path := filepath.Join(usageDirectory, name)
				file, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
				if err == nil {
					info, err := file.Stat()
					if err != nil || !info.Mode().IsRegular() || info.Sys().(*syscall.Stat_t).Nlink != 1 {
						log.Fatal("unsafe accounting snapshot")
					}
					if err := file.Chown(65534, 65534); err != nil {
						log.Fatal(err)
					}
					if err := file.Chmod(0600); err != nil {
						log.Fatal(err)
					}
					file.Close()
				} else if !errors.Is(err, os.ErrNotExist) {
					log.Fatal(err)
				}
			}
		}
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
	var control *sessionControl
	if withAccounting {
		control, err = newControl(usageDirectory)
		if err != nil {
			log.Fatal(err)
		}
		g.usage, err = loadAccounting(usageDirectory)
		if err != nil {
			log.Fatalf("open accounting: %v", err)
		}
		g.audit, err = openSessionAudit(usageDirectory, control.boot)
		if err != nil {
			log.Printf("session audit unavailable: %v", err)
		}
		stop := make(chan os.Signal, 1)
		signal.Notify(stop, syscall.SIGTERM, syscall.SIGINT)
		go func() {
			ticker := time.NewTicker(5 * time.Second)
			for {
				select {
				case <-ticker.C:
					if err := g.audit.flush(); err != nil {
						log.Printf("persist session audit: %v", err)
					}
					if err := g.usage.flush(); err != nil {
						log.Printf("persist accounting: %v", err)
					}
				case <-stop:
					if err := g.audit.flush(); err != nil {
						log.Printf("persist session audit on shutdown: %v", err)
					}
					if err := g.usage.flush(); err != nil {
						log.Printf("persist accounting on shutdown: %v", err)
					}
					os.Exit(0)
				}
			}
		}()
	}
	l, err := net.Listen("tcp4", "127.0.0.1:1082")
	if err != nil {
		log.Fatal(err)
	}
	go func() {
		for now := range time.Tick(time.Second) {
			g.recheck()
			if control != nil {
				_ = control.poll(now, g.disconnect)
			}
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
