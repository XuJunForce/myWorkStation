package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Model a workspace saved before collaboration data existed. A failed first
// write must not leave a half-registered private object in the live hub.
func TestCollaborationUpgradeAndRollback(t *testing.T) {
	a, root := agentApp(t)
	h := a.agents
	const room, source, old = "december", "original", "task-six"
	const member = "test-agent-0"
	ai := h.agentIdx(member)
	if ai < 0 {
		t.Fatal("fixture agent missing")
	}
	h.ws.Agents[ai].Persona = "核对可检验的结果"
	h.ws.Channels = append(h.ws.Channels, AgentChannel{ID: room, Name: "分工", Visibility: "private", Members: []string{member}})
	h.ws.Messages = append(h.ws.Messages, AgentMessage{ID: source, Channel: room, Kind: "message", Author: "user", TaskID: old, Timeline: true, Content: "撤销收藏的并发验收", Created: now()})
	h.ws.Tasks = append(h.ws.Tasks, AgentTask{ID: old, Number: 6, Channel: room, Thread: source, Title: "撤销收藏的并发验收", Source: "message", Assignee: member, Status: "done", Separate: true, Created: now(), Updated: now(), Handoffs: []string{"转交复核", "退回开发", "再次复核"}})
	h.ws.NextTaskNum = 7
	// Persist just the original workspace object, without the private envelope.
	legacy, err := json.Marshal(h.ws)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(root, "agents.json")
	if err = os.WriteFile(path, legacy, 0600); err != nil {
		t.Fatal(err)
	}
	reload := func() {
		t.Helper()
		h, err = openAgentHub(root)
		if err != nil {
			t.Fatal(err)
		}
		a.agents = h
		ai = h.agentIdx(member)
		m := h.message(source)
		task := findTask(h.ws, old)
		if ai < 0 || h.ws.Agents[ai].Persona != "核对可检验的结果" || m == nil || m.TaskID != old || task.Number != 6 || task.Thread != source || task.Assignee != member || task.Status != "done" || len(task.Handoffs) != 3 {
			t.Fatal("upgrade changed the original task, agent or channel")
		}
	}
	reload()
	if err = os.Rename(path, path+".backup"); err != nil {
		t.Fatal(err)
	}
	if err = os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	const push = "/api/agents/notifications/push"
	key := map[string]string{"action": "key"}
	agentCall(t, a, "POST", push, key, 500)
	if h.private.Push.Public != "" || h.private.Push.Private != "" {
		t.Fatal("failed subscription state survived rollback")
	}
	params := map[string]any{"action": "convert_to_task", "timeline": true, "requestId": "retry-six", "title": "独立复核", "agent": "user"}
	endpoint := "/api/agents/messages/" + source
	agentCall(t, a, "POST", endpoint, params, 500)
	if h.message(source).TaskID != old || h.ws.NextTaskNum != 7 {
		t.Fatal("failed conversion changed task identity")
	}
	if err = os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err = os.Rename(path+".backup", path); err != nil {
		t.Fatal(err)
	}
	agentCall(t, a, "POST", push, key, 200)
	secret := h.private.Push.Private
	if secret == "" {
		t.Fatal("expected a new private state")
	}
	first := agentCall(t, a, "POST", endpoint, params, 201).Task
	if first == nil || first.Number == 6 || first.ID == old || first.Thread != source {
		t.Fatal("new task did not keep its own identity")
	}
	reload()
	if h.private.Push.Private != secret {
		t.Fatal("missing private state after restart")
	}
	retried := agentCall(t, a, "POST", endpoint, params, 200).Task
	if retried == nil || retried.ID != first.ID || retried.Number != first.Number {
		t.Fatal("a retry after restart created another task")
	}
	for _, url := range []string{"/api/agents", "/api/agents/sync?channel=" + room, "/api/v1/agents/sync?channel=" + room} {
		code, b := call(t, a, "GET", url, nil)
		if code != 200 || strings.Contains(string(b), secret) || strings.Contains(string(b), "_private") {
			t.Errorf("unexpected response or private state in %s (%d)", url, code)
		}
	}
}
