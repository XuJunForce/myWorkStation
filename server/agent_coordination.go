package main

import (
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
)

type AgentTakeover struct {
	Agent     string `json:"agent"`
	Reason    string `json:"reason"`
	Revision  uint64 `json:"revision"`
	Requested string `json:"requested"`
}

func (h *AgentHub) taskByNumberLocked(value string) int {
	n, err := strconv.Atoi(strings.TrimPrefix(strings.TrimSpace(value), "#"))
	if err != nil {
		return -1
	}
	for i, t := range h.ws.Tasks {
		if t.Number == n {
			return i
		}
	}
	return -1
}

func (h *AgentHub) requestTakeoverLocked(ti int, agent, reason string) error {
	t := &h.ws.Tasks[ti]
	ai := h.agentIdx(agent)
	if ai < 0 || !h.canReceiveLocked(agent, t.Channel) {
		return fmt.Errorf("申请人不可用或未加入任务频道")
	}
	agent = h.ws.Agents[ai].ID
	if h.turnPausedLocked(t.Thread, t.ID, "") {
		return fmt.Errorf("任务已暂停，请先继续任务")
	}
	if t.Status == "done" || t.Status == "closed" || t.LockAssignee {
		return fmt.Errorf("任务已结束或用户锁定了负责人")
	}
	if t.Assignee == agent {
		return nil
	}
	if t.Assignee == "" {
		h.invalidateTaskLocked(t)
		t.Assignee, t.Status = agent, "todo"
		h.touchTask(ti)
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: agent, Action: "claim", Reason: "自主认领未分配任务：" + reason})
		h.enqueueLocked(agentJob{agent: agent, channel: t.Channel, thread: t.Thread, taskID: t.ID, request: t.Description, hops: t.Hops})
		return nil
	}
	if t.Takeover != nil && t.Takeover.Revision == t.Revision {
		if t.Takeover.Agent == agent {
			return nil
		}
		return fmt.Errorf("已有待处理接管申请")
	}
	t.Takeover = &AgentTakeover{Agent: agent, Reason: clip(reason, 1000), Revision: t.Revision, Requested: now()}
	h.touchTask(ti)
	m := h.addMessageLocked(AgentMessage{Channel: t.Channel, Thread: t.Thread, Author: agent, Kind: "handoff", TaskID: t.ID, Mentions: []string{t.Assignee}, Content: fmt.Sprintf("%s 申请接管任务 #%d：%s。等待当前负责人同意。", h.agentLabelLocked(agent), t.Number, reason)})
	h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: agent, Action: "request_takeover", Reason: reason})
	// A separate coordination turn can process this after the current execution.
	// It must explicitly accept with a task number; a plain @mention transfers nothing.
	if t.Assignee != "user" {
		h.enqueueLocked(agentJob{agent: t.Assignee, channel: t.Channel, thread: t.Thread, trigger: m.ID, request: fmt.Sprintf("%s 申请接管任务 #%d，理由：%s。请判断，若同意输出 ACCEPT_TAKEOVER: #%d；不同意输出 REJECT_TAKEOVER: #%d 原因。", h.agentLabelLocked(agent), t.Number, reason, t.Number, t.Number)})
	}
	return nil
}

func (h *AgentHub) decideTakeoverLocked(ti int, actor string, accept bool, reason string) error {
	t := &h.ws.Tasks[ti]
	if h.turnPausedLocked(t.Thread, t.ID, "") {
		return fmt.Errorf("任务已暂停，请先继续任务")
	}
	if t.Takeover == nil || t.Takeover.Revision != t.Revision {
		return fmt.Errorf("接管申请已失效")
	}
	if actor != "user" && actor != t.Assignee {
		return fmt.Errorf("只有当前负责人可以决定交接")
	}
	if t.Status == "closed" || t.Status == "done" || t.LockAssignee {
		return fmt.Errorf("任务已结束或负责人已锁定")
	}
	if !accept {
		t.Takeover = nil
		h.addMessageLocked(AgentMessage{Channel: t.Channel, Thread: t.Thread, Author: actor, Kind: "handoff", TaskID: t.ID, Content: "未接受接管申请：" + reason})
		h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: actor, Action: "reject_takeover", Reason: reason})
		h.touchTask(ti)
		return nil
	}
	to := t.Takeover.Agent
	if !h.canReceiveLocked(to, t.Channel) || t.Hops >= agentMaxHops {
		return fmt.Errorf("接管目标不可用或超过交接次数上限")
	}
	prev := t.Assignee
	req := t.Takeover.Reason
	h.invalidateTaskLocked(t)
	t.Assignee, t.Status, t.Takeover = to, "todo", nil
	t.Hops++
	t.Handoffs = append(t.Handoffs, prev+"→"+to)
	h.touchTask(ti)
	h.addMessageLocked(AgentMessage{Channel: t.Channel, Thread: t.Thread, Author: actor, Kind: "handoff", TaskID: t.ID, Mentions: []string{to}, Content: "已同意交接给 " + h.agentLabelLocked(to) + "：" + req})
	h.traceLocked(AgentTrace{TaskID: t.ID, Channel: t.Channel, Actor: actor, Action: "accept_takeover", Output: h.agentLabelLocked(to), Reason: req})
	h.enqueueLocked(agentJob{agent: to, channel: t.Channel, thread: t.Thread, taskID: t.ID, hops: t.Hops, request: "你已接管任务。\n原始任务：" + t.Description + "\n接管原因：" + req + "\n已有进展：" + t.Result})
	return nil
}

