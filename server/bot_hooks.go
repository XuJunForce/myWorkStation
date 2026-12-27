package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// The hook's random ID is a routing key, never its credential. A one-time
// delivery receipt also limits polling to the sender's own result.
type botSecret struct {
	Key      string       `json:"key"`
	Token    string       `json:"token,omitempty"`
	AppID    string       `json:"appId,omitempty"`
	Receipts []botReceipt `json:"receipts,omitempty"`
}

type botReceipt struct {
	Dedup       string `json:"dedup"`
	Run         string `json:"run"`
	Receipt     string `json:"receipt"`
	At          int64  `json:"at"`
	Sender      string `json:"sender,omitempty"`
	Repository  string `json:"repository,omitempty"`
	Destination string `json:"destination,omitempty"`
	Thread      string `json:"thread,omitempty"`
}

type botEvent struct {
	Key, Sender, Event, Content, Destination, Thread, Challenge string
}

var botRepoName = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$`)
var botHookID = regexp.MustCompile(`^[A-Za-z0-9_:-]{1,128}$`)
var botTelegramToken = regexp.MustCompile(`^[0-9]+:[a-zA-Z0-9_-]{10,}$`)

func validateBotHook(r *BotRule, in BotRule) error {
	if !slices.Contains([]string{"webhook", "github", "slack", "linear", "telegram", "feishu", "lark"}, r.Kind) {
		return errors.New("未知的触发方式")
	}
	r.Filter = strings.TrimSpace(in.Filter)
	r.Event = strings.TrimSpace(in.Event)
	if utf8.RuneCountInString(r.Filter) > 200 || len(r.Event) > 80 || len(in.Allowed) > 100 {
		return errors.New("事件筛选或成员列表过长")
	}
	if r.Kind == "github" {
		r.Repository = strings.TrimSpace(in.Repository)
		if !botRepoName.MatchString(r.Repository) || strings.Contains(r.Repository, "..") || slices.Contains(strings.Split(r.Repository, "/"), ".") {
			return errors.New("请指定 GitHub 仓库，格式为 owner/repo")
		}
	}
	for _, v := range in.Allowed {
		v = strings.TrimSpace(v)
		if !botHookID.MatchString(v) {
			return errors.New("请检查允许提问的用户 ID")
		}
		r.Allowed = addParticipant(r.Allowed, v)
	}
	if r.Kind != "webhook" && len(r.Allowed) == 0 {
		return errors.New("请指定可触发此 Bot 的用户 ID，默认拒绝所有外部用户")
	}
	return nil
}

func (h *AgentHub) hasStandardBotRuntime(aid string) bool {
	ai := h.agentIdx(aid)
	if ai < 0 {
		return false
	}
	return standardBotRuntime(h.ws.Agents[ai])
}

func standardBotRuntime(ag Agent) bool {
	return ag.Runtime == "codex" && ag.WorkerID == "" && ag.RuntimeCommand == "" && len(ag.Env) == 0
}

func (h *AgentHub) configureBotHookLocked(rule *BotRule, in botRuleChange, out map[string]any) error {
	if rule.Kind == "schedule" {
		return errors.New("定时任务不需要连接器")
	}
	rule.Enabled, rule.Connected, rule.Reply = false, false, false
	if in.Action == "disconnect" {
		delete(h.private.BotSecrets, rule.ID)
		return nil
	}
	key := strings.TrimSpace(in.Secret)
	if key == "" && (rule.Kind == "webhook" || rule.Kind == "github" || rule.Kind == "telegram") {
		key = id() + id()
		out["credential"] = key
	}
	if len(key) < 16 || len(key) > 256 || strings.ContainsAny(key+in.Token, "\n\r\x00") || len(in.Token) > 4096 {
		return errors.New("请提供有效的验证密钥（至少 16 位）")
	}
	if rule.Kind == "telegram" && (!regexp.MustCompile(`^[a-zA-Z0-9_-]+$`).MatchString(key) || in.Token != "" && !botTelegramToken.MatchString(in.Token)) {
		return errors.New("请检查 Telegram 密钥与 Token")
	}
	if rule.Kind == "webhook" && in.Token != "" {
		return errors.New("通用 Webhook 只支持按回执查询结果")
	}
	if (rule.Kind == "feishu" || rule.Kind == "lark") && !botHookID.MatchString(in.AppID) {
		return errors.New("请填写应用 App ID")
	}
	if h.private.BotSecrets == nil {
		h.private.BotSecrets = map[string]botSecret{}
	}
	h.private.BotSecrets[rule.ID] = botSecret{Key: key, Token: strings.TrimSpace(in.Token), AppID: in.AppID}
	rule.Connected, rule.Reply = true, strings.TrimSpace(in.Token) != ""
	return nil
}

func (h *AgentHub) hookRule(id string) (string, *BotRule) {
	for aid, b := range h.ws.Bots.Profiles {
		if r := b.rule(id); r != nil && r.Kind != "schedule" && r.Connected {
			return aid, r
		}
	}
	return "", nil
}

func botDigest(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}
func sameBotKey(a, b string) bool { return b != "" && hmac.Equal([]byte(a), []byte(b)) }
func botMAC(key, prefix string, data []byte) string {
	mac := hmac.New(sha256.New, []byte(key))
	_, _ = io.WriteString(mac, prefix)
	_, _ = mac.Write(data)
	return hex.EncodeToString(mac.Sum(nil))
}

func (a *App) receiveBotEvent(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 128<<10))
	if err != nil {
		fail(w, 413, "事件过大")
		return
	}
	h := a.bots
	h.mu.Lock()
	defer h.mu.Unlock()
	rid := r.PathValue("rule")
	aid, rule := h.hookRule(rid)
	sec := h.private.BotSecrets[rid]
	at := time.Now()
	if rule == nil || sec.Key == "" {
		fail(w, 404, "连接不可用")
		return
	}
	ev, valid := parseBotEvent(*rule, sec, r.Header, raw, at)
	if !valid {
		fail(w, 401, "验证失败")
		return
	}
	if ev.Challenge != "" {
		reply(w, 200, map[string]string{"challenge": ev.Challenge})
		return
	}
	if ev.Event == "ping" {
		reply(w, 200, map[string]bool{"ok": true})
		return
	}
	if !rule.Enabled || h.ws.Bots.Disabled || !h.hasStandardBotRuntime(aid) || !h.canRouteLocked(aid, rule.Channel) {
		fail(w, 409, "连接已暂停")
		return
	}
	if ev.Event == "" || ev.Content == "" || (rule.Event != "" && rule.Event != ev.Event) || rule.Filter != "" && !strings.Contains(strings.ToLower(ev.Content), strings.ToLower(rule.Filter)) {
		reply(w, 200, map[string]bool{"ignored": true})
		return
	}
	if rule.Kind != "webhook" && (ev.Sender == "" || !slices.Contains(rule.Allowed, ev.Sender)) {
		fail(w, 403, "未授权")
		return
	}
	if ev.Key == "" {
		ev.Key = botDigest(raw)
	}
	dedup := botDigest([]byte(ev.Key))
	count := 0
	for _, d := range sec.Receipts {
		if d.Dedup == dedup {
			reply(w, 200, map[string]any{"duplicate": true, "receipt": d.Receipt})
			return
		}
		if d.At >= at.Unix()-60 {
			count++
		}
	}
	if count >= 10 {
		w.Header().Set("Retry-After", "60")
		fail(w, 429, "请稍后再试")
		return
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	run, err := h.queueBotRuleLocked(aid, rule, rule.Kind, ev.Content, at)
	if err != nil {
		fail(w, 409, err.Error())
		return
	}
	item := botReceipt{Dedup: dedup, Run: run.ID, Receipt: id(), At: at.Unix(), Sender: ev.Sender, Repository: rule.Repository, Destination: ev.Destination, Thread: ev.Thread}
	sec.Receipts = append(sec.Receipts, item)
	if len(sec.Receipts) > 256 {
		sec.Receipts = sec.Receipts[len(sec.Receipts)-256:]
	}
	h.private.BotSecrets[rid] = sec
	if !h.persistRequestLocked(w) {
		return
	}
	status := 200
	if rule.Kind == "webhook" {
		status = 202
	}
	reply(w, status, map[string]any{"accepted": true, "receipt": item.Receipt})
}

func (a *App) botReceipt(w http.ResponseWriter, r *http.Request) {
	h := a.bots
	h.mu.Lock()
	defer h.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	rid := r.PathValue("rule")
	aid, rule := h.hookRule(rid)
	sec := h.private.BotSecrets[rid]
	if rule == nil || rule.Kind != "webhook" || sec.Key == "" || !sameBotKey(r.Header.Get("Authorization"), "Bearer "+sec.Key) {
		fail(w, 401, "验证失败")
		return
	}
	for _, d := range sec.Receipts {
		if !sameBotKey(r.PathValue("receipt"), d.Receipt) {
			continue
		}
		run := h.botRun(aid, d.Run)
		if run == nil || run.Rule != rid || h.savePending {
			break
		}
		out := map[string]string{"status": run.Status}
		if m := h.message(run.Reply); m != nil && run.Status == "completed" && m.Author == aid && m.Recalled == "" && m.ReplyTo == run.ID {
			out["reply"] = m.Content
		}
		reply(w, 200, out)
		return
	}
	fail(w, 404, "回执不可用")
}

func parseBotEvent(rule BotRule, sec botSecret, h http.Header, raw []byte, at time.Time) (botEvent, bool) {
	var ev botEvent
	switch rule.Kind {
	case "webhook":
		if !sameBotKey(h.Get("Authorization"), "Bearer "+sec.Key) || !utf8.Valid(raw) {
			return ev, false
		}
		ev.Key, ev.Event, ev.Content = h.Get("Idempotency-Key"), "webhook", strings.TrimSpace(string(raw))
	case "github":
		if !sameBotKey(h.Get("X-Hub-Signature-256"), "sha256="+botMAC(sec.Key, "", raw)) {
			return ev, false
		}
		var payload struct {
			Action, Ref, After string
			Number             int
			Repository         struct {
				Name string `json:"full_name"`
			}
			Sender struct{ Login, Type string }
			Issue  struct {
				Number      int
				Title, Body string
			}
			PR struct {
				Number      int
				Title, Body string
			} `json:"pull_request"`
			Comment  struct{ Body string }
			Check    struct{ Name, Conclusion string } `json:"check_run"`
			Workflow struct{ Name, Conclusion string } `json:"workflow_run"`
		}
		if json.Unmarshal(raw, &payload) != nil || !strings.EqualFold(payload.Repository.Name, rule.Repository) {
			return ev, false
		}
		event := h.Get("X-GitHub-Event")
		if event == "ping" {
			return botEvent{Event: "ping"}, true
		}
		if strings.HasPrefix(payload.Comment.Body, "<!-- mws-bot -->") || payload.Sender.Type == "Bot" || !slices.Contains([]string{"issues", "issue_comment", "pull_request", "pull_request_review", "push", "check_run", "workflow_run", "deployment_status"}, event) {
			return ev, true
		}
		ev.Event = event
		if payload.Action != "" {
			ev.Event += "." + payload.Action
		}
		ev.Sender = payload.Sender.Login
		num := max(payload.Number, payload.Issue.Number, payload.PR.Number)
		if num > 0 {
			ev.Destination = strconv.Itoa(num)
		}
		ev.Content = fmt.Sprintf("%s %s #%d %s %s\n%s\n%s\n%s %s %s %s", rule.Repository, ev.Event, num, payload.Ref, payload.After, firstNonEmpty(payload.Issue.Title, payload.PR.Title), firstNonEmpty(payload.Comment.Body, firstNonEmpty(payload.Issue.Body, payload.PR.Body)), payload.Check.Name, payload.Check.Conclusion, payload.Workflow.Name, payload.Workflow.Conclusion)
	case "slack":
		stamp := h.Get("X-Slack-Request-Timestamp")
		ts, err := strconv.ParseInt(stamp, 10, 64)
		if err != nil || ts < at.Unix()-300 || ts > at.Unix()+300 || !sameBotKey(h.Get("X-Slack-Signature"), "v0="+botMAC(sec.Key, "v0:"+stamp+":", raw)) {
			return ev, false
		}
		var p struct {
			Type, Challenge string
			ID              string `json:"event_id"`
			Event           struct {
				Type, Text, User, Channel, Ts, Subtype string
				Thread                                 string `json:"thread_ts"`
				ChannelType                            string `json:"channel_type"`
				Bot                                    string `json:"bot_id"`
			}
		}
		if json.Unmarshal(raw, &p) != nil {
			return ev, false
		}
		if p.Type == "url_verification" {
			return botEvent{Challenge: p.Challenge}, true
		}
		m := p.Event
		if m.Bot != "" || m.Subtype != "" || !(m.Type == "app_mention" || (m.Type == "message" && m.ChannelType == "im")) {
			return ev, true
		}
		ev.Key, ev.Event, ev.Sender, ev.Content = p.ID, m.Type, m.User, m.Text
		ev.Destination, ev.Thread = m.Channel, firstNonEmpty(m.Thread, m.Ts)
	case "linear":
		if !sameBotKey(h.Get("Linear-Signature"), botMAC(sec.Key, "", raw)) {
			return ev, false
		}
		var p struct {
			Type, Action string
			Timestamp    int64 `json:"webhookTimestamp"`
			Actor        struct{ ID, Type string }
			Data         struct{ ID, IssueID, Title, Identifier, Description, Body string }
		}
		if json.Unmarshal(raw, &p) != nil || p.Timestamp < at.UnixMilli()-60000 || p.Timestamp > at.UnixMilli()+60000 {
			return ev, false
		}
		if strings.HasPrefix(p.Data.Body, "[Bots] ") || p.Type != "Issue" && p.Type != "Comment" || !strings.EqualFold(p.Actor.Type, "user") {
			return ev, true
		}
		ev.Event, ev.Sender = p.Type+"."+p.Action, p.Actor.ID
		ev.Content = strings.TrimSpace(strings.Join([]string{p.Data.Identifier, p.Data.Title, p.Data.Description, p.Data.Body}, "\n"))
		if p.Type == "Issue" {
			ev.Destination = p.Data.ID
		} else {
			ev.Destination = p.Data.IssueID
		}
	case "telegram":
		if !sameBotKey(h.Get("X-Telegram-Bot-Api-Secret-Token"), sec.Key) {
			return ev, false
		}
		var p struct {
			ID      int64 `json:"update_id"`
			Message struct {
				ID   int64 `json:"message_id"`
				Text string
				From struct {
					ID  int64
					Bot bool `json:"is_bot"`
				}
				Chat struct {
					ID   int64
					Type string
				}
			}
		}
		if json.Unmarshal(raw, &p) != nil {
			return ev, false
		}
		m := p.Message
		if m.From.Bot || m.From.ID == 0 || m.Text == "" || m.Chat.Type != "private" && (rule.Filter == "" || !strings.Contains(m.Text, rule.Filter)) {
			return ev, true
		}
		ev.Key, ev.Event, ev.Sender, ev.Content = fmt.Sprint(p.ID), "message", fmt.Sprint(m.From.ID), m.Text
		ev.Destination, ev.Thread = fmt.Sprint(m.Chat.ID), fmt.Sprint(m.ID)
	case "feishu", "lark":
		var p struct {
			Token, Type, Challenge string
			Header                 struct {
				Token string
				App   string `json:"app_id"`
				ID    string `json:"event_id"`
				Type  string `json:"event_type"`
			}
			Event struct {
				Sender struct {
					Type string `json:"sender_type"`
					ID   struct {
						Open string `json:"open_id"`
					} `json:"sender_id"`
				}
				Message struct {
					ID      string `json:"message_id"`
					Content string
					Type    string `json:"message_type"`
					Chat    string `json:"chat_type"`
				}
			}
		}
		if json.Unmarshal(raw, &p) != nil {
			return ev, false
		}
		if p.Type == "url_verification" && sameBotKey(p.Token, sec.Key) {
			return botEvent{Challenge: p.Challenge}, true
		}
		if p.Header.App != sec.AppID || !sameBotKey(p.Header.Token, sec.Key) {
			return ev, false
		}
		m := p.Event.Message
		if p.Header.Type != "im.message.receive_v1" || p.Event.Sender.Type != "user" || m.Type != "text" || m.Chat != "p2p" && rule.Filter == "" {
			return ev, true
		}
		var data struct{ Text string }
		if json.Unmarshal([]byte(m.Content), &data) != nil {
			return ev, true
		}
		ev.Key, ev.Event, ev.Sender, ev.Content = p.Header.ID, p.Header.Type, p.Event.Sender.ID.Open, data.Text
		ev.Destination = m.ID
	default:
		return ev, false
	}
	return ev, true
}
