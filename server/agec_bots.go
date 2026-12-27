package main

import (
	"bufio"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// agec owns the Bots runtime, browser bundle, scheduling and on-disk state.
// The workstation owns only its lifetime, local device pairing and transport.
type agecBots struct {
	root, release, version, node string
	mu                           sync.RWMutex
	live                         *agecRuntime
	state                        string
	cancel                       context.CancelFunc
	done                         chan struct{}
}

type agecRuntime struct {
	id, socket, token string
	upstream          url.URL
}

type agecReady struct {
	Type     string `json:"type"`
	ID       string `json:"runtimeId"`
	Endpoint string `json:"boundEndpoint"`
}

// Existing profiles contain absolute paths in the database and private launcher.
// Keep them in place. Never choose between two populated installations silently.
func agecDataDir(botsDir string) (string, error) {
	target := filepath.Join(botsDir, "agec")
	var selected string
	for _, dir := range []string{target, filepath.Join(botsDir, "orca")} {
		info, err := os.Lstat(dir)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return "", err
		}
		if !info.IsDir() {
			return "", errors.New("agec 配置目录无效")
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			return "", err
		}
		if len(entries) == 0 {
			continue
		}
		if selected != "" {
			return "", errors.New("发现两份 Bots 数据，请先确认要保留的配置目录")
		}
		selected = dir
	}
	if selected != "" {
		return selected, nil
	}
	return target, nil
}

func startAgecBots(parent context.Context, h *AgentHub, botsDir string) (*agecBots, error) {
	root, err := agecDataDir(botsDir)
	if err != nil {
		return nil, err
	}
	base, err := filepath.Abs(filepath.Join(".tools", "bots"))
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(filepath.Join(base, "current"))
	if err != nil {
		return nil, fmt.Errorf("请先运行 npm run build:bots: %w", err)
	}
	version := strings.TrimSpace(string(data))
	if _, err := hex.DecodeString(version); err != nil || len(version) != 20 {
		return nil, errors.New("无效的 agec 构建版本")
	}
	release := filepath.Join(base, version)
	for _, f := range []string{"web/web-index.html", "agec/agecd.js", "agec/orcad-server.js"} {
		if _, err := os.Stat(filepath.Join(release, f)); err != nil {
			return nil, err
		}
	}
	// Start agec's pinned Node directly. Its compatibility launcher would otherwise
	// detach a second process group when the user's Node version differs.
	marker, err := os.ReadFile(filepath.Join(release, "agec", ".runtime-node"))
	if err != nil {
		return nil, err
	}
	digest := strings.TrimSpace(string(marker))
	if _, err := hex.DecodeString(digest); err != nil || len(digest) != 64 {
		return nil, errors.New("无效的 agec 运行时")
	}
	node := filepath.Join(release, "runtimes", "node-"+digest, "bin", "node")
	if _, err = os.Stat(node); err != nil {
		return nil, err
	}
	if err := h.prepareAgecImport(root); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(parent)
	host := &agecBots{node: node, root: root, release: release, version: version, state: "starting", cancel: cancel, done: make(chan struct{})}
	go host.supervise(ctx)
	return host, nil
}

func (o *agecBots) close() {
	o.cancel()
	<-o.done
}

func (o *agecBots) set(state string, live *agecRuntime) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.state, o.live = state, live
}

func (o *agecBots) snapshot() (string, *agecRuntime) {
	o.mu.RLock()
	defer o.mu.RUnlock()
	return o.state, o.live
}

func (o *agecBots) supervise(ctx context.Context) {
	defer close(o.done)
	delay := time.Second
	for ctx.Err() == nil {
		o.set("starting", nil)
		start := time.Now()
		err := o.run(ctx)
		o.set("offline", nil)
		if ctx.Err() != nil {
			return
		}
		if time.Since(start) > time.Minute {
			delay = time.Second
		}
		log.Printf("agec Bots 服务已退出，%v 后重启 (%v)", delay, err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
			delay *= 2
			if delay > 30*time.Second {
				delay = 30 * time.Second
			}
		}
	}
}

func agecEnv(root string) []string {
	var env []string
	for _, value := range os.Environ() {
		k, _, _ := strings.Cut(value, "=")
		if k == "WORK_CLI_AGEC_DATA" || strings.HasPrefix(k, "ORCA_") || strings.HasPrefix(k, "MWS_") ||
			strings.HasPrefix(k, "ELECTRON_") || k == "NODE_OPTIONS" || k == "NODE_PATH" ||
			k == "GIT_DIR" || k == "GIT_WORK_TREE" || k == "GIT_INDEX_FILE" || k == "GIT_CEILING_DIRECTORIES" {
			continue
		}
		env = append(env, value)
	}
	// A bot's home is intentionally not a checkout of the workstation. Only
	// repositories explicitly inside that home may be used for checkpoints.
	ceiling, err := filepath.EvalSymlinks(root)
	if err != nil {
		ceiling = root
	}
	if existing := os.Getenv("GIT_CEILING_DIRECTORIES"); existing != "" {
		ceiling += string(os.PathListSeparator) + existing
	}
	return append(env, "MWS_BOTS_EMBEDDED=1", "WORK_CLI_AGEC_DATA="+root, "ORCA_USER_DATA="+root, "GIT_CEILING_DIRECTORIES="+ceiling)
}

