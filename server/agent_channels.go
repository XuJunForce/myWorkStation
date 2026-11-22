package main

import (
	"fmt"
	"net/http"
	"strings"
)

func (a *App) agentsCreateChannel(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name          string   `json:"name"`
		Topic         string   `json:"topic"`
		Visibility    string   `json:"visibility"`
		Members       []string `json:"members"`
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
	members := []string{}
	for _, m := range in.Members {
		if i := h.agentIdx(m); i >= 0 {
			members = append(members, h.ws.Agents[i].ID)
		}
	}
	if len(members) == 0 {
		for _, ag := range h.ws.Agents {
			members = append(members, ag.ID)
		}
	}
	vis := "public"
	if in.Visibility == "private" {
		vis = "private"
	}
	c := AgentChannel{ID: id(), Name: name, Topic: clip(in.Topic, 200), Visibility: vis, Members: members, WorkspacePath: workspace.path, Created: now()}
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
		Notification  *string  `json:"notification"`
		CollapseLong  *bool    `json:"collapseLong"`
		Action        string   `json:"action"`
		Name          *string  `json:"name"`
		Topic         *string  `json:"topic"`
		Visibility    *string  `json:"visibility"`
		Pinned        *bool    `json:"pinned"`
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
	if in.Notification != nil && *in.Notification != "all" && *in.Notification != "mentions" && *in.Notification != "none" {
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
		c.Visibility = *in.Visibility
	}
	if in.Pinned != nil {
		c.Pinned = *in.Pinned
	}
	if in.Members != nil {
		members := []string{}
		for _, m := range in.Members {
			if i := h.agentIdx(m); i >= 0 {
				members = append(members, h.ws.Agents[i].ID)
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
