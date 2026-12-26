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

type agentReplyPreview struct {
	Count    int            `json:"count"`
	Messages []AgentMessage `json:"messages"`
}

func (h *AgentHub) agentBusyLocked() bool {
	return slices.ContainsFunc(h.ws.Agents, func(a Agent) bool { return a.Status == "working" || a.Queue > 0 })
}

func (h *AgentHub) snapshotLocked(r *http.Request) map[string]any {
	if r.Header.Get("X-Agent-View") == "compact" && r.Method != http.MethodGet {
		return map[string]any{"saved": true}
	}
	return map[string]any{
		"workspace": h.ws, "computer": h.computerInfoLocked(), "busy": h.agentBusyLocked(),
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

	key := fmt.Sprintf(`"%s-%d-%d-%s"`, h.viewEpoch, h.viewRevision, h.computerChecked.Unix(), agentViewHash([]byte(params.Encode())))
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
	add("agents", h.ws.Agents)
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
	add("artifacts", h.ws.Artifacts)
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
	add("counts", map[string]any{"inbox": newInbox, "saved": history.saved, "channel": history.counts, "latest": history.latest})

	channel, thread := params.Get("channel"), params.Get("thread")
	if channel != "" {
		page := agentHistoryPage(history.roots[channel], params.Get("before"), params.Get("focus"))
		add("channel", page)
		previews := make(map[string]agentReplyPreview, len(page.Messages))
		for _, m := range page.Messages {
			replies := history.replies[m.ID]
			if len(replies) > 0 {
				previews[m.ID] = agentReplyPreview{Count: len(replies), Messages: replies[max(0, len(replies)-agentReplyPreviewSize):]}
			}
		}
		add("previews", previews)
	}
	if thread != "" {
		root, ok := history.byID[thread]
		threadPage := map[string]any{}
		if ok && root.Channel == channel && root.Thread == "" {
			threadPage["root"] = root
			threadPage["count"] = len(history.replies[thread])
			threadPage["page"] = agentHistoryPage(history.replies[thread], params.Get("threadBefore"), params.Get("threadFocus"))
		}
		add("thread", threadPage)
	}
	if mode := params.Get("mode"); mode != "" {
		addAgentViewMode(h, history, mode, params.Get("filter"), add)
	}
	// Fetch only the traces visible in the selected channel, thread or profile.
	if params.Get("traces") != "" || thread != "" || params.Get("agent") != "" {
		agent := params.Get("agent")
		handle := ""
		if i := h.agentIdx(agent); agent != "" && i >= 0 {
			handle = h.ws.Agents[i].Handle
		}
		tid := ""
		if root, ok := history.byID[thread]; ok && root.Channel == channel {
			tid = root.TaskID
			if i := h.taskForThread(thread); tid == "" && i >= 0 {
				tid = h.ws.Tasks[i].ID
			}
		}
		var traces []AgentTrace
		for _, trace := range h.ws.Traces {
			if (params.Get("traces") != "" && trace.Channel == channel) ||
				(tid != "" && trace.TaskID == tid) ||
				(agent != "" && (trace.Actor == agent || (handle != "" && strings.Contains(trace.Output, handle)))) {
				traces = append(traces, trace)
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
		var messages []AgentMessage
		seenChannels := map[string]bool{}
		for m := range h.messagesNewestFirst() {
			if m.Recalled != "" {
				continue
			}
			if filter == "mentions" && len(m.Mentions) == 0 && !strings.Contains(m.Content, "@") {
				continue
			}
			if filter == "pinned" && !m.Pinned {
				continue
			}
			if filter == "saved" && !m.Saved {
				continue
			}
			if filter == "artifacts" && m.ArtifactID == "" {
				continue
			}
			if filter == "unread" && m.TaskID == "" && m.Kind != "approval" && m.Kind != "handoff" && m.Author == "user" {
				continue
			}
			messages = append(messages, m)
			seenChannels[m.Channel] = true
			if len(messages) >= 80 && len(seenChannels) >= 12 {
				break
			}
			if len(messages) == 200 {
				break
			}
		}
		slices.Reverse(messages)
		add("messages", messages)
	case "approvals":
		var messages []AgentMessage
		for _, task := range h.ws.Tasks {
			if task.Approval == nil || task.Approval.State != "pending" {
				continue
			}
			replies := history.replies[task.Thread]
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
