package main

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestAgecImportPreservesOwnerHistoryOnly(t *testing.T) {
	start := time.Date(2026, 12, 19, 3, 4, 0, 7000000, time.UTC)
	item := func(key, sender string, sec int) AgentMessage {
		return AgentMessage{ID: key, Channel: "dm:local", Author: sender, Content: key, Created: start.Add(time.Duration(sec) * time.Second).Format(time.RFC3339Nano)}
	}
	first, answer, reminder := item("question", "user", 0), item("answer", "local", 7), item("reminder", "local", 9)
	reminder.Thread = first.ID
	external, deleted, foreign := item("webhook", "user", 1), item("deleted", "local", 3), item("foreign", "user", 4)
	external.BotExternal, deleted.Recalled, foreign.Channel = true, "recalled", "dm:other"
	h := &AgentHub{botMode: true, ws: AgentWorkspace{
		Bots: &BotSpace{Profiles: map[string]*BotProfile{"local": {Icon: "🐱"}}},
		Agents: []Agent{
			{ID: "local", Name: "泡泡", Runtime: "codex", Model: "model", Reasoning: "high", Specialty: "角色", MemoryMD: "记忆", Enabled: true,
				Notes: map[string]string{"skills/report/SKILL.md": "记录", "skills/../escape/SKILL.md": "ignore", "other": "ignore"}},
			{ID: "gone", Name: "gone", Archived: true},
		},
		Messages: []AgentMessage{reminder, first, external, deleted, foreign, item("unknown", "somebody", 5), answer},
		Traces:   []AgentTrace{{Action: "run", MessageID: answer.ID, DurationMs: 6000}},
	}, archive: []AgentMessage{first}}
	dir := filepath.Join(t.TempDir(), "agec")
	if err := h.prepareAgecImport(dir); err != nil {
		t.Fatal(err)
	}
	staged := filepath.Join(dir, "workstation-import-v1.json")
	data, err := os.ReadFile(staged)
	if err != nil {
		t.Fatal(err)
	}
	if info, err := os.Stat(staged); err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("expected a private staged import: %v", err)
	}
	var profiles []agecProfile
	if json.Unmarshal(data, &profiles) != nil || len(profiles) != 1 {
		t.Fatal("unexpected bot list")
	}
	p := profiles[0]
	if p.Avatar != "mascot:H2" || p.Name != "泡泡" || p.Soul != "角色" || p.Memory != "记忆" || p.Paused || p.Reasoning != "high" || len(p.Skills) != 1 || p.Skills["report"] != "记录" {
		t.Fatalf("unexpected profile %+v", p)
	}
	if len(p.Messages) != 3 || p.Messages[0].At != start.UnixMilli() || p.Messages[0].Role != "user" || p.Messages[1].Duration != 6000 || p.Messages[2].ID != "reminder" {
		t.Fatalf("unexpected owner chat %+v", p.Messages)
	}
	h.ws.Messages = nil
	if err := h.prepareAgecImport(dir); err != nil {
		t.Fatal(err)
	}
	next, _ := os.ReadFile(staged)
	if string(data) != string(next) {
		t.Fatal("replaced an interrupted import")
	}
	if err := os.Rename(staged, filepath.Join(dir, "workstation-imported-v1.json")); err != nil {
		t.Fatal(err)
	}
	if err := h.prepareAgecImport(dir); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(staged); !os.IsNotExist(err) {
		t.Fatal("staged a completed import again")
	}
	h.botMode = false
	if len(h.agecProfiles()) != 0 {
		t.Fatal("imported the multi-agent workspace")
	}
}

func TestAgecEnvironment(t *testing.T) {
	dir := t.TempDir()
	root, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"WORK_CLI_AGEC_DATA", "ORCA_USER_DATA", "ORCA_TOKEN", "MWS_MYSQLD", "NODE_OPTIONS", "NODE_PATH", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "ELECTRON_RUN_AS_NODE"} {
		t.Setenv(key, "excluded-from-child")
	}
	t.Setenv("GIT_CEILING_DIRECTORIES", "/example")
	env := agecEnv(dir)
	if strings.Contains(strings.Join(env, "\n"), "excluded-from-child") || !slices.Contains(env, "WORK_CLI_AGEC_DATA="+dir) || !slices.Contains(env, "ORCA_USER_DATA="+dir) || !slices.Contains(env, "GIT_CEILING_DIRECTORIES="+root+string(os.PathListSeparator)+"/example") {
		t.Fatal("unexpected embedded host environment")
	}
	d := filepath.Join(dir, "alias")
	if err := os.Symlink(dir, d); err != nil {
		t.Fatal(err)
	}
	h := &AgentHub{}
	if err := h.prepareAgecImport(d); err == nil {
		t.Fatal("followed an unrelated profile")
	}
}

