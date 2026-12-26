package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// A source is independent of the widget's visual template.
type MonitorSource struct {
	Type            string            `json:"type"`
	Command         string            `json:"command,omitempty"`
	Workdir         string            `json:"workdir,omitempty"`
	BaseURL         string            `json:"baseUrl,omitempty"`
	Path            string            `json:"path,omitempty"`
	Method          string            `json:"method,omitempty"`
	Headers         map[string]string `json:"headers,omitempty"`
	Body            string            `json:"body,omitempty"`
	Token           string            `json:"token,omitempty"`
	HasToken        bool              `json:"hasToken,omitempty"`
	ClearToken      bool              `json:"clearToken,omitempty"`
	Format          string            `json:"format,omitempty"`
	JSONPath        string            `json:"jsonPath,omitempty"`
	IntervalSeconds int               `json:"intervalSeconds"`
	TimeoutSeconds  int               `json:"timeoutSeconds"`
}

func prepareSource(s MonitorSource, old *MonitorSource) (MonitorSource, error) {
	if s.IntervalSeconds == 0 {
		s.IntervalSeconds = 10
	}
	if s.TimeoutSeconds == 0 {
		s.TimeoutSeconds = 5
	}
	if s.IntervalSeconds < 3 || s.IntervalSeconds > 86400 {
		return s, errors.New("采样间隔需为 3–86400 秒")
	}
	if s.TimeoutSeconds < 1 || s.TimeoutSeconds > 20 {
		return s, errors.New("超时需为 1–20 秒")
	}
	if s.Format == "" {
		s.Format = "number"
	}
	if s.Format != "number" && s.Format != "json" {
		return s, errors.New("输出格式需为 number 或 json")
	}
	switch s.Type {
	case "bash":
		if strings.TrimSpace(s.Command) == "" {
			return s, errors.New("请输入 Bash 命令")
		}
		if s.Workdir != "" {
			info, err := os.Stat(s.Workdir)
			if err != nil || !info.IsDir() {
				return s, errors.New("工作目录不存在")
			}
		}
	case "http":
		u, err := url.Parse(s.BaseURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
			return s, errors.New("Base URL 需为不含账号密码的 HTTP(S) 地址")
		}
		p, err := url.Parse(s.Path)
		if err != nil || p.IsAbs() || p.Host != "" {
			return s, errors.New("API 路径需为相对路径")
		}
		if s.Method == "" {
			s.Method = "GET"
		}
		if s.Method != "GET" && s.Method != "POST" {
			return s, errors.New("HTTP 方法支持 GET 或 POST")
		}
	case "manual", "unconfigured":
	default:
		return s, errors.New("不支持的信源类型")
	}
	headers := map[string]string{}
	for k, v := range s.Headers {
		headers[k] = v
	}
	s.Headers = headers
	if old != nil {
		if s.Token == "" && !s.ClearToken {
			s.Token = old.Token
		}
		for k, v := range s.Headers {
			if v == "••••" {
				s.Headers[k] = old.Headers[k]
			}
		}
	}
	if s.ClearToken {
		s.Token = ""
	}
	s.HasToken = s.Token != ""
	s.ClearToken = false
	return s, nil
}

// 采集脚本放在项目 scripts/ 目录；数据目录可自定义，因此按需回退到当前目录。
func monitorScriptPath(dataRoot, name string) string {
	primary := filepath.Join(filepath.Dir(dataRoot), "scripts", name)
	for _, candidate := range []string{primary, filepath.Join("scripts", name)} {
		abs, err := filepath.Abs(candidate)
		if err != nil {
			continue
		}
		if info, err := os.Stat(abs); err == nil && !info.IsDir() {
			return abs
		}
	}
	if abs, err := filepath.Abs(primary); err == nil {
		return abs
	}
	return primary
}

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

