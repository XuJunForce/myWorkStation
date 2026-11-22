package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestMonitorSourceParsingAndBash(t *testing.T) {
	for _, tc := range []struct {
		data, format, path string
		want               float64
		valid              bool
	}{
		{"0", "number", "", 0, true}, {"-4.5", "number", "", -4.5, true},
		{`{"balance_infos":[{"total_balance":"12.35"}]}`, "json", "$.balance_infos[0].total_balance", 12.35, true},
		{`{"a":false}`, "json", "a", 0, false}, {`{"a":12}`, "json", "missing", 0, false},
		{`{"a":12} {}`, "json", "a", 0, false}, {"NaN", "number", "", 0, false}, {"+Inf", "number", "", 0, false},
	} {
		value, err := parseMonitorValue([]byte(tc.data), tc.format, tc.path)
		if (err == nil) != tc.valid || (tc.valid && value != tc.want) {
			t.Errorf("%+v: %v %v", tc, value, err)
		}
	}
	source := MonitorSource{Type: "bash", Command: "printf '42.5'", Format: "number", TimeoutSeconds: 1}
	value, err := collectMonitorSource(context.Background(), source)
	if err != nil || value != 42.5 {
		t.Fatal(value, err)
	}
	source.Command = "false | cat"
	if _, err = collectMonitorSource(context.Background(), source); err == nil {
		t.Fatal("pipeline failure ignored")
	}
	source.Command = "sleep 10 | cat"
	start := time.Now()
	if _, err = collectMonitorSource(context.Background(), source); err == nil || time.Since(start) > 3*time.Second {
		t.Fatal("process group timeout failed", err)
	}
	source.Command = "head -c 1100000 /dev/zero"
	if _, err = collectMonitorSource(context.Background(), source); err == nil {
		t.Fatal("unbounded command output")
	}
}

func TestMonitorHTTPConfigurationAndSecrets(t *testing.T) {
	balance := 18.75
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/balance" || r.Method != "POST" || r.Header.Get("Authorization") != "Bearer secret-token" || r.Header.Get("X-API-Key") != "header-secret" {
			t.Errorf("unexpected HTTP request: %s %s", r.Method, r.URL.Path)
		}
		fmt.Fprintf(w, `{"data":{"balance":%f}}`, balance)
	}))
	defer server.Close()
	a, err := openStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	a.monitor.SkipProbes = true
	source := MonitorSource{Type: "http", BaseURL: server.URL + "/v1", Path: "/balance", Method: "POST", Token: "secret-token", Headers: map[string]string{"X-API-Key": "header-secret"}, Format: "json", JSONPath: "data.balance", IntervalSeconds: 3, TimeoutSeconds: 1}
	code, body := call(t, a, "POST", "/api/monitor/sources/test", map[string]any{"source": source})
	if code != 200 || !strings.Contains(string(body), "18.75") {
		t.Fatal(code, string(body))
	}
	code, body = call(t, a, "POST", "/api/monitor/widgets", map[string]any{"name": "API 余额", "group": "ai", "source": source})
	if code != 201 {
		t.Fatal(code, string(body))
	}
	if strings.Contains(string(body), "secret-token") || strings.Contains(string(body), "header-secret") {
		t.Fatal("credentials leaked")
	}
	var board MonitorBoard
	_ = json.Unmarshal(body, &board)
	widget := board.Widgets[len(board.Widgets)-1]
	if !widget.Source.HasToken || widget.Source.Headers["X-API-Key"] != "••••" {
		t.Fatal("missing credential state")
	}
	widget.Source.JSONPath = "data.balance"
	code, body = call(t, a, "PUT", "/api/monitor/widgets/"+widget.ID, map[string]any{"source": widget.Source})
	if code != 200 {
		t.Fatal(code, string(body))
	}
	saved := a.monitor.board.Widgets[len(a.monitor.board.Widgets)-1]
	if saved.Source.Token != "secret-token" || saved.Source.Headers["X-API-Key"] != "header-secret" {
		t.Fatal("masked save lost credentials")
	}
	// Collection, history, cadence and failed reads retain only real successful samples.
	a.monitor.board.Widgets = []MonitorWidget{saved}
	a.monitor.SkipProbes = false
	a.monitor.collectCycle(true)
	got := a.monitor.board.Widgets[0]
	if got.Value != 18.75 || len(got.History) != 1 || got.Updated == "" {
		t.Fatalf("bad sample: %+v", got)
	}
	a.monitor.collectCycle(false)
	if len(a.monitor.board.Widgets[0].History) != 1 {
		t.Fatal("interval ignored")
	}
	balance = 22.75
	a.monitor.collectCycle(true)
	if a.monitor.board.Widgets[0].Value != 22.75 {
		t.Fatal("live API changes not reflected")
	}
	server.Close()
	a.monitor.collectCycle(true)
	got = a.monitor.board.Widgets[0]
	if got.LastError == "" || got.Status != "error" || got.Value != 22.75 || len(got.History) != 2 {
		t.Fatalf("failure fabricated sample: %+v", got)
	}
	reopened, err := openMonitorStore(a.monitor.root)
	if err != nil || reopened.board.Widgets[0].Source.Token != "secret-token" {
		t.Fatal("persistence failed", err)
	}
	info, _ := os.Stat(filepath.Join(a.monitor.root, "monitor.json"))
	if info.Mode().Perm() != 0600 {
		t.Fatal("credentials file permissions")
	}
}

