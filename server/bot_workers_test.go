package main

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestBotWorkerIsolatedGitAndSandbox(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("Git unavailable")
	}
	a, root := botFixture(t)
	repo := t.TempDir()
	run := func(args ...string) string {
		out, err := workerGit(context.Background(), repo, "", args...)
		if err != nil {
			t.Fatalf("%v: %v", args, err)
		}
		return out
	}
	write := func(dir, name, content string, mode os.FileMode) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), mode); err != nil {
			t.Fatal(err)
		}
	}
	read := func(dir, name string) string {
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	run("init", "-q")
	write(repo, "hello.txt", "original\n", 0600)
	write(repo, ".gitignore", "cache\n", 0600)
	run("add", "--all")
	run("-c", "user.name=bot-test", "-c", "user.email=bot@invalid.local", "commit", "-m", "fixture")
	write(repo, "hello.txt", "owner uncommitted\n", 0600)
	write(repo, ".git/hooks/post-checkout", "#!/bin/sh\nexit 1\n", 0700)
	bin := t.TempDir()
	write(bin, "codex", `#!/bin/sh
cat >/dev/null
case " $* " in
  *" --sandbox workspace-write "*)
    printf 'modified\n' > hello.txt
    printf 'created\n' > created.txt
    echo "isolated" ;;
  *" --sandbox read-only "*) echo "readonly" ;;
  *) exit 1 ;;
esac
`, 0700)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	work := botCall(t, a, "POST", "/workers", map[string]string{"bot": "scout", "path": repo, "name": "修改代码"}, 201).Channel
	if work == nil || work.BotWorker == nil || work.WorkspacePath == repo || read(work.WorkspacePath, "hello.txt") != "original\n" {
		t.Fatal(work)
	}
	botCall(t, a, "POST", "/actions", botChange{Action: "bind_path", Bot: "scout", Channel: work.ID, Path: repo}, 409)
	botCall(t, a, "POST", "/rules", botRuleChange{Bot: "scout", Action: "save", Rule: BotRule{Name: "bad", Channel: work.ID, Prompt: "no", Kind: "schedule", Schedule: "0 8 * * *"}}, 409)
	botCall(t, a, "PUT", "/members/scout", map[string]string{"runtime": "claude"}, 409)
	loaded, err := openWorkspace(root, nil)
	if err != nil {
		t.Fatal(err)
	}
	h := loaded.bots
	h.Runner = h.runReal
	botCall(t, loaded, "POST", "/actions", botChange{Bot: "scout", Channel: "dm:scout", Action: "bind_path", Path: repo}, 200)
	for _, ch := range []string{"dm:scout", work.ID} {
		botCall(t, loaded, "POST", "/messages", postAgentMessage{Channel: ch, Content: "write", Timeline: true}, 201)
		h.Wait()
	}
	if read(repo, "hello.txt") != "owner uncommitted\n" || read(work.WorkspacePath, "hello.txt") != "modified\n" || !strings.Contains(h.ws.Messages[1].Content, "readonly") {
		t.Fatal(h.ws.Messages)
	}
	var result struct{ Diff, Status string }
	url := "/workers/" + work.ID
	if code, body := call(t, loaded, "GET", "/api/bots"+url, nil); code != 200 || json.Unmarshal(body, &result) != nil || !strings.Contains(result.Diff, "+created") || !strings.Contains(result.Diff, "+modified") || !strings.Contains(result.Status, "?? created.txt") {
		t.Fatalf("diff: %d %s", code, body)
	}
	if out, err := workerGit(context.Background(), work.WorkspacePath, "", "diff", "--cached"); err != nil || len(out) > 0 {
		t.Fatal("review changed real index")
	}
	botCall(t, loaded, "DELETE", url, nil, 409)
	write(work.WorkspacePath, "hello.txt", "original\n", 0600)
	if err = os.Remove(filepath.Join(work.WorkspacePath, "created.txt")); err != nil {
		t.Fatal(err)
	}
	write(work.WorkspacePath, "cache", "do not remove", 0600)
	botCall(t, loaded, "DELETE", url, nil, 409)
	if err = os.Remove(filepath.Join(work.WorkspacePath, "cache")); err != nil {
		t.Fatal(err)
	}
	botCall(t, loaded, "DELETE", url, nil, 200)
	if _, err = os.Stat(work.WorkspacePath); !os.IsNotExist(err) {
		t.Fatal("worker still exists")
	}
	botCall(t, loaded, "POST", "/actions", botChange{Bot: "scout", Channel: work.ID, Action: "open_chat"}, 409)
	if strings.Contains(run("worktree", "list", "--porcelain"), work.ID) || read(repo, "hello.txt") != "owner uncommitted\n" {
		t.Fatal("source repo changed")
	}
}
