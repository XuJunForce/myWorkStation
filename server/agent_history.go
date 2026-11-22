package main

import (
	"net/http"
	"slices"
	"strings"
	"time"
)

const (
	agentPageSize         = 50
	agentReplyPreviewSize = 3
	agentSearchLimit      = 100
)

type agentHistoryIndex struct {
	revision uint64
	roots    map[string][]AgentMessage
	replies  map[string][]AgentMessage
	byID     map[string]AgentMessage
	counts   map[string]int
	latest   map[string]string
	saved    int
}

func (h *AgentHub) historyLocked() *agentHistoryIndex {
	if h.history != nil && h.history.revision == h.historyRevision {
		return h.history
	}
	index := &agentHistoryIndex{
		revision: h.historyRevision, roots: map[string][]AgentMessage{}, replies: map[string][]AgentMessage{},
		byID: make(map[string]AgentMessage, len(h.archive)+len(h.ws.Messages)), counts: map[string]int{}, latest: map[string]string{},
	}
	for _, messages := range [][]AgentMessage{h.archive, h.ws.Messages} {
		for _, m := range messages {
			index.byID[m.ID] = m
			index.counts[m.Channel]++
			index.latest[m.Channel] = m.Created
			if m.Saved {
				index.saved++
			}
			if m.Thread == "" {
				index.roots[m.Channel] = append(index.roots[m.Channel], m)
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
	var prefixMatches []agentSearchMatch
	total := 0
	relevant := params.Get("sort") == "relevant"
	for tier, messages := range [][]AgentMessage{h.ws.Messages, h.archive} {
		for i := len(messages) - 1; i >= 0; i-- {
			m := messages[i]
			if q == "" || (channel != "" && m.Channel != channel) || (author != "" && m.Author != author) {
				continue
			}
			lower := strings.ToLower(m.Content)
			if !strings.Contains(lower, q) {
				continue
			}
			if !cutoff.IsZero() {
				created, err := time.Parse(time.RFC3339Nano, m.Created)
				if err != nil || created.Before(cutoff) {
					continue
				}
			}
			total++
			results := &recent
			if relevant && strings.HasPrefix(lower, q) {
				results = &prefixMatches
			}
			if len(*results) == agentSearchLimit {
				continue
			}
			match := agentSearchMatch{AgentMessage: m, Archived: tier == 1, HasReplies: len(history.replies[m.ID]) > 0}
			// Opening a result loads the original message and its context.
			match.Content = agentSearchExcerpt(m.Content, lower, q)
			match.Reactions, match.Mentions = nil, nil
			*results = append(*results, match)
		}
	}
	h.mu.Unlock()
	matches := append(prefixMatches, recent[:min(len(recent), agentSearchLimit-len(prefixMatches))]...)
	if matches == nil {
		matches = []agentSearchMatch{}
	}
	reply(w, 200, map[string]any{"messages": matches, "total": total})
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
