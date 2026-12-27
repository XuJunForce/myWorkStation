package main

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// A previous owner of the same subject can have a different job from the
// person addressed in the next message. Exercise selection without a runner.
func TestChannelCurrentRoleBeforePastOwner(t *testing.T) {
	const common = "仅在本次虚构演练对话内用中文简短回复，未被分配且无补充时保持安静。不读写本机文件、不运行命令、不联网、不改配置、不联系其他人、不创建额外任务。"
	const channel = "private"
	h := &AgentHub{ws: AgentWorkspace{
		Channels: []AgentChannel{{ID: channel, Visibility: "private", Members: []string{"qa", "dev", "pm"}}},
		Agents: []Agent{
			{ID: "qa", Name: "复核小镜", Handle: "mirror", Specialty: "协作演练的独立复核员。对照验收标准挑出遗漏，给出具体反例、预期结果和通过或退回的结论。" + common, Enabled: true, Runtime: "codex"},
			{ID: "dev", Name: "开发小舟", Handle: "boat", Specialty: "协作演练的开发工程师。把已定的需求转为简短伪代码或实现步骤，列出关键边界和失败处理。" + common, Enabled: true, Runtime: "codex"},
			{ID: "pm", Name: "产品小禾", Handle: "rice", Specialty: "协作演练的产品负责人。把需求整理为用户故事与可检验的验收标准，明确边界和待确认项。" + common, Enabled: true, Runtime: "codex"},
			{ID: "outside", Name: "开发工程师", Specialty: "开发工程师重试步骤", Enabled: true, Runtime: "codex"},
		},
	}}
	check := func(text, want string) {
		t.Helper()
		id, why := h.routeAgentLocked(channel, "manual", text)
		if id != want || strings.Contains(why, "职责「虚构演练」") {
			t.Errorf("route %q: want %s, got %s (%s)", text, want, id, why)
		}
	}
	check("虚构演练 A：用户连点两次「收藏」后列表出现重复项。请最适合澄清需求的一位先用一句话给出验收标准，其余人暂不发言。仅做文字讨论，不读写文件、不执行命令、不创建任务。", "pm")
	h.ws.Tasks = []AgentTask{{Channel: channel, Thread: "old", Number: 1, Title: "@产品小禾 虚构演练 C：只使用本频道的这一个任务，不创建子任务、不读写文件、不执行命令。请产品小禾补一条「不同用户收藏同一条目」的验收标准，随后用 Raft 的任务转交把本任务交给开发小舟给一行伪代码，再由开发小舟转交给复核小镜举例复核并标记完成。各自只做本职一步，无法转交时明确说明。", Assignee: "qa", Status: "done"}}
	check("虚构演练 D：仍是「不同用户收藏同一条目」，这次只需要开发工程师，用一行伪代码给出写入失败后的重试步骤。其他成员不发言，不读写文件、不执行命令、不创建任务。", "dev")
	check("仍是「不同用户收藏同一条目」，请产品小禾只补一条用户故事。", "pm")
	check("沿用不同用户收藏同一条目的方案，交给开发工程师补伪代码。", "dev")
	check("不同用户收藏同一条目，按上一轮的复核结论继续。", "qa")
	check("不同用户收藏同一条目，麻烦产品负责人说明边界。", "pm")
	h.ws.Routing.ChannelDefaults = map[string]string{channel: "qa"}
	check("请开发工程师补伪代码。", "qa")
}

