package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestChannelWorkspacePersistsAndSetsCLIDirectory(t *testing.T) {
	a, root := agentApp(t)
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "project notes.md")
	if err := os.WriteFile(file, []byte("fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	a.agents.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		path, _ := ctx.Value(channelWorkspaceKey{}).(string)
		if path == "" || !strings.Contains(prompt, path) {
			t.Error("workspace was not passed to the runtime and prompt")
		}
		ag.RuntimeCommand = "/bin/sh -c pwd"
		out, err := a.agents.runReal(ctx, ag, prompt)
		return out + "\nSTATUS: done", err
	}
	agentCall(t, a, "POST", "/api/agents/channels", map[string]any{"name": "bad-path", "workspacePath": "project notes.md"}, 400)
	created := agentCall(t, a, "POST", "/api/agents/channels", map[string]any{"name": "project", "workspacePath": file, "members": []string{"hermes"}}, 201)
	channel := created.Workspace.Channels[len(created.Workspace.Channels)-1]
	path := "/api/agents/channels/" + channel.ID
	agentCall(t, a, "PUT", path, map[string]any{"workspacePath": filepath.Join(dir, "missing"), "topic": "invalid update"}, 400)
	for _, workspace := range []string{file, dir} {
		agentCall(t, a, "PUT", path, map[string]any{"workspacePath": workspace}, 200)
		posted := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": channel.ID, "content": "@hermes pwd", "asTask": true}, 201)
		a.agents.Wait()
		ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
		if got := findTask(ws, posted.Task.ID); got.Result != dir || got.Status != "done" {
			t.Fatalf("CLI did not run in %q: %+v", dir, got)
		}
		loaded, err := openAgentHub(root)
		if err != nil {
			t.Fatal(err)
		}
		if got := loaded.ws.Channels[loaded.channelIdx(channel.ID)]; got.WorkspacePath != workspace || got.Topic != "" {
			t.Fatalf("wrong persisted channel: %+v", got)
		}
	}
	cleared := agentCall(t, a, "PUT", path, map[string]any{"workspacePath": ""}, 200)
	for _, ch := range cleared.Workspace.Channels {
		if ch.ID == channel.ID && ch.WorkspacePath != "" {
			t.Fatal("workspace was not cleared")
		}
	}
}
