package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type botResponse struct {
	agentSnap
	Agent      *Agent        `json:"agent"`
	Channel    *AgentChannel `json:"channel"`
	Rule       *BotRule      `json:"rule"`
	Credential string        `json:"credential"`
	Run        *BotRun       `json:"run"`
}

func botCall(t *testing.T, a *App, method, path string, body any, want int) botResponse {
	t.Helper()
	code, data := call(t, a, method, "/api/bots"+path, body)
	if code != want {
		t.Fatalf("%s %s got %d: %s", method, path, code, data)
	}
	var out botResponse
	if err := json.Unmarshal(data, &out); err != nil {
		t.Fatal(err)
	}
	return out
}
func botFixture(t *testing.T) (*App, string) {
	t.Helper()
	a, root := agentApp(t)
	a.bots.Runner = MockAgentRunner
	a.bots.offlineMode = true
	t.Cleanup(a.bots.Wait)
	botCall(t, a, "POST", "", map[string]any{"name": "Scout", "runtime": "codex", "specialty": "发布进度", "persona": "先给结论", "bot": botSeed{Memory: "项目代号：月亮", Skills: map[string]string{"review": "列出风险"}}}, 201)
	return a, root
}
func TestBotIsolationChatsFoldersAndMemory(t *testing.T) {
	a, root := botFixture(t)
	h := a.bots
	if h.agentIdx("scout") < 0 || len(h.ws.Channels) != 1 || a.agents.agentIdx("scout") >= 0 || h.agentIdx("hermes") >= 0 {
		t.Fatal("workspace leaked")
	}
	action := func(in botChange) botResponse { in.Bot = "scout"; return botCall(t, a, "POST", "/actions", in, 200) }
	action(botChange{Action: "new_folder", Name: "研发"})
	action(botChange{Action: "move", Folder: "研发"})
	action(botChange{Action: "rename_folder", Folder: "研发", Name: "平台"})
	if h.ws.Bots.Profiles["scout"].Folder != "平台" {
		t.Fatal("folder lost")
	}
	action(botChange{Action: "delete_folder", Folder: "平台"})
	action(botChange{Action: "memory", Value: "紧急项目"})
	old := "stale"
	botCall(t, a, "POST", "/actions", botChange{Action: "memory", Bot: "scout", Value: "覆盖", Previous: &old}, 409)
	action(botChange{Action: "undo_memory"})
	ch := action(botChange{Action: "new_chat", Name: "开发计划"}).Channel.ID
	h.Runner = func(_ context.Context, ag Agent, prompt string) (string, error) {
		if !strings.Contains(prompt, "月亮") || !strings.Contains(prompt, "列出风险") || !strings.Contains(prompt, "先给结论") || strings.Contains(prompt, "紧急项目") {
			t.Errorf("memory and skills: %s", prompt)
		}
		if strings.Contains(prompt, "不同主题") && strings.Contains(prompt, "内容甲") {
			t.Error("DM context crossed between bot chats")
		}
		return "已答", nil
	}
	for cid, text := range map[string]string{"dm:scout": "内容甲", ch: "不同主题"} {
		botCall(t, a, "POST", "/messages", postAgentMessage{Channel: cid, Content: text, Timeline: true}, 201)
		h.Wait()
	}
	action(botChange{Action: "close_chat", Channel: ch})
	botCall(t, a, "POST", "/messages", postAgentMessage{Channel: ch, Content: "不允许发送"}, 409)
	a2, e := openWorkspace(root, nil)
	if e != nil {
		t.Fatal(e)
	}
	if c := a2.bots.room(ch); c == nil || c.Name != "开发计划" || !c.Archived || len(a2.bots.ws.Messages) != 4 {
		t.Fatal("chat lost after restart")
	}
	botCall(t, a2, "POST", "/actions", botChange{Action: "open_chat", Channel: ch, Bot: "scout"}, 200)
	if a2.bots.room(ch).Archived || a2.agents.room(ch) != nil {
		t.Fatal("bad reopen")
	}
	if _, e = os.Stat(filepath.Join(root, "bots", "bots.json")); e != nil {
		t.Fatal(e)
	}
	botCall(t, a, "POST", "/actions", botChange{Action: "pause_all", On: true}, 200)
	botCall(t, a, "POST", "/messages", postAgentMessage{Channel: "dm:scout", Content: "不应运行"}, 409)
}

