package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

type fakeKnowledge struct {
	mu                              sync.Mutex
	uploads, updates, adds, removes int
	failAdd                         bool
	missingModel                    bool
	onChat                          func()
	contents                        []string
}

func knowledgeFixture(t *testing.T) (*App, *fakeKnowledge) {
	t.Helper()
	fake := &fakeKnowledge{}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fake.mu.Lock()
		defer fake.mu.Unlock()
		switch r.URL.Path {
		case "/health":
			reply(w, 200, map[string]bool{"status": true})
		case "/api/tags":
			names := []map[string]string{{"name": "qwen3:8b"}}
			if !fake.missingModel {
				names = append(names, map[string]string{"name": "qwen3-embedding:8b"})
			}
			reply(w, 200, map[string]any{"models": names})
		case "/api/v1/knowledge/create":
			reply(w, 200, map[string]string{"id": "kb-test"})
		case "/api/v1/files/":
			if err := r.ParseMultipartForm(1 << 20); err != nil {
				t.Error(err)
			}
			fake.uploads++
			file, header, err := r.FormFile("file")
			if err != nil {
				t.Error(err)
				w.WriteHeader(400)
				return
			}
			content, err := io.ReadAll(file)
			file.Close()
			if err != nil {
				t.Error(err)
				w.WriteHeader(400)
				return
			}
			fake.contents = append(fake.contents, string(content))
			fileID := "file-" + strings.TrimSuffix(header.Filename, ".md")
			if header.Filename == "article-test.md" {
				fileID = "file-test"
			}
			reply(w, 200, map[string]string{"id": fileID})
		case "/api/v1/knowledge/kb-test/file/add":
			fake.adds++
			if fake.failAdd {
				w.WriteHeader(500)
			} else {
				reply(w, 200, map[string]bool{"status": true})
			}
		case "/api/v1/files/file-test/data/content/update":
			fake.updates++
			var form struct {
				Content string `json:"content"`
			}
			if err := json.NewDecoder(r.Body).Decode(&form); err != nil {
				t.Error(err)
				w.WriteHeader(400)
				return
			}
			fake.contents = append(fake.contents, form.Content)
			reply(w, 200, map[string]bool{"status": true})
		case "/api/v1/files/file-test":
			fake.removes++
			reply(w, 200, map[string]bool{"status": true})
		case "/api/v1/retrieval/query/collection":
			reply(w, 200, map[string]any{"documents": [][]string{{"项目知识来自工作站文章", "其他服务的资料"}}, "metadatas": [][]map[string]string{{{"file_id": "file-test"}, {"file_id": "unowned-file"}}}})
		case "/api/chat":
			if fake.onChat != nil {
				fake.onChat()
			}
			reply(w, 200, map[string]any{"message": map[string]string{"content": "根据资料回答 [1]"}})
		default:
			t.Errorf("unexpected upstream request: %s %s", r.Method, r.URL.Path)
			w.WriteHeader(404)
		}
		if strings.HasPrefix(r.URL.Path, "/api/v1/") && r.Header.Get("Authorization") != "Bearer private-test-key" {
			t.Errorf("missing server credential")
		}
	}))
	t.Cleanup(upstream.Close)
	t.Setenv("MWS_OPENWEBUI_URL", upstream.URL)
	t.Setenv("MWS_OLLAMA_URL", upstream.URL)
	t.Setenv("MWS_OPENWEBUI_API_KEY", "private-test-key")
	app, _ := newTestApp(t)
	app.state.Items = []Item{{ID: "article-test", Kind: "note", Title: "知识文档", Text: "项目知识来自工作站文章", Content: json.RawMessage(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"项目知识来自工作站文章"}]}]}`)}}
	return app, fake
}
func TestKnowledgeIdenticalArticlesKeepDistinctIndexedContent(t *testing.T) {
	app, fake := knowledgeFixture(t)
	first := app.state.Items[0]
	copy := first
	copy.ID = "article-copy"
	if knowledgeHash(first) != knowledgeHash(copy) {
		t.Fatal("fixture articles should have identical content")
	}
	if knowledgeContent(first) == knowledgeContent(copy) {
		t.Fatal("separate articles must not trigger upstream duplicate-content rejection")
	}
	// A failed link retries through content/update; identity must survive both paths.
	fake.failAdd = true
	if err := app.knowledge.syncDocuments(context.Background(), app); err == nil {
		t.Fatal("expected failed link")
	}
	fake.failAdd = false
	if err := app.knowledge.syncDocuments(context.Background(), app); err != nil {
		t.Fatal(err)
	}
	if len(fake.contents) != 2 {
		t.Fatalf("expected upload and retry content: %v", fake.contents)
	}
	for _, content := range fake.contents {
		if !strings.Contains(content, "/writing/articles/"+first.ID) || !strings.Contains(content, first.Text) {
			t.Fatalf("missing article identity or body: %s", content)
		}
	}
}
func TestKnowledgeSyncLifecycleAndSourceFiltering(t *testing.T) {
	app, fake := knowledgeFixture(t)
	ctx := context.Background()
	if err := app.knowledge.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	if err := app.knowledge.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	fake.mu.Lock()
	if fake.uploads != 1 || fake.adds != 1 {
		t.Errorf("unchanged article was reindexed: uploads=%d adds=%d", fake.uploads, fake.adds)
	}
	fake.mu.Unlock()
	sources, err := app.knowledgeRetrieve(ctx, "项目知识")
	if err != nil || len(sources) != 1 || sources[0].ArticleID != "article-test" {
		t.Fatalf("unexpected sources: %+v %v", sources, err)
	}
	app.mu.Lock()
	app.state.Items[0].Title = "已修改"
	app.mu.Unlock()
	sources, err = app.knowledgeRetrieve(ctx, "项目知识")
	if err != nil || len(sources) != 0 {
		t.Fatalf("stale source escaped: %+v %v", sources, err)
	}
	if err = app.knowledge.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	fake.mu.Lock()
	if fake.uploads != 1 || fake.updates != 1 {
		t.Errorf("update should reuse file ID: %+v", fake)
	}
	fake.mu.Unlock()
	app.mu.Lock()
	app.state.Items[0].Deleted = true
	app.mu.Unlock()
	sources, err = app.knowledgeRetrieve(ctx, "项目知识")
	if err != nil || len(sources) != 0 {
		t.Fatalf("deleted source escaped: %+v %v", sources, err)
	}
	if err = app.knowledge.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	fake.mu.Lock()
	if fake.removes != 1 {
		t.Error("deleted article was not removed upstream")
	}
	fake.mu.Unlock()
	if len(app.knowledge.disk.Documents) != 0 {
		t.Error("deleted mapping retained")
	}
}
func TestKnowledgeFailedLinkRetriesWithoutDuplicateUpload(t *testing.T) {
	app, fake := knowledgeFixture(t)
	fake.failAdd = true
	if err := app.knowledge.syncDocuments(context.Background(), app); err == nil {
		t.Fatal("expected add failure")
	}
	doc := app.knowledge.disk.Documents["article-test"]
	if doc.FileID == "" || doc.Hash != "" {
		t.Fatalf("failed operation marked synced: %+v", doc)
	}
	restored, err := newKnowledge(app.root)
	if err != nil {
		t.Fatal(err)
	}
	app.knowledge = restored
	fake.mu.Lock()
	fake.failAdd = false
	fake.mu.Unlock()
	if err = app.knowledge.syncDocuments(context.Background(), app); err != nil {
		t.Fatal(err)
	}
	fake.mu.Lock()
	defer fake.mu.Unlock()
	if fake.uploads != 1 {
		t.Fatalf("retry duplicated upload: %d", fake.uploads)
	}
	info, err := os.Stat(filepath.Join(app.root, "openwebui-connection.json"))
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("connection must be private: %v %v", info, err)
	}
}
func TestKnowledgeMissingModelAndPrivateStatus(t *testing.T) {
	app, fake := knowledgeFixture(t)
	fake.missingModel = true
	if err := app.knowledge.syncDocuments(context.Background(), app); err == nil || !strings.Contains(err.Error(), "未就绪") {
		t.Fatalf("expected missing model: %v", err)
	}
	app.knowledge.disk.Password = "secret-password"
	app.knowledge.disk.Secret = "secret-signing-key"
	w := httptest.NewRecorder()
	app.knowledgeStatus(w, newReq("GET", "/api/knowledge", nil))
	for _, secret := range []string{"private-test-key", "secret-password", "secret-signing-key"} {
		if strings.Contains(w.Body.String(), secret) {
			t.Fatal("credential escaped to browser")
		}
	}
	var status map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &status); err != nil {
		t.Fatal(err)
	}
	if status["embeddingReady"] != false || status["indexed"] != float64(0) {
		t.Fatal("missing model reported ready")
	}
}
func TestKnowledgeAnswerAndConcurrentEdit(t *testing.T) {
	app, fake := knowledgeFixture(t)
	if err := app.knowledge.syncDocuments(context.Background(), app); err != nil {
		t.Fatal(err)
	}
	query := func() *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		app.knowledgeQuery(w, newReq("POST", "/api/knowledge/query", strings.NewReader(`{"query":"项目知识","model":"qwen3:8b"}`)))
		return w
	}
	w := query()
	if w.Code != 200 || !strings.Contains(w.Body.String(), "根据资料回答") {
		t.Fatalf("answer: %d %s", w.Code, w.Body.String())
	}
	fake.mu.Lock()
	fake.onChat = func() { app.mu.Lock(); app.state.Items[0].Deleted = true; app.mu.Unlock() }
	fake.mu.Unlock()
	w = query()
	if w.Code != 409 {
		t.Fatalf("answer used source deleted during generation: %d %s", w.Code, w.Body.String())
	}
}
func TestKnowledgeRejectsRemoteURLAndCorruptState(t *testing.T) {
	for _, raw := range []string{"https://example.com", "http://user:pass@localhost", "http://127.0.0.1:3000?token=x"} {
		t.Setenv("MWS_OPENWEBUI_URL", raw)
		if _, err := newKnowledge(t.TempDir()); err == nil {
			t.Fatal("accepted unsafe service URL")
		}
	}
	t.Setenv("MWS_OPENWEBUI_URL", "http://127.0.0.1:47831")
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "openwebui-connection.json"), []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := newKnowledge(root); err == nil {
		t.Fatal("silently overwrote corrupt config")
	}
}
func TestEmbeddingProviderFailureNeverBecomesHashVectors(t *testing.T) {
	for _, status := range []int{500, 200} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				reply(w, status, map[string]any{"data": []any{map[string]any{"index": 0, "embedding": []float32{1, 2}}}})
			}))
			defer provider.Close()
			client := &QwenClient{apiKey: "test", apiURL: provider.URL, model: "test", httpClient: provider.Client()}
			if vecs, _, err := client.Embed(context.Background(), []string{"测试"}, 1024); err == nil || vecs != nil {
				t.Fatal("provider failure silently produced embeddings")
			}
		})
	}
	client := &QwenClient{}
	if _, _, err := client.Embed(context.Background(), []string{"测试"}, 1024); err == nil {
		t.Fatal("missing credentials silently produced embeddings")
	}
}

// Test provider only: no hash vectorizer is compiled into the application.
// generateDeterministicVector is a deterministic fixture vectorizer.
// from text using n-gram token hashing and positional weights.
func generateDeterministicVector(text string, dim int) []float32 {
	vec := make([]float32, dim)
	tokens := tokenize(text)
	if len(tokens) == 0 {
		return vec
	}

	for pos, tok := range tokens {
		h := sha256.Sum256([]byte(tok))
		// distribute hash into dimensions
		for j := 0; j < 4; j++ {
			idx1 := int(h[j*4])<<8 | int(h[j*4+1])
			idx1 = idx1 % dim
			weight := 1.0 + float32(pos)*0.01
			if h[j*4+2]%2 == 0 {
				vec[idx1] += weight
			} else {
				vec[idx1] -= weight
			}
		}
	}

	// L2 normalization
	var norm float64
	for _, v := range vec {
		norm += float64(v * v)
	}
	if norm > 0 {
		scale := float32(1.0 / math.Sqrt(norm))
		for i := range vec {
			vec[i] *= scale
		}
	}
	return vec
}

func tokenize(text string) []string {
	var tokens []string
	clean := strings.ToLower(text)
	// Character n-grams for CJK + words for latin
	var wordBuf strings.Builder
	runes := []rune(clean)
	for i := 0; i < len(runes); i++ {
		r := runes[i]
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			wordBuf.WriteRune(r)
		} else {
			if wordBuf.Len() > 0 {
				tokens = append(tokens, wordBuf.String())
				wordBuf.Reset()
			}
			if r > 127 && !strings.ContainsRune(" \t\r\n，。！？；：、“”‘’（）《》【】", r) {
				// CJK unigram and bigram
				tokens = append(tokens, string(r))
				if i+1 < len(runes) && runes[i+1] > 127 {
					tokens = append(tokens, string([]rune{r, runes[i+1]}))
				}
			}
		}
	}
	if wordBuf.Len() > 0 {
		tokens = append(tokens, wordBuf.String())
	}
	return tokens
}

type knowledgeRoundTrip func(*http.Request) (*http.Response, error)

func (f knowledgeRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestKnowledgeQueryContinuesDuringIndexReplacement(t *testing.T) {
	app, _ := knowledgeFixture(t)
	k := app.knowledge
	if err := k.syncDocuments(context.Background(), app); err != nil {
		t.Fatal(err)
	}
	stable := Item{ID: "stable-doc", Kind: "note", Title: "可用资料", Content: json.RawMessage(`{"type":"doc"}`)}
	app.mu.Lock()
	app.state.Items = append(app.state.Items, stable)
	app.state.Items[0].Title = "正在修改的资料"
	app.mu.Unlock()
	k.mu.Lock()
	k.disk.Documents[stable.ID] = knowledgeDoc{FileID: "unowned-file", Hash: knowledgeHash(stable), Model: k.embedding}
	k.mu.Unlock()
	entered, release, finished := make(chan struct{}), make(chan struct{}), make(chan error, 1)
	k.client.Transport = knowledgeRoundTrip(func(r *http.Request) (*http.Response, error) {
		if strings.HasSuffix(r.URL.Path, "/data/content/update") {
			close(entered)
			<-release
		}
		return http.DefaultTransport.RoundTrip(r)
	})
	go func() { finished <- k.syncDocuments(context.Background(), app) }()
	select {
	case <-entered:
	case <-time.After(2 * time.Second):
		t.Fatal("index update did not start")
	}
	result := make(chan []knowledgeSource, 1)
	go func() {
		sources, err := app.knowledgeRetrieve(context.Background(), "资料")
		if err != nil {
			t.Error(err)
		}
		result <- sources
	}()
	select {
	case sources := <-result:
		if len(sources) != 1 || sources[0].ArticleID != stable.ID {
			t.Errorf("expected only stable source: %+v", sources)
		}
	case <-time.After(2 * time.Second):
		t.Error("retrieval blocked behind indexing")
	}
	close(release)
	if err := <-finished; err != nil {
		t.Fatal(err)
	}
	if knowledgeSyncInterval != 15*time.Minute {
		t.Fatal("document reconciliation must run every 15 minutes")
	}
}
func TestKnowledgeSessionTicketsAndContextAuthentication(t *testing.T) {
	app, _ := knowledgeFixture(t)
	app.knowledge.disk.Secret = "private-signing-key"
	w := httptest.NewRecorder()
	app.knowledgeSession(w, newReq("POST", "/api/knowledge/session", nil))
	if w.Code != 200 {
		t.Fatalf("session: %d %s", w.Code, w.Body.String())
	}
	var session struct {
		URL string `json:"url"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &session); err != nil {
		t.Fatal(err)
	}
	target, err := url.Parse(session.URL)
	if err != nil {
		t.Fatal(err)
	}
	if target.Path != "/workstation/session" || strings.Contains(session.URL, "private-signing-key") {
		t.Fatal("invalid bootstrap URL")
	}
	fields := strings.Split(strings.TrimPrefix(target.Fragment, "ticket="), ".")
	if len(fields) != 2 {
		t.Fatal("missing signed ticket")
	}
	mac := hmac.New(sha256.New, []byte(app.knowledge.bridgeSecret()))
	mac.Write([]byte(fields[0]))
	if base64.RawURLEncoding.EncodeToString(mac.Sum(nil)) != fields[1] {
		t.Fatal("invalid ticket signature")
	}
	if w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("bootstrap must not be cached")
	}
	denied := httptest.NewRecorder()
	app.knowledgeContext(denied, newReq("POST", "/api/knowledge/context", strings.NewReader(`{"query":"资料"}`)))
	if denied.Code != 403 {
		t.Fatal("bridge context accepted missing credentials")
	}
}

