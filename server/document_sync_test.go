package main

import (
	"encoding/json"
	"net/http"
	"reflect"
	"testing"
)

func TestDocumentOperationMergeAndReplayAfterReopen(t *testing.T) {
	a, root := newTestApp(t)
	body := func(value string) json.RawMessage {
		encoded, _ := json.Marshal(value)
		return json.RawMessage(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":` + string(encoded) + `}]}]}`)
	}
	const original = "原文"
	code, response := call(t, a, "POST", "/api/items", Item{Kind: "note", Title: "文档", Content: body(original), Text: original})
	if code != http.StatusCreated {
		t.Fatal(code, string(response))
	}
	var item Item
	if err := json.Unmarshal(response, &item); err != nil {
		t.Fatal(err)
	}
	path := "/api/items/" + item.ID
	const editedAt = "2026-11-22T08:00:01Z"
	operation := func(client, draft string) map[string]any {
		return map[string]any{
			"content": body(draft), "text": draft,
			"sync": map[string]any{"client": client, "sequence": 1, "editedAt": editedAt,
				"base": map[string]any{"content": body(original), "text": original}},
		}
	}
	first := operation(id(), "开头·原文")
	last := operation(id(), "原文·末尾")
	for _, op := range []map[string]any{first, last} {
		if code, response = call(t, a, "PUT", path, op); code != http.StatusOK {
			t.Fatal(code, string(response))
		}
	}
	reopened, err := openDocumentStore(root)
	if err != nil {
		t.Fatal(err)
	}
	code, response = call(t, reopened, "PUT", path, first)
	if err := json.Unmarshal(response, &item); err != nil {
		t.Fatal(err)
	}
	const merged = "开头·原文·末尾"
	var savedContent, expectedContent any
	_ = json.Unmarshal(item.Content, &savedContent)
	_ = json.Unmarshal(body(merged), &expectedContent)
	if code != http.StatusOK || item.Revision != 3 || item.Text != merged || !reflect.DeepEqual(savedContent, expectedContent) {
		t.Fatalf("replay did not return the merged head: %d %s", code, response)
	}
	versions := reopened.documentVersions(item)
	if len(versions) != 3 || versions[2].EditedAt != editedAt || versions[2].Time == "" {
		t.Fatalf("missing operation timing: %+v", versions)
	}
}

func TestDocumentCoverReplaceAndRemove(t *testing.T) {
	a, _ := newTestApp(t)
	initial := &Cover{Src: "/covers/landscape-1.jpg", X: 0.5, Y: 0.5}
	replacement := &Cover{Src: "/covers/landscape-2.jpg", X: 0.5, Y: 0.55}
	code, body := call(t, a, "POST", "/api/items", Item{Kind: "note", Title: "封面", Cover: initial})
	var note Item
	if code != http.StatusCreated || json.Unmarshal(body, &note) != nil {
		t.Fatal(code, string(body))
	}
	client := id()
	path := "/api/items/" + note.ID
	for i, cover := range []*Cover{initial, replacement, nil} {
		operation := map[string]any{
			"cover": cover,
			"sync": map[string]any{"client": client, "sequence": i + 1, "editedAt": "2026-11-22T08:00:01Z",
				"base": map[string]any{"cover": note.Cover}},
		}
		code, body = call(t, a, "PUT", path, operation)
		note = Item{}
		if code != http.StatusOK || json.Unmarshal(body, &note) != nil || !reflect.DeepEqual(note.Cover, cover) {
			t.Fatalf("cover edit %d failed: %d %s", i, code, body)
		}
	}
}
