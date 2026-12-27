package main

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"unicode"
)

var runtimeEnvName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

func (h *AgentHub) validateRuntimeConfig(ag Agent) error {
	switch ag.Runtime {
	case "claude", "codex", "deepseek", "doubao", "hermes":
	default:
		return errors.New("此运行时尚未接入本机执行器")
	}
	c := h.runtimeCatalog(ag.Runtime)
	if ag.Reasoning != "" {
		valid := c.CustomReasoning && len(ag.Reasoning) <= 32 && runtimeEnvName.MatchString(ag.Reasoning)
		for _, level := range modelReasoning(c, ag.Model) {
			if ag.Reasoning == level {
				valid = true
			}
		}
		if !valid {
			return fmt.Errorf("当前运行时和模型不支持推理强度 %s，请刷新列表后重新选择", ag.Reasoning)
		}
	}
	if ag.FastMode && !modelFastMode(c, ag.Model) {
		return errors.New("当前运行时和模型不支持快速模式")
	}
	if len(ag.Env) > 64 {
		return errors.New("环境变量最多 64 项")
	}
	for k, v := range ag.Env {
		if !runtimeEnvName.MatchString(k) || len(k) > 256 || strings.ContainsRune(v, 0) || len(v) > 16384 {
			return errors.New("环境变量名称或值无效")
		}
	}
	if ag.Runtime == "claude" && ag.Env["ANTHROPIC_BASE_URL"] != "" {
		u, err := url.Parse(ag.Env["ANTHROPIC_BASE_URL"])
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
			return errors.New("提供方 API 地址需要有效的 http 或 https URL")
		}
	}
	if ag.RuntimeCommand != "" {
		if ag.Runtime == "deepseek" || ag.Runtime == "external" {
			return errors.New("此运行时不支持自定义启动命令")
		}
		if _, err := splitRuntimeCommand(ag.RuntimeCommand); err != nil {
			return err
		}
	}
	return nil
}

// Parse a command line into argv without evaluating shell operators or expansions.
func splitRuntimeCommand(command string) ([]string, error) {
	var args []string
	var token strings.Builder
	var quote rune
	escaped, started := false, false
	for _, r := range command {
		if escaped {
			token.WriteRune(r)
			escaped = false
			started = true
			continue
		}
		if r == '\\' && quote != '\'' {
			escaped = true
			started = true
			continue
		}
		if quote != 0 {
			if r == quote {
				quote = 0
			} else {
				token.WriteRune(r)
			}
			started = true
			continue
		}
		if r == '\'' || r == '"' {
			quote = r
			started = true
			continue
		}
		if unicode.IsSpace(r) {
			if started {
				args = append(args, token.String())
				token.Reset()
				started = false
			}
			continue
		}
		token.WriteRune(r)
		started = true
	}
	if escaped || quote != 0 {
		return nil, errors.New("启动命令的引号或转义未闭合")
	}
	if started {
		args = append(args, token.String())
	}
	if len(args) == 0 || args[0] == "" {
		return nil, errors.New("启动命令不能为空")
	}
	return args, nil
}