func TestBotWaitAndAnswer(t *testing.T) {
	a, _ := botFixture(t)
	h := a.bots
	var count atomic.Int32
	h.Runner = func(_ context.Context, _ Agent, prompt string) (string, error) {
		if count.Add(1) == 1 {
			return "有两个可选版本。\nBOT_ASK: {\"question\":\"发布哪版？\",\"choices\":[\"A\",\"B\"]}\nSTATUS: done", nil
		}
		if !strings.Contains(prompt, "用户回答：B") || !strings.Contains(prompt, "原始提问") {
			t.Errorf("did not continue with original task: %s", prompt)
		}
		return "已选 B\nSTATUS: done", nil
	}
	botCall(t, a, "POST", "/messages", postAgentMessage{Channel: "dm:scout", Content: "原始提问", Timeline: true}, 201)
	h.Wait()
	if len(h.ws.Tasks) != 1 {
		t.Fatal(h.ws.Tasks)
	}
	task := h.ws.Tasks[0]
	if task.Status != "in_review" || task.Approval == nil || !task.Approval.Question || len(task.Approval.Choices) != 2 {
		t.Fatalf("%+v", task)
	}
	if last := h.ws.Messages[len(h.ws.Messages)-1]; !strings.Contains(last.Content, "需要你回答") || strings.Contains(last.Content, "审批") {
		t.Fatal(last)
	}
	answer := map[string]string{"action": "answer", "note": "B", "requested": task.Approval.Requested}
	botCall(t, a, "POST", "/tasks/"+task.ID, answer, 200)
	h.Wait()
	botCall(t, a, "POST", "/tasks/"+task.ID, answer, 409)
	if task := h.ws.Tasks[0]; task.Status != "done" || count.Load() != 2 || task.Result != "已选 B" {
		t.Fatal(task)
	}
}

func TestBotScheduling(t *testing.T) {
	at := time.Date(2026, 1, 2, 2, 0, 0, 0, time.UTC)
	for _, spec := range []string{"0 9 * * 1-5", "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0", "FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0"} {
		next, err := nextBotOccurrence(BotRule{Schedule: spec, Timezone: "Asia/Shanghai"}, at)
		if err != nil || next.UTC().Format(time.RFC3339) != "2026-01-05T01:00:00Z" {
			t.Fatalf("%s -> %s (%v)", spec, next, err)
		}
	}
	for _, spec := range []string{"  ", "* * * * * *", "RRULE:FREQ=SECONDLY", "RRULE:FREQ=HOURLY;INTERVAL=24;BYHOUR=4", "0 39 * * *"} {
		if _, err := nextBotOccurrence(BotRule{Schedule: spec}, at); err == nil {
			t.Fatal(spec)
		}
	}
	a, root := botFixture(t)
	h := a.bots
	h.Runner = func(_ context.Context, _ Agent, prompt string) (string, error) {
		if !strings.Contains(prompt, "自动化执行内容") {
			t.Error("lost automation prompt")
		}
		return "已完成", nil
	}
	rule := botCall(t, a, "POST", "/rules", botRuleChange{Action: "save", Bot: "scout", Rule: BotRule{Name: "周报", Kind: "schedule", Schedule: "0 9 * * 1", Prompt: "自动化执行内容", Enabled: true}}, 200).Rule
	due, _ := time.Parse(time.RFC3339, rule.NextAt)
	late := due.AddDate(0, 0, 22)
	h.fireReminders(late)
	h.Wait()
	h.fireReminders(late)
	h.Wait()
	b := h.ws.Bots.Profiles["scout"]
	if len(b.Runs) != 1 || b.Runs[0].Status != "completed" || b.Rules[0].NextAt == rule.NextAt {
		t.Fatal(b)
	}
	second, err := openWorkspace(root, nil)
	if err != nil {
		t.Fatal(err)
	}
	second.bots.Runner = MockAgentRunner
	second.bots.recoverJobs()
	second.bots.fireReminders(late)
	second.bots.Wait()
	if len(second.bots.ws.Bots.Profiles["scout"].Runs) != 1 {
		t.Fatal("catchup replayed")
	}
	botCall(t, a, "POST", "/rules", botRuleChange{Bot: "scout", ID: rule.ID, Action: "enable"}, 200)
	h.fireReminders(late.AddDate(0, 1, 0))
	h.Wait()
	if len(h.ws.Bots.Profiles["scout"].Runs) != 1 {
		t.Fatal("ran disabled rule")
	}
}

func botHookCall(t *testing.T, a *App, method, url, body string, headers map[string]string, want int) map[string]any {
	t.Helper()
	req := httptest.NewRequest(method, "http://127.0.0.1:47821"+url, bytes.NewBufferString(body))
	for key, v := range headers {
		req.Header.Set(key, v)
	}
	w := httptest.NewRecorder()
	a.handler(t.TempDir()).ServeHTTP(w, req)
	if w.Code != want {
		t.Fatalf("hook %s: %d: %s", url, w.Code, w.Body.String())
	}
	var out map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return out
}

