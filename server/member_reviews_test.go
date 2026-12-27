package main

import (
	"net/http"
	"strings"
	"testing"
)

func TestMemberReviewBoundaries(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	from := privateConversation(t, a, nil)
	rows := agentCall(t, a, "POST", "/api/agents/channels", map[string]any{"name": "分享给别人", "visibility": "private"}, 201).Workspace.Channels
	to := rows[len(rows)-1].ID
	portal := a.collaborationPortal(t.TempDir(), "")
	add := func(role, scope string) *http.Cookie {
		p := HumanMember{ID: id(), Name: role + "测", Role: role, Scope: scope}
		h.ws.Humans = append(h.ws.Humans, p)
		if scope != "" {
			room := h.room(scope)
			room.People = append(room.People, p.ID)
		}
		return h.newSession(p.ID)
	}
	member := add("Member", "")
	h.room(to).People = append(h.room(to).People, h.ws.Humans[len(h.ws.Humans)-1].ID)
	guest, peer := add("Guest", to), add("Server", from)
	art := h.createReview(from, "", revision{Title: "限制范围", Kind: "text", Content: "第一版正文", Author: "user"})
	h.updateRevision(art, revision{Title: art.Title, Kind: "text", Content: "第二版正文", Author: "user"})
	key := art.ID
	mid := roomFile(t, portal, "/collab/api/message", from, peer, 201)
	file := h.message(mid).Attachments[0]
	h.message(mid).ArtifactID = key
	h.message(mid).Thread = art.MessageID
	h.historyRevision++
	h.review(key).Comments = []ArtifactComment{{ID: id(), MessageID: mid, Author: "user", Attachments: []AgentAttachment{file}, Content: "图片评论", Version: 1}}
	route := "/collab/api/reviews/" + key
	fileRoute := "/collab/api/file/" + mid + "/" + file.ID
	get := func(path string, c *http.Cookie, code int) string {
		return roomHTTP(t, portal, "GET", path, nil, c, code).Body.String()
	}
	post := func(in map[string]any, c *http.Cookie, code int) { roomHTTP(t, portal, "POST", route, in, c, code) }
	get(route, nil, 401)
	get(route, member, 404)
	get(route, guest, 404)
	get(fileRoute, member, 404)
	if !strings.Contains(get(route+"?version=1", peer, 200), "第一版正文") {
		t.Fatal("missing older version")
	}
	post(map[string]any{"action": "comment", "version": 1, "content": "@user 核对第一版"}, peer, 200)
	art = h.review(key)
	if !art.Unseen || len(art.Comments) != 2 {
		t.Fatal("missing review activity")
	}
	note := art.Comments[1]
	send := "/api/agents/artifacts/" + key + "/actions"
	payload := map[string]any{"action": "send", "destination": to, "version": 2}
	agentCall(t, a, "POST", send, payload, 409)
	payload["acknowledge"] = true
	agentCall(t, a, "POST", send, payload, 200)
	body := get("/collab/api/rooms?channel="+to, member, 200)
	if strings.Contains(body, "限制范围") || !strings.Contains(body, "成果暂时不可用") {
		t.Fatal("link broadened access")
	}
	payload["scope"] = "workspace"
	agentCall(t, a, "POST", send, payload, 200)
	get(route, guest, 404)
	get(fileRoute, guest, 404)
	get(fileRoute, member, 200)
	body = get(route, member, 200)
	if strings.Contains(body, from) || strings.Contains(body, "第一版正文") || !strings.Contains(body, "核对第一版") {
		t.Fatal("wrong review projection")
	}
	resolve := map[string]any{"action": "resolve", "comment": note.ID}
	post(resolve, member, 403)
	post(resolve, peer, 200)
	post(map[string]any{"action": "comment", "content": "确认", "version": 2, "parent": note.ID}, member, 200)
	art = h.review(key)
	if art.Comments[1].Resolved != "" || art.Comments[2].Version != 1 {
		t.Fatal("reply did not reopen original version")
	}
	agentCall(t, a, "POST", send, map[string]any{"action": "scope", "scope": "channel"}, 200)
	get(route, member, 404)
	get(fileRoute, member, 404)
	agentCall(t, a, "POST", send, map[string]any{"action": "delete"}, 200)
	get(route, peer, 404)
	get(fileRoute, peer, 404)
}
