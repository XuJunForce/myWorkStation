package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"
)

var secretInAgentError = regexp.MustCompile(`(?i)(bearer[ :]+|(?:api[_-]?key|password|token|secret|authorization)["']?[=: ]+["']?)[^\s"',;]+|(?:sk|ghp|xox[bap])[-_][a-z0-9_-]{10,}`)

func safeAgentError(raw string, ag Agent) string {
	for _, v := range ag.Env {
		if len(v) >= 4 {
			raw = strings.ReplaceAll(raw, v, "[已隐藏]")
		}
	}
	return clip(secretInAgentError.ReplaceAllString(reANSI.ReplaceAllString(raw, ""), "[已隐藏]"), 440)
}
func agentFailureHint(raw string) string {
	text := strings.ToLower(raw)
	for _, row := range []struct {
		hint    string
		reasons []string
	}{
		{"找不到运行时，请检查安装路径", []string{"not found", "未找到命令", "no such file", "executable file"}},
		{"登录已失效，请重新登录运行时", []string{"401", "unauthorized", "login", "authentication", "登录"}},
		{"模型用量受限，请检查额度或稍后再试", []string{"429", "rate limit", "quota", "usage limit", "额度"}},
		{"没有访问权限，请检查运行时权限", []string{"permission denied", "403", "权限"}},
		{"本轮超时，请稍后重试", []string{"超时", "deadline exceeded", "timeout", "运行超过"}},
		{"连接失败，请检查运行时和网络", []string{"connection", "unreachable", "network", "无法连接"}},
	} {
		for _, reason := range row.reasons {
			if strings.Contains(text, reason) {
				return row.hint
			}
		}
	}
	return "上次运行失败，打开动态查看原因"
}

// Only the two numeric account windows cross this API. Neither credentials nor
// account identity are read from disk or exposed in the workspace snapshot.
type quotaWindow struct {
	Used    int   `json:"usedPercent"`
	Minutes int   `json:"windowDurationMins"`
	Reset   int64 `json:"resetsAt"`
}
type accountQuota struct {
	Primary   *quotaWindow `json:"primary,omitempty"`
	Secondary *quotaWindow `json:"secondary,omitempty"`
	Checked   string       `json:"checked,omitempty"`
}
type codexQuotaCache struct {
	mu      sync.Mutex
	account accountQuota
	expires time.Time
}

func readCodexQuota(ctx context.Context) accountQuota {
	path, err := lookupCLI("codex")
	if err != nil {
		return accountQuota{}
	}
	cmd := exec.CommandContext(ctx, path, "app-server", "--listen", "stdio://")
	cmd.Dir = os.TempDir()
	cmd.WaitDelay = time.Second
	out, err := cmd.StdoutPipe()
	if err != nil {
		return accountQuota{}
	}
	in, err := cmd.StdinPipe()
	if err != nil {
		return accountQuota{}
	}
	if cmd.Start() != nil {
		return accountQuota{}
	}
	defer func() { in.Close(); cmd.Wait() }()
	if _, err = fmt.Fprintln(in, `{"id":1,"method":"initialize","params":{"clientInfo":{"name":"myworkstation","title":"myWorkStation","version":"1.0"}}}`); err != nil {
		return accountQuota{}
	}
	scan := bufio.NewScanner(out)
	scan.Buffer(make([]byte, 4096), 1<<20)
	for scan.Scan() {
		var v struct {
			ID     int             `json:"id"`
			Error  json.RawMessage `json:"error"`
			Result struct {
				Limits accountQuota `json:"rateLimits"`
			} `json:"result"`
		}
		if json.Unmarshal(scan.Bytes(), &v) != nil || v.ID == 0 {
			continue
		}
		if len(v.Error) > 0 {
			return accountQuota{}
		}
		if v.ID == 1 {
			if _, err = fmt.Fprintln(in, `{"method":"initialized"}
{"id":2,"method":"account/rateLimits/read"}`); err != nil {
				break
			}
		} else if v.ID == 2 {
			q := v.Result.Limits
			if q.Primary == nil && q.Secondary == nil {
				break
			}
			q.Checked = now()
			return q
		}
	}
	return accountQuota{}
}
func (a *App) agentUsage(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	i := h.agentIdx(r.PathValue("id"))
	if i < 0 {
		h.mu.Unlock()
		fail(w, 404, "成员不存在")
		return
	}
	ag := h.ws.Agents[i]
	// WorkerID selects the execution device. Computer may still contain the
	// hostname from when this agent was created, before a local rename.
	local := ag.WorkerID == "" && !h.offlineMode && ag.Runtime == "codex" && !ag.Archived && ag.RuntimeCommand == "" && len(ag.Env) == 0
	h.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	if !local {
		reply(w, 200, accountQuota{})
		return
	}
	c := &h.quota
	c.mu.Lock()
	defer c.mu.Unlock()
	if r.Context().Err() != nil {
		return
	}
	if time.Now().After(c.expires) {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		c.account = readCodexQuota(ctx)
		c.expires = time.Now().Add(90 * time.Second)
		if c.account.Checked == "" {
			c.expires = time.Now().Add(30 * time.Second)
		}
	}
	reply(w, 200, c.account)
}
