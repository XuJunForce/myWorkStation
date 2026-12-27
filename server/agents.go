package main

// Raft-style agent workspace (1:1 raft.build architecture):
// Persistent agent teammates collaborate with humans in public/private channels,
// 1-on-1 DMs, threads, numbered tasks (#1, #2...), interactive versioned Artifacts,
// scheduled Reminders, Computer/Runtime probes, and Workspace MEMORY.md files.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	agentMaxHops        = 12
	agentMaxMessages    = 50000
	agentRetainMessages = 40000
	agentMaxTraces      = 50000
	agentMaxInbox       = 10000
	agentMaxMemory      = 500
	agentCLITimeout     = 15 * time.Minute
	agentOutputLimit    = 256 << 10
	agentContextLimit   = 32000
)

type AgentMemory struct {
	ID      string `json:"id"`
	Content string `json:"content"`
	Source  string `json:"source"` // agent | human | feedback
	Created string `json:"created"`
}

type Agent struct {
	// Populated only on a copy when serializing the directory.
	WorkerState    string            `json:"workerState,omitempty"`
	WorkerID       string            `json:"workerId,omitempty"`
	Generation     uint64            `json:"generation,omitempty"`
	RuntimeCommand string            `json:"runtimeCommand,omitempty"`
	AvatarStyle    string            `json:"avatarStyle,omitempty"`
	AvatarURL      string            `json:"avatarUrl,omitempty"`
	Reasoning      string            `json:"reasoning,omitempty"`
	FastMode       bool              `json:"fastMode"`
	Env            map[string]string `json:"env,omitempty"`
	Creator        string            `json:"creator,omitempty"`

	ID         string            `json:"id"`
	Name       string            `json:"name"`
	Handle     string            `json:"handle"`
	Color      string            `json:"color"`
	Runtime    string            `json:"runtime"` // deepseek | claude | codex | doubao | hermes
	Model      string            `json:"model,omitempty"`
	Role       string            `json:"role,omitempty"`     // Member | Admin
	Computer   string            `json:"computer,omitempty"` // local | external
	Command    string            `json:"command"`
	Specialty  string            `json:"specialty"`
	Persona    string            `json:"persona"`
	Memory     []AgentMemory     `json:"memory"`
	MemoryMD   string            `json:"memoryMd,omitempty"`
	Notes      map[string]string `json:"notes,omitempty"`
	Enabled    bool              `json:"enabled"`
	Archived   bool              `json:"archived,omitempty"`
	Status     string            `json:"status"` // idle | working | error | stopped
	Activity   string            `json:"activity,omitempty"`
	ActiveIn   string            `json:"activeThread,omitempty"`
	LastError  string            `json:"lastError,omitempty"`
	LastActive string            `json:"lastActive,omitempty"`
	Created    string            `json:"created,omitempty"`
	Runs       int               `json:"runs"`
	Queue      int               `json:"queue"`
}

type AgentChannel struct {
	BotWorker     *BotWorker `json:"botWorker,omitempty"`
	People        []string   `json:"people,omitempty"`
	AllowMentions bool       `json:"allowMentions,omitempty"`
	WakeMode      string     `json:"wakeMode,omitempty"`
	Managers      []string   `json:"managers,omitempty"`
	WorkspacePath string     `json:"workspacePath,omitempty"`
	Archived      bool       `json:"archived,omitempty"`
	Left          bool       `json:"left,omitempty"`
	Notification  string     `json:"notification,omitempty"`
	CollapseLong  bool       `json:"collapseLong,omitempty"`
	ID            string     `json:"id"`
	Name          string     `json:"name"`
	Topic         string     `json:"topic"`
	Visibility    string     `json:"visibility,omitempty"` // public | private
	Pinned        bool       `json:"pinned,omitempty"`
	Section       string     `json:"section,omitempty"`
	Unread        int        `json:"unread,omitempty"`
	AlertUnread   int        `json:"alertUnread,omitempty"`
	LatestID      string     `json:"latestId,omitempty"`
	IsDM          bool       `json:"isDm,omitempty"`
	DMAgent       string     `json:"dmAgent,omitempty"`
	DMHidden      bool       `json:"dmHidden,omitempty"`
	DMSection     string     `json:"dmSection,omitempty"`
	DMUnread      int        `json:"dmUnread,omitempty"`
	DMLatest      string     `json:"dmLatest,omitempty"`
	Members       []string   `json:"members"`
	Created       string     `json:"created"`
}

type AgentMessage struct {
	BotExternal bool             `json:"botExternal,omitempty"` // Isolate webhook input and output from later privileged turns.
	AppCard     *applicationCard `json:"appCard,omitempty"`
	Reference   *FileReference   `json:"reference,omitempty"`
	SourceTask  string           `json:"sourceTask,omitempty"`
	NotifyOnce  []string         `json:"notifyOnce,omitempty"`
	ID          string           `json:"id"`
	Channel     string           `json:"channel"`
	Thread      string           `json:"thread,omitempty"` // root message ID; empty for top-level
	// Timeline marks conversations where normal replies stay in the main stream.
	// Older clients and existing threaded histories retain their original layout.
	Timeline         bool                `json:"timeline,omitempty"`
	ReplyTo          string              `json:"replyTo,omitempty"`
	Readers          []string            `json:"readers,omitempty"`
	Followers        []string            `json:"followers,omitempty"`
	Following        bool                `json:"following,omitempty"`
	Discussion       bool                `json:"discussion,omitempty"`
	HandoffReason    string              `json:"handoffReason,omitempty"`
	ChangesRequested bool                `json:"changesRequested,omitempty"`
	ReturnToSender   bool                `json:"returnToSender,omitempty"`
	HandedBack       bool                `json:"handedBack,omitempty"`
	ForwardedBy      string              `json:"forwardedBy,omitempty"`
	QuoteID          string              `json:"quoteId,omitempty"`
	Author           string              `json:"author"` // "user", "system", "inbox" or agent ID
	Kind             string              `json:"kind"`   // message | system | handoff | approval | error
	Content          string              `json:"content"`
	Attachments      []AgentAttachment   `json:"attachments,omitempty"`
	Mentions         []string            `json:"mentions,omitempty"`
	TaskID           string              `json:"taskId,omitempty"`
	ArtifactID       string              `json:"artifactId,omitempty"`
	Reactions        map[string][]string `json:"reactions,omitempty"`
	Saved            bool                `json:"saved,omitempty"`
	Pinned           bool                `json:"pinned,omitempty"`
	Recalled         string              `json:"recalled,omitempty"`
	Created          string              `json:"created"`
}

type AgentApproval struct {
	Question  bool     `json:"question,omitempty"`
	Choices   []string `json:"choices,omitempty"`
	Requester string   `json:"requester,omitempty"`
	State     string   `json:"state"` // pending | approved | rejected
	Reason    string   `json:"reason"`
	Note      string   `json:"note,omitempty"`
	Requested string   `json:"requested"`
	Decided   string   `json:"decided,omitempty"`
}

type AgentTask struct {
	ConversionKey  string         `json:"conversionKey,omitempty"`
	Separate       bool           `json:"separate,omitempty"`
	Followers      []string       `json:"followers,omitempty"`
	LockAssignee   bool           `json:"lockAssignee,omitempty"`
	Takeover       *AgentTakeover `json:"takeover,omitempty"`
	Turns          int            `json:"turns,omitempty"`
	ParentTaskID   string         `json:"parentTaskId,omitempty"`
	RequestedAgent string         `json:"requestedAgent,omitempty"`
	Result         string         `json:"result,omitempty"`
	PausedBy       string         `json:"pausedBy,omitempty"`

	Revision        uint64         `json:"revision"`
	RunID           string         `json:"runId,omitempty"`
	ID              string         `json:"id"`
	Number          int            `json:"number"`
	Channel         string         `json:"channel"`
	Thread          string         `json:"thread"`
	Title           string         `json:"title"`
	Description     string         `json:"description"`
	Status          string         `json:"status"` // todo | in_progress | in_review | done | closed
	Assignee        string         `json:"assignee"`
	CreatedBy       string         `json:"createdBy"`
	Source          string         `json:"source"`
	RequireApproval bool           `json:"requireApproval"`
	Followed        bool           `json:"followed,omitempty"`
	Approval        *AgentApproval `json:"approval,omitempty"`
	Hops            int            `json:"hops"`
	Handoffs        []string       `json:"handoffs"`
	Created         string         `json:"created"`
	Updated         string         `json:"updated"`
}

