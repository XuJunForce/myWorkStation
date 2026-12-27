package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// The client sends bytes, never a URL or a filesystem path. The message owns
// its attachments and only their metadata travels with the MySQL history.
type AgentAttachment struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Type string `json:"type"`
	Size int64  `json:"size"`
}

func (m AgentMessage) summary() string {
	if m.Content != "" || len(m.Attachments) == 0 {
		return m.Content
	}
	if len(m.Attachments) == 1 {
		return "附件：" + m.Attachments[0].Name
	}
	return fmt.Sprintf("%d 个附件，首个为 %s", len(m.Attachments), m.Attachments[0].Name)
}

// Task titles can be copied into long-lived status messages. Keep filenames
// on the owning message, and do not treat an uploaded name as an instruction.
func (m AgentMessage) requestText() string {
	if m.Content != "" || len(m.Attachments) == 0 {
		return m.Content
	}
	return fmt.Sprintf("请查看这 %d 个附件", len(m.Attachments))
}

// Only detected passive media types may be displayed inline. Unrecognized
// content, including uploaded HTML and SVG, is always a binary download.
var agentMediaExtensions = map[string]string{
	"image/jpeg": ".jpg", "image/png": ".png", "image/gif": ".gif", "image/webp": ".webp",
	"video/mp4": ".mp4", "video/webm": ".webm", "audio/mpeg": ".mp3", "audio/wave": ".wav",
	"audio/webm": ".webm", "audio/mp4": ".m4a", "audio/ogg": ".ogg",
}

func (file AgentAttachment) storageName() string {
	return file.ID + agentMediaExtensions[file.Type]
}

func (h *AgentHub) attachmentDir() string {
	return filepath.Join(h.root, "agent-attachments")
}

func (h *AgentHub) removeAttachments(files []AgentAttachment) {
	for _, file := range files {
		if !validID.MatchString(file.ID) {
			continue
		}
		if err := os.Remove(filepath.Join(h.attachmentDir(), file.storageName())); err != nil && !os.IsNotExist(err) {
			log.Printf("清理未引用的消息附件失败: %v", err)
		}
	}
}

