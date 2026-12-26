package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func agentApp(t *testing.T) (*App, string) {
	t.Helper()
	root := t.TempDir()
	a, e := openFixtureStore(root)
	if e != nil {
		t.Fatal(e)
	}
	a.monitor.SkipProbes = true
	a.agents.Runner = MockAgentRunner
	return a, root
}

type agentSnap struct {
	Workspace AgentWorkspace `json:"workspace"`
	Busy      bool           `json:"busy"`
	Task      *AgentTask     `json:"task"`
	Message   *AgentMessage  `json:"message"`
}

func agentCall(t *testing.T, a *App, method, path string, body any, want int) agentSnap {
	t.Helper()
	code, b := call(t, a, method, path, body)
	if code != want {
		t.Fatalf("%s %s: %d %s", method, path, code, b)
	}
	var s agentSnap
	_ = json.Unmarshal(b, &s)
	return s
}

func findTask(ws AgentWorkspace, id string) AgentTask {
	for _, t := range ws.Tasks {
		if t.ID == id {
			return t
		}
	}
	return AgentTask{}
}

func hasTrace(ws AgentWorkspace, taskID, action string) bool {
	for _, tr := range ws.Traces {
		if (taskID == "" || tr.TaskID == taskID) && tr.Action == action {
			return true
		}
	}
	return false
}

func TestAgentTaskHandoffApprovalAndMemory(t *testing.T) {
	a, root := agentApp(t)
	s := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes 拆解发布计划，交接 @codex 验证脚本", "asTask": true, "requireApproval": true}, 201)
	if s.Task == nil || s.Task.Assignee != "hermes" {
		t.Fatalf("task not assigned to mention: %+v", s.Task)
	}
	tid := s.Task.ID
	a.agents.Wait()
	s = agentCall(t, a, "GET", "/api/agents", nil, 200)
	task := findTask(s.Workspace, tid)
	if task.Assignee != "codex" || task.Hops != 1 || len(task.Handoffs) != 1 {
		t.Fatalf("handoff not applied: %+v", task)
	}
	if task.Status != "in_review" || task.Approval == nil || task.Approval.State != "pending" {
		t.Fatalf("approval not requested: %+v", task)
	}
	for _, act := range []string{"assign", "claim", "run", "handoff", "request_approval"} {
		if !hasTrace(s.Workspace, tid, act) {
			t.Fatalf("missing trace %s", act)
		}
	}
	// Reject with feedback: memory + rerun, then approve.
	agentCall(t, a, "POST", "/api/agents/tasks/"+tid, map[string]any{"action": "reject"}, 400)
	agentCall(t, a, "POST", "/api/agents/tasks/"+tid, map[string]any{"action": "reject", "note": "补充回滚步骤"}, 200)
	a.agents.Wait()
	s = agentCall(t, a, "GET", "/api/agents", nil, 200)
	task = findTask(s.Workspace, tid)
	if task.Status != "in_review" || task.Approval.State != "pending" || task.Assignee != "codex" {
		t.Fatalf("rerun after reject: %+v", task)
	}
	var codex Agent
	for _, ag := range s.Workspace.Agents {
		if ag.ID == "codex" {
			codex = ag
		}
	}
	if len(codex.Memory) == 0 || !strings.Contains(codex.Memory[0].Content, "补充回滚步骤") {
		t.Fatalf("feedback not remembered: %+v", codex.Memory)
	}
	s = agentCall(t, a, "POST", "/api/agents/tasks/"+tid, map[string]any{"action": "approve", "note": "可以"}, 200)
	if findTask(s.Workspace, tid).Status != "done" || !hasTrace(s.Workspace, tid, "approve") {
		t.Fatal("approve failed")
	}
	agentCall(t, a, "POST", "/api/agents/tasks/"+tid, map[string]any{"action": "approve"}, 409)

	// Persistence across restart.
	reopened, e := openStore(root)
	if e != nil {
		t.Fatal(e)
	}
	if findTask(reopened.agents.ws, tid).Status != "done" || len(reopened.agents.ws.Traces) == 0 {
		t.Fatal("agent workspace not persisted")
	}
}

