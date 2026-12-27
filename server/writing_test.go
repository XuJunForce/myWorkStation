package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func newTestApp(t *testing.T) (*App, string) {
	t.Helper()
	dir := t.TempDir()
	app, err := openStore(dir)
	if err != nil {
		t.Fatalf("openStore failed: %v", err)
	}
	return app, dir
}

func newReq(method, path string, body io.Reader) *http.Request {
	return httptest.NewRequest(method, "http://127.0.0.1:47821"+path, body)
}

func TestWritingArticlesCRUD(t *testing.T) {
	app, dir := newTestApp(t)
	dist := filepath.Join(dir, "dist")
	_ = os.MkdirAll(dist, 0755)
	_ = os.WriteFile(filepath.Join(dist, "index.html"), []byte("<!doctype html><html><body>SPA</body></html>"), 0644)
	h := app.handler(dist)

	// 1. Create an article
	reqBody := `{"title":"Qwen 向量架构设计与实践","content":{"type":"doc","content":[{"type":"heading","attrs":{"level":1},"content":[{"type":"text","text":"架构概述"}]},{"type":"paragraph","content":[{"type":"text","text":"本文探讨如何利用 Qwen text-embedding-v3 构建知识库向量。"}]},{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"分块策略"}]},{"type":"paragraph","content":[{"type":"text","text":"根据 Markdown 标题进行层次化切片，保持上下文连贯。"}]}]},"text":"架构概述\n本文探讨如何利用 Qwen text-embedding-v3 构建知识库向量。\n分块策略\n根据 Markdown 标题进行层次化切片，保持上下文连贯。"}`
	r := newReq("POST", "/api/v1/writing/articles", strings.NewReader(reqBody))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)

	if w.Code != http.StatusCreated {
		t.Fatalf("create article expected 201, got %d: %s", w.Code, w.Body.String())
	}

	var created ArticleSummary
	if err := json.Unmarshal(w.Body.Bytes(), &created); err != nil {
		t.Fatalf("unmarshal created article failed: %v", err)
	}
	if created.ID == "" || created.Title != "Qwen 向量架构设计与实践" {
		t.Fatalf("unexpected created article: %+v", created)
	}
	articleID := created.ID

	// 2. List articles
	r = newReq("GET", "/api/v1/writing/articles", nil)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("list articles expected 200, got %d", w.Code)
	}
	var listResp struct {
		Articles []ArticleSummary `json:"articles"`
		Total    int              `json:"total"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &listResp); err != nil {
		t.Fatalf("unmarshal list failed: %v", err)
	}
	if listResp.Total != 1 || listResp.Articles[0].ID != articleID {
		t.Fatalf("unexpected list response: %+v", listResp)
	}

	// 3. Get article detail
	r = newReq("GET", "/api/v1/writing/articles/"+articleID, nil)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("get article expected 200, got %d", w.Code)
	}
	var getResp struct {
		Article   Item                 `json:"article"`
		Embedding ArticleEmbeddingMeta `json:"embedding"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &getResp); err != nil {
		t.Fatalf("unmarshal get failed: %v", err)
	}
	if getResp.Article.Title != "Qwen 向量架构设计与实践" {
		t.Fatalf("unexpected article title: %s", getResp.Article.Title)
	}

	// 4. Content formats: Markdown, Text, TOC
	r = newReq("GET", "/api/v1/writing/articles/"+articleID+"/content?format=markdown", nil)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("get markdown content expected 200, got %d", w.Code)
	}
	var mdResp struct {
		Format  string `json:"format"`
		Content string `json:"content"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &mdResp)
	if !strings.Contains(mdResp.Content, "## 分块策略") {
		t.Fatalf("markdown missing heading: %s", mdResp.Content)
	}

	r = newReq("GET", "/api/v1/writing/articles/"+articleID+"/content?format=toc", nil)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("get toc content expected 200, got %d", w.Code)
	}
	var tocResp struct {
		TOC []TOCItem `json:"toc"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &tocResp)
	if len(tocResp.TOC) < 2 {
		t.Fatalf("expected at least 2 toc items, got %d", len(tocResp.TOC))
	}

	// 5. Update article (check optimistic revision)
	updateBody := `{"revision":1,"title":"Qwen 向量架构设计与实践 (已更新)","content":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"内容更新测试"}]}]},"text":"内容更新测试"}`
	r = newReq("PUT", "/api/v1/writing/articles/"+articleID, strings.NewReader(updateBody))
	r.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("update article expected 200, got %d: %s", w.Code, w.Body.String())
	}

	// 6. Duplicate article
	r = newReq("POST", "/api/v1/writing/articles/"+articleID+"/duplicate", nil)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusCreated {
		t.Fatalf("duplicate article expected 201, got %d", w.Code)
	}

	// 7. Soft delete article
	r = newReq("DELETE", "/api/v1/writing/articles/"+articleID, nil)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("delete article expected 200, got %d", w.Code)
	}

	// 8. Restore article
	r = newReq("POST", "/api/v1/writing/articles/"+articleID+"/restore", nil)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("restore article expected 200, got %d", w.Code)
	}
}

