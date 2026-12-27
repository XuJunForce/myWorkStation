package main

// Pending jobs are saved with workspace state before dispatch. A job that was
// already running at a crash is never replayed automatically: its external side
// effects cannot in general be rolled back or deduplicated by this server.
type AgentQueuedJob struct {
	Restricted  bool   `json:"restricted,omitempty"`
	ContextTask string `json:"contextTask,omitempty"`
	ID          string `json:"id"`
	Agent       string `json:"agent"`
	Channel     string `json:"channel"`
	Thread      string `json:"thread"`
	TaskID      string `json:"taskId,omitempty"`
	Trigger     string `json:"trigger,omitempty"`
	Request     string `json:"request"`
	Hops        int    `json:"hops"`
	Revision    uint64 `json:"revision"`
	Generation  uint64 `json:"generation"`
	Started     bool   `json:"started"`
	QueuedAt    string `json:"queuedAt,omitempty"`
	StartedAt   string `json:"startedAt,omitempty"`
	ReplyOnly   bool   `json:"replyOnly,omitempty"`
}

func queuedJob(j agentJob) AgentQueuedJob {
	return AgentQueuedJob{Restricted: j.restricted, ContextTask: j.contextTask, ID: j.id, Agent: j.agent, Channel: j.channel, Thread: j.thread, TaskID: j.taskID, Trigger: j.trigger, Request: j.request, Hops: j.hops, Revision: j.revision, Generation: j.generation, QueuedAt: j.queuedAt, ReplyOnly: j.replyOnly}
}

func (h *AgentHub) queuedJobIdx(jid string) int {
	for i, j := range h.ws.PendingJobs {
		if j.ID == jid {
			return i
		}
	}
	return -1
}

func (h *AgentHub) removeQueuedJobLocked(jid string) {
	if i := h.queuedJobIdx(jid); i >= 0 {
		h.ws.PendingJobs = append(h.ws.PendingJobs[:i], h.ws.PendingJobs[i+1:]...)
	}
}

func (h *AgentHub) invalidateAgentLocked(aid string) {
	if ai := h.agentIdx(aid); ai >= 0 {
		h.ws.Agents[ai].Generation++
	}
	h.cancelAgentLocked(aid, false)
	for i := range h.ws.Tasks {
		t := &h.ws.Tasks[i]
		if t.Assignee == aid && t.RunID != "" {
			h.invalidateTaskLocked(t)
			t.Status = "todo"
			h.touchTask(i)
		}
	}
}

func (h *AgentHub) recoverJobs() {
	h.mu.Lock()
	defer h.mu.Unlock()
	jobs := append([]AgentQueuedJob(nil), h.ws.PendingJobs...)
	for _, job := range jobs {
		h.removeQueuedJobLocked(job.ID)
		ai := h.agentIdx(job.Agent)
		if ai < 0 || h.ws.Agents[ai].Generation != job.Generation || !h.canStartLocked(job.Agent, job.Channel, job.Trigger, job.ReplyOnly) {
			continue
		}
		if job.TaskID != "" {
			ti := h.taskIdx(job.TaskID)
			if ti < 0 || h.ws.Tasks[ti].Revision != job.Revision || h.ws.Tasks[ti].Assignee != job.Agent || h.ws.Tasks[ti].Status == "done" || h.ws.Tasks[ti].Status == "closed" || h.ws.Tasks[ti].Status == "paused" {
				continue
			}
			if job.Started {
				t := &h.ws.Tasks[ti]
				h.invalidateTaskLocked(t)
				t.Status = "blocked"
				h.touchTask(ti)
				h.addMessageLocked(AgentMessage{Channel: t.Channel, Thread: t.Thread, Author: "system", Kind: "error", TaskID: t.ID, Content: "服务重启中断了执行。请检查已有结果后重新指派，避免重复外部操作。"})
			}
		}
		if job.Started {
			if job.TaskID == "" && h.message(job.Thread) != nil {
				h.addMessageLocked(AgentMessage{Channel: job.Channel, Thread: job.Thread, Author: "system", Kind: "error", Content: "服务重启中断了 Agent 回复，可以在讨论中重新发送。"})
			}
			h.traceLocked(AgentTrace{TaskID: job.TaskID, Channel: job.Channel, Actor: job.Agent, Action: "interrupted", Reason: "服务重启，正在执行的工作不自动重放"})
			continue
		}
		h.enqueueLocked(agentJob{restricted: job.Restricted, contextTask: job.ContextTask, agent: job.Agent, channel: job.Channel, thread: job.Thread, taskID: job.TaskID, trigger: job.Trigger, request: job.Request, hops: job.Hops, queuedAt: job.QueuedAt, replyOnly: job.ReplyOnly})
	}
	// Also repair older workspaces which had running tasks but no durable jobs.
	for i := range h.ws.Tasks {
		t := &h.ws.Tasks[i]
		if t.RunID != "" {
			h.invalidateTaskLocked(t)
			t.Status = "blocked"
			h.touchTask(i)
		}
	}
	h.persistLocked()
}
