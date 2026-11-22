package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// ArticleChunk represents a semantic chunk of an article for vector indexing.
type ArticleChunk struct {
	ID          string    `json:"id"`
	ArticleID   string    `json:"articleId"`
	ChunkIndex  int       `json:"chunkIndex"`
	HeadingPath string    `json:"headingPath"`
	Content     string    `json:"content"`
	TokenCount  int       `json:"tokenCount"`
	ContentHash string    `json:"contentHash"`
	Vector      []float32 `json:"vector,omitempty"`
}

// ArticleEmbeddingMeta holds indexing status and metadata for an article.
type ArticleEmbeddingMeta struct {
	ArticleID    string `json:"articleId"`
	Status       string `json:"status"` // unindexed | indexing | synced | dirty | failed
	Model        string `json:"model"`
	Dimension    int    `json:"dimension"`
	ChunkCount   int    `json:"chunkCount"`
	TotalTokens  int    `json:"totalTokens"`
	ContentHash  string `json:"contentHash"`
	LastIndexed  string `json:"lastIndexed"`
	ErrorMessage string `json:"errorMessage,omitempty"`
}

// VectorSearchHit represents a single matched chunk in semantic search.
type VectorSearchHit struct {
	ArticleID    string  `json:"articleId"`
	ArticleTitle string  `json:"articleTitle"`
	ChunkID      string  `json:"chunkId"`
	ChunkIndex   int     `json:"chunkIndex"`
	HeadingPath  string  `json:"headingPath"`
	Content      string  `json:"content"`
	Score        float64 `json:"score"`
}

// VectorStoreFile is the on-disk serialization layout for vectors.json.
type VectorStoreFile struct {
	Version   int                             `json:"version"`
	Model     string                          `json:"model"`
	Dimension int                             `json:"dimension"`
	Articles  map[string]ArticleEmbeddingMeta `json:"articles"`
	Chunks    map[string][]ArticleChunk       `json:"chunks"`
}

// VectorStore manages in-memory and persistent vector embeddings.
type VectorStore struct {
	mu        sync.RWMutex
	root      string
	filePath  string
	model     string
	dimension int
	articles  map[string]ArticleEmbeddingMeta
	chunks    map[string][]ArticleChunk
	client    *QwenClient
}