func TestChannelRoleRoutingSharedInstructionsAreNotSpecialties(t *testing.T) {
	h := &AgentHub{ws: AgentWorkspace{
		Channels: []AgentChannel{{ID: "internal", Members: []string{"a", "b"}}},
		Agents: []Agent{
			{ID: "a", Name: "小云", Enabled: true, Runtime: "codex", Specialty: "物流专员。仅限内部讨论，不要修改文件或创建任务。"},
			{ID: "b", Name: "小海", Enabled: true, Runtime: "codex", Specialty: "营销经理。仅限内部讨论，不要修改文件或创建任务。"},
		},
		Routing: AgentRouting{DefaultAgent: "b"},
	}}
	if id, reason := h.routeAgentLocked("internal", "manual", "仅限内部讨论，不要修改文件或创建任务。"); id != "b" || reason != "工作区默认协调者" {
		t.Fatalf("common policy selected a specialist: %s %s", id, reason)
	}
	h.ws.Tasks = []AgentTask{{Channel: "internal", Thread: "prior", Title: "去年春季发布会场地", Status: "done", Assignee: "a"}}
	if id, reason := h.routeAgentLocked("internal", "manual", "去年春季发布会场地，请营销经理发言。"); id != "b" {
		t.Fatalf("stale topic overrode address: %s %s", id, reason)
	}
	h.ws.Agents[1].Enabled = false
	if id, _ := h.routeAgentLocked("internal", "manual", "请营销经理发言"); id != "a" {
		t.Fatalf("disabled agent selected: %s", id)
	}
}

func TestChannelDiscussionProtocol(t *testing.T) {
	d := turnDirectives("SILENT: true\nCLAIM: true\nHANDOFF: @agent\nMEMORY: ignored\nSTATUS: done", true)
	if !d.silent || d.claim || d.handoff != "" || d.status != "" || len(d.memory) != 0 || d.body != "" {
		t.Fatal("unexpected actions in discussion-only mode")
	}
	if d = turnDirectives("STATUS: done", false); d.status != "done" || d.body != "" {
		t.Fatal("empty status transition gained a message")
	}
}

func TestChannelTransferKeepsSourceDeliverableWithoutBranch(t *testing.T) {
	h := &AgentHub{ws: AgentWorkspace{Tasks: []AgentTask{{ID: "t", Channel: "c", Thread: "root", Separate: true}}}}
	j := agentJob{thread: "root", trigger: "handoff", channel: "c", taskID: "t"}
	linked := AgentMessage{ID: "answer", Author: "pm", Channel: "c", ReplyTo: "root", Kind: "message", Timeline: true}
	if !h.turnIncludesMessageLocked(j, linked) {
		t.Fatal("linked first result missing")
	}
	for _, edit := range []func(m *AgentMessage){
		func(m *AgentMessage) { m.Channel = "outside" },
		func(m *AgentMessage) { m.Thread = "root"; m.ReplyTo = "" },
		func(m *AgentMessage) { m.ReplyTo = "another" },
		func(m *AgentMessage) { m.Recalled = "when" },
		func(m *AgentMessage) { m.Kind = "error" },
	} {
		other := linked
		edit(&other)
		if h.turnIncludesMessageLocked(j, other) {
			t.Errorf("unrelated message visible: %+v", other)
		}
	}
	j.taskID = ""
	if h.turnIncludesMessageLocked(j, linked) {
		t.Fatal("linked result escaped into source branch")
	}
}

