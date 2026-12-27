package main

import "net/http"

func (h *AgentHub) portalAdmin(r *http.Request) bool {
	p := h.visitor(r)
	return p != nil && p.Role == "Admin" && p.Scope == ""
}

// Administrative portal actions share the owner's validation, but cannot
// change the owner's device grants, personal preferences or export policy.
func (a *App) portalManage(w http.ResponseWriter, r *http.Request) {
	var in WorkspacePreferences
	if r.Method == "POST" && !decode(w, r, &in) {
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.portalAdmin(r) {
		fail(w, 403, "需要工作区管理员权限")
		return
	}
	prefs := &h.ws.Preferences
	if r.Method == "POST" {
		if !validateWorkspaceProfile(w, &in) {
			return
		}
		finish := h.beginMutationLocked(w)
		if finish == nil {
			return
		}
		defer finish()
		prefs.Name, prefs.Avatar, prefs.Welcome, prefs.Agreement = in.Name, in.Avatar, in.Welcome, in.Agreement
		prefs.HideAll, prefs.Introduce = in.HideAll, in.Introduce
		if !h.persistRequestLocked(w) {
			return
		}
	}
	people := []roomUser{}
	for _, p := range h.ws.Humans {
		if !p.Removed {
			people = append(people, roomUser{ID: p.ID, Name: p.Name, Handle: p.Handle, Role: p.Role})
		}
	}
	pending := []MemberInvitation{}
	for _, v := range h.ws.Invitations {
		if v.pending() {
			v.Token = ""
			pending = append(pending, v)
		}
	}
	reply(w, 200, map[string]any{
		"members": people, "pending": pending, "settings": map[string]any{"name": firstNonEmpty(prefs.Name, "myWorkStation"), "avatar": prefs.Avatar,
			"welcome": prefs.Welcome, "agreement": prefs.Agreement, "introduce": prefs.Introduce, "hideAll": prefs.HideAll}})
}
