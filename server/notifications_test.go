package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
)

func TestAgentNotificationDelivery(t *testing.T) {
	a, root := agentApp(t)
	h := a.agents
	const endpoint = "/api/agents/notifications"
	const api = endpoint + "/push"
	var received atomic.Int32
	var code atomic.Int32
	code.Store(201)
	// Test real Web Push serialization with ephemeral receiver data and a local
	// TLS server; no provider, user account, or browser subscription is needed.
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		received.Add(1)
		body, _ := io.ReadAll(r.Body)
		if r.Header.Get("Authorization") == "" || r.Header.Get("Content-Encoding") != "aes128gcm" || len(body) == 0 || strings.Contains(string(body), "本文不应明文传递") {
			t.Error("push envelope missing")
		}
		w.WriteHeader(int(code.Load()))
	}))
	defer srv.Close()
	h.integrationTransport = loopbackClient(srv)
	agentCall(t, a, "POST", api, map[string]string{"action": "key"}, 200)
	_, pub, e := webpush.GenerateVAPIDKeys()
	if e != nil {
		t.Fatal(e)
	}
	sub := webpush.Subscription{Endpoint: "https://fcm.googleapis.com/unit-test-" + id(), Keys: webpush.Keys{Auth: base64.RawURLEncoding.EncodeToString([]byte(id()[:16])), P256dh: pub}}
	if !validPushSubscription(sub) {
		t.Fatal("expected valid subscription")
	}
	for _, bad := range []string{"http://fcm.googleapis.com/example", "https://127.0.0.1/a", "https://fcm.googleapis.com.localhost/test", "https://example.org/test", "https://a@fcm.googleapis.com/test"} {
		s := sub
		s.Endpoint = bad
		agentCall(t, a, "POST", api, map[string]any{"action": "register", "subscription": s}, 400)
	}
	agentCall(t, a, "POST", api, map[string]any{"action": "register", "subscription": sub}, 200)
	if len(h.private.Push.Devices) != 1 {
		t.Fatal("not registered")
	}
	dev := h.private.Push.Devices[0]
	for _, url := range []string{"/api/agents", "/api/agents/sync?directory=1", endpoint} {
		c, b := call(t, a, "GET", url, nil)
		if c != 200 || strings.Contains(string(b), sub.Endpoint) || strings.Contains(string(b), dev.ID) || strings.Contains(string(b), h.private.Push.Private) {
			t.Fatalf("leak %s", url)
		}
	}
	local, e := openStore(root)
	if e != nil || len(local.agents.private.Push.Devices) != 1 {
		t.Fatal("missing stored registration", e)
	}
	agentCall(t, a, "POST", api, map[string]string{"action": "test", "id": dev.ID}, 200)
	cfg := NotificationPreferences{Paused: true, Level: "mentions", HidePreview: true}
	agentCall(t, a, "PUT", endpoint, cfg, 200)
	agentCall(t, a, "POST", api, map[string]string{"action": "test", "id": dev.ID}, 409)
	ci := h.channelIdx("general")
	h.ws.Channels[ci].Notification = ""
	deliver := func(text string) AgentMessage {
		return h.addMessageLocked(AgentMessage{Channel: "general", Author: "admin", Content: text})
	}
	deliver("@user 暂停期间")
	cfg.Paused = false
	agentCall(t, a, "PUT", endpoint, cfg, 200)
	deliver("someone@user.example")
	if len(h.private.Push.Pending) != 0 {
		t.Fatal("queued a muted or unmentioned message")
	}
	old := deliver("@user 本文不应明文传递")
	if len(h.private.Push.Pending) != 1 {
		t.Fatal("mention was missed")
	}
	_, b := call(t, a, "GET", endpoint, nil)
	if strings.Contains(string(b), "本文不应明文传递") || !strings.Contains(string(b), "新通知") {
		t.Fatal("preview not hidden")
	}
	if !h.dispatchPush(context.Background()) || received.Load() != 2 {
		t.Fatal("missing push")
	}
	h.ws.Channels[ci].Notification = "none"
	deliver("@user 频道已静音")
	if len(h.private.Push.Pending) != 0 {
		t.Fatal("muted channel")
	}
	h.ws.Channels[ci].Notification = "all"
	latest := deliver("新内容")
	read := func(last string) {
		agentCall(t, a, "POST", "/api/agents/activity", map[string]any{"action": "read_all", "through": map[string]string{"general": last}}, 200)
	}
	read(old.ID)
	if h.ws.Channels[ci].AlertUnread == 0 {
		t.Fatal("acknowledged a newer message")
	}
	read(latest.ID)
	_, b = call(t, a, "GET", endpoint, nil)
	var response struct{ Items []alertEntry }
	_ = json.Unmarshal(b, &response)
	if len(response.Items) < 2 || response.Items[0].Unread || h.ws.Channels[ci].Unread != 0 {
		t.Fatal("mark all should preserve entries")
	}
	if !h.dispatchPush(context.Background()) || received.Load() != 2 {
		t.Fatal("already read push")
	}
	art := h.createReview("general", "", revision{Title: "提纲", Author: "user", Kind: "markdown", Content: "一"})
	h.updateRevision(art, revision{Title: "提纲", Author: "admin", Kind: "markdown", Content: "二"})
	through := art.NoticedAt
	h.updateRevision(art, revision{Title: "提纲", Author: "admin", Kind: "markdown", Content: "三"})
	if len(h.private.Push.Pending) != 0 {
		t.Fatal("review activity must not trigger system notifications")
	}
	agentCall(t, a, "POST", "/api/agents/activity", map[string]any{"action": "read_all", "through": map[string]string{"artifact:" + art.ID: through}}, 200)
	if !h.review(art.ID).Unseen {
		t.Fatal("read a newer version")
	}
	_, b = call(t, a, "GET", endpoint, nil)
	if strings.Contains(string(b), "?artifact="+art.ID) {
		t.Fatal("review included in push inbox")
	}
	if !slices.ContainsFunc(h.activityRowsLocked(h.historyLocked(), "artifacts"), func(r agentActivityRow) bool { return r.ArtifactID == art.ID && r.Unread }) {
		t.Fatal("no review activity")
	}
	previous := deliver("已读旧消息")
	read(previous.ID)
	deliver("未读新消息")
	if !h.dispatchPush(context.Background()) || received.Load() != 2 {
		t.Fatal("new unread alert made an old message eligible again")
	}
	code.Store(410)
	if !h.dispatchPush(context.Background()) || received.Load() != 3 || len(h.private.Push.Devices) != 0 {
		t.Fatal("expired subscription retained")
	}
}

func TestNotificationQuietWindows(t *testing.T) {
	p := NotificationPreferences{Quiet: true, From: "22:30", To: "08:15", Timezone: "Asia/Shanghai"}
	if !p.valid() {
		t.Fatal("valid window")
	}
	for k, want := range map[string]bool{"21:30": false, "22:29": false, "22:30": true, "00:01": true, "08:14": true, "08:15": false} {
		at, _ := time.Parse(time.RFC3339, "2026-12-26T"+k+":00+08:00")
		if p.muted(at) != want {
			t.Fatal(k)
		}
	}
	p.To = p.From
	if p.valid() {
		t.Fatal("empty time window accepted")
	}
	p.To = "11:00"
	p.Timezone = "../zone"
	if p.valid() {
		t.Fatal("bad timezone")
	}
}