func TestKnowledgeBusyWorkerPicksUpScheduledDocumentChanges(t *testing.T) {
	app, _ := knowledgeFixture(t)
	k := app.knowledge
	if err := k.syncDocuments(context.Background(), app); err != nil {
		t.Fatal(err)
	}
	app.mu.Lock()
	app.state.Items[0].Title = "本轮准备索引"
	following := Item{ID: "later-article", Kind: "note", Title: "同轮的另一篇文章"}
	app.state.Items = append(app.state.Items, following)
	app.mu.Unlock()
	k.mu.Lock()
	k.running = true
	k.mu.Unlock()
	entered, release, finished := make(chan struct{}), make(chan struct{}), make(chan error, 1)
	k.client.Transport = knowledgeRoundTrip(func(r *http.Request) (*http.Response, error) {
		if strings.HasSuffix(r.URL.Path, "/data/content/update") {
			close(entered)
			<-release
		}
		return http.DefaultTransport.RoundTrip(r)
	})
	go func() { finished <- k.syncDocuments(context.Background(), app) }()
	select {
	case <-entered:
	case <-time.After(2 * time.Second):
		t.Fatal("index operation did not start")
	}
	app.mu.Lock()
	app.state.Items[0].Title = "下一次检查发现的新版本"
	latest := app.state.Items[0]
	app.mu.Unlock()
	if k.queueSync(app) {
		t.Fatal("scheduled scan started a second writer")
	}
	close(release)
	if err := <-finished; !errors.Is(err, errKnowledgeRescan) {
		t.Fatalf("writer did not schedule a fresh scan: %v", err)
	}
	if !k.disk.Documents[following.ID].matches(following, k.embedding) {
		t.Fatal("refresh delayed an unrelated pending article")
	}
	k.client.Transport = nil
	if err := k.syncDocuments(context.Background(), app); err != nil {
		t.Fatal(err)
	}
	if k.disk.Documents[latest.ID].Hash != knowledgeHash(latest) {
		t.Fatal("freshly detected document version was lost")
	}
}

