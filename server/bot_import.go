package main

import (
	"archive/tar"
	"compress/gzip"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"path"
	"regexp"
	"strings"
	"unicode/utf8"
)

type botImportPreview struct {
	Name    string            `json:"name"`
	Purpose string            `json:"purpose"`
	Soul    string            `json:"soul"`
	Memory  string            `json:"memory"`
	Skills  map[string]string `json:"skills"`
	Rules   []BotRule         `json:"rules"`
	Skipped int               `json:"skipped"`
}

var botImportSecret = regexp.MustCompile(`(?i)(?:\b(?:[a-z0-9]+[_-])*(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|authorization|password|client[_ -]?secret|private[_ -]?key|token|secret)\b["']?\s*[:=]|bearer\s+\S+|(?:gh[pousr]_|xox[baprs]-|sk-)[a-z0-9_-]{10,})`)

var botPrivatePart = regexp.MustCompile(`(?i)(?:^|[/_.-])(?:secrets?|keys?|logins?|tokens?|auth|credentials?|sessions?|private|passwords?)(?:[/_.-]|$)`)

func cleanBotImport(s string) string {
	var lines []string
	key := false
	for _, line := range strings.Split(s, "\n") {
		if strings.Contains(line, "-----BEGIN ") && strings.Contains(line, "PRIVATE KEY") {
			key = true
		}
		if !key && !botImportSecret.MatchString(line) {
			lines = append(lines, line)
		}
		if strings.Contains(line, "-----END ") && strings.Contains(line, "PRIVATE KEY") {
			key = false
		}
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

// Preview only. No archive paths are extracted, no code is loaded, and no
// model/connector configuration is accepted from a package.
func readBotPackage(src io.Reader) (botImportPreview, error) {
	var out botImportPreview
	invalid := errors.New("请检查 agec 分享包格式、大小和文件清单")
	gz, err := gzip.NewReader(src)
	if err != nil {
		return out, invalid
	}
	defer gz.Close()
	expanded := &io.LimitedReader{R: gz, N: 24 << 20}
	reader := tar.NewReader(expanded)
	var manifest struct {
		SchemaVersion int
		Kind          string
		Files         []struct {
			Path, SHA256 string
			Size         int64
			Executable   bool
		}
	}
	var pkg struct {
		SchemaVersion                       int
		Name, Purpose                       string
		Schedules                           []struct{ Name, Prompt, RRule, Timezone string }
		EventSuggestions, Tools, Connectors []json.RawMessage
	}
	out.Skills = map[string]string{}
	seen := map[string]bool{}
	const index = "dev.orca.bot-sharing/manifest.json"
	const config = "dev.orca.bot-sharing/bot.json"
	for {
		hd, err := reader.Next()
		if err == io.EOF {
			break
		}
		if err != nil || hd.Typeflag != tar.TypeReg || hd.Size < 0 || hd.Size > 8<<20 || len(seen) >= 512 {
			return out, invalid
		}
		name := hd.Name
		if name == "" || name == ".." || strings.HasPrefix(name, "../") || path.IsAbs(name) || path.Clean(name) != name || strings.Contains(name, `\`) || seen[name] {
			return out, invalid
		}
		buf, err := io.ReadAll(reader)
		if err != nil || int64(len(buf)) != hd.Size {
			return out, invalid
		}
		seen[name] = true
		if name == index {
			if len(seen) != 1 || len(buf) > 512<<10 || json.Unmarshal(buf, &manifest) != nil || manifest.Kind != "bot" || manifest.SchemaVersion != 1 {
				return out, invalid
			}
			continue
		}
		i := len(seen) - 2
		if i < 0 || i >= len(manifest.Files) {
			return out, invalid
		}
		entry := manifest.Files[i]
		if entry.Path != name || entry.Size != hd.Size || entry.SHA256 != botDigest(buf) {
			return out, invalid
		}
		parts := strings.Split(name, "/")
		if !utf8.Valid(buf) || len(buf) > 256<<10 || hd.Mode&0111 != 0 || entry.Executable || botPrivatePart.MatchString(name) {
			out.Skipped++
			continue
		}
		switch {
		case name == config:
			if json.Unmarshal(buf, &pkg) != nil || pkg.SchemaVersion != 1 || pkg.Name == "" {
				return out, invalid
			}
			out.Name, out.Purpose = cleanBotImport(pkg.Name), cleanBotImport(pkg.Purpose)
			for _, s := range pkg.Schedules {
				out.Rules = append(out.Rules, BotRule{Name: cleanBotImport(s.Name), Prompt: cleanBotImport(s.Prompt), Kind: "schedule", Schedule: cleanBotImport(s.RRule), Timezone: cleanBotImport(s.Timezone)})
			}
			out.Skipped += len(pkg.EventSuggestions) + len(pkg.Tools) + len(pkg.Connectors)
		case name == "SOUL.md":
			out.Soul = cleanBotImport(string(buf))
		case len(parts) == 2 && parts[0] == "memory" && strings.HasSuffix(name, ".md"):
			out.Memory += "## " + strings.TrimSuffix(parts[1], ".md") + "\n\n" + cleanBotImport(string(buf)) + "\n\n"
		case len(parts) == 3 && parts[0] == "skills" && parts[2] == "SKILL.md":
			if _, err := botSkillPath(parts[1]); err != nil {
				return out, invalid
			}
			out.Skills[parts[1]] = cleanBotImport(string(buf))
		default:
			out.Skipped++
		}
	}
	if _, err := io.Copy(io.Discard, expanded); err != nil || expanded.N == 0 || !seen[config] || pkg.SchemaVersion != 1 || !seen["SOUL.md"] || len(manifest.Files)+1 != len(seen) {
		return out, invalid
	}
	out.Memory = strings.TrimSpace(out.Memory)
	return out, nil
}

func previewBotImport(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	preview, err := readBotPackage(http.MaxBytesReader(w, r.Body, 12<<20))
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	reply(w, 200, preview)
}