type ArtifactComment struct {
	Attachments []AgentAttachment `json:"attachments,omitempty"`
	Version     int               `json:"version,omitempty"`
	Parent      string            `json:"parent,omitempty"`
	Point       *ReviewPoint      `json:"point,omitempty"`
	MessageID   string            `json:"messageId,omitempty"`
	Resolved    string            `json:"resolved,omitempty"`
	Resolver    string            `json:"resolver,omitempty"`
	ID          string            `json:"id"`
	Author      string            `json:"author"`
	Anchor      string            `json:"anchor,omitempty"`
	Content     string            `json:"content"`
	Created     string            `json:"created"`
}

type AgentArtifact struct {
	Noticed     bool              `json:"noticed,omitempty"`
	NoticedAt   string            `json:"noticedAt,omitempty"`
	Final       bool              `json:"final,omitempty"`
	Pinned      bool              `json:"pinned,omitempty"`
	Followed    bool              `json:"followed,omitempty"`
	ReadVersion int               `json:"readVersion,omitempty"`
	Unseen      bool              `json:"unseen,omitempty"`
	Scope       string            `json:"scope,omitempty"`
	Shared      bool              `json:"shared,omitempty"`
	ID          string            `json:"id"`
	Channel     string            `json:"channel"`
	Thread      string            `json:"thread,omitempty"`
	MessageID   string            `json:"messageId,omitempty"`
	Title       string            `json:"title"`
	Kind        string            `json:"kind"` // html | markdown
	Summary     string            `json:"summary"`
	Content     string            `json:"content"`
	Version     int               `json:"version"`
	Author      string            `json:"author"`
	Comments    []ArtifactComment `json:"comments"`
	Created     string            `json:"created"`
	Updated     string            `json:"updated"`
}

type AgentReminder struct {
	Discussion string `json:"discussion,omitempty"`
	Anchor     string `json:"anchor,omitempty"`
	NextAt     string `json:"nextAt,omitempty"`
	Repeat     bool   `json:"repeat,omitempty"`
	ID         string `json:"id"`
	AgentID    string `json:"agentId"`
	Channel    string `json:"channel"`
	Thread     string `json:"thread,omitempty"`
	Note       string `json:"note"`
	Schedule   string `json:"schedule"` // e.g. "每日 09:00" or "2 小时后"
	Status     string `json:"status"`   // active | fired | canceled
	Created    string `json:"created"`
}

type AgentTrace struct {
	Execution  string `json:"execution,omitempty"`
	ImageCount int    `json:"imageCount,omitempty"`
	TriggerID  string `json:"triggerId,omitempty"`
	Runtime    string `json:"runtime,omitempty"`
	Model      string `json:"model,omitempty"`
	Reasoning  string `json:"reasoning,omitempty"`
	ID         string `json:"id"`
	TaskID     string `json:"taskId,omitempty"`
	MessageID  string `json:"messageId,omitempty"`
	Channel    string `json:"channel,omitempty"`
	Actor      string `json:"actor"` // agent ID, "user" or "router"
	Action     string `json:"action"`
	Input      string `json:"input,omitempty"`
	Output     string `json:"output,omitempty"`
	Reason     string `json:"reason,omitempty"`
	Error      string `json:"error,omitempty"`
	DurationMs int64  `json:"durationMs,omitempty"`
	Created    string `json:"created"`
}

type InboxItem struct {
	ID             string `json:"id"`
	Source         string `json:"source"` // doc_comment | monitor_alert | document | manual
	Title          string `json:"title"`
	Body           string `json:"body"`
	Ref            string `json:"ref,omitempty"`
	Category       string `json:"category"`
	SuggestedAgent string `json:"suggestedAgent"`
	Reason         string `json:"reason"`
	Status         string `json:"status"` // new | routed | dismissed
	TaskID         string `json:"taskId,omitempty"`
	Created        string `json:"created"`
}

type RuntimeProbe struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Command   string `json:"command"`
	Installed bool   `json:"installed"`
	Path      string `json:"path,omitempty"`
}

type ComputerInfo struct {
	DiskUsedPercent   *float64       `json:"diskUsedPercent,omitempty"`
	MemoryUsedPercent *float64       `json:"memoryUsedPercent,omitempty"`
	Description       string         `json:"description,omitempty"`
	Hostname          string         `json:"hostname"`
	ID                string         `json:"id"`
	Name              string         `json:"name"`
	Slug              string         `json:"slug"`
	OS                string         `json:"os"`
	Version           string         `json:"version"`
	Status            string         `json:"status"`
	Workdir           string         `json:"workdir"`
	Created           string         `json:"created"`
	DetectedRuntimes  []RuntimeProbe `json:"detectedRuntimes"`
}

type FormerAgent struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Handle string `json:"handle"`
	Color  string `json:"color"`
}

type AgentWorkspace struct {
	Bots                *BotSpace            `json:"bots,omitempty"`
	ActivityDone        map[string]string    `json:"activityDone,omitempty"`
	Preferences         WorkspacePreferences `json:"preferences,omitempty"`
	AgentEvents         []AgentEvent         `json:"agentEvents,omitempty"`
	PendingJobs         []AgentQueuedJob     `json:"pendingJobs,omitempty"`
	Routing             AgentRouting         `json:"routing"`
	FormerAgents        []FormerAgent        `json:"formerAgents,omitempty"`
	ComputerCreated     string               `json:"computerCreated,omitempty"`
	ComputerName        string               `json:"computerName,omitempty"`
	ComputerDescription string               `json:"computerDescription,omitempty"`
	Humans              []HumanMember        `json:"humans"`
	Invitations         []MemberInvitation   `json:"invitations"`
	InviteLink          *MemberInviteLink    `json:"inviteLink,omitempty"`

	Version     int             `json:"version"`
	NextTaskNum int             `json:"nextTaskNum,omitempty"`
	Agents      []Agent         `json:"agents"`
	Channels    []AgentChannel  `json:"channels"`
	Messages    []AgentMessage  `json:"messages"`
	Tasks       []AgentTask     `json:"tasks"`
	Artifacts   []AgentArtifact `json:"artifacts,omitempty"`
	Reminders   []AgentReminder `json:"reminders,omitempty"`
	Traces      []AgentTrace    `json:"traces"`
	Inbox       []InboxItem     `json:"inbox"`
}

type agentJob struct {
	restricted  bool
	contextTask string // Read and reply inside this task without claiming ownership.
	id          string
	generation  uint64
	revision    uint64
	agent       string
	channel     string
	thread      string
	taskID      string
	trigger     string // message ID that triggered the run
	request     string
	hops        int
	queuedAt    string
	replyOnly   bool
}

// AgentRunner executes one agent turn and returns raw output (with protocol directives).
type AgentRunner func(ctx context.Context, ag Agent, prompt string) (string, error)

