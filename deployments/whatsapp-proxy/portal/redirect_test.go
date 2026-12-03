package main

import (
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPortalRedirectCanonicalDestination(t *testing.T) {
	for _, port := range []string{"", "443", "9453"} {
		handler, err := portalRedirect("wa.example.net", port)
		if err != nil {
			t.Fatal(err)
		}
		want := map[string]string{"": "https://wa.example.net:8443/", "443": "https://wa.example.net/", "9453": "https://wa.example.net:9453/"}[port]
		for _, tc := range []struct {
			method, url string
			code        int
		}{
			{"GET", "http://wa.example.net/?old=1", 308},
			{"HEAD", "http://WA.Example.Net:8443/", 308},
			{"GET", "http://other.example.net/", 404},
			{"GET", "http://wa.example.net/.well-known/acme-challenge/unknown", 404},
			{"POST", "http://wa.example.net/", 405},
		} {
			r := httptest.NewRequest(tc.method, tc.url, nil)
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			if w.Code != tc.code || (tc.code == 308 && w.Header().Get("Location") != want) ||
				(tc.code != 308 && w.Header().Get("Location") != "") || len(w.Result().Cookies()) != 0 {
				t.Fatalf("%s %s: %d %v", tc.method, tc.url, w.Code, w.Header())
			}
			assertRobots(t, w, false)
		}
	}
	if _, err := portalRedirect("wa.example.net", "65536"); err == nil {
		t.Fatal("invalid external port accepted")
	}
}

func TestPortalExplicitPortAcceptsPlainHTTPAndTLS(t *testing.T) {
	redirect, err := portalRedirect("wa.example.net", "")
	if err != nil {
		t.Fatal(err)
	}
	// Use a real handshake and the test certificate's trust roots.
	certServer := httptest.NewTLSServer(http.NotFoundHandler())
	defer certServer.Close()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	servePortal(listener, certServer.TLS, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.TLS == nil {
			t.Error("plaintext reached the login handler")
		}
		io.WriteString(w, "secure login")
	}), redirect, make(chan error, 3))
	client := certServer.Client()
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	defer client.CloseIdleConnections()
	for _, scheme := range []string{"http", "https"} {
		req, err := http.NewRequest("GET", scheme+"://"+listener.Addr().String()+"/", nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Host = "wa.example.net:8443"
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil {
			t.Fatal(err)
		}
		if scheme == "http" && (resp.StatusCode != 308 || resp.Header.Get("Location") != "https://wa.example.net:8443/" || strings.Contains(string(body), "secure login")) {
			t.Fatalf("plaintext response %d %s", resp.StatusCode, body)
		}
		if scheme == "https" && (resp.StatusCode != 200 || string(body) != "secure login") {
			t.Fatalf("TLS response %d %s", resp.StatusCode, body)
		}
	}
}
