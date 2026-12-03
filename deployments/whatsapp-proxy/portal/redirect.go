package main

import (
	"errors"
	"net"
	"net/http"
	"strconv"
	"strings"
)

// The portal and chat can share a hostname on different public ports.
// Always build the destination from the installation's settings.
func portalRedirect(host, port string) (http.Handler, error) {
	if err := publicHost(host); err != nil {
		return nil, err
	}
	if port == "" {
		port = "8443"
	}
	n, err := strconv.ParseUint(port, 10, 16)
	if err != nil || n == 0 {
		return nil, errors.New("WA_PORTAL_PORT must be a public TCP port (1–65535)")
	}
	authority := host
	if n != 443 {
		authority = net.JoinHostPort(host, strconv.Itoa(int(n)))
	}
	target := "https://" + authority + "/"
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		hostname := r.Host
		if name, _, err := net.SplitHostPort(hostname); err == nil {
			hostname = name
		}
		if !strings.EqualFold(hostname, host) || r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "Open the HTTPS sign-in page.", http.StatusMethodNotAllowed)
			return
		}
		http.Redirect(w, r, target, http.StatusPermanentRedirect)
	}), nil
}
