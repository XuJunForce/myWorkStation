package main

import (
	"context"
	"crypto/ecdh"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
)

type pushDevice struct {
	ID      string
	Sub     webpush.Subscription
	Created string
	// A non-empty name denotes an explicitly paired companion, never an
	// ordinary localhost registration. Previews require a separate opt-in.
	Name    string `json:",omitempty"`
	Preview bool   `json:",omitempty"`
}
type pushDelivery struct {
	ID, Device, Message string
	Attempts            int
	Next                int64
}
type workspacePush struct {
	Private, Public string
	Devices         []pushDevice
	Pending         []pushDelivery
}

func (p NotificationPreferences) valid() bool {
	if !slices.Contains([]string{"", "mentions", "all", "none"}, p.Level) {
		return false
	}
	if !p.Quiet {
		return true
	}
	if p.From == p.To || len(p.Timezone) > 80 || p.Timezone == "" {
		return false
	}
	_, e1 := time.Parse("15:04", p.From)
	_, e2 := time.Parse("15:04", p.To)
	_, e3 := time.LoadLocation(p.Timezone)
	return len(p.From) == 5 && len(p.To) == 5 && e1 == nil && e2 == nil && e3 == nil
}
func (p NotificationPreferences) muted(at time.Time) bool {
	if p.Paused {
		return true
	}
	if !p.Quiet {
		return false
	}
	loc, err := time.LoadLocation(p.Timezone)
	if err != nil {
		return true
	}
	current := at.In(loc).Format("15:04")
	if p.From < p.To {
		return current >= p.From && current < p.To
	}
	return current >= p.From || current < p.To
}
func (a *App) notificationSettings(w http.ResponseWriter, r *http.Request) {
	var p NotificationPreferences
	if !decode(w, r, &p) {
		return
	}
	if !p.valid() {
		fail(w, 400, "请检查通知范围、时区和起止时间")
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	h.ws.Preferences.Notifications = p
	if p.muted(time.Now()) {
		h.private.Push.Pending = nil
	}
	if h.persistRequestLocked(w) {
		reply(w, 200, h.snapshotLocked(r))
	}
}

type alertEntry struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Body    string `json:"body"`
	Href    string `json:"href"`
	Created string `json:"created"`
	Unread  bool   `json:"unread"`
	Silent  bool   `json:"silent"`
	Receipt string `json:"receipt,omitempty"`
}

func (h *AgentHub) alertLocked(c AgentChannel, m AgentMessage) alertEntry {
	p := h.ws.Preferences.Notifications
	href := "/agents/channel/" + url.PathEscape(c.ID)
	if c.IsDM {
		href = "/agents/dm/" + url.PathEscape(c.DMAgent)
	}
	q := url.Values{"msg": {m.ID}}
	if m.TaskID != "" && (m.Discussion || m.Kind == "approval") {
		q.Set("task", m.TaskID)
	} else if m.Thread != "" {
		q.Set("thread", m.Channel+":"+m.Thread)
	}
	title := h.authorLabel(m.Author)
	if m.Author == "system" {
		title = "工作区"
	}
	if !c.IsDM {
		title += " · #" + c.Name
	}
	body := clip(m.summary(), 128)
	if p.HidePreview {
		title = "myWorkStation"
		body = "你有一条新通知"
	}
	return alertEntry{ID: m.ID, Title: title, Body: body, Created: m.Created, Href: href + "?" + q.Encode(), Silent: !p.Sound}
}
func incomingAlert(m AgentMessage) bool {
	return m.Author != "user" && m.Recalled == "" && (m.Kind == "message" || m.Kind == "error" || m.Kind == "approval")
}

// A channel may have new alerts after an earlier pending delivery was read.
// Project the counter onto the same eligible rows as the notification center.
func (h *AgentHub) alertStillUnread(c AgentChannel, id string) bool {
	remaining := c.AlertUnread
	for m := range h.messagesNewestFirst() {
		if remaining <= 0 {
			return false
		}
		if m.Channel != c.ID || !incomingAlert(m) || !h.shouldAlertLocked(c, m) {
			continue
		}
		if m.ID == id {
			return true
		}
		remaining--
	}
	return false
}

func (a *App) notifications(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	rows := []alertEntry{}
	unread := map[string]int{}
	for _, c := range h.ws.Channels {
		unread[c.ID] = c.AlertUnread
	}
	for m := range h.messagesNewestFirst() {
		if !incomingAlert(m) {
			continue
		}
		i := h.channelIdx(m.Channel)
		if i < 0 {
			continue
		}
		c := h.ws.Channels[i]
		if c.DMHidden || !h.shouldAlertLocked(c, m) {
			continue
		}
		row := h.alertLocked(c, m)
		row.Unread = unread[c.ID] > 0
		if row.Unread {
			unread[c.ID]--
		}
		rows = append(rows, row)
		if len(rows) == 100 {
			break
		}
	}
	w.Header().Set("Cache-Control", "no-store")
	reply(w, 200, map[string]any{"items": rows, "muted": h.ws.Preferences.Notifications.muted(time.Now()), "devices": len(h.private.Push.Devices)})
}

