package main

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"
)

// ArticleSummary is the lightweight view for article listings and cards.
type ArticleSummary struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	FolderID    string `json:"folderId"`
	Icon        string `json:"icon,omitempty"`
	Cover       *Cover `json:"cover,omitempty"`
	Revision    int    `json:"revision"`
	Updated     string `json:"updated"`
	Created     string `json:"created,omitempty"`
	Deleted     bool   `json:"deleted"`
	Order       int64  `json:"order"`
	Pinned      bool   `json:"pinned"`
	TopPinned   bool   `json:"topPinned,omitempty"`
	WordCount   int    `json:"wordCount"`
	EmbedStatus string `json:"embedStatus"` // unindexed | indexing | synced | dirty | failed
	ChunkCount  int    `json:"chunkCount"`
}

func (a *App) toArticleSummaryLocked(item Item) ArticleSummary {
	meta := a.vectors.GetArticleStatus(item.ID)
	words := len([]rune(strings.TrimSpace(item.Text)))
	return ArticleSummary{
		ID:          item.ID,
		Title:       item.Title,
		FolderID:    item.Parent,
		Icon:        item.Icon,
		Cover:       item.Cover,
		Revision:    item.Revision,
		Updated:     item.Updated,
		Created:     item.Created,
		Deleted:     item.Deleted,
		Order:       item.Order,
		Pinned:      item.Pinned,
		TopPinned:   item.TopPinned,
		WordCount:   words,
		EmbedStatus: meta.Status,
		ChunkCount:  meta.ChunkCount,
	}
}

// GET /api/v1/writing/articles
// POST /api/v1/writing/articles
func (a *App) apiV1Articles(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()

	if r.Method == "GET" {
		a.purgeExpiredLocked()

		folderFilter := r.URL.Query().Get("folder_id")
		pinnedOnly := r.URL.Query().Get("pinned") == "true"
		topPinnedOnly := r.URL.Query().Get("top_pinned") == "true"
		embedStatus := r.URL.Query().Get("embed_status")
		includeDeleted := r.URL.Query().Get("deleted") == "true"
		query := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
		sortBy := r.URL.Query().Get("sort")
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		if page < 1 {
			page = 1
		}
		pageSize, _ := strconv.Atoi(r.URL.Query().Get("page_size"))
		if pageSize < 1 || pageSize > 200 {
			pageSize = 50
		}

		var list []ArticleSummary
		for _, x := range a.state.Items {
			if x.Kind != "note" {
				continue
			}
			if x.Deleted != includeDeleted {
				continue
			}
			if folderFilter != "" && folderFilter != "all" && x.Parent != folderFilter {
				continue
			}
			if pinnedOnly && !x.Pinned {
				continue
			}
			if topPinnedOnly && !x.TopPinned {
				continue
			}
			if query != "" {
				inTitle := strings.Contains(strings.ToLower(x.Title), query)
				inText := strings.Contains(strings.ToLower(x.Text), query)
				if !inTitle && !inText {
					continue
				}
			}

			sum := a.toArticleSummaryLocked(x)
			if embedStatus != "" && embedStatus != "all" && sum.EmbedStatus != embedStatus {
				continue
			}
			list = append(list, sum)
		}

		// Sorting
		switch sortBy {
		case "updated_asc":
			sort.SliceStable(list, func(i, j int) bool { return list[i].Updated < list[j].Updated })
		case "title_asc":
			sort.SliceStable(list, func(i, j int) bool { return list[i].Title < list[j].Title })
		case "order_asc":
			sort.SliceStable(list, func(i, j int) bool { return list[i].Order < list[j].Order })
		default: // updated_desc
			sort.SliceStable(list, func(i, j int) bool { return list[i].Updated > list[j].Updated })
		}

		total := len(list)
		start := (page - 1) * pageSize
		if start > total {
			start = total
		}
		end := start + pageSize
		if end > total {
			end = total
		}
		paged := list[start:end]

		reply(w, http.StatusOK, map[string]any{
			"articles": paged,
			"total":    total,
			"page":     page,
			"pageSize": pageSize,
		})
		return
	}

	if r.Method == "POST" {
		var x Item
		if !decode(w, r, &x) {
			return
		}
		x.Kind = "note"
		if e := a.validate(x, ""); e != nil {
			fail(w, 400, e.Error())
			return
		}
		x.ID = id()
		x.Revision = 1
		x.Updated = now()
		x.Created = x.Updated
		x.Deleted = false
		x.Order = 0
		for _, v := range a.state.Items {
			if !v.Deleted && v.Parent == x.Parent && v.Order <= x.Order {
				x.Order = v.Order - 1
			}
		}
		if len(x.Content) == 0 {
			x.Content = json.RawMessage(`{"type":"doc","content":[{"type":"paragraph"}]}`)
		}

		s := State{Version: 1, Items: append(append([]Item{}, a.state.Items...), x)}
		if e := a.persist(s); e != nil {
			fail(w, 500, "保存失败: "+e.Error())
			return
		}

		sum := a.toArticleSummaryLocked(x)
		reply(w, http.StatusCreated, sum)
		return
	}

	fail(w, 405, "不支持此操作")
}