type AgentHub struct {
	botMode              bool
	processes            processRegistry
	links                deviceLinks
	integrationTransport http.RoundTripper
	portalOrigin         string
	mailer               func(string, string, string) error
	private              collaborationPrivate
	pushPair             *devicePairing
	db                   *workspaceDB
	archive              []AgentMessage
	archiveFile          string
	archiveDirty         bool
	stagedJobs           []agentJob
	historyRevision      uint64
	history              *agentHistoryIndex
	computerView         ComputerInfo
	computerChecked      time.Time
	quota                codexQuotaCache
	offlineMode          bool
	computerMetadata     [2]string

	mutation     *agentMutation
	savePending  bool
	viewEpoch    string
	viewRevision uint64

	mu      sync.Mutex
	root    string
	ws      AgentWorkspace
	queues  map[string]chan agentJob
	cancels map[string]context.CancelFunc
	running sync.WaitGroup
	Runner  AgentRunner
	Workdir string
	harness *DPSK
}

func defaultAgentMemoryMD(ag Agent) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# %s\n\n## Role\n%s\n\n## Persona & Working Style\n%s\n\n## Long-Term Notes\n", ag.Name, ag.Specialty, ag.Persona)
	for _, m := range ag.Memory {
		fmt.Fprintf(&b, "- %s\n", m.Content)
	}
	return b.String()
}

func defaultAgentWorkspace() AgentWorkspace {
	t := now()
	return AgentWorkspace{
		Version: 1, NextTaskNum: 1, Agents: []Agent{}, Messages: []AgentMessage{}, Tasks: []AgentTask{},
		Channels: []AgentChannel{
			{ID: "general", Name: "all", Visibility: "public", Pinned: true, Members: []string{}, Created: t},
			{ID: "inbox", Name: "收件箱任务", Visibility: "public", Pinned: true, Members: []string{}, Created: t},
		},
		Artifacts: []AgentArtifact{}, Reminders: []AgentReminder{}, Traces: []AgentTrace{}, Inbox: []InboxItem{},
	}
}

func openAgentHub(root string) (*AgentHub, error) { return loadAgentHub(root, nil) }
func loadAgentHub(root string, db *workspaceDB) (*AgentHub, error) {
	return loadHub(root, db, false)
}

func loadHub(root string, db *workspaceDB, botMode bool) (*AgentHub, error) {
	h := &AgentHub{botMode: botMode, db: db, root: root, viewEpoch: id(), ws: defaultAgentWorkspace(), queues: map[string]chan agentJob{}, cancels: map[string]context.CancelFunc{}}
	h.Runner = h.runReal
	h.Workdir, _ = os.Getwd()
	if botMode {
		h.ws.Channels = []AgentChannel{}
		h.ws.Bots = &BotSpace{Profiles: map[string]*BotProfile{}}
	}
	b, err := db.read(root, h.manifest())
	if err == nil {
		var loaded agentWorkspaceDisk
		if e := json.Unmarshal(b, &loaded); e != nil {
			return nil, fmt.Errorf("Agent 工作区损坏，保留文件并停止启动: %w", e)
		}
		if loaded.Version != 1 {
			return nil, errors.New("不支持的 Agent 工作区版本")
		}
		h.ws, h.private = loaded.AgentWorkspace, loaded.Private
		if botMode != (h.ws.Bots != nil) {
			return nil, errors.New("工作区类型不匹配")
		}
		if botMode && h.ws.Bots.Profiles == nil {
			h.ws.Bots.Profiles = map[string]*BotProfile{}
		}
		if err := h.loadArchive(loaded.ArchiveFile); err != nil {
			return nil, fmt.Errorf("无法读取 Agent 消息归档，保留文件并停止启动: %w", err)
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	if botMode {
		for _, b := range h.ws.Bots.Profiles {
			for i := range b.Runs {
				if b.Runs[i].Delivery == "sending" {
					b.Runs[i].Delivery = "unknown"
				}
			}
		}
	}
	if len(h.ws.Humans) == 0 {
		h.ws.Humans = []HumanMember{{ID: "user", Name: "我", Handle: "user", Role: "Owner", Color: "#0198a7", Created: now()}}
	}
	if h.ws.ComputerCreated == "" {
		h.ws.ComputerCreated = firstNonEmpty(h.ws.Humans[0].Created, now())
	}
	if h.ws.Invitations == nil {
		h.ws.Invitations = []MemberInvitation{}
	}
	// Repair legacy handles generated from Chinese names without changing IDs or references.
	for i := range h.ws.Agents {
		if !reHandleContent.MatchString(h.ws.Agents[i].Handle) {
			base := normalizeAgentHandle(h.ws.Agents[i].Name)
			if base == "" {
				base = "agent-" + id()[:6]
			}
			candidate := base
			for suffix := 2; h.agentIdx(candidate) >= 0; suffix++ {
				candidate = fmt.Sprintf("%s-%d", base, suffix)
			}
			h.ws.Agents[i].Handle = candidate
		}
	}
	// Normalize & backfill fields for 1:1 raft.build compatibility.
	for i := range h.ws.Agents {
		if h.ws.Agents[i].Enabled {
			h.ws.Agents[i].Status = "idle"
		} else {
			h.ws.Agents[i].Status = "stopped"
		}
		h.ws.Agents[i].Activity, h.ws.Agents[i].ActiveIn, h.ws.Agents[i].Queue = "", "", 0
		if h.ws.Agents[i].Memory == nil {
			h.ws.Agents[i].Memory = []AgentMemory{}
		}
		if h.ws.Agents[i].Role == "" {
			h.ws.Agents[i].Role = "Member"
		}
		if h.ws.Agents[i].Computer == "" {
			h.ws.Agents[i].Computer = "local"
		}
		if ag := &h.ws.Agents[i]; canonicalMemberRuntime(ag.Runtime) == "deepseek" {
			ag.Runtime, ag.Command = "deepseek", harnessCommand
			ag.Model = normalizeRuntimeModel(ag.Runtime, ag.Model)
		} else if ag.Model == "" {
			h.ws.Agents[i].Model = h.ws.Agents[i].Runtime
		}
		if h.ws.Agents[i].Created == "" {
			h.ws.Agents[i].Created = now()
		}
		if !botMode && h.ws.Agents[i].MemoryMD == "" && !h.ws.Agents[i].Archived {
			h.ws.Agents[i].MemoryMD = defaultAgentMemoryMD(h.ws.Agents[i])
		}
		if len(h.ws.Agents[i].Notes) == 0 && !h.ws.Agents[i].Archived {
			h.ws.Agents[i].Notes = map[string]string{}
		}
	}
	for i := range h.ws.Channels {
		if ch := &h.ws.Channels[i]; ch.IsDM {
			ch.Visibility = "private"
			ch.Members = []string{ch.DMAgent}
			if ai := h.agentIdx(ch.DMAgent); ai >= 0 && (!botMode || ch.ID == "dm:"+ch.DMAgent) {
				ch.Name, ch.Topic = h.ws.Agents[ai].Name, h.ws.Agents[ai].Specialty
			}
		}
		if h.ws.Channels[i].Visibility == "" {
			h.ws.Channels[i].Visibility = "public"
		}
		// 1:1 raft.build: the universal channel is #all (displayed as "#all" via the hash badge).
		if h.ws.Channels[i].ID == "general" && (h.ws.Channels[i].Name == "综合" || h.ws.Channels[i].Name == "general") {
			h.ws.Channels[i].Name = "all"
		}
	}
	maxNum := 0
	for i := range h.ws.Tasks {
		if h.ws.Tasks[i].Number > maxNum {
			maxNum = h.ws.Tasks[i].Number
		}
	}
	for i := range h.ws.Tasks {
		if h.ws.Tasks[i].Number <= 0 {
			maxNum++
			h.ws.Tasks[i].Number = maxNum
		}
	}
	if h.ws.NextTaskNum <= maxNum {
		h.ws.NextTaskNum = maxNum + 1
	}
	if h.ws.Artifacts == nil {
		h.ws.Artifacts = []AgentArtifact{}
	}
	if h.ws.Reminders == nil {
		h.ws.Reminders = []AgentReminder{}
	}
	if h.ws.Agents == nil {
		h.ws.Agents = []Agent{}
	}
	h.trimAppState(true)
	h.recoverProcessesLocked()
	if db != nil && os.IsNotExist(err) {
		if e := h.saveWorkspaceLocked(); e != nil {
			return nil, e
		}
	}
	return h, nil
}

func (h *AgentHub) nextTaskNumLocked() int {
	if h.ws.NextTaskNum <= 0 {
		h.ws.NextTaskNum = len(h.ws.Tasks) + 1
	}
	n := h.ws.NextTaskNum
	h.ws.NextTaskNum++
	return n
}

// ---------- lookups ----------

func (h *AgentHub) agentIdx(idOrHandle string) int {
	k := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(idOrHandle)), "@")
	for i, a := range h.ws.Agents {
		if strings.ToLower(a.ID) == k || strings.ToLower(a.Handle) == k {
			return i
		}
	}
	return -1
}
func (h *AgentHub) taskIdx(tid string) int {
	for i, t := range h.ws.Tasks {
		if t.ID == tid {
			return i
		}
	}
	return -1
}
func (h *AgentHub) channelIdx(cid string) int {
	for i, c := range h.ws.Channels {
		if c.ID == cid {
			return i
		}
	}
	return -1
}
func (h *AgentHub) ensureDMChannelLocked(cid string) int {
	if i := h.channelIdx(cid); i >= 0 {
		return i
	}
	if !strings.HasPrefix(cid, "dm:") {
		return -1
	}
	agID := strings.TrimPrefix(cid, "dm:")
	ai := h.agentIdx(agID)
	if ai < 0 || h.ws.Agents[ai].ID != agID {
		return -1
	}
	ag := h.ws.Agents[ai]
	c := AgentChannel{
		ID:         "dm:" + ag.ID,
		Name:       ag.Name,
		Topic:      ag.Specialty,
		Visibility: "private",
		IsDM:       true,
		DMAgent:    ag.ID,
		Members:    []string{ag.ID},
		Created:    now(),
	}
	h.ws.Channels = append(h.ws.Channels, c)
	return len(h.ws.Channels) - 1
}
func (h *AgentHub) taskForThread(thread string) int {
	for i, t := range h.ws.Tasks {
		if t.Thread == thread && t.Status != "closed" {
			return i
		}
	}
	return -1
}

