package main

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func call(t *testing.T, a *App, method, path string, body any) (int, []byte) {
	t.Helper()
	b, _ := json.Marshal(body)
	r := httptest.NewRequest(method, "http://127.0.0.1:47821"+path, bytes.NewReader(b))
	w := httptest.NewRecorder()
	a.handler(t.TempDir()).ServeHTTP(w, r)
	return w.Code, w.Body.Bytes()
}
func add(t *testing.T, a *App, kind, parent string) Item {
	t.Helper()
	code, b := call(t, a, "POST", "/api/items", Item{Kind: kind, Title: "测试 😀", Parent: parent, Text: "中文正文"})
	if code != 201 {
		t.Fatalf("create: %d %s", code, b)
	}
	var x Item
	_ = json.Unmarshal(b, &x)
	return x
}
func TestPersistenceConflictAndTrash(t *testing.T) {
	root := t.TempDir()
	a, e := openStore(root)
	if e != nil {
		t.Fatal(e)
	}
	folder := add(t, a, "folder", "")
	note := add(t, a, "note", folder.ID)
	stale := note
	note.Title = "修改后的标题"
	code, b := call(t, a, "PUT", "/api/items/"+note.ID, note)
	if code != 200 {
		t.Fatal(code, string(b))
	}
	_ = json.Unmarshal(b, &note)
	code, _ = call(t, a, "PUT", "/api/items/"+note.ID, stale)
	if code != 409 {
		t.Fatalf("stale update accepted: %d", code)
	}
	folder.Deleted = true
	code, _ = call(t, a, "PUT", "/api/items/"+folder.ID, folder)
	if code != 409 {
		t.Fatalf("nonempty folder deleted: %d", code)
	}
	note.Deleted = true
	code, b = call(t, a, "PUT", "/api/items/"+note.ID, note)
	if code != 200 {
		t.Fatal(code, string(b))
	}
	_ = json.Unmarshal(b, &note)
	code, b = call(t, a, "PUT", "/api/items/"+folder.ID, folder)
	if code != 200 {
		t.Fatal(code, string(b))
	}
	note.Deleted = false
	code, b = call(t, a, "PUT", "/api/items/"+note.ID, note)
	if code != 200 {
		t.Fatal(code, string(b))
	}
	_ = json.Unmarshal(b, &note)
	if note.Parent != "" {
		t.Fatal("restore did not move out of deleted parent")
	}
	reopened, e := openStore(root)
	if e != nil {
		t.Fatal(e)
	}
	found := false
	for _, x := range reopened.state.Items {
		if x.ID == note.ID {
			found = true
			if x.Title != "修改后的标题" || x.Deleted {
				t.Fatal("persisted state mismatch")
			}
		}
	}
	if !found {
		t.Fatal("note missing after reopen")
	}
}
func TestFolderCycleAndValidation(t *testing.T) {
	a, _ := openStore(t.TempDir())
	p := add(t, a, "folder", "")
	c := add(t, a, "folder", p.ID)
	p.Parent = c.ID
	code, _ := call(t, a, "PUT", "/api/items/"+p.ID, p)
	if code != 400 {
		t.Fatal("folder cycle accepted")
	}
	code, _ = call(t, a, "POST", "/api/items", Item{Kind: "folder", Title: "  "})
	if code != 400 {
		t.Fatal("blank folder name accepted")
	}
}
func TestFailedWriteDoesNotChangeMemory(t *testing.T) {
	a, _ := openStore(t.TempDir())
	note := add(t, a, "note", "")
	path := filepath.Join(a.root, "library.json")
	if e := os.Remove(path); e != nil {
		t.Fatal(e)
	}
	if e := os.Mkdir(path, 0700); e != nil {
		t.Fatal(e)
	}
	note.Title = "不能保存"
	code, _ := call(t, a, "PUT", "/api/items/"+note.ID, note)
	if code != 500 {
		t.Fatalf("expected failure got %d", code)
	}
	if a.state.Items[0].Title == note.Title {
		t.Fatal("failed write changed in-memory state")
	}
}
func TestOriginAndHost(t *testing.T) {
	a, _ := openStore(t.TempDir())
	for _, tc := range []struct{ host, origin string }{{"evil.example", ""}, {"127.0.0.1:47821", "https://evil.example"}} {
		r := httptest.NewRequest(http.MethodPost, "http://"+tc.host+"/api/items", nil)
		r.Header.Set("Origin", tc.origin)
		w := httptest.NewRecorder()
		a.handler(t.TempDir()).ServeHTTP(w, r)
		if w.Code != 403 {
			t.Fatalf("unsafe request accepted: %d", w.Code)
		}
	}
}
func TestCorruptStoreIsNotOverwritten(t *testing.T) {
	root := t.TempDir()
	p := filepath.Join(root, "library.json")
	_ = os.WriteFile(p, []byte("broken"), 0600)
	if _, e := openStore(root); e == nil {
		t.Fatal("corrupt library accepted")
	}
	b, _ := os.ReadFile(p)
	if string(b) != "broken" {
		t.Fatal("corrupt data overwritten")
	}
}

