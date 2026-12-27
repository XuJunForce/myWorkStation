package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

type botQuestion struct {
	Question string   `json:"question"`
	Choices  []string `json:"choices"`
}

// Direct invocation loads one complete skill. For an ordinary chat, keep
// excerpts within a shared budget even if a package provided many skills.
func writeBotSkills(b *strings.Builder, notes map[string]string, request string) {
	if len(notes) == 0 {
		return
	}
	var selected string
	paths := sortedNotePaths(notes)
	request = strings.TrimSpace(request)
	for _, path := range paths {
		name := strings.TrimSuffix(strings.TrimPrefix(path, "skills/"), "/SKILL.md")
		tail, ok := strings.CutPrefix(request, "/"+name)
		if ok && (tail == "" || strings.ContainsAny(tail[:1], " \t\n\r")) && len(path) > len(selected) {
			selected = path
		}
	}
	if selected != "" {
		fmt.Fprintf(b, "\n本次指定技能 %s，按下方步骤处理用户的需求：\n%s\n", selected, notes[selected])
		return
	}
	for _, path := range paths {
		fmt.Fprintf(b, "\n可用技能 %s：\n%s\n", path, clip(notes[path], min(1500, 12000/len(paths))))
	}
}

func (h *AgentHub) botPromptLocked(j agentJob) string {
	if !h.botMode {
		return ""
	}
	var b strings.Builder
	b.WriteString("\n你是工作站中的长期 Bot。遵循 SOUL.md 中的角色和工作方式，跨会话只共享角色、记忆和技能。运行在本机；只使用当前会话提供的项目和工具，不读取其他会话、登录或密钥文件。没有数据来源时请明确说明缺少什么。")
	if ch := h.room(j.channel); ch != nil && ch.BotWorker != nil {
		b.WriteString("\n本次运行在用户创建的独立 Git 工作区内。仅在这个工作区内按要求修改代码，完成后报告改动和已运行的测试。不要提交、推送、合并、修改原项目或设置提醒和计划。需要用户补充信息时，用单行 BOT_ASK: {\"question\":\"问题\",\"choices\":[]} 暂停等待。\n")
		return b.String()
	}
	if !j.replyOnly {
		b.WriteString(`
需要用户决定、补充资料或确认下一步时，用单行 BOT_ASK: {"question":"你希望怎样处理？","choices":["建议一","建议二"]} 暂停等待，允许自由回答。不确定时先问，不要假装完成。
用户明确要求定期执行工作时，用单行 BOT_SCHEDULE: {"name":"工作日简报","schedule":"0 9 * * 1-5","timezone":"Asia/Shanghai","prompt":"总结进展"} 提交一份计划，支持五段 Cron 或 RRULE。计划保存后由用户启用，不要同时设置提醒，也不要声称已启用。仅要求到时提醒时用 REMINDER。
`)
	}
	if p := h.ws.Bots.Profiles[j.agent]; p != nil {
		for _, rule := range p.Rules {
			if rule.Channel == j.channel {
				fmt.Fprintf(&b, "本会话已有自动化：%q 类型 %s 时间 %q 启用 %t\n", rule.Name, rule.Kind, rule.Schedule, rule.Enabled)
			}
		}
	}
	return b.String()
}

func (h *AgentHub) botDirectivesLocked(j agentJob, d *agentDirectives) {
	if !h.botMode || j.replyOnly || j.restricted {
		return
	}
	if ch := h.room(j.channel); ch != nil && ch.BotWorker != nil {
		if d.schedule != "" || d.reminder != "" {
			d.schedule, d.reminder = "", ""
			d.body = strings.TrimSpace(d.body + "\n\n代码工作区只接受手动任务，请在主对话设置提醒或计划。")
		}
	}
	if d.schedule != "" {
		d.reminder = ""
		var plan struct{ Name, Schedule, Timezone, Prompt string }
		err := json.Unmarshal([]byte(d.schedule), &plan)
		if m := h.message(j.trigger); m == nil || m.Author != "user" || m.Recalled != "" || m.Channel != j.channel {
			err = errors.New("仅由所有者发起的对话可以提议计划")
		}
		if err == nil {
			_, err = h.saveBotRuleLocked(j.agent, BotRule{Kind: "schedule", Name: plan.Name, Schedule: plan.Schedule, Timezone: plan.Timezone, Prompt: plan.Prompt, Channel: j.channel}, time.Now())
		}
		note := "已保存「" + clip(plan.Name, 100) + "」。请在自动化中核对并启用。"
		if err != nil {
			note = "未保存自动化，请在自动化面板中检查名称、时间和执行指令。"
		}
		d.body = strings.TrimSpace(d.body + "\n\n" + note)
	}
	if d.question != "" {
		var q botQuestion
		if json.Unmarshal([]byte(d.question), &q) == nil && strings.TrimSpace(q.Question) != "" {
			d.approval = clip(q.Question, 800)
			for _, choice := range q.Choices {
				if choice = strings.TrimSpace(choice); botName(choice, 120) {
					d.choices = addParticipant(d.choices, choice)
					if len(d.choices) == 6 {
						break
					}
				}
			}
		} else {
			d.approval = clip(d.question, 800)
		}
		d.status, d.silent, d.handoff = "", false, ""
		d.subtasks, d.questions = nil, nil
	}
	if d.approval != "" && j.taskID == "" && j.thread != "" && h.message(j.thread) != nil {
		d.claim = true
	}
}

func (h *AgentHub) answerBotLocked(t *AgentTask, answer, requested string) error {
	approval := t.Approval
	if !h.botMode || approval == nil || approval.State != "pending" || !approval.Question || requested != approval.Requested || t.Status != "in_review" {
		return errors.New("问题已更新或已回答，请刷新后重试")
	}
	if answer == "" || utf8.RuneCountInString(answer) > 3000 {
		return errors.New("请填写回答，最多 3000 个字符")
	}
	if !h.canRouteLocked(approval.Requester, t.Channel) || t.Assignee != approval.Requester {
		return errors.New("Bot 已暂停或无法访问原对话")
	}
	h.invalidateTaskLocked(t)
	t.Status = "todo"
	approval.State, approval.Note, approval.Decided = "answered", answer, now()
	msg := h.addMessageLocked(AgentMessage{Channel: t.Channel, Thread: t.Thread, TaskID: t.ID, Author: "user", Content: answer, Mentions: []string{t.Assignee}})
	if !h.enqueueLocked(agentJob{agent: t.Assignee, channel: t.Channel, thread: t.Thread, taskID: t.ID, trigger: msg.ID, request: "继续原任务。你询问：" + approval.Reason + "\n用户回答：" + answer, hops: t.Hops}) {
		return errors.New("回答未提交，请检查任务是否可以运行")
	}
	h.traceLocked(AgentTrace{Actor: "user", Action: "bot_answer", Channel: t.Channel, TaskID: t.ID, MessageID: msg.ID, Reason: "回答 Bot 的问题"})
	return nil
}

// A bot without a project never defaults to the service's source checkout.
// Only a private, generated directory name is used on disk.
func (h *AgentHub) botHome(ag Agent) (string, error) {
	dir := filepath.Join(h.root, "homes", botDigest([]byte(ag.ID))[:32])
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	return dir, nil
}