// GET /api/v1/writing/articles/{id}
// PUT /api/v1/writing/articles/{id}
// DELETE /api/v1/writing/articles/{id}
func (a *App) apiV1Article(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("id")

	a.mu.Lock()
	defer a.mu.Unlock()

	idx := -1
	for i, v := range a.state.Items {
		if v.ID == key && v.Kind == "note" {
			idx = i
			break
		}
	}
	if idx < 0 {
		fail(w, 404, "文章不存在")
		return
	}
	cur := a.state.Items[idx]

	if r.Method == "GET" {
		meta := a.vectors.GetArticleStatus(key)
		reply(w, http.StatusOK, map[string]any{
			"article":   cur,
			"embedding": meta,
		})
		return
	}

	if r.Method == "PUT" {
		var in Item
		if !decode(w, r, &in) {
			return
		}
		saved, code, err := a.updateDocumentLocked(idx, in)
		if err != nil {
			fail(w, code, err.Error())
			return
		}
		in = saved

		meta := a.vectors.GetArticleStatus(key)
		reply(w, http.StatusOK, map[string]any{
			"article":   in,
			"embedding": meta,
		})
		return
	}

	if r.Method == "DELETE" {
		permanent := r.URL.Query().Get("permanent") == "true"
		if permanent {
			if !cur.Deleted {
				fail(w, 409, "请先将文档移入回收站")
				return
			}
			// Permanently remove article and embeddings
			var remaining []Item
			for _, v := range a.state.Items {
				if v.ID != key {
					remaining = append(remaining, v)
				}
			}
			if e := a.persist(State{Version: 1, Items: remaining}); e != nil {
				fail(w, 500, "删除失败: "+e.Error())
				return
			}
			_ = a.vectors.DeleteArticle(key)
			reply(w, http.StatusOK, map[string]any{"deleted": true, "permanent": true})
			return
		}

		// Soft delete to trash; repeating the request never extends retention.
		if cur.Deleted {
			reply(w, http.StatusOK, map[string]any{"deleted": true, "permanent": false})
			return
		}
		cur.Deleted = true
		cur.DeletedAt = time.Now().Unix()
		cur.DeletedRoot = ""
		cur.Revision++
		cur.Updated = now()

		items := append([]Item{}, a.state.Items...)
		items[idx] = cur
		if e := a.persist(State{Version: 1, Items: items}); e != nil {
			fail(w, 500, "移入回收站失败: "+e.Error())
			return
		}
		reply(w, http.StatusOK, map[string]any{"deleted": true, "permanent": false})
		return
	}

	fail(w, 405, "不支持此操作")
}

// POST /api/v1/writing/articles/{id}/restore
func (a *App) apiV1ArticleRestore(w http.ResponseWriter, r *http.Request) {
	a.runArticleAction(w, r, "restore")
}

// POST /api/v1/writing/articles/{id}/duplicate
func (a *App) apiV1ArticleDuplicate(w http.ResponseWriter, r *http.Request) {
	a.runArticleAction(w, r, "duplicate")
}

// POST /api/v1/writing/articles/{id}/move
func (a *App) apiV1ArticleMove(w http.ResponseWriter, r *http.Request) {
	a.runArticleAction(w, r, "move")
}