func TestEmptyNoteTitlePersists(t *testing.T) {
	a, _ := openStore(t.TempDir())
	code, b := call(t, a, "POST", "/api/items", Item{Kind: "note", Title: ""})
	if code != 201 {
		t.Fatalf("empty title creation: %d %s", code, b)
	}
	var note Item
	_ = json.Unmarshal(b, &note)
	note.Title = "先命名"
	code, b = call(t, a, "PUT", "/api/items/"+note.ID, note)
	if code != 200 {
		t.Fatal(code, string(b))
	}
	_ = json.Unmarshal(b, &note)
	note.Title = ""
	code, b = call(t, a, "PUT", "/api/items/"+note.ID, note)
	if code != 200 {
		t.Fatal(code, string(b))
	}
	reopened, e := openStore(a.root)
	if e != nil {
		t.Fatal(e)
	}
	if reopened.state.Items[0].Title != "" {
		t.Fatal("empty title was replaced")
	}
}

func TestAttachmentUploadIsDownloaded(t *testing.T) {
	a, _ := openStore(t.TempDir())
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	file, e := writer.CreateFormFile("file", "说明.html")
	if e != nil {
		t.Fatal(e)
	}
	_, _ = file.Write([]byte("<script>test</script>"))
	_ = writer.Close()
	r := httptest.NewRequest("POST", "http://127.0.0.1:47821/api/upload?kind=attachment", &body)
	r.Header.Set("Content-Type", writer.FormDataContentType())
	w := httptest.NewRecorder()
	a.handler(t.TempDir()).ServeHTTP(w, r)
	if w.Code != 201 {
		t.Fatal(w.Code, w.Body.String())
	}
	var uploaded map[string]string
	_ = json.Unmarshal(w.Body.Bytes(), &uploaded)
	r = httptest.NewRequest("GET", "http://127.0.0.1:47821"+uploaded["url"], nil)
	w = httptest.NewRecorder()
	a.handler(t.TempDir()).ServeHTTP(w, r)
	if w.Code != 200 || w.Header().Get("Content-Type") != "application/octet-stream" || !strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment;") {
		t.Fatalf("unsafe attachment response: %d %v", w.Code, w.Header())
	}
	if w.Body.String() != "<script>test</script>" {
		t.Fatal("attachment bytes changed")
	}
}

func TestMoveOrdersSubtreesAndRejectsCycles(t *testing.T) {
	root := t.TempDir()
	a, _ := openStore(root)
	folder := add(t, a, "folder", "")
	child := add(t, a, "folder", folder.ID)
	note := add(t, a, "note", child.ID)
	peer := add(t, a, "note", "")
	code, b := call(t, a, "POST", "/api/move", map[string]any{"id": folder.ID, "parent": child.ID, "revision": folder.Revision})
	if code != 400 {
		t.Fatal("cycle accepted", code, string(b))
	}
	code, b = call(t, a, "POST", "/api/move", map[string]any{"id": folder.ID, "parent": "", "before": peer.ID, "revision": folder.Revision})
	if code != 200 {
		t.Fatal(code, string(b))
	}
	reopened, e := openStore(root)
	if e != nil {
		t.Fatal(e)
	}
	var moved Item
	for _, x := range reopened.state.Items {
		if x.ID == folder.ID {
			moved = x
		}
		if x.ID == note.ID && x.Parent != child.ID {
			t.Fatal("subtree changed")
		}
	}
	for _, x := range reopened.state.Items {
		if x.ID == peer.ID && moved.Order >= x.Order {
			t.Fatal("order was not persisted")
		}
	}
	code, _ = call(t, a, "POST", "/api/move", map[string]any{"id": folder.ID, "parent": "", "revision": folder.Revision})
	if code != 409 {
		t.Fatal("stale move accepted")
	}
	code, b = call(t, a, "POST", "/api/move", map[string]any{"id": child.ID, "parent": "", "before": folder.ID, "revision": child.Revision})
	if code != 200 {
		t.Fatal(code, string(b))
	}
	for _, x := range a.state.Items {
		if x.ID == note.ID && x.Parent != child.ID {
			t.Fatal("child was lost while moving its folder")
		}
	}
}

