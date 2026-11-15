package main

import (
	"bytes"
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
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
)

type Item struct {
	// Pinned is the legacy favorites flag; TopPinned is the independent sidebar shortcut.
	TopPinned     bool            `json:"topPinned,omitempty"`
	Width         string          `json:"width,omitempty"`
	Reading       bool            `json:"reading,omitempty"`
	CatalogueOpen bool            `json:"catalogueOpen,omitempty"`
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
	Order         int64           `json:"order"`
	Pinned        bool            `json:"pinned"`
	Original      string          `json:"original,omitempty"`
	Warning       string          `json:"warning,omitempty"`
}
type State struct {
	Version int    `json:"version"`
	Items   []Item `json:"items"`
}
type App struct {
	mu      sync.Mutex
	root    string
	state   State
	monitor *MonitorStore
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
func openStore(root string) (*App, error) {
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
	mon, e := openMonitorStore(root)
	if e != nil {
		return nil, e
	}
	a.monitor = mon
	return a, nil
}
func (a *App) persist(s State) error {
	b, e := json.MarshalIndent(s, "", "  ")
	if e != nil {
		return e
	}
	f, e := os.CreateTemp(a.root, ".library-*")
	if e != nil {
		return e
	}
	name := f.Name()
	defer os.Remove(name)
	if e = f.Chmod(0600); e == nil {
		_, e = f.Write(b)
	}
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
	if e = os.Rename(name, filepath.Join(a.root, "library.json")); e != nil {
		return e
	}
	a.state = s
	return nil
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
func (a *App) items(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if r.Method == "GET" {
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
		x := source
		x.ID = id()
		x.Parent = parent
		x.Revision = 1
		x.Created = now()
		x.Updated = x.Created
		x.Pinned = false
		x.TopPinned = false
		x.Reading = false
		x.CatalogueOpen = false
		if root {
			title := strings.TrimSpace(source.Title)
			if title == "" {
				if source.Kind == "folder" {
					title = "未命名文件夹"
				} else {
					title = "未命名文档"
				}
			}
			runes := []rune(title)
			if len(runes) > 197 {
				title = string(runes[:197])
			}
			x.Title = title + " 副本"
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
	old := a.state.Items[idx]
	var x Item
	if !decode(w, r, &x) {
		return
	}
	if x.Revision != old.Revision {
		fail(w, 409, "文档已在其他页面修改。你的草稿已保留，请导出草稿后刷新。")
		return
	}
	x.ID = old.ID
	x.Kind = old.Kind
	x.Created = old.Created
	x.Order = old.Order
	if x.Parent != old.Parent {
		x.Order = 0
		for _, v := range a.state.Items {
			if !v.Deleted && v.ID != x.ID && v.Parent == x.Parent && v.Order <= x.Order {
				x.Order = v.Order - 1
			}
		}
	}
	x.Original = old.Original
	x.Warning = old.Warning
	if x.Deleted && x.Kind == "folder" {
		for _, v := range a.state.Items {
			if v.Parent == x.ID && !v.Deleted {
				fail(w, 409, "请先移走或删除文件夹中的内容")
				return
			}
		}
	}
	if old.Deleted && !x.Deleted && x.Parent != "" {
		found := false
		for _, v := range a.state.Items {
			if v.ID == x.Parent && !v.Deleted {
				found = true
			}
		}
		if !found {
			x.Parent = ""
		}
	}
	if e := a.validate(x, x.ID); e != nil {
		fail(w, 400, e.Error())
		return
	}
	x.Revision++
	x.Updated = now()
	// View preferences and organizational metadata do not modify the document file.
	var oldContent, newContent bytes.Buffer
	_ = json.Compact(&oldContent, old.Content)
	_ = json.Compact(&newContent, x.Content)
	if old.Title == x.Title && old.Text == x.Text && bytes.Equal(oldContent.Bytes(), newContent.Bytes()) && old.Deleted == x.Deleted {
		x.Updated = old.Updated
	}
	s := State{Version: 1, Items: append([]Item{}, a.state.Items...)}
	s.Items[idx] = x
	if e := a.persist(s); e != nil {
		fail(w, 500, "保存失败: "+e.Error())
		return
	}
	reply(w, 200, x)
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
	ext := ""
	switch typ {
	case "image/png":
		ext = ".png"
	case "image/jpeg":
		ext = ".jpg"
	case "image/gif":
		ext = ".gif"
	case "image/webp":
		ext = ".webp"
	default:
		fail(w, 400, "支持 PNG、JPEG、GIF、WebP 图片")
		return
	}
	key += ext
	if e = os.WriteFile(filepath.Join(a.root, "assets", key), b, 0600); e != nil {
		fail(w, 500, "图片保存失败")
		return
	}
	reply(w, 201, map[string]string{"url": "/api/assets/" + key})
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
func (a *App) handler(dist string) http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("/api/items", a.items)
	m.HandleFunc("POST /api/move", a.move)
	m.HandleFunc("POST /api/duplicate", a.duplicate)
	m.HandleFunc("/api/items/{id}", a.item)
	m.HandleFunc("POST /api/upload", a.upload)
	m.HandleFunc("GET /api/monitor", a.monitorGet)
	m.HandleFunc("POST /api/monitor/widgets", a.monitorCreateWidget)
	m.HandleFunc("PUT /api/monitor/widgets/{id}", a.monitorUpdateWidget)
	m.HandleFunc("DELETE /api/monitor/widgets/{id}", a.monitorDeleteWidget)
	m.HandleFunc("POST /api/monitor/groups", a.monitorCreateGroup)
	m.HandleFunc("PUT /api/monitor/groups/{id}", a.monitorUpdateGroup)
	m.HandleFunc("DELETE /api/monitor/groups/{id}", a.monitorDeleteGroup)
	m.HandleFunc("POST /api/monitor/settings", a.monitorUpdateSettings)
	m.HandleFunc("/api/{area}/{id}", a.files)
	m.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		reply(w, 200, map[string]string{"status": "ok", "storage": a.root})
	})
	fs := http.FileServer(http.Dir(dist))
	m.Handle("/", fs)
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
		w.Header().Set("Content-Security-Policy", "default-src 'self'; media-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'")
		m.ServeHTTP(w, r)
	})
}
func main() {
	addr := flag.String("addr", "127.0.0.1:47821", "本机监听地址")
	data := flag.String("data", "data", "独立文档库")
	dist := flag.String("dist", "dist", "网页构建目录")
	flag.Parse()
	host, _, e := net.SplitHostPort(*addr)
	if e != nil || (host != "127.0.0.1" && host != "localhost" && host != "::1") {
		log.Fatal("监听地址必须为本机回环地址")
	}
	root, e := filepath.Abs(*data)
	if e != nil {
		log.Fatal(e)
	}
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
	a, e := openStore(root)
	if e != nil {
		log.Fatal(e)
	}
	srv := &http.Server{Addr: *addr, Handler: a.handler(*dist), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second}
	log.Printf("myWorkStation http://%s · 数据 %s", *addr, root)
	log.Fatal(srv.ListenAndServe())
}
