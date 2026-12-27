package main

import (
	"fmt"
	"net/http"
	"strings"
)

type AgentEvent struct {
	ID        string `json:"id"`
	Agent     string `json:"agent"`
	Channel   string `json:"channel"`
	Thread    string `json:"thread"`
	MessageID string `json:"messageId"`
	Read      bool   `json:"read"`
	Created   string `json:"created"`
}

func (h *AgentHub) publishAgentEventsLocked(m AgentMessage) {
	if m.Kind != "message" || m.Author == "system" {
		return
	}
	thread := m.Thread
	if thread == "" {
		thread = m.ID
	}
	if h.turnPausedLocked(thread, m.TaskID, m.ID) {
		return
	}
	for _, ag := range h.ws.Agents {
		if ag.ID != m.Author && h.receivesMessageLocked(ag.ID, m) && h.subscribedLocked(ag.ID, m) {
			h.ws.AgentEvents = append(h.ws.AgentEvents, AgentEvent{ID: id(), Agent: ag.ID, Channel: m.Channel, Thread: thread, MessageID: m.ID, Created: now()})
		}
	}
	if len(h.ws.AgentEvents) > 5000 {
		h.ws.AgentEvents = h.ws.AgentEvents[len(h.ws.AgentEvents)-5000:]
	}
}

// Observation is selective: a matching responsibility may inspect misdirected
// work. A plain fallback coordinator does not wake on every specialist request.
func (h *AgentHub) observeTaskLocked(t AgentTask) {
	if t.LockAssignee {
		return
	}
	aid, reason := h.routeConfiguredAgentLocked(t.Channel, t.Description)
	if aid == "" {
		_, classified, match := classifyInbox("manual", t.Description)
		if classified != "hermes" && h.canRouteLocked(classified, t.Channel) {
			aid, reason = classified, match
		} else {
			// Observers only wake for a declared responsibility phrase. Historical
			// similarities remain advice to the Agent that actually owns the task.
			text := strings.ToLower(t.Description)
			for _, ag := range h.ws.Agents {
				if !h.canRouteLocked(ag.ID, t.Channel) {
					continue
				}
				phrases := strings.FieldsFunc(ag.Specialty, func(r rune) bool {
					return strings.ContainsRune("，、；：/与及和 ·,;:\n", r)
				})
				for _, phrase := range phrases {
					if len([]rune(phrase)) >= 2 && strings.Contains(text, strings.ToLower(phrase)) {
						aid, reason = ag.ID, "匹配 Agent 职责「"+phrase+"」"
						break
					}
				}
				if aid != "" {
					break
				}
			}
		}
	}
	if aid == "" || aid == t.Assignee {
		return
	}
	h.enqueueLocked(agentJob{agent: aid, channel: t.Channel, thread: t.Thread, trigger: t.Thread, hops: t.Hops,
		request: fmt.Sprintf("【职责观察】任务 #%d 当前交给 %s。路由提示：%s。原始要求：%s。仅判断是否应由你负责，不要开始执行。如果需要接手，输出 TAKEOVER: #%d 原因；如果对方能够处理，输出 SILENT: true。", t.Number, h.agentLabelLocked(t.Assignee), reason, t.Description, t.Number)})
}

func (a *App) agentsEventInbox(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	ai := h.agentIdx(r.PathValue("id"))
	if ai < 0 {
		fail(w, 404, "Agent 不存在")
		return
	}
	aid := h.ws.Agents[ai].ID
	events := []AgentEvent{}
	for _, e := range h.ws.AgentEvents {
		if e.Agent == aid && !e.Read {
			if m := h.message(e.MessageID); m != nil && m.Recalled == "" && h.receivesMessageLocked(aid, *m) && h.subscribedLocked(aid, *m) {
				events = append(events, e)
			}
		}
	}
	if r.Method == "GET" {
		reply(w, 200, map[string]any{"events": events})
		return
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	if len(events) > 0 {
		e := events[0]
		if !h.enqueueLocked(agentJob{agent: aid, channel: e.Channel, thread: e.Thread, trigger: e.MessageID, replyOnly: h.isOneTimeLocked(aid, e.MessageID), request: "检查收件箱里与本频道有关的消息。仅在与你职责有关或有人请求帮助时参与；无须回应输出 SILENT: true。需要接管时先 TAKEOVER，不要擅自执行他人的任务。"}) {
			fail(w, 409, "Agent 无法执行或队列已满")
			return
		}
	}
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 200, h.snapshotLocked(r))
}
