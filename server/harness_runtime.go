package main

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"
)

const harnessCommand = "dsh headless --permission-mode read-only"

type harnessCLI struct {
	path string // actual dsh launcher shown by the Computer panel
	node string // required for the workstation's built JS entry
}

func (h *AgentHub) detectHarness() harnessCLI {
	repo := harnessRepo()
	if h.harness != nil {
		// Updates can switch the active checkout while the server is running.
		h.harness.mu.Lock()
		repo = h.harness.repo
		h.harness.mu.Unlock()
	}
	home, _ := os.UserHomeDir()
	const desktop = "Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
	bin, _ := lookupCLI("dsh")
	return findHarness(repo, bin, filepath.Join(home, desktop), "/"+desktop)
}

func findHarness(repo string, launchers ...string) harnessCLI {
	// Use the same checkout as the embedded workspace, without starting a Web server.
	entry, err := filepath.Abs(filepath.Join(repo, "apps/cli/lib/bin.js"))
	if err == nil {
		if info, err := os.Stat(entry); err == nil && info.Mode().IsRegular() {
			if node, err := lookupCLI("node"); err == nil && executableHarnessFile(node) {
				return harnessCLI{path: entry, node: node}
			}
		}
	}
	for _, path := range launchers {
		if executableHarnessFile(path) {
			return harnessCLI{path: path}
		}
	}
	return harnessCLI{}
}

func executableHarnessFile(path string) bool {
	if !filepath.IsAbs(path) {
		return false
	}
	_, err := exec.LookPath(path)
	return err == nil
}

type harnessSelection struct {
	Provider string `yaml:"provider,omitempty"`
	Model    string `yaml:"model,omitempty"`
}

// Read only model metadata. Never evaluate Cordis JS, copy entire profile layers
// into headless, or send credentials and plugin configuration to the browser.
type harnessModels struct {
	Models []struct {
		ID string `yaml:"id"`
	} `yaml:"models"`
	Overrides map[string]yaml.Node `yaml:"modelOverrides"`
}

type harnessConfig struct {
	selection harnessSelection
	models    map[string][]string
}

func harnessHome(override string) string {
	home, _ := os.UserHomeDir()
	return firstNonEmpty(override, firstNonEmpty(os.Getenv("DSH_HOME"), filepath.Join(home, ".dsh")))
}

func readHarnessConfig(home string) (harnessConfig, error) {
	c := harnessConfig{models: make(map[string][]string)}
	// Prefer the workstation's Web profile over desktop. Explicit headless
	// settings and DSH's machine-wide patch take precedence over both.
	for _, profile := range []string{"desktop", "web", "headless", ""} {
		dir := home
		if profile != "" {
			dir = filepath.Join(home, "profiles", profile)
		}
		f, err := os.Open(filepath.Join(dir, "cordis.patch.yml"))
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return c, err
		}
		var entries []struct {
			ID       string    `yaml:"id"`
			Node     yaml.Node `yaml:"config"`
			Disabled yaml.Node `yaml:"disabled"`
		}
		err = yaml.NewDecoder(io.LimitReader(f, 2<<20)).Decode(&entries)
		f.Close()
		if err == io.EOF {
			continue
		}
		if err != nil {
			return c, err
		}
		for _, e := range entries {
			if e.Disabled.Value == "true" {
				continue
			}
			if e.ID == "agent-default-model" {
				if err := e.Node.Decode(&c.selection); err != nil {
					return c, err
				}
				continue
			}
			provider := map[string]string{"llm-deepseek": "deepseek-official", "llm-deepseek-account": "deepseek-account"}[e.ID]
			if provider == "" {
				continue
			}
			var entry harnessModels
			if err := e.Node.Decode(&entry); err != nil {
				return c, err
			}
			if entry.Models != nil {
				c.models[provider] = nil
				for _, model := range entry.Models {
					c.models[provider] = append(c.models[provider], model.ID)
				}
			}
			var ids []string
			for id := range entry.Overrides {
				ids = append(ids, id)
			}
			sort.Strings(ids)
			c.models[provider] = append(c.models[provider], ids...)
		}
	}
	return c, nil
}

func (h *AgentHub) harnessCatalog(c RuntimeModelCatalog) RuntimeModelCatalog {
	if h.detectHarness().path == "" {
		c.Source = "harness_missing"
		return c
	}
	cfg, err := readHarnessConfig(harnessHome(""))
	if err != nil {
		c.Source = "harness_error"
		return c
	}
	c.Source = "harness_config"
	c.DefaultModel = strings.TrimSpace(cfg.selection.Model)
	seen := map[string]bool{}
	for _, id := range append([]string{c.DefaultModel}, cfg.models[firstNonEmpty(cfg.selection.Provider, "deepseek-official")]...) {
		id = strings.TrimSpace(id)
		if id != "" && !seen[id] {
			seen[id] = true
			c.Models = append(c.Models, RuntimeModelChoice{ID: id, Label: id})
		}
	}
	return c
}

func (h *AgentHub) runHarness(ctx context.Context, dir string, ag Agent, prompt string) (string, error) {
	cli := h.detectHarness()
	if cli.path == "" {
		return "", errors.New("未检测到 DeepSeek Harness，请安装 dsh 或在工作站运行 npm run services:dpsk")
	}
	cfg, err := readHarnessConfig(harnessHome(ag.Env["DSH_HOME"]))
	if err != nil {
		return "", errors.New("无法读取 DeepSeek Harness 模型配置，请检查 cordis.patch.yml")
	}
	selection := cfg.selection
	if model := normalizeRuntimeModel("deepseek", ag.Model); model != "" {
		selection.Model = model
	}
	bin, args := cli.path, []string{"headless"}
	if cli.node != "" {
		bin, args = cli.node, []string{cli.path, "headless"}
	}
	if selection != (harnessSelection{}) {
		// dsh has no --model option. An invocation-local overlay avoids
		// changing the user's settings or racing other running agents.
		f, err := os.CreateTemp("", "mws-harness-*.yml")
		if err != nil {
			return "", err
		}
		defer os.Remove(f.Name())
		err = yaml.NewEncoder(f).Encode([]map[string]any{{
			"id": "agent-default-model", "name": "@deepseek-ai/dsh-agent-default-model", "config": selection,
		}})
		closeErr := f.Close()
		if err != nil {
			return "", err
		}
		if closeErr != nil {
			return "", closeErr
		}
		args = append(args, "--patch", f.Name())
	}
	args = append(args, "--permission-mode", "read-only", "--approval-policy", "never", "-")
	return h.runCLIWithInput(ctx, dir, strings.NewReader(prompt), bin, args...)
}