func (a *App) runArticleAction(w http.ResponseWriter, r *http.Request, action string) {
	if r.Method != "POST" {
		fail(w, 405, "不支持此操作")
		return
	}

	key := r.PathValue("id")

	a.mu.Lock()
	defer a.mu.Unlock()

	idx := -1
	for i, v := range a.state.Items {
		if v.ID == key && v.Kind == "note" {
			idx = i
			break
		}
	}
	if idx < 0 {
		fail(w, 404, "文章不存在")
		return
	}
	cur := a.state.Items[idx]

	switch action {
	case "restore":
		if !cur.Deleted {
			fail(w, 409, "文档不在回收站中")
			return
		}
		state, _, err := a.restoredStateLocked([]string{key})
		if err != nil {
			fail(w, 404, err.Error())
			return
		}
		if err := a.persist(state); err != nil {
			fail(w, 500, "恢复失败: "+err.Error())
			return
		}
		for _, item := range state.Items {
			if item.ID == key {
				reply(w, http.StatusOK, a.toArticleSummaryLocked(item))
				return
			}
		}

	case "duplicate":
		if cur.Deleted {
			fail(w, 409, "请先恢复文档后再创建副本")
			return
		}
		dup := freshDocumentCopy(cur)
		dup.Title = duplicateTitle(cur)
		dup.Order = 0
		for _, v := range a.state.Items {
			if !v.Deleted && v.Parent == dup.Parent && v.Order <= dup.Order {
				dup.Order = v.Order - 1
			}
		}
		items := append(append([]Item{}, a.state.Items...), dup)
		if e := a.persist(State{Version: 1, Items: items}); e != nil {
			fail(w, 500, "复制失败: "+e.Error())
			return
		}
		reply(w, http.StatusCreated, a.toArticleSummaryLocked(dup))

	case "move":
		var body struct {
			FolderID string `json:"folderId"`
		}
		if !decode(w, r, &body) {
			return
		}
		if cur.Deleted {
			fail(w, 409, "请先恢复文档后再移动")
			return
		}
		cur.Parent = body.FolderID
		if err := a.validate(cur, key); err != nil {
			fail(w, 400, err.Error())
			return
		}
		cur.Order = 0
		for _, v := range a.state.Items {
			if !v.Deleted && v.ID != cur.ID && v.Parent == cur.Parent && v.Order <= cur.Order {
				cur.Order = v.Order - 1
			}
		}
		cur.Revision++
		cur.Updated = now()
		items := append([]Item{}, a.state.Items...)
		items[idx] = cur
		if e := a.persist(State{Version: 1, Items: items}); e != nil {
			fail(w, 500, "移动失败: "+e.Error())
			return
		}
		reply(w, http.StatusOK, a.toArticleSummaryLocked(cur))

	default:
		fail(w, 404, "未知操作")
	}
}

// GET /api/v1/writing/articles/{id}/content?format=markdown|text|json|toc
func (a *App) apiV1ArticleContent(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("id")
	format := r.URL.Query().Get("format")
	if format == "" {
		format = "markdown"
	}

	a.mu.Lock()
	idx := -1
	for i, v := range a.state.Items {
		if v.ID == key && v.Kind == "note" {
			idx = i
			break
		}
	}
	if idx < 0 {
		a.mu.Unlock()
		fail(w, 404, "文章不存在")
		return
	}
	cur := a.state.Items[idx]
	a.mu.Unlock()

	switch format {
	case "markdown":
		md := ConvertTipTapToMarkdown(cur.Content, cur.Title)
		reply(w, http.StatusOK, map[string]any{
			"articleId": key,
			"title":     cur.Title,
			"format":    "markdown",
			"content":   md,
		})

	case "text":
		txt := cur.Text
		if strings.TrimSpace(txt) == "" && strings.TrimSpace(cur.Title) != "" {
			txt = cur.Title
		}
		reply(w, http.StatusOK, map[string]any{
			"articleId": key,
			"title":     cur.Title,
			"format":    "text",
			"content":   txt,
		})

	case "json":
		reply(w, http.StatusOK, map[string]any{
			"articleId": key,
			"title":     cur.Title,
			"format":    "json",
			"content":   cur.Content,
		})

	case "toc":
		toc := ExtractTOC(cur.Content)
		reply(w, http.StatusOK, map[string]any{
			"articleId": key,
			"title":     cur.Title,
			"format":    "toc",
			"toc":       toc,
		})

	default:
		fail(w, 400, "不支持的内容格式: "+format)
	}
}

