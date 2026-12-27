package main

import (
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"reflect"
	"slices"
	"time"
)

type documentOperation struct {
	Sequence int       `json:"sequence"`
	EditedAt time.Time `json:"editedAt"`
}

type documentSyncRequest struct {
	documentOperation
	Client string                     `json:"client"`
	Base   map[string]json.RawMessage `json:"base"`
}

func (a *App) applyDocumentOperation(w http.ResponseWriter, idx int, fields map[string]json.RawMessage, op documentSyncRequest) {
	head := a.state.Items[idx]
	if !validID.MatchString(op.Client) || op.Sequence < 1 || op.EditedAt.IsZero() || len(op.Base) == 0 || len(op.Base) != len(fields) {
		fail(w, http.StatusBadRequest, "文档编辑操作格式无效")
		return
	}
	if a.state.DocumentOperations[head.ID][op.Client].Sequence >= op.Sequence {
		reply(w, http.StatusOK, head)
		return
	}
	conflict := func(message string) {
		reply(w, http.StatusConflict, map[string]any{"error": message, "documentConflict": true, "item": head})
	}
	if head.Deleted {
		conflict("文档已移入回收站，未同步的修改已保留为草稿。")
		return
	}
	_, hasContent := fields["content"]
	_, hasText := fields["text"]
	if hasContent != hasText || hasContent && head.Kind != "note" {
		fail(w, http.StatusBadRequest, "正文内容和纯文本必须同时提交")
		return
	}
	// Include values omitted from Item's JSON so browser and server compare
	// default preferences and cleared icons consistently.
	current := map[string]any{
		"title": head.Title, "text": head.Text, "icon": head.Icon, "cover": nil,
		"width": head.Width, "pinned": head.Pinned, "topPinned": head.TopPinned,
		"reading": head.Reading, "catalogueOpen": head.CatalogueOpen, "refsHidden": head.RefsHidden,
	}
	changed := make(map[string]any, len(fields))
	var bodyText *string
	for _, field := range slices.Sorted(maps.Keys(fields)) {
		rawDraft := fields[field]
		rawBase, ok := op.Base[field]
		value, known := current[field]
		if !ok || !known && field != "content" {
			fail(w, http.StatusBadRequest, "不支持该文档编辑字段")
			return
		}
		var base, draft any
		if json.Unmarshal(rawBase, &base) != nil || json.Unmarshal(rawDraft, &draft) != nil {
			fail(w, http.StatusBadRequest, "文档编辑内容无效")
			return
		}
		if field == "content" {
			if len(head.Content) > 0 {
				_ = json.Unmarshal(head.Content, &value)
			}
		} else if field == "cover" {
			// Decode into a nil interface. Keeping *Cover here makes the head
			// a Go struct while the base and draft are JSON maps, so a
			// replacement or removal would look like a concurrent change.
			cover, _ := json.Marshal(head.Cover)
			_ = json.Unmarshal(cover, &value)
		}
		if field != "content" && field != "cover" && reflect.TypeOf(draft) != reflect.TypeOf(value) {
			fail(w, http.StatusBadRequest, "文档编辑字段类型无效")
			return
		}
		var merged any
		if field == "text" && bodyText != nil {
			merged, ok = *bodyText, true
		} else {
			merged, ok = mergeDocumentValue(base, value, draft, field == "text")
		}
		if !ok {
			conflict("两处编辑修改了同一内容，未同步的修改已保留为草稿。")
			return
		}
		if !reflect.DeepEqual(value, merged) {
			changed[field] = merged
		}
		if field == "content" && !reflect.DeepEqual(base, value) && !reflect.DeepEqual(base, draft) {
			bodyText = mergedDocumentText(base, value, draft, merged, op.Base["text"], head.Text, fields["text"])
		}
	}
	next := head
	patch, _ := json.Marshal(changed)
	if _, clear := changed["cover"]; clear {
		// Do not let json.Unmarshal update the existing pointer in head.
		next.Cover = nil
	}
	if _, changed := changed["content"]; changed {
		next.Content = nil
	}
	if err := json.Unmarshal(patch, &next); err != nil {
		fail(w, http.StatusBadRequest, "文档编辑内容无效")
		return
	}
	if len(changed) == 0 {
		if err := a.persistWithDocumentOperation(a.state, head.ID, op); err != nil {
			fail(w, http.StatusInternalServerError, "保存失败: "+err.Error())
			return
		}
		reply(w, http.StatusOK, head)
		return
	}
	saved, status, err := a.commitDocumentLocked(idx, next, 0, &op)
	if err != nil {
		fail(w, status, err.Error())
		return
	}
	reply(w, status, saved)
}

func mergedDocumentText(base, head, draft, merged any, rawBaseText json.RawMessage, headText string, rawDraftText json.RawMessage) *string {
	var baseText, draftText string
	if json.Unmarshal(rawBaseText, &baseText) != nil || json.Unmarshal(rawDraftText, &draftText) != nil {
		return nil
	}
	for _, version := range []struct {
		content any
		text    string
	}{{base, baseText}, {head, headText}, {draft, draftText}} {
		if projected, ok := documentPlainText(version.content); !ok || projected != version.text {
			return nil
		}
	}
	if projected, ok := documentPlainText(merged); ok {
		return &projected
	}
	return nil
}

func (a *App) persistWithDocumentOperation(state State, id string, op documentSyncRequest) error {
	state.DocumentOperations = maps.Clone(a.state.DocumentOperations)
	if state.DocumentOperations == nil {
		state.DocumentOperations = make(map[string]map[string]documentOperation)
	}
	clients := maps.Clone(state.DocumentOperations[id])
	if clients == nil {
		clients = make(map[string]documentOperation)
	}
	clients[op.Client] = op.documentOperation
	state.DocumentOperations[id] = clients
	return a.persist(state)
}

func (a *App) documentEvents(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	controller := http.NewResponseController(w)
	heartbeat := time.NewTicker(25 * time.Second)
	defer heartbeat.Stop()
	for {
		a.mu.Lock()
		if a.documentUpdates == nil {
			a.documentUpdates = make(chan struct{})
		}
		changes := a.documentUpdates
		revisions := make(map[string]int, len(a.state.Items))
		for _, item := range a.state.Items {
			revisions[item.ID] = item.Revision
		}
		a.mu.Unlock()
		index, _ := json.Marshal(revisions)
		_ = controller.SetWriteDeadline(time.Now().Add(15 * time.Second))
		if _, err := fmt.Fprintf(w, "data: %s\n\n", index); err != nil || controller.Flush() != nil {
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-changes:
		case <-heartbeat.C:
		}
	}
}
