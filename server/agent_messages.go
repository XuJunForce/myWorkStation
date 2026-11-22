package main

import (
	"fmt"
	"net/http"
	"regexp"
	"strings"
)

var opinionQuestion = regexp.MustCompile(`(?i)^(?:(?:你|您)?(?:觉得|认为|怎么看|怎么想|有什么(?:看法|想法|建议|意见)|有何(?:看法|建议))|(?:说说|谈谈|给(?:我)?(?:个|点)?)(?:(?:你|您)的)?(?:看法|想法|意见|建议)|what (?:do you think|are your thoughts))(?:[^，,。；;？！?!\n]*)$`)

func asksForOpinion(text string) bool {
	text = strings.Trim(strings.TrimSpace(reMention.ReplaceAllString(text, "")), "?!？！。 \t")
	if strings.Contains(text, "然后") || strings.Contains(text, "顺便") || strings.Contains(text, "并且") || strings.Contains(strings.ToLower(text), " and then ") {
		return false
	}
	return opinionQuestion.MatchString(text)
}

func (a *App) agentsPostMessage(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Channel         string `json:"channel"`
		Thread          string `json:"thread"`
		Content         string `json:"content"`
		AsTask          bool   `json:"asTask"`
		RequireApproval bool   `json:"requireApproval"`
		LockAssignee    bool   `json:"lockAssignee"`
	}
	if !decode(w, r, &in) {
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	text := strings.TrimSpace(in.Content)
	if text == "" || len([]rune(text)) > 20000 {
		fail(w, 400, "消息需在 1 至 20000 个字符之间")
		return
	}
	ci := h.ensureDMChannelLocked(in.Channel)
	if ci < 0 {
		fail(w, 404, "频道不存在")
		return
	}
	ch := h.ws.Channels[ci]
	if ch.Archived || ch.Left {
		fail(w, 409, "请先取消归档或重新加入频道再发送消息")
		return
	}
	if in.Thread != "" {
		root := h.message(in.Thread)
		if root == nil || root.Channel != in.Channel || root.Thread != "" {
			fail(w, 400, "线程不存在")
			return
		}
		if root.Recalled != "" {
			fail(w, 409, "原消息已撤回，请发送新消息")
			return
		}
	}
	if strings.HasPrefix(text, "@") {
		if first := reMention.FindStringSubmatchIndex(text); first != nil && first[0] == 0 {
			handle := text[first[2]:first[3]]
			known := h.agentIdx(handle) >= 0
			for _, human := range h.ws.Humans {
				known = known || strings.EqualFold(human.Handle, handle) || strings.EqualFold(human.ID, handle)
			}
			if !known {
				fail(w, 400, "未找到 @"+handle+"，请选择要联系的成员")
				return
			}
		}
	}
	mentions := h.parseMentions(text)
	// In a 1-on-1 DM channel with an Agent, messages automatically wake that Agent even without @mention.
	if ch.IsDM && ch.DMAgent != "" && len(mentions) == 0 {
		mentions = []string{ch.DMAgent}
	}
	for _, target := range mentions {
		if !h.canAccessLocked(target, in.Channel) {
			fail(w, 409, "指定的 Agent 不可用或未加入当前频道")
			return
		}
	}
	msg := h.addMessageLocked(AgentMessage{Channel: in.Channel, Thread: in.Thread, Author: "user", Content: text, Mentions: mentions})
	thread := in.Thread
	if thread == "" {
		thread = msg.ID
	}
	var task *AgentTask
	if in.AsTask && in.Thread == "" {
		assignee, reason := "", "用户 @ 指定"
		if len(mentions) > 0 {
			assignee = mentions[0]
		} else {
			assignee, reason = h.routeAgentLocked(in.Channel, "manual", text)
			reason = "规则路由：" + reason
		}
		num := h.nextTaskNumLocked()
		t := AgentTask{ID: id(), Number: num, Channel: in.Channel, Thread: msg.ID, Title: clip(strings.SplitN(reMention.ReplaceAllString(text, ""), "\n", 2)[0], 60), Description: text, Status: "todo", Assignee: assignee, RequestedAgent: assignee, CreatedBy: "user", Source: "message", RequireApproval: in.RequireApproval, LockAssignee: in.LockAssignee, Handoffs: []string{}, Created: now(), Updated: now()}
		if len(mentions) == 0 {
			t.RequestedAgent = ""
		}
		if strings.TrimSpace(t.Title) == "" {
			t.Title = clip(text, 60)
		}
		h.ws.Tasks = append(h.ws.Tasks, t)
		task = &h.ws.Tasks[len(h.ws.Tasks)-1]
		h.message(msg.ID).TaskID = t.ID
		msg.TaskID = t.ID
		h.traceLocked(AgentTrace{TaskID: t.ID, MessageID: msg.ID, Channel: in.Channel, Actor: "router", Action: "assign", Output: h.agentLabelLocked(assignee), Reason: reason})
		h.enqueueLocked(agentJob{agent: assignee, channel: in.Channel, thread: msg.ID, taskID: t.ID, trigger: msg.ID, request: text})
		h.observeTaskLocked(t)
		for _, m := range mentions[min(1, len(mentions)):] {
			h.enqueueLocked(agentJob{agent: m, channel: in.Channel, thread: msg.ID, trigger: msg.ID, request: "作为协作者对该任务提出意见：" + text, replyOnly: true})
		}
	} else {
		targets := mentions
		taskID := ""
		if ti := h.taskForThread(thread); ti >= 0 {
			taskID = h.ws.Tasks[ti].ID
			if len(targets) == 0 && h.ws.Tasks[ti].Assignee != "" && h.ws.Tasks[ti].Assignee != "user" {
				targets = []string{h.ws.Tasks[ti].Assignee}
			}
		}
		if len(targets) == 0 && taskID == "" {
			if root := h.message(thread); root != nil && h.canReceiveLocked(root.Author, in.Channel) {
				targets = []string{root.Author}
			}
			if len(targets) == 0 {
				if aid, reason := h.routeAgentLocked(in.Channel, "manual", text); aid != "" {
					targets = []string{aid}
					h.traceLocked(AgentTrace{Channel: in.Channel, MessageID: msg.ID, Actor: "router", Action: "receive", Output: h.agentLabelLocked(aid), Reason: reason})
				}
			}
		}
		replyOnly := !in.AsTask && asksForOpinion(text)
		if h.threadPausedLocked(thread) {
			targets = nil
		}
		for _, m := range targets {
			jobTask := ""
			if ti := h.taskIdx(taskID); !replyOnly && ti >= 0 && h.ws.Tasks[ti].Assignee == m && h.ws.Tasks[ti].Status != "done" && h.ws.Tasks[ti].Status != "closed" {
				h.invalidateTaskLocked(&h.ws.Tasks[ti])
				jobTask = taskID
			}
			h.enqueueLocked(agentJob{agent: m, channel: in.Channel, thread: thread, taskID: jobTask, trigger: msg.ID, request: text, replyOnly: replyOnly})
		}
	}
	if !h.persistRequestLocked(w) {
		return
	}
	out := h.snapshotLocked(r)
	out["message"] = msg
	if task != nil {
		out["task"] = *task
	}
	reply(w, 201, out)
}

