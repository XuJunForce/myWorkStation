package main

import (
	"net/http"
	"slices"
	"strings"
)

type roomInfo struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Topic    string `json:"topic"`
	Private  bool   `json:"private"`
	Archived bool   `json:"archived"`
	Managed  bool   `json:"managed"`
	CanWake  bool   `json:"canWake"`
	Unread   int    `json:"unread"`
	Muted    bool   `json:"muted"`
}
type roomUser struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Handle  string `json:"handle"`
	Role    string `json:"role"`
	Manager bool   `json:"manager"`
}
type roomMessage struct {
	Review     string            `json:"review,omitempty"`
	ID         string            `json:"id"`
	Author     string            `json:"author"`
	Label      string            `json:"label"`
	Created    string            `json:"created"`
	Content    string            `json:"content"`
	Thread     string            `json:"thread,omitempty"`
	Discussion string            `json:"discussion,omitempty"`
	Recalled   bool              `json:"recalled,omitempty"`
	Files      []AgentAttachment `json:"files,omitempty"`
	Reactions  map[string]int    `json:"reactions,omitempty"`
	Mine       []string          `json:"mine,omitempty"`
}
type roomTask struct {
	ID       string `json:"id"`
	Number   int    `json:"number"`
	Title    string `json:"title"`
	Thread   string `json:"thread"`
	Assignee string `json:"assignee"`
	State    string `json:"state"`
	Editable bool   `json:"editable"`
}

func (h *AgentHub) participantName(id string) string {
	if p := h.human(id); p != nil {
		return p.Name
	}
	if ai := h.agentIdx(id); ai >= 0 {
		return h.ws.Agents[ai].Name
	}
	return h.authorLabel(id)
}
func visibleRoomMessage(m AgentMessage) bool {
	return m.AppCard == nil && m.Kind != "error" && m.Kind != "approval" && (m.ArtifactID == "" || m.Thread == "")
}
func (h *AgentHub) roomMessageFor(p *HumanMember, m AgentMessage) roomMessage {
	msg := roomMessage{ID: m.ID, Thread: m.Thread, Author: m.Author, Label: h.participantName(m.Author), Created: m.Created, Recalled: m.Recalled != ""}
	if m.Discussion {
		msg.Discussion = m.TaskID
	}
	if m.Recalled == "" {
		msg.Content = m.Content
		if m.ArtifactID != "" {
			if h.mayReadReview(p, h.review(m.ArtifactID)) {
				msg.Review = m.ArtifactID
			} else {
				msg.Content = "这份成果暂时不可用"
			}
		}
		msg.Files = m.Attachments
		msg.Reactions = map[string]int{}
		for reaction, ids := range m.Reactions {
			msg.Reactions[reaction] = len(ids)
			if slices.Contains(ids, p.ID) {
				msg.Mine = append(msg.Mine, reaction)
			}
		}
	}
	return msg
}
func (a *App) portalRooms(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	p := h.visitor(r)
	if p == nil {
		fail(w, 401, "请重新登录")
		return
	}
	query := r.URL.Query()
	selected := firstNonEmpty(query.Get("channel"), p.Scope)
	rooms := []roomInfo{}
	totals := map[string]int{}
	access := h.private.Access
	for m := range h.messagesNewestFirst() {
		if m.Author != p.ID && m.Created > access.LastRead[p.ID][m.Channel] && visibleRoomMessage(m) && m.Recalled == "" {
			totals[m.Channel]++
		}
	}
	for i := range h.ws.Channels {
		c := &h.ws.Channels[i]
		if !h.canVisit(p, c) {
			continue
		}
		rooms = append(rooms, roomInfo{c.ID, c.Name, c.Topic, c.Visibility == "private", c.Archived, h.managesRoom(p, c), c.AllowMentions, totals[c.ID], access.Muted[p.ID][c.ID]})
		if selected == "" && !c.Archived {
			selected = c.ID
		}
	}
	pref := h.ws.Preferences
	out := map[string]any{"workspace": firstNonEmpty(pref.Name, "myWorkStation"), "avatar": pref.Avatar, "welcome": pref.Welcome,
		"reviews": h.roomReviews(p, selected), "greeting": access.Greetings[p.ID], "self": roomUser{ID: p.ID, Name: p.Name, Handle: p.Handle, Role: p.Role}, "rooms": rooms, "selected": selected,
		"messages": []roomMessage{}, "tasks": []roomTask{}, "users": []roomUser{}, "allowContext": pref.AllowContext}
	if p.Scope == "" {
		out["linkedRooms"] = h.participantRooms(p)
		people := []roomUser{}
		for _, q := range h.ws.Humans {
			if !q.Removed && q.Scope == "" {
				people = append(people, roomUser{q.ID, q.Name, q.Handle, q.Role, false})
			}
		}
		out["directory"] = people
	}
	if selected == "" {
		reply(w, 200, out)
		return
	}
	c := h.room(selected)
	if !h.canVisit(p, c) {
		fail(w, 403, "无法访问这个频道")
		return
	}
	users := []roomUser{}
	if p.Role != "Guest" {
		for _, uid := range append([]string{"user"}, c.People...) {
			if q := h.human(uid); q != nil && !q.Removed {
				users = append(users, roomUser{q.ID, q.Name, q.Handle, q.Role, slices.Contains(c.Managers, uid) || uid == "user"})
			}
		}
	}
	for _, aid := range c.Members {
		if ai := h.agentIdx(aid); ai >= 0 {
			ag := h.ws.Agents[ai]
			if !ag.Archived && (p.Role != "Guest" || c.AllowMentions && ag.Runtime == "codex") {
				users = append(users, roomUser{ag.ID, ag.Name, ag.Handle, "Agent", slices.Contains(c.Managers, aid)})
			}
		}
	}
	out["users"] = users
	messages := []roomMessage{}
	before := query.Get("before")
	found := before == ""
	for m := range h.messagesNewestFirst() {
		if m.Channel != selected || !visibleRoomMessage(m) {
			continue
		}
		if !found {
			if m.ID == before {
				found = true
			}
			continue
		}
		if len(messages) >= 120 {
			out["more"] = true
			break
		}
		messages = append(messages, h.roomMessageFor(p, m))
	}
	slices.Reverse(messages)
	tasks := []roomTask{}
	for _, t := range h.ws.Tasks {
		if t.Channel != selected {
			continue
		}
		tasks = append(tasks, roomTask{t.ID, t.Number, t.Title, t.Thread, h.participantName(t.Assignee), t.Status, t.Source == "member" && (t.Assignee == p.ID || t.CreatedBy == p.ID || h.managesRoom(p, c))})
	}
	out["messages"] = messages
	out["tasks"] = tasks
	reply(w, 200, out)
}

