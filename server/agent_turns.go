package main

import (
	"context"
	"fmt"
	"strings"
	"time"
)

func (h *AgentHub) runJob(j agentJob) {
	h.mu.Lock()
	if h.queuedJobIdx(j.id) < 0 {
		h.mu.Unlock()
		return
	}
	defer func() {
		h.removeQueuedJobLocked(j.id)
		h.persistLocked()
		h.mu.Unlock()
	}()
	ai := h.agentIdx(j.agent)
	if ai < 0 {
		return
	}
	h.ws.Agents[ai].Queue = max(0, h.ws.Agents[ai].Queue-1)
	if h.threadPausedLocked(j.thread) || !h.canReceiveLocked(j.agent, j.channel) || h.ws.Agents[ai].Generation != j.generation {
		return
	}
	runID := id()
	if j.taskID != "" {
		ti := h.taskIdx(j.taskID)
		if ti < 0 || h.ws.Tasks[ti].Revision != j.revision || h.ws.Tasks[ti].Assignee != j.agent || h.ws.Tasks[ti].Status == "closed" || h.ws.Tasks[ti].Status == "done" {
			h.traceLocked(AgentTrace{TaskID: j.taskID, Actor: j.agent, Action: "stale_job", Reason: "任务归属或版本已变更，跳过旧队列任务"})
			return
		}
		t := &h.ws.Tasks[ti]
		if t.Turns >= 50 {
			t.Status = "blocked"
			h.traceLocked(AgentTrace{TaskID: t.ID, Actor: "router", Action: "guard", Reason: "任务执行轮数达到上限，等待人工处理"})
			return
		}
		t.Turns++
		t.RunID = runID
		if t.Status != "in_progress" {
			t.Status = "in_progress"
			h.touchTask(ti)
			h.addMessageLocked(AgentMessage{Channel: j.channel, Thread: j.thread, Author: "system", Kind: "system", TaskID: t.ID, Content: fmt.Sprintf("@%s 认领了任务 #%d「%s」", h.ws.Agents[ai].Handle, t.Number, t.Title)})
			h.traceLocked(AgentTrace{TaskID: t.ID, Channel: j.channel, Actor: j.agent, Action: "claim", Reason: "校验归属和版本后开始执行"})
		}
	}
	h.ws.Agents[ai].Status = "working"
	h.ws.Agents[ai].Activity = clip(j.request, 40)
	h.ws.Agents[ai].ActiveIn = j.thread
	ag := h.ws.Agents[ai]
	seenEvents := map[string]bool{}
	for i := len(h.ws.AgentEvents) - 1; i >= 0 && len(seenEvents) < 8; i-- {
		e := h.ws.AgentEvents[i]
		if e.Agent == ag.ID && e.Channel == j.channel && !e.Read && h.message(e.MessageID) != nil {
			seenEvents[e.ID] = true
		}
	}
	prompt := h.buildPromptLocked(ag, j)
	workspacePath := ""
	if ci := h.channelIdx(j.channel); ci >= 0 {
		workspacePath = h.ws.Channels[ci].WorkspacePath
	}
	ctx, cancel := context.WithTimeout(context.WithValue(context.Background(), channelWorkspaceKey{}, workspacePath), agentCLITimeout)
	h.cancels[ag.ID] = cancel
	started := time.Now()
	for i := range h.ws.PendingJobs {
		if h.ws.PendingJobs[i].ID == j.id {
			h.ws.PendingJobs[i].Started = true
			h.ws.PendingJobs[i].StartedAt = started.UTC().Format(time.RFC3339Nano)
			break
		}
	}
	if err := h.persistLocked(); err != nil {
		cancel()
		delete(h.cancels, ag.ID)
		h.ws.Agents[ai].Status = "error"
		h.addMessageLocked(AgentMessage{Channel: j.channel, Thread: j.thread, Author: "system", Kind: "error", TaskID: j.taskID, Content: "执行前保存失败。如需继续，请在保存恢复后重新触发。"})
		h.ws.Agents[ai].Activity, h.ws.Agents[ai].ActiveIn = "", ""
		if ti := h.taskIdx(j.taskID); ti >= 0 {
			h.ws.Tasks[ti].Status = "blocked"
			h.ws.Tasks[ti].RunID = ""
		}
		return
	}
	h.mu.Unlock()

	out, err := h.Runner(ctx, ag, prompt)
	contextErr := ctx.Err()
	if err == nil && contextErr != nil {
		err = contextErr
	}
	cancel()
	dur := time.Since(started).Milliseconds()

	h.mu.Lock()
	delete(h.cancels, ag.ID)
	ai = h.agentIdx(j.agent)
	if ai < 0 {
		return
	}
	h.ws.Agents[ai].Runs++
	h.ws.Agents[ai].LastActive = now()
	h.ws.Agents[ai].Activity, h.ws.Agents[ai].ActiveIn = "", ""
	valid := h.queuedJobIdx(j.id) >= 0 && !h.threadPausedLocked(j.thread) && h.canReceiveLocked(j.agent, j.channel) && h.ws.Agents[ai].Generation == j.generation && contextErr != context.Canceled
	if j.taskID != "" {
		ti := h.taskIdx(j.taskID)
		valid = valid && ti >= 0 && h.ws.Tasks[ti].Revision == j.revision && h.ws.Tasks[ti].RunID == runID && h.ws.Tasks[ti].Assignee == j.agent && h.ws.Tasks[ti].Status == "in_progress"
	}
	if !valid {
		if h.ws.Agents[ai].Enabled {
			h.ws.Agents[ai].Status = "idle"
		} else {
			h.ws.Agents[ai].Status = "stopped"
		}
		h.traceLocked(AgentTrace{TaskID: j.taskID, Actor: j.agent, Action: "stale_result", Reason: "执行已取消或任务归属/版本已变更，丢弃旧结果及协作指令", DurationMs: dur})
		return
	}
	if ti := h.taskIdx(j.taskID); ti >= 0 {
		h.ws.Tasks[ti].RunID = ""
	}
	if err != nil {
		h.ws.Agents[ai].Status = "error"
		h.addMessageLocked(AgentMessage{Channel: j.channel, Thread: j.thread, Author: j.agent, Kind: "error", TaskID: j.taskID, Content: "运行失败：" + err.Error()})
		h.traceLocked(AgentTrace{TaskID: j.taskID, MessageID: j.trigger, Channel: j.channel, Actor: j.agent, Action: "run", Input: clip(j.request, 300), Error: err.Error(), DurationMs: dur})
		if ti := h.taskIdx(j.taskID); ti >= 0 {
			h.ws.Tasks[ti].Status = "todo"
			h.touchTask(ti)
		}
		return
	}
	if h.ws.Agents[ai].Enabled {
		h.ws.Agents[ai].Status = "idle"
	} else {
		h.ws.Agents[ai].Status = "stopped"
	}
	for i := range h.ws.AgentEvents {
		if seenEvents[h.ws.AgentEvents[i].ID] {
			h.ws.AgentEvents[i].Read = true
		}
	}
	d := parseDirectives(out)
	if j.replyOnly {
		d = agentDirectives{body: d.body}
	}
	if j.taskID == "" && d.claim && h.taskForThread(j.thread) < 0 {
		parent := AgentTask{ID: id(), Number: h.nextTaskNumLocked(), Channel: j.channel, Thread: j.thread, Title: clip(j.request, 60), Description: j.request, Status: "in_progress", Assignee: j.agent, RequestedAgent: j.agent, CreatedBy: j.agent, Source: "collaboration", Created: now(), Updated: now(), Handoffs: []string{}}
		h.ws.Tasks = append(h.ws.Tasks, parent)
		j.taskID = parent.ID
		if root := h.editMessageLocked(j.thread); root != nil {
			root.TaskID = parent.ID
		}
	}
	if j.taskID == "" && (d.claim || d.handoff != "" || len(d.subtasks) > 0 || len(d.questions) > 0) {
		h.traceLocked(AgentTrace{Channel: j.channel, MessageID: j.trigger, Actor: j.agent, Action: "claim_rejected", Reason: "新工作需要明确认领，已有任务须由当前负责人发起协作"})
		d.handoff, d.subtasks, d.questions = "", nil, nil
	}
	if d.takeover != "" {
		h.applyTakeoverDirectiveLocked(j, d.takeover, "request")
	}
	if d.acceptTakeover != "" {
		h.applyTakeoverDirectiveLocked(j, d.acceptTakeover, "accept")
	}
	if d.rejectTakeover != "" {
		h.applyTakeoverDirectiveLocked(j, d.rejectTakeover, "reject")
	}
	if ti := h.taskIdx(j.taskID); ti >= 0 && h.ws.Tasks[ti].Revision != j.revision {
		return
	}
	if d.silent && j.taskID == "" {
		return
	}
	if d.body == "" {
		d.body = "（无文字输出）"
	}
	reply := h.addMessageLocked(AgentMessage{Channel: j.channel, Thread: j.thread, Author: j.agent, Content: d.body, TaskID: j.taskID, Mentions: h.parseMentions(d.body)})
	h.traceLocked(AgentTrace{TaskID: j.taskID, MessageID: reply.ID, Channel: j.channel, Actor: j.agent, Action: "run", Input: clip(j.request, 300), Output: clip(d.body, 400), Reason: fmt.Sprintf("运行时 %s · 提示词 %d 字符 · 记忆 %d 条", ag.Runtime, len([]rune(prompt)), len(ag.Memory)), DurationMs: dur})
	for _, mem := range d.memory {
		h.rememberLocked(ai, mem, "agent")
		h.traceLocked(AgentTrace{TaskID: j.taskID, Channel: j.channel, Actor: j.agent, Action: "memory", Output: clip(mem, 200), Reason: "Agent 主动写入长期记忆"})
	}
	if d.reminder != "" {
		parts := strings.SplitN(d.reminder, "|", 2)
		if len(parts) == 2 {
			if rem, err := h.newReminderLocked(j.agent, j.channel, j.thread, strings.TrimSpace(parts[0]), strings.TrimSpace(parts[1]), time.Now()); err == nil {
				h.ws.Reminders = append(h.ws.Reminders, rem)
			} else {
				h.traceLocked(AgentTrace{TaskID: j.taskID, Actor: j.agent, Action: "reminder_rejected", Reason: err.Error()})
			}
		} else {
			h.traceLocked(AgentTrace{TaskID: j.taskID, Actor: j.agent, Action: "reminder_rejected", Reason: "提醒需要明确时间，格式：REMINDER: 明天 09:00 | 跟进内容"})
		}
	}

	if ti := h.taskIdx(j.taskID); ti >= 0 {
		h.ws.Tasks[ti].Result = clip(d.body, 32000)
	}
	childFailed := false
	if len(d.subtasks)+len(d.questions) > 20 {
		childFailed = true
		d.subtasks = nil
		d.questions = nil
		h.traceLocked(AgentTrace{TaskID: j.taskID, Actor: "router", Action: "guard", Reason: "单轮最多委派 20 个子任务"})
	}
	if d.handoff == "" {
		for _, st := range d.subtasks {
			if !h.createChildLocked(j, st, "subtask") {
				childFailed = true
			}
		}
		for _, st := range d.questions {
			if !h.createChildLocked(j, st, "consultation") {
				childFailed = true
			}
		}
	}

	target := -1
	if d.handoff != "" {
		target = h.agentIdx(d.handoff)
		if target == ai {
			target = -1
		}
	}
	ti := h.taskIdx(j.taskID)
	if d.handoff != "" && (target < 0 || !h.canRouteLocked(h.ws.Agents[target].ID, j.channel) || (ti >= 0 && h.ws.Tasks[ti].LockAssignee)) {
		target = -1
		d.status = "blocked"
		h.traceLocked(AgentTrace{TaskID: j.taskID, Channel: j.channel, Actor: j.agent, Action: "dispatch_rejected", Reason: "交接目标不存在、不可用或无频道访问权限"})
	}
	if target >= 0 && j.hops >= agentMaxHops {
		h.traceLocked(AgentTrace{TaskID: j.taskID, Channel: j.channel, Actor: "router", Action: "guard", Reason: fmt.Sprintf("交接次数达到上限 %d，阻止继续交接以防循环", agentMaxHops)})
		target = -1
		if d.approval == "" {
			d.approval = "交接次数达到上限，请人工决定下一步"
		}
	}
	if target >= 0 {
		to := h.ws.Agents[target]
		reason := d.reason
		if reason == "" {
			reason = "更符合对方专长"
		}
		h.addMessageLocked(AgentMessage{Channel: j.channel, Thread: j.thread, Author: j.agent, Kind: "handoff", TaskID: j.taskID, Mentions: []string{to.ID}, Content: fmt.Sprintf("交接给 @%s：%s", to.Handle, reason)})
		h.traceLocked(AgentTrace{TaskID: j.taskID, MessageID: reply.ID, Channel: j.channel, Actor: j.agent, Action: "handoff", Output: "@" + to.Handle, Reason: reason})
		original := j.request
		if ti >= 0 {
			t := &h.ws.Tasks[ti]
			original = t.Description
			t.Hops++
			t.Assignee = to.ID
			h.invalidateTaskLocked(t)
			t.Approval = nil
			t.Status = "todo"
			t.Handoffs = append(t.Handoffs, ag.ID+"→"+to.ID)
			h.touchTask(ti)
		}
		if !h.enqueueLocked(agentJob{agent: to.ID, channel: j.channel, thread: j.thread, taskID: j.taskID, trigger: reply.ID, hops: j.hops + 1,
			request: fmt.Sprintf("@%s 交接给你：%s\n\n原始请求：%s\n\n它的阶段性结果：%s", ag.Handle, reason, clip(original, 2000), clip(d.body, 3000))}) && ti >= 0 {
			h.ws.Tasks[ti].Status = "blocked"
			h.traceLocked(AgentTrace{TaskID: j.taskID, Channel: j.channel, Actor: j.agent, Action: "dispatch_rejected", Reason: "交接任务未能入队"})
		}
		return
	}
	if ti < 0 {
		return
	}
	t := &h.ws.Tasks[ti]
	if t.Takeover != nil && t.Takeover.Revision == t.Revision && d.status == "done" {
		d.status = "in_review"
		d.approval = "存在接管申请，请决定任务交接或确认当前结果"
	}
	switch {
	case childFailed || d.status == "blocked":
		t.Status = "blocked"
		h.addMessageLocked(AgentMessage{Channel: j.channel, Thread: j.thread, Author: "system", Kind: "system", TaskID: t.ID, Content: fmt.Sprintf("@%s 标记任务受阻，等待补充信息后重新执行。", ag.Handle)})
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: j.channel, Actor: j.agent, Action: "status", Output: "blocked", Reason: "Agent 报告受阻或委派未成功"})
	case h.hasPendingChildrenLocked(t.ID):
		t.Status = "waiting"
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: j.channel, Actor: j.agent, Action: "wait_children", Reason: "等待子任务结果后继续汇总"})
	case d.status == "in_progress":
		t.Status = "in_progress"
	case d.approval != "" || t.RequireApproval || d.status != "done":
		reason := d.approval
		if reason == "" {
			reason = "任务设置为完成前需人工审批"
		}
		t.Status = "in_review"
		t.Approval = &AgentApproval{State: "pending", Reason: reason, Requested: now()}
		h.addMessageLocked(AgentMessage{Channel: j.channel, Thread: j.thread, Author: "system", Kind: "approval", TaskID: t.ID, Content: fmt.Sprintf("@%s 已提交结果，等待人工审批：%s", ag.Handle, reason)})
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: j.channel, Actor: j.agent, Action: "request_approval", Reason: reason})
	default:
		t.Status = "done"
		h.addMessageLocked(AgentMessage{Channel: j.channel, Thread: j.thread, Author: "system", Kind: "system", TaskID: t.ID, Content: fmt.Sprintf("@%s 完成了任务 #%d「%s」", ag.Handle, t.Number, t.Title)})
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: j.channel, Actor: j.agent, Action: "complete", Reason: "无需审批，Agent 判定完成"})
	}
	h.touchTask(ti)
	h.resumeParentLocked(t.ID)
}
