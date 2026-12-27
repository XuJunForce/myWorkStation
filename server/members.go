package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/mail"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type HumanMember struct {
	Scope         string `json:"scope,omitempty"`
	Removed       bool   `json:"removed,omitempty"`
	AcceptedTerms string `json:"acceptedTerms,omitempty"`
	AvatarStyle   string `json:"avatarStyle,omitempty"`
	AvatarURL     string `json:"avatarUrl,omitempty"`
	ID            string `json:"id"`
	Name          string `json:"name"`
	Handle        string `json:"handle"`
	Email         string `json:"email,omitempty"`
	Description   string `json:"description"`
	Color         string `json:"color"`
	Role          string `json:"role"`
	Created       string `json:"created"`
}
type MemberInvitation struct {
	Expires   string `json:"expires,omitempty"`
	Channel   string `json:"channel,omitempty"`
	Server    bool   `json:"server,omitempty"`
	Delivered string `json:"delivered,omitempty"`
	ID        string `json:"id"`
	Email     string `json:"email"`
	Token     string `json:"token"`
	Status    string `json:"status"`
	Created   string `json:"created"`
}
type MemberInviteLink struct {
	Token   string `json:"token"`
	MaxUses int    `json:"maxUses"`
	Uses    int    `json:"uses"`
	Expires string `json:"expires,omitempty"`
}

