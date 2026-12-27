package main

import (
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"
)

// Delivery and execution are separate. All eligible channel members can see
// its stream. Only the selected actor(s) get a run, and a thread tracks its
// own audience independently of the task created from the same message.
func addParticipant(list []string, aid string) []string {
	if !slices.Contains(list, aid) {
		return append(list, aid)
	}
	return list
}

func (h *AgentHub) trackParticipantsLocked(m AgentMessage) {
	if m.Kind != "message" && m.Kind != "handoff" {
		return
	}
	if m.Thread == "" {
		return
	}
	var participants *[]string
	if m.Discussion {
		i := h.taskIdx(m.TaskID)
		if i < 0 {
			return
		}
		participants = &h.ws.Tasks[i].Followers
	} else {
		root := h.editMessageLocked(m.Thread)
		if root == nil || root.Channel != m.Channel {
			return
		}
		if m.Author == "user" {
			root.Following = true
		}
		participants = &root.Followers
	}
	// A handoff adds its recipient. The sender may have only spoken in
	// the channel, and should not be subscribed to the new discussion.
	if m.Kind == "message" && h.canAccessLocked(m.Author, m.Channel) {
		*participants = addParticipant(*participants, m.Author)
	}
	for _, aid := range m.Mentions {
		if h.canAccessLocked(aid, m.Channel) {
			*participants = addParticipant(*participants, aid)
		}
	}
}

// Incoming mentions are addressed to the viewer. Agent destinations (including
// the implicit destination of every DM) and email addresses do not qualify.
func mentionBoundary(text string, i int) bool {
	if i == 0 {
		return true
	}
	prev, _ := utf8.DecodeLastRuneInString(text[:i])
	return !strings.ContainsRune("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-.+@", prev)
}

func (h *AgentHub) mentionsOwner(m AgentMessage) bool {
	if m.Author == "user" {
		return false
	}
	if slices.Contains(m.Mentions, "user") {
		return true
	}
	for _, p := range reMention.FindAllStringSubmatchIndex(m.Content, -1) {
		if !mentionBoundary(m.Content, p[0]) {
			continue
		}
		target := m.Content[p[2]:p[3]]
		if strings.EqualFold(target, "user") {
			return true
		}
		for _, v := range h.ws.Humans {
			if v.ID == "user" && v.Handle != "" && strings.EqualFold(v.Handle, target) {
				return true
			}
		}
	}
	return false
}

// Unread counts preserve the full backlog even in muted conversations.
// Explicit subscriptions alert the user independently of channel chatter.
func (h *AgentHub) shouldAlertLocked(ch AgentChannel, m AgentMessage) bool {
	if m.ArtifactID != "" || ch.Archived || ch.Left || ch.Notification == "none" {
		return false
	}
	level := firstNonEmpty(ch.Notification, h.ws.Preferences.Notifications.Level)
	if level == "none" {
		return false
	}
	if ch.IsDM || level != "mentions" || h.mentionsOwner(m) || m.Kind == "approval" {
		return true
	}
	if m.ReplyTo != "" {
		parent := h.message(m.ReplyTo)
		if parent != nil && parent.Channel == m.Channel && parent.Author == "user" {
			return true
		}
	}
	if m.Discussion {
		i := h.taskIdx(m.TaskID)
		return i >= 0 && h.ws.Tasks[i].Followed
	}
	if m.Thread != "" {
		parent := h.message(m.Thread)
		return parent != nil && parent.Channel == m.Channel && parent.Following
	}
	return false
}

func (h *AgentHub) subscribedLocked(aid string, m AgentMessage) bool {
	return h.subscribedToMessageLocked(aid, m, nil)
}

// Batch readers can reuse the indexed roots without rescanning the archive.
func (h *AgentHub) subscribedToMessageLocked(aid string, m AgentMessage, index *agentHistoryIndex) bool {
	if m.Thread == "" || m.Author == aid || slices.Contains(m.Mentions, aid) {
		return true
	}
	if ci := h.channelIdx(m.Channel); ci >= 0 && h.ws.Channels[ci].IsDM {
		return h.ws.Channels[ci].DMAgent == aid
	}
	if m.Discussion {
		ti := h.taskIdx(m.TaskID)
		return ti >= 0 && (h.ws.Tasks[ti].Assignee == aid || slices.Contains(h.ws.Tasks[ti].Followers, aid))
	}
	if index != nil {
		root, ok := index.byID[m.Thread]
		return ok && root.Channel == m.Channel && slices.Contains(root.Followers, aid)
	}
	root := h.message(m.Thread)
	return root != nil && root.Channel == m.Channel && slices.Contains(root.Followers, aid)
}

func (h *AgentHub) needsReceiptLocked(m *AgentMessage, aid string) bool {
	return m != nil && m.Recalled == "" && m.Author != aid && m.Kind == "message" &&
		h.receivesMessageLocked(aid, *m) && !slices.Contains(m.Readers, aid)
}

func (h *AgentHub) markReadLocked(mid, aid string) {
	if h.needsReceiptLocked(h.message(mid), aid) {
		m := h.editMessageLocked(mid)
		m.Readers = append(m.Readers, aid)
	}
}

func (t AgentTask) eventLabel() string {
	if t.Separate {
		return fmt.Sprintf("任务 #%d", t.Number)
	}
	return fmt.Sprintf("任务 #%d「%s」", t.Number, t.Title)
}

