package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

func botShareArchive(t *testing.T, extra string, corrupt bool) []byte {
	t.Helper()
	files := [][2]string{
		{"SOUL.md", "先核对事实\nCUSTOM_API_KEY = do-not-show\n明确来源"},
		{"dev.orca.bot-sharing/bot.json", `{"schemaVersion":1,"name":"agec 移植","purpose":"整理反馈","agentHint":"claude","tools":[{"name":"test"}],"connectors":[{"kind":"slack"}],"schedules":[{"name":"简报","rrule":"0 9 * * 1-5","prompt":"检查进展","timezone":"Asia/Shanghai","results":"chat","enabled":true}],"memory":[{"topic":"style"}],"skills":[{"name":"draft"}],"eventSuggestions":[]}`},
		{"memory/style.md", "偏好表格\n-----BEGIN RSA PRIVATE KEY-----\ndo-not-show\n-----END RSA PRIVATE KEY-----"},
		{"skills/draft/SKILL.md", "---\nname: draft\n---\n写摘要"},
		{"skills/draft/README.md", "不作为指令载入"},
		{extra, "do-not-show"},
	}
	var inventory []map[string]any
	for _, f := range files {
		inventory = append(inventory, map[string]any{"path": f[0], "size": len(f[1]), "sha256": botDigest([]byte(f[1]))})
	}
	if corrupt {
		inventory[0]["sha256"] = strings.Repeat("0", 64)
	}
	manifest, err := json.Marshal(map[string]any{"schemaVersion": 1, "kind": "bot", "files": inventory})
	if err != nil {
		t.Fatal(err)
	}
	var data bytes.Buffer
	z := gzip.NewWriter(&data)
	tw := tar.NewWriter(z)
	for _, f := range append([][2]string{{"dev.orca.bot-sharing/manifest.json", string(manifest)}}, files...) {
		if err := tw.WriteHeader(&tar.Header{Name: f[0], Mode: 0600, Size: int64(len(f[1])), Typeflag: tar.TypeReg}); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write([]byte(f[1])); err != nil {
			t.Fatal(err)
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	return data.Bytes()
}

func TestBotAgecPackagePreviewAndCreate(t *testing.T) {
	a, _ := botFixture(t)
	archive := botShareArchive(t, "memory/login.md", false)
	req := httptest.NewRequest("POST", "http://127.0.0.1:47821/api/bots/import", bytes.NewReader(archive))
	w := httptest.NewRecorder()
	a.handler(t.TempDir()).ServeHTTP(w, req)
	var pkg botImportPreview
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &pkg) != nil {
		t.Fatal(w.Code, w.Body.String())
	}
	if len(a.bots.ws.Agents) != 1 || strings.Contains(w.Body.String(), "do-not-show") || pkg.Name != "agec 移植" || pkg.Soul != "先核对事实\n明确来源" || !strings.Contains(pkg.Memory, "偏好表格") || len(pkg.Skills) != 1 || !strings.Contains(pkg.Skills["draft"], "写摘要") || len(pkg.Rules) != 1 || pkg.Rules[0].Enabled || pkg.Skipped != 4 {
		t.Fatalf("%+v", pkg)
	}
	created := botCall(t, a, "POST", "", map[string]any{"name": pkg.Name, "persona": pkg.Soul, "runtime": "codex", "bot": pkg}, 201).Agent
	if created.MemoryMD != pkg.Memory || created.Runtime != "codex" || a.bots.ws.Bots.Profiles[created.ID].Rules[0].Enabled {
		t.Fatal("unsafe import defaults")
	}
	for _, bad := range [][]byte{archive[:len(archive)-3], botShareArchive(t, "memory/a.md", true), botShareArchive(t, "../SOUL.md", false), botShareArchive(t, "SOUL.md", false)} {
		if _, err := readBotPackage(bytes.NewReader(bad)); err == nil {
			t.Fatal("accepted unsafe archive")
		}
	}
}
