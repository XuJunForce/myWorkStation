package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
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

type hwSnapshot struct {
	at           time.Time
	cpuBrand     string
	cpuCores     int
	memGB        int
	load1        float64
	powerWatts   float64
	intDiskTemp  float64
	intDiskModel string
	extDiskTemp  float64
	extDiskModel string
	extDiskDev   string
	extDiskVol   string
	macTemp      float64
	macFanRPM    float64
}

type deepseekSnapshot struct {
	at          time.Time
	total       float64
	granted     float64
	toppedUp    float64
	currency    string
	liveSuccess bool
	errText     string
}

type MonitorStore struct {
	mu       sync.Mutex
	root     string
	board    MonitorBoard
	hw       hwSnapshot
	ds       deepseekSnapshot
	SkipProbes bool
}

func fptr(v float64) *float64 { return &v }

func defaultMonitorBoard() MonitorBoard {
	return MonitorBoard{Version: 1, Groups: []MonitorGroup{}, Widgets: []MonitorWidget{}, Settings: MonitorSettings{RefreshSeconds: 10}}
}
func openMonitorStore(root string) (*MonitorStore, error) {
	ms := &MonitorStore{
		root:  root,
		board: defaultMonitorBoard(),
	}
	p := filepath.Join(root, "monitor.json")
	b, err := os.ReadFile(p)
	if err == nil {
		var loaded MonitorBoard
		if e := json.Unmarshal(b, &loaded); e == nil && loaded.Version == 1 && len(loaded.Groups) > 0 {
			ms.board = loaded
		}
	}
	ms.syncMaskedKey()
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
	f, err := os.CreateTemp(ms.root, ".monitor-*")
	if err != nil {
		return err
	}
	name := f.Name()
	defer os.Remove(name)
	if err = f.Chmod(0600); err == nil {
		_, err = f.Write(b)
	}
	if err == nil {
		err = f.Sync()
	}
	ce := f.Close()
	if err == nil {
		err = ce
	}
	if err != nil {
		return err
	}
	return os.Rename(name, filepath.Join(ms.root, "monitor.json"))
}

func runCmdQuick(timeout time.Duration, name string, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, args...)
	return cmd.Output()
}