func defaultSource(kind, dataRoot string) *MonitorSource {
	s := &MonitorSource{Type: "unconfigured", Format: "number", IntervalSeconds: 10, TimeoutSeconds: 5}
	switch kind {
	case "deepseek_balance":
		s.Type = "http"
		s.BaseURL = "https://api.deepseek.com"
		s.Path = "/user/balance"
		s.Method = "GET"
		s.Format = "json"
		s.JSONPath = "balance_infos.0.total_balance"
		s.IntervalSeconds = 60
	case "cpu_usage", "mem_usage", "disk_usage":
		// 本机使用率由 scripts/host-metrics.sh 采集，避免在配置里重复长命令。
		s.Type = "bash"
		s.Command = "/bin/bash " + shellQuote(monitorScriptPath(dataRoot, "host-metrics.sh")) + " " + strings.TrimSuffix(kind, "_usage")
		s.IntervalSeconds = 60
		if kind == "disk_usage" {
			s.IntervalSeconds = 120
		}
	case "int_disk_temp", "ext_disk_temp":
		s.Type = "bash"
		s.Format = "json"
		s.JSONPath = "temperature.current"
		dev := "/dev/disk0"
		if kind == "ext_disk_temp" {
			dev = "$(diskutil list external physical | awk '$1 ~ /dev/ {print $1; exit}')"
		}
		s.Command = "smartctl -a -j " + dev
	case "mac_temp":
		s.Type = "bash"
		s.Command = "osx-cpu-temp -c | awk '$1 ~ /^[0-9]+([.][0-9]+)?$/ && $1 > 0 {print $1; found=1; exit} END {if (!found) exit 1}'"
	case "mac_fan":
		// Requires a tool that reports actual RPM for this machine's SMC keys.

	case "mac_power", "ext_disk_power":
		// No portable, reliable power sensor exists. Require a real user-provided source.
	}
	return s
}

func (ms *MonitorStore) migrateSources() {
	ms.attempts = map[string]time.Time{}
	for i := range ms.board.Widgets {
		w := &ms.board.Widgets[i]
		if w.Source != nil {
			continue
		}
		w.Source = defaultSource(w.Kind, ms.root)
		if w.Kind == "deepseek_balance" {
			w.Source.Token = ms.board.Settings.DeepSeekAPIKey
		}
		if w.Meta["custom"] == "true" && w.ManualValue != nil {
			w.Source.Type = "manual"
		} else {
			w.ManualValue = nil
			w.Value = 0
			w.History = nil
			w.Updated = ""
		}
		w.SourceMode = w.Source.Type
		if w.Source.Type == "unconfigured" {
			w.Status = "unconfigured"
		} else if w.Updated == "" {
			w.Status = "pending"
		}
		meta := map[string]string{}
		for _, key := range []string{"custom", "width", "height", "span", "chart", "x", "y"} {
			if v := w.Meta[key]; v != "" {
				meta[key] = v
			}
		}
		w.Meta = meta
	}
}

func (ms *MonitorStore) publicBoard() MonitorBoard {
	out := ms.board
	out.Settings.DeepSeekAPIKey = ""
	out.Widgets = append([]MonitorWidget{}, ms.board.Widgets...)
	for i := range out.Widgets {
		w := &out.Widgets[i]
		if w.Source == nil {
			continue
		}
		s := *w.Source
		s.HasToken = s.Token != ""
		s.Token = ""
		s.Headers = map[string]string{}
		for k, v := range w.Source.Headers {
			lower := strings.ToLower(k)
			if strings.Contains(lower, "authorization") || strings.Contains(lower, "cookie") || strings.Contains(lower, "key") || strings.Contains(lower, "token") || strings.Contains(lower, "secret") {
				s.Headers[k] = "••••"
			} else {
				s.Headers[k] = v
			}
		}
		w.Source = &s
	}
	return out
}

const monitorOutputLimit = 1024 * 1024

// Bound stdout and stderr without allowing a subprocess to grow memory indefinitely.
type limitedMonitorOutput struct {
	bytes.Buffer
	exceeded bool
}

func (b *limitedMonitorOutput) Write(p []byte) (int, error) {
	n := len(p)
	remaining := monitorOutputLimit - b.Len()
	if len(p) > remaining {
		b.exceeded = true
		p = p[:remaining]
	}
	_, _ = b.Buffer.Write(p)
	return n, nil
}

