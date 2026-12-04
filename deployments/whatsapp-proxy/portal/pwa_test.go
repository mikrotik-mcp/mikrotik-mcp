package main

import (
	"encoding/json"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

func TestPortalAppAssets(t *testing.T) {
	const origin = "https://portal.example.net:9443"
	p := loginPortal{hostname: "portal.example.net"}
	request := func(method, url string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, url, nil)
		r.Header.Set("Accept-Language", "fa-IR,fa;q=0.9")
		r.AddCookie(&http.Cookie{Name: formCookie, Value: strings.Repeat("a", 48)})
		out := httptest.NewRecorder()
		p.ServeHTTP(out, r)
		return out
	}

	online := request(http.MethodGet, origin+"/")
	if online.Header().Get("Content-Language") != "en" || !strings.Contains(online.Body.String(), `<html lang="en" dir="ltr">`) || !strings.Contains(online.Body.String(), "Welcome back") {
		t.Fatal("the HTTPS portal must render in English regardless of the browser language")
	}
	_, install, found := strings.Cut(online.Body.String(), `<details id="portal-install">`)
	install, _, closed := strings.Cut(install, "</details>")
	if !found || !closed || !strings.Contains(install, "<summary ") || !strings.Contains(install, `id="install-app"`) || !strings.Contains(install, "Add to Home Screen") || strings.Contains(install, " hidden") {
		t.Fatal("the unenhanced sign-in page must offer an operable installation guide")
	}
	worker := request(http.MethodGet, origin+"/sw.js").Body.String()
	if !strings.Contains(worker, `<html lang="en" dir="ltr">`) || !strings.Contains(worker, "Try again") || strings.Contains(worker, "navigator.language") {
		t.Fatal("the installed portal must remain English when offline")
	}
	files := map[string]string{
		"/manifest.webmanifest": "application/manifest+json",
		"/sw.js":                "text/javascript; charset=utf-8",
		"/icon-180.png":         "image/png",
		"/icon-192.png":         "image/png",
		"/badge-96.png":         "image/png",
		"/icon-512.png":         "image/png",
	}
	for path, mime := range files {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			out := request(method, origin+path)
			if out.Code != http.StatusOK || out.Header().Get("Content-Type") != mime {
				t.Fatalf("%s %s: %d %q", method, path, out.Code, out.Header().Get("Content-Type"))
			}
			assertRobots(t, out, false)
			size, err := strconv.Atoi(out.Header().Get("Content-Length"))
			if err != nil || size == 0 || (method == http.MethodHead && out.Body.Len() != 0) || (method == http.MethodGet && size != out.Body.Len()) {
				t.Fatalf("%s %s returned unexpected content length", method, path)
			}
			if out.Header().Get("Cache-Control") != "no-store" || out.Header().Get("X-Content-Type-Options") != "nosniff" || len(out.Result().Cookies()) != 0 || strings.Contains(out.Body.String(), strings.Repeat("a", 48)) {
				t.Fatalf("%s %s must be public and credential-independent", method, path)
			}
		}
		if out := request(http.MethodPost, origin+path); out.Code != http.StatusMethodNotAllowed || out.Header().Get("Allow") != "GET, HEAD" {
			t.Fatalf("POST to %s returned %d", path, out.Code)
		}
		for _, url := range []string{"https://other.example.net" + path, origin + path + "?token=private"} {
			if out := request(http.MethodGet, url); out.Code != http.StatusNotFound {
				t.Fatalf("served asset outside the portal route: %s", url)
			}
		}
	}
	var manifest struct {
		ID, Display, Scope, Lang string
		StartURL                 string `json:"start_url"`
		Icons                    []struct{ Src, Sizes, Type, Purpose string }
	}
	if err := json.Unmarshal(request(http.MethodGet, origin+"/manifest.webmanifest").Body.Bytes(), &manifest); err != nil {
		t.Fatal(err)
	}
	if manifest.ID != "/" || manifest.Scope != "/" || manifest.StartURL != "/" || manifest.Display != "standalone" || manifest.Lang != "en" {
		t.Fatal("installed app must launch the sign-in GET on its installation origin")
	}
	sizes := map[string]bool{"192x192": false, "512x512": false}
	for _, icon := range manifest.Icons {
		if !strings.HasPrefix(icon.Src, "/icon-") || icon.Type != "image/png" || !strings.Contains(icon.Purpose, "any") {
			t.Fatalf("unexpected app icon: %+v", icon)
		}
		cfg, err := png.DecodeConfig(request(http.MethodGet, origin+icon.Src).Body)
		if err != nil || strconv.Itoa(cfg.Width)+"x"+strconv.Itoa(cfg.Height) != icon.Sizes {
			t.Fatalf("incorrect PNG dimensions: %s", icon.Src)
		}
		sizes[icon.Sizes] = true
	}
	if !sizes["192x192"] || !sizes["512x512"] {
		t.Fatal("missing install icon sizes")
	}
	if out := request(http.MethodGet, origin+"/pwa/manifest.webmanifest"); out.Code != http.StatusNotFound {
		t.Fatal("embedded directory must not be a public file server")
	}
}

