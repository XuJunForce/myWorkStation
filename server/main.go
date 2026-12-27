package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
)

type Cover struct {
	Src string  `json:"src"`
	X   float64 `json:"x"`
	Y   float64 `json:"y"`
}

type Item struct {
	// Pinned is the legacy favorites flag; TopPinned is the independent sidebar shortcut.
	TopPinned     bool            `json:"topPinned,omitempty"`
	Width         string          `json:"width,omitempty"`
	Reading       bool            `json:"reading,omitempty"`
	CatalogueOpen bool            `json:"catalogueOpen,omitempty"`
	RefsHidden    bool            `json:"refsHidden,omitempty"`
	Icon          string          `json:"icon,omitempty"`
	Cover         *Cover          `json:"cover,omitempty"`
	ID            string          `json:"id"`
	Kind          string          `json:"kind"`
	Parent        string          `json:"parent"`
	Title         string          `json:"title"`
	Content       json.RawMessage `json:"content,omitempty"`
	Text          string          `json:"text"`
	Revision      int             `json:"revision"`
	Updated       string          `json:"updated"`
	Created       string          `json:"created,omitempty"`
	Deleted       bool            `json:"deleted"`
	DeletedAt     int64           `json:"deletedAt,omitempty"`
	DeletedRoot   string          `json:"deletedRoot,omitempty"`
	Order         int64           `json:"order"`
	Pinned        bool            `json:"pinned"`
	Original      string          `json:"original,omitempty"`
	Warning       string          `json:"warning,omitempty"`
}
type State struct {
	Version            int                                     `json:"version"`
	Items              []Item                                  `json:"items"`
	History            map[string][]documentVersionSummary     `json:"history,omitempty"`
	DocumentOperations map[string]map[string]documentOperation `json:"documentOperations,omitempty"`
}
type App struct {
	libraries       *libraryManager
	dpsk            *DPSK
	mu              sync.Mutex
	root            string
	state           State
	documentUpdates chan struct{}
	monitor         *MonitorStore
	agents          *AgentHub
	bots            *AgentHub
	agec            *agecBots
	vectors         *VectorStore
	knowledge       *Knowledge
}

var validID = regexp.MustCompile(`^[a-f0-9]{32}$`)

func id() string {
	b := make([]byte, 16)
	if _, e := rand.Read(b); e != nil {
		panic(e)
	}
	return hex.EncodeToString(b)
}
func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }
func openDocumentStore(root string) (*App, error) {
	if err := os.MkdirAll(root, 0700); err != nil {
		return nil, err
	}
	a := &App{root: root, state: State{Version: 1, Items: []Item{}}}
	b, e := os.ReadFile(filepath.Join(root, "library.json"))
	if e == nil {
		if e = json.Unmarshal(b, &a.state); e != nil {
			return nil, fmt.Errorf("文档库损坏，保留文件并停止启动: %w", e)
		}
		if a.state.Version != 1 {
			return nil, errors.New("不支持的文档库版本")
		}
	} else if !os.IsNotExist(e) {
		return nil, e
	}
	// Old libraries had an alphabetic sidebar; initialize stable sibling positions.
	groups := map[string][]int{}
	for i, x := range a.state.Items {
		if !x.Deleted {
			groups[x.Parent] = append(groups[x.Parent], i)
		}
	}
	for _, indices := range groups {
		allZero := true
		for _, i := range indices {
			if a.state.Items[i].Order != 0 {
				allZero = false
			}
		}
		if allZero && len(indices) > 1 {
			sort.SliceStable(indices, func(i, j int) bool {
				x, y := a.state.Items[indices[i]], a.state.Items[indices[j]]
				if x.Kind != y.Kind {
					return x.Kind == "folder"
				}
				return x.Title < y.Title
			})
			for rank, i := range indices {
				a.state.Items[i].Order = int64(rank)
			}
		}
	}
	for _, d := range []string{"assets", "originals"} {
		if e = os.MkdirAll(filepath.Join(root, d), 0700); e != nil {
			return nil, e
		}
	}
	return a, nil
}
func openWorkspace(root string, db *workspaceDB) (*App, error) {
	a, e := openDocumentStore(root)
	if e != nil {
		return nil, e
	}
	a.dpsk = newDPSK(root)
	a.knowledge, e = newKnowledge(root)
	if e != nil {
		return nil, e
	}
	mon, e := loadMonitorStore(root, db)
	if e != nil {
		return nil, e
	}
	a.monitor = mon
	hub, e := loadAgentHub(root, db)
	if e != nil {
		return nil, e
	}
	hub.harness = a.dpsk
	a.agents = hub
	botRoot := filepath.Join(root, "bots")
	if e := os.MkdirAll(botRoot, 0700); e != nil {
		return nil, e
	}
	a.bots, e = loadHub(botRoot, db, true)
	if e != nil {
		return nil, fmt.Errorf("无法载入 Bots: %w", e)
	}
	a.bots.harness = a.dpsk
	vec, e := openVectorStore(root)
	if e != nil {
		return nil, e
	}
	a.vectors = vec
	return a, nil
}
func (a *App) persist(s State) error {
	if s.History == nil {
		s.History = a.state.History
	}
	if s.DocumentOperations == nil {
		s.DocumentOperations = a.state.DocumentOperations
	}
	var removed []string
	if len(s.Items) < len(a.state.Items) {
		s.History, removed = historyAfterPurge(a.state.Items, s.Items, s.History)
		if len(s.DocumentOperations) > 0 {
			operations := make(map[string]map[string]documentOperation, len(s.DocumentOperations))
			for _, item := range s.Items {
				if clients := s.DocumentOperations[item.ID]; clients != nil {
					operations[item.ID] = clients
				}
			}
			s.DocumentOperations = operations
		}
	}
	if e := writeLibraryFile(filepath.Join(a.root, "library.json"), s, true); e != nil {
		return e
	}
	a.state = s
	if a.documentUpdates != nil {
		close(a.documentUpdates)
		a.documentUpdates = nil
	}
	for _, key := range removed {
		if e := os.RemoveAll(a.documentHistoryDir(key)); e != nil {
			log.Printf("清理文档历史失败 (%s): %v", key, e)
		}
	}
	if k := a.knowledge; k != nil && a.root == k.root {
		select {
		case k.documentChanged <- struct{}{}:
		default:
		}
	}
	return nil
}

