package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"maps"
	"strings"
	"time"
)

// Both API families restore the same deletion group and repair missing parents.
// The caller holds App.mu and commits the resulting state atomically.
func (a *App) restoredStateLocked(ids []string) (State, bool, error) {
	targetRoots := map[string]bool{}
	for _, key := range ids {
		found := false
		for _, v := range a.state.Items {
			if v.ID == key && v.Deleted {
				found = true
				if v.DeletedRoot != "" {
					targetRoots[v.DeletedRoot] = true
				} else {
					targetRoots[v.ID] = true
				}
				break
			}
		}
		if !found {
			return State{}, false, errors.New("回收站中没有这篇文档")
		}
	}
	s := State{Version: 1, Items: append([]Item{}, a.state.Items...)}
	// First check which target roots have a live parent folder.
	liveFolders := map[string]bool{}
	for _, v := range s.Items {
		if !v.Deleted && v.Kind == "folder" {
			liveFolders[v.ID] = true
		}
	}
	// Any folder being restored in this batch will also be a live folder for its riding children.
	for _, v := range s.Items {
		if v.Deleted && v.Kind == "folder" && (targetRoots[v.ID] || targetRoots[v.DeletedRoot]) {
			liveFolders[v.ID] = true
		}
	}
	movedToRoot := false
	for i := range s.Items {
		v := &s.Items[i]
		if !v.Deleted {
			continue
		}
		isRoot := targetRoots[v.ID]
		isRiding := v.DeletedRoot != "" && targetRoots[v.DeletedRoot]
		if !isRoot && !isRiding {
			continue
		}
		if isRoot && v.Parent != "" && !liveFolders[v.Parent] {
			v.Parent = ""
			movedToRoot = true
		} else if isRiding && v.Parent != "" && !liveFolders[v.Parent] {
			v.Parent = ""
		}
		v.Deleted = false
		v.DeletedAt = 0
		v.DeletedRoot = ""
		v.Revision++
	}
	return s, movedToRoot, nil
}

// docmenu.rs::copy_doc copies content and width into a fresh, unstarred document.
func freshDocumentCopy(source Item) Item {
	copy := source
	copy.ID = id()
	copy.Revision = 1
	copy.Created = now()
	copy.Updated = copy.Created
	copy.Deleted = false
	copy.DeletedAt = 0
	copy.DeletedRoot = ""
	copy.Pinned = false
	copy.TopPinned = false
	copy.Reading = false
	copy.CatalogueOpen = false
	copy.RefsHidden = false
	if source.Cover != nil {
		cover := *source.Cover
		copy.Cover = &cover
	}
	return copy
}

func duplicateTitle(source Item) string {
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
	return title + " 副本"
}

// One revision check, validation and atomic write for every writing client.
// View metadata must not advance the document's modification time.
func (a *App) updateDocumentLocked(idx int, x Item) (Item, int, error) {
	return a.saveDocumentLocked(idx, x, 0)
}

func (a *App) saveDocumentLocked(idx int, x Item, restoredFrom int) (Item, int, error) {
	return a.commitDocumentLocked(idx, x, restoredFrom, nil)
}

func (a *App) commitDocumentLocked(idx int, x Item, restoredFrom int, op *documentSyncRequest) (Item, int, error) {
	old := a.state.Items[idx]
	if x.Revision != old.Revision {
		return Item{}, 409, errors.New("文档已在其他页面修改。你的草稿已保留，请导出草稿后刷新。")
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
				return Item{}, 409, errors.New("请先移走或删除文件夹中的内容")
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
	if !old.Deleted && x.Deleted {
		if x.DeletedAt == 0 {
			x.DeletedAt = time.Now().Unix()
		}
		x.DeletedRoot = ""
	} else if old.Deleted && !x.Deleted {
		x.DeletedAt = 0
		x.DeletedRoot = ""
	} else if old.Deleted && x.Deleted {
		if x.DeletedAt == 0 {
			x.DeletedAt = old.DeletedAt
		}
		x.DeletedRoot = old.DeletedRoot
	}
	if e := a.validate(x, x.ID); e != nil {
		return Item{}, 400, errors.New(e.Error())
	}
	x.Revision++
	x.Updated = now()
	// View preferences and organizational metadata do not modify the document file.
	var oldContent, newContent bytes.Buffer
	_ = json.Compact(&oldContent, old.Content)
	_ = json.Compact(&newContent, x.Content)
	bodyChanged := old.Text != x.Text || !bytes.Equal(oldContent.Bytes(), newContent.Bytes())
	changes := documentChanges(old, x, bodyChanged)
	if len(changes) == 0 && old.Deleted == x.Deleted && restoredFrom == 0 {
		x.Updated = old.Updated
	}
	s := State{Version: 1, Items: append([]Item{}, a.state.Items...)}
	s.Items[idx] = x
	if x.Kind == "note" && (len(changes) > 0 || restoredFrom != 0) {
		versions := a.documentVersions(old)
		previous := versions[len(versions)-1]
		if e := a.archiveDocumentVersion(old, previous.Version); e != nil {
			return Item{}, 500, errors.New("保存历史记录失败: " + e.Error())
		}
		s.History = maps.Clone(a.state.History)
		if s.History == nil {
			s.History = make(map[string][]documentVersionSummary)
		}
		version := documentVersionSummary{
			Version: x.Revision, Time: x.Updated, Changes: changes, RestoredFrom: restoredFrom,
		}
		if op != nil {
			version.EditedAt = op.EditedAt.UTC().Format(time.RFC3339Nano)
		}
		s.History[x.ID] = append(versions[:len(versions):len(versions)], version)
	}
	var e error
	if op == nil {
		e = a.persist(s)
	} else {
		e = a.persistWithDocumentOperation(s, x.ID, *op)
	}
	if e != nil {
		return Item{}, 500, errors.New("保存失败: " + e.Error())
	}
	if a.vectors != nil && x.Kind == "note" && (old.Title != x.Title || bodyChanged) {
		a.vectors.MarkDirty(x.ID)
	}
	return x, 200, nil
}
