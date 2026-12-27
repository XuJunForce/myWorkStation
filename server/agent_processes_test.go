package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestBackgroundProcessCaps(t *testing.T) {
	if used := descendantRSS(12, "12 1 999\n14 12 1024\n15 14 500\n17 2 9000\n18 12 600\nbroken input"); used != 3 {
		t.Fatal("incorrect accounting", used)
	}
	p := runningProcess{}
	j := backgroundJob{LimitMB: 2}
	for _, sample := range []int{2, 3, 2, 0, 3, -1, 4} {
		if p.exceedsLimit(&j, sample) {
			t.Fatal("premature memory stop")
		}
	}
	if !p.exceedsLimit(&j, 3) || j.MemoryMB != 3 {
		t.Fatal("missed memory stop")
	}
	j.LimitMB = 0
	if p.exceedsLimit(&j, 3000) {
		t.Fatal("explicitly disabled limit")
	}
	log, err := os.CreateTemp(t.TempDir(), "cap")
	if err != nil {
		t.Fatal(err)
	}
	defer log.Close()
	sink := &processLog{file: log}
	if _, err = log.Seek(processLogLimit-2, 0); err != nil {
		t.Fatal(err)
	}
	sink.size.Store(processLogLimit - 2)
	for range 2 {
		if n, e := sink.Write([]byte("abcd")); n != 4 || e != nil {
			t.Fatal("stopped draining output")
		}
	}
	if stat, err := log.Stat(); err != nil || stat.Size() != processLogLimit || sink.size.Load() != processLogLimit {
		t.Fatal("log kept growing")
	}
}

func TestProcessAppRevocationAndShutdown(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	t.Cleanup(h.shutdownProcesses)
	agent := "test-agent-1"
	cfg, err := h.processOptions()
	if err != nil {
		t.Fatal(err)
	}
	opt := cfg.Templates[0].option()
	if _, err = h.startProcessLocked(agent, opt.ID, "old", true); err == nil {
		t.Fatal("changed template accepted")
	}
	start := func(app bool) (string, *runningProcess) {
		h.mu.Lock()
		defer h.mu.Unlock()
		key, e := h.startProcessLocked(agent, opt.ID, opt.Version, app)
		if e != nil {
			t.Fatal(e)
		}
		return key, h.processes.active[key]
	}
	change := func(action string) {
		h.mu.Lock()
		defer h.mu.Unlock()
		if e := h.applyAppChange(appChange{ID: "processes", Action: action, Agent: agent, GrantAll: true}, nil); e != nil {
			t.Fatal(e)
		}
	}
	change("install")
	manualKey, manual := start(false)
	wait := func(p *runningProcess) {
		deadline := time.Now().Add(10 * time.Second)
		for p.log.size.Load() == 0 {
			select {
			case <-p.done:
				t.Fatal("unexpected process exit")
			case <-time.After(20 * time.Millisecond):
			}
			if time.Now().After(deadline) {
				t.Fatal("monitor did not produce logs")
			}
		}
	}
	wait(manual)
	for _, act := range []string{"revoke", "uninstall"} {
		change("grant")
		key, app := start(true)
		wait(app)
		change(act)
		select {
		case <-app.done:
		case <-time.After(13 * time.Second):
			t.Fatal("approval outlived revoke")
		}
		h.mu.Lock()
		ok := h.jobAt(key).End != "" && h.jobAt(manualKey).State == "running"
		h.mu.Unlock()
		if !ok {
			t.Fatal("revocation affected manual process")
		}
	}
	h.shutdownProcesses()
	if h.jobAt(manualKey).End == "" || len(h.processes.active) != 0 {
		t.Fatal("orphaned process")
	}
	if _, e := h.startProcessLocked(agent, opt.ID, opt.Version, false); e == nil {
		t.Fatal("started after shutdown")
	}
}

func TestBackgroundTemplatesAndRecovery(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	file := filepath.Join(h.root, "agent-processes.json")
	for _, raw := range []string{`{"memoryMaxMb":-5}`, `{"templates":[{"id":"abc","label":"相对","program":"tool","dir":"/tmp"}]}`, `{"templates":[{"id":"disk-watch","label":"覆盖","program":"/bin/false","dir":"/tmp"}]}`} {
		if e := os.WriteFile(file, []byte(raw), 0600); e != nil {
			t.Fatal(e)
		}
		if _, e := h.processOptions(); e == nil {
			t.Fatal("template accepted")
		}
	}
	for range processLimit {
		h.private.Jobs = append(h.private.Jobs, backgroundJob{ID: id(), State: "running", Agent: "test-agent-1"})
	}
	if _, e := h.startProcessLocked("test-agent-1", "disk-watch", "", false); e == nil || e.Error() != "每位 Agent 最多同时运行 8 个后台任务" {
		t.Fatal(e)
	}
	h.recoverProcessesLocked()
	for _, j := range h.private.Jobs {
		if j.End == "" || j.State != "ended" {
			t.Fatal("restarted from stale PID")
		}
	}
}
