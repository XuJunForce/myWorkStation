package main

import (
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	agentPageSize         = 50
	agentReplyPreviewSize = 3
	agentSearchLimit      = 100
)

type agentHistoryIndex struct {
	revision         uint64
	roots            map[string][]AgentMessage
	discussionCounts map[string]int
	discussions      map[string][]AgentMessage
	replies          map[string][]AgentMessage
	byID             map[string]AgentMessage
	counts           map[string]int
	latest           map[string]string
	saved            int
}

func (h *AgentHub) historyLocked() *agentHistoryIndex {
	if h.history != nil && h.history.revision == h.historyRevision {
		return h.history
	}
	index := &agentHistoryIndex{
		revision: h.historyRevision, roots: map[string][]AgentMessage{}, replies: map[string][]AgentMessage{},
		discussions: map[string][]AgentMessage{}, discussionCounts: map[string]int{},
		byID: make(map[string]AgentMessage, len(h.archive)+len(h.ws.Messages)), counts: map[string]int{}, latest: map[string]string{},
	}
	// Resolve return trips over the entire discussion, before pagination.
	// Derived labels never modify the persisted events or original messages.
	lastTransfer := map[string]int{}
	for _, messages := range [][]AgentMessage{h.archive, h.ws.Messages} {
		for _, m := range messages {
			if m.Thread != "" && m.Discussion && m.Kind == "handoff" && m.TaskID != "" && m.Recalled == "" {
				entries := index.discussions[m.TaskID]
				if pos, ok := lastTransfer[m.TaskID]; ok {
					prev := &entries[pos]
					if m.Channel == prev.Channel && m.Thread == prev.Thread &&
						len(prev.Mentions) == 1 && prev.Mentions[0] == m.Author &&
						len(m.Mentions) == 1 && m.Mentions[0] == prev.Author {
						prev.HandedBack, m.ReturnToSender = true, true
						index.byID[prev.ID] = *prev
					}
				}
				lastTransfer[m.TaskID] = len(entries)
			}
			index.byID[m.ID] = m
			index.counts[m.Channel]++
			index.latest[m.Channel] = m.Created
			if m.Saved {
				index.saved++
			}
			if m.Thread == "" {
				index.roots[m.Channel] = append(index.roots[m.Channel], m)
			} else if m.Discussion {
				index.discussions[m.TaskID] = append(index.discussions[m.TaskID], m)
				if m.Kind == "message" && m.Recalled == "" {
					index.discussionCounts[m.TaskID]++
				}
			} else {
				index.replies[m.Thread] = append(index.replies[m.Thread], m)
			}
		}
	}
	h.history = index
	return index
}

type agentMessagePage struct {
	Messages []AgentMessage `json:"messages"`
	Before   string         `json:"before,omitempty"`
}

func agentHistoryPage(messages []AgentMessage, before, focus string) agentMessagePage {
	end := len(messages)
	if before != "" || focus != "" {
		for i, m := range messages {
			if before != "" && m.ID == before {
				end = i
				break
			}
			if before == "" && m.ID == focus {
				end = i + 1
				break
			}
		}
	}
	start := max(0, end-agentPageSize)
	page := agentMessagePage{Messages: messages[start:end]}
	if start > 0 {
		page.Before = messages[start].ID
	}
	return page
}

type agentSearchMatch struct {
	AgentMessage
	Archived   bool `json:"archived,omitempty"`
	HasReplies bool `json:"hasReplies,omitempty"`
}

func (a *App) agentsSearch(w http.ResponseWriter, r *http.Request) {
	params := r.URL.Query()
	q := strings.ToLower(strings.TrimSpace(params.Get("q")))
	channel, author := params.Get("channel"), params.Get("author")
	thread, discussion := params.Get("thread"), params.Get("discussion")
	var cutoff time.Time
	switch params.Get("time") {
	case "today":
		cutoff = time.Now().Add(-24 * time.Hour)
	case "7d":
		cutoff = time.Now().Add(-7 * 24 * time.Hour)
	case "30d":
		cutoff = time.Now().Add(-30 * 24 * time.Hour)
	}

	h := a.agents
	h.mu.Lock()
	history := h.historyLocked()
	recent := make([]agentSearchMatch, 0, agentSearchLimit)
	offset, _ := strconv.Atoi(params.Get("offset"))
	offset = max(0, offset)
	total := 0
	// Prefix matches precede other matches, with stable newest-first order
	// inside each group. Only materialize a single page, even for deep offsets.
	relevant := params.Get("sort") == "relevant"
	passes := 1
	if relevant {
		passes = 2
	}
	for pass := range passes {
		for tier, messages := range [][]AgentMessage{h.ws.Messages, h.archive} {
			for i := len(messages) - 1; i >= 0; i-- {
				m := messages[i]
				if q == "" || m.Recalled != "" || (channel != "" && m.Channel != channel) || (author != "" && m.Author != author) {
					continue
				}
				if thread != "" && (m.Discussion || m.ID != thread && m.Thread != thread) {
					continue
				}
				if discussion != "" && (!m.Discussion || m.TaskID != discussion) {
					continue
				}
				content, lower := m.Content, strings.ToLower(m.Content)
				if !strings.Contains(lower, q) {
					found := false
					for _, file := range m.Attachments {
						if name := strings.ToLower(file.Name); strings.Contains(name, q) {
							content, lower, found = file.Name, name, true
							break
						}
					}
					if !found {
						continue
					}
				}
				if relevant && (pass == 0) != strings.HasPrefix(lower, q) {
					continue
				}
				if !cutoff.IsZero() {
					created, err := time.Parse(time.RFC3339Nano, m.Created)
					if err != nil || created.Before(cutoff) {
						continue
					}
				}
				total++
				if total <= offset || len(recent) == agentSearchLimit {
					continue
				}
				match := agentSearchMatch{AgentMessage: m, Archived: tier == 1, HasReplies: len(history.replies[m.ID]) > 0}
				match.Content = agentSearchExcerpt(content, lower, q)
				match.Reactions, match.Mentions, match.Attachments = nil, nil, nil
				recent = append(recent, match)
			}
		}
	}
	h.mu.Unlock()
	reply(w, 200, map[string]any{"messages": recent, "total": total})
}

func agentSearchExcerpt(content, folded, query string) string {
	// Work in runes so the excerpt preserves complete characters, including CJK.
	original := []rune(content)
	lower := []rune(folded)
	q := []rune(query)
	for i := range lower {
		if len(lower)-i < len(q) {
			break
		}
		if slices.Equal(lower[i:i+len(q)], q) {
			start := max(0, i-40)
			prefix := ""
			if start > 0 {
				prefix = "…"
			}
			return prefix + clip(string(original[start:]), max(240, i-start+len(q)))
		}
	}
	return clip(content, 240)
}
