package pushbridge

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestMailbox(t *testing.T) {
	now := time.Now()
	const origin = "https://push.test"
	s := NewRelay(origin, sha256.Sum256([]byte("secret")))
	s.now = func() time.Time { return now }
	post := func(action string, in any, want int, mode string) Reply {
		t.Helper()
		b, _ := json.Marshal(in)
		r := httptest.NewRequest("POST", origin+Path+"api/"+action, bytes.NewReader(b))
		r.Header.Set("Content-Type", "application/json")
		switch mode {
		case "owner":
			r.Header.Set("Authorization", "Bearer secret")
		case "phone":
			r.Header.Set("Origin", origin)
		case "foreign":
			r.Header.Set("Origin", "https://another.test")
		case "browser":
			r.Header.Set("Origin", origin)
			r.Header.Set("Authorization", "Bearer secret")
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != want || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s %s got %d, expected %d", mode, action, w.Code, want)
		}
		var out Reply
		if want == 200 && json.Unmarshal(w.Body.Bytes(), &out) != nil {
			t.Fatal("reply")
		}
		return out
	}
	start := Request{Code: "ABCD23XY4567", SPKI: make([]byte, 294), VAPID: strings.Repeat("A", 87)}
	req := Request{Code: start.Code}
	post("begin", start, 403, "")
	post("begin", start, 403, "browser")
	post("begin", start, 200, "owner")
	post("begin", start, 409, "owner")
	post("offer", req, 403, "foreign")
	post("offer", req, 403, "")
	if post("offer", req, 200, "phone").VAPID != start.VAPID {
		t.Fatal("offer")
	}
	post("poll", req, 403, "phone")
	post("accept", req, 409, "owner")
	post("submit", req, 400, "phone")
	post("submit", map[string]string{"code": req.Code, "endpoint": "not envelope"}, 400, "phone")
	offer := Request{Code: start.Code, Box: &Envelope{Key: make([]byte, 256), IV: make([]byte, 12), Data: make([]byte, 416)}}
	post("submit", offer, 200, "phone")
	post("submit", offer, 409, "phone")
	post("offer", req, 409, "phone")
	if r := post("poll", req, 200, "owner"); r.State != "confirm" || r.Box == nil {
		t.Fatal("missing envelope")
	}
	if r := post("status", req, 200, "phone"); r.State != "confirm" || r.Box != nil || r.SPKI != nil {
		t.Fatal("unexpected public data")
	}
	post("accept", req, 403, "phone")
	post("accept", req, 200, "owner")
	if r := post("poll", req, 200, "owner"); r.State != "active" || r.Box != nil {
		t.Fatal("envelope retained")
	}
	post("displayed", req, 400, "phone")
	receipt := Request{Code: strings.Repeat("a", 32)}
	post("test", receipt, 403, "phone")
	post("test", receipt, 200, "owner")
	post("status", receipt, 400, "phone")
	post("receipt", receipt, 403, "phone")
	post("displayed", receipt, 200, "phone")
	if r := post("receipt", receipt, 200, "owner"); r.State != "displayed" {
		t.Fatal("no receipt")
	}
	now = now.Add(ReceiptTTL)
	post("receipt", receipt, 410, "owner")
	post("cancel", req, 200, "owner")
	post("status", req, 410, "phone")
	post("begin", start, 200, "owner")
	now = now.Add(PairTTL)
	s.Sweep()
	if len(s.slots) != 0 {
		t.Fatal("expired")
	}
	post("status", req, 410, "phone")
}
