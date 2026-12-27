package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// The old hub remains the read-only source of the one-time import. The native
// host writes agec records using its own store and journal, never through SQL.
type agecHistoryItem struct {
	ID       string `json:"id"`
	Role     string `json:"role"`
	Text     string `json:"text"`
	At       int64  `json:"at"`
	Duration int64  `json:"duration,omitempty"`
}
type agecProfile struct {
	ID        string            `json:"id"`
	Name      string            `json:"name"`
	Runtime   string            `json:"runtime"`
	Model     string            `json:"model,omitempty"`
	Reasoning string            `json:"reasoning,omitempty"`
	Avatar    string            `json:"avatar"`
	Paused    bool              `json:"paused,omitempty"`
	Soul      string            `json:"soul,omitempty"`
	Memory    string            `json:"memory,omitempty"`
	Skills    map[string]string `json:"skills,omitempty"`
	Messages  []agecHistoryItem `json:"messages,omitempty"`
}

func agecAvatar(icon string) string {
	legacy := map[string]string{
		"": "H2", "🤖": "H2", "🐱": "H2", "🦉": "B1", "🐧": "P3", "🐳": "E1", "🦊": "F1",
		"🐼": "K2", "🧭": "L2", "📚": "T1", "🪐": "M1", "🌤️": "O1", "🚀": "D1",
	}
	if id, ok := legacy[icon]; ok {
		return "mascot:" + id
	}
	if len(icon) == 2 && icon[0] >= 'A' && icon[0] <= 'Z' && icon[1] >= '0' && icon[1] <= '9' {
		return "mascot:" + icon
	}
	return icon
}

func (h *AgentHub) agecProfiles() []agecProfile {
	h.mu.Lock()
	defer h.mu.Unlock()
	result := []agecProfile{}
	if !h.botMode || h.ws.Bots == nil {
		return result
	}
	durations := make(map[string]int64)
	for _, t := range h.ws.Traces {
		if t.Action == "run" && t.MessageID != "" {
			durations[t.MessageID] = t.DurationMs
		}
	}
	for _, ag := range h.ws.Agents {
		if ag.Archived {
			continue
		}
		profile := agecProfile{
			ID: ag.ID, Name: ag.Name, Runtime: ag.Runtime, Model: ag.Model, Reasoning: ag.Reasoning,
			Soul: ag.Persona, Memory: ag.MemoryMD, Paused: !ag.Enabled || h.ws.Bots.Disabled, Skills: map[string]string{},
		}
		// agec calls DeepSeek's native chat provider dsh.
		if profile.Runtime == "deepseek" {
			profile.Runtime = "dsh"
		}
		if profile.Soul == "" {
			profile.Soul = ag.Specialty
		}
		if profile.Memory == "" {
			var lines []string
			for _, m := range ag.Memory {
				lines = append(lines, m.Content)
			}
			profile.Memory = strings.Join(lines, "\n\n")
		}
		for path, contents := range ag.Notes {
			key := strings.TrimSuffix(strings.TrimPrefix(path, "skills/"), "/SKILL.md")
			if clean, err := botSkillPath(key); err == nil && clean == path {
				profile.Skills[key] = contents
			}
		}
		if p := h.ws.Bots.Profiles[ag.ID]; p != nil {
			profile.Avatar = agecAvatar(p.Icon)
		}
		seen := make(map[string]bool)
		for _, list := range [][]AgentMessage{h.archive, h.ws.Messages} {
			for _, m := range list {
				// Include ordinary threaded replies (including reminders that already fired),
				// but never mix untrusted connector conversations into an owner's chat.
				if m.Channel != "dm:"+ag.ID || m.BotExternal || m.Recalled != "" || m.Content == "" || seen[m.ID] {
					continue
				}
				var role string
				switch m.Author {
				case "user":
					role = "user"
				case ag.ID:
					role = "assistant"
				case "system":
					role = "system"
				default:
					continue
				}
				at, err := time.Parse(time.RFC3339Nano, m.Created)
				if err != nil {
					continue
				}
				seen[m.ID] = true
				profile.Messages = append(profile.Messages, agecHistoryItem{ID: m.ID, Role: role, Text: m.Content, At: at.UnixMilli(), Duration: durations[m.ID]})
			}
		}
		sort.SliceStable(profile.Messages, func(i, j int) bool { return profile.Messages[i].At < profile.Messages[j].At })
		result = append(result, profile)
	}
	return result
}

func (h *AgentHub) prepareAgecImport(root string) error {
	if err := os.MkdirAll(root, 0700); err != nil {
		return err
	}
	info, err := os.Lstat(root)
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		return errors.New("Bots 配置目录必须为私有目录")
	}
	for _, name := range []string{"workstation-imported-v1.json", "workstation-import-v1.json"} {
		_, err := os.Lstat(filepath.Join(root, name))
		if err == nil {
			return nil
		}
		if !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	raw, err := json.Marshal(h.agecProfiles())
	if err != nil {
		return err
	}
	return atomicWrite(root, "workstation-import-v1.json", raw)
}