// GET /api/v1/writing/articles/{id}/chunks
func (a *App) apiV1ArticleChunks(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("id")

	a.mu.Lock()
	idx := -1
	for i, v := range a.state.Items {
		if v.ID == key && v.Kind == "note" {
			idx = i
			break
		}
	}
	if idx < 0 {
		a.mu.Unlock()
		fail(w, 404, "文章不存在")
		return
	}
	cur := a.state.Items[idx]
	a.mu.Unlock()

	chunks := a.vectors.GetChunks(key)
	if len(chunks) == 0 {
		// Dynamically compute chunks if not yet persisted in vector store
		md := ConvertTipTapToMarkdown(cur.Content, cur.Title)
		chunks = ChunkMarkdown(key, cur.Title, md, 600, 60)
	}

	totalTokens := 0
	type ChunkResponseItem struct {
		ID           string `json:"id"`
		ChunkIndex   int    `json:"chunkIndex"`
		HeadingPath  string `json:"headingPath"`
		Content      string `json:"content"`
		TokenCount   int    `json:"tokenCount"`
		ContentHash  string `json:"contentHash"`
		HasEmbedding bool   `json:"hasEmbedding"`
	}

	var res []ChunkResponseItem
	for _, c := range chunks {
		totalTokens += c.TokenCount
		res = append(res, ChunkResponseItem{
			ID:           c.ID,
			ChunkIndex:   c.ChunkIndex,
			HeadingPath:  c.HeadingPath,
			Content:      c.Content,
			TokenCount:   c.TokenCount,
			ContentHash:  c.ContentHash,
			HasEmbedding: len(c.Vector) > 0,
		})
	}

	reply(w, http.StatusOK, map[string]any{
		"articleId":   key,
		"title":       cur.Title,
		"totalChunks": len(res),
		"totalTokens": totalTokens,
		"chunks":      res,
	})
}

// POST /api/v1/writing/articles/{id}/chunks/preview
func (a *App) apiV1ArticleChunksPreview(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("id")

	var req struct {
		Strategy      string `json:"strategy"`
		MaxTokens     int    `json:"maxTokens"`
		OverlapTokens int    `json:"overlapTokens"`
	}
	if !decode(w, r, &req) {
		return
	}

	a.mu.Lock()
	idx := -1
	for i, v := range a.state.Items {
		if v.ID == key && v.Kind == "note" {
			idx = i
			break
		}
	}
	if idx < 0 {
		a.mu.Unlock()
		fail(w, 404, "文章不存在")
		return
	}
	cur := a.state.Items[idx]
	a.mu.Unlock()

	if req.MaxTokens <= 0 {
		req.MaxTokens = 600
	}
	md := ConvertTipTapToMarkdown(cur.Content, cur.Title)
	chunks := ChunkMarkdown(key, cur.Title, md, req.MaxTokens, req.OverlapTokens)

	totalTokens := 0
	for _, c := range chunks {
		totalTokens += c.TokenCount
	}

	reply(w, http.StatusOK, map[string]any{
		"articleId":   key,
		"strategy":    req.Strategy,
		"totalChunks": len(chunks),
		"totalTokens": totalTokens,
		"chunks":      chunks,
	})
}

func decodeOptional(r *http.Request, v any) {
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(v)
	}
}

