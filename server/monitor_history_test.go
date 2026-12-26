package main

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"
	"time"
)

func TestMonitorHistoryStoreQueryAndCompact(t *testing.T) {
	h, fresh, err := openMonitorHistory(t.TempDir())
	if err != nil || !fresh {
		t.Fatal(err, fresh)
	}
	now := time.Date(2026, 11, 21, 12, 0, 0, 0, time.Local)
	yesterday := now.AddDate(0, 0, -1)
	var pts []HistoryPoint
	for i := 0; i < 360; i++ { // one sample per 10s for an hour, yesterday 10:00
		ts := time.Date(yesterday.Year(), yesterday.Month(), yesterday.Day(), 10, 0, i*10, 0, time.Local)
		s := "normal"
		if i%60 == 0 {
			s = "warning"
		}
		pts = append(pts, HistoryPoint{T: ts.UnixMilli(), ID: "fan", V: float64(1000 + i), S: s})
	}
	pts = append(pts, HistoryPoint{T: now.Add(-time.Minute).UnixMilli(), ID: "fan", S: "error"})
	pts = append(pts, HistoryPoint{T: now.Add(-30 * time.Second).UnixMilli(), ID: "fan", V: 2000, S: "critical"})
	if err := h.Append(pts); err != nil {
		t.Fatal(err)
	}
	if err := h.Compact(now); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(h.path("1h", historyDay(yesterday))); err != nil {
		t.Fatal("hourly aggregate missing", err)
	}
	from, to := now.Add(-48*time.Hour), now
	raw := h.Query([]string{"fan"}, from, to, "raw", now)["fan"]
	if len(raw) != 362 || raw[360].S != "error" || raw[360].N != 0 || raw[361].V != 2000 {
		t.Fatalf("raw query: %d %+v", len(raw), raw[len(raw)-2:])
	}
	five := h.Query([]string{"fan"}, from, to, "5m", now)["fan"]
	if len(five) != 12+1 || five[0].N != 30 || five[0].Lo != 1000 || five[0].Hi != 1029 || five[0].S != "warning" {
		t.Fatalf("5m query: %d %+v", len(five), five[0])
	}
	hour := h.Query([]string{"fan"}, from, to, "1h", now)["fan"]
	if len(hour) != 2 || hour[0].N != 360 || hour[0].W != 6 || hour[0].V != 1179.5 || hour[1].C != 1 || hour[1].E != 1 {
		t.Fatalf("1h query: %+v", hour)
	}
	// Old raw days are dropped while aggregates remain.
	if err := h.Compact(now.AddDate(0, 0, historyRawDays+2)); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(h.path("raw", historyDay(yesterday))); !os.IsNotExist(err) {
		t.Fatal("raw retention not applied")
	}
	later := now.AddDate(0, 0, historyRawDays+2)
	fallback := h.Query([]string{"fan"}, from, now, "raw", later)["fan"]
	if len(fallback) == 0 || fallback[0].N != 30 {
		t.Fatalf("raw request should fall back to 5m aggregates: %+v", fallback)
	}
	if resolveBucket("raw", 10*24*time.Hour) != "5m" || resolveBucket("auto", 90*24*time.Hour) != "1h" || resolveBucket("", time.Hour) != "raw" {
		t.Fatal("bucket resolution")
	}
}

func TestMonitorHistoryAPIAndViews(t *testing.T) {
	a, _ := newTestApp(t)
	a.monitor.board.Widgets = fixtureMonitorBoard().Widgets[:1]
	w := a.monitor.board.Widgets[0]
	w.Source = &MonitorSource{Type: "manual", Format: "number", IntervalSeconds: 10, TimeoutSeconds: 5}
	w.ManualValue = fptr(42)
	a.monitor.board.Widgets[0] = w
	a.monitor.SkipProbes = false
	a.monitor.collectCycle(true)
	a.monitor.SkipProbes = true
	code, body := call(t, a, "GET", fmt.Sprintf("/api/monitor/history?ids=%s&bucket=raw", w.ID), nil)
	if code != 200 {
		t.Fatal(code, string(body))
	}
	var res struct {
		Bucket string                    `json:"bucket"`
		Series map[string][]HistoryPoint `json:"series"`
	}
	_ = json.Unmarshal(body, &res)
	if res.Bucket != "raw" || len(res.Series[w.ID]) != 1 || res.Series[w.ID][0].V != 42 {
		t.Fatalf("history api: %s", body)
	}
	if code, _ := call(t, a, "GET", "/api/monitor/history", nil); code != 400 {
		t.Fatal("missing ids accepted")
	}
	code, body = call(t, a, "POST", "/api/monitor/views", map[string]any{"name": "夜间高转速", "query": "ids=a&range=7d"})
	if code != 201 {
		t.Fatal(code, string(body))
	}
	var views []MonitorView
	_ = json.Unmarshal(body, &views)
	if len(views) != 1 || views[0].Query != "ids=a&range=7d" {
		t.Fatalf("views: %s", body)
	}
	code, body = call(t, a, "DELETE", "/api/monitor/views/"+views[0].ID, nil)
	if code != 200 || string(body) != "[]\n" && string(body) != "[]" {
		t.Fatal(code, string(body))
	}
}
