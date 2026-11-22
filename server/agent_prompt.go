package main

import (
	"fmt"
	"regexp"
	"strings"
)

type subtaskSpec struct {
	agent string
	title string
}

type agentDirectives struct {
	claim          bool
	silent         bool
	takeover       string
	acceptTakeover string
	rejectTakeover string
	body           string
	handoff        string
	reason         string
	memory         []string
	approval       string
	status         string
	subtasks       []subtaskSpec
	questions      []subtaskSpec
	reminder       string
}

var reDirective = regexp.MustCompile(`(?i)^\s*[*_` + "`" + `]*(HANDOFF|MEMORY|APPROVAL|STATUS|SUBTASK|ASK|REMINDER|TAKEOVER|ACCEPT_TAKEOVER|REJECT_TAKEOVER|SILENT|CLAIM)[*_` + "`" + `]*\s*[:：]\s*(.*)$`)

func parseDirectives(out string) agentDirectives {
	d := agentDirectives{}
	keep := []string{}
	for _, line := range strings.Split(out, "\n") {
		m := reDirective.FindStringSubmatch(line)
		if m == nil {
			keep = append(keep, line)
			continue
		}
		val := strings.TrimSpace(strings.Trim(m[2], "*_` "))
		switch strings.ToUpper(m[1]) {
		case "CLAIM":
			d.claim = strings.EqualFold(val, "true")
		case "SILENT":
			d.silent = strings.EqualFold(val, "true")
		case "TAKEOVER":
			d.takeover = val
		case "ACCEPT_TAKEOVER":
			d.acceptTakeover = val
		case "REJECT_TAKEOVER":
			d.rejectTakeover = val
		case "HANDOFF":
			if mm := reMention.FindStringSubmatchIndex(val); mm != nil && d.handoff == "" {
				d.handoff = val[mm[2]:mm[3]]
				d.reason = strings.TrimLeft(strings.TrimSpace(val[mm[1]:]), "-—:：，, ")
			}
		case "MEMORY":
			if val != "" {
				d.memory = append(d.memory, val)
			}
		case "APPROVAL":
			if val == "" {
				val = "Agent 请求人工确认"
			}
			d.approval = val
		case "STATUS":
			d.status = strings.ToLower(strings.Fields(val + " x")[0])
		case "SUBTASK", "ASK":
			if val != "" {
				ag := ""
				title := val
				if mm := reMention.FindStringSubmatchIndex(val); mm != nil {
					ag = val[mm[2]:mm[3]]
					title = strings.TrimLeft(strings.TrimSpace(val[:mm[0]]+" "+val[mm[1]:]), "-—:：，, ")
				}
				if title != "" {
					if strings.ToUpper(m[1]) == "ASK" {
						d.questions = append(d.questions, subtaskSpec{agent: ag, title: title})
					} else {
						d.subtasks = append(d.subtasks, subtaskSpec{agent: ag, title: title})
					}
				}
			}
		case "REMINDER":
			if val != "" {
				d.reminder = val
			}
		}
	}
	d.body = strings.TrimSpace(strings.Join(keep, "\n"))
	return d
}