// Browsers control the push service. This is not an arbitrary webhook: only
// known HTTPS push endpoints are accepted, and redirects are forbidden.
func validPushSubscription(s webpush.Subscription) bool {
	u, err := url.Parse(s.Endpoint)
	if err != nil || u.Scheme != "https" || u.Host != u.Hostname() || u.User != nil || u.Fragment != "" || len(s.Endpoint) > 3000 || len(u.Path) < 2 {
		return false
	}
	host := strings.ToLower(u.Hostname())
	if !slices.Contains([]string{"fcm.googleapis.com", "updates.push.services.mozilla.com", "push.services.mozilla.com", "web.push.apple.com"}, host) && !strings.HasSuffix(host, ".notify.windows.com") && !strings.HasSuffix(host, ".push.apple.com") {
		return false
	}
	auth, e := base64.RawURLEncoding.DecodeString(strings.TrimRight(s.Keys.Auth, "="))
	if e != nil || len(auth) != 16 {
		return false
	}
	key, e := base64.RawURLEncoding.DecodeString(strings.TrimRight(s.Keys.P256dh, "="))
	if e != nil {
		return false
	}
	_, e = ecdh.P256().NewPublicKey(key)
	return e == nil
}

func (p *workspacePush) ensureKeys() error {
	if p.Public != "" && p.Private != "" {
		return nil
	}
	priv, pub, err := webpush.GenerateVAPIDKeys()
	if err == nil {
		p.Private, p.Public = priv, pub
	}
	return err
}

func (p *workspacePush) removeDevice(id string) {
	p.Devices = slices.DeleteFunc(p.Devices, func(d pushDevice) bool { return d.ID == id })
	p.Pending = slices.DeleteFunc(p.Pending, func(d pushDelivery) bool { return d.Device == id })
}
func (p *workspacePush) registerDevice(device pushDevice, prior string) bool {
	for i := len(p.Devices) - 1; i >= 0; i-- {
		d := p.Devices[i]
		if d.Sub.Endpoint == device.Sub.Endpoint || (prior != "" && d.ID == prior && d.Name == "") {
			p.removeDevice(d.ID)
		}
	}
	if len(p.Devices) >= 32 {
		return false
	}
	p.Devices = append(p.Devices, device)
	return true
}

func (a *App) notificationPush(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Action, ID   string
		Subscription webpush.Subscription
	}
	if !decode(w, r, &in) {
		return
	}
	h := a.agents
	h.mu.Lock()
	p := &h.private.Push
	if in.Action == "test" {
		state := *p
		idx := slices.IndexFunc(p.Devices, func(d pushDevice) bool { return d.ID == in.ID })
		if idx < 0 {
			h.mu.Unlock()
			fail(w, 404, "此浏览器尚未订阅")
			return
		}
		device := p.Devices[idx]
		mute := h.ws.Preferences.Notifications.muted(time.Now()) || h.ws.Preferences.Notifications.Level == "none"
		sound := h.ws.Preferences.Notifications.Sound
		h.mu.Unlock()
		if mute {
			fail(w, 409, "通知已暂停、静音或处于安静时段")
			return
		}
		status := h.sendPush(r.Context(), state, device, alertEntry{ID: "test-" + id(), Title: "myWorkStation", Body: "测试通知已送达", Href: "/agents/activity", Silent: !sound})
		if status < 200 || status >= 300 {
			fail(w, 502, "推送服务未接受测试，请检查网络或重新启用")
			return
		}
		reply(w, 200, map[string]bool{"accepted": true})
		return
	}
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	out := map[string]string{}
	switch in.Action {
	case "key":
		if p.ensureKeys() != nil {
			fail(w, 500, "无法初始化推送")
			return
		}
		out["key"] = p.Public
	case "register":
		if p.Public == "" || !validPushSubscription(in.Subscription) {
			fail(w, 400, "此浏览器的推送订阅无效或不受支持")
			return
		}
		device := pushDevice{ID: id(), Sub: in.Subscription, Created: now()}
		if !p.registerDevice(device, in.ID) {
			fail(w, 409, "设备订阅过多，请先移除旧设备")
			return
		}
		out["id"] = device.ID
	case "remove":
		p.removeDevice(in.ID)
	case "check":
		for _, d := range p.Devices {
			if d.ID == in.ID {
				out["id"] = d.ID
			}
		}
		reply(w, 200, out)
		return
	default:
		fail(w, 400, "不支持的通知操作")
		return
	}
	if h.persistRequestLocked(w) {
		reply(w, 200, out)
	}
}

