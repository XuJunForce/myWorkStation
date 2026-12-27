package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"
)

const (
	processLogLimit = 20 << 20
	processLimit    = 8
)

var processTemplateID = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,39}$`)

// Command lines, paths, and logs stay on the computer, including for members
// who can view the task. API requests can only select an operator-defined id.
type processTemplate struct {
	ID      string   `json:"id"`
	Label   string   `json:"label"`
	Program string   `json:"program"`
	Args    []string `json:"args"`
	Dir     string   `json:"dir"`
}
type processConfig struct {
	MemoryMB  int               `json:"memoryMaxMb"`
	Templates []processTemplate `json:"templates"`
}
type templateLabel struct {
	ID      string `json:"id"`
	Label   string `json:"label"`
	Version string `json:"version"`
}

func (p processTemplate) option() templateLabel {
	b, _ := json.Marshal(p)
	return templateLabel{p.ID, p.Label, tokenHash(string(b))}
}
func (h *AgentHub) processOptions() (processConfig, error) {
	cfg := processConfig{MemoryMB: 4096}
	self, err := os.Executable()
	if err != nil {
		return cfg, errors.New("无法定位工作站程序")
	}
	path := filepath.Join(h.root, "agent-processes.json")
	if stat, e := os.Lstat(path); e == nil {
		invalid := errors.New("请检查 agent-processes.json 文件格式、权限及模板标识")
		if !stat.Mode().IsRegular() || stat.Mode().Perm()&0022 != 0 || stat.Size() > 128<<10 {
			return cfg, invalid
		}
		b, e := os.ReadFile(path)
		if e != nil || json.Unmarshal(b, &cfg) != nil || cfg.MemoryMB < 0 || cfg.MemoryMB > 1048576 || len(cfg.Templates) > 30 {
			return processConfig{}, invalid
		}
		seen := map[string]bool{"disk-watch": true}
		for _, p := range cfg.Templates {
			if !filepath.IsAbs(p.Program) || !filepath.IsAbs(p.Dir) || len(p.Label) > 180 || strings.TrimSpace(p.Label) == "" || !processTemplateID.MatchString(p.ID) || seen[p.ID] || len(p.Args) > 48 {
				return processConfig{}, invalid
			}
			seen[p.ID] = true
		}
	} else if !os.IsNotExist(e) {
		return cfg, errors.New("无法读取后台任务配置")
	}
	cfg.Templates = append([]processTemplate{{ID: "disk-watch", Label: "磁盘使用率监测", Dir: h.root, Program: self, Args: []string{"--mws-watch-disk"}}}, cfg.Templates...)
	return cfg, nil
}
func watchDisk() int {
	for {
		used := computerDiskUsedPercent(".")
		if used == nil {
			return 1
		}
		fmt.Printf("%s %.1f%%\n", now(), *used)
		time.Sleep(30 * time.Second)
	}
}

type backgroundJob struct {
	FromApp  bool   `json:"fromApp,omitempty"`
	ID       string `json:"id"`
	Label    string `json:"label"`
	Agent    string `json:"agent"`
	State    string `json:"state"`
	Start    string `json:"start"`
	End      string `json:"end,omitempty"`
	Reason   string `json:"reason,omitempty"`
	MemoryMB int    `json:"memoryMb"`
	LimitMB  int    `json:"limitMb"`
	Bytes    int64  `json:"bytes"`
}
type runningProcess struct {
	command *exec.Cmd
	log     *processLog
	done    chan struct{}
	over    int
}
type processRegistry struct {
	active  map[string]*runningProcess
	closing bool
}
type processLog struct {
	file *os.File
	size atomic.Int64
}

// os/exec owns a single copy goroutine because stdout and stderr share this
// writer. Keep consuming after the log cap so a noisy process cannot block.
func (l *processLog) Write(p []byte) (int, error) {
	n := len(p)
	if left := processLogLimit - l.size.Load(); left > 0 {
		written, _ := l.file.Write(p[:min(n, int(left))])
		l.size.Add(int64(written))
	}
	return n, nil
}
func (h *AgentHub) jobAt(key string) *backgroundJob {
	for i := range h.private.Jobs {
		if h.private.Jobs[i].ID == key {
			return &h.private.Jobs[i]
		}
	}
	return nil
}
func (h *AgentHub) recoverProcessesLocked() {
	for i := range h.private.Jobs {
		j := &h.private.Jobs[i]
		if j.End == "" {
			j.State = "ended"
			j.End = now()
			j.Reason = "上次服务已退出，未重新运行"
		}
	}
}
func (h *AgentHub) pruneProcessesLocked() {
	retained := 0
	h.private.Jobs = slices.DeleteFunc(h.private.Jobs, func(j backgroundJob) bool {
		if j.End == "" {
			return false
		}
		retained++
		if retained <= 40 {
			return false
		}
		if validID.MatchString(j.ID) {
			_ = os.Remove(filepath.Join(h.root, "agent-process-logs", j.ID+".log"))
		}
		return true
	})
}
func (h *AgentHub) startProcessLocked(agent, template, version string, fromApp bool) (string, error) {
	if h.processes.closing || h.savePending {
		return "", errors.New("请稍后再启动")
	}
	ai := h.agentIdx(agent)
	if ai < 0 {
		return "", errors.New("未找到 Agent")
	}
	ag := h.ws.Agents[ai]
	if ag.Runtime == "external" || ag.Archived || !ag.Enabled || ag.WorkerID != "" {
		return "", errors.New("请选择正在本机运行的 Agent")
	}
	count := 0
	for _, j := range h.private.Jobs {
		if j.Agent == agent && j.End == "" {
			count++
		}
	}
	if count >= processLimit {
		return "", errors.New("每位 Agent 最多同时运行 8 个后台任务")
	}
	cfg, err := h.processOptions()
	if err != nil {
		return "", err
	}
	idx := slices.IndexFunc(cfg.Templates, func(p processTemplate) bool { return p.ID == template && p.option().Version == version })
	if idx < 0 {
		return "", errors.New("模板已变更，请刷新后重新确认")
	}
	p := cfg.Templates[idx]
	job := backgroundJob{ID: id(), FromApp: fromApp, Label: p.Label, State: "running", Agent: agent, Start: now(), LimitMB: cfg.MemoryMB}
	dir := filepath.Join(h.root, "agent-process-logs")
	if e := os.MkdirAll(dir, 0700); e != nil {
		return "", errors.New("无法准备后台任务日志")
	}
	path := filepath.Join(dir, job.ID+".log")
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return "", errors.New("无法写入后台任务日志")
	}
	cmd := managedServiceCommand(p.Program, p.Args...)
	cmd.Args[1] = "--mws-managed-agent"
	cmd.Dir = p.Dir
	cmd.Env = []string{"PATH=/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin", "LANG=en_US.UTF-8"}
	if user, e := os.UserHomeDir(); e == nil {
		cmd.Env = append(cmd.Env, "HOME="+user)
	}
	proc := &runningProcess{command: cmd, log: &processLog{file: file}, done: make(chan struct{})}
	cmd.Stdout, cmd.Stderr = proc.log, proc.log
	cmd.WaitDelay = 2 * time.Second
	if err = cmd.Start(); err != nil {
		file.Close()
		os.Remove(path)
		return "", errors.New("启动失败，请检查模板目录与本机权限")
	}
	if h.processes.active == nil {
		h.processes.active = map[string]*runningProcess{}
	}
	h.processes.active[job.ID] = proc
	h.private.Jobs = append([]backgroundJob{job}, h.private.Jobs...)
	h.traceLocked(AgentTrace{Actor: agent, Action: "background_start", Output: p.Label, Reason: "已在本机获准启动"})
	go h.watchProcess(job.ID, proc)
	return job.ID, nil
}

// Sum the descendants of the watchdog, not just the launcher's memory.
func processRSS(root int) int {
	b, err := exec.Command("ps", "-axo", "pid=,ppid=,rss=").Output()
	if err != nil {
		return -1
	}
	return descendantRSS(root, string(b))
}
func descendantRSS(root int, sample string) int {
	children := map[int][]int{}
	rss := map[int]int{}
	for _, r := range strings.Split(sample, "\n") {
		f := strings.Fields(r)
		if len(f) != 3 {
			continue
		}
		pid, e1 := strconv.Atoi(f[0])
		parent, e2 := strconv.Atoi(f[1])
		size, e3 := strconv.Atoi(f[2])
		if e1 != nil || e2 != nil || e3 != nil || pid == parent || pid < 1 {
			continue
		}
		children[parent] = append(children[parent], pid)
		rss[pid] = size
	}
	todo := children[root]
	used := 0
	for len(todo) > 0 {
		pid := todo[0]
		todo = todo[1:]
		used += rss[pid]
		todo = append(todo, children[pid]...)
		delete(children, pid)
	}
	return (used + 1023) / 1024
}
func (proc *runningProcess) exceedsLimit(j *backgroundJob, used int) bool {
	if used >= 0 {
		j.MemoryMB = used
	}
	if j.LimitMB > 0 && used > j.LimitMB {
		proc.over++
	} else {
		proc.over = 0
	}
	return proc.over >= 2
}
func (h *AgentHub) watchProcess(key string, proc *runningProcess) {
	defer close(proc.done)
	ended := make(chan error, 1)
	go func() { ended <- proc.command.Wait() }()
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ticker.C:
			used := processRSS(proc.command.Process.Pid)
			h.mu.Lock()
			if j := h.jobAt(key); j != nil && j.State == "running" {
				if proc.exceedsLimit(j, used) {
					h.stopProcessLocked(j, "超出内存上限，已停止")
				}
			}
			h.mu.Unlock()
		case err := <-ended:
			proc.log.file.Close()
			h.mu.Lock()
			delete(h.processes.active, key)
			if j := h.jobAt(key); j != nil {
				j.State = "ended"
				j.End = now()
				j.Bytes = proc.log.size.Load()
				if j.Reason == "" {
					j.Reason = "执行完成"
					if err != nil {
						j.Reason = "运行异常，已退出"
						j.State = "error"
					}
				}
				h.traceLocked(AgentTrace{Actor: j.Agent, Action: "background_end", Output: j.Label, Reason: j.Reason})
				if !h.processes.closing && h.agentIdx(j.Agent) >= 0 {
					cid := "dm:" + j.Agent
					if i := h.ensureDMChannelLocked(cid); i >= 0 {
						msg := h.addMessageLocked(AgentMessage{Channel: cid, Author: "system", Kind: "system", Content: "后台任务「" + j.Label + "」" + j.Reason})
						h.ws.AgentEvents = append(h.ws.AgentEvents, AgentEvent{ID: id(), Channel: cid, MessageID: msg.ID, Thread: msg.ID, Agent: j.Agent, Created: now()})
					}
				}
			}
			h.pruneProcessesLocked()
			_ = h.persistLocked()
			h.mu.Unlock()
			return
		}
	}
}
func (h *AgentHub) stopProcessLocked(j *backgroundJob, reason string) {
	if j == nil || j.State != "running" {
		return
	}
	p := h.processes.active[j.ID]
	if p == nil {
		return
	}
	j.State = "stopping"
	j.Reason = reason
	_ = p.command.Process.Signal(syscall.SIGTERM)
}
func (h *AgentHub) endAgentProcessesLocked(aid, reason string) {
	h.endProcessesLocked(aid, reason, false)
}
func (h *AgentHub) endProcessesLocked(aid, reason string, appOnly bool) {
	stop := func() {
		for i := range h.private.Jobs {
			if h.private.Jobs[i].Agent == aid && (!appOnly || h.private.Jobs[i].FromApp) {
				h.stopProcessLocked(&h.private.Jobs[i], reason)
			}
		}
	}
	if h.mutation != nil {
		h.mutation.cancellations = append(h.mutation.cancellations, stop)
	} else {
		stop()
	}
}
func (h *AgentHub) shutdownProcesses() {
	h.mu.Lock()
	h.processes.closing = true
	waiting := []chan struct{}{}
	for id, proc := range h.processes.active {
		h.stopProcessLocked(h.jobAt(id), "服务已退出")
		waiting = append(waiting, proc.done)
	}
	h.mu.Unlock()
	for _, done := range waiting {
		<-done
	}
}
func (a *App) agentProcesses(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Action, ID, Agent, Template, Version string
		Confirm                              bool
	}
	if r.Method == "POST" && !decode(w, r, &in) {
		return
	}
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	var key string
	if r.Method == "POST" {
		switch in.Action {
		case "start":
			if !in.Confirm {
				fail(w, 400, "请确认在本机启动后台任务")
				return
			}
			var e error
			key, e = h.startProcessLocked(in.Agent, in.Template, in.Version, false)
			if e != nil {
				fail(w, 409, e.Error())
				return
			}
		case "stop":
			job := h.jobAt(in.ID)
			if job == nil || job.State != "running" {
				fail(w, 409, "后台任务已结束")
				return
			}
			h.stopProcessLocked(job, "已被 @"+h.ownerNameLocked()+" 停止")
		default:
			fail(w, 400, "不支持的后台操作")
			return
		}
		if e := h.persistLocked(); e != nil {
			if key != "" {
				h.stopProcessLocked(h.jobAt(key), "工作区保存失败，已停止")
			}
			fail(w, 503, "本机保存失败，暂不启动新任务")
			return
		}
	}
	cfg, e := h.processOptions()
	options := []templateLabel{}
	issue := ""
	if e != nil {
		issue = e.Error()
	} else {
		for _, t := range cfg.Templates {
			options = append(options, t.option())
		}
	}
	jobs := append([]backgroundJob{}, h.private.Jobs...)
	for i, j := range jobs {
		if p := h.processes.active[j.ID]; p != nil {
			jobs[i].Bytes = p.log.size.Load()
		}
	}
	w.Header().Set("Cache-Control", "private, no-store")
	reply(w, 200, map[string]any{"templates": options, "jobs": jobs, "issue": issue, "limitMb": cfg.MemoryMB})
}

func (h *AgentHub) acceptProcessPrompt(j agentJob) bool {
	ai := h.agentIdx(j.agent)
	m := h.message(j.trigger)
	if m == nil || ai < 0 || h.ws.Agents[ai].WorkerID != "" || !h.mayUseApp(j) {
		return false
	}
	s := strings.ToLower(m.Content)
	return strings.Contains(s, "后台任务") || strings.Contains(s, "后台进程") || strings.Contains(s, "background process") || strings.Contains(s, "后台运行")
}
func (h *AgentHub) resolveProcessRequest(req *applicationRequest) (templateLabel, error) {
	var label templateLabel
	if len(req.Arguments) != 1 {
		return label, errors.New("后台任务只能指定一个模板或任务")
	}
	switch req.Tool {
	case "start_background":
		cfg, err := h.processOptions()
		if err != nil {
			return label, err
		}
		for _, p := range cfg.Templates {
			if p.ID == req.Arguments["template"] {
				return p.option(), nil
			}
		}
	case "stop_background":
		id, _ := req.Arguments["id"].(string)
		if j := h.jobAt(id); j != nil && j.Agent == req.Agent && j.State == "running" {
			return templateLabel{ID: id, Label: j.Label}, nil
		}
	}
	return label, errors.New("后台任务或预设模板不存在，请从计算机页面查看")
}
func (h *AgentHub) applyProcessRequest(req *applicationRequest) (string, error) {
	label, err := h.resolveProcessRequest(req)
	if err != nil || req.ProcessTemplate == nil || *req.ProcessTemplate != label {
		return "", errors.New("模板或任务已变更，未执行")
	}
	if req.Tool == "start_background" {
		_, err = h.startProcessLocked(req.Agent, label.ID, label.Version, true)
		if err != nil {
			return "", err
		}
		return "已在本机启动后台任务「" + label.Label + "」，可在计算机页面查看或停止。", nil
	}
	h.stopProcessLocked(h.jobAt(label.ID), "Agent 已申请并获准停止")
	return "已请求停止「" + label.Label + "」", nil
}