func TestAgentThreadReplyAndAutoComplete(t *testing.T) {
	a, _ := agentApp(t)
	s := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@doubao @deepseek 看一下这段，记住我喜欢简短回答"}, 201)
	root := s.Message.ID
	a.agents.Wait()
	s = agentCall(t, a, "GET", "/api/agents", nil, 200)
	replies := 0
	for _, m := range s.Workspace.Messages {
		if m.Thread == root && (m.Author == "doubao" || m.Author == "deepseek") {
			replies++
		}
	}
	if replies != 2 {
		t.Fatalf("expected 2 threaded replies, got %d", replies)
	}
	if !hasTrace(s.Workspace, "", "memory") {
		t.Fatal("agent memory directive not traced")
	}
	// Task without approval completes automatically; routed by rules when nobody is mentioned.
	s = agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "帮我润色这段发布说明", "asTask": true}, 201)
	if s.Task.Assignee != "doubao" {
		t.Fatalf("rule routing: %s", s.Task.Assignee)
	}
	a.agents.Wait()
	s = agentCall(t, a, "GET", "/api/agents", nil, 200)
	if findTask(s.Workspace, s.Workspace.Tasks[len(s.Workspace.Tasks)-1].ID).Status != "done" {
		t.Fatal("task should auto-complete")
	}
	agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "nope", "content": "x"}, 404)
	agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "thread": "missing", "content": "x"}, 400)
}

func TestAgentInboxRoutingAndFailures(t *testing.T) {
	a, _ := agentApp(t)
	s := agentCall(t, a, "POST", "/api/agents/inbox", map[string]any{"source": "monitor_alert", "title": "外接磁盘温度 70°C", "body": "状态 warning"}, 201)
	item := s.Workspace.Inbox[0]
	if item.SuggestedAgent != "deepseek" || item.Status != "new" || item.Category != "系统诊断" {
		t.Fatalf("classification: %+v", item)
	}
	s = agentCall(t, a, "POST", "/api/agents/inbox/"+item.ID, map[string]any{"action": "route", "agent": "codex"}, 200)
	item = s.Workspace.Inbox[0]
	task := findTask(s.Workspace, item.TaskID)
	if item.Status != "routed" || task.Assignee != "codex" || task.Channel != "inbox" {
		t.Fatalf("route: %+v %+v", item, task)
	}
	agentCall(t, a, "POST", "/api/agents/inbox/"+item.ID, map[string]any{"action": "dismiss"}, 409)
	s = agentCall(t, a, "POST", "/api/agents/inbox", map[string]any{"source": "doc_comment", "title": "评论", "body": "这里的错别字需要校对", "autoRoute": true}, 201)
	last := s.Workspace.Inbox[len(s.Workspace.Inbox)-1]
	if last.Status != "routed" || last.SuggestedAgent != "doubao" || !findTask(s.Workspace, last.TaskID).RequireApproval {
		t.Fatalf("auto route: %+v", last)
	}
	// Failure resets the task to todo and records the error.
	s = agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "ops", "content": "@deepseek 模拟失败", "asTask": true}, 201)
	tid := s.Task.ID
	a.agents.Wait()
	s = agentCall(t, a, "GET", "/api/agents", nil, 200)
	if findTask(s.Workspace, tid).Status != "todo" {
		t.Fatal("failed run should reset task")
	}
	failed := false
	for _, tr := range s.Workspace.Traces {
		if tr.TaskID == tid && tr.Error != "" {
			failed = true
		}
	}
	if !failed {
		t.Fatal("failure not traced")
	}
	// Disabled agents do not run; memory CRUD works.
	agentCall(t, a, "PUT", "/api/agents/members/hermes", map[string]any{"enabled": false}, 200)
	s = agentCall(t, a, "POST", "/api/agents/members/hermes/memory", map[string]any{"content": "周报用表格"}, 201)
	var mid string
	for _, ag := range s.Workspace.Agents {
		if ag.ID == "hermes" {
			mid = ag.Memory[0].ID
			if ag.Enabled {
				t.Fatal("still enabled")
			}
		}
	}
	agentCall(t, a, "DELETE", "/api/agents/members/hermes/memory/"+mid, nil, 200)
	agentCall(t, a, "POST", "/api/agents/channels", map[string]any{"name": "#发布"}, 201)
	agentCall(t, a, "POST", "/api/agents/channels", map[string]any{"name": "发布"}, 409)
}

