package main

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

type knowledgeImage struct {
	Alt     string `json:"alt,omitempty"`
	Title   string `json:"title,omitempty"`
	Asset   string `json:"asset,omitempty"`
	context string
}

type knowledgeImageArticle struct {
	id     string
	Title  string           `json:"title"`
	URL    string           `json:"url"`
	Images []knowledgeImage `json:"images"`
}

type knowledgeImageNode struct {
	Type  string `json:"type"`
	Text  string `json:"text"`
	Attrs struct {
		Src   string `json:"src"`
		Alt   string `json:"alt"`
		Title string `json:"title"`
		Level int    `json:"level"`
	} `json:"attrs"`
	Content []knowledgeImageNode `json:"content"`
}

func (node knowledgeImageNode) writeText(out *strings.Builder) {
	out.WriteString(node.Text)
	for _, child := range node.Content {
		child.writeText(out)
	}
}

func knowledgeImageText(value string, max int) string {
	runes := []rune(strings.TrimSpace(value))
	if len(runes) > max {
		runes = runes[:max]
	}
	return string(runes)
}

func (a *App) knowledgeArticleImages(sources []knowledgeSource) []knowledgeImageArticle {
	articles := []knowledgeImageArticle{}
	items := a.knowledgeItems()
	seen := map[string]bool{}
	for _, source := range sources {
		item, ok := items[source.ArticleID]
		if !ok || seen[source.ArticleID] {
			continue
		}
		seen[source.ArticleID] = true
		if source.Hash != "" && source.Hash != knowledgeHash(item) {
			continue
		}
		articles = append(articles, knowledgeItemImages(item))
	}
	return articles
}

func knowledgeItemImages(item Item) knowledgeImageArticle {
	article := knowledgeImageArticle{id: item.ID, Title: firstNonEmpty(item.Title, "未命名文档"), URL: "/writing/articles/" + item.ID, Images: []knowledgeImage{}}
	var doc knowledgeImageNode
	if len(item.Content) != 0 && json.Unmarshal(item.Content, &doc) != nil {
		return article
	}
	type heading struct {
		level int
		text  string
	}
	var headings []heading
	var older, previous string
	var walk func(knowledgeImageNode)
	walk = func(node knowledgeImageNode) {
		switch node.Type {
		case "heading", "paragraph":
			var contents strings.Builder
			node.writeText(&contents)
			text := knowledgeImageText(contents.String(), 300)
			if node.Type == "heading" {
				for len(headings) > 0 && headings[len(headings)-1].level >= node.Attrs.Level {
					headings = headings[:len(headings)-1]
				}
				headings = append(headings, heading{node.Attrs.Level, text})
			} else if text != "" {
				older, previous = previous, text
			}
		case "image":
			image := knowledgeImage{Alt: node.Attrs.Alt, Title: node.Attrs.Title}
			if asset, ok := strings.CutPrefix(node.Attrs.Src, "/api/assets/"); ok && isKnowledgeImageAsset(asset) {
				image.Asset = asset
			}
			sections := make([]string, 0, len(headings))
			for _, h := range headings {
				sections = append(sections, h.text)
			}
			image.context = strings.Join([]string{
				article.Title, "文章配图、设计图或截图", strings.Join(sections, " / "),
				knowledgeImageText(image.Title, 160), knowledgeImageText(image.Alt, 160), previous, older,
			}, "\n")
			article.Images = append(article.Images, image)
		}
		for _, child := range node.Content {
			walk(child)
		}
	}
	walk(doc)
	return article
}

func (a *App) knowledgeImageAssets(articles []knowledgeImageArticle) map[string]string {
	assets := map[string]string{}
	root, err := os.OpenRoot(filepath.Join(a.root, "assets"))
	if err != nil {
		return assets
	}
	defer root.Close()
	scanned := map[string]bool{}
	budget := int64(6 << 20)
	for _, article := range articles {
		for _, image := range article.Images {
			asset := image.Asset
			if asset == "" || scanned[asset] || len(assets) == 8 {
				continue
			}
			scanned[asset] = true
			if data, size := knowledgeImageData(root, asset, int64(min(int(budget), 3<<20))); data != "" {
				assets[asset] = data
				budget -= size
			}
		}
	}
	return assets
}

func isKnowledgeImageAsset(asset string) bool {
	ext := filepath.Ext(asset)
	if !validID.MatchString(strings.TrimSuffix(asset, ext)) {
		return false
	}
	switch ext {
	case ".png", ".jpg", ".jpeg", ".webp", ".gif":
		return true
	default:
		return false
	}
}

func knowledgeImageData(root *os.Root, asset string, limit int64) (string, int64) {
	if limit <= 0 || filepath.Ext(asset) == ".gif" {
		return "", 0
	}
	file, err := root.Open(asset)
	if err != nil {
		return "", 0
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > limit {
		return "", 0
	}
	data, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil || int64(len(data)) > limit {
		return "", 0
	}
	mime := http.DetectContentType(data)
	switch mime {
	case "image/png", "image/jpeg", "image/webp":
		return "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data), int64(len(data))
	default:
		return "", 0
	}
}
