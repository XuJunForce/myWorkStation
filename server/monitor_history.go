package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// MySQL stores append-only batches of samples per local day and resolution.
// Legacy JSONL files are read once at migration. Isolated tests use files.
const (
	historyRawDays    = 14
	history5mDays     = 120
	history1hDays     = 400
	historyCacheLimit = 96
)

var historyBuckets = map[string]int64{"raw": 0, "5m": 300_000, "1h": 3_600_000}

// HistoryPoint is a raw sample (N<=1) or an aggregate bucket.
// Status: normal | warning | critical | error. Points with N == 0 only contain failed reads.
type HistoryPoint struct {
	T   int64   `json:"t"`
	ID  string  `json:"id,omitempty"`
	V   float64 `json:"v"`
	Lo  float64 `json:"lo"`
	Hi  float64 `json:"hi"`
	N   int     `json:"n"`
	W   int     `json:"w,omitempty"`
	C   int     `json:"c,omitempty"`
	E   int     `json:"e,omitempty"`
	S   string  `json:"s"`
	sum float64
}

type MonitorView struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Query   string `json:"query"`
	Created string `json:"created"`
}

type MonitorHistory struct {
	db        *workspaceDB
	mu        sync.Mutex
	root      string
	cache     map[string][]HistoryPoint
	cacheKeys []string
	compacted time.Time
}

func openMonitorHistory(root string) (*MonitorHistory, bool, error) {
	return loadMonitorHistory(root, nil)
}
func loadMonitorHistory(root string, db *workspaceDB) (*MonitorHistory, bool, error) {
	dir := filepath.Join(root, "monitor-history")
	if db != nil {
		var exists bool
		err := db.QueryRow("SELECT EXISTS(SELECT 1 FROM monitor_history)").Scan(&exists)
		return &MonitorHistory{db: db, root: dir, cache: map[string][]HistoryPoint{}}, !exists, err
	}
	_, statErr := os.Stat(dir)
	fresh := os.IsNotExist(statErr)
	for _, sub := range []string{"raw", "5m", "1h"} {
		if err := os.MkdirAll(filepath.Join(dir, sub), 0o755); err != nil {
			return nil, false, err
		}
	}
	return &MonitorHistory{root: dir, cache: map[string][]HistoryPoint{}}, fresh, nil
}

func historyDay(t time.Time) string { return t.In(time.Local).Format("2006-01-02") }

func (h *MonitorHistory) path(res, day string) string {
	return filepath.Join(h.root, res, day+".jsonl")
}

func sampleStatus(w MonitorWidget, v float64) string {
	w.Value = v
	w.Updated = "x"
	s := computeWidgetStatus(w)
	if s != "warning" && s != "critical" {
		return "normal"
	}
	return s
}

