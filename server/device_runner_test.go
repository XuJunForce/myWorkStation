package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func computerHTTP(t *testing.T, app *App, action computerAction, status int) string {
	t.Helper()
	code, b := call(t, app, "POST", "/api/agents/computers", action)
	if code != status {
		t.Fatalf("%s: want %d got %d %s", action.Action, status, code, clip(string(b), 170))
	}
	return string(b)
}

func newComputerPair(t *testing.T, host, worker *App) deviceHost {
	t.Helper()
	h := host.agents
	h.portalOrigin = "https://rooms.example.org"
	remote := httptest.NewTLSServer(host.collaborationPortal(t.TempDir(), ""))
	t.Cleanup(remote.Close)
	worker.agents.integrationTransport = loopbackClient(remote)
	body := computerHTTP(t, host, computerAction{Action: "invite"}, 200)
	var link struct{ Invitation string }
	if e := json.Unmarshal([]byte(body), &link); e != nil || link.Invitation == "" {
		t.Fatal("missing invitation")
	}
	computerHTTP(t, worker, computerAction{Action: "request", Invite: link.Invitation}, 400)
	computerHTTP(t, worker, computerAction{Action: "request", Invite: link.Invitation, Confirm: true}, 200)
	conn := *worker.agents.private.Fleet.Connection
	if len(conn.Info.Code) != 6 {
		t.Fatal("no code on device")
	}
	if h.private.Fleet.Invitation != "" || h.deviceInfo(conn.Info.ID).State != "pending" {
		t.Fatal("not pending or invitation reusable")
	}
	computerHTTP(t, host, computerAction{Action: "approve", ID: conn.Info.ID, Code: "incorrect", Confirm: true}, 403)
	if host.agents.deviceInfo(conn.Info.ID).State != "pending" {
		t.Fatal("approved without proof")
	}
	computerHTTP(t, host, computerAction{Action: "approve", ID: conn.Info.ID, Code: conn.Info.Code, Confirm: true}, 200)
	if host.agents.deviceInfo(conn.Info.ID).State != "offline" {
		t.Fatal("not offline before heartbeat")
	}
	for _, app := range []*App{host, worker} {
		_, raw := call(t, app, "GET", "/api/agents", nil)
		if strings.Contains(string(raw), conn.Credential) || strings.Contains(string(raw), tokenHash(conn.Credential)) {
			t.Fatal("credential in snapshot")
		}
	}
	return conn
}
func computerHeartbeat(t *testing.T, worker *App, conn deviceHost, beat deviceBeat) pollingResult {
	t.Helper()
	var out pollingResult
	beat.ID = conn.Info.ID
	if e := worker.agents.serviceJSON(context.Background(), conn.Info.Origin, conn.Credential, "/collab/api/device/poll", beat, &out); e != nil {
		t.Fatal(e)
	}
	return out
}
func TestComputerPairLifecycle(t *testing.T) {
	host, _ := agentApp(t)
	worker, _ := agentApp(t)
	h := host.agents
	conn := newComputerPair(t, host, worker)
	device := conn.Info.ID
	const aid = "test-pair"
	h.ws.Agents = append(h.ws.Agents, Agent{ID: aid, Name: "设备验收", Handle: aid, Runtime: "codex", Status: "idle", Enabled: true})
	change := computerAction{Action: "migrate", ID: device, Agent: aid, Confirm: true}
	computerHTTP(t, host, change, 409)
	computerHeartbeat(t, worker, conn, deviceBeat{Codex: true})
	computerHTTP(t, host, change, 200)
	copy := h.ws.Agents[h.agentIdx(aid)]
	copy.Model = "not-a-codex-model"
	if h.bindDevice(&copy, device) == nil {
		t.Fatal("incompatible worker model accepted")
	}
	version, _, _ := h.syncAgentViewLocked(nil, nil, "")
	if h.ws.Agents[h.agentIdx(aid)].WorkerID != device {
		t.Fatal("not migrated")
	}
	h.links.Live[device] = deviceInfo{ID: device, LastSeen: time.Now().Add(-time.Hour).Format(time.RFC3339), Codex: true}
	if h.deviceInfo(device).State != "offline" {
		t.Fatal("stale heartbeat")
	}
	if next, fields, changed := h.syncAgentViewLocked(nil, nil, version); next == version || !changed || !strings.Contains(string(fields["agents"].Data), `"workerState":"offline"`) {
		t.Fatal("offline device did not invalidate browser directory")
	}
	if h.ws.Agents[h.agentIdx(aid)].WorkerState != "" {
		t.Fatal("persisted volatile presence")
	}
	computerHeartbeat(t, worker, conn, deviceBeat{Codex: false})
	agents, _ := h.directoryAgentsLocked()
	if agents[h.agentIdx(aid)].WorkerState != "unavailable" {
		t.Fatal("missing CLI shown as ready")
	}
	h.links.Live[device] = deviceInfo{ID: device, LastSeen: time.Now().Add(-time.Hour).Format(time.RFC3339), Codex: true}

	agentCall(t, host, "POST", "/api/agents/messages", map[string]string{"channel": "dm:" + aid, "content": "用于验证未执行队列的文本"}, 201)
	h.mu.Lock()
	pending := len(h.ws.PendingJobs) == 1 && !h.ws.PendingJobs[0].Started
	h.mu.Unlock()
	if !pending {
		t.Fatal("offline jobs must remain queued")
	}
	change.ID = "local"
	computerHTTP(t, host, change, 409)
	computerHTTP(t, host, computerAction{Action: "revoke", ID: device, Confirm: true}, 200)
	h.Wait()
	ag := h.ws.Agents[h.agentIdx(aid)]
	if ag.Runs > 0 || ag.Enabled || ag.WorkerID != "" || len(h.ws.PendingJobs) > 0 {
		t.Fatal("revocation should stop without local fallback")
	}
	var out pollingResult
	e := worker.agents.serviceJSON(context.Background(), conn.Info.Origin, conn.Credential, "/collab/api/device/poll", deviceBeat{ID: device}, &out)
	if e != serviceFailure(410) {
		t.Fatal("revoked poll")
	}
}
func TestComputerNoReplay(t *testing.T) {
	host, _ := agentApp(t)
	worker, _ := agentApp(t)
	conn := newComputerPair(t, host, worker)
	h := host.agents
	call := &computerRun{device: conn.Info.ID, request: deviceRequest{ID: id(), Prompt: "仅限文字"}, result: make(chan deviceAnswer, 1)}
	h.links.Calls = []*computerRun{call}
	beat := deviceBeat{Codex: true}
	if out := computerHeartbeat(t, worker, conn, beat); out.Job == nil || out.Job.ID != call.request.ID {
		t.Fatal("no dispatch")
	}
	if out := computerHeartbeat(t, worker, conn, beat); out.Job != nil {
		t.Fatal("job replay after crash")
	}
	select {
	case result := <-call.result:
		if !result.Failed {
			t.Fatal("unknown result must not succeed")
		}
	default:
		t.Fatal("host kept waiting")
	}
	beat.Busy = call.request.ID
	if !computerHeartbeat(t, worker, conn, beat).Cancel {
		t.Fatal("cancel orphaned work")
	}
	if (deviceRequest{ID: id(), Prompt: "问题", Model: "--invalid"}).valid() {
		t.Fatal("unsafe model slug")
	}
}