// POST /api/v1/writing/articles/{id}/vectorize
func (a *App) apiV1ArticleVectorize(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("id")

	var req struct {
		Model        string `json:"model"`
		Dimension    int    `json:"dimension"`
		ForceReindex bool   `json:"forceReindex"`
	}
	decodeOptional(r, &req)

	a.mu.Lock()
	idx := -1
	for i, v := range a.state.Items {
		if v.ID == key && v.Kind == "note" {
			idx = i
			break
		}
	}
	if idx < 0 {
		a.mu.Unlock()
		fail(w, 404, "文章不存在")
		return
	}
	cur := a.state.Items[idx]
	a.mu.Unlock()

	model := firstNonEmpty(req.Model, a.vectors.model)
	dim := req.Dimension
	if dim <= 0 {
		dim = a.vectors.dimension
	}

	start := time.Now()
	a.vectors.SetIndexingStatus(key, "indexing", "")

	md := ConvertTipTapToMarkdown(cur.Content, cur.Title)
	chunks := ChunkMarkdown(key, cur.Title, md, 600, 60)
	if len(chunks) == 0 {
		// Empty document fallback chunk
		chunks = []ArticleChunk{
			{
				ID:          "chk-" + key[:min(8, len(key))] + "-000",
				ArticleID:   key,
				ChunkIndex:  0,
				HeadingPath: cur.Title,
				Content:     firstNonEmpty(cur.Title, "未命名文档"),
				TokenCount:  estimateTokenCount(cur.Title),
				ContentHash: hashString(cur.Title),
			},
		}
	}

	// Prepare text segments for Qwen Embedding
	texts := make([]string, len(chunks))
	for i, c := range chunks {
		texts[i] = c.HeadingPath + "\n" + c.Content
	}

	vecs, totalTokens, err := a.vectors.client.Embed(context.Background(), texts, dim)
	if err != nil {
		a.vectors.SetIndexingStatus(key, "failed", err.Error())
		fail(w, 500, "Qwen 向量化失败: "+err.Error())
		return
	}

	for i := range chunks {
		chunks[i].Vector = vecs[i]
	}

	fullContentHash := hashString(cur.Title + "\n" + cur.Text + "\n" + string(cur.Content))
	meta := ArticleEmbeddingMeta{
		ArticleID:   key,
		Status:      "synced",
		Model:       model,
		Dimension:   dim,
		ChunkCount:  len(chunks),
		TotalTokens: totalTokens,
		ContentHash: fullContentHash,
		LastIndexed: time.Now().UTC().Format(time.RFC3339),
	}

	if err := a.vectors.SaveArticleEmbeddings(key, meta, chunks); err != nil {
		fail(w, 500, "持久化向量索引失败: "+err.Error())
		return
	}

	reply(w, http.StatusOK, map[string]any{
		"articleId":     key,
		"status":        "synced",
		"model":         model,
		"dimension":     dim,
		"chunksIndexed": len(chunks),
		"totalTokens":   totalTokens,
		"durationMs":    time.Since(start).Milliseconds(),
	})
}

// GET /api/v1/writing/articles/{id}/embeddings
// DELETE /api/v1/writing/articles/{id}/embeddings
func (a *App) apiV1ArticleEmbeddings(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("id")

	if r.Method == "GET" {
		meta := a.vectors.GetArticleStatus(key)
		reply(w, http.StatusOK, meta)
		return
	}

	if r.Method == "DELETE" {
		if err := a.vectors.DeleteArticle(key); err != nil {
			fail(w, 500, "删除向量索引失败: "+err.Error())
			return
		}
		reply(w, http.StatusOK, map[string]any{
			"articleId": key,
			"cleared":   true,
		})
		return
	}

	fail(w, 405, "不支持此操作")
}

// POST /api/v1/writing/articles/{id}/search
func (a *App) apiV1ArticleSearch(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("id")

	var req struct {
		Query string `json:"query"`
		TopK  int    `json:"topK"`
	}
	if !decode(w, r, &req) {
		return
	}
	if strings.TrimSpace(req.Query) == "" {
		fail(w, 400, "搜索内容不能为空")
		return
	}
	if req.TopK <= 0 {
		req.TopK = 5
	}

	vecs, _, err := a.vectors.client.Embed(context.Background(), []string{req.Query}, a.vectors.dimension)
	if err != nil || len(vecs) == 0 {
		fail(w, 500, "生成查询向量失败")
		return
	}

	titleLookup := func(id string) string {
		a.mu.Lock()
		defer a.mu.Unlock()
		for _, x := range a.state.Items {
			if x.ID == id {
				return x.Title
			}
		}
		return ""
	}

	hits := a.vectors.Search(vecs[0], key, req.TopK, titleLookup)
	reply(w, http.StatusOK, map[string]any{
		"articleId": key,
		"query":     req.Query,
		"totalHits": len(hits),
		"hits":      hits,
	})
}

// POST /api/v1/writing/search/vector
func (a *App) apiV1WritingVectorSearch(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Query    string `json:"query"`
		FolderID string `json:"folderId"`
		TopK     int    `json:"topK"`
	}
	if !decode(w, r, &req) {
		return
	}
	if strings.TrimSpace(req.Query) == "" {
		fail(w, 400, "搜索内容不能为空")
		return
	}
	if req.TopK <= 0 {
		req.TopK = 10
	}

	vecs, _, err := a.vectors.client.Embed(context.Background(), []string{req.Query}, a.vectors.dimension)
	if err != nil || len(vecs) == 0 {
		fail(w, 500, "生成查询向量失败")
		return
	}

	titleMap := make(map[string]string)
	a.mu.Lock()
	for _, x := range a.state.Items {
		if x.Kind == "note" && !x.Deleted {
			if req.FolderID != "" && req.FolderID != "all" && x.Parent != req.FolderID {
				continue
			}
			titleMap[x.ID] = x.Title
		}
	}
	a.mu.Unlock()

	titleLookup := func(id string) string {
		return titleMap[id]
	}

	hits := a.vectors.Search(vecs[0], "", req.TopK*2, titleLookup)

	// Filter by folder if specified
	var filtered []VectorSearchHit
	for _, h := range hits {
		if _, ok := titleMap[h.ArticleID]; ok {
			filtered = append(filtered, h)
			if len(filtered) >= req.TopK {
				break
			}
		}
	}

	reply(w, http.StatusOK, map[string]any{
		"query":     req.Query,
		"totalHits": len(filtered),
		"hits":      filtered,
	})
}

