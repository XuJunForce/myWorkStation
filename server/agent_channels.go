package main

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
)

func (a *App) agentsCreateChannel(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name          string   `json:"name"`
		Topic         string   `json:"topic"`
		Visibility    string   `json:"visibility"`
		Members       []string `json:"members"`
		Section       string   `json:"section"`
		Pinned        bool     `json:"pinned"`
		WorkspacePath string   `json:"workspacePath"`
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
	name := strings.TrimSpace(strings.TrimPrefix(in.Name, "#"))
	if name == "" || len([]rune(name)) > 40 {
		fail(w, 400, "频道名称需在 1 至 40 个字符之间")
		return
	}
	for _, c := range h.ws.Channels {
		if !c.IsDM && c.Name == name {
			fail(w, 409, "频道名称已存在")
			return
		}
	}
	workspace, err := resolveChannelWorkspace(in.WorkspacePath)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	if len([]rune(in.Section)) > 40 || strings.ContainsAny(in.Section, "\r\n") {
		fail(w, 400, "分区名称最多 40 个字符")
		return
	}
	members := []string{}
	for _, member := range in.Members {
		i := h.agentIdx(member)
		if i < 0 || h.ws.Agents[i].Archived {
			fail(w, 400, "指定的成员已不可用")
			return
		}
		if !slices.Contains(members, h.ws.Agents[i].ID) {
			members = append(members, h.ws.Agents[i].ID)
		}
	}
	// An explicit empty selection means just the owner. Private channels never
	// inherit membership, including when the client omits the list entirely.
	if in.Members == nil && in.Visibility != "private" {
		for _, ag := range h.ws.Agents {
			if !ag.Archived {
				members = append(members, ag.ID)
			}
		}
	}
	vis := "public"
	if in.Visibility == "private" {
		vis = "private"
	}
	c := AgentChannel{Managers: []string{"user"}, ID: id(), Name: name, Topic: clip(in.Topic, 200), Visibility: vis, Pinned: in.Pinned, Section: strings.TrimSpace(in.Section), Members: members, WorkspacePath: workspace.path, Created: now()}
	h.ws.Channels = append(h.ws.Channels, c)
	h.addMessageLocked(AgentMessage{Channel: c.ID, Author: "system", Kind: "system", Content: fmt.Sprintf("频道 #%s 已创建。", name)})
	if !h.persistRequestLocked(w) {
		return
	}
	out := h.snapshotLocked(r)
	out["channel"] = c
	reply(w, 201, out)
}

