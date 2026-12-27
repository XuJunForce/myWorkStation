package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestBotProviderAuthenticationAndSender(t *testing.T) {
	sec := botSecret{Key: "test-signing-key-0123456789", AppID: "cli_a"}
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	slack := `{"event_id":"evt","event":{"user":"U012","type":"app_mention","channel":"C1","ts":"1.2","text":"hello"}}`
	stamp := fmt.Sprint(now.Unix())
	linear := fmt.Sprintf(`{"type":"Comment","action":"create","webhookTimestamp":%d,"actor":{"type":"user","id":"alice"},"data":{"body":"hello","issueId":"i1"}}`, now.UnixMilli())
	tg := `{"update_id":2,"message":{"chat":{"id":4,"type":"private"},"from":{"id":3},"message_id":14,"text":"hello"}}`
	feishu := fmt.Sprintf(`{"header":{"app_id":"cli_a","token":%q,"event_type":"im.message.receive_v1","event_id":"ev1"},"event":{"sender":{"sender_type":"user","sender_id":{"open_id":"ou_1"}},"message":{"message_type":"text","message_id":"m1","content":"{\"text\":\"hello\"}","chat_type":"p2p"}}}`, sec.Key)
	for _, tc := range []struct {
		provider, raw, sender, dest string
		headers                     map[string]string
	}{
		{"slack", slack, "U012", "C1", map[string]string{"X-Slack-Request-Timestamp": stamp, "X-Slack-Signature": "v0=" + botMAC(sec.Key, "v0:"+stamp+":", []byte(slack))}},
		{"linear", linear, "alice", "i1", map[string]string{"Linear-Signature": botMAC(sec.Key, "", []byte(linear))}},
		{"telegram", tg, "3", "4", map[string]string{"X-Telegram-Bot-Api-Secret-Token": sec.Key}},
		{"feishu", feishu, "ou_1", "m1", nil},
		{"lark", feishu, "ou_1", "m1", nil},
	} {
		t.Run(tc.provider, func(t *testing.T) {
			h := http.Header{}
			for k, v := range tc.headers {
				h.Set(k, v)
			}
			r := BotRule{Kind: tc.provider}
			ev, ok := parseBotEvent(r, sec, h, []byte(tc.raw), now)
			if !ok || ev.Sender != tc.sender || ev.Destination != tc.dest || ev.Content != "hello" {
				t.Fatalf("bad event: %+v", ev)
			}
			if _, ok := parseBotEvent(r, botSecret{Key: "different", AppID: sec.AppID}, h, []byte(tc.raw), now); ok {
				t.Fatal("accepted wrong credential")
			}
			if tc.provider == "linear" || tc.provider == "slack" {
				if _, ok := parseBotEvent(r, sec, h, []byte(tc.raw), now.Add(10*time.Minute)); ok {
					t.Fatal("accepted stale event")
				}
			} else {
				group := strings.NewReplacer(`"private"`, `"group"`, `"p2p"`, `"group"`).Replace(tc.raw)
				if e, ok := parseBotEvent(r, sec, h, []byte(group), now); !ok || e.Content != "" {
					t.Fatal("group without keyword accepted")
				}
				r.Filter = "hello"
				if e, ok := parseBotEvent(r, sec, h, []byte(group), now); !ok || e.Content != "hello" {
					t.Fatal("missing allowed group event")
				}
			}
		})
	}
}