func (h *AgentHub) applyTakeoverDirectiveLocked(j agentJob, line, action string) {
	parts := strings.SplitN(strings.TrimSpace(line), " ", 2)
	ti := h.taskByNumberLocked(parts[0])
	if ti < 0 || h.ws.Tasks[ti].Channel != j.channel {
		return
	}
	reason := "职责匹配"
	if len(parts) > 1 {
		reason = parts[1]
	}
	var err error
	if action == "request" {
		err = h.requestTakeoverLocked(ti, j.agent, reason)
	} else {
		err = h.decideTakeoverLocked(ti, j.agent, action == "accept", reason)
	}
	if err != nil {
		h.traceLocked(AgentTrace{TaskID: h.ws.Tasks[ti].ID, Actor: j.agent, Action: "takeover_rejected", Reason: err.Error()})
	}
}

func sortedNotePaths(notes map[string]string) []string {
	paths := make([]string, 0, len(notes))
	for p := range notes {
		paths = append(paths, p)
	}
	slices.Sort(paths)
	if len(paths) > 16 {
		paths = paths[:16]
	}
	return paths
}

type AgentRoutingRule struct {
	Agent    string   `json:"agent"`
	Channel  string   `json:"channel,omitempty"`
	Keywords []string `json:"keywords"`
}

type AgentRouting struct {
	DefaultAgent    string             `json:"defaultAgent"`
	ChannelDefaults map[string]string  `json:"channelDefaults,omitempty"`
	Rules           []AgentRoutingRule `json:"rules,omitempty"`
}

// Only channel members may execute in its context, including on handoff.
func (h *AgentHub) canReceiveLocked(aid, channel string) bool {
	if h.botMode && h.ws.Bots.Disabled {
		return false
	}
	ai, ci := h.agentIdx(aid), h.channelIdx(channel)
	if ai < 0 || ci < 0 {
		return false
	}
	ag, ch := h.ws.Agents[ai], h.ws.Channels[ci]
	return ag.Enabled && !ag.Archived && !ch.Archived && !ch.Left &&
		((ch.IsDM && ch.DMAgent == ag.ID) || (!ch.IsDM && slices.Contains(ch.Members, ag.ID)))
}

func (h *AgentHub) canAccessLocked(aid, channel string) bool {
	ai, ci := h.agentIdx(aid), h.channelIdx(channel)
	if ai < 0 || ci < 0 {
		return false
	}
	ag, ch := h.ws.Agents[ai], h.ws.Channels[ci]
	return !ag.Archived && ((ch.IsDM && ch.DMAgent == ag.ID) || (!ch.IsDM && slices.Contains(ch.Members, ag.ID)))
}

func (h *AgentHub) canRouteLocked(aid, channel string) bool {
	if !h.canReceiveLocked(aid, channel) {
		return false
	}
	switch h.ws.Agents[h.agentIdx(aid)].Runtime {
	case "deepseek", "claude", "codex", "doubao", "hermes":
		return true
	}
	return false
}

func (h *AgentHub) closeChildrenLocked(parent string) {
	parents := []string{parent}
	seen := map[string]bool{parent: true}
	for len(parents) > 0 {
		pid := parents[0]
		parents = parents[1:]
		for i := range h.ws.Tasks {
			t := &h.ws.Tasks[i]
			if t.ParentTaskID != pid || seen[t.ID] {
				continue
			}
			seen[t.ID] = true
			parents = append(parents, t.ID)
			if t.Status != "done" && t.Status != "closed" {
				h.invalidateTaskLocked(t)
				t.Status, t.PausedBy = "closed", ""
				t.Result = "父任务已关闭，取消未完成工作"
				h.touchTask(i)
			}
		}
	}
}

