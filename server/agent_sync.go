package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
)

type agentSyncSection struct {
	Key  string          `json:"key"`
	Data json.RawMessage `json:"data"`
}

// Resolve each run's location at read time so archived replies and handoffs
// can be opened directly without duplicating chat content in the trace log.
type agentTraceView struct {
	AgentTrace
	Thread     string `json:"thread,omitempty"`
	Discussion bool   `json:"discussion,omitempty"`
}

func (trace AgentTrace) involvesAgent(id, handle string) bool {
	if id == "" {
		return false
	}
	if trace.Actor == id {
		return true
	}
	if trace.Action != "assign" && trace.Action != "handoff" {
		return false
	}
	target := strings.TrimPrefix(trace.Output, "@")
	return target == id || (handle != "" && strings.EqualFold(target, handle))
}

type agentReplyPreview struct {
	Count    int            `json:"count"`
	Messages []AgentMessage `json:"messages"`
}

func (h *AgentHub) agentBusyLocked() bool {
	return slices.ContainsFunc(h.ws.Agents, func(a Agent) bool { return a.Status == "working" || a.Queue > 0 })
}

// Only changes in presence invalidate the directory. A device can go offline
// without a workspace write and a heartbeat does not imply that Codex is ready.
func (h *AgentHub) directoryAgentsLocked() ([]Agent, string) {
	agents := h.ws.Agents
	var status strings.Builder
	for i, ag := range h.ws.Agents {
		if ag.WorkerID == "" {
			continue
		}
		if status.Len() == 0 {
			agents = slices.Clone(agents)
		}
		info := h.deviceInfo(ag.WorkerID)
		state := info.State
		if state == "online" && !info.Codex {
			state = "unavailable"
		}
		agents[i].WorkerState = state
		status.WriteByte('/')
		status.WriteString(state)
	}
	return agents, status.String()
}
func (h *AgentHub) visibleReviewsLocked() []AgentArtifact {
	out := make([]AgentArtifact, 0, len(h.ws.Artifacts))
	for i := range h.ws.Artifacts {
		if h.reviewVisible(&h.ws.Artifacts[i]) {
			out = append(out, h.ws.Artifacts[i])
		}
	}
	return out
}

func (h *AgentHub) snapshotLocked(r *http.Request) map[string]any {
	if r.Header.Get("X-Agent-View") == "compact" && r.Method != http.MethodGet {
		return map[string]any{"saved": true}
	}
	ws := h.ws
	ws.Artifacts = h.visibleReviewsLocked()
	ws.Agents, _ = h.directoryAgentsLocked()
	return map[string]any{
		"workspace": ws, "computer": h.computerInfoLocked(), "busy": h.agentBusyLocked(),
		"now": now(), "savePending": h.savePending,
	}
}

