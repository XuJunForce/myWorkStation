package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

type botDelivery struct {
	id, aid, kind, token, app, repo, to, thread, text string
}

func (h *AgentHub) stageBotDeliveryLocked(run *BotRun) {
	sec := h.private.BotSecrets[run.Rule]
	if sec.Token == "" {
		return
	}
	for _, d := range sec.Receipts {
		if d.Run == run.ID && d.Destination != "" {
			run.Delivery = "pending"
			return
		}
	}
}

func (h *AgentHub) validBotEventLocked(j agentJob) bool {
	run := h.botRun(j.agent, j.trigger)
	if run == nil || run.Finished != "" || run.Channel != j.channel || !h.hasStandardBotRuntime(j.agent) {
		return false
	}
	b := h.ws.Bots.Profiles[j.agent]
	rule := b.rule(run.Rule)
	if run.Routine != "" {
		// Running once is allowed while a schedule is paused. Disabling or
		// removing a schedule explicitly cancels its outstanding jobs.
		return rule != nil && rule.Kind == "schedule" && rule.Routine == run.Routine && rule.Channel == "dm:"+j.agent && rule.Channel == j.channel
	}
	if rule == nil || !rule.Enabled || !rule.Connected || rule.Channel != j.channel {
		return false
	}
	for _, d := range h.private.BotSecrets[rule.ID].Receipts {
		if d.Run == run.ID && d.Repository == rule.Repository && (rule.Kind == "webhook" || slices.Contains(rule.Allowed, d.Sender)) {
			return true
		}
	}
	return false
}

func (h *AgentHub) claimBotDelivery() *botDelivery {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.savePending || h.ws.Bots.Disabled {
		return nil
	}
	for aid, b := range h.ws.Bots.Profiles {
		for i := range b.Runs {
			run := &b.Runs[i]
			if run.Delivery != "pending" {
				continue
			}
			sec := h.private.BotSecrets[run.Rule]
			rule := b.rule(run.Rule)
			msg := h.message(run.Reply)
			run.Delivery = "canceled"
			if rule != nil && rule.Enabled && rule.Connected && rule.Reply && h.hasStandardBotRuntime(aid) && rule.Channel == run.Channel && sec.Token != "" && h.canReceiveLocked(aid, run.Channel) && msg != nil && msg.Author == aid && msg.Recalled == "" && msg.ReplyTo == run.ID {
				for _, d := range sec.Receipts {
					if d.Run != run.ID || d.Repository != rule.Repository || !slices.Contains(rule.Allowed, d.Sender) || d.Destination == "" {
						continue
					}
					attempt := &botDelivery{id: run.ID, aid: aid, kind: rule.Kind, token: sec.Token, app: sec.AppID, repo: rule.Repository, to: d.Destination, thread: d.Thread, text: msg.Content}
					// Persist an attempt before sending: after a crash the remote
					// service may already have received the reply.
					run.Delivery = "sending"
					if h.persistLocked() != nil {
						run.Delivery = "pending"
						return nil
					}
					return attempt
				}
			}
			if h.persistLocked() != nil {
				return nil
			}
		}
	}
	return nil
}

func (h *AgentHub) runBotDeliveries(ctx context.Context) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if job := h.claimBotDelivery(); job != nil {
				ok := job.send(ctx, h.integrationTransport)
				h.mu.Lock()
				if run := h.botRun(job.aid, job.id); run != nil {
					run.Delivery = "failed"
					if ok {
						run.Delivery = "sent"
					}
					h.persistLocked()
				}
				h.mu.Unlock()
			}
		}
	}
}

func (d botDelivery) send(ctx context.Context, transport http.RoundTripper) bool {
	// Destinations come only from a verified delivery. Never follow a payload
	// URL, provider redirect, or include the URL/credentials in an error.
	post := func(endpoint, auth string, body any, result any) bool {
		target, err := url.Parse(endpoint)
		if err != nil {
			return false
		}
		data, err := json.Marshal(body)
		if err != nil {
			return false
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(data))
		if err != nil {
			return false
		}
		req.Header.Set("Content-Type", "application/json")
		if auth != "" {
			req.Header.Set("Authorization", auth)
		}
		resp, err := serviceClient(target, "", transport).Do(req)
		if err != nil {
			return false
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return false
		}
		return result == nil || json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(result) == nil
	}
	var ok struct{ OK bool }
	switch d.kind {
	case "slack":
		body := map[string]any{"channel": d.to, "thread_ts": d.thread, "text": clip(d.text, 3900), "mrkdwn": false, "unfurl_links": false, "unfurl_media": false}
		return post("https://slack.com/api/chat.postMessage", "Bearer "+d.token, body, &ok) && ok.OK
	case "github":
		num, err := strconv.Atoi(d.to)
		if err != nil || num <= 0 || !botRepoName.MatchString(d.repo) {
			return false
		}
		return post("https://api.github.com/repos/"+d.repo+"/issues/"+strconv.Itoa(num)+"/comments", "Bearer "+d.token, map[string]string{"body": "<!-- mws-bot -->\n" + clip(d.text, 60000)}, nil)
	case "linear":
		input := map[string]string{"issueId": d.to, "body": "[Bots] " + clip(d.text, 10000)}
		q := map[string]any{"query": "mutation CommentCreate($input: CommentCreateInput!) { commentCreate(input:$input) { success } }", "variables": map[string]any{"input": input}}
		var result struct {
			Data struct{ CommentCreate struct{ Success bool } }
		}
		return post("https://api.linear.app/graphql", d.token, q, &result) && result.Data.CommentCreate.Success
	case "telegram":
		num, err := strconv.Atoi(d.thread)
		if err != nil || !botTelegramToken.MatchString(d.token) {
			return false
		}
		body := map[string]any{"chat_id": d.to, "reply_parameters": map[string]int{"message_id": num}, "text": clip(d.text, 3900)}
		return post("https://api.telegram.org/bot"+d.token+"/sendMessage", "", body, &ok) && ok.OK
	case "lark", "feishu":
		if !botHookID.MatchString(d.to) {
			return false
		}
		base := "https://open.feishu.cn/open-apis/"
		if d.kind == "lark" {
			base = "https://open.larksuite.com/open-apis/"
		}
		var auth struct {
			Code  int
			Token string `json:"tenant_access_token"`
		}
		if !post(base+"auth/v3/tenant_access_token/internal", "", map[string]string{"app_id": d.app, "app_secret": d.token}, &auth) || auth.Code != 0 || strings.TrimSpace(auth.Token) == "" {
			return false
		}
		content, _ := json.Marshal(map[string]string{"text": clip(d.text, 4500)})
		var result struct{ Code *int }
		return post(base+"im/v1/messages/"+d.to+"/reply", "Bearer "+auth.Token, map[string]string{"msg_type": "text", "content": string(content), "uuid": d.id}, &result) && result.Code != nil && *result.Code == 0
	}
	return false
}
