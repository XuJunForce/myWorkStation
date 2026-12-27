package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func harnessFixture(t *testing.T, script string) string {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("MWS_DPSK_REPO", dir)
	t.Setenv("DSH_HOME", dir)
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	if err := os.WriteFile(filepath.Join(dir, "dsh"), []byte("#!/bin/sh\n"+script), 0700); err != nil {
		t.Fatal(err)
	}
	return dir
}

func harnessPatch(t *testing.T, home, profile, content string) {
	t.Helper()
	dir := home
	if profile != "" {
		dir = filepath.Join(home, "profiles", profile)
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "cordis.patch.yml"), []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestHarnessCatalogAndProbe(t *testing.T) {
	dir := harnessFixture(t, "exit 1")
	h := &AgentHub{Workdir: dir}
	var probe RuntimeProbe
	for _, p := range h.computerInfoLocked().DetectedRuntimes {
		if p.ID == "deepseek" {
			probe = p
		}
	}
	if !probe.Installed || probe.Path != filepath.Join(dir, "dsh") || probe.Name != "DeepSeek Harness" {
		t.Fatalf("bad probe: %+v", probe)
	}
	c := h.runtimeCatalog("deepseek")
	if c.Source != "harness_config" || len(c.Models) != 0 || c.DefaultModel != "" {
		t.Fatal(c)
	}
	harnessPatch(t, dir, "desktop", "- id: agent-default-model\n  config: {provider: deepseek-official, model: desktop-only}")
	harnessPatch(t, dir, "web", `
- id: ui-theme
  config: {theme: !!js ctx.theme}
- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config:
    provider: deepseek-account
    model: deepseek-flash
- id: llm-deepseek-account
  config:
    modelOverrides:
      deepseek-v4-pro: {maxTokens: 10000}
      deepseek-flash: {}
- id: llm-deepseek
  config:
    apiKey: do-not-publish
    models: [{id: private-model}]
`)
	c = h.runtimeCatalog("deepseek")
	b, _ := json.Marshal(c)
	if c.DefaultModel != "deepseek-flash" || len(c.Models) != 2 || c.Models[1].ID != "deepseek-v4-pro" || strings.Contains(string(b), "do-not-publish") {
		t.Fatalf("unexpected catalog: %s", b)
	}
	harnessPatch(t, dir, "headless", "- id: agent-default-model\n  config: {provider: deepseek-official, model: selected}")
	if c = h.runtimeCatalog("deepseek"); c.DefaultModel != "selected" || len(c.Models) != 2 || c.Models[1].ID != "private-model" {
		t.Fatal(c)
	}
	harnessPatch(t, dir, "", "- id: agent-default-model\n  config: {model: override}")
	if c = h.runtimeCatalog("deepseek"); c.DefaultModel != "override" || len(c.Models) != 2 {
		t.Fatal(c)
	}
	harnessPatch(t, dir, "", "invalid: [")
	if c = h.runtimeCatalog("deepseek"); c.Source != "harness_error" || len(c.Models) != 0 {
		t.Fatal(c)
	}
}

func TestHarnessRunUsesProfileAndStdin(t *testing.T) {
	dir := harnessFixture(t, `
set -eu
test "$1" = headless && test "$2" = --patch || exit 1
printf '%s\n' "$3" "$PWD" "$4 $5 $6 $7 $8" "$AGENT_ENV"
cat "$3"
cat
`)
	harnessPatch(t, dir, "web", "- id: agent-default-model\n  config: {provider: deepseek-account, model: deepseek-flash}")
	h := &AgentHub{}
	for _, tc := range []struct{ model, want string }{{"deepseek-chat", "deepseek-flash"}, {"deepseek-reasoner", "deepseek-flash"}, {"", "deepseek-flash"}, {"deepseek-v4-pro", "deepseek-v4-pro"}} {
		ag := Agent{Runtime: "deepseek", Model: tc.model, Env: map[string]string{"AGENT_ENV": "configured"}}
		out, err := h.runRealIn(context.Background(), ag, "--help\n任务", dir)
		if err != nil {
			t.Fatal(err)
		}
		path, rest, _ := strings.Cut(out, "\n")
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatal("overlay was not removed")
		}
		for _, want := range []string{dir, "--permission-mode read-only --approval-policy never -", "configured", "model: " + tc.want, "provider: deepseek-account", "--help\n任务"} {
			if !strings.Contains(rest, want) {
				t.Fatalf("missing %q in %s", want, rest)
			}
		}
	}
}

func TestHarnessRuntimeCompatibility(t *testing.T) {
	harnessFixture(t, "exit 1")
	a, root := agentApp(t)
	for i, name := range []string{"DeepSeek API", "DeepSeek Harness"} {
		handle := []string{"legacy-dsh", "new-dsh"}[i]
		agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": handle, "runtime": name, "model": "deepseek-chat"}, 201)
		h, err := openAgentHub(root)
		if err != nil {
			t.Fatal(err)
		}
		ag := h.ws.Agents[h.agentIdx(handle)]
		if ag.Runtime != "deepseek" || ag.Command != harnessCommand || ag.Model != "" {
			t.Fatal(ag)
		}
	}
}

func TestHarnessMissingAndDesktopLauncher(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "DeepSeek Harness.app", "Contents", "Resources", "runtime", "cli", "bin", "dsh")
	harnessPatch(t, dir, "web", "- id: agent-default-model\n  config: {model: leftover}")
	if findHarness(dir, path).path != "" {
		t.Fatal("a leftover profile is not an installation")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("#!/bin/sh\nexit 0\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if findHarness(dir, path).path != "" {
		t.Fatal("non-executable launcher accepted")
	}
	if err := os.Chmod(path, 0700); err != nil {
		t.Fatal(err)
	}
	if findHarness(dir, path).path != path {
		t.Fatal("desktop launcher not detected")
	}
}
