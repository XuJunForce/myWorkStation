package main

import (
	"context"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func awaitAgentSignal(t *testing.T, signal <-chan struct{}) {
	t.Helper()
	select {
	case <-signal:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for agent")
	}
}

func TestAgentRevokesStaleResults(t *testing.T) {
	for _, action := range []string{"assign", "assign_back", "unclaim", "close", "close_reopen", "status", "error_after_close"} {
		t.Run(action, func(t *testing.T) {
			a, _ := agentApp(t)
			started, release := make(chan struct{}), make(chan struct{})
			a.agents.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
				close(started)
				<-release // Deliberately ignores cancellation, like an uncooperative runtime.
				if action == "error_after_close" {
					return "", errors.New("late failure")
				}
				return "stale output\nMEMORY: stale memory\nSUBTASK: @codex stale child\nREMINDER: stale reminder\nHANDOFF: @codex stale handoff", nil
			}
			s := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes original work", "asTask": true}, 201)
			tid := s.Task.ID
			awaitAgentSignal(t, started)
			path := "/api/agents/tasks/" + tid
			switch action {
			case "assign", "assign_back":
				agentCall(t, a, "POST", path, map[string]any{"action": "assign", "agent": "user", "noRun": true}, 200)
				if action == "assign_back" {
					agentCall(t, a, "POST", path, map[string]any{"action": "assign", "agent": "hermes", "noRun": true}, 200)
				}
			case "close_reopen":
				agentCall(t, a, "POST", path, map[string]any{"action": "close"}, 200)
				agentCall(t, a, "POST", path, map[string]any{"action": "reopen"}, 200)
			case "status":
				agentCall(t, a, "POST", path, map[string]any{"action": "status", "status": "in_review"}, 200)
			default:
				act := action
				if action == "error_after_close" {
					act = "close"
				}
				agentCall(t, a, "POST", path, map[string]any{"action": act}, 200)
			}
			before := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
			close(release)
			a.agents.Wait()
			after := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
			bt, at := findTask(before, tid), findTask(after, tid)
			if bt.Status != at.Status || bt.Assignee != at.Assignee || bt.Revision != at.Revision {
				t.Fatalf("stale run modified task: before=%+v after=%+v", bt, at)
			}
			if len(before.Messages) != len(after.Messages) || len(before.Tasks) != len(after.Tasks) || len(before.Reminders) != len(after.Reminders) {
				t.Fatal("stale output emitted side effects")
			}
			for _, ag := range after.Agents {
				for _, m := range ag.Memory {
					if strings.Contains(m.Content, "stale memory") {
						t.Fatal("stale memory committed")
					}
				}
			}
			if !hasTrace(after, tid, "stale_result") {
				t.Fatal("missing stale result trace")
			}
		})
	}
}

func TestAgentQueuedWorkCannotReclaimTask(t *testing.T) {
	a, _ := agentApp(t)
	started, release := make(chan struct{}), make(chan struct{})
	var runs atomic.Int32
	a.agents.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		if runs.Add(1) == 1 {
			close(started)
			<-release
		}
		return "finished", nil
	}
	agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes occupy worker"}, 201)
	awaitAgentSignal(t, started)
	s := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes queued task", "asTask": true}, 201)
	agentCall(t, a, "POST", "/api/agents/tasks/"+s.Task.ID, map[string]any{"action": "assign", "agent": "user", "noRun": true}, 200)
	close(release)
	a.agents.Wait()
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if runs.Load() != 1 || findTask(ws, s.Task.ID).Assignee != "user" || !hasTrace(ws, s.Task.ID, "stale_job") {
		t.Fatal("queued work reclaimed reassigned task")
	}
}

func TestAgentClaimIsIdempotentAndCannotReopen(t *testing.T) {
	a, _ := agentApp(t)
	defer a.agents.Wait()
	s := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "pending"}, 201)
	s = agentCall(t, a, "POST", "/api/agents/messages/"+s.Message.ID, map[string]any{"action": "convert_to_task"}, 201)
	path := "/api/agents/tasks/" + s.Task.ID
	agentCall(t, a, "POST", path, map[string]any{"action": "claim", "agent": "hermes", "noRun": true}, 200)
	before := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	agentCall(t, a, "POST", path, map[string]any{"action": "claim", "agent": "hermes", "noRun": true}, 200)
	after := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if len(before.Messages) != len(after.Messages) {
		t.Fatal("duplicate claim emitted side effects")
	}
	agentCall(t, a, "POST", path, map[string]any{"action": "close"}, 200)
	agentCall(t, a, "POST", path, map[string]any{"action": "claim", "agent": "hermes"}, 409)
}

