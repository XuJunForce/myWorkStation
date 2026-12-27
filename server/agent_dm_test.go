package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

type dmTestUpload struct {
	name string
	data []byte
}

func postDMFiles(t *testing.T, a *App, msg postAgentMessage, files []dmTestUpload, want int) agentSnap {
	t.Helper()
	var data bytes.Buffer
	body := multipart.NewWriter(&data)
	meta, err := json.Marshal(msg)
	if err != nil {
		t.Fatal(err)
	}
	if err := body.WriteField("message", string(meta)); err != nil {
		t.Fatal(err)
	}
	for _, file := range files {
		part, err := body.CreateFormFile("file", file.name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = part.Write(file.data); err != nil {
			t.Fatal(err)
		}
	}
	if err := body.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("POST", "http://127.0.0.1/api/agents/messages", &data)
	req.Header.Set("Content-Type", body.FormDataContentType())
	w := httptest.NewRecorder()
	a.handler("").ServeHTTP(w, req)
	if w.Code != want {
		t.Fatalf("postDMFiles returned %d: %s", w.Code, w.Body.String())
	}
	var result agentSnap
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	return result
}

func TestAgentDMLocalFilesAcrossRestartAndRecall(t *testing.T) {
	a, root := agentApp(t)
	h := a.agents
	var paths []string
	var prompt string
	h.Runner = func(ctx context.Context, agent Agent, input string) (string, error) {
		paths, _ = ctx.Value(agentImagePathsKey{}).([]string)
		prompt = input
		return "已收到", nil
	}
	// Repeated filenames are distinct uploads. An HTML file disguised as a
	// PNG must never be rendered by the browser or sent to a vision model.
	png := []byte("\x89PNG\r\n\x1a\nimage")
	files := []dmTestUpload{{"../私信核对表.png", []byte("<html>download only</html>")}}
	for i := 0; i < 35; i++ {
		files = append(files, dmTestUpload{"截图.png", png})
	}
	s := postDMFiles(t, a, postAgentMessage{Channel: "dm:codex", AsTask: true}, files, 201)
	h.Wait()
	if s.Task == nil || s.Task.Assignee != "codex" || s.Task.Title == "" || s.Message == nil ||
		len(s.Message.Attachments) != len(files) || s.Message.Content != "" || !slices.Equal(s.Message.Mentions, []string{"codex"}) {
		t.Fatalf("attachment-only message did not reach its owner: %+v", s.Task)
	}
	if len(paths) != len(files)-1 || !strings.Contains(prompt, paths[0]) || !strings.Contains(prompt, "私信核对表.png") {
		t.Fatalf("unexpected vision input or prompt: %d paths", len(paths))
	}
	for _, path := range paths {
		b, err := os.ReadFile(path)
		if err != nil || !bytes.Equal(b, png) {
			t.Fatal("missing local image", err)
		}
	}
	m := s.Message
	file := m.Attachments[0]
	if file.Name != "私信核对表.png" || file.Type != "application/octet-stream" || file.Size != int64(len(files[0].data)) {
		t.Fatalf("bad file metadata: %+v", file)
	}
	agentCall(t, a, "POST", "/api/agents/messages/"+m.ID, map[string]any{"action": "pin"}, 200)
	// Move the conversation to the cold archive and backdate it by years.
	// This exercises the real archive reader without filling 50,000 rows.
	for i := range h.ws.Messages {
		h.ws.Messages[i].Created = "2020-01-01T01:00:00Z"
	}
	h.archive, h.ws.Messages, h.archiveDirty = h.ws.Messages, nil, true
	if err := h.persistLocked(); err != nil {
		t.Fatal(err)
	}
	var err error
	a.agents, err = openAgentHub(root)
	if err != nil {
		t.Fatal(err)
	}
	a.agents.Runner = MockAgentRunner
	if len(a.agents.archive) == 0 {
		t.Fatal("history did not survive restart")
	}
	path := "/api/agents/messages/" + m.ID + "/attachments/"
	load := func(path string, status int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest("GET", "http://127.0.0.1"+path, nil)
		w := httptest.NewRecorder()
		a.handler("").ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("GET %s: %d, expected %d", path, w.Code, status)
		}
		return w
	}
	download := load(path+file.ID, 200)
	if !strings.HasPrefix(download.Header().Get("Content-Disposition"), "attachment") || !bytes.Equal(download.Body.Bytes(), files[0].data) {
		t.Fatal("untrusted file incorrectly returned inline or contents changed")
	}
	preview := load(path+m.Attachments[1].ID, 200)
	if !strings.HasPrefix(preview.Header().Get("Content-Disposition"), "inline") || preview.Header().Get("Content-Type") != "image/png" ||
		!bytes.Equal(preview.Body.Bytes(), png) {
		t.Fatal("preview changed original bytes")
	}
	load("/api/agents/messages/wrong/attachments/"+file.ID, 404)
	load(strings.Replace(path, "/api/", "/api/v1/", 1)+file.ID+"?download=1", 200)
	results := load("/api/agents/search?channel=dm:codex&q="+url.QueryEscape("私信核对表"), 200)
	if !strings.Contains(results.Body.String(), m.ID) || !strings.Contains(results.Body.String(), file.Name) {
		t.Fatal("old attachment not searchable")
	}
	var sections map[string]agentSyncSection
	if err := json.Unmarshal(load("/api/agents/sync?channel=dm:codex&files=1&pins=1", 200).Body.Bytes(), &sections); err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(sections["files"].Data, []byte(file.ID)) || !bytes.Contains(sections["pins"].Data, []byte(m.ID)) {
		t.Fatal("archived attachment or pin missing from the DM")
	}
	agentCall(t, a, "POST", "/api/agents/messages/"+m.ID, map[string]any{"action": "recall"}, 200)
	load(path+file.ID, 404)
	if entries, err := os.ReadDir(a.agents.attachmentDir()); err != nil || len(entries) != 0 {
		t.Fatal("recall leaked local files", err)
	}
	if strings.Contains(load("/api/agents/search?channel=dm:codex&q="+url.QueryEscape("私信核对表"), 200).Body.String(), file.Name) {
		t.Fatal("recalled attachment still searchable")
	}
}

