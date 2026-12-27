package main

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"os"
	"runtime"
	"slices"
	"strings"
	"time"
)

// Enrollment needs a short-lived invitation, proof of possession of a
// device credential and an explicit operator confirmation. The worker
// polls the member endpoint; no inbound service is required on that device.
type deviceInfo struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	System   string   `json:"system"`
	Codex    bool     `json:"codex"`
	Version  string   `json:"version"`
	Paired   string   `json:"paired,omitempty"`
	LastSeen string   `json:"lastSeen,omitempty"`
	State    string   `json:"state"`
	Expires  int64    `json:"expires,omitempty"`
	Disk     *float64 `json:"disk,omitempty"`
	Memory   *float64 `json:"memory,omitempty"`
}
type pairedDevice struct {
	Info deviceInfo `json:"info"`
	Hash string     `json:"hash"`
	Code string     `json:"code,omitempty"`
}
type hostingLink struct {
	Origin string `json:"origin"`
	ID     string `json:"id"`
	Code   string `json:"code,omitempty"`
	State  string `json:"state"`
}
type deviceHost struct {
	Info       hostingLink `json:"info"`
	Credential string      `json:"credential"`
}
type computerFleet struct {
	Invitation string                   `json:"invitation,omitempty"`
	Until      int64                    `json:"until,omitempty"`
	Devices    map[string]*pairedDevice `json:"devices,omitempty"`
	Connection *deviceHost              `json:"connection,omitempty"`
}
type deviceLinks struct {
	Live       map[string]deviceInfo
	Calls      []*computerRun
	Cancel     context.CancelFunc
	HostStatus string
}
type computerAction struct {
	Action, ID, Code, Invite, Agent string
	Confirm                         bool
}

const deviceTTL = 35 * time.Second