func TestAgentDelegationWaitsAndCollectsResults(t *testing.T) {
	a, _ := agentApp(t)
	childStarted, release := make(chan struct{}), make(chan struct{})
	var parentRuns atomic.Int32
	a.agents.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		if ag.ID == "hermes" {
			if parentRuns.Add(1) == 1 {
				return "先请队友验证\nSUBTASK: @codex 验证接口\nASK: @doubao 检查文案\nSTATUS: done", nil
			}
			if !strings.Contains(prompt, "接口通过") || !strings.Contains(prompt, "文案通过") {
				return "缺失子任务结果\nSTATUS: blocked", nil
			}
			return "整合完成\nSTATUS: done", nil
		}
		if ag.ID == "codex" {
			close(childStarted)
			<-release
			return "接口通过\nSTATUS: done", nil
		}
		return "文案通过\nSTATUS: done", nil
	}
	s := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes 整合发布", "asTask": true}, 201)
	awaitAgentSignal(t, childStarted)
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if findTask(ws, s.Task.ID).Status != "waiting" {
		t.Fatal("parent did not wait")
	}
	agentCall(t, a, "POST", "/api/agents/tasks/"+s.Task.ID, map[string]any{"action": "status", "status": "done"}, 409)
	close(release)
	a.agents.Wait()
	ws = agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	p := findTask(ws, s.Task.ID)
	if p.Status != "done" || p.Assignee != "hermes" || parentRuns.Load() != 2 {
		t.Fatalf("parent did not collect: %+v", p)
	}
	children := 0
	for _, task := range ws.Tasks {
		if task.ParentTaskID == p.ID {
			children++
			if task.Status != "done" || task.Result == "" {
				t.Fatalf("bad child: %+v", task)
			}
		}
	}
	if children != 2 {
		t.Fatalf("wanted 2 children, got %d", children)
	}
}

func TestAgentRoutingDefaultsAndUnavailableMembers(t *testing.T) {
	a, root := agentApp(t)
	agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": "财务", "handle": "finance", "runtime": "codex", "specialty": "报销与发票"}, 201)
	agentCall(t, a, "PUT", "/api/agents/routing", map[string]any{"defaultAgent": "hermes", "rules": []map[string]any{{"agent": "finance", "keywords": []string{"报销", "发票"}}}}, 200)
	s := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "处理本月报销", "asTask": true}, 201)
	if s.Task.Assignee != "finance" || s.Task.RequestedAgent != "" {
		t.Fatalf("wrong routing: %+v", s.Task)
	}
	a.agents.Wait()
	// Ordinary unmentioned messages now receive a response too.
	s = agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "讨论下个目标"}, 201)
	mid := s.Message.ID
	a.agents.Wait()
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	found := false
	for _, m := range ws.Messages {
		if m.Thread == mid && m.Author == "hermes" {
			found = true
		}
	}
	if !found {
		t.Fatal("default agent did not receive ordinary message")
	}
	// Deleting built-in routing targets cannot panic or silently lose work.
	agentCall(t, a, "DELETE", "/api/agents/members/codex?mode=delete", nil, 200)
	s = agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "运行测试脚本", "asTask": true}, 201)
	if s.Task.Assignee == "codex" || s.Task.Assignee == "" {
		t.Fatal("missing routing fallback")
	}
	a.agents.Wait()
	h, err := openAgentHub(root)
	if err != nil || h.ws.Routing.DefaultAgent != "hermes" || len(h.ws.Routing.Rules) != 1 {
		t.Fatal("routing did not persist")
	}
	// Private channel does not expose work to a specialist outside its members.
	s = agentCall(t, a, "POST", "/api/agents/channels", map[string]any{"name": "restricted", "visibility": "private", "members": []string{"hermes"}}, 201)
	cid := ""
	for _, ch := range s.Workspace.Channels {
		if ch.Name == "restricted" {
			cid = ch.ID
		}
	}
	agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": cid, "content": "@finance 查看报销"}, 409)
	agentCall(t, a, "PUT", "/api/agents/routing", map[string]any{"channelDefaults": map[string]string{cid: "finance"}}, 400)
	defer a.agents.Wait()
}