func writeLibraryFile(path string, value any, indent bool) error {
	f, e := os.CreateTemp(filepath.Dir(path), ".library-*")
	if e != nil {
		return e
	}
	name := f.Name()
	defer os.Remove(name)
	encoder := json.NewEncoder(f)
	if indent {
		encoder.SetIndent("", "  ")
	}
	e = encoder.Encode(value)
	if e == nil {
		e = f.Sync()
	}
	ce := f.Close()
	if e == nil {
		e = ce
	}
	if e != nil {
		return e
	}
	return os.Rename(name, path)
}
func reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, status int, s string) {
	reply(w, status, map[string]string{"error": s})
}
func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 12<<20)
	if e := json.NewDecoder(r.Body).Decode(v); e != nil {
		fail(w, 400, "请求格式错误或内容超过 12MB")
		return false
	}
	return true
}
func coversEqual(a, b *Cover) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return a.Src == b.Src && a.X == b.X && a.Y == b.Y
}

const trashRetentionSecs = 30 * 86400

func (a *App) purgeExpiredLocked() {
	cutoff := time.Now().Unix() - trashRetentionSecs
	dirty := false
	expiredRoots := map[string]bool{}
	s := State{Version: a.state.Version, Items: append([]Item{}, a.state.Items...)}
	for i := range s.Items {
		v := &s.Items[i]
		if v.Deleted && v.DeletedAt == 0 {
			if t, err := time.Parse(time.RFC3339Nano, v.Updated); err == nil {
				v.DeletedAt = t.Unix()
			} else {
				v.DeletedAt = time.Now().Unix()
			}
			dirty = true
		}
		if v.Deleted && v.DeletedAt > 0 && v.DeletedAt <= cutoff {
			expiredRoots[v.ID] = true
		}
	}
	if len(expiredRoots) > 0 {
		kept := s.Items[:0]
		for _, v := range s.Items {
			if v.Deleted && (expiredRoots[v.ID] || (v.DeletedRoot != "" && expiredRoots[v.DeletedRoot])) {
				dirty = true
				continue
			}
			kept = append(kept, v)
		}
		s.Items = kept
	}
	if dirty {
		_ = a.persist(s)
	}
}

func (a *App) items(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if r.Method == "GET" {
		a.purgeExpiredLocked()
		items := append([]Item{}, a.state.Items...)
		sort.SliceStable(items, func(i, j int) bool { return items[i].Updated > items[j].Updated })
		reply(w, 200, items)
		return
	}
	if r.Method != "POST" {
		fail(w, 405, "不支持此操作")
		return
	}
	var x Item
	if !decode(w, r, &x) {
		return
	}
	if e := a.validate(x, ""); e != nil {
		fail(w, 400, e.Error())
		return
	}
	x.ID = id()
	x.Revision = 1
	x.Updated = now()
	x.Created = x.Updated
	x.Deleted = false
	x.Order = 0
	for _, v := range a.state.Items {
		if !v.Deleted && v.Parent == x.Parent && v.Order <= x.Order {
			x.Order = v.Order - 1
		}
	}
	if x.Kind == "note" && len(x.Content) == 0 {
		x.Content = json.RawMessage(`{"type":"doc","content":[{"type":"paragraph"}]}`)
	}
	s := State{Version: 1, Items: append(append([]Item{}, a.state.Items...), x)}
	if e := a.persist(s); e != nil {
		fail(w, 500, "保存失败: "+e.Error())
		return
	}
	reply(w, 201, x)
}

// Duplicate entire folder subtrees in one atomic write; existing content is never changed.
func (a *App) duplicate(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var req struct {
		IDs       []string       `json:"ids"`
		Revisions map[string]int `json:"revisions"`
	}
	if !decode(w, r, &req) {
		return
	}
	if len(req.IDs) == 0 || len(req.IDs) > 100 {
		fail(w, 400, "请选择 1 至 100 个项目")
		return
	}
	byID := map[string]Item{}
	for _, x := range a.state.Items {
		if !x.Deleted {
			byID[x.ID] = x
		}
	}
	selected := map[string]bool{}
	for _, key := range req.IDs {
		x, ok := byID[key]
		if !ok {
			fail(w, 404, "复制的项目不存在")
			return
		}
		if req.Revisions[key] != x.Revision {
			fail(w, 409, "项目已在其他页面修改，请刷新后重试")
			return
		}
		selected[key] = true
	}
	roots := []string{}
	seen := map[string]bool{}
	for _, key := range req.IDs {
		if seen[key] {
			continue
		}
		seen[key] = true
		parent := byID[key].Parent
		covered := false
		for parent != "" {
			if selected[parent] {
				covered = true
				break
			}
			p, ok := byID[parent]
			if !ok {
				break
			}
			parent = p.Parent
		}
		if !covered {
			roots = append(roots, key)
		}
	}
	state := State{Version: a.state.Version, Items: append([]Item{}, a.state.Items...)}
	created := []string{}
	var copyTree func(string, string, bool) string
	copyTree = func(key, parent string, root bool) string {
		source := byID[key]
		x := freshDocumentCopy(source)
		x.Parent = parent
		if root {
			x.Title = duplicateTitle(source)
		}

		if root {
			x.Order = 0
			for _, v := range state.Items {
				if !v.Deleted && v.Parent == parent && v.Order <= x.Order {
					x.Order = v.Order - 1
				}
			}
		}
		state.Items = append(state.Items, x)
		children := []Item{}
		for _, v := range byID {
			if v.Parent == key {
				children = append(children, v)
			}
		}
		sort.Slice(children, func(i, j int) bool {
			if children[i].Order == children[j].Order {
				return children[i].ID < children[j].ID
			}
			return children[i].Order < children[j].Order
		})
		for _, child := range children {
			copyTree(child.ID, x.ID, false)
		}
		return x.ID
	}
	for _, key := range roots {
		created = append(created, copyTree(key, byID[key].Parent, true))
	}
	if err := a.persist(state); err != nil {
		fail(w, 500, "创建副本失败: "+err.Error())
		return
	}
	reply(w, 201, map[string]any{"items": state.Items, "created": created})
}