func (a *App) agentsUpdateChannel(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Archived      *bool    `json:"archived"`
		Left          *bool    `json:"left"`
		WakeMode      *string  `json:"wakeMode"`
		Notification  *string  `json:"notification"`
		CollapseLong  *bool    `json:"collapseLong"`
		Action        string   `json:"action"`
		AddMember     string   `json:"addMember"`
		Name          *string  `json:"name"`
		Topic         *string  `json:"topic"`
		Visibility    *string  `json:"visibility"`
		Pinned        *bool    `json:"pinned"`
		DMHidden      *bool    `json:"dmHidden"`
		Section       *string  `json:"section"`
		DMSection     *string  `json:"dmSection"`
		ReadThrough   *string  `json:"readThrough"`
		Members       []string `json:"members"`
		WorkspacePath *string  `json:"workspacePath"`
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
	ci := h.ensureDMChannelLocked(r.PathValue("id"))
	if ci < 0 {
		fail(w, 404, "频道不存在")
		return
	}
	c := &h.ws.Channels[ci]
	if c.IsDM {
		if in.Name != nil || in.Topic != nil || in.Visibility != nil || in.AddMember != "" || in.Members != nil || in.Archived != nil || in.Left != nil {
			fail(w, 400, "私信的名称、成员和可见范围由对话对象决定")
			return
		}
		if in.DMSection != nil {
			in.Section = in.DMSection
		}
		if in.DMHidden != nil {
			c.DMHidden = *in.DMHidden
			if c.DMHidden {
				c.Pinned = false
			}
		}
		// An older client must never acknowledge an unseen, newer reply.
		if in.ReadThrough != nil && *in.ReadThrough == c.DMLatest {
			c.DMUnread, c.AlertUnread = 0, 0
		}
		if in.Action == "mark_unread" {
			c.DMUnread = max(1, c.DMUnread)
		}
	} else {
		if in.DMHidden != nil || in.DMSection != nil {
			fail(w, 400, "仅私信支持此操作")
			return
		}
		if in.ReadThrough != nil && *in.ReadThrough == c.LatestID {
			c.Unread, c.AlertUnread = 0, 0
		}
		if in.Action == "mark_unread" {
			c.Unread = max(1, c.Unread)
		}
	}
	if in.Section != nil {
		section := strings.TrimSpace(*in.Section)
		if len([]rune(section)) > 40 || strings.ContainsAny(section, "\r\n") {
			fail(w, 400, "分区名称最多 40 个字符")
			return
		}
		if c.IsDM {
			c.DMSection = section
		} else {
			c.Section = section
		}
	}
	if in.WakeMode != nil {
		if c.IsDM || !slices.Contains([]string{"all", "mentions", "selective"}, *in.WakeMode) {
			fail(w, 400, "无效的频道响应方式")
			return
		}
		c.WakeMode = *in.WakeMode
	}
	if in.Notification != nil && *in.Notification != "" && *in.Notification != "all" && *in.Notification != "mentions" && *in.Notification != "none" {
		fail(w, 400, "无效的通知偏好")
		return
	}
	if in.WorkspacePath != nil {
		if c.IsDM {
			fail(w, 400, "私信不支持绑定本机工作区")
			return
		}
		if strings.TrimSpace(*in.WorkspacePath) != c.WorkspacePath {
			workspace, err := resolveChannelWorkspace(*in.WorkspacePath)
			if err != nil {
				fail(w, 400, err.Error())
				return
			}
			if workspace.path != c.WorkspacePath {
				for _, job := range h.ws.PendingJobs {
					if job.Channel == c.ID {
						fail(w, 409, "请等待此频道的 Agent 执行结束后再更改工作区")
						return
					}
				}
				c.WorkspacePath = workspace.path
			}
		}
	}
	if in.Archived != nil {
		c.Archived = *in.Archived
	}
	if in.Left != nil {
		c.Left = *in.Left
	}
	if in.Notification != nil {
		c.Notification = *in.Notification
		if c.Notification == "none" {
			c.AlertUnread = 0
		}
	}
	if in.CollapseLong != nil {
		c.CollapseLong = *in.CollapseLong
	}
	if in.Action == "stop" {
		for _, ag := range h.ws.Agents {
			if ag.ActiveIn != "" {
				if message := h.message(ag.ActiveIn); message != nil && message.Channel == c.ID {
					h.cancelAgentLocked(ag.ID, false)
				}
			}
		}
	}
	if in.Name != nil && strings.TrimSpace(*in.Name) != "" {
		c.Name = clip(strings.TrimPrefix(strings.TrimSpace(*in.Name), "#"), 40)
	}
	if in.Topic != nil {
		c.Topic = clip(*in.Topic, 200)
	}
	if in.Visibility != nil && (*in.Visibility == "public" || *in.Visibility == "private") {
		if *in.Visibility == "public" && h.externalChannel(c.ID) {
			fail(w, 409, "外部频道有访客或待处理邀请，不能公开")
			return
		}
		c.Visibility = *in.Visibility
	}
	if in.Pinned != nil {
		c.Pinned = *in.Pinned
		if c.Pinned {
			c.DMHidden = false
		}
	}
	if in.AddMember != "" {
		i := h.agentIdx(in.AddMember)
		if i < 0 || h.ws.Agents[i].Archived || c.Left || c.Archived || in.Members != nil {
			fail(w, 409, "暂时无法将此成员添加到频道")
			return
		}
		c.Members = addParticipant(c.Members, h.ws.Agents[i].ID)
	}
	if in.Members != nil {
		members := []string{}
		for _, m := range in.Members {
			if i := h.agentIdx(m); i >= 0 {
				members = addParticipant(members, h.ws.Agents[i].ID)
			}
		}
		c.Members = members
	}
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 200, h.snapshotLocked(r))
}

func (a *App) agentsDeleteChannel(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	cid := r.PathValue("id")
	ci := h.channelIdx(cid)
	if ci < 0 {
		fail(w, 404, "频道不存在")
		return
	}
	c := h.ws.Channels[ci]
	if !c.IsDM && c.ID == "general" {
		fail(w, 400, "工作区默认频道不可删除，可改为置顶或归档")
		return
	}
	h.ws.Channels = append(h.ws.Channels[:ci], h.ws.Channels[ci+1:]...)
	// Cascade-delete everything scoped to this channel (raft: permanent, cannot be undone).
	h.deleteMessagesLocked(func(m AgentMessage) bool { return m.Channel == cid })
	tasks := []AgentTask{}
	for _, t := range h.ws.Tasks {
		if t.Channel != cid {
			tasks = append(tasks, t)
		}
	}
	h.ws.Tasks = tasks
	arts := []AgentArtifact{}
	for _, art := range h.ws.Artifacts {
		if art.Channel != cid {
			arts = append(arts, art)
		} else {
			delete(h.private.Reviews, art.ID)
		}
	}
	h.ws.Artifacts = arts
	rems := []AgentReminder{}
	for _, r := range h.ws.Reminders {
		if r.Channel != cid {
			rems = append(rems, r)
		}
	}
	h.ws.Reminders = rems
	h.traceLocked(AgentTrace{Channel: cid, Actor: "user", Action: "delete_channel", Output: "#" + c.Name, Reason: "频道及其消息、任务、文件与提醒已永久删除"})
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 200, h.snapshotLocked(r))
}