func TestAgentDMFileCommitRollback(t *testing.T) {
	a, root := agentApp(t)
	h := a.agents
	files := []dmTestUpload{{"notes.dat", []byte("persistent file")}}
	meta := postAgentMessage{Channel: "dm:codex"}
	manifest := filepath.Join(root, "agents.json")
	if err := os.Mkdir(manifest, 0700); err != nil {
		t.Fatal(err)
	}
	postDMFiles(t, a, meta, files, 500)
	postDMFiles(t, a, postAgentMessage{Channel: "dm:missing"}, files, 404)
	postDMFiles(t, a, postAgentMessage{Channel: "dm:codex", Content: "@hermes 跨私信"}, files, 409)
	if entries, err := os.ReadDir(h.attachmentDir()); err != nil || len(entries) != 0 {
		t.Fatal("orphaned files after failed request", err)
	}
	if err := os.Remove(manifest); err != nil {
		t.Fatal(err)
	}
	m := postDMFiles(t, a, meta, files, 201).Message
	h.Wait()
	if err := os.Rename(manifest, manifest+".backup"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(manifest, 0700); err != nil {
		t.Fatal(err)
	}
	agentCall(t, a, "POST", "/api/agents/messages/"+m.ID, map[string]any{"action": "recall"}, 500)
	path := h.attachmentPath(m.Attachments[0])
	if data, err := os.ReadFile(path); err != nil || !bytes.Equal(data, files[0].data) || h.message(m.ID).Recalled != "" {
		t.Fatal("failed recall lost the attachment", err)
	}
	if err := os.Remove(manifest); err != nil {
		t.Fatal(err)
	}
	agentCall(t, a, "POST", "/api/agents/messages/"+m.ID, map[string]any{"action": "delete"}, 200)
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("deleted attachment still on disk")
	}
}

func TestAgentDMReadStateAndAccess(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	const channel = "dm:codex"
	update := func(patch map[string]any, status int) AgentChannel {
		t.Helper()
		agentCall(t, a, "PUT", "/api/agents/channels/"+channel, patch, status)
		return h.ws.Channels[h.channelIdx(channel)]
	}
	dm := update(map[string]any{"pinned": true, "dmSection": " 本机开发 "}, 200)
	if !dm.IsDM || !dm.Pinned || dm.DMSection != "本机开发" || !slices.Equal(dm.Members, []string{"codex"}) {
		t.Fatalf("bad DM settings: %+v", dm)
	}
	update(map[string]any{"members": []string{"hermes"}}, 400)
	update(map[string]any{"visibility": "public"}, 400)
	agentCall(t, a, "PUT", "/api/agents/channels/general", map[string]any{"dmHidden": true}, 400)
	dm = update(map[string]any{"dmHidden": true}, 200)
	if !dm.DMHidden || dm.Pinned {
		t.Fatal("closed DM still shown or pinned")
	}
	first := h.addMessageLocked(AgentMessage{Channel: channel, Author: "codex", Content: "第一条"})
	second := h.addMessageLocked(AgentMessage{Channel: channel, Author: "codex", Content: "第二条"})
	dm = update(map[string]any{"readThrough": first.ID}, 200)
	if dm.DMHidden || dm.DMUnread != 2 || dm.DMLatest != second.ID {
		t.Fatal("a stale tab acknowledged a newer delivery or failed to reopen the DM")
	}
	if update(map[string]any{"readThrough": second.ID}, 200).DMUnread != 0 || update(map[string]any{"action": "mark_unread"}, 200).DMUnread != 1 {
		t.Fatal("manual mark read/unread was not persisted")
	}
	agentCall(t, a, "POST", "/api/agents/messages", postAgentMessage{Channel: "dm:hermes", Thread: first.ID, Content: "其他对话"}, 400)
	agentCall(t, a, "DELETE", "/api/agents/members/codex?workspace=keep", nil, 200)
	agentCall(t, a, "POST", "/api/agents/messages", postAgentMessage{Channel: channel, Content: "只读"}, 409)
	if h.message(first.ID) == nil || h.channelIdx(channel) < 0 {
		t.Fatal("archive lost DM history")
	}
}

