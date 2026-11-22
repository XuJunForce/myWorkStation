package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const harnessReleasesURL = "https://api.github.com/repos/deepseek-ai/deepseek-harness/releases?per_page=100"
const harnessGitURL = "https://github.com/deepseek-ai/deepseek-harness.git"

var singapore = time.FixedZone("Asia/Singapore", 8*60*60)

type DPSKUpdate struct {
	Current     string    `json:"current"`
	Latest      string    `json:"latest,omitempty"`
	Tag         string    `json:"tag,omitempty"`
	ReleaseURL  string    `json:"releaseUrl,omitempty"`
	Available   bool      `json:"available"`
	Checking    bool      `json:"checking"`
	Installing  bool      `json:"installing"`
	Stage       string    `json:"stage,omitempty"`
	Error       string    `json:"error,omitempty"`
	LastChecked time.Time `json:"lastChecked,omitempty"`
	Schedule    string    `json:"schedule"`
}
type harnessRelease struct {
	Tag        string `json:"tag_name"`
	Draft      bool   `json:"draft"`
	Prerelease bool   `json:"prerelease"`
}

var harnessVersion = regexp.MustCompile(`^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$`)

func compareHarnessVersion(a, b string) (int, error) {
	aa, bb := harnessVersion.FindStringSubmatch(a), harnessVersion.FindStringSubmatch(b)
	if aa == nil || bb == nil {
		return 0, fmt.Errorf("无法识别 Harness 版本：%q / %q", a, b)
	}
	for i := 1; i <= 3; i++ {
		n, e := strconv.ParseUint(aa[i], 10, 64)
		if e != nil {
			return 0, e
		}
		m, e := strconv.ParseUint(bb[i], 10, 64)
		if e != nil {
			return 0, e
		}
		if n < m {
			return -1, nil
		}
		if n > m {
			return 1, nil
		}
	}
	if aa[4] == bb[4] {
		return 0, nil
	}
	if aa[4] == "" {
		return 1, nil
	}
	if bb[4] == "" {
		return -1, nil
	}
	ap, bp := strings.Split(aa[4], "."), strings.Split(bb[4], ".")
	for i := 0; i < len(ap) && i < len(bp); i++ {
		if ap[i] == bp[i] {
			continue
		}
		an, ae := strconv.ParseUint(ap[i], 10, 64)
		bn, be := strconv.ParseUint(bp[i], 10, 64)
		if ae == nil && be == nil {
			if an < bn {
				return -1, nil
			}
			return 1, nil
		}
		if ae == nil {
			return -1, nil
		}
		if be == nil {
			return 1, nil
		}
		if ap[i] < bp[i] {
			return -1, nil
		}
		return 1, nil
	}
	if len(ap) < len(bp) {
		return -1, nil
	}
	return 1, nil
}
func readHarnessVersion(repo string) (string, error) {
	b, e := os.ReadFile(filepath.Join(repo, "apps/cli/package.json"))
	if e != nil {
		return "", e
	}
	var p struct {
		Version string `json:"version"`
	}
	if e = json.Unmarshal(b, &p); e != nil {
		return "", e
	}
	if !harnessVersion.MatchString(p.Version) {
		return "", fmt.Errorf("无法识别本地 Harness 版本")
	}
	return p.Version, nil
}
func chooseHarnessRelease(current string, releases []harnessRelease) (harnessRelease, string, error) {
	if !harnessVersion.MatchString(current) {
		return harnessRelease{}, "", fmt.Errorf("无法识别当前版本")
	}
	var latest harnessRelease
	version := current
	for _, r := range releases {
		if r.Draft || !strings.HasPrefix(r.Tag, "dsh-v") {
			continue
		}
		v := strings.TrimPrefix(r.Tag, "dsh-v")
		if !harnessVersion.MatchString(v) {
			continue
		}
		// Stable installs follow stable releases; preview installs include preview releases.
		if !strings.Contains(strings.Split(current, "+")[0], "-") && r.Prerelease {
			continue
		}
		cmp, err := compareHarnessVersion(v, version)
		if err != nil {
			return latest, "", err
		}
		if cmp > 0 {
			latest = r
			version = v
		}
	}
	return latest, version, nil
}
func (d *DPSK) loadUpdateState() {
	d.updates.Schedule = "每天 10:00 · Asia/Singapore"
	var saved struct {
		Update DPSKUpdate `json:"update"`
		Repo   string     `json:"repo"`
	}
	b, e := os.ReadFile(d.updatePath)
	if e == nil {
		if e = json.Unmarshal(b, &saved); e == nil {
			if saved.Repo != "" {
				base, _ := filepath.Abs(filepath.Join(filepath.Dir(d.updatePath), "dpsk-versions"))
				active, _ := filepath.Abs(saved.Repo)
				configured, _ := filepath.Abs(d.repo)
				if active == configured || strings.HasPrefix(active, base+string(os.PathSeparator)) {
					d.repo = active
				} else {
					e = fmt.Errorf("更新记录中的路径不在版本目录中")
				}
			}
			d.updates = saved.Update
			d.updates.Checking = false
			d.updates.Installing = false
			d.updates.Schedule = "每天 10:00 · Asia/Singapore"
		}
	} else if os.IsNotExist(e) {
		e = nil
	}
	if e != nil {
		d.updates.Error = "无法读取更新记录：" + e.Error()
	}
	v, err := readHarnessVersion(d.repo)
	if err == nil {
		d.updates.Current = v
	} else {
		d.updates.Error = "无法读取本地版本：" + err.Error()
	}
	if d.updates.Latest != "" {
		cmp, err := compareHarnessVersion(d.updates.Latest, d.updates.Current)
		d.updates.Available = err == nil && cmp > 0
	}
}

