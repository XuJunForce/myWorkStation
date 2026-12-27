package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
)

func TestKnowledgeSearchPrioritizesDocumentTitleAndRejectsStaleText(t *testing.T) {
	app, _ := knowledgeFixture(t)
	k := app.knowledge
	// The vector service returns only article-test. It mentions the exact
	// phrase incidentally. A second note is the actual report.
	app.state.Items[0].Text = "他每天会做昨日的工作总结。"
	report := Item{ID: "article-report", Kind: "note", Title: "季度述职材料",
		Text: "负责人：示例同事。" + strings.Repeat("项目说明。", 200) + "主要成果：处理延迟降低一半。"}
	app.state.Items = append(app.state.Items, report)
	ctx := context.Background()
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	query := func() []knowledgeSource {
		t.Helper()
		got, err := app.knowledgeRetrieve(ctx, "从我的知识库中找一下我的工作总结")
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	got := query()
	if len(got) != 2 || got[0].ArticleID != report.ID || !strings.Contains(got[0].Content, "延迟降低一半") ||
		!strings.Contains(got[0].Content, "负责人") || got[0].URL != "/writing/articles/"+report.ID {
		t.Fatalf("wanted the actual report, its author and result section first: %+v", got)
	}
	k.inFlight[report.ID] = true
	if got := query(); len(got) != 1 || got[0].ArticleID == report.ID {
		t.Fatalf("included article being written: %+v", got)
	}
	delete(k.inFlight, report.ID)
	app.state.Items[1].Title = "新的季度述职材料"
	if got := query(); len(got) != 1 || got[0].ArticleID == report.ID {
		t.Fatalf("included unsynced changes: %+v", got)
	}
	app.state.Items[1] = report
	app.state.Items[1].Deleted = true
	if got := query(); len(got) != 1 || got[0].ArticleID == report.ID {
		t.Fatalf("included deleted article: %+v", got)
	}
}

func TestKnowledgeSearchKeepsSpecificTermsAndSkipsEmptyHeadings(t *testing.T) {
	for query, want := range map[string]string{
		"帮我找一下我的周工作总结":        "周工作总结",
		"查一下查询优化":             "查询优化",
		"从我的知识库中找一下我的工作总结":    "工作总结",
		"Transductive 相关的图片":  "transductive",
		"展示 Transductive 的图示": "transductive",
		"搜索算法的性能分析":           "搜索算法的性能分析",
	} {
		terms := parseKnowledgeTerms(query)
		if !slices.Equal(terms.phrases, []string{want}) {
			t.Errorf("%q gave %+v, want %q", query, terms, want)
		}
		if want == "周工作总结" && (!slices.Contains(terms.aliases, "周报") || slices.Contains(terms.aliases, "述职")) {
			t.Errorf("wrong report type: %+v", terms)
		}
	}
	items := map[string]Item{"empty": {ID: "empty"}, "valid": {ID: "valid"}}
	got := mergeKnowledgeResults(items, nil, []knowledgeSource{
		{ArticleID: "empty", Content: "## 总结"},
		{ArticleID: "valid", Content: "有效片段"},
		{ArticleID: "valid", Content: "有效片段"},
		{ArticleID: "valid", Content: "补充材料"},
	}, nil, nil)
	if len(got) != 1 || got[0].Content != "有效片段\n补充材料" {
		t.Fatalf("duplicate or empty sources: %+v", got)
	}
}

func TestKnowledgeSearchIncludesOnlyCurrentOCR(t *testing.T) {
	app, _ := knowledgeFixture(t)
	k := app.knowledge
	ctx := context.Background()
	doc := Item{ID: "article-slides", Kind: "note", Title: "机器学习讲座", Text: "讲座节选"}
	app.state.Items = append(app.state.Items, doc)
	if err := k.syncDocuments(ctx, app); err != nil {
		t.Fatal(err)
	}
	k.imageIndex[doc.ID] = knowledgeImageIndex{Hash: k.disk.Documents[doc.ID].Hash, Text: "Transductive learning"}
	got, err := app.knowledgeRetrieve(ctx, "Transductive 相关的图片")
	if err != nil || len(got) != 2 || got[0].ArticleID != doc.ID || !strings.Contains(got[0].Content, "图中文字（OCR）：Transductive learning") {
		t.Fatalf("OCR-only source not found: %+v (%v)", got, err)
	}
	k.imageIndex[doc.ID] = knowledgeImageIndex{Hash: "stale", Text: "Transductive learning"}
	got, err = app.knowledgeRetrieve(ctx, "Transductive")
	if err != nil || len(got) != 1 || got[0].ArticleID == doc.ID {
		t.Fatalf("stale OCR included: %+v (%v)", got, err)
	}
}

func TestKnowledgeImageCheckpointsReuseAndInvalidate(t *testing.T) {
	app, _ := knowledgeFixture(t)
	k := app.knowledge
	ctx := context.Background()
	png, err := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=")
	if err != nil {
		t.Fatal(err)
	}
	src, err := app.saveImage(png)
	if err != nil {
		t.Fatal(err)
	}
	item := &app.state.Items[0]
	changeCaption := func(alt string) {
		item.Content = json.RawMessage(fmt.Sprintf(`{"type":"doc","content":[{"type":"image","attrs":{"src":%q,"alt":%q}}]}`, src, alt))
		k.disk.Documents[item.ID] = knowledgeDoc{FileID: "file-test", Model: k.embedding, Hash: knowledgeHash(*item)}
	}
	changeCaption("旧说明")
	asset := strings.TrimPrefix(src, "/api/assets/")
	info, err := os.Stat(filepath.Join(k.root, "assets", asset))
	if err != nil {
		t.Fatal(err)
	}
	stamp := fmt.Sprintf("%s:%d:%d", asset, info.Size(), info.ModTime().UnixNano())
	k.imageIndex[item.ID] = knowledgeImageIndex{Records: map[string]knowledgeImageRecord{
		"older-key": {Stamp: stamp, OCR: "Transductive learning"},
	}}
	var requests atomic.Int32
	embedder := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct{ Input []string }
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.Input) != 1 {
			t.Errorf("invalid embedding input: %+v, %v", body, err)
			w.WriteHeader(400)
			return
		}
		switch requests.Add(1) {
		case 1:
			if !strings.Contains(body.Input[0], "旧说明") || !strings.Contains(body.Input[0], "Transductive learning") {
				t.Errorf("missing text: %v", body.Input)
			}
		case 2:
			if !strings.Contains(body.Input[0], "新说明") || !strings.Contains(body.Input[0], "Transductive learning") {
				t.Errorf("caption change lost OCR: %v", body.Input)
			}
		case 3:
			if !strings.HasPrefix(body.Input[0], knowledgeImageQueryPrefix) {
				t.Errorf("only embed the question at search time: %v", body.Input)
			}
			// Deliberately orthogonal to the image. An exact OCR hit still wins.
			reply(w, 200, map[string]any{"embeddings": [][]float32{{0, 1}}})
			return
		default:
			t.Errorf("unexpected re-embedding: %v", body.Input)
		}
		reply(w, 200, map[string]any{"embeddings": [][]float32{{1, 0}}})
	}))
	defer embedder.Close()
	k.ollamaURL = embedder.URL
	syncImages := func(want int32) {
		t.Helper()
		if err := k.syncImageIndex(ctx, app); err != nil {
			t.Fatal(err)
		}
		if requests.Load() != want || k.imageProgress.Indexed != k.imageProgress.Total {
			t.Fatalf("requests=%d want=%d progress=%+v", requests.Load(), want, k.imageProgress)
		}
	}
	syncImages(1)
	checkpoint := filepath.Join(k.root, "knowledge-images", hashString(item.ID)+".gob")
	if info, err := os.Stat(checkpoint); err != nil || info.Mode().Perm()&0077 != 0 {
		t.Fatalf("private checkpoint missing: %v %v", info, err)
	}
	k.imageIndex = nil
	syncImages(1)
	if !strings.Contains(k.imageIndex[item.ID].Text, "Transductive learning") {
		t.Fatal("restart lost cached OCR")
	}
	changeCaption("新说明")
	syncImages(2)
	article := knowledgeItemImages(*item)
	if len(k.imageIndex[item.ID].Records) != 1 {
		t.Fatal("stale caption record retained")
	}
	for _, query := range []string{"有哪些图片？", "展示 Transductive 的图示"} {
		got, err := k.rankKnowledgeImages(ctx, query, []knowledgeImageArticle{article})
		if err != nil || len(got) != 1 || len(got[0].Images) != 1 || got[0].Images[0].Asset != asset {
			t.Fatalf("image lookup: %+v %v", got, err)
		}
	}
	item.Deleted = true
	syncImages(3)
	if _, err := os.Stat(checkpoint); !errors.Is(err, os.ErrNotExist) || len(k.imageIndex) != 0 {
		t.Fatalf("deleted article cache retained: %v", err)
	}
}
