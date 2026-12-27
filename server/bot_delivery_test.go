package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

// Exercise the complete outbound HTTP request construction with a local
// transport. No provider credentials or external network calls are needed.
func TestBotProviderReplyPayloadsAndFailures(t *testing.T) {
	for _, tc := range []struct {
		kind, host, path, to, thread, token, auth, success, declined string
	}{
		{"slack", "slack.com", "/api/chat.postMessage", "C1", "7.1", "test-slack", "Bearer test-slack", `{"ok":true}`, `{"ok":false}`},
		{"linear", "api.linear.app", "/graphql", "issue-id", "", "test-linear", "test-linear", `{"data":{"commentCreate":{"success":true}}}`, `{"errors":[{"message":"no access"}]}`},
		{"telegram", "api.telegram.org", "/bot12:test-telegram/sendMessage", "42", "14", "12:test-telegram", "", `{"ok":true}`, `{"ok":false}`},
		{"feishu", "open.feishu.cn", "/open-apis/im/v1/messages/om_1/reply", "om_1", "", "test-feishu", "Bearer tenant", `{"code":0}`, `{"code":403}`},
		{"lark", "open.larksuite.com", "/open-apis/im/v1/messages/om_1/reply", "om_1", "", "test-lark", "Bearer tenant", `{"code":0}`, `{}`},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			d := botDelivery{id: id(), kind: tc.kind, app: "cli_1", to: tc.to, thread: tc.thread, token: tc.token, text: "已完成\n核对"}
			for _, r := range []struct {
				code     int
				response string
				want     bool
			}{
				{200, tc.success, true}, {200, tc.declined, false}, {302, tc.success, false},
			} {
				attempts := 0
				roundTrip := func(req *http.Request) (*http.Response, error) {
					attempts++
					if req.Method != "POST" || req.URL.Scheme != "https" || req.URL.Host != tc.host || req.URL.RawQuery != "" || attempts > 2 {
						t.Fatal("unexpected request or redirect")
					}
					raw, err := io.ReadAll(req.Body)
					if err != nil || !json.Valid(raw) {
						t.Fatal("invalid request body")
					}
					body := string(raw)
					response := func(status int, payload string) *http.Response {
						return &http.Response{StatusCode: status, Header: http.Header{"Location": []string{"https://example.invalid/redirect"}}, Body: io.NopCloser(strings.NewReader(payload))}
					}
					if (tc.kind == "feishu" || tc.kind == "lark") && attempts == 1 {
						if req.URL.Path != "/open-apis/auth/v3/tenant_access_token/internal" || !strings.Contains(body, tc.token) || !strings.Contains(body, d.app) || req.Header.Get("Authorization") != "" {
							t.Error("invalid tenant token request")
						}
						return response(200, `{"code":0,"tenant_access_token":"tenant"}`), nil
					}
					if req.URL.Path != tc.path || req.Header.Get("Authorization") != tc.auth || strings.Contains(body, tc.token) || !strings.Contains(body, "已完成") {
						t.Error("unexpected destination, credential or body")
					}
					for _, part := range map[string][]string{
						"slack":    {`"channel":"C1"`, `"thread_ts":"7.1"`, `"mrkdwn":false`},
						"linear":   {`"issueId":"issue-id"`, `[Bots] `},
						"telegram": {`"chat_id":"42"`, `"message_id":14`},
						"feishu":   {`"msg_type":"text"`, d.id},
						"lark":     {`"msg_type":"text"`, d.id},
					}[tc.kind] {
						if !strings.Contains(body, part) {
							t.Errorf("missing %s in request", part)
						}
					}
					return response(r.code, r.response), nil
				}
				if ok := d.send(context.Background(), botTransport(roundTrip)); ok != r.want || attempts == 0 {
					t.Errorf("http=%d accepted=%v, want %v", r.code, ok, r.want)
				}
			}
		})
	}
}
