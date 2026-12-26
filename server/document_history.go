package main

import (
	"encoding/json"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
)

type documentVersionSummary struct {
	Version      int      `json:"version"`
	Time         string   `json:"time"`
	EditedAt     string   `json:"editedAt,omitempty"`
	Changes      []string `json:"changes,omitempty"`
	RestoredFrom int      `json:"restoredFrom,omitempty"`
}

type documentSnapshot struct {
	Title   string          `json:"title"`
	Text    string          `json:"text"`
	Content json.RawMessage `json:"content,omitempty"`
	Icon    string          `json:"icon,omitempty"`
	Cover   *Cover          `json:"cover,omitempty"`
}

func snapshotOf(x Item) documentSnapshot {
	return documentSnapshot{Title: x.Title, Text: x.Text, Content: x.Content, Icon: x.Icon, Cover: x.Cover}
}

func documentChanges(old, next Item, bodyChanged bool) []string {
	var changes []string
	if old.Title != next.Title {
		changes = append(changes, "修改标题")
	}
	if bodyChanged {
		changes = append(changes, "编辑正文")
	}
	if old.Icon != next.Icon {
		changes = append(changes, "更新图标")
	}
	if !coversEqual(old.Cover, next.Cover) {
		switch {
		case old.Cover == nil:
			changes = append(changes, "添加封面")
		case next.Cover == nil:
			changes = append(changes, "移除封面")
		default:
			changes = append(changes, "更新封面")
		}
	}
	return changes
}

func (a *App) documentVersions(x Item) []documentVersionSummary {
	if versions := a.state.History[x.ID]; len(versions) != 0 {
		return versions
	}
	label := "初始快照"
	if x.Revision == 1 || x.Updated == x.Created {
		label = "创建文档"
	}
	return []documentVersionSummary{{Version: 1, Time: x.Updated, Changes: []string{label}}}
}

func (a *App) documentHistoryDir(key string) string {
	return filepath.Join(a.root, "history", key)
}

func (a *App) versionPath(key string, version int) string {
	return filepath.Join(a.documentHistoryDir(key), strconv.Itoa(version)+".json")
}

// Archive the saved version first. The library commits the new head and its index together.
func (a *App) archiveDocumentVersion(x Item, version int) error {
	if err := os.MkdirAll(a.documentHistoryDir(x.ID), 0700); err != nil {
		return err
	}
	return writeLibraryFile(a.versionPath(x.ID, version), snapshotOf(x), false)
}

func (a *App) readDocumentVersion(x Item, versions []documentVersionSummary, index int) (documentSnapshot, error) {
	if index == len(versions)-1 {
		return snapshotOf(x), nil
	}
	f, err := os.Open(a.versionPath(x.ID, versions[index].Version))
	if err != nil {
		return documentSnapshot{}, err
	}
	defer f.Close()
	var snap documentSnapshot
	err = json.NewDecoder(f).Decode(&snap)
	return snap, err
}

func historyAfterPurge(old, kept []Item, history map[string][]documentVersionSummary) (map[string][]documentVersionSummary, []string) {
	keep := make(map[string]bool, len(kept))
	for _, x := range kept {
		keep[x.ID] = true
	}
	history = maps.Clone(history)
	var removed []string
	for _, x := range old {
		if !keep[x.ID] && x.Kind == "note" && validID.MatchString(x.ID) {
			delete(history, x.ID)
			removed = append(removed, x.ID)
		}
	}
	return history, removed
}

func (a *App) documentHistory(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()
	key := r.PathValue("id")
	idx := slices.IndexFunc(a.state.Items, func(x Item) bool { return x.ID == key && !x.Deleted && x.Kind == "note" })
	if idx < 0 {
		fail(w, http.StatusNotFound, "文档不存在")
		return
	}
	x := a.state.Items[idx]
	versions := a.documentVersions(x)
	if r.PathValue("version") == "" {
		a.listDocumentVersions(w, r, x, versions)
		return
	}
	version, _ := strconv.Atoi(r.PathValue("version"))
	index := slices.IndexFunc(versions, func(v documentVersionSummary) bool { return v.Version == version })
	if index < 0 {
		fail(w, http.StatusNotFound, "历史版本不存在")
		return
	}
	if r.Method == http.MethodPost {
		a.restoreDocumentVersion(w, r, idx, versions, index)
		return
	}
	snapshot, err := a.readDocumentVersion(x, versions, index)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取历史版本失败")
		return
	}
	var previous *documentSnapshot
	if index > 0 {
		prior, err := a.readDocumentVersion(x, versions, index-1)
		if err != nil {
			fail(w, http.StatusInternalServerError, "读取相邻历史版本失败")
			return
		}
		previous = &prior
	}
	reply(w, http.StatusOK, map[string]any{"snapshot": snapshot, "previous": previous, "entry": versions[index]})
}

func (a *App) listDocumentVersions(w http.ResponseWriter, r *http.Request, x Item, versions []documentVersionSummary) {
	end := len(versions)
	if value := r.URL.Query().Get("before"); value != "" {
		before, err := strconv.Atoi(value)
		if err != nil || before <= 0 {
			fail(w, http.StatusBadRequest, "历史记录页码无效")
			return
		}
		end, _ = slices.BinarySearchFunc(versions, before, func(v documentVersionSummary, key int) int { return v.Version - key })
	}
	start := max(0, end-25)
	entries := append([]documentVersionSummary{}, versions[start:end]...)
	slices.Reverse(entries)
	reply(w, http.StatusOK, map[string]any{"entries": entries, "hasMore": start > 0, "revision": x.Revision})
}

func (a *App) restoreDocumentVersion(w http.ResponseWriter, r *http.Request, idx int, versions []documentVersionSummary, index int) {
	var req struct {
		Revision int `json:"revision"`
	}
	if !decode(w, r, &req) {
		return
	}
	x := a.state.Items[idx]
	if req.Revision != x.Revision {
		fail(w, http.StatusConflict, "文档已在其他页面修改，请重新打开历史记录后再试。")
		return
	}
	if index == len(versions)-1 {
		reply(w, http.StatusOK, x)
		return
	}
	snap, err := a.readDocumentVersion(x, versions, index)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取待恢复版本失败")
		return
	}
	x.Title, x.Text, x.Content, x.Icon, x.Cover = snap.Title, snap.Text, snap.Content, snap.Icon, snap.Cover
	saved, status, err := a.saveDocumentLocked(idx, x, versions[index].Version)
	if err != nil {
		fail(w, status, err.Error())
		return
	}
	reply(w, status, saved)
}
