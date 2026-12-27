package main

import (
	"slices"
	"strings"
	"testing"
)

func TestIndependentTaskDiscussionAndReminder(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	team := []string{"test-agent-0", "test-agent-1"}
	h.ws.Channels = append(h.ws.Channels, AgentChannel{ID: "pair", Name: "开发和复核", Visibility: "public", Members: team, WakeMode: "mentions"})
	root := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "pair", "content": "同一条来源", "timeline": true}, 201).Message
	create := func(owner, title string) AgentTask {
		req := map[string]any{"action": "convert_to_task", "timeline": true, "title": title, "agent": owner, "requestId": id()}
		path := "/api/agents/messages/" + root.ID
		task := agentCall(t, a, "POST", path, req, 201).Task
		retry := agentCall(t, a, "POST", path, req, 200).Task
		if task == nil || retry == nil || task.ID != retry.ID || task.Assignee != owner {
			t.Fatal("unexpected task or retry")
		}
		return *task
	}
	dev, rev := create(team[0], "开发专用标题"), create(team[1], "按标准复核")
	if dev.ID == rev.ID || dev.Number == rev.Number {
		t.Fatal("shared identity")
	}
	add := func(task AgentTask, content string) AgentMessage {
		return h.addMessageLocked(AgentMessage{Channel: "pair", Thread: root.ID, TaskID: task.ID, Author: "user", Content: content})
	}
	add(dev, "仅在开发中")
	note := add(rev, "仅在复核中")
	answer := func(task AgentTask, content string) {
		h.addMessageLocked(AgentMessage{Channel: "pair", ReplyTo: root.ID, SourceTask: task.ID, Author: task.Assignee, Content: content})
	}
	answer(dev, "开发初答")
	answer(rev, "复核初答")
	j := agentJob{channel: root.Channel, agent: rev.Assignee, thread: root.ID, trigger: note.ID, contextTask: rev.ID, queuedAt: now()}
	for _, job := range []agentJob{j, {channel: j.channel, agent: j.agent, taskID: rev.ID, thread: root.ID, trigger: root.ID, queuedAt: now()}} {
		prompt := h.buildPromptLocked(h.ws.Agents[h.agentIdx(j.agent)], job)
		for _, bad := range []string{"开发初答", "仅在开发中", "开发专用标题"} {
			if strings.Contains(prompt, bad) {
				t.Errorf("crossed task boundary: %q", bad)
			}
		}
		for _, good := range []string{"仅在复核中", "复核初答", "同一条来源"} {
			if !strings.Contains(prompt, good) {
				t.Errorf("missing %q", good)
			}
		}
	}
	n := len(h.ws.Reminders)
	h.applyReminderLocked(j, "1小时后 | 复查")
	if len(h.ws.Reminders) != n+1 {
		t.Fatal("missing reminder")
	}
	rem := h.ws.Reminders[n]
	if rem.Discussion != rev.ID || rem.Anchor != note.ID || !h.ownsReminderLocked(j, rem) {
		t.Fatal("anchor changed")
	}
	cross := j
	cross.contextTask, cross.trigger = dev.ID, root.ID
	if h.ownsReminderLocked(cross, rem) {
		t.Fatal("sibling task can cancel reminder")
	}
	h.pauseTaskLocked(h.taskIdx(dev.ID))
	if h.turnPausedLocked(root.ID, rev.ID, note.ID) || !h.validReminderAnchorLocked(rem) {
		t.Fatal("paused sibling affected review")
	}
	h.message(note.ID).Recalled = now()
	if h.validReminderAnchorLocked(rem) {
		t.Fatal("recalled anchor still active")
	}
}

func TestSingleDeliveryIsolationAndActivity(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	member, guest := "test-agent-0", "test-agent-1"
	ch := AgentChannel{ID: "once", Name: "临时", Visibility: "public", Members: []string{member}, WakeMode: "mentions"}
	h.ws.Channels = append(h.ws.Channels, ch)
	ci := h.channelIdx(ch.ID)
	if !h.allowOnceLocked(guest, ch) || h.allowOnceLocked(member, ch) {
		t.Fatal("single recipient must be a non-member")
	}
	add := func(author, content string) AgentMessage {
		return h.addMessageLocked(AgentMessage{Channel: ch.ID, Author: author, Content: content})
	}
	before := add("user", "上一条消息")
	msg := h.addMessageLocked(AgentMessage{Channel: ch.ID, Author: "user", Content: "本次邀请", Mentions: []string{guest}, NotifyOnce: []string{guest}})
	after := add("user", "下一条消息")
	if !h.receivesMessageLocked(guest, msg) || h.receivesMessageLocked(guest, before) || h.receivesMessageLocked(guest, after) || slices.Contains(h.ws.Channels[ci].Members, guest) {
		t.Fatal("notification changed membership")
	}
	ag := h.ws.Agents[h.agentIdx(guest)]
	ag.MemoryMD = "只在原频道显示"
	job := agentJob{agent: guest, channel: ch.ID, thread: msg.ID, trigger: msg.ID, replyOnly: true}
	prompt := h.buildPromptLocked(ag, job)
	if !strings.Contains(prompt, msg.Content) || strings.Contains(prompt, before.Content) || strings.Contains(prompt, after.Content) || strings.Contains(prompt, ag.MemoryMD) {
		t.Fatal("notification included unrelated context")
	}
	delivery := h.deliveryLocked(*h.message(msg.ID))
	if !slices.ContainsFunc(delivery, func(d deliveryState) bool { return d.ID == guest && d.Once && d.Stage == "delivered" }) {
		t.Fatal(delivery)
	}
	if !h.canStartLocked(guest, ch.ID, msg.ID, true) || h.canStartLocked(guest, ch.ID, msg.ID, false) {
		t.Fatal("unexpected write grant")
	}
	h.ws.Channels[ci].Visibility = "private"
	if h.canStartLocked(guest, ch.ID, msg.ID, true) || h.allowOnceLocked(guest, h.ws.Channels[ci]) {
		t.Fatal("access persisted in private channel")
	}
	add("user", "@user 自己的消息")
	addressed := add(member, "@user 请复核")
	h.message(addressed.ID).Pinned = true
	add(member, "tester@user.com")
	mentions := h.activityRowsLocked(h.historyLocked(), "mentions")
	if !slices.ContainsFunc(mentions, func(r agentActivityRow) bool { return r.Channel == ch.ID && r.Message == addressed.ID }) {
		t.Error("mention selection", mentions)
	}
	if slices.ContainsFunc(h.activityRowsLocked(h.historyLocked(), "pinned"), func(r agentActivityRow) bool { return r.Channel == ch.ID }) {
		t.Error("pinned message treated as a pinned conversation")
	}
}
