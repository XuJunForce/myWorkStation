package main

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type MonitorGroup struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Icon  string `json:"icon,omitempty"`
	Order int    `json:"order"`
}

type MonitorWidget struct {
	Source      *MonitorSource    `json:"source,omitempty"`
	LastError   string            `json:"lastError,omitempty"`
	LastAttempt string            `json:"lastAttempt,omitempty"`
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Group       string            `json:"group"`
	Kind        string            `json:"kind"`
	Unit        string            `json:"unit"`
	Value       float64           `json:"value"`
	Min         float64           `json:"min"`
	Max         float64           `json:"max"`
	WarnAbove   *float64          `json:"warnAbove,omitempty"`
	WarnBelow   *float64          `json:"warnBelow,omitempty"`
	ManualValue *float64          `json:"manualValue,omitempty"`
	Subtitle    string            `json:"subtitle"`
	Status      string            `json:"status"`
	SourceMode  string            `json:"sourceMode"`
	Updated     string            `json:"updated"`
	History     []float64         `json:"history"`
	Meta        map[string]string `json:"meta,omitempty"`
	Order       int               `json:"order"`
}

type MonitorSettings struct {
	DeepSeekAPIKey    string `json:"deepseekApiKey,omitempty"`
	DeepSeekKeyMasked string `json:"deepseekKeyMasked"`
	HasDeepSeekKey    bool   `json:"hasDeepseekKey"`
	RefreshSeconds    int    `json:"refreshSeconds"`
}

type MonitorBoard struct {
	Version  int             `json:"version"`
	Groups   []MonitorGroup  `json:"groups"`
	Widgets  []MonitorWidget `json:"widgets"`
	Settings MonitorSettings `json:"settings"`
}

type MonitorStore struct {
	committed          []byte
	db                 *workspaceDB
	collectMu          sync.Mutex
	mu                 sync.Mutex
	root               string
	board              MonitorBoard
	SkipProbes         bool // Used by tests to avoid automatic collection.
	skipDefaultSources bool
	attempts           map[string]time.Time
	history            *MonitorHistory
}

func fptr(v float64) *float64 { return &v }