func (a *App) agentsSync(w http.ResponseWriter, r *http.Request) {
	params := r.URL.Query()
	var known map[string]string
	if len(r.Header.Get("X-Agent-Sections")) <= 4096 {
		_ = json.Unmarshal([]byte(r.Header.Get("X-Agent-Sections")), &known)
	}
	h := a.agents
	h.mu.Lock()
	etag, sections, changed := h.syncAgentViewLocked(params, known, r.Header.Get("If-None-Match"))
	h.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("ETag", etag)
	if !changed {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	reply(w, 200, sections)
}

func (h *AgentHub) syncAgentViewLocked(params url.Values, known map[string]string, etag string) (string, map[string]agentSyncSection, bool) {
	directory := params.Get("directory") == "1"
	current := time.Now()
	// Runtime detection and local resource probes are shared by all browser tabs.
	if !directory && (h.computerChecked.IsZero() || current.Sub(h.computerChecked) >= 30*time.Second ||
		h.computerMetadata != [2]string{h.ws.ComputerName, h.ws.ComputerDescription}) {
		h.computerView = h.computerInfoLocked()
		h.computerMetadata = [2]string{h.ws.ComputerName, h.ws.ComputerDescription}
		h.computerChecked = current
	}

	directoryAgents, deviceStates := h.directoryAgentsLocked()
	key := fmt.Sprintf(`"%s-%d-%d-%s"`, h.viewEpoch, h.viewRevision, h.computerChecked.Unix(), agentViewHash([]byte(params.Encode()+deviceStates)))
	if key == etag {
		return key, nil, false
	}

	sections := map[string]agentSyncSection{}
	add := func(name string, value any) {
		data, err := json.Marshal(value)
		if err != nil {
			panic(err) // Agent view values are composed of JSON types.
		}
		hash := agentViewHash(data)
		if hash != known[name] {
			sections[name] = agentSyncSection{Key: hash, Data: data}
		}
	}
	add("agents", directoryAgents)
	if directory {
		return key, sections, true
	}
	ws := h.ws
	// Keep rapidly changing queue state and larger collections independent.
	ws.AgentEvents, ws.PendingJobs = nil, nil
	ws.Agents, ws.Tasks, ws.Artifacts, ws.Reminders = nil, nil, nil, nil
	ws.Messages, ws.Traces, ws.Inbox = nil, nil, nil
	add("workspace", ws)
	add("queue", h.ws.PendingJobs)
	add("tasks", h.ws.Tasks)
	add("artifacts", h.visibleReviewsLocked())
	add("reminders", h.ws.Reminders)
	add("computer", h.computerView)
	add("status", map[string]bool{"busy": h.agentBusyLocked(), "savePending": h.savePending})
	history := h.historyLocked()
	var jobs []AgentMessage
	seen := map[string]bool{}
	for _, job := range h.ws.PendingJobs {
		for _, mid := range []string{job.Thread, job.Trigger} {
			if m, ok := history.byID[mid]; ok && !seen[mid] {
				jobs = append(jobs, m)
				seen[mid] = true
			}
		}
	}
	add("jobs", jobs)
	newInbox := 0
	for _, item := range h.ws.Inbox {
		if item.Status == "new" {
			newInbox++
		}
	}
	add("counts", map[string]any{"discussion": history.discussionCounts, "inbox": newInbox, "saved": history.saved, "channel": history.counts, "latest": history.latest})

	channel, thread, discussion := params.Get("channel"), params.Get("thread"), params.Get("discussion")
	// Store just the ID. Resolve a one-level excerpt from the current history
	// so recalling or deleting the source also removes every quote preview.
	quotes := map[string]AgentMessage{}
	includeQuote := func(id string) {
		if id == "" {
			return
		}
		if m, ok := history.byID[id]; ok && m.Channel == channel && m.Recalled == "" {
			quotes[id] = AgentMessage{
				ID: m.ID, Thread: m.Thread, Channel: m.Channel, Author: m.Author,
				Created: m.Created, Kind: m.Kind, Content: clip(m.summary(), 160),
			}
		}
	}
	if channel != "" {
		includeQuote(params.Get("discussionQuote"))
		includeQuote(params.Get("draftQuote"))
		includeQuote(params.Get("threadQuote"))
		page := agentHistoryPage(history.roots[channel], params.Get("before"), params.Get("focus"))
		add("channel", page)
		previews := make(map[string]agentReplyPreview, len(page.Messages))
		for _, m := range page.Messages {
			includeQuote(m.QuoteID)
			replies := history.replies[m.ID]
			if len(replies) > 0 {
				visible := replies[max(0, len(replies)-agentReplyPreviewSize):]
				previews[m.ID] = agentReplyPreview{Count: len(replies), Messages: visible}
				for _, reply := range visible {
					includeQuote(reply.QuoteID)
				}
			}
		}
		add("previews", previews)
		if params.Get("files") == "1" || params.Get("pins") == "1" {
			var files, pins []AgentMessage
			for m := range h.messagesNewestFirst() {
				if m.Channel != channel || m.Recalled != "" {
					continue
				}
				if params.Get("pins") == "1" && m.Pinned {
					pin := m
					pin.Content = clip(m.summary(), 160)
					pin.Attachments, pin.Mentions, pin.Reactions = nil, nil, nil
					pins = append(pins, pin)
				}
				if params.Get("files") == "1" && len(m.Attachments) > 0 {
					m.Content, m.Mentions, m.Reactions = "", nil, nil
					files = append(files, m)
				}
			}
			if params.Get("files") == "1" {
				add("files", files)
			}
			if params.Get("pins") == "1" {
				add("pins", pins)
			}
		}
	}
	if thread != "" {
		root, ok := history.byID[thread]
		threadPage := map[string]any{}
		if ok && root.Channel == channel && root.Thread == "" {
			threadPage["root"] = root
			msgs := history.replies[thread]
			if key := params.Get("taskView"); key != "" {
				if key == "1" {
					key = root.TaskID
				}
				if ti := h.taskIdx(key); ti >= 0 && h.ws.Tasks[ti].Separate && h.ws.Tasks[ti].Thread == thread {
					msgs = history.discussions[key]
				}
			}
			threadPage["count"] = len(msgs)
			page := agentHistoryPage(msgs, params.Get("threadBefore"), params.Get("threadFocus"))
			threadPage["page"] = page
			includeQuote(root.QuoteID)
			for _, reply := range page.Messages {
				includeQuote(reply.QuoteID)
			}
		}
		add("thread", threadPage)
	}
	if discussion != "" {
		data := map[string]any{}
		if ti := h.taskIdx(discussion); ti >= 0 && h.ws.Tasks[ti].Channel == channel {
			t := h.ws.Tasks[ti]
			if root, ok := history.byID[t.Thread]; ok && root.Channel == channel {
				msgs := history.discussions[t.ID]
				if !t.Separate {
					msgs = history.replies[t.Thread]
				}
				data["root"], data["count"] = root, len(msgs)
				page := agentHistoryPage(msgs, params.Get("discussionBefore"), params.Get("discussionFocus"))
				data["page"] = page
				includeQuote(root.QuoteID)
				for _, m := range page.Messages {
					includeQuote(m.QuoteID)
				}
			}
		}
		add("discussion", data)
	}
	if channel != "" {
		add("quotes", quotes)
	}
	if mode := params.Get("mode"); mode != "" {
		addAgentViewMode(h, history, mode, params.Get("filter"), add)
	}
	// Fetch only the traces visible in the selected channel, thread or profile.
	if params.Get("traces") != "" || thread != "" || discussion != "" || params.Get("agent") != "" {
		agent := params.Get("agent")
		handle := ""
		if i := h.agentIdx(agent); agent != "" && i >= 0 {
			agent, handle = h.ws.Agents[i].ID, h.ws.Agents[i].Handle
		}
		tid := ""
		if root, ok := history.byID[thread]; ok && root.Channel == channel {
			tid = root.TaskID
			if ti := h.taskIdx(params.Get("taskView")); ti >= 0 && h.ws.Tasks[ti].Thread == thread {
				tid = h.ws.Tasks[ti].ID
			}
			if i := h.taskForThread(thread); tid == "" && i >= 0 {
				tid = h.ws.Tasks[i].ID
			}
		}
		if i := h.taskIdx(discussion); i < 0 || h.ws.Tasks[i].Channel != channel {
			discussion = ""
		}
		var traces []agentTraceView
		for _, trace := range h.ws.Traces {
			if (params.Get("traces") != "" && trace.Channel == channel) ||
				(tid != "" && trace.TaskID == tid) ||
				(discussion != "" && trace.TaskID == discussion) ||
				trace.involvesAgent(agent, handle) {
				item := agentTraceView{AgentTrace: trace}
				if m, ok := history.byID[trace.MessageID]; ok && m.Channel == trace.Channel && m.Recalled == "" {
					item.Thread = m.Thread
					item.Discussion = m.Discussion
				}
				traces = append(traces, item)
			}
		}
		add("traces", traces)
	}
	return key, sections, true
}

func addAgentViewMode(h *AgentHub, history *agentHistoryIndex, mode, filter string, add func(string, any)) {
	switch mode {
	case "inbox":
		add("inbox", h.ws.Inbox)
	case "saved":
		var saved []AgentMessage
		for m := range h.messagesNewestFirst() {
			if m.Saved {
				saved = append(saved, m)
			}
		}
		slices.Reverse(saved)
		add("messages", saved)
	case "activity":
		add("activity", h.activityRowsLocked(history, filter))
	case "approvals":
		var messages []AgentMessage
		for _, task := range h.ws.Tasks {
			if task.Approval == nil || task.Approval.State != "pending" {
				continue
			}
			replies := history.replies[task.Thread]
			if task.Separate {
				replies = history.discussions[task.ID]
			}
			for i := len(replies) - 1; i >= 0; i-- {
				m := replies[i]
				if m.Author == task.Assignee && m.Kind == "message" {
					messages = append(messages, m)
					break
				}
			}
		}
		add("messages", messages)
	}
}

func agentViewHash(data []byte) string {
	hash := sha256.Sum256(data)
	return hex.EncodeToString(hash[:12])
}
