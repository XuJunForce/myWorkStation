package main

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

type RuntimeModelChoice struct {
	ID                        string   `json:"id"`
	Label                     string   `json:"label"`
	SupportedReasoningEfforts []string `json:"supportedReasoningEfforts,omitempty"`
	DefaultReasoningEffort    string   `json:"defaultReasoningEffort,omitempty"`
	SupportsFastMode          *bool    `json:"supportsFastMode,omitempty"`
}
type RuntimeModelCatalog struct {
	CustomReasoning  bool                 `json:"customReasoning"`
	Runtime          string               `json:"runtime"`
	Models           []RuntimeModelChoice `json:"models"`
	Source           string               `json:"source"`
	CustomAllowed    bool                 `json:"customAllowed"`
	DefaultModel     string               `json:"defaultModel,omitempty"`
	ReasoningEfforts []string             `json:"reasoningEfforts"`
	FastMode         bool                 `json:"fastMode"`
}

func runtimeModelSuggestions(runtime string) RuntimeModelCatalog {
	c := RuntimeModelCatalog{Runtime: runtime, Models: []RuntimeModelChoice{}, Source: "suggestions", CustomAllowed: true, ReasoningEfforts: []string{}}
	switch runtime {
	case "claude":
		c.ReasoningEfforts = []string{"low", "medium", "high", "xhigh", "max"}
		c.FastMode = true
		c.DefaultModel = "opus"
		c.Models = []RuntimeModelChoice{{ID: "opus", Label: "Claude Opus", SupportedReasoningEfforts: c.ReasoningEfforts}, {ID: "fable", Label: "Claude Fable", SupportedReasoningEfforts: c.ReasoningEfforts}, {ID: "sonnet", Label: "Claude Sonnet", SupportedReasoningEfforts: c.ReasoningEfforts}, {ID: "haiku", Label: "Claude Haiku"}}
	case "codex":
		c.ReasoningEfforts = []string{"low", "medium", "high", "xhigh", "max", "ultra"}
		c.FastMode = true
	case "doubao":
		c.CustomReasoning = true
	}
	return c
}

// Only publish model capabilities from the CLI cache, never account identity,
// configuration, credentials or tokens.
func codexCachedModelChoices(path string) []RuntimeModelChoice {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	var cache struct {
		Models []struct {
			Slug             string `json:"slug"`
			DisplayName      string `json:"display_name"`
			Visibility       string `json:"visibility"`
			DefaultReasoning string `json:"default_reasoning_level"`
			Reasoning        []struct {
				Effort string `json:"effort"`
			} `json:"supported_reasoning_levels"`
			ServiceTiers []struct {
				ID string `json:"id"`
			} `json:"service_tiers"`
		} `json:"models"`
	}
	if json.NewDecoder(io.LimitReader(f, 4<<20)).Decode(&cache) != nil {
		return nil
	}
	choices := []RuntimeModelChoice{}
	seen := map[string]bool{}
	for _, m := range cache.Models {
		id := strings.TrimSpace(m.Slug)
		if id == "" || m.Visibility != "list" || seen[id] {
			continue
		}
		seen[id] = true
		choice := RuntimeModelChoice{ID: id, Label: firstNonEmpty(m.DisplayName, id), DefaultReasoningEffort: m.DefaultReasoning}
		for _, level := range m.Reasoning {
			if isKnownReasoning(level.Effort) {
				choice.SupportedReasoningEfforts = append(choice.SupportedReasoningEfforts, level.Effort)
			}
		}
		if m.ServiceTiers != nil {
			fast := false
			for _, tier := range m.ServiceTiers {
				if tier.ID == "fast" || tier.ID == "priority" {
					fast = true
				}
			}
			choice.SupportsFastMode = &fast
		}
		choices = append(choices, choice)
	}
	return choices
}
func (h *AgentHub) runtimeCatalog(rt string) RuntimeModelCatalog {
	c := runtimeModelSuggestions(rt)
	if rt == "deepseek" {
		return h.harnessCatalog(c)
	}
	if rt == "codex" {
		home := os.Getenv("CODEX_HOME")
		if home == "" {
			if userHome, err := os.UserHomeDir(); err == nil {
				home = filepath.Join(userHome, ".codex")
			}
		}
		if home != "" {
			if models := codexCachedModelChoices(filepath.Join(home, "models_cache.json")); len(models) > 0 {
				c.Models = models
				c.Source = "cli_cache"
				c.DefaultModel = models[0].ID
			}
		}
	}
	return c
}
func (a *App) runtimeModels(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	reply(w, 200, a.agents.runtimeCatalog(canonicalMemberRuntime(r.PathValue("runtime"))))
}
func isKnownReasoning(value string) bool {
	switch value {
	case "off", "minimal", "low", "medium", "high", "xhigh", "max", "ultra":
		return true
	}
	return false
}
func modelReasoning(c RuntimeModelCatalog, model string) []string {
	for _, choice := range c.Models {
		if choice.ID == model && len(choice.SupportedReasoningEfforts) > 0 {
			return choice.SupportedReasoningEfforts
		}
	}
	return c.ReasoningEfforts
}
func modelFastMode(c RuntimeModelCatalog, model string) bool {
	if !c.FastMode {
		return false
	}
	if c.Runtime == "claude" && model == "claude-opus-4-8" {
		return false
	} // Matches the reference runtime's exclusion.
	for _, choice := range c.Models {
		if choice.ID == model && choice.SupportsFastMode != nil {
			return *choice.SupportsFastMode
		}
	}
	return true
}
func normalizeRuntimeModel(runtime, model string) string {
	model = strings.TrimSpace(model)
	// Old HTTP agents used these retired aliases. Follow the Harness default.
	if runtime == "deepseek" && (model == "deepseek-chat" || model == "deepseek-reasoner") {
		return ""
	}
	if model == "默认" || strings.EqualFold(model, "default") || (model != "" && canonicalMemberRuntime(model) == canonicalMemberRuntime(runtime)) {
		return ""
	}
	return model
}
