package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestManagedServiceHelper(t *testing.T) {
	mode := os.Getenv("MWS_TEST_SERVICE_HELPER")
	if mode == "" {
		return
	}
	if mode == "bot-crash" || mode == "bot-cancel" {
		ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt)
		defer cancel()
		h := AgentHub{botMode: true}
		_, _ = h.runCLIIn(ctx, os.TempDir(), "sh", "-c", `sleep 60 & echo "$!" > "$MWS_TEST_SERVICE_PID"; wait`)
		if ctx.Err() == nil {
			os.Exit(2)
		}
		os.Exit(0)
	}
	if mode == "watchdog" {
		os.Exit(runManagedService([]string{"sh", "-c", `sleep 60 & echo "$!" > "$MWS_TEST_SERVICE_PID"; wait`}))
	}
	executable, _ := os.Executable()
	child := exec.Command(executable, "-test.run=^TestManagedServiceHelper$")
	child.Env = append(os.Environ(), "MWS_TEST_SERVICE_HELPER=watchdog")
	if err := child.Start(); err != nil {
		os.Exit(2)
	}
	// This deliberately exits without cleanup when killed by the test.
	time.Sleep(time.Minute)
}

func TestManagedServiceCleansChildren(t *testing.T) {
	for _, mode := range []string{"watchdog", "parent", "bot-cancel", "bot-crash"} {
		t.Run(mode, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "child.pid")
			executable, _ := os.Executable()
			parent := exec.Command(executable, "-test.run=^TestManagedServiceHelper$")
			parent.Env = append(os.Environ(), "MWS_TEST_SERVICE_HELPER="+mode, "MWS_TEST_SERVICE_PID="+path)
			if err := parent.Start(); err != nil {
				t.Fatal(err)
			}
			defer parent.Process.Kill()
			pid := 0
			deadline := time.Now().Add(5 * time.Second)
			for time.Now().Before(deadline) {
				raw, _ := os.ReadFile(path)
				pid, _ = strconv.Atoi(strings.TrimSpace(string(raw)))
				if pid > 0 {
					break
				}
				time.Sleep(20 * time.Millisecond)
			}
			if pid == 0 {
				t.Fatal("managed child did not start")
			}
			defer func() { p, _ := os.FindProcess(pid); _ = p.Kill() }()
			if mode == "parent" || mode == "bot-crash" {
				_ = parent.Process.Kill()
			} else {
				_ = parent.Process.Signal(os.Interrupt)
			}
			_ = parent.Wait()
			deadline = time.Now().Add(6 * time.Second)
			for time.Now().Before(deadline) {
				state, err := exec.Command("ps", "-p", fmt.Sprint(pid), "-o", "stat=").Output()
				if err != nil || strings.HasPrefix(strings.TrimSpace(string(state)), "Z") {
					return
				}
				time.Sleep(50 * time.Millisecond)
			}
			t.Fatal("managed descendant survived workstation exit")
		})
	}
}
