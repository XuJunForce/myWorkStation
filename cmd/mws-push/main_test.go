package main

import (
	"net/http/httptest"
	"strings"
	"testing"

	"myworkstation/internal/pushbridge"
)

func TestCompanionScope(t *testing.T) {
	const origin = "https://example.test"
	svc := companion(origin, pushbridge.NewRelay(origin, [32]byte{}))
	for _, pair := range []struct {
		path   string
		status int
	}{
		{"/", 404}, {"/mws-push/", 200}, {"/mws-push/index.html", 200}, {"/mws-push/../", 404}, {"/mws-push/api/poll", 404}, {"/api/agents", 404}, {"/mws-push/sw.js", 200}, {"/mws-push/icon-192.png", 200}, {"/mws-push/icon-512.png", 200}, {"/mws-push/app.js", 200}, {"/mws-push/app.css", 200}, {"/mws-push/manifest.webmanifest", 200},
	} {
		r := httptest.NewRequest("GET", origin+pair.path, nil)
		w := httptest.NewRecorder()
		svc.ServeHTTP(w, r)
		if w.Code != pair.status || !strings.Contains(w.Header().Get("Content-Security-Policy"), "frame-ancestors 'none'") {
			t.Errorf("public route %s status %d", pair.path, w.Code)
		}
		if pair.status == 200 && w.Body.Len() < 60 {
			t.Error("empty asset")
		}
		if pair.path == "/mws-push/sw.js" && w.Header().Get("Service-Worker-Allowed") != pushbridge.Path {
			t.Error("scope")
		}
	}
}
