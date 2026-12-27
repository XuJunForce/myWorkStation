package main

import (
	"errors"
	"slices"
	"strings"
)

// Both actions refer to a specific revision of a private conversation. Never
// move another client's new turn, a task or an automation across chat boundaries.
func (h *AgentHub) changeBotHistoryLocked(in botChange) (string, error) {
	ch := h.room(in.Channel)
	if !h.botMode || ch == nil || !ch.IsDM || ch.DMAgent != in.Bot || ch.Archived || ch.BotWorker != nil {
		return "", errors.New("仅支持这位 Bot 的普通私聊")
	}
	if slices.ContainsFunc(h.ws.PendingJobs, func(j AgentQueuedJob) bool { return j.Channel == ch.ID }) {
		return "", errors.New("聊天空闲时可用")
	}
	history := h.historyLocked()
	messages := history.roots[ch.ID]
	if len(messages) == 0 || in.Through == "" || messages[len(messages)-1].ID != in.Through || ch.DMLatest != in.Through {
		return "", errors.New("对话已发生变化，请查看最新消息后重试")
	}
	index := slices.IndexFunc(messages, func(m AgentMessage) bool { return m.ID == in.ID })
	fork := in.Action == "fork_chat"
	author := "user"
	if fork {
		author = in.Bot
	}
	if index < 0 || messages[index].Author != author || messages[index].Kind != "message" {
		return "", errors.New("无法在这条消息上执行此操作")
	}
	if fork {
		messages = messages[:index+1]
	} else {
		messages = messages[index:]
	}
	selected := make(map[string]bool, len(messages))
	for _, m := range messages {
		if m.Recalled != "" || m.BotExternal || m.TaskID != "" || m.SourceTask != "" || m.ArtifactID != "" ||
			m.AppCard != nil || m.Reference != nil || len(history.replies[m.ID]) != 0 ||
			(m.Author != "user" && m.Author != in.Bot) || (m.Kind != "message" && m.Kind != "error") {
			return "", errors.New("所选范围含任务、事件或其他关联内容，无法更改聊天历史")
		}
		selected[m.ID] = true
	}
	if fork {
		return h.forkBotChatLocked(*ch, messages)
	}

	// A rewind restores the typed prompt. Do not delete attachment data or
	// invalidate anchors still used by discussions, reminders or other chats.
	if slices.ContainsFunc(messages, func(m AgentMessage) bool { return len(m.Attachments) > 0 }) {
		return "", errors.New("所选范围包含附件，无法回溯")
	}
	for _, task := range h.ws.Tasks {
		if selected[task.Thread] {
			return "", errors.New("这条消息已关联任务，无法回溯")
		}
	}
	for _, reminder := range h.ws.Reminders {
		if selected[reminder.Thread] || selected[reminder.Anchor] {
			return "", errors.New("这条消息已关联提醒，无法回溯")
		}
	}
	for m := range h.messagesNewestFirst() {
		if !selected[m.ID] && (selected[m.Thread] || selected[m.QuoteID] || selected[m.ReplyTo] || (m.Reference != nil && selected[m.Reference.Message])) {
			return "", errors.New("仍有内容引用这条消息，无法回溯")
		}
	}
	ch.DMLatest = ""
	if index > 0 {
		ch.DMLatest = history.roots[ch.ID][index-1].ID
	}
	ch.AlertUnread, ch.DMUnread = 0, 0
	h.deleteMessagesLocked(func(m AgentMessage) bool { return selected[m.ID] })
	h.ws.AgentEvents = slices.DeleteFunc(h.ws.AgentEvents, func(e AgentEvent) bool { return selected[e.MessageID] || selected[e.Thread] })
	h.ws.Traces = slices.DeleteFunc(h.ws.Traces, func(t AgentTrace) bool { return selected[t.MessageID] || selected[t.TriggerID] })
	return ch.ID, nil
}

func (h *AgentHub) forkBotChatLocked(source AgentChannel, messages []AgentMessage) (string, error) {
	name := source.Name
	if strings.HasPrefix(source.ID, "dm:") {
		name = "主聊天"
	}
	branch := AgentChannel{
		ID: id(), Created: now(), Name: clip(name, 52) + " · 分支", Visibility: "private", WorkspacePath: source.WorkspacePath,
		IsDM: true, DMAgent: source.DMAgent, Members: []string{source.DMAgent},
	}
	// Replay only the visible history, with independent immutable attachment
	// links. Publishing messages normally here would start jobs and send alerts.
	ids := make(map[string]string, len(messages))
	for _, src := range messages {
		m := AgentMessage{
			ID: id(), Channel: branch.ID, Created: src.Created, Author: src.Author, Content: src.Content, Kind: src.Kind,
			Timeline: true, QuoteID: ids[src.QuoteID], ReplyTo: ids[src.ReplyTo],
		}
		for _, f := range src.Attachments {
			copy, err := h.linkForwardedFile(f)
			if err != nil {
				return "", errors.New("无法复制附件，未创建分支")
			}
			h.mutation.linkedFiles = append(h.mutation.linkedFiles, copy)
			m.Attachments = append(m.Attachments, copy)
		}
		ids[src.ID] = m.ID
		h.ws.Messages = append(h.ws.Messages, m)
		branch.DMLatest = m.ID
	}
	h.historyRevision++
	h.ws.Channels = append(h.ws.Channels, branch)
	return branch.ID, nil
}
