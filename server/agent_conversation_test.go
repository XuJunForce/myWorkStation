package main

import (
	"context"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
)

func privateConversation(t *testing.T, a *App, members []string) string {
	t.Helper()
	body := map[string]any{"name": "team-check", "visibility": "private"}
	if members != nil {
		body["members"] = members
	}
	ws := agentCall(t, a, "POST", "/api/agents/channels", body, 201).Workspace
	return ws.Channels[len(ws.Channels)-1].ID
}

func postTimeline(t *testing.T, a *App, channel, thread, discussion, text string, task bool) agentSnap {
	t.Helper()
	result := agentCall(t, a, "POST", "/api/agents/messages", postAgentMessage{
		Channel: channel, Thread: thread, Discussion: discussion, Content: text, AsTask: task, Timeline: true,
	}, 201)
	a.agents.Wait()
	if result.Message == nil {
		t.Fatal("missing message")
	}
	return result
}

func TestConversationRoleRoutingMentionsAndTaskRelay(t *testing.T) {
	a, dir := agentApp(t)
	h := a.agents
	const review, dev, product = "test-agent-0", "test-agent-1", "test-agent-2"
	// Reviewer comes first and also mentions acceptance criteria. A routing
	// decision should depend on the rest of the request, not the roster order.
	for _, r := range []struct{ id, name, role string }{
		{review, "复核小镜", "协作演练的独立复核员。对照验收标准挑出遗漏，给出具体反例、预期结果和通过或退回的结论。"},
		{dev, "开发小舟", "协作演练的开发工程师。把已定的需求转为简短伪代码或实现步骤，列出关键边界和失败处理。"},
		{product, "产品小禾", "协作演练的产品负责人。把需求整理为用户故事与可检验的验收标准，明确边界和待确认项。"},
	} {
		ag := &h.ws.Agents[h.agentIdx(r.id)]
		ag.Name, ag.Handle, ag.Specialty, ag.Runtime = r.name, r.name, r.role, "codex"
	}
	ch := privateConversation(t, a, []string{review, dev, product})
	var mu sync.Mutex
	prompts := map[string][]string{}
	h.Runner = func(_ context.Context, ag Agent, prompt string) (string, error) {
		mu.Lock()
		defer mu.Unlock()
		prompts[ag.ID] = append(prompts[ag.ID], prompt)
		if !strings.Contains(prompt, ag.Specialty) {
			t.Error("personal instructions missing")
		}
		if strings.Contains(prompt, "其他私信的内容") {
			t.Error("DM leaked into channel")
		}
		if strings.Contains(prompt, "同一个收藏任务依次交接") {
			switch ag.ID {
			case product:
				return "不同用户可以各自收藏。\nHANDOFF: @开发小舟 给出实现", nil
			case dev:
				if !strings.Contains(prompt, "不同用户可以各自收藏") {
					t.Error("development lost product result")
				}
				return "UNIQUE(user_id,item_id)\nHANDOFF: @复核小镜 请用反例复核", nil
			case review:
				if !strings.Contains(prompt, "UNIQUE(user_id,item_id)") {
					t.Error("reviewer lost developer result")
				}
				return "复核反例通过，两个用户各有一条。\nSTATUS: done", nil
			}
		}
		if strings.Contains(prompt, "并发反例") && ag.ID != product && !strings.Contains(prompt, "刷新后仅一条记录") {
			t.Error("channel answer did not reach next turn")
		}
		if ag.ID == product {
			return "刷新后仅一条记录。\nCLAIM: true\nSUBTASK: @开发小舟 不应执行", nil
		}
		return ag.Name + "独立答复", nil
	}
	h.addMessageLocked(AgentMessage{Channel: "dm:codex", Author: "user", Content: "其他私信的内容"})
	m := postTimeline(t, a, ch, "", "", "虚构演练 A：用户连点两次「收藏」后列表出现重复项。请最适合澄清需求的一位先用一句话给出验收标准，其余人暂不发言。仅做文字讨论，不读写文件、不执行命令、不创建任务。", false).Message
	if len(prompts[product]) != 1 || len(prompts) != 1 || len(h.ws.Tasks) > 0 || !slices.Equal(h.message(m.ID).Readers, []string{product}) {
		t.Fatalf("expected product alone and no task, readers %v, tasks %d", h.message(m.ID).Readers, len(h.ws.Tasks))
	}
	b := postTimeline(t, a, ch, "", "", "@开发小舟 @复核小镜 沿用上一条收藏标准。请给一行伪代码及并发反例。仅做文字讨论。", false).Message
	if len(prompts[product]) != 1 || len(prompts[dev]) != 1 || len(prompts[review]) != 1 {
		t.Fatal("wrong parallel routing")
	}
	readers := slices.Clone(h.message(b.ID).Readers)
	slices.Sort(readers)
	if !slices.Equal(readers, []string{review, dev}) {
		t.Errorf("individual receipts %v", readers)
	}
	byTrigger := map[string]int{}
	for _, v := range h.ws.Messages {
		if v.Channel == ch && v.Author != "user" && v.Kind == "message" {
			if v.Thread != "" || !v.Timeline {
				t.Fatal("ordinary answer was nested")
			}
			byTrigger[v.ReplyTo]++
		}
	}
	if byTrigger[m.ID] != 1 || byTrigger[b.ID] != 2 {
		t.Fatal(byTrigger)
	}

	result := postTimeline(t, a, ch, "", "", "@产品小禾 请在同一个收藏任务依次交接，不要创建子任务。", true)
	if result.Task == nil || len(h.ws.Tasks) != 1 {
		t.Fatal("expected one task")
	}
	task := findTask(h.ws, result.Task.ID)
	if !task.Separate || task.Hops != 2 || task.Assignee != review || task.Status != "done" ||
		!slices.Equal(task.Handoffs, []string{product + "→" + dev, dev + "→" + review}) || !slices.Equal(task.Followers, []string{dev, review}) {
		t.Fatalf("unexpected transfer: %+v", task)
	}
	for _, v := range h.ws.Messages {
		if v.ReplyTo == task.Thread {
			byTrigger[task.Thread]++
		}
	}
	if byTrigger[task.Thread] != 1 {
		t.Error("initial owner did not reply in channel")
	}
	reloaded, err := openAgentHub(dir)
	if err != nil {
		t.Fatal(err)
	}
	a.agents = reloaded
	path := "/api/agents/sync?channel=" + ch + "&thread=" + task.Thread + "&discussion=" + task.ID
	code, body := call(t, a, "GET", path, nil)
	sections := map[string]agentSyncSection{}
	if code != 200 || json.Unmarshal(body, &sections) != nil {
		t.Fatal(code)
	}
	var preview map[string]agentReplyPreview
	if json.Unmarshal(sections["previews"].Data, &preview) != nil || len(preview) != 1 || preview[task.Thread].Count != 1 {
		t.Fatal("source thread must have exactly one task announcement")
	}
	if strings.Contains(string(sections["thread"].Data), "UNIQUE") || !strings.Contains(string(sections["thread"].Data), "从这条消息创建了任务") {
		t.Fatal("discussion leaked into message thread")
	}
	if !strings.Contains(string(sections["discussion"].Data), "UNIQUE") || strings.Contains(string(sections["discussion"].Data), "从这条消息创建了任务") || reloaded.historyLocked().discussionCounts[task.ID] != 2 {
		t.Fatal("task discussion should have 2 human-readable replies")
	}
	for key, want := range map[string]int{"thread=" + task.Thread: 0, "discussion=" + task.ID: 1} {
		status, data := call(t, a, "GET", "/api/agents/search?channel="+ch+"&q=UNIQUE&"+key, nil)
		var matches struct{ Total int }
		if status != 200 || json.Unmarshal(data, &matches) != nil || matches.Total != want {
			t.Errorf("%s search got %s", key, data)
		}
	}
}

