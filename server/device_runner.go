package main

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
)

// The wire type is intentionally narrower than Agent. The host cannot send
// commands, credentials, file paths, runtime overrides, or environment values.
type deviceRequest struct {
	ID        string `json:"id"`
	Model     string `json:"model"`
	Reasoning string `json:"reasoning"`
	Prompt    string `json:"prompt"`
}
type deviceAnswer struct {
	ID     string `json:"id"`
	Text   string `json:"text,omitempty"`
	Failed bool   `json:"failed,omitempty"`
}
type deviceBeat struct {
	ID        string        `json:"id"`
	Leave     bool          `json:"leave,omitempty"`
	Codex     bool          `json:"codex"`
	Busy      string        `json:"busy,omitempty"`
	Completed *deviceAnswer `json:"completed,omitempty"`
	Disk      *float64      `json:"disk,omitempty"`
	Memory    *float64      `json:"memory,omitempty"`
}
type pollingResult struct {
	State  string         `json:"state"`
	Job    *deviceRequest `json:"job,omitempty"`
	Cancel bool           `json:"cancel,omitempty"`
}
type computerRun struct {
	request  deviceRequest
	device   string
	assigned bool
	done     bool
	result   chan deviceAnswer
}
type deviceAttachmentKey struct{}

var allowedDeviceModel = regexp.MustCompile(`^(?:gpt-[a-z0-9][a-z0-9.-]{0,63}|o[0-9][a-z0-9.-]{0,31})$`)

func validDeviceConfiguration(ag Agent) bool {
	return !ag.Archived && ag.Runtime == "codex" && ag.RuntimeCommand == "" && !ag.FastMode && len(ag.Env) == 0 &&
		(deviceRequest{Model: normalizeRuntimeModel("codex", ag.Model), Reasoning: ag.Reasoning}).modelSupported()
}
func (req deviceRequest) valid() bool {
	return validID.MatchString(req.ID) && len(req.Prompt) > 0 && len(req.Prompt) <= 384<<10 && req.modelSupported()
}
func (req deviceRequest) modelSupported() bool {
	return (req.Model == "" || allowedDeviceModel.MatchString(req.Model)) &&
		slices.Contains([]string{"", "none", "minimal", "low", "medium", "high", "xhigh"}, req.Reasoning)
}
func (h *AgentHub) revokeComputerLocked(id string) {
	for i := range h.ws.Agents {
		ag := &h.ws.Agents[i]
		if ag.WorkerID != id {
			continue
		}
		h.invalidateAgentLocked(ag.ID)
		ag.Enabled = false
		ag.Status = "stopped"
		ag.Activity = ""
		ag.ActiveIn = ""
		ag.WorkerID = ""
		ag.Computer = "local"
		h.traceLocked(AgentTrace{Actor: ag.ID, Action: "device_revoked", Reason: "配对已撤销，已停止 Agent。重新启动前请核实未完成操作。"})
	}
	delete(h.private.Fleet.Devices, id)
}
func (a *App) devicePoll(w http.ResponseWriter, r *http.Request) {
	var in deviceBeat
	if !decode(w, r, &in) {
		return
	}
	key, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	device := h.private.Fleet.Devices[in.ID]
	if !ok || device == nil || key == "" || device.Hash != tokenHash(key) || h.deviceInfo(in.ID).State == "expired" {
		fail(w, 410, "未配对或已撤销")
		return
	}
	if in.Leave {
		finish := h.beginMutationLocked(w)
		if finish == nil {
			return
		}
		defer finish()
		h.revokeComputerLocked(in.ID)
		if h.persistRequestLocked(w) {
			delete(h.links.Live, in.ID)
			reply(w, 200, pollingResult{State: "revoked"})
		}
		return
	}
	if device.Info.State == "pending" {
		reply(w, 200, pollingResult{State: "pending"})
		return
	}
	if in.Completed != nil && (len(in.Completed.Text) > 96<<10 || in.Busy != "") {
		fail(w, 400, "响应过长或状态无效")
		return
	}
	for _, v := range []*float64{in.Disk, in.Memory} {
		if v != nil && (*v < 0 || *v > 100) {
			fail(w, 400, "设备统计无效")
			return
		}
	}
	if h.links.Live == nil {
		h.links.Live = map[string]deviceInfo{}
	}
	live := device.Info
	live.LastSeen = now()
	live.Disk = in.Disk
	live.Memory = in.Memory
	live.Codex = in.Codex
	h.links.Live[in.ID] = live
	out := pollingResult{State: "approved", Cancel: in.Busy != ""}
	for _, call := range h.links.Calls {
		if call.device != in.ID || !call.assigned || call.done {
			continue
		}
		if call.request.ID == in.Busy {
			out.Cancel = false
		} else if in.Completed != nil && call.request.ID == in.Completed.ID {
			call.done = true
			call.result <- *in.Completed
		} else if in.Busy == "" && in.Completed == nil {
			// The worker restarted or never saw a response. Never run a possibly
			// accepted turn a second time.
			call.done = true
			call.result <- deviceAnswer{ID: call.request.ID, Failed: true}
		}
		reply(w, 200, out)
		return
	}
	if in.Codex && in.Busy == "" && in.Completed == nil {
		for _, call := range h.links.Calls {
			if call.device != in.ID || call.assigned {
				continue
			}
			call.assigned = true
			out.Job = &call.request
			break
		}
	}
	reply(w, 200, out)
}