func (o *agecBots) run(parent context.Context) error {
	ctx, stop := context.WithCancel(parent)
	defer stop()
	cmd := managedServiceCommandContext(ctx, o.node, filepath.Join(o.release, "agec/agecd.js"),
		"--json", "--bind", "127.0.0.1", "--port", "0", "--refuse-public", "--no-pairing")
	cmd.Dir = o.release
	cmd.Env = agecEnv(o.root)
	// Never forward the JSON readiness line (it can carry device offers).
	input, output, err := os.Pipe()
	if err != nil {
		return err
	}
	defer input.Close()
	cmd.Stdout = output
	cmd.Stderr = os.Stderr
	err = cmd.Start()
	output.Close()
	if err != nil {
		return err
	}
	ready := make(chan agecReady, 1)
	go func() {
		scan := bufio.NewScanner(input)
		scan.Buffer(nil, 1024*1024)
		for scan.Scan() {
			var record agecReady
			if json.Unmarshal(scan.Bytes(), &record) == nil && record.Type == "orca_server_ready" {
				ready <- record
				break
			}
		}
		_, _ = io.Copy(io.Discard, input)
	}()
	exit := make(chan error, 1)
	go func() { exit <- cmd.Wait() }()
	select {
	case record := <-ready:
		live, err := o.resolveRuntime(record)
		if err != nil {
			stop()
			<-exit
			return err
		}
		o.set("ready", live)
		log.Printf("agec Bots 已就绪 (%s)", o.version)
		return <-exit
	case err := <-exit:
		return err
	case <-ctx.Done():
		return <-exit
	case <-time.After(90 * time.Second):
		stop()
		<-exit
		return errors.New("agec 启动超时")
	}
}

func (o *agecBots) resolveRuntime(record agecReady) (*agecRuntime, error) {
	u, err := url.Parse(record.Endpoint)
	if err != nil || record.ID == "" || u.Scheme != "ws" || u.Hostname() != "127.0.0.1" ||
		u.Port() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
		return nil, errors.New("无效的 agec 服务地址")
	}
	port, err := strconv.ParseUint(u.Port(), 10, 16)
	if err != nil || port == 0 {
		return nil, errors.New("无效的 agec 服务端口")
	}
	// Read only this child's metadata, never a separate desktop session.
	raw, err := os.ReadFile(filepath.Join(o.root, "orca-runtime.json"))
	if err != nil {
		return nil, err
	}
	var meta struct {
		ID         string `json:"runtimeId"`
		Token      string `json:"authToken"`
		Transports []struct{ Kind, Endpoint string }
	}
	if json.Unmarshal(raw, &meta) != nil || meta.ID != record.ID || meta.Token == "" {
		return nil, errors.New("agec 运行实例不匹配")
	}
	var socket string
	var match bool
	for _, t := range meta.Transports {
		if t.Kind == "unix" && filepath.IsAbs(t.Endpoint) {
			socket = t.Endpoint
		}
		if t.Kind == "websocket" && t.Endpoint == record.Endpoint {
			match = true
		}
	}
	if !match || socket == "" {
		return nil, errors.New("agec 本机通道不可用")
	}
	u.Scheme = "http"
	return &agecRuntime{id: record.ID, socket: socket, token: meta.Token, upstream: *u}, nil
}

// Only the two fixed pairing operations below run on the privileged local socket.
// No client-supplied RPC name or argument is forwarded here.
func (rt *agecRuntime) call(ctx context.Context, method string, params any, result any) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	conn, err := (&net.Dialer{}).DialContext(ctx, "unix", rt.socket)
	if err != nil {
		return err
	}
	defer conn.Close()
	deadline, _ := ctx.Deadline()
	if err = conn.SetDeadline(deadline); err != nil {
		return err
	}
	requestID := id()
	payload := map[string]any{"id": requestID, "method": method, "authToken": rt.token}
	if params != nil {
		payload["params"] = params
	}
	if err = json.NewEncoder(conn).Encode(payload); err != nil {
		return err
	}
	decoder := json.NewDecoder(io.LimitReader(conn, 1<<20))
	for {
		var message struct {
			ID        string
			OK        bool
			Result    json.RawMessage
			KeepAlive bool                       `json:"_keepalive"`
			Meta      struct{ RuntimeID string } `json:"_meta"`
		}
		if err = decoder.Decode(&message); err != nil {
			return err
		}
		if message.KeepAlive || message.ID != requestID {
			continue
		}
		if !message.OK || message.Meta.RuntimeID != rt.id {
			return errors.New("agec 本机配对操作失败")
		}
		return json.Unmarshal(message.Result, result)
	}
}

