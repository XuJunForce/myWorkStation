package main

import (
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// Bots use a separate hub, queue, manifest, application grants and attachment
// directory. Only the runtime implementation and the managed Harness are shared.
type BotSpace struct {
	Disabled bool                   `json:"disabled,omitempty"`
	Folders  []string               `json:"folders,omitempty"`
	Profiles map[string]*BotProfile `json:"profiles"`
}

type BotProfile struct {
	Suggestions []BotSuggestion `json:"suggestions,omitempty"`
	MemoryDraft *BotMemoryDraft `json:"memoryDraft,omitempty"`
	Icon        string          `json:"icon,omitempty"`
	Folder      string          `json:"folder,omitempty"`
	Pinned      bool            `json:"pinned,omitempty"`
	Template    string          `json:"template,omitempty"`
	CanUndo     bool            `json:"canUndo,omitempty"`
	Rules       []BotRule       `json:"rules,omitempty"`
	Runs        []BotRun        `json:"runs,omitempty"`
}

type botSeed struct {
	Icon     string            `json:"icon"`
	Folder   string            `json:"folder"`
	Template string            `json:"template"`
	Path     string            `json:"path"`
	Memory   string            `json:"memory"`
	Skills   map[string]string `json:"skills"`
	Rules    []BotRule         `json:"rules"`
}

func (a *App) registerBots(m *http.ServeMux) {
	if a.bots == nil {
		return
	}
	b := &App{agents: a.bots, root: a.bots.root, dpsk: a.dpsk}
	for _, base := range []string{"/api/bots", "/api/v1/bots"} {
		m.HandleFunc("GET "+base, b.agentsGet)
		m.HandleFunc("POST "+base+"/import", previewBotImport)
		m.HandleFunc("GET "+base+"/endpoint", func(w http.ResponseWriter, r *http.Request) {
			reply(w, 200, map[string]string{"origin": a.agents.portalOrigin})
		})
		m.HandleFunc("POST "+base, b.agentsCreateAgent)
		m.HandleFunc("GET "+base+"/sync", b.agentsSync)
		m.HandleFunc("GET "+base+"/search", b.agentsSearch)
		m.HandleFunc("POST "+base+"/retry-save", b.agentsRetrySave)
		m.HandleFunc("POST "+base+"/actions", b.botAction)
		m.HandleFunc("POST "+base+"/rules", b.botRuleAction)
		m.HandleFunc("POST "+base+"/workers", b.createBotWorker)
		m.HandleFunc("GET "+base+"/workers/{id}", b.botWorkerDiff)
		m.HandleFunc("DELETE "+base+"/workers/{id}", b.removeBotWorker)
		m.HandleFunc("POST "+base+"/messages", b.agentsPostMessage)
		m.HandleFunc("DELETE "+base+"/reminders/{id}", b.agentsDeleteReminder)
		m.HandleFunc("GET "+base+"/messages/{id}/attachments/{file}", b.agentsAttachment)
		m.HandleFunc("POST "+base+"/runs/{id}/stop", b.agentsStopRun)
		m.HandleFunc("POST "+base+"/tasks", b.agentsCreateTask)
		m.HandleFunc("POST "+base+"/tasks/{id}", b.agentsTaskAction)
		m.HandleFunc("PUT "+base+"/members/{id}", b.agentsUpdateAgent)
		m.HandleFunc("DELETE "+base+"/members/{id}", b.agentsDeleteAgent)
		m.HandleFunc("POST "+base+"/members/{id}/lifecycle", b.agentsLifecycle)
		m.HandleFunc("GET "+base+"/applications", b.applications)
		m.HandleFunc("POST "+base+"/applications", b.applications)
		m.HandleFunc("GET "+base+"/runtime-models/{runtime}", b.runtimeModels)
	}
}

func botName(s string, limit int) bool {
	return strings.TrimSpace(s) != "" && !strings.ContainsAny(s, "\n\r\x00") && utf8.RuneCountInString(s) <= limit
}

func botSkillPath(name string) (string, error) {
	if !botName(name, 60) || strings.ContainsAny(name, `/\`) || strings.HasPrefix(name, ".") || strings.Contains(name, "..") {
		return "", errors.New("技能名称需为 1 至 60 个字符，不能包含路径")
	}
	return "skills/" + name + "/SKILL.md", nil
}

func (h *AgentHub) botNameTaken(name, id string) bool {
	return slices.ContainsFunc(h.ws.Agents, func(other Agent) bool {
		return other.ID != id && strings.EqualFold(name, other.Name)
	})
}

func (h *AgentHub) backupBotMemoryLocked(ag *Agent) {
	if h.private.BotMemory == nil {
		h.private.BotMemory = map[string]string{}
	}
	h.private.BotMemory[ag.ID] = ag.MemoryMD
	h.ws.Bots.Profiles[ag.ID].CanUndo = true
	h.ws.Bots.Profiles[ag.ID].MemoryDraft = nil
}

func (h *AgentHub) initBotLocked(ag *Agent, seed botSeed, soul string) error {
	space := h.ws.Bots
	if !botName(ag.Name, 40) || h.botNameTaken(ag.Name, ag.ID) {
		return errors.New("请使用其他 Bot 名称")
	}
	if seed.Folder != "" && !slices.Contains(space.Folders, seed.Folder) {
		return errors.New("文件夹不存在")
	}
	if utf8.RuneCountInString(soul) > 32000 || utf8.RuneCountInString(seed.Memory) > 64000 || len(seed.Skills) > 32 || len(seed.Rules) > 32 {
		return errors.New("请缩短角色设定或记忆，技能和自动化分别最多导入 32 项")
	}
	if ag.Handle == "constructor" || ag.Handle == "prototype" || len([]rune(ag.Handle)) > 64 {
		return errors.New("请更换 Bot 标识")
	}
	workspace, err := resolveChannelWorkspace(seed.Path)
	if err != nil {
		return err
	}
	ag.MemoryMD = seed.Memory
	ag.Persona = soul
	for name, content := range seed.Skills {
		path, err := botSkillPath(name)
		if err != nil {
			return err
		}
		if utf8.RuneCountInString(content) > 16000 {
			return errors.New("单项技能最多 16000 个字符")
		}
		ag.Notes[path] = content
	}
	profile := &BotProfile{Icon: clip(seed.Icon, 8), Template: clip(seed.Template, 64), Folder: seed.Folder}
	space.Profiles[ag.ID] = profile
	ci := h.ensureDMChannelLocked("dm:" + ag.ID)
	h.ws.Channels[ci].WorkspacePath = workspace.path
	for _, rule := range seed.Rules {
		rule.Routine = ""
		rule.ID, rule.Channel, rule.Enabled = "", "dm:"+ag.ID, false
		if _, err := h.saveBotRuleLocked(ag.ID, rule, time.Now()); err != nil {
			return fmt.Errorf("自动化「%s」%w", rule.Name, err)
		}
	}
	return nil
}

func (h *AgentHub) archiveBotLocked(aid string, remove, wipe bool) {
	b := h.ws.Bots.Profiles[aid]
	if b == nil {
		return
	}
	for i := range b.Rules {
		r := &b.Rules[i]
		r.Enabled, r.NextAt = false, ""
		delete(h.private.BotSecrets, r.ID)
		r.Connected, r.Reply = false, false
	}
	if wipe || remove {
		delete(h.private.BotMemory, aid)
		b.CanUndo = false
		b.Rules = nil
		b.Runs = nil
		b.Suggestions, b.MemoryDraft = nil, nil
	}
	if remove {
		delete(h.ws.Bots.Profiles, aid)
		for i := range h.ws.Channels {
			ch := &h.ws.Channels[i]
			if ch.DMAgent == aid {
				ch.Archived = true
			}
		}
	}
}

type botChange struct {
	ID       string   `json:"id"`
	Create   bool     `json:"create"`
	Action   string   `json:"action"`
	Bot      string   `json:"bot"`
	Channel  string   `json:"channel"`
	Name     string   `json:"name"`
	Folder   string   `json:"folder"`
	Members  []string `json:"members"`
	Value    string   `json:"value"`
	Previous *string  `json:"previous"`
	Path     string   `json:"path"`
	On       bool     `json:"on"`
	Through  string   `json:"through"`
}

func (a *App) botAction(w http.ResponseWriter, r *http.Request) {
	var in botChange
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
	channel, err := h.applyBotChangeLocked(in)
	if err != nil {
		fail(w, 409, err.Error())
		return
	}
	if !h.persistRequestLocked(w) {
		return
	}
	out := h.snapshotLocked(r)
	if channel != "" {
		out["channel"] = h.room(channel)
	}
	reply(w, 200, out)
}

func (h *AgentHub) editBotFolderLocked(in botChange) error {
	s := h.ws.Bots
	i := slices.Index(s.Folders, in.Folder)
	if in.Action != "new_folder" && i < 0 {
		return errors.New("文件夹已不存在")
	}
	if in.Action != "delete_folder" && (!botName(in.Name, 40) || slices.Contains(s.Folders, in.Name)) {
		return errors.New("请输入未使用的文件夹名称，最多 40 个字符")
	}
	switch in.Action {
	case "new_folder":
		s.Folders = append(s.Folders, in.Name)
		return nil
	case "rename_folder":
		s.Folders[i] = in.Name
	case "delete_folder":
		s.Folders = slices.Delete(s.Folders, i, i+1)
		in.Name = ""
	}
	for _, p := range s.Profiles {
		if p.Folder == in.Folder {
			p.Folder = in.Name
		}
	}
	for i := range h.ws.Channels {
		ch := &h.ws.Channels[i]
		if !ch.IsDM && ch.Section == in.Folder {
			ch.Section = in.Name
		}
	}
	return nil
}

func (h *AgentHub) applyBotChangeLocked(in botChange) (string, error) {
	s := h.ws.Bots
	in.Name = strings.TrimSpace(in.Name)
	switch in.Action {
	case "pause_all":
		s.Disabled = in.On
		if in.On {
			for _, ag := range h.ws.Agents {
				h.invalidateAgentLocked(ag.ID)
			}
			h.stopJobsLocked(func(AgentQueuedJob) bool { return true })
		}
		return "", nil
	case "new_folder", "rename_folder", "delete_folder":
		return "", h.editBotFolderLocked(in)
	case "read":
		ch := h.room(in.Channel)
		if ch == nil {
			return "", errors.New("会话不存在")
		}
		if in.Through != "" && (ch.DMLatest == in.Through || ch.LatestID == in.Through) {
			ch.Unread, ch.DMUnread, ch.AlertUnread = 0, 0, 0
		}
		return "", nil
	}
	ai := h.agentIdx(in.Bot)
	b := s.Profiles[in.Bot]
	if ai < 0 || b == nil || h.ws.Agents[ai].Archived {
		return "", errors.New("Bot 不存在或已归档")
	}
	ag := &h.ws.Agents[ai]
	if in.Folder != "" && !slices.Contains(s.Folders, in.Folder) {
		return "", errors.New("文件夹不存在")
	}
	switch in.Action {
	case "fork_chat", "rewind_chat":
		return h.changeBotHistoryLocked(in)
	case "pin":
		b.Pinned = in.On
	case "move":
		b.Folder = in.Folder
	case "icon":
		b.Icon = clip(in.Value, 8)
	case "new_chat", "new_group":
		if !botName(in.Name, 60) {
			return "", errors.New("请填写会话名称，最多 60 个字符")
		}
		workspace, err := resolveChannelWorkspace(in.Path)
		if err != nil {
			return "", err
		}
		ch := AgentChannel{ID: id(), Created: now(), Name: in.Name, Visibility: "private", WorkspacePath: workspace.path, Members: []string{ag.ID}}
		if in.Action == "new_chat" {
			ch.IsDM, ch.DMAgent = true, ag.ID
		} else {
			ch.WakeMode, ch.Section = "mentions", in.Folder
			for _, aid := range in.Members {
				i := h.agentIdx(aid)
				if i < 0 || h.ws.Agents[i].Archived || s.Profiles[aid] == nil {
					return "", errors.New("请重新选择群聊成员")
				}
				ch.Members = addParticipant(ch.Members, aid)
			}
			if len(ch.Members) < 2 {
				return "", errors.New("群聊至少需要两位 Bot")
			}
		}
		h.ws.Channels = append(h.ws.Channels, ch)
		return ch.ID, nil
	case "close_chat", "open_chat", "rename_chat", "bind_path", "pin_chat", "move_chat", "group_members":
		ch := h.room(in.Channel)
		if ch == nil || !slices.Contains(ch.Members, ag.ID) {
			return "", errors.New("会话不属于这位 Bot")
		}
		if ch.BotWorker != nil && (in.Action == "bind_path" || in.Action == "open_chat" && (ch.BotWorker.Removed || !standardBotRuntime(*ag))) {
			return "", errors.New("独立工作区无法更换路径，重新打开需要原始工作目录和本机标准 Codex")
		}
		if in.Action != "bind_path" && strings.HasPrefix(ch.ID, "dm:") {
			return "", errors.New("主对话随 Bot 保留")
		}
		if (in.Action == "bind_path" || in.Action == "close_chat" || in.Action == "group_members") && slices.ContainsFunc(h.ws.PendingJobs, func(j AgentQueuedJob) bool { return j.Channel == ch.ID }) {
			return "", errors.New("请先停止该会话中的运行或等待结束")
		}
		switch in.Action {
		case "bind_path":
			workspace, err := resolveChannelWorkspace(in.Path)
			if err != nil {
				return "", err
			}
			ch.WorkspacePath = workspace.path
		case "rename_chat":
			if !botName(in.Name, 60) {
				return "", errors.New("请输入会话名称，最多 60 个字符")
			}
			ch.Name = in.Name
		case "pin_chat":
			ch.Pinned = in.On
		case "move_chat":
			ch.Section = in.Folder
		case "group_members":
			if ch.IsDM {
				return "", errors.New("只能修改群聊成员")
			}
			members := []string{}
			for _, aid := range in.Members {
				i := h.agentIdx(aid)
				if i < 0 || h.ws.Agents[i].Archived || s.Profiles[aid] == nil {
					return "", errors.New("请重新选择群聊成员")
				}
				members = addParticipant(members, aid)
			}
			if len(members) < 2 {
				return "", errors.New("群聊至少需要两位 Bot")
			}
			// A departed Bot cannot finish an approval or claim a group task.
			// Leave the task and its discussion available for reassignment.
			for i := range h.ws.Tasks {
				t := &h.ws.Tasks[i]
				if t.Channel != ch.ID || t.Assignee == "" || t.Assignee == "user" || slices.Contains(members, t.Assignee) || t.Status == "done" || t.Status == "closed" {
					continue
				}
				h.invalidateTaskLocked(t)
				t.Assignee, t.Status, t.PausedBy, t.Approval = "", "todo", "", nil
				h.touchTask(i)
			}
			ch.Members = members
		default:
			ch.Archived = in.Action == "close_chat"
		}
		for aid, p := range s.Profiles {
			if !ch.Archived && slices.Contains(ch.Members, aid) {
				continue
			}
			for j := range p.Rules {
				if rule := &p.Rules[j]; rule.Channel == ch.ID {
					if rule.Kind != "schedule" {
						h.cancelBotRuleLocked(aid, rule.ID)
					}
					rule.Enabled, rule.NextAt = false, ""
				}
			}
		}
		return ch.ID, nil
	case "dismiss_suggestion":
		b.Suggestions = slices.DeleteFunc(b.Suggestions, func(s BotSuggestion) bool { return s.ID == in.ID })
	case "dismiss_memory":
		if b.MemoryDraft == nil || b.MemoryDraft.ID != in.ID {
			return "", errors.New("记忆草稿已变更，请重新查看")
		}
		b.MemoryDraft = nil
	case "memory", "undo_memory", "soul", "skill", "delete_skill":
		return "", h.editBotFileLocked(ag, b, in)
	default:
		return "", errors.New("不支持的 Bot 操作")
	}
	return "", nil
}

func (h *AgentHub) editBotFileLocked(ag *Agent, b *BotProfile, in botChange) error {
	stale := func(old string) bool { return in.Previous != nil && *in.Previous != old }
	conflict := errors.New("文件已更新，请重新打开并合并你的修改")
	path := "MEMORY.md"
	switch in.Action {
	case "soul":
		if stale(ag.Persona) {
			return conflict
		}
		if utf8.RuneCountInString(in.Value) > 32000 {
			return errors.New("SOUL.md 最多 32000 个字符")
		}
		path, ag.Persona = "SOUL.md", in.Value
	case "memory", "undo_memory":
		if stale(ag.MemoryMD) || (in.ID != "" && (b.MemoryDraft == nil || b.MemoryDraft.ID != in.ID)) {
			return conflict
		}
		if in.Action == "undo_memory" {
			prev, ok := h.private.BotMemory[ag.ID]
			if !ok {
				return errors.New("没有可恢复的记忆版本")
			}
			ag.MemoryMD, b.CanUndo, b.MemoryDraft = prev, false, nil
			delete(h.private.BotMemory, ag.ID)
		} else {
			if utf8.RuneCountInString(in.Value) > 64000 {
				return errors.New("MEMORY.md 最多 64000 个字符")
			}
			h.backupBotMemoryLocked(ag)
			ag.MemoryMD = in.Value
		}
		ag.Memory = []AgentMemory{}
	default:
		p, err := botSkillPath(in.Name)
		if err != nil {
			return err
		}
		path = p
		if _, exists := ag.Notes[path]; exists && in.Create {
			return errors.New("同名技能已经存在，请换一个名称")
		}
		if stale(ag.Notes[path]) {
			return conflict
		}
		if in.Action == "delete_skill" {
			delete(ag.Notes, path)
		} else {
			if !botName(in.Name, 60) || strings.TrimSpace(in.Value) == "" || utf8.RuneCountInString(in.Value) > 16000 {
				return errors.New("请填写技能内容，最多 16000 个字符")
			}
			if _, exists := ag.Notes[path]; !exists && len(ag.Notes) >= 32 {
				return errors.New("每个 Bot 最多保存 32 项技能")
			}
			if ag.Notes == nil {
				ag.Notes = map[string]string{}
			}
			ag.Notes[path] = in.Value
		}
	}
	h.traceLocked(AgentTrace{Actor: "user", Action: "bot_file", Output: ag.ID, Reason: in.Action + " " + path})
	return nil
}