func (h *AgentHub) ownerNameLocked() string {
	for _, owner := range h.ws.Humans {
		if owner.ID == "user" && owner.Name != "" {
			return owner.Name
		}
	}
	return "我"
}

func (h *AgentHub) completionTextLocked(t AgentTask, ag Agent) string {
	if t.Separate {
		return fmt.Sprintf("✅ %s 把 #%d「%s」的状态改为完成", ag.Name, t.Number, clip(t.Title, 72))
	}
	return fmt.Sprintf("@%s 完成了%s", ag.Handle, t.eventLabel())
}

func (h *AgentHub) announceTaskLocked(t AgentTask) {
	// Bots already show the task title, number and status next to the original post.
	if !t.Separate || h.botMode {
		return
	}
	name := h.authorLabel(t.CreatedBy)
	if t.CreatedBy == "user" {
		name = h.ownerNameLocked()
	}
	h.addMessageLocked(AgentMessage{Channel: t.Channel, Thread: t.Thread, Author: "system", Kind: "system",
		Content: fmt.Sprintf("📌 %s 从这条消息创建了任务 #%d「%s」", name, t.Number, clip(t.Title, 72))})
}

// A channel post is a new conversation turn, not an implicit thread. When
// ownership changes, the initial answer can stay in chat. An explicit
// request to post in the task and all subsequent turns stay in discussion.
func (h *AgentHub) replyLocationLocked(j agentJob, d agentDirectives) AgentMessage {
	m := AgentMessage{Channel: j.channel, Thread: j.thread, Author: j.agent, TaskID: firstNonEmpty(j.taskID, j.contextTask)}
	root := h.message(j.thread)
	if root == nil || !root.Timeline {
		return m
	}
	firstInChat := d.handoff != "" && !d.inTask && j.hops == 0 && root.TaskID == j.taskID
	if j.trigger == j.thread && (j.taskID == "" && root.TaskID == "" || firstInChat) {
		m.SourceTask = j.taskID
		m.Thread, m.ReplyTo, m.TaskID, m.Timeline = "", j.thread, "", true
	} else if j.thread == j.trigger && root.TaskID != "" && m.TaskID == "" {
		// An additional agent mentioned on the task can comment without
		// being allowed to change its owner or status.
		m.TaskID = root.TaskID
	} else if trigger := h.message(j.trigger); trigger != nil && trigger.Discussion && trigger.Thread == j.thread {
		m.TaskID = trigger.TaskID
	}
	return m
}

// A follow-up on a timeline answer needs the original question as well as
// the answer. Follow the direct reply edge only, never the whole channel.
func (h *AgentHub) turnSourceLocked(j agentJob) *AgentMessage {
	root := h.message(j.thread)
	if root == nil || root.Channel != j.channel || root.Thread != "" || root.Recalled != "" || root.ReplyTo == "" {
		return nil
	}
	source := h.message(root.ReplyTo)
	if source == nil || source.Channel != j.channel || source.Thread != "" || source.Recalled != "" || source.Author != "user" {
		return nil
	}
	return source
}

func (h *AgentHub) turnIncludesMessageLocked(j agentJob, m AgentMessage) bool {
	if m.Channel != j.channel || m.Recalled != "" {
		return false
	}
	if h.isOneTimeLocked(j.agent, j.trigger) {
		return m.ID == j.trigger
	}
	if m.ID == j.thread {
		return true
	}
	// The first owner's deliverable lives next to the task card in chat.
	// Keep it available to later owners even after multiple handoffs.
	discussion := firstNonEmpty(j.taskID, j.contextTask)
	if m.Thread == "" && m.ReplyTo == j.thread && m.Kind == "message" && discussion != "" {
		ti := h.taskIdx(discussion)
		if ti < 0 || !h.ws.Tasks[ti].Separate || h.ws.Tasks[ti].Thread != j.thread {
			return false
		}
		if m.SourceTask != "" {
			return m.SourceTask == discussion
		}
		if root := h.message(j.thread); root != nil && root.TaskID != "" {
			return root.TaskID == discussion
		}
		return h.taskForThread(j.thread) == ti
	}
	if m.Thread != j.thread {
		return false
	}
	if trigger := h.message(j.trigger); discussion == "" && trigger != nil && (trigger.Discussion || j.trigger == j.thread) {
		discussion = trigger.TaskID
	}
	if m.Discussion {
		return discussion != "" && m.TaskID == discussion
	}
	if ti := h.taskIdx(discussion); ti >= 0 && h.ws.Tasks[ti].Separate {
		return false
	}
	return true
}

func (h *AgentHub) visibleEventLocked(j agentJob, e AgentEvent) bool {
	if e.Agent != j.agent || e.Channel != j.channel || e.Read {
		return false
	}
	m := h.message(e.MessageID)
	if m == nil || m.Recalled != "" || !h.subscribedLocked(j.agent, *m) {
		return false
	}
	if h.isOneTimeLocked(j.agent, j.trigger) {
		return e.MessageID == j.trigger
	}
	if !h.receivesMessageLocked(j.agent, *m) {
		return false
	}
	// Other inbox items must not spill into a private thread or a different task.
	if m.Thread != "" || j.thread != j.trigger || m.ReplyTo == j.thread && (j.taskID != "" || j.contextTask != "") {
		return h.turnIncludesMessageLocked(j, *m)
	}
	return m.ID == j.trigger || m.Created <= j.queuedAt
}
