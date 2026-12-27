package main

import (
	"fmt"
	"net/http"
	"slices"
)

func canPauseTask(status string) bool {
	switch status {
	case "todo", "in_progress", "waiting", "blocked":
		return true
	}
	return false
}

func (h *AgentHub) hasPausedAncestorLocked(t AgentTask) bool {
	for parent, depth := t.ParentTaskID, 0; parent != "" && depth < len(h.ws.Tasks); depth++ {
		i := h.taskIdx(parent)
		if i < 0 {
			break
		}
		p := h.ws.Tasks[i]
		if p.Status == "paused" {
			return true
		}
		parent = p.ParentTaskID
	}
	return false
}

func (h *AgentHub) threadPausedLocked(thread string) bool {
	i := h.taskForThread(thread)
	return i >= 0 && (h.ws.Tasks[i].Status == "paused" || h.hasPausedAncestorLocked(h.ws.Tasks[i]))
}

// A task and the source thread share the original message ID. An explicit
// reply to that source is independent of the task's status and cancellation.
func (h *AgentHub) sourceThreadReplyLocked(thread, taskID, trigger string) bool {
	if taskID != "" || trigger == "" || trigger == thread {
		return false
	}
	root := h.message(thread)
	if root == nil || !root.Timeline || root.TaskID == "" {
		return false
	}
	m := h.message(trigger)
	return m != nil && m.Thread == thread && !m.Discussion
}

func (h *AgentHub) turnPausedLocked(thread, taskID, trigger string) bool {
	if taskID == "" {
		if m := h.message(trigger); m != nil && m.Discussion {
			taskID = m.TaskID
		}
	}
	if i := h.taskIdx(taskID); i >= 0 {
		t := h.ws.Tasks[i]
		return t.Status == "paused" || h.hasPausedAncestorLocked(t)
	}
	return h.threadPausedLocked(thread) && !h.sourceThreadReplyLocked(thread, taskID, trigger)
}

func (h *AgentHub) stopJobsLocked(match func(AgentQueuedJob) bool) {
	h.ws.PendingJobs = slices.DeleteFunc(h.ws.PendingJobs, func(job AgentQueuedJob) bool {
		if !match(job) {
			return false
		}
		if job.Started {
			h.cancelAgentLocked(job.Agent, false)
		} else if ai := h.agentIdx(job.Agent); ai >= 0 {
			h.ws.Agents[ai].Queue = max(0, h.ws.Agents[ai].Queue-1)
		}
		// A dispatched entry still drains from the worker's physical queue.
		// Its absence from PendingJobs revokes its execution.
		return true
	})
}

func (h *AgentHub) taskBranchLocked(root int) []int {
	branch := []int{root}
	seen := map[string]bool{h.ws.Tasks[root].ID: true}
	for i := 0; i < len(branch); i++ {
		parent := h.ws.Tasks[branch[i]].ID
		for j, t := range h.ws.Tasks {
			if t.ParentTaskID == parent && !seen[t.ID] {
				branch = append(branch, j)
				seen[t.ID] = true
			}
		}
	}
	return branch
}

func (h *AgentHub) pauseTaskLocked(ti int) {
	root := h.ws.Tasks[ti]
	threads := make(map[string]bool)
	ids := make(map[string]bool)
	for _, i := range h.taskBranchLocked(ti) {
		ids[h.ws.Tasks[i].ID] = true
		t := &h.ws.Tasks[i]
		threads[t.Thread] = true
		if !canPauseTask(t.Status) || (i != ti && t.Status == "blocked") {
			continue
		}
		h.invalidateTaskLocked(t)
		t.Status, t.PausedBy = "paused", root.ID
		h.touchTask(i)
	}
	h.stopJobsLocked(func(job AgentQueuedJob) bool {
		if id := firstNonEmpty(job.TaskID, job.ContextTask); id != "" {
			return ids[id]
		}
		return job.Channel == root.Channel && threads[job.Thread] && !h.sourceThreadReplyLocked(job.Thread, job.TaskID, job.Trigger)
	})
	h.addMessageLocked(AgentMessage{Channel: root.Channel, Thread: root.Thread, Author: "system", Kind: "system", TaskID: root.ID, Content: "任务已暂停，补充或更正后可继续。"})
	h.traceLocked(AgentTrace{TaskID: root.ID, Channel: root.Channel, Actor: "user", Action: "pause_task", Input: root.Status, Output: "paused", Reason: "用户暂停任务执行"})
}

func (h *AgentHub) resumeTaskLocked(ti int) {
	root := h.ws.Tasks[ti]
	for _, i := range h.taskBranchLocked(ti) {
		t := &h.ws.Tasks[i]
		if t.Status != "paused" || (i != ti && t.PausedBy != root.ID) {
			continue
		}
		t.PausedBy = ""
		h.touchTask(i)
		if h.hasPendingChildrenLocked(t.ID) {
			t.Status = "waiting"
			continue
		}
		t.Status = "todo"
		if t.Assignee == "" || t.Assignee == "user" {
			continue
		}
		request := "用户继续此任务。请按当前线程的有效要求和已有结果继续，避免重复已完成的操作。\n原始任务：" + clip(t.Description, 1800)
		if t.Result != "" {
			request += "\n已有结果：" + clip(t.Result, 900)
		}
		if parent := h.taskIdx(t.ParentTaskID); parent >= 0 {
			p := h.ws.Tasks[parent]
			request += "\n父任务阶段结果：" + clip(p.Result, 500)
			for m := range h.messagesNewestFirst() {
				if m.Channel == p.Channel && m.Thread == p.Thread && m.Author == "user" && m.Recalled == "" && (!p.Separate || (m.Discussion && m.TaskID == p.ID)) {
					request += "\n父任务线程中用户的最新补充：" + clip(m.Content, 500)
					break
				}
			}
		}
		if !h.enqueueLocked(agentJob{agent: t.Assignee, channel: t.Channel, thread: t.Thread, taskID: t.ID, request: request, hops: t.Hops}) {
			t.Status = "blocked"
			h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: "router", Action: "dispatch_rejected", Reason: "继续任务未能入队"})
		}
	}
	h.addMessageLocked(AgentMessage{Channel: root.Channel, Thread: root.Thread, Author: "system", Kind: "system", TaskID: root.ID, Content: "用户继续了任务。"})
	h.traceLocked(AgentTrace{TaskID: root.ID, Channel: root.Channel, Actor: "user", Action: "resume_task", Input: root.Status, Output: h.ws.Tasks[ti].Status, Reason: "用户继续任务执行"})
}

