package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRuntimeModelDefaultAndRuntimeSwitch(t *testing.T) {
	a, _ := agentApp(t)
	s := agentCall(t, a, "POST", "/api/agents/members", map[string]string{"name": "Model Default", "handle": "model-default", "runtime": "Claude Code", "model": "Claude Code"}, 201)
	for _, ag := range s.Workspace.Agents {
		if ag.ID == "model-default" && ag.Model != "" {
			t.Fatal("runtime name stored as model")
		}
	}
	agentCall(t, a, "PUT", "/api/agents/members/model-default", map[string]string{"model": "sonnet"}, 200)
	s = agentCall(t, a, "PUT", "/api/agents/members/model-default", map[string]string{"runtime": "Codex CLI"}, 200)
	for _, ag := range s.Workspace.Agents {
		if ag.ID == "model-default" && (ag.Model != "" || ag.Runtime != "codex") {
			t.Fatal("runtime switch retained previous model")
		}
	}
	agentCall(t, a, "PUT", "/api/agents/members/model-default", map[string]string{"model": "custom-codex-model"}, 200)
	s = agentCall(t, a, "PUT", "/api/agents/members/model-default", map[string]string{"model": ""}, 200)
	for _, ag := range s.Workspace.Agents {
		if ag.ID == "model-default" && ag.Model != "" {
			t.Fatal("cannot clear model override")
		}
	}
}
func TestCodexModelCacheFiltersHiddenAndDeduplicates(t *testing.T) {
	path := filepath.Join(t.TempDir(), "models_cache.json")
	if err := os.WriteFile(path, []byte(`{"identity":{"private":"do-not-publish"},"models":[{"slug":"one","display_name":"Model One","visibility":"list"},{"slug":"hidden","visibility":"hide"},{"slug":"one","visibility":"list"},{"slug":"","visibility":"list"}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	models := codexCachedModelChoices(path)
	if len(models) != 1 || models[0].ID != "one" || models[0].Label != "Model One" {
		t.Fatalf("bad catalog: %+v", models)
	}
}