func collectMonitorSource(ctx context.Context, s MonitorSource) (float64, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Duration(s.TimeoutSeconds)*time.Second)
	defer cancel()
	var data []byte
	switch s.Type {
	case "bash":
		cmd := exec.CommandContext(ctx, "/bin/bash", "-o", "pipefail", "-c", s.Command)
		cmd.Dir = s.Workdir
		cmd.Env = append(os.Environ(), "PATH="+os.Getenv("PATH")+":/opt/homebrew/bin:/usr/local/bin")
		cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
		cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
		cmd.WaitDelay = 100 * time.Millisecond
		var out, stderr limitedMonitorOutput
		cmd.Stdout = &out
		cmd.Stderr = &stderr
		err := cmd.Run()
		if ctx.Err() != nil {
			return 0, errors.New("Bash 采集超时")
		}
		if err != nil {
			return 0, fmt.Errorf("Bash 执行失败（%v）；请在本机检查命令及依赖", err)
		}
		if out.exceeded {
			return 0, errors.New("命令输出超过 1 MiB")
		}
		data = out.Bytes()
	case "http":
		endpoint := strings.TrimRight(s.BaseURL, "/") + "/" + strings.TrimLeft(s.Path, "/")
		req, err := http.NewRequestWithContext(ctx, s.Method, endpoint, strings.NewReader(func() string {
			if s.Method == "POST" {
				return s.Body
			}
			return ""
		}()))
		if err != nil {
			return 0, errors.New("HTTP 请求配置无效")
		}
		for k, v := range s.Headers {
			req.Header.Set(k, v)
		}
		if s.Token != "" {
			req.Header.Set("Authorization", "Bearer "+s.Token)
		}
		client := &http.Client{Timeout: time.Duration(s.TimeoutSeconds) * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error { return http.ErrUseLastResponse }}
		res, err := client.Do(req)
		if err != nil {
			return 0, errors.New("HTTP 请求失败或超时，请检查地址、网络与认证")
		}
		defer res.Body.Close()
		if res.StatusCode < 200 || res.StatusCode >= 300 {
			return 0, fmt.Errorf("HTTP 返回 %d", res.StatusCode)
		}
		data, err = io.ReadAll(io.LimitReader(res.Body, monitorOutputLimit+1))
		if err != nil {
			return 0, errors.New("无法读取 HTTP 响应")
		}
		if len(data) > monitorOutputLimit {
			return 0, errors.New("HTTP 响应超过 1 MiB")
		}
	case "unconfigured":
		return 0, errors.New("待配置信源：请编辑 Bash 命令或 HTTP API")
	default:
		return 0, errors.New("此信源不支持自动采集")
	}
	return parseMonitorValue(data, s.Format, s.JSONPath)
}

func parseMonitorValue(data []byte, format, path string) (float64, error) {
	text := strings.TrimSpace(string(data))
	if format == "json" {
		var value any
		dec := json.NewDecoder(strings.NewReader(text))
		dec.UseNumber()
		if dec.Decode(&value) != nil {
			return 0, errors.New("响应不是有效 JSON")
		}
		var extra any
		if dec.Decode(&extra) != io.EOF {
			return 0, errors.New("响应包含多个 JSON 值")
		}
		path = strings.TrimPrefix(strings.TrimPrefix(path, "$"), ".")
		path = strings.ReplaceAll(strings.ReplaceAll(path, "[", "."), "]", "")
		if path != "" {
			for _, part := range strings.Split(path, ".") {
				switch x := value.(type) {
				case map[string]any:
					value = x[part]
				case []any:
					index, err := strconv.Atoi(part)
					if err != nil || index < 0 || index >= len(x) {
						return 0, errors.New("JSON 数组路径不存在")
					}
					value = x[index]
				default:
					return 0, errors.New("JSON 字段路径不存在")
				}
			}
		}
		switch v := value.(type) {
		case json.Number:
			text = string(v)
		case string:
			text = v
		default:
			return 0, errors.New("JSON 字段不是数值")
		}
	}
	v, err := strconv.ParseFloat(strings.TrimSpace(text), 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0, errors.New("采集结果需为有限数值，请检查输出格式和字段路径")
	}
	return v, nil
}

func (ms *MonitorStore) collectSources(force bool) {
	if ms.attempts == nil {
		ms.attempts = map[string]time.Time{}
	}
	var wg sync.WaitGroup
	slots := make(chan struct{}, 4)
	for i := range ms.board.Widgets {
		w := &ms.board.Widgets[i]
		if w.Source == nil {
			continue
		}
		w.SourceMode = w.Source.Type
		if ms.SkipProbes {
			continue
		}
		interval := w.Source.IntervalSeconds
		if interval == 0 {
			interval = ms.board.Settings.RefreshSeconds
		}
		if !force && time.Since(ms.attempts[w.ID]) < time.Duration(interval)*time.Second {
			continue
		}
		ms.attempts[w.ID] = time.Now()
		wg.Add(1)
		go func(w *MonitorWidget) {
			defer wg.Done()
			slots <- struct{}{}
			defer func() { <-slots }()
			w.LastAttempt = now()
			var value float64
			var err error
			source := *w.Source

			if source.Type == "manual" && w.ManualValue != nil {
				value = *w.ManualValue
			} else {
				value, err = collectMonitorSource(context.Background(), source)
			}
			if err != nil {
				w.LastError = err.Error()
				w.Status = "error"
				if source.Type == "unconfigured" {
					w.Status = "unconfigured"
				}
				return
			}
			w.LastError = ""
			w.Value = value
			w.Updated = now()
			w.History = appendHistory(w.History, value)
			w.Status = computeWidgetStatus(*w)
		}(w)
	}
	wg.Wait()
}