func (h *AgentHub) deviceReady(j agentJob) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	ai := h.agentIdx(j.agent)
	if ai < 0 || h.queuedJobIdx(j.id) < 0 {
		return true
	}
	a := h.ws.Agents[ai]
	if a.WorkerID == "" || a.Generation != j.generation || !h.validRestrictedJob(j) || !h.canStartLocked(j.agent, j.channel, j.trigger, j.replyOnly) || h.turnPausedLocked(j.thread, firstNonEmpty(j.taskID, j.contextTask), j.trigger) {
		return true
	}
	if j.taskID != "" {
		ti := h.taskIdx(j.taskID)
		if ti < 0 || h.ws.Tasks[ti].Revision != j.revision || h.ws.Tasks[ti].Assignee != j.agent {
			return true
		}
	}
	info := h.deviceInfo(a.WorkerID)
	return info.State == "revoked" || info.State == "online" && info.Codex && !slices.ContainsFunc(h.links.Calls, func(c *computerRun) bool { return c.device == a.WorkerID && !c.done })
}
func (h *AgentHub) awaitDevice(j agentJob) {
	for !h.deviceReady(j) {
		time.Sleep(time.Second)
	}
}
func (h *AgentHub) executeOnComputer(ctx context.Context, ag Agent, prompt string) (string, error) {
	if ag.WorkerID == "" {
		return h.Runner(ctx, ag, prompt)
	}
	if trace, ok := ctx.Value(agentRunTraceKey{}).(*AgentTrace); ok {
		trace.Execution = "paired"
	}
	images, _ := ctx.Value(agentImagePathsKey{}).([]string)
	if len(images) > 0 || ctx.Value(deviceAttachmentKey{}) == true {
		return "", errors.New("已配对计算机仅接收文字，请迁回本机处理附件")
	}
	job := deviceRequest{ID: id(), Prompt: prompt, Model: normalizeRuntimeModel("codex", ag.Model), Reasoning: ag.Reasoning}
	if !validDeviceConfiguration(ag) || !job.valid() {
		return "", errors.New("请检查模型名称、推理强度和输入长度。配对仅支持标准 Codex CLI")
	}
	call := &computerRun{request: job, device: ag.WorkerID, result: make(chan deviceAnswer, 1)}
	h.mu.Lock()
	info := h.deviceInfo(ag.WorkerID)
	if info.State != "online" || !info.Codex || ctx.Err() != nil {
		h.mu.Unlock()
		return "", errors.New("目标设备不可用，请检查执行结果后再试")
	}
	h.links.Calls = append(h.links.Calls, call)
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		h.links.Calls = slices.DeleteFunc(h.links.Calls, func(c *computerRun) bool { return c == call })
	}()
	check := time.NewTicker(2 * time.Second)
	defer check.Stop()
	for {
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case answer := <-call.result:
			if answer.Failed || strings.TrimSpace(answer.Text) == "" {
				return "", errors.New("配对计算机未返回有效结果，请在该设备上检查 Codex 登录、额度和连接")
			}
			return answer.Text, nil
		case <-check.C:
			h.mu.Lock()
			connected := h.deviceInfo(ag.WorkerID).State == "online"
			h.mu.Unlock()
			if !connected {
				return "", errors.New("配对设备已断开。结果未知，请核实后再试")
			}
		}
	}
}