func (h *AgentHub) deviceInfo(id string) deviceInfo {
	pair := h.private.Fleet.Devices[id]
	if pair == nil {
		return deviceInfo{ID: id, State: "revoked"}
	}
	info := pair.Info
	if info.State == "pending" {
		if time.Now().Unix() >= info.Expires {
			info.State = "expired"
		}
		return info
	}
	if v, ok := h.links.Live[id]; ok {
		info = v
	}
	seen, _ := time.Parse(time.RFC3339Nano, info.LastSeen)
	info.State = "offline"
	if time.Since(seen) < deviceTTL && h.links.Live[id].ID != "" {
		info.State = "online"
	}
	return info
}
func (h *AgentHub) localIdentity() deviceInfo {
	name, _ := os.Hostname()
	if h.ws.ComputerName != "" {
		name = h.ws.ComputerName
	}
	_, err := lookupCLI("codex")
	return deviceInfo{Name: clip(firstNonEmpty(name, "本机"), 80), Codex: err == nil, System: runtime.GOOS + " / " + runtime.GOARCH, Version: "myWorkStation 1.5"}
}
func (h *AgentHub) computerSnapshot(w http.ResponseWriter, invite string) {
	fleet := h.private.Fleet
	devices := []deviceInfo{}
	for id := range fleet.Devices {
		info := h.deviceInfo(id)
		if info.State != "expired" {
			devices = append(devices, info)
		}
	}
	slices.SortFunc(devices, func(a, b deviceInfo) int { return strings.Compare(a.Name, b.Name) })
	out := map[string]any{"machines": devices, "publicUrl": h.portalOrigin, "until": fleet.Until}
	if invite != "" {
		out["invitation"] = h.portalOrigin + "/collab/device#" + invite
	}
	if c := fleet.Connection; c != nil {
		info := c.Info
		if h.links.HostStatus != "" {
			info.State = h.links.HostStatus
		}
		if c.Info.State != "pending" {
			info.Code = ""
		}
		out["host"] = info
	}
	w.Header().Set("Cache-Control", "no-store")
	reply(w, 200, out)
}
func (h *AgentHub) bindDevice(ag *Agent, device string) error {
	if ag.Archived || ag.Runtime != "codex" {
		return errors.New("仅支持启用中的 Codex CLI Agent")
	}
	if device == "" || device == "local" {
		ag.WorkerID = ""
		ag.Computer = "local"
		return nil
	}
	if !validDeviceConfiguration(*ag) {
		return errors.New("请使用标准 Codex CLI、支持的模型和推理强度，关闭快速模式并移除自定义环境变量")
	}
	info := h.deviceInfo(device)
	if info.State != "online" || !info.Codex {
		return errors.New("目标计算机未在线或未安装 Codex CLI")
	}
	ag.WorkerID = device
	ag.Computer = info.Name
	return nil
}
func (a *App) manageComputers(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	var in computerAction
	if r.Method == "POST" && !decode(w, r, &in) {
		return
	}
	if in.Action == "request" {
		a.connectComputer(w, r, in)
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if r.Method == "GET" {
		h.computerSnapshot(w, "")
		return
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	f := &h.private.Fleet
	if f.Devices == nil {
		f.Devices = map[string]*pairedDevice{}
	}
	device := f.Devices[in.ID]
	var invitation string
	var after func()
	switch in.Action {
	case "invite":
		if h.portalOrigin == "" {
			fail(w, 409, "请先配置独立协作入口的 HTTPS 地址")
			return
		}
		for id, dev := range f.Devices {
			if dev.Info.State == "pending" && dev.Info.Expires <= time.Now().Unix() {
				delete(f.Devices, id)
			}
		}
		if len(f.Devices) >= 40 {
			fail(w, 409, "请先移除不用的配对")
			return
		}
		invitation = memberToken()
		f.Invitation = tokenHash(invitation)
		f.Until = time.Now().Add(10 * time.Minute).Unix()
	case "cancel_invite":
		f.Invitation = ""
		f.Until = 0
	case "approve":
		if device == nil || device.Info.State != "pending" || device.Info.Expires <= time.Now().Unix() {
			fail(w, 410, "配对请求已失效")
			return
		}
		if !in.Confirm || device.Code == "" || device.Code != strings.TrimSpace(in.Code) {
			fail(w, 403, "请核对另一台计算机上显示的配对码")
			return
		}
		device.Info.State = "offline"
		device.Info.Paired = now()
		device.Info.Expires = 0
		device.Code = ""
	case "revoke":
		if device == nil {
			fail(w, 404, "未找到这台计算机")
			return
		}
		if device.Info.State != "pending" && !in.Confirm {
			fail(w, 400, "请确认撤销连接并停止分配的 Agent")
			return
		}
		h.revokeComputerLocked(in.ID)
		after = func() { delete(h.links.Live, in.ID) }
	case "unpair":
		if f.Connection == nil || !in.Confirm {
			fail(w, 400, "请确认在本机断开")
			return
		}
		conn := *f.Connection
		f.Connection = nil
		after = func() {
			h.links.HostStatus = ""
			if h.links.Cancel != nil {
				h.links.Cancel()
				h.links.Cancel = nil
			}
			go func() {
				ctx, cancel := context.WithTimeout(context.Background(), 7*time.Second)
				defer cancel()
				var out pollingResult
				_ = h.serviceJSON(ctx, conn.Info.Origin, conn.Credential, "/collab/api/device/poll", deviceBeat{ID: conn.Info.ID, Leave: true}, &out)
			}()
		}
	case "migrate":
		ai := h.agentIdx(in.Agent)
		if ai < 0 || !in.Confirm {
			fail(w, 400, "请确认目标计算机与迁移范围")
			return
		}
		ag := &h.ws.Agents[ai]
		if ag.Status == "working" || ag.Queue > 0 || slices.ContainsFunc(h.ws.PendingJobs, func(j AgentQueuedJob) bool { return j.Agent == ag.ID }) {
			fail(w, 409, "请先等待执行完成或取消待处理消息")
			return
		}
		if err := h.bindDevice(ag, in.ID); err != nil {
			fail(w, 409, err.Error())
			return
		}
		h.endAgentProcessesLocked(ag.ID, "Agent 已迁移")
		h.invalidateAgentLocked(ag.ID)
		h.traceLocked(AgentTrace{Actor: ag.ID, Action: "migration", Output: ag.Computer, Reason: "变更执行设备，记忆和历史保留在工作站，不复制凭据、依赖或任意本机文件。"})
	default:
		fail(w, 400, "未知计算机操作")
		return
	}
	if h.persistRequestLocked(w) {
		if after != nil {
			after()
		}
		h.computerSnapshot(w, invitation)
	}
}

type enrollment struct {
	Token string     `json:"token"`
	Info  deviceInfo `json:"info"`
}

func (a *App) deviceRegister(w http.ResponseWriter, r *http.Request) {
	var in enrollment
	if !decode(w, r, &in) {
		return
	}
	key, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	h := a.agents
	h.mu.Lock()
	defer h.mu.Unlock()
	f := &h.private.Fleet
	if !ok || len(key) != 64 || strings.Trim(key, "0123456789abcdef") != "" || len(in.Token) != 64 || tokenHash(in.Token) != f.Invitation || f.Until <= time.Now().Unix() {
		fail(w, 410, "配对链接不可用")
		return
	}
	if in.Info.Name == "" || len(in.Info.Name) > 320 || len(in.Info.Version) > 48 || len(in.Info.System) > 100 {
		fail(w, 400, "请检查计算机名称")
		return
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	n, e := rand.Int(rand.Reader, big.NewInt(1000000))
	if e != nil {
		fail(w, 500, "无法生成确认码")
		return
	}
	code := fmt.Sprintf("%06d", n.Int64())
	info := deviceInfo{ID: id(), Name: in.Info.Name, System: in.Info.System, Version: in.Info.Version, Codex: in.Info.Codex, State: "pending", Expires: time.Now().Add(10 * time.Minute).Unix()}
	if f.Devices == nil {
		f.Devices = map[string]*pairedDevice{}
	}
	f.Devices[info.ID] = &pairedDevice{Info: info, Hash: tokenHash(key), Code: code}
	f.Invitation = ""
	f.Until = 0
	if h.persistRequestLocked(w) {
		reply(w, 201, map[string]string{"id": info.ID, "code": code})
	}
}
func (a *App) connectComputer(w http.ResponseWriter, r *http.Request, in computerAction) {
	h := a.agents
	origin, token, ok := strings.Cut(strings.TrimSpace(in.Invite), "/collab/device#")
	u, valid := integrationURL(origin)
	if !in.Confirm || !ok || !valid || u.Path != "" || origin == h.portalOrigin || len(token) != 64 || strings.Trim(token, "0123456789abcdef") != "" {
		fail(w, 400, "请使用另一台工作站生成的完整连接链接，并确认计算机权限")
		return
	}
	h.mu.Lock()
	if h.private.Fleet.Connection != nil {
		h.mu.Unlock()
		fail(w, 409, "请先断开当前连接")
		return
	}
	info := h.localIdentity()
	h.mu.Unlock()
	key := memberToken()
	var result struct{ Code, ID string }
	if e := h.serviceJSON(r.Context(), origin, key, "/collab/api/device/register", enrollment{token, info}, &result); e != nil {
		fail(w, 400, e.Error())
		return
	}
	if !validID.MatchString(result.ID) || len(result.Code) != 6 || strings.Trim(result.Code, "0123456789") != "" {
		fail(w, 400, "配对响应无效")
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.private.Fleet.Connection != nil {
		fail(w, 409, "正在与其他工作站连接")
		return
	}
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	h.private.Fleet.Connection = &deviceHost{Info: hostingLink{Origin: origin, ID: result.ID, Code: result.Code, State: "pending"}, Credential: key}
	if h.persistRequestLocked(w) {
		h.links.HostStatus = "pending"
		h.computerSnapshot(w, "")
	}
}
