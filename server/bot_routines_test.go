package main

import (
	"context"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestBotRoutinesNeedInputAndReview(t *testing.T) {
	a, _ := botFixture(t)
	h := a.bots
	fetch := func() *BotProfile { return h.ws.Bots.Profiles["scout"] }
	memory := func() string { return h.ws.Agents[h.agentIdx("scout")].MemoryMD }
	current := memory()
	r := BotRule{Kind: "schedule", Routine: "memory", Name: "整理记忆", Schedule: "0 3 * * *", Enabled: true}
	save := botRuleChange{Action: "save", Bot: "scout", Rule: r}
	rule := botCall(t, a, "POST", "/rules", save, 200).Rule
	botCall(t, a, "POST", "/rules", save, 409)
	if rule == nil || !rule.Enabled || rule.Routine != "memory" {
		t.Fatal(rule)
	}
	// A scheduled check with no new input should advance without consuming a model call.
	due, _ := time.Parse(time.RFC3339, rule.NextAt)
	h.fireReminders(due)
	h.Wait()
	if len(fetch().Runs) != 0 || fetch().Rules[0].NextAt == rule.NextAt {
		t.Fatal("empty check ran or did not advance")
	}
	h.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		if ctx.Value(restrictedRunKey{}) != true || ctx.Value(channelWorkspaceKey{}) != "" || ag.Persona != "" || ag.MemoryMD != "" ||
			!strings.Contains(prompt, "喜欢按周") || !strings.Contains(prompt, "项目代号") || strings.Contains(prompt, "其他任务") || strings.Contains(prompt, "token-for-test") || strings.Contains(prompt, "私有角色") {
			t.Errorf("bad routine context: %q", prompt)
		}
		return `{"memory":"偏好周计划"}`, nil
	}
	// Group, tool and external input do not become personal preferences.
	h.mu.Lock()
	for _, m := range []AgentMessage{
		{Author: "user", Channel: "dm:scout", Content: "喜欢按周\ntoken=token-for-test"},
		{Author: "scout", Channel: "dm:scout", Content: "私有角色"},
		{Author: "user", Channel: "dm:scout", Content: "其他任务", BotExternal: true},
		{Author: "user", Channel: "dm:scout", Content: "其他任务", Recalled: now()},
		{Author: "user", Channel: "unknown", Content: "其他任务"},
	} {
		h.addMessageLocked(m)
	}
	h.mu.Unlock()
	due, _ = time.Parse(time.RFC3339, fetch().Rules[0].NextAt)
	h.fireReminders(due)
	h.Wait()
	draft := fetch().MemoryDraft
	if draft == nil || draft.Content != "偏好周计划" || memory() != current || fetch().Runs[0].Status != "completed" {
		t.Fatal(fetch())
	}
	run := botRuleChange{Bot: "scout", ID: rule.ID, Action: "run"}
	botCall(t, a, "POST", "/rules", run, 409)
	edit := botChange{Action: "memory", Bot: "scout", ID: "stale", Value: "校对后的记忆", Previous: &current}
	botCall(t, a, "POST", "/actions", edit, 409)
	edit.ID = draft.ID
	botCall(t, a, "POST", "/actions", edit, 200)
	if memory() != edit.Value || !fetch().CanUndo || fetch().MemoryDraft != nil {
		t.Fatal("draft not adopted")
	}
	botCall(t, a, "POST", "/actions", edit, 409)
	botCall(t, a, "POST", "/actions", botChange{Action: "undo_memory", Bot: "scout"}, 200)
	if memory() != current {
		t.Fatal(memory())
	}
	botCall(t, a, "POST", "/rules", run, 200)
	h.Wait()
	edit.ID = fetch().MemoryDraft.ID
	botCall(t, a, "POST", "/actions", botChange{Action: "memory", Bot: "scout", Value: "手动修改"}, 200)
	botCall(t, a, "POST", "/actions", edit, 409)
	if fetch().MemoryDraft != nil || memory() != "手动修改" {
		t.Fatal("stale draft retained")
	}
}

