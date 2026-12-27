package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"
)

type knowledgeImageCandidate struct {
	article, image int
	vector         []float32
	score          float64
}

const knowledgeImageQueryPrefix = "Instruct: Given a search query, retrieve relevant passages that answer the query\nQuery: "

var imageInventory = regexp.MustCompile(`(?:哪些|所有|全部|每一?张|各张)(?:的)?(?:原图|图片?|截图|配图|插图|照片)`)

func (k *Knowledge) rankKnowledgeImages(ctx context.Context, query string, articles []knowledgeImageArticle) ([]knowledgeImageArticle, error) {
	var candidates []knowledgeImageCandidate
	var hasVectors bool
	terms := parseKnowledgeTerms(query)
	// Listing originals is a document lookup. Relevance thresholds would
	// discard pictures when the question has no subject to match.
	if imageInventory.MatchString(query) {
		for _, article := range articles {
			match := knowledgeImageArticle{Title: article.Title, URL: article.URL}
			for _, image := range article.Images {
				if image.Asset != "" {
					match.Images = append(match.Images, image)
				}
				if len(match.Images) == 6 {
					break
				}
			}
			if len(match.Images) > 0 {
				return []knowledgeImageArticle{match}, nil
			}
		}
		return nil, nil
	}
	k.mu.Lock()
	k.lastQuery = time.Now()
	indices := make([]knowledgeImageIndex, len(articles))
	for i, article := range articles {
		indices[i] = k.imageIndex[article.id]
	}
	k.mu.Unlock()
	for i, article := range articles {
		for j, image := range article.Images {
			if image.Asset == "" {
				continue
			}
			record := indices[i].Records[k.imageKey(image)]
			candidate := knowledgeImageCandidate{article: i, image: j, vector: record.Vector}
			// An exact term in a figure can lie beyond the shorter caption
			// embedded offline. Match the entire OCR text before ranking.
			caption := strings.ToLower(image.Title + "\n" + image.Alt + "\n" + record.OCR)
			for _, word := range terms.phrases {
				if strings.Contains(caption, word) {
					candidate.score = 0.6
					break
				}
			}
			// Until backfill reaches this article, use captions and nearby
			// text. Never run OCR or embed a document on the request path.
			if len(record.Vector) == 0 && candidate.score == 0 {
				description := strings.ToLower(image.context)
				for _, word := range terms.phrases {
					if strings.Contains(description, word) {
						candidate.score = 0.52
						break
					}
				}
			} else if len(record.Vector) > 0 {
				hasVectors = true
			}
			candidates = append(candidates, candidate)
		}
	}
	if len(candidates) == 0 {
		return nil, nil
	}
	if hasVectors {
		vectors, err := k.embedKnowledgeImages(ctx, []string{knowledgeImageQueryPrefix + query})
		if err != nil {
			return nil, err
		}
		for i, candidate := range candidates {
			if len(candidate.vector) > 0 {
				candidates[i].score = max(candidate.score, CosineSimilarity(vectors[0], candidate.vector))
			}
		}
	}
	for i := range candidates {
		candidates[i].score += 0.025 / float64(candidates[i].article+1)
	}
	sort.SliceStable(candidates, func(i, j int) bool { return candidates[i].score > candidates[j].score })
	const minScore = 0.45
	best := candidates[0]
	if best.score < minScore {
		return nil, nil
	}
	selected := map[[2]int]bool{}
	for _, match := range candidates {
		if len(selected) >= 6 || match.score < best.score-0.08 || match.score < minScore {
			break
		}
		if match.article != best.article && match.score < best.score-0.035 {
			continue
		}
		selected[[2]int{match.article, match.image}] = true
	}
	matches := []knowledgeImageArticle{}
	for i, article := range articles {
		match := knowledgeImageArticle{Title: article.Title, URL: article.URL}
		for j, image := range article.Images {
			if selected[[2]int{i, j}] {
				match.Images = append(match.Images, image)
			}
		}
		if len(match.Images) > 0 {
			matches = append(matches, match)
		}
	}
	return matches, nil
}

func (k *Knowledge) embedKnowledgeImages(ctx context.Context, input []string) ([][]float32, error) {
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	body, err := json.Marshal(map[string]any{"model": k.embedding, "input": input})
	if err != nil {
		return nil, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, k.ollamaURL+"/api/embed", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := k.client.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("图片向量服务返回 HTTP %d", response.StatusCode)
	}
	var result struct {
		Embeddings [][]float32 `json:"embeddings"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 8<<20)).Decode(&result); err != nil {
		return nil, err
	}
	if len(result.Embeddings) != len(input) || len(result.Embeddings[0]) == 0 {
		return nil, fmt.Errorf("图片向量服务返回了不完整的结果")
	}
	for _, vector := range result.Embeddings {
		if len(vector) != len(result.Embeddings[0]) {
			return nil, fmt.Errorf("图片向量维度不一致")
		}
	}
	return result.Embeddings, nil
}