func TestConversationMembershipAndScopedThreads(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	ch := privateConversation(t, a, nil)
	update := func(channel string, payload any, status int) {
		agentCall(t, a, "PUT", "/api/agents/channels/"+channel, payload, status)
	}
	root := postTimeline(t, a, ch, "", "", "仅自己可见", false).Message
	if len(h.ws.Channels[h.channelIdx(ch)].Members) != 0 || len(h.message(root.ID).Readers) > 0 {
		t.Fatal("private membership must default to empty")
	}
	agentCall(t, a, "POST", "/api/agents/messages", map[string]string{"content": "@codex 先别运行", "channel": ch}, 409)
	update("dm:codex", map[string]string{"addMember": "hermes"}, 400)
	for _, aid := range []string{"hermes", "codex", "codex"} {
		update(ch, map[string]string{"addMember": aid}, 200)
	}
	if !slices.Equal(h.ws.Channels[h.channelIdx(ch)].Members, []string{"hermes", "codex"}) {
		t.Fatal("invites must add only selected members")
	}
	var prompts []string
	h.Runner = func(_ context.Context, ag Agent, prompt string) (string, error) {
		prompts = append(prompts, prompt)
		return "回复 " + ag.ID, nil
	}
	postTimeline(t, a, ch, root.ID, "", "暂不点名", false)
	if len(prompts) != 0 {
		t.Fatal("a new thread must not wake the entire channel")
	}
	postTimeline(t, a, ch, root.ID, "", "@codex 消息列中的凭据样例", false)
	if len(prompts) != 1 || !slices.Equal(h.message(root.ID).Followers, []string{"codex"}) || !h.message(root.ID).Following {
		t.Fatal("explicit participant missing")
	}
	postTimeline(t, a, ch, root.ID, "", "沿用这个话题", false)
	if len(prompts) != 2 || !strings.Contains(prompts[1], "凭据样例") {
		t.Fatal("follower did not receive scoped continuation")
	}
	agentCall(t, a, "POST", "/api/agents/messages/"+root.ID, map[string]string{"action": "remove_follower", "agent": "codex"}, 200)
	postTimeline(t, a, ch, root.ID, "", "已移除的成员不再接收", false)
	if len(prompts) != 2 {
		t.Fatal("removed follower still received work")
	}
	for _, e := range h.ws.AgentEvents {
		if e.Thread == root.ID && e.Agent == "hermes" && e.MessageID != root.ID {
			t.Fatal("unrelated member received thread event")
		}
	}
	postTimeline(t, a, ch, "", "", "@hermes 独立频道问题", false)
	if len(prompts) != 3 || strings.Contains(prompts[2], "凭据样例") {
		t.Fatal("private thread spilled into the timeline")
	}
	dm := postTimeline(t, a, "dm:codex", "", "", "单独的私信", false).Message
	if len(prompts) != 4 || !slices.Equal(h.message(dm.ID).Readers, []string{"codex"}) {
		t.Fatal("missing DM receipt")
	}
	agentCall(t, a, "POST", "/api/agents/messages", postAgentMessage{Channel: ch, QuoteID: dm.ID, Content: "跨会话引用"}, 409)
	agentCall(t, a, "POST", "/api/agents/messages", postAgentMessage{Channel: "dm:codex", Thread: root.ID, Content: "跨会话追问"}, 400)
	update(ch, map[string]string{"readThrough": root.ID}, 200)
	latest := h.ws.Channels[h.channelIdx(ch)]
	if latest.Unread == 0 {
		t.Fatal("stale receipt reset newer messages")
	}
	update(ch, map[string]string{"readThrough": latest.LatestID}, 200)
	if h.ws.Channels[h.channelIdx(ch)].Unread != 0 || h.ws.Channels[h.channelIdx("dm:codex")].DMUnread == 0 {
		t.Error("read state escaped its own scope")
	}
}

