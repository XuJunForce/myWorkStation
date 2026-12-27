package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestMain(m *testing.M) {
	runManagedMode()
	os.Exit(m.Run())
}

func TestEmptyWorkspace(t *testing.T) {
	root := t.TempDir()
	a, err := openWorkspace(root, nil)
	if err != nil {
		t.Fatal(err)
	}
	ws := a.agents.ws
	if len(ws.Humans) != 1 || ws.Humans[0].ID != "user" || len(ws.Agents)+len(ws.Messages)+len(ws.Reminders)+len(ws.Artifacts)+len(ws.Tasks) != 0 {
		t.Fatal("unexpected demo content")
	}
	board := a.monitor.publicBoard()
	if board.Groups == nil || board.Widgets == nil || len(board.Groups)+len(board.Widgets) != 0 {
		t.Fatal("expected empty arrays")
	}
	status, _ := call(t, a, "POST", "/api/monitor/widgets", map[string]any{"name": "first", "value": 1})
	if status != 201 || len(a.monitor.board.Groups) != 1 || a.monitor.board.Widgets[0].Group != a.monitor.board.Groups[0].ID {
		t.Fatal("first widget needs a group")
	}
}

func TestKnowledgeSessionShowsMissingEnvironment(t *testing.T) {
	k, err := newKnowledge(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	k.repo = t.TempDir()
	k.baseURL = "http://127.0.0.1:47831"
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	a := &App{knowledge: k}
	k.run(ctx, a)
	req := httptest.NewRequest("POST", "/api/knowledge/session", nil).WithContext(ctx)
	w := httptest.NewRecorder()
	a.knowledgeSession(w, req)
	if w.Code != 503 || !strings.Contains(w.Body.String(), "services:knowledge") || !strings.Contains(w.Body.String(), "\"failed\"") {
		t.Fatal(w.Body.String())
	}
}

func TestWorkspaceMySQL(t *testing.T) {
	if os.Getenv("MWS_TEST_MYSQL") != "1" {
		t.Skip("set MWS_TEST_MYSQL=1 with MySQL 8.4 installed")
	}
	t.Chdir("..")
	root := t.TempDir()
	ws := defaultAgentWorkspace()
	ws.Humans = []HumanMember{{ID: "user", Name: "Legacy", Role: "Owner"}}
	file := filepath.Join(root, "agents.json")
	raw, _ := json.Marshal(ws)
	if err := os.WriteFile(file, raw, 0600); err != nil {
		t.Fatal(err)
	}
	first := func() {
		db, stop, err := startWorkspaceDB(root)
		if err != nil {
			t.Fatal(err)
		}
		defer stop()
		a, err := openWorkspace(root, db)
		if err != nil {
			t.Fatal(err)
		}
		if a.agents.ws.Humans[0].Name != "Legacy" || len(a.monitor.board.Widgets) != 0 {
			t.Fatal("import")
		}
		h := a.agents
		h.ws.Humans[0].Name = "Updated"
		h.archive = []AgentMessage{{ID: "archived", Content: "消息"}}
		h.archiveDirty = true
		if err = h.persistLocked(); err != nil {
			t.Fatal(err)
		}
		botCall(t, a, "POST", "", map[string]any{"name": "Scout", "runtime": "codex", "bot": botSeed{Memory: "仅供 Bots 使用"}}, 201)
		a.bots.archive = []AgentMessage{{ID: "archived", Channel: "dm:scout", Content: "独立历史"}}
		a.bots.archiveDirty = true
		if err = a.bots.persistLocked(); err != nil {
			t.Fatal(err)
		}
		if code, _ := call(t, a, "POST", "/api/monitor/widgets", map[string]any{"name": "sample", "value": 42}); code != 201 {
			t.Fatal(code)
		}
		if err = a.monitor.saveViews([]MonitorView{{ID: "saved"}}); err != nil {
			t.Fatal(err)
		}
		if err = a.monitor.history.Append([]HistoryPoint{{ID: "sample", V: 42, S: "normal", T: time.Now().Add(-24 * time.Hour).UnixMilli()}}); err != nil {
			t.Fatal(err)
		}
	}
	first()
	if saved, err := os.ReadFile(file); err != nil || string(saved) != string(raw) {
		t.Fatal("legacy source overwritten")
	}
	if _, err := os.Stat(filepath.Join(root, "monitor.json")); !os.IsNotExist(err) {
		t.Fatal("unexpected file store")
	}
	db, stop, err := startWorkspaceDB(root)
	if err != nil {
		t.Fatal(err)
	}
	defer stop()
	a, err := openWorkspace(root, db)
	if err != nil {
		t.Fatal(err)
	}
	if a.agents.ws.Humans[0].Name != "Updated" || len(a.agents.archive) != 1 || a.agents.archive[0].Content != "消息" {
		t.Fatal("stale agent data")
	}
	if a.agents.agentIdx("scout") >= 0 || len(a.bots.ws.Agents) != 1 || a.bots.ws.Agents[0].MemoryMD != "仅供 Bots 使用" || len(a.bots.archive) != 1 || a.bots.archive[0].Content != "独立历史" {
		t.Fatal("Bots and Agent history were not persisted independently")
	}
	views, err := a.monitor.loadViews()
	if err != nil || len(views) != 1 || len(a.monitor.board.Widgets) != 1 {
		t.Fatal("monitor data missing")
	}
	now := time.Now()
	for _, res := range []string{"raw", "5m", "1h"} {
		got := a.monitor.history.Query([]string{"sample"}, now.Add(-48*time.Hour), now, res, now)["sample"]
		if len(got) != 1 || got[0].V != 42 {
			t.Fatal(res, got)
		}
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	if code, _ := call(t, a, "POST", "/api/monitor/widgets", map[string]any{"name": "unsaved"}); code != 500 || len(a.monitor.board.Widgets) != 1 {
		t.Fatal("failed SQL write changed board")
	}
	botCall(t, a, "POST", "/actions", botChange{Action: "memory", Bot: "scout", Value: "不可保存"}, 500)
	if a.bots.ws.Agents[0].MemoryMD != "仅供 Bots 使用" || a.bots.ws.Bots.Profiles["scout"].CanUndo {
		t.Fatal("failed SQL write changed bot memory")
	}

}