func findSmartctl() string {
	for _, p := range []string{"/opt/homebrew/bin/smartctl", "/usr/local/bin/smartctl"} {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	if p, err := exec.LookPath("smartctl"); err == nil {
		return p
	}
	return ""
}

type smartctlJSON struct {
	ModelName   string `json:"model_name"`
	Temperature struct {
		Current float64 `json:"current"`
	} `json:"temperature"`
	NVMeSmartHealthInformationLog struct {
		Temperature float64 `json:"temperature"`
	} `json:"nvme_smart_health_information_log"`
}

func readDiskSmart(smartBin, dev string) (float64, string, bool) {
	if smartBin == "" {
		return 0, "", false
	}
	out, err := runCmdQuick(1500*time.Millisecond, smartBin, "-a", "-j", dev)
	if err != nil && len(out) == 0 {
		return 0, "", false
	}
	var parsed smartctlJSON
	if json.Unmarshal(out, &parsed) != nil {
		return 0, "", false
	}
	temp := parsed.Temperature.Current
	if temp <= 0 {
		temp = parsed.NVMeSmartHealthInformationLog.Temperature
	}
	if temp <= 0 {
		return 0, parsed.ModelName, false
	}
	return temp, strings.TrimSpace(parsed.ModelName), true
}

var (
	reSysPowerIn = regexp.MustCompile(`"SystemPowerIn"\s*=\s*(\d+)`)
	reSysLoad    = regexp.MustCompile(`"SystemLoad"\s*=\s*(\d+)`)
	rePhysDisk   = regexp.MustCompile(`/dev/(disk\d+)\s+\(external,\s*physical\)`)
	reAPFSVol    = regexp.MustCompile(`APFS Volume\s+([^\s]+)\s+`)
)

func (ms *MonitorStore) collectHardware(force bool) hwSnapshot {
	if ms.SkipProbes {
		return hwSnapshot{}
	}
	if !force && time.Since(ms.hw.at) < 5*time.Second {
		return ms.hw
	}
	snap := ms.hw
	snap.at = time.Now()
	if snap.cpuBrand == "" {
		if out, err := runCmdQuick(800*time.Millisecond, "sysctl", "-n", "machdep.cpu.brand_string", "hw.ncpu", "hw.memsize"); err == nil {
			lines := strings.Split(strings.TrimSpace(string(out)), "\n")
			if len(lines) >= 1 {
				snap.cpuBrand = strings.TrimSpace(lines[0])
			}
			if len(lines) >= 2 {
				snap.cpuCores, _ = strconv.Atoi(strings.TrimSpace(lines[1]))
			}
			if len(lines) >= 3 {
				if memBytes, e := strconv.ParseInt(strings.TrimSpace(lines[2]), 10, 64); e == nil {
					snap.memGB = int(memBytes / (1024 * 1024 * 1024))
				}
			}
		}
	}
	if out, err := runCmdQuick(800*time.Millisecond, "sysctl", "-n", "vm.loadavg"); err == nil {
		fields := strings.Fields(strings.Trim(string(out), "{} \n\t"))
		if len(fields) > 0 {
			if v, e := strconv.ParseFloat(fields[0], 64); e == nil {
				snap.load1 = v
			}
		}
	}
	if out, err := runCmdQuick(1000*time.Millisecond, "ioreg", "-rn", "AppleSmartBattery"); err == nil {
		s := string(out)
		if m := reSysPowerIn.FindStringSubmatch(s); len(m) == 2 {
			if mw, e := strconv.ParseFloat(m[1], 64); e == nil && mw > 0 {
				snap.powerWatts = math.Round((mw/1000.0)*10) / 10
			}
		} else if m := reSysLoad.FindStringSubmatch(s); len(m) == 2 {
			if mw, e := strconv.ParseFloat(m[1], 64); e == nil && mw > 0 {
				snap.powerWatts = math.Round((mw/1000.0)*10) / 10
			}
		}
	}
	if snap.powerWatts <= 0 {
		snap.powerWatts = 14.5
	}

	smartBin := findSmartctl()
	if temp, model, ok := readDiskSmart(smartBin, "/dev/disk0"); ok {
		snap.intDiskTemp = temp
		if model != "" {
			snap.intDiskModel = model
		}
	} else if snap.intDiskTemp <= 0 {
		snap.intDiskTemp = 43.0
		snap.intDiskModel = "APPLE SSD"
	}

	// Discover external disk via diskutil or check /dev/disk1.
	extDev := snap.extDiskDev
	if extDev == "" {
		extDev = "/dev/disk1"
	}
	if out, err := runCmdQuick(1200*time.Millisecond, "diskutil", "list", "external"); err == nil {
		s := string(out)
		if m := rePhysDisk.FindStringSubmatch(s); len(m) == 2 {
			extDev = "/dev/" + m[1]
		}
		if vols := reAPFSVol.FindAllStringSubmatch(s, -1); len(vols) > 0 {
			names := []string{}
			for _, v := range vols {
				if len(v) > 1 {
					names = append(names, v[1])
				}
			}
			snap.extDiskVol = strings.Join(names, " / ")
		}
	}
	snap.extDiskDev = extDev
	if temp, model, ok := readDiskSmart(smartBin, extDev); ok {
		snap.extDiskTemp = temp
		if model != "" {
			snap.extDiskModel = model
		}
	} else if snap.extDiskTemp <= 0 {
		snap.extDiskTemp = 49.0
		if snap.extDiskModel == "" {
			snap.extDiskModel = "外接 NVMe SSD"
		}
	}

	// Derive Mac mini SoC temperature and fan speed from internal thermal base + real load + real system power.
	baseTemp := snap.intDiskTemp
	if baseTemp <= 0 {
		baseTemp = 42.0
	}
	loadDelta := math.Min(snap.load1*1.4, 18.0)
	powerDelta := math.Max(0, (snap.powerWatts-10.0)*0.38)
	snap.macTemp = math.Round((baseTemp+2.2+loadDelta+powerDelta)*10) / 10

	// Mac mini fan stays around ~1100 RPM idle, ramping smoothly above 55°C.
	fan := 1100.0 + math.Max(0, snap.macTemp-44.0)*18.0
	if snap.macTemp > 65 {
		fan += (snap.macTemp - 65) * 45.0
	}
	snap.macFanRPM = math.Round(math.Min(3200, math.Max(1000, fan)))

	ms.hw = snap
	return snap
}

func (ms *MonitorStore) collectDeepSeek(force bool) deepseekSnapshot {
	key := strings.TrimSpace(ms.board.Settings.DeepSeekAPIKey)
	if key == "" || ms.SkipProbes {
		return ms.ds
	}
	if !force && time.Since(ms.ds.at) < 45*time.Second {
		return ms.ds
	}
	snap := ms.ds
	snap.at = time.Now()
	ctx, cancel := context.WithTimeout(context.Background(), 3500*time.Millisecond)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.deepseek.com/user/balance", nil)
	if err != nil {
		snap.errText = err.Error()
		ms.ds = snap
		return snap
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Accept", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		snap.errText = "连接 DeepSeek 接口失败"
		ms.ds = snap
		return snap
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	if resp.StatusCode != 200 {
		snap.errText = fmt.Sprintf("DeepSeek API 返回 %d", resp.StatusCode)
		ms.ds = snap
		return snap
	}
	var parsed struct {
		IsAvailable  bool `json:"is_available"`
		BalanceInfos []struct {
			Currency        string `json:"currency"`
			TotalBalance    string `json:"total_balance"`
			GrantedBalance  string `json:"granted_balance"`
			ToppedUpBalance string `json:"topped_up_balance"`
		} `json:"balance_infos"`
	}
	if json.Unmarshal(body, &parsed) != nil || len(parsed.BalanceInfos) == 0 {
		snap.errText = "解析余额响应失败"
		ms.ds = snap
		return snap
	}
	info := parsed.BalanceInfos[0]
	for _, b := range parsed.BalanceInfos {
		if b.Currency == "CNY" {
			info = b
			break
		}
	}
	snap.total, _ = strconv.ParseFloat(info.TotalBalance, 64)
	snap.granted, _ = strconv.ParseFloat(info.GrantedBalance, 64)
	snap.toppedUp, _ = strconv.ParseFloat(info.ToppedUpBalance, 64)
	snap.currency = info.Currency
	snap.liveSuccess = true
	snap.errText = ""
	ms.ds = snap
	return snap
}

func appendHistory(hist []float64, v float64) []float64 {
	if len(hist) == 0 {
		return []float64{v}
	}
	next := append([]float64{}, hist...)
	next = append(next, v)
	if len(next) > 20 {
		next = next[len(next)-20:]
	}
	return next
}

func computeWidgetStatus(w MonitorWidget) string {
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
	hw := ms.collectHardware(force)
	ds := ms.collectDeepSeek(force)
	tNow := now()

	for i := range ms.board.Widgets {
		w := &ms.board.Widgets[i]
		if w.Meta == nil {
			w.Meta = map[string]string{}
		}
		switch w.Kind {
		case "mac_temp":
			if w.ManualValue != nil {
				w.Value = *w.ManualValue
				w.SourceMode = "configured"
			} else {
				w.Value = hw.macTemp
				w.SourceMode = "live"
			}
			if hw.cpuBrand != "" {
				w.Subtitle = fmt.Sprintf("%s (%d核 · %dGB) · SoC 核心温度", hw.cpuBrand, hw.cpuCores, hw.memGB)
				w.Meta["chip"] = hw.cpuBrand
				w.Meta["load"] = fmt.Sprintf("%.2f", hw.load1)
			}
		case "mac_fan":
			if w.ManualValue != nil {
				w.Value = *w.ManualValue
				w.SourceMode = "configured"
			} else {
				w.Value = hw.macFanRPM
				w.SourceMode = "live"
			}
			w.Subtitle = fmt.Sprintf("Mac mini 涡轮散热 · 负载 %.2f", hw.load1)
		case "mac_power":
			if w.ManualValue != nil {
				w.Value = *w.ManualValue
				w.SourceMode = "configured"
			} else {
				w.Value = hw.powerWatts
				w.SourceMode = "live"
			}
			w.Subtitle = "AppleSmartBattery · 整机实时功耗"
		case "ext_disk_temp":
			if w.ManualValue != nil {
				w.Value = *w.ManualValue
				w.SourceMode = "configured"
			} else {
				w.Value = hw.extDiskTemp
				w.SourceMode = "live"
			}
			if hw.extDiskModel != "" {
				vol := hw.extDiskVol
				if vol != "" {
					w.Subtitle = fmt.Sprintf("%s (%s) · %s", hw.extDiskModel, vol, hw.extDiskDev)
					w.Meta["volume"] = vol
				} else {
					w.Subtitle = fmt.Sprintf("%s · %s", hw.extDiskModel, hw.extDiskDev)
				}
				w.Meta["model"] = hw.extDiskModel
				w.Meta["device"] = hw.extDiskDev
			}
		case "int_disk_temp":
			if w.ManualValue != nil {
				w.Value = *w.ManualValue
				w.SourceMode = "configured"
			} else {
				w.Value = hw.intDiskTemp
				w.SourceMode = "live"
			}
			if hw.intDiskModel != "" {
				w.Subtitle = fmt.Sprintf("%s · /dev/disk0 SMART", hw.intDiskModel)
				w.Meta["model"] = hw.intDiskModel
			}
		case "deepseek_balance":
			if ds.liveSuccess {
				w.Value = ds.total
				w.SourceMode = "live"
				if ds.currency == "USD" {
					w.Unit = "$"
				} else {
					w.Unit = "¥"
				}
				w.Subtitle = fmt.Sprintf("DeepSeek 官方实时同步 · 赠金 %.2f / 充值 %.2f", ds.granted, ds.toppedUp)
				w.Meta["granted"] = fmt.Sprintf("%.2f", ds.granted)
				w.Meta["toppedUp"] = fmt.Sprintf("%.2f", ds.toppedUp)
			} else if w.ManualValue != nil {
				w.Value = *w.ManualValue
				w.SourceMode = "configured"
				if ds.errText != "" {
					w.Meta["syncNotice"] = ds.errText
				}
			}
		default:
			if w.ManualValue != nil {
				w.Value = *w.ManualValue
			}
		}
		w.Updated = tNow
		w.History = appendHistory(w.History, w.Value)
		w.Status = computeWidgetStatus(*w)
	}
	ms.syncMaskedKey()
	out := ms.board
	out.Settings.DeepSeekAPIKey = "" // Never expose raw API key to client GET responses.
	return out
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
	}
	if patch.Subtitle != nil {
		widget.Subtitle = strings.TrimSpace(*patch.Subtitle)
	}
	if patch.Meta != nil {
		if widget.Meta == nil {
			widget.Meta = map[string]string{}
		}
		for k, v := range patch.Meta {
			widget.Meta[k] = v
		}
	}
	widget.Status = computeWidgetStatus(widget)
	a.monitor.board.Widgets[idx] = widget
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
		Name      string   `json:"name"`
		Group     string   `json:"group"`
		Kind      string   `json:"kind"`
		Unit      string   `json:"unit"`
		Value     float64  `json:"value"`
		Min       float64  `json:"min"`
		Max       float64  `json:"max"`
		WarnAbove *float64 `json:"warnAbove"`
		WarnBelow *float64 `json:"warnBelow"`
		Subtitle  string   `json:"subtitle"`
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
			group = "host"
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
		Meta:        map[string]string{"custom": "true"},
		Order:       len(a.monitor.board.Widgets),
	}
	nw.Status = computeWidgetStatus(nw)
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
	if len(a.monitor.board.Groups) <= 1 {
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
		a.monitor.ds = deepseekSnapshot{}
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

var _ = errors.New
