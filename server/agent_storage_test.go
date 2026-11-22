package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

func TestAgentFailedMutationCanRetryWithoutDuplicates(t *testing.T) {
	a, root := agentApp(t)
	h := a.agents
	var runs atomic.Int32
	h.Runner = func(context.Context, Agent, string) (string, error) {
		runs.Add(1)
		return "saved reply", nil
	}
	path := filepath.Join(root, "agents.json")
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	body := map[string]any{"channel": "general", "content": "@hermes durable request", "asTask": true, "lockAssignee": true}
	code, response := call(t, a, "POST", "/api/agents/messages", body)
	h.Wait()
	if code != 500 || !strings.Contains(string(response), "agent_save_failed") || runs.Load() != 0 {
		t.Fatalf("failed submit returned %d %s and launched %d runs", code, response, runs.Load())
	}
	for _, message := range h.ws.Messages {
		if message.Content == body["content"] {
			t.Fatal("failed request left a message in the workspace")
		}
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	result := agentCall(t, a, "POST", "/api/agents/messages", body, 201)
	h.Wait()
	reopened, err := openAgentHub(root)
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	for _, message := range reopened.ws.Messages {
		if message.Content == body["content"] {
			count++
		}
	}
	if count != 1 || runs.Load() != 1 || result.Task == nil || findTask(reopened.ws, result.Task.ID).ID == "" {
		t.Fatalf("retry persisted %d requests and launched %d runs (task %+v)", count, runs.Load(), result.Task)
	}
}

func TestAgentRetriesBackgroundSaveWithoutReplayingRun(t *testing.T) {
	a, root := agentApp(t)
	h := a.agents
	started, finish := make(chan struct{}), make(chan struct{})
	var runs atomic.Int32
	h.Runner = func(context.Context, Agent, string) (string, error) {
		runs.Add(1)
		close(started)
		<-finish
		return "background test result", nil
	}
	post := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes preserve result"}, 201)
	awaitAgentSignal(t, started)
	path, backup := filepath.Join(root, "agents.json"), filepath.Join(root, "agents.backup")
	if err := os.Rename(path, backup); err != nil {
		close(finish)
		t.Fatal(err)
	}
	if err := os.Mkdir(path, 0700); err != nil {
		close(finish)
		t.Fatal(err)
	}
	close(finish)
	h.Wait()
	_, status := call(t, a, "GET", "/api/agents/sync", nil)
	if !strings.Contains(string(status), `"savePending":true`) {
		t.Fatalf("missing save status: %s", status)
	}
	agentCall(t, a, "POST", "/api/agents/retry-save", nil, 500)
	agentCall(t, a, "POST", "/api/agents/messages/"+post.Message.ID, map[string]string{"action": "save"}, 503)
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(backup, path); err != nil {
		t.Fatal(err)
	}
	agentCall(t, a, "POST", "/api/agents/retry-save", nil, 200)
	agentCall(t, a, "POST", "/api/agents/retry-save", nil, 200)
	reopened, err := openAgentHub(root)
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	for _, message := range reopened.ws.Messages {
		if message.Thread == post.Message.ID && message.Content == "background test result" {
			count++
		}
	}
	if count != 1 || runs.Load() != 1 || len(reopened.ws.PendingJobs) != 0 {
		t.Fatalf("retry persisted %d replies; executions %d; queue %+v", count, runs.Load(), reopened.ws.PendingJobs)
	}
}

func TestAgentArchivedHistoryAndIncrementalView(t *testing.T) {
	a, root := agentApp(t)
	h := a.agents
	h.ws.Messages = nil
	for i := 0; i <= agentMaxMessages; i++ {
		channel := "general"
		if i%2 == 1 {
			channel = "ops"
		}
		h.ws.Messages = append(h.ws.Messages, AgentMessage{
			ID: fmt.Sprintf("message-%05d", i), Channel: channel, Author: "user",
			Kind: "message", Content: fmt.Sprintf("historical message #%05d", i), Created: "2025-01-01T00:00:00Z",
		})
	}
	h.ws.Messages[0].Content = "原始需求：归档验收"
	path := filepath.Join(root, "agents.json")
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	if err := h.persistLocked(); err == nil {
		t.Fatal("persist unexpectedly succeeded")
	}
	if len(h.archive) != 0 || len(h.ws.Messages) != agentMaxMessages+1 {
		t.Fatal("failed manifest commit truncated live history")
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := h.persistLocked(); err != nil {
		t.Fatal(err)
	}
	if len(h.ws.Messages) != agentRetainMessages || len(h.archive)+len(h.ws.Messages) != agentMaxMessages+1 {
		t.Fatalf("retention failed: active %d, archive %d", len(h.ws.Messages), len(h.archive))
	}
	var err error
	a.agents, err = openAgentHub(root)
	if err != nil {
		t.Fatal(err)
	}

	a.agents.Runner = MockAgentRunner

	const endpoint = "/api/agents/sync?channel=general"
	sync := func(path, etag string, known map[string]string) (*httptest.ResponseRecorder, map[string]agentSyncSection) {
		t.Helper()
		r := httptest.NewRequest("GET", "http://127.0.0.1"+path, nil)
		r.Header.Set("If-None-Match", etag)
		keys, _ := json.Marshal(known)
		r.Header.Set("X-Agent-Sections", string(keys))
		w := httptest.NewRecorder()
		a.handler("").ServeHTTP(w, r)
		var sections map[string]agentSyncSection
		if w.Code != http.StatusOK && w.Code != http.StatusNotModified {
			t.Fatalf("sync returned %d: %s", w.Code, w.Body.String())
		}
		if w.Code == http.StatusOK {
			if err := json.Unmarshal(w.Body.Bytes(), &sections); err != nil {
				t.Fatal(err)
			}
		}
		return w, sections
	}
	decodePage := func(sections map[string]agentSyncSection) agentMessagePage {
		t.Helper()
		var page agentMessagePage
		if err := json.Unmarshal(sections["channel"].Data, &page); err != nil {
			t.Fatal(err)
		}
		return page
	}
	latest, sections := sync(endpoint, "", nil)
	page := decodePage(sections)
	if len(page.Messages) != agentPageSize || page.Before == "" || latest.Body.Len() >= 32<<10 {
		t.Fatalf("unbounded history response: %d records, %d bytes", len(page.Messages), latest.Body.Len())
	}
	_, legacy := call(t, a, "GET", "/api/agents", nil)
	t.Logf("channel first page: %d bytes; legacy snapshot: %d bytes", latest.Body.Len(), len(legacy))
	if got := page.Messages[len(page.Messages)-1].ID; got != "message-50000" {
		t.Fatalf("expected latest channel root, got %s", got)
	}
	known := map[string]string{}
	for name, section := range sections {
		known[name] = section.Key
	}
	unchanged, _ := sync(endpoint, latest.Header().Get("ETag"), known)
	if unchanged.Code != 304 || unchanged.Body.Len() != 0 {
		t.Fatalf("unchanged response: %d %s", unchanged.Code, unchanged.Body)
	}
	_, earlierSections := sync(endpoint+"&before="+page.Before, "", known)
	earlier := decodePage(earlierSections)
	if got := earlier.Messages[len(earlier.Messages)-1].ID; got != "message-49900" {
		t.Fatalf("expected consecutive earlier page, got %s", got)
	}
	agentCall(t, a, "POST", "/api/agents/messages/message-49998", map[string]string{"action": "react", "emoji": "👍"}, 200)
	_, changed := sync(endpoint, latest.Header().Get("ETag"), known)
	if len(changed) != 1 || changed["channel"].Key == "" {
		t.Fatalf("reaction refreshed unrelated sections: %v", changed)
	}
	code, data := call(t, a, "GET", "/api/agents/search?q=%E5%BD%92%E6%A1%A3%E9%AA%8C%E6%94%B6", nil)
	if code != 200 || !strings.Contains(string(data), `"archived":true`) {
		t.Fatalf("missing archived search match: %d %s", code, data)
	}
	_, archiveSections := sync(endpoint+"&focus=message-00000&thread=message-00000", "", nil)
	if archived := decodePage(archiveSections); len(archived.Messages) != 1 || archived.Messages[0].Content != "原始需求：归档验收" {
		t.Fatalf("could not open archived original: %+v", archived)
	}

	// Old roots remain actionable, and their updates survive a second restart.
	agentCall(t, a, "POST", "/api/agents/messages/message-00000", map[string]string{"action": "save"}, 200)
	agentCall(t, a, "POST", "/api/agents/messages", map[string]string{"channel": "general", "thread": "message-00000", "content": "归档后跟进"}, 201)
	a.agents.Wait()
	reopened, err := openAgentHub(root)
	if err != nil {
		t.Fatal(err)
	}
	if m := reopened.message("message-00000"); m == nil || !m.Saved {
		t.Fatal("archive edit did not survive restart")
	}
}