func TestAgentDeleteChannelAndAgent(t *testing.T) {
	a, root := agentApp(t)

	// 1. Custom channel with message, task, artifact and reminder.
	s := agentCall(t, a, "POST", "/api/agents/channels", map[string]any{"name": "#临时频道"}, 201)
	var cid string
	for _, c := range s.Workspace.Channels {
		if c.Name == "临时频道" {
			cid = c.ID
		}
	}
	if cid == "" {
		t.Fatal("custom channel not created")
	}
	s = agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": cid, "content": "待删除的任务", "asTask": true}, 201)
	if s.Task == nil || s.Task.Channel != cid {
		t.Fatalf("task not in channel: %+v", s.Task)
	}
	a.agents.Wait()
	agentCall(t, a, "POST", "/api/agents/artifacts", map[string]any{"channel": cid, "title": "删除测试", "kind": "markdown", "content": "# x"}, 201)
	agentCall(t, a, "POST", "/api/agents/reminders", map[string]any{"agentId": "deepseek", "channel": cid, "note": "删除", "schedule": "每日 09:00"}, 201)

	// Default #general channel cannot be deleted.
	agentCall(t, a, "DELETE", "/api/agents/channels/general", nil, 400)

	// 2. Delete cascades channel-scoped messages/tasks/artifacts/reminders.
	s = agentCall(t, a, "DELETE", "/api/agents/channels/"+cid, nil, 200)
	for _, c := range s.Workspace.Channels {
		if c.ID == cid {
			t.Fatal("channel still present")
		}
	}
	for _, m := range s.Workspace.Messages {
		if m.Channel == cid {
			t.Fatal("message still present")
		}
	}
	for _, tk := range s.Workspace.Tasks {
		if tk.Channel == cid {
			t.Fatal("task still present")
		}
	}
	for _, art := range s.Workspace.Artifacts {
		if art.Channel == cid {
			t.Fatal("artifact still present")
		}
	}
	for _, r := range s.Workspace.Reminders {
		if r.Channel == cid {
			t.Fatal("reminder still present")
		}
	}
	if !hasTrace(s.Workspace, "", "delete_channel") {
		t.Fatal("delete_channel not traced")
	}
	agentCall(t, a, "DELETE", "/api/agents/channels/"+cid, nil, 404)

	// 3. Archive a custom agent: profile/messages stay read-only, reminders canceled, open tasks unassigned.
	s = agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": "Scout", "handle": "scout", "runtime": "codex", "model": "GPT-5"}, 201)
	agentCall(t, a, "PUT", "/api/agents/members/scout", map[string]any{"enabled": false}, 200)
	s = agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@scout 跑回归测试", "asTask": true}, 201)
	tid := s.Task.ID
	if s.Task.Assignee != "scout" {
		t.Fatalf("task not assigned to scout: %+v", s.Task)
	}
	a.agents.Wait()
	s = agentCall(t, a, "DELETE", "/api/agents/members/scout?workspace=keep", nil, 200)
	var scout *Agent
	for i := range s.Workspace.Agents {
		if s.Workspace.Agents[i].ID == "scout" {
			scout = &s.Workspace.Agents[i]
		}
	}
	if scout == nil || !scout.Archived || scout.Enabled {
		t.Fatalf("agent not archived read-only: %+v", scout)
	}
	if findTask(s.Workspace, tid).Assignee != "" || findTask(s.Workspace, tid).Status != "todo" {
		t.Fatalf("open task not unassigned: %+v", findTask(s.Workspace, tid))
	}
	if !hasTrace(s.Workspace, "", "archive_agent") {
		t.Fatal("archive_agent not traced")
	}
	agentCall(t, a, "DELETE", "/api/agents/members/scout", nil, 404)

	// 4. Persistence across restart.
	reopened, e := openStore(root)
	if e != nil {
		t.Fatal(e)
	}
	foundArchived := false
	for _, ag := range reopened.agents.ws.Agents {
		if ag.ID == "scout" {
			foundArchived = ag.Archived
		}
	}
	if !foundArchived {
		t.Fatal("archived agent not persisted")
	}
	for _, c := range reopened.agents.ws.Channels {
		if c.ID == cid {
			t.Fatal("deleted channel persisted")
		}
	}
}

