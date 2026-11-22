package main

import (
	"encoding/json"
	"os"
	"testing"
)

func TestDocumentHistoryRestoresSavedContentAcrossRestart(t *testing.T) {
	a, root := newTestApp(t)
	note := add(t, a, "note", "")
	path := "/api/items/" + note.ID
	request := func(method, uri string, in, out any, want int) {
		t.Helper()
		code, body := call(t, a, method, uri, in)
		if code != want {
			t.Fatalf("%s %s: got %d, want %d: %s", method, uri, code, want, body)
		}
		if out != nil {
			if err := json.Unmarshal(body, out); err != nil {
				t.Fatal(err)
			}
		}
	}
	note.Title, note.Text, note.Icon = "原始标题", "原始正文", "📗"
	note.Content = json.RawMessage(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"原始正文"}]}]}`)
	note.Cover = &Cover{Src: "/covers/gradient-1.jpg", X: .25, Y: .5}
	request("PUT", path, note, &note, 200)
	note.Title, note.Text, note.Icon = "更新标题", "更新正文", "📘"
	note.Content = json.RawMessage(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"更新正文"}]}]}`)
	note.Cover.Src = "/covers/gradient-2.jpg"
	var updated struct{ Article Item }
	request("PUT", "/api/v1/writing/articles/"+note.ID, note, &updated, 200)
	note = updated.Article
	note.Pinned, note.Width = true, "wide"
	request("PUT", path, note, &note, 200)
	var list struct {
		Entries  []documentVersionSummary
		Revision int
	}
	request("GET", path+"/history", nil, &list, 200)
	if len(list.Entries) != 3 || list.Entries[0].Version != 3 || list.Revision != 4 {
		t.Fatalf("unexpected history after changing view metadata: %+v", list)
	}
	previous := path + "/history/2"
	request("POST", previous+"/restore", map[string]int{"revision": 3}, nil, 409)
	var err error
	a, err = openStore(root)
	if err != nil {
		t.Fatal(err)
	}
	var detail struct{ Snapshot documentSnapshot }
	request("GET", previous, nil, &detail, 200)
	if detail.Snapshot.Title != "原始标题" || detail.Snapshot.Cover.Src != "/covers/gradient-1.jpg" {
		t.Fatalf("archive changed after restart: %+v", detail.Snapshot)
	}
	var restored Item
	request("POST", previous+"/restore", map[string]int{"revision": list.Revision}, &restored, 200)
	if restored.Title != "原始标题" || restored.Text != "原始正文" || restored.Icon != "📗" || !coversEqual(restored.Cover, detail.Snapshot.Cover) || !restored.Pinned || restored.Width != "wide" {
		t.Fatalf("restore returned unexpected document: %+v", restored)
	}
	request("GET", path+"/history", nil, &list, 200)
	if len(list.Entries) != 4 || list.Entries[0].RestoredFrom != 2 || list.Entries[1].Version != 3 {
		t.Fatalf("restore did not preserve the former head: %+v", list)
	}
	request("GET", path+"/history/3", nil, &detail, 200)
	if detail.Snapshot.Text != "更新正文" {
		t.Fatalf("former head was lost: %+v", detail.Snapshot)
	}
	request("POST", "/api/trash", map[string]any{"action": "delete", "ids": []string{note.ID}}, nil, 200)
	request("POST", "/api/trash", map[string]any{"action": "purge", "ids": []string{note.ID}}, nil, 200)
	request("GET", path+"/history", nil, nil, 404)
	if _, err := os.Stat(a.documentHistoryDir(note.ID)); !os.IsNotExist(err) {
		t.Fatalf("permanent deletion left history files: %v", err)
	}
}