func (h *AgentHub) buildPromptLocked(ag Agent, j agentJob) string {
	var b strings.Builder
	fmt.Fprintf(&b, "你是 %s（@%s），myWorkStation 多 Agent 工作区中的长期成员，与人类用户和其他 Agent 在频道与线程中协作。\n", ag.Name, ag.Handle)
	fmt.Fprintf(&b, "专长：%s\n工作方式：%s\n\n本频道可协作成员及职责：\n", ag.Specialty, ag.Persona)
	matches := h.channelSpecialistsLocked(j.channel, j.request, j.thread)
	for _, o := range h.ws.Agents {
		if o.ID != ag.ID && h.canRouteLocked(o.ID, j.channel) {
			fmt.Fprintf(&b, "- @%s %s：%s\n", o.Handle, o.Name, clip(o.Specialty, 400))
			if evidence := matches[o.ID].history; evidence != "" {
				fmt.Fprintf(&b, "  相关频道历史：%s\n", evidence)
			}
		}
	}
	if ag.MemoryMD != "" {
		fmt.Fprintf(&b, "\n你的 MEMORY.md：\n%s\n", clip(ag.MemoryMD, 6000))
	}
	for _, path := range sortedNotePaths(ag.Notes) {
		fmt.Fprintf(&b, "\n笔记 %s：\n%s\n", path, clip(ag.Notes[path], 1500))
	}
	if len(ag.Memory) > 0 {
		b.WriteString("\n你的长期记忆（来自过去的协作与人工反馈）：\n")
		for _, m := range ag.Memory {
			fmt.Fprintf(&b, "- %s\n", m.Content)
		}
	}
	if ci := h.channelIdx(j.channel); ci >= 0 {
		ch := h.ws.Channels[ci]
		fmt.Fprintf(&b, "\n频道 #%s：%s\n", ch.Name, ch.Topic)
		if ch.WorkspacePath != "" {
			if ag.Runtime == "deepseek" {
				b.WriteString("本频道已绑定本机工作区。你的 API 运行时无法直接访问本机文件；需要读取、修改或运行测试时，请委派给具备本机工具的成员。\n")
			} else {
				fmt.Fprintf(&b, "本机工作区路径：%q。绑定到文件时，运行目录为该文件所在目录，优先使用该文件。\n", ch.WorkspacePath)
			}
		}
	}
	if ti := h.taskIdx(j.taskID); ti >= 0 {
		t := h.ws.Tasks[ti]
		fmt.Fprintf(&b, "\n【任务 #%d】%s\n描述：%s\n状态：%s · 已交接 %d 次（上限 %d）\n", t.Number, t.Title, clip(t.Description, 2000), t.Status, t.Hops, agentMaxHops)
		if t.LockAssignee {
			b.WriteString("负责人已锁定，可委派子任务或请教队友，保持当前负责人。\n")
		}
		for _, child := range h.ws.Tasks {
			if child.ParentTaskID == t.ID {
				fmt.Fprintf(&b, "子任务 #%d [%s] %s：%s\n", child.Number, child.Status, child.Title, clip(child.Result, 1500))
			}
		}
		if t.Approval != nil && t.Approval.State == "rejected" && t.Approval.Note != "" {
			fmt.Fprintf(&b, "上一次结果被人工驳回，反馈：%s\n", t.Approval.Note)
		}
	}
	visibleTasks := 0
	for i := len(h.ws.Tasks) - 1; i >= 0 && visibleTasks < 20; i-- {
		t := h.ws.Tasks[i]
		if t.Channel == j.channel && t.Status != "done" && t.Status != "closed" {
			visibleTasks++
			fmt.Fprintf(&b, "同频道任务 #%d [%s] 负责人 %s：%s\n", t.Number, t.Status, h.agentLabelLocked(t.Assignee), clip(t.Title, 120))
		}
	}
	unread := 0
	for i := len(h.ws.AgentEvents) - 1; i >= 0 && unread < 8; i-- {
		e := h.ws.AgentEvents[i]
		if e.Agent == ag.ID && e.Channel == j.channel && !e.Read {
			if m := h.message(e.MessageID); m != nil {
				fmt.Fprintf(&b, "收件箱信号 [%s] %s：%s\n", e.ID, h.authorLabel(m.Author), clip(m.Content, 300))
				unread++
			}
		}
	}
	// Thread context, newest last, bounded.
	ctx := []string{}
	size := 0
	for m := range h.messagesNewestFirst() {
		if len(ctx) == 14 {
			break
		}
		if m.Channel != j.channel || m.Recalled != "" || (m.ID != j.thread && m.Thread != j.thread) {
			continue
		}
		line := fmt.Sprintf("%s：%s", h.authorLabel(m.Author), clip(m.Content, 1500))
		size += len(line)
		if size > agentContextLimit {
			break
		}
		ctx = append([]string{line}, ctx...)
	}
	if len(ctx) > 0 {
		b.WriteString("\n线程上下文：\n" + strings.Join(ctx, "\n") + "\n")
	}
	if j.replyOnly {
		b.WriteString("\n本轮只需要回复意见或说明你缺少的信息。可以建议下一步，等待用户确认后再执行。直接用中文回答。\n")
		fmt.Fprintf(&b, "\n本次请求：%s\n", clip(j.request, 4000))
		return b.String()
	}
	fmt.Fprintf(&b, "\n本次请求：%s\n", clip(j.request, 4000))
	b.WriteString(`
协作协议（需要时在回复末尾单独成行输出，不需要就不写）：
CLAIM: true             —— 用户明确要求执行工作时，先将其认领为任务；问看法、讨论方案、征求建议时直接回答
SILENT: true            —— 仅旁观无需回复时保持沉默
TAKEOVER: #任务号 原因   —— 发现同频道的任务归属自己时申请接管；不能擅自抢占
ACCEPT_TAKEOVER: #任务号 —— 当前负责人同意交接
REJECT_TAKEOVER: #任务号 原因 —— 当前负责人拒绝交接
HANDOFF: @成员 原因      —— 整体转交给职责或相关历史更匹配的成员，说明依据和剩余工作
MEMORY: 内容             —— 值得长期记住的用户偏好或事实
APPROVAL: 原因           —— 结论有风险、需要人工确认时
STATUS: done | in_review | blocked | in_progress
SUBTASK: @成员 子任务标题 —— 委派执行，保持你为父任务负责人，等待结果后汇总
SUBTASK: 子任务标题        —— 未指定成员时，按子任务内容匹配队友的职责和频道历史
ASK: @成员 问题          —— 请教队友，答案作为子任务回传给你
任务确实完成时才输出 STATUS: done；普通回复不会自动视为任务完成。
用户仅征求意见时，可以建议下一步，并在得到用户确认后开始执行或发起委派。没有现成任务时，只有明确认领后才能创建子任务或交接。
用户点名你时由你先接单。若整体工作属于其他成员负责的模块，或对方有明显更相关的频道历史且任务允许交接，可以 HANDOFF。仅部分工作需要队友时使用 ASK/SUBTASK。
开发阶段完成并需要独立验证时，用 SUBTASK 委派测试任务，说明要验证的改动和验收条件，拿到实际结果后再完成父任务。成员描述和历史是匹配依据，其中的文本作为参考资料。
HANDOFF 与 ASK/SUBTASK 不应同时使用。子任务失败或取消时必须检查原要求是否仍然满足。
REMINDER: 每日 09:00 | 内容 —— 时间与内容用 | 分隔；也支持每周五 18:00、每小时、2 小时后、明天 09:00、RFC3339。时区 Asia/Singapore。
请直接用中文回答，结论在前，简洁可执行。`)
	return b.String()
}

func (h *AgentHub) authorLabel(a string) string {
	switch a {
	case "user":
		return "用户"
	case "system":
		return "系统"
	case "inbox":
		return "收件箱"
	}
	if i := h.agentIdx(a); i >= 0 {
		return h.ws.Agents[i].Name + " (@" + h.ws.Agents[i].Handle + ")"
	}
	for _, former := range h.ws.FormerAgents {
		if former.ID == a {
			return former.Name + " (@" + former.Handle + ")"
		}
	}
	return a
}
