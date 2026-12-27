package main

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func TestActivitySurfacesAndArchive(t *testing.T) {
	// The real hub stores a channel, a user-created thread and a linked task
	// independently. The fixture includes a quiet DM beyond the hot history.
	h := &AgentHub{}
	h.ws.Channels = []AgentChannel{
		{ID: "team", Name: "Team", Unread: 1},
		{ID: "dm:a", Name: "A", IsDM: true, DMAgent: "a"},
		{ID: "dm:b", Name: "B", IsDM: true, DMAgent: "b", DMHidden: true},
		{ID: "old", Archived: true}, {ID: "left", Left: true},
	}
	h.archive = []AgentMessage{
		{ID: "archive", Channel: "dm:a", Author: "user", Kind: "message", Created: "2024-01-01", Saved: true},
		{ID: "hidden", Channel: "dm:b", Kind: "message"}, {ID: "old", Channel: "old", Kind: "message"}, {ID: "left", Channel: "left", Kind: "message"},
		{ID: "root", Channel: "team", Kind: "message", Author: "user", Created: "2024-02-01", Content: "source"},
		{ID: "reply", Channel: "team", Thread: "root", Kind: "message", Author: "user", Created: "2024-02-02", Content: "reply", Saved: true},
	}
	for i := range 300 {
		h.ws.Messages = append(h.ws.Messages, AgentMessage{ID: fmt.Sprint(i), Kind: "message", Author: "user", Channel: "team", Created: "2026-12-01"})
	}
	h.ws.Tasks = []AgentTask{{ID: "task", Channel: "team", Thread: "root", Title: "Title", Separate: true, Updated: "2026-12-03"}}
	h.ws.Messages = append(h.ws.Messages,
		AgentMessage{ID: "notice", Thread: "root", Channel: "team", Kind: "system", Created: "2026-12-02"},
		AgentMessage{ID: "event", Thread: "root", Channel: "team", Author: "a", Kind: "message", Discussion: true, TaskID: "task", Created: "2026-12-03"},
		AgentMessage{ID: "gone", Channel: "team", Kind: "message", Recalled: "now"},
	)
	hist := h.historyLocked()
	rows := h.activityRowsLocked(hist, "")
	if len(rows) != 4 {
		t.Fatalf("got %+v", rows)
	}
	for i, want := range []string{"event", "299", "reply", "archive"} {
		if rows[i].Message != want || rows[i].Unread != (i == 0) {
			t.Errorf("%s: %+v", want, rows[i])
		}
	}
	if saved := h.activityRowsLocked(hist, "saved"); len(saved) != 2 || saved[0].Message != "reply" {
		t.Errorf("saved %+v", saved)
	}
	if unread := h.activityRowsLocked(hist, "unread"); len(unread) != 1 || unread[0].Kind != "task" {
		t.Errorf("unread %+v", unread)
	}
	h.ws.Tasks[0].Separate = false
	if rows := h.activityRowsLocked(hist, ""); len(rows) != 3 || slices.ContainsFunc(rows, func(r agentActivityRow) bool { return r.Kind == "thread" }) {
		t.Errorf("legacy task duplicated %+v", rows)
	}
}

func TestAgentSkillSources(t *testing.T) {
	home := t.TempDir()
	write := func(path, content string) {
		full := filepath.Join(home, path)
		if e := os.MkdirAll(filepath.Dir(full), 0700); e != nil {
			t.Fatal(e)
		}
		if e := os.WriteFile(full, []byte(content), 0600); e != nil {
			t.Fatal(e)
		}
	}
	write(".codex/config.toml", "[plugins.\"visible@demo\"]\nenabled = true\n[plugins.\"disabled@demo\"]\nenabled=false")
	for _, base := range []string{".codex/skills/.system", ".agents/skills", ".claude/skills", ".codex/plugins/cache/demo/visible/1/skills", ".codex/plugins/cache/demo/disabled/1/skills"} {
		write(base+"/sample/SKILL.md", "---\nname: Test\ndescription: >\n  first\n  second\n---\n# Test")
	}
	write(".codex/skills/escape/placeholder", "")
	if e := os.Symlink(filepath.Join(home, ".codex/config.toml"), filepath.Join(home, ".codex/skills/escape/SKILL.md")); e != nil {
		t.Fatal(e)
	}
	skills := memberSkillList(home, "Codex CLI", "", true)
	if len(skills) != 3 || skills[2].Category != "插件" || skills[0].Category != "内置" || skills[0].Description != "first second" || skills[0].Content != "" {
		t.Fatalf("inventory %+v", skills)
	}
	if got := memberSkillList(home, "codex", skills[0].ID, false); len(got) != 1 || got[0].Content == "" {
		t.Fatal("missing detail")
	}
	if got := memberSkillList(home, "codex", "../../.codex/config.toml", false); len(got) != 0 {
		t.Fatal("unexpected file returned")
	}
	if got := memberSkillList(home, "external", "", true); len(got) != 0 {
		t.Fatal("local skills on remote agent")
	}
	if got := memberSkillList(home, "claude", "", true); len(got) != 1 || got[0].Group != "~/.claude/skills" {
		t.Fatal("runtime scopes overlap")
	}
}

func TestAgentProfileTraceLocations(t *testing.T) {
	h := &AgentHub{computerChecked: time.Now()}
	h.ws.Agents = []Agent{{ID: "p", Handle: "he"}, {ID: "d", Handle: "dev"}}
	h.archive = []AgentMessage{
		{ID: "old", Channel: "dm:p", Thread: "root", Kind: "message", Author: "p"},
	}
	h.ws.Messages = []AgentMessage{
		{ID: "x", Channel: "general", Thread: "root2", Discussion: true, TaskID: "t", Kind: "handoff"},
	}
	h.ws.Traces = []AgentTrace{
		{ID: "a", Channel: "dm:p", Actor: "p", Action: "run", MessageID: "old"},
		{ID: "b", Channel: "general", Actor: "d", Action: "handoff", Output: "@he", MessageID: "x", TaskID: "t"},
		{ID: "other", Channel: "general", Actor: "d", Action: "run", Output: "the team"},
		{ID: "different-member", Channel: "general", Actor: "d", Action: "assign", Output: "@he2"},
	}
	_, sections, _ := h.syncAgentViewLocked(url.Values{"agent": []string{"p"}}, nil, "")
	var traces []agentTraceView
	if err := json.Unmarshal(sections["traces"].Data, &traces); err != nil {
		t.Fatal(err)
	}
	if len(traces) != 2 || traces[0].ID != "a" || traces[0].Thread != "root" || traces[0].Discussion ||
		traces[1].ID != "b" || traces[1].Thread != "root2" || !traces[1].Discussion {
		t.Fatalf("profile links %+v", traces)
	}
}
