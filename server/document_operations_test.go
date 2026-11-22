package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestWritingAPIsShareDocumentOperations(t *testing.T) {
	a, root := newTestApp(t)
	folder := add(t, a, "folder", "")
	note := add(t, a, "note", folder.ID)
	note.Title = strings.Repeat("字", 200)
	note.Width = "wide"
	note.Pinned = true
	note.TopPinned = true
	note.Reading = true
	note.RefsHidden = true
	code, b := call(t, a, "PUT", "/api/items/"+note.ID, note)
	if code != 200 {
		t.Fatal(code, string(b))
	}
	_ = json.Unmarshal(b, &note)
	// A view preference written by the versioned API uses the same conflict and time rules.
	oldTime := note.Updated
	note.Width = "full"
	code, b = call(t, a, "PUT", "/api/v1/writing/articles/"+note.ID, note)
	if code != 200 {
		t.Fatal(code, string(b))
	}
	var detail struct {
		Article Item `json:"article"`
	}
	_ = json.Unmarshal(b, &detail)
	if detail.Article.Updated != oldTime || detail.Article.Width != "full" {
		t.Fatal("view preference changed document modification time")
	}
	code, _ = call(t, a, "PUT", "/api/items/"+note.ID, note)
	if code != 409 {
		t.Fatal("stale revision accepted across API families", code)
	}
	// Source copies reset view and shortcut metadata, retain content/width, and bound Unicode titles.
	code, b = call(t, a, "POST", "/api/v1/writing/articles/"+note.ID+"/duplicate", nil)
	if code != 201 {
		t.Fatal(code, string(b))
	}
	var summary ArticleSummary
	_ = json.Unmarshal(b, &summary)
	code, b = call(t, a, "GET", "/api/items/"+summary.ID, nil)
	var copy Item
	_ = json.Unmarshal(b, &copy)
	if copy.Title != strings.Repeat("字", 197)+" 副本" || copy.Parent != folder.ID || copy.Width != "full" || copy.Pinned || copy.TopPinned || copy.Reading || copy.RefsHidden {
		t.Fatalf("copy diverged: %+v", copy)
	}
	// Invalid moves must not write broken parent references.
	code, _ = call(t, a, "POST", "/api/v1/writing/articles/"+note.ID+"/move", map[string]string{"folderId": "missing-folder"})
	if code != 400 {
		t.Fatal("invalid target accepted", code)
	}
	code, _ = call(t, a, "DELETE", "/api/v1/writing/articles/"+note.ID+"?permanent=true", nil)
	if code != 409 {
		t.Fatal("live document permanently deleted", code)
	}
	// A versioned restore participates in the same deleted folder group as the UI.
	code, b = call(t, a, "POST", "/api/trash", map[string]any{"action": "delete", "ids": []string{folder.ID}})
	if code != 200 {
		t.Fatal(code, string(b))
	}
	code, b = call(t, a, "POST", "/api/v1/writing/articles/"+note.ID+"/restore", nil)
	if code != 200 {
		t.Fatal(code, string(b))
	}
	reopened, err := openStore(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range reopened.state.Items {
		if item.Deleted {
			t.Fatalf("restore left group member deleted: %+v", item)
		}
	}
}

func TestVersionedTrashRetainsDeleteDateAndRepairsMissingParent(t *testing.T) {
	a, _ := newTestApp(t)
	folder := add(t, a, "folder", "")
	note := add(t, a, "note", folder.ID)
	code, b := call(t, a, "DELETE", "/api/v1/writing/articles/"+note.ID, nil)
	if code != 200 {
		t.Fatal(code, string(b))
	}
	_, b = call(t, a, "GET", "/api/items/"+note.ID, nil)
	_ = json.Unmarshal(b, &note)
	code, _ = call(t, a, "DELETE", "/api/v1/writing/articles/"+note.ID, nil)
	_, b = call(t, a, "GET", "/api/items/"+note.ID, nil)
	var again Item
	_ = json.Unmarshal(b, &again)
	if code != 200 || again.DeletedAt != note.DeletedAt || again.Revision != note.Revision {
		t.Fatal("repeated delete extended retention or changed revision")
	}
	code, b = call(t, a, "POST", "/api/trash", map[string]any{"action": "delete", "ids": []string{folder.ID}})
	if code != 200 {
		t.Fatal(code, string(b))
	}
	code, b = call(t, a, "POST", "/api/trash", map[string]any{"action": "purge", "ids": []string{folder.ID}})
	if code != 200 {
		t.Fatal(code, string(b))
	}
	code, b = call(t, a, "POST", "/api/v1/writing/articles/"+note.ID+"/restore", nil)
	if code != 200 {
		t.Fatal(code, string(b))
	}
	_, b = call(t, a, "GET", "/api/items/"+note.ID, nil)
	again = Item{}
	_ = json.Unmarshal(b, &again)
	if again.Deleted || again.Parent != "" || again.DeletedAt != 0 {
		t.Fatalf("invalid restored document: %+v", again)
	}
}
