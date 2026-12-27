package main

import (
	"fmt"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

var agentTopicWords = regexp.MustCompile(`[\p{Han}]+|[a-z0-9][a-z0-9_.-]*`)

func agentTopicTerms(text string) map[string]int {
	terms := map[string]int{}
	for _, word := range agentTopicWords.FindAllString(strings.ToLower(reMention.ReplaceAllString(text, " ")), -1) {
		first, _ := utf8.DecodeRuneInString(word)
		if !unicode.Is(unicode.Han, first) {
			word = strings.TrimRight(word, "._-")
			if len(word) >= 2 {
				terms[word] = min(len(word), 8)
			}
			continue
		}
		chars := []rune(word)
		for start := range chars {
			for size := 2; size <= 6 && start+size <= len(chars); size++ {
				term := string(chars[start : start+size])
				switch term {
				case "给出", "告诉", "提出", "说明", "看看", "任务", "处理", "完成", "负责", "负责的", "相关", "需要", "工作", "功能", "模块", "项目", "结果", "本次", "这个", "一下", "帮我", "请帮", "方案", "这个功能", "这个模块":
					continue
				}
				terms[term] = size
			}
		}
	}
	return terms
}

func topicMatch(request map[string]int, text string, minimum int) (string, int, int) {
	return matchTerms(request, agentTopicTerms(text), minimum)
}

func matchTerms(request, terms map[string]int, minimum int) (string, int, int) {
	best, weight, coverage := "", 0, 0
	for term := range terms {
		score := request[term]
		if score < minimum {
			continue
		}
		coverage++
		if score > weight || (score == weight && term < best) {
			best, weight = term, score
		}
	}
	return best, weight, coverage
}

// A direct request for a role (e.g. "只需要设计师" or "请小林") is
// stronger than subject continuity. Only use a phrase that identifies a
// single available member. An @mention or configured route is handled first.
var roleRequest = regexp.MustCompile(`(?i)(?:请(?:让|由)?|交给|转给|改由|换成|麻烦|指定|轮到|只需(?:要)?|只要|让|由|需要|邀请|安排|\b(?:ask|only|from|by)\s+)\s*(?:一位|我们的|the\s+)?([\p{Han}]+|[a-z0-9_-]+)`)

func addressedSpecialist(request string, descriptions map[string]map[string]int, frequency map[string]int) (string, string) {
	for _, m := range roleRequest.FindAllStringSubmatchIndex(request, -1) {
		prefix := strings.TrimSpace(request[:m[0]])
		if strings.HasSuffix(prefix, "不") || strings.HasSuffix(prefix, "不要") || strings.HasSuffix(prefix, "无需") || strings.HasSuffix(prefix, "别") {
			continue
		}
		words := []rune(request[m[2]:m[3]])
		for n := min(8, len(words)); n >= 2; n-- {
			term := string(words[:n])
			if frequency[term] != 1 {
				continue
			}
			for aid, terms := range descriptions {
				if terms[term] != 0 {
					return aid, term
				}
			}
		}
	}
	return "", ""
}

type agentSpecialistMatch struct {
	addressed           string
	description         string
	descriptionScore    int
	descriptionCoverage int
	history             string
	historyScore        int
}

func (h *AgentHub) channelSpecialistsLocked(channel, request, excludeThread string) map[string]agentSpecialistMatch {
	request = strings.ToLower(clip(request, 2500))
	terms := agentTopicTerms(request)
	matches := make(map[string]agentSpecialistMatch)
	if len(terms) == 0 {
		return matches
	}
	descriptions := make(map[string]map[string]int)
	frequency := make(map[string]int)
	for _, ag := range h.ws.Agents {
		if !h.canRouteLocked(ag.ID, channel) {
			continue
		}
		words := agentTopicTerms(ag.Name + " " + ag.Handle + " " + ag.Specialty)
		descriptions[ag.ID] = words
		for word := range words {
			frequency[word]++
		}
	}
	// Shared policy text is neither a specialty nor evidence that an old
	// discussion belongs to the current subject.
	if len(descriptions) > 1 {
		for word := range terms {
			if frequency[word] == len(descriptions) {
				delete(terms, word)
			}
		}
	}
	directed, role := addressedSpecialist(request, descriptions, frequency)
	for aid, words := range descriptions {
		term, score, coverage := matchTerms(terms, words, 2)
		match := agentSpecialistMatch{description: term, descriptionScore: score, descriptionCoverage: coverage}
		if aid == directed {
			match.addressed = role
		}
		matches[aid] = match
	}
	if len(matches) < 2 || len(terms) == 0 {
		return matches
	}
	for i, seen := len(h.ws.Tasks)-1, 0; i >= 0 && seen < 100; i-- {
		t := h.ws.Tasks[i]
		match, eligible := matches[t.Assignee]
		if !eligible || t.Channel != channel || t.Thread == excludeThread || t.Status != "done" {
			continue
		}
		seen++
		_, score, _ := topicMatch(terms, clip(t.Description, 300)+"\n"+t.Title, 3)
		if score > match.historyScore {
			match.history = fmt.Sprintf("完成任务 #%d「%s」", t.Number, clip(t.Title, 100))
			match.historyScore = score
			matches[t.Assignee] = match
		}
	}
	// Older channel work may only have a user message and an Agent reply.
	roots := make(map[string]string)
	for i := len(h.ws.Messages) - 1; i >= 0 && len(roots) < 100; i-- {
		m := h.ws.Messages[i]
		if m.Channel == channel && m.Thread == "" && m.Author == "user" && m.ID != excludeThread && m.TaskID == "" && m.Recalled == "" {
			roots[m.ID] = clip(m.Content, 300)
		}
	}
	for i, seen := len(h.ws.Messages)-1, 0; i >= 0 && seen < 100; i-- {
		m := h.ws.Messages[i]
		match, eligible := matches[m.Author]
		if !eligible || m.Channel != channel || m.Kind != "message" || m.Recalled != "" || m.TaskID != "" || roots[firstNonEmpty(m.ReplyTo, m.Thread)] == "" {
			continue
		}
		seen++
		request := roots[firstNonEmpty(m.ReplyTo, m.Thread)]
		_, score, _ := topicMatch(terms, request, 3)
		if score > match.historyScore {
			match.history = fmt.Sprintf("回复过频道讨论「%s」", clip(request, 100))
			match.historyScore = score
			matches[m.Author] = match
		}
	}
	return matches
}

func (h *AgentHub) routeRuleLocked(channel, request, excludeAgent string) (string, string) {
	text := strings.ToLower(request)
	for _, rule := range h.ws.Routing.Rules {
		if rule.Agent == excludeAgent || (rule.Channel != "" && rule.Channel != channel) || !h.canRouteLocked(rule.Agent, channel) {
			continue
		}
		for _, keyword := range rule.Keywords {
			if strings.Contains(text, strings.ToLower(keyword)) {
				return rule.Agent, fmt.Sprintf("领域归属规则命中「%s」", keyword)
			}
		}
	}
	return "", ""
}

func (h *AgentHub) bestChannelSpecialistLocked(channel, request, excludeAgent, excludeThread string) (string, string) {
	matches := h.channelSpecialistsLocked(channel, request, excludeThread)
	var owner, reason string
	best, coverage := 0, 0
	for _, ag := range h.ws.Agents {
		match := matches[ag.ID]
		if match.addressed != "" && ag.ID != excludeAgent {
			return ag.ID, "本次请求指定「" + match.addressed + "」"
		}
		score := match.descriptionScore + 2*match.historyScore
		// Two roles may share the same strongest phrase (e.g. 验收标准).
		// Break ties using the rest of the matched vocabulary before roster order.
		if ag.ID == excludeAgent || score < best || (score == best && match.descriptionCoverage <= coverage) {
			continue
		}
		best, coverage, owner = score, match.descriptionCoverage, ag.ID
		if match.history != "" {
			reason = "匹配同频道历史：" + match.history
		} else {
			reason = "匹配 Agent 职责「" + match.description + "」"
		}
	}
	return owner, reason
}

// Directly addressing several teammates in prose is different from mentioning
// their names in a plan. Require both a coordinated list of complete names and
// a request to speak in parallel. Never fan out on a sequence of handoffs.
var jointRequest = regexp.MustCompile(`(?i)(?:^|[。！？!?:：;；\n，,])\s*(?:请(?:让|由)?|麻烦|烦请|邀请|please\s+|let\s+)?\s*([^。！？!?:：;；\n“”「」"\x60]+?)\s*[,，]?\s*(?:请)?(?:各(?:自)?|分别|每人|一人|一起|同时|并行|都|each\b|both\b)`)
var jointSeparator = regexp.MustCompile(`(?i)\s*(?:、|,|，|以及|和|与|及|&|\s+and\s+)\s*`)

func (h *AgentHub) jointRecipientsLocked(channel, text string) []string {
	group := jointRequest.FindStringSubmatch(text)
	if len(group) == 0 {
		return nil
	}
	parts := jointSeparator.Split(group[1], -1)
	if len(parts) < 2 {
		return nil
	}
	names := map[string]string{}
	for _, a := range h.ws.Agents {
		if !h.canRouteLocked(a.ID, channel) {
			continue
		}
		for _, label := range []string{a.Name, a.Handle} {
			label = strings.ToLower(strings.TrimSpace(label))
			if label == "" {
				continue
			}
			if id, ok := names[label]; ok && id != a.ID {
				names[label] = ""
			} else {
				names[label] = a.ID
			}
		}
	}
	var ids []string
	for _, part := range parts {
		id := names[strings.ToLower(strings.TrimSpace(part))]
		if id == "" {
			return nil
		}
		ids = addParticipant(ids, id)
	}
	if len(ids) < 2 {
		return nil
	}
	return ids
}
