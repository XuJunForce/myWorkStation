package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"syscall"
	"time"
)

// Both the workstation and its test binary launch supervisors by re-executing themselves.
func runManagedMode() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "--mws-managed-agent":
			os.Exit(runManagedWithGrace(os.Args[2:], 10*time.Second))
		case "--mws-watch-disk":
			os.Exit(watchDisk())
		}
	}
	if len(os.Args) > 1 && os.Args[1] == "--mws-managed-service" {
		os.Exit(runManagedService(os.Args[2:]))
	}
}

// Each upstream runs behind a small watchdog. Even an ungraceful workstation
// exit must release its children and their listening ports.
func managedServiceCommand(program string, args ...string) *exec.Cmd {
	return managedServiceCommandContext(context.Background(), program, args...)
}

func managedServiceCommandContext(ctx context.Context, program string, args ...string) *exec.Cmd {
	executable, err := os.Executable()
	if err != nil {
		// Let Start report the executable lookup failure through the usual UI path.
		executable = ""
	}
	watchdog := exec.CommandContext(ctx, executable, append([]string{"--mws-managed-service", program}, args...)...)
	// Remain alive to reap the service when the launching terminal hangs up.
	watchdog.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if ctx.Done() != nil {
		// Ask the supervisor to reap its process group. Killing the supervisor
		// directly would strand its child when an individual turn is stopped.
		watchdog.Cancel = func() error { return watchdog.Process.Signal(syscall.SIGTERM) }
		watchdog.WaitDelay = 5 * time.Second
	}
	return watchdog
}

func runManagedService(args []string) int {
	return runManagedWithGrace(args, 3*time.Second)
}
func runManagedWithGrace(args []string, grace time.Duration) int {
	if len(args) == 0 {
		return 2
	}
	parent := os.Getppid()
	if parent <= 1 {
		return 1
	}
	signals := make(chan os.Signal, 2)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
	defer signal.Stop(signals)
	cmd := exec.Command(args[0], args[1:]...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	tick := time.NewTicker(200 * time.Millisecond)
	defer tick.Stop()
	var result error
	exited := false
wait:
	for {
		select {
		case result = <-done:
			exited = true
			break wait
		case <-signals:
			break wait
		case <-tick.C:
			if os.Getppid() != parent {
				break wait
			}
		}
	}
	// Signal the whole process group, including CLI launchers and their workers.
	_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM)
	if !exited {
		select {
		case result = <-done:
		case <-time.After(grace):
			_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
			result = <-done
		}
	}
	_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	if exited && result != nil {
		if status, ok := result.(*exec.ExitError); ok {
			return status.ExitCode()
		}
		return 1
	}
	return 0
}
