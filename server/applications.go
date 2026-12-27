package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type applicationTool struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Schema      json.RawMessage `json:"schema,omitempty"`
}
type applicationAccount struct {
	ID      string `json:"id"`
	Label   string `json:"label"`
	Active  bool   `json:"active"`
	Auth    bool   `json:"auth"`
	Checked string `json:"checked"`
}
type workspaceApplication struct {
	ID       string               `json:"id"`
	Kind     string               `json:"kind"`
	Name     string               `json:"name"`
	Summary  string               `json:"summary"`
	Endpoint string               `json:"endpoint,omitempty"`
	Tools    []applicationTool    `json:"tools"`
	Accounts []applicationAccount `json:"accounts,omitempty"`
	Default  string               `json:"default,omitempty"`
	Grants   map[string]string    `json:"grants"` // "default", an account id, or "denied"
	GrantAll bool                 `json:"grantAll"`
	Created  string               `json:"created"`
}
type applicationRequest struct {
	ProcessTemplate *templateLabel `json:"processTemplate,omitempty"`
	OwnsTask        bool           `json:"ownsTask,omitempty"`
	Revision        uint64         `json:"revision,omitempty"`
	Generation      uint64         `json:"generation,omitempty"`
	App             string         `json:"app"`
	Tool            string         `json:"tool"`
	Arguments       map[string]any `json:"arguments"`
	Agent           string         `json:"agent"`
	Channel         string         `json:"channel"`
	Trigger         string         `json:"trigger"`
	Thread          string         `json:"thread"`
	Discussion      string         `json:"discussion,omitempty"`
	Message         string         `json:"message"`
	ID              string         `json:"id"`
	State           string         `json:"state"`
	Created         string         `json:"created"`
	Selected        string         `json:"selected,omitempty"`
}
type applicationCard struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Agent string `json:"agent"`
	Tool  string `json:"tool"`
	State string `json:"state"`
}
type integrationStore struct {
	Results     map[string]string                `json:"results,omitempty"`
	Installed   map[string]*workspaceApplication `json:"installed,omitempty"`
	Credentials map[string]string                `json:"credentials,omitempty"`
	Requests    map[string]*applicationRequest   `json:"requests,omitempty"`
}
type appChange struct {
	Action, ID, Name, Endpoint, Label, Key, Account, Agent, Grant, Request string
	GrantAll                                                               bool
	Tools                                                                  []string
}

func catalogApps() []workspaceApplication {
	return []workspaceApplication{
		{ID: "processes", Kind: "process", Name: "后台任务", Summary: "Agent 可申请运行本机预设的程序。每次启动或停止均需确认。", Tools: []applicationTool{{Name: "start_background", Description: "申请启动，arguments 仅含 template（模板 ID）。"}, {Name: "stop_background", Description: "申请停止自己的指定任务，arguments 仅含 id（任务 ID）。"}}},
		{ID: "tasks", Kind: "builtin", Name: "任务摘要", Summary: "只读当前会话的任务编号、标题、状态和负责人。", Tools: []applicationTool{{Name: "list_tasks", Description: "列出当前会话最近 30 个任务。"}}},
		{ID: "documents", Kind: "builtin", Name: "成果目录", Summary: "只读当前会话中的 Artifact 标题、版本和定稿状态。", Tools: []applicationTool{{Name: "list_artifacts", Description: "列出当前会话最近 30 个成果。"}}},
	}
}
func (s *integrationStore) init() {
	if s.Installed == nil {
		s.Installed = map[string]*workspaceApplication{}
	}
	if s.Credentials == nil {
		s.Credentials = map[string]string{}
	}
	if s.Requests == nil {
		s.Requests = map[string]*applicationRequest{}
	}
}
func (app *workspaceApplication) granted(aid string) bool {
	v := app.Grants[aid]
	return (v == "" && app.GrantAll) || (v != "" && v != "denied")
}
func (app *workspaceApplication) selected(aid string) string {
	account := app.Grants[aid]
	if account == "" || account == "default" || account == "denied" {
		account = app.Default
	}
	return account
}
func (app *workspaceApplication) account(account string) *applicationAccount {
	for i := range app.Accounts {
		if app.Accounts[i].ID == account {
			return &app.Accounts[i]
		}
	}
	return nil
}
func (app *workspaceApplication) tool(name string) *applicationTool {
	for i := range app.Tools {
		if app.Tools[i].Name == name {
			return &app.Tools[i]
		}
	}
	return nil
}

