package main

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

// Only worktrees created by the owner through this endpoint can receive
// workspace-write. A path typed into an ordinary chat never grants write access.
type BotWorker struct {
	Source  string `json:"source"`
	Base    string `json:"base"`
	Removed bool   `json:"removed,omitempty"`
}

type botWorkerKey struct{}

var botCommit = regexp.MustCompile(`^(?:[0-9a-f]{40}|[0-9a-f]{64})$`)
var errWorkerGit = errors.New("无法访问本地 Git 仓库。请检查路径、Git 安装及仓库是否已有提交")
var errWorkerUnavailable = errors.New("代码工作区已移除或 Git 目录不匹配，请检查工作区路径")

const botDiffLimit = 1 << 20

// Git is run without inherited repository variables, credentials, network
// protocols, user aliases or hooks. The diff uses a disposable index.
func workerGit(ctx context.Context, dir, index string, args ...string) (string, error) {
	bin, err := exec.LookPath("git")
	if err != nil {
		return "", errWorkerGit
	}
	options := []string{"--no-optional-locks", "-c", "core.hooksPath=" + os.DevNull, "-c", "core.fsmonitor=false", "-c", "protocol.allow=never", "-c", "submodule.recurse=false", "-c", "core.quotePath=false"}
	cmd := exec.CommandContext(ctx, bin, append(options, args...)...)
	cmd.Dir = dir
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=" + os.DevNull, "GIT_TERMINAL_PROMPT=0", "GIT_NO_REPLACE_OBJECTS=1", "GIT_NO_LAZY_FETCH=1", "GIT_LFS_SKIP_SMUDGE=1", "LC_ALL=C"}
	if index != "" {
		cmd.Env = append(cmd.Env, "GIT_INDEX_FILE="+index)
	}
	cmd.WaitDelay = 2 * time.Second
	var out bytes.Buffer
	cmd.Stdout = &limitedWriter{w: &out, n: botDiffLimit + 1}
	if err = cmd.Run(); err != nil {
		return "", errWorkerGit
	}
	return out.String(), nil
}

func workerSource(ctx context.Context, dir string) (string, string, error) {
	root, err := workerGit(ctx, dir, "", "rev-parse", "--show-toplevel")
	if err != nil {
		return "", "", err
	}
	root, err = filepath.EvalSymlinks(strings.TrimSuffix(root, "\n"))
	if err != nil || !filepath.IsAbs(root) {
		return "", "", errWorkerGit
	}
	base, err := workerGit(ctx, root, "", "rev-parse", "--verify", "HEAD^{commit}")
	base = strings.TrimSpace(base)
	if err != nil || !botCommit.MatchString(base) {
		return "", "", errWorkerGit
	}
	if err := checkWorkerConfig(ctx, root); err != nil {
		return "", "", err
	}
	return root, base, nil
}

func checkWorkerConfig(ctx context.Context, dir string) error {
	// Reject repo-local external filters before checkout or comparing files.
	names, err := workerGit(ctx, dir, "", "config", "--name-only", "--list")
	if err != nil || len(names) > botDiffLimit {
		return errWorkerGit
	}
	for _, key := range strings.Split(strings.ToLower(names), "\n") {
		if strings.HasPrefix(key, "filter.") || strings.HasPrefix(key, "core.attributesfile") || strings.HasPrefix(key, "extensions.worktreeconfig") {
			return errors.New("此仓库有自定义 Git 过滤器或工作区配置，请使用标准本地仓库")
		}
	}
	return nil
}

func (h *AgentHub) workerPath(id string) (string, error) {
	if !validID.MatchString(id) {
		return "", errWorkerUnavailable
	}
	root, err := filepath.EvalSymlinks(h.root)
	if err != nil {
		return "", errWorkerUnavailable
	}
	parent := filepath.Join(root, "worktrees")
	if err := os.MkdirAll(parent, 0700); err != nil {
		return "", errWorkerUnavailable
	}
	if real, err := filepath.EvalSymlinks(parent); err != nil || real != parent {
		return "", errWorkerUnavailable
	}
	return filepath.Join(parent, id), nil
}

func (h *AgentHub) verifyBotWorker(ctx context.Context, ch AgentChannel) error {
	path, err := h.workerPath(ch.ID)
	if err != nil || ch.BotWorker == nil || ch.BotWorker.Removed || path != ch.WorkspacePath || !ch.IsDM || !botCommit.MatchString(ch.BotWorker.Base) {
		return errWorkerUnavailable
	}
	if real, e := filepath.EvalSymlinks(path); e != nil || real != path {
		return errWorkerUnavailable
	}
	if f, e := os.Lstat(filepath.Join(path, ".git")); e != nil || !f.Mode().IsRegular() {
		return errWorkerUnavailable
	}
	top, e := workerGit(ctx, path, "", "rev-parse", "--show-toplevel")
	if e != nil || strings.TrimSuffix(top, "\n") != path {
		return errWorkerUnavailable
	}
	common := func(dir string) string {
		out, err := workerGit(ctx, dir, "", "rev-parse", "--path-format=absolute", "--git-common-dir")
		if err != nil {
			return ""
		}
		return strings.TrimSuffix(out, "\n")
	}
	if a, b := common(ch.BotWorker.Source), common(path); a == "" || a != b {
		return errWorkerUnavailable
	}
	return checkWorkerConfig(ctx, path)
}

