package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBotHistoryBranchAndRewind(t *testing.T) {
	a, root := botFixture(t)
	h := a.bots
	const cid = "dm:scout"
	send := func(channel, content, quote string) {
		botCall(t, a, "POST", "/messages", postAgentMessage{Channel: channel, Content: content, Timeline: true, QuoteID: quote}, 201)
		h.Wait()
	}
	send(cid, "先保留的消息", "")
	first := h.ws.Messages[1].ID
	send(cid, "另一条保留的消息", first)
	send(cid, "只在旧聊天中出现", "")
	before := h.historyLocked().roots[cid]
	if len(before) != 6 {
		t.Fatalf("wanted three turns, got %d", len(before))
	}
	change := botChange{Bot: "scout", Action: "fork_chat", Channel: cid, ID: before[3].ID, Through: before[5].ID}
	branch := botCall(t, a, "POST", "/actions", change, 200).Channel
	if branch == nil || !branch.IsDM || branch.ID == cid || branch.DMAgent != "scout" {
		t.Fatal("invalid fork")
	}
	copies := h.historyLocked().roots[branch.ID]
	if len(copies) != 4 || copies[3].ID != branch.DMLatest || copies[1].ID == first || copies[2].QuoteID != copies[1].ID || copies[3].ReplyTo != copies[2].ID {
		t.Fatal("branch does not preserve the selected turn and local references")
	}
	if len(h.ws.PendingJobs) != 0 || len(h.historyLocked().roots[cid]) != 6 || branch.DMUnread != 0 {
		t.Fatal("fork affected the original or reran a turn")
	}
	change.Action = "rewind_chat"
	change.ID = before[4].ID
	change.Through = before[3].ID
	botCall(t, a, "POST", "/actions", change, 409)
	change.Through = before[5].ID
	botCall(t, a, "POST", "/actions", change, 200)
	if h.room(cid).DMLatest != before[3].ID || h.message(change.ID) != nil || h.message(change.Through) != nil || len(h.historyLocked().roots[cid]) != 4 {
		t.Fatal("rewind failed")
	}
	for _, trace := range h.ws.Traces {
		if trace.MessageID == change.Through || trace.TriggerID == change.ID {
			t.Fatal("stale trace")
		}
	}
	h.Runner = func(_ context.Context, _ Agent, prompt string) (string, error) {
		if !strings.Contains(prompt, "另一条保留的消息") || strings.Contains(prompt, "只在旧聊天中出现") {
			t.Error("incorrect context after history edit")
		}
		return "ok", nil
	}
	send(branch.ID, "继续分支", "")
	send(cid, "使用原始会话", "")
	restored, err := openWorkspace(root, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(restored.bots.historyLocked().roots[branch.ID]) != 6 || len(restored.bots.historyLocked().roots[cid]) != 6 || restored.bots.message(change.ID) != nil || restored.agents.room(branch.ID) != nil {
		t.Fatal("incorrect persisted history")
	}
}

func TestBotHistoryProtectsPendingAndLinkedTurns(t *testing.T) {
	a, _ := botFixture(t)
	h := a.bots
	const cid = "dm:scout"
	botCall(t, a, "POST", "/messages", postAgentMessage{Channel: cid, Content: "保留", Timeline: true}, 201)
	h.Wait()
	change := botChange{Bot: "scout", Action: "rewind_chat", Channel: cid, ID: h.ws.Messages[0].ID, Through: h.ws.Messages[1].ID}
	reject := func() {
		t.Helper()
		botCall(t, a, "POST", "/actions", change, 409)
		if len(h.ws.Messages) != 2 || len(h.ws.Channels) != 1 {
			t.Fatal("failed request changed history")
		}
	}
	h.ws.PendingJobs = []AgentQueuedJob{{ID: id(), Agent: "scout", Channel: cid}}
	reject()
	h.ws.PendingJobs = nil
	h.ws.Tasks = []AgentTask{{ID: id(), Thread: change.ID, Channel: cid}}
	reject()
	h.ws.Tasks = nil
	h.ws.Reminders = []AgentReminder{{ID: id(), Thread: change.ID, Channel: cid}}
	reject()
	h.ws.Reminders = nil
	change.ID = change.Through
	reject()
	change.Action = "fork_chat"
	h.room(cid).BotWorker = &BotWorker{}
	reject()
	h.room(cid).BotWorker = nil
	h.room(cid).DMAgent = "other"
	reject()
	h.room(cid).DMAgent = "scout"
	h.ws.Messages[0].BotExternal = true
	h.historyRevision++
	reject()
}

func TestBotBranchAttachmentRollback(t *testing.T) {
	a, _ := botFixture(t)
	h := a.bots
	const cid = "dm:scout"
	botCall(t, a, "POST", "/messages", postAgentMessage{Channel: cid, Content: "附件", Timeline: true}, 201)
	h.Wait()
	f := AgentAttachment{ID: id(), Name: "example.txt", Type: "text/plain", Size: 3}
	missing := f
	missing.ID = id()
	if err := os.MkdirAll(h.attachmentDir(), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(h.attachmentDir(), f.storageName()), []byte("abc"), 0600); err != nil {
		t.Fatal(err)
	}
	h.editMessageLocked(h.ws.Messages[0].ID).Attachments = []AgentAttachment{f, missing}
	change := botChange{Bot: "scout", Action: "fork_chat", Channel: cid, ID: h.ws.Messages[1].ID, Through: h.ws.Messages[1].ID}
	botCall(t, a, "POST", "/actions", change, 409)
	if files, err := os.ReadDir(h.attachmentDir()); err != nil || len(files) != 1 {
		t.Fatal("failed branch retained a file")
	}
	h.editMessageLocked(h.ws.Messages[0].ID).Attachments = []AgentAttachment{f}
	c := botCall(t, a, "POST", "/actions", change, 200).Channel
	copy := h.historyLocked().roots[c.ID][0].Attachments[0]
	if copy.ID == f.ID {
		t.Fatal("branch shares the original attachment ID")
	}
	change.Action = "rewind_chat"
	change.ID = h.ws.Messages[0].ID
	botCall(t, a, "POST", "/actions", change, 409)
	if data, err := os.ReadFile(filepath.Join(h.attachmentDir(), copy.storageName())); err != nil || string(data) != "abc" {
		t.Fatal("missing branch file")
	}
}
