package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

type libraryLocation struct {
	ID   string `json:"id"`
	Path string `json:"path"`
}
type libraryManager struct {
	mu        sync.Mutex
	base      *App
	dist      string
	locations []libraryLocation
	apps      map[string]*App
	handlers  map[string]http.Handler
	err       error
}

func (a *App) handler(dist string) http.Handler {
	l := &libraryManager{base: a, dist: dist, locations: []libraryLocation{{ID: "default", Path: a.root}}, apps: map[string]*App{"default": a}, handlers: map[string]http.Handler{}}
	b, e := os.ReadFile(filepath.Join(a.root, "libraries.json"))
	if e == nil {
		var extra []libraryLocation
		if e = json.Unmarshal(b, &extra); e == nil {
			l.locations = append(l.locations, extra...)
		}
	}
	if e != nil && !os.IsNotExist(e) {
		l.err = e
	}
	a.libraries = l
	return a.singleHandler(dist)
}
func documentRequest(p string) bool {
	for _, prefix := range []string{"/api/items", "/api/move", "/api/duplicate", "/api/trash", "/api/upload", "/api/assets/", "/api/originals/", "/api/v1/writing/"} {
		if p == strings.TrimSuffix(prefix, "/") || strings.HasPrefix(p, strings.TrimSuffix(prefix, "/")+"/") {
			return true
		}
	}
	return false
}
func libraryID(r *http.Request) string {
	if v := r.Header.Get("X-Document-Library"); v != "" {
		return v
	}
	if r.URL.Path == "/api/items/events" && r.URL.Query().Get("library") != "" {
		return r.URL.Query().Get("library")
	}
	if c, e := r.Cookie("mws-library"); e == nil && c.Value != "" {
		return c.Value
	}
	return "default"
}
func (l *libraryManager) open(key string) (*App, error) {
	var path string
	for _, v := range l.locations {
		if v.ID == key {
			path = v.Path
			break
		}
	}
	if path == "" {
		return nil, errors.New("文档库位置已移除，请刷新页面后重新选择")
	}
	// Never recreate a disconnected drive or a moved library during a read.
	if info, e := os.Stat(path); key != "default" && (e != nil || !info.IsDir()) {
		return nil, errors.New("文档库目录不可用，请检查磁盘是否已连接")
	}
	if a := l.apps[key]; a != nil {
		return a, nil
	}
	a, e := openDocumentStore(path)
	if e != nil {
		return nil, e
	}
	a.monitor, a.agents, a.dpsk, a.knowledge = l.base.monitor, l.base.agents, l.base.dpsk, l.base.knowledge
	a.vectors, e = openVectorStore(path)
	if e != nil {
		return nil, e
	}
	l.apps[key] = a
	return a, nil
}
func (l *libraryManager) serveDocument(w http.ResponseWriter, r *http.Request) {
	l.mu.Lock()
	key := libraryID(r)
	w.Header().Add("Vary", "Cookie")
	w.Header().Add("Vary", "X-Document-Library")
	a, e := l.open(key)
	var h http.Handler
	if e == nil {
		h = l.handlers[key]
		if h == nil {
			h = a.singleHandler(l.dist)
			l.handlers[key] = h
		}
	}
	l.mu.Unlock()
	if e != nil {
		fail(w, 409, e.Error())
		return
	}
	h.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), libraryBypassKey{}, true)))
}

type libraryBypassKey struct{}

