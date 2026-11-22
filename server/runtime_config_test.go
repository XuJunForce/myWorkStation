package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReasoningCapabilitiesPersistenceAndValidation(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CODEX_HOME", home)
	raw := `{"models":[{"slug":"model-full","display_name":"Full","visibility":"list","default_reasoning_level":"low","supported_reasoning_levels":[{"effort":"low"},{"effort":"max"},{"effort":"ultra"}],"service_tiers":[{"id":"priority"}]},{"slug":"model-small","visibility":"list","default_reasoning_level":"low","supported_reasoning_levels":[{"effort":"low"},{"effort":"max"}],"service_tiers":[]}]}`
	if err := os.WriteFile(filepath.Join(home, "models_cache.json"), []byte(raw), 0600); err != nil {
		t.Fatal(err)
	}
	a, root := agentApp(t)
	code, body := call(t, a, "GET", "/api/agents/runtime-models/codex", nil)
	if code != 200 {
		t.Fatal(code, body)
	}
	var catalog RuntimeModelCatalog
	if err := json.Unmarshal([]byte(body), &catalog); err != nil {
		t.Fatal(err)
	}
	if catalog.DefaultModel != "model-full" || len(catalog.Models[0].SupportedReasoningEfforts) != 3 || modelFastMode(catalog, "model-small") {
		t.Fatalf("model capabilities not exposed: %+v", catalog)
	}
	agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": "Capability Test", "handle": "caps-test", "runtime": "codex", "model": "model-full", "reasoning": "ultra", "fastMode": true, "env": map[string]string{"TEST_ENV": "configured"}}, 201)
	reloaded, err := openAgentHub(root)
	if err != nil {
		t.Fatal(err)
	}
	ag := reloaded.ws.Agents[reloaded.agentIdx("caps-test")]
	if ag.Reasoning != "ultra" || !ag.FastMode || ag.Env["TEST_ENV"] != "configured" {
		t.Fatal("runtime settings not persisted")
	}
	agentCall(t, a, "PUT", "/api/agents/members/caps-test", map[string]any{"name": "Must Not Mutate", "model": "model-small", "reasoning": "ultra"}, 400)
	ag = a.agents.ws.Agents[a.agents.agentIdx("caps-test")]
	if ag.Name == "Must Not Mutate" || ag.Model != "model-full" {
		t.Fatal("invalid model/effort partially mutated config")
	}
	agentCall(t, a, "PUT", "/api/agents/members/caps-test", map[string]any{"model": "model-small", "reasoning": "max", "fastMode": true}, 400)
	agentCall(t, a, "PUT", "/api/agents/members/caps-test", map[string]any{"runtime": "deepseek", "model": "deepseek-chat", "reasoning": "high", "fastMode": false}, 400)
	s := agentCall(t, a, "PUT", "/api/agents/members/caps-test", map[string]any{"runtime": "deepseek", "model": "deepseek-chat"}, 200)
	ag = s.Workspace.Agents[a.agents.agentIdx("caps-test")]
	if ag.Reasoning != "" || ag.FastMode {
		t.Fatal("runtime change retained unsupported settings")
	}
	agentCall(t, a, "PUT", "/api/agents/members/caps-test", map[string]any{"env": map[string]string{"INVALID-KEY": "bad"}}, 400)
}
func TestSharedRuntimeConfigurationReachesCLI(t *testing.T) {
	a, _ := agentApp(t)
	bin := t.TempDir()
	script := "#!/bin/sh\nprintf '%s\\n' \"$AGENT_ENV\" \"$ANTHROPIC_BASE_URL\" \"$ANTHROPIC_AUTH_TOKEN\" \"$@\"\n"
	for _, name := range []string{"codex", "custom-claude"} {
		if err := os.WriteFile(filepath.Join(bin, name), []byte(script), 0700); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("AGENT_ENV", "inherited")
	ag := Agent{Runtime: "codex", Model: "custom", Reasoning: "max", FastMode: true, Env: map[string]string{"AGENT_ENV": "override"}}
	out, err := a.agents.runRealIn(context.Background(), ag, "prompt", bin)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"override", "model_reasoning_effort=\"max\"", "service_tier=\"fast\""} {
		if !strings.Contains(out, want) {
			t.Fatalf("missing CLI setting %q in %s", want, out)
		}
	}
	ag = Agent{Runtime: "claude", Model: "opus", Reasoning: "xhigh", FastMode: true, RuntimeCommand: "custom-claude --wrapper 'two words'", Env: map[string]string{"AGENT_ENV": "override", "ANTHROPIC_BASE_URL": "https://provider.invalid", "ANTHROPIC_AUTH_TOKEN": "test-token"}}
	out, err = a.agents.runRealIn(context.Background(), ag, "prompt", bin)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"--wrapper\ntwo words", "--effort\nxhigh", "--settings\n{\"fastMode\":true}", "https://provider.invalid", "test-token"} {
		if !strings.Contains(out, want) {
			t.Fatalf("missing Claude setting %q", want)
		}
	}
	ag.Reasoning = ""
	ag.Model = "默认"
	ag.FastMode = false
	out, err = a.agents.runRealIn(context.Background(), ag, "prompt", bin)
	if err != nil || strings.Contains(out, "--model") || strings.Contains(out, "--effort") || !strings.Contains(out, `{"fastMode":false}`) {
		t.Fatal("default settings still force CLI overrides", err, out)
	}
}
func TestRuntimeConfigCommandAndProviderValidation(t *testing.T) {
	for _, command := range []string{"claude 'unterminated", "claude \\"} {
		if _, err := splitRuntimeCommand(command); err == nil {
			t.Fatal("accepted malformed command")
		}
	}
	a, _ := agentApp(t)
	agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": "Provider Test", "handle": "provider-test", "runtime": "claude", "model": "opus", "reasoning": "max", "runtimeCommand": "claude --verbose", "env": map[string]string{"ANTHROPIC_BASE_URL": "https://provider.invalid", "ANTHROPIC_AUTH_TOKEN": "test-token"}}, 201)
	agentCall(t, a, "PUT", "/api/agents/members/provider-test", map[string]any{"env": map[string]string{"ANTHROPIC_BASE_URL": "javascript:bad"}}, 400)
	agentCall(t, a, "PUT", "/api/agents/members/provider-test", map[string]any{"runtime": "codex", "reasoning": "low", "model": "custom", "runtimeCommand": ""}, 200)
	ag := a.agents.ws.Agents[a.agents.agentIdx("provider-test")]
	if ag.Env["ANTHROPIC_AUTH_TOKEN"] != "" {
		t.Fatal("provider leaked across runtimes")
	}
	agentCall(t, a, "PUT", "/api/agents/members/provider-test", map[string]any{"runtime": "claude", "model": "opus", "reasoning": "max", "env": map[string]string{"ANTHROPIC_BASE_URL": "https://new-provider.invalid"}}, 200)
	if a.agents.ws.Agents[a.agents.agentIdx("provider-test")].Env["ANTHROPIC_BASE_URL"] == "" {
		t.Fatal("new runtime's explicit provider was dropped")
	}
}

