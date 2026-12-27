package main

import (
	"cmp"
	"net/http"
	"slices"
)

// Each surface owns a latest message. A task and an ordinary thread can share
// a source without consuming one another's preview, unread badge or deep link.
type agentActivityRow struct {
	ArtifactID string `json:"artifactId,omitempty"`
	Kind       string `json:"kind"`
	Channel    string `json:"channel"`
	Thread     string `json:"thread,omitempty"`
	TaskID     string `json:"taskId,omitempty"`
	Title      string `json:"title"`
	Message    string `json:"message"`
	Author     string `json:"author"`
	Snippet    string `json:"snippet"`
	Created    string `json:"created"`
	Unread     bool   `json:"unread,omitempty"`
}

func (h *AgentHub) activityRowsLocked(history *agentHistoryIndex, filter string) []agentActivityRow {
	channels := make(map[string]AgentChannel)
	unseen := map[string]int{}
	for _, ch := range h.ws.Channels {
		if ch.Archived || ch.Left || ch.DMHidden {
			continue
		}
		channels[ch.ID] = ch
		if count := max(ch.Unread, ch.DMUnread); count > 0 {
			unseen[ch.ID] = count
		}
	}
	// Unread counters belong to the conversation. Project them onto the actual
	// incoming messages to avoid giving every task in a busy channel a badge.
	unread := map[string]bool{}
	if len(unseen) > 0 {
		for m := range h.messagesNewestFirst() {
			if m.Recalled != "" || m.ArtifactID != "" && m.Thread != "" || unseen[m.Channel] == 0 || m.Author == "user" || (m.Kind != "message" && m.Kind != "error" && m.Kind != "approval") {
				continue
			}
			unread[m.ID] = true
			unseen[m.Channel]--
			if unseen[m.Channel] == 0 {
				delete(unseen, m.Channel)
			}
			if len(unseen) == 0 {
				break
			}
		}
	}
	rows := make([]agentActivityRow, 0, len(channels)+len(h.ws.Tasks))
	add := func(row agentActivityRow, entries []AgentMessage) bool {
		ch, ok := channels[row.Channel]
		if !ok {
			return false
		}
		for i := len(entries) - 1; i >= 0; i-- {
			m := entries[i]
			if m.Recalled != "" || m.Channel != row.Channel || filter == "artifacts" || (m.Thread != "" && m.ArtifactID != "" && filter != "saved") {
				continue
			}
			// A task's creation notice is linked on its source. It isn't a separate conversation.
			if row.Kind == "thread" && m.Kind == "system" {
				continue
			}
			switch filter {
			case "mentions":
				if !h.mentionsOwner(m) {
					continue
				}
			case "saved":
				if !m.Saved {
					continue
				}
			case "pinned":
				if !ch.Pinned {
					continue
				}
			}
			if row.Message == "" {
				row.Message = m.ID
				row.Author = m.Author
				row.Snippet = clip(m.summary(), 180)
				if m.HandoffReason != "" {
					row.Snippet = clip(m.HandoffReason, 180)
				}
				row.Created = max(row.Created, m.Created)
			}
			if unread[m.ID] {
				row.Unread = true
			}
			if row.Unread || max(ch.Unread, ch.DMUnread) == 0 || m.Author == "user" {
				break
			}
		}
		if row.Message == "" {
			return false
		}
		if filter != "unread" || row.Unread {
			rows = append(rows, row)
		}
		return true
	}
	for _, ch := range channels {
		kind := "channel"
		if ch.IsDM {
			kind = "dm"
		}
		add(agentActivityRow{Kind: kind, Channel: ch.ID, Title: ch.Name}, history.roots[ch.ID])
	}
	linked := map[string]bool{}
	for _, t := range h.ws.Tasks {
		root, ok := history.byID[t.Thread]
		if !ok || root.Recalled != "" || root.Channel != t.Channel {
			continue
		}
		row := agentActivityRow{Kind: "task", Title: t.Title, TaskID: t.ID, Channel: t.Channel, Thread: t.Thread, Created: t.Updated}
		entries := history.discussions[t.ID]
		if !t.Separate {
			linked[t.Thread] = true
			entries = history.replies[t.Thread]
		}
		if !add(row, entries) {
			add(row, []AgentMessage{root})
		}
	}
	for id, entries := range history.replies {
		root, ok := history.byID[id]
		if !ok || linked[id] || root.Recalled != "" || root.Thread != "" {
			continue
		}
		if !root.Following && root.Author != "user" && !slices.Contains(root.Followers, "user") && !h.mentionsOwner(root) {
			continue
		}
		add(agentActivityRow{Kind: "thread", Channel: root.Channel, Thread: id, Title: clip(root.summary(), 120)}, entries)
	}
	if filter == "artifacts" || filter == "" || filter == "unread" {
		for i := range h.ws.Artifacts {
			art := &h.ws.Artifacts[i]
			if _, ok := channels[art.Channel]; !ok || !h.reviewVisible(art) || (!art.Noticed && !art.Unseen) || filter == "unread" && !art.Unseen {
				continue
			}
			row := agentActivityRow{Kind: "artifact", ArtifactID: art.ID, Channel: art.Channel, Title: art.Title,
				Created: firstNonEmpty(art.NoticedAt, art.Updated), Author: art.Author, Message: art.MessageID, Snippet: clip(art.Summary, 180), Unread: art.Unseen}
			if p := h.private.Reviews[art.ID]; p != nil {
				row.Author = firstNonEmpty(p.Editor, row.Author)
			}
			for j := len(art.Comments) - 1; j >= 0; j-- {
				c := art.Comments[j]
				if c.Created == row.Created {
					row.Author = c.Author
					row.Snippet = clip(c.Content, 180)
					break
				}
			}
			rows = append(rows, row)
		}
	}
	slices.SortFunc(rows, func(a, b agentActivityRow) int {
		return cmp.Or(cmp.Compare(b.Created, a.Created), cmp.Compare(a.Kind, b.Kind), cmp.Compare(a.Message, b.Message), cmp.Compare(a.TaskID, b.TaskID))
	})
	return rows
}