func (l *libraryManager) save() error {
	b, e := json.MarshalIndent(l.locations[1:], "", "  ")
	if e != nil {
		return e
	}
	f, e := os.CreateTemp(l.base.root, ".libraries-*")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	if _, e = f.Write(b); e == nil {
		e = f.Sync()
	}
	ce := f.Close()
	if e == nil {
		e = ce
	}
	if e != nil {
		return e
	}
	return os.Rename(f.Name(), filepath.Join(l.base.root, "libraries.json"))
}
func (l *libraryManager) api(w http.ResponseWriter, r *http.Request) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.err != nil {
		fail(w, 500, "无法读取文档库位置列表，请检查 libraries.json")
		return
	}
	switch r.Method {
	case "GET":
	case "POST":
		var body struct {
			Path string `json:"path"`
		}
		if !decode(w, r, &body) {
			return
		}
		path := strings.TrimSpace(body.Path)
		if strings.HasPrefix(path, "~/") {
			home, e := os.UserHomeDir()
			if e != nil {
				fail(w, 400, e.Error())
				return
			}
			path = filepath.Join(home, path[2:])
		}
		if !filepath.IsAbs(path) {
			fail(w, 400, "请输入完整的文件夹绝对路径")
			return
		}
		path = filepath.Clean(path)
		// Adding a library requires an existing directory, avoiding accidental creation on missing volumes.
		canonical, e := filepath.EvalSymlinks(path)
		if e != nil {
			fail(w, 400, "目录不存在或不可访问，请先创建文件夹")
			return
		}
		path = canonical
		for _, v := range l.locations {
			p, _ := filepath.EvalSymlinks(v.Path)
			if p == path {
				fail(w, 409, "此文档库位置已添加")
				return
			}
		}
		if _, e := openDocumentStore(path); e != nil {
			fail(w, 400, e.Error())
			return
		}
		old := append([]libraryLocation(nil), l.locations...)
		l.locations = append(l.locations, libraryLocation{ID: id(), Path: path})
		if e = l.save(); e != nil {
			l.locations = old
			fail(w, 500, "保存文档库位置失败")
			return
		}
	case "PUT":
		var body struct {
			ID string `json:"id"`
		}
		if !decode(w, r, &body) {
			return
		}
		if _, e := l.open(body.ID); e != nil {
			fail(w, 400, e.Error())
			return
		}
		http.SetCookie(w, &http.Cookie{Name: "mws-library", Value: body.ID, Path: "/", SameSite: http.SameSiteStrictMode, MaxAge: 31536000})
		reply(w, 200, map[string]string{"active": body.ID})
		return
	case "DELETE":
		var body struct {
			ID string `json:"id"`
		}
		if !decode(w, r, &body) {
			return
		}
		if body.ID == "default" || body.ID == libraryID(r) {
			fail(w, 409, "请先切换到其他文档库；默认位置不可移除")
			return
		}
		old := l.locations
		next := []libraryLocation{}
		for _, v := range old {
			if v.ID != body.ID {
				next = append(next, v)
			}
		}
		if len(next) == len(old) {
			fail(w, 404, "文档库位置不存在")
			return
		}
		l.locations = next
		if e := l.save(); e != nil {
			l.locations = old
			fail(w, 500, "保存文档库位置失败")
			return
		}
		delete(l.handlers, body.ID)
		delete(l.apps, body.ID)
	default:
		w.Header().Set("Allow", "GET, POST, PUT, DELETE")
		fail(w, 405, "不支持的操作")
		return
	}
	active := libraryID(r)
	found := false
	for _, v := range l.locations {
		if v.ID == active {
			found = true
		}
	}
	if !found {
		active = "default"
		http.SetCookie(w, &http.Cookie{Name: "mws-library", Value: active, Path: "/", SameSite: http.SameSiteStrictMode, MaxAge: 31536000})
	}
	reply(w, 200, map[string]any{"locations": l.locations, "active": active})
}

type libraryBrowseShortcut struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Path string `json:"path"`
	Icon string `json:"icon"`
}

type libraryBrowseDisk struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Path string `json:"path"`
	Kind string `json:"kind"`
}

type libraryBrowseEntry struct {
	Name        string `json:"name"`
	Path        string `json:"path"`
	IsLibrary   bool   `json:"isLibrary"`
	HasChildren bool   `json:"hasChildren"`
	ModTime     int64  `json:"modTime"`
}

type libraryBrowseResponse struct {
	Current     string                  `json:"current"`
	Parent      string                  `json:"parent"`
	Home        string                  `json:"home"`
	Disks       []libraryBrowseDisk     `json:"disks"`
	Shortcuts   []libraryBrowseShortcut `json:"shortcuts"`
	Breadcrumbs []libraryBrowseShortcut `json:"breadcrumbs"`
	Folders     []libraryBrowseEntry    `json:"folders"`
	Files       []libraryBrowseEntry    `json:"files,omitempty"`
	CanCreate   bool                    `json:"canCreate"`
	Error       string                  `json:"error,omitempty"`
}

