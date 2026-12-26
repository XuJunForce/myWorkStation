package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"time"
)

type knowledgeImageCandidate struct {
	article, image int
	score          float64
}

const knowledgeImageQueryPrefix = "Instruct: Given a search query, retrieve relevant passages that answer the query\nQuery: "

func (k *Knowledge) rankKnowledgeImages(ctx context.Context, query string, articles []knowledgeImageArticle) ([]knowledgeImageArticle, error) {
	var candidates []knowledgeImageCandidate
	var descriptions, names []string
	// Sample across the ranked articles so one illustrated article cannot
	// consume the entire reranking budget.
	for image := 0; len(candidates) < 32; image++ {
		exhausted := true
		for i, article := range articles {
			if image >= len(article.Images) {
				continue
			}
			exhausted = false
			picture := article.Images[image]
			if picture.Asset == "" {
				continue
			}
			candidates = append(candidates, knowledgeImageCandidate{article: i, image: image})
			descriptions = append(descriptions, picture.context)
			names = append(names, picture.Asset)
			if len(candidates) == 32 {
				break
			}
		}
		if exhausted {
			break
		}
	}
	if len(candidates) == 0 {
		return nil, nil
	}
	ocr := k.knowledgeImageTextFromAssets(ctx, names)
	input := []string{knowledgeImageQueryPrefix + query}
	for i, description := range descriptions {
		if text := ocr[names[i]]; text != "" {
			description += "\n图中文字：" + text
		}
		input = append(input, description)
	}
	vectors, err := k.embedKnowledgeImages(ctx, input)
	if err != nil {
		return nil, err
	}
	for i := range candidates {
		candidates[i].score = CosineSimilarity(vectors[0], vectors[i+1]) + 0.025/float64(candidates[i].article+1)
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

// macOS Vision supplies screenshot text when available. Context and captions
// still provide a useful vector when OCR isn't installed or can't read a file.
func (k *Knowledge) knowledgeImageTextFromAssets(ctx context.Context, names []string) map[string]string {
	text := map[string]string{}
	if runtime.GOOS != "darwin" {
		return text
	}
	script := filepath.Join("scripts", "knowledge-image-ocr.swift")
	if _, err := os.Stat(script); err != nil {
		return text
	}
	var pending, paths []string
	seen := map[string]bool{}
	k.mu.Lock()
	for _, name := range names {
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		if cached, ok := k.imageOCR[name]; ok {
			text[name] = cached
		} else if len(pending) < 8 {
			path := filepath.Join(k.root, "assets", name)
			if info, err := os.Lstat(path); err == nil && info.Mode().IsRegular() {
				pending = append(pending, name)
				paths = append(paths, path)
			}
		}
	}
	k.mu.Unlock()
	if len(paths) == 0 {
		return text
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	out, _ := exec.CommandContext(ctx, "/usr/bin/swift", append([]string{script}, paths...)...).Output()
	scanner := bufio.NewScanner(bytes.NewReader(out))
	var result []string
	for scanner.Scan() && len(result) < len(pending) {
		var value string
		if json.Unmarshal(scanner.Bytes(), &value) != nil {
			break
		}
		result = append(result, value)
	}
	if len(result) == 0 {
		return text
	}
	k.mu.Lock()
	if k.imageOCR == nil || len(k.imageOCR)+len(result) > 512 {
		k.imageOCR = map[string]string{}
	}
	for i, value := range result {
		name := pending[i]
		value = knowledgeImageText(value, 260)
		k.imageOCR[name] = value
		text[name] = value
	}
	k.mu.Unlock()
	return text
}
