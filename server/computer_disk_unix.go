//go:build darwin || linux

package main

import (
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
)

func computerDiskUsedPercent(path string) *float64 {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(path, &stat); err != nil || stat.Blocks == 0 {
		return nil
	}
	used := 100 * float64(stat.Blocks-stat.Bfree) / float64(stat.Blocks)
	return &used
}

var reVMStatLine = regexp.MustCompile(`(?m)^([^:]+):\s+(\d+)\.`)
var rePageSize = regexp.MustCompile(`page size of (\d+) bytes`)

func computerMemoryUsedPercent() *float64 {
	if runtime.GOOS == "linux" {
		b, err := os.ReadFile("/proc/meminfo")
		if err != nil {
			return nil
		}
		var total, avail float64
		for _, line := range strings.Split(string(b), "\n") {
			fields := strings.Fields(line)
			if len(fields) < 2 {
				continue
			}
			val, err := strconv.ParseFloat(fields[1], 64)
			if err != nil {
				continue
			}
			if fields[0] == "MemTotal:" {
				total = val
			} else if fields[0] == "MemAvailable:" {
				avail = val
			}
		}
		if total > 0 && avail >= 0 && avail <= total {
			used := 100 * (total - avail) / total
			return &used
		}
		return nil
	}
	totalOut, err := exec.Command("sysctl", "-n", "hw.memsize").Output()
	if err != nil {
		return nil
	}
	totalBytes, err := strconv.ParseFloat(strings.TrimSpace(string(totalOut)), 64)
	if err != nil || totalBytes <= 0 {
		return nil
	}
	vmOut, err := exec.Command("vm_stat").Output()
	if err != nil {
		return nil
	}
	vmText := string(vmOut)
	pageSize := float64(os.Getpagesize())
	if m := rePageSize.FindStringSubmatch(vmText); len(m) == 2 {
		if ps, err := strconv.ParseFloat(m[1], 64); err == nil && ps > 0 {
			pageSize = ps
		}
	}
	var active, wired, compressor float64
	for _, m := range reVMStatLine.FindAllStringSubmatch(vmText, -1) {
		val, err := strconv.ParseFloat(m[2], 64)
		if err != nil {
			continue
		}
		switch strings.TrimSpace(m[1]) {
		case "Pages active":
			active = val
		case "Pages wired down":
			wired = val
		case "Pages occupied by compressor":
			compressor = val
		}
	}
	usedBytes := (active + wired + compressor) * pageSize
	if usedBytes <= 0 {
		return nil
	}
	used := 100 * usedBytes / totalBytes
	if used > 100 {
		used = 100
	}
	return &used
}