func (a *App) agentsStopRun(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	i := h.queuedJobIdx(r.PathValue("id"))
	if i < 0 {
		reply(w, 200, h.snapshotLocked(r))
		return
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	job := h.ws.PendingJobs[i]
	if ti := h.taskIdx(job.TaskID); ti >= 0 && h.ws.Tasks[ti].Revision == job.Revision && canPauseTask(h.ws.Tasks[ti].Status) {
		h.pauseTaskLocked(ti)
	} else {
		h.stopJobsLocked(func(other AgentQueuedJob) bool { return other.ID == job.ID })
		h.addMessageLocked(AgentMessage{Channel: job.Channel, Thread: job.Thread, Author: "system", Kind: "system", Content: fmt.Sprintf("已停止 %s 的本轮回复。", h.agentLabelLocked(job.Agent))})
		h.traceLocked(AgentTrace{TaskID: job.TaskID, MessageID: job.Trigger, Channel: job.Channel, Actor: "user", Action: "stop_turn", Reason: "用户停止当前轮次"})
	}
	if h.persistRequestLocked(w) {
		reply(w, 200, h.snapshotLocked(r))
	}
}

func (h *AgentHub) recallMessageLocked(msg *AgentMessage) {
	original := *msg
	if h.mutation != nil {
		h.mutation.removedFiles = append(h.mutation.removedFiles, original.Attachments...)
	}
	*msg = AgentMessage{ID: original.ID, Channel: original.Channel, Thread: original.Thread, Author: original.Author, Kind: original.Kind, TaskID: original.TaskID, Discussion: original.Discussion, Timeline: original.Timeline, Created: original.Created, Recalled: now()}
	h.ws.AgentEvents = slices.DeleteFunc(h.ws.AgentEvents, func(e AgentEvent) bool { return e.MessageID == original.ID })
	// A withdrawn source may have been quoted from another message. Remove
	// excerpts and attachment labels as well as the original stored bytes.
	if len(original.Attachments) > 0 {
		for i := range h.ws.Messages {
			if ref := h.ws.Messages[i].Reference; ref != nil && ref.Message == original.ID {
				h.ws.Messages[i].Reference = nil
			}
		}
		for _, archived := range h.archive {
			if archived.Reference != nil && archived.Reference.Message == original.ID {
				if edit := h.editMessageLocked(archived.ID); edit != nil {
					edit.Reference = nil
				}
			}
		}
	}
	if original.ArtifactID != "" {
		if art := h.review(original.ArtifactID); art != nil {
			for i := range art.Comments {
				if c := &art.Comments[i]; c.MessageID == original.ID {
					c.Attachments = nil
					c.Content = "此评论已撤回"
					c.Point = nil
					c.Anchor = ""
				}
			}
			if art.MessageID == original.ID {
				art.Shared = false
				h.archiveReview(art).Token = ""
			}
		}
	}
	thread := firstNonEmpty(original.Thread, original.ID)
	independent := h.sourceThreadReplyLocked(thread, original.TaskID, original.ID)
	for ti := range h.ws.Tasks {
		if h.ws.Tasks[ti].Thread != thread || independent || (original.Thread != "" && h.ws.Tasks[ti].ID != original.TaskID && (original.Discussion || h.ws.Tasks[ti].Separate)) {
			continue
		}
		t := &h.ws.Tasks[ti]
		if original.Thread == "" || (t.Source == "collaboration" && t.Description == original.Content) {
			t.Title, t.Description = "已撤回的任务", ""
		}
		if original.Thread == "" {
			threads := make(map[string]bool)
			for _, i := range h.taskBranchLocked(ti) {
				threads[h.ws.Tasks[i].Thread] = true
			}
			h.stopJobsLocked(func(job AgentQueuedJob) bool { return job.Channel == t.Channel && threads[job.Thread] })
			if t.Status != "done" && t.Status != "closed" {
				h.invalidateTaskLocked(t)
				t.Status, t.PausedBy, t.Approval = "closed", "", nil
				h.closeChildrenLocked(t.ID)
				h.resumeParentLocked(t.ID)
			}
			h.touchTask(ti)
		} else if canPauseTask(t.Status) {
			h.pauseTaskLocked(ti)
		}
	}
	h.stopJobsLocked(func(job AgentQueuedJob) bool {
		if job.Channel != original.Channel || job.Thread != thread {
			return false
		}
		if original.Discussion {
			return firstNonEmpty(job.TaskID, job.ContextTask) == original.TaskID
		}
		return original.Thread == "" || independent == h.sourceThreadReplyLocked(job.Thread, job.TaskID, job.Trigger)
	})
	h.traceLocked(AgentTrace{TaskID: original.TaskID, MessageID: original.ID, Channel: original.Channel, Actor: "user", Action: "recall_message", Reason: "用户撤回消息"})
}
