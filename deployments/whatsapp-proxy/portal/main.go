package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/caddyserver/certmagic"
	"golang.org/x/net/netutil"
)

const privateDir = "/run/whatsapp-private"
const policyDir = "/run/whatsapp-access"
const ready = "/run/whatsapp-portal.ready"

func portalTLS(ctx context.Context, host string) (*tls.Config, func(), error) {
	config := &tls.Config{MinVersion: tls.VersionTLS12}
	cleanup := func() {}
	switch os.Getenv("WA_ACME") {
	case "", "false":
		pair, err := tls.LoadX509KeyPair(filepath.Join(privateDir, "server.crt"), filepath.Join(privateDir, "server.key"))
		if err != nil {
			return nil, cleanup, err
		}
		if err := pair.Leaf.VerifyHostname(host); err != nil {
			return nil, cleanup, err
		}
		config.Certificates = []tls.Certificate{pair}
	case "true":
		dir := "/run/whatsapp-acme"
		if fi, err := os.Lstat(dir); err != nil || !fi.IsDir() {
			return nil, cleanup, errors.New("mount a private writable directory at /run/whatsapp-acme")
		}
		if err := os.Chmod(dir, 0700); err != nil {
			return nil, cleanup, err
		}
		storage := &certmagic.FileStorage{Path: dir}
		var manager *certmagic.Config
		cache := certmagic.NewCache(certmagic.CacheOptions{GetConfigForCert: func(certmagic.Certificate) (*certmagic.Config, error) { return manager, nil }})
		cleanup = cache.Stop
		manager = certmagic.New(cache, certmagic.Config{Storage: storage})
		manager.Issuers = []certmagic.Issuer{certmagic.NewACMEIssuer(manager, certmagic.ACMEIssuer{CA: certmagic.LetsEncryptProductionCA, Agreed: true, DisableTLSALPNChallenge: true, Email: os.Getenv("WA_ACME_EMAIL")})}
		if err := manager.ManageAsync(ctx, []string{host}); err != nil {
			cleanup()
			return nil, func() {}, err
		}
		config.GetCertificate = func(hello *tls.ClientHelloInfo) (*tls.Certificate, error) {
			if !strings.EqualFold(hello.ServerName, host) {
				return nil, errors.New("unknown portal hostname")
			}
			return manager.GetCertificate(hello)
		}
	default:
		return nil, cleanup, errors.New("WA_ACME must be true or false")
	}
	return config, cleanup, nil
}

// Prove that the public portal listener serves a valid certificate for the
// configured hostname. Asynchronous ACME issuance may take several minutes.
func checkReadiness(ctx context.Context, host string, server *tls.Config) {
	client := &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}
	if len(server.Certificates) == 1 {
		client.RootCAs = x509.NewCertPool()
		client.RootCAs.AddCert(server.Certificates[0].Leaf)
	}
	dialer := tls.Dialer{Config: client, NetDialer: &net.Dialer{Timeout: 3 * time.Second}}
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		conn, err := dialer.DialContext(ctx, "tcp4", "127.0.0.1:8443")
		if err == nil {
			conn.Close()
			if !regular(ready) {
				if err := os.WriteFile(ready, []byte("ready\n"), 0600); err != nil {
					log.Print("Cannot mark portal ready")
				}
			}
		} else {
			os.Remove(ready)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
func run() error {
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer cancel()
	host := os.Getenv("WA_PORTAL_HOST")
	if err := publicHost(host); err != nil {
		return err
	}
	endpoint, e := netip.ParseAddrPort(os.Getenv("RADIUS_SERVER"))
	if e != nil || !endpoint.Addr().Is4() || endpoint.Port() == 0 {
		return errors.New("RADIUS_SERVER must be IPv4:port")
	}
	raw, e := os.ReadFile(filepath.Join(privateDir, "radius.secret"))
	if e != nil {
		return e
	}
	// Accept a single conventional line ending while retaining spaces in secrets.
	secret := bytes.TrimSuffix(bytes.TrimSuffix(raw, []byte("\n")), []byte("\r"))
	if !validSecret(secret) {
		return errors.New("invalid shared secret file")
	}
	ttl, e := seconds(os.Getenv("WA_LEASE_SECONDS"))
	if e != nil {
		return e
	}
	nas := radiusNAS{server: endpoint.String(), secret: secret, ttl: ttl}
	config, cleanup, e := portalTLS(ctx, host)
	if e != nil {
		return e
	}
	defer cleanup()
	g := newGate(policyDir)
	phoneHost := os.Getenv("WA_PROXY_HOST")
	if phoneHost == "" {
		phoneHost = host
	}
	public, e := phoneEndpoint(phoneHost, os.Getenv("WA_CHAT_PORT"), os.Getenv("WA_MEDIA_PORT"))
	if e != nil {
		return e
	}
	portal := loginPortal{endpoint: public, gate: g, hostname: host, login: nas.login, limits: make(map[netip.Addr]loginAttempt), slots: make(chan struct{}, 8)}
	server := &http.Server{Handler: &portal, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 12 * time.Second, WriteTimeout: 12 * time.Second, IdleTimeout: 15 * time.Second, MaxHeaderBytes: 8192, ErrorLog: log.New(io.Discard, "", 0)}
	listener, e := net.Listen("tcp4", ":8443")
	if e != nil {
		return e
	}
	defer listener.Close()
	errc := make(chan error, 4)
	for _, port := range [][2]int{{443, 10443}, {5222, 15222}, {587, 10587}} {
		listen, e := net.ListenTCP("tcp4", &net.TCPAddr{Port: port[0]})
		if e != nil {
			return e
		}
		defer listen.Close()
		go func() { errc <- g.serve(listen, fmt.Sprintf("127.0.0.1:%d", port[1])) }()
	}
	go g.sweep(ctx)
	go func() { errc <- server.Serve(tls.NewListener(netutil.LimitListener(listener, 64), config)) }()
	go checkReadiness(ctx, host, config)
	defer os.Remove(ready)
	select {
	case <-ctx.Done():
		return nil
	case e := <-errc:
		return e
	}
}
func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
