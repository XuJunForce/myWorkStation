package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestMultipleDocumentLibraries(t *testing.T) {
	root := t.TempDir()
	other := t.TempDir()
	a, e := openStore(root)
	if e != nil {
		t.Fatal(e)
	}
	h := a.handler(t.TempDir())
	call := func(method, path, key string, body any) *httptest.ResponseRecorder {
		t.Helper()
		b, _ := json.Marshal(body)
		r := httptest.NewRequest(method, "http://127.0.0.1"+path, bytes.NewReader(b))
		r.RemoteAddr = "127.0.0.1:1234"
		if key != "" {
			r.Header.Set("X-Document-Library", key)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	added := call("POST", "/api/libraries", "default", map[string]string{"path": other})
	if added.Code != 200 {
		t.Fatalf("add: %d %s", added.Code, added.Body.String())
	}
	var listing struct {
		Locations []libraryLocation `json:"locations"`
	}
	json.Unmarshal(added.Body.Bytes(), &listing)
	key := listing.Locations[1].ID
	if w := call("POST", "/api/libraries", "default", map[string]string{"path": other}); w.Code != 409 {
		t.Fatalf("duplicate: %d", w.Code)
	}
	if w := call("POST", "/api/items", key, map[string]string{"kind": "note", "title": "第二个库"}); w.Code != 201 {
		t.Fatalf("create: %d %s", w.Code, w.Body.String())
	}
	if w := call("GET", "/api/items", "default", nil); w.Code != 200 || bytes.Contains(w.Body.Bytes(), []byte("第二个库")) {
		t.Fatalf("default leaked: %s", w.Body.String())
	}
	if w := call("GET", "/api/v1/writing/articles", key, nil); w.Code != 200 || !bytes.Contains(w.Body.Bytes(), []byte("第二个库")) {
		t.Fatalf("v1 isolation: %d %s", w.Code, w.Body.String())
	}
	// Same asset name in separate libraries must resolve from the selected root.
	asset := "0123456789abcdef0123456789abcdef.png"
	os.WriteFile(filepath.Join(root, "assets", asset), []byte("default image"), 0600)
	os.WriteFile(filepath.Join(other, "assets", asset), []byte("other image"), 0600)
	if w := call("GET", "/api/assets/"+asset, key, nil); w.Body.String() != "other image" {
		t.Fatalf("asset: %s", w.Body.String())
	}
	selected := call("PUT", "/api/libraries", "default", map[string]string{"id": key})
	if selected.Code != 200 || len(selected.Result().Cookies()) == 0 {
		t.Fatalf("select: %s", selected.Body.String())
	}
	if w := call("DELETE", "/api/libraries", key, map[string]string{"id": key}); w.Code != 409 {
		t.Fatalf("active removed: %d", w.Code)
	}
	// Reload the registry and verify persisted documents and locations.
	restarted, e := openStore(root)
	if e != nil {
		t.Fatal(e)
	}
	h = restarted.handler(t.TempDir())
	if w := call("GET", "/api/items", key, nil); !bytes.Contains(w.Body.Bytes(), []byte("第二个库")) {
		t.Fatalf("restart: %s", w.Body.String())
	}
	if w := call("DELETE", "/api/libraries", "default", map[string]string{"id": key}); w.Code != 200 {
		t.Fatalf("remove: %s", w.Body.String())
	}
	if _, e = os.Stat(filepath.Join(other, "library.json")); e != nil {
		t.Fatal("removal deleted documents", e)
	}
	if w := call("GET", "/api/items", key, nil); w.Code != 409 {
		t.Fatalf("stale tab should fail: %d", w.Code)
	}
	if w := call("POST", "/api/libraries", "default", map[string]string{"path": filepath.Join(other, "missing")}); w.Code != 400 {
		t.Fatalf("missing accepted: %d", w.Code)
	}
	if w := call("POST", "/api/libraries", "default", map[string]string{"path": "relative"}); w.Code != 400 {
		t.Fatalf("relative accepted: %d", w.Code)
	}
	if w := call(http.MethodGet, "/api/health", "", nil); !bytes.Contains(w.Body.Bytes(), []byte(root)) {
		t.Fatal("health storage changed")
	}

	// Test browsing filesystem and disks
	browseResp := call("GET", "/api/libraries/browse?path="+other, "default", nil)
	if browseResp.Code != 200 {
		t.Fatalf("browse failed: %d %s", browseResp.Code, browseResp.Body.String())
	}
	var bResult libraryBrowseResponse
	if err := json.Unmarshal(browseResp.Body.Bytes(), &bResult); err != nil {
		t.Fatalf("browse unmarshal failed: %v", err)
	}
	if len(bResult.Disks) == 0 {
		t.Fatal("browse should return at least one disk")
	}

	// Test mkdirAPI
	mkResp := call("POST", "/api/libraries/mkdir", "default", map[string]string{
		"parent": other,
		"name":   "新建测试库",
	})
	if mkResp.Code != 200 {
		t.Fatalf("mkdir failed: %d %s", mkResp.Code, mkResp.Body.String())
	}
	createdDir := filepath.Join(other, "新建测试库")
	if fi, err := os.Stat(createdDir); err != nil || !fi.IsDir() {
		t.Fatalf("created dir not found: %v", err)
	}

	// Test duplicate mkdir fails
	mkDup := call("POST", "/api/libraries/mkdir", "default", map[string]string{
		"parent": other,
		"name":   "新建测试库",
	})
	if mkDup.Code != 409 {
		t.Fatalf("duplicate mkdir should return 409, got: %d", mkDup.Code)
	}
}
