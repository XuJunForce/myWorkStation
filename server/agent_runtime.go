package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"syscall"
	"time"
)

var reANSI = regexp.MustCompile(`\x1b\[[0-9;?]*[A-Za-z]`)

func lookupCLI(name string) (string, error) {
	if p, err := exec.LookPath(name); err == nil {
		return p, nil
	}
	home, _ := os.UserHomeDir()
	dirs := []string{
		filepath.Join(home, ".local/bin"),
		filepath.Join(home, ".workbuddy/binaries/node/versions/22.22.2-6/bin"),
		"/opt/homebrew/bin",
		"/usr/local/bin",
	}
	if matches, err := filepath.Glob(filepath.Join(home, ".workbuddy/binaries/node/versions/*/bin")); err == nil {
		dirs = append(dirs, matches...)
	}
	for _, dir := range dirs {
		p := filepath.Join(dir, name)
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p, nil
		}
	}
	return "", fmt.Errorf("未找到命令 %s，请确认已安装并在 PATH 中", name)
}

func (h *AgentHub) computerInfoLocked() ComputerInfo {
	host, _ := os.Hostname()
	if host == "" {
		host = "本机"
	}
	specs := []struct {
		id, name, bin string
	}{
		{"claude", "Claude Code", "claude"},
		{"codex", "Codex CLI", "codex"},
		{"deepseek", "Built-in Pi (DeepSeek)", ""},
		{"doubao", "Doubao CLI", "doubao"},
		{"hermes", "Hermes Agent", "hermes-agent"},
	}
	probes := make([]RuntimeProbe, 0, len(specs))
	for _, s := range specs {
		if s.bin == "" {
			probes = append(probes, RuntimeProbe{ID: s.id, Name: s.name, Command: "Built-in HTTP Engine", Installed: true, Path: "builtin://deepseek-chat"})
			continue
		}
		p, err := lookupCLI(s.bin)
		probes = append(probes, RuntimeProbe{ID: s.id, Name: s.name, Command: s.bin, Installed: err == nil, Path: p})
	}
	return ComputerInfo{
		ID:                "local",
		Name:              firstNonEmpty(h.ws.ComputerName, host),
		Hostname:          host,
		Description:       h.ws.ComputerDescription,
		Slug:              strings.ToLower(regexp.MustCompile(`[^a-zA-Z0-9]+`).ReplaceAllString(host, "-")),
		OS:                runtime.GOOS,
		Version:           "computer v1.4.0",
		Status:            "connected",
		Workdir:           h.Workdir,
		DiskUsedPercent:   computerDiskUsedPercent(h.Workdir),
		MemoryUsedPercent: computerMemoryUsedPercent(),
		Created:           h.ws.ComputerCreated,
		DetectedRuntimes:  probes,
	}
}

func (h *AgentHub) runCLIIn(ctx context.Context, dir, name string, args ...string) (string, error) {
	bin, err := lookupCLI(name)
	if err != nil {
		return "", err
	}
	cmd := exec.CommandContext(ctx, bin, args...)
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		if err == syscall.ESRCH {
			return os.ErrProcessDone
		}
		return err
	}
	cmd.WaitDelay = 2 * time.Second
	if config, ok := ctx.Value(memberRuntimeContextKey{}).(Agent); ok && len(config.Env) > 0 {
		for _, pair := range cmd.Environ() {
			key, _, _ := strings.Cut(pair, "=")
			if _, overridden := config.Env[key]; !overridden {
				cmd.Env = append(cmd.Env, pair)
			}
		}
		for key, value := range config.Env {
			cmd.Env = append(cmd.Env, key+"="+value)
		}
	}
	cmd.Stdin = nil
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &limitedWriter{w: &stdout, n: agentOutputLimit}, &limitedWriter{w: &stderr, n: 8 << 10}
	err = cmd.Run()
	out := strings.TrimSpace(reANSI.ReplaceAllString(stdout.String(), ""))
	if ctx.Err() == context.DeadlineExceeded {
		return "", fmt.Errorf("%s 运行超过 %v 已终止", name, agentCLITimeout)
	}
	if err != nil {
		msg := clip(reANSI.ReplaceAllString(stderr.String(), ""), 400)
		if msg == "" {
			msg = err.Error()
		}
		return "", fmt.Errorf("%s 退出异常：%s", name, msg)
	}
	return out, nil
}