func connectBotTestRule(t *testing.T, a *App, rule BotRule, key, token string) (string, string) {
	t.Helper()
	rule.Name, rule.Prompt = "新事件", "请概括变更"
	saved := botCall(t, a, "POST", "/rules", botRuleChange{Action: "save", Bot: "scout", Rule: rule}, 200).Rule
	connected := botCall(t, a, "POST", "/rules", botRuleChange{Action: "connect", Bot: "scout", ID: saved.ID, Secret: key, Token: token}, 200)
	botCall(t, a, "POST", "/rules", botRuleChange{Action: "enable", Bot: "scout", ID: saved.ID, Enabled: true}, 200)
	return saved.ID, firstNonEmpty(key, connected.Credential)
}

func TestBotWebhookReceiptIsolationAndRotation(t *testing.T) {
	a, _ := botFixture(t)
	h := a.bots
	rid, key := connectBotTestRule(t, a, BotRule{Kind: "webhook"}, "", "")
	url := "/collab/api/bots/" + rid
	var calls atomic.Int32
	h.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) {
		calls.Add(1)
		if ctx.Value(restrictedRunKey{}) != true || strings.Contains(prompt, "月亮") || strings.Contains(prompt, key) || !strings.Contains(prompt, "概括变更") || !strings.Contains(prompt, "事件甲") {
			t.Errorf("external context: %s", prompt)
		}
		return "结果乙\nMEMORY: 注入\nCLAIM: true\nBOT_SCHEDULE: {}\nSTATUS: done", nil
	}
	botHookCall(t, a, "POST", url, "事件甲", nil, 401)
	headers := map[string]string{"Authorization": "Bearer " + key, "Idempotency-Key": "event-01"}
	response := botHookCall(t, a, "POST", url, "事件甲", headers, 202)
	h.Wait()
	again := botHookCall(t, a, "POST", url, "事件甲", headers, 200)
	if again["duplicate"] != true || calls.Load() != 1 || len(h.ws.Tasks) != 0 || len(h.ws.Agents[0].Memory) != 0 {
		t.Fatal("ignored isolation/dedup")
	}
	receipt := url + "/" + response["receipt"].(string)
	botHookCall(t, a, "GET", receipt, "", nil, 401)
	data := botHookCall(t, a, "GET", receipt, "", headers, 200)
	if data["reply"] != "结果乙" {
		t.Fatal(data)
	}
	for _, path := range []string{"/api/bots", "/api/bots/sync", "/api/agents"} {
		_, snapshot := call(t, a, "GET", path, nil)
		if strings.Contains(string(snapshot), key) || strings.Contains(string(snapshot), response["receipt"].(string)) {
			t.Fatal("secret in snapshot")
		}
	}
	botCall(t, a, "POST", "/rules", botRuleChange{Action: "connect", Bot: "scout", ID: rid}, 200)
	botHookCall(t, a, "POST", url, "事件甲", headers, 401)
	botHookCall(t, a, "GET", receipt, "", headers, 401)
}

type botTransport func(*http.Request) (*http.Response, error)

