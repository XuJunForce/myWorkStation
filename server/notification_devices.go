package main

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/x509"
	"encoding/base32"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	webpush "github.com/SherClockHolmes/webpush-go"
	qrcode "github.com/skip2/go-qrcode"

	"myworkstation/internal/pushbridge"
)

// Provisioned locally. No HTTP route accepts an origin or an owner token.
// This file is never exported or returned with the notification settings.
type deviceConfig struct {
	Origin   string `json:"origin"`
	Token    string `json:"token"`
	FCMProxy string `json:"fcmProxy,omitempty"`
}

func (c deviceConfig) contact() string {
	if c.Origin == "" {
		return ""
	}
	return c.Origin + pushbridge.Path
}

var errDeviceConfig = errors.New("请检查工作站的公网推送配置与文件权限")

func (h *AgentHub) pushConfig() (deviceConfig, error) {
	path := filepath.Join(h.root, "web-push.json")
	info, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return deviceConfig{}, nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 || info.Size() > 4096 {
		return deviceConfig{}, errDeviceConfig
	}
	var c deviceConfig
	b, err := os.ReadFile(path)
	if err != nil || json.Unmarshal(b, &c) != nil {
		return deviceConfig{}, errDeviceConfig
	}
	u, ok := integrationURL(c.Origin)
	secret, e := base64.RawURLEncoding.DecodeString(c.Token)
	if !ok || u.Hostname() != u.Host || "https://"+u.Host != c.Origin || e != nil || len(secret) != 32 {
		return deviceConfig{}, errDeviceConfig
	}
	if c.FCMProxy != "" {
		p, e := url.Parse(c.FCMProxy)
		if e != nil || p.Scheme != "http" || !net.ParseIP(p.Hostname()).IsLoopback() || p.Port() == "" || p.User != nil || p.Scheme+"://"+p.Host != c.FCMProxy {
			return deviceConfig{}, errDeviceConfig
		}
	}
	return c, nil
}

// Only FCM may use an explicitly configured loopback CONNECT proxy. VAPID
// and message encryption stay local. The owner API always dials directly.
func (h *AgentHub) pushTransport(endpoint string, c deviceConfig) http.RoundTripper {
	if h.integrationTransport != nil {
		return h.integrationTransport
	}
	if c.FCMProxy != "" && strings.HasPrefix(endpoint, "https://fcm.googleapis.com/") {
		u, _ := url.Parse(c.FCMProxy)
		return &http.Transport{Proxy: http.ProxyURL(u), DisableKeepAlives: true, TLSHandshakeTimeout: 6 * time.Second, MaxResponseHeaderBytes: 64 << 10}
	}
	return publicServiceTransport()
}

var errPairExpired = errors.New("配对已失效，请重新添加设备")
var errRelay = errors.New("无法连接公网推送服务，请检查网络或稍后重试")

func (h *AgentHub) bridge(ctx context.Context, c deviceConfig, action string, in pushbridge.Request) (pushbridge.Reply, error) {
	var out pushbridge.Reply
	if c.Origin == "" {
		return out, errDeviceConfig
	}
	u, _ := url.Parse(c.Origin)
	b, _ := json.Marshal(in)
	req, err := http.NewRequestWithContext(ctx, "POST", c.contact()+"api/"+action, bytes.NewReader(b))
	if err != nil {
		return out, errRelay
	}
	req.Header.Set("Content-Type", "application/json")
	client := serviceClient(u, c.Token, h.integrationTransport)
	client.Timeout = 7 * time.Second
	resp, err := client.Do(req)
	if err != nil {
		return out, errRelay
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case 200:
		if json.NewDecoder(io.LimitReader(resp.Body, 8192)).Decode(&out) == nil && out.State != "" {
			return out, nil
		}
	case 410:
		return out, errPairExpired
	case 403:
		return out, errDeviceConfig
	case 429:
		return out, errors.New("配对请求过于频繁，请稍后重试")
	}
	return out, errRelay
}