func (a *App) validate(x Item, self string) error {
	if x.Width != "" && x.Width != "standard" && x.Width != "wide" && x.Width != "full" {
		return errors.New("未知页宽设置")
	}
	if x.Kind != "note" && x.Kind != "folder" {
		return errors.New("未知文档类型")
	}
	if len([]rune(x.Title)) > 200 {
		return errors.New("标题最多 200 个字符")
	}
	if x.Kind == "folder" && strings.TrimSpace(x.Title) == "" {
		return errors.New("文件夹名称不能为空")
	}
	if x.Kind == "note" && len(x.Content) > 0 {
		var c map[string]any
		if json.Unmarshal(x.Content, &c) != nil || c["type"] != "doc" {
			return errors.New("文档内容格式无效")
		}
	}
	p := x.Parent
	seen := map[string]bool{self: true}
	for p != "" {
		if seen[p] {
			return errors.New("不能移动到自身或子文件夹")
		}
		seen[p] = true
		found := false
		for _, v := range a.state.Items {
			if v.ID == p && !v.Deleted && v.Kind == "folder" {
				p = v.Parent
				found = true
				break
			}
		}
		if !found {
			return errors.New("目标文件夹不存在")
		}
	}
	if x.Original != "" && !validID.MatchString(x.Original) {
		return errors.New("原文件标识无效")
	}
	return nil
}
func (a *App) item(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()
	key := r.PathValue("id")
	idx := -1
	for i, v := range a.state.Items {
		if v.ID == key {
			idx = i
			break
		}
	}
	if idx < 0 {
		fail(w, 404, "文档不存在")
		return
	}
	if r.Method == "GET" {
		reply(w, 200, a.state.Items[idx])
		return
	}
	if r.Method != "PUT" {
		fail(w, 405, "不支持此操作")
		return
	}
	var fields map[string]json.RawMessage
	limit := int64(12 << 20)
	if r.Header.Get("X-Document-Sync") == "1" {
		limit = 25 << 20 // A sync request includes both the base and edited fields.
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	if err := json.NewDecoder(r.Body).Decode(&fields); err != nil || fields == nil {
		fail(w, 400, "请求格式错误或文档内容过大")
		return
	}
	if raw, ok := fields["sync"]; ok {
		var op documentSyncRequest
		if err := json.Unmarshal(raw, &op); err != nil {
			fail(w, 400, "文档编辑操作格式无效")
			return
		}
		delete(fields, "sync")
		a.applyDocumentOperation(w, idx, fields, op)
		return
	}
	var x Item
	raw, _ := json.Marshal(fields)
	if err := json.Unmarshal(raw, &x); err != nil {
		fail(w, 400, "请求格式错误")
		return
	}
	var code int
	var err error
	x, code, err = a.updateDocumentLocked(idx, x)
	if err != nil {
		fail(w, code, err.Error())
		return
	}
	reply(w, 200, x)
}

func (a *App) trash(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.purgeExpiredLocked()
	var req struct {
		Action    string         `json:"action"`
		IDs       []string       `json:"ids"`
		Revisions map[string]int `json:"revisions,omitempty"`
	}
	if !decode(w, r, &req) {
		return
	}
	switch req.Action {
	case "delete":
		if len(req.IDs) == 0 {
			fail(w, 400, "请选择要删除的文档或文件夹")
			return
		}
		byID := map[string]Item{}
		for _, v := range a.state.Items {
			byID[v.ID] = v
		}
		selected := map[string]bool{}
		for _, key := range req.IDs {
			v, ok := byID[key]
			if !ok {
				fail(w, 404, "文档或文件夹不存在")
				return
			}
			if v.Deleted {
				continue
			}
			if len(req.Revisions) > 0 {
				if rev, has := req.Revisions[key]; has && rev != v.Revision {
					fail(w, 409, "项目已在其他页面修改，请刷新后重试")
					return
				}
			}
			selected[key] = true
		}
		// Find the top-most selected ancestor for each selected or descendant item.
		topSelectedRoot := func(startParent string) string {
			root := ""
			p := startParent
			seen := map[string]bool{}
			for p != "" && !seen[p] {
				seen[p] = true
				if selected[p] {
					root = p
				}
				parentItem, ok := byID[p]
				if !ok || parentItem.Deleted {
					break
				}
				p = parentItem.Parent
			}
			return root
		}
		deletedAt := time.Now().Unix()
		s := State{Version: 1, Items: append([]Item{}, a.state.Items...)}
		for i := range s.Items {
			v := &s.Items[i]
			if v.Deleted {
				continue
			}
			ancRoot := topSelectedRoot(v.Parent)
			if selected[v.ID] || ancRoot != "" {
				v.Deleted = true
				v.DeletedAt = deletedAt
				v.DeletedRoot = ancRoot
				v.Revision++
			}
		}
		if e := a.persist(s); e != nil {
			fail(w, 500, "移入回收站失败: "+e.Error())
			return
		}
		reply(w, 200, map[string]any{"items": s.Items})

	case "restore":
		if len(req.IDs) == 0 {
			fail(w, 400, "请选择要恢复的文档或文件夹")
			return
		}
		s, movedToRoot, err := a.restoredStateLocked(req.IDs)
		if err != nil {
			fail(w, 404, err.Error())
			return
		}
		if e := a.persist(s); e != nil {
			fail(w, 500, "恢复失败: "+e.Error())
			return
		}
		reply(w, 200, map[string]any{"items": s.Items, "movedToRoot": movedToRoot})

	case "purge":
		if len(req.IDs) == 0 {
			fail(w, 400, "请选择要彻底删除的文档或文件夹")
			return
		}
		purgeRoots := map[string]bool{}
		for _, key := range req.IDs {
			purgeRoots[key] = true
		}
		kept := make([]Item, 0, len(a.state.Items))
		for _, v := range a.state.Items {
			if v.Deleted && (purgeRoots[v.ID] || (v.DeletedRoot != "" && purgeRoots[v.DeletedRoot])) {
				continue
			}
			kept = append(kept, v)
		}
		s := State{Version: 1, Items: kept}
		if e := a.persist(s); e != nil {
			fail(w, 500, "彻底删除失败: "+e.Error())
			return
		}
		reply(w, 200, map[string]any{"items": s.Items})

	case "empty":
		kept := make([]Item, 0, len(a.state.Items))
		for _, v := range a.state.Items {
			if !v.Deleted {
				kept = append(kept, v)
			}
		}
		s := State{Version: 1, Items: kept}
		if e := a.persist(s); e != nil {
			fail(w, 500, "清空回收站失败: "+e.Error())
			return
		}
		reply(w, 200, map[string]any{"items": s.Items})

	default:
		fail(w, 400, "未知回收站操作")
	}
}

// Atomically reparent and order a subtree without changing its descendants.
func (a *App) move(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var input struct {
		ID       string `json:"id"`
		Parent   string `json:"parent"`
		Before   string `json:"before"`
		Revision int    `json:"revision"`
	}
	if !decode(w, r, &input) {
		return
	}
	idx := -1
	for i, x := range a.state.Items {
		if x.ID == input.ID && !x.Deleted {
			idx = i
			break
		}
	}
	if idx < 0 {
		fail(w, 404, "移动的项目不存在")
		return
	}
	item := a.state.Items[idx]
	if item.Revision != input.Revision {
		fail(w, 409, "文档已在其他页面修改，请刷新后重试移动")
		return
	}
	item.Parent = input.Parent
	if e := a.validate(item, item.ID); e != nil {
		fail(w, 400, e.Error())
		return
	}
	indices := []int{}
	for i, x := range a.state.Items {
		if i != idx && !x.Deleted && x.Parent == input.Parent {
			indices = append(indices, i)
		}
	}
	sort.SliceStable(indices, func(i, j int) bool {
		x, y := a.state.Items[indices[i]], a.state.Items[indices[j]]
		if x.Order == y.Order {
			return x.ID < y.ID
		}
		return x.Order < y.Order
	})
	at := len(indices)
	if input.Before != "" {
		at = -1
		for j, i := range indices {
			if a.state.Items[i].ID == input.Before {
				at = j
				break
			}
		}
		if at < 0 {
			fail(w, 400, "插入位置已变更，请重试")
			return
		}
	}
	indices = append(indices, 0)
	copy(indices[at+1:], indices[at:])
	indices[at] = idx
	next := State{Version: 1, Items: append([]Item{}, a.state.Items...)}
	item.Revision++
	item.Updated = now()
	next.Items[idx] = item
	for rank, i := range indices {
		next.Items[i].Order = int64(rank)
	}
	if e := a.persist(next); e != nil {
		fail(w, 500, "移动保存失败: "+e.Error())
		return
	}
	reply(w, 200, a.state.Items)
}

func (a *App) upload(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 20<<20)
	if e := r.ParseMultipartForm(20 << 20); e != nil {
		fail(w, 400, "文件过大，最大 20MB")
		return
	}
	defer r.MultipartForm.RemoveAll()
	f, h, e := r.FormFile("file")
	if e != nil {
		fail(w, 400, "请选择文件")
		return
	}
	defer f.Close()
	b, e := io.ReadAll(f)
	if e != nil {
		fail(w, 400, "无法读取文件")
		return
	}
	key := id()
	kind := r.URL.Query().Get("kind")
	if kind == "original" {
		if e = os.WriteFile(filepath.Join(a.root, "originals", key), b, 0600); e != nil {
			fail(w, 500, "原文件保存失败")
			return
		}
		reply(w, 201, map[string]string{"id": key, "url": "/api/originals/" + key, "name": h.Filename})
		return
	}
	typ := http.DetectContentType(b)
	if kind == "attachment" {
		ext := ".bin"
		switch typ {
		case "video/mp4":
			ext = ".mp4"
		case "video/webm":
			ext = ".webm"
		case "video/ogg":
			ext = ".ogv"
		}
		key += ext
		if e = os.WriteFile(filepath.Join(a.root, "assets", key), b, 0600); e != nil {
			fail(w, 500, "附件保存失败")
			return
		}
		reply(w, 201, map[string]string{"url": "/api/assets/" + key, "type": typ})
		return
	}
	url, e := a.saveImage(b)
	if errors.Is(e, errUnsupportedImage) {
		fail(w, 400, e.Error())
		return
	}
	if e != nil {
		fail(w, 500, "图片保存失败")
		return
	}
	reply(w, 201, map[string]string{"url": url})
}