func (h *AgentHub) stagePushLocked(m AgentMessage) {
	p := &h.private.Push
	if len(p.Devices) == 0 || h.ws.Preferences.Notifications.muted(time.Now()) {
		return
	}
	for _, d := range p.Devices {
		p.Pending = append(p.Pending, pushDelivery{ID: id(), Device: d.ID, Message: m.ID})
	}
	if len(p.Pending) > 256 {
		p.Pending = p.Pending[len(p.Pending)-256:]
	}
}
func (h *AgentHub) sendPush(ctx context.Context, keys workspacePush, d pushDevice, alert alertEntry) int {
	if !validPushSubscription(d.Sub) {
		return 400
	}
	payload, err := pushPayload(d, alert)
	if err != nil {
		return 400
	}
	cfg, _ := h.pushConfig()
	transport := h.pushTransport(d.Sub.Endpoint, cfg)
	client := &http.Client{Timeout: 9 * time.Second, Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return errors.New("push redirect") }}
	subscriber := firstNonEmpty(os.Getenv("MWS_WEBPUSH_CONTACT"), firstNonEmpty(cfg.contact(), "noreply@localhost"))
	resp, err := webpush.SendNotificationWithContext(ctx, payload, &d.Sub, &webpush.Options{HTTPClient: client, Subscriber: subscriber, VAPIDPublicKey: keys.Public, VAPIDPrivateKey: keys.Private, TTL: 900})
	if err != nil {
		return 0
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 8192))
	return resp.StatusCode
}

// Pull only committed work. A delivery contains IDs, not a copy of the
// original text. Recall, mute or revocation while queued takes precedence.
func (h *AgentHub) dispatchPush(ctx context.Context) bool {
	h.mu.Lock()
	p := h.private.Push
	idx := slices.IndexFunc(p.Pending, func(v pushDelivery) bool { return v.Next <= time.Now().Unix() })
	if idx < 0 || h.savePending {
		h.mu.Unlock()
		return false
	}
	job := p.Pending[idx]
	var alert alertEntry
	var device pushDevice
	for _, d := range p.Devices {
		if d.ID == job.Device {
			device = d
			break
		}
	}
	if m := h.message(job.Message); device.ID != "" && m != nil && incomingAlert(*m) && !h.ws.Preferences.Notifications.muted(time.Now()) {
		ci := h.channelIdx(m.Channel)
		created, _ := time.Parse(time.RFC3339, m.Created)
		if ci >= 0 && time.Since(created) < 15*time.Minute {
			c := h.ws.Channels[ci]
			if !c.DMHidden && h.alertStillUnread(c, m.ID) {
				alert = h.alertLocked(c, *m)
			}
		}
	}
	h.mu.Unlock()
	status := 204
	if alert.ID != "" {
		status = h.sendPush(ctx, p, device, alert)
	}
	if ctx.Err() != nil {
		return false
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	queue := &h.private.Push
	idx = slices.IndexFunc(queue.Pending, func(v pushDelivery) bool { return v.ID == job.ID })
	if idx < 0 {
		return true
	}
	if status == 404 || status == 410 {
		queue.removeDevice(job.Device)
		return h.persistLocked() == nil
	}
	if (status == 0 || status >= 500 || status == 429) && job.Attempts < 3 {
		queue.Pending[idx].Next = time.Now().Unix() + int64(10<<job.Attempts)
		queue.Pending[idx].Attempts++
	} else {
		queue.Pending = slices.Delete(queue.Pending, idx, idx+1)
	}
	return h.persistLocked() == nil
}
func (h *AgentHub) runPush(ctx context.Context) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			h.expirePairing()
			for range 16 {
				if !h.dispatchPush(ctx) {
					break
				}
			}
		}
	}
}

// Do not put private deep links, channel IDs, or message metadata into
// companion notifications. HidePreview is already applied by alertLocked.
func pushPayload(d pushDevice, a alertEntry) ([]byte, error) {
	if d.Name == "" {
		return json.Marshal(a)
	}
	if !d.Preview && a.Receipt == "" {
		a.Title = "myWorkStation"
		a.Body = "你有一条新通知，请在电脑上查看。"
	}
	return json.Marshal(map[string]any{"title": a.Title, "body": a.Body, "id": id(), "silent": a.Silent, "receipt": a.Receipt})
}