// The Go standard library unwraps the per-request key encrypted by the
// browser via Web Crypto. The private RSA key lives for one attempt only.
type devicePairing struct {
	id, code string
	until    time.Time
	key      *rsa.PrivateKey
	pending  *companionEnrollment
	failures int
}
type companionEnrollment struct {
	PIN          string               `json:"pin"`
	Name         string               `json:"name"`
	Subscription webpush.Subscription `json:"subscription"`
}

var devicePIN = regexp.MustCompile("^[0-9]{6}$")

func (p *devicePairing) open(box *pushbridge.Envelope) *companionEnrollment {
	if box == nil || len(box.Key) != 256 || len(box.IV) != 12 || len(box.Data) > 5120 {
		return nil
	}
	key, err := rsa.DecryptOAEP(sha256.New(), nil, p.key, box.Key, nil)
	if err != nil || len(key) != 32 {
		return nil
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil
	}
	data, err := gcm.Open(nil, box.IV, box.Data, []byte(p.code))
	if err != nil {
		return nil
	}
	var e companionEnrollment
	if !utf8.Valid(data) || json.Unmarshal(data, &e) != nil || !devicePIN.MatchString(e.PIN) || !validPushSubscription(e.Subscription) {
		return nil
	}
	e.Name = strings.TrimSpace(e.Name)
	if e.Name == "" || utf8.RuneCountInString(e.Name) > 24 || strings.IndexFunc(e.Name, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) }) != -1 {
		return nil
	}
	return &e
}
func (h *AgentHub) expirePairing() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if p := h.pushPair; p != nil && !time.Now().Before(p.until) {
		h.pushPair = nil
	}
}

func (h *AgentHub) deviceKey(w http.ResponseWriter) string {
	h.mu.Lock()
	defer h.mu.Unlock()
	p := &h.private.Push
	if p.Public != "" && p.Private != "" {
		return p.Public
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return ""
	}
	defer finish()
	if p.ensureKeys() != nil {
		fail(w, 500, "无法初始化推送")
		return ""
	}
	if !h.persistRequestLocked(w) {
		return ""
	}
	return p.Public
}

func (h *AgentHub) beginPairing(w http.ResponseWriter, r *http.Request, c deviceConfig) {
	public := h.deviceKey(w)
	if public == "" {
		return
	}
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		fail(w, 500, "无法创建临时配对密钥")
		return
	}
	spki, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		fail(w, 500, "无法导出配对公钥")
		return
	}
	var entropy [8]byte
	_, _ = rand.Read(entropy[:])
	code := base32.StdEncoding.EncodeToString(entropy[:])[:12]
	link := c.contact() + "#" + code
	img, err := qrcode.Encode(link, qrcode.Medium, 240)
	if err != nil {
		fail(w, 500, "无法生成二维码")
		return
	}
	p := &devicePairing{id: id(), code: code, until: time.Now().Add(pushbridge.PairTTL), key: key}
	res, err := h.bridge(r.Context(), c, "begin", pushbridge.Request{Code: code, VAPID: public, SPKI: spki})
	if err != nil {
		fail(w, 502, err.Error())
		return
	}
	if res.State != "waiting" {
		fail(w, 502, errRelay.Error())
		return
	}
	h.mu.Lock()
	previous := h.pushPair
	h.pushPair = p
	h.mu.Unlock()
	if previous != nil {
		_, _ = h.bridge(r.Context(), c, "cancel", pushbridge.Request{Code: previous.code})
	}
	reply(w, 200, map[string]any{"id": p.id, "code": code, "until": p.until.UTC().Format(time.RFC3339), "link": link, "qr": "data:image/png;base64," + base64.StdEncoding.EncodeToString(img)})
}

type deviceAction struct {
	Action  string `json:"action"`
	ID      string `json:"id"`
	PIN     string `json:"pin"`
	Preview bool   `json:"preview"`
}

