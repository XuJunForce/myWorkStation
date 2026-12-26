package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

func TestFeishuImageImportStoresImageAndCleansDownload(t *testing.T) {
	root := t.TempDir()
	app, err := openStore(root)
	if err != nil {
		t.Fatal(err)
	}
	png, err := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a33sAAAAASUVORK5CYII=")
	if err != nil {
		t.Fatal(err)
	}
	fixture := filepath.Join(t.TempDir(), "fixture.png")
	if err := os.WriteFile(fixture, png, 0600); err != nil {
		t.Fatal(err)
	}
	binDir := t.TempDir()
	cli := []byte(`#!/bin/sh
test "$*" = 'docs +media-download --as user --token DemoMediaToken --output image.download' || exit 1
/bin/cp "$MWS_IMAGE_FIXTURE" image.download
`)
	if err := os.WriteFile(filepath.Join(binDir, "lark-cli"), cli, 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("MWS_IMAGE_FIXTURE", fixture)
	scratch := t.TempDir()
	t.Setenv("TMPDIR", scratch)

	code, body := call(t, app, http.MethodPost, "/api/upload/feishu-image", map[string]string{"token": "DemoMediaToken"})
	if code != http.StatusCreated {
		t.Fatalf("import: %d %s", code, body)
	}
	var result struct{ URL string }
	if err := json.Unmarshal(body, &result); err != nil {
		t.Fatal(err)
	}
	code, data := call(t, app, http.MethodGet, result.URL, nil)
	if code != http.StatusOK || !bytes.Equal(data, png) {
		t.Fatalf("unexpected image response: status %d, bytes %d", code, len(data))
	}
	code, _ = call(t, app, http.MethodPost, "/api/upload/feishu-image", map[string]string{"url": "https://example.com/image.png"})
	if code != http.StatusBadRequest {
		t.Fatalf("non-Feishu URL returned %d", code)
	}
	code, _ = call(t, app, http.MethodPost, "/api/upload/feishu-image", map[string]string{"token": "MissingMediaToken"})
	if code != http.StatusBadGateway {
		t.Fatalf("unavailable Feishu asset returned %d", code)
	}
	items, err := filepath.Glob(filepath.Join(scratch, "mws-feishu-image-*"))
	if err != nil || len(items) != 0 {
		t.Fatalf("temporary downloads left: %v, %v", items, err)
	}
}
