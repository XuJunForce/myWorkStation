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
				case "任务", "处理", "完成", "负责", "负责的", "相关", "需要", "工作", "功能", "模块", "项目", "结果", "本次", "这个", "一下", "帮我", "请帮", "方案", "这个功能", "这个模块":
					continue
				}
				terms[term] = size
			}
		}
	}
	return terms
}

func strongestTopicMatch(request map[string]int, text string, minimum int) (string, int) {
	best, weight := "", 0
	for term := range agentTopicTerms(text) {
		score := request[term]
		if score >= minimum && (score > weight || (score == weight && term < best)) {
			best, weight = term, score
		}
	}
	return best, weight
}

type agentSpecialistMatch struct {
	description      string
	descriptionScore int
	history          string
	historyScore     int
}

func (h *AgentHub) channelSpecialistsLocked(channel, request, excludeThread string) map[string]agentSpecialistMatch {
	terms := agentTopicTerms(clip(request, 2500))
	matches := make(map[string]agentSpecialistMatch)
	if len(terms) == 0 {
		return matches
	}
	for _, ag := range h.ws.Agents {
		if h.canRouteLocked(ag.ID, channel) {
			term, score := strongestTopicMatch(terms, ag.Specialty, 2)
			matches[ag.ID] = agentSpecialistMatch{description: term, descriptionScore: score}
		}
	}
	if len(matches) < 2 {
		return matches
	}
	for i, seen := len(h.ws.Tasks)-1, 0; i >= 0 && seen < 100; i-- {
		t := h.ws.Tasks[i]
		match, eligible := matches[t.Assignee]
		if !eligible || t.Channel != channel || t.Thread == excludeThread || t.Status != "done" {
			continue
		}
		seen++
		_, score := strongestTopicMatch(terms, clip(t.Description, 300)+"\n"+t.Title, 3)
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
		if m.Channel == channel && m.Thread == "" && m.Author == "user" && m.ID != excludeThread && m.TaskID == "" {
			roots[m.ID] = clip(m.Content, 300)
		}
	}
	for i, seen := len(h.ws.Messages)-1, 0; i >= 0 && seen < 100; i-- {
		m := h.ws.Messages[i]
		match, eligible := matches[m.Author]
		if !eligible || m.Channel != channel || m.Kind != "message" || m.TaskID != "" || roots[m.Thread] == "" {
			continue
		}
		seen++
		request := roots[m.Thread]
		_, score := strongestTopicMatch(terms, request, 3)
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
	best := 0
	for _, ag := range h.ws.Agents {
		match := matches[ag.ID]
		score := match.descriptionScore + 2*match.historyScore
		if ag.ID == excludeAgent || score <= best {
			continue
		}
		best, owner = score, ag.ID
		if match.history != "" {
			reason = "匹配同频道历史：" + match.history
		} else {
			reason = "匹配 Agent 职责「" + match.description + "」"
		}
	}
	return owner, reason
}