func TestAgecRuntimeIdentity(t *testing.T) {
	o := agecBots{root: t.TempDir()}
	const endpoint = "ws://127.0.0.1:40123"
	meta := `{"runtimeId":"instance","authToken":"private","transports":[{"kind":"unix","endpoint":"/tmp/only-this.sock"},{"kind":"websocket","endpoint":"ws://127.0.0.1:40123"}]}`
	if err := os.WriteFile(filepath.Join(o.root, "orca-runtime.json"), []byte(meta), 0600); err != nil {
		t.Fatal(err)
	}
	for _, r := range []agecReady{
		{ID: "old", Endpoint: endpoint}, {ID: "instance", Endpoint: "ws://127.0.0.1:40124"}, {ID: "instance", Endpoint: endpoint + "/else"},
		{ID: "instance", Endpoint: "ws://127.0.0.1@elsewhere:4000"}, {ID: "instance", Endpoint: "ws://127.0.0.1:0"},
	} {
		if _, err := o.resolveRuntime(r); err == nil {
			t.Errorf("accepted invalid record %v", r)
		}
	}
	rt, err := o.resolveRuntime(agecReady{ID: "instance", Endpoint: endpoint})
	if err != nil || rt.socket != "/tmp/only-this.sock" || rt.upstream.Host != "127.0.0.1:40123" {
		t.Fatal("valid host rejected", err)
	}
}

func TestAgecBrowserTransport(t *testing.T) {
	o := &agecBots{release: t.TempDir(), state: "starting"}
	mux := http.NewServeMux()
	(&App{agec: o}).registerAgecBots(mux)
	const local = "http://127.0.0.1:47821"
	const pair = "/api/bots/agec/session"
	const socket = "/api/bots/agec/socket?agec-client=web"
	for _, test := range []struct {
		method, path, origin, site, body string
		want                             int
	}{
		{"POST", pair, local, "same-origin", "{}", 503},
		{"POST", pair, local, "cross-site", "{}", 403},
		{"POST", pair, "", "same-origin", "{}", 403},
		{"POST", pair, "http://localhost:5173", "same-origin", "{}", 403},
		{"POST", pair + "?token=x", local, "same-origin", "{}", 403},
		{"POST", pair, local, "same-origin", `{"method":"somethingElse"}`, 400},
		{"POST", pair, local, "same-origin", `{"deviceId":"a"}{}`, 400},
		{"POST", pair, local, "same-origin", strings.Repeat(" ", 4096) + "{}", 400},
		{"GET", socket, local, "same-origin", "", 503},
		{"GET", socket, local, "cross-site", "", 403},
		{"GET", socket + "&token=x", local, "same-origin", "", 403},
		{"GET", "/agec-bots/agec/agecd.js", local, "same-origin", "", 404},
		{"GET", "/api/bots/sync", local, "same-origin", "", 404},
	} {
		req := httptest.NewRequest(test.method, local+test.path, strings.NewReader(test.body))
		req.Header.Set("Origin", test.origin)
		req.Header.Set("Sec-Fetch-Site", test.site)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Workstation-Bots", "1")
		req.Header.Set("Upgrade", "websocket")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, req)
		if w.Code != test.want {
			t.Errorf("%s %s received %d, want %d", test.method, test.path, w.Code, test.want)
		}
	}
}

func TestAgecPairingUsesOnlyThisHost(t *testing.T) {
	// macOS has a short sockaddr_un: keep the test socket path short as well.
	dir, err := os.MkdirTemp("/tmp", "mws-bots-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "s")
	listener, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	rt := &agecRuntime{socket: sock, id: "current", token: "host-only-key", upstream: url.URL{Scheme: "http", Host: "127.0.0.1:41120"}}
	done := make(chan error, 1)
	go func() {
		c, e := listener.Accept()
		if e != nil {
			done <- e
			return
		}
		defer c.Close()
		_ = c.SetDeadline(time.Now().Add(5 * time.Second))
		var req struct {
			ID, Method, AuthToken string
			Params                any
		}
		if e := json.NewDecoder(c).Decode(&req); e != nil {
			done <- e
			return
		}
		if req.Method != "pairing.listDevices" || req.AuthToken != rt.token || req.Params != nil {
			done <- io.ErrUnexpectedEOF
			return
		}
		enc := json.NewEncoder(c)
		_ = enc.Encode(map[string]bool{"_keepalive": true})
		done <- enc.Encode(map[string]any{"id": req.ID, "ok": true, "_meta": map[string]string{"runtimeId": rt.id},
			"result": map[string]any{"devices": []map[string]string{{"deviceId": "browser", "scope": "runtime"}}}})
	}()
	ok, err := rt.paired(context.Background(), "browser")
	if err != nil || !ok {
		t.Fatalf("expected previously paired browser: %v", err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestAgecDataDir(t *testing.T) {
	base := t.TempDir()
	target := filepath.Join(base, "agec")
	legacy := filepath.Join(base, "orca")
	check := func(want string) {
		t.Helper()
		got, err := agecDataDir(base)
		if err != nil || got != want {
			t.Fatalf("got %q, %v, want %q", got, err, want)
		}
	}
	check(target)
	for _, dir := range []string{target, legacy} {
		if err := os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	check(target)
	if err := os.WriteFile(filepath.Join(legacy, "existing"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	check(legacy)
	if err := os.WriteFile(filepath.Join(target, "new"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := agecDataDir(base); err == nil {
		t.Fatal("silently selected one of two profiles")
	}
}

func TestAgecDataDirRejectsLink(t *testing.T) {
	base := t.TempDir()
	if err := os.Symlink(t.TempDir(), filepath.Join(base, "orca")); err != nil {
		t.Fatal(err)
	}
	if _, err := agecDataDir(base); err == nil {
		t.Fatal("followed profile symlink")
	}
}