func (h *AgentHub) saveAttachment(part *multipart.Part) (AgentAttachment, error) {
	name := filepath.Base(strings.ReplaceAll(part.FileName(), `\`, "/"))
	name = strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < ' ' || r == 127 {
			return -1
		}
		return r
	}, name))
	if name == "" || name == "." || name == ".." || name == "/" {
		name = "附件"
	}
	src := bufio.NewReader(part)
	head, err := src.Peek(512)
	if err != nil && !errors.Is(err, io.EOF) {
		return AgentAttachment{}, err
	}
	kind := http.DetectContentType(head)
	// Browser voice recordings use the same container signatures as video.
	// Only honor audio hints when the sniffed container matches.
	declared, _, _ := mime.ParseMediaType(part.Header.Get("Content-Type"))
	switch {
	case kind == "video/webm" && declared == "audio/webm",
		kind == "video/mp4" && declared == "audio/mp4",
		kind == "application/ogg" && declared == "audio/ogg":
		kind = declared
	}
	if agentMediaExtensions[kind] == "" {
		kind = "application/octet-stream"
	}
	file := AgentAttachment{ID: id(), Name: name, Type: kind}
	path := filepath.Join(h.attachmentDir(), file.storageName())
	out, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return AgentAttachment{}, err
	}
	file.Size, err = io.Copy(out, src)
	if err == nil {
		err = out.Sync()
	}
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		os.Remove(path)
	}
	return file, err
}

// Stream each part before taking the workspace lock. ParseMultipartForm would
// buffer uploads and impose a part-count limit on a single message.
func (h *AgentHub) readAgentMessage(w http.ResponseWriter, r *http.Request, in *postAgentMessage, files *[]AgentAttachment) bool {
	mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if mediaType != "multipart/form-data" {
		return decode(w, r, in)
	}
	reader, err := r.MultipartReader()
	if err != nil {
		fail(w, 400, "附件请求格式错误")
		return false
	}
	haveMessage := false
	for {
		part, err := reader.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			fail(w, 400, "附件传输中断，请重新发送")
			return false
		}
		switch part.FormName() {
		case "message":
			// Same metadata budget as regular JSON requests. File contents
			// never count against it.
			const maxMetadata = 12 << 20
			data, err := io.ReadAll(io.LimitReader(part, maxMetadata+1))
			if haveMessage || err != nil || len(data) > maxMetadata || json.Unmarshal(data, in) != nil {
				fail(w, 400, "消息格式错误")
				return false
			}
			haveMessage = true
		case "file":
			if !haveMessage || part.FileName() == "" {
				fail(w, 400, "请先提供消息信息，再添加文件")
				return false
			}
			if len(*files) == 0 {
				if err := os.MkdirAll(h.attachmentDir(), 0700); err != nil {
					fail(w, 500, "无法创建本地附件目录")
					return false
				}
			}
			file, err := h.saveAttachment(part)
			if err != nil {
				log.Printf("保存消息附件失败: %v", err)
				fail(w, 500, "附件未能完整保存，请检查本机存储空间后重试")
				return false
			}
			*files = append(*files, file)
		default:
			fail(w, 400, "不支持的附件字段")
			return false
		}
	}
	if !haveMessage {
		fail(w, 400, "缺少消息信息")
		return false
	}
	if len(*files) > 0 {
		if err := syncAgentDirectory(h.attachmentDir()); err != nil {
			fail(w, 500, "本地附件保存失败，请重试")
			return false
		}
	}
	return true
}

func (a *App) agentsAttachment(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	mid, fid := r.PathValue("id"), r.PathValue("file")
	if !validID.MatchString(fid) {
		http.NotFound(w, r)
		return
	}
	h.mu.Lock()
	var file AgentAttachment
	if m, ok := h.historyLocked().byID[mid]; ok && m.Recalled == "" {
		for _, item := range m.Attachments {
			if item.ID == fid {
				file = item
				break
			}
		}
	}
	h.mu.Unlock()
	if file.ID == "" {
		http.NotFound(w, r)
		return
	}
	f, err := os.OpenInRoot(h.attachmentDir(), file.storageName())
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	if strings.HasSuffix(r.URL.Path, "/preview") {
		w.Header().Set("Cache-Control", "private, no-store")
		reply(w, http.StatusOK, previewAttachment(file, f, info.Size()))
		return
	}
	disposition := "attachment"
	if agentMediaExtensions[file.Type] != "" && r.URL.Query().Get("download") != "1" {
		disposition = "inline"
		w.Header().Set("Content-Type", file.Type)
	} else {
		w.Header().Set("Content-Type", "application/octet-stream")
	}
	w.Header().Set("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": file.Name}))
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	http.ServeContent(w, r, file.Name, info.ModTime(), f)
}

type agentImagePathsKey struct{}

func (h *AgentHub) attachmentPath(file AgentAttachment) string {
	path, _ := filepath.Abs(filepath.Join(h.attachmentDir(), file.storageName()))
	return path
}

func (h *AgentHub) turnQuoteLocked(job agentJob) *AgentMessage {
	if job.trigger == "" {
		return nil
	}
	m := h.message(job.trigger)
	if m == nil || m.QuoteID == "" || m.Channel != job.channel || m.Recalled != "" {
		return nil
	}
	source := h.message(m.QuoteID)
	if source == nil || source.Channel != job.channel || source.Recalled != "" {
		return nil
	}
	return source
}

// Include the original question, the selected reply, the trigger and an
// explicit quote. A direct reference to the same file must not send it twice.
func (h *AgentHub) turnAttachmentMessagesLocked(job agentJob) []AgentMessage {
	var messages []AgentMessage
	for i, mid := range []string{job.thread, job.trigger} {
		if mid == "" || (i > 0 && mid == job.thread) {
			continue
		}
		m := h.message(mid)
		if m != nil && m.Channel == job.channel && (m.ID == job.thread || m.Thread == job.thread) &&
			m.Recalled == "" && len(m.Attachments) > 0 {
			messages = append(messages, *m)
		}
	}
	source := h.turnSourceLocked(job)
	if source != nil && len(source.Attachments) > 0 {
		messages = append(messages, *source)
	}
	if quoted := h.turnQuoteLocked(job); quoted != nil && quoted.ID != job.thread && (source == nil || quoted.ID != source.ID) && len(quoted.Attachments) > 0 {
		messages = append(messages, *quoted)
	}
	return messages
}