// Append writes raw samples, grouped per local day.
func (h *MonitorHistory) Append(points []HistoryPoint) error {
	if h == nil || len(points) == 0 {
		return nil
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	byDay := map[string]*bytes.Buffer{}
	for _, p := range points {
		day := historyDay(time.UnixMilli(p.T))
		buf := byDay[day]
		if buf == nil {
			buf = &bytes.Buffer{}
			byDay[day] = buf
		}
		line := map[string]any{"t": p.T, "id": p.ID, "s": p.S}
		if p.S != "error" {
			line["v"] = p.V
		}
		b, _ := json.Marshal(line)
		buf.Write(b)
		buf.WriteByte('\n')
	}
	for day, buf := range byDay {
		if h.db != nil {
			if _, err := h.db.Exec(insertSamplesSQL, "raw", day, buf.Bytes()); err != nil {
				return err
			}
			h.forget(h.path("raw", day))
			continue
		}
		f, err := os.OpenFile(h.path("raw", day), os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0o644)
		if err != nil {
			return err
		}
		_, err = f.Write(buf.Bytes())
		if ce := f.Close(); err == nil {
			err = ce
		}
		if err != nil {
			return err
		}
		h.forget(h.path("raw", day))
	}
	return nil
}

func (h *MonitorHistory) forget(path string) {
	delete(h.cache, path)
}

func readHistoryFile(path string) ([]HistoryPoint, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return decodeSamples(f)
}
func decodeSamples(f io.Reader) ([]HistoryPoint, error) {
	var out []HistoryPoint
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	for sc.Scan() {
		var line struct {
			T  int64    `json:"t"`
			ID string   `json:"id"`
			V  *float64 `json:"v"`
			Lo *float64 `json:"lo"`
			Hi *float64 `json:"hi"`
			N  *int     `json:"n"`
			W  int      `json:"w"`
			C  int      `json:"c"`
			E  int      `json:"e"`
			S  string   `json:"s"`
		}
		if json.Unmarshal(sc.Bytes(), &line) != nil || line.ID == "" {
			continue
		}
		p := HistoryPoint{T: line.T, ID: line.ID, S: line.S, W: line.W, C: line.C, E: line.E}
		if line.N == nil { // raw sample
			if line.S == "error" || line.V == nil {
				p.S, p.E = "error", 1
			} else {
				p.V, p.Lo, p.Hi, p.N = *line.V, *line.V, *line.V, 1
				switch p.S {
				case "warning":
					p.W = 1
				case "critical":
					p.C = 1
				default:
					p.S = "normal"
				}
			}
		} else {
			p.N = *line.N
			if line.V != nil {
				p.V = *line.V
			}
			if line.Lo != nil {
				p.Lo = *line.Lo
			}
			if line.Hi != nil {
				p.Hi = *line.Hi
			}
		}
		out = append(out, p)
	}
	return out, sc.Err()
}

// load reads a file, caching immutable (past) days.
func (h *MonitorHistory) load(res, day string, immutable bool) ([]HistoryPoint, bool) {
	path := h.path(res, day)
	if pts, ok := h.cache[path]; ok {
		return pts, true
	}
	var pts []HistoryPoint
	var err error
	if h.db != nil {
		pts, err = h.db.readSamples(res, day)
	} else {
		pts, err = readHistoryFile(path)
	}
	if err != nil {
		return nil, false
	}
	if immutable {
		h.cache[path] = pts
		h.cacheKeys = append(h.cacheKeys, path)
		for len(h.cacheKeys) > historyCacheLimit {
			delete(h.cache, h.cacheKeys[0])
			h.cacheKeys = h.cacheKeys[1:]
		}
	}
	return pts, true
}

func bucketStatus(p *HistoryPoint) {
	switch {
	case p.C > 0:
		p.S = "critical"
	case p.W > 0:
		p.S = "warning"
	case p.N == 0 && p.E > 0:
		p.S = "error"
	default:
		p.S = "normal"
	}
}

// aggregate folds points (sorted or not) into buckets of the given width.
func aggregate(points []HistoryPoint, width int64) []HistoryPoint {
	type key struct {
		id string
		t  int64
	}
	acc := map[key]*HistoryPoint{}
	for _, p := range points {
		k := key{p.ID, p.T - ((p.T%width)+width)%width}
		b := acc[k]
		if b == nil {
			b = &HistoryPoint{T: k.t, ID: p.ID, Lo: math.Inf(1), Hi: math.Inf(-1)}
			acc[k] = b
		}
		if p.N > 0 {
			b.sum += p.V * float64(p.N)
			b.Lo = math.Min(b.Lo, p.Lo)
			b.Hi = math.Max(b.Hi, p.Hi)
			b.N += p.N
		}
		b.W += p.W
		b.C += p.C
		b.E += p.E
	}
	out := make([]HistoryPoint, 0, len(acc))
	for _, b := range acc {
		if b.N > 0 {
			b.V = b.sum / float64(b.N)
		} else {
			b.Lo, b.Hi = 0, 0
		}
		bucketStatus(b)
		out = append(out, *b)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].T == out[j].T {
			return out[i].ID < out[j].ID
		}
		return out[i].T < out[j].T
	})
	return out
}