func TestChannelJointRequests(t *testing.T) {
	h := &AgentHub{ws: AgentWorkspace{
		Channels: []AgentChannel{{ID: "team", Members: []string{"a", "b", "c"}}},
		Agents: []Agent{
			{ID: "b", Name: "复核小镜", Handle: "reviewer", Specialty: "复核", Enabled: true, Runtime: "codex"},
			{ID: "a", Name: "产品小禾", Handle: "owner", Specialty: "产品", Enabled: true, Runtime: "codex"},
			{ID: "c", Name: "开发小舟", Handle: "engineer", Specialty: "开发", Enabled: true, Runtime: "codex"},
			{ID: "d", Name: "第三方", Enabled: true, Runtime: "codex"},
		},
	}}
	for _, test := range []struct{ text, expected string }{
		{"虚构演练 F：请产品小禾和复核小镜各回复一句。场景是误点取消收藏后立刻撤销，小禾给出最小验收标准，小镜给出一个失败反例，其他成员不发言。仅做文字讨论，不读写文件、不执行命令、不创建任务。", "a,b"},
		{"复核小镜、产品小禾，请分别说一句。", "b,a"},
		{"麻烦开发小舟与复核小镜各自回答。", "c,b"},
		{"Owner and reviewer each give one example", "a,b"},
		{"@产品小禾 虚构演练 C：只使用本频道的这一个任务，不创建子任务、不读写文件、不执行命令。请产品小禾补一条「不同用户收藏同一条目」的验收标准，随后用 Raft 的任务转交把本任务交给开发小舟给一行伪代码，再由开发小舟转交给复核小镜举例复核并标记完成。各自只做本职一步，无法转交时明确说明。", ""},
		{"请产品小禾把需求交给复核小镜，两位各做一步。", ""},
		{"不需要产品小禾和复核小镜分别发言。", ""},
		{"请产品小禾和第三方分别发言。", ""},
		{"请产品小禾和产品小禾分别发言。", ""},
		{"复述「请产品小禾和复核小镜各自回答」。", ""},
	} {
		if actual := strings.Join(h.jointRecipientsLocked("team", test.text), ","); actual != test.expected {
			t.Errorf("%q: got %s, want %s", test.text, actual, test.expected)
		}
	}
	h.ws.Agents[2].Name = h.ws.Agents[1].Name
	if len(h.jointRecipientsLocked("team", "请产品小禾和复核小镜各自回答")) != 0 {
		t.Fatal("ambiguous name")
	}
}

func TestChannelDiscussionDestination(t *testing.T) {
	h := &AgentHub{ws: AgentWorkspace{
		Messages: []AgentMessage{{ID: "root", Channel: "c", Timeline: true, TaskID: "t", Author: "user"}},
		Tasks:    []AgentTask{{ID: "t", Channel: "c", Thread: "root", Separate: true}},
	}}
	j := agentJob{agent: "a", channel: "c", taskID: "t", thread: "root", trigger: "root"}
	transfer := parseDirectives("HANDOFF: @b")
	if m := h.replyLocationLocked(j, transfer); !m.Timeline || m.ReplyTo != "root" || m.TaskID != "" || m.Thread != "" {
		t.Fatalf("first channel result: %+v", m)
	}
	inside := parseDirectives("POST_IN: task\nHANDOFF: @b")
	if inside.body != "" || !inside.inTask || inside.handoff != "b" {
		t.Fatalf("post instruction: %+v", inside)
	}
	if m := h.replyLocationLocked(j, inside); m.Timeline || m.Thread != "root" || m.TaskID != "t" || m.ReplyTo != "" {
		t.Fatalf("task result: %+v", m)
	}
	j.trigger = "previous"
	j.hops = 1
	if m := h.replyLocationLocked(j, transfer); m.Timeline || m.TaskID != "t" || m.Thread != "root" {
		t.Fatal("handoff escaped discussion")
	}
	if parsed := turnDirectives("POST_IN: task\nHANDOFF: @b", true); parsed.inTask || parsed.handoff != "" {
		t.Fatal("read-only dialogue changed its destination")
	}
}

func TestChannelDiscussionCodeIsNotAnAction(t *testing.T) {
	for _, text := range []string{
		"```txt\nHANDOFF: @b\nSTATUS: done\n```",
		"~~~~\n~~~\nCLAIM: true\n~~~~",
		"    MEMORY: demo",
		"`HANDOFF: @b`",
		"> APPROVAL: example",
	} {
		d := parseDirectives(text + "\nSTATUS: in_progress")
		if d.body != strings.TrimSpace(text) || d.status != "in_progress" || d.claim || d.handoff != "" || d.approval != "" || len(d.memory) > 0 {
			t.Errorf("embedded protocol %q: %+v", text, d)
		}
	}
}