func (h *AgentHub) hasPendingChildrenLocked(parent string) bool {
	for _, t := range h.ws.Tasks {
		if t.ParentTaskID == parent && t.Status != "done" && t.Status != "closed" {
			return true
		}
	}
	return false
}

// Child completion and human approval use the same parent wake-up path.
func (h *AgentHub) resumeParentLocked(childID string) {
	ci := h.taskIdx(childID)
	if ci < 0 || h.ws.Tasks[ci].ParentTaskID == "" {
		return
	}
	pi := h.taskIdx(h.ws.Tasks[ci].ParentTaskID)
	if pi < 0 {
		return
	}
	p := &h.ws.Tasks[pi]
	if p.Status != "waiting" || h.hasPendingChildrenLocked(p.ID) {
		return
	}
	var results strings.Builder
	for _, child := range h.ws.Tasks {
		if child.ParentTaskID == p.ID {
			fmt.Fprintf(&results, "\n子任务 #%d %s（%s）：\n%s\n", child.Number, child.Title, child.Status, child.Result)
		}
	}
	p.Status = "todo"
	p.Revision++
	h.touchTask(pi)
	h.traceLocked(AgentTrace{TaskID: p.ID, Channel: p.Channel, Actor: "router", Action: "resume_parent", Reason: "子任务均已结束，唤醒负责人汇总"})
	if !h.enqueueLocked(agentJob{agent: p.Assignee, channel: p.Channel, thread: p.Thread, taskID: p.ID, hops: p.Hops, request: "子任务已结束。检查是否满足原始任务要求，处理取消/失败的部分，整合结果后提交。不要重复创建已完成的子任务。\n原始任务：" + p.Description + results.String()}) {
		p.Status = "blocked"
	}
}

func (h *AgentHub) createChildLocked(j agentJob, spec subtaskSpec, kind string) bool {
	owner, requested, reason := "", "", "Agent 指定队友"
	if spec.agent != "" {
		if ai := h.agentIdx(spec.agent); ai >= 0 {
			owner = h.ws.Agents[ai].ID
			requested = owner
		}
	} else {
		owner, reason = h.routeRuleLocked(j.channel, spec.title, j.agent)
		if owner == "" {
			owner, reason = h.bestChannelSpecialistLocked(j.channel, spec.title, j.agent, j.thread)
		}
		if owner == "" {
			h.traceLocked(AgentTrace{TaskID: j.taskID, Channel: j.channel, Actor: j.agent, Action: "dispatch_rejected", Reason: "未找到职责或频道历史匹配的队友，请指定子任务负责人"})
			return false
		}
	}
	if !h.canRouteLocked(owner, j.channel) || j.hops >= agentMaxHops {
		h.traceLocked(AgentTrace{TaskID: j.taskID, Actor: j.agent, Action: "dispatch_rejected", Reason: "子任务目标不可用、无频道权限或超过协作深度"})
		return false
	}
	// A repeated model directive must not create duplicate work on resumption.
	for _, child := range h.ws.Tasks {
		if child.ParentTaskID == j.taskID && child.Title == clip(spec.title, 60) && child.Source == kind {
			return child.Status != "blocked"
		}
	}
	m := h.addMessageLocked(AgentMessage{Channel: j.channel, Author: j.agent, Content: spec.title, Mentions: []string{owner}})
	child := AgentTask{ID: id(), Number: h.nextTaskNumLocked(), Channel: j.channel, Thread: m.ID, ParentTaskID: j.taskID, Title: clip(spec.title, 60), Description: spec.title, Status: "todo", Assignee: owner, RequestedAgent: requested, CreatedBy: j.agent, Source: kind, Hops: j.hops + 1, Handoffs: []string{}, Created: now(), Updated: now()}
	h.ws.Tasks = append(h.ws.Tasks, child)
	h.message(m.ID).TaskID = child.ID
	h.traceLocked(AgentTrace{TaskID: child.ID, Channel: j.channel, Actor: j.agent, Action: kind, Output: h.agentLabelLocked(owner), Reason: reason})
	req := clip(spec.title, 1000)
	if pi := h.taskIdx(j.taskID); pi >= 0 {
		parent := h.ws.Tasks[pi]
		req += "\n\n父任务背景：" + clip(parent.Description, 1300)
		if parent.Result != "" {
			req += "\n父任务阶段结果：" + clip(parent.Result, 1500)
		}
	}
	if !h.enqueueLocked(agentJob{agent: owner, channel: j.channel, thread: m.ID, taskID: child.ID, request: req, hops: child.Hops}) {
		h.ws.Tasks[h.taskIdx(child.ID)].Status = "blocked"
		return false
	}
	return true
}