// POST /api/v1/writing/search/hybrid
func (a *App) apiV1WritingHybridSearch(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Query string `json:"query"`
		TopK  int    `json:"topK"`
	}
	if !decode(w, r, &req) {
		return
	}
	q := strings.TrimSpace(req.Query)
	if q == "" {
		fail(w, 400, "搜索内容不能为空")
		return
	}
	if req.TopK <= 0 {
		req.TopK = 10
	}

	// 1. Vector Search
	vecs, _, err := a.vectors.client.Embed(context.Background(), []string{q}, a.vectors.dimension)
	var vecHits []VectorSearchHit
	if err == nil && len(vecs) > 0 {
		vecHits = a.vectors.Search(vecs[0], "", req.TopK*2, nil)
	}

	// 2. Keyword Search across state items
	type HybridHit struct {
		ArticleID    string  `json:"articleId"`
		ArticleTitle string  `json:"articleTitle"`
		ChunkID      string  `json:"chunkId,omitempty"`
		HeadingPath  string  `json:"headingPath,omitempty"`
		Content      string  `json:"content"`
		Score        float64 `json:"score"`
		MatchMethod  string  `json:"matchMethod"` // vector | keyword | hybrid
	}

	scoreMap := make(map[string]*HybridHit)
	for rank, vh := range vecHits {
		score := 1.0 / float64(60+rank)
		scoreMap[vh.ArticleID] = &HybridHit{
			ArticleID:   vh.ArticleID,
			ChunkID:     vh.ChunkID,
			HeadingPath: vh.HeadingPath,
			Content:     vh.Content,
			Score:       score,
			MatchMethod: "vector",
		}
	}

	a.mu.Lock()
	qLower := strings.ToLower(q)
	for _, x := range a.state.Items {
		if x.Kind != "note" || x.Deleted {
			continue
		}
		inTitle := strings.Contains(strings.ToLower(x.Title), qLower)
		inText := strings.Contains(strings.ToLower(x.Text), qLower)
		if inTitle || inText {
			kwScore := 0.02
			if inTitle {
				kwScore += 0.05
			}
			if existing, ok := scoreMap[x.ID]; ok {
				existing.Score += kwScore
				existing.MatchMethod = "hybrid"
				existing.ArticleTitle = x.Title
			} else {
				snippet := clip(x.Text, 240)
				scoreMap[x.ID] = &HybridHit{
					ArticleID:    x.ID,
					ArticleTitle: x.Title,
					Content:      snippet,
					Score:        kwScore,
					MatchMethod:  "keyword",
				}
			}
		}
	}
	// Fill titles for vector-only hits
	for aid, hit := range scoreMap {
		if hit.ArticleTitle == "" {
			for _, x := range a.state.Items {
				if x.ID == aid {
					hit.ArticleTitle = x.Title
					break
				}
			}
		}
	}
	a.mu.Unlock()

	var result []HybridHit
	for _, v := range scoreMap {
		v.Score = math.Round(v.Score*10000) / 10000
		result = append(result, *v)
	}
	sort.Slice(result, func(i, j int) bool {
		return result[i].Score > result[j].Score
	})

	if len(result) > req.TopK {
		result = result[:req.TopK]
	}

	reply(w, http.StatusOK, map[string]any{
		"query":     q,
		"totalHits": len(result),
		"hits":      result,
	})
}