// openVectorStore initializes or opens an existing vectors.json file.
func openVectorStore(root string) (*VectorStore, error) {
	fp := filepath.Join(root, "vectors.json")
	vs := &VectorStore{
		root:      root,
		filePath:  fp,
		model:     firstNonEmpty(os.Getenv("QWEN_EMBEDDING_MODEL"), "text-embedding-v3"),
		dimension: 1024,
		articles:  make(map[string]ArticleEmbeddingMeta),
		chunks:    make(map[string][]ArticleChunk),
		client:    NewQwenClient(),
	}

	b, err := os.ReadFile(fp)
	if err == nil {
		var vf VectorStoreFile
		if err := json.Unmarshal(b, &vf); err == nil && vf.Version == 1 {
			if vf.Model != "" {
				vs.model = vf.Model
			}
			if vf.Dimension > 0 {
				vs.dimension = vf.Dimension
			}
			if vf.Articles != nil {
				vs.articles = vf.Articles
			}
			if vf.Chunks != nil {
				vs.chunks = vf.Chunks
			}
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	}

	return vs, nil
}

func (vs *VectorStore) saveLocked() error {
	vf := VectorStoreFile{
		Version:   1,
		Model:     vs.model,
		Dimension: vs.dimension,
		Articles:  vs.articles,
		Chunks:    vs.chunks,
	}
	b, err := json.MarshalIndent(vf, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(vs.root, ".vectors-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(b); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return os.Rename(tmpName, vs.filePath)
}

// GetArticleStatus returns the embedding metadata for a specific article.
func (vs *VectorStore) GetArticleStatus(articleID string) ArticleEmbeddingMeta {
	vs.mu.RLock()
	defer vs.mu.RUnlock()
	if meta, ok := vs.articles[articleID]; ok {
		return meta
	}
	return ArticleEmbeddingMeta{
		ArticleID: articleID,
		Status:    "unindexed",
		Model:     vs.model,
		Dimension: vs.dimension,
	}
}

// MarkDirty marks an article's embedding as outdated when content updates.
func (vs *VectorStore) MarkDirty(articleID string) {
	vs.mu.Lock()
	defer vs.mu.Unlock()
	if meta, ok := vs.articles[articleID]; ok {
		meta.Status = "dirty"
		vs.articles[articleID] = meta
		_ = vs.saveLocked()
	}
}

// DeleteArticle removes an article and its chunks from the vector store.
func (vs *VectorStore) DeleteArticle(articleID string) error {
	vs.mu.Lock()
	defer vs.mu.Unlock()
	delete(vs.articles, articleID)
	delete(vs.chunks, articleID)
	return vs.saveLocked()
}

// GetChunks returns chunks for an article.
func (vs *VectorStore) GetChunks(articleID string) []ArticleChunk {
	vs.mu.RLock()
	defer vs.mu.RUnlock()
	ch := vs.chunks[articleID]
	res := make([]ArticleChunk, len(ch))
	copy(res, ch)
	return res
}

// SaveArticleEmbeddings saves chunks and updates the article metadata to synced.
func (vs *VectorStore) SaveArticleEmbeddings(articleID string, meta ArticleEmbeddingMeta, chunks []ArticleChunk) error {
	vs.mu.Lock()
	defer vs.mu.Unlock()
	vs.articles[articleID] = meta
	vs.chunks[articleID] = chunks
	return vs.saveLocked()
}

// SetIndexingStatus updates status to "indexing" or "failed".
func (vs *VectorStore) SetIndexingStatus(articleID string, status string, errMsg string) {
	vs.mu.Lock()
	defer vs.mu.Unlock()
	meta, ok := vs.articles[articleID]
	if !ok {
		meta = ArticleEmbeddingMeta{ArticleID: articleID, Model: vs.model, Dimension: vs.dimension}
	}
	meta.Status = status
	meta.ErrorMessage = errMsg
	vs.articles[articleID] = meta
	_ = vs.saveLocked()
}

// GetGlobalStatus summarizes embedding statistics across all articles.
func (vs *VectorStore) GetGlobalStatus(totalArticles int) map[string]any {
	vs.mu.RLock()
	defer vs.mu.RUnlock()

	var synced, dirty, failed, totalChunks, totalTokens int
	for _, m := range vs.articles {
		switch m.Status {
		case "synced":
			synced++
		case "dirty":
			dirty++
		case "failed":
			failed++
		}
		totalChunks += m.ChunkCount
		totalTokens += m.TotalTokens
	}
	unindexed := totalArticles - len(vs.articles)
	if unindexed < 0 {
		unindexed = 0
	}

	coverage := 0.0
	if totalArticles > 0 {
		coverage = math.Round(float64(synced)/float64(totalArticles)*1000) / 10.0
	}

	return map[string]any{
		"model":         vs.model,
		"dimension":     vs.dimension,
		"totalArticles": totalArticles,
		"synced":        synced,
		"dirty":         dirty,
		"unindexed":     unindexed,
		"failed":        failed,
		"totalChunks":   totalChunks,
		"totalTokens":   totalTokens,
		"coverage":      coverage,
		"hasApiKey":     vs.client.HasAPIKey(),
		"storageFile":   vs.filePath,
	}
}

// CosineSimilarity computes cosine similarity between two float vectors.
func CosineSimilarity(a, b []float32) float64 {
	if len(a) == 0 || len(b) == 0 || len(a) != len(b) {
		return 0
	}
	var dot, normA, normB float64
	for i := range a {
		valA := float64(a[i])
		valB := float64(b[i])
		dot += valA * valB
		normA += valA * valA
		normB += valB * valB
	}
	if normA == 0 || normB == 0 {
		return 0
	}
	return dot / (math.Sqrt(normA) * math.Sqrt(normB))
}

// Search finds the most semantically relevant chunks across articles or within one article.
func (vs *VectorStore) Search(queryVec []float32, articleIDFilter string, topK int, titleLookup func(string) string) []VectorSearchHit {
	vs.mu.RLock()
	defer vs.mu.RUnlock()

	if topK <= 0 {
		topK = 5
	}

	var hits []VectorSearchHit
	for aid, chunks := range vs.chunks {
		if articleIDFilter != "" && aid != articleIDFilter {
			continue
		}
		title := ""
		if titleLookup != nil {
			title = titleLookup(aid)
		}
		for _, ch := range chunks {
			if len(ch.Vector) == 0 {
				continue
			}
			score := CosineSimilarity(queryVec, ch.Vector)
			if score > 0 {
				hits = append(hits, VectorSearchHit{
					ArticleID:    aid,
					ArticleTitle: title,
					ChunkID:      ch.ID,
					ChunkIndex:   ch.ChunkIndex,
					HeadingPath:  ch.HeadingPath,
					Content:      ch.Content,
					Score:        math.Round(score*10000) / 10000,
				})
			}
		}
	}

	sort.Slice(hits, func(i, j int) bool {
		return hits[i].Score > hits[j].Score
	})

	if len(hits) > topK {
		hits = hits[:topK]
	}
	return hits
}

// -----------------------------------------------------------------------------
// Qwen Embedding Client (DashScope & OpenAI-compatible)
// -----------------------------------------------------------------------------

type QwenClient struct {
	apiKey     string
	apiURL     string
	model      string
	httpClient *http.Client
}

func NewQwenClient() *QwenClient {
	key := strings.TrimSpace(firstNonEmpty(os.Getenv("DASHSCOPE_API_KEY"), firstNonEmpty(os.Getenv("QWEN_API_KEY"), os.Getenv("QWEN_EMBEDDING_API_KEY"))))
	apiURL := strings.TrimSpace(os.Getenv("QWEN_EMBEDDING_API_URL"))
	if apiURL == "" {
		apiURL = "https://dashscope.aliyuncs.com/compatible-mode/v1/embeddings"
	}
	model := strings.TrimSpace(os.Getenv("QWEN_EMBEDDING_MODEL"))
	if model == "" {
		model = "text-embedding-v3"
	}
	return &QwenClient{
		apiKey: key,
		apiURL: apiURL,
		model:  model,
		httpClient: &http.Client{
			Timeout: 45 * time.Second,
		},
	}
}

func (qc *QwenClient) HasAPIKey() bool {
	return qc.apiKey != ""
}

// Embed never substitutes hash vectors for model embeddings. A failed provider
// must remain a failed index operation, otherwise incompatible spaces get mixed.
func (qc *QwenClient) Embed(ctx context.Context, texts []string, dimension int) ([][]float32, int, error) {
	if len(texts) == 0 {
		return nil, 0, nil
	}
	if dimension <= 0 {
		dimension = 1024
	}
	if qc.apiKey == "" {
		return nil, 0, fmt.Errorf("未配置 Embedding 服务；本地 Ollama 请使用知识问答中的 Open WebUI 索引")
	}
	vecs, err := qc.callRemoteEmbeddings(ctx, texts, dimension)
	if err != nil {
		return nil, 0, err
	}
	totalTokens := 0
	for _, t := range texts {
		totalTokens += estimateTokenCount(t)
	}
	return vecs, totalTokens, nil
}

func (qc *QwenClient) callRemoteEmbeddings(ctx context.Context, texts []string, dimension int) ([][]float32, error) {
	reqBody := map[string]any{
		"model":      qc.model,
		"input":      texts,
		"dimensions": dimension,
	}
	payload, err := json.Marshal(reqBody)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, "POST", qc.apiURL, bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+qc.apiKey)

	resp, err := qc.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		var errResp map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&errResp)
		return nil, fmt.Errorf("remote API returned status %d: %v", resp.StatusCode, errResp)
	}

	var res struct {
		Data []struct {
			Index     int       `json:"index"`
			Embedding []float32 `json:"embedding"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&res); err != nil {
		return nil, err
	}

	if len(res.Data) != len(texts) {
		return nil, fmt.Errorf("expected %d embeddings, got %d", len(texts), len(res.Data))
	}

	// Ensure sorted by index
	sort.Slice(res.Data, func(i, j int) bool {
		return res.Data[i].Index < res.Data[j].Index
	})

	out := make([][]float32, len(texts))
	for i, d := range res.Data {
		if len(d.Embedding) != dimension {
			return nil, fmt.Errorf("expected embedding dimension %d, got %d", dimension, len(d.Embedding))
		}
		out[i] = d.Embedding
	}
	return out, nil
}

func estimateTokenCount(text string) int {
	cjkCount := 0
	wordCount := 0
	inWord := false
	for _, r := range text {
		if r > 127 {
			cjkCount++
			inWord = false
		} else if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			if !inWord {
				inWord = true
				wordCount++
			}
		} else {
			inWord = false
		}
	}
	// Typically 1 CJK char ~ 1.5 tokens, 1 word ~ 1.3 tokens
	return int(math.Ceil(float64(cjkCount)*1.5 + float64(wordCount)*1.3))
}

func hashString(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

// -----------------------------------------------------------------------------
// Markdown / TipTap Parsing & Semantic Chunking
// -----------------------------------------------------------------------------

type TOCItem struct {
	Level int    `json:"level"`
	Text  string `json:"text"`
	ID    string `json:"id"`
}

// ConvertTipTapToMarkdown converts a ProseMirror / TipTap doc JSON tree to clean Markdown.
func ConvertTipTapToMarkdown(raw json.RawMessage, title string) string {
	if len(raw) == 0 {
		if strings.TrimSpace(title) != "" {
			return "# " + title + "\n\n"
		}
		return ""
	}

	var node map[string]any
	if err := json.Unmarshal(raw, &node); err != nil {
		return ""
	}

	var sb strings.Builder
	if strings.TrimSpace(title) != "" {
		sb.WriteString("# ")
		sb.WriteString(strings.TrimSpace(title))
		sb.WriteString("\n\n")
	}

	renderTipTapNode(&sb, node, 0)
	return strings.TrimSpace(sb.String())
}

func renderTipTapNode(sb *strings.Builder, node map[string]any, depth int) {
	nodeType, _ := node["type"].(string)
	content, _ := node["content"].([]any)

	switch nodeType {
	case "doc":
		for _, child := range content {
			if m, ok := child.(map[string]any); ok {
				renderTipTapNode(sb, m, depth)
			}
		}

	case "heading":
		level := 1
		if attrs, ok := node["attrs"].(map[string]any); ok {
			if lvl, ok := attrs["level"].(float64); ok && lvl >= 1 && lvl <= 6 {
				level = int(lvl)
			}
		}
		sb.WriteString(strings.Repeat("#", level))
		sb.WriteString(" ")
		for _, child := range content {
			if m, ok := child.(map[string]any); ok {
				renderTipTapInline(sb, m)
			}
		}
		sb.WriteString("\n\n")

	case "paragraph":
		for _, child := range content {
			if m, ok := child.(map[string]any); ok {
				renderTipTapInline(sb, m)
			}
		}
		sb.WriteString("\n\n")

	case "blockquote":
		var blockBuf strings.Builder
		for _, child := range content {
			if m, ok := child.(map[string]any); ok {
				renderTipTapNode(&blockBuf, m, depth+1)
			}
		}
		lines := strings.Split(strings.TrimSpace(blockBuf.String()), "\n")
		for _, l := range lines {
			sb.WriteString("> ")
			sb.WriteString(l)
			sb.WriteString("\n")
		}
		sb.WriteString("\n")

	case "codeBlock":
		lang := ""
		if attrs, ok := node["attrs"].(map[string]any); ok {
			if l, ok := attrs["language"].(string); ok {
				lang = l
			}
		}
		sb.WriteString("```")
		sb.WriteString(lang)
		sb.WriteString("\n")
		for _, child := range content {
			if m, ok := child.(map[string]any); ok {
				if t, ok := m["text"].(string); ok {
					sb.WriteString(t)
				}
			}
		}
		sb.WriteString("\n```\n\n")

	case "bulletList":
		for _, child := range content {
			if m, ok := child.(map[string]any); ok {
				sb.WriteString("- ")
				renderTipTapListItem(sb, m)
			}
		}
		sb.WriteString("\n")

	case "orderedList":
		idx := 1
		for _, child := range content {
			if m, ok := child.(map[string]any); ok {
				fmt.Fprintf(sb, "%d. ", idx)
				idx++
				renderTipTapListItem(sb, m)
			}
		}
		sb.WriteString("\n")

	case "taskList":
		for _, child := range content {
			if m, ok := child.(map[string]any); ok {
				checked := false
				if attrs, ok := m["attrs"].(map[string]any); ok {
					if c, ok := attrs["checked"].(bool); ok {
						checked = c
					}
				}
				if checked {
					sb.WriteString("- [x] ")
				} else {
					sb.WriteString("- [ ] ")
				}
				renderTipTapListItem(sb, m)
			}
		}
		sb.WriteString("\n")

	case "horizontalRule":
		sb.WriteString("---\n\n")

	default:
		// Fallback for custom or nested blocks
		for _, child := range content {
			if m, ok := child.(map[string]any); ok {
				renderTipTapNode(sb, m, depth)
			}
		}
	}
}

func renderTipTapInline(sb *strings.Builder, node map[string]any) {
	text, _ := node["text"].(string)
	marks, _ := node["marks"].([]any)

	bold := false
	italic := false
	code := false
	linkHref := ""

	for _, m := range marks {
		if markMap, ok := m.(map[string]any); ok {
			switch markMap["type"] {
			case "bold":
				bold = true
			case "italic":
				italic = true
			case "code":
				code = true
			case "link":
				if attrs, ok := markMap["attrs"].(map[string]any); ok {
					if href, ok := attrs["href"].(string); ok {
						linkHref = href
					}
				}
			}
		}
	}

	if code {
		sb.WriteString("`")
	}
	if bold {
		sb.WriteString("**")
	}
	if italic {
		sb.WriteString("*")
	}

	if linkHref != "" {
		sb.WriteString("[")
		sb.WriteString(text)
		sb.WriteString("](")
		sb.WriteString(linkHref)
		sb.WriteString(")")
	} else {
		sb.WriteString(text)
	}

	if italic {
		sb.WriteString("*")
	}
	if bold {
		sb.WriteString("**")
	}
	if code {
		sb.WriteString("`")
	}
}

func renderTipTapListItem(sb *strings.Builder, node map[string]any) {
	content, _ := node["content"].([]any)
	for i, child := range content {
		if m, ok := child.(map[string]any); ok {
			var line strings.Builder
			renderTipTapNode(&line, m, 0)
			str := strings.TrimSpace(line.String())
			if i > 0 {
				sb.WriteString("  ")
			}
			sb.WriteString(str)
			sb.WriteString("\n")
		}
	}
}

// ExtractTOC generates a Table of Contents tree from TipTap content.
func ExtractTOC(raw json.RawMessage) []TOCItem {
	var items []TOCItem
	if len(raw) == 0 {
		return items
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		return items
	}
	content, _ := doc["content"].([]any)
	for i, c := range content {
		m, ok := c.(map[string]any)
		if !ok {
			continue
		}
		if m["type"] == "heading" {
			level := 1
			if attrs, ok := m["attrs"].(map[string]any); ok {
				if l, ok := attrs["level"].(float64); ok {
					level = int(l)
				}
			}
			var sb strings.Builder
			if inlines, ok := m["content"].([]any); ok {
				for _, inl := range inlines {
					if inMap, ok := inl.(map[string]any); ok {
						if t, ok := inMap["text"].(string); ok {
							sb.WriteString(t)
						}
					}
				}
			}
			text := strings.TrimSpace(sb.String())
			if text != "" {
				items = append(items, TOCItem{
					Level: level,
					Text:  text,
					ID:    fmt.Sprintf("heading-%d", i),
				})
			}
		}
	}
	return items
}

var headingRe = regexp.MustCompile(`^(#{1,6})\s+(.+)$`)

// ChunkMarkdown divides a Markdown document into semantic chunks using heading hierarchies.
func ChunkMarkdown(articleID string, title string, markdownText string, maxTokens int, overlapTokens int) []ArticleChunk {
	if maxTokens <= 0 {
		maxTokens = 600
	}
	if overlapTokens < 0 {
		overlapTokens = 60
	}

	lines := strings.Split(markdownText, "\n")
	type Section struct {
		HeadingPath string
		Lines       []string
	}

	var sections []Section
	currentHeadings := make(map[int]string)
	currentSection := Section{HeadingPath: title}

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		match := headingRe.FindStringSubmatch(trimmed)
		if len(match) == 3 {
			// Save previous section if it has content
			if len(currentSection.Lines) > 0 {
				sections = append(sections, currentSection)
			}

			level := len(match[1])
			headingText := strings.TrimSpace(match[2])
			currentHeadings[level] = headingText
			// Invalidate sub-levels
			for l := level + 1; l <= 6; l++ {
				delete(currentHeadings, l)
			}

			// Construct heading breadcrumb
			var breadcrumbs []string
			if title != "" {
				breadcrumbs = append(breadcrumbs, title)
			}
			for l := 1; l <= 6; l++ {
				if h, exists := currentHeadings[l]; exists {
					if h != title {
						breadcrumbs = append(breadcrumbs, h)
					}
				}
			}

			path := strings.Join(breadcrumbs, " > ")
			currentSection = Section{
				HeadingPath: path,
				Lines:       []string{line},
			}
		} else {
			currentSection.Lines = append(currentSection.Lines, line)
		}
	}
	if len(currentSection.Lines) > 0 {
		sections = append(sections, currentSection)
	}

	// Sub-chunk sections that exceed maxTokens
	var chunks []ArticleChunk
	chunkIndex := 0

	for _, sec := range sections {
		secText := strings.TrimSpace(strings.Join(sec.Lines, "\n"))
		if secText == "" {
			continue
		}

		tokens := estimateTokenCount(secText)
		if tokens <= maxTokens {
			hash := hashString(secText)
			chunks = append(chunks, ArticleChunk{
				ID:          fmt.Sprintf("chk-%s-%03d", articleID[:min(8, len(articleID))], chunkIndex),
				ArticleID:   articleID,
				ChunkIndex:  chunkIndex,
				HeadingPath: sec.HeadingPath,
				Content:     secText,
				TokenCount:  tokens,
				ContentHash: hash,
			})
			chunkIndex++
		} else {
			// Split by paragraphs
			paras := strings.Split(secText, "\n\n")
			var buf strings.Builder
			bufTokens := 0

			for _, p := range paras {
				p = strings.TrimSpace(p)
				if p == "" {
					continue
				}
				pTokens := estimateTokenCount(p)
				if bufTokens+pTokens > maxTokens && buf.Len() > 0 {
					cText := strings.TrimSpace(buf.String())
					chunks = append(chunks, ArticleChunk{
						ID:          fmt.Sprintf("chk-%s-%03d", articleID[:min(8, len(articleID))], chunkIndex),
						ArticleID:   articleID,
						ChunkIndex:  chunkIndex,
						HeadingPath: sec.HeadingPath,
						Content:     cText,
						TokenCount:  estimateTokenCount(cText),
						ContentHash: hashString(cText),
					})
					chunkIndex++
					buf.Reset()
					bufTokens = 0
				}
				buf.WriteString(p)
				buf.WriteString("\n\n")
				bufTokens += pTokens
			}

			if buf.Len() > 0 {
				cText := strings.TrimSpace(buf.String())
				chunks = append(chunks, ArticleChunk{
					ID:          fmt.Sprintf("chk-%s-%03d", articleID[:min(8, len(articleID))], chunkIndex),
					ArticleID:   articleID,
					ChunkIndex:  chunkIndex,
					HeadingPath: sec.HeadingPath,
					Content:     cText,
					TokenCount:  estimateTokenCount(cText),
					ContentHash: hashString(cText),
				})
				chunkIndex++
			}
		}
	}

	return chunks
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