func TestKnowledgeLongIndexRequestAndErrorClassification(t *testing.T) {
	app, _ := knowledgeFixture(t)
	k := app.knowledge
	for _, tc := range []struct {
		name, path string
		cause      error
		want       string
		duration   time.Duration
	}{
		{"long update", "/api/v1/files/file-test/data/content/update", context.DeadlineExceeded, "处理超时", knowledgeIndexTimeout},
		{"long upload", "/api/v1/files/?process=true", context.DeadlineExceeded, "处理超时", knowledgeIndexTimeout},
		{"long link", "/api/v1/knowledge/kb-test/file/add", context.DeadlineExceeded, "处理超时", knowledgeIndexTimeout},
		{"query", "/api/v1/retrieval/query/collection", context.DeadlineExceeded, "处理超时", 5 * time.Minute},
		{"canceled", "/api/v1/files/file-test/data/content/update", context.Canceled, "已取消", knowledgeIndexTimeout},
		{"disconnected", "/api/v1/files/file-test/data/content/update", errors.New("connection refused"), "无法连接", knowledgeIndexTimeout},
	} {
		t.Run(tc.name, func(t *testing.T) {
			k.client.Transport = knowledgeRoundTrip(func(r *http.Request) (*http.Response, error) {
				deadline, ok := r.Context().Deadline()
				if !ok || time.Until(deadline) < tc.duration-time.Second || time.Until(deadline) > tc.duration {
					t.Errorf("unexpected request deadline: %v", deadline)
				}
				return nil, tc.cause
			})
			err := k.request(context.Background(), "POST", tc.path, nil, nil)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("unexpected error: %v", err)
			}
			if tc.cause == context.DeadlineExceeded || tc.cause == context.Canceled {
				if !errors.Is(err, tc.cause) {
					t.Fatalf("lost cancellation cause: %v", err)
				}
			}
			if k.client.Timeout != 5*time.Minute {
				t.Fatal("shared query timeout changed")
			}
		})
	}
}