func getDisks() []libraryBrowseDisk {
	disks := []libraryBrowseDisk{}
	sysName := "系统根目录"
	if runtime.GOOS == "darwin" {
		sysName = "Macintosh HD"
	}
	disks = append(disks, libraryBrowseDisk{
		ID:   "system-disk",
		Name: sysName,
		Path: "/",
		Kind: "system",
	})
	if runtime.GOOS == "darwin" {
		entries, err := os.ReadDir("/Volumes")
		if err == nil {
			for _, e := range entries {
				name := e.Name()
				if strings.HasPrefix(name, ".") || name == "Recovery" || strings.HasPrefix(name, "com.apple.") {
					continue
				}
				p := filepath.Join("/Volumes", name)
				if target, err := os.Readlink(p); err == nil && (target == "/" || target == "") {
					continue
				}
				info, err := os.Stat(p)
				if err == nil && info.IsDir() {
					disks = append(disks, libraryBrowseDisk{
						ID:   "vol-" + name,
						Name: name,
						Path: p,
						Kind: "external",
					})
				}
			}
		}
	}
	return disks
}

func getShortcuts(baseRoot string) []libraryBrowseShortcut {
	list := []libraryBrowseShortcut{}
	home, err := os.UserHomeDir()
	if err == nil && home != "" {
		list = append(list, libraryBrowseShortcut{
			ID:   "home",
			Name: "个人主目录",
			Path: home,
			Icon: "home",
		})
		docs := filepath.Join(home, "Documents")
		if fi, err := os.Stat(docs); err == nil && fi.IsDir() {
			list = append(list, libraryBrowseShortcut{
				ID:   "documents",
				Name: "文稿",
				Path: docs,
				Icon: "documents",
			})
		}
		desktop := filepath.Join(home, "Desktop")
		if fi, err := os.Stat(desktop); err == nil && fi.IsDir() {
			list = append(list, libraryBrowseShortcut{
				ID:   "desktop",
				Name: "桌面",
				Path: desktop,
				Icon: "desktop",
			})
		}
		downloads := filepath.Join(home, "Downloads")
		if fi, err := os.Stat(downloads); err == nil && fi.IsDir() {
			list = append(list, libraryBrowseShortcut{
				ID:   "downloads",
				Name: "下载",
				Path: downloads,
				Icon: "downloads",
			})
		}
	}
	if fi, err := os.Stat(baseRoot); err == nil && fi.IsDir() {
		list = append(list, libraryBrowseShortcut{
			ID:   "workspace",
			Name: "工作站数据",
			Path: baseRoot,
			Icon: "workspace",
		})
	}
	return list
}

func buildBreadcrumbs(p string) []libraryBrowseShortcut {
	clean := filepath.Clean(p)
	sysName := "系统根目录"
	if runtime.GOOS == "darwin" {
		sysName = "Macintosh HD"
	}
	res := []libraryBrowseShortcut{
		{ID: "seg-root", Name: sysName, Path: "/"},
	}
	if clean == "/" {
		return res
	}
	parts := strings.Split(clean, string(filepath.Separator))
	acc := ""
	for i, part := range parts {
		if part == "" {
			continue
		}
		acc = filepath.Join(acc, part)
		if !strings.HasPrefix(acc, "/") {
			acc = "/" + acc
		}
		res = append(res, libraryBrowseShortcut{
			ID:   fmt.Sprintf("seg-%d", i),
			Name: part,
			Path: acc,
		})
	}
	return res
}

