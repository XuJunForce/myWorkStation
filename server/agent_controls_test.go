package main

import (
	"context"
	"strings"
	"sync/atomic"
	"testing"
)

func TestDirectedOpinionCannotStartCollaboration(t *testing.T) {
	a, _ := agentApp(t)
	agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": "ReviewBot", "handle": "reviewbot", "runtime": "deepseek"}, 201)
	var calls atomic.Int32
	a.agents.Runner = func(_ context.Context, ag Agent, prompt string) (string, error) {
		calls.Add(1)
		if ag.Handle != "reviewbot" || !strings.Contains(prompt, "不执行操作或创建任务") || strings.Contains(prompt, "\n协作协议（") {
			t.Errorf("wrong recipient or intent: %s", ag.Handle)
		}
		return "我建议先检查保存错误。\nCLAIM: true\nSUBTASK: @codex 执行检查\nHANDOFF: @codex 接手\nMEMORY: should not be saved\nREMINDER: 每日 08:00 | 检查", nil
	}
	agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@reviewboot 你觉得呢？"}, 400)
	posted := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@reviewbot 你觉得呢？"}, 201)
	a.agents.Wait()
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if calls.Load() != 1 || len(ws.Tasks) != 0 || len(ws.Reminders) != 2 {
		t.Fatalf("opinion triggered side effects: calls=%d tasks=%d reminders=%d", calls.Load(), len(ws.Tasks), len(ws.Reminders))
	}
	for _, m := range ws.Messages {
		if m.Thread == posted.Message.ID && m.Content == "我建议先检查保存错误。" {
			return
		}
	}
	t.Fatal("ReviewBot's opinion was not posted")
}

func TestPauseTaskStopsBranchAndResumeUsesCorrections(t *testing.T) {
	a, root := agentApp(t)
	childStarted := make(chan struct{})
	var childRuns atomic.Int32
	a.agents.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		if ag.ID == "codex" {
			if childRuns.Add(1) == 1 {
				close(childStarted)
				<-ctx.Done()
				return "obsolete child output\nSTATUS: done", nil
			}
			if !strings.Contains(prompt, "只验证浏览器页面") {
				t.Error("child did not see the parent's correction")
			}
			return "验证通过\nSTATUS: done", nil
		}
		if strings.Contains(prompt, "子任务已结束") {
			return "已经汇总\nSTATUS: done", nil
		}
		return "页面已开发\nSUBTASK: @codex 验证页面\nSTATUS: done", nil
	}
	posted := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes 完成页面开发", "asTask": true}, 201)
	awaitAgentSignal(t, childStarted)
	taskURL := "/api/agents/tasks/" + posted.Task.ID
	paused := agentCall(t, a, "POST", taskURL, map[string]any{"action": "pause"}, 200)
	a.agents.Wait()
	for _, task := range paused.Workspace.Tasks {
		if task.Status != "paused" || task.PausedBy != posted.Task.ID {
			t.Fatalf("branch did not pause: %+v", task)
		}
	}
	reloaded, err := openAgentHub(root)
	if err != nil || findTask(reloaded.ws, posted.Task.ID).Status != "paused" || len(reloaded.ws.PendingJobs) != 0 {
		t.Fatalf("pause did not persist: %v", err)
	}
	agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "thread": posted.Message.ID, "content": "更正：只验证浏览器页面"}, 201)
	a.agents.Wait()
	if childRuns.Load() != 1 {
		t.Fatal("posting a correction resumed paused work")
	}
	agentCall(t, a, "POST", taskURL, map[string]any{"action": "resume"}, 200)
	a.agents.Wait()
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if task := findTask(ws, posted.Task.ID); task.Status != "done" || task.Result != "已经汇总" || childRuns.Load() != 2 {
		t.Fatalf("resumed work did not complete: %+v", task)
	}
	for _, m := range ws.Messages {
		if m.Content == "obsolete child output" {
			t.Fatal("canceled child committed stale output")
		}
	}
}

func TestStopReplyAndRecallQueuedTask(t *testing.T) {
	a, _ := agentApp(t)
	started, canceled, release := make(chan struct{}), make(chan struct{}), make(chan struct{})
	defer close(release)
	var calls atomic.Int32
	a.agents.Runner = func(ctx context.Context, _ Agent, _ string) (string, error) {
		if calls.Add(1) == 1 {
			close(started)
			<-ctx.Done()
			close(canceled)
			<-release
		}
		return "obsolete reply\nCLAIM: true", nil
	}
	posted := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes 第一条消息"}, 201)
	awaitAgentSignal(t, started)
	queued := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes 发错的工作请求", "asTask": true}, 201)
	var runningID string
	for _, job := range queued.Workspace.PendingJobs {
		if job.Thread == posted.Message.ID {
			runningID = job.ID
		}
	}
	if runningID == "" {
		t.Fatal("running job missing")
	}
	agentCall(t, a, "POST", "/api/agents/messages/"+queued.Message.ID, map[string]any{"action": "recall"}, 200)
	agentCall(t, a, "POST", "/api/agents/runs/"+runningID+"/stop", nil, 200)
	awaitAgentSignal(t, canceled)
	release <- struct{}{}
	a.agents.Wait()
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if task := findTask(ws, queued.Task.ID); task.Status != "closed" || task.Description != "" || calls.Load() != 1 {
		t.Fatalf("recalled queue entry executed or retained its source: %+v", task)
	}
	for _, m := range ws.Messages {
		if m.Content == "obsolete reply" || (m.ID == queued.Message.ID && (m.Recalled == "" || m.Content != "")) {
			t.Fatalf("stopped output or recalled text was retained: %+v", m)
		}
	}
	for _, e := range ws.AgentEvents {
		if e.MessageID == queued.Message.ID {
			t.Fatal("recalled text remained in an event inbox")
		}
	}
}