func writeAggregateFile(path string, points []HistoryPoint) error {
	var buf bytes.Buffer
	for _, p := range points {
		line := map[string]any{"t": p.T, "id": p.ID, "n": p.N, "s": p.S}
		if p.N > 0 {
			line["v"], line["lo"], line["hi"] = round6(p.V), p.Lo, p.Hi
		}
		if p.W > 0 {
			line["w"] = p.W
		}
		if p.C > 0 {
			line["c"] = p.C
		}
		if p.E > 0 {
			line["e"] = p.E
		}
		b, _ := json.Marshal(line)
		buf.Write(b)
		buf.WriteByte('\n')
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, buf.Bytes(), 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func round6(v float64) float64 { return math.Round(v*1e6) / 1e6 }

// Compact builds aggregates for finished days and applies retention.
func (h *MonitorHistory) Compact(now time.Time) error {
	if h == nil {
		return nil
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	h.compacted = now
	today := historyDay(now)
	if h.db != nil {
		return h.compactSQL(now, today)
	}
	entries, err := os.ReadDir(filepath.Join(h.root, "raw"))
	if err != nil {
		return err
	}
	for _, e := range entries {
		day, ok := strings.CutSuffix(e.Name(), ".jsonl")
		if !ok || day >= today {
			continue
		}
		_, e5 := os.Stat(h.path("5m", day))
		_, e1 := os.Stat(h.path("1h", day))
		if e5 == nil && e1 == nil {
			continue
		}
		raw, err := readHistoryFile(h.path("raw", day))
		if err != nil {
			return err
		}
		five := aggregate(raw, historyBuckets["5m"])
		if err := writeAggregateFile(h.path("5m", day), five); err != nil {
			return err
		}
		if err := writeAggregateFile(h.path("1h", day), aggregate(five, historyBuckets["1h"])); err != nil {
			return err
		}
		h.forget(h.path("5m", day))
		h.forget(h.path("1h", day))
	}
	for res, days := range map[string]int{"raw": historyRawDays, "5m": history5mDays, "1h": history1hDays} {
		cutoff := historyDay(now.AddDate(0, 0, -days))
		list, _ := os.ReadDir(filepath.Join(h.root, res))
		for _, e := range list {
			day, ok := strings.CutSuffix(e.Name(), ".jsonl")
			if ok && day < cutoff {
				_ = os.Remove(filepath.Join(h.root, res, e.Name()))
				h.forget(filepath.Join(h.root, res, e.Name()))
			}
		}
	}
	return nil
}

// resolveBucket picks the effective resolution so responses stay bounded.
func resolveBucket(requested string, span time.Duration) string {
	auto := "1h"
	switch {
	case span <= 2*24*time.Hour:
		auto = "raw"
	case span <= 21*24*time.Hour:
		auto = "5m"
	}
	switch requested {
	case "raw":
		if span <= 3*24*time.Hour {
			return "raw"
		}
		if span <= 60*24*time.Hour {
			return "5m"
		}
		return "1h"
	case "5m":
		if span <= 60*24*time.Hour {
			return "5m"
		}
		return "1h"
	case "1h":
		return "1h"
	}
	return auto
}

// Query returns points for ids in [from, to] at the given resolution.
func (h *MonitorHistory) Query(ids []string, from, to time.Time, bucket string, now time.Time) map[string][]HistoryPoint {
	h.mu.Lock()
	defer h.mu.Unlock()
	want := map[string]bool{}
	for _, id := range ids {
		want[id] = true
	}
	today := historyDay(now)
	var collected []HistoryPoint
	start := time.Date(from.In(time.Local).Year(), from.In(time.Local).Month(), from.In(time.Local).Day(), 0, 0, 0, 0, time.Local)
	for d := start; !d.After(to); d = d.AddDate(0, 0, 1) {
		day := historyDay(d)
		immutable := day < today
		var pts []HistoryPoint
		var ok bool
		order := map[string][]string{"raw": {"raw", "5m", "1h"}, "5m": {"5m", "raw", "1h"}, "1h": {"1h", "5m", "raw"}}[bucket]
		for _, res := range order {
			if pts, ok = h.load(res, day, immutable); ok {
				break
			}
		}
		if !ok {
			continue
		}
		for _, p := range pts {
			if want[p.ID] && p.T >= from.UnixMilli() && p.T <= to.UnixMilli() {
				collected = append(collected, p)
			}
		}
	}
	if width := historyBuckets[bucket]; width > 0 {
		collected = aggregate(collected, width)
	} else {
		sort.SliceStable(collected, func(i, j int) bool { return collected[i].T < collected[j].T })
	}
	out := map[string][]HistoryPoint{}
	for _, id := range ids {
		out[id] = []HistoryPoint{}
	}
	for _, p := range collected {
		id := p.ID
		p.ID = ""
		p.V = round6(p.V)
		out[id] = append(out[id], p)
	}
	return out
}

// backfill seeds history from the legacy 120-point arrays on first run.
func (h *MonitorHistory) backfill(widgets []MonitorWidget, refresh int) error {
	var pts []HistoryPoint
	for _, w := range widgets {
		updated, err := time.Parse(time.RFC3339Nano, w.Updated)
		if err != nil || len(w.History) == 0 {
			continue
		}
		interval := refresh
		if w.Source != nil && w.Source.IntervalSeconds > 0 {
			interval = w.Source.IntervalSeconds
		}
		n := len(w.History)
		for i, v := range w.History {
			t := updated.Add(-time.Duration(n-1-i) * time.Duration(interval) * time.Second)
			pts = append(pts, HistoryPoint{T: t.UnixMilli(), ID: w.ID, V: v, S: sampleStatus(w, v)})
		}
	}
	return h.Append(pts)
}

func parseHistoryTime(s string, fallback time.Time) time.Time {
	if s == "" {
		return fallback
	}
	if ms, err := strconv.ParseInt(s, 10, 64); err == nil {
		return time.UnixMilli(ms)
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t
	}
	return fallback
}

func (a *App) monitorHistory(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	var ids []string
	for _, id := range strings.Split(q.Get("ids"), ",") {
		if id = strings.TrimSpace(id); id != "" {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 || len(ids) > 12 {
		fail(w, 400, "请选择 1 至 12 个监控指标")
		return
	}
	now := time.Now()
	to := parseHistoryTime(q.Get("to"), now)
	from := parseHistoryTime(q.Get("from"), to.Add(-24*time.Hour))
	if !from.Before(to) {
		fail(w, 400, "开始时间需早于结束时间")
		return
	}
	if to.Sub(from) > 400*24*time.Hour {
		from = to.Add(-400 * 24 * time.Hour)
	}
	bucket := resolveBucket(q.Get("bucket"), to.Sub(from))
	if a.monitor.history == nil {
		fail(w, 503, "监控历史不可用")
		return
	}
	a.monitor.history.mu.Lock()
	due := time.Since(a.monitor.history.compacted) > 10*time.Minute
	a.monitor.history.mu.Unlock()
	if due {
		_ = a.monitor.history.Compact(now)
	}
	series := a.monitor.history.Query(ids, from, to, bucket, now)
	reply(w, 200, map[string]any{
		"bucket": bucket, "from": from.UnixMilli(), "to": to.UnixMilli(), "series": series,
		"retention": map[string]int{"raw": historyRawDays, "5m": history5mDays, "1h": history1hDays},
	})
}

// ---- Saved filter views ----

func (ms *MonitorStore) loadViews() ([]MonitorView, error) {
	b, err := ms.db.read(ms.root, "monitor-views.json")
	views := []MonitorView{}
	if os.IsNotExist(err) {
		return views, nil
	}
	if err != nil {
		return nil, err
	}
	err = json.Unmarshal(b, &views)
	return views, err
}

func (ms *MonitorStore) saveViews(views []MonitorView) error {
	b, err := json.MarshalIndent(views, "", "  ")
	if err != nil {
		return err
	}
	return ms.db.save(ms.root, "monitor-views.json", b)
}

func (a *App) monitorListViews(w http.ResponseWriter, r *http.Request) {
	a.monitor.mu.Lock()
	defer a.monitor.mu.Unlock()
	views, err := a.monitor.loadViews()
	if err != nil {
		fail(w, 500, "读取监控视图失败")
		return
	}
	reply(w, 200, views)
}

func (a *App) monitorCreateView(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name  string `json:"name"`
		Query string `json:"query"`
	}
	if !decode(w, r, &req) {
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len([]rune(name)) > 40 {
		fail(w, 400, "视图名称需在 1 至 40 个字符之间")
		return
	}
	if len(req.Query) > 8000 {
		fail(w, 400, "筛选条件过长")
		return
	}
	a.monitor.mu.Lock()
	defer a.monitor.mu.Unlock()
	views, err := a.monitor.loadViews()
	if err != nil {
		fail(w, 500, "读取监控视图失败")
		return
	}
	if len(views) >= 100 {
		fail(w, 400, "最多保存 100 个视图")
		return
	}
	views = append(views, MonitorView{ID: "view-" + id()[:8], Name: name, Query: req.Query, Created: now()})
	if err := a.monitor.saveViews(views); err != nil {
		fail(w, 500, fmt.Sprintf("保存视图失败: %v", err))
		return
	}
	reply(w, 201, views)
}

func (a *App) monitorDeleteView(w http.ResponseWriter, r *http.Request) {
	vid := r.PathValue("id")
	a.monitor.mu.Lock()
	defer a.monitor.mu.Unlock()
	views, err := a.monitor.loadViews()
	if err != nil {
		fail(w, 500, "读取监控视图失败")
		return
	}
	next := views[:0]
	for _, v := range views {
		if v.ID != vid {
			next = append(next, v)
		}
	}
	if err := a.monitor.saveViews(next); err != nil {
		fail(w, 500, fmt.Sprintf("删除视图失败: %v", err))
		return
	}
	reply(w, 200, next)
}
