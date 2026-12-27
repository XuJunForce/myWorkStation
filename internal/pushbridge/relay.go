package pushbridge

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
)

var (
	pairCode = regexp.MustCompile("^[A-Z2-7]{12}$")
	testCode = regexp.MustCompile("^[a-f0-9]{32}$")
	vapidKey = regexp.MustCompile("^[A-Za-z0-9_-]{87}$")
)

type slot struct {
	until time.Time
	Reply
}

// Relay is bounded, has no database, and has no outgoing network access.
// Owner requests are authenticated separately from public device requests.
type Relay struct {
	origin string
	owner  [32]byte
	mu     sync.Mutex
	slots  map[string]slot
	now    func() time.Time
}

func NewRelay(origin string, owner [32]byte) *Relay {
	return &Relay{origin: origin, owner: owner, slots: map[string]slot{}, now: time.Now}
}
func (s *Relay) Sweep() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, v := range s.slots {
		if !s.now().Before(v.until) {
			delete(s.slots, k)
		}
	}
}
func (s *Relay) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	if r.Method != "POST" || !strings.HasPrefix(r.URL.Path, Path+"api/") || r.URL.RawQuery != "" {
		w.WriteHeader(404)
		return
	}
	action := strings.TrimPrefix(r.URL.Path, Path+"api/")
	origin := r.Header.Get("Origin")
	switch action {
	case "offer", "submit", "status", "displayed":
		if origin != s.origin || r.Header.Get("Authorization") != "" || (r.Header.Get("Sec-Fetch-Site") != "" && r.Header.Get("Sec-Fetch-Site") != "same-origin") {
			w.WriteHeader(403)
			return
		}
	case "begin", "poll", "accept", "cancel", "test", "receipt":
		header := r.Header.Get("Authorization")
		hash := sha256.Sum256([]byte(strings.TrimPrefix(header, "Bearer ")))
		if origin != "" || !strings.HasPrefix(header, "Bearer ") || subtle.ConstantTimeCompare(s.owner[:], hash[:]) != 1 {
			w.WriteHeader(403)
			return
		}
	default:
		w.WriteHeader(404)
		return
	}
	if typ, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); typ != "application/json" {
		w.WriteHeader(415)
		return
	}
	var req Request
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	d.DisallowUnknownFields()
	if d.Decode(&req) != nil || d.Decode(&struct{}{}) != io.EOF {
		w.WriteHeader(400)
		return
	}
	isTest := action == "test" || action == "receipt" || action == "displayed"
	if (isTest && !testCode.MatchString(req.Code)) || (!isTest && !pairCode.MatchString(req.Code)) {
		w.WriteHeader(400)
		return
	}
	if action != "begin" && (req.VAPID != "" || len(req.SPKI) != 0) || action != "submit" && req.Box != nil {
		w.WriteHeader(400)
		return
	}
	reply, status := s.do(action, req)
	w.WriteHeader(status)
	if status == 200 {
		_ = json.NewEncoder(w).Encode(reply)
	}
}
func (s *Relay) do(action string, req Request) (Reply, int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	entry, exists := s.slots[req.Code]
	if exists && !now.Before(entry.until) {
		delete(s.slots, req.Code)
		exists = false
	}
	if action == "begin" || action == "test" {
		if exists {
			return Reply{}, 409
		}
		if len(s.slots) >= 96 {
			return Reply{}, 429
		}
		if action == "begin" {
			if !vapidKey.MatchString(req.VAPID) || len(req.SPKI) != 294 {
				return Reply{}, 400
			}
			entry = slot{now.Add(PairTTL), Reply{State: "waiting", VAPID: req.VAPID, SPKI: req.SPKI}}
		} else {
			entry = slot{now.Add(ReceiptTTL), Reply{State: "sent"}}
		}
		s.slots[req.Code] = entry
		return Reply{State: entry.State}, 200
	}
	if !exists {
		return Reply{}, 410
	}
	switch action {
	case "offer":
		if entry.State != "waiting" {
			return Reply{}, 409
		}
		return entry.Reply, 200
	case "submit":
		box := req.Box
		if box == nil || len(box.Key) != 256 || len(box.IV) != 12 || len(box.Data) < 32 || len(box.Data) > 5120 {
			return Reply{}, 400
		}
		if entry.State != "waiting" {
			return Reply{}, 409
		}
		entry.Reply = Reply{State: "confirm", Box: box}
	case "poll":
		return Reply{State: entry.State, Box: entry.Box}, 200
	case "accept":
		if entry.State != "confirm" && entry.State != "active" {
			return Reply{}, 409
		}
		entry.Reply = Reply{State: "active"}
	case "cancel":
		delete(s.slots, req.Code)
		return Reply{State: "cancelled"}, 200
	case "displayed":
		entry.Reply = Reply{State: "displayed"}
	case "status", "receipt":
		// Never send the encrypted subscription or confirmation to a status reader.
		return Reply{State: entry.State}, 200
	default:
		return Reply{}, 404
	}
	s.slots[req.Code] = entry
	return Reply{State: entry.State}, 200
}