func TestAgentDMSearchBeyondFirstPage(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	h.ensureDMChannelLocked("dm:codex")
	for i := 0; i < 2*agentSearchLimit+1; i++ {
		h.addMessageLocked(AgentMessage{Channel: "dm:codex", Author: "user", Content: fmt.Sprintf("本地检索 %d", i)})
	}
	h.addMessageLocked(AgentMessage{Channel: "general", Author: "user", Content: "本地检索 其他频道"})
	for _, sort := range []string{"relevant", "recent"} {
		seen := map[string]bool{}
		for offset := 0; offset <= 2*agentSearchLimit; offset += agentSearchLimit {
			path := fmt.Sprintf("/api/agents/search?q=%s&channel=dm:codex&offset=%d&sort=%s", url.QueryEscape("本地检索"), offset, sort)
			status, b := call(t, a, "GET", path, nil)
			var result struct {
				Total    int
				Messages []AgentMessage
			}
			if status != 200 || json.Unmarshal(b, &result) != nil || result.Total != 2*agentSearchLimit+1 || len(result.Messages) > agentSearchLimit {
				t.Fatalf("unexpected result for %s", path)
			}
			for _, m := range result.Messages {
				if m.Channel != "dm:codex" || seen[m.ID] {
					t.Fatal("wrong channel or duplicate search result")
				}
				seen[m.ID] = true
			}
		}
		if len(seen) != 2*agentSearchLimit+1 {
			t.Fatal("search results silently truncated")
		}
	}
}

// Run against the same storage engine as npm start. This crosses the 1,000
// default part limit of ParseMultipartForm, then reloads the cold archive.
func TestConversationMySQLArchivedImageBatch(t *testing.T) {
	if os.Getenv("MWS_TEST_MYSQL") != "1" {
		t.Skip("set MWS_TEST_MYSQL=1 with MySQL 8.4 installed")
	}
	t.Chdir("..")
	root := t.TempDir()
	open := func() (*App, func()) {
		db, stop, err := startWorkspaceDB(root)
		if err != nil {
			t.Fatal(err)
		}
		a, err := openWorkspace(root, db)
		if err != nil {
			stop()
			t.Fatal(err)
		}
		a.agents.Runner = MockAgentRunner
		a.monitor.SkipProbes = true
		return a, stop
	}
	png, err := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
	if err != nil {
		t.Fatal(err)
	}
	const count = 1005
	var mid string
	func() {
		a, stop := open()
		defer stop()
		agentCall(t, a, "POST", "/api/agents/members", map[string]string{"name": "存储验证", "handle": "archive-check", "runtime": "codex"}, 201)
		files := make([]dmTestUpload, count)
		for i := range files {
			files[i] = dmTestUpload{fmt.Sprintf("样张-%04d.png", i+1), png}
		}
		result := postDMFiles(t, a, postAgentMessage{Channel: "dm:archive-check", Timeline: true, Content: "批量附件归档"}, files, 201)
		h := a.agents
		h.Wait()
		if result.Message == nil || len(result.Message.Attachments) != count {
			t.Fatal("batch truncated on upload")
		}
		mid = result.Message.ID
		for i := range h.ws.Messages {
			h.ws.Messages[i].Created = "2020-01-01T01:00:00Z"
		}
		h.archive, h.ws.Messages, h.archiveDirty = h.ws.Messages, nil, true
		if err := h.persistLocked(); err != nil {
			t.Fatal(err)
		}
	}()
	a, stop := open()
	defer stop()
	m := a.agents.message(mid)
	if m == nil || len(m.Attachments) != count || len(m.Readers) != 1 || !m.Timeline || len(a.agents.archive) == 0 {
		t.Fatal("incomplete archive after MySQL restart")
	}
	for _, i := range []int{0, count - 1} {
		file := m.Attachments[i]
		if file.Name != fmt.Sprintf("样张-%04d.png", i+1) {
			t.Fatal("attachment order changed")
		}
		endpoint := "/api/agents/messages/" + mid + "/attachments/" + file.ID
		w := httptest.NewRecorder()
		a.handler("").ServeHTTP(w, httptest.NewRequest("GET", "http://127.0.0.1"+endpoint, nil))
		if w.Code != 200 || w.Header().Get("Content-Type") != "image/png" || !bytes.Equal(w.Body.Bytes(), png) {
			t.Fatalf("attachment %d failed", i)
		}
	}
}