func (rt *agecRuntime) paired(ctx context.Context, deviceID string) (bool, error) {
	if deviceID == "" {
		return false, nil
	}
	var response struct {
		Devices []struct{ DeviceID, Scope string }
	}
	if err := rt.call(ctx, "pairing.listDevices", nil, &response); err != nil {
		return false, err
	}
	for _, d := range response.Devices {
		if d.DeviceID == deviceID && d.Scope == "runtime" {
			return true, nil
		}
	}
	return false, nil
}

func agecOrigin(r *http.Request) bool {
	site := r.Header.Get("Sec-Fetch-Site")
	return r.Header.Get("Origin") == "http://"+r.Host && (site == "" || site == "same-origin")
}

func (o *agecBots) session(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !agecOrigin(r) || r.URL.RawQuery != "" || r.Header.Get("X-Workstation-Bots") != "1" || r.Header.Get("Content-Type") != "application/json" {
		fail(w, 403, "仅允许工作站本页配对")
		return
	}
	var request struct {
		DeviceID string `json:"deviceId"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&request) != nil || len(request.DeviceID) > 256 || decoder.Decode(new(any)) != io.EOF {
		fail(w, 400, "无效的设备")
		return
	}
	_, rt := o.snapshot()
	if rt == nil {
		fail(w, 503, "Bots 服务正在启动")
		return
	}
	reuse, err := rt.paired(r.Context(), request.DeviceID)
	if err != nil {
		fail(w, 502, "无法确认本机设备")
		return
	}
	if reuse {
		reply(w, 200, map[string]bool{"reuse": true})
		return
	}
	var offer struct {
		Available                   bool
		PairingURL, Endpoint, Scope string
	}
	err = rt.call(r.Context(), "pairing.createOffer", map[string]any{"scope": "runtime", "address": "127.0.0.1"}, &offer)
	if err != nil || !offer.Available || offer.Scope != "runtime" || offer.Endpoint != "ws://"+rt.upstream.Host || !strings.HasPrefix(offer.PairingURL, "orca://pair?") {
		fail(w, 502, "本机配对不可用")
		return
	}
	host, _ := os.Hostname()
	reply(w, 200, map[string]string{"name": host, "offer": offer.PairingURL})
}

func (o *agecBots) socket(w http.ResponseWriter, r *http.Request) {
	if !agecOrigin(r) || !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") || r.URL.RawQuery != "agec-client=web" {
		fail(w, 403, "无效的本机连接")
		return
	}
	_, rt := o.snapshot()
	if rt == nil {
		fail(w, 503, "Bots 服务正在启动")
		return
	}
	proxy := httputil.ReverseProxy{Rewrite: func(p *httputil.ProxyRequest) {
		p.Out.URL = &url.URL{Scheme: "http", Host: rt.upstream.Host, Path: "/", RawQuery: "orca-client=web"}
		p.Out.Host = rt.upstream.Host
		p.Out.Header.Del("Cookie")
		p.Out.Header.Del("Authorization")
	}}
	proxy.ServeHTTP(w, r)
}

func (a *App) registerAgecBots(m *http.ServeMux) {
	o := a.agec
	m.HandleFunc("GET /api/bots/engine", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if o == nil {
			reply(w, 200, map[string]string{"mode": "mock", "state": "ready"})
			return
		}
		state, _ := o.snapshot()
		reply(w, 200, map[string]string{"mode": "agec", "state": state, "version": o.version})
	})
	if o == nil {
		a.registerBots(m)
		return
	}
	m.HandleFunc("POST /api/bots/agec/session", o.session)
	m.HandleFunc("GET /api/bots/agec/socket", o.socket)
	const prefix = "/agec-bots/"
	files := http.StripPrefix(prefix, http.FileServer(http.Dir(filepath.Join(o.release, "web"))))
	m.HandleFunc("GET "+prefix, func(w http.ResponseWriter, r *http.Request) {
		// This is the packaged renderer, not an arbitrary filesystem proxy.
		if r.URL.Path != prefix+"web-index.html" && !strings.HasPrefix(r.URL.Path, prefix+"assets/") && !strings.HasPrefix(r.URL.Path, prefix+"cmaps/") && !strings.HasPrefix(r.URL.Path, prefix+"standard_fonts/") && !strings.HasPrefix(r.URL.Path, prefix+"wasm/") {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Security-Policy", "default-src 'self'; worker-src 'self' blob:; img-src 'self' blob: data: https://logos.composio.dev; media-src 'self' blob: data:; font-src 'self' data:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://"+r.Host+"; object-src 'none'; base-uri 'self'; frame-ancestors 'self'")
		w.Header().Set("Cache-Control", "no-cache")
		files.ServeHTTP(w, r)
	})
}
