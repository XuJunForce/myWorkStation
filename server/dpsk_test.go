package main

import (
	"bytes"
	"net/http/httptest"
	"os/exec"
	"strings"
	"testing"
)

func TestDPSKAutoStartReportsFailure(t *testing.T) {
	d := newDPSK(t.TempDir())
	d.repo = t.TempDir()
	if err := d.autoStart(); err == nil {
		t.Fatal("missing source should fail startup")
	}
	w := httptest.NewRecorder()
	d.status(w, httptest.NewRequest("GET", "/api/dpsk", nil))
	if !strings.Contains(w.Body.String(), `"state":"error"`) || !strings.Contains(w.Body.String(), "找不到 Harness 源码") {
		t.Fatalf("startup failure not visible: %s", w.Body.String())
	}
}

func TestDPSKAutoStartKeepsOwnedProcess(t *testing.T) {
	d := newDPSK(t.TempDir())
	cmd := &exec.Cmd{}
	d.cmd = cmd
	d.state = "ready"
	if err := d.autoStart(); err != nil {
		t.Fatal(err)
	}
	if d.cmd != cmd || d.state != "ready" {
		t.Fatal("automatic startup replaced the owned process")
	}
}

func TestDPSKReadinessAndLogRedaction(t *testing.T) {
	d := newDPSK(t.TempDir())
	var log bytes.Buffer
	out := &dpskOutput{d: d, log: &log}
	for _, part := range []string{"boot\ndsh web: http://127.0.0.1:3080/?to", "ken=secret_test-123\nready\n"} {
		if _, err := out.Write([]byte(part)); err != nil {
			t.Fatal(err)
		}
	}
	if d.state != "ready" || d.launchURL != "http://127.0.0.1:3080/?token=secret_test-123" {
		t.Fatalf("readiness not captured: %s", d.state)
	}
	if strings.Contains(log.String(), "secret_test-123") || !strings.Contains(log.String(), "[redacted]") {
		t.Fatal("launch credential leaked into logs")
	}
}

func TestDPSKMissingSourceAndBrowserFence(t *testing.T) {
	a, err := openStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	a.dpsk.repo = t.TempDir()
	h := a.handler(t.TempDir())
	for _, tc := range []struct {
		method, path, origin string
		want                 int
	}{
		{"GET", "/api/dpsk", "", 200},
		{"POST", "/api/dpsk/start", "", 400},
		{"POST", "/api/dpsk/start", "https://example.com", 403},
		{"GET", "/api/dpsk/start", "", 404},
	} {
		req := httptest.NewRequest(tc.method, "http://127.0.0.1:47821"+tc.path, nil)
		if tc.origin != "" {
			req.Header.Set("Origin", tc.origin)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != tc.want {
			t.Fatalf("%s %s = %d: %s", tc.method, tc.path, w.Code, w.Body.String())
		}
		if tc.path == "/api/dpsk" && w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("credential-bearing status may be cached")
		}
	}
}
