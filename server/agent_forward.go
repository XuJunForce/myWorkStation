package main

import (
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// A forwarded attachment gets a new, independent name on the same local
// volume. These files are immutable. Removing either message leaves the other
// link intact and the OS releases the bytes when the last one is removed.
func (h *AgentHub) linkForwardedFile(src AgentAttachment) (AgentAttachment, error) {
	if !validID.MatchString(src.ID) {
		return AgentAttachment{}, errors.New("invalid file reference")
	}
	original := filepath.Join(h.attachmentDir(), src.storageName())
	if info, err := os.Lstat(original); err != nil || !info.Mode().IsRegular() {
		return AgentAttachment{}, errors.New("attachment unavailable")
	}
	out := src
	out.ID = id()
	return out, os.Link(original, filepath.Join(h.attachmentDir(), out.storageName()))
}

func (a *App) agentsForward(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Messages []string `json:"messages"`
		Targets  []string `json:"targets"`
		Note     string   `json:"note"`
	}
	if !decode(w, r, &in) {
		return
	}
	in.Note = strings.TrimSpace(in.Note)
	if len(in.Messages) == 0 || len(in.Targets) == 0 || len([]rune(in.Note)) > 20000 {
		fail(w, 400, "请选择消息和转发目标，附言最多 20000 个字符")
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
	var copies []AgentAttachment
	done := false
	defer func() {
		if !done {
			h.removeAttachments(copies)
		}
	}()
	var sources []AgentMessage
	seen := map[string]bool{}
	for _, mid := range in.Messages {
		if seen[mid] {
			continue
		}
		seen[mid] = true
		m := h.message(mid)
		if m == nil || m.Recalled != "" || m.Kind != "message" || len(sources) > 0 && m.Channel != sources[0].Channel {
			fail(w, 409, "只能转发同一对话中仍可用的消息")
			return
		}
		sources = append(sources, *m)
	}
	slices.SortStableFunc(sources, func(a, b AgentMessage) int { return strings.Compare(a.Created, b.Created) })
	var destinations []string
	for _, cid := range in.Targets {
		if slices.Contains(destinations, cid) {
			continue
		}
		ci := h.ensureDMChannelLocked(cid)
		if ci < 0 {
			fail(w, 404, "找不到转发目标")
			return
		}
		ch := h.ws.Channels[ci]
		if ch.Left || ch.Archived || ch.IsDM && !h.canAccessLocked(ch.DMAgent, cid) {
			fail(w, 409, "转发目标不可用")
			return
		}
		destinations = append(destinations, cid)
	}
	for _, cid := range destinations {
		// Neither quoted mentions nor an old task command should launch a run.
		for _, src := range sources {
			m := AgentMessage{Channel: cid, Author: "user", Content: src.Content, ForwardedBy: h.authorLabel(src.Author), Timeline: true}
			for _, file := range src.Attachments {
				copy, err := h.linkForwardedFile(file)
				if err != nil {
					fail(w, 500, "无法转发附件，请检查源文件和本地存储")
					return
				}
				copies = append(copies, copy)
				m.Attachments = append(m.Attachments, copy)
			}
			h.addMessageLocked(m)
		}
		if in.Note != "" {
			h.addMessageLocked(AgentMessage{Channel: cid, Author: "user", Content: in.Note, Timeline: true})
		}
	}
	if len(copies) > 0 && syncAgentDirectory(h.attachmentDir()) != nil {
		fail(w, 500, "转发附件保存失败")
		return
	}
	if !h.persistRequestLocked(w) {
		return
	}
	done = true
	reply(w, 201, h.snapshotLocked(r))
}
