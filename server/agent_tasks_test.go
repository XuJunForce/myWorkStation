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

func TestManualBoardMovesAreAtomicAndDoNotRestartTheWorker(t *testing.T) {
	a, root := agentApp(t)
	task := agentCall(t, a, "POST", "/api/agents/tasks", map[string]any{
		"channel": "general", "title": "看板状态切换", "assignee": "codex", "timeline": true,
	}, 201).Task
	path := "/api/agents/tasks/" + task.ID
	previous := "todo"
	for _, dest := range []string{"in_progress", "done", "paused", "todo", "paused", "in_progress", "paused", "closed", "done", "todo"} {
		ws := agentCall(t, a, "POST", path, map[string]string{"action": "status", "fromStatus": previous, "status": dest}, 200).Workspace
		got := findTask(ws, task.ID)
		if got.Status != dest || (got.PausedBy != "") != (dest == "paused") || len(ws.PendingJobs) != 0 {
			t.Fatalf("manual move %s -> %s left status %s, pause owner %q, pending %d", previous, dest, got.Status, got.PausedBy, len(ws.PendingJobs))
		}
		last := ws.Traces[len(ws.Traces)-1]
		if last.Input != previous || last.Output != dest {
			t.Fatalf("missing status history for %s -> %s: %+v", previous, dest, last)
		}
		previous = dest
	}
	agentCall(t, a, "POST", path, map[string]string{"action": "status", "fromStatus": "closed", "status": "done"}, 409)
	after := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if findTask(after, task.ID).Status != "todo" || len(after.PendingJobs) != 0 {
		t.Fatal("stale board edit took effect")
	}
	for _, tr := range after.Traces {
		if tr.TaskID == task.ID && (tr.Action == "run" || tr.Action == "claim") {
			t.Fatalf("unexpected model work on board edit: %s", tr.Action)
		}
	}
	h, err := openAgentHub(root)
	if err != nil || findTask(h.ws, task.ID).Status != previous || len(h.ws.PendingJobs) != 0 {
		t.Fatalf("board change did not persist: %v", err)
	}
}

func TestBoardMoveCannotDecideAnApproval(t *testing.T) {
	a, _ := agentApp(t)
	task := agentCall(t, a, "POST", "/api/agents/tasks", map[string]any{
		"channel": "general", "title": "人工确认", "requireApproval": true,
	}, 201).Task
	path := "/api/agents/tasks/" + task.ID
	agentCall(t, a, "POST", path, map[string]string{"action": "status", "status": "in_review"}, 200)
	for _, target := range []string{"paused", "done", "todo", "in_progress"} {
		agentCall(t, a, "POST", path, map[string]string{"action": "status", "fromStatus": "in_review", "status": target}, 409)
	}
	got := findTask(agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace, task.ID)
	if got.Status != "in_review" || got.Approval == nil || got.Approval.State != "pending" {
		t.Fatal("status picker decided a review")
	}
	agentCall(t, a, "POST", path, map[string]string{"action": "approve"}, 200)
}