var reMention = regexp.MustCompile(`@([\p{L}\p{N}][\p{L}\p{N}_\-]*)`)
var reHandleContent = regexp.MustCompile(`[\p{L}\p{N}]`)
var reHandleInvalid = regexp.MustCompile(`[^\p{L}\p{N}_\-]+`)

func normalizeAgentHandle(value string) string {
	return strings.Trim(reHandleInvalid.ReplaceAllString(strings.ToLower(strings.TrimPrefix(strings.TrimSpace(value), "@")), "-"), "-")
}

func (h *AgentHub) parseMentions(s string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, m := range reMention.FindAllStringSubmatchIndex(s, -1) {
		if !mentionBoundary(s, m[0]) {
			continue
		}
		if i := h.agentIdx(s[m[2]:m[3]]); i >= 0 && !seen[h.ws.Agents[i].ID] {
			seen[h.ws.Agents[i].ID] = true
			out = append(out, h.ws.Agents[i].ID)
		}
	}
	return out
}

func clip(s string, n int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) <= n {
		return string(r)
	}
	return string(r[:n]) + "…"
}

func (h *AgentHub) addMessageLocked(m AgentMessage) AgentMessage {
	m.ID, m.Created = id(), now()
	if m.Kind == "" {
		m.Kind = "message"
	}
	if m.Thread != "" && m.TaskID != "" {
		if ti := h.taskIdx(m.TaskID); ti >= 0 && h.ws.Tasks[ti].Separate && h.ws.Tasks[ti].Thread == m.Thread {
			m.Discussion = true
		}
	}
	if m.Thread == "" && m.Kind == "message" && h.canAccessLocked(m.Author, m.Channel) {
		m.Followers = addParticipant(m.Followers, m.Author)
	}
	h.ws.Messages = append(h.ws.Messages, m)
	h.trackParticipantsLocked(m)
	if ci := h.channelIdx(m.Channel); ci >= 0 {
		ch := &h.ws.Channels[ci]
		incoming := m.Author != "user" && !(m.Thread != "" && m.ArtifactID != "") && (m.Kind == "message" || m.Kind == "error" || m.Kind == "approval")
		if m.Author == "user" {
			ch.AlertUnread = 0
		} else if incoming && h.shouldAlertLocked(*ch, m) {
			ch.AlertUnread++
			h.stagePushLocked(m)
		}
		if ch.IsDM {
			ch.DMHidden, ch.DMLatest = false, m.ID
			if m.Author == "user" {
				ch.DMUnread = 0
			} else if incoming {
				ch.DMUnread++
			}
		} else {
			ch.LatestID = m.ID
			if m.Author == "user" {
				ch.Unread = 0
			} else if incoming {
				ch.Unread++
			}
		}
	}
	h.historyRevision++
	if !m.BotExternal {
		h.publishAgentEventsLocked(m)
	}
	return m
}
func (h *AgentHub) traceLocked(t AgentTrace) {
	t.ID, t.Created = id(), now()
	h.ws.Traces = append(h.ws.Traces, t)
}
func (h *AgentHub) touchTask(i int) { h.ws.Tasks[i].Updated = now() }

// ---------- scheduling ----------

func (h *AgentHub) rememberLocked(ai int, content, source string) {
	content = clip(content, 300)
	for _, m := range h.ws.Agents[ai].Memory {
		if m.Content == content {
			return
		}
	}
	if h.botMode {
		ag := &h.ws.Agents[ai]
		if len([]rune(ag.MemoryMD))+len([]rune(content))+3 > 64000 {
			h.traceLocked(AgentTrace{Actor: ag.ID, Action: "memory_full", Reason: "记忆已满，请先整理 MEMORY.md"})
			return
		}
		h.backupBotMemoryLocked(ag)
	}
	mem := append(h.ws.Agents[ai].Memory, AgentMemory{ID: id(), Content: content, Source: source, Created: now()})
	if len(mem) > agentMaxMemory {
		mem = mem[len(mem)-agentMaxMemory:]
	}
	h.ws.Agents[ai].Memory = mem
	h.ws.Agents[ai].MemoryMD += "\n- " + content
}

// ---------- inbox classification (deterministic rules) ----------

type inboxRule struct {
	category, agent string
	keywords        []string
}

var inboxRules = []inboxRule{
	{"系统诊断", "deepseek", []string{"温度", "功耗", "风扇", "磁盘", "指标", "监控", "余额", "告警", "cpu", "内存", "负载"}},
	{"测试与补丁", "codex", []string{"测试", "脚本", "补丁", "patch", "单元", "ci", "复现"}},
	{"代码工程", "claude-code", []string{"代码", "bug", "报错", "函数", "重构", "接口", "api", "组件", "typescript", "golang"}},
	{"中文写作", "doubao", []string{"润色", "摘要", "总结", "校对", "写作", "翻译", "文案", "措辞", "错别字"}},
}

func classifyInbox(source, text string) (category, agent, reason string) {
	low := strings.ToLower(text)
	if source == "monitor_alert" {
		return "系统诊断", "deepseek", "来源为监控告警"
	}
	for _, r := range inboxRules {
		for _, k := range r.keywords {
			if strings.Contains(low, k) {
				return r.category, r.agent, fmt.Sprintf("命中关键词「%s」", k)
			}
		}
	}
	if source == "doc_comment" || source == "document" {
		return "文档审阅", "claude-code", "来源为文档评论，默认交给文档审阅"
	}
	return "综合路由", "hermes", "未命中规则，交给协调者拆解"
}

