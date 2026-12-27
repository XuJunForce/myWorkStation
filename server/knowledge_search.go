package main

import (
	"regexp"
	"slices"
	"sort"
	"strings"
	"unicode/utf8"
)

// Keep Chinese phrases intact. Whitespace splitting alone turns a request
// such as “从知识库里找一下我的周报” into a single, unmatchable token.
var (
	searchBoilerplate = regexp.MustCompile(`请问|麻烦|帮我|请帮忙|帮忙|能不能|可以|(?:从|在)?(?:我的|本地|工作站)?(?:知识库|文档库)(?:中|里|内)?|(?:搜索|检索|查询|查找|查|总结|分析)一下|请?(?:找一找|找出|找|看看|介绍|梳理|解释|展示|呈现)(?:一下|下)?|我的|这篇(?:文章|文档)|关于|相关的|有哪些|是什么|讲了什么|讲什么|怎么|如何|是否|有没有|能否`)
	searchTerm        = regexp.MustCompile(`[\p{Han}]+|[a-z0-9][a-z0-9_.+#-]*`)
	searchFiller      = regexp.MustCompile(`^(?:图片|截图|图示|原图|配图|插图|文章|文档|这篇|内容|一下|请问|the|and|of|in|on|for|my|show|me|find|images?|screenshots?)$`)
)

// Related document types support lookup by intent when a title uses
// different terminology. Incidental mentions in the body get no title boost.
var knowledgeDocumentTypes = [][]string{
	{"周报", "本周总结", "每周总结", "周工作总结"},
	{"月报", "月度总结", "月工作总结"},
	{"工作总结", "述职", "工作汇报", "工作回顾", "年终总结", "年度总结", "个人总结", "个人业绩"},
	{"会议纪要", "会议记录", "会议总结", "会后纪要"},
	{"复盘", "事后分析", "故障总结"},
	{"需求文档", "产品需求", "prd"},
}

type knowledgeTerms struct {
	phrases []string
	aliases []string
}

func parseKnowledgeTerms(query string) knowledgeTerms {
	var terms knowledgeTerms
	seen := map[string]bool{}
	plain := searchBoilerplate.ReplaceAllString(strings.ToLower(query), " ")
	for _, word := range searchTerm.FindAllString(plain, 24) {
		word = strings.Trim(word, "的了呢吗呀.-")
		if utf8.RuneCountInString(word) < 2 || seen[word] || searchFiller.MatchString(word) {
			continue
		}
		seen[word] = true
		terms.phrases = append(terms.phrases, word)
		if len(terms.phrases) == 6 {
			break
		}
	}
	for _, group := range knowledgeDocumentTypes {
		for _, name := range group {
			if seen[name] || (name != "prd" && strings.Contains(plain, name)) {
				if !seen[name] {
					terms.phrases = append(terms.phrases, name)
				}
				for _, alias := range group {
					if alias != name && !seen[alias] {
						terms.aliases = append(terms.aliases, alias)
					}
				}
				return terms
			}
		}
	}
	return terms
}

type knowledgeKeywordHit struct {
	id, word     string
	score        int
	title, image bool
}

func foldedText(text string, fold bool) string {
	if fold {
		return strings.ToLower(text)
	}
	return text
}

func (terms knowledgeTerms) find(items map[string]Item, ocr map[string]string) []knowledgeKeywordHit {
	words := slices.Concat(terms.phrases, terms.aliases)
	if len(words) == 0 {
		return nil
	}
	fold := false
	for _, word := range words {
		if strings.ContainsAny(word, "abcdefghijklmnopqrstuvwxyz") {
			fold = true
			break
		}
	}
	var hits []knowledgeKeywordHit
	for id, item := range items {
		title := strings.ToLower(item.Title)
		body := foldedText(item.Text, fold)
		pictures := foldedText(ocr[id], fold)
		hit := knowledgeKeywordHit{id: id}
		for index, word := range words {
			alias := index >= len(terms.phrases)
			if strings.Contains(title, word) {
				hit.title = true
				hit.score += 6
				if !alias {
					hit.score += 4
				}
			}
			// Synonyms expand the document title and semantic query only.
			if alias {
				continue
			}
			inBody := strings.Contains(body, word)
			if inBody || strings.Contains(pictures, word) {
				hit.score += 2
				if hit.word == "" {
					hit.word, hit.image = word, !inBody
				}
			}
		}
		if hit.score > 0 {
			hits = append(hits, hit)
		}
	}
	sort.Slice(hits, func(i, j int) bool {
		left, right := hits[i], hits[j]
		if left.score != right.score {
			return left.score > right.score
		}
		if items[left.id].Updated != items[right.id].Updated {
			return items[left.id].Updated > items[right.id].Updated
		}
		return left.id < right.id
	})
	return hits
}