func TestParseDirectives(t *testing.T) {
	d := parseDirectives("结论\n**HANDOFF:** @codex — 需要跑测试\nMEMORY：偏好简短\nSTATUS: in_review\nSUBTASK: @codex 编写巡检脚本\nREMINDER: 明日 09:00 复查\n尾巴")
	if d.handoff != "codex" || d.reason != "需要跑测试" || len(d.memory) != 1 || d.status != "in_review" || len(d.subtasks) != 1 || d.reminder == "" || d.body != "结论\n尾巴" {
		t.Fatalf("%+v", d)
	}
}

func TestRaftParityConvertToTaskClaimDMArtifactsAndLifecycle(t *testing.T) {
	a, _ := agentApp(t)
	// 1. Post a normal message and convert it to a numbered Task (#1).
	s := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "整理本周巡检报告"}, 201)
	mid := s.Message.ID
	s = agentCall(t, a, "POST", "/api/agents/messages/"+mid, map[string]any{"action": "convert_to_task"}, 201)
	if s.Task == nil || s.Task.Number != 1 || s.Task.Status != "todo" {
		t.Fatalf("expected task #1 in todo, got %+v", s.Task)
	}
	tid := s.Task.ID

	// 2. Exclusive claim by user, then conflict when another member tries to claim while in_progress.
	s = agentCall(t, a, "POST", "/api/agents/tasks/"+tid, map[string]any{"action": "claim", "agent": "user"}, 200)
	if findTask(s.Workspace, tid).Status != "in_progress" || findTask(s.Workspace, tid).Assignee != "user" {
		t.Fatalf("claim failed: %+v", findTask(s.Workspace, tid))
	}
	agentCall(t, a, "POST", "/api/agents/tasks/"+tid, map[string]any{"action": "claim", "agent": "codex", "noRun": true}, 409)
	s = agentCall(t, a, "POST", "/api/agents/tasks/"+tid, map[string]any{"action": "unclaim"}, 200)
	if findTask(s.Workspace, tid).Status != "todo" || findTask(s.Workspace, tid).Assignee != "" {
		t.Fatalf("unclaim failed: %+v", findTask(s.Workspace, tid))
	}

	// 3. Reactions & Save on messages.
	s = agentCall(t, a, "POST", "/api/agents/messages/"+mid, map[string]any{"action": "react", "emoji": "👍"}, 200)
	s = agentCall(t, a, "POST", "/api/agents/messages/"+mid, map[string]any{"action": "save"}, 200)
	var foundMsg AgentMessage
	for _, m := range s.Workspace.Messages {
		if m.ID == mid {
			foundMsg = m
		}
	}
	if !foundMsg.Saved || len(foundMsg.Reactions["👍"]) != 1 {
		t.Fatalf("reaction/save not persisted: %+v", foundMsg)
	}

	// 4. 1-on-1 DM channel auto-creation & auto-routing without @mention.
	s = agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "dm:deepseek", "content": "提醒我明天检查雷电磁盘温度"}, 201)
	dmRoot := s.Message.ID
	a.agents.Wait()
	s = agentCall(t, a, "GET", "/api/agents", nil, 200)
	dmReplied := false
	for _, m := range s.Workspace.Messages {
		if m.Channel == "dm:deepseek" && m.Thread == dmRoot && m.Author == "deepseek" {
			dmReplied = true
		}
	}
	if !dmReplied {
		t.Fatal("expected DM auto-reply from deepseek without @mention")
	}

	// 5. Create custom Agent, update runtime/lifecycle, edit MEMORY.md & notes.
	s = agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": "Scout", "handle": "scout", "runtime": "codex", "model": "GPT-5", "specialty": "发布核对"}, 201)
	agentCall(t, a, "POST", "/api/agents/members/scout/lifecycle", map[string]any{"action": "update_memory_md", "memoryMd": "# Scout\nCustom Memory"}, 200)
	agentCall(t, a, "POST", "/api/agents/members/scout/lifecycle", map[string]any{"action": "save_note", "path": "notes/checklist.md", "content": "- item 1"}, 200)
	agentCall(t, a, "POST", "/api/agents/members/scout/lifecycle", map[string]any{"action": "stop"}, 200)
	s = agentCall(t, a, "POST", "/api/agents/members/scout/lifecycle", map[string]any{"action": "start"}, 200)
	var scout Agent
	for _, ag := range s.Workspace.Agents {
		if ag.ID == "scout" {
			scout = ag
		}
	}
	if !scout.Enabled || !strings.Contains(scout.MemoryMD, "Custom Memory") || scout.Notes["notes/checklist.md"] != "- item 1" {
		t.Fatalf("scout lifecycle/workspace failed: %+v", scout)
	}

	// 6. Artifacts & inline comments + Reminders.
	s = agentCall(t, a, "POST", "/api/agents/artifacts", map[string]any{"channel": "general", "title": "架构评审报告", "kind": "markdown", "content": "# 评审通过"}, 201)
	artID := s.Workspace.Artifacts[len(s.Workspace.Artifacts)-1].ID
	s = agentCall(t, a, "POST", "/api/agents/artifacts/"+artID+"/comments", map[string]any{"anchor": "评审通过", "content": "确认无误"}, 201)
	if len(s.Workspace.Artifacts[len(s.Workspace.Artifacts)-1].Comments) != 1 {
		t.Fatal("artifact comment failed")
	}
	s = agentCall(t, a, "POST", "/api/agents/reminders", map[string]any{"agentId": "deepseek", "channel": "ops", "note": "检查风扇转速", "schedule": "每小时"}, 201)
	remID := s.Workspace.Reminders[len(s.Workspace.Reminders)-1].ID
	agentCall(t, a, "DELETE", "/api/agents/reminders/"+remID, nil, 200)
}