// ---------- HTTP ----------

func (a *App) agentsGet(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	reply(w, 200, h.snapshotLocked(r))
}

func firstNonEmpty(a, b string) string {
	if strings.TrimSpace(a) != "" {
		return a
	}
	return b
}
func suffix(note string) string {
	if note == "" {
		return ""
	}
	return "：" + note
}

func (a *App) agentsCreateAgent(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Bot            botSeed           `json:"bot"`
		WorkerID       string            `json:"workerId"`
		Name           string            `json:"name"`
		Handle         string            `json:"handle"`
		Runtime        string            `json:"runtime"`
		Model          string            `json:"model"`
		Role           string            `json:"role"`
		Color          string            `json:"color"`
		Specialty      string            `json:"specialty"`
		Persona        string            `json:"persona"`
		Computer       string            `json:"computer"`
		Reasoning      string            `json:"reasoning"`
		Env            map[string]string `json:"env"`
		FastMode       bool              `json:"fastMode"`
		WorkDir        string            `json:"workDir"`
		RuntimeCommand string            `json:"runtimeCommand"`
	}
	if !decode(w, r, &in) {
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	name := strings.TrimSpace(in.Name)
	if h.botMode && (len([]rune(name)) > 40 || strings.ContainsAny(name, "\r\n") || len([]rune(in.Handle)) > 48 || in.WorkerID != "") {
		fail(w, 400, "请检查 Bot 的名称、标识和运行位置")
		return
	}
	if name == "" {
		fail(w, 400, "Agent 名称不能为空")
		return
	}
	handle := normalizeAgentHandle(in.Handle)
	if handle == "" {
		handle = normalizeAgentHandle(name)
		if handle == "" {
			handle = "agent-" + id()[:6]
		}
	}
	for _, former := range h.ws.FormerAgents {
		if former.ID == handle || former.Handle == handle {
			fail(w, 409, "该 @handle 属于已删除的 Agent，请使用新的标识")
			return
		}
	}
	if h.agentIdx(handle) >= 0 || slices.ContainsFunc(h.ws.Humans, func(p HumanMember) bool { return p.Handle == handle || p.ID == handle }) || handle == "system" || handle == "inbox" || handle == "user" {
		fail(w, 409, "该 @handle 已被使用")
		return
	}
	rt := canonicalMemberRuntime(in.Runtime)
	cmdMap := map[string]string{
		"claude":       "claude -p --output-format text",
		"claude code":  "claude -p --output-format text",
		"codex":        "codex exec --sandbox read-only",
		"codex cli":    "codex exec --sandbox read-only",
		"built-in pi":  "pi-agent --builtin",
		"pi":           "pi-agent --query",
		"kimi code":    "kimi-cli --agent",
		"kimi":         "kimi-cli --agent",
		"deepseek":     harnessCommand,
		"doubao":       "doubao -p --permission-mode ask_always",
		"doubao cli":   "doubao -p --permission-mode ask_always",
		"hermes":       "hermes-agent --query",
		"hermes agent": "hermes-agent --query",
		"openhands":    "openhands --agent",
		"aider":        "aider --yes",
		"cline":        "cline-cli --agent",
		"continue":     "continue-cli run",
		"goose":        "goose agent",
		"qwen":         "qwen-code --interactive",
	}
	cmd, ok := cmdMap[rt]
	if !ok {
		fail(w, 400, "不支持的运行时")
		return
	}
	if h.botMode && !slices.Contains([]string{"codex", "claude", "deepseek", "doubao", "hermes"}, rt) {
		fail(w, 400, "请选择本机支持的 Bot 运行时")
		return
	}
	role := "Member"
	if in.Role == "Admin" {
		role = "Admin"
	}
	color := strings.TrimSpace(in.Color)
	if color == "" {
		palette := []string{"#0ea5e9", "#f97316", "#10b981", "#ec4899", "#6366f1", "#0198a7", "#eab308"}
		color = palette[len(h.ws.Agents)%len(palette)]
	}
	comp := firstNonEmpty(in.Computer, h.computerInfoLocked().Name)
	ag := Agent{
		ID:        handle,
		Name:      clip(name, 40),
		Handle:    handle,
		Color:     color,
		Runtime:   rt,
		Model:     normalizeRuntimeModel(rt, in.Model),
		Role:      role,
		Computer:  comp,
		Reasoning: in.Reasoning, FastMode: in.FastMode, Env: in.Env, Creator: "user", RuntimeCommand: strings.TrimSpace(in.RuntimeCommand),
		Command:   cmd,
		Specialty: clip(in.Specialty, 3000),
		Persona:   clip(firstNonEmpty(in.Persona, "专注负责自己领域的 AI 队友，结论先行，主动认领和同步任务进度。"), 1000),
		Memory:    []AgentMemory{},
		Enabled:   true,
		Status:    "idle",
		Created:   now(),
	}
	if err := h.validateRuntimeConfig(ag); err != nil {
		fail(w, 400, err.Error())
		return
	}
	if in.WorkerID != "" {
		if err := h.bindDevice(&ag, in.WorkerID); err != nil {
			fail(w, 400, err.Error())
			return
		}
	}
	ag.MemoryMD = defaultAgentMemoryMD(ag)
	ag.Notes = map[string]string{}
	h.ws.Agents = append(h.ws.Agents, ag)
	if h.botMode {
		if err := h.initBotLocked(&h.ws.Agents[len(h.ws.Agents)-1], in.Bot, in.Persona); err != nil {
			fail(w, 400, err.Error())
			return
		}
		ag = h.ws.Agents[len(h.ws.Agents)-1]
	}
	// New agents automatically join #general (#all)
	if ci := h.channelIdx("general"); !h.botMode && ci >= 0 && h.ws.Channels[ci].Visibility != "private" {
		h.ws.Channels[ci].Members = append(h.ws.Channels[ci].Members, ag.ID)
		m := h.addMessageLocked(AgentMessage{Channel: "general", Author: "system", Kind: "system", Content: fmt.Sprintf("新 Agent 队友 %s (@%s · %s) 已加入工作区。", ag.Name, ag.Handle, ag.Runtime)})
		if h.ws.Preferences.Introduce && !h.ws.Preferences.HideAll {
			h.enqueueLocked(agentJob{agent: ag.ID, channel: "general", thread: m.ID, trigger: m.ID, request: "请在 #all 用一句话介绍自己和能帮大家做的事。只用中文回复问候语。", replyOnly: true, restricted: ag.Runtime == "codex"})
		}
	}
	h.traceLocked(AgentTrace{Actor: "user", Action: "create_agent", Output: "@" + ag.Handle, Reason: "创建新 Agent 成员：" + ag.Specialty})
	if !h.persistRequestLocked(w) {
		return
	}
	out := h.snapshotLocked(r)
	out["agent"] = ag
	reply(w, 201, out)
}