// Completion is tied to the item the user actually saw. A later reply
// resurfaces it even if another tab commits the old completion afterwards.
func (a *App) activityAction(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Action  string            `json:"action"`
		Through map[string]string `json:"through"`
		ID      string            `json:"id"`
		Message string            `json:"message"`
		Created string            `json:"created"`
	}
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
	switch in.Action {
	case "read_all":
		for i := range h.ws.Artifacts {
			art := &h.ws.Artifacts[i]
			if art.Unseen && h.reviewVisible(art) && (in.Through == nil || in.Through["artifact:"+art.ID] == firstNonEmpty(art.NoticedAt, art.Updated)) {
				art.ReadVersion = art.Version
				art.Unseen = false
			}
		}
		for i := range h.ws.Channels {
			ch := &h.ws.Channels[i]
			if ch.Left || ch.Archived || ch.DMHidden {
				continue
			}
			current := ch.LatestID
			if ch.IsDM {
				current = ch.DMLatest
			}
			if in.Through != nil {
				if last, ok := in.Through[ch.ID]; !ok || last != current {
					continue
				}
			}
			ch.Unread, ch.DMUnread, ch.AlertUnread = 0, 0, 0
		}
	case "done", "restore":
		msg := h.message(in.Message)
		if msg == nil || msg.Recalled != "" || in.ID == "" {
			fail(w, 400, "动态已发生变化，请刷新重试")
			return
		}
		stamp := msg.Created
		valid := in.ID == msg.Channel || msg.Thread != "" && in.ID == "thread:"+msg.Thread && !msg.Discussion
		if !valid {
			for _, t := range h.ws.Tasks {
				if in.ID == "task:"+t.ID && t.Channel == msg.Channel && (t.Thread == msg.ID || t.Thread == msg.Thread && (t.ID == msg.TaskID || !t.Separate)) {
					stamp = max(stamp, t.Updated)
					valid = true
					break
				}
			}
		}
		if !valid {
			for _, art := range h.ws.Artifacts {
				if in.ID == "artifact:"+art.ID && art.MessageID == msg.ID {
					stamp = firstNonEmpty(art.NoticedAt, art.Updated)
					valid = true
					break
				}
			}
		}
		if !valid || in.Created != "" && stamp != in.Created {
			fail(w, 409, "动态已发生变化，请刷新重试")
			return
		}
		if h.ws.ActivityDone == nil {
			h.ws.ActivityDone = map[string]string{}
		}
		if in.Action == "restore" {
			delete(h.ws.ActivityDone, in.ID)
		} else {
			h.ws.ActivityDone[in.ID] = msg.ID + "/" + stamp
		}
	default:
		fail(w, 400, "不支持的动态操作")
		return
	}
	if h.persistRequestLocked(w) {
		reply(w, 200, h.snapshotLocked(r))
	}
}