func (l *libraryManager) browseAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		fail(w, 405, "不支持的操作")
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()

	home, _ := os.UserHomeDir()
	reqPath := strings.TrimSpace(r.URL.Query().Get("path"))
	if reqPath == "" {
		reqPath = home
		if reqPath == "" {
			reqPath = "/"
		}
	} else if strings.HasPrefix(reqPath, "~/") {
		reqPath = filepath.Join(home, reqPath[2:])
	}
	reqPath = filepath.Clean(reqPath)

	info, err := os.Stat(reqPath)
	if err != nil || !info.IsDir() {
		if home != "" {
			reqPath = home
		} else {
			reqPath = "/"
		}
		info, err = os.Stat(reqPath)
	}

	disks := getDisks()
	shortcuts := getShortcuts(l.base.root)

	resp := libraryBrowseResponse{
		Current:   reqPath,
		Home:      home,
		Disks:     disks,
		Shortcuts: shortcuts,
		Folders:   []libraryBrowseEntry{},
		CanCreate: true,
	}

	if reqPath != "/" {
		resp.Parent = filepath.Dir(reqPath)
	}

	resp.Breadcrumbs = buildBreadcrumbs(reqPath)

	entries, err := os.ReadDir(reqPath)
	if err != nil {
		resp.Error = "无权访问此目录"
		resp.CanCreate = false
		reply(w, 200, resp)
		return
	}

	includeFiles := r.URL.Query().Get("includeFiles") == "true"
	for _, e := range entries {
		name := e.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		fullPath := filepath.Join(reqPath, name)
		fi, err := os.Stat(fullPath)
		if err != nil {
			continue
		}
		if !fi.IsDir() {
			if includeFiles && fi.Mode().IsRegular() {
				resp.Files = append(resp.Files, libraryBrowseEntry{Name: name, Path: fullPath, ModTime: fi.ModTime().Unix()})
			}
			continue
		}

		isLib := false
		canonFull, _ := filepath.EvalSymlinks(fullPath)
		for _, loc := range l.locations {
			canonLoc, _ := filepath.EvalSymlinks(loc.Path)
			if (canonFull != "" && canonFull == canonLoc) || fullPath == loc.Path {
				isLib = true
				break
			}
		}

		hasChildren := false
		if subEntries, err := os.ReadDir(fullPath); err == nil {
			for _, sub := range subEntries {
				if !strings.HasPrefix(sub.Name(), ".") && sub.IsDir() {
					hasChildren = true
					break
				}
			}
		}

		resp.Folders = append(resp.Folders, libraryBrowseEntry{
			Name:        name,
			Path:        fullPath,
			IsLibrary:   isLib,
			HasChildren: hasChildren,
			ModTime:     fi.ModTime().Unix(),
		})
	}

	sort.Slice(resp.Folders, func(i, j int) bool {
		return strings.ToLower(resp.Folders[i].Name) < strings.ToLower(resp.Folders[j].Name)
	})

	reply(w, 200, resp)
}

func (l *libraryManager) mkdirAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		fail(w, 405, "不支持的操作")
		return
	}
	var body struct {
		Parent string `json:"parent"`
		Name   string `json:"name"`
	}
	if !decode(w, r, &body) {
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" || strings.ContainsAny(name, "/\\:*?\"<>|") || strings.HasPrefix(name, ".") {
		fail(w, 400, "文件夹名称无效")
		return
	}
	parent := strings.TrimSpace(body.Parent)
	if strings.HasPrefix(parent, "~/") {
		home, _ := os.UserHomeDir()
		parent = filepath.Join(home, parent[2:])
	}
	if !filepath.IsAbs(parent) {
		fail(w, 400, "父级目录路径无效")
		return
	}
	target := filepath.Join(parent, name)
	if err := os.Mkdir(target, 0755); err != nil {
		if os.IsExist(err) {
			fail(w, 409, "同名文件夹已存在")
		} else {
			fail(w, 400, "创建文件夹失败: "+err.Error())
		}
		return
	}
	reply(w, 200, map[string]string{"path": target, "name": name})
}

func (l *libraryManager) systemPickAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		fail(w, 405, "不支持的操作")
		return
	}
	if runtime.GOOS != "darwin" {
		reply(w, 200, map[string]any{"unsupported": true})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 120*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "osascript", "-e", `POSIX path of (choose folder with prompt "选择文档库位置文件夹或磁盘")`)
	out, err := cmd.CombinedOutput()
	if err != nil {
		outStr := string(out)
		if strings.Contains(outStr, "User canceled") || strings.Contains(err.Error(), "exit status 1") {
			reply(w, 200, map[string]any{"canceled": true})
			return
		}
		fail(w, 500, "调用系统访达选择失败: "+outStr)
		return
	}
	chosen := strings.TrimRight(strings.TrimSpace(string(out)), "/")
	if chosen == "" {
		reply(w, 200, map[string]any{"canceled": true})
		return
	}
	reply(w, 200, map[string]any{"path": chosen})
}
