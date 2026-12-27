package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
	"myworkstation/internal/pushbridge"
)

const testCompanionURL = "https://notify.example"

func encryptedEnrollment(t *testing.T, key []byte, code string, e companionEnrollment) *pushbridge.Envelope {
	t.Helper()
	pub, err := x509.ParsePKIXPublicKey(key)
	if err != nil {
		t.Fatal(err)
	}
	k := make([]byte, 32)
	rand.Read(k)
	iv := make([]byte, 12)
	rand.Read(iv)
	b, err := aes.NewCipher(k)
	if err != nil {
		t.Fatal(err)
	}
	g, err := cipher.NewGCM(b)
	if err != nil {
		t.Fatal(err)
	}
	in, _ := json.Marshal(e)
	wrapped, err := rsa.EncryptOAEP(sha256.New(), rand.Reader, pub.(*rsa.PublicKey), k, nil)
	if err != nil {
		t.Fatal(err)
	}
	return &pushbridge.Envelope{Key: wrapped, IV: iv, Data: g.Seal(nil, iv, in, []byte(code))}
}

func TestCompanionPairAndTest(t *testing.T) {
	a, root := agentApp(t)
	h := a.agents
	const path = "/api/agents/notifications/devices"
	token := base64.RawURLEncoding.EncodeToString([]byte(id()))
	owner := func(want int, action string, params ...string) map[string]any {
		t.Helper()
		arg := map[string]any{"action": action}
		for i := 0; i < len(params); i += 2 {
			if params[i] == "preview" {
				arg["preview"] = params[i+1] == "true"
			} else {
				arg[params[i]] = params[i+1]
			}
		}
		status, b := call(t, a, "POST", path, arg)
		if status != want || bytes.Contains(b, []byte(token)) {
			t.Fatalf("%s got %d, want %d", action, status, want)
		}
		var result map[string]any
		if err := json.Unmarshal(b, &result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	owner(503, "begin")
	if owner(200, "list")["url"] != "" {
		t.Fatal("unconfigured companion")
	}
	cfg := deviceConfig{Origin: testCompanionURL, Token: token}
	conf, _ := json.Marshal(cfg)
	if err := os.WriteFile(filepath.Join(root, "web-push.json"), conf, 0600); err != nil {
		t.Fatal(err)
	}
	relay := pushbridge.NewRelay(cfg.Origin, sha256.Sum256([]byte(token)))
	var status atomic.Int32
	status.Store(201)
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, pushbridge.Path) {
			relay.ServeHTTP(w, r)
			return
		}
		raw, _ := io.ReadAll(r.Body)
		if r.Header.Get("Content-Encoding") != "aes128gcm" || strings.Contains(r.Header.Get("Authorization"), token) || bytes.Contains(raw, []byte("测试通知")) {
			t.Error("provider received unprotected data")
		}
		w.WriteHeader(int(status.Load()))
	}))
	defer server.Close()
	h.integrationTransport = loopbackClient(server)
	phone := func(action string, in pushbridge.Request, want int) pushbridge.Reply {
		t.Helper()
		b, _ := json.Marshal(in)
		req, _ := http.NewRequest("POST", server.URL+pushbridge.Path+"api/"+action, bytes.NewReader(b))
		req.Header.Set("Origin", cfg.Origin)
		req.Header.Set("Content-Type", "application/json")
		resp, err := server.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != want {
			t.Fatalf("public %s got %d", action, resp.StatusCode)
		}
		var out pushbridge.Reply
		if want == 200 && json.NewDecoder(resp.Body).Decode(&out) != nil {
			t.Fatal("phone response")
		}
		return out
	}
	_, pub, _ := webpush.GenerateVAPIDKeys()
	sub := webpush.Subscription{Endpoint: "https://fcm.googleapis.com/unit/" + id(), Keys: webpush.Keys{Auth: base64.RawURLEncoding.EncodeToString([]byte(id()[:16])), P256dh: pub}}
	registration := companionEnrollment{PIN: "045031", Name: "验收设备", Subscription: sub}
	begin := func() (string, string, pushbridge.Reply) {
		t.Helper()
		res := owner(200, "begin")
		tag, code := res["id"].(string), res["code"].(string)
		if res["link"] != cfg.contact()+"#"+code || !strings.HasPrefix(res["qr"].(string), "data:image/png;base64,") {
			t.Fatal("QR wrong")
		}
		offer := phone("offer", pushbridge.Request{Code: code}, 200)
		if offer.VAPID != h.private.Push.Public {
			t.Fatal("VAPID")
		}
		if owner(200, "poll", "id", tag)["state"] != "waiting" {
			t.Fatal("waiting")
		}
		return tag, code, offer
	}
	tag, code, offer := begin()
	owner(200, "cancel", "id", tag)
	phone("offer", pushbridge.Request{Code: code}, 410)
	tag, code, offer = begin()
	// A damaged ciphertext or a box from a different pairing cannot be accepted.
	bad := encryptedEnrollment(t, offer.SPKI, code, registration)
	bad.Data[0] ^= 1
	phone("submit", pushbridge.Request{Code: code, Box: bad}, 200)
	owner(410, "poll", "id", tag)
	owner(410, "verify", "id", tag, "pin", registration.PIN)
	tag, code, offer = begin()
	phone("submit", pushbridge.Request{Code: code, Box: encryptedEnrollment(t, offer.SPKI, code, registration)}, 200)
	pending := owner(200, "poll", "id", tag)
	if pending["name"] != registration.Name || len(pending) != 2 {
		t.Fatal("should only reveal name and state")
	}
	for range 4 {
		owner(400, "verify", "id", tag, "pin", "000000")
	}
	owner(410, "verify", "id", tag, "pin", "999999")
	owner(410, "verify", "id", tag, "pin", registration.PIN)
	if len(h.private.Push.Devices) > 0 {
		t.Fatal("registered without confirmation")
	}
	tag, code, offer = begin()
	phone("submit", pushbridge.Request{Code: code, Box: encryptedEnrollment(t, offer.SPKI, code, registration)}, 200)
	owner(200, "poll", "id", tag)
	if owner(200, "verify", "id", tag, "pin", registration.PIN)["confirmed"] != true {
		t.Fatal("commit missing")
	}
	owner(410, "verify", "id", tag, "pin", registration.PIN)
	if phone("status", pushbridge.Request{Code: code}, 200).State != "active" {
		t.Fatal("not active")
	}
	if len(h.private.Push.Devices) != 1 || h.private.Push.Devices[0].Preview {
		t.Fatal("wrong privacy defaults")
	}
	d := h.private.Push.Devices[0]
	for _, endpoint := range []string{"/api/agents", "/api/agents/sync?directory=1", "/api/agents/notifications"} {
		_, b := call(t, a, "GET", endpoint, nil)
		for _, secret := range []string{d.ID, `"` + registration.PIN + `"`, d.Name, d.Sub.Endpoint, h.private.Push.Private, token} {
			if bytes.Contains(b, []byte(secret)) {
				t.Errorf("private data leaked on %s", endpoint)
			}
		}
	}
	reloaded, err := openStore(root)
	if err != nil || len(reloaded.agents.private.Push.Devices) != 1 || reloaded.agents.pushPair != nil {
		t.Fatal("pairing lifetime")
	}
	owner(200, "preview", "id", d.ID, "preview", "true")
	if !h.private.Push.Devices[0].Preview {
		t.Fatal("opt in")
	}
	h.ws.Preferences.Notifications.Paused = true
	owner(409, "test", "id", d.ID)
	h.ws.Preferences.Notifications.Paused = false
	test := owner(200, "test", "id", d.ID)
	receipt := test["id"].(string)
	if owner(200, "receipt", "id", receipt)["state"] != "sent" {
		t.Fatal("must not claim delivery before a receipt")
	}
	phone("displayed", pushbridge.Request{Code: receipt}, 200)
	if owner(200, "receipt", "id", receipt)["state"] != "displayed" {
		t.Fatal("missing receipt")
	}
	h.private.Push.Pending = []pushDelivery{{Device: d.ID}}
	status.Store(410)
	owner(410, "test", "id", d.ID)
	if len(h.private.Push.Devices)+len(h.private.Push.Pending) > 0 {
		t.Fatal("revoked device remains")
	}
	tag, _, _ = begin()
	h.pushPair.until = time.Now().Add(-time.Second)
	h.expirePairing()
	owner(410, "poll", "id", tag)
}

