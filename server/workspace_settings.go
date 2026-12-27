package main

import (
	"archive/zip"
	"context"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/mail"
	"net/smtp"
	"os"
	"slices"
	"strings"
	"time"
)

func validateWorkspaceProfile(w http.ResponseWriter, in *WorkspacePreferences) bool {
	in.Name = strings.TrimSpace(in.Name)
	in.Welcome = strings.TrimSpace(in.Welcome)
	in.Agreement = strings.TrimSpace(in.Agreement)
	if in.Name == "" || len([]rune(in.Name)) > 40 || strings.ContainsAny(in.Name, "\r\n") || len(in.Welcome) > 8000 || len(in.Agreement) > 30000 {
		fail(w, 400, "请检查工作区名称、欢迎词和协议长度")
		return false
	}
	if len(in.Avatar) > 16 {
		data, ok := strings.CutPrefix(in.Avatar, "data:image/png;base64,")
		img, e := base64.StdEncoding.DecodeString(data)
		if !ok || e != nil || len(img) > 100000 || http.DetectContentType(img) != "image/png" {
			fail(w, 400, "请选择不超过 100 KB 的 PNG 头像")
			return false
		}
	}
	return true
}
func (a *App) workspaceSettings(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	var in WorkspacePreferences
	if r.Method == "PUT" {
		if !decode(w, r, &in) {
			return
		}
		if !validateWorkspaceProfile(w, &in) {
			return
		}
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if r.Method == "PUT" {
		if in.Greeter != "" {
			ai := h.agentIdx(in.Greeter)
			if ai < 0 || !h.ws.Agents[ai].Enabled || h.ws.Agents[ai].Runtime != "codex" || h.ws.Agents[ai].Archived {
				fail(w, 400, "请选择可用的 Codex CLI 引导成员")
				return
			}
		}
		finish := h.beginMutationLocked(w)
		if finish == nil {
			return
		}
		defer finish()
		in.Notifications = h.ws.Preferences.Notifications
		h.ws.Preferences = in
		if !h.persistRequestLocked(w) {
			return
		}
	}
	reply(w, 200, map[string]any{"settings": h.ws.Preferences, "publicUrl": h.portalOrigin, "mail": h.mailer != nil})
}
func configuredMailer() func(string, string, string) error {
	addr := os.Getenv("MWS_SMTP_ADDR")
	from := os.Getenv("MWS_SMTP_FROM")
	host, _, e := net.SplitHostPort(addr)
	sender, err := mail.ParseAddress(from)
	if e != nil || err != nil || sender.Address != from || host == "" {
		return nil
	}
	username, password := os.Getenv("MWS_SMTP_USER"), os.Getenv("MWS_SMTP_PASSWORD")
	return func(to, name, link string) error {
		conn, e := net.DialTimeout("tcp", addr, 7*time.Second)
		if e != nil {
			return e
		}
		defer conn.Close()
		_ = conn.SetDeadline(time.Now().Add(20 * time.Second))
		c, e := smtp.NewClient(conn, host)
		if e != nil {
			return e
		}
		defer c.Close()
		if e := c.StartTLS(&tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}); e != nil {
			return e
		}
		if username != "" {
			if e := c.Auth(smtp.PlainAuth("", username, password, host)); e != nil {
				return e
			}
		}
		if e = c.Mail(from); e != nil {
			return e
		}
		if e = c.Rcpt(to); e != nil {
			return e
		}
		writer, e := c.Data()
		if e != nil {
			return e
		}
		title := mime.BEncoding.Encode("UTF-8", "邀请你加入 "+name)
		body := "你收到来自 " + name + " 的协作邀请。请使用本邮箱和以下链接加入。此链接仅供本人使用，请勿转发。\r\n\r\n" + link + "\r\n\r\n若你不认识邀请者，可忽略此邮件。"
		_, e = fmt.Fprintf(writer, "From: %s\r\nTo: %s\r\nSubject: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n%s\r\n", from, to, title, base64.StdEncoding.EncodeToString([]byte(body)))
		if e != nil {
			return e
		}
		return writer.Close()
	}
}
func (a *App) sendInvitation(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	var inv MemberInvitation
	for _, v := range h.ws.Invitations {
		if v.ID == r.PathValue("id") {
			inv = v
			break
		}
	}
	origin, sender, name := h.portalOrigin, h.mailer, firstNonEmpty(h.ws.Preferences.Name, "myWorkStation")
	h.mu.Unlock()
	if !inv.pending() {
		fail(w, 410, "邀请不可用")
		return
	}
	if origin == "" || sender == nil {
		fail(w, 409, "请先配置独立协作入口和邮件服务")
		return
	}
	var in struct{ Email string }
	if !decode(w, r, &in) {
		return
	}
	dest, e := mail.ParseAddress(inv.Email)
	if in.Email != inv.Email || e != nil || dest.Address != inv.Email || strings.ContainsAny(inv.Email, "\r\n") {
		fail(w, 400, "收件人需与此邀请一致")
		return
	}
	if e := sender(inv.Email, name, origin+"/collab/join/"+inv.Token); e != nil {
		fail(w, 502, "邮件服务未确认送达，请检查投递记录再重试")
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for i, v := range h.ws.Invitations {
		if v.ID == inv.ID {
			h.ws.Invitations[i].Delivered = now()
		}
	}
	if h.persistLocked() != nil {
		fail(w, 503, "邮件已交给发件服务，状态待保存，请勿重复发送")
		return
	}
	reply(w, 200, map[string]string{"delivery": "smtp"})
}

func (a *App) exportWorkspace(w http.ResponseWriter, r *http.Request) {
	a.downloadMessages(w, r, false)
}
func (a *App) exportPersonal(w http.ResponseWriter, r *http.Request) { a.downloadMessages(w, r, true) }
func (a *App) downloadMessages(w http.ResponseWriter, r *http.Request, personal bool) {
	h := a.agents
	h.mu.Lock()
	p := h.human("user")
	if personal {
		p = h.visitor(r)
		if p == nil || p.Role == "Server" || p.Role == "Remote" {
			h.mu.Unlock()
			fail(w, 401, "需要成员登录")
			return
		}
	}
	if p == nil {
		h.mu.Unlock()
		fail(w, 403, "没有导出权限")
		return
	}
	context := r.URL.Query().Get("context") == "1" && h.ws.Preferences.AllowContext
	files := r.URL.Query().Get("files") == "1"
	type exported struct {
		Name     string        `json:"name"`
		Messages []roomMessage `json:"messages"`
		Tasks    []roomTask    `json:"tasks"`
	}
	contents := map[string]*exported{}
	for i := range h.ws.Channels {
		c := &h.ws.Channels[i]
		if c.ID == "inbox" || c.IsDM || personal && !h.canVisit(p, c) || !personal && (c.Visibility != "public" || h.externalChannel(c.ID)) {
			continue
		}
		contents[c.ID] = &exported{Name: c.Name}
	}
	for m := range h.messagesNewestFirst() {
		v := contents[m.Channel]
		if v == nil || m.Recalled != "" || !visibleRoomMessage(m) || personal && !context && m.Author != p.ID {
			continue
		}
		v.Messages = append(v.Messages, h.roomMessageFor(p, m))
	}
	for _, t := range h.ws.Tasks {
		v := contents[t.Channel]
		if v == nil || personal && !context && t.CreatedBy != p.ID {
			continue
		}
		v.Tasks = append(v.Tasks, roomTask{t.ID, t.Number, t.Title, t.Thread, h.participantName(t.Assignee), t.Status, false})
	}
	h.mu.Unlock()
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="workspace-messages.zip"`)
	w.Header().Set("Cache-Control", "no-store")
	z := zip.NewWriter(w)
	defer z.Close()
	for cid, v := range contents {
		slices.Reverse(v.Messages)
		entry, e := z.Create("channels/" + cid + ".json")
		if e != nil {
			return
		}
		if e := json.NewEncoder(entry).Encode(v); e != nil {
			return
		}
		if !files {
			continue
		}
		for _, m := range v.Messages {
			for _, file := range m.Files {
				if !validID.MatchString(file.ID) {
					continue
				}
				f, e := os.OpenInRoot(h.attachmentDir(), file.storageName())
				if e != nil {
					continue
				}
				dst, e := z.Create("files/" + file.storageName())
				if e == nil {
					_, e = io.Copy(dst, f)
				}
				_ = f.Close()
				if e != nil {
					return
				}
			}
		}
	}
}

// A greeting has a single recipient. No work history, email or credentials
// go into the prompt and the response never enters a public channel.
func (h *AgentHub) greetMember(aid string, pref WorkspacePreferences) {
	i := h.agentIdx(pref.Greeter)
	if i < 0 || h.ws.Agents[i].Archived || !h.ws.Agents[i].Enabled || h.ws.Agents[i].Runtime != "codex" || h.offlineMode {
		return
	}
	ag := h.ws.Agents[i]
	ag.Env = nil
	ag.RuntimeCommand = ""
	h.running.Add(1)
	go func() {
		defer h.running.Done()
		start := time.Now()
		tr := AgentTrace{Action: "welcome", Actor: ag.ID, Model: ag.Model, Runtime: ag.Runtime, Reason: "新成员专属问候"}
		ctx, cancel := context.WithTimeout(context.WithValue(context.Background(), restrictedRunKey{}, true), 90*time.Second)
		defer cancel()
		ctx = context.WithValue(ctx, agentRunTraceKey{}, &tr)
		greeting, e := h.executeOnComputer(ctx, ag, fmt.Sprintf("你是工作站的 %s。请用一句中文欢迎刚加入的新成员，并建议先打开频道阅读消息。不使用工具，不执行任何操作。欢迎词仅作参考：%q", ag.Name, clip(pref.Welcome, 550)))
		h.mu.Lock()
		defer h.mu.Unlock()
		member := h.human(aid)
		i := h.agentIdx(ag.ID)
		if i < 0 || !h.ws.Agents[i].Enabled || h.ws.Agents[i].Generation != ag.Generation || member == nil || member.Removed || h.ws.Preferences.Greeter != ag.ID {
			return
		}
		if e == nil {
			if h.private.Access.Greetings == nil {
				h.private.Access.Greetings = map[string]string{}
			}
			if body := turnDirectives(greeting, true).body; body != "" {
				h.private.Access.Greetings[aid] = ag.Name + " · " + clip(body, 700)
			}
		} else {
			tr.Error = agentFailureHint(e.Error())
		}
		tr.DurationMs = time.Since(start).Milliseconds()
		h.traceLocked(tr)
		_ = h.persistLocked()
	}()
}