func TestChannelDiscussionCorrections(t *testing.T) {
	const verdict = "评审意见"
	const line = "REQUEST_CHANGES: @engineer 调整提交顺序"
	d := turnDirectives(verdict+"\n"+line, false)
	d.prepareReview(true)
	if !d.requestChanges || d.body != "" || d.handoff != "engineer" || d.reason != verdict+"\n\n调整提交顺序" {
		t.Fatalf("lost or duplicated review: %+v", d)
	}
	d = turnDirectives(verdict+"\n"+line, false)
	d.prepareReview(false)
	if !strings.Contains(d.body, verdict) || !strings.Contains(d.body, "调整提交顺序") || !d.inTask {
		t.Fatal("blocked review was not visible")
	}
	if d = turnDirectives(line, true); d.requestChanges || d.handoff != "" {
		t.Fatal("a comment reassigned the task")
	}
}

func TestChannelDiscussionReturnAcrossArchiveAndPage(t *testing.T) {
	edge := func(id, task, from, to string) AgentMessage {
		return AgentMessage{ID: id, Channel: "channel", Thread: "root", TaskID: task, Author: from, Mentions: []string{to}, Kind: "handoff", Discussion: true}
	}
	h := &AgentHub{archive: []AgentMessage{edge("req", "a", "reviewer", "dev")}}
	for range agentPageSize {
		h.ws.Messages = append(h.ws.Messages, AgentMessage{ID: id(), Channel: "channel", Thread: "root", TaskID: "a", Kind: "message", Discussion: true})
	}
	h.ws.Messages = append(h.ws.Messages, edge("unrelated", "b", "dev", "reviewer"), edge("return", "a", "dev", "reviewer"))
	idx := h.historyLocked()
	if !idx.byID["req"].HandedBack || !idx.discussions["a"][0].HandedBack || !idx.byID["return"].ReturnToSender || idx.byID["unrelated"].ReturnToSender || idx.discussionCounts["a"] != agentPageSize {
		t.Fatal("return association or message count was incorrect")
	}
	if h.archive[0].HandedBack || h.ws.Messages[len(h.ws.Messages)-1].ReturnToSender {
		t.Fatal("reading history modified the underlying messages")
	}
	p := agentHistoryPage(idx.discussions["a"], "", "")
	if p.Before == "" || !p.Messages[len(p.Messages)-1].ReturnToSender {
		t.Fatal("return metadata missing after pagination")
	}
}

func TestChannelDiscussionNoRetentionCutoff(t *testing.T) {
	old := time.Now().AddDate(-2, 0, 0).Format(time.RFC3339)
	h := &AgentHub{archive: []AgentMessage{
		{ID: "old", Author: "user", Channel: "dm:member", Content: "history", Created: old},
		{ID: "file", Author: "user", Channel: "dm:member", Created: old, Attachments: []AgentAttachment{{Name: "history.png"}}},
		{ID: "task", Author: "user", Channel: "channel", Thread: "root", TaskID: "t", Discussion: true, Content: "history", Created: old},
	}}
	a := App{agents: h}
	for suffix, want := range map[string]int{"": 3, "&channel=dm:member": 2, "&discussion=t": 1, "&time=30d": 0, "&channel=dm:member&discussion=t": 0} {
		rec := httptest.NewRecorder()
		a.agentsSearch(rec, httptest.NewRequest("GET", "/api/agents/search?q=history"+suffix, nil))
		var result struct {
			Total    int
			Messages []agentSearchMatch
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || result.Total != want || len(result.Messages) != want {
			t.Errorf("%s: counts %+v, err %v", suffix, result, err)
		}
	}
}

func TestChannelDiscussionTitleRoundTrip(t *testing.T) {
	for _, count := range []int{1, 159, 160, 161, 500} {
		line := strings.Repeat("禾", count)
		title := messageTaskTitle(line + "\r\n描述原文")
		ok := validateAgentTaskText(httptest.NewRecorder(), title, line)
		if !ok || len([]rune(title)) != min(count, agentTitleLimit) || (count <= agentTitleLimit && title != line) || (count > agentTitleLimit && !strings.HasSuffix(title, "…")) {
			t.Errorf("title for length %d is not editable: %q", count, title)
		}
	}
}
