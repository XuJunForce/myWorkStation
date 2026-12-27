package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Only the transport changes. Exercise the actual MCP client, JSON-RPC
// discovery and tool invocation on an isolated HTTPS server.
type loopbackRoute struct {
	url  *url.URL
	base http.RoundTripper
}

func (t loopbackRoute) RoundTrip(r *http.Request) (*http.Response, error) {
	req := r.Clone(r.Context())
	req.URL.Host = t.url.Host
	req.Host = t.url.Host
	return t.base.RoundTrip(req)
}
func loopbackClient(s *httptest.Server) http.RoundTripper {
	u, _ := url.Parse(s.URL)
	return loopbackRoute{u, s.Client().Transport}
}
func TestAppPermissionsAndMCP(t *testing.T) {
	a, root := agentApp(t)
	h := a.agents
	const key = "fixture-only-account-596"
	var calls atomic.Int32
	server := mcp.NewServer(&mcp.Implementation{Name: "例子", Version: "1.0"}, nil)
	server.AddTool(&mcp.Tool{Name: "get_report", Description: "查阅报告", InputSchema: map[string]any{"type": "object", "properties": map[string]any{"topic": map[string]any{"type": "string"}}}}, func(ctx context.Context, req *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		if !strings.Contains(string(req.Params.Arguments), "分组") {
			t.Error("tool arguments omitted")
		}
		calls.Add(1)
		return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: "仅向本轮提供的数据 " + key}}}, nil
	})
	handler := mcp.NewStreamableHTTPHandler(func(r *http.Request) *mcp.Server { return server }, &mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true})
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+key {
			w.WriteHeader(401)
			return
		}
		handler.ServeHTTP(w, r)
	}))
	defer srv.Close()
	h.integrationTransport = loopbackClient(srv)
	path := "/api/agents/applications"
	act := func(in appChange, want int) map[string]*workspaceApplication {
		t.Helper()
		status, b := call(t, a, "POST", path, in)
		if status != want || strings.Contains(string(b), key) {
			t.Fatalf("%s returned %d, want %d or leaked credentials: %s", in.Action, status, want, b)
		}
		var result struct {
			Installed map[string]*workspaceApplication
		}
		_ = json.Unmarshal(b, &result)
		return result.Installed
	}
	for _, url := range []string{"http://foo.invalid/", "https://example.com/?api_key=token", "https://a:b@tools.example.org", "https://127.0.0.1/", "https://[::1]/", "https://[::ffff:10.0.0.1]/", "https://workspace.local/", "https://169.254.169.254/"} {
		if _, ok := integrationURL(url); ok {
			t.Fatal(url)
		}
	}
	cfg := appChange{Action: "inspect", Name: "会议", Key: key, Endpoint: "https://tool.example.org/mcp", Tools: []string{"get_report"}, Label: "协作账号"}
	act(cfg, 200)
	cfg.Action = "install_mcp"
	apps := act(cfg, 200)
	var app *workspaceApplication
	for _, v := range apps {
		app = v
	}
	if app == nil || len(app.Tools) != 1 || len(app.Accounts) != 1 || !app.Accounts[0].Auth || app.granted("codex") {
		t.Fatalf("initial app: %#v", app)
	}
	if calls.Load() != 0 {
		t.Fatal("tool execution during discovery")
	}
	const aid = "codex"
	ch := privateConversation(t, a, []string{aid})
	request := func(task bool) string {
		t.Helper()
		h.mu.Lock()
		defer h.mu.Unlock()
		m := h.addMessageLocked(AgentMessage{Author: "user", Kind: "message", Channel: ch, Content: "请读应用报告"})
		j := agentJob{agent: aid, generation: h.ws.Agents[h.agentIdx(aid)].Generation, thread: m.ID, trigger: m.ID, channel: ch}
		if task {
			h.ws.Tasks = append(h.ws.Tasks, AgentTask{ID: "fixture-task", Thread: m.ID, Channel: ch, Assignee: aid, Status: "blocked"})
			j.taskID = "fixture-task"
		}
		cmd := `USE_APP: {"app":"` + app.ID + `","tool":"get_report","arguments":{"topic":"分组"}}`
		j.id = id()
		h.ws.PendingJobs = append(h.ws.PendingJobs, queuedJob(j))
		mid, reason := h.makeApplicationCard(j, cmd)
		h.removeQueuedJobLocked(j.id)
		if mid == "" {
			t.Fatal(reason)
		}
		if err := h.persistLocked(); err != nil {
			t.Fatal(err)
		}
		return h.message(mid).AppCard.ID
	}
	rid := request(false)
	act(appChange{Action: "reject", Request: rid}, 200)
	act(appChange{Action: "allow", Request: rid}, 409)
	old := request(false)
	act(appChange{Action: "revoke", ID: app.ID, Agent: aid}, 200)
	act(appChange{Action: "allow", Request: old}, 409)
	again := request(false)
	cfg.Action = "connect"
	cfg.ID = app.ID
	cfg.Label = "第二个账号"
	ac := act(cfg, 200)[app.ID].Accounts[1]
	act(appChange{Action: "default", ID: app.ID, Account: ac.ID}, 200)
	act(appChange{Action: "allow", Request: again}, 409)
	if calls.Load() != 0 {
		t.Fatal("revoked card called server")
	}
	req := request(true)
	entered, release := make(chan string, 1), make(chan struct{})
	h.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		entered <- prompt
		<-release
		return "", context.Canceled
	}
	act(appChange{Action: "allow", Request: req}, 200)
	prompt := <-entered
	for _, path := range []string{"/api/agents", "/api/agents/sync?directory=1", "/api/agents/applications"} {
		_, data := call(t, a, "GET", path, nil)
		if strings.Contains(string(data), key) || strings.Contains(string(data), "仅向本轮提供的数据") {
			t.Errorf("private credential or raw result in %s", path)
		}
	}
	close(release)
	h.Wait()
	if !strings.Contains(prompt, "仅向本轮提供的数据") || strings.Contains(prompt, key) || calls.Load() != 1 || len(h.private.Apps.Results) > 0 || findTask(h.ws, "fixture-task").Turns != 1 {
		t.Error("approved response did not return safely into task")
	}
	act(appChange{Action: "allow", Request: req}, 409)
	rid = request(false)
	h.appCardStatus(h.private.Apps.Requests[rid], "running")
	if err := h.persistLocked(); err != nil {
		t.Fatal(err)
	}
	fresh, err := openAgentHub(root)
	if err != nil {
		t.Fatal(err)
	}
	if fresh.private.Apps.Requests[rid] != nil {
		t.Error("could replay interrupted call")
	}
	act(appChange{Action: "disconnect", ID: app.ID, Account: ac.ID}, 200)
	if len(h.private.Apps.Credentials) != 1 {
		t.Fatal("disconnected secret persisted")
	}
	act(appChange{Action: "uninstall", ID: app.ID}, 200)
	if len(h.private.Apps.Credentials) != 0 || len(h.private.Apps.Installed) != 0 || calls.Load() != 1 {
		t.Fatal("uninstall did not release connection")
	}
}
