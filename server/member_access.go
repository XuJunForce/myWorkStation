package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"net/mail"
	"slices"
	"strings"
	"time"
)

type memberSession struct {
	ID      string `json:"id"`
	Expires int64  `json:"expires"`
}
type memberAccess struct {
	Parents     map[string]string            `json:"parents,omitempty"`
	Greetings   map[string]string            `json:"greetings,omitempty"`
	Credentials map[string]string            `json:"credentials,omitempty"`
	Sessions    map[string]memberSession     `json:"sessions,omitempty"`
	LastRead    map[string]map[string]string `json:"lastRead,omitempty"`
	Muted       map[string]map[string]bool   `json:"muted,omitempty"`
}

func (s *memberAccess) init() {
	if s.Credentials == nil {
		s.Credentials = map[string]string{}
	}
	if s.Sessions == nil {
		s.Sessions = map[string]memberSession{}
	}
	if s.LastRead == nil {
		s.LastRead = map[string]map[string]string{}
	}
	if s.Muted == nil {
		s.Muted = map[string]map[string]bool{}
	}
}
func tokenHash(value string) string {
	v := sha256.Sum256([]byte(value))
	return hex.EncodeToString(v[:])
}
func (h *AgentHub) human(id string) *HumanMember {
	for i := range h.ws.Humans {
		if h.ws.Humans[i].ID == id {
			return &h.ws.Humans[i]
		}
	}
	return nil
}
func (h *AgentHub) canVisit(p *HumanMember, c *AgentChannel) bool {
	if p == nil || p.Removed || c == nil || c.IsDM || c.ID == "inbox" {
		return false
	}
	if p.Scope != "" {
		return !c.Archived && p.Scope == c.ID && slices.Contains(c.People, p.ID)
	}
	if c.ID == "general" && h.ws.Preferences.HideAll && p.Role == "Member" {
		return false
	}
	return p.Role == "Owner" || p.Role == "Admin" || slices.Contains(c.People, p.ID) || (!c.Archived && c.Visibility == "public")
}
func (h *AgentHub) room(id string) *AgentChannel {
	if ci := h.channelIdx(id); ci >= 0 {
		return &h.ws.Channels[ci]
	}
	return nil
}
func (h *AgentHub) managesRoom(p *HumanMember, c *AgentChannel) bool {
	return h.canVisit(p, c) && p.Scope == "" && (p.Role == "Owner" || p.Role == "Admin" || slices.Contains(c.Managers, p.ID))
}
func (h *AgentHub) externalChannel(cid string) bool {
	for _, p := range h.ws.Humans {
		if !p.Removed && p.Scope == cid {
			return true
		}
	}
	for _, inv := range h.ws.Invitations {
		if inv.pending() && inv.Channel == cid {
			return true
		}
	}
	return false
}
func (h *AgentHub) trimMemberAccess() {
	s := &h.private.Access
	for _, v := range h.ws.Humans {
		if v.Scope == "" || v.Removed {
			continue
		}
		c := h.room(v.Scope)
		if c == nil || c.Archived || !slices.Contains(c.People, v.ID) {
			h.removeHuman(v.ID)
		} else {
			c.Visibility = "private"
		}
	}
	for i, inv := range h.ws.Invitations {
		if inv.Status != "pending" {
			continue
		}
		if !inv.pending() {
			h.ws.Invitations[i].Status = "expired"
			continue
		}
		if inv.Channel != "" {
			c := h.room(inv.Channel)
			if c == nil || c.Archived {
				h.ws.Invitations[i].Status = "revoked"
			} else {
				c.Visibility = "private"
			}
		}
	}
	for key, v := range s.Sessions {
		if v.Expires <= time.Now().Unix() {
			delete(s.Sessions, key)
		}
	}
	for i := range h.ws.Channels {
		c := &h.ws.Channels[i]
		if c.IsDM {
			continue
		}
		var remove []string
		for _, mid := range c.Managers {
			if mid != "user" && !slices.Contains(c.People, mid) && !slices.Contains(c.Members, mid) {
				remove = append(remove, mid)
			}
		}
		if len(remove) > 0 {
			c.Managers = slices.DeleteFunc(c.Managers, func(v string) bool { return slices.Contains(remove, v) })
		}
	}
}
func (h *AgentHub) removeHuman(aid string) {
	p := h.human(aid)
	if p == nil || p.Role == "Owner" || aid == "user" {
		return
	}
	p.Removed = true
	delete(h.private.Access.Parents, aid)
	if p.Role == "Server" {
		for child, server := range h.private.Access.Parents {
			if server == aid {
				h.removeHuman(child)
			}
		}
	}
	p.Email = ""
	for i := range h.ws.Channels {
		c := &h.ws.Channels[i]
		c.People = slices.DeleteFunc(c.People, func(v string) bool { return v == aid })
		c.Managers = slices.DeleteFunc(c.Managers, func(v string) bool { return v == aid })
	}
	s := &h.private.Access
	delete(s.Greetings, aid)
	delete(s.LastRead, aid)
	delete(s.Muted, aid)
	h.logoutSessions(aid)
	for k, v := range s.Credentials {
		if v == aid {
			delete(s.Credentials, k)
		}
	}
}
func (h *AgentHub) logoutSessions(aid string) {
	for k, v := range h.private.Access.Sessions {
		if v.ID == aid {
			delete(h.private.Access.Sessions, k)
		}
	}
}
func (h *AgentHub) newLogin(aid string) string {
	s := &h.private.Access
	s.init()
	for k, v := range s.Credentials {
		if v == aid {
			delete(s.Credentials, k)
		}
	}
	h.logoutSessions(aid)
	key := memberToken()
	s.Credentials[tokenHash(key)] = aid
	return key
}
func sessionCookie(active bool, secure bool, value string) *http.Cookie {
	life := 30 * 24 * 60 * 60
	if !active {
		life = -1
	}
	return &http.Cookie{Name: "mws_collab", Path: "/collab/", Value: value, Secure: secure, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: life}
}
func (h *AgentHub) newSession(aid string) *http.Cookie {
	s := &h.private.Access
	s.init()
	var oldest string
	var count int
	for k, v := range s.Sessions {
		if v.ID == aid {
			count++
			if oldest == "" || v.Expires < s.Sessions[oldest].Expires {
				oldest = k
			}
		}
	}
	if count >= 12 {
		delete(s.Sessions, oldest)
	}
	value := memberToken()
	s.Sessions[tokenHash(value)] = memberSession{ID: aid, Expires: time.Now().Add(30 * 24 * time.Hour).Unix()}
	return sessionCookie(true, h.portalOrigin != "", value)
}
func (h *AgentHub) visitor(r *http.Request) *HumanMember {
	var id string
	if val, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer "); ok && len(val) == 64 {
		id = h.private.Access.Credentials[tokenHash(val)]
		server := h.human(id)
		if server == nil || server.Role != "Server" || server.Removed || server.Scope == "" || !h.canVisit(server, h.room(server.Scope)) {
			return nil
		}
		if other := r.Header.Get("X-Workspace-Participant"); other != "" {
			child := h.human(other)
			if h.private.Access.Parents[other] != id || child == nil || child.Role != "Remote" || child.Scope != server.Scope || !h.canVisit(child, h.room(server.Scope)) {
				return nil
			}
			return child
		}
	} else if cookie, e := r.Cookie("mws_collab"); e == nil && len(cookie.Value) == 64 {
		entry := h.private.Access.Sessions[tokenHash(cookie.Value)]
		if entry.Expires > time.Now().Unix() {
			id = entry.ID
		}
	}
	if id == "" || id == "user" {
		return nil
	}
	if p := h.human(id); p != nil && !p.Removed && p.Role != "Owner" && p.Role != "Remote" {
		return p
	}
	return nil
}
func (inv MemberInvitation) pending() bool {
	if inv.Status != "pending" {
		return false
	}
	if inv.Expires != "" {
		expires, e := time.Parse(time.RFC3339, inv.Expires)
		return e == nil && time.Now().Before(expires)
	}
	start, e := time.Parse(time.RFC3339, inv.Created)
	return e == nil && time.Now().Before(start.Add(7*24*time.Hour))
}
func (h *AgentHub) findInvitation(token string) (*MemberInvitation, bool) {
	if len(token) != 64 {
		return nil, false
	}
	if l := h.ws.InviteLink; l != nil && token == l.Token {
		if l.Expires != "" {
			if end, e := time.Parse(time.RFC3339, l.Expires); e != nil || !time.Now().Before(end) {
				return nil, false
			}
		}
		return nil, l.MaxUses == 0 || l.Uses < l.MaxUses
	}
	for i, v := range h.ws.Invitations {
		if v.Token == token && v.pending() {
			if v.Channel != "" {
				c := h.room(v.Channel)
				if c == nil || c.Archived || c.Visibility != "private" || c.IsDM {
					return nil, false
				}
			}
			return &h.ws.Invitations[i], true
		}
	}
	return nil, false
}
func (a *App) checkInvitation(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	inv, ok := h.findInvitation(r.PathValue("token"))
	if !ok {
		fail(w, 410, "邀请已失效、过期或达到使用次数")
		return
	}
	channel := ""
	server := false
	if inv != nil && inv.Channel != "" {
		channel = h.room(inv.Channel).Name
		server = inv.Server
	}
	p := h.ws.Preferences
	reply(w, 200, map[string]any{"name": firstNonEmpty(p.Name, "myWorkStation"), "avatar": p.Avatar, "emailRequired": inv != nil, "agreement": p.Agreement, "channel": channel, "server": server})
}
func (a *App) acceptInvite(w http.ResponseWriter, r *http.Request, session bool) {
	var in struct {
		Name, Email, Agreement string
		Agreed, Server         bool
	}
	if !decode(w, r, &in) {
		return
	}
	name := strings.TrimSpace(in.Name)
	if name == "" || len([]rune(name)) > 40 || strings.ContainsAny(name, "\r\n\t@") {
		fail(w, 400, "请填写 1 到 40 字的显示名，不含 @")
		return
	}
	email := strings.ToLower(strings.TrimSpace(in.Email))
	if email != "" {
		ad, err := mail.ParseAddress(email)
		if err != nil || ad.Address != email || len(email) > 254 {
			fail(w, 400, "邮箱无效")
			return
		}
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	inv, ok := h.findInvitation(r.PathValue("token"))
	if !ok {
		fail(w, 410, "邀请已失效、过期或达到使用次数")
		return
	}
	pref := h.ws.Preferences
	if pref.Agreement != "" && (!in.Agreed || in.Agreement != pref.Agreement) {
		fail(w, 409, "请阅读并接受当前版本的加入协议")
		return
	}
	if in.Server != (inv != nil && inv.Server) || in.Server && !session {
		fail(w, 400, "邀请类型不符，请在工作站的外部频道中连接")
		return
	}
	if inv != nil && email != inv.Email {
		fail(w, 400, "邮箱与邀请不匹配")
		return
	}
	for _, m := range h.ws.Humans {
		if m.Removed {
			continue
		}
		if email != "" && strings.EqualFold(m.Email, email) && (!in.Server || m.Role == "Server" && m.Scope == inv.Channel) {
			fail(w, 409, "已加入此工作区")
			return
		}
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	p := HumanMember{ID: id(), Name: name, Handle: normalizeAgentHandle(name), Role: "Member", Color: "#7d59bf", Created: now(), Email: email}
	if p.Handle == "" {
		p.Handle = "member"
	}
	// Preserve handles across renames, avoid ambiguous mentions with existing identities.
	base := p.Handle
	for n := 0; h.agentIdx(p.Handle) >= 0 || slices.ContainsFunc(h.ws.Humans, func(v HumanMember) bool { return v.Handle == p.Handle }); n++ {
		if n >= 2 {
			fail(w, 409, "请使用其他显示名")
			return
		}
		p.Handle = base + "-" + id()[:6]
	}
	if pref.Agreement != "" {
		p.AcceptedTerms = now()
	}
	if inv != nil {
		inv.Status = "accepted"
		if inv.Channel != "" {
			p.Scope = inv.Channel
			p.Role = "Guest"
			if in.Server {
				p.Role = "Server"
			}
			c := h.room(inv.Channel)
			c.People = addParticipant(c.People, p.ID)
		}
	} else {
		h.ws.InviteLink.Uses++
	}
	h.ws.Humans = append(h.ws.Humans, p)
	out := map[string]any{"member": p, "welcome": pref.Welcome}
	if session {
		out["login"] = h.newLogin(p.ID)
		if !in.Server {
			http.SetCookie(w, h.newSession(p.ID))
		}
	}
	if !h.persistRequestLocked(w) {
		return
	}
	if session && p.Scope == "" && pref.Greeter != "" {
		h.greetMember(p.ID, pref)
	}
	reply(w, 201, out)
}
func (a *App) portalAccept(w http.ResponseWriter, r *http.Request) { a.acceptInvite(w, r, true) }
func (a *App) portalLogin(w http.ResponseWriter, r *http.Request) {
	var in struct{ Key string }
	if !decode(w, r, &in) {
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	p := h.human(h.private.Access.Credentials[tokenHash(strings.TrimSpace(in.Key))])
	if p == nil || p.Removed || p.Role == "Server" || p.Role == "Remote" || p.ID == "user" || p.Role == "Owner" {
		fail(w, 401, "登录凭据已失效")
		return
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	cookie := h.newSession(p.ID)
	if h.persistRequestLocked(w) {
		http.SetCookie(w, cookie)
		reply(w, 200, map[string]string{"name": p.Name})
	}
}
func (a *App) portalLogout(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	if c, e := r.Cookie("mws_collab"); e == nil {
		delete(h.private.Access.Sessions, tokenHash(c.Value))
	}
	if h.persistRequestLocked(w) {
		http.SetCookie(w, sessionCookie(false, h.portalOrigin != "", ""))
		reply(w, 200, map[string]bool{"ok": true})
	}
}

type peopleChange struct {
	Action, Member, Channel, Name, Topic, Role string
	Enabled                                    bool
}

func (h *AgentHub) changeAccess(actor *HumanMember, in peopleChange) error {
	if actor == nil || actor.Removed || actor.Scope != "" {
		return errors.New("没有成员管理权限")
	}
	owner := actor.ID == "user" && actor.Role == "Owner"
	admin := actor.Role == "Admin" || owner
	p := h.human(in.Member)
	if p != nil && p.Removed {
		return errors.New("该成员已离开")
	}
	switch in.Action {
	case "remove", "promote", "role":
		if !admin || p == nil || p.Role == "Owner" || p.ID == actor.ID || (!owner && p.Role == "Admin") {
			return errors.New("没有此操作的权限")
		}
		switch in.Action {
		case "remove":
			h.removeHuman(p.ID)
		case "promote":
			if p.Role != "Guest" {
				return errors.New("只能提升访客")
			}
			p.Role = "Member"
			p.Scope = ""
		case "role":
			if p.Scope != "" || (in.Role != "Admin" && in.Role != "Member") {
				return errors.New("角色无效")
			}
			p.Role = in.Role
		}
		return nil
	case "create":
		name := strings.TrimSpace(in.Name)
		if name == "" || len([]rune(name)) > 40 || strings.ContainsAny(name, "#\n\r") || slices.ContainsFunc(h.ws.Channels, func(c AgentChannel) bool { return strings.EqualFold(c.Name, name) }) {
			return errors.New("频道名称无效或已存在")
		}
		c := AgentChannel{ID: id(), Name: name, Topic: clip(in.Topic, 200), Visibility: "private", People: []string{actor.ID}, Managers: []string{actor.ID, "user"}, Members: []string{}, Created: now()}
		h.ws.Channels = append(h.ws.Channels, c)
		return nil
	}
	c := h.room(in.Channel)
	if c == nil || c.IsDM || c.ID == "inbox" || !h.canVisit(actor, c) {
		return errors.New("频道不存在")
	}
	if in.Action == "add" {
		if p == nil || p.Scope != "" || p.ID == "user" || c.Archived {
			return errors.New("无法添加该成员")
		}
		c.People = addParticipant(c.People, p.ID)
		return nil
	}
	if !h.managesRoom(actor, c) {
		return errors.New("请联系频道管理员")
	}
	switch in.Action {
	case "manager":
		if in.Member == "user" || c.Archived {
			return errors.New("无法在此处调整所有者或归档频道")
		}
		if p != nil {
			if p.Scope != "" || !slices.Contains(c.People, in.Member) {
				return errors.New("仅可指定本频道正式成员")
			}
		} else if !slices.Contains(c.Members, in.Member) {
			return errors.New("成员不在频道内")
		}
		if in.Enabled {
			c.Managers = addParticipant(c.Managers, in.Member)
		} else {
			c.Managers = slices.DeleteFunc(c.Managers, func(v string) bool { return v == in.Member })
		}
	case "mentions":
		if !owner {
			return errors.New("仅工作站所有者可允许远程成员触发本机模型")
		}
		c.AllowMentions = in.Enabled
	case "kick":
		if in.Member == "user" || p == nil || p.Role == "Owner" || (!admin && p.Role == "Admin") || !slices.Contains(c.People, p.ID) {
			return errors.New("请选择频道成员")
		}
		if p.Scope != "" {
			h.removeHuman(p.ID)
		} else {
			c.People = slices.DeleteFunc(c.People, func(v string) bool { return v == p.ID })
			c.Managers = slices.DeleteFunc(c.Managers, func(v string) bool { return v == p.ID })
		}
	case "edit":
		name := strings.TrimSpace(in.Name)
		if c.ID == "general" || name == "" || len([]rune(name)) > 40 || strings.ContainsAny(name, "#\r\n") || slices.ContainsFunc(h.ws.Channels, func(v AgentChannel) bool { return v.ID != c.ID && strings.EqualFold(v.Name, name) }) {
			return errors.New("频道名称无效或重复")
		}
		c.Name = name
		c.Topic = clip(strings.TrimSpace(in.Topic), 200)
	case "archive":
		if c.ID == "general" {
			return errors.New("默认频道不能归档")
		}
		c.Archived = in.Enabled
	default:
		return errors.New("无效操作")
	}
	return nil
}
func (a *App) ownerAccess(w http.ResponseWriter, r *http.Request) {
	var in peopleChange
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
	if in.Action == "reset" {
		p := h.human(in.Member)
		if p == nil || p.Removed || p.Role == "Server" || p.Role == "Remote" || p.Role == "Owner" || p.ID == "user" {
			fail(w, 400, "无法重置此成员的登录凭据")
			return
		}
		key := h.newLogin(p.ID)
		if h.persistRequestLocked(w) {
			w.Header().Set("Cache-Control", "no-store")
			reply(w, 200, map[string]string{"key": key})
		}
		return
	}
	if e := h.changeAccess(h.human("user"), in); e != nil {
		fail(w, 403, e.Error())
		return
	}
	if h.persistRequestLocked(w) {
		reply(w, 200, h.snapshotLocked(r))
	}
}
