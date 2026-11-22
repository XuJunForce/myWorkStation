package main

import (
	"encoding/json"
	"net/http"
	"strings"
)

// Computer metadata belongs to the local workspace; runtime detection remains live.
func (a *App) computerUpdate(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name        *string `json:"name"`
		Description *string `json:"description"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384)).Decode(&in); err != nil {
		reply(w, 400, map[string]string{"error": "无效的 Computer 信息"})
		return
	}
	if in.Name != nil && (strings.TrimSpace(*in.Name) == "" || len([]rune(*in.Name)) > 100) {
		reply(w, 400, map[string]string{"error": "名称需要 1–100 个字符"})
		return
	}
	if in.Description != nil && len([]rune(*in.Description)) > 3000 {
		reply(w, 400, map[string]string{"error": "描述最多 3000 个字符"})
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
	if in.Name != nil {
		h.ws.ComputerName = strings.TrimSpace(*in.Name)
	}
	if in.Description != nil {
		h.ws.ComputerDescription = strings.TrimSpace(*in.Description)
	}
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 200, h.snapshotLocked(r))
}