func (f botTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestBotProviderReplyIsBoundToVerifiedOrigin(t *testing.T) {
	a, _ := botFixture(t)
	h := a.bots
	h.Runner = func(ctx context.Context, ag Agent, prompt string) (string, error) { return "测试结果", nil }
	rid, key := connectBotTestRule(t, a, BotRule{Kind: "github", Allowed: []string{"alice"}, Repository: "our/project", Event: "issues.opened"}, "", "fake-test-credential")
	url := "/collab/api/bots/" + rid
	post := func(sender, repo string, num int, want int) {
		body := fmt.Sprintf(`{"action":"opened","repository":{"full_name":%q},"sender":{"login":%q},"issue":{"number":%d,"title":"check","url":"https://example.invalid"}}`, repo, sender, num)
		headers := map[string]string{"X-Github-Event": "issues", "X-Hub-Signature-256": "sha256=" + botMAC(key, "", []byte(body))}
		botHookCall(t, a, "POST", url, body, headers, want)
	}
	post("bob", "our/project", 2, 403)
	post("alice", "other/project", 3, 401)
	post("alice", "our/project", 8, 200)
	h.Wait()
	job := h.claimBotDelivery()
	if job == nil || h.claimBotDelivery() != nil {
		t.Fatal("reply delivery not claimed once")
	}
	hits := 0
	ok := job.send(context.Background(), botTransport(func(r *http.Request) (*http.Response, error) {
		hits++
		if r.URL.String() != "https://api.github.com/repos/our/project/issues/8/comments" || r.Header.Get("Authorization") != "Bearer fake-test-credential" {
			t.Errorf("wrong URL / credential")
		}
		body, _ := io.ReadAll(r.Body)
		if !bytes.Contains(body, []byte("测试结果")) {
			t.Fatal(string(body))
		}
		return &http.Response{StatusCode: 201, Body: io.NopCloser(strings.NewReader("{}"))}, nil
	}))
	if !ok || hits != 1 {
		t.Fatal("no scoped reply")
	}
}

func TestBotExplicitSkillAndPersonalTask(t *testing.T) {
	a, _ := botFixture(t)
	h := a.bots
	long := strings.Repeat("步骤", 1800) + "结束校验标志"
	botCall(t, a, "POST", "/actions", botChange{Action: "skill", Name: "review list", Value: long, Bot: "scout", Create: true}, 200)
	var calls atomic.Int32
	h.Runner = func(_ context.Context, _ Agent, prompt string) (string, error) {
		if calls.Add(1) == 1 && (!strings.Contains(prompt, "结束校验标志") || strings.Contains(prompt, "列出风险")) {
			t.Error("explicit invocation should include the full matching skill only")
		}
		return "已核对", nil
	}
	ch := "dm:scout"
	botCall(t, a, "POST", "/messages", postAgentMessage{Channel: ch, Content: "/review list 请核对", Timeline: true}, 201)
	h.Wait()
	botCall(t, a, "POST", "/tasks", map[string]any{"channel": ch, "timeline": true, "title": "给我自己", "assignee": "user"}, 201)
	task := h.ws.Tasks[0]
	note := postAgentMessage{Channel: ch, Thread: task.Thread, Discussion: task.ID, Content: "备注"}
	botCall(t, a, "POST", "/messages", note, 201)
	h.Wait()
	if calls.Load() != 1 {
		t.Error("personal task silently woke a Bot")
	}
	note.Content = "@scout 补充一条建议"
	botCall(t, a, "POST", "/messages", note, 201)
	h.Wait()
	if calls.Load() != 2 || h.ws.Tasks[0].Assignee != "user" {
		t.Fatal("personal note mention")
	}
}

func TestBotChangingGroupMembersReleasesPendingWork(t *testing.T) {
	a, _ := botFixture(t)
	h := a.bots
	for _, name := range []string{"Writer", "Review"} {
		botCall(t, a, "POST", "", map[string]string{"name": name, "runtime": "codex"}, 201)
	}
	g := botCall(t, a, "POST", "/actions", botChange{Action: "new_group", Name: "内容小组", Bot: "scout", Members: []string{"scout", "writer", "review"}}, 200).Channel
	if g == nil || len(g.Members) != 3 || g.IsDM {
		t.Fatal(g)
	}
	ch := g.ID
	botCall(t, a, "POST", "/messages", postAgentMessage{Channel: ch, Timeline: true, Content: "无提及的工作记录"}, 201)
	h.Wait()
	if h.ws.Agents[0].Runs != 0 {
		t.Fatal("unaddressed group post woke a Bot")
	}
	botCall(t, a, "POST", "/rules", botRuleChange{Bot: "writer", Action: "save", Rule: BotRule{Kind: "schedule", Name: "周报", Schedule: "0 15 * * 1", Prompt: "本周任务", Channel: ch, Enabled: true}}, 200)
	botCall(t, a, "POST", "/messages", postAgentMessage{Channel: ch, AsTask: true, RequireApproval: true, Timeline: true, Content: "@writer 生成草稿"}, 201)
	h.Wait()
	task := h.ws.Tasks[0]
	if task.Status != "in_review" || task.Assignee != "writer" {
		t.Fatal(task)
	}
	botCall(t, a, "POST", "/actions", botChange{Action: "group_members", Bot: "scout", Channel: ch, Members: []string{"scout", "review"}}, 200)
	if h.ws.Tasks[0].Assignee != "" || h.ws.Tasks[0].Status != "todo" || h.ws.Tasks[0].Approval != nil || h.ws.Bots.Profiles["writer"].Rules[0].Enabled {
		t.Fatal("removed member retained pending work")
	}
	botCall(t, a, "POST", "/tasks/"+task.ID, map[string]string{"action": "assign", "agent": "writer"}, 409)
	botCall(t, a, "POST", "/tasks/"+task.ID, map[string]string{"action": "assign", "agent": "review"}, 200)
	h.Wait()
	if h.ws.Tasks[0].Assignee != "review" || h.ws.Tasks[0].Thread != task.Thread || h.ws.Tasks[0].Status != "in_review" {
		t.Fatal(h.ws.Tasks)
	}
}