func TestConversationForwardCopiesAndRollback(t *testing.T) {
	a, dir := agentApp(t)
	h := a.agents
	ch := privateConversation(t, a, nil)
	source := postDMFiles(t, a, postAgentMessage{Channel: ch, Timeline: true, Content: "演练附件"}, []dmTestUpload{{"file.txt", []byte("original bytes")}}, 201).Message
	forward := map[string]any{"messages": []string{source.ID, source.ID}, "targets": []string{"dm:codex", "dm:codex", "general"}, "note": "@codex 仅供参考"}
	count := len(h.ws.Messages)
	manifest := filepath.Join(dir, "agents.json")
	if err := os.Rename(manifest, manifest+".old"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(manifest, 0700); err != nil {
		t.Fatal(err)
	}
	agentCall(t, a, "POST", "/api/agents/forward", forward, 500)
	if files, err := os.ReadDir(h.attachmentDir()); err != nil || len(files) != 1 || len(h.ws.Messages) != count || h.channelIdx("dm:codex") >= 0 {
		t.Fatal("rollback leaked metadata or attachment files", err)
	}
	if err := os.Remove(manifest); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(manifest+".old", manifest); err != nil {
		t.Fatal(err)
	}
	agentCall(t, a, "POST", "/api/agents/forward", forward, 201)
	h.Wait()
	if len(h.ws.Messages) != count+4 || len(h.ws.Tasks) != 0 {
		t.Fatal("forward duplicates or accidental invocation")
	}
	agentCall(t, a, "POST", "/api/agents/messages/"+source.ID, map[string]string{"action": "recall"}, 200)
	ids := map[string]bool{source.Attachments[0].ID: true}
	for _, m := range h.ws.Messages[count:] {
		if len(m.Attachments) == 0 {
			continue
		}
		f := m.Attachments[0]
		if ids[f.ID] || m.ForwardedBy == "" || len(m.Mentions) > 0 || m.TaskID != "" {
			t.Fatal("forward metadata copied identity")
		}
		ids[f.ID] = true
		status, body := call(t, a, "GET", "/api/agents/messages/"+url.PathEscape(m.ID)+"/attachments/"+f.ID, nil)
		if status != 200 || string(body) != "original bytes" {
			t.Fatal("recall of source destroyed copy", status)
		}
	}
	if len(ids) != 3 {
		t.Fatal("missing unique forwarded copies")
	}
	agentCall(t, a, "POST", "/api/agents/forward", forward, 409)
}

func TestConversationTaskPauseDoesNotMuteOrReadSourceThread(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	ch := privateConversation(t, a, []string{"codex", "hermes"})
	var runs []string
	var prompts []string
	h.Runner = func(_ context.Context, ag Agent, prompt string) (string, error) {
		runs = append(runs, ag.ID)
		prompts = append(prompts, prompt)
		return "阶段结论\nSTATUS: in_progress", nil
	}
	result := postTimeline(t, a, ch, "", "", "@codex 记录阶段结论", true)
	task := result.Task
	change := func(action string) {
		agentCall(t, a, "POST", "/api/agents/tasks/"+task.ID, map[string]string{"action": action}, 200)
	}
	change("pause")
	note := postTimeline(t, a, ch, task.Thread, task.ID, "任务讨论修正", false).Message
	if !note.Discussion || len(runs) != 1 {
		t.Fatal("paused task restarted unexpectedly")
	}
	side := postTimeline(t, a, ch, task.Thread, "", "@hermes 单独询问", false).Message
	if len(runs) != 2 || runs[1] != "hermes" || strings.Contains(prompts[1], "任务讨论修正") {
		t.Fatal("source thread could not continue in isolation")
	}
	if h.message(side.ID).Discussion || len(h.historyLocked().replies[task.Thread]) != 3 {
		t.Fatal("source replies counted as task messages")
	}
	change("resume")
	h.Wait()
	if len(runs) != 3 || !strings.Contains(prompts[2], "任务讨论修正") || strings.Contains(prompts[2], "单独询问") {
		t.Fatal("resumed task read the wrong context")
	}
	agentCall(t, a, "POST", "/api/agents/messages/"+side.ID, map[string]string{"action": "recall"}, 200)
	if findTask(h.ws, task.ID).Status != "in_progress" {
		t.Fatal("recall of side conversation paused task")
	}
	agentCall(t, a, "POST", "/api/agents/messages", postAgentMessage{Channel: ch, Thread: side.ID, Discussion: task.ID, Content: "invalid"}, 400)
}

func TestConversationSubscriptionsAndNotificationCounts(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	ch := privateConversation(t, a, []string{"codex"})
	update := func(payload any) {
		agentCall(t, a, "PUT", "/api/agents/channels/"+ch, payload, 200)
	}
	add := func(thread, text string) AgentMessage {
		h.mu.Lock()
		defer h.mu.Unlock()
		return h.addMessageLocked(AgentMessage{Channel: ch, Author: "codex", Thread: thread, Content: text})
	}
	check := func(unread, alerts int) {
		t.Helper()
		c := h.ws.Channels[h.channelIdx(ch)]
		if c.Unread != unread || c.AlertUnread != alerts {
			t.Fatalf("got %d unread, %d alerts, want %d, %d", c.Unread, c.AlertUnread, unread, alerts)
		}
	}
	root := add("", "频道消息")
	check(1, 1)
	update(map[string]string{"notification": "none"})
	add("", "@user 静音时只增加未读")
	check(2, 0)
	update(map[string]string{"notification": "mentions"})
	add("", "@user2 不算提及")
	add("", "@user 需要关注")
	add(root.ID, "尚未订阅的讨论")
	check(5, 1)
	agentCall(t, a, "POST", "/api/agents/messages/"+root.ID, map[string]string{"action": "follow_thread"}, 200)
	add(root.ID, "已关注")
	check(6, 2)
	agentCall(t, a, "POST", "/api/agents/messages/"+root.ID, map[string]string{"action": "unfollow_thread"}, 200)
	latest := add(root.ID, "取消关注")
	update(map[string]string{"readThrough": root.ID})
	check(7, 2)
	update(map[string]string{"readThrough": latest.ID})
	check(0, 0)
}

func TestConversationFollowupOnAgentReplyIncludesOnlyTheOriginalQuestion(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	var prompt string
	var images []string
	h.Runner = func(ctx context.Context, _ Agent, input string) (string, error) {
		prompt = input
		images, _ = ctx.Value(agentImagePathsKey{}).([]string)
		return "这是模型的简短回答。", nil
	}
	const dm = "dm:codex"
	files := []dmTestUpload{{"原图.png", []byte("\x89PNG\r\n\x1a\nimage")}}
	m := postDMFiles(t, a, postAgentMessage{Channel: dm, Timeline: true, Content: "最初问题中的关键数据"}, files, 201).Message
	h.Wait()
	var answer string
	for _, x := range h.ws.Messages {
		if x.ReplyTo == m.ID {
			answer = x.ID
		}
	}
	if answer == "" {
		t.Fatal("no reply")
	}
	postTimeline(t, a, dm, "", "", "相邻私信不应出现在这里", false)
	postTimeline(t, a, dm, m.ID, "", "旁支讨论不能进入对本条回答的追问", false)
	postTimeline(t, a, dm, answer, "", "继续看一下那张图", false)
	if !strings.Contains(prompt, "最初问题中的关键数据") || !strings.Contains(prompt, "简短回答") || len(images) != 1 ||
		strings.Contains(prompt, "相邻私信") || strings.Contains(prompt, "旁支讨论") {
		t.Fatal("missing source, wrong attachment count or conversation leakage")
	}
	agentCall(t, a, "POST", "/api/agents/messages", postAgentMessage{Channel: dm, Thread: answer, QuoteID: m.ID, Content: "明确引用同一条"}, 201)
	h.Wait()
	if len(images) != 1 {
		t.Fatal("duplicate image")
	}
	agentCall(t, a, "POST", "/api/agents/messages/"+m.ID, map[string]string{"action": "recall"}, 200)
	postTimeline(t, a, dm, answer, "", "再追问一次", false)
	if len(images) > 0 || strings.Contains(prompt, "最初问题中的关键数据") || strings.Contains(prompt, "原图.png") {
		t.Fatal("recalled source still included")
	}
}