var errUnsupportedImage = errors.New("支持 PNG、JPEG、GIF、WebP 图片")

func (a *App) saveImage(data []byte) (string, error) {
	var ext string
	switch http.DetectContentType(data) {
	case "image/png":
		ext = ".png"
	case "image/jpeg":
		ext = ".jpg"
	case "image/gif":
		ext = ".gif"
	case "image/webp":
		ext = ".webp"
	default:
		return "", errUnsupportedImage
	}
	key := id() + ext
	if err := os.WriteFile(filepath.Join(a.root, "assets", key), data, 0600); err != nil {
		return "", err
	}
	return "/api/assets/" + key, nil
}
func (a *App) files(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" && r.Method != "HEAD" {
		fail(w, 405, "不支持此操作")
		return
	}
	key := r.PathValue("id")
	area := r.PathValue("area")
	if area != "assets" && area != "originals" {
		http.NotFound(w, r)
		return
	}
	stem := strings.TrimSuffix(key, filepath.Ext(key))
	if !validID.MatchString(stem) || (area == "originals" && !validID.MatchString(key)) {
		http.NotFound(w, r)
		return
	}
	if area == "originals" || filepath.Ext(key) == ".bin" {
		w.Header().Set("Content-Type", "application/octet-stream")
		name := "original-" + key + ".xml"
		if area == "assets" {
			name = r.URL.Query().Get("name")
			if name == "" {
				name = "attachment.bin"
			}
		}
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	}
	http.ServeFile(w, r, filepath.Join(a.root, area, key))
}
func (a *App) singleHandler(dist string) http.Handler {
	m := http.NewServeMux()
	if a.libraries != nil {
		m.HandleFunc("/api/libraries/browse", a.libraries.browseAPI)
		m.HandleFunc("/api/libraries/mkdir", a.libraries.mkdirAPI)
		m.HandleFunc("/api/libraries/system-pick", a.libraries.systemPickAPI)
		m.HandleFunc("/api/libraries", a.libraries.api)
	}
	m.HandleFunc("GET /api/dpsk", a.dpsk.status)
	m.HandleFunc("POST /api/dpsk/start", a.dpsk.start)
	m.HandleFunc("POST /api/dpsk/stop", a.dpsk.stop)
	m.HandleFunc("POST /api/dpsk/updates/check", a.dpsk.checkUpdateHTTP)
	m.HandleFunc("POST /api/dpsk/updates/install", a.dpsk.installUpdateHTTP)
	m.HandleFunc("/api/items", a.items)
	m.HandleFunc("POST /api/move", a.move)
	m.HandleFunc("POST /api/duplicate", a.duplicate)
	m.HandleFunc("POST /api/trash", a.trash)
	m.HandleFunc("/api/items/{id}", a.item)
	m.HandleFunc("GET /api/items/events", a.documentEvents)
	m.HandleFunc("GET /api/items/{id}/history", a.documentHistory)
	m.HandleFunc("GET /api/items/{id}/history/{version}", a.documentHistory)
	m.HandleFunc("POST /api/items/{id}/history/{version}/restore", a.documentHistory)
	m.HandleFunc("POST /api/upload", a.upload)
	m.HandleFunc("POST /api/upload/feishu-image", a.importFeishuImage)
	m.HandleFunc("GET /api/monitor", a.monitorGet)
	m.HandleFunc("GET /api/monitor/history", a.monitorHistory)
	m.HandleFunc("GET /api/monitor/views", a.monitorListViews)
	m.HandleFunc("POST /api/monitor/views", a.monitorCreateView)
	m.HandleFunc("DELETE /api/monitor/views/{id}", a.monitorDeleteView)
	m.HandleFunc("POST /api/monitor/sources/test", a.monitorTestSource)
	m.HandleFunc("POST /api/monitor/widgets", a.monitorCreateWidget)
	m.HandleFunc("PUT /api/monitor/widgets/{id}", a.monitorUpdateWidget)
	m.HandleFunc("DELETE /api/monitor/widgets/{id}", a.monitorDeleteWidget)
	m.HandleFunc("POST /api/monitor/groups", a.monitorCreateGroup)
	m.HandleFunc("PUT /api/monitor/groups/{id}", a.monitorUpdateGroup)
	m.HandleFunc("DELETE /api/monitor/groups/{id}", a.monitorDeleteGroup)
	m.HandleFunc("POST /api/monitor/settings", a.monitorUpdateSettings)
	a.registerCollaboration(m)
	m.HandleFunc("POST /api/bots/close-shortcut", botsCloseShortcut)
	a.registerAgecBots(m)
	m.Handle("/collab/", a.collaborationPortal(dist, ""))
	m.HandleFunc("GET /api/agents/sync", a.agentsSync)
	m.HandleFunc("GET /api/agents/search", a.agentsSearch)
	m.HandleFunc("POST /api/agents/retry-save", a.agentsRetrySave)
	m.HandleFunc("GET /api/agents", a.agentsGet)
	m.HandleFunc("PUT /api/agents/routing", a.agentsUpdateRouting)
	m.HandleFunc("GET /api/agents/members/{id}/inbox", a.agentsEventInbox)
	m.HandleFunc("POST /api/agents/members/{id}/inbox", a.agentsEventInbox)
	m.HandleFunc("GET /api/agents/runtime-models/{runtime}", a.runtimeModels)
	m.HandleFunc("PUT /api/agents/computer", a.computerUpdate)
	m.HandleFunc("POST /api/agents/messages", a.agentsPostMessage)
	m.HandleFunc("POST /api/agents/forward", a.agentsForward)
	m.HandleFunc("GET /api/agents/messages/{id}/attachments/{file}", a.agentsAttachment)
	m.HandleFunc("POST /api/agents/messages/{id}", a.agentsMessageAction)
	m.HandleFunc("POST /api/agents/channels", a.agentsCreateChannel)
	m.HandleFunc("PUT /api/agents/channels/{id}", a.agentsUpdateChannel)
	m.HandleFunc("DELETE /api/agents/channels/{id}", a.agentsDeleteChannel)
	m.HandleFunc("POST /api/agents/tasks", a.agentsCreateTask)
	m.HandleFunc("POST /api/agents/tasks/{id}", a.agentsTaskAction)
	m.HandleFunc("POST /api/agents/runs/{id}/stop", a.agentsStopRun)
	m.HandleFunc("POST /api/agents/members", a.agentsCreateAgent)
	m.HandleFunc("PUT /api/agents/humans/{id}", a.membersUpdateHuman)
	m.HandleFunc("POST /api/agents/invitations", a.membersInvite)
	m.HandleFunc("DELETE /api/agents/invitations/{id}", a.membersRevokeInvitation)
	m.HandleFunc("POST /api/agents/invite-link", a.membersUpdateLink)
	m.HandleFunc("DELETE /api/agents/invite-link", a.membersRevokeLink)
	m.HandleFunc("POST /api/agents/join/{token}", a.membersJoin)
	m.HandleFunc("POST /api/agents/external", a.membersCreateExternal)
	m.HandleFunc("GET /api/agents/members/{id}/skills", a.membersSkills)
	m.HandleFunc("POST /api/agents/external/{id}/rotate", a.membersRotateExternal)
	m.HandleFunc("GET /api/agents/external/events", a.membersExternalEvents)
	m.HandleFunc("POST /api/agents/external/messages", a.membersExternalMessage)
	m.HandleFunc("PUT /api/agents/members/{id}", a.agentsUpdateAgent)
	m.HandleFunc("DELETE /api/agents/members/{id}", a.agentsDeleteAgent)
	m.HandleFunc("POST /api/agents/members/{id}/lifecycle", a.agentsLifecycle)
	m.HandleFunc("POST /api/agents/members/{id}/memory", a.agentsAddMemory)
	m.HandleFunc("DELETE /api/agents/members/{id}/memory/{mid}", a.agentsDeleteMemory)
	m.HandleFunc("POST /api/agents/artifacts", a.agentsSaveArtifact)
	m.HandleFunc("POST /api/agents/artifacts/{id}/comments", a.agentsArtifactComment)
	m.HandleFunc("POST /api/agents/reminders", a.agentsCreateReminder)
	m.HandleFunc("DELETE /api/agents/reminders/{id}", a.agentsDeleteReminder)
	m.HandleFunc("POST /api/agents/inbox", a.agentsIngest)
	m.HandleFunc("POST /api/agents/inbox/{id}", a.agentsInboxAction)
	m.HandleFunc("/api/{area}/{id}", a.files)
	m.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		reply(w, 200, map[string]string{"status": "ok", "storage": a.root})
	})
	m.HandleFunc("GET /api/v1/health", func(w http.ResponseWriter, r *http.Request) {
		reply(w, 200, map[string]string{"status": "ok", "storage": a.root})
	})

	m.HandleFunc("GET /api/knowledge", a.knowledgeStatus)
	m.HandleFunc("POST /api/knowledge/start", a.knowledgeStart)
	m.HandleFunc("POST /api/knowledge/sync", a.knowledgeSync)
	m.HandleFunc("POST /api/knowledge/query", a.knowledgeQuery)
	m.HandleFunc("POST /api/knowledge/session", a.knowledgeSession)
	m.HandleFunc("POST /api/knowledge/context", a.knowledgeContext)

	// v1 Writing space & articles architecture
	m.HandleFunc("/api/v1/writing/articles", a.apiV1Articles)
	m.HandleFunc("/api/v1/writing/articles/{id}", a.apiV1Article)
	m.HandleFunc("GET /api/v1/writing/articles/{id}/content", a.apiV1ArticleContent)
	m.HandleFunc("GET /api/v1/writing/articles/{id}/chunks", a.apiV1ArticleChunks)
	m.HandleFunc("POST /api/v1/writing/articles/{id}/chunks/preview", a.apiV1ArticleChunksPreview)
	m.HandleFunc("POST /api/v1/writing/articles/{id}/vectorize", a.apiV1ArticleVectorize)
	m.HandleFunc("GET /api/v1/writing/articles/{id}/embeddings", a.apiV1ArticleEmbeddings)
	m.HandleFunc("DELETE /api/v1/writing/articles/{id}/embeddings", a.apiV1ArticleEmbeddings)
	m.HandleFunc("POST /api/v1/writing/articles/{id}/search", a.apiV1ArticleSearch)
	m.HandleFunc("POST /api/v1/writing/articles/{id}/restore", a.apiV1ArticleRestore)
	m.HandleFunc("POST /api/v1/writing/articles/{id}/duplicate", a.apiV1ArticleDuplicate)
	m.HandleFunc("POST /api/v1/writing/articles/{id}/move", a.apiV1ArticleMove)
	m.HandleFunc("POST /api/v1/writing/search/vector", a.apiV1WritingVectorSearch)
	m.HandleFunc("POST /api/v1/writing/search/hybrid", a.apiV1WritingHybridSearch)
	m.HandleFunc("POST /api/v1/writing/embeddings/reindex", a.apiV1WritingEmbeddingsReindex)
	m.HandleFunc("GET /api/v1/writing/embeddings/status", a.apiV1WritingEmbeddingsStatus)
	m.HandleFunc("/api/v1/writing/folders", a.apiV1WritingFolders)
	m.HandleFunc("/api/v1/writing/folders/{id}", a.apiV1WritingFolder)
	m.HandleFunc("GET /api/v1/writing/tree", a.apiV1WritingTree)

	// v1 Monitor domain aliases
	m.HandleFunc("GET /api/v1/monitor", a.monitorGet)
	m.HandleFunc("GET /api/v1/monitor/history", a.monitorHistory)
	m.HandleFunc("GET /api/v1/monitor/views", a.monitorListViews)
	m.HandleFunc("POST /api/v1/monitor/views", a.monitorCreateView)
	m.HandleFunc("DELETE /api/v1/monitor/views/{id}", a.monitorDeleteView)
	m.HandleFunc("POST /api/v1/monitor/sources/test", a.monitorTestSource)
	m.HandleFunc("POST /api/v1/monitor/widgets", a.monitorCreateWidget)
	m.HandleFunc("PUT /api/v1/monitor/widgets/{id}", a.monitorUpdateWidget)
	m.HandleFunc("DELETE /api/v1/monitor/widgets/{id}", a.monitorDeleteWidget)
	m.HandleFunc("POST /api/v1/monitor/groups", a.monitorCreateGroup)
	m.HandleFunc("PUT /api/v1/monitor/groups/{id}", a.monitorUpdateGroup)
	m.HandleFunc("DELETE /api/v1/monitor/groups/{id}", a.monitorDeleteGroup)
	m.HandleFunc("POST /api/v1/monitor/settings", a.monitorUpdateSettings)

	// v1 Multi-Agent domain aliases
	m.HandleFunc("GET /api/v1/agents/sync", a.agentsSync)
	m.HandleFunc("GET /api/v1/agents/search", a.agentsSearch)
	m.HandleFunc("POST /api/v1/agents/retry-save", a.agentsRetrySave)
	m.HandleFunc("GET /api/v1/agents", a.agentsGet)
	m.HandleFunc("PUT /api/v1/agents/routing", a.agentsUpdateRouting)
	m.HandleFunc("GET /api/v1/agents/members/{id}/inbox", a.agentsEventInbox)
	m.HandleFunc("POST /api/v1/agents/members/{id}/inbox", a.agentsEventInbox)
	m.HandleFunc("POST /api/v1/agents/messages", a.agentsPostMessage)
	m.HandleFunc("POST /api/v1/agents/forward", a.agentsForward)
	m.HandleFunc("GET /api/v1/agents/messages/{id}/attachments/{file}", a.agentsAttachment)
	m.HandleFunc("POST /api/v1/agents/messages/{id}", a.agentsMessageAction)
	m.HandleFunc("POST /api/v1/agents/channels", a.agentsCreateChannel)
	m.HandleFunc("PUT /api/v1/agents/channels/{id}", a.agentsUpdateChannel)
	m.HandleFunc("DELETE /api/v1/agents/channels/{id}", a.agentsDeleteChannel)
	m.HandleFunc("POST /api/v1/agents/tasks", a.agentsCreateTask)
	m.HandleFunc("POST /api/v1/agents/tasks/{id}", a.agentsTaskAction)
	m.HandleFunc("POST /api/v1/agents/runs/{id}/stop", a.agentsStopRun)
	m.HandleFunc("POST /api/v1/agents/members", a.agentsCreateAgent)
	m.HandleFunc("PUT /api/v1/agents/members/{id}", a.agentsUpdateAgent)
	m.HandleFunc("DELETE /api/v1/agents/members/{id}", a.agentsDeleteAgent)
	m.HandleFunc("POST /api/v1/agents/members/{id}/lifecycle", a.agentsLifecycle)
	m.HandleFunc("POST /api/v1/agents/members/{id}/memory", a.agentsAddMemory)
	m.HandleFunc("DELETE /api/v1/agents/members/{id}/memory/{mid}", a.agentsDeleteMemory)
	m.HandleFunc("POST /api/v1/agents/artifacts", a.agentsSaveArtifact)
	m.HandleFunc("POST /api/v1/agents/artifacts/{id}/comments", a.agentsArtifactComment)
	m.HandleFunc("POST /api/v1/agents/reminders", a.agentsCreateReminder)
	m.HandleFunc("DELETE /api/v1/agents/reminders/{id}", a.agentsDeleteReminder)
	m.HandleFunc("POST /api/v1/agents/inbox", a.agentsIngest)
	m.HandleFunc("POST /api/v1/agents/inbox/{id}", a.agentsInboxAction)

	fs := http.FileServer(http.Dir(dist))
	m.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			http.NotFound(w, r)
			return
		}
		cleanPath := filepath.Clean(r.URL.Path)
		target := filepath.Join(dist, cleanPath)
		info, err := os.Stat(target)
		if err == nil && !info.IsDir() {
			fs.ServeHTTP(w, r)
			return
		}
		// A stale module URL must never receive the HTML entry as JavaScript.
		if cleanPath == "/assets" || strings.HasPrefix(cleanPath, "/assets/") {
			w.Header().Set("Cache-Control", "no-store")
			http.NotFound(w, r)
			return
		}
		// Revalidate document entries so new tabs pick up the current asset names.
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFile(w, r, filepath.Join(dist, "index.html"))
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, e := net.SplitHostPort(r.Host)
		if e != nil {
			host = r.Host
		}
		if host != "127.0.0.1" && host != "localhost" && host != "::1" {
			fail(w, 403, "仅允许本机访问")
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" && origin != "http://"+r.Host { // Vite development origin is explicitly allowed.
			if origin != "http://127.0.0.1:5173" && origin != "http://localhost:5173" {
				fail(w, 403, "不允许跨站请求")
				return
			}
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; media-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src 'self' http://127.0.0.1:3080 http://localhost:3080 http://127.0.0.1:47831 http://localhost:47831; object-src 'none'; base-uri 'self'; frame-ancestors 'none'")
		if a.libraries != nil && r.Context().Value(libraryBypassKey{}) != true && documentRequest(r.URL.Path) {
			a.libraries.serveDocument(w, r)
			return
		}
		m.ServeHTTP(w, r)
	})
}
func main() {
	runManagedMode()
	addr := flag.String("addr", "127.0.0.1:47821", "本机监听地址")
	data := flag.String("data", "data", "独立文档库")
	dist := flag.String("dist", "dist", "网页构建目录")
	agentRuntime := flag.String("agents", "real", "Agent 运行时：real 调用本机 CLI，mock 为离线模拟")
	nativeBots := flag.Bool("native-bots", false, "在隔离测试中也使用完整 agec Bots")
	migrateOnly := flag.Bool("migrate-only", false, "迁移并检查 MySQL 数据后退出")
	isolatedTest := flag.Bool("isolated-test", false, "隔离测试：停用外部服务和本机监控探针")
	agentWorkdir := flag.String("agent-workdir", "", "CLI Agent 的工作目录，默认为当前目录")
	flag.Parse()
	if *nativeBots && !*isolatedTest {
		log.Fatal("-native-bots 仅供 -isolated-test 使用。正常启动默认已启用 agec Bots")
	}
	if *isolatedTest && *agentRuntime != "mock" {
		log.Fatal("-isolated-test 需要 -agents mock")
	}
	host, _, e := net.SplitHostPort(*addr)
	if e != nil || (host != "127.0.0.1" && host != "localhost" && host != "::1") {
		log.Fatal("监听地址必须为本机回环地址")
	}
	root, e := filepath.Abs(*data)
	if e != nil {
		log.Fatal(e)
	}
	// Claim the entry port before initializing any background services. A
	// duplicate launch must never start a second set of upstream processes.
	listener, e := net.Listen("tcp", *addr)
	if e != nil {
		client := &http.Client{Timeout: 2 * time.Second}
		response, err := client.Get("http://" + *addr + "/api/health")
		if err == nil {
			var health struct {
				Status  string `json:"status"`
				Storage string `json:"storage"`
			}
			decodeErr := json.NewDecoder(io.LimitReader(response.Body, 4096)).Decode(&health)
			response.Body.Close()
			if response.StatusCode == 200 && decodeErr == nil && health.Status == "ok" && health.Storage == root {
				log.Printf("工作站已在 http://%s 运行，复用现有服务", *addr)
				return
			}
		}
		log.Fatalf("工作站入口 %s 不可用：%v", *addr, e)
	}
	defer listener.Close()
	if e = os.MkdirAll(root, 0700); e != nil {
		log.Fatal(e)
	}
	lock, e := os.OpenFile(filepath.Join(root, ".lock"), os.O_CREATE|os.O_RDWR, 0600)
	if e != nil {
		log.Fatal(e)
	}
	defer lock.Close()
	if e = syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); e != nil {
		log.Fatal("文档库已由另一个服务使用")
	}
	var db *workspaceDB
	var stop func()
	if *isolatedTest {
		if _, err := os.Stat(filepath.Join(root, "mysql")); !os.IsNotExist(err) {
			log.Fatal("隔离测试必须使用独立的测试目录")
		}
	} else {
		db, stop, e = startWorkspaceDB(root)
		if e != nil {
			log.Fatal(e)
		}
		defer stop()
	}
	a, e := openWorkspace(root, db)
	if e != nil {
		if stop != nil {
			stop()
		}
		log.Fatal(e)
	}
	if *migrateOnly {
		log.Printf("数据检查完成，Agent %d，消息 %d，监控项 %d", len(a.agents.ws.Agents), len(a.agents.ws.Messages)+len(a.agents.archive), len(a.monitor.board.Widgets))
		return
	}
	if *agentRuntime == "mock" {
		a.agents.Runner = MockAgentRunner
		a.agents.offlineMode = true
		a.bots.Runner, a.bots.offlineMode = MockAgentRunner, true
	} else if *agentRuntime != "real" {
		log.Fatal("-agents 仅支持 real 或 mock")
	}
	if *agentWorkdir != "" {
		if a.agents.Workdir, e = filepath.Abs(*agentWorkdir); e != nil {
			log.Fatal(e)
		}
	}
	monitorCtx, stopMonitor := context.WithCancel(context.Background())
	defer stopMonitor()
	defer a.agents.shutdownProcesses()
	defer a.bots.shutdownProcesses()
	if *agentRuntime == "real" || *nativeBots {
		a.agec, e = startAgecBots(monitorCtx, a.bots, filepath.Join(root, "bots"))
		if e != nil {
			log.Printf("无法启动 agec Bots: %v", e)
			return
		}
		defer a.agec.close()
	}
	if !*isolatedTest {
		stopPortal, err := a.startCollaborationPortal(monitorCtx, *dist)
		if err != nil {
			log.Fatal(err)
		}
		defer stopPortal()
	}
	a.agents.recoverJobs()
	if a.agec == nil {
		a.bots.recoverJobs()
		go a.bots.runReminders(monitorCtx)
		if !*isolatedTest {
			go a.bots.runBotDeliveries(monitorCtx)
		}
	}
	go a.agents.runReminders(monitorCtx)
	go a.agents.runPush(monitorCtx)
	if !*isolatedTest {
		go a.agents.servePairedHost(monitorCtx)
	}
	if *isolatedTest {
		a.monitor.skipDefaultSources = true
		a.dpsk.repo = filepath.Join(root, "isolated-harness")
		a.knowledge.repo = filepath.Join(root, "isolated-open-webui")
		a.knowledge.apiKey = ""
	} else {
		a.knowledge.workstationURL = "http://" + *addr
		go a.knowledge.run(monitorCtx, a)
		defer a.knowledge.shutdown()
	}
	go a.monitor.runSources(monitorCtx)
	srv := &http.Server{Addr: *addr, Handler: a.handler(*dist), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second, WriteTimeout: 6 * time.Minute, IdleTimeout: 60 * time.Second}
	log.Printf("myWorkStation http://%s · 数据 %s", *addr, root)
	updatesCtx, stopUpdates := context.WithCancel(context.Background())
	if !*isolatedTest {
		if err := a.dpsk.autoStart(); err != nil {
			log.Printf("DeepSeek Harness 自动启动失败：%v", err)
		}
		a.dpsk.runUpdateScheduler(updatesCtx)
	}
	defer stopUpdates()
	shutdown := make(chan os.Signal, 1)
	signal.Notify(shutdown, os.Interrupt, syscall.SIGTERM)
	go func() { <-shutdown; stopUpdates(); a.dpsk.shutdown(); _ = srv.Close() }()
	defer func() { a.dpsk.shutdown(); a.dpsk.waitStopped() }()
	if err := srv.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Print(err)
	}
}