func TestAgentRoutesVerificationToDescribedSpecialist(t *testing.T) {
	a, _ := agentApp(t)
	agentCall(t, a, "POST", "/api/agents/members", map[string]any{
		"name": "验收", "handle": "qa", "runtime": "codex", "specialty": "负责浏览器回归测试与发布验收",
	}, 201)
	created := agentCall(t, a, "POST", "/api/agents/channels", map[string]any{
		"name": "release", "members": []string{"hermes", "codex", "qa"},
	}, 201)
	channel := created.Workspace.Channels[len(created.Workspace.Channels)-1].ID
	a.agents.Runner = func(_ context.Context, ag Agent, prompt string) (string, error) {
		switch {
		case ag.ID == "qa":
			if strings.Contains(prompt, "对搜索页面执行浏览器回归测试") && !strings.Contains(prompt, "父任务阶段结果：已完成搜索页面") {
				t.Error("verification did not receive the implementation result")
			}
			return "浏览器回归通过\nSTATUS: done", nil
		case ag.ID != "hermes":
			t.Errorf("verification incorrectly routed to %s", ag.ID)
			return "STATUS: blocked", nil
		case strings.Contains(prompt, "子任务已结束"):
			if !strings.Contains(prompt, "浏览器回归通过") {
				t.Error("parent did not receive verification result")
			}
			return "交付完成\nSTATUS: done", nil
		default:
			return "已完成搜索页面\nSUBTASK: 对搜索页面执行浏览器回归测试\nSTATUS: done", nil
		}
	}
	direct := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": channel, "content": "检查浏览器回归测试清单", "asTask": true, "lockAssignee": true}, 201)
	if direct.Task.Assignee != "qa" || direct.Task.RequestedAgent != "" {
		t.Fatalf("description did not route the unassigned task: %+v", direct.Task)
	}
	a.agents.Wait()
	posted := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": channel, "content": "@hermes 实现搜索页面", "asTask": true}, 201)
	a.agents.Wait()
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if parent := findTask(ws, posted.Task.ID); parent.Assignee != "hermes" || parent.Status != "done" || parent.Result != "交付完成" {
		t.Fatalf("incorrect parent after verification: %+v", parent)
	}
	for _, child := range ws.Tasks {
		if child.ParentTaskID == posted.Task.ID && child.Assignee == "qa" && child.Status == "done" {
			return
		}
	}
	t.Fatal("description-based verification task was never completed")
}

func TestExplicitAgentCanHandOffUsingChannelHistory(t *testing.T) {
	a, _ := agentApp(t)
	prior := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{
		"channel": "general", "content": "@codex 归档同步模块的初始配置", "asTask": true,
	}, 201)
	a.agents.Wait()
	private := agentCall(t, a, "POST", "/api/agents/channels", map[string]any{
		"name": "private-archive", "visibility": "private", "members": []string{"codex"},
	}, 201)
	privateID := private.Workspace.Channels[len(private.Workspace.Channels)-1].ID
	agentCall(t, a, "POST", "/api/agents/messages", map[string]any{
		"channel": privateID, "content": "@codex 归档同步模块的保密记录", "asTask": true,
	}, 201)
	a.agents.Wait()
	a.agents.Runner = func(_ context.Context, ag Agent, prompt string) (string, error) {
		if strings.Contains(prompt, "保密记录") {
			t.Error("history escaped its channel")
		}
		if ag.ID == "hermes" {
			if !strings.Contains(prompt, "相关频道历史：完成任务 #1「归档同步模块的初始配置」") {
				t.Errorf("history for task %d was missing from the initial recipient's prompt", prior.Task.Number)
			}
			return "确认需要更新同步配置\nHANDOFF: @codex 之前处理过归档同步模块", nil
		}
		if ag.ID != "codex" || !strings.Contains(prompt, "原始请求：@hermes 更新归档同步模块") || !strings.Contains(prompt, "确认需要更新同步配置") {
			t.Error("wrong handoff recipient or missing context")
		}
		return "完成同步配置\nSTATUS: done", nil
	}
	posted := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{
		"channel": "general", "content": "@hermes 更新归档同步模块", "asTask": true,
	}, 201)
	if posted.Task.Assignee != "hermes" {
		t.Fatalf("explicit Agent did not receive the task first: %+v", posted.Task)
	}
	a.agents.Wait()
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if task := findTask(ws, posted.Task.ID); task.RequestedAgent != "hermes" || task.Assignee != "codex" || task.Status != "done" || !hasTrace(ws, task.ID, "handoff") {
		t.Fatalf("handoff did not complete: %+v", task)
	}
}