// Keep the matching passage even when the term appears near the end of a
// long note. For a title match, provide the introduction and outcome section.
func (hit knowledgeKeywordHit) excerpt(item Item, ocr string) string {
	if hit.image {
		return "图中文字（OCR）：" + agentSearchExcerpt(ocr, strings.ToLower(ocr), hit.word)
	}
	body := strings.Join(strings.Fields(item.Text), " ")
	if hit.word != "" {
		return agentSearchExcerpt(body, strings.ToLower(body), hit.word)
	}
	for _, heading := range []string{"主要成果", "核心成果", "工作成果", "主要业绩", "工作内容", "结论"} {
		if _, section, ok := strings.Cut(body, heading); ok {
			return clip(body, 160) + "\n" + heading + clip(section, 480)
		}
	}
	return clip(body, 500)
}

type knowledgeMatch struct {
	id       string
	score    float64
	passages []string
	keyword  knowledgeKeywordHit
}

// Reciprocal rank fusion uses ranks, not raw lexical or cosine scores.
// Merge at the article level so long documents cannot occupy every slot.
func mergeKnowledgeResults(items map[string]Item, byFile map[string]string, semantic []knowledgeSource, lexical []knowledgeKeywordHit, ocr map[string]string) []knowledgeSource {
	candidates := map[string]*knowledgeMatch{}
	var ranked []*knowledgeMatch
	get := func(id string) *knowledgeMatch {
		if candidates[id] == nil {
			candidates[id] = &knowledgeMatch{id: id}
			ranked = append(ranked, candidates[id])
		}
		return candidates[id]
	}
	position := 0
	for _, source := range semantic {
		// A chunk consisting solely of a heading (e.g. "## 总结") has
		// no passage to quote. A matching title can still bring it back
		// with a lexical excerpt from the actual article.
		passage := strings.TrimSpace(source.Content)
		if passage == "" || (strings.HasPrefix(passage, "#") && !strings.Contains(passage, "\n")) {
			continue
		}
		match := get(source.ArticleID)
		if len(match.passages) == 0 {
			position++
			match.score += 1 / float64(60+position)
		}
		if len(match.passages) == 0 || (len(match.passages) == 1 && match.passages[0] != passage) {
			match.passages = append(match.passages, passage)
		}
	}
	active := make(map[string]bool, len(byFile))
	for _, id := range byFile {
		active[id] = true
	}
	rank := 0
	for _, hit := range lexical {
		if !active[hit.id] {
			continue
		}
		match := get(hit.id)
		match.keyword = hit
		weight := 1.0
		if hit.title {
			weight = 2.1
		} else if hit.image {
			// Exact words in an illustration may be absent from the text index.
			weight = 1.1
		}
		rank++
		match.score += weight / float64(60+rank)
		if rank == 12 {
			break
		}
	}
	sort.SliceStable(ranked, func(i, j int) bool { return ranked[i].score > ranked[j].score })
	sources := []knowledgeSource{}
	for _, match := range ranked {
		item := items[match.id]
		content := strings.Join(match.passages, "\n")
		if hit := match.keyword; hit.score > 0 && (hit.word == "" || !strings.Contains(strings.ToLower(content), hit.word)) {
			if text := hit.excerpt(item, ocr[match.id]); text != "" {
				content = strings.TrimSpace(text + "\n" + content)
			}
		}
		if content == "" {
			continue
		}
		sources = append(sources, knowledgeSource{
			Hash: knowledgeHash(item), ArticleID: item.ID, Title: firstNonEmpty(item.Title, "未命名文档"),
			Content: content, URL: "/writing/articles/" + item.ID,
		})
		if len(sources) == 6 {
			break
		}
	}
	return sources
}