func TestDeleteAgentRemovesConfigurationAndPreservesAttribution(t *testing.T) {
	a, root := agentApp(t)
	agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": "Temporary Agent", "handle": "temporary-delete", "runtime": "codex"}, 201)
	a.agents.mu.Lock()
	a.agents.ws.Messages = append(a.agents.ws.Messages, AgentMessage{ID: "former-message", Channel: "general", Author: "temporary-delete", Content: "Historical result"})
	a.agents.ws.Tasks = append(a.agents.ws.Tasks, AgentTask{ID: "former-task", Assignee: "temporary-delete", Status: "in_progress"})
	a.agents.ws.Reminders = append(a.agents.ws.Reminders, AgentReminder{ID: "former-reminder", AgentID: "temporary-delete"})
	a.agents.ws.Channels[0].Members = append(a.agents.ws.Channels[0].Members, "temporary-delete")
	a.agents.mu.Unlock()
	s := agentCall(t, a, "DELETE", "/api/agents/members/temporary-delete?mode=delete", nil, 200)
	for _, ag := range s.Workspace.Agents {
		if ag.ID == "temporary-delete" {
			t.Fatal("deleted agent remains in directory")
		}
	}
	if len(s.Workspace.FormerAgents) != 1 || s.Workspace.FormerAgents[0].Name != "Temporary Agent" {
		t.Fatal("missing former author identity")
	}
	for _, c := range s.Workspace.Channels {
		for _, id := range c.Members {
			if id == "temporary-delete" {
				t.Fatal("deleted agent remains in channel membership")
			}
		}
	}
	for _, r := range s.Workspace.Reminders {
		if r.AgentID == "temporary-delete" {
			t.Fatal("reminder not removed")
		}
	}
	if task := findTask(s.Workspace, "former-task"); task.Assignee != "" || task.Status != "todo" {
		t.Fatal("open task not unassigned")
	}
	if !hasTrace(s.Workspace, "", "delete_agent") {
		t.Fatal("deletion not audited")
	}
	reloaded, err := openAgentHub(root)
	if err != nil {
		t.Fatal(err)
	}
	if reloaded.agentIdx("temporary-delete") != -1 || reloaded.authorLabel("temporary-delete") != "Temporary Agent (@temporary-delete)" {
		t.Fatal("deleted agent or author identity incorrectly restored")
	}
	found := false
	for _, m := range reloaded.ws.Messages {
		if m.ID == "former-message" {
			found = true
		}
	}
	if !found {
		t.Fatal("historical message removed")
	}
	agentCall(t, a, "DELETE", "/api/agents/members/temporary-delete?mode=delete", nil, 404)
	agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": "Reused identity", "handle": "temporary-delete", "runtime": "codex"}, 409)
}