func TestAgentTakeoverRequiresOwnerAcceptance(t *testing.T) {
	a, _ := agentApp(t)
	a.agents.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		if strings.Contains(prompt, "请判断，若同意输出") {
			return "同意转交\nACCEPT_TAKEOVER: #1", nil
		}
		if ag.ID == "codex" {
			return "已接手完成\nSTATUS: done", nil
		}
		return "等待领域同事\nSTATUS: blocked", nil
	}
	s := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes 专项工作", "asTask": true}, 201)
	a.agents.Wait()
	agentCall(t, a, "POST", "/api/agents/tasks/"+s.Task.ID, map[string]any{"action": "request_takeover", "agent": "codex", "note": "属于我的领域"}, 200)
	a.agents.Wait()
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	p := findTask(ws, s.Task.ID)
	if p.Assignee != "codex" || p.RequestedAgent != "hermes" || p.Status != "done" || !hasTrace(ws, p.ID, "accept_takeover") {
		t.Fatalf("takeover failed: %+v", p)
	}
	// Explicit owner lock prevents both handoff and opportunistic takeover.
	s = agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes 由你负责", "asTask": true, "lockAssignee": true}, 201)
	a.agents.Wait()
	agentCall(t, a, "POST", "/api/agents/tasks/"+s.Task.ID, map[string]any{"action": "request_takeover", "agent": "codex"}, 409)
}

func TestAgentPlainReplyDoesNotCompleteTask(t *testing.T) {
	a, _ := agentApp(t)
	a.agents.Runner = func(context.Context, Agent, string) (string, error) { return "正在分析，需要复核", nil }
	s := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes 工作", "asTask": true}, 201)
	a.agents.Wait()
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if findTask(ws, s.Task.ID).Status != "in_review" {
		t.Fatal("plain reply completed task")
	}
}

func TestAgentChatRunAppearsInQueueUntilReply(t *testing.T) {
	a, _ := agentApp(t)
	started, release := make(chan struct{}), make(chan struct{})
	releaseRun := sync.OnceFunc(func() { close(release) })
	var runs atomic.Int32
	a.agents.Runner = func(context.Context, Agent, string) (string, error) {
		if runs.Add(1) == 1 {
			close(started)
			<-release
		}
		return "执行完毕", nil
	}
	defer func() {
		releaseRun()
		a.agents.Wait()
	}()
	first := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes 第一个问题"}, 201)
	awaitAgentSignal(t, started)
	second := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes 第二个问题"}, 201)
	active := agentCall(t, a, "GET", "/api/agents", nil, 200)
	jobs := active.Workspace.PendingJobs
	if !active.Busy || len(active.Workspace.Tasks) != 0 || len(jobs) != 2 {
		t.Fatalf("expected one running chat job and one queued chat job: %+v", jobs)
	}
	if running := jobs[0]; running.Thread != first.Message.ID || !running.Started || running.StartedAt == "" || running.QueuedAt == "" {
		t.Fatalf("missing running job timestamps: %+v", running)
	}
	if queued := jobs[1]; queued.Thread != second.Message.ID || queued.Started || queued.StartedAt != "" || queued.QueuedAt == "" {
		t.Fatalf("incorrect queued job state: %+v", queued)
	}
	releaseRun()
	a.agents.Wait()
	final := agentCall(t, a, "GET", "/api/agents", nil, 200)
	replies := 0
	for _, message := range final.Workspace.Messages {
		if message.Author == "hermes" && message.Content == "执行完毕" {
			replies++
		}
	}
	if final.Busy || len(final.Workspace.PendingJobs) != 0 || replies != 2 {
		t.Fatalf("completed jobs remained visible or never published a reply: %+v", final.Workspace.PendingJobs)
	}
}