func TestRuntimeConfigurationWriteFailuresRollBack(t *testing.T) {
	a, _ := agentApp(t)
	agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": "Retained Config", "handle": "retained-config", "runtime": "codex", "reasoning": "high"}, 201)
	before := a.agents.ws.Agents[a.agents.agentIdx("retained-config")]
	file := filepath.Join(t.TempDir(), "file")
	if err := os.WriteFile(file, []byte("test"), 0600); err != nil {
		t.Fatal(err)
	}
	a.agents.root = file
	agentCall(t, a, "PUT", "/api/agents/members/retained-config", map[string]any{"reasoning": "max"}, 500)
	if a.agents.ws.Agents[a.agents.agentIdx("retained-config")].Reasoning != before.Reasoning {
		t.Fatal("failed write changed reasoning")
	}
	count := len(a.agents.ws.Agents)
	messages := len(a.agents.ws.Messages)
	agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": "Unsaved Config", "handle": "unsaved-config", "runtime": "codex", "reasoning": "high"}, 500)
	if a.agents.agentIdx("unsaved-config") >= 0 || len(a.agents.ws.Agents) != count || len(a.agents.ws.Messages) != messages {
		t.Fatal("failed create mutated directory or messages")
	}
}

func TestOtherRuntimeModelAndEffortArguments(t *testing.T) {
	a, _ := agentApp(t)
	bin := t.TempDir()
	script := `#!/bin/sh
printf '%s\n' "$@"
`
	for _, name := range []string{"doubao", "hermes-agent"} {
		if err := os.WriteFile(filepath.Join(bin, name), []byte(script), 0700); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	for _, rt := range []string{"doubao", "hermes"} {
		ag := Agent{Runtime: rt, Model: "runtime-specific-model"}
		if rt == "doubao" {
			ag.Reasoning = "high"
		}
		out, err := a.agents.runRealIn(context.Background(), ag, "prompt", bin)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(out, "--model\nruntime-specific-model") {
			t.Fatal("model omitted", out)
		}
		if rt == "doubao" && !strings.Contains(out, "--effort\nhigh") {
			t.Fatal("effort omitted", out)
		}
	}
}