func (h *AgentHub) runCLI(ctx context.Context, name string, args ...string) (string, error) {
	return h.runCLIIn(ctx, h.Workdir, name, args...)
}

type limitedWriter struct {
	w io.Writer
	n int
}

func (l *limitedWriter) Write(p []byte) (int, error) {
	total := len(p)
	if l.n <= 0 {
		return total, nil
	}
	if len(p) > l.n {
		p = p[:l.n]
	}
	k, err := l.w.Write(p)
	l.n -= k
	if err != nil {
		return k, err
	}
	return total, nil
}

func (h *AgentHub) runRealIn(ctx context.Context, ag Agent, prompt, dir string) (string, error) {
	ctx = context.WithValue(ctx, memberRuntimeContextKey{}, ag)
	switch ag.Runtime {
	case "deepseek":
		return h.runDeepSeek(ctx, prompt)
	case "claude":
		ag.Model = normalizeRuntimeModel(ag.Runtime, ag.Model)
		args := []string{"-p", prompt, "--output-format", "text"}
		if ag.Model != "" {
			args = append(args, "--model", ag.Model)
		}
		if ag.Reasoning != "" {
			args = append(args, "--effort", ag.Reasoning)
		}
		args = append(args, "--settings", fmt.Sprintf(`{"fastMode":%t}`, ag.FastMode))
		if ag.RuntimeCommand != "" {
			command, err := splitRuntimeCommand(ag.RuntimeCommand)
			if err != nil {
				return "", err
			}
			return h.runCLIIn(ctx, dir, command[0], append(command[1:], args...)...)
		}
		return h.runCLIIn(ctx, dir, "claude", args...)
	case "codex":
		ag.Model = normalizeRuntimeModel(ag.Runtime, ag.Model)
		f, err := os.CreateTemp("", "mws-codex-*.txt")
		if err != nil {
			return "", err
		}
		f.Close()
		defer os.Remove(f.Name())
		args := []string{"exec", "--skip-git-repo-check", "--sandbox", "read-only", "--color", "never", "-o", f.Name()}
		if ag.Model != "" {
			args = append(args, "--model", ag.Model)
		}
		if ag.Reasoning != "" {
			args = append(args, "-c", fmt.Sprintf("model_reasoning_effort=%q", ag.Reasoning))
		}
		if ag.FastMode {
			args = append(args, "-c", `features.fast_mode=true`, "-c", `service_tier="fast"`)
		} else {
			args = append(args, "-c", `service_tier="default"`)
		}
		args = append(args, prompt)
		var out string
		if ag.RuntimeCommand != "" {
			command, err := splitRuntimeCommand(ag.RuntimeCommand)
			if err != nil {
				return "", err
			}
			out, err = h.runCLIIn(ctx, dir, command[0], append(command[1:], args...)...)
		} else {
			out, err = h.runCLIIn(ctx, dir, "codex", args...)
		}
		if err != nil {
			return "", err
		}
		if last, e := os.ReadFile(f.Name()); e == nil && strings.TrimSpace(string(last)) != "" {
			return strings.TrimSpace(string(last)), nil
		}
		return out, nil
	case "doubao":
		args := []string{"-p", prompt, "--permission-mode", "ask_always", "-C", dir}
		if model := normalizeRuntimeModel(ag.Runtime, ag.Model); model != "" {
			args = append(args, "--model", model)
		}
		if ag.Reasoning != "" {
			args = append(args, "--effort", ag.Reasoning)
		}
		if ag.RuntimeCommand != "" {
			command, err := splitRuntimeCommand(ag.RuntimeCommand)
			if err != nil {
				return "", err
			}
			return h.runCLIIn(ctx, dir, command[0], append(command[1:], args...)...)
		}
		return h.runCLIIn(ctx, dir, "doubao", args...)
	case "hermes":
		args := []string{"--query", prompt}
		if model := normalizeRuntimeModel(ag.Runtime, ag.Model); model != "" {
			args = append(args, "--model", model)
		}
		if ag.RuntimeCommand != "" {
			command, err := splitRuntimeCommand(ag.RuntimeCommand)
			if err != nil {
				return "", err
			}
			return h.runCLIIn(ctx, dir, command[0], append(command[1:], args...)...)
		}
		return h.runCLIIn(ctx, dir, "hermes-agent", args...)
	}
	return "", fmt.Errorf("未知运行时 %q", ag.Runtime)
}