func TestKnowledgeFailedDocumentDoesNotBlockFollowingDocuments(t *testing.T) {
	app, fake := knowledgeFixture(t)
	k := app.knowledge
	if err := k.syncDocuments(context.Background(), app); err != nil {
		t.Fatal(err)
	}
	app.state.Items[0].Title = "超时长文档"
	app.state.Items[0].Updated = "2026-11-16T10:00:00Z"
	following := Item{ID: "following", Kind: "note", Title: "后续文档", Updated: "2026-11-16T09:00:00Z", Content: json.RawMessage(`{"type":"doc"}`)}
	app.state.Items = append(app.state.Items, following)
	previous := k.disk.Documents["article-test"]
	k.client.Transport = knowledgeRoundTrip(func(r *http.Request) (*http.Response, error) {
		if strings.HasSuffix(r.URL.Path, "/data/content/update") {
			return nil, context.DeadlineExceeded
		}
		return http.DefaultTransport.RoundTrip(r)
	})
	err := k.syncDocuments(context.Background(), app)
	if err == nil || !strings.Contains(err.Error(), "超时长文档") || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("missing failure detail: %v", err)
	}
	if k.disk.Documents["article-test"] != previous {
		t.Fatal("failed update marked complete")
	}
	if k.disk.Documents[following.ID].Hash != knowledgeHash(following) {
		t.Fatal("following document was blocked")
	}
	if len(k.inFlight) != 0 {
		t.Fatal("failed documents remained in flight")
	}
	// Reload persisted state and retry: committed documents must not be uploaded or linked again.
	restored, err := newKnowledge(app.root)
	if err != nil {
		t.Fatal(err)
	}
	app.knowledge = restored
	if err = restored.syncDocuments(context.Background(), app); err != nil {
		t.Fatal(err)
	}
	if restored.disk.Documents["article-test"].Hash != knowledgeHash(app.state.Items[0]) {
		t.Fatal("failed document did not recover")
	}
	fake.mu.Lock()
	defer fake.mu.Unlock()
	if fake.uploads != 2 || fake.adds != 2 || fake.updates != 1 {
		t.Fatalf("unexpected duplicate processing: uploads=%d adds=%d updates=%d", fake.uploads, fake.adds, fake.updates)
	}
}

