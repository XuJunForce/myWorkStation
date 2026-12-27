package main

import (
	"fmt"
	"net/http"
	"regexp"
	"slices"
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

type postAgentMessage struct {
	Review          *reviewComment `json:"review,omitempty"`
	Reference       *FileReference `json:"reference,omitempty"`
	NotifyOnce      []string       `json:"notifyOnce,omitempty"`
	Timeline        bool           `json:"timeline"`
	Discussion      string         `json:"discussion"`
	Channel         string         `json:"channel"`
	Thread          string         `json:"thread"`
	QuoteID         string         `json:"quoteId"`
	Content         string         `json:"content"`
	AsTask          bool           `json:"asTask"`
	RequireApproval bool           `json:"requireApproval"`
	LockAssignee    bool           `json:"lockAssignee"`
}

// A local Bots send must either enqueue all intended recipients or roll back,
// keeping the composer's draft. The Agent workspace can also record manual
// assignments to members without a local runtime.
func (h *AgentHub) enqueueUserRequestLocked(w http.ResponseWriter, j agentJob) bool {
	if h.enqueueLocked(j) || !h.botMode {
		return true
	}
	fail(w, 409, "Bot 队列已满或暂时无法运行，请稍后重试")
	return false
}

func (a *App) agentsPostMessage(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	var in postAgentMessage
	var files []AgentAttachment
	committed := false
	defer func() {
		if !committed {
			h.removeAttachments(files)
		}
	}()
	if !h.readAgentMessage(w, r, &in, &files) {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	text := strings.TrimSpace(in.Content)
	if (text == "" && len(files) == 0) || len([]rune(text)) > 20000 {
		fail(w, 400, "请输入消息或添加附件，文字最多 20000 个字符")
		return
	}
	ci := h.ensureDMChannelLocked(in.Channel)
	if ci < 0 {
		fail(w, 404, "频道不存在")
		return
	}
	ch := h.ws.Channels[ci]
	if h.botMode && (h.ws.Bots.Disabled || ch.IsDM && !h.canReceiveLocked(ch.DMAgent, ch.ID)) {
		fail(w, 409, "Bot 已暂停或会话已关闭，请先恢复")
		return
	}
	if ch.IsDM && !h.canAccessLocked(ch.DMAgent, ch.ID) {
		fail(w, 409, "此私信仅可查看历史消息")
		return
	}
	if ch.Archived || ch.Left {
		fail(w, 409, "请先取消归档或重新加入频道再发送消息")
		return
	}
	if in.Thread != "" && in.AsTask {
		fail(w, 400, "请从原消息创建任务")
		return
	}
	if in.Discussion != "" {
		ti := h.taskIdx(in.Discussion)
		if ti < 0 || !h.ws.Tasks[ti].Separate || h.ws.Tasks[ti].Thread != in.Thread || in.Thread == "" || h.ws.Tasks[ti].Channel != ch.ID {
			fail(w, 400, "任务讨论与当前会话不匹配")
			return
		}
	}
	if in.Thread != "" {
		root := h.message(in.Thread)
		if root == nil || root.BotExternal || root.Channel != in.Channel || root.Thread != "" {
			fail(w, 400, "线程不存在")
			return
		}
		if root.Recalled != "" {
			fail(w, 409, "原消息已撤回，请发送新消息")
			return
		}
	}
	if !h.acceptFileReference(&in) {
		fail(w, 409, "附件已不可用，或引用位置不在原会话和任务中")
		return
	}
	if in.QuoteID != "" {
		source := h.message(in.QuoteID)
		if source == nil || source.BotExternal || source.Channel != in.Channel || source.Recalled != "" {
			fail(w, 409, "引用的消息已不可用，请取消引用后再发送")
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
	personalNote := false
	if h.botMode && in.Discussion != "" {
		if ti := h.taskIdx(in.Discussion); ti >= 0 {
			personalNote = h.ws.Tasks[ti].Assignee == "user"
		}
	}
	if ch.IsDM && ch.DMAgent != "" && len(mentions) == 0 && !personalNote {
		mentions = []string{ch.DMAgent}
	}
	once := []string{}
	for _, aid := range in.NotifyOnce {
		if in.AsTask || in.Discussion != "" || !slices.Contains(mentions, aid) || !h.allowOnceLocked(aid, ch) {
			fail(w, 409, "仅能单次通知在公开频道中提及、尚未加入的可用 Agent，任务需先邀请成员")
			return
		}
		once = addParticipant(once, aid)
	}
	for _, target := range mentions {
		if !h.canAccessLocked(target, in.Channel) && !slices.Contains(once, target) {
			fail(w, 409, "指定的 Agent 不可用或未加入当前频道")
			return
		}
	}
	if h.botMode {
		for _, aid := range mentions {
			if !h.canRouteLocked(aid, in.Channel) {
				fail(w, 409, "被提及的 Bot 已暂停或不在会话中")
				return
			}
		}
		if in.AsTask && !ch.IsDM && len(mentions) == 0 {
			fail(w, 400, "群聊任务需要 @ 一位负责人")
			return
		}
	}
	msg := h.addMessageLocked(AgentMessage{Channel: in.Channel, Thread: in.Thread, NotifyOnce: once, Reference: in.Reference, Timeline: in.Timeline && in.Thread == "", TaskID: in.Discussion, QuoteID: in.QuoteID, Author: "user", Content: text, Attachments: files, Mentions: mentions})
	text = msg.requestText()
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
		t := AgentTask{ID: id(), Number: num, Separate: msg.Timeline, Followed: msg.Timeline, Channel: in.Channel, Thread: msg.ID, Title: clip(strings.SplitN(reMention.ReplaceAllString(text, ""), "\n", 2)[0], 60), Description: text, Status: "todo", Assignee: assignee, RequestedAgent: assignee, CreatedBy: "user", Source: "message", RequireApproval: in.RequireApproval, LockAssignee: in.LockAssignee, Handoffs: []string{}, Created: now(), Updated: now()}
		if t.Separate && strings.TrimSpace(msg.Content) != "" {
			t.Title = messageTaskTitle(msg.Content)
		}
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
		h.announceTaskLocked(t)
		h.traceLocked(AgentTrace{TaskID: t.ID, MessageID: msg.ID, Channel: in.Channel, Actor: "router", Action: "assign", Output: h.agentLabelLocked(assignee), Reason: reason})
		if !h.enqueueUserRequestLocked(w, agentJob{agent: assignee, channel: in.Channel, thread: msg.ID, taskID: t.ID, trigger: msg.ID, request: text}) {
			return
		}
		if !t.Separate || len(mentions) == 0 {
			h.observeTaskLocked(t)
		}
		for _, m := range mentions[min(1, len(mentions)):] {
			if !h.enqueueUserRequestLocked(w, agentJob{contextTask: t.ID, agent: m, channel: in.Channel, thread: msg.ID, trigger: msg.ID, request: "作为协作者对该任务提出意见：" + text, replyOnly: true}) {
				return
			}
		}
	} else {
		targets := mentions
		taskID := ""
		ti := h.taskForThread(thread)
		if in.Discussion != "" {
			ti = h.taskIdx(in.Discussion)
		}
		if ti >= 0 && (!h.ws.Tasks[ti].Separate || in.Discussion == h.ws.Tasks[ti].ID) {
			taskID = h.ws.Tasks[ti].ID
			if h.ws.Tasks[ti].Status != "in_review" && len(targets) == 0 && h.ws.Tasks[ti].Assignee != "" && h.ws.Tasks[ti].Assignee != "user" {
				targets = []string{h.ws.Tasks[ti].Assignee}
			}
		}
		joint := false
		route := ch.IsDM || ch.WakeMode != "mentions"
		if route && len(targets) == 0 && taskID == "" && in.Thread == "" && !ch.IsDM {
			if assigned, _ := h.routeConfiguredAgentLocked(in.Channel, text); assigned == "" {
				targets = h.jointRecipientsLocked(in.Channel, text)
				joint = len(targets) > 1
				for _, aid := range targets {
					h.traceLocked(AgentTrace{Channel: in.Channel, MessageID: msg.ID, Actor: "router", Action: "receive", Output: h.agentLabelLocked(aid), Reason: "本条消息请多位成员分别回答"})
				}
			}
		}
		if route && len(targets) == 0 && taskID == "" {
			root := h.message(thread)
			if in.Thread != "" && root != nil {
				for _, aid := range root.Followers {
					if h.canReceiveLocked(aid, in.Channel) {
						targets = append(targets, aid)
					}
				}
			}
			if len(targets) == 0 && (in.Thread == "" || root != nil && !root.Timeline) {
				if aid, reason := h.routeAgentLocked(in.Channel, "manual", text); aid != "" {
					targets = []string{aid}
					h.traceLocked(AgentTrace{Channel: in.Channel, MessageID: msg.ID, Actor: "router", Action: "receive", Output: h.agentLabelLocked(aid), Reason: reason})
				}
			}
		}
		replyOnly := !in.AsTask && (ti >= 0 && taskID != "" && h.ws.Tasks[ti].Status == "in_review" || joint || asksForOpinion(text) || (in.Discussion == "" && (strings.Contains(text, "不创建任务") || strings.Contains(text, "仅做文字讨论"))))
		if h.turnPausedLocked(thread, taskID, msg.ID) {
			targets = nil
		}
		for _, m := range targets {
			jobTask := ""
			if ti := h.taskIdx(taskID); !replyOnly && ti >= 0 && h.ws.Tasks[ti].Assignee == m && h.ws.Tasks[ti].Status != "done" && h.ws.Tasks[ti].Status != "closed" {
				h.invalidateTaskLocked(&h.ws.Tasks[ti])
				jobTask = taskID
			}
			instruction := text
			if len(targets) > 1 {
				instruction = "多位成员收到同一消息。只完成分配给自己的部分，不替其他成员重复作答。\n" + text
			}
			if !h.enqueueUserRequestLocked(w, agentJob{contextTask: in.Discussion, agent: m, channel: in.Channel, thread: thread, taskID: jobTask, trigger: msg.ID, request: instruction, replyOnly: replyOnly || slices.Contains(once, m)}) {
				return
			}
		}
		h.wakeObserversLocked(msg, targets)
	}
	if !h.persistRequestLocked(w) {
		return
	}
	committed = true
	out := h.snapshotLocked(r)
	out["message"] = msg
	if task != nil {
		out["task"] = *task
	}
	reply(w, 201, out)
}

func (a *App) agentsMessageAction(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Timeline        bool   `json:"timeline"`
		RequestID       string `json:"requestId"`
		Title           string `json:"title"`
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
	case "follow_thread", "unfollow_thread", "remove_follower", "add_follower":
		if msg.Thread != "" {
			fail(w, 400, "请选择消息列的原消息")
			return
		}
		switch in.Action {
		case "follow_thread", "unfollow_thread":
			msg.Following = in.Action == "follow_thread"
		case "add_follower":
			if !h.canAccessLocked(in.Agent, msg.Channel) {
				fail(w, 409, "成员未加入当前会话")
				return
			}
			msg.Followers = addParticipant(msg.Followers, h.ws.Agents[h.agentIdx(in.Agent)].ID)
		case "remove_follower":
			if ci := h.channelIdx(msg.Channel); ci >= 0 && h.ws.Channels[ci].IsDM {
				fail(w, 409, "私信双方默认参与消息列")
				return
			}
			msg.Followers = slices.DeleteFunc(msg.Followers, func(id string) bool { return id == in.Agent })
		}
	case "recall":
		if msg.Author != "user" || msg.Kind != "message" {
			fail(w, 403, "只能撤回自己发送的消息")
			return
		}
		h.recallMessageLocked(msg)
	case "convert_to_task":
		if ci := h.channelIdx(msg.Channel); ci >= 0 && h.ws.Channels[ci].IsDM {
			dm := h.ws.Channels[ci]
			if !h.canAccessLocked(dm.DMAgent, dm.ID) || (in.Agent != "" && !h.canAccessLocked(in.Agent, dm.ID)) {
				fail(w, 409, "仅对话中的有效成员可以接收私信任务")
				return
			}
			in.Agent = dm.DMAgent
		}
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
		if ci := h.channelIdx(root.Channel); ci < 0 || h.ws.Channels[ci].Archived || h.ws.Channels[ci].Left {
			fail(w, 409, "请先恢复或加入频道")
			return
		}
		if len(in.RequestID) > 128 || len([]rune(in.Title)) > 160 {
			fail(w, 400, "任务标识或标题过长")
			return
		}
		if in.RequestID != "" {
			for _, previous := range h.ws.Tasks {
				if previous.ConversionKey == in.RequestID {
					if previous.Thread != root.ID {
						fail(w, 409, "请求标识已被使用")
						return
					}
					out := h.snapshotLocked(r)
					out["task"] = previous
					reply(w, 200, out)
					return
				}
			}
		}
		assignee := ""
		reason := "用户将消息转为任务"
		if in.Agent == "user" {
			assignee = "user"
		} else if in.Agent != "" {
			if !h.canAccessLocked(in.Agent, root.Channel) {
				fail(w, 409, "负责人未加入当前会话")
				return
			}
			assignee = h.ws.Agents[h.agentIdx(in.Agent)].ID
		} else if len(root.Mentions) > 0 && h.canAccessLocked(root.Mentions[0], root.Channel) {
			assignee = root.Mentions[0]
		} else if h.canAccessLocked(root.Author, root.Channel) {
			assignee = root.Author
		}
		num := h.nextTaskNumLocked()
		request := root.requestText()
		title := clip(strings.SplitN(reMention.ReplaceAllString(request, ""), "\n", 2)[0], 60)
		if strings.TrimSpace(title) == "" {
			title = clip(request, 60)
		}
		title = firstNonEmpty(strings.TrimSpace(in.Title), title)
		t := AgentTask{
			ConversionKey:   in.RequestID,
			ID:              id(),
			Number:          num,
			Channel:         root.Channel,
			Thread:          root.ID,
			Title:           title,
			Description:     request,
			Status:          "todo",
			Assignee:        assignee,
			CreatedBy:       "user",
			Source:          "converted",
			Separate:        in.Timeline || root.Timeline || root.TaskID != "",
			Followed:        in.Timeline || root.Timeline || root.TaskID != "",
			RequireApproval: in.RequireApproval,
			Handoffs:        []string{},
			Created:         now(),
			Updated:         now(),
		}
		h.ws.Tasks = append(h.ws.Tasks, t)
		if root.TaskID == "" {
			root.TaskID = t.ID
		}
		if t.Separate {
			root.Timeline = true
			h.announceTaskLocked(t)
		} else {
			h.addMessageLocked(AgentMessage{Channel: root.Channel, Thread: root.ID, Author: "system", Kind: "system", TaskID: t.ID, Content: fmt.Sprintf("消息已转为任务 #%d「%s」", t.Number, t.Title)})
		}
		h.traceLocked(AgentTrace{TaskID: t.ID, MessageID: root.ID, Channel: root.Channel, Actor: "user", Action: "convert_to_task", Output: fmt.Sprintf("#%d", t.Number), Reason: reason})
		if assignee != "" && assignee != "user" && in.Run {
			h.enqueueLocked(agentJob{agent: assignee, channel: root.Channel, thread: root.ID, taskID: t.ID, trigger: root.ID, request: request})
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