func TestCompanionPolicy(t *testing.T) {
	h := &AgentHub{root: t.TempDir()}
	file := filepath.Join(h.root, "web-push.json")
	good := deviceConfig{Origin: testCompanionURL, Token: base64.RawURLEncoding.EncodeToString([]byte(id())), FCMProxy: "http://127.0.0.1:8765"}
	save := func(c deviceConfig) {
		b, _ := json.Marshal(c)
		if err := os.WriteFile(file, b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, origin := range []string{"https://localhost", "http://push.example", "https://127.0.0.1", "https://192.168.0.1", "https://push.example:444", "https://push.example/some/path", "https://a@push.example", "https://push.example?x=1"} {
		cfg := good
		cfg.Origin = origin
		save(cfg)
		if _, err := h.pushConfig(); err == nil {
			t.Errorf("invalid origin %s", origin)
		}
	}
	for _, proxy := range []string{"http://1.1.1.1:6789", "http://192.168.1.1:8080", "http://a:pw@127.0.0.1:8080", "http://127.0.0.1/path"} {
		cfg := good
		cfg.FCMProxy = proxy
		save(cfg)
		if _, err := h.pushConfig(); err == nil {
			t.Errorf("invalid proxy %s", proxy)
		}
	}
	save(good)
	if _, err := h.pushConfig(); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(file, 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := h.pushConfig(); err == nil {
		t.Error("overshared credential")
	}
	if h.pushTransport("https://web.push.apple.com/a", good).(*http.Transport).Proxy != nil {
		t.Fatal("proxy only for configured FCM")
	}
	if h.pushTransport("https://fcm.googleapis.com/a", good).(*http.Transport).Proxy == nil {
		t.Fatal("local CONNECT ignored")
	}
	if h.pushTransport("https://fcm.googleapis.com.domain/a", good).(*http.Transport).Proxy != nil {
		t.Fatal("incorrect host match")
	}
	a := alertEntry{ID: id(), Created: now(), Title: "私信成员", Body: "仅本地正文", Href: "/agents/dm/member?msg=888", Silent: true}
	for _, d := range []pushDevice{{}, {Name: "手机"}, {Name: "手机", Preview: true}} {
		data, err := pushPayload(d, a)
		if err != nil {
			t.Fatal(err)
		}
		s := string(data)
		if d.Name == "" {
			if !strings.Contains(s, a.Href) || !strings.Contains(s, a.Title) {
				t.Fatal("desktop lost its link or title")
			}
			continue
		}
		if strings.Contains(s, a.Href) || strings.Contains(s, a.ID) || strings.Contains(s, a.Created) {
			t.Fatal("local metadata in companion payload")
		}
		if strings.Contains(s, a.Title) != d.Preview || strings.Contains(s, a.Body) != d.Preview {
			t.Fatal("unexpected preview")
		}
	}
}

func TestCompanionOwnerOnly(t *testing.T) {
	a, root := agentApp(t)
	owner := a.handler(root)
	portal := a.collaborationPortal(root, testCompanionURL)
	for _, prefix := range []string{"/api/agents/", "/api/v1/agents/"} {
		path := prefix + "notifications/devices"
		for _, tc := range []struct {
			handler      http.Handler
			host, origin string
			want         int
		}{
			{owner, "http://127.0.0.1:47821", "", 200},
			{owner, "http://127.0.0.1:47821", testCompanionURL, 403},
			{owner, testCompanionURL, "", 403},
			{portal, testCompanionURL, testCompanionURL, 404},
		} {
			req := httptest.NewRequest("POST", tc.host+path, strings.NewReader(`{"action":"list"}`))
			req.Header.Set("Content-Type", "application/json")
			if tc.origin != "" {
				req.Header.Set("Origin", tc.origin)
			}
			w := httptest.NewRecorder()
			tc.handler.ServeHTTP(w, req)
			if w.Code != tc.want {
				t.Fatalf("host %s, origin %s, path %s got %d, expected %d", tc.host, tc.origin, path, w.Code, tc.want)
			}
			if w.Code == 200 && w.Header().Get("Cache-Control") != "no-store" {
				t.Error("owner response must not be cached")
			}
		}
	}
}