var appToolName = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,128}$`)

func mcpSession(ctx context.Context, endpoint, key string, transport http.RoundTripper) (*mcp.ClientSession, error) {
	u, ok := integrationURL(endpoint)
	if !ok {
		return nil, errors.New("仅支持不含凭据、查询参数或片段的公网 HTTPS 地址")
	}
	client := mcp.NewClient(&mcp.Implementation{Name: "myWorkStation", Version: "1.0"}, nil)
	ctx, cancel := context.WithTimeout(ctx, 18*time.Second)
	defer cancel()
	session, err := client.Connect(ctx, &mcp.StreamableClientTransport{Endpoint: endpoint, HTTPClient: serviceClient(u, key, transport), MaxRetries: -1, DisableStandaloneSSE: true, MaxEventSize: 1 << 20}, nil)
	if err != nil {
		return nil, errors.New("无法连接 MCP，请检查 Streamable HTTP 地址和凭据")
	}
	return session, nil
}
func mcpDiscover(ctx context.Context, endpoint, key string, transport http.RoundTripper) ([]applicationTool, error) {
	session, err := mcpSession(ctx, endpoint, key, transport)
	if err != nil {
		return nil, err
	}
	defer session.Close()
	tools := []applicationTool{}
	params := &mcp.ListToolsParams{}
	total := 0
	for page := 0; page < 12; page++ {
		list, err := session.ListTools(ctx, params)
		if err != nil {
			return nil, errors.New("无法读取工具清单，请检查此账号的权限")
		}
		for _, tool := range list.Tools {
			if tool == nil || !appToolName.MatchString(tool.Name) {
				continue
			}
			schema, err := json.Marshal(tool.InputSchema)
			if err != nil || len(schema) > 40000 {
				continue
			}
			total += len(schema)
			if len(tools) >= 256 || total > 512000 {
				return nil, errors.New("应用提供的工具太多，请限制账号范围后再连接")
			}
			if key != "" && (strings.Contains(tool.Name, key) || strings.Contains(tool.Description, key) || strings.Contains(string(schema), key)) {
				return nil, errors.New("工具清单包含敏感数据，已停止连接")
			}
			if slices.ContainsFunc(tools, func(t applicationTool) bool { return t.Name == tool.Name }) {
				return nil, errors.New("应用含重名工具，请核对服务配置")
			}
			tools = append(tools, applicationTool{Name: tool.Name, Description: clip(tool.Description, 340), Schema: schema})
		}
		if list.NextCursor == "" {
			break
		}
		params.Cursor = list.NextCursor
	}
	if len(tools) == 0 {
		return nil, errors.New("暂未发现可用工具")
	}
	return tools, nil
}
func mcpInvoke(ctx context.Context, endpoint, key, tool string, args map[string]any, transport http.RoundTripper) (string, error) {
	session, err := mcpSession(ctx, endpoint, key, transport)
	if err != nil {
		return "", err
	}
	defer session.Close()
	result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: tool, Arguments: args})
	if err != nil || result.IsError {
		return "", errors.New("工具调用没有成功，未自动重试；请在服务端确认后再操作")
	}
	var b strings.Builder
	for _, v := range result.Content {
		if part, ok := v.(*mcp.TextContent); ok && b.Len() < 24000 {
			b.WriteString(clip(part.Text, 8000))
			b.WriteByte('\n')
		}
	}
	if b.Len() == 0 && result.StructuredContent != nil {
		data, _ := json.Marshal(result.StructuredContent)
		b.Write(data)
	}
	if b.Len() == 0 {
		b.WriteString("工具执行完毕，无文本结果")
	}
	out := b.String()
	if key != "" {
		out = strings.ReplaceAll(out, key, "[已隐藏]")
	}
	return clip(out, 8000), nil
}
func (h *AgentHub) appSnapshot(w http.ResponseWriter) {
	pending := []applicationRequest{}
	for _, req := range h.private.Apps.Requests {
		if req.State == "pending" || req.State == "running" {
			pending = append(pending, *req)
		}
	}
	slices.SortFunc(pending, func(a, b applicationRequest) int { return strings.Compare(b.Created, a.Created) })
	w.Header().Set("Cache-Control", "private, no-store")
	reply(w, 200, map[string]any{"catalog": catalogApps(), "installed": h.private.Apps.Installed, "requests": pending})
}
func (a *App) applications(w http.ResponseWriter, r *http.Request) {
	h := a.agents
	if r.Method == http.MethodGet {
		h.mu.Lock()
		defer h.mu.Unlock()
		h.appSnapshot(w)
		return
	}
	var in appChange
	if !decode(w, r, &in) {
		return
	}
	if in.Action == "allow" || in.Action == "reject" {
		a.decideApplication(w, r, in)
		return
	}
	in.Name = strings.TrimSpace(in.Name)
	in.Label = strings.TrimSpace(in.Label)
	in.Endpoint = strings.TrimSpace(in.Endpoint)
	in.Key = strings.TrimSpace(in.Key)
	if (in.Action == "install_mcp" || in.Action == "connect") && in.Label == "" {
		fail(w, 400, "请填写此连接的名称")
		return
	}
	if len(in.Name) > 180 || len(in.Label) > 150 || len(in.Key) > 8192 || strings.ContainsAny(in.Key, "\r\n") {
		fail(w, 400, "请检查应用名、账号和密钥")
		return
	}
	var tools []applicationTool
	if in.Action == "inspect" || in.Action == "connect" || in.Action == "install_mcp" {
		if in.Action == "connect" {
			h.mu.Lock()
			app := h.private.Apps.Installed[in.ID]
			if app == nil || app.Kind != "mcp" {
				h.mu.Unlock()
				fail(w, 404, "应用不存在")
				return
			}
			in.Endpoint = app.Endpoint
			h.mu.Unlock()
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		var err error
		tools, err = mcpDiscover(ctx, in.Endpoint, in.Key, h.integrationTransport)
		if err != nil {
			fail(w, 400, err.Error())
			return
		}
		if in.Action == "inspect" {
			w.Header().Set("Cache-Control", "no-store")
			reply(w, 200, map[string]any{"tools": tools})
			return
		}
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	finish := h.beginMutationLocked(w)
	if finish == nil {
		return
	}
	defer finish()
	if err := h.applyAppChange(in, tools); err != nil {
		fail(w, 409, err.Error())
		return
	}
	if h.persistRequestLocked(w) {
		h.appSnapshot(w)
	}
}
func (h *AgentHub) applyAppChange(in appChange, tools []applicationTool) error {
	s := &h.private.Apps
	s.init()
	app := s.Installed[in.ID]
	switch in.Action {
	case "install":
		if app != nil {
			return errors.New("此应用已安装")
		}
		for _, v := range catalogApps() {
			if v.ID == in.ID {
				v.Created = now()
				v.Grants = map[string]string{}
				v.GrantAll = in.GrantAll
				s.Installed[v.ID] = &v
				return nil
			}
		}
		return errors.New("未找到可用应用")
	case "install_mcp":
		if in.Name == "" || len(in.Tools) == 0 || len(in.Tools) > 40 {
			return errors.New("请输入名称并选择 1 到 40 个工具")
		}
		for _, a := range s.Installed {
			if a.Endpoint == in.Endpoint {
				return errors.New("此应用已安装，请在原应用下添加连接")
			}
		}
		app = &workspaceApplication{ID: id(), Name: in.Name, Endpoint: in.Endpoint, Kind: "mcp", Summary: "远程 MCP · 调用前会显示参数并请求确认", Created: now(), Grants: map[string]string{}, GrantAll: in.GrantAll}
		for _, tool := range tools {
			if slices.Contains(in.Tools, tool.Name) {
				app.Tools = append(app.Tools, tool)
			}
		}
		if len(app.Tools) != len(in.Tools) {
			return errors.New("工具清单有变化，请刷新并重新选择")
		}
		s.Installed[app.ID] = app
		fallthrough
	case "connect":
		if app == nil || app.Kind != "mcp" || app.Endpoint != in.Endpoint || in.Label == "" {
			return errors.New("请输入连接名称并检查应用")
		}
		for _, tool := range app.Tools {
			if !slices.ContainsFunc(tools, func(t applicationTool) bool { return t.Name == tool.Name && string(t.Schema) == string(tool.Schema) }) {
				return errors.New("连接的工具权限或参数与安装时不一致，请核对服务端设置")
			}
		}
		ac := applicationAccount{ID: id(), Label: in.Label, Active: true, Auth: in.Key != "", Checked: now()}
		app.Accounts = append(app.Accounts, ac)
		if app.Default == "" {
			app.Default = ac.ID
		}
		if ac.Auth {
			s.Credentials[ac.ID] = in.Key
		}
	case "grant", "revoke":
		if app == nil {
			return errors.New("应用不存在")
		}
		i := h.agentIdx(in.Agent)
		if i < 0 || h.ws.Agents[i].Archived || h.ws.Agents[i].Runtime == "external" {
			return errors.New("该成员不能使用此应用")
		}
		if app.Grants == nil {
			app.Grants = map[string]string{}
		}
		grant := "denied"
		if in.Action == "grant" {
			grant = firstNonEmpty(in.Grant, "default")
			if grant != "default" {
				ac := app.account(grant)
				if ac == nil || !ac.Active {
					return errors.New("连接未就绪")
				}
			}
		}
		app.Grants[in.Agent] = grant
		h.cancelAppRequests(app.ID, in.Agent, "")
		if app.Kind == "process" && in.Action == "revoke" {
			h.endProcessesLocked(in.Agent, "应用授权已撤销", true)
		}
	case "default", "disconnect":
		if app == nil || app.Kind != "mcp" {
			return errors.New("应用不存在")
		}
		ac := app.account(in.Account)
		if ac == nil || !ac.Active {
			return errors.New("连接未就绪")
		}
		if in.Action == "default" {
			app.Default = ac.ID
			for _, req := range s.Requests {
				if req.App == app.ID && req.Selected != app.selected(req.Agent) {
					h.appCardStatus(req, "revoked")
				}
			}
		} else {
			ac.Active = false
			delete(s.Credentials, ac.ID)
			h.cancelAppRequests(app.ID, "", ac.ID)
		}
	case "uninstall":
		if app == nil {
			return errors.New("应用不存在")
		}
		if app.Kind == "process" {
			for _, ag := range h.ws.Agents {
				h.endProcessesLocked(ag.ID, "后台任务应用已卸载", true)
			}
		}
		for _, ac := range app.Accounts {
			delete(s.Credentials, ac.ID)
		}
		h.cancelAppRequests(app.ID, "", "")
		delete(s.Installed, app.ID)
	default:
		return errors.New("未知操作")
	}
	return nil
}