func TestDocumentViewPreferences(t *testing.T) {
	root := t.TempDir()
	a, err := openStore(root)
	if err != nil {
		t.Fatal(err)
	}
	note := add(t, a, "note", "")
	note.Width = "wide"
	note.Reading = true
	note.CatalogueOpen = true
	code, b := call(t, a, "PUT", "/api/items/"+note.ID, note)
	if code != 200 {
		t.Fatal(code, string(b))
	}
	var saved Item
	_ = json.Unmarshal(b, &saved)
	reopened, err := openStore(root)
	if err != nil {
		t.Fatal(err)
	}
	x := reopened.state.Items[0]
	if x.Width != "wide" || !x.Reading || !x.CatalogueOpen {
		t.Fatalf("preferences lost: %+v", x)
	}
	if x.Text != note.Text {
		t.Fatal("preferences changed content")
	}
	if x.Updated != note.Updated {
		t.Fatal("view preferences changed modification time")
	}
	saved.Width = "invalid"
	code, _ = call(t, a, "PUT", "/api/items/"+saved.ID, saved)
	if code != 400 {
		t.Fatalf("invalid width accepted: %d", code)
	}
	code, b = call(t, a, "GET", "/api/items/"+saved.ID, nil)
	if code != 200 {
		t.Fatal(code)
	}
	var unchanged Item
	_ = json.Unmarshal(b, &unchanged)
	if unchanged.Width != "wide" {
		t.Fatal("invalid width changed stored preference")
	}
}

func TestIndependentPinAndAtomicDuplicate(t *testing.T) {
	root := t.TempDir()
	a, _ := openStore(root)
	folder := add(t, a, "folder", "")
	nested := add(t, a, "folder", folder.ID)
	note := add(t, a, "note", nested.ID)
	note.Pinned = true
	note.TopPinned = true
	note.Width = "wide"
	note.Reading = true
	code, b := call(t, a, "PUT", "/api/items/"+note.ID, note)
	if code != 200 {
		t.Fatal(code, string(b))
	}
	_ = json.Unmarshal(b, &note)
	reopen, _ := openStore(root)
	found := false
	for _, x := range reopen.state.Items {
		if x.ID == note.ID {
			found = x.Pinned && x.TopPinned
		}
	}
	if !found {
		t.Fatal("pin and favorite flags lost")
	}
	revisions := map[string]int{folder.ID: folder.Revision, note.ID: note.Revision}
	code, b = call(t, a, "POST", "/api/duplicate", map[string]any{"ids": []string{folder.ID, note.ID}, "revisions": revisions})
	if code != 201 {
		t.Fatal(code, string(b))
	}
	var result struct {
		Items   []Item   `json:"items"`
		Created []string `json:"created"`
	}
	_ = json.Unmarshal(b, &result)
	if len(result.Created) != 1 || len(result.Items) != 6 {
		t.Fatal("overlapping selection copied more than once", string(b))
	}
	var copiedFolder, copiedNested, copiedNote Item
	for _, x := range result.Items {
		if x.ID == result.Created[0] {
			copiedFolder = x
		}
	}
	for _, x := range result.Items {
		if x.Parent == copiedFolder.ID {
			copiedNested = x
		}
	}
	for _, x := range result.Items {
		if x.Parent == copiedNested.ID {
			copiedNote = x
		}
	}
	if copiedFolder.Title != folder.Title+" 副本" || copiedNested.Title != nested.Title || copiedNote.Title != note.Title {
		t.Fatal("copy titles differ")
	}
	if copiedNote.Text != note.Text || copiedNote.Width != "wide" || copiedNote.Pinned || copiedNote.TopPinned || copiedNote.Reading {
		t.Fatalf("copy metadata: %+v", copiedNote)
	}
	count := len(a.state.Items)
	code, _ = call(t, a, "POST", "/api/duplicate", map[string]any{"ids": []string{note.ID}, "revisions": map[string]int{note.ID: 1}})
	if code != 409 || len(a.state.Items) != count {
		t.Fatal("stale duplicate changed data")
	}
	// A failed atomic persist must leave all generated copies out of memory.
	a.root = filepath.Join(root, "missing")
	code, _ = call(t, a, "POST", "/api/duplicate", map[string]any{"ids": []string{folder.ID}, "revisions": revisions})
	if code != 500 || len(a.state.Items) != count {
		t.Fatal("failed duplicate changed data")
	}
}