func (h *AgentHub) servePairedHost(parent context.Context) {
	for parent.Err() == nil {
		h.mu.Lock()
		if c := h.private.Fleet.Connection; c != nil && c.Info.State != "revoked" && !h.offlineMode {
			conn := *c
			ctx, cancel := context.WithCancel(parent)
			h.links.Cancel = cancel
			h.mu.Unlock()
			h.pollComputer(ctx, conn)
			cancel()
			h.mu.Lock()
			h.links.Cancel = nil
		}
		h.mu.Unlock()
		select {
		case <-parent.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
}

func (h *AgentHub) saveLinkState(key, state string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	c := h.private.Fleet.Connection
	if c == nil || c.Credential != key {
		return false
	}
	if state == "approved" || state == "revoked" {
		if c.Info.State != state {
			c.Info.State = state
			c.Info.Code = ""
			if state == "revoked" {
				c.Credential = ""
			}
			if err := h.persistLocked(); err != nil {
				return false
			}
		}
	}
	h.links.HostStatus = state
	return true
}
func (h *AgentHub) runDeviceRequest(ctx context.Context, req deviceRequest, results chan<- deviceAnswer) {
	answer := deviceAnswer{ID: req.ID, Failed: true}
	if req.valid() && ctx.Err() == nil {
		ctx, cancel := context.WithTimeout(context.WithValue(ctx, restrictedRunKey{}, true), agentCLITimeout)
		defer cancel()
		ag := Agent{ID: "paired", Name: "文字助手", Runtime: "codex", Model: req.Model, Reasoning: req.Reasoning}
		text, err := h.Runner(ctx, ag, req.Prompt)
		if err == nil && ctx.Err() == nil && len(text) <= 96<<10 {
			answer.Text = text
			answer.Failed = false
		}
	}
	results <- answer
}
func (h *AgentHub) pollComputer(ctx context.Context, conn deviceHost) {
	beat := deviceBeat{ID: conn.Info.ID}
	var sampled, lastOK time.Time
	var running context.CancelFunc
	var results chan deviceAnswer
	defer func() {
		if running != nil {
			running()
		}
	}()
	for ctx.Err() == nil {
		if time.Since(sampled) > 30*time.Second {
			sampled = time.Now()
			_, err := lookupCLI("codex")
			beat.Codex = err == nil
			beat.Disk = computerDiskUsedPercent(h.root)
			beat.Memory = computerMemoryUsedPercent()
		}
		var out pollingResult
		req, stop := context.WithTimeout(ctx, 8*time.Second)
		err := h.serviceJSON(req, conn.Info.Origin, conn.Credential, "/collab/api/device/poll", beat, &out)
		stop()
		if ctx.Err() != nil {
			return
		}
		delay := 4 * time.Second
		if err != nil {
			if err == serviceFailure(410) || err == serviceFailure(401) || err == serviceFailure(403) {
				h.saveLinkState(conn.Credential, "revoked")
				return
			}
			if !h.saveLinkState(conn.Credential, "offline") {
				return
			}
			if running != nil && time.Since(lastOK) > deviceTTL {
				return
			}
		} else {
			lastOK = time.Now()
			if out.State != "approved" && out.State != "pending" {
				return
			}
			if !h.saveLinkState(conn.Credential, out.State) {
				return
			}
			beat.Completed = nil
			if running != nil && (out.Cancel || out.State != "approved") {
				running()
			}
			if out.Job != nil && out.State == "approved" && running == nil && beat.Codex {
				jobCtx, cancel := context.WithCancel(ctx)
				running = cancel
				results = make(chan deviceAnswer, 1)
				beat.Busy = out.Job.ID
				go h.runDeviceRequest(jobCtx, *out.Job, results)
			}
			if running != nil {
				delay = 2 * time.Second
			}
		}
		select {
		case <-ctx.Done():
			return
		case answer := <-results:
			running()
			running = nil
			results = nil
			beat.Busy = ""
			beat.Completed = &answer
		case <-time.After(delay):
		}
	}
}