func TestDeleteAgentWriteFailureKeepsAgentAndExecution(t *testing.T) {
	a, _ := agentApp(t)
	agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": "Retained", "handle": "retained-delete", "runtime": "codex"}, 201)
	canceled := false
	a.agents.cancels["retained-delete"] = func() { canceled = true }
	blocked := filepath.Join(t.TempDir(), "file")
	if err := os.WriteFile(blocked, []byte("test"), 0600); err != nil {
		t.Fatal(err)
	}
	a.agents.root = blocked
	s := agentCall(t, a, "DELETE", "/api/agents/members/retained-delete?mode=delete", nil, 500)
	_ = s
	if a.agents.agentIdx("retained-delete") < 0 || len(a.agents.ws.FormerAgents) != 0 || canceled {
		t.Fatal("failed write removed agent, attribution or canceled execution")
	}
	if a.agents.ws.Agents[a.agents.agentIdx("retained-delete")].Archived {
		t.Fatal("failed write archived agent")
	}
}

func TestChineseAgentMentions(t *testing.T) {
	for _, handle := range []string{"", "-", "星云"} {
		t.Run("handle="+handle, func(t *testing.T) {
			a, _ := agentApp(t)
			s := agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": "星云", "handle": handle, "runtime": "codex"}, 201)
			ag := s.Workspace.Agents[len(s.Workspace.Agents)-1]
			if ag.Handle != "星云" {
				t.Fatalf("Chinese handle lost: %+v", ag)
			}
			s = agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@星云 请检查", "asTask": true}, 201)
			if s.Message == nil || len(s.Message.Mentions) != 1 || s.Message.Mentions[0] != ag.ID || s.Task == nil || s.Task.Assignee != ag.ID {
				t.Fatalf("Chinese mention not routed: %+v", s)
			}
			a.agents.Wait()
		})
	}
}

func TestRepairLegacyChineseAgentHandle(t *testing.T) {
	root := t.TempDir()
	ws := defaultAgentWorkspace()
	ws.Agents = []Agent{{ID: "-", Name: "星云", Handle: "-", Enabled: true}, {ID: "legacy-2", Name: "星云", Handle: "--"}}
	b, _ := json.Marshal(ws)
	if err := os.WriteFile(filepath.Join(root, "agents.json"), b, 0600); err != nil {
		t.Fatal(err)
	}
	h, err := openAgentHub(root)
	if err != nil {
		t.Fatal(err)
	}
	if h.ws.Agents[0].ID != "-" || h.ws.Agents[0].Handle != "星云" || h.ws.Agents[1].Handle != "星云-2" {
		t.Fatalf("legacy identity repair failed: %+v", h.ws.Agents)
	}
	mentions := h.parseMentions("@星云 检查 @codex，@星云-2 协助 @星云")
	if len(mentions) != 2 || mentions[0] != "-" || mentions[1] != "legacy-2" {
		t.Fatalf("legacy mention resolution failed: %v", mentions)
	}
}