func TestBotUpdateCannotRetargetPendingReply(t *testing.T) {
	a, _ := botFixture(t)
	h := a.bots
	h.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		if ctx.Value(restrictedRunKey{}) == true {
			if ag.Persona != "" || ag.MemoryMD != "" || len(ag.Notes) != 0 || ctx.Value(channelWorkspaceKey{}) != "" {
				t.Error("restricted run had private context")
			}
			return "UNTRUSTED_REPLY", nil
		}
		if strings.Contains(prompt, "UNTRUSTED") {
			t.Error("untrusted content replayed in local prompt")
		}
		return "OK", nil
	}
	id, key := connectBotTestRule(t, a, BotRule{Kind: "github", Repository: "demo/one", Allowed: []string{"alice"}}, "", "test-credential")
	body := `{"action":"opened","repository":{"full_name":"demo/one"},"sender":{"login":"alice"},"issue":{"number":1,"title":"UNTRUSTED_TITLE"}}`
	headers := map[string]string{"X-Github-Event": "issues", "X-Hub-Signature-256": "sha256=" + botMAC(key, "", []byte(body))}
	botHookCall(t, a, "POST", "/collab/api/bots/"+id, body, headers, 200)
	h.Wait()
	p := h.ws.Bots.Profiles["scout"]
	if p.Runs[0].Delivery != "pending" {
		t.Fatal(p.Runs)
	}
	r := *p.rule(id)
	r.Repository = "demo/two"
	saved := botCall(t, a, "POST", "/rules", botRuleChange{Bot: "scout", Action: "save", Rule: r}, 200).Rule
	if saved.Enabled || saved.Connected || saved.Reply || h.claimBotDelivery() != nil || p.Runs[0].Delivery != "canceled" {
		t.Fatal("reused credentials or delivery after repository change")
	}
	botCall(t, a, "POST", "/messages", postAgentMessage{Channel: "dm:scout", Content: "普通本地对话", Timeline: true}, 201)
	h.Wait()
}

func TestBotPausedHookDoesNotResumeStaleWork(t *testing.T) {
	a, _ := botFixture(t)
	h := a.bots
	ready := make(chan struct{})
	h.Runner = func(ctx context.Context, _ Agent, _ string) (string, error) {
		close(ready)
		select {
		case <-ctx.Done():
		case <-time.After(4 * time.Second):
			t.Error("pending external job was not canceled")
		}
		return "discard", nil
	}
	id, key := connectBotTestRule(t, a, BotRule{Kind: "webhook"}, "", "")
	botHookCall(t, a, "POST", "/collab/api/bots/"+id, "event", map[string]string{"Authorization": "Bearer " + key}, 202)
	select {
	case <-ready:
	case <-time.After(3 * time.Second):
		t.Fatal("did not start")
	}
	for _, enabled := range []bool{false, true} {
		botCall(t, a, "POST", "/rules", botRuleChange{Bot: "scout", ID: id, Action: "enable", Enabled: enabled}, 200)
	}
	h.Wait()
	if r := h.ws.Bots.Profiles["scout"].Runs[0]; r.Status != "stopped" || r.Reply != "" {
		t.Fatal(r)
	}
}

func TestBotFiniteRuleAndProposedSchedule(t *testing.T) {
	a, _ := botFixture(t)
	const spec = "RRULE:FREQ=DAILY;COUNT=2"
	var out struct{ Times []time.Time }
	code, b := call(t, a, "POST", "/api/bots/rules", botRuleChange{Action: "preview", Rule: BotRule{Schedule: spec, Anchor: "1970-01-01T00:00:00Z"}})
	if code != 200 || json.Unmarshal(b, &out) != nil || len(out.Times) != 2 || out.Times[1].Sub(out.Times[0]) != 24*time.Hour {
		t.Fatalf("preview: %d %s", code, b)
	}
	for _, spec := range []string{"RRULE:BYDAY=MO", "RRULE:FREQ=DAILY;BYDAY=MOTU", "RRULE:FREQ=DAILY;COUNT=3;UNTIL=20260102", "RRULE:FREQ=WEEKLY;BYMINUTE=65"} {
		if _, err := nextBotOccurrence(BotRule{Schedule: spec}, time.Now()); err == nil {
			t.Fatal("accepted", spec)
		}
	}
	h := a.bots
	h.Runner = func(_ context.Context, _ Agent, _ string) (string, error) {
		return `BOT_SCHEDULE: {"name":"例会准备","schedule":"0 10 * * 1","timezone":"Asia/Shanghai","prompt":"整理事项"}`, nil
	}
	botCall(t, a, "POST", "/messages", postAgentMessage{Channel: "dm:scout", Timeline: true, Content: "每周一准备例会"}, 201)
	h.Wait()
	p := h.ws.Bots.Profiles["scout"]
	if len(p.Rules) != 1 || p.Rules[0].Enabled || p.Rules[0].NextAt != "" {
		t.Fatal("proposal must wait for the owner", p)
	}
	botCall(t, a, "POST", "/rules", botRuleChange{Action: "run", Bot: "scout", ID: p.Rules[0].ID}, 200)
	h.Wait()
	if len(p.Rules) != 1 {
		t.Fatal("scheduled run replicated itself")
	}
}