func memberToken() string {
	b := make([]byte, 32)
	if _, e := rand.Read(b); e != nil {
		panic(e)
	}
	return hex.EncodeToString(b)
}
func (a *App) membersUpdateHuman(w http.ResponseWriter, r *http.Request) {
	var in struct {
		AvatarStyle *string `json:"avatarStyle"`
		AvatarURL   *string `json:"avatarUrl"`
		Name        *string `json:"name"`
		Description *string `json:"description"`
		Color       *string `json:"color"`
		Role        *string `json:"role"`
	}
	if !decode(w, r, &in) {
		return
	}
	if in.AvatarURL != nil && !validMemberAvatarURL(*in.AvatarURL) {
		fail(w, 400, "头像必须来自本地上传")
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
	for i := range h.ws.Humans {
		m := &h.ws.Humans[i]
		if m.ID != r.PathValue("id") {
			continue
		}
		if in.Role != nil {
			if m.Role == "Owner" || m.Removed || m.Scope != "" {
				fail(w, 409, "不能直接更改此成员的角色")
				return
			}
			if *in.Role != "Admin" && *in.Role != "Member" {
				fail(w, 400, "无效角色")
				return
			}
			m.Role = *in.Role
		}
		if in.AvatarStyle != nil {
			m.AvatarStyle = *in.AvatarStyle
			m.AvatarURL = ""
		}
		if in.AvatarURL != nil {
			m.AvatarURL = *in.AvatarURL
		}
		if in.Name != nil {
			if strings.TrimSpace(*in.Name) == "" {
				fail(w, 400, "名称不能为空")
				return
			}
			m.Name = clip(strings.TrimSpace(*in.Name), 40)
		}
		if in.Description != nil {
			m.Description = clip(*in.Description, 3000)
		}
		if in.Color != nil {
			m.Color = clip(*in.Color, 30)
		}
		if !h.persistRequestLocked(w) {
			return
		}
		reply(w, 200, h.snapshotLocked(r))
		return
	}
	fail(w, 404, "成员不存在")
}
func (a *App) membersInvite(w http.ResponseWriter, r *http.Request) {
	a.inviteMembers(w, r, false)
}
func (a *App) inviteMembers(w http.ResponseWriter, r *http.Request, portal bool) {
	var in struct {
		Emails  []string `json:"emails"`
		Channel string   `json:"channel"`
		Server  bool     `json:"server"`
	}
	if !decode(w, r, &in) {
		return
	}
	if len(in.Emails) == 0 || len(in.Emails) > 20 {
		fail(w, 400, "每次邀请 1 至 20 个邮箱")
		return
	}
	emails := []string{}
	seen := map[string]bool{}
	for _, raw := range in.Emails {
		email := strings.ToLower(strings.TrimSpace(raw))
		address, err := mail.ParseAddress(email)
		if err != nil || address.Address != email {
			fail(w, 400, "请输入有效的邮箱地址")
			return
		}
		if !seen[email] {
			emails = append(emails, email)
			seen[email] = true
		}
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	if portal && !h.portalAdmin(r) {
		fail(w, 403, "需要工作区管理员权限")
		return
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	lifetime := 7 * 24 * time.Hour
	if in.Channel != "" {
		ci := h.channelIdx(in.Channel)
		if ci < 0 || h.ws.Channels[ci].IsDM || h.ws.Channels[ci].Archived || in.Channel == "general" || in.Channel == "inbox" {
			fail(w, 400, "请选择一个普通频道")
			return
		}
		h.ws.Channels[ci].Visibility = "private"
		lifetime = 14 * 24 * time.Hour
	} else if in.Server {
		fail(w, 400, "连接服务器必须限定频道")
		return
	}
	for _, email := range emails {
		for _, m := range h.ws.Humans {
			if !m.Removed && strings.EqualFold(m.Email, email) && (!in.Server || m.Role == "Server" && m.Scope == in.Channel) {
				fail(w, 409, "该邮箱已是成员")
				return
			}
		}
		for _, inv := range h.ws.Invitations {
			if inv.Email == email && inv.pending() && (inv.Channel == in.Channel || (!in.Server && !inv.Server)) {
				fail(w, 409, "该邮箱已有待处理邀请")
				return
			}
		}
	}
	for _, email := range emails {
		h.ws.Invitations = append(h.ws.Invitations, MemberInvitation{ID: id(), Channel: in.Channel, Server: in.Server, Expires: time.Now().UTC().Add(lifetime).Format(time.RFC3339), Email: email, Token: memberToken(), Status: "pending", Created: now()})
	}
	if !h.persistRequestLocked(w) {
		return
	}
	if portal {
		reply(w, 201, map[string]any{"created": h.ws.Invitations[len(h.ws.Invitations)-len(emails):]})
		return
	}
	out := h.snapshotLocked(r)
	out["delivery"] = "link"
	reply(w, 201, out)
}
func (a *App) membersRevokeInvitation(w http.ResponseWriter, r *http.Request) {
	a.revokeMemberInvitation(w, r, false)
}
func (a *App) revokeMemberInvitation(w http.ResponseWriter, r *http.Request, portal bool) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	if portal && !h.portalAdmin(r) {
		fail(w, 403, "需要工作区管理员权限")
		return
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	for i := range h.ws.Invitations {
		if h.ws.Invitations[i].ID == r.PathValue("id") {
			h.ws.Invitations[i].Status = "revoked"
			if !h.persistRequestLocked(w) {
				return
			}
			if portal {
				reply(w, 200, map[string]bool{"revoked": true})
				return
			}
			reply(w, 200, h.snapshotLocked(r))
			return
		}
	}
	fail(w, 404, "邀请不存在")
}
func (a *App) membersUpdateLink(w http.ResponseWriter, r *http.Request) {
	var in struct {
		MaxUses     int `json:"maxUses"`
		ExpiryHours int `json:"expiryHours"`
	}
	if !decode(w, r, &in) {
		return
	}
	if in.MaxUses < 0 || in.MaxUses > 1000 || in.ExpiryHours < 0 || in.ExpiryHours > 8760 {
		fail(w, 400, "邀请链接选项无效")
		return
	}
	link := &MemberInviteLink{Token: memberToken(), MaxUses: in.MaxUses}
	if in.ExpiryHours > 0 {
		link.Expires = time.Now().Add(time.Duration(in.ExpiryHours) * time.Hour).UTC().Format(time.RFC3339)
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	h.ws.InviteLink = link
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 201, h.snapshotLocked(r))
}
func (a *App) membersRevokeLink(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	h.ws.InviteLink = nil
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 200, h.snapshotLocked(r))
}
func (a *App) membersJoin(w http.ResponseWriter, r *http.Request) { a.acceptInvite(w, r, false) }

// External credentials are stored outside workspace snapshots, as SHA-256 hashes.
func (h *AgentHub) externalKeys() map[string]string {
	b, _ := os.ReadFile(filepath.Join(h.root, "external-keys.json"))
	keys := map[string]string{}
	_ = json.Unmarshal(b, &keys)
	return keys
}
func (h *AgentHub) setExternalKey(aid, token string) error {
	keys := h.externalKeys()
	sum := sha256.Sum256([]byte(token))
	keys[aid] = hex.EncodeToString(sum[:])
	b, _ := json.Marshal(keys)
	return atomicWrite(h.root, "external-keys.json", b)
}
func (a *App) membersCreateExternal(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}
	if !decode(w, r, &in) {
		return
	}
	if strings.TrimSpace(in.Name) == "" {
		fail(w, 400, "名称不能为空")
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
	aid := "external-" + id()
	token := memberToken()
	if e := h.setExternalKey(aid, token); e != nil {
		fail(w, 500, "无法保存接入凭据")
		return
	}
	ag := Agent{ID: aid, Name: clip(strings.TrimSpace(in.Name), 40), Handle: aid, Color: "#f99ac7", Runtime: "external", Model: "External agent", Specialty: clip(in.Description, 3000), Enabled: true, Status: "idle", Role: "Member", Creator: "user", Created: now(), Memory: []AgentMemory{}, Notes: map[string]string{}}
	h.ws.Agents = append(h.ws.Agents, ag)
	if ci := h.channelIdx("general"); ci >= 0 && h.ws.Channels[ci].Visibility != "private" {
		h.ws.Channels[ci].Members = append(h.ws.Channels[ci].Members, aid)
	}
	if !h.persistRequestLocked(w) {
		return
	}
	out := h.snapshotLocked(r)
	out["credential"] = token
	out["agent"] = ag
	reply(w, 201, out)
}
func (a *App) membersRotateExternal(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	i := h.agentIdx(r.PathValue("id"))
	if i < 0 || h.ws.Agents[i].Runtime != "external" || h.ws.Agents[i].Archived {
		fail(w, 404, "外部 Agent 不存在")
		return
	}
	token := memberToken()
	if e := h.setExternalKey(r.PathValue("id"), token); e != nil {
		fail(w, 500, "无法保存接入凭据")
		return
	}
	reply(w, 200, map[string]string{"credential": token})
}
func (h *AgentHub) externalIdentity(r *http.Request) int {
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if token == "" {
		return -1
	}
	sum := sha256.Sum256([]byte(token))
	hash := hex.EncodeToString(sum[:])
	for aid, value := range h.externalKeys() {
		if value == hash {
			i := h.agentIdx(aid)
			if i >= 0 && h.ws.Agents[i].Enabled && !h.ws.Agents[i].Archived {
				return i
			}
		}
	}
	return -1
}
func (h *AgentHub) externalCanRead(aid, channel string) bool {
	if channel == "dm:"+aid {
		return true
	}
	ci := h.channelIdx(channel)
	if ci < 0 {
		return false
	}
	for _, m := range h.ws.Channels[ci].Members {
		if m == aid {
			return true
		}
	}
	return false
}
func (a *App) membersExternalEvents(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	i := h.externalIdentity(r)
	if i < 0 {
		fail(w, 401, "接入凭据无效")
		return
	}
	ag := &h.ws.Agents[i]
	ag.LastActive = now()
	messages := []AgentMessage{}
	after := r.URL.Query().Get("after")
	index := h.historyLocked()
	for i := range h.ws.Messages {
		m := &h.ws.Messages[i]
		if m.Created > after && !h.externalCanRead(ag.ID, m.Channel) && h.isOneTimeLocked(ag.ID, m.ID) && h.receivesMessageLocked(ag.ID, *m) {
			h.markReadLocked(m.ID, ag.ID)
			messages = append(messages, AgentMessage{ID: m.ID, Channel: m.Channel, Created: m.Created, Author: m.Author, Kind: m.Kind, Content: m.Content, NotifyOnce: []string{ag.ID}})
			continue
		}
		if m.Created > after && h.externalCanRead(ag.ID, m.Channel) && h.subscribedToMessageLocked(ag.ID, *m, index) {
			if h.needsReceiptLocked(m, ag.ID) {
				m.Readers = append(m.Readers, ag.ID)
				h.historyRevision++
			}
			messages = append(messages, *m)
		}
	}
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 200, map[string]any{"agentId": ag.ID, "messages": messages, "cursor": now()})
}
func (a *App) membersExternalMessage(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Channel string `json:"channel"`
		Thread  string `json:"thread"`
		Content string `json:"content"`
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
	i := h.externalIdentity(r)
	if i < 0 {
		fail(w, 401, "接入凭据无效")
		return
	}
	aid := h.ws.Agents[i].ID
	if !h.externalCanRead(aid, in.Channel) {
		fail(w, 403, "Agent 未加入此频道")
		return
	}
	if strings.TrimSpace(in.Content) == "" || len([]rune(in.Content)) > 20000 {
		fail(w, 400, "消息长度无效")
		return
	}
	if in.Thread != "" {
		m := h.message(in.Thread)
		if m == nil || m.Channel != in.Channel || m.Thread != "" || m.Recalled != "" {
			fail(w, 400, "话题不存在")
			return
		}
	}
	if h.ensureDMChannelLocked(in.Channel) < 0 {
		fail(w, 404, "对话不存在")
		return
	}
	msg := h.addMessageLocked(AgentMessage{Channel: in.Channel, Thread: in.Thread, Author: aid, Content: in.Content, Kind: "message", Mentions: h.parseMentions(in.Content), Timeline: in.Thread == ""})
	h.ws.Agents[i].LastActive = now()
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 201, map[string]any{"message": msg})
}

type memberRuntimeContextKey struct{}

func canonicalMemberRuntime(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "claude code", "claude":
		return "claude"
	case "codex cli", "codex":
		return "codex"
	case "deepseek harness", "deepseek api", "deepseek":
		return "deepseek"
	case "doubao cli", "doubao":
		return "doubao"
	case "hermes agent", "hermes":
		return "hermes"
	default:
		return strings.ToLower(strings.TrimSpace(value))
	}
}

func validMemberAvatarURL(value string) bool {
	return value == "" || (strings.HasPrefix(value, "/api/assets/") && !strings.Contains(value, "..") && !strings.ContainsAny(value, "?#\\") && (strings.HasSuffix(value, ".png") || strings.HasSuffix(value, ".jpg") || strings.HasSuffix(value, ".webp") || strings.HasSuffix(value, ".gif")))
}
