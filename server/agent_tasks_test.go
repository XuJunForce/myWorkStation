package main

import "testing"

func TestCreateManualTaskWritesOneTaskAndThreadOnRetry(t *testing.T) {
	a, _ := agentApp(t)
	requestID := id()
	body := map[string]any{
		"requestId": requestID, "channel": "general", "title": "  检查任务面板  ",
		"description": "核对频道和状态", "status": "paused", "assignee": "user", "requireApproval": true,
	}
	created := agentCall(t, a, "POST", "/api/agents/tasks", body, 201)
	if created.Task == nil {
		t.Fatal("missing created task")
	}
	task := *created.Task
	if task.ID != requestID || task.Title != "检查任务面板" || task.Description != "核对频道和状态" ||
		task.Status != "paused" || task.PausedBy != task.ID || task.Assignee != "user" || !task.RequireApproval {
		t.Fatalf("unexpected task: %+v", task)
	}
	retried := agentCall(t, a, "POST", "/api/v1/agents/tasks", body, 200)
	if len(retried.Workspace.Tasks) != 1 || retried.Task == nil || retried.Task.Thread != task.Thread || len(retried.Workspace.PendingJobs) != 0 {
		t.Fatalf("retry changed the saved task or queued a run: %+v", retried.Task)
	}
	roots := 0
	for _, message := range retried.Workspace.Messages {
		if message.TaskID == task.ID {
			roots++
			if message.ID != task.Thread || message.Thread != "" || message.Content != "检查任务面板\n\n核对频道和状态" {
				t.Fatalf("unexpected task thread: %+v", message)
			}
		}
	}
	if roots != 1 {
		t.Fatalf("expected one task thread, got %d", roots)
	}
	deleted := agentCall(t, a, "POST", "/api/agents/tasks/"+task.ID, map[string]any{"action": "delete"}, 200)
	if len(deleted.Workspace.Tasks) != 0 {
		t.Fatalf("deleted task still exists: %+v", deleted.Workspace.Tasks)
	}
	for _, message := range deleted.Workspace.Messages {
		if message.ID == task.Thread {
			if message.TaskID != "" || message.Content != "检查任务面板\n\n核对频道和状态" {
				t.Fatalf("source message changed unexpectedly: %+v", message)
			}
			agentCall(t, a, "POST", "/api/agents/tasks", body, 409)
			return
		}
	}
	t.Fatal("deleting task removed the original message")
}