func (a *App) portalMessage(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	p := h.visitor(r)
	if p == nil {
		h.mu.Unlock()
		fail(w, 401, "登录已失效")
		return
	}
	uid := p.ID
	h.mu.Unlock()
	var in postAgentMessage
	var files []AgentAttachment
	saved := false
	defer func() {
		if !saved {
			h.removeAttachments(files)
		}
	}()
	if !h.readAgentMessage(w, r, &in, &files) {
		return
	}
	in.Content = strings.TrimSpace(in.Content)
	if len(in.Content) > 32000 || len(files) > 6 || in.Content == "" && len(files) == 0 || in.AsTask && (in.Thread != "" || in.Content == "") {
		fail(w, 400, "请检查内容、附件数量和任务范围")
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	p = h.visitor(r)
	c := h.room(in.Channel)
	if p == nil || p.ID != uid || !h.canVisit(p, c) || c.Archived {
		fail(w, 403, "此频道不可发言")
		return
	}
	if in.Thread != "" {
		m := h.message(in.Thread)
		if m == nil || m.Channel != c.ID || m.Thread != "" || m.Recalled != "" || !visibleRoomMessage(*m) {
			fail(w, 400, "找不到原消息")
			return
		}
	}
	if in.Discussion != "" {
		ti := h.taskIdx(in.Discussion)
		if ti < 0 || h.ws.Tasks[ti].Thread != in.Thread || in.Thread == "" || h.ws.Tasks[ti].Channel != c.ID {
			fail(w, 400, "任务不属于当前讨论")
			return
		}
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	m := AgentMessage{Channel: c.ID, Content: in.Content, Author: p.ID, Thread: in.Thread, Timeline: true, Kind: "message", Attachments: files, TaskID: in.Discussion, Discussion: in.Discussion != ""}
	if in.AsTask {
		m.TaskID = id()
	}
	for _, aid := range h.parseMentions(m.Content) {
		if slices.Contains(c.Members, aid) {
			m.Mentions = append(m.Mentions, aid)
		}
	}
	m = h.addMessageLocked(m)
	if in.AsTask {
		t := AgentTask{ID: m.TaskID, Channel: c.ID, Number: h.nextTaskNumLocked(), Thread: m.ID, Separate: true, Status: "todo", CreatedBy: p.ID, Assignee: p.ID, Title: clip(m.Content, 140), Description: m.Content, Source: "member", Created: now(), Updated: now()}
		h.ws.Tasks = append(h.ws.Tasks, t)
		h.traceLocked(AgentTrace{Channel: c.ID, MessageID: m.ID, TaskID: t.ID, Actor: p.ID, Action: "assign", Reason: "协作成员新建任务"})
	}
	if c.AllowMentions {
		for _, aid := range m.Mentions {
			ai := h.agentIdx(aid)
			if ai < 0 || h.ws.Agents[ai].Runtime != "codex" || !h.canReceiveLocked(aid, c.ID) {
				continue
			}
			h.enqueueLocked(agentJob{agent: aid, trigger: m.ID, channel: c.ID, thread: firstNonEmpty(m.Thread, m.ID), contextTask: m.TaskID, request: m.Content, replyOnly: true, restricted: true})
			break
		}
	}
	if h.persistRequestLocked(w) {
		saved = true
		reply(w, 201, map[string]any{"id": m.ID})
	}
}

func (a *App) portalAttachment(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	p := h.visitor(r)
	m := h.message(r.PathValue("id"))
	allowed := m != nil && visibleRoomMessage(*m) && m.Recalled == "" && h.canVisit(p, h.room(m.Channel))
	if m != nil && m.ArtifactID != "" {
		allowed = m.Recalled == "" && h.mayReadReview(p, h.review(m.ArtifactID))
	}
	h.mu.Unlock()
	if !allowed {
		fail(w, 404, "附件不存在")
		return
	}
	a.agentsAttachment(w, r)
}

type memberAction struct {
	peopleChange
	Message, Emoji, Task, Status string
}

func (a *App) portalChange(w http.ResponseWriter, r *http.Request) {
	var in memberAction
	if !decode(w, r, &in) {
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	p := h.visitor(r)
	if p == nil {
		fail(w, 401, "请重新登录")
		return
	}
	c := h.room(in.Channel)
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	out := map[string]any{"ok": true}
	switch in.Action {
	case "leave":
		h.removeHuman(p.ID)
		http.SetCookie(w, sessionCookie(false, h.portalOrigin != "", ""))
	case "profile":
		name := strings.TrimSpace(in.Name)
		if p.Role == "Server" || p.Role == "Remote" || name == "" || len([]rune(name)) > 40 || strings.ContainsAny(name, "@\r\n\t") {
			fail(w, 400, "请检查显示名")
			return
		}
		p.Name = name
	case "mute", "read", "react", "status":
		if !h.canVisit(p, c) {
			fail(w, 403, "无权访问")
			return
		}
		s := &h.private.Access
		s.init()
		switch in.Action {
		case "mute":
			if s.Muted[p.ID] == nil {
				s.Muted[p.ID] = map[string]bool{}
			}
			s.Muted[p.ID][c.ID] = in.Enabled
		case "read":
			m := h.message(in.Message)
			if m == nil || m.Channel != c.ID || !visibleRoomMessage(*m) {
				fail(w, 400, "消息不可用")
				return
			}
			if s.LastRead[p.ID] == nil {
				s.LastRead[p.ID] = map[string]string{}
			}
			if m.Created > s.LastRead[p.ID][c.ID] {
				s.LastRead[p.ID][c.ID] = m.Created
			}
		case "react":
			m := h.editMessageLocked(in.Message)
			if c.Archived || m == nil || !visibleRoomMessage(*m) || m.Channel != c.ID || m.Recalled != "" || !slices.Contains([]string{"👍", "❤️", "👀", "🎉", "✅", "🙏"}, in.Emoji) {
				fail(w, 400, "无法回应")
				return
			}
			if m.Reactions == nil {
				m.Reactions = map[string][]string{}
			}
			authors := m.Reactions[in.Emoji]
			if slices.Contains(authors, p.ID) {
				authors = slices.DeleteFunc(authors, func(v string) bool { return v == p.ID })
			} else {
				authors = append(authors, p.ID)
			}
			if len(authors) == 0 {
				delete(m.Reactions, in.Emoji)
			} else {
				m.Reactions[in.Emoji] = authors
			}
		case "status":
			ti := h.taskIdx(in.Task)
			if ti < 0 || c.Archived || !slices.Contains([]string{"todo", "in_progress", "done", "closed", "paused"}, in.Status) {
				fail(w, 400, "无效状态")
				return
			}
			t := &h.ws.Tasks[ti]
			if t.Channel != c.ID || t.Source != "member" || t.Assignee != t.CreatedBy || t.RunID != "" || t.Approval != nil || t.CreatedBy != p.ID && !h.managesRoom(p, c) {
				fail(w, 403, "任务负责人已变更或没有操作权限")
				return
			}
			h.invalidateTaskLocked(t)
			t.Status = in.Status
			h.touchTask(ti)
			h.traceLocked(AgentTrace{Channel: c.ID, TaskID: t.ID, Actor: p.ID, Action: "status", Output: t.Status})
		}
	default:
		if e := h.changeAccess(p, in.peopleChange); e != nil {
			fail(w, 403, e.Error())
			return
		}
		if in.Action == "create" {
			out["channel"] = h.ws.Channels[len(h.ws.Channels)-1].ID
		}
	}
	if h.persistRequestLocked(w) {
		reply(w, 200, out)
	}
}

type restrictedRunKey struct{}

func (h *AgentHub) validRestrictedJob(j agentJob) bool {
	if !j.restricted {
		return true
	}
	m := h.message(j.trigger)
	c := h.room(j.channel)
	if m == nil || c == nil || c.Archived || m.Channel != c.ID || m.Recalled != "" || !j.replyOnly {
		return false
	}
	if h.botMode {
		return m.Author == "system" && h.validBotEventLocked(j)
	}
	if m.Author == "system" {
		return c.ID == "general" && h.ws.Preferences.Introduce
	}
	return c.AllowMentions && h.canVisit(h.human(m.Author), c)
}
