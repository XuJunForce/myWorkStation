// mws-push serves the standalone, path-scoped Web Push companion.
// It accepts only a systemd Unix socket. It cannot access the workstation.
package main

import (
	"embed"
	"encoding/hex"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"myworkstation/internal/pushbridge"
)

//go:embed public/*
var files embed.FS
var assets = map[string]string{
	"index.html":           "text/html; charset=utf-8",
	"app.css":              "text/css; charset=utf-8",
	"app.js":               "text/javascript; charset=utf-8",
	"sw.js":                "text/javascript; charset=utf-8",
	"manifest.webmanifest": "application/manifest+json",
	"icon-192.png":         "image/png",
	"icon-512.png":         "image/png",
}

func companion(origin string, relay *pushbridge.Relay) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; worker-src 'self'; connect-src 'self'; manifest-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()")
		h.Set("Cache-Control", "no-store")
		if "https://"+r.Host != origin || !strings.HasPrefix(r.URL.Path, pushbridge.Path) {
			w.WriteHeader(404)
			return
		}
		name := strings.TrimPrefix(r.URL.Path, pushbridge.Path)
		if strings.HasPrefix(name, "api/") {
			relay.ServeHTTP(w, r)
			return
		}
		if name == "" {
			name = "index.html"
		}
		kind, ok := assets[name]
		if !ok || (r.Method != "GET" && r.Method != "HEAD") {
			w.WriteHeader(404)
			return
		}
		b, err := files.ReadFile("public/" + name)
		if err != nil {
			w.WriteHeader(500)
			return
		}
		if name == "sw.js" {
			h.Set("Service-Worker-Allowed", pushbridge.Path)
		}
		h.Set("Content-Type", kind)
		h.Set("Content-Length", fmt.Sprint(len(b)))
		if r.Method == "GET" {
			_, _ = w.Write(b)
		}
	})
}
func main() {
	origin := os.Getenv("MWS_PUSH_ORIGIN")
	u, e := url.Parse(origin)
	if e != nil || u.Scheme != "https" || u.Hostname() == "" || origin != "https://"+u.Host {
		log.Fatal("invalid HTTPS origin")
	}
	hash, e := hex.DecodeString(os.Getenv("MWS_PUSH_OWNER_SHA256"))
	if e != nil || len(hash) != 32 {
		log.Fatal("missing owner fingerprint")
	}
	if os.Getenv("LISTEN_FDS") != "1" || os.Getenv("LISTEN_PID") != fmt.Sprint(os.Getpid()) {
		log.Fatal("systemd socket required")
	}
	fd := os.NewFile(3, "notification-socket")
	listener, e := net.FileListener(fd)
	_ = fd.Close()
	if e != nil || listener.Addr().Network() != "unix" {
		log.Fatal("Unix socket required")
	}
	relay := pushbridge.NewRelay(origin, [32]byte(hash))
	go func() {
		for range time.Tick(15 * time.Second) {
			relay.Sweep()
		}
	}()
	srv := &http.Server{Handler: companion(origin, relay), ReadHeaderTimeout: 4 * time.Second, ReadTimeout: 7 * time.Second, WriteTimeout: 8 * time.Second, IdleTimeout: 20 * time.Second, MaxHeaderBytes: 8192}
	log.Fatal(srv.Serve(listener))
}