func (a *App) agentsUpdateAgent(w http.ResponseWriter, r *http.Request) {
	var in struct {
		BotIcon        *string            `json:"botIcon"`
		AvatarStyle    *string            `json:"avatarStyle"`
		AvatarURL      *string            `json:"avatarUrl"`
		RuntimeCommand *string            `json:"runtimeCommand"`
		Name           *string            `json:"name"`
		Persona        *string            `json:"persona"`
		Specialty      *string            `json:"specialty"`
		Runtime        *string            `json:"runtime"`
		Model          *string            `json:"model"`
		Role           *string            `json:"role"`
		Enabled        *bool              `json:"enabled"`
		Color          *string            `json:"color"`
		Reasoning      *string            `json:"reasoning"`
		FastMode       *bool              `json:"fastMode"`
		Env            *map[string]string `json:"env"`
	}
	if !decode(w, r, &in) {
		return
	}
	if in.AvatarURL != nil && !validMemberAvatarURL(*in.AvatarURL) {
		fail(w, 400, "头像必须来自本地上传")
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	ai := h.agentIdx(r.PathValue("id"))
	if ai < 0 {
		fail(w, 404, "Agent 不存在")
		return
	}
	stored := &h.ws.Agents[ai]
	candidate := *stored
	ag := &candidate
	if ag.Archived {
		fail(w, 409, "已归档 Agent 为只读")
		return
	}
	if in.AvatarStyle != nil {
		ag.AvatarStyle = *in.AvatarStyle
		ag.AvatarURL = ""
	}
	if in.AvatarURL != nil {
		ag.AvatarURL = *in.AvatarURL
	}
	if in.Reasoning != nil {
		ag.Reasoning = *in.Reasoning
	}
	if in.FastMode != nil {
		ag.FastMode = *in.FastMode
	}
	if in.Env != nil {
		ag.Env = *in.Env
	}
	if in.Color != nil {
		ag.Color = *in.Color
	}
	if in.Name != nil && strings.TrimSpace(*in.Name) != "" {
		ag.Name = clip(*in.Name, 40)
	}
	if in.Persona != nil {
		if h.botMode {
			if len([]rune(*in.Persona)) > 32000 {
				fail(w, 400, "SOUL.md 最多 32000 个字符")
				return
			}
			ag.Persona = *in.Persona
		} else {
			ag.Persona = clip(*in.Persona, 1000)
		}
	}
	if in.Specialty != nil {
		ag.Specialty = clip(*in.Specialty, 3000)
	}
	if in.Runtime != nil && strings.TrimSpace(*in.Runtime) != "" {
		rt := canonicalMemberRuntime(*in.Runtime)
		cmdMap := map[string]string{
			"claude":   "claude -p --output-format text",
			"codex":    "codex exec --sandbox read-only",
			"deepseek": harnessCommand,
			"doubao":   "doubao -p --permission-mode ask_always",
			"hermes":   "hermes-agent --query",
		}
		if cmd, ok := cmdMap[rt]; ok {
			if ag.Runtime != rt {
				if in.Model == nil {
					ag.Model = ""
				}
				if in.Reasoning == nil {
					ag.Reasoning = ""
				}
				if in.FastMode == nil {
					ag.FastMode = false
				}
				ag.RuntimeCommand = ""
				if in.Env == nil {
					cleaned := map[string]string{}
					for k, v := range ag.Env {
						if !strings.HasPrefix(k, "ANTHROPIC_") {
							cleaned[k] = v
						}
					}
					ag.Env = cleaned
				}
			}
			ag.Runtime = rt
			ag.Command = cmd
		} else {
			fail(w, 400, "不支持的运行时")
			return
		}
	}
	if in.Model != nil {
		ag.Model = normalizeRuntimeModel(ag.Runtime, clip(*in.Model, 120))
	}
	if in.RuntimeCommand != nil {
		ag.RuntimeCommand = strings.TrimSpace(*in.RuntimeCommand)
	}
	if in.Role != nil && (*in.Role == "Member" || *in.Role == "Admin") {
		ag.Role = *in.Role
	}
	if in.Enabled != nil {
		ag.Enabled = *in.Enabled
		if ag.Enabled && ag.Status == "stopped" {
			ag.Status = "idle"
		} else if !ag.Enabled {
			ag.Status = "stopped"
		}
	}
	if in.Runtime != nil || in.Model != nil || in.Reasoning != nil || in.FastMode != nil || in.Env != nil || in.RuntimeCommand != nil {
		if err := h.validateRuntimeConfig(*ag); err != nil {
			fail(w, 400, err.Error())
			return
		}
	}
	if ag.WorkerID != "" && !validDeviceConfiguration(*ag) {
		fail(w, 400, "配对设备需使用标准 Codex CLI 和受支持的模型、推理强度。自定义命令或环境需先迁回本机")
		return
	}
	if h.botMode {
		if in.Name != nil {
			ag.Name = strings.TrimSpace(*in.Name)
			if !botName(ag.Name, 40) || h.botNameTaken(ag.Name, ag.ID) {
				fail(w, 409, "请填写未使用的 Bot 名称，最多 40 个字符")
				return
			}
		}
		if !standardBotRuntime(*ag) {
			if slices.ContainsFunc(h.ws.Channels, func(ch AgentChannel) bool { return ch.DMAgent == ag.ID && ch.BotWorker != nil && !ch.Archived }) {
				fail(w, 409, "请先关闭该 Bot 的独立代码工作区，再改用其他运行时或自定义配置")
				return
			}
			for i := range h.ws.Bots.Profiles[ag.ID].Rules {
				rule := &h.ws.Bots.Profiles[ag.ID].Rules[i]
				if (rule.Kind != "schedule" || rule.Routine != "") && rule.Enabled {
					fail(w, 409, "请先暂停外部连接器、主动建议和记忆整理，再更新运行时配置")
					return
				}
			}
		}
		if in.BotIcon != nil {
			h.ws.Bots.Profiles[ag.ID].Icon = clip(*in.BotIcon, 8)
		}
		if in.Runtime != nil && ag.Runtime != stored.Runtime && slices.ContainsFunc(h.ws.PendingJobs, func(j AgentQueuedJob) bool { return j.Agent == ag.ID }) {
			fail(w, 409, "请等待本轮工作结束后再切换运行时")
			return
		}
	}
	changedEnabled := stored.Enabled != candidate.Enabled
	*stored = candidate
	if ci := h.channelIdx("dm:" + candidate.ID); ci >= 0 {
		h.ws.Channels[ci].Name, h.ws.Channels[ci].Topic = candidate.Name, candidate.Specialty
	}
	if changedEnabled {
		if !ag.Enabled {
			h.endAgentProcessesLocked(ag.ID, "Agent 已停止")
		}
		h.invalidateAgentLocked(candidate.ID)
	}
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 200, h.snapshotLocked(r))
}

func (a *App) agentsDeleteAgent(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	aid := r.PathValue("id")
	ai := h.agentIdx(aid)
	if ai < 0 {
		fail(w, 404, "Agent 不存在")
		return
	}
	// 1:1 raft.build Archive Agent: the profile and messages stay visible (read-only),
	// the agent stops working and its reminders are canceled. The workspace is kept or
	// dropped per the caller's choice (workspace file deletion is a no-op here).
	workspace := r.URL.Query().Get("workspace")
	if workspace != "delete" {
		workspace = "keep"
	}
	ag := &h.ws.Agents[ai]
	remove := r.URL.Query().Get("mode") == "delete"
	if h.botMode {
		h.archiveBotLocked(ag.ID, remove, workspace == "delete")
	}
	if ag.Archived && !remove {
		fail(w, 404, "Agent 已归档")
		return
	}
	ag.Archived = true
	ag.Enabled = false
	ag.Status = "stopped"
	if workspace == "delete" {
		ag.Memory = []AgentMemory{}
		ag.MemoryMD = ""
		ag.Notes = map[string]string{}
	}
	// Keep the original DM address and preferences for read-only history.
	if ci := h.channelIdx("dm:" + ag.ID); ci >= 0 && remove {
		h.ws.Channels[ci].Archived = true
		h.ws.Channels[ci].Pinned = false
	}
	// Cancel its scheduled reminders.
	rems := []AgentReminder{}
	for _, r := range h.ws.Reminders {
		if r.AgentID != ag.ID {
			rems = append(rems, r)
		}
	}
	h.ws.Reminders = rems
	// Unassign open tasks; message history is kept (raft archive semantics).
	for i := range h.ws.Tasks {
		t := &h.ws.Tasks[i]
		if t.Assignee == ag.ID && t.Status != "done" && t.Status != "closed" {
			h.invalidateTaskLocked(t)
			t.Assignee = ""
			t.Status = "todo"
			t.Updated = now()
		}
	}
	canceledID := ag.ID
	h.stopJobsLocked(func(job AgentQueuedJob) bool { return job.Agent == canceledID })
	if !remove {
		h.traceLocked(AgentTrace{Actor: "user", Action: "archive_agent", Output: "@" + ag.Handle, Reason: "Agent 已归档（工作区：" + workspace + "）；停止工作、取消提醒，档案与消息只读保留"})
	}
	if remove {
		// Preserve only author attribution, never runtime credentials or workspace files.
		h.ws.FormerAgents = append(h.ws.FormerAgents, FormerAgent{ID: ag.ID, Name: ag.Name, Handle: ag.Handle, Color: ag.Color})
		for i := range h.ws.Channels {
			members := []string{}
			for _, member := range h.ws.Channels[i].Members {
				if member != ag.ID {
					members = append(members, member)
				}
			}
			h.ws.Channels[i].Members = members
		}
		h.traceLocked(AgentTrace{Actor: "user", Action: "delete_agent", Output: "@" + ag.Handle, Reason: "删除 Agent 及其配置、记忆与工作区；历史消息保留作者署名"})
		h.ws.Agents = append(h.ws.Agents[:ai], h.ws.Agents[ai+1:]...)
	}
	h.endAgentProcessesLocked(canceledID, "Agent 已归档或移除")
	h.cancelAgentLocked(canceledID, true)
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 200, h.snapshotLocked(r))
}