func TestKnowledgeUnchangedScheduledScanDoesNotRestartBusyPass(t *testing.T) {
	app, _ := knowledgeFixture(t)
	k := app.knowledge
	k.scanItems = app.knowledgeItems()
	k.scanVersion = 1
	k.running = true
	if k.queueSync(app) {
		t.Fatal("started another writer")
	}
	if k.scanVersion != 1 {
		t.Fatal("unchanged periodic scan restarted busy pass")
	}
	app.state.Items[0].Title = "新版本"
	if k.queueSync(app) {
		t.Fatal("started another writer")
	}
	if k.scanVersion != 2 {
		t.Fatal("document change did not refresh busy pass")
	}
}

func TestKnowledgeMatchesLegacyBrowserJSONAfterRestart(t *testing.T) {
	note := Item{
		ID: "article", Kind: "note", Title: "旧版文章",
		Content: json.RawMessage(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"<标签> & \\u003e"}]}]}`),
	}
	legacy := knowledgeDoc{
		FileID: "file-test", Model: "embedding",
		Hash: hashString(note.Title + "\n" + string(note.Content) + "\n" + note.Text),
	}
	encoded, err := json.MarshalIndent(State{Version: 1, Items: []Item{note}}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	var restored State
	if err := json.Unmarshal(encoded, &restored); err != nil {
		t.Fatal(err)
	}
	if !legacy.matches(restored.Items[0], legacy.Model) || knowledgeHash(note) != knowledgeHash(restored.Items[0]) {
		t.Fatal("a legacy browser save lost its index after the library was reopened")
	}
}

func TestKnowledgeDocumentActionsPreserveIndexIdentity(t *testing.T) {
	app, fake := knowledgeFixture(t)
	ctx := context.Background()
	folder := add(t, app, "folder", "")
	destination := add(t, app, "folder", "")
	sibling := add(t, app, "note", folder.ID)
	note := app.state.Items[0]
	reopened, err := openStore(app.root)
	if err != nil {
		t.Fatal(err)
	}
	app = reopened
	k := app.knowledge
	note = app.knowledgeItems()[note.ID]
	originalURL := "/writing/articles/" + note.ID
	sync := func(t *testing.T) {
		t.Helper()
		if err := k.syncDocuments(ctx, app); err != nil {
			t.Fatal(err)
		}
	}
	sync(t)
	// Simulate a persisted mapping made by the previous release from library.json.
	legacy := k.disk.Documents[note.ID]
	legacy.Hash = hashString(note.Title + "\n" + string(note.Content) + "\n" + note.Text)
	k.disk.Documents[note.ID] = legacy
	if legacy.Hash == knowledgeHash(note) {
		t.Fatal("fixture must contain JSON reformatted by the library writer")
	}
	assertIndexed := func(t *testing.T, want knowledgeDoc) {
		t.Helper()
		w := httptest.NewRecorder()
		app.knowledgeStatus(w, newReq("GET", "/api/knowledge", nil))
		var status struct{ Indexed, Pending int }
		if err := json.Unmarshal(w.Body.Bytes(), &status); err != nil || status.Indexed != 2 || status.Pending != 0 {
			t.Fatalf("status: %s", w.Body.String())
		}
		sources, err := app.knowledgeRetrieve(ctx, "项目知识")
		if err != nil || len(sources) != 1 || sources[0].URL != originalURL || sources[0].Title != note.Title {
			t.Fatalf("article missing from retrieval: %+v %v", sources, err)
		}
		if k.disk.Documents[note.ID] != want {
			t.Fatal("article mapping changed")
		}
	}
	request := func(t *testing.T, method, path string, body any) {
		t.Helper()
		code, result := call(t, app, method, path, body)
		if code != 200 {
			t.Fatalf("%s %s: %d %s", method, path, code, result)
		}
		note = app.knowledgeItems()[note.ID]
	}
	for _, scenario := range []struct {
		name string
		act  func(*testing.T)
	}{
		{"move into a folder", func(t *testing.T) {
			request(t, "POST", "/api/move", map[string]any{"id": note.ID, "parent": folder.ID, "revision": note.Revision})
		}},
		{"reorder in the folder", func(t *testing.T) {
			request(t, "POST", "/api/move", map[string]any{"id": note.ID, "parent": folder.ID, "before": sibling.ID, "revision": note.Revision})
		}},
		{"move the parent folder", func(t *testing.T) {
			request(t, "POST", "/api/move", map[string]any{"id": folder.ID, "parent": destination.ID, "revision": folder.Revision})
			folder.Revision++
		}},
		{"rename the parent folder", func(t *testing.T) {
			folder.Title = "文件夹新名称"
			request(t, "PUT", "/api/items/"+folder.ID, folder)
		}},
		{"move to root from the article API", func(t *testing.T) {
			request(t, "POST", "/api/v1"+originalURL+"/move", map[string]string{"folderId": ""})
		}},
		{"save view preferences with compact JSON", func(t *testing.T) {
			note.Pinned = true
			note.Width = "wide"
			var compact bytes.Buffer
			if err := json.Compact(&compact, note.Content); err != nil {
				t.Fatal(err)
			}
			note.Content = compact.Bytes()
			request(t, "PUT", "/api/items/"+note.ID, note)
		}},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			scenario.act(t)
			assertIndexed(t, legacy)
			sync(t)
			assertIndexed(t, legacy)
			if fake.uploads != 2 || fake.updates != 0 || fake.removes != 0 {
				t.Fatalf("organizational action changed vectors: uploads=%d updates=%d removes=%d", fake.uploads, fake.updates, fake.removes)
			}
		})
	}

	for _, edit := range []func(){
		func() { note.Title = "知识文档新标题" },
		func() {
			note.Text = "新正文"
			note.Content = json.RawMessage(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"新正文"}]}]}`)
		},
	} {
		edit()
		request(t, "PUT", "/api/items/"+note.ID, note)
		sources, err := app.knowledgeRetrieve(ctx, "项目知识")
		if err != nil || len(sources) != 0 {
			t.Fatalf("retrieved obsolete article content: %+v %v", sources, err)
		}
		sync(t)
		doc := k.disk.Documents[note.ID]
		if doc.FileID != legacy.FileID || doc.Hash == legacy.Hash {
			t.Fatal("article edit did not update the existing index")
		}
		assertIndexed(t, doc)
	}
	if fake.updates != 2 {
		t.Fatalf("expected only title and body edits to update vectors, got %d updates", fake.updates)
	}
	app, err = openStore(app.root)
	if err != nil {
		t.Fatal(err)
	}
	k = app.knowledge
	doc := k.disk.Documents[note.ID]
	assertIndexed(t, doc)
	sync(t)
	if fake.updates != 2 {
		t.Fatal("restart reindexed unchanged articles")
	}
}