func (h *AgentHub) agentLabelLocked(aid string) string {
	if ai := h.agentIdx(aid); ai >= 0 {
		return "@" + h.ws.Agents[ai].Handle
	}
	return "未分配"
}

func (h *AgentHub) routeConfiguredAgentLocked(channel, text string) (string, string) {
	if aid, reason := h.routeRuleLocked(channel, text, ""); aid != "" {
		return aid, reason
	}
	if aid := h.ws.Routing.ChannelDefaults[channel]; h.canRouteLocked(aid, channel) {
		return aid, "频道默认负责人"
	}
	return "", ""
}

func (h *AgentHub) routeAgentLocked(channel, source, text string) (string, string) {
	if aid, reason := h.routeConfiguredAgentLocked(channel, text); aid != "" {
		return aid, reason
	}
	_, aid, reason := classifyInbox(source, text)
	classified := aid != "hermes" && h.canRouteLocked(aid, channel)
	if source != "manual" && classified {
		return aid, reason
	}
	if specialist, match := h.bestChannelSpecialistLocked(channel, text, "", ""); specialist != "" {
		return specialist, match
	}
	if classified {
		return aid, reason
	}
	if aid := h.ws.Routing.DefaultAgent; h.canRouteLocked(aid, channel) {
		return aid, "工作区默认协调者"
	}
	if h.canRouteLocked("hermes", channel) {
		return "hermes", "兼容默认协调者"
	}
	for _, ag := range h.ws.Agents {
		if h.canRouteLocked(ag.ID, channel) && ag.Runtime != "external" {
			return ag.ID, "可用频道成员兜底"
		}
	}
	return "", "没有可用的频道 Agent，任务保留待分配"
}

func (a *App) agentsUpdateRouting(w http.ResponseWriter, r *http.Request) {
	var in AgentRouting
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
	if in.DefaultAgent != "" {
		ai := h.agentIdx(in.DefaultAgent)
		if ai < 0 || !h.canRouteLocked(in.DefaultAgent, "general") {
			fail(w, 400, "默认 Agent 不存在或不可用")
			return
		}
		in.DefaultAgent = h.ws.Agents[ai].ID
	}
	for channel, aid := range in.ChannelDefaults {
		if !h.canRouteLocked(aid, channel) {
			fail(w, 400, "频道默认 Agent 不可用或未加入频道")
			return
		}
		in.ChannelDefaults[channel] = h.ws.Agents[h.agentIdx(aid)].ID
	}
	for i := range in.Rules {
		rule := &in.Rules[i]
		ai := h.agentIdx(rule.Agent)
		if ai < 0 || !h.ws.Agents[ai].Enabled || h.ws.Agents[ai].Archived || len(rule.Keywords) == 0 {
			fail(w, 400, "领域规则需要可用 Agent 与关键词")
			return
		}
		if rule.Channel != "" && !h.canRouteLocked(rule.Agent, rule.Channel) {
			fail(w, 400, "领域 Agent 未加入指定频道")
			return
		}
		rule.Agent = h.ws.Agents[ai].ID
		for j, k := range rule.Keywords {
			rule.Keywords[j] = strings.TrimSpace(k)
			if rule.Keywords[j] == "" {
				fail(w, 400, "关键词不能为空")
				return
			}
		}
	}
	h.ws.Routing = in
	h.traceLocked(AgentTrace{Actor: "user", Action: "routing_config", Reason: "更新默认协调者、频道负责人和领域归属规则"})
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 200, h.snapshotLocked(r))
}

// invalidateTaskLocked revokes both queued work and the running turn's right to
// commit. Cancellation is best effort; the revision check is authoritative.
func (h *AgentHub) invalidateTaskLocked(t *AgentTask) {
	if t.RunID != "" {
		h.cancelAgentLocked(t.Assignee, false)
	}
	t.Revision++
	t.RunID = ""
	t.Takeover = nil
}