// POST /api/v1/writing/embeddings/reindex
func (a *App) apiV1WritingEmbeddingsReindex(w http.ResponseWriter, r *http.Request) {
	var req struct {
		OnlyDirty bool   `json:"onlyDirty"`
		Model     string `json:"model"`
	}
	decodeOptional(r, &req)

	a.mu.Lock()
	var toIndex []Item
	for _, x := range a.state.Items {
		if x.Kind == "note" && !x.Deleted {
			st := a.vectors.GetArticleStatus(x.ID)
			if !req.OnlyDirty || st.Status == "dirty" || st.Status == "unindexed" {
				toIndex = append(toIndex, x)
			}
		}
	}
	a.mu.Unlock()

	model := firstNonEmpty(req.Model, a.vectors.model)
	dim := a.vectors.dimension

	processed := 0
	totalTokens := 0
	start := time.Now()

	for _, item := range toIndex {
		md := ConvertTipTapToMarkdown(item.Content, item.Title)
		chunks := ChunkMarkdown(item.ID, item.Title, md, 600, 60)
		if len(chunks) == 0 {
			chunks = []ArticleChunk{
				{
					ID:          "chk-" + item.ID[:min(8, len(item.ID))] + "-000",
					ArticleID:   item.ID,
					ChunkIndex:  0,
					HeadingPath: item.Title,
					Content:     firstNonEmpty(item.Title, "未命名文档"),
					TokenCount:  estimateTokenCount(item.Title),
					ContentHash: hashString(item.Title),
				},
			}
		}

		texts := make([]string, len(chunks))
		for i, c := range chunks {
			texts[i] = c.HeadingPath + "\n" + c.Content
		}

		vecs, tokens, err := a.vectors.client.Embed(context.Background(), texts, dim)
		if err != nil {
			a.vectors.SetIndexingStatus(item.ID, "failed", err.Error())
			continue
		}

		for i := range chunks {
			chunks[i].Vector = vecs[i]
		}

		fullContentHash := hashString(item.Title + "\n" + item.Text + "\n" + string(item.Content))
		meta := ArticleEmbeddingMeta{
			ArticleID:   item.ID,
			Status:      "synced",
			Model:       model,
			Dimension:   dim,
			ChunkCount:  len(chunks),
			TotalTokens: tokens,
			ContentHash: fullContentHash,
			LastIndexed: time.Now().UTC().Format(time.RFC3339),
		}

		_ = a.vectors.SaveArticleEmbeddings(item.ID, meta, chunks)
		processed++
		totalTokens += tokens
	}

	reply(w, http.StatusOK, map[string]any{
		"processedArticles": processed,
		"totalTokens":       totalTokens,
		"durationMs":        time.Since(start).Milliseconds(),
	})
}

// GET /api/v1/writing/embeddings/status
func (a *App) apiV1WritingEmbeddingsStatus(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	totalArticles := 0
	for _, x := range a.state.Items {
		if x.Kind == "note" && !x.Deleted {
			totalArticles++
		}
	}
	a.mu.Unlock()

	status := a.vectors.GetGlobalStatus(totalArticles)
	reply(w, http.StatusOK, status)
}

// -----------------------------------------------------------------------------
// Folder & Tree Endpoints (/api/v1/writing/folders, /api/v1/writing/tree)
// -----------------------------------------------------------------------------

// GET /api/v1/writing/folders
// POST /api/v1/writing/folders
func (a *App) apiV1WritingFolders(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()

	if r.Method == "GET" {
		var folders []Item
		for _, x := range a.state.Items {
			if x.Kind == "folder" && !x.Deleted {
				folders = append(folders, x)
			}
		}
		sort.SliceStable(folders, func(i, j int) bool { return folders[i].Order < folders[j].Order })
		reply(w, http.StatusOK, folders)
		return
	}

	if r.Method == "POST" {
		var x Item
		if !decode(w, r, &x) {
			return
		}
		x.Kind = "folder"
		if strings.TrimSpace(x.Title) == "" {
			x.Title = "未命名文件夹"
		}
		if e := a.validate(x, ""); e != nil {
			fail(w, 400, e.Error())
			return
		}
		x.ID = id()
		x.Revision = 1
		x.Updated = now()
		x.Created = x.Updated
		x.Deleted = false
		x.Order = 0
		for _, v := range a.state.Items {
			if !v.Deleted && v.Parent == x.Parent && v.Order <= x.Order {
				x.Order = v.Order - 1
			}
		}

		s := State{Version: 1, Items: append(append([]Item{}, a.state.Items...), x)}
		if e := a.persist(s); e != nil {
			fail(w, 500, "新建文件夹失败: "+e.Error())
			return
		}
		reply(w, http.StatusCreated, x)
		return
	}

	fail(w, 405, "不支持此操作")
}