func TestMonitorSourceMigrationAndManual(t *testing.T) {
	root := t.TempDir()
	board := defaultMonitorBoard()
	board.Widgets[0].Value = 99
	board.Widgets[0].History = []float64{99}
	board.Widgets[0].ManualValue = fptr(99)
	board.Settings.DeepSeekAPIKey = "old-key"
	data, _ := json.Marshal(board)
	_ = os.WriteFile(filepath.Join(root, "monitor.json"), data, 0600)
	ms, err := openMonitorStore(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, w := range ms.board.Widgets {
		if w.Source == nil || len(w.History) != 0 || w.Updated != "" || w.ManualValue != nil {
			t.Fatalf("fabricated legacy data retained: %+v", w)
		}
	}
	if _, err := os.Stat(filepath.Join(root, "monitor.before-sources.json")); err != nil {
		t.Fatal("migration backup missing", err)
	}
	if ms.board.Widgets[0].Source.Command == "" {
		t.Fatal("hardware command hidden")
	}
	a, err := openStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	a.monitor.SkipProbes = true
	code, b := call(t, a, "POST", "/api/monitor/widgets", map[string]any{"name": "手动读数", "value": 7, "source": MonitorSource{Type: "manual"}})
	if code != 201 {
		t.Fatal(code, string(b))
	}
	w := a.monitor.board.Widgets[len(a.monitor.board.Widgets)-1]
	if w.ManualValue == nil || w.Value != 7 {
		t.Fatal("explicit manual source failed")
	}
	code, b = call(t, a, "PUT", "/api/monitor/widgets/"+w.ID, map[string]any{"source": w.Source, "manualValue": 8})
	if code != 200 {
		t.Fatal(code, string(b))
	}
	if *a.monitor.board.Widgets[len(a.monitor.board.Widgets)-1].ManualValue != 8 {
		t.Fatal("manual update discarded")
	}
	for _, s := range []MonitorSource{{Type: "http", BaseURL: "file:///tmp/a"}, {Type: "bash"}, {Type: "http", BaseURL: "https://example.com", Path: "//evil.example"}, {Type: "bash", Command: "true", TimeoutSeconds: 21}} {
		if _, err := prepareSource(s, nil); err == nil {
			t.Fatal("invalid source accepted", s)
		}
	}
}

func TestMonitorSlowSourceDoesNotBlockEditing(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { close(started); <-release; fmt.Fprint(w, "10") }))
	defer server.Close()
	ms := &MonitorStore{root: t.TempDir(), board: MonitorBoard{Widgets: []MonitorWidget{{ID: "slow", Source: &MonitorSource{Type: "http", BaseURL: server.URL, Method: "GET", TimeoutSeconds: 2, IntervalSeconds: 10}}}}}
	done := make(chan struct{})
	go func() { ms.collectCycle(true); close(done) }()
	<-started
	ms.mu.Lock()
	ms.board.Widgets[0].Source = &MonitorSource{Type: "unconfigured"}
	ms.mu.Unlock()
	close(release)
	<-done
	if ms.board.Widgets[0].Updated != "" {
		t.Fatal("stale source result overwrote edited configuration")
	}
}