func TestMonitorBoardPersistenceAndCustomization(t *testing.T) {
	root := t.TempDir()
	a, err := openFixtureStore(root)
	if err != nil {
		t.Fatal(err)
	}
	a.monitor.SkipProbes = true

	code, b := call(t, a, "GET", "/api/monitor", nil)
	if code != 200 {
		t.Fatalf("get monitor: %d %s", code, b)
	}
	var board MonitorBoard
	if err := json.Unmarshal(b, &board); err != nil {
		t.Fatal(err)
	}
	if len(board.Groups) < 2 || len(board.Widgets) < 5 {
		t.Fatalf("unexpected fixture board: %+v", board)
	}

	// Custom rename and threshold update on external disk temperature.
	code, b = call(t, a, "PUT", "/api/monitor/widgets/ext-disk-temp", map[string]any{
		"name":        "测试盘 雷电盘温度",
		"manualValue": 68.5,
		"warnAbove":   65.0,
	})
	if code != 200 {
		t.Fatalf("update widget: %d %s", code, b)
	}
	_ = json.Unmarshal(b, &board)
	foundRenamed := false
	for _, w := range board.Widgets {
		if w.ID == "ext-disk-temp" {
			foundRenamed = true
			if w.Name != "测试盘 雷电盘温度" || w.Status != "warning" {
				t.Fatalf("widget rename/status mismatch: %+v", w)
			}
		}
	}
	if !foundRenamed {
		t.Fatal("ext-disk-temp missing")
	}

	// Create custom group and custom AI subscription widget.
	code, b = call(t, a, "POST", "/api/monitor/groups", map[string]any{"name": "云端算力", "icon": "cloud"})
	if code != 201 {
		t.Fatalf("create group: %d %s", code, b)
	}
	_ = json.Unmarshal(b, &board)
	newGroupID := board.Groups[len(board.Groups)-1].ID

	code, b = call(t, a, "POST", "/api/monitor/widgets", map[string]any{
		"name":      "Hermes 节点余额",
		"group":     newGroupID,
		"kind":      "custom_ai_balance",
		"unit":      "¥",
		"value":     180.5,
		"min":       0,
		"max":       500,
		"warnBelow": 30,
		"subtitle":  "Hermes Agent 集群",
	})
	if code != 201 {
		t.Fatalf("create widget: %d %s", code, b)
	}

	// Reopen store and verify custom name, group, and widget persisted.
	reopened, err := openStore(root)
	if err != nil {
		t.Fatal(err)
	}
	reopened.monitor.SkipProbes = true
	code, b = call(t, reopened, "GET", "/api/monitor", nil)
	if code != 200 {
		t.Fatal(code)
	}
	_ = json.Unmarshal(b, &board)
	if len(board.Groups) != 3 {
		t.Fatalf("expected 3 groups after reopen, got %d", len(board.Groups))
	}
	hasHermes := false
	for _, w := range board.Widgets {
		if w.Name == "Hermes 节点余额" && w.Group == newGroupID {
			hasHermes = true
		}
	}
	if !hasHermes {
		t.Fatal("custom widget not persisted across reopen")
	}
}
