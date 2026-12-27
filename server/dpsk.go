package main

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// DPSK runs the upstream Web profile intact, on its own browser origin.
// Keeping that origin preserves its authentication, WebSockets and plugin assets.
type DPSK struct {
	mu             sync.Mutex
	cmd            *exec.Cmd
	done           chan struct{}
	state          string
	launchURL      string
	message        string
	repo           string
	logPath        string
	updates        DPSKUpdate
	updatePath     string
	updatesContext context.Context
	updateRunner   dpskCommandRunner
}

func harnessRepo() string {
	repo := os.Getenv("MWS_DPSK_REPO")
	if repo == "" {
		cwd, _ := os.Getwd()
		repo = filepath.Join(cwd, ".tools", "services", "deepseek-harness")
	}
	return repo
}

func newDPSK(root string) *DPSK {
	d := &DPSK{state: "stopped", repo: harnessRepo(), logPath: filepath.Join(root, "dpsk.log"), updatePath: filepath.Join(root, "dpsk-update.json")}
	d.loadUpdateState()
	return d
}

func (d *DPSK) status(w http.ResponseWriter, r *http.Request) {
	d.mu.Lock()
	defer d.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	state := d.state
	if state == "ready" {
		conn, err := net.DialTimeout("tcp", "127.0.0.1:3080", 300*time.Millisecond)
		if err != nil {
			state = "disconnected"
		} else {
			conn.Close()
		}
	}
	launch := d.launchURL
	// Same hostname as the parent keeps browser cookies first-party on localhost too.
	if u, err := url.Parse(launch); err == nil && u.Host != "" {
		host, _, _ := net.SplitHostPort(r.Host)
		if host == "localhost" {
			u.Host = "localhost:3080"
			launch = u.String()
		}
	}
	reply(w, 200, map[string]any{"state": state, "url": launch, "message": d.message, "repo": d.repo, "logPath": d.logPath, "update": d.updates})
}

func (d *DPSK) start(w http.ResponseWriter, r *http.Request) {
	d.mu.Lock()
	updating := d.updates.Installing
	d.mu.Unlock()
	if updating {
		fail(w, 409, "正在更新 Harness，请等待完成")
		return
	}
	if code, err := d.startProcess(); err != nil {
		fail(w, code, err.Error())
		return
	}
	d.status(w, r)
}

// Start the configured checkout on every workbench launch, including after updates.
// A missing or broken Harness must not prevent the workbench from serving requests.
func (d *DPSK) autoStart() error {
	if _, err := d.startProcess(); err != nil {
		d.mu.Lock()
		d.state = "error"
		d.message = err.Error()
		d.mu.Unlock()
		return err
	}
	return nil
}

func (d *DPSK) startProcess() (int, error) {
	d.mu.Lock()
	if d.cmd != nil {
		d.mu.Unlock()
		return 200, nil
	}
	if _, err := os.Stat(filepath.Join(d.repo, "apps/cli/src/bin.ts")); err != nil {
		d.mu.Unlock()
		return 400, fmt.Errorf("%s", "找不到 Harness 源码，请运行 npm run services:dpsk 后重试")
	}
	if _, err := os.Stat(filepath.Join(d.repo, "apps/web/dist/index.html")); err != nil {
		d.mu.Unlock()
		return 400, fmt.Errorf("%s", "Harness 尚未构建：请运行 npm run services:dpsk 后重试")
	}
	listener, err := net.Listen("tcp", "127.0.0.1:3080")
	if err != nil {
		d.mu.Unlock()
		return 409, fmt.Errorf("%s", "3080 端口已被占用，请停止已有服务后重试")
	}
	listener.Close()
	logFile, err := os.OpenFile(d.logPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0600)
	if err != nil {
		d.mu.Unlock()
		return 500, fmt.Errorf("%s", err.Error())
	}
	script, _ := filepath.Abs("scripts/start-dpsk.sh")
	cmd := managedServiceCommand("bash", script, d.repo)
	cmd.Stdout = &dpskOutput{d: d, log: logFile}
	cmd.Stderr = cmd.Stdout
	if err = cmd.Start(); err != nil {
		logFile.Close()
		d.mu.Unlock()
		return 500, fmt.Errorf("%s", err.Error())
	}
	d.cmd = cmd
	d.done = make(chan struct{})
	done := d.done
	d.state = "starting"
	d.message = "正在启动原版 DeepSeek Harness…"
	d.launchURL = ""
	d.mu.Unlock()
	go func() {
		defer close(done)
		err := cmd.Wait()
		logFile.Close()
		d.mu.Lock()
		defer d.mu.Unlock()
		d.cmd = nil
		d.launchURL = ""
		if d.state == "stopping" || err == nil {
			d.state = "stopped"
			d.message = "服务已停止"
		} else {
			d.state = "error"
			d.message = fmt.Sprintf("Harness 启动或运行失败（%v），请查看 %s", err, d.logPath)
		}
	}()
	return 200, nil
}

func (d *DPSK) stop(w http.ResponseWriter, r *http.Request) {
	d.mu.Lock()
	updating := d.updates.Installing
	d.mu.Unlock()
	if updating {
		fail(w, 409, "正在更新 Harness，请等待完成")
		return
	}
	d.shutdown()
	d.status(w, r)
}
func (d *DPSK) shutdown() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.cmd == nil {
		return
	}
	d.state = "stopping"
	d.message = "正在停止 Harness…"
	process := d.cmd.Process
	_ = process.Signal(os.Interrupt)
	go func() { time.Sleep(5 * time.Second); _ = process.Kill() }()
}

var dpskURL = regexp.MustCompile(`http://127\.0\.0\.1:3080/\?token=[A-Za-z0-9_\-%.~]+`)
var dpskToken = regexp.MustCompile(`([?&]token=)[^\s]+`)

type dpskOutput struct {
	d       *DPSK
	log     io.Writer
	pending string
}

func (o *dpskOutput) Write(p []byte) (int, error) {
	o.pending += string(p)
	for {
		i := strings.IndexByte(o.pending, '\n')
		if i < 0 {
			break
		}
		line := o.pending[:i]
		o.pending = o.pending[i+1:]
		if launch := dpskURL.FindString(line); launch != "" {
			o.d.mu.Lock()
			o.d.launchURL = launch
			if o.d.state != "stopping" {
				o.d.state = "ready"
			}
			o.d.message = "已连接本机 · 在 Harness 中选择本地工作区"
			o.d.mu.Unlock()
		}
		if _, err := fmt.Fprintln(o.log, dpskToken.ReplaceAllString(line, "${1}[redacted]")); err != nil {
			return 0, err
		}
	}
	if len(o.pending) > 65536 {
		o.pending = ""
	}
	return len(p), nil
}

// Wait for the owned process to exit before the workbench itself exits.
func (d *DPSK) waitStopped() {
	d.mu.Lock()
	done := d.done
	d.mu.Unlock()
	if done == nil {
		return
	}
	select {
	case <-done:
	case <-time.After(6 * time.Second):
	}
}