func defaultMonitorBoard() MonitorBoard {
	return MonitorBoard{Version: 1, Groups: []MonitorGroup{}, Widgets: []MonitorWidget{}, Settings: MonitorSettings{RefreshSeconds: 10}}
}
func openMonitorStore(root string) (*MonitorStore, error) { return loadMonitorStore(root, nil) }
func loadMonitorStore(root string, db *workspaceDB) (*MonitorStore, error) {
	ms := &MonitorStore{db: db,
		root:  root,
		board: defaultMonitorBoard(),
	}
	b, err := db.read(root, "monitor.json")
	if err != nil && !os.IsNotExist(err) {
		return nil, err
	}
	if err == nil {
		var loaded MonitorBoard
		if e := json.Unmarshal(b, &loaded); e != nil {
			return nil, fmt.Errorf("读取监控配置失败: %w", e)
		}
		if loaded.Version != 1 || len(loaded.Groups) == 0 && len(loaded.Widgets) > 0 {
			return nil, fmt.Errorf("不支持的监控配置版本或分组为空")
		}
		if loaded.Groups == nil {
			loaded.Groups = []MonitorGroup{}
		}
		ms.board = loaded
		for _, widget := range loaded.Widgets {
			if widget.Source == nil && db == nil {
				backup, e := os.OpenFile(filepath.Join(root, "monitor.before-sources.json"), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
				if e != nil && !os.IsExist(e) {
					return nil, e
				}
				if e == nil {
					_, e = backup.Write(b)
					ce := backup.Close()
					if e != nil {
						return nil, e
					}
					if ce != nil {
						return nil, ce
					}
				}
				break
			}
		}
	}

	ms.migrateSources()
	ms.syncMaskedKey()
	if err := ms.persist(); err != nil {
		return nil, err
	}
	history, fresh, err := loadMonitorHistory(root, db)
	if err != nil {
		return nil, err
	}
	ms.history = history
	if fresh {
		if err := history.backfill(ms.board.Widgets, ms.board.Settings.RefreshSeconds); err != nil {
			return nil, err
		}
	}
	if err := history.Compact(time.Now()); err != nil {
		return nil, err
	}
	return ms, nil
}

func (ms *MonitorStore) syncMaskedKey() {
	k := strings.TrimSpace(ms.board.Settings.DeepSeekAPIKey)
	ms.board.Settings.HasDeepSeekKey = k != ""
	if len(k) > 8 {
		ms.board.Settings.DeepSeekKeyMasked = k[:5] + "••••" + k[len(k)-4:]
	} else if k != "" {
		ms.board.Settings.DeepSeekKeyMasked = "sk-••••"
	} else {
		ms.board.Settings.DeepSeekKeyMasked = ""
	}
	if ms.board.Settings.RefreshSeconds <= 0 {
		ms.board.Settings.RefreshSeconds = 10
	}
}

func (ms *MonitorStore) persist() error {
	ms.syncMaskedKey()
	b, err := json.MarshalIndent(ms.board, "", "  ")
	if err != nil {
		return err
	}
	if err = ms.db.save(ms.root, "monitor.json", b); err != nil {
		// A failed edit must not be persisted by the next collection cycle.
		if ms.committed != nil {
			var prior MonitorBoard
			if json.Unmarshal(ms.committed, &prior) == nil {
				ms.board = prior
			}
		}
		return err
	}
	ms.committed = b
	return nil
}

func appendHistory(hist []float64, v float64) []float64 {
	if len(hist) == 0 {
		return []float64{v}
	}
	next := append([]float64{}, hist...)
	next = append(next, v)
	if len(next) > 120 {
		next = next[len(next)-120:]
	}
	return next
}

func computeWidgetStatus(w MonitorWidget) string {
	if w.Source != nil && w.Source.Type != "manual" && w.Updated == "" {
		if w.Source.Type == "unconfigured" {
			return "unconfigured"
		}
		return "pending"
	}
	if w.WarnAbove != nil && w.Value >= *w.WarnAbove {
		if w.Value >= *w.WarnAbove*1.12 {
			return "critical"
		}
		return "warning"
	}
	if w.WarnBelow != nil && w.Value <= *w.WarnBelow {
		if w.Value <= *w.WarnBelow*0.5 {
			return "critical"
		}
		return "warning"
	}
	return "normal"
}

func (ms *MonitorStore) refreshLocked(force bool) MonitorBoard {
	if force && !ms.SkipProbes {
		go ms.collectCycle(true)
	}
	return ms.publicBoard()
}

func (a *App) monitorGet(w http.ResponseWriter, r *http.Request) {
	a.monitor.mu.Lock()
	defer a.monitor.mu.Unlock()
	force := r.URL.Query().Get("force") == "1"
	board := a.monitor.refreshLocked(force)
	reply(w, 200, board)
}

func (a *App) monitorUpdateWidget(w http.ResponseWriter, r *http.Request) {
	a.monitor.mu.Lock()
	defer a.monitor.mu.Unlock()
	wid := r.PathValue("id")
	var patch struct {
		Name        *string           `json:"name"`
		Group       *string           `json:"group"`
		Unit        *string           `json:"unit"`
		Min         *float64          `json:"min"`
		Max         *float64          `json:"max"`
		WarnAbove   *float64          `json:"warnAbove"`
		WarnBelow   *float64          `json:"warnBelow"`
		ClearWarn   bool              `json:"clearWarn"`
		ManualValue *float64          `json:"manualValue"`
		ClearManual bool              `json:"clearManual"`
		Subtitle    *string           `json:"subtitle"`
		Meta        map[string]string `json:"meta"`
		Source      *MonitorSource    `json:"source"`
		Order       *int              `json:"order"`
		ReorderIDs  []string          `json:"reorderIds"`
	}
	if !decode(w, r, &patch) {
		return
	}
	idx := -1
	for i, item := range a.monitor.board.Widgets {
		if item.ID == wid {
			idx = i
			break
		}
	}
	if idx < 0 {
		fail(w, 404, "监控指标不存在")
		return
	}
	widget := a.monitor.board.Widgets[idx]
	if patch.Name != nil {
		trimmed := strings.TrimSpace(*patch.Name)
		if trimmed == "" || len([]rune(trimmed)) > 80 {
			fail(w, 400, "指标名称需在 1 至 80 个字符之间")
			return
		}
		widget.Name = trimmed
	}
	if patch.Group != nil {
		g := strings.TrimSpace(*patch.Group)
		found := false
		for _, grp := range a.monitor.board.Groups {
			if grp.ID == g {
				found = true
				break
			}
		}
		if !found {
			fail(w, 400, "目标分组不存在")
			return
		}
		widget.Group = g
	}
	if patch.Unit != nil && strings.TrimSpace(*patch.Unit) != "" {
		widget.Unit = strings.TrimSpace(*patch.Unit)
	}
	if patch.Min != nil {
		widget.Min = *patch.Min
	}
	if patch.Max != nil && *patch.Max > widget.Min {
		widget.Max = *patch.Max
	}
	if patch.ClearWarn {
		widget.WarnAbove = nil
		widget.WarnBelow = nil
	} else {
		if patch.WarnAbove != nil {
			widget.WarnAbove = patch.WarnAbove
		}
		if patch.WarnBelow != nil {
			widget.WarnBelow = patch.WarnBelow
		}
	}
	if patch.ClearManual {
		widget.ManualValue = nil
	} else if patch.ManualValue != nil {
		widget.ManualValue = patch.ManualValue
		widget.Value = *patch.ManualValue
		if patch.Source == nil {
			widget.Source = &MonitorSource{Type: "manual", Format: "number", IntervalSeconds: 10, TimeoutSeconds: 5}
			widget.Updated = now()
		}
	}
	if patch.Subtitle != nil {
		widget.Subtitle = strings.TrimSpace(*patch.Subtitle)
	}
	if patch.Meta != nil {
		if widget.Meta == nil {
			widget.Meta = map[string]string{}
		}
		for k, v := range patch.Meta {
			if v == "" {
				delete(widget.Meta, k)
			} else {
				widget.Meta[k] = v
			}
		}
	}
	if patch.Order != nil {
		widget.Order = *patch.Order
	}
	if patch.Source != nil {
		source, err := prepareSource(*patch.Source, widget.Source)
		if err != nil {
			fail(w, 400, err.Error())
			return
		}
		if !sameMonitorSource(widget.Source, &source) {
			widget.History = nil
			widget.Updated = ""
			widget.LastError = ""
			delete(a.monitor.attempts, wid)
		}
		widget.Source = &source
		widget.SourceMode = source.Type
		if source.Type != "manual" {
			widget.ManualValue = nil
		} else if widget.ManualValue != nil {
			widget.Updated = now()
			widget.History = appendHistory(widget.History, widget.Value)
		}
	}
	widget.Status = computeWidgetStatus(widget)
	a.monitor.board.Widgets[idx] = widget
	if len(patch.ReorderIDs) > 0 {
		byID := make(map[string]MonitorWidget, len(a.monitor.board.Widgets))
		for _, item := range a.monitor.board.Widgets {
			byID[item.ID] = item
		}
		validOrder := make([]MonitorWidget, 0, len(patch.ReorderIDs))
		inReorder := make(map[string]bool, len(patch.ReorderIDs))
		for _, rid := range patch.ReorderIDs {
			if item, ok := byID[rid]; ok && !inReorder[rid] {
				inReorder[rid] = true
				validOrder = append(validOrder, item)
			}
		}
		if len(validOrder) > 1 {
			pos := 0
			for i := range a.monitor.board.Widgets {
				if inReorder[a.monitor.board.Widgets[i].ID] {
					a.monitor.board.Widgets[i] = validOrder[pos]
					pos++
				}
			}
			for i := range a.monitor.board.Widgets {
				a.monitor.board.Widgets[i].Order = i
			}
		}
	}
	if err := a.monitor.persist(); err != nil {
		fail(w, 500, "保存监控配置失败: "+err.Error())
		return
	}
	reply(w, 200, a.monitor.refreshLocked(false))
}

func (a *App) monitorCreateWidget(w http.ResponseWriter, r *http.Request) {
	a.monitor.mu.Lock()
	defer a.monitor.mu.Unlock()
	var req struct {
		Source    *MonitorSource    `json:"source"`
		Name      string            `json:"name"`
		Group     string            `json:"group"`
		Kind      string            `json:"kind"`
		Unit      string            `json:"unit"`
		Value     float64           `json:"value"`
		Min       float64           `json:"min"`
		Max       float64           `json:"max"`
		WarnAbove *float64          `json:"warnAbove"`
		WarnBelow *float64          `json:"warnBelow"`
		Subtitle  string            `json:"subtitle"`
		Meta      map[string]string `json:"meta"`
	}
	if !decode(w, r, &req) {
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len([]rune(name)) > 80 {
		fail(w, 400, "请输入 1 至 80 个字符的监控项名称")
		return
	}
	group := strings.TrimSpace(req.Group)
	foundGroup := false
	for _, g := range a.monitor.board.Groups {
		if g.ID == group {
			foundGroup = true
			break
		}
	}
	if !foundGroup {
		if len(a.monitor.board.Groups) > 0 {
			group = a.monitor.board.Groups[0].ID
		} else {
			group = "group-" + id()[:10]
		}
	}
	kind := req.Kind
	if kind == "" {
		kind = "custom_metric"
	}
	unit := strings.TrimSpace(req.Unit)
	if unit == "" {
		unit = "¥"
	}
	maxVal := req.Max
	if maxVal <= req.Min {
		maxVal = math.Max(100, req.Value*1.5)
	}
	sub := strings.TrimSpace(req.Subtitle)
	if sub == "" {
		sub = "自定义监控指标"
	}
	val := req.Value
	meta := map[string]string{"custom": "true"}
	for k, v := range req.Meta {
		if v != "" {
			meta[k] = v
		}
	}
	nw := MonitorWidget{
		ID:          "widget-" + id()[:10],
		Name:        name,
		Group:       group,
		Kind:        kind,
		Unit:        unit,
		Value:       val,
		Min:         req.Min,
		Max:         maxVal,
		WarnAbove:   req.WarnAbove,
		WarnBelow:   req.WarnBelow,
		ManualValue: &val,
		Subtitle:    sub,
		Status:      "normal",
		SourceMode:  "configured",
		Updated:     now(),
		History:     []float64{val},
		Meta:        meta,
		Order:       len(a.monitor.board.Widgets),
	}
	if req.Source != nil {
		source, err := prepareSource(*req.Source, nil)
		if err != nil {
			fail(w, 400, err.Error())
			return
		}
		nw.Source = &source
		nw.SourceMode = source.Type
		if source.Type != "manual" {
			nw.ManualValue = nil
			nw.Value = 0
			nw.History = nil
			nw.Updated = ""
		}
	} else {
		nw.Source = &MonitorSource{Type: "manual", IntervalSeconds: 10, TimeoutSeconds: 5}
	}
	nw.Status = computeWidgetStatus(nw)
	if len(a.monitor.board.Groups) == 0 {
		a.monitor.board.Groups = []MonitorGroup{{ID: group, Name: "默认分组"}}
	}
	a.monitor.board.Widgets = append(a.monitor.board.Widgets, nw)
	if err := a.monitor.persist(); err != nil {
		fail(w, 500, "保存监控项失败: "+err.Error())
		return
	}
	reply(w, 201, a.monitor.refreshLocked(false))
}

func (a *App) monitorDeleteWidget(w http.ResponseWriter, r *http.Request) {
	a.monitor.mu.Lock()
	defer a.monitor.mu.Unlock()
	wid := r.PathValue("id")
	next := make([]MonitorWidget, 0, len(a.monitor.board.Widgets))
	removed := false
	for _, item := range a.monitor.board.Widgets {
		if item.ID == wid {
			removed = true
			continue
		}
		next = append(next, item)
	}
	if !removed {
		fail(w, 404, "监控指标不存在")
		return
	}
	a.monitor.board.Widgets = next
	if err := a.monitor.persist(); err != nil {
		fail(w, 500, "删除监控项失败: "+err.Error())
		return
	}
	reply(w, 200, a.monitor.refreshLocked(false))
}

func (a *App) monitorCreateGroup(w http.ResponseWriter, r *http.Request) {
	a.monitor.mu.Lock()
	defer a.monitor.mu.Unlock()
	var req struct {
		Name string `json:"name"`
		Icon string `json:"icon"`
	}
	if !decode(w, r, &req) {
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len([]rune(name)) > 40 {
		fail(w, 400, "分组名称需在 1 至 40 个字符之间")
		return
	}
	g := MonitorGroup{
		ID:    "grp-" + id()[:8],
		Name:  name,
		Icon:  req.Icon,
		Order: len(a.monitor.board.Groups),
	}
	a.monitor.board.Groups = append(a.monitor.board.Groups, g)
	if err := a.monitor.persist(); err != nil {
		fail(w, 500, "创建分组失败: "+err.Error())
		return
	}
	reply(w, 201, a.monitor.refreshLocked(false))
}

func (a *App) monitorUpdateGroup(w http.ResponseWriter, r *http.Request) {
	a.monitor.mu.Lock()
	defer a.monitor.mu.Unlock()
	gid := r.PathValue("id")
	var req struct {
		Name string `json:"name"`
	}
	if !decode(w, r, &req) {
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len([]rune(name)) > 40 {
		fail(w, 400, "分组名称需在 1 至 40 个字符之间")
		return
	}
	found := false
	for i := range a.monitor.board.Groups {
		if a.monitor.board.Groups[i].ID == gid {
			a.monitor.board.Groups[i].Name = name
			found = true
			break
		}
	}
	if !found {
		fail(w, 404, "分组不存在")
		return
	}
	if err := a.monitor.persist(); err != nil {
		fail(w, 500, "保存分组失败: "+err.Error())
		return
	}
	reply(w, 200, a.monitor.refreshLocked(false))
}

func (a *App) monitorDeleteGroup(w http.ResponseWriter, r *http.Request) {
	a.monitor.mu.Lock()
	defer a.monitor.mu.Unlock()
	gid := r.PathValue("id")
	if len(a.monitor.board.Groups) <= 1 && len(a.monitor.board.Widgets) > 0 {
		fail(w, 400, "至少保留一个监控分组")
		return
	}
	fallback := ""
	nextGroups := []MonitorGroup{}
	for _, g := range a.monitor.board.Groups {
		if g.ID == gid {
			continue
		}
		if fallback == "" {
			fallback = g.ID
		}
		nextGroups = append(nextGroups, g)
	}
	if len(nextGroups) == len(a.monitor.board.Groups) {
		fail(w, 404, "分组不存在")
		return
	}
	for i := range a.monitor.board.Widgets {
		if a.monitor.board.Widgets[i].Group == gid {
			a.monitor.board.Widgets[i].Group = fallback
		}
	}
	a.monitor.board.Groups = nextGroups
	if err := a.monitor.persist(); err != nil {
		fail(w, 500, "删除分组失败: "+err.Error())
		return
	}
	reply(w, 200, a.monitor.refreshLocked(false))
}

func (a *App) monitorUpdateSettings(w http.ResponseWriter, r *http.Request) {
	a.monitor.mu.Lock()
	defer a.monitor.mu.Unlock()
	var req struct {
		DeepSeekAPIKey *string `json:"deepseekApiKey"`
		RefreshSeconds *int    `json:"refreshSeconds"`
	}
	if !decode(w, r, &req) {
		return
	}
	if req.DeepSeekAPIKey != nil {
		a.monitor.board.Settings.DeepSeekAPIKey = strings.TrimSpace(*req.DeepSeekAPIKey)
		for i := range a.monitor.board.Widgets {
			widget := &a.monitor.board.Widgets[i]
			if widget.Kind == "deepseek_balance" && widget.Source != nil && widget.Source.Type == "http" {
				source := *widget.Source
				source.Token = a.monitor.board.Settings.DeepSeekAPIKey
				widget.Source = &source
				delete(a.monitor.attempts, widget.ID)
			}
		}
	}
	if req.RefreshSeconds != nil {
		if *req.RefreshSeconds < 3 || *req.RefreshSeconds > 3600 {
			fail(w, 400, "刷新间隔需在 3 至 3600 秒之间")
			return
		}
		a.monitor.board.Settings.RefreshSeconds = *req.RefreshSeconds
	}
	if err := a.monitor.persist(); err != nil {
		fail(w, 500, "保存监控设置失败: "+err.Error())
		return
	}
	board := a.monitor.refreshLocked(true)
	reply(w, 200, board)
}
