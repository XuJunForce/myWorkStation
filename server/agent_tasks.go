package main

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"
)

func validateAgentTaskText(w http.ResponseWriter, title, description string) bool {
	if title == "" || utf8.RuneCountInString(title) > 160 || strings.ContainsAny(title, "\r\n") {
		fail(w, 400, "任务标题需为一行且在 1 至 160 个字符之间")
		return false
	}
	if utf8.RuneCountInString(description) > 20000 {
		fail(w, 400, "任务描述不能超过 20000 个字符")
		return false
	}
	return true
}

func (a *App) agentsCreateTask(w http.ResponseWriter, r *http.Request) {
	var in struct {
		RequestID       string `json:"requestId"`
		Channel         string `json:"channel"`
		Title           string `json:"title"`
		Description     string `json:"description"`
		Status          string `json:"status"`
		Assignee        string `json:"assignee"`
		RequireApproval bool   `json:"requireApproval"`
	}
	if !decode(w, r, &in) {
		return
	}
	if in.RequestID != "" && !validID.MatchString(in.RequestID) {
		fail(w, 400, "任务请求标识无效")
		return
	}
	title, description := strings.TrimSpace(in.Title), strings.TrimSpace(in.Description)
	if !validateAgentTaskText(w, title, description) {
		return
	}
	status := firstNonEmpty(in.Status, "todo")
	switch status {
	case "todo", "in_progress", "paused":
	default:
		fail(w, 400, "不支持的初始任务状态")
		return
	}

	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	if in.RequestID != "" {
		if ti := h.taskIdx(in.RequestID); ti >= 0 {
			task := h.ws.Tasks[ti]
			if task.Source != "manual" || task.CreatedBy != "user" {
				fail(w, 409, "任务请求标识已被使用")
				return
			}
			out := h.snapshotLocked(r)
			out["task"] = task
			reply(w, 200, out)
			return
		}
		if slices.ContainsFunc(h.ws.Traces, func(trace AgentTrace) bool { return trace.TaskID == in.RequestID && trace.Action == "delete_task" }) {
			fail(w, 409, "这次请求创建的任务已删除")
			return
		}
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	ci := h.ensureDMChannelLocked(in.Channel)
	if ci < 0 {
		fail(w, 404, "频道不存在")
		return
	}
	ch := h.ws.Channels[ci]
	if ch.Archived || ch.Left {
		fail(w, 409, "请先取消归档或重新加入频道再创建任务")
		return
	}
	assignee := in.Assignee
	if assignee != "" && assignee != "user" {
		if !h.canAccessLocked(assignee, ch.ID) {
			fail(w, 409, "指定的 Agent 不可用或未加入当前频道")
			return
		}
		assignee = h.ws.Agents[h.agentIdx(assignee)].ID
	}

	taskID := in.RequestID
	if taskID == "" {
		taskID = id()
	}
	stamp := now()
	task := AgentTask{
		ID: taskID, Number: h.nextTaskNumLocked(), Channel: ch.ID, Title: title,
		Description: firstNonEmpty(description, title), Status: status, Assignee: assignee,
		CreatedBy: "user", Source: "manual", RequireApproval: in.RequireApproval,
		Handoffs: []string{}, Created: stamp, Updated: stamp,
	}
	if status == "paused" {
		task.PausedBy = task.ID
	}
	content := title
	if description != "" {
		content += "\n\n" + description
	}
	root := h.addMessageLocked(AgentMessage{Channel: task.Channel, Author: "user", Content: content, TaskID: task.ID})
	task.Thread = root.ID
	h.ws.Tasks = append(h.ws.Tasks, task)
	h.traceLocked(AgentTrace{TaskID: task.ID, MessageID: root.ID, Channel: task.Channel, Actor: "user", Action: "create_task", Output: fmt.Sprintf("#%d", task.Number)})
	if !h.persistRequestLocked(w) {
		return
	}
	out := h.snapshotLocked(r)
	out["task"] = task
	reply(w, 201, out)
}

func (a *App) agentsTaskAction(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Action      string `json:"action"`
		Agent       string `json:"agent"`
		Status      string `json:"status"`
		Note        string `json:"note"`
		NoRun       bool   `json:"noRun"`
		Title       string `json:"title"`
		Description string `json:"description"`
		Followed    bool   `json:"followed"`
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
	ti := h.taskIdx(r.PathValue("id"))
	if ti < 0 {
		if in.Action == "delete" {
			reply(w, 200, h.snapshotLocked(r))
			return
		}
		fail(w, 404, "任务不存在")
		return
	}
	t := &h.ws.Tasks[ti]
	switch in.Action {
	case "delete":
		h.deleteTaskBranchLocked(ti)
	case "follow":
		t.Followed = in.Followed
	case "edit":
		title, description := strings.TrimSpace(in.Title), strings.TrimSpace(in.Description)
		if !validateAgentTaskText(w, title, description) {
			return
		}
		t.Title, t.Description = title, firstNonEmpty(description, title)
		h.touchTask(ti)
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: "user", Action: "edit_task", Output: title})
	}
	if in.Action == "delete" || in.Action == "follow" || in.Action == "edit" {
		if h.persistRequestLocked(w) {
			reply(w, 200, h.snapshotLocked(r))
		}
		return
	}
	if root := h.message(t.Thread); root != nil && root.Recalled != "" {
		fail(w, 409, "任务原消息已撤回，请发送新消息")
		return
	}
	if in.Action != "close" && (h.hasPausedAncestorLocked(*t) || (t.Status == "paused" && in.Action != "resume" && in.Action != "pause")) {
		fail(w, 409, "任务已暂停，请先继续任务")
		return
	}
	note := strings.TrimSpace(in.Note)
	sys := func(kind, s string) {
		h.addMessageLocked(AgentMessage{Channel: t.Channel, Thread: t.Thread, Author: "system", Kind: kind, TaskID: t.ID, Content: s})
	}
	if in.Action == "request_takeover" || in.Action == "accept_takeover" || in.Action == "reject_takeover" {
		var err error
		if in.Action == "request_takeover" {
			err = h.requestTakeoverLocked(ti, in.Agent, note)
		} else {
			err = h.decideTakeoverLocked(ti, "user", in.Action == "accept_takeover", note)
		}
		if err != nil {
			fail(w, 409, err.Error())
			return
		}
		if !h.persistRequestLocked(w) {
			return
		}
		reply(w, 200, h.snapshotLocked(r))
		return
	}
	switch in.Action {
	case "pause":
		if t.Status == "paused" {
			reply(w, 200, h.snapshotLocked(r))
			return
		}
		if !canPauseTask(t.Status) {
			fail(w, 409, "任务当前无法暂停")
			return
		}
		h.pauseTaskLocked(ti)
	case "resume":
		if t.Status == "paused" {
			h.resumeTaskLocked(ti)
		} else {
			reply(w, 200, h.snapshotLocked(r))
			return
		}
	case "claim":
		if t.Status == "done" || t.Status == "closed" {
			fail(w, 409, "任务已结束，请先重新打开")
			return
		}
		claimer := "user"
		claimerLabel := "用户 (Alex)"
		if in.Agent != "" && in.Agent != "user" {
			ai := h.agentIdx(in.Agent)
			if ai < 0 {
				fail(w, 400, "Agent 不存在")
				return
			}
			claimer = h.ws.Agents[ai].ID
			claimerLabel = "@" + h.ws.Agents[ai].Handle
		}
		if t.Assignee != "" && t.Assignee != claimer {
			fail(w, 409, "该任务已被其他成员认领并处于进行中（同一时间只能有一位负责人）")
			return
		}
		if t.Status == "in_progress" && t.Assignee == claimer {
			reply(w, 200, h.snapshotLocked(r))
			return
		}
		h.invalidateTaskLocked(t)
		t.Assignee, t.Status = claimer, "in_progress"
		sys("system", fmt.Sprintf("%s 认领了任务 #%d，状态移至「进行中」", claimerLabel, t.Number))
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: claimer, Action: "claim", Output: claimerLabel, Reason: "独占认领任务并进入进行中"})
		if claimer != "user" && !in.NoRun {
			h.enqueueLocked(agentJob{agent: claimer, channel: t.Channel, thread: t.Thread, taskID: t.ID, request: t.Description, hops: t.Hops})
		}
	case "unclaim":
		h.invalidateTaskLocked(t)
		t.Assignee, t.Status = "", "todo"
		sys("system", fmt.Sprintf("任务 #%d 已取消认领，回到「待办」", t.Number))
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: "user", Action: "status", Output: "todo", Reason: "取消认领任务"})
	case "assign":
		if in.Agent == "" || in.Agent == "unassigned" {
			h.invalidateTaskLocked(t)
			t.Assignee = ""
			sys("system", fmt.Sprintf("任务 #%d 已设为未指派", t.Number))
			break
		}
		if in.Agent == "user" {
			h.invalidateTaskLocked(t)
			t.Assignee = "user"
			sys("handoff", fmt.Sprintf("任务 #%d 已指派给 用户 (Alex)", t.Number))
			h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: "user", Action: "assign", Output: "用户 (Alex)", Reason: firstNonEmpty(note, "指派给人类成员")})
			break
		}
		ai := h.agentIdx(in.Agent)
		if ai < 0 {
			fail(w, 400, "Agent 不存在")
			return
		}
		if (t.Status == "done" || t.Status == "closed") && !in.NoRun {
			fail(w, 409, "任务已结束，请先重新打开")
			return
		}
		h.invalidateTaskLocked(t)
		prev := t.Assignee
		t.Assignee = h.ws.Agents[ai].ID
		if !in.NoRun {
			t.Status = "todo"
		}
		if prev != "" && prev != t.Assignee {
			t.Handoffs = append(t.Handoffs, prev+"→"+t.Assignee+"（人工）")
		}
		sys("handoff", fmt.Sprintf("用户将任务 #%d 指派给 @%s", t.Number, h.ws.Agents[ai].Handle))
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: "user", Action: "assign", Output: "@" + h.ws.Agents[ai].Handle, Reason: firstNonEmpty(note, "人工指派")})
		if !in.NoRun {
			req := t.Description
			if note != "" {
				req = note + "\n\n原任务：" + t.Description
			}
			h.enqueueLocked(agentJob{agent: t.Assignee, channel: t.Channel, thread: t.Thread, taskID: t.ID, request: req, hops: t.Hops})
		}
	case "approve":
		if h.hasPendingChildrenLocked(t.ID) {
			fail(w, 409, "子任务尚未完成，不能完成父任务")
			return
		}
		if t.Status != "in_review" || t.Approval == nil || t.Approval.State != "pending" {
			fail(w, 409, "任务当前没有待审批的结果")
			return
		}
		h.invalidateTaskLocked(t)
		t.Approval.State, t.Approval.Note, t.Approval.Decided = "approved", note, now()
		t.Status = "done"
		sys("approval", "用户审批通过"+suffix(note))
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: "user", Action: "approve", Reason: firstNonEmpty(note, "人工确认结果")})
	case "reject":
		if t.Status != "in_review" || t.Approval == nil || t.Approval.State != "pending" {
			fail(w, 409, "任务当前没有待审批的结果")
			return
		}
		if note == "" {
			fail(w, 400, "驳回时请填写反馈，Agent 会据此修改并记住")
			return
		}
		h.invalidateTaskLocked(t)
		t.Approval.State, t.Approval.Note, t.Approval.Decided = "rejected", note, now()
		t.Status = "todo"
		h.addMessageLocked(AgentMessage{Channel: t.Channel, Thread: t.Thread, Author: "user", Kind: "approval", TaskID: t.ID, Content: "驳回：" + note})
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: "user", Action: "reject", Reason: note})
		if ai := h.agentIdx(t.Assignee); ai >= 0 {
			h.rememberLocked(ai, "人工反馈（"+clip(t.Title, 20)+"）："+note, "feedback")
			h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: t.Assignee, Action: "memory", Output: clip(note, 200), Reason: "人工驳回意见沉淀为长期记忆"})
			h.enqueueLocked(agentJob{agent: t.Assignee, channel: t.Channel, thread: t.Thread, taskID: t.ID, request: "人工驳回了你的结果，请根据反馈修改：" + note, hops: t.Hops})
		}
	case "close":
		h.invalidateTaskLocked(t)
		t.Status, t.PausedBy = "closed", ""
		sys("system", "用户关闭了任务"+suffix(note))
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: "user", Action: "close", Reason: firstNonEmpty(note, "人工关闭")})
	case "reopen":
		if t.Status != "done" && t.Status != "closed" {
			fail(w, 409, "只有已完成或已关闭的任务可以重新打开")
			return
		}
		h.invalidateTaskLocked(t)
		t.Status, t.Approval = "todo", nil
		sys("system", "用户重新打开了任务")
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: "user", Action: "reopen", Reason: firstNonEmpty(note, "人工重新打开")})
	case "status":
		switch in.Status {
		case "todo", "in_progress", "waiting", "blocked", "in_review", "done", "closed":
		default:
			fail(w, 400, "不支持的任务状态")
			return
		}
		if in.Status == "done" && h.hasPendingChildrenLocked(t.ID) {
			fail(w, 409, "子任务尚未完成，不能完成父任务")
			return
		}
		h.invalidateTaskLocked(t)
		prev := t.Status
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: "user", Action: "status", Input: prev, Output: in.Status, Reason: "人工调整看板状态"})
		t.Status = in.Status
		if in.Status == "in_review" && t.Approval == nil {
			t.Approval = &AgentApproval{State: "pending", Reason: "人工移至待确认", Requested: now()}
		} else if in.Status != "in_review" && t.Approval != nil && t.Approval.State == "pending" {
			t.Approval.State, t.Approval.Decided = "approved", now()
		}
		sys("system", fmt.Sprintf("任务 #%d 状态由「%s」变更为「%s」", t.Number, prev, in.Status))
	default:
		fail(w, 400, "不支持的操作")
		return
	}
	if t.Status == "closed" {
		h.closeChildrenLocked(t.ID)
	}
	h.touchTask(ti)
	h.resumeParentLocked(t.ID)
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 200, h.snapshotLocked(r))
}

func (h *AgentHub) deleteTaskBranchLocked(ti int) {
	root := h.ws.Tasks[ti]
	removed := make(map[string]bool)
	for _, index := range h.taskBranchLocked(ti) {
		task := &h.ws.Tasks[index]
		removed[task.ID] = true
		task.Status = "closed"
		h.traceLocked(AgentTrace{TaskID: task.ID, Channel: task.Channel, Actor: "user", Action: "delete_task", Output: fmt.Sprintf("#%d", task.Number)})
	}
	h.stopJobsLocked(func(job AgentQueuedJob) bool { return removed[job.TaskID] })
	h.resumeParentLocked(root.ID)
	h.ws.Tasks = slices.DeleteFunc(h.ws.Tasks, func(task AgentTask) bool { return removed[task.ID] })
	for message := range h.messagesNewestFirst() {
		if removed[message.TaskID] {
			h.editMessageLocked(message.ID).TaskID = ""
		}
	}
}