func TestAgentRecoverQueuedButNotInterruptedJobs(t *testing.T) {
	a, root := agentApp(t)
	h := a.agents
	h.mu.Lock()
	h.ws.Tasks = append(h.ws.Tasks,
		AgentTask{ID: "queued", Number: 10, Channel: "general", Thread: "q", Title: "queued", Description: "queued work", Assignee: "hermes", Status: "todo", Revision: 3},
		AgentTask{ID: "interrupted", Number: 11, Channel: "general", Thread: "i", Title: "interrupted", Description: "side effect might exist", Assignee: "codex", Status: "in_progress", Revision: 2, RunID: "old-run"})
	h.ws.PendingJobs = []AgentQueuedJob{
		{ID: "jq", Agent: "hermes", TaskID: "queued", Channel: "general", Thread: "q", Revision: 3, Request: "queued work"},
		{ID: "ji", Agent: "codex", TaskID: "interrupted", Channel: "general", Thread: "i", Revision: 2, Started: true}}
	h.persistLocked()
	h.mu.Unlock()
	reopened, err := openAgentHub(root)
	if err != nil {
		t.Fatal(err)
	}
	var runs atomic.Int32
	reopened.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		runs.Add(1)
		if ag.ID != "hermes" {
			return "should not replay", errors.New("unexpected replay")
		}
		return "recovered\nSTATUS: done", nil
	}
	reopened.recoverJobs()
	reopened.Wait()
	reopened.mu.Lock()
	defer reopened.mu.Unlock()
	if runs.Load() != 1 || findTask(reopened.ws, "queued").Status != "done" || findTask(reopened.ws, "interrupted").Status != "blocked" || len(reopened.ws.PendingJobs) != 0 {
		t.Fatalf("bad recovery: %+v", reopened.ws.Tasks)
	}
}

func TestAgentRemindersFireOnceAndAdvanceRecurring(t *testing.T) {
	a, _ := agentApp(t)
	at := time.Date(2026, 11, 16, 0, 0, 0, 0, time.UTC)
	var runs atomic.Int32
	a.agents.Runner = func(context.Context, Agent, string) (string, error) { runs.Add(1); return "checked", nil }
	h := a.agents
	h.mu.Lock()
	one, err := h.newReminderLocked("hermes", "general", "", "2 小时后", "一次检查", at)
	if err != nil {
		t.Fatal(err)
	}
	daily, err := h.newReminderLocked("hermes", "general", "", "每日 09:00", "每日检查", at)
	if err != nil {
		t.Fatal(err)
	}
	h.ws.Reminders = []AgentReminder{one, daily}
	h.mu.Unlock()
	h.fireReminders(at.Add(time.Hour))
	h.Wait()
	h.fireReminders(at.Add(2 * time.Hour))
	h.Wait()
	h.fireReminders(at.Add(2 * time.Hour))
	h.Wait()
	h.mu.Lock()
	defer h.mu.Unlock()
	if runs.Load() != 2 || h.ws.Reminders[0].Status != "fired" || h.ws.Reminders[1].NextAt != "2026-11-17T09:00:00+08:00" {
		t.Fatalf("bad reminder state: %+v, runs=%d", h.ws.Reminders, runs.Load())
	}
	if _, _, err := nextAgentReminder("每日 25:00", at); err == nil {
		t.Fatal("invalid hour accepted")
	}
}

