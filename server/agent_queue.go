package main

import "fmt"

func (h *AgentHub) enqueueLocked(j agentJob) bool {
	ai := h.agentIdx(j.agent)
	if ai < 0 || h.turnPausedLocked(j.thread, firstNonEmpty(j.taskID, j.contextTask), j.trigger) {
		return false
	}
	if root := h.message(j.thread); root != nil && root.Recalled != "" {
		return false
	}
	if !h.canStartLocked(j.agent, j.channel, j.trigger, j.replyOnly) {
		h.addMessageLocked(AgentMessage{Channel: j.channel, Thread: j.thread, Author: "system", Kind: "error", TaskID: j.taskID, Content: "指定的 Agent 已停用或无频道访问权限，未执行。"})
		h.traceLocked(AgentTrace{TaskID: j.taskID, Channel: j.channel, Actor: j.agent, Action: "dispatch_rejected", Reason: "Agent 不可用或无频道访问权限"})
		return false
	}
	if h.ws.Agents[ai].Runtime == "external" {
		return false
	}
	if !h.ws.Agents[ai].Enabled {
		h.addMessageLocked(AgentMessage{Channel: j.channel, Thread: j.thread, Author: "system", Kind: "error", TaskID: j.taskID, Content: fmt.Sprintf("@%s 已停用，未执行。", h.ws.Agents[ai].Handle)})
		return false
	}
	queued := len(h.queues[j.agent])
	for _, staged := range h.stagedJobs {
		if staged.agent == j.agent {
			queued++
		}
	}
	if queued >= agentQueueCapacity {
		h.addMessageLocked(AgentMessage{Channel: j.channel, Thread: j.thread, Author: "system", Kind: "error", TaskID: j.taskID, Content: "Agent 队列已满，请稍后重试。"})
		return false
	}
	if j.taskID != "" {
		ti := h.taskIdx(j.taskID)
		if ti < 0 || h.ws.Tasks[ti].Assignee != j.agent {
			return false
		}
		j.revision = h.ws.Tasks[ti].Revision
	}
	j.id = id()
	j.generation = h.ws.Agents[ai].Generation
	if j.queuedAt == "" {
		j.queuedAt = now()
	}
	h.ws.PendingJobs = append(h.ws.PendingJobs, queuedJob(j))
	h.ws.Agents[ai].Queue++
	h.stagedJobs = append(h.stagedJobs, j)
	return true
}

// Persist the pending job and its triggering changes in the same commit.
const agentQueueCapacity = 64

func (h *AgentHub) dispatchSavedJobsLocked() {
	for _, j := range h.stagedJobs {
		q := h.queues[j.agent]
		if q == nil {
			q = make(chan agentJob, agentQueueCapacity)
			h.queues[j.agent] = q
			go h.worker(q)
		}
		h.running.Add(1)
		q <- j
	}
	h.stagedJobs = nil
}

// Wait blocks until all queued agent runs finish (used by tests).
func (h *AgentHub) Wait() { h.running.Wait() }

func (h *AgentHub) worker(q chan agentJob) {
	for j := range q {
		h.awaitDevice(j)
		h.runJob(j)
		h.running.Done()
	}
}