func (a *App) agentsMessageAction(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Action          string `json:"action"` // convert_to_task | react | save | pin | delete
		Emoji           string `json:"emoji"`
		Agent           string `json:"agent"`
		RequireApproval bool   `json:"requireApproval"`
		Run             bool   `json:"run"`
	}
	if !decode(w, r, &in) {
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	mid := r.PathValue("id")
	msg := h.editMessageLocked(mid)
	if msg == nil {
		fail(w, 404, "消息不存在")
		return
	}
	if msg.Recalled != "" {
		if in.Action == "recall" {
			reply(w, 200, h.snapshotLocked(r))
		} else {
			fail(w, 409, "消息已撤回")
		}
		return
	}
	switch in.Action {
	case "recall":
		if msg.Author != "user" || msg.Kind != "message" {
			fail(w, 403, "只能撤回自己发送的消息")
			return
		}
		h.recallMessageLocked(msg)
	case "convert_to_task":
		root := msg
		if msg.Thread != "" {
			if rm := h.editMessageLocked(msg.Thread); rm != nil {
				root = rm
			}
		}
		if root.Recalled != "" {
			fail(w, 409, "原消息已撤回")
			return
		}
		if root.TaskID != "" {
			if ti := h.taskIdx(root.TaskID); ti >= 0 {
				out := h.snapshotLocked(r)
				out["task"] = h.ws.Tasks[ti]
				reply(w, 200, out)
				return
			}
		}
		assignee := ""
		reason := "用户将消息转为任务"
		if in.Agent != "" {
			if ai := h.agentIdx(in.Agent); ai >= 0 {
				assignee = h.ws.Agents[ai].ID
			}
		} else if len(root.Mentions) > 0 {
			assignee = root.Mentions[0]
		} else if root.Author != "user" && root.Author != "system" && root.Author != "inbox" {
			assignee = root.Author
		}
		num := h.nextTaskNumLocked()
		title := clip(strings.SplitN(reMention.ReplaceAllString(root.Content, ""), "\n", 2)[0], 60)
		if strings.TrimSpace(title) == "" {
			title = clip(root.Content, 60)
		}
		t := AgentTask{
			ID:              id(),
			Number:          num,
			Channel:         root.Channel,
			Thread:          root.ID,
			Title:           title,
			Description:     root.Content,
			Status:          "todo",
			Assignee:        assignee,
			CreatedBy:       "user",
			Source:          "converted",
			RequireApproval: in.RequireApproval,
			Handoffs:        []string{},
			Created:         now(),
			Updated:         now(),
		}
		h.ws.Tasks = append(h.ws.Tasks, t)
		root.TaskID = t.ID
		h.addMessageLocked(AgentMessage{Channel: root.Channel, Thread: root.ID, Author: "system", Kind: "system", TaskID: t.ID, Content: fmt.Sprintf("消息已转为任务 #%d「%s」", t.Number, t.Title)})
		h.traceLocked(AgentTrace{TaskID: t.ID, MessageID: root.ID, Channel: root.Channel, Actor: "user", Action: "convert_to_task", Output: fmt.Sprintf("#%d", t.Number), Reason: reason})
		if assignee != "" && in.Run {
			h.enqueueLocked(agentJob{agent: assignee, channel: root.Channel, thread: root.ID, taskID: t.ID, trigger: root.ID, request: root.Content})
		}
		if !h.persistRequestLocked(w) {
			return
		}
		out := h.snapshotLocked(r)
		out["task"] = t
		reply(w, 201, out)
		return
	case "react":
		emoji := strings.TrimSpace(in.Emoji)
		if emoji == "" {
			fail(w, 400, "表情不能为空")
			return
		}
		if msg.Reactions == nil {
			msg.Reactions = map[string][]string{}
		}
		users := msg.Reactions[emoji]
		found := -1
		for i, u := range users {
			if u == "user" {
				found = i
				break
			}
		}
		if found >= 0 {
			users = append(users[:found], users[found+1:]...)
		} else {
			users = append(users, "user")
		}
		if len(users) == 0 {
			delete(msg.Reactions, emoji)
		} else {
			msg.Reactions[emoji] = users
		}
	case "save":
		msg.Saved = !msg.Saved
	case "pin":
		msg.Pinned = !msg.Pinned
	case "delete":
		h.deleteMessagesLocked(func(m AgentMessage) bool { return m.ID == mid || m.Thread == mid })
	default:
		fail(w, 400, "不支持的消息操作")
		return
	}
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 200, h.snapshotLocked(r))
}