func TestAgentObservesMisdirectedTaskAndRequestsTakeover(t *testing.T) {
	a, _ := agentApp(t)
	ownerStarted, ownerRelease := make(chan struct{}), make(chan struct{})
	requestSeen := make(chan struct{})
	var ownerRuns atomic.Int32
	a.agents.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		if ag.ID == "hermes" {
			if ownerRuns.Add(1) == 1 {
				close(ownerStarted)
				<-ownerRelease
				return "待专业同事接手\nSTATUS: blocked", nil
			}
			return "同意\nACCEPT_TAKEOVER: #1\nSILENT: true", nil
		}
		if strings.Contains(prompt, "【职责观察】") {
			close(requestSeen)
			return "TAKEOVER: #1 这是我的测试领域\nSILENT: true", nil
		}
		return "测试完成\nSTATUS: done", nil
	}
	s := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes 验证测试脚本", "asTask": true}, 201)
	awaitAgentSignal(t, ownerStarted)
	awaitAgentSignal(t, requestSeen)
	// Synchronize on a subsequent hub operation, then release the owner. The
	// coordination turn is serialized behind it in that agent's worker.
	close(ownerRelease)
	a.agents.Wait()
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if findTask(ws, s.Task.ID).Assignee != "codex" || !hasTrace(ws, s.Task.ID, "request_takeover") {
		t.Fatalf("observer did not coordinate: %+v", findTask(ws, s.Task.ID))
	}
}

func TestAgentStopRevokesRunningAndQueuedTurns(t *testing.T) {
	a, _ := agentApp(t)
	started, release := make(chan struct{}), make(chan struct{})
	var runs atomic.Int32
	a.agents.Runner = func(context.Context, Agent, string) (string, error) {
		runs.Add(1)
		close(started)
		<-release
		return "obsolete\nMEMORY: obsolete", nil
	}
	agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes first"}, 201)
	awaitAgentSignal(t, started)
	agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes second"}, 201)
	agentCall(t, a, "POST", "/api/agents/members/hermes/lifecycle", map[string]any{"action": "stop"}, 200)
	agentCall(t, a, "POST", "/api/agents/members/hermes/lifecycle", map[string]any{"action": "start"}, 200)
	close(release)
	a.agents.Wait()
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if runs.Load() != 1 {
		t.Fatal("stopped queue ran after start")
	}
	for _, m := range ws.Messages {
		if m.Content == "obsolete" {
			t.Fatal("stopped turn committed")
		}
	}
}

func TestAgentNewUserRequirementsInvalidateOldSnapshot(t *testing.T) {
	a, _ := agentApp(t)
	started, release := make(chan struct{}), make(chan struct{})
	var turns atomic.Int32
	a.agents.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		if turns.Add(1) == 1 {
			close(started)
			<-release
			return "旧要求的结果\nSTATUS: done", nil
		}
		if !strings.Contains(prompt, "新增回滚要求") {
			t.Error("missing updated context")
		}
		return "包含回滚方案\nSTATUS: done", nil
	}
	s := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes 发布方案", "asTask": true}, 201)
	awaitAgentSignal(t, started)
	agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "thread": s.Message.ID, "content": "新增回滚要求"}, 201)
	close(release)
	a.agents.Wait()
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if findTask(ws, s.Task.ID).Result != "包含回滚方案" || turns.Load() != 2 {
		t.Fatal("new requirements were lost")
	}
	for _, m := range ws.Messages {
		if m.Content == "旧要求的结果" {
			t.Fatal("old snapshot committed")
		}
	}
}

func TestAgentChildApprovalResumesParent(t *testing.T) {
	a, _ := agentApp(t)
	var turns atomic.Int32
	a.agents.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		if ag.ID == "hermes" {
			if turns.Add(1) == 1 {
				return "委派\nSUBTASK: @codex 专项检查", nil
			}
			return "确认完成\nSTATUS: done", nil
		}
		return "检查结果\nAPPROVAL: 请复核检查结果\nSTATUS: done", nil
	}
	s := agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "@hermes 交付方案", "asTask": true}, 201)
	a.agents.Wait()
	ws := agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	child := ""
	for _, task := range ws.Tasks {
		if task.ParentTaskID == s.Task.ID {
			child = task.ID
			if task.Status != "in_review" {
				t.Fatal("child skipped approval")
			}
		}
	}
	if child == "" || findTask(ws, s.Task.ID).Status != "waiting" {
		t.Fatal("parent did not wait for child approval")
	}
	agentCall(t, a, "POST", "/api/agents/tasks/"+child, map[string]any{"action": "approve"}, 200)
	a.agents.Wait()
	ws = agentCall(t, a, "GET", "/api/agents", nil, 200).Workspace
	if findTask(ws, s.Task.ID).Status != "done" || turns.Load() != 2 {
		t.Fatal("approval did not resume parent")
	}
}