func TestQwenChunkingAndVectorization(t *testing.T) {
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Input      []string `json:"input"`
			Dimensions int      `json:"dimensions"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
			w.WriteHeader(400)
			return
		}
		data := []map[string]any{}
		for i, text := range body.Input {
			data = append(data, map[string]any{"index": i, "embedding": generateDeterministicVector(text, body.Dimensions)})
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
	}))
	defer provider.Close()
	t.Setenv("DASHSCOPE_API_KEY", "test-only-key")
	t.Setenv("QWEN_EMBEDDING_API_URL", provider.URL)

	app, dir := newTestApp(t)
	dist := filepath.Join(dir, "dist")
	_ = os.MkdirAll(dist, 0755)
	_ = os.WriteFile(filepath.Join(dist, "index.html"), []byte("index"), 0644)
	h := app.handler(dist)

	// Create test document
	reqBody := `{"title":"分布式系统与向量数据库","content":{"type":"doc","content":[{"type":"heading","attrs":{"level":1},"content":[{"type":"text","text":"向量检索原理解析"}]},{"type":"paragraph","content":[{"type":"text","text":"向量嵌入将文本映射到高维几何空间，余弦相似度用于衡量语义距离。"}]},{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"通义千问 Qwen Embedding 性能"}]},{"type":"paragraph","content":[{"type":"text","text":"Qwen text-embedding-v3 支持多种维度并具备优秀的多语言检索能力。"}]}]},"text":"向量检索原理解析\n向量嵌入将文本映射到高维几何空间，余弦相似度用于衡量语义距离。\n通义千问 Qwen Embedding 性能\nQwen text-embedding-v3 支持多种维度并具备优秀的多语言检索能力。"}`
	r := newReq("POST", "/api/v1/writing/articles", strings.NewReader(reqBody))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	var art ArticleSummary
	_ = json.Unmarshal(w.Body.Bytes(), &art)
	articleID := art.ID

	// 1. Chunk preview
	previewReq := `{"strategy":"markdown_header","maxTokens":500,"overlapTokens":50}`
	r = newReq("POST", "/api/v1/writing/articles/"+articleID+"/chunks/preview", strings.NewReader(previewReq))
	r.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("chunk preview expected 200, got %d", w.Code)
	}
	var previewResp struct {
		TotalChunks int            `json:"totalChunks"`
		Chunks      []ArticleChunk `json:"chunks"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &previewResp)
	if previewResp.TotalChunks == 0 {
		t.Fatalf("expected chunks in preview, got 0")
	}

	// 2. Vectorize article
	vecReq := `{"model":"text-embedding-v3","dimension":1024}`
	r = newReq("POST", "/api/v1/writing/articles/"+articleID+"/vectorize", strings.NewReader(vecReq))
	r.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("vectorize expected 200, got %d: %s", w.Code, w.Body.String())
	}
	var vecResp struct {
		Status        string `json:"status"`
		ChunksIndexed int    `json:"chunksIndexed"`
		TotalTokens   int    `json:"totalTokens"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &vecResp)
	if vecResp.Status != "synced" || vecResp.ChunksIndexed == 0 {
		t.Fatalf("unexpected vectorize result: %+v", vecResp)
	}

	// 3. Check embedding status
	r = newReq("GET", "/api/v1/writing/articles/"+articleID+"/embeddings", nil)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("get embeddings expected 200, got %d", w.Code)
	}
	var statusResp ArticleEmbeddingMeta
	_ = json.Unmarshal(w.Body.Bytes(), &statusResp)
	if statusResp.Status != "synced" {
		t.Fatalf("expected synced status, got %s", statusResp.Status)
	}

	// 4. In-article semantic search
	searchReq := `{"query":"高维几何空间的余弦相似度","topK":3}`
	r = newReq("POST", "/api/v1/writing/articles/"+articleID+"/search", strings.NewReader(searchReq))
	r.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("in-article search expected 200, got %d", w.Code)
	}
	var searchResp struct {
		Hits []VectorSearchHit `json:"hits"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &searchResp)
	if len(searchResp.Hits) == 0 {
		t.Fatalf("expected search hits, got 0")
	}
	if searchResp.Hits[0].Score <= 0 {
		t.Fatalf("expected positive score, got %f", searchResp.Hits[0].Score)
	}

	// 5. Global vector search
	globalSearchReq := `{"query":"通义千问的多语言检索能力","topK":5}`
	r = newReq("POST", "/api/v1/writing/search/vector", strings.NewReader(globalSearchReq))
	r.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("global vector search expected 200, got %d", w.Code)
	}
	var globalResp struct {
		Hits []VectorSearchHit `json:"hits"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &globalResp)
	if len(globalResp.Hits) == 0 {
		t.Fatalf("expected global hits, got 0")
	}

	// 6. Hybrid search
	hybridReq := `{"query":"Qwen Embedding","topK":5}`
	r = newReq("POST", "/api/v1/writing/search/hybrid", strings.NewReader(hybridReq))
	r.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("hybrid search expected 200, got %d", w.Code)
	}

	// 7. Verify dirty status when article content updates
	updateReq := `{"revision":1,"title":"分布式系统与向量数据库 (已修改)","content":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"内容重大修改，原向量应失效。"}]}]},"text":"内容重大修改，原向量应失效。"}`
	r = newReq("PUT", "/api/v1/writing/articles/"+articleID, strings.NewReader(updateReq))
	r.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("update expected 200, got %d", w.Code)
	}
	var updatedResp struct {
		Embedding ArticleEmbeddingMeta `json:"embedding"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &updatedResp)
	if updatedResp.Embedding.Status != "dirty" {
		t.Fatalf("expected dirty status after content change, got %s", updatedResp.Embedding.Status)
	}

	// 8. Reindex dirty articles
	reindexReq := `{"onlyDirty":true}`
	r = newReq("POST", "/api/v1/writing/embeddings/reindex", strings.NewReader(reindexReq))
	r.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("reindex expected 200, got %d", w.Code)
	}

	// 9. Embeddings status
	r = newReq("GET", "/api/v1/writing/embeddings/status", nil)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("embeddings status expected 200, got %d", w.Code)
	}
	var globalStatus map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &globalStatus)
	if globalStatus["synced"].(float64) < 1 {
		t.Fatalf("expected at least 1 synced article, got %v", globalStatus["synced"])
	}
}