func (a *App) agentsLifecycle(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Action   string `json:"action"` // stop_turn | stop | start | restart | reset_session | full_reset | update_memory_md | save_note | delete_note | unarchive
		MemoryMD string `json:"memoryMd"`
		Path     string `json:"path"`
		Content  string `json:"content"`
	}
	if !decode(w, r, &in) {
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	ai := h.agentIdx(r.PathValue("id"))
	if ai < 0 {
		fail(w, 404, "Agent 不存在")
		return
	}
	ag := &h.ws.Agents[ai]
	if h.botMode {
		if !slices.Contains([]string{"stop", "start", "unarchive", "restart", "stop_turn"}, in.Action) {
			fail(w, 400, "不支持的 Bot 生命周期操作")
			return
		}
		if in.Action == "stop" || in.Action == "restart" {
			h.stopJobsLocked(func(job AgentQueuedJob) bool { return job.Agent == ag.ID })
		}
	}
	if ag.Archived && in.Action != "unarchive" {
		fail(w, 409, "已归档 Agent 为只读")
		return
	}
	switch in.Action {
	case "stop_turn", "stop", "restart", "reset_session", "full_reset":
		if in.Action == "stop" || in.Action == "restart" || in.Action == "full_reset" {
			h.endAgentProcessesLocked(ag.ID, "Agent 已停止或重启")
		}
		h.invalidateAgentLocked(ag.ID)
	}
	switch in.Action {
	case "unarchive":
		ag.Archived = false
		ag.Enabled = true
		ag.Status, ag.Activity, ag.ActiveIn = "idle", "", ""
		if !h.botMode && ag.MemoryMD == "" && ag.Runtime != "external" {
			ag.MemoryMD = defaultAgentMemoryMD(*ag)
		}
		if len(ag.Notes) == 0 && ag.Runtime != "external" {
			ag.Notes = map[string]string{}
		}
		h.traceLocked(AgentTrace{Actor: "user", Action: "lifecycle", Output: "@" + ag.Handle, Reason: "取消归档并恢复 Agent (Unarchive Agent)"})
	case "stop_turn":
		h.cancelAgentLocked(ag.ID, true)
		ag.Status, ag.Activity, ag.ActiveIn = "idle", "", ""
		h.traceLocked(AgentTrace{Actor: "user", Action: "lifecycle", Output: "@" + ag.Handle, Reason: "停止当前执行轮次 (Stop Current Turn)"})
	case "stop":
		h.cancelAgentLocked(ag.ID, true)
		ag.Enabled = false
		ag.Status, ag.Activity, ag.ActiveIn = "stopped", "", ""
		h.traceLocked(AgentTrace{Actor: "user", Action: "lifecycle", Output: "@" + ag.Handle, Reason: "停止 Agent (Stop Agent)"})
	case "start":
		ag.Enabled = true
		ag.Status = "idle"
		h.traceLocked(AgentTrace{Actor: "user", Action: "lifecycle", Output: "@" + ag.Handle, Reason: "启动 Agent (Start Agent)"})
	case "restart":
		h.cancelAgentLocked(ag.ID, true)
		ag.Enabled = true
		ag.Status, ag.Activity, ag.ActiveIn = "idle", "", ""
		h.traceLocked(AgentTrace{Actor: "user", Action: "lifecycle", Output: "@" + ag.Handle, Reason: "重启 Agent 进程（保留会话与工作区文件）"})
	case "reset_session":
		ag.Enabled = true
		ag.Status, ag.Activity, ag.ActiveIn = "idle", "", ""
		h.traceLocked(AgentTrace{Actor: "user", Action: "lifecycle", Output: "@" + ag.Handle, Reason: "重置会话并重启（保留 MEMORY.md 与 notes/）"})
	case "full_reset":
		ag.Enabled = true
		ag.Status, ag.Activity, ag.ActiveIn = "idle", "", ""
		ag.Memory = []AgentMemory{}
		ag.MemoryMD = defaultAgentMemoryMD(*ag)
		ag.Notes = map[string]string{}
		h.traceLocked(AgentTrace{Actor: "user", Action: "lifecycle", Output: "@" + ag.Handle, Reason: "完全重置并重启（已清空工作区记忆与笔记）"})
	case "update_memory_md":
		ag.MemoryMD = clip(in.MemoryMD, 64000)
		h.traceLocked(AgentTrace{Actor: "user", Action: "memory", Output: "@" + ag.Handle + " MEMORY.md", Reason: "人工编辑工作区 MEMORY.md"})
	case "save_note":
		p := strings.TrimSpace(in.Path)
		if p == "" {
			fail(w, 400, "文件路径不能为空")
			return
		}
		if ag.Notes == nil {
			ag.Notes = map[string]string{}
		}
		ag.Notes[p] = clip(in.Content, 64000)
		h.traceLocked(AgentTrace{Actor: "user", Action: "memory", Output: "@" + ag.Handle + " " + p, Reason: "保存工作区文件 " + p})
	case "delete_note":
		p := strings.TrimSpace(in.Path)
		if p == "" {
			fail(w, 400, "文件路径不能为空")
			return
		}
		delete(ag.Notes, p)
		h.traceLocked(AgentTrace{Actor: "user", Action: "forget", Output: "@" + ag.Handle + " " + p, Reason: "删除工作区文件 " + p})
	default:
		fail(w, 400, "不支持的生命周期操作")
		return
	}
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 200, h.snapshotLocked(r))
}

func (a *App) agentsAddMemory(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Content string `json:"content"`
	}
	if !decode(w, r, &in) {
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	ai := h.agentIdx(r.PathValue("id"))
	if ai < 0 {
		fail(w, 404, "Agent 不存在")
		return
	}
	if h.ws.Agents[ai].Archived {
		fail(w, 409, "已归档 Agent 为只读")
		return
	}
	if strings.TrimSpace(in.Content) == "" {
		fail(w, 400, "记忆内容不能为空")
		return
	}
	h.rememberLocked(ai, in.Content, "human")
	h.traceLocked(AgentTrace{Actor: "user", Action: "memory", Output: clip(in.Content, 200), Reason: "人工为 @" + h.ws.Agents[ai].Handle + " 添加记忆"})
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 201, h.snapshotLocked(r))
}