// GET /api/v1/writing/folders/{id}
// PUT /api/v1/writing/folders/{id}
// DELETE /api/v1/writing/folders/{id}
func (a *App) apiV1WritingFolder(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("id")

	a.mu.Lock()
	defer a.mu.Unlock()

	idx := -1
	for i, v := range a.state.Items {
		if v.ID == key && v.Kind == "folder" {
			idx = i
			break
		}
	}
	if idx < 0 {
		fail(w, 404, "文件夹不存在")
		return
	}
	cur := a.state.Items[idx]

	if r.Method == "GET" {
		var children []Item
		for _, v := range a.state.Items {
			if v.Parent == key && !v.Deleted {
				children = append(children, v)
			}
		}
		sort.SliceStable(children, func(i, j int) bool { return children[i].Order < children[j].Order })
		reply(w, http.StatusOK, map[string]any{
			"folder":   cur,
			"children": children,
		})
		return
	}

	if r.Method == "PUT" {
		var in Item
		if !decode(w, r, &in) {
			return
		}
		if in.Revision != cur.Revision {
			fail(w, 409, "文件夹已在其他页面修改，请刷新后重试")
			return
		}
		in.ID = cur.ID
		in.Kind = "folder"
		in.Created = cur.Created
		in.Order = cur.Order
		in.Deleted = cur.Deleted
		if strings.TrimSpace(in.Title) == "" {
			in.Title = cur.Title
		}
		if e := a.validate(in, key); e != nil {
			fail(w, 400, e.Error())
			return
		}
		in.Revision++
		in.Updated = now()

		items := append([]Item{}, a.state.Items...)
		items[idx] = in
		if e := a.persist(State{Version: 1, Items: items}); e != nil {
			fail(w, 500, "更新文件夹失败: "+e.Error())
			return
		}
		reply(w, http.StatusOK, in)
		return
	}

	if r.Method == "DELETE" {
		// Cascade delete folder and subitems to trash
		delAt := time.Now().Unix()
		items := append([]Item{}, a.state.Items...)

		var cascade func(pid string)
		cascade = func(pid string) {
			for i, v := range items {
				if v.Parent == pid && !v.Deleted {
					items[i].Deleted = true
					items[i].DeletedAt = delAt
					items[i].DeletedRoot = key
					items[i].Revision++
					items[i].Updated = now()
					if v.Kind == "folder" {
						cascade(v.ID)
					}
				}
			}
		}

		items[idx].Deleted = true
		items[idx].DeletedAt = delAt
		items[idx].DeletedRoot = key
		items[idx].Revision++
		items[idx].Updated = now()
		cascade(key)

		if e := a.persist(State{Version: 1, Items: items}); e != nil {
			fail(w, 500, "删除文件夹失败: "+e.Error())
			return
		}
		reply(w, http.StatusOK, map[string]any{"deleted": true, "id": key})
		return
	}

	fail(w, 405, "不支持此操作")
}

type TreeNode struct {
	ID          string      `json:"id"`
	Title       string      `json:"title"`
	Kind        string      `json:"kind"` // note | folder
	Parent      string      `json:"parent"`
	Icon        string      `json:"icon,omitempty"`
	Pinned      bool        `json:"pinned"`
	TopPinned   bool        `json:"topPinned,omitempty"`
	EmbedStatus string      `json:"embedStatus,omitempty"`
	Children    []*TreeNode `json:"children,omitempty"`
}

// GET /api/v1/writing/tree
func (a *App) apiV1WritingTree(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()

	var nodes []*TreeNode
	nodeMap := make(map[string]*TreeNode)

	for _, x := range a.state.Items {
		if x.Deleted {
			continue
		}
		embedSt := ""
		if x.Kind == "note" {
			embedSt = a.vectors.GetArticleStatus(x.ID).Status
		}
		tn := &TreeNode{
			ID:          x.ID,
			Title:       x.Title,
			Kind:        x.Kind,
			Parent:      x.Parent,
			Icon:        x.Icon,
			Pinned:      x.Pinned,
			TopPinned:   x.TopPinned,
			EmbedStatus: embedSt,
		}
		nodeMap[x.ID] = tn
	}

	for _, tn := range nodeMap {
		if tn.Parent == "" || nodeMap[tn.Parent] == nil {
			nodes = append(nodes, tn)
		} else {
			p := nodeMap[tn.Parent]
			p.Children = append(p.Children, tn)
		}
	}

	reply(w, http.StatusOK, map[string]any{
		"tree": nodes,
	})
}
