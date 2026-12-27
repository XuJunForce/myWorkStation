package main

import (
	"context"
	"net/http"
	"slices"
	"strings"
)

// Local membership IDs stay on the joining workstation. A separate, random
// participant ID belongs to one connection and one room on the host.
type linkedPerson struct {
	ID    string `json:"id"`
	State string `json:"state"`
}
type participantInfo struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	State   string `json:"state"`
	Removed bool   `json:"removed"`
}
type ownerPeer struct {
	peerLabel
	Members []participantInfo `json:"members"`
}
type participantChange struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Remove bool   `json:"remove"`
}

func eligibleParticipant(p *HumanMember) bool {
	return p != nil && !p.Removed && p.Scope == "" && (p.Role == "Member" || p.Role == "Admin")
}
func (h *AgentHub) participantRooms(p *HumanMember) []peerLabel {
	rooms := []peerLabel{}
	if !eligibleParticipant(p) {
		return rooms
	}
	for _, peer := range h.private.Peers {
		if peer.Participants[p.ID].State == "active" {
			rooms = append(rooms, peer.peerLabel)
		}
	}
	slices.SortFunc(rooms, func(a, b peerLabel) int { return strings.Compare(a.Since, b.Since) })
	return rooms
}
func (h *AgentHub) authorizedParticipant(r *http.Request) string {
	h.mu.Lock()
	defer h.mu.Unlock()
	p := h.visitor(r)
	if !eligibleParticipant(p) {
		return ""
	}
	person := h.private.Peers[r.PathValue("peer")].Participants[p.ID]
	if person.State != "active" {
		return ""
	}
	return person.ID
}
func (a *App) sharedPeerRequest(w http.ResponseWriter, r *http.Request) {
	id := a.agents.authorizedParticipant(r)
	if id == "" {
		fail(w, 403, "此频道未与你共享或登录已过期")
		return
	}
	// Do not accept a client-supplied actor, proxy arbitrary paths or reuse the
	// browser's cookies. Only the allowlisted operations enter this handler.
	a.forwardPeer(w, r, id)
}

// Save the access change before network I/O. Lost responses can be retried
// with the same participant ID. Removal disables local access even if offline.
func (h *AgentHub) stageParticipant(w http.ResponseWriter, pid, member string, adding bool) (linkedWorkspace, participantChange, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	peer, ok := h.private.Peers[pid]
	part, exists := peer.Participants[member]
	p := h.human(member)
	if !ok || p == nil || adding && !eligibleParticipant(p) || !adding && !exists {
		fail(w, 403, "请选择本工作区的正式成员和已连接的频道")
		return peer, participantChange{}, false
	}
	if adding && exists && part.State != "joining" {
		fail(w, 409, "请先完成之前的共享变更")
		return peer, participantChange{}, false
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return peer, participantChange{}, false
	}
	defer finish()
	if !exists {
		part.ID = id()
	}
	change := participantChange{ID: part.ID, Remove: !adding}
	if adding {
		part.State = "joining"
		change.Name = p.Name
	} else {
		part.State = "leaving"
	}
	if peer.Participants == nil {
		peer.Participants = map[string]linkedPerson{}
	}
	peer.Participants[member] = part
	h.private.Peers[pid] = peer
	return peer, change, h.persistRequestLocked(w)
}
func (h *AgentHub) shareWithMember(ctx context.Context, w http.ResponseWriter, pid, member string, adding bool) {
	peer, change, ok := h.stageParticipant(w, pid, member, adding)
	if !ok {
		return
	}
	var result struct{ OK bool }
	err := h.serviceJSON(ctx, peer.Origin, peer.Credential, "/collab/api/participants", change, &result)
	// Once the hosting side has cut off the server, removing locally is safe.
	if !(change.Remove && (err == serviceFailure(410) || err == serviceFailure(401))) && (err != nil || !result.OK) {
		fail(w, 502, "本机访问已关闭。对方尚未确认变更，请刷新后重试。")
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	current, ok := h.private.Peers[pid]
	part := current.Participants[member]
	if !ok || part.ID != change.ID || adding && (part.State != "joining" || !eligibleParticipant(h.human(member))) || !adding && part.State != "leaving" {
		fail(w, 409, "连接或成员状态已变更，请刷新")
		return
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	if adding {
		part.State = "active"
		current.Participants[member] = part
	} else {
		delete(current.Participants, member)
	}
	if h.persistRequestLocked(w) {
		h.peersSnapshot(w)
	}
}

func (a *App) peerParticipants(w http.ResponseWriter, r *http.Request) {
	var change participantChange
	if !decode(w, r, &change) {
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	server := h.visitor(r)
	if server == nil {
		fail(w, 401, "连接已撤销")
		return
	}
	if server.Role != "Server" || server.Scope == "" || !h.canVisit(server, h.room(server.Scope)) {
		fail(w, 403, "仅连接的工作站可添加自己的成员")
		return
	}
	if len(change.ID) != 32 || strings.Trim(change.ID, "0123456789abcdef") != "" {
		fail(w, 400, "无效的成员标识")
		return
	}
	parent := h.private.Access.Parents[change.ID]
	existing := h.human(change.ID)
	if existing != nil && !existing.Removed && (parent != server.ID || existing.Role != "Remote" || existing.Scope != server.Scope) {
		fail(w, 403, "该成员不属于你的工作站")
		return
	}
	if change.Remove && (existing == nil || existing.Removed) || !change.Remove && existing != nil && !existing.Removed {
		reply(w, 200, map[string]bool{"ok": true})
		return
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	if change.Remove {
		h.removeHuman(change.ID)
	} else {
		name := strings.TrimSpace(change.Name)
		if existing != nil || h.agentIdx(change.ID) >= 0 || name == "" || len([]rune(name)) > 40 || strings.ContainsAny(name, "@\r\n\t") {
			fail(w, 400, "成员标识或名称不可用")
			return
		}
		count := 0
		for _, v := range h.private.Access.Parents {
			if v == server.ID {
				count++
			}
		}
		if count >= 200 {
			fail(w, 409, "共享成员已达上限")
			return
		}
		child := HumanMember{ID: change.ID, Name: name, Role: "Remote", Scope: server.Scope, Created: now(), Description: "来自 " + server.Name, Color: "#7d59bf"}
		child.Handle = firstNonEmpty(normalizeAgentHandle(name), "member") + "-" + id()[:8]
		if h.agentIdx(child.Handle) >= 0 || slices.ContainsFunc(h.ws.Humans, func(p HumanMember) bool { return p.Handle == child.Handle }) {
			fail(w, 409, "成员名冲突，请重试")
			return
		}
		if h.private.Access.Parents == nil {
			h.private.Access.Parents = map[string]string{}
		}
		h.private.Access.Parents[child.ID] = server.ID
		room := h.room(server.Scope)
		room.People = append(room.People, child.ID)
		h.ws.Humans = append(h.ws.Humans, child)
	}
	if h.persistRequestLocked(w) {
		reply(w, 200, map[string]bool{"ok": true})
	}
}
