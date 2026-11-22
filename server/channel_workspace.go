package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
)

type channelWorkspace struct {
	path string
	dir  string
}

type channelWorkspaceKey struct{}

func resolveChannelWorkspace(path string) (channelWorkspace, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return channelWorkspace{}, nil
	}
	if path == "~" || strings.HasPrefix(path, "~/") {
		home, err := os.UserHomeDir()
		if err != nil {
			return channelWorkspace{}, errors.New("无法确定本机主目录")
		}
		path = filepath.Join(home, strings.TrimPrefix(path[1:], "/"))
	}
	if !filepath.IsAbs(path) {
		return channelWorkspace{}, errors.New("请填写本机文件或文件夹的绝对路径")
	}
	path, err := filepath.EvalSymlinks(filepath.Clean(path))
	if err != nil {
		return channelWorkspace{}, errors.New("无法访问本机工作区路径，请确认文件或文件夹仍然存在")
	}
	info, err := os.Stat(path)
	if err != nil || (!info.IsDir() && !info.Mode().IsRegular()) {
		return channelWorkspace{}, errors.New("本机工作区必须是可访问的普通文件或文件夹")
	}
	dir := path
	if !info.IsDir() {
		dir = filepath.Dir(path)
	}
	return channelWorkspace{path: path, dir: dir}, nil
}
