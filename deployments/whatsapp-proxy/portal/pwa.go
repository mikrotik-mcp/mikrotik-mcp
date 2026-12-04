package main

import (
	"embed"
	"net/http"
	"strconv"
)

//go:embed pwa/*
var portalAssets embed.FS

// Keep the worker at the origin root so it can handle the installed start URL.
// Only these public files are served. No asset endpoint processes form cookies.
func servePortalAsset(w http.ResponseWriter, r *http.Request) {
	var contentType string
	switch r.URL.Path {
	case "/manifest.webmanifest":
		contentType = "application/manifest+json"
	case "/sw.js":
		contentType = "text/javascript; charset=utf-8"
		// Workers apply their own response's CSP to fetch(), including navigations.
		w.Header().Set("Content-Security-Policy", "default-src 'none'; connect-src 'self'")
	case "/icon-180.png", "/icon-192.png", "/icon-512.png", "/badge-96.png":
		contentType = "image/png"
	default:
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "Method unavailable", http.StatusMethodNotAllowed)
		return
	}
	body, err := portalAssets.ReadFile("pwa" + r.URL.Path)
	if err != nil {
		http.Error(w, "Unavailable", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	if r.Method == http.MethodGet {
		w.Write(body)
	}
}
