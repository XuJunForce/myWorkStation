package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func roomHTTP(t *testing.T, handler http.Handler, method, route string, in any, cookie *http.Cookie, want int) *httptest.ResponseRecorder {
	t.Helper()
	b, _ := json.Marshal(in)
	r := httptest.NewRequest(method, "http://127.0.0.1:47821"+route, bytes.NewReader(b))
	r.Header.Set("Content-Type", "application/json")
	if cookie != nil {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	if w.Code != want {
		t.Fatalf("%s %s...: want %d got %d %s", method, clip(route, 30), want, w.Code, clip(w.Body.String(), 200))
	}
	return w
}
func roomFile(t *testing.T, handler http.Handler, route, ch string, cookie *http.Cookie, want int) string {
	t.Helper()
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	body, _ := json.Marshal(postAgentMessage{Channel: ch, Content: "这份文件", Timeline: true})
	if err := writer.WriteField("message", string(body)); err != nil {
		t.Fatal(err)
	}
	p, err := writer.CreateFormFile("file", "文稿.txt")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = p.Write([]byte("附件来自协作成员"))
	_ = writer.Close()
	req := httptest.NewRequest("POST", "http://127.0.0.1:47821"+route, &buf)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	if cookie != nil {
		req.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, req)
	if w.Code != want {
		t.Fatalf("%s response %d %s", route, w.Code, clip(w.Body.String(), 180))
	}
	var out struct{ ID string }
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return out.ID
}
func roomInvite(t *testing.T, a *App, channel, email string, server bool) MemberInvitation {
	t.Helper()
	result := agentCall(t, a, "POST", "/api/agents/invitations", map[string]any{"emails": []string{email}, "channel": channel, "server": server}, 201)
	return result.Workspace.Invitations[len(result.Workspace.Invitations)-1]
}
func TestMemberRoomBoundariesAndSessions(t *testing.T) {
	a, root := agentApp(t)
	h := a.agents
	c := privateConversation(t, a, []string{})
	other := agentCall(t, a, "POST", "/api/agents/channels", map[string]any{"name": "另一个私密频道", "visibility": "private"}, 201).Workspace.Channels
	hidden := other[len(other)-1].ID
	portal := a.collaborationPortal(t.TempDir(), "")
	for _, path := range []string{"/", "/api/agents", "/api/agents/settings", "/api/agents/applications", "/api/items", "/api/assets/private.png", "/collab/peer/anything", "/collab/api/settings"} {
		roomHTTP(t, portal, "GET", path, nil, nil, 404)
	}
	roomHTTP(t, portal, "GET", "/collab/api/rooms", nil, nil, 401)
	h.ws.Preferences = WorkspacePreferences{Agreement: "先阅读", Welcome: "你好"}
	inv := roomInvite(t, a, c, "guest@example.org", false)
	expiry, _ := time.Parse(time.RFC3339, inv.Expires)
	if d := time.Until(expiry); d > 14*24*time.Hour || d < 13*24*time.Hour {
		t.Fatal("guest expiry")
	}
	join := func(v MemberInvitation, want int) (HumanMember, *http.Cookie, string) {
		t.Helper()
		url := "/collab/api/invite/" + v.Token
		args := map[string]any{"email": v.Email, "name": "体验", "agreed": true, "agreement": "先阅读"}
		w := roomHTTP(t, portal, "POST", url, args, nil, want)
		if want != 201 {
			return HumanMember{}, nil, ""
		}
		var out struct {
			Member HumanMember
			Login  string
		}
		if e := json.Unmarshal(w.Body.Bytes(), &out); e != nil {
			t.Fatal(e)
		}
		cookie := w.Result().Cookies()[0]
		if !cookie.HttpOnly || cookie.Path != "/collab/" || cookie.SameSite != http.SameSiteStrictMode || len(out.Login) != 64 {
			t.Fatal("invalid session")
		}
		return out.Member, cookie, out.Login
	}
	roomHTTP(t, portal, "POST", "/collab/api/invite/"+inv.Token, map[string]string{"name": "体验", "email": inv.Email}, nil, 409)
	roomHTTP(t, portal, "POST", "/collab/api/invite/"+inv.Token, map[string]any{"name": "体验", "email": "bad@example.org", "agreed": true, "agreement": "先阅读"}, nil, 400)
	p, cookie, key := join(inv, 201)
	join(inv, 410)
	if p.Role != "Guest" || p.Scope != c {
		t.Fatal("guest scope")
	}
	fresh, e := openAgentHub(root)
	if e != nil {
		t.Fatal(e)
	}
	freshPortal := (&App{agents: fresh}).collaborationPortal(t.TempDir(), "")
	roomHTTP(t, freshPortal, "GET", "/collab/api/rooms", nil, cookie, 200)
	roomHTTP(t, portal, "GET", "/collab/api/rooms?channel="+hidden, nil, cookie, 403)
	roomHTTP(t, portal, "POST", "/collab/api/change", map[string]any{"action": "role", "member": p.ID, "role": "Admin"}, cookie, 403)
	roomHTTP(t, portal, "POST", "/collab/api/change", map[string]any{"action": "manager", "member": p.ID, "channel": c, "enabled": true}, cookie, 403)
	roomHTTP(t, portal, "POST", "/collab/api/change", map[string]string{"action": "create", "name": "不能创建"}, cookie, 403)
	mid := roomFile(t, portal, "/collab/api/message", c, cookie, 201)
	file := h.message(mid).Attachments[0]
	attachment := "/collab/api/file/" + mid + "/" + file.ID
	w := roomHTTP(t, portal, "GET", attachment, nil, cookie, 200)
	if w.Body.String() != "附件来自协作成员" {
		t.Fatal("file body")
	}
	roomFile(t, portal, "/collab/api/message", hidden, cookie, 403)
	hiddenPost := h.addMessageLocked(AgentMessage{Channel: hidden, Content: "其他私密文字", Author: "user", Attachments: []AgentAttachment{file}})
	roomHTTP(t, portal, "GET", "/collab/api/file/"+hiddenPost.ID+"/"+file.ID, nil, cookie, 404)
	roomHTTP(t, portal, "POST", "/collab/api/message", map[string]string{"channel": c, "thread": hiddenPost.ID, "content": "越权回复"}, cookie, 400)
	invited := roomInvite(t, a, "", "member@example.org", false)
	expiry, _ = time.Parse(time.RFC3339, invited.Expires)
	if d := time.Until(expiry); d > 7*24*time.Hour || d < 6*24*time.Hour {
		t.Fatal("member expiry")
	}
	member, auth, _ := join(invited, 201)
	admin := func(action string, p HumanMember, on bool) {
		agentCall(t, a, "POST", "/api/agents/access", peopleChange{Action: action, Member: p.ID, Channel: c, Enabled: on}, 200)
	}
	admin("add", member, true)
	edit := map[string]string{"action": "edit", "channel": c, "name": "验收进度"}
	roomHTTP(t, portal, "POST", "/collab/api/change", edit, auth, 403)
	admin("manager", member, true)
	roomHTTP(t, portal, "POST", "/collab/api/change", edit, auth, 200)
	if h.room(c).Name != "验收进度" {
		t.Fatal("room change")
	}
	edit["channel"] = hidden
	roomHTTP(t, portal, "POST", "/collab/api/change", edit, auth, 403)
	for _, field := range []string{"其他私密文字", hidden, "member@example.org", "guest@example.org", "directory", "env", "persona", key, cookie.Value} {
		if strings.Contains(roomHTTP(t, portal, "GET", "/collab/api/rooms", nil, cookie, 200).Body.String(), field) {
			t.Fatal("private data in projection")
		}
	}
	agentCall(t, a, "PUT", "/api/agents/channels/"+c, map[string]string{"visibility": "public"}, 409)
	roomHTTP(t, portal, "POST", "/collab/api/change", map[string]any{"action": "archive", "channel": c, "enabled": true}, auth, 200)
	roomHTTP(t, portal, "GET", attachment, nil, cookie, 404)
	roomHTTP(t, portal, "POST", "/collab/api/login", map[string]string{"key": key}, nil, 401)
	expired := roomInvite(t, a, "", "expired@example.org", false)
	h.ws.Invitations[len(h.ws.Invitations)-1].Expires = time.Now().UTC().Add(-time.Hour).Format(time.RFC3339)
	join(expired, 410)
}
func TestRoomPeerEndToEnd(t *testing.T) {
	host, _ := agentApp(t)
	peer, root := agentApp(t)
	ch := privateConversation(t, host, []string{})
	other := host.agents.addMessageLocked(AgentMessage{Channel: "general", Author: "user", Content: "仅在托管方可见"})
	host.agents.addMessageLocked(AgentMessage{Channel: ch, Author: "user", Content: "接入以前的对话", Kind: "message"})
	inv := roomInvite(t, host, ch, "peer@example.org", true)
	remote := httptest.NewTLSServer(host.collaborationPortal(t.TempDir(), ""))
	defer remote.Close()
	peer.agents.integrationTransport = loopbackClient(remote)
	h := peer.handler(t.TempDir())
	base := "/api/agents/peers"
	action := map[string]any{"action": "inspect", "url": "https://rooms.example.org/collab/join/" + inv.Token}
	res := roomHTTP(t, h, "POST", base, action, nil, 200)
	if !strings.Contains(res.Body.String(), "team-check") {
		t.Fatal("missing check")
	}
	action["action"] = "connect"
	action["email"] = inv.Email
	action["agreed"] = true
	res = roomHTTP(t, h, "POST", base, action, nil, 200)
	var data struct{ Peers []peerLabel }
	if json.Unmarshal(res.Body.Bytes(), &data) != nil || len(data.Peers) != 1 {
		t.Fatalf("no peer %s", res.Body.String())
	}
	pid := data.Peers[0].ID
	prefix := base + "/" + pid
	fresh, e := openAgentHub(root)
	if e != nil || len(fresh.private.Peers[pid].Credential) != 64 {
		t.Fatal("lost connection")
	}
	key := fresh.private.Peers[pid].Credential
	if strings.Contains(res.Body.String(), key) {
		t.Fatal("leaked connection secret")
	}
	w := roomHTTP(t, h, "GET", prefix+"/rooms?channel=general", nil, nil, 200)
	if strings.Contains(w.Body.String(), other.Content) || !strings.Contains(w.Body.String(), "接入以前的对话") {
		t.Fatal("room scope")
	}
	roomHTTP(t, h, "POST", prefix+"/message", map[string]any{"channel": "general", "content": "跨频道写入"}, nil, 502)
	roomHTTP(t, h, "POST", prefix+"/change", map[string]any{"action": "archive", "channel": ch}, nil, 403)
	mid := roomFile(t, h, prefix+"/message", ch, nil, 201)
	m := host.agents.message(mid)
	if m == nil || m.Channel != ch || len(m.Attachments) != 1 {
		t.Fatal("missing shared message")
	}
	w = roomHTTP(t, h, "GET", prefix+"/file/"+mid+"/"+m.Attachments[0].ID, nil, nil, 200)
	if w.Body.String() != "附件来自协作成员" {
		t.Fatal("attachment unavailable")
	}
	roomHTTP(t, h, "POST", prefix+"/message", map[string]any{"channel": ch, "content": "一起确认人数", "asTask": true}, nil, 201)
	if len(host.agents.ws.Tasks) == 0 {
		t.Fatal("task not shared")
	}
	// Two members of the other server can work independently. A visitor,
	// a member without a grant and a cross-server identity cannot impersonate them.
	portal := peer.collaborationPortal(t.TempDir(), "")
	join := func(name, mail, channel string) (HumanMember, *http.Cookie) {
		t.Helper()
		v := roomInvite(t, peer, channel, mail, false)
		res := roomHTTP(t, portal, "POST", "/collab/api/invite/"+v.Token, map[string]any{"name": name, "email": mail, "agreed": true}, nil, 201)
		var entry struct{ Member HumanMember }
		if json.Unmarshal(res.Body.Bytes(), &entry) != nil || entry.Member.ID == "" {
			t.Fatal("invalid local user")
		}
		return entry.Member, res.Result().Cookies()[0]
	}
	left, lc := join("甲", "left@example.com", "")
	right, rc := join("乙", "right@example.com", "")
	guest, gc := join("访客", "guest@example.com", privateConversation(t, peer, []string{}))
	portalPrefix := "/collab/api/peers/" + pid
	modify := func(action, mid string, code int) {
		t.Helper()
		roomHTTP(t, h, "POST", base, map[string]any{"action": action, "id": pid, "member": mid}, nil, code)
	}
	modify("include", guest.ID, 403)
	modify("include", "user", 403)
	modify("include", left.ID, 200)
	remoteLeft := peer.agents.private.Peers[pid].Participants[left.ID].ID
	if person := host.agents.human(remoteLeft); person == nil || person.Role != "Remote" || person.Email != "" || person.Scope != ch || person.ID == left.ID {
		t.Fatal("unexpected remote identity")
	}
	if !strings.Contains(roomHTTP(t, portal, "GET", "/collab/api/rooms", nil, lc, 200).Body.String(), pid) || strings.Contains(roomHTTP(t, portal, "GET", "/collab/api/rooms", nil, rc, 200).Body.String(), pid) {
		t.Fatal("shared channel visibility")
	}
	for _, cookie := range []*http.Cookie{rc, gc, nil} {
		roomHTTP(t, portal, "GET", portalPrefix+"/rooms", nil, cookie, 403)
	}
	roomHTTP(t, portal, "POST", "/collab/api/participants", map[string]any{"id": remoteLeft, "remove": true}, lc, 403)
	roomHTTP(t, portal, "POST", portalPrefix+"/ask", map[string]any{"agent": "codex"}, lc, 404)
	roomHTTP(t, portal, "POST", portalPrefix+"/change", map[string]any{"action": "archive", "channel": ch}, lc, 403)
	roomHTTP(t, portal, "POST", portalPrefix+"/change", map[string]any{"action": "mute", "channel": ch, "enabled": true}, lc, 200)
	modify("include", right.ID, 200)
	remoteRight := peer.agents.private.Peers[pid].Participants[right.ID].ID
	if !host.agents.private.Access.Muted[remoteLeft][ch] || host.agents.private.Access.Muted[remoteRight][ch] {
		t.Fatal("shared mute state")
	}
	view := roomHTTP(t, portal, "GET", portalPrefix+"/rooms", nil, lc, 200).Body.String()
	for _, hidden := range []string{key, left.Email, left.ID, "localAgents", other.Content, "linkedRooms"} {
		if strings.Contains(view, hidden) {
			t.Fatal("unsafe projection")
		}
	}
	attached := roomFile(t, portal, portalPrefix+"/message", ch, lc, 201)
	if host.agents.message(attached).Author != remoteLeft {
		t.Fatal("wrong author")
	}
	roomHTTP(t, portal, "GET", portalPrefix+"/file/"+attached+"/"+host.agents.message(attached).Attachments[0].ID, nil, rc, 200)
	roomHTTP(t, portal, "POST", portalPrefix+"/message", map[string]any{"channel": ch, "content": "接力", "thread": attached}, rc, 201)
	roomHTTP(t, portal, "POST", portalPrefix+"/change", map[string]any{"action": "read", "message": attached}, rc, 200)
	if host.agents.private.Access.LastRead[remoteLeft][ch] != "" || host.agents.private.Access.LastRead[remoteRight][ch] == "" {
		t.Fatal("read receipt shared")
	}
	fresh, e = openAgentHub(root)
	if e != nil || fresh.private.Peers[pid].Participants[left.ID].ID != remoteLeft {
		t.Fatal("participant grant lost on restart")
	}
	modify("exclude", left.ID, 200)
	roomHTTP(t, portal, "GET", portalPrefix+"/rooms", nil, lc, 403)
	if !host.agents.human(remoteLeft).Removed {
		t.Fatal("host still has removed participant")
	}
	roomHTTP(t, portal, "GET", portalPrefix+"/rooms", nil, rc, 200)
	roomHTTP(t, h, "POST", base, map[string]any{"action": "disconnect", "id": pid}, nil, 200)
	roomHTTP(t, portal, "GET", portalPrefix+"/rooms", nil, rc, 403)
	if !host.agents.human(remoteRight).Removed || len(host.agents.private.Access.Parents) > 0 {
		t.Fatal("orphaned participant")
	}
	roomHTTP(t, h, "GET", prefix+"/rooms", nil, nil, 410)
	if len(peer.agents.private.Peers) != 0 || len(host.agents.private.Access.Credentials) != 0 || host.agents.externalChannel(ch) {
		t.Fatal("disconnect incomplete")
	}
}
func TestPublicWorkspaceExport(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	ch := privateConversation(t, a, []string{})
	h.addMessageLocked(AgentMessage{Channel: ch, Author: "user", Content: "私密文案"})
	h.addMessageLocked(AgentMessage{Channel: "general", Author: "user", Content: "公开文案"})
	h.addMessageLocked(AgentMessage{Channel: "dm:codex", Author: "user", Content: "私信文案"})
	h.addMessageLocked(AgentMessage{Channel: "general", Author: "user", Content: "撤回文案", Recalled: now()})
	h.addMessageLocked(AgentMessage{Channel: "general", Author: "user", Content: "错误信息", Kind: "error"})
	w := roomHTTP(t, a.handler(t.TempDir()), "GET", "/api/agents/public-export", nil, nil, 200)
	z, e := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if e != nil {
		t.Fatal(e)
	}
	var all strings.Builder
	for _, v := range z.File {
		f, e := v.Open()
		if e != nil {
			t.Fatal(e)
		}
		_, _ = io.Copy(&all, f)
		_ = f.Close()
	}
	if !strings.Contains(all.String(), "公开文案") {
		t.Fatal("export omitted public")
	}
	for _, text := range []string{"撤回文案", "私密文案", "私信文案", "错误信息", "invitations", "credentials"} {
		if strings.Contains(all.String(), text) {
			t.Fatal("unexpected export data: " + text)
		}
	}
}

func TestMemberAdminScope(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	portal := a.collaborationPortal(t.TempDir(), "")
	p := HumanMember{ID: id(), Name: "同事", Role: "Member"}
	h.ws.Humans = append(h.ws.Humans, p)
	h.ws.Preferences.Notifications.HidePreview = true
	user := h.newSession(p.ID)
	const url = "/collab/api/manage"
	roomHTTP(t, portal, "GET", url, nil, user, 403)
	input := map[string]any{"emails": []string{"check@example.org"}}
	roomHTTP(t, portal, "POST", url+"/invite", input, user, 403)
	h.human(p.ID).Role = "Admin"
	w := roomHTTP(t, portal, "POST", url+"/invite", input, user, 201)
	token := h.ws.Invitations[len(h.ws.Invitations)-1].Token
	if !strings.Contains(w.Body.String(), token) || strings.Contains(w.Body.String(), "workspace") {
		t.Fatal("incorrect invitation projection")
	}
	w = roomHTTP(t, portal, "POST", url, map[string]any{"name": "管理演练", "welcome": "欢迎", "greeter": "unknown", "allowContext": true}, user, 200)
	if h.ws.Preferences.Greeter != "" || h.ws.Preferences.AllowContext || !h.ws.Preferences.Notifications.HidePreview || strings.Contains(w.Body.String(), token) || strings.Contains(w.Body.String(), "notifications") {
		t.Fatal("admin accessed owner preferences or credentials")
	}
	key := h.ws.Invitations[len(h.ws.Invitations)-1].ID
	roomHTTP(t, portal, "POST", url+"/revoke/"+key, map[string]any{}, user, 200)
	roomHTTP(t, portal, "GET", "/collab/api/invite/"+token, nil, nil, 410)
	h.human(p.ID).Role = "Member"
	roomHTTP(t, portal, "GET", url, nil, user, 403)
	roomHTTP(t, portal, "POST", url, map[string]any{"name": "无效"}, user, 403)
	if h.ws.Preferences.Name != "管理演练" {
		t.Fatal("stale authority")
	}
}