func (a *App) notificationDevices(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	w.Header().Set("Cache-Control", "no-store")
	var in deviceAction
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	if !decode(w, r, &in) {
		return
	}
	c, err := h.pushConfig()
	if in.Action == "list" {
		h.mu.Lock()
		defer h.mu.Unlock()
		rows := []map[string]any{}
		for _, d := range h.private.Push.Devices {
			if d.Name != "" {
				rows = append(rows, map[string]any{"id": d.ID, "name": d.Name, "created": d.Created, "preview": d.Preview})
			}
		}
		warning := ""
		if err != nil {
			warning = err.Error()
		}
		reply(w, 200, map[string]any{"url": c.contact(), "devices": rows, "warning": warning})
		return
	}
	if in.Action == "remove" || in.Action == "preview" {
		h.mu.Lock()
		defer h.mu.Unlock()
		p := &h.private.Push
		i := slices.IndexFunc(p.Devices, func(d pushDevice) bool { return d.ID == in.ID && d.Name != "" })
		if i < 0 {
			fail(w, 404, "设备已移除")
			return
		}
		finish := h.beginMutationLocked(w)
		if finish == nil {
			return
		}
		defer finish()
		if in.Action == "remove" {
			p.removeDevice(in.ID)
		} else {
			p.Devices[i].Preview = in.Preview
		}
		if h.persistRequestLocked(w) {
			reply(w, 200, map[string]bool{"ok": true})
		}
		return
	}
	if err != nil || c.Origin == "" {
		fail(w, 503, errDeviceConfig.Error())
		return
	}
	switch in.Action {
	case "begin":
		h.beginPairing(w, r, c)
	case "poll", "verify", "cancel":
		h.continuePairing(w, r, c, in)
	case "test":
		h.testCompanion(w, r, c, in.ID)
	case "receipt":
		if !validID.MatchString(in.ID) {
			fail(w, 400, "回执编号无效")
			return
		}
		res, e := h.bridge(r.Context(), c, "receipt", pushbridge.Request{Code: in.ID})
		if e == errPairExpired {
			reply(w, 200, map[string]string{"state": "expired"})
			return
		}
		if e != nil {
			fail(w, 502, e.Error())
			return
		}
		reply(w, 200, map[string]string{"state": res.State})
	default:
		fail(w, 400, "不支持的设备操作")
	}
}

func (h *AgentHub) continuePairing(w http.ResponseWriter, r *http.Request, c deviceConfig, in deviceAction) {
	h.mu.Lock()
	p := h.pushPair
	if p == nil || p.id != in.ID || !time.Now().Before(p.until) {
		h.mu.Unlock()
		fail(w, 410, errPairExpired.Error())
		return
	}
	if in.Action == "cancel" {
		h.pushPair = nil
		h.mu.Unlock()
		_, _ = h.bridge(r.Context(), c, "cancel", pushbridge.Request{Code: p.code})
		reply(w, 200, map[string]bool{"ok": true})
		return
	}
	if in.Action == "verify" {
		accepted := h.verifyPairingLocked(w, p, in.PIN)
		closed := h.pushPair == nil
		h.mu.Unlock()
		if closed {
			action := "cancel"
			if accepted {
				action = "accept"
			}
			// Finish the handshake even if the owner closes settings just after
			// confirming. Never acknowledge a registration before disk commit.
			ctx, cancel := context.WithTimeout(context.Background(), 7*time.Second)
			defer cancel()
			_, e := h.bridge(ctx, c, action, pushbridge.Request{Code: p.code})
			if accepted {
				reply(w, 200, map[string]bool{"ok": true, "confirmed": e == nil})
			}
		}
		return
	}
	if p.pending != nil {
		reply(w, 200, map[string]string{"state": "confirm", "name": p.pending.Name})
		h.mu.Unlock()
		return
	}
	h.mu.Unlock()
	res, err := h.bridge(r.Context(), c, "poll", pushbridge.Request{Code: p.code})
	if err == errPairExpired {
		fail(w, 410, err.Error())
		return
	}
	if err != nil {
		fail(w, 502, err.Error())
		return
	}
	if res.State == "waiting" {
		reply(w, 200, map[string]string{"state": "waiting"})
		return
	}
	e := p.open(res.Box)
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.pushPair != p || !time.Now().Before(p.until) {
		fail(w, 410, errPairExpired.Error())
		return
	}
	if e == nil || res.State != "confirm" {
		h.pushPair = nil
		fail(w, 410, "无法验证订阅，请使用支持的浏览器重新配对")
		return
	}
	p.pending = e
	reply(w, 200, map[string]string{"state": "confirm", "name": e.Name})
}

