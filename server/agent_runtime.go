package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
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
		{"deepseek", "DeepSeek Harness", "dsh"},
		{"doubao", "Doubao CLI", "doubao"},
		{"hermes", "Hermes Agent", "hermes-agent"},
	}
	probes := make([]RuntimeProbe, 0, len(specs))
	for _, s := range specs {
		var path string
		if s.id == "deepseek" {
			path = h.detectHarness().path
		} else {
			path, _ = lookupCLI(s.bin)
		}
		probes = append(probes, RuntimeProbe{ID: s.id, Name: s.name, Command: s.bin, Installed: path != "", Path: path})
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
	return h.runCLIWithInput(ctx, dir, nil, name, args...)
}

// Only a runner that actually started a process may label the turn as CLI.
// Keep command lines, paths and environment values out of the activity log.
type agentRunTraceKey struct{}

func (h *AgentHub) runCLIWithInput(ctx context.Context, dir string, input io.Reader, name string, args ...string) (string, error) {
	bin, err := lookupCLI(name)
	if err != nil {
		return "", err
	}
	var cmd *exec.Cmd
	if h.botMode {
		cmd = managedServiceCommandContext(ctx, bin, args...)
	} else {
		cmd = exec.CommandContext(ctx, bin, args...)
		cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
		cmd.Cancel = func() error {
			err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
			if err == syscall.ESRCH {
				return os.ErrProcessDone
			}
			return err
		}
		cmd.WaitDelay = 2 * time.Second
	}
	cmd.Dir = dir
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
	env := cmd.Environ()
	cmd.Env = []string{}
	for _, pair := range env {
		if strings.HasPrefix(pair, "MWS_SMTP_") || strings.HasPrefix(pair, "MWS_COLLAB_") {
			continue
		}
		if ctx.Value(restrictedRunKey{}) == true {
			key, _, _ := strings.Cut(pair, "=")
			switch key {
			case "PATH", "LANG", "LC_ALL", "LC_CTYPE", "USER", "HOME", "TMPDIR", "SHELL", "TERM", "CODEX_HOME", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR":
			default:
				continue
			}
		}
		cmd.Env = append(cmd.Env, pair)
	}
	cmd.Stdin = input
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &limitedWriter{w: &stdout, n: agentOutputLimit}, &limitedWriter{w: &stderr, n: 8 << 10}
	err = cmd.Run()
	if trace, _ := ctx.Value(agentRunTraceKey{}).(*AgentTrace); trace != nil && cmd.Process != nil {
		trace.Execution = "cli"
		if config, ok := ctx.Value(memberRuntimeContextKey{}).(Agent); ok && config.RuntimeCommand != "" {
			trace.Execution = "custom"
		}
		if trace.Runtime == "codex" {
			images, _ := ctx.Value(agentImagePathsKey{}).([]string)
			trace.ImageCount = len(images)
		}
	}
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
		return h.runHarness(ctx, dir, ag, prompt)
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
		sandbox := "read-only"
		if room, ok := ctx.Value(botWorkerKey{}).(AgentChannel); ok && h.botMode && ctx.Value(restrictedRunKey{}) != true {
			if !standardBotRuntime(ag) || dir != room.WorkspacePath || room.DMAgent != ag.ID || room.Archived {
				return "", errWorkerUnavailable
			}
			if err := h.verifyBotWorker(ctx, room); err != nil {
				return "", err
			}
			sandbox = "workspace-write"
		}
		args := []string{"exec", "--skip-git-repo-check", "--sandbox", sandbox, "--color", "never", "-o", f.Name()}
		if sandbox == "workspace-write" {
			args = append(args, "--ephemeral", "--ignore-user-config", "--ignore-rules", "--disable", "hooks", "--disable", "plugins", "--disable", "apps", "-c", "mcp_servers={}", "-c", "sandbox_workspace_write.network_access=false", "-c", "web_search=\"disabled\"")
		}
		if ctx.Value(restrictedRunKey{}) == true {
			args = append(args, "--ephemeral", "--ignore-user-config", "--ignore-rules", "-c", "web_search=\"disabled\"", "-c", "project_doc_max_bytes=0", "-c", "mcp_servers={}")
			for _, feature := range []string{"shell_tool", "unified_exec", "apps", "hooks", "plugins", "multi_agent", "view_image", "image_generation", "memories"} {
				args = append(args, "--disable", feature)
			}
		}
		images, _ := ctx.Value(agentImagePathsKey{}).([]string)
		for _, image := range images {
			args = append(args, "--image", image)
		}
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
		var out string
		if ag.RuntimeCommand != "" {
			args = append(args, prompt)
			command, err := splitRuntimeCommand(ag.RuntimeCommand)
			if err != nil {
				return "", err
			}
			out, err = h.runCLIIn(ctx, dir, command[0], append(command[1:], args...)...)
		} else {
			// Keep the full DM or task transcript off the process command
			// line. Explicit stdin also avoids the OS per-argument size limit.
			out, err = h.runCLIWithInput(ctx, dir, strings.NewReader(prompt), "codex", append(args, "-")...)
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
	if ctx.Value(restrictedRunKey{}) == true {
		if ag.Runtime != "codex" {
			return "", fmt.Errorf("文字协作仅支持 Codex CLI")
		}
		dir, e := os.MkdirTemp("", "mws-text-*")
		if e != nil {
			return "", e
		}
		defer os.RemoveAll(dir)
		ag.RuntimeCommand = ""
		ag.Env = nil
		return h.runRealIn(ctx, ag, prompt, dir)
	}
	if _, worker := ctx.Value(botWorkerKey{}).(AgentChannel); worker && !standardBotRuntime(ag) {
		return "", errWorkerUnavailable
	}
	dir := h.Workdir
	if path, _ := ctx.Value(channelWorkspaceKey{}).(string); path != "" {
		workspace, err := resolveChannelWorkspace(path)
		if err != nil {
			return "", err
		}
		dir = workspace.dir
	} else if h.botMode {
		home, err := h.botHome(ag)
		if err != nil {
			return "", err
		}
		dir = home
	}
	return h.runRealIn(ctx, ag, prompt, dir)
}

// MockAgentRunner is a deterministic offline runtime for tests and demos.
// "交接 @x" in the request triggers a handoff, "记住" writes memory and
// "需审批" asks for approval.
func MockAgentRunner(ctx context.Context, ag Agent, prompt string) (string, error) {
	if trace, _ := ctx.Value(agentRunTraceKey{}).(*AgentTrace); trace != nil {
		trace.Execution, trace.Runtime, trace.Model, trace.Reasoning = "mock", "mock", "", ""
	}
	if ctx.Value(restrictedRunKey{}) == true && strings.HasPrefix(prompt, "只根据以下本地资料整理。") {
		if strings.Contains(prompt, "原 MEMORY.md：") {
			return `{"memory":"【模拟】偏好简明的任务进度说明。"}`, nil
		}
		return `{"suggestions":[{"title":"核对近期工作","description":"【模拟】检查还需要你确认的事项。"}]}`, nil
	}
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