func waitForKnowledgeSync(t *testing.T, k *Knowledge) {
	t.Helper()
	deadline := time.After(4 * time.Second)
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for {
		k.mu.Lock()
		running, err := k.running, k.lastError
		k.mu.Unlock()
		if !running {
			if err != "" {
				t.Fatal(err)
			}
			return
		}
		select {
		case <-deadline:
			t.Fatal("knowledge sync did not finish")
		case <-ticker.C:
		}
	}
}

func TestKnowledgeRestoreBeforeAndDuringDeletion(t *testing.T) {
	app, fake := knowledgeFixture(t)
	k := app.knowledge
	ctx := context.Background()
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	note := app.state.Items[0]
	trash := func(action string) {
		t.Helper()
		code, result := call(t, app, "POST", "/api/trash", map[string]any{"action": action, "ids": []string{note.ID}})
		if code != 200 {
			t.Fatalf("%s: %d %s", action, code, result)
		}
	}
	trash("delete")
	if sources, err := app.knowledgeRetrieve(ctx, note.Title); err != nil || len(sources) != 0 {
		t.Fatalf("trashed article was returned: %+v %v", sources, err)
	}
	trash("restore")
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	if fake.removes != 0 || fake.uploads != 1 {
		t.Fatal("early restore should reuse the existing index")
	}

	trash("delete")
	entered, release := make(chan struct{}), make(chan struct{})
	var unblock sync.Once
	defer unblock.Do(func() { close(release) })
	k.client.Transport = knowledgeRoundTrip(func(r *http.Request) (*http.Response, error) {
		if r.Method == http.MethodDelete {
			close(entered)
			<-release
		}
		return http.DefaultTransport.RoundTrip(r)
	})
	if !k.queueSync(app) {
		t.Fatal("cleanup did not start")
	}
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("cleanup did not reach upstream")
	}
	trash("restore")
	if sources, err := app.knowledgeRetrieve(ctx, note.Title); err != nil || len(sources) != 0 {
		t.Fatalf("retrieval used an index being deleted: %+v %v", sources, err)
	}
	unblock.Do(func() { close(release) })
	waitForKnowledgeSync(t, k)
	if sources, err := app.knowledgeRetrieve(ctx, note.Title); err != nil || len(sources) != 1 || sources[0].ArticleID != note.ID {
		t.Fatalf("restored article was not reindexed in the same run: %+v %v", sources, err)
	}
	fake.mu.Lock()
	defer fake.mu.Unlock()
	if fake.removes != 1 || fake.uploads != 2 {
		t.Fatalf("unexpected recovery mutations: removes=%d uploads=%d", fake.removes, fake.uploads)
	}
}