func (h *AgentHub) verifyPairingLocked(w http.ResponseWriter, p *devicePairing, pin string) bool {
	if p.pending == nil {
		fail(w, 409, "请先在接收设备上开启通知")
		return false
	}
	if subtle.ConstantTimeCompare([]byte(pin), []byte(p.pending.PIN)) != 1 {
		p.failures++
		if p.failures >= 5 {
			h.pushPair = nil
			fail(w, 410, "确认码错误次数过多，请重新配对")
		} else {
			fail(w, 400, "确认码不正确，请核对设备上显示的六位数字")
		}
		return false
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return false
	}
	defer finish()
	d := pushDevice{ID: id(), Sub: p.pending.Subscription, Created: now(), Name: p.pending.Name}
	if !h.private.Push.registerDevice(d, "") {
		fail(w, 409, "设备订阅过多，请先移除旧设备")
		return false
	}
	if !h.persistRequestLocked(w) {
		return false
	}
	h.pushPair = nil
	return true
}

func (h *AgentHub) testCompanion(w http.ResponseWriter, r *http.Request, c deviceConfig, deviceID string) {
	h.mu.Lock()
	p := h.private.Push
	prefs := h.ws.Preferences.Notifications
	i := slices.IndexFunc(p.Devices, func(d pushDevice) bool { return d.ID == deviceID && d.Name != "" })
	if i < 0 {
		h.mu.Unlock()
		fail(w, 404, "设备已移除")
		return
	}
	d := p.Devices[i]
	h.mu.Unlock()
	if prefs.muted(time.Now()) || prefs.Level == "none" {
		fail(w, 409, "通知已暂停、静音或处于安静时段")
		return
	}
	token := id()
	if _, err := h.bridge(r.Context(), c, "test", pushbridge.Request{Code: token}); err != nil {
		fail(w, 502, err.Error())
		return
	}
	h.mu.Lock()
	current := slices.ContainsFunc(h.private.Push.Devices, func(device pushDevice) bool { return device.ID == deviceID })
	prefs = h.ws.Preferences.Notifications
	h.mu.Unlock()
	if !current || prefs.muted(time.Now()) || prefs.Level == "none" {
		fail(w, 409, "设备已移除或通知暂停")
		return
	}
	status := h.sendPush(r.Context(), p, d, alertEntry{Title: "myWorkStation", Body: "测试通知已送达。", Silent: !prefs.Sound, Receipt: token})
	switch {
	case status >= 200 && status < 300:
		reply(w, 200, map[string]string{"id": token, "state": "sent"})
	case status == 410 || status == 404:
		h.mu.Lock()
		defer h.mu.Unlock()
		finish := h.beginMutationLocked(w)
		if finish == nil {
			return
		}
		defer finish()
		h.private.Push.removeDevice(deviceID)
		if h.persistRequestLocked(w) {
			fail(w, 410, "订阅已失效。请在接收页先停止接收，再重新添加设备。")
		}
	case status == 0:
		fail(w, 502, "无法连接浏览器推送服务，请检查工作站网络")
	case status == 429 || status >= 500:
		fail(w, 502, "浏览器推送服务繁忙，请稍后重试")
	default:
		fail(w, 502, "推送服务未接受测试，请检查订阅或重新配对")
	}
}