// Caller holds d.mu. Replace the journal atomically; a failed save never truncates it.
func (d *DPSK) saveUpdateState() error {
	b, e := json.Marshal(struct {
		Update DPSKUpdate `json:"update"`
		Repo   string     `json:"repo"`
	}{d.updates, d.repo})
	if e != nil {
		return e
	}
	f, e := os.CreateTemp(filepath.Dir(d.updatePath), ".dpsk-update-*")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	if e = f.Chmod(0600); e == nil {
		_, e = f.Write(b)
	}
	if e == nil {
		e = f.Sync()
	}
	ce := f.Close()
	if e == nil {
		e = ce
	}
	if e != nil {
		return e
	}
	return os.Rename(f.Name(), d.updatePath)
}
func updateCheckDue(now, last time.Time) bool {
	local := now.In(singapore)
	if last.IsZero() {
		return true
	}
	scheduled := time.Date(local.Year(), local.Month(), local.Day(), 10, 0, 0, 0, singapore)
	return !now.Before(scheduled) && last.Before(scheduled)
}

func (d *DPSK) runUpdateScheduler(ctx context.Context) {
	d.mu.Lock()
	d.updatesContext = ctx
	d.mu.Unlock()
	go func() {
		tick := time.NewTicker(time.Minute)
		defer tick.Stop()
		for {
			d.mu.Lock()
			due := updateCheckDue(time.Now(), d.updates.LastChecked) && !d.updates.Checking && !d.updates.Installing
			d.mu.Unlock()
			if due {
				d.checkUpdates(ctx, http.DefaultClient, harnessReleasesURL)
			}
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
		}
	}()
}
func (d *DPSK) checkUpdates(ctx context.Context, client *http.Client, endpoint string) {
	d.mu.Lock()
	if d.updates.Checking || d.updates.Installing {
		d.mu.Unlock()
		return
	}
	d.updates.Checking = true
	current := d.updates.Current
	d.mu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", endpoint, nil)
	var releases []harnessRelease
	if err == nil {
		req.Header.Set("Accept", "application/vnd.github+json")
		req.Header.Set("User-Agent", "myWorkStation-DPSK")
		var res *http.Response
		res, err = client.Do(req)
		if err == nil {
			defer res.Body.Close()
			if res.StatusCode != 200 {
				err = fmt.Errorf("官方版本服务返回 HTTP %d", res.StatusCode)
			} else {
				err = json.NewDecoder(io.LimitReader(res.Body, 8<<20)).Decode(&releases)
			}
		}
	}
	var latest harnessRelease
	var version string
	if err == nil {
		latest, version, err = chooseHarnessRelease(current, releases)
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	d.updates.Checking = false
	d.updates.LastChecked = time.Now()
	if err != nil {
		d.updates.Error = "检查更新失败：" + err.Error()
	} else {
		d.updates.Error = ""
		d.updates.Latest = version
		d.updates.Tag = latest.Tag
		d.updates.Available = latest.Tag != ""
		d.updates.ReleaseURL = ""
		if latest.Tag != "" {
			d.updates.ReleaseURL = "https://github.com/deepseek-ai/deepseek-harness/releases/tag/" + latest.Tag
		}
	}
	if err := d.saveUpdateState(); err != nil {
		d.updates.Error = "无法保存更新状态：" + err.Error()
	}
}
func (d *DPSK) checkUpdateHTTP(w http.ResponseWriter, r *http.Request) {
	d.mu.Lock()
	ctx := d.updatesContext
	d.mu.Unlock()
	if ctx == nil {
		ctx = context.Background()
	}
	go d.checkUpdates(ctx, http.DefaultClient, harnessReleasesURL)
	d.status(w, r)
}
func (d *DPSK) installUpdateHTTP(w http.ResponseWriter, r *http.Request) {
	d.mu.Lock()
	if d.updates.Installing || d.updates.Checking {
		d.mu.Unlock()
		fail(w, 409, "正在检查或更新，请稍后再试")
		return
	}
	if !d.updates.Available || !strings.HasPrefix(d.updates.Tag, "dsh-v") || !harnessVersion.MatchString(strings.TrimPrefix(d.updates.Tag, "dsh-v")) {
		d.mu.Unlock()
		fail(w, 409, "没有可安装的新版本")
		return
	}
	tag := d.updates.Tag
	ctx := d.updatesContext
	if ctx == nil {
		ctx = context.Background()
	}
	d.updates.Installing = true
	d.updates.Error = ""
	d.updates.Stage = "正在下载新版本"
	d.mu.Unlock()
	go d.installUpdate(ctx, tag)
	d.status(w, r)
}
func (d *DPSK) installUpdate(ctx context.Context, tag string) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	d.mu.Lock()
	oldRepo := d.repo
	oldVersion := d.updates.Current
	wasRunning := d.cmd != nil
	d.mu.Unlock()
	failed := func(err error) {
		d.mu.Lock()
		defer d.mu.Unlock()
		d.updates.Installing = false
		d.updates.Stage = ""
		d.updates.Error = err.Error()
		if e := d.saveUpdateState(); e != nil {
			d.updates.Error += "；保存状态失败：" + e.Error()
		}
	}
	versions := filepath.Join(filepath.Dir(d.updatePath), "dpsk-versions")
	if e := os.MkdirAll(versions, 0700); e != nil {
		failed(e)
		return
	}
	dir, e := os.MkdirTemp(versions, tag+"-")
	if e != nil {
		failed(e)
		return
	}
	logPath := filepath.Join(dir, "update.log")
	log, e := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY, 0600)
	if e != nil {
		failed(e)
		return
	}
	defer log.Close()
	runner := d.updateRunner
	if runner == nil {
		runner = runDPSKUpdateCommand
	}
	run := func(name string, args ...string) error { return runner(ctx, log, name, args...) }

	for _, args := range [][]string{{"init", dir}, {"-C", dir, "fetch", "--depth=1", harnessGitURL, "refs/tags/" + tag}, {"-C", dir, "checkout", "--detach", "FETCH_HEAD"}} {
		if e = run("git", args...); e != nil {
			failed(fmt.Errorf("下载失败，当前版本未变更。详情：%s（%v）", logPath, e))
			return
		}
	}
	version, e := readHarnessVersion(dir)
	if e != nil || version != strings.TrimPrefix(tag, "dsh-v") {
		failed(fmt.Errorf("发行版本与源码版本不一致，更新已停止。详情：%s", logPath))
		return
	}
	d.mu.Lock()
	d.updates.Stage = "正在安装依赖并构建，当前服务仍可使用"
	d.mu.Unlock()
	script, _ := filepath.Abs("scripts/start-dpsk.sh")
	if e = run("bash", script, dir, "--build"); e != nil {
		failed(fmt.Errorf("构建失败，当前版本未变更。详情：%s（%v）", logPath, e))
		return
	}
	if ctx.Err() != nil {
		failed(ctx.Err())
		return
	}
	d.mu.Lock()
	d.updates.Stage = "构建完成，正在切换服务"
	d.mu.Unlock()
	if wasRunning {
		d.shutdown()
		d.waitStopped()
		d.mu.Lock()
		stopped := d.cmd == nil
		d.mu.Unlock()
		if !stopped {
			failed(fmt.Errorf("旧服务未退出，已取消切换"))
			return
		}
	}
	d.mu.Lock()
	d.repo = dir
	d.mu.Unlock()
	if wasRunning {
		if _, e = d.startProcess(); e == nil {
			e = d.awaitReady(ctx)
		}
	}
	if e == nil {
		d.mu.Lock()
		d.updates.Current = version
		d.updates.Available = false
		d.updates.Installing = false
		d.updates.Stage = "更新完成"
		e = d.saveUpdateState()
		d.mu.Unlock()
	}
	if e == nil {
		return
	}
	// Preserve the previous checkout and restore its process if activation fails.
	d.shutdown()
	d.waitStopped()
	d.mu.Lock()
	d.repo = oldRepo
	d.updates.Current = oldVersion
	d.updates.Available = true
	d.mu.Unlock()
	var rollback error
	if wasRunning && ctx.Err() == nil {
		_, rollback = d.startProcess()
		if rollback == nil {
			rollback = d.awaitReady(ctx)
		}
	}
	if rollback != nil {
		failed(fmt.Errorf("更新激活失败：%v；旧版重启失败：%v。详情：%s", e, rollback, logPath))
	} else {
		failed(fmt.Errorf("更新未生效，已恢复旧版本：%v。详情：%s", e, logPath))
	}
}
func (d *DPSK) awaitReady(ctx context.Context) error {
	timer := time.NewTimer(90 * time.Second)
	defer timer.Stop()
	tick := time.NewTicker(200 * time.Millisecond)
	defer tick.Stop()
	for {
		d.mu.Lock()
		state := d.state
		d.mu.Unlock()
		if state == "ready" {
			return nil
		}
		if state == "error" || state == "stopped" {
			return fmt.Errorf("新版服务启动失败")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-timer.C:
			return fmt.Errorf("服务启动超时")
		case <-tick.C:
		}
	}
}

type dpskCommandRunner func(context.Context, io.Writer, string, ...string) error

func runDPSKUpdateCommand(ctx context.Context, log io.Writer, name string, args ...string) error {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = 5 * time.Second
	cmd.Stdout = log
	cmd.Stderr = log
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	return cmd.Run()
}