func TestKnowledgeSavedDocumentTriggersIncrementalSync(t *testing.T) {
	app, _ := knowledgeFixture(t)
	k := app.knowledge
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	updated := make(chan struct{}, 1)
	k.client.Transport = knowledgeRoundTrip(func(r *http.Request) (*http.Response, error) {
		if strings.HasSuffix(r.URL.Path, "/data/content/update") {
			select {
			case updated <- struct{}{}:
			default:
			}
		}
		return http.DefaultTransport.RoundTrip(r)
	})
	go k.run(ctx, app)
	note := app.state.Items[0]
	note.Title = "保存后自动同步的新标题"
	code, result := call(t, app, "PUT", "/api/items/"+note.ID, note)
	if code != 200 {
		t.Fatalf("save: %d %s", code, result)
	}
	select {
	case <-updated:
	case <-time.After(3 * time.Second):
		t.Fatal("the save did not trigger a sync")
	}
	waitForKnowledgeSync(t, k)
	sources, err := app.knowledgeRetrieve(ctx, note.Title)
	if err != nil || len(sources) != 1 || sources[0].Title != note.Title {
		t.Fatalf("edited article was not searchable: %+v %v", sources, err)
	}
}

func TestKnowledgeFailedCleanupDoesNotBlockIndexing(t *testing.T) {
	app, _ := knowledgeFixture(t)
	k := app.knowledge
	ctx := context.Background()
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	deleted := app.state.Items[0].ID
	for _, action := range []string{"delete", "purge"} {
		code, result := call(t, app, "POST", "/api/trash", map[string]any{"action": action, "ids": []string{deleted}})
		if code != 200 {
			t.Fatalf("%s: %d %s", action, code, result)
		}
	}
	active := add(t, app, "note", "")
	k.client.Transport = knowledgeRoundTrip(func(r *http.Request) (*http.Response, error) {
		if r.Method == http.MethodDelete {
			return nil, context.DeadlineExceeded
		}
		return http.DefaultTransport.RoundTrip(r)
	})
	if err := k.syncDocuments(ctx, app); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected deletion failure, got %v", err)
	}
	if !k.disk.Documents[active.ID].matches(active, k.embedding) {
		t.Fatal("cleanup failure blocked an unrelated new article")
	}
	if k.disk.Documents[deleted].FileID == "" || len(k.inFlight) != 0 {
		t.Fatal("failed cleanup was not left in a retryable state")
	}
	k.client.Transport = nil
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	if _, ok := k.disk.Documents[deleted]; ok {
		t.Fatal("permanently deleted article mapping remained after retry")
	}
}
