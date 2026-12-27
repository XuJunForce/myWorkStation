package main

import (
	"bufio"
	"fmt"
	"net/http"
	"os/exec"
	"runtime"
	"time"
)

// The focused page owns this streaming request. Cancelling it releases the
// Carbon registration. There is no system-wide key remapping or input stream.
func botsCloseShortcut(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Origin") != "http://"+r.Host || r.Header.Get("Sec-Fetch-Site") != "same-origin" ||
		r.Header.Get("X-Workstation-Bots") != "1" || r.URL.RawQuery != "" {
		http.Error(w, "仅支持本机工作站页面", http.StatusForbidden)
		return
	}
	if runtime.GOOS != "darwin" {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	cmd := exec.CommandContext(r.Context(), "work/bots-close-tab")
	// Keep stdin open as a liveness pipe. A server crash closes it automatically.
	stdin, err := cmd.StdinPipe()
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	defer stdin.Close()
	out, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	defer cmd.Wait()
	defer cmd.Process.Kill()
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	controller := http.NewResponseController(w)
	// A tab may stay in focus beyond the server's normal write timeout.
	_ = controller.SetWriteDeadline(time.Time{})
	scanner := bufio.NewScanner(out)
	for scanner.Scan() {
		if _, err := fmt.Fprintln(w, scanner.Text()); err != nil || controller.Flush() != nil {
			return
		}
	}
}
