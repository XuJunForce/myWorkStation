package main

import (
	"encoding/json"
	"fmt"
	"iter"
	"log"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

var agentArchiveName = regexp.MustCompile(`^agents-history-[a-f0-9]{32}\.json$`)

func (h *AgentHub) manifest() string {
	if h.botMode {
		return "bots.json"
	}
	return "agents.json"
}

func (h *AgentHub) newArchiveName() string {
	return strings.TrimSuffix(h.manifest(), ".json") + "-history-" + id() + ".json"
}

func (h *AgentHub) loadArchive(name string) error {
	if name == "" {
		return nil
	}
	prefix := strings.TrimSuffix(h.manifest(), ".json") + "-history-"
	if !strings.HasPrefix(name, prefix) || !strings.HasSuffix(name, ".json") || !validID.MatchString(strings.TrimSuffix(strings.TrimPrefix(name, prefix), ".json")) {
		return fmt.Errorf("无效的归档文件名 %q", name)
	}
	data, err := h.db.read(h.root, name)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(data, &h.archive); err != nil {
		return err
	}
	h.archiveFile = name
	return nil
}

// Publish a new archive before replacing agents.json, which is the manifest.
// An interrupted save leaves the prior workspace and its archive readable.
func (h *AgentHub) writeArchive(messages []AgentMessage) (string, error) {
	if len(messages) == 0 {
		return "", nil
	}
	data, err := json.Marshal(messages)
	if err != nil {
		return "", err
	}
	name := h.newArchiveName()
	if err := atomicWrite(h.root, name, data); err != nil {
		return "", err
	}
	if err := syncAgentDirectory(h.root); err != nil {
		h.removeArchive(name)
		return "", err
	}
	return name, nil
}

func (h *AgentHub) removeArchive(name string) {
	if name != "" {
		if err := os.Remove(filepath.Join(h.root, name)); err != nil && !os.IsNotExist(err) {
			log.Printf("清理旧 Agent 归档失败: %v", err)
		}
	}
}

func (h *AgentHub) messagesNewestFirst() iter.Seq[AgentMessage] {
	return func(yield func(AgentMessage) bool) {
		for _, messages := range [][]AgentMessage{h.ws.Messages, h.archive} {
			for i := len(messages) - 1; i >= 0; i-- {
				if !yield(messages[i]) {
					return
				}
			}
		}
	}
}

func (h *AgentHub) message(mid string) *AgentMessage {
	for i := len(h.ws.Messages) - 1; i >= 0; i-- {
		if h.ws.Messages[i].ID == mid {
			return &h.ws.Messages[i]
		}
	}
	for i := len(h.archive) - 1; i >= 0; i-- {
		if h.archive[i].ID == mid {
			return &h.archive[i]
		}
	}
	return nil
}

func (h *AgentHub) editMessageLocked(mid string) *AgentMessage {
	h.historyRevision++
	for i := len(h.ws.Messages) - 1; i >= 0; i-- {
		if h.ws.Messages[i].ID == mid {
			return &h.ws.Messages[i]
		}
	}
	for i := len(h.archive) - 1; i >= 0; i-- {
		if h.archive[i].ID != mid {
			continue
		}
		if h.mutation != nil && !h.archiveDirty {
			h.archive = slices.Clone(h.archive)
		}
		m := &h.archive[i]
		m.Readers = slices.Clone(m.Readers)
		m.Followers = slices.Clone(m.Followers)
		m.Reactions = maps.Clone(m.Reactions)
		for emoji, users := range m.Reactions {
			m.Reactions[emoji] = slices.Clone(users)
		}
		h.archiveDirty = true
		return m
	}
	return nil
}

func (h *AgentHub) deleteMessagesLocked(remove func(AgentMessage) bool) {
	h.historyRevision++
	discard := func(m AgentMessage) bool {
		if !remove(m) {
			return false
		}
		if h.mutation != nil {
			h.mutation.removedFiles = append(h.mutation.removedFiles, m.Attachments...)
		}
		return true
	}
	h.ws.Messages = slices.DeleteFunc(h.ws.Messages, discard)
	for _, m := range h.archive {
		if remove(m) {
			h.archive = slices.DeleteFunc(slices.Clone(h.archive), discard)
			h.archiveDirty = true
			break
		}
	}
}