func (a *App) agentsDeleteMemory(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	ai := h.agentIdx(r.PathValue("id"))
	if ai < 0 {
		fail(w, 404, "Agent 不存在")
		return
	}
	if h.ws.Agents[ai].Archived {
		fail(w, 409, "已归档 Agent 为只读")
		return
	}
	mid := r.PathValue("mid")
	mem := h.ws.Agents[ai].Memory
	for i, m := range mem {
		if m.ID == mid {
			h.ws.Agents[ai].Memory = append(append([]AgentMemory{}, mem[:i]...), mem[i+1:]...)
			h.ws.Agents[ai].MemoryMD = strings.ReplaceAll(h.ws.Agents[ai].MemoryMD, "\n- "+m.Content, "")
			h.traceLocked(AgentTrace{Actor: "user", Action: "forget", Output: clip(m.Content, 200), Reason: "人工删除 @" + h.ws.Agents[ai].Handle + " 的记忆"})
			if !h.persistRequestLocked(w) {
				return
			}
			reply(w, 200, h.snapshotLocked(r))
			return
		}
	}
	fail(w, 404, "记忆不存在")
}

func (a *App) agentsCreateReminder(w http.ResponseWriter, r *http.Request) {
	var in struct {
		AgentID  string `json:"agentId"`
		Channel  string `json:"channel"`
		Thread   string `json:"thread"`
		Note     string `json:"note"`
		Schedule string `json:"schedule"`
	}
	if !decode(w, r, &in) {
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	ai := h.agentIdx(in.AgentID)
	if ai < 0 {
		fail(w, 400, "Agent 不存在")
		return
	}
	if strings.TrimSpace(in.Note) == "" {
		fail(w, 400, "提醒内容不能为空")
		return
	}
	rem, err := h.newReminderLocked(h.ws.Agents[ai].ID, in.Channel, in.Thread, firstNonEmpty(in.Schedule, "每日 09:00"), in.Note, time.Now())
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	h.ws.Reminders = append(h.ws.Reminders, rem)
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 201, h.snapshotLocked(r))
}

func (a *App) agentsDeleteReminder(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	rid := r.PathValue("id")
	for i, rem := range h.ws.Reminders {
		if rem.ID == rid {
			h.ws.Reminders = append(append([]AgentReminder{}, h.ws.Reminders[:i]...), h.ws.Reminders[i+1:]...)
			if !h.persistRequestLocked(w) {
				return
			}
			reply(w, 200, h.snapshotLocked(r))
			return
		}
	}
	fail(w, 404, "提醒不存在")
}

func (a *App) agentsIngest(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Source    string `json:"source"`
		Title     string `json:"title"`
		Body      string `json:"body"`
		Ref       string `json:"ref"`
		AutoRoute bool   `json:"autoRoute"`
	}
	if !decode(w, r, &in) {
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	switch in.Source {
	case "doc_comment", "monitor_alert", "document", "manual":
	default:
		fail(w, 400, "不支持的来源")
		return
	}
	body := strings.TrimSpace(in.Body)
	if body == "" || len([]rune(body)) > 20000 {
		fail(w, 400, "内容需在 1 至 20000 个字符之间")
		return
	}
	cat, _, _ := classifyInbox(in.Source, in.Title+"\n"+body)
	ag, reason := h.routeAgentLocked("inbox", in.Source, in.Title+"\n"+body)
	if m := h.parseMentions(body); len(m) > 0 {
		ag, reason = m[0], "内容中 @ 指定"
	}
	item := InboxItem{ID: id(), Source: in.Source, Title: clip(firstNonEmpty(in.Title, body), 80), Body: body, Ref: clip(in.Ref, 200), Category: cat, SuggestedAgent: ag, Reason: reason, Status: "new", Created: now()}
	h.ws.Inbox = append(h.ws.Inbox, item)
	h.traceLocked(AgentTrace{Actor: "router", Action: "classify", Input: clip(item.Title, 120), Output: cat + " → " + h.agentLabelLocked(ag), Reason: reason})
	if in.AutoRoute && h.canReceiveLocked(ag, "inbox") {
		h.routeInboxLocked(len(h.ws.Inbox)-1, ag)
	}
	if !h.persistRequestLocked(w) {
		return
	}
	out := h.snapshotLocked(r)
	out["item"] = h.ws.Inbox[len(h.ws.Inbox)-1]
	reply(w, 201, out)
}

func (h *AgentHub) routeInboxLocked(ii int, agentID string) {
	it := &h.ws.Inbox[ii]
	ai := h.agentIdx(agentID)
	if ai < 0 {
		return
	}
	channel := "inbox"
	if h.channelIdx(channel) < 0 {
		if len(h.ws.Channels) == 0 {
			return
		}
		channel = h.ws.Channels[0].ID
	}
	if !h.canReceiveLocked(agentID, channel) {
		return
	}
	labels := map[string]string{"doc_comment": "文档评论", "monitor_alert": "监控告警", "document": "文档", "manual": "手动投递"}
	content := fmt.Sprintf("【%s · %s】%s\n\n%s", labels[it.Source], it.Category, it.Title, it.Body)
	if it.Ref != "" {
		content += "\n\n来源：" + it.Ref
	}
	msg := h.addMessageLocked(AgentMessage{Channel: channel, Author: "inbox", Content: content, Mentions: []string{h.ws.Agents[ai].ID}})
	num := h.nextTaskNumLocked()
	t := AgentTask{ID: id(), Number: num, Channel: channel, Thread: msg.ID, Title: it.Title, Description: content, Status: "todo", Assignee: h.ws.Agents[ai].ID, CreatedBy: "inbox", Source: it.Source, RequireApproval: it.Source == "doc_comment", Handoffs: []string{}, Created: now(), Updated: now()}
	h.ws.Tasks = append(h.ws.Tasks, t)
	h.message(msg.ID).TaskID = t.ID
	it.Status, it.TaskID, it.SuggestedAgent = "routed", t.ID, h.ws.Agents[ai].ID
	h.traceLocked(AgentTrace{TaskID: t.ID, MessageID: msg.ID, Channel: channel, Actor: "router", Action: "assign", Output: "@" + h.ws.Agents[ai].Handle, Reason: "收件箱分拣：" + it.Reason})
	h.enqueueLocked(agentJob{agent: t.Assignee, channel: channel, thread: msg.ID, taskID: t.ID, trigger: msg.ID, request: content})
}

func (a *App) agentsInboxAction(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Action string `json:"action"` // route | dismiss
		Agent  string `json:"agent"`
	}
	if !decode(w, r, &in) {
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	ii := -1
	for i, it := range h.ws.Inbox {
		if it.ID == r.PathValue("id") {
			ii = i
		}
	}
	if ii < 0 {
		fail(w, 404, "收件箱条目不存在")
		return
	}
	if h.ws.Inbox[ii].Status != "new" {
		fail(w, 409, "该条目已处理")
		return
	}
	switch in.Action {
	case "route":
		ag := firstNonEmpty(in.Agent, h.ws.Inbox[ii].SuggestedAgent)
		if !h.canReceiveLocked(ag, "inbox") {
			fail(w, 400, "Agent 不可用或未加入收件箱频道")
			return
		}
		if ag != h.ws.Inbox[ii].SuggestedAgent {
			h.ws.Inbox[ii].Reason = "人工改派（原建议 " + h.agentLabelLocked(h.ws.Inbox[ii].SuggestedAgent) + "）"
		}
		h.routeInboxLocked(ii, ag)
	case "dismiss":
		h.ws.Inbox[ii].Status = "dismissed"
		h.traceLocked(AgentTrace{Actor: "user", Action: "dismiss", Input: clip(h.ws.Inbox[ii].Title, 120), Reason: "人工忽略收件箱条目"})
	default:
		fail(w, 400, "不支持的操作")
		return
	}
	if !h.persistRequestLocked(w) {
		return
	}
	reply(w, 200, h.snapshotLocked(r))
}
