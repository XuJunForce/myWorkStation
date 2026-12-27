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
	renames                         int
	failAdd                         bool
	failRename                      bool
	missingModel                    bool
	onChat                          func()
	contents                        []string
	filenames                       map[string]string
}

func knowledgeFixture(t *testing.T) (*App, *fakeKnowledge) {
	t.Helper()
	fake := &fakeKnowledge{filenames: map[string]string{}}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fake.mu.Lock()
		defer fake.mu.Unlock()
		if strings.HasPrefix(r.URL.Path, "/api/v1/") && r.Header.Get("Authorization") != "Bearer private-test-key" {
			t.Errorf("missing server credential")
		}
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
			_, source, _ := strings.Cut(string(content), "工作站来源：/writing/articles/")
			articleID, _, _ := strings.Cut(source, "\n")
			if articleID == "" {
				t.Error("missing article ID in upload")
				w.WriteHeader(400)
				return
			}
			fileID := "file-" + strings.TrimPrefix(articleID, "article-")
			if _, exists := fake.filenames[fileID]; exists {
				fileID = fmt.Sprintf("%s-%d", fileID, fake.uploads)
			}
			fake.filenames[fileID] = header.Filename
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
			delete(fake.filenames, "file-test")
			reply(w, 200, map[string]bool{"status": true})
		case "/api/v1/retrieval/query/collection":
			reply(w, 200, map[string]any{"documents": [][]string{{"项目知识来自工作站文章", "其他服务的资料"}}, "metadatas": [][]map[string]string{{{"file_id": "file-test"}, {"file_id": "unowned-file"}}}})
		case "/api/chat":
			if fake.onChat != nil {
				fake.onChat()
			}
			reply(w, 200, map[string]any{"message": map[string]string{"content": "根据资料回答 [1]"}})
		default:
			if r.Method == "DELETE" && strings.HasPrefix(r.URL.Path, "/api/v1/files/") {
				fake.removes++
				delete(fake.filenames, strings.TrimPrefix(r.URL.Path, "/api/v1/files/"))
				reply(w, 200, map[string]bool{"status": true})
				return
			}
			if r.Method == "POST" && strings.HasPrefix(r.URL.Path, "/api/v1/files/") && strings.HasSuffix(r.URL.Path, "/rename") {
				fileID := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/v1/files/"), "/rename")
				var form struct {
					Filename string `json:"filename"`
				}
				if err := json.NewDecoder(r.Body).Decode(&form); err != nil {
					t.Error(err)
					w.WriteHeader(400)
					return
				}
				fake.renames++
				if fake.failRename {
					w.WriteHeader(500)
					return
				}
				fake.filenames[fileID] = form.Filename
				reply(w, 200, map[string]string{"id": fileID, "filename": form.Filename})
				return
			}
			t.Errorf("unexpected upstream request: %s %s", r.Method, r.URL.Path)
			w.WriteHeader(404)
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
func TestKnowledgeIdenticalArticlesShareIndexAndKeepTheirLinks(t *testing.T) {
	app, fake := knowledgeFixture(t)
	ctx := context.Background()
	first := app.state.Items[0]
	k := app.knowledge
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	// An existing installation has this mapping, but no index-text hash yet.
	old := k.disk.Documents[first.ID]
	old.IndexHash, old.SourceID = "", ""
	if err := k.saveDocument(first.ID, old); err != nil {
		t.Fatal(err)
	}
	clone := freshDocumentCopy(first)
	clone.Parent = "different-folder"
	app.state.Items = append(app.state.Items, clone)
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	assertWrites := func(uploads, updates, adds, removes int) {
		t.Helper()
		fake.mu.Lock()
		defer fake.mu.Unlock()
		if fake.uploads != uploads || fake.updates != updates || fake.adds != adds || fake.removes != removes {
			t.Fatalf("upstream writes: uploads=%d updates=%d adds=%d removes=%d", fake.uploads, fake.updates, fake.adds, fake.removes)
		}
	}
	assertWrites(1, 0, 1, 0)
	if k.disk.Documents[first.ID].FileID != k.disk.Documents[clone.ID].FileID {
		t.Fatal("matching articles do not share the index")
	}
	if sources, missing := app.knowledgeLinkedArticles([]string{first.ID, clone.ID}); len(sources) != 2 || len(missing) != 0 ||
		sources[0].URL != "/writing/articles/"+first.ID || sources[1].URL != "/writing/articles/"+clone.ID {
		t.Fatalf("article links: %+v missing=%v", sources, missing)
	}
	doc := k.disk.Documents[first.ID]
	if sources, err := app.knowledgeRetrieve(ctx, first.Title); err != nil || len(sources) != 1 || sources[0].ArticleID != first.ID {
		t.Fatalf("expected the original source: %+v %v", sources, err)
	}
	app.state.Items[0].Title = "已编辑的文章"
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	assertWrites(2, 0, 2, 0)
	if k.disk.Documents[first.ID].FileID == doc.FileID || k.disk.Documents[clone.ID].FileID != doc.FileID {
		t.Fatal("editing the original replaced its copy's index")
	}
	app.state.Items[0].Deleted = true
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	assertWrites(2, 0, 2, 1)
	if sources, err := app.knowledgeRetrieve(ctx, clone.Title); err != nil || len(sources) != 1 || sources[0].URL != "/writing/articles/"+clone.ID {
		t.Fatalf("expected the remaining copy to be cited: %+v %v", sources, err)
	}
}

func TestKnowledgeReplacementCopyInheritsLegacyIndex(t *testing.T) {
	app, fake := knowledgeFixture(t)
	ctx := context.Background()
	k := app.knowledge
	first := app.state.Items[0]
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	legacy := k.disk.Documents[first.ID]
	legacy.IndexHash, legacy.SourceID = "", ""
	if err := k.saveDocument(first.ID, legacy); err != nil {
		t.Fatal(err)
	}
	replacement := freshDocumentCopy(first)
	app.state.Items = []Item{replacement}
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	if fake.uploads != 1 || fake.updates != 0 || fake.adds != 1 || fake.removes != 0 {
		t.Fatalf("copying an unchanged article wrote to the upstream index: %+v", fake)
	}
	reopened, err := newKnowledge(app.root)
	if err != nil {
		t.Fatal(err)
	}
	app.knowledge = reopened
	if doc := reopened.disk.Documents[replacement.ID]; doc.FileID != legacy.FileID || !doc.matches(replacement, reopened.embedding) {
		t.Fatalf("inherited mapping after restart: %+v", doc)
	}
	if sources, err := app.knowledgeRetrieve(ctx, replacement.Title); err != nil || len(sources) != 1 || sources[0].URL != "/writing/articles/"+replacement.ID {
		t.Fatalf("expected the replacement to be cited: %+v %v", sources, err)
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
	if fake.uploads != 1 || fake.adds != 1 || fake.renames != 0 || fake.filenames["file-test"] != "知识文档.md" {
		t.Errorf("unexpected unchanged article: uploads=%d adds=%d renames=%d filename=%q", fake.uploads, fake.adds, fake.renames, fake.filenames["file-test"])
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
	if fake.uploads != 1 || fake.updates != 1 || fake.renames != 1 || fake.filenames["file-test"] != "已修改.md" {
		t.Errorf("update did not rename the existing file: uploads=%d updates=%d renames=%d filename=%q", fake.uploads, fake.updates, fake.renames, fake.filenames["file-test"])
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

func TestKnowledgeMigratesLegacyFilenameWithoutReindexing(t *testing.T) {
	app, fake := knowledgeFixture(t)
	ctx := context.Background()
	note := app.state.Items[0]
	legacy := knowledgeDoc{FileID: "file-test", Hash: knowledgeHash(note), Model: app.knowledge.embedding}
	if err := app.knowledge.saveDocument(note.ID, legacy); err != nil {
		t.Fatal(err)
	}
	fake.filenames[legacy.FileID] = note.ID + ".md"
	fake.failRename = true
	if err := app.knowledge.syncDocuments(ctx, app); err == nil || !strings.Contains(err.Error(), "更新附件名称") {
		t.Fatalf("expected rename failure: %v", err)
	}
	sources, err := app.knowledgeRetrieve(ctx, "项目知识")
	if err != nil || len(sources) != 1 || sources[0].ArticleID != note.ID {
		t.Fatalf("legacy file lost its index: %+v %v", sources, err)
	}
	fake.failRename = false
	if err := app.knowledge.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	reopened, err := newKnowledge(app.root)
	if err != nil {
		t.Fatal(err)
	}
	app.knowledge = reopened
	if err := reopened.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	want := legacy
	want.Filename = "知识文档.md"
	if got := reopened.disk.Documents[note.ID]; got != want {
		t.Fatalf("stored mapping = %+v, want %+v", got, want)
	}
	if fake.filenames[legacy.FileID] != want.Filename || fake.renames != 2 ||
		fake.uploads != 0 || fake.updates != 0 || fake.adds != 0 || fake.removes != 0 {
		t.Fatalf("migration changed more than the filename: %+v", fake)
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

func TestKnowledgeContextReadsLinkedArticlesWithoutAnIndex(t *testing.T) {
	app, fake := knowledgeFixture(t)
	fake.missingModel = true
	app.knowledge.disk.Secret = "test-bridge-secret"
	app.state.Items = append(app.state.Items,
		Item{ID: "legacy", Kind: "note", Text: "旧版文档正文"},
		Item{ID: "deleted", Kind: "note", Deleted: true, Text: "不应被读取"},
		Item{ID: "folder", Kind: "folder"},
	)
	req := newReq("POST", "/api/knowledge/context", strings.NewReader(
		`{"query":"请阅读链接","articleIds":["article-test","legacy","article-test","deleted","folder","missing"]}`))
	req.Header.Set("X-Workstation-Bridge", app.knowledge.bridgeSecret())
	w := httptest.NewRecorder()
	app.knowledgeContext(w, req)
	var result struct {
		Sources           []knowledgeSource
		MissingArticleIDs []string
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Code != 200 {
		t.Fatalf("linked context: %d %s (%v)", w.Code, w.Body.String(), err)
	}
	if len(result.Sources) != 2 ||
		result.Sources[0].URL != "/writing/articles/article-test" ||
		result.Sources[0].Content != "项目知识来自工作站文章" ||
		result.Sources[1].Title != "未命名文档" || result.Sources[1].Content != "旧版文档正文" ||
		strings.Join(result.MissingArticleIDs, ",") != "deleted,folder,missing" {
		t.Fatalf("unexpected linked context: %+v", result)
	}
}

func TestKnowledgeImageSearchRanksIndividualImages(t *testing.T) {
	k := &Knowledge{embedding: "test-model"}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/embed" {
			t.Errorf("unexpected endpoint: %s", r.URL.Path)
			w.WriteHeader(404)
			return
		}
		var body struct {
			Input []string
			Model string
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Model != k.embedding {
			t.Errorf("invalid embedding request: %+v (%v)", body, err)
			w.WriteHeader(400)
			return
		}
		if len(body.Input) != 1 || !strings.Contains(body.Input[0], "新旧两个版本的对照结果") {
			t.Errorf("only the question should be embedded at query time: %v", body.Input)
		}
		reply(w, 200, map[string]any{"embeddings": [][]float32{{1, 0}}})
	}))
	defer srv.Close()
	k.ollamaURL, k.client = srv.URL, srv.Client()
	articles := []knowledgeImageArticle{
		{id: "doc1", Title: "需求文档", Images: []knowledgeImage{
			{Asset: strings.Repeat("a", 32) + ".png", context: "产品流程图"},
			{Asset: strings.Repeat("b", 32) + ".png", context: "版本对比界面截图"},
		}},
		{id: "doc2", Title: "另一篇", Images: []knowledgeImage{{Asset: strings.Repeat("c", 32) + ".png", context: "配置页"}}},
	}
	k.imageIndex = map[string]knowledgeImageIndex{
		"doc1": {Records: map[string]knowledgeImageRecord{
			k.imageKey(articles[0].Images[0]): {Vector: []float32{0, 1}},
			k.imageKey(articles[0].Images[1]): {Vector: []float32{1, 0}},
		}},
		"doc2": {Records: map[string]knowledgeImageRecord{
			k.imageKey(articles[1].Images[0]): {Vector: []float32{0.96, 0.28}},
		}},
	}
	matches, err := k.rankKnowledgeImages(context.Background(), "怎么呈现新旧两个版本的对照结果？", articles)
	if err != nil || len(matches) != 1 || matches[0].Title != "需求文档" ||
		len(matches[0].Images) != 1 || matches[0].Images[0].Asset != articles[0].Images[1].Asset {
		t.Fatalf("unexpected ranked results: %+v (%v)", matches, err)
	}
}

func TestKnowledgeContextRanksLinkedArticleImagesWithoutAnIndex(t *testing.T) {
	app, fake := knowledgeFixture(t)
	fake.missingModel = true
	app.knowledge.disk.Secret = "test-bridge-secret"
	embedder := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("a linked article without an index must not embed images on demand: %s", r.URL.Path)
		w.WriteHeader(404)
	}))
	defer embedder.Close()
	app.knowledge.ollamaURL = embedder.URL
	png, err := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=")
	if err != nil {
		t.Fatal(err)
	}
	asset, err := app.saveImage(png)
	if err != nil {
		t.Fatal(err)
	}
	app.state.Items[0].Title = "Skill评测平台"
	app.state.Items[0].Content = json.RawMessage(fmt.Sprintf(`{"type":"doc","content":[
		{"type":"image","attrs":{"src":%q,"alt":"平台截图"}},
		{"type":"blockquote","content":[{"type":"image","attrs":{"src":"https://example.org/picture.png"}}]}
	]}`, asset))

	for _, attach := range []bool{false, true} {
		req := newReq("POST", "/api/knowledge/context", strings.NewReader(fmt.Sprintf(
			`{"query":"这篇文章有哪些图片？","articleIds":["article-test"],"listImages":true,"attachImages":%t}`, attach)))
		req.Header.Set("X-Workstation-Bridge", app.knowledge.bridgeSecret())
		w := httptest.NewRecorder()
		app.knowledgeContext(w, req)
		var result struct {
			ImageArticles []knowledgeImageArticle
			ImageAssets   map[string]string
		}
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Code != 200 {
			t.Fatalf("linked images: %d %s (%v)", w.Code, w.Body.String(), err)
		}
		if len(result.ImageArticles) != 1 {
			t.Fatalf("expected one matched article: %+v", result.ImageArticles)
		}
		images := result.ImageArticles[0].Images
		if len(images) != 1 || images[0].Alt != "平台截图" ||
			images[0].Asset != strings.TrimPrefix(asset, "/api/assets/") {
			t.Fatalf("expected only the original local image: %+v", images)
		}
		if attach {
			if got := result.ImageAssets[images[0].Asset]; got != "data:image/png;base64,"+base64.StdEncoding.EncodeToString(png) {
				t.Fatal("expected the original local PNG")
			}
		} else if len(result.ImageAssets) != 0 {
			t.Fatal("image data should be attached only for a vision model")
		}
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
	previous.Updating = true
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
	deletedFile := k.disk.Documents[deleted].FileID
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
	if k.disk.Documents[deleted].FileID != "" || !k.disk.RetiredFiles[deletedFile] || len(k.inFlight) != 0 {
		t.Fatal("failed cleanup was not left in a retryable state")
	}
	k.client.Transport = nil
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	if _, ok := k.disk.Documents[deleted]; ok {
		t.Fatal("permanently deleted article mapping remained after retry")
	}
	if k.disk.RetiredFiles[deletedFile] {
		t.Fatal("deleted upstream file remained queued after retry")
	}
}
