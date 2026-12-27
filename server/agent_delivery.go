package main

import (
	"fmt"
	"net/http"
	"slices"
)

// A notification is a grant to this exact message, not a channel role. Recheck
// on dispatch and completion in case the message or channel changed meanwhile.
func (h *AgentHub) allowOnceLocked(aid string, c AgentChannel) bool {
	i := h.agentIdx(aid)
	return i >= 0 && h.ws.Agents[i].ID == aid && h.ws.Agents[i].Enabled && !h.ws.Agents[i].Archived &&
		!c.Archived && !c.Left && !c.IsDM && (c.Visibility == "" || c.Visibility == "public") && !slices.Contains(c.Members, aid)
}
func (h *AgentHub) isOneTimeLocked(aid, mid string) bool {
	m := h.message(mid)
	return m != nil && m.Author == "user" && slices.Contains(m.NotifyOnce, aid)
}
func (h *AgentHub) receivesMessageLocked(aid string, m AgentMessage) bool {
	if m.Recalled != "" {
		return false
	}
	if h.canReceiveLocked(aid, m.Channel) {
		return true
	}
	ci := h.channelIdx(m.Channel)
	return ci >= 0 && m.Author == "user" && m.Kind == "message" && slices.Contains(m.NotifyOnce, aid) && slices.Contains(m.Mentions, aid) && h.allowOnceLocked(aid, h.ws.Channels[ci])
}
func (h *AgentHub) canStartLocked(aid, cid, mid string, replyOnly bool) bool {
	if h.canReceiveLocked(aid, cid) {
		return true
	}
	m := h.message(mid)
	return replyOnly && m != nil && m.Channel == cid && h.receivesMessageLocked(aid, *m)
}

// Observers receive a non-mutating turn and may choose silence. Never fan out
// replies again, even if another member is mentioned by a model.
func (h *AgentHub) wakeObserversLocked(m AgentMessage, targets []string) {
	ci := h.channelIdx(m.Channel)
	if ci < 0 || m.Thread != "" || m.Author != "user" || len(m.NotifyOnce) > 0 || m.TaskID != "" {
		return
	}
	c := h.ws.Channels[ci]
	if c.IsDM || c.WakeMode != "all" {
		return
	}
	for _, aid := range c.Members {
		if slices.Contains(targets, aid) || !h.canRouteLocked(aid, c.ID) {
			continue
		}
		instruction := fmt.Sprintf("【频道旁听】你未被指定主答。若只点名了其他人、与你职责无关或无独立补充，只输出 SILENT: true。否则只补充自己的部分，不分配任务。原消息：%s", m.requestText())
		h.enqueueLocked(agentJob{agent: aid, channel: c.ID, thread: m.ID, trigger: m.ID, request: instruction, replyOnly: true})
	}
}

type deliveryState struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Stage string `json:"stage"`
	Read  bool   `json:"read"`
	Once  bool   `json:"once"`
	Reply string `json:"reply,omitempty"`
}

func (h *AgentHub) deliveryLocked(m AgentMessage) []deliveryState {
	rows := map[string]*deliveryState{}
	order := []string{}
	get := func(id string) *deliveryState {
		if d := rows[id]; d != nil {
			return d
		}
		name := h.authorLabel(id)
		if ai := h.agentIdx(id); ai >= 0 {
			name = h.ws.Agents[ai].Name
		}
		d := &deliveryState{ID: id, Name: name, Stage: "delivered", Read: slices.Contains(m.Readers, id), Once: slices.Contains(m.NotifyOnce, id)}
		rows[id] = d
		order = append(order, id)
		return d
	}
	for _, e := range h.ws.AgentEvents {
		if e.MessageID == m.ID {
			get(e.Agent)
		}
	}
	for _, aid := range m.Readers {
		if aid != "user" {
			get(aid)
		}
	}
	for _, tr := range h.ws.Traces {
		if tr.TriggerID != m.ID || (tr.Action != "run" && tr.Action != "silent") {
			continue
		}
		d := get(tr.Actor)
		d.Reply = ""
		switch {
		case tr.Error != "":
			d.Stage = "error"
		case tr.Action == "silent":
			d.Stage = "silent"
		case tr.MessageID != "" && tr.MessageID != m.ID:
			d.Stage = "replied"
			d.Reply = tr.MessageID
		default:
			d.Stage = "acted"
		}
	}
	for _, job := range h.ws.PendingJobs {
		if job.Trigger != m.ID {
			continue
		}
		d := get(job.Agent)
		if job.Started {
			d.Stage = "working"
		} else if d.Stage != "working" {
			d.Stage = "queued"
		}
	}
	out := make([]deliveryState, 0, len(order))
	for _, aid := range order {
		out = append(out, *rows[aid])
	}
	return out
}
func (a *App) messageDelivery(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	m := h.message(r.PathValue("id"))
	if m == nil || m.Recalled != "" || m.Author != "user" {
		fail(w, 404, "消息已不可用")
		return
	}
	reply(w, 200, h.deliveryLocked(*m))
}