func TestBotSuggestionCreatesOneRunningTask(t *testing.T) {
	a, _ := botFixture(t)
	h := a.bots
	var calls atomic.Int32
	h.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		if ctx.Value(restrictedRunKey{}) == true {
			return `{"suggestions":[{"title":"整理变更","description":"检查本周变动"},{"title":"整理变更"},{"title":"下一步"}]}`, nil
		}
		if !strings.Contains(prompt, "整理变更") || !strings.Contains(prompt, "检查本周变动") {
			t.Error("missing task context")
		}
		calls.Add(1)
		return "已检查\nSTATUS: done", nil
	}
	profile := func() *BotProfile { return h.ws.Bots.Profiles["scout"] }
	rule := botCall(t, a, "POST", "/rules", botRuleChange{Action: "save", Bot: "scout", Rule: BotRule{Kind: "schedule", Name: "建议", Routine: "look", Schedule: "0 9 * * *"}}, 200).Rule
	botCall(t, a, "POST", "/rules", botRuleChange{Action: "run", Bot: "scout", ID: rule.ID}, 200)
	h.Wait()
	if len(profile().Suggestions) != 2 || len(h.ws.Tasks) != 0 {
		t.Fatal(profile().Suggestions)
	}
	s := profile().Suggestions[0]
	body := map[string]any{"suggestionId": s.ID, "requestId": s.ID, "channel": "dm:scout", "timeline": true, "title": s.Title, "description": s.Description, "status": "in_progress", "assignee": "scout"}
	for _, status := range []int{201, 200} {
		botCall(t, a, "POST", "/tasks", body, status)
		h.Wait()
	}
	if calls.Load() != 1 || len(h.ws.Tasks) != 1 || h.ws.Tasks[0].Status != "done" || len(profile().Suggestions) != 1 {
		t.Fatal(calls.Load(), h.ws.Tasks, profile().Suggestions)
	}
	second := profile().Suggestions[0]
	botCall(t, a, "POST", "/actions", botChange{Action: "dismiss_suggestion", Bot: "scout", ID: second.ID}, 200)
	body["requestId"], body["suggestionId"] = second.ID, second.ID
	botCall(t, a, "POST", "/tasks", body, 409)
	if len(h.ws.Tasks) != 1 || len(profile().Suggestions) != 0 {
		t.Fatal("dismissed suggestion was applied")
	}
}

func TestBotRoutineSkipsStaleAnswersAndCanBeStopped(t *testing.T) {
	a, _ := botFixture(t)
	h := a.bots
	r := botCall(t, a, "POST", "/rules", botRuleChange{Action: "save", Bot: "scout", Rule: BotRule{Kind: "schedule", Name: "记忆", Routine: "memory", Schedule: "0 9 * * *", Enabled: true}}, 200).Rule
	botCall(t, a, "PUT", "/members/scout", map[string]any{"runtime": "claude"}, 409)
	run := botRuleChange{Action: "run", Bot: "scout", ID: r.ID}
	for _, stop := range []bool{false, true} {
		start, release := make(chan struct{}), make(chan struct{})
		h.Runner = func(ctx context.Context, _ Agent, _ string) (string, error) {
			close(start)
			select {
			case <-ctx.Done():
			case <-release:
			case <-time.After(4 * time.Second):
				t.Error("routine did not finish")
			}
			return `{"memory":"不应覆盖"}`, nil
		}
		botCall(t, a, "POST", "/rules", run, 200)
		select {
		case <-start:
		case <-time.After(2 * time.Second):
			t.Fatal("not dispatched")
		}
		want := "failed"
		if stop {
			want = "stopped"
			botCall(t, a, "POST", "/rules", botRuleChange{Action: "enable", Bot: "scout", ID: r.ID, Enabled: false}, 200)
		} else {
			botCall(t, a, "POST", "/actions", botChange{Action: "memory", Bot: "scout", Value: "本地手工更新"}, 200)
			close(release)
		}
		h.Wait()
		b := h.ws.Bots.Profiles["scout"]
		if b.MemoryDraft != nil || b.Runs[len(b.Runs)-1].Status != want || h.ws.Agents[h.agentIdx("scout")].MemoryMD != "本地手工更新" {
			t.Fatal(b.Runs)
		}
	}
}