func (h *AgentHub) runReal(ctx context.Context, ag Agent, prompt string) (string, error) {
	dir := h.Workdir
	if path, _ := ctx.Value(channelWorkspaceKey{}).(string); path != "" {
		workspace, err := resolveChannelWorkspace(path)
		if err != nil {
			return "", err
		}
		dir = workspace.dir
	}
	return h.runRealIn(ctx, ag, prompt, dir)
}

func (h *AgentHub) runDeepSeek(ctx context.Context, prompt string) (string, error) {
	key := ""
	if h.DeepSeekKey != nil {
		key = h.DeepSeekKey()
	}
	if key == "" {
		return "", errors.New("未配置 DeepSeek API Key，请在「数据监控 → 设置」中填写")
	}
	model := "deepseek-chat"
	if config, ok := ctx.Value(memberRuntimeContextKey{}).(Agent); ok && normalizeRuntimeModel(config.Runtime, config.Model) != "" {
		model = normalizeRuntimeModel(config.Runtime, config.Model)
	}
	body, _ := json.Marshal(map[string]any{
		"model":    model,
		"messages": []map[string]string{{"role": "user", "content": prompt}},
		"stream":   false,
	})
	req, err := http.NewRequestWithContext(ctx, "POST", "https://api.deepseek.com/chat/completions", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", errors.New("连接 DeepSeek 接口失败")
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("DeepSeek API 返回 %d：%s", resp.StatusCode, clip(string(raw), 200))
	}
	var parsed struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if json.Unmarshal(raw, &parsed) != nil || len(parsed.Choices) == 0 {
		return "", errors.New("解析 DeepSeek 响应失败")
	}
	return parsed.Choices[0].Message.Content, nil
}

// MockAgentRunner is a deterministic offline runtime for tests and demos.
// "交接 @x" in the request triggers a handoff, "记住" writes memory and
// "需审批" asks for approval.
func MockAgentRunner(ctx context.Context, ag Agent, prompt string) (string, error) {
	req := prompt
	if i := strings.LastIndex(prompt, "本次请求："); i >= 0 {
		req = prompt[i+len("本次请求："):]
		if k := strings.Index(req, "\n协作协议"); k >= 0 {
			req = req[:k]
		}
	}
	req = strings.TrimSpace(req)
	out := fmt.Sprintf("【模拟 %s】已处理：%s", ag.Name, clip(req, 60))
	if m := regexp.MustCompile(`交接\s*@([A-Za-z0-9_\-]+)`).FindStringSubmatch(req); m != nil && !strings.Contains(req, "交接给你") && !strings.HasPrefix(req, "作为协作者") && m[1] != ag.Handle {
		out += fmt.Sprintf("\nHANDOFF: @%s 这部分更适合由对方处理", m[1])
	}
	if strings.Contains(req, "记住") {
		out += "\nMEMORY: 用户偏好：" + clip(req, 120)
	}
	if strings.Contains(req, "提醒我") || strings.Contains(strings.ToLower(req), "remind me") {
		out += "\nREMINDER: " + clip(req, 50)
	}
	if strings.Contains(req, "需审批") {
		out += "\nAPPROVAL: 涉及修改，需要人工确认"
	}
	if strings.Contains(req, "模拟失败") {
		return "", errors.New("模拟运行失败")
	}
	select {
	case <-time.After(120 * time.Millisecond):
	case <-ctx.Done():
		return "", ctx.Err()
	}
	return out + "\nSTATUS: done", nil
}
