package main

import (
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"syscall"
	"time"
)

// Each upstream runs behind a small watchdog. Even an ungraceful workstation
// exit must release its children and their listening ports.
func managedServiceCommand(program string, args ...string) *exec.Cmd {
	executable, err := os.Executable()
	if err != nil {
		// Let Start report the executable lookup failure through the usual UI path.
		executable = ""
	}
	watchdog := exec.Command(executable, append([]string{"--mws-managed-service", program}, args...)...)
	// Remain alive to reap the service when the launching terminal hangs up.
	watchdog.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	return watchdog
}

func runManagedService(args []string) int {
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
		case <-time.After(3 * time.Second):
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