func sameMonitorSource(a, b *MonitorSource) bool { return reflect.DeepEqual(a, b) }

// Collect without holding the board mutex, so slow endpoints never block editing.
func (ms *MonitorStore) collectCycle(force bool) {
	if !ms.collectMu.TryLock() {
		return
	}
	defer ms.collectMu.Unlock()
	ms.mu.Lock()
	if ms.SkipProbes {
		ms.mu.Unlock()
		return
	}
	if ms.attempts == nil {
		ms.attempts = map[string]time.Time{}
	}
	pending := MonitorStore{attempts: map[string]time.Time{}, board: MonitorBoard{Settings: ms.board.Settings}}
	expected := map[string]MonitorWidget{}
	for _, w := range ms.board.Widgets {
		if w.Source == nil || (ms.skipDefaultSources && w.Meta["custom"] != "true") {
			continue
		}
		interval := w.Source.IntervalSeconds
		if interval == 0 {
			interval = ms.board.Settings.RefreshSeconds
		}
		if !force && time.Since(ms.attempts[w.ID]) < time.Duration(interval)*time.Second {
			continue
		}
		ms.attempts[w.ID] = time.Now()
		expected[w.ID] = w
		pending.board.Widgets = append(pending.board.Widgets, w)
	}
	ms.mu.Unlock()
	if len(pending.board.Widgets) == 0 {
		return
	}
	pending.collectSources(true)
	ms.mu.Lock()
	defer ms.mu.Unlock()
	var samples []HistoryPoint
	stamp := time.Now().UnixMilli()
	for _, result := range pending.board.Widgets {
		for i := range ms.board.Widgets {
			w := &ms.board.Widgets[i]
			old := expected[result.ID]
			if w.ID != result.ID || !sameMonitorSource(w.Source, old.Source) || !reflect.DeepEqual(w.ManualValue, old.ManualValue) {
				continue
			}
			w.Value = result.Value
			w.History = result.History
			w.Updated = result.Updated
			w.LastAttempt = result.LastAttempt
			w.LastError = result.LastError
			w.SourceMode = result.SourceMode
			if result.LastError != "" {
				w.Status = result.Status
				if result.Status == "error" && result.LastAttempt != old.LastAttempt {
					samples = append(samples, HistoryPoint{T: stamp, ID: w.ID, S: "error"})
				}
			} else {
				w.Status = computeWidgetStatus(*w)
				if result.Updated != old.Updated {
					samples = append(samples, HistoryPoint{T: stamp, ID: w.ID, V: w.Value, S: sampleStatus(*w, w.Value)})
				}
			}
		}
	}
	if err := ms.persist(); err != nil {
		log.Printf("保存监控采样失败: %v", err)
		return
	}
	if err := ms.history.Append(samples); err != nil {
		log.Printf("写入监控历史失败: %v", err)
	}
}

// Collection continues even when the monitoring page is closed.
func (ms *MonitorStore) runSources(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	compact := time.NewTicker(10 * time.Minute)
	defer compact.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			ms.collectCycle(false)
		case <-compact.C:
			if err := ms.history.Compact(time.Now()); err != nil {
				log.Printf("整理监控历史失败: %v", err)
			}
		}
	}
}

func (a *App) monitorTestSource(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Source   MonitorSource `json:"source"`
		WidgetID string        `json:"widgetId"`
	}
	if !decode(w, r, &req) {
		return
	}
	a.monitor.mu.Lock()
	var old *MonitorSource
	for _, widget := range a.monitor.board.Widgets {
		if widget.ID == req.WidgetID {
			old = widget.Source
		}
	}
	source, err := prepareSource(req.Source, old)

	a.monitor.mu.Unlock()
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	start := time.Now()
	value, err := collectMonitorSource(r.Context(), source)
	if err != nil {
		fail(w, 422, err.Error())
		return
	}
	reply(w, 200, map[string]any{"value": value, "durationMs": time.Since(start).Milliseconds(), "collectedAt": now()})
}