func (a *App) createBotWorker(w http.ResponseWriter, r *http.Request) {
	var in struct{ Bot, Path, Name string }
	if !decode(w, r, &in) {
		return
	}
	in.Name = strings.TrimSpace(in.Name)
	workspace, err := resolveChannelWorkspace(in.Path)
	if err != nil || workspace.dir == "" || !botName(in.Name, 60) {
		fail(w, 400, "请填写会话名称和已提交过的本机 Git 项目绝对路径")
		return
	}
	h := a.agents
	allowed := func() bool {
		i := h.agentIdx(in.Bot)
		return i >= 0 && h.ws.Agents[i].ID == in.Bot && h.canRouteLocked(in.Bot, "dm:"+in.Bot) && standardBotRuntime(h.ws.Agents[i])
	}
	h.mu.Lock()
	ok := allowed()
	h.mu.Unlock()
	if !ok {
		fail(w, 409, "独立代码工作区需要已启用的本机标准 Codex")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	source, base, err := workerSource(ctx, workspace.dir)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	channel := id()
	dir, err := h.workerPath(channel)
	if err != nil {
		fail(w, 409, err.Error())
		return
	}
	if _, err := os.Lstat(dir); !os.IsNotExist(err) {
		fail(w, 409, "工作目录已存在")
		return
	}
	if _, err := workerGit(ctx, source, "", "worktree", "add", "--detach", "--", dir, base); err != nil {
		fail(w, 409, "无法从当前提交创建独立 Git 工作区，请检查本机仓库和可用空间")
		return
	}
	committed := false
	defer func() {
		if committed {
			return
		}
		clean, stop := context.WithTimeout(context.Background(), 15*time.Second)
		defer stop()
		_, _ = workerGit(clean, source, "", "worktree", "remove", "--", dir)
	}()
	ch := AgentChannel{ID: channel, Name: in.Name, IsDM: true, DMAgent: in.Bot, Members: []string{in.Bot}, Created: now(), Visibility: "private", WorkspacePath: dir, BotWorker: &BotWorker{Source: source, Base: base}}
	if err := h.verifyBotWorker(ctx, ch); err != nil {
		fail(w, 409, err.Error())
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	if !allowed() {
		fail(w, 409, "Bot 运行设置已更改")
		return
	}
	h.ws.Channels = append(h.ws.Channels, ch)
	h.traceLocked(AgentTrace{Channel: channel, Actor: in.Bot, Action: "bot_worktree", Reason: "已创建独立 Git 工作区", Output: base})
	if !h.persistRequestLocked(w) {
		return
	}
	committed = true
	reply(w, 201, map[string]any{"channel": ch})
}

func (a *App) botWorkerDiff(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	ch := h.room(r.PathValue("id"))
	if ch == nil || ch.BotWorker == nil {
		h.mu.Unlock()
		fail(w, 404, "代码工作区不存在")
		return
	}
	room := *ch
	worker := *ch.BotWorker
	room.BotWorker = &worker
	h.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	if err := h.verifyBotWorker(ctx, room); err != nil {
		fail(w, 409, err.Error())
		return
	}
	dir := room.WorkspacePath
	status, err := workerGit(ctx, dir, "", "status", "--short", "--untracked-files=all")
	if err != nil {
		fail(w, 409, errWorkerGit.Error())
		return
	}
	temp, err := os.MkdirTemp("", "mws-bot-patch-*")
	if err != nil {
		fail(w, 500, "无法创建临时索引")
		return
	}
	defer os.RemoveAll(temp)
	index := filepath.Join(temp, "index")
	if _, err = workerGit(ctx, dir, index, "read-tree", worker.Base); err == nil {
		_, err = workerGit(ctx, dir, index, "add", "--intent-to-add", "--all", "--", ".")
	}
	if err != nil {
		fail(w, 409, errWorkerGit.Error())
		return
	}
	patch, err := workerGit(ctx, dir, index, "diff", "--binary", "--no-ext-diff", "--no-textconv", "--no-color", worker.Base, "--")
	if err != nil {
		fail(w, 409, errWorkerGit.Error())
		return
	}
	head, err := workerGit(ctx, dir, "", "rev-parse", "HEAD")
	if err != nil {
		fail(w, 409, errWorkerGit.Error())
		return
	}
	reply(w, 200, map[string]any{"head": strings.TrimSpace(head), "status": status, "diff": patch, "truncated": len(patch) > botDiffLimit || len(status) > botDiffLimit})
}

func (a *App) removeBotWorker(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	ch := h.room(r.PathValue("id"))
	if ch == nil || ch.BotWorker == nil {
		fail(w, 404, "代码工作区不存在")
		return
	}
	if slices.ContainsFunc(h.ws.PendingJobs, func(j AgentQueuedJob) bool { return j.Channel == ch.ID }) {
		fail(w, 409, "请先停止该会话中的运行")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	if err := h.verifyBotWorker(ctx, *ch); err != nil {
		fail(w, 409, err.Error())
		return
	}
	head, e := workerGit(ctx, ch.WorkspacePath, "", "rev-parse", "HEAD")
	status, err := workerGit(ctx, ch.WorkspacePath, "", "status", "--porcelain", "--untracked-files=all", "--ignored")
	if err != nil || e != nil || strings.TrimSpace(head) != ch.BotWorker.Base || status != "" {
		fail(w, 409, "工作区存在新提交、本地变更或被忽略的文件，已保留原目录")
		return
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	if _, err = workerGit(ctx, ch.BotWorker.Source, "", "worktree", "remove", "--", ch.WorkspacePath); err != nil {
		fail(w, 409, "Git 未能安全移除这个工作区，未强制删除")
		return
	}
	ch.BotWorker.Removed, ch.Archived, ch.Pinned = true, true, false
	h.traceLocked(AgentTrace{Channel: ch.ID, Actor: ch.DMAgent, Action: "bot_worktree_removed", Reason: "已移除干净的独立工作区，对话记录保留"})
	if h.persistRequestLocked(w) {
		reply(w, 200, map[string]any{"channel": ch})
	}
}