func TestPortalNetworkAlertsRequireRememberedSignIn(t *testing.T) {
	for _, test := range []struct {
		name       string
		remembered bool
		expiry     string
	}{
		{"signed out", false, ""}, {"IP grant only", false, "12:00 UTC"},
		{"saved receipt", true, "12:00 UTC"}, {"saved changed network", true, ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			var page strings.Builder
			if err := loginForm.Execute(&page, formData{Username: "test", Remembered: test.remembered, Expiry: test.expiry}); err != nil {
				t.Fatal(err)
			}
			html, _, _ := strings.Cut(page.String(), "<script>")
			for _, id := range []string{"network-alerts", "toggle-alerts", "renew-network"} {
				if strings.Contains(html, `id="`+id+`"`) != test.remembered {
					t.Fatalf("unexpected %s control for this sign-in state", id)
				}
			}
			wantNative := test.remembered && test.expiry == ""
			if strings.Contains(html, `id="network-resume" method="post" action="/"`) != wantNative {
				t.Fatal("the saved-device form must support an explicit renewal without JavaScript")
			}
		})
	}
}

func TestPortalPageAndWorkerLocationPolicy(t *testing.T) {
	const origin = "https://portal.example.net"
	p := loginPortal{hostname: "portal.example.net"}
	for _, test := range []struct{ path, connections string }{
		{"/", "connect-src 'self' https://ipu.revue.ir/ip"},
		{"/sw.js", "connect-src 'self'"},
	} {
		out := httptest.NewRecorder()
		p.ServeHTTP(out, httptest.NewRequest(http.MethodGet, origin+test.path, nil))
		found := false
		for _, directive := range strings.Split(out.Header().Get("Content-Security-Policy"), ";") {
			directive = strings.TrimSpace(directive)
			if strings.HasPrefix(directive, "connect-src ") {
				if directive != test.connections {
					t.Fatalf("%s: unexpected location provider policy %q", test.path, directive)
				}
				found = true
			}
		}
		if !found || out.Code != http.StatusOK {
			t.Fatalf("%s: missing portal connection policy", test.path)
		}
		if test.path == "/" {
			// A browser may serialize the Origin as null on a no-referrer POST.
			// Check this call's own options in the rendered (CSP-pinned) script.
			_, call, present := strings.Cut(out.Body.String(), `read("/public-location", {`)
			options, _, closed := strings.Cut(call, `})).json()`)
			if !present || !closed || !strings.Contains(options, `referrerPolicy: "same-origin"`) {
				t.Fatal("the credentialless public location POST needs its own same-origin referrer policy")
			}
		}
	}
}
