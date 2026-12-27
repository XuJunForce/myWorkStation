package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
)

type agentWorkspaceDisk struct {
	AgentWorkspace
	Private     collaborationPrivate `json:"_private"`
	ArchiveFile string               `json:"archiveFile,omitempty"`
}

type agentMutation struct {
	cancellations []func()
	removedFiles  []AgentAttachment
	linkedFiles   []AgentAttachment // New links belong to the request until its manifest is committed.
	committed     bool
}

// Call with the hub lock held. Invalid and failed requests restore the prior
// state, and jobs and cancellations are released only after the disk commit.
func (h *AgentHub) beginMutationLocked(w http.ResponseWriter) func() {
	if h.savePending {
		reply(w, http.StatusServiceUnavailable, map[string]string{
			"error": "Agent 有待保存的后台结果，请先重试保存，再提交此操作。",
			"code":  "agent_save_pending",
		})
		return nil
	}
	before, err := json.Marshal(agentWorkspaceDisk{AgentWorkspace: h.ws, Private: h.private})
	if err != nil {
		log.Printf("读取 Agent 工作区状态失败: %v", err)
		fail(w, 500, "无法读取 Agent 工作区状态，请重试")
		return nil
	}
	mutation := &agentMutation{}
	h.mutation = mutation
	archive, archiveDirty := h.archive, h.archiveDirty
	return func() {
		h.mutation = nil
		if mutation.committed {
			return
		}
		h.removeAttachments(mutation.linkedFiles)
		var restored agentWorkspaceDisk
		// before was encoded from this same type under the workspace lock.
		if err := json.Unmarshal(before, &restored); err != nil {
			panic(err)
		}
		h.ws, h.private = restored.AgentWorkspace, restored.Private
		h.archive, h.archiveDirty = archive, archiveDirty
		h.history = nil
		h.stagedJobs = nil
	}
}

func (h *AgentHub) cancelAgentLocked(aid string, remove bool) {
	cancel, ok := h.cancels[aid]
	if !ok {
		return
	}
	apply := func() {
		cancel()
		if remove {
			delete(h.cancels, aid)
		}
	}
	if h.mutation != nil {
		h.mutation.cancellations = append(h.mutation.cancellations, apply)
		return
	}
	apply()
}

func (h *AgentHub) persistRequestLocked(w http.ResponseWriter) bool {
	if err := h.persistLocked(); err != nil {
		reply(w, http.StatusInternalServerError, map[string]string{
			"error": "Agent 保存失败，请检查数据目录后重试。",
			"code":  "agent_save_failed",
		})
		return false
	}
	h.mutation.committed = true
	h.removeAttachments(h.mutation.removedFiles)
	for _, cancel := range h.mutation.cancellations {
		cancel()
	}
	return true
}

func (h *AgentHub) persistLocked() error {
	err := h.saveWorkspaceLocked()
	if err != nil {
		if h.mutation == nil {
			h.viewRevision++
			h.savePending = true
		}
		log.Printf("保存 Agent 工作区失败: %v", err)
		return err
	}
	h.savePending = false
	h.viewRevision++
	h.dispatchSavedJobsLocked()
	return nil
}

func (h *AgentHub) saveWorkspaceLocked() error {
	h.syncBotRunsLocked()
	h.trimAppState(false)
	h.trimMemberAccess()
	ws := h.ws
	archive := h.archive
	archiveDirty := h.archiveDirty
	if len(ws.Messages) > agentMaxMessages {
		cut := len(ws.Messages) - agentRetainMessages
		archive = append(append(make([]AgentMessage, 0, len(archive)+cut), archive...), ws.Messages[:cut]...)
		ws.Messages = append([]AgentMessage(nil), ws.Messages[cut:]...)
		archiveDirty = true
	}
	if len(ws.Traces) > agentMaxTraces {
		ws.Traces = ws.Traces[len(ws.Traces)-agentMaxTraces:]
	}
	if len(ws.Inbox) > agentMaxInbox {
		ws.Inbox = ws.Inbox[len(ws.Inbox)-agentMaxInbox:]
	}
	archiveFile := h.archiveFile
	if h.db != nil {
		if archiveDirty {
			archiveFile = ""
			if len(archive) > 0 {
				archiveFile = h.newArchiveName()
			}
		}
		data, err := json.Marshal(agentWorkspaceDisk{AgentWorkspace: ws, Private: h.private, ArchiveFile: archiveFile})
		if err != nil {
			return err
		}
		tx, err := h.db.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		if archiveDirty {
			if archiveFile != "" {
				b, err := json.Marshal(archive)
				if err != nil {
					return err
				}
				if _, err = tx.Exec(saveDocumentSQL, archiveFile, b); err != nil {
					return err
				}
			}
			if h.archiveFile != "" {
				if _, err = tx.Exec("DELETE FROM workspace_documents WHERE name=?", h.archiveFile); err != nil {
					return err
				}
			}
		}
		if _, err = tx.Exec(saveDocumentSQL, h.manifest(), data); err != nil {
			return err
		}
		if err = tx.Commit(); err != nil {
			return err
		}
		h.ws, h.archive, h.archiveFile, h.archiveDirty = ws, archive, archiveFile, false
		return nil
	}
	if archiveDirty {
		var err error
		archiveFile, err = h.writeArchive(archive)
		if err != nil {
			return err
		}
	}
	data, err := json.Marshal(agentWorkspaceDisk{AgentWorkspace: ws, Private: h.private, ArchiveFile: archiveFile})
	if err == nil {
		err = atomicWrite(h.root, h.manifest(), data)
	}
	if err != nil {
		if archiveDirty {
			h.removeArchive(archiveFile)
		}
		return err
	}
	previous := h.archiveFile
	h.ws, h.archive, h.archiveFile, h.archiveDirty = ws, archive, archiveFile, false
	if archiveDirty {
		if err := syncAgentDirectory(h.root); err != nil {
			log.Printf("保留上一个 Agent 归档，数据目录同步失败: %v", err)
		} else {
			h.removeArchive(previous)
		}
	}
	return nil
}

func (a *App) agentsRetrySave(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.savePending {
		if err := h.persistLocked(); err != nil {
			reply(w, http.StatusInternalServerError, map[string]string{
				"error": "Agent 后台结果仍未保存，请检查数据目录后再试。",
				"code":  "agent_save_pending",
			})
			return
		}
	}
	reply(w, http.StatusOK, map[string]bool{"saved": true})
}

func atomicWrite(root, name string, b []byte) error {
	f, err := os.CreateTemp(root, ".agents-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if _, err = f.Write(b); err == nil {
		err = f.Sync()
	}
	if ce := f.Close(); err == nil {
		err = ce
	}
	if err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(root, name))
}

// The archive rename must reach disk before agents.json can reference it.
func syncAgentDirectory(path string) error {
	dir, err := os.Open(path)
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}
