package main

import (
	"bufio"
	"bytes"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
)

type MemberSkill struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Group       string `json:"group"`
	Category    string `json:"category"`
	Content     string `json:"content,omitempty"`
}

type skillSource struct{ category, dir string }

// Only enabled Codex plugin sections contribute skill directories. The cache
// may also contain old installations and uninstalled or disabled plugins.
var pluginSection = regexp.MustCompile(`^\[plugins\.["']([a-zA-Z0-9_-]+)@([a-zA-Z0-9_-]+)["']\]\s*(#.*)?$`)
var pluginEnabled = regexp.MustCompile(`^enabled\s*=\s*true\s*(#.*)?$`)

func codexPluginSkills(home string) []skillSource {
	config, err := os.Open(filepath.Join(home, ".codex", "config.toml"))
	if err != nil {
		return nil
	}
	defer config.Close()
	var sources []skillSource
	var plugin []string
	scan := bufio.NewScanner(config)
	for scan.Scan() {
		line := strings.TrimSpace(scan.Text())
		if strings.HasPrefix(line, "[") {
			plugin = pluginSection.FindStringSubmatch(line)
			continue
		}
		if plugin == nil || !pluginEnabled.MatchString(line) {
			continue
		}
		base := filepath.Join(".codex", "plugins", "cache", plugin[2], plugin[1])
		plugin = nil
		versions, _ := os.ReadDir(filepath.Join(home, base))
		var latest string
		var modified int64
		for _, v := range versions {
			if !v.IsDir() {
				continue
			}
			info, err := v.Info()
			if err != nil || info.ModTime().UnixNano() < modified {
				continue
			}
			latest = filepath.Join(base, v.Name(), "skills")
			modified = info.ModTime().UnixNano()
		}
		if latest != "" {
			sources = append(sources, skillSource{"插件", latest})
		}
	}
	return sources
}

func skillSources(home, runtime string) []skillSource {
	var dirs []skillSource
	switch canonicalMemberRuntime(runtime) {
	case "codex":
		dirs = append(dirs, skillSource{"内置", ".codex/skills/.system"}, skillSource{"全局", ".codex/skills"}, skillSource{"全局", ".agents/skills"})
		dirs = append(dirs, codexPluginSkills(home)...)
	case "claude":
		dirs = append(dirs, skillSource{"全局", ".claude/skills"})
	case "hermes":
		dirs = append(dirs, skillSource{"全局", ".hermes/skills"})
	case "external":
		return nil
	default:
		dirs = append(dirs, skillSource{"全局", ".agents/skills"})
	}
	return dirs
}

func skillMetadata(data []byte, fallback string) (string, string) {
	var meta struct {
		Name        string `yaml:"name"`
		Description string `yaml:"description"`
	}
	header := bytes.ReplaceAll(data, []byte("\r\n"), []byte("\n"))
	if bytes.HasPrefix(header, []byte("---\n")) {
		if fields, _, ok := bytes.Cut(header[4:], []byte("\n---")); ok {
			_ = yaml.Unmarshal(fields, &meta)
		}
	}
	if strings.TrimSpace(meta.Name) == "" {
		meta.Name = fallback
	}
	return strings.TrimSpace(meta.Name), strings.Join(strings.Fields(meta.Description), " ")
}

// The selector is compared against names from the directory listing. It is
// never used as a filesystem path. os.Root keeps SKILL.md in its source.
func memberSkillList(home, runtime, selector string, summary bool) []MemberSkill {
	skills := []MemberSkill{}
	for _, src := range skillSources(home, runtime) {
		dir := filepath.Join(home, src.dir)
		root, err := os.OpenRoot(dir)
		if err != nil {
			continue
		}
		dirs, _ := os.ReadDir(dir)
		for _, d := range dirs {
			if !d.IsDir() || strings.HasPrefix(d.Name(), ".") {
				continue
			}
			key := filepath.ToSlash(filepath.Join(src.dir, d.Name()))
			if selector != "" && key != selector {
				continue
			}
			path := filepath.Join(d.Name(), "SKILL.md")
			info, err := root.Stat(path)
			if err != nil || !info.Mode().IsRegular() {
				continue
			}
			file, err := root.Open(path)
			if err != nil {
				continue
			}
			var reader io.Reader = file
			if summary {
				reader = io.LimitReader(file, 64<<10)
			}
			raw, err := io.ReadAll(reader)
			file.Close()
			if err != nil {
				continue
			}
			name, description := skillMetadata(raw, d.Name())
			skill := MemberSkill{ID: key, Name: name, Description: description, Group: "~/" + filepath.ToSlash(src.dir), Category: src.category}
			if !summary {
				skill.Content = string(raw)
			}
			skills = append(skills, skill)
		}
		root.Close()
	}
	return slices.Clip(skills)
}

func (a *App) membersSkills(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	i := h.agentIdx(r.PathValue("id"))
	var runtime string
	if i >= 0 {
		runtime = h.ws.Agents[i].Runtime
	}
	h.mu.Unlock()
	if i < 0 {
		fail(w, 404, "Agent 不存在")
		return
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		fail(w, 500, "无法读取本机技能目录")
		return
	}
	selector := r.URL.Query().Get("skill")
	skills := memberSkillList(home, runtime, selector, r.URL.Query().Get("summary") == "1")
	if selector != "" && len(skills) == 0 {
		fail(w, 404, "未找到此技能")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	reply(w, 200, map[string]any{"skills": skills})
}
