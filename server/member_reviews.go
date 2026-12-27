package main

import (
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

// Sharing a card is never an access grant. Single-room guests and server
// connections remain restricted even when a document is workspace-wide.
func (h *AgentHub) mayReadReview(p *HumanMember, a *AgentArtifact) bool {
	if p == nil || p.Removed || a == nil || !h.reviewVisible(a) {
		return false
	}
	if h.canVisit(p, h.room(a.Channel)) {
		return true
	}
	return p.Scope == "" && p.Role != "Guest" && p.Role != "Server" && a.Scope == "workspace"
}

type roomReview struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Author  string `json:"author"`
	Updated string `json:"updated"`
	Version int    `json:"version"`
	Final   bool   `json:"final"`
	Here    bool   `json:"here"`
}

func (h *AgentHub) roomReviews(p *HumanMember, channel string) []roomReview {
	out := []roomReview{}
	for i := range h.ws.Artifacts {
		a := &h.ws.Artifacts[i]
		if !h.mayReadReview(p, a) {
			continue
		}
		out = append(out, roomReview{a.ID, a.Title, h.participantName(a.Author), a.Updated, a.Version, a.Final, a.Channel == channel})
	}
	return out
}

// The portal returns only the requested version and display names. It never
// serializes the source conversation, invitation data or a public link.
func (a *App) portalReview(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	var in struct {
		Action  string
		Title   string
		Comment string
		reviewComment
	}
	if r.Method == "POST" && !decode(w, r, &in) {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	p := h.visitor(r)
	if p == nil {
		fail(w, 401, "请重新登录")
		return
	}
	art := h.review(r.PathValue("review"))
	if !h.mayReadReview(p, art) {
		fail(w, 404, "找不到成果或你没有访问权限")
		return
	}
	if r.Method == "POST" {
		if !h.reviewOpen(art) {
			fail(w, 409, "原对话已归档")
			return
		}
		finish := h.beginMutationLocked(w)
		if finish == nil {
			return
		}
		defer finish()
		switch in.Action {
		case "resolve", "reopen":
			i := slices.IndexFunc(art.Comments, func(c ArtifactComment) bool { return c.ID == in.Comment && c.Parent == "" })
			if i < 0 {
				fail(w, 404, "评论不存在")
				return
			}
			c := &art.Comments[i]
			if c.Author != p.ID && p.Role != "Admin" {
				fail(w, 403, "只有评论发起人或管理员可以处理这条评论")
				return
			}
			c.Resolver, c.Resolved = "", ""
			if in.Action == "resolve" {
				c.Resolver = p.ID
				c.Resolved = now()
			}
		case "rename":
			if p.Scope != "" || p.Role == "Guest" || p.Role == "Server" {
				fail(w, 403, "仅工作区成员可以改名")
				return
			}
			title := strings.TrimSpace(in.Title)
			if title == "" || utf8.RuneCountInString(title) > 160 {
				fail(w, 400, "请输入 160 字以内的标题")
				return
			}
			art.Title = title
		case "comment":
			in.Content = strings.TrimSpace(in.Content)
			if in.Version < 1 || in.Content == "" || utf8.RuneCountInString(in.Content) > 4000 || !in.Point.valid() {
				fail(w, 400, "请检查版本、评论和引用位置")
				return
			}
			if in.Parent != "" {
				i := slices.IndexFunc(art.Comments, func(c ArtifactComment) bool { return c.ID == in.Parent && c.Parent == "" })
				if i < 0 {
					fail(w, 409, "评论已不存在")
					return
				}
				parent := &art.Comments[i]
				in.Point, in.Version, in.Anchor = parent.Point, parent.Version, parent.Anchor
				parent.Resolved, parent.Resolver = "", ""
			}
			rev, ok := h.revision(art, in.Version)
			if !ok {
				fail(w, 409, "该版本没有保存正文")
				return
			}
			c := ArtifactComment{ID: id(), Content: in.Content, Parent: in.Parent, Created: now(), Version: rev.Version, Author: p.ID, Anchor: clip(in.Anchor, 300), Point: in.Point}
			if c.Point != nil {
				c.Anchor = clip(c.Point.Quote, 300)
			}
			// A portal comment cannot impersonate the owner or wake local tools.
			art.Comments = append(art.Comments, c)
			if art.Followed || h.mentionsOwner(AgentMessage{Author: p.ID, Content: c.Content}) {
				art.notice(c.Created)
			}
		default:
			fail(w, 400, "此操作不可用")
			return
		}
		art.Updated = now()
		if h.persistRequestLocked(w) {
			reply(w, 200, map[string]bool{"saved": true})
		}
		return
	}
	version := 0
	if v := r.URL.Query().Get("version"); v != "" {
		n, e := strconv.Atoi(v)
		if e != nil || n < 1 {
			fail(w, 400, "请指定有效版本")
			return
		}
		version = n
	}
	rev, ok := h.revision(art, version)
	if !ok {
		fail(w, 404, "该版本没有保存正文")
		return
	}
	rev.Author = h.participantName(rev.Author)
	versions := []int{art.Version}
	if list := h.private.Reviews[art.ID]; list != nil {
		for i := len(list.Previous) - 1; i >= 0; i-- {
			versions = append(versions, list.Previous[i].Version)
		}
	}
	comments := slices.Clone(art.Comments)
	for i := range comments {
		c := &comments[i]
		c.Author = h.participantName(c.Author)
		if c.Resolver != "" {
			c.Resolver = h.participantName(c.Resolver)
		}
		if len(c.Attachments) == 0 {
			c.MessageID = ""
		}
	}
	reply(w, 200, map[string]any{"revision": rev, "versions": versions, "comments": comments, "readOnly": !h.reviewOpen(art),
		"manage": p.Scope == "" && p.Role != "Guest" && p.Role != "Server", "canResolve": reviewPermissions(art, p)})
}
func reviewPermissions(art *AgentArtifact, p *HumanMember) []string {
	rows := []string{}
	for _, c := range art.Comments {
		if c.Parent == "" && (c.Author == p.ID || p.Role == "Admin") {
			rows = append(rows, c.ID)
		}
	}
	return rows
}