func TestWritingFoldersAndTree(t *testing.T) {
	app, dir := newTestApp(t)
	dist := filepath.Join(dir, "dist")
	_ = os.MkdirAll(dist, 0755)
	_ = os.WriteFile(filepath.Join(dist, "index.html"), []byte("index"), 0644)
	h := app.handler(dist)

	// 1. Create Folder
	r := newReq("POST", "/api/v1/writing/folders", strings.NewReader(`{"title":"AI与机器学习"}`))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusCreated {
		t.Fatalf("create folder expected 201, got %d", w.Code)
	}
	var folder Item
	_ = json.Unmarshal(w.Body.Bytes(), &folder)

	// 2. Create Article inside Folder
	artReq := `{"title":"深度学习导论","parent":"` + folder.ID + `"}`
	r = newReq("POST", "/api/v1/writing/articles", strings.NewReader(artReq))
	r.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusCreated {
		t.Fatalf("create article expected 201, got %d", w.Code)
	}

	// 3. Tree hierarchy
	r = newReq("GET", "/api/v1/writing/tree", nil)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("get tree expected 200, got %d", w.Code)
	}
	var treeResp struct {
		Tree []*TreeNode `json:"tree"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &treeResp)
	if len(treeResp.Tree) == 0 {
		t.Fatalf("expected tree nodes, got 0")
	}
}

func TestSPAFallbackRouting(t *testing.T) {
	app, dir := newTestApp(t)
	dist := filepath.Join(dir, "dist")
	_ = os.MkdirAll(dist, 0755)
	spaHTML := "<!doctype html><html><head><title>myWorkStation</title></head><body><div id=\"root\"></div></body></html>"
	_ = os.WriteFile(filepath.Join(dist, "index.html"), []byte(spaHTML), 0644)
	h := app.handler(dist)

	routesToTest := []string{
		"/writing",
		"/writing/articles/note-12345",
		"/writing/folders/folder-67890",
		"/writing/trash",
		"/monitor",
		"/monitor/groups/gpu",
		"/agents",
		"/agents/channels/general",
	}

	for _, rt := range routesToTest {
		r := newReq("GET", rt, nil)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)

		if w.Code != http.StatusOK {
			t.Errorf("SPA route %s expected 200, got %d", rt, w.Code)
		}
		if !strings.Contains(w.Body.String(), "<div id=\"root\">") {
			t.Errorf("SPA route %s should serve index.html, got: %s", rt, w.Body.String())
		}
	}

	// API route non-existent should still 404, not serve index.html!
	r := newReq("GET", "/api/v1/unknown-endpoint", nil)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusNotFound {
		t.Errorf("API unknown route expected 404, got %d", w.Code)
	}
}

func TestStaticBundlesDontFallBackToDocument(t *testing.T) {
	app, dir := newTestApp(t)
	dist := filepath.Join(dir, "dist")
	if err := os.MkdirAll(filepath.Join(dist, "assets"), 0755); err != nil {
		t.Fatal(err)
	}
	for name, body := range map[string]string{
		"index.html":                         "<!doctype html><title>workspace</title>",
		"assets/WhiteboardEditor-current.js": "export default 'board'",
	} {
		if err := os.WriteFile(filepath.Join(dist, name), []byte(body), 0644); err != nil {
			t.Fatal(err)
		}
	}
	h := app.handler(dist)
	for _, target := range []string{"/", "/writing/articles/a.b", "/writing/articles/123?open=board"} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, newReq("GET", target, nil))
		if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), "<title>workspace") || w.Header().Get("Cache-Control") != "no-cache" {
			t.Errorf("expected revalidated app entry for %s, got %d %v", target, w.Code, w.Header())
		}
	}
	for _, target := range []string{"/assets/WhiteboardEditor-expired.js", "/assets/index-missing.css?v=5", "/assets/font.woff2", "/assets/"} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, newReq("GET", target, nil))
		if w.Code != http.StatusNotFound || strings.Contains(w.Body.String(), "<title>workspace") || w.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("expected uncached missing asset for %s, got %d %v", target, w.Code, w.Header())
		}
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, newReq("GET", "/assets/WhiteboardEditor-current.js", nil))
	if w.Code != http.StatusOK || !strings.Contains(w.Header().Get("Content-Type"), "javascript") || w.Body.String() != "export default 'board'" {
		t.Errorf("bad module response: %d %v", w.Code, w.Header())
	}
}
