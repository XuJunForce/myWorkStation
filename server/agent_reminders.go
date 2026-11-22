package main

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var reminderDaily = regexp.MustCompile(`^每日\s*(\d{1,2}):(\d{2})$`)
var reminderWeekly = regexp.MustCompile(`^每周([一二三四五六日天])\s*(\d{1,2}):(\d{2})$`)
var reminderRelative = regexp.MustCompile(`^(\d+)\s*(分钟|小时)后$`)
var reminderTomorrow = regexp.MustCompile(`^(明天|明日)\s*(\d{1,2}):(\d{2})$`)

func nextAgentReminder(schedule string, from time.Time) (time.Time, bool, error) {
	loc, err := time.LoadLocation("Asia/Singapore")
	if err != nil {
		return time.Time{}, false, err
	}
	from = from.In(loc)
	schedule = strings.TrimSpace(schedule)
	if schedule == "每小时" {
		return from.Add(time.Hour), true, nil
	}
	if m := reminderRelative.FindStringSubmatch(schedule); m != nil {
		n, err := strconv.Atoi(m[1])
		if err != nil || n <= 0 || n > 525600 {
			return time.Time{}, false, fmt.Errorf("提醒间隔无效")
		}
		d := time.Minute
		if m[2] == "小时" {
			d = time.Hour
		}
		return from.Add(time.Duration(n) * d), false, nil
	}
	makeTime := func(day time.Time, h, m string) (time.Time, error) {
		hour, _ := strconv.Atoi(h)
		minute, _ := strconv.Atoi(m)
		if hour > 23 || minute > 59 {
			return time.Time{}, fmt.Errorf("提醒时间无效")
		}
		return time.Date(day.Year(), day.Month(), day.Day(), hour, minute, 0, 0, loc), nil
	}
	if m := reminderDaily.FindStringSubmatch(schedule); m != nil {
		next, err := makeTime(from, m[1], m[2])
		if !next.After(from) {
			next = next.AddDate(0, 0, 1)
		}
		return next, true, err
	}
	if m := reminderWeekly.FindStringSubmatch(schedule); m != nil {
		day := map[string]time.Weekday{"一": time.Monday, "二": time.Tuesday, "三": time.Wednesday, "四": time.Thursday, "五": time.Friday, "六": time.Saturday, "日": time.Sunday, "天": time.Sunday}[m[1]]
		delta := (int(day) - int(from.Weekday()) + 7) % 7
		next, err := makeTime(from.AddDate(0, 0, delta), m[2], m[3])
		if !next.After(from) {
			next = next.AddDate(0, 0, 7)
		}
		return next, true, err
	}
	if m := reminderTomorrow.FindStringSubmatch(schedule); m != nil {
		next, err := makeTime(from.AddDate(0, 0, 1), m[2], m[3])
		return next, false, err
	}
	if next, err := time.Parse(time.RFC3339, schedule); err == nil && next.After(from) {
		return next, false, nil
	}
	return time.Time{}, false, fmt.Errorf("支持 RFC3339 时间、每日 HH:mm、每周五 HH:mm、每小时、N 分钟后、N 小时后、明天 HH:mm")
}

func (h *AgentHub) newReminderLocked(aid, channel, thread, schedule, note string, at time.Time) (AgentReminder, error) {
	if !h.canReceiveLocked(aid, channel) {
		return AgentReminder{}, fmt.Errorf("提醒 Agent 不可用或未加入频道")
	}
	if thread != "" {
		m := h.message(thread)
		if m == nil || m.Channel != channel {
			return AgentReminder{}, fmt.Errorf("提醒线程不存在")
		}
	}
	next, repeat, err := nextAgentReminder(schedule, at)
	if err != nil {
		return AgentReminder{}, err
	}
	return AgentReminder{ID: id(), AgentID: aid, Channel: channel, Thread: thread, Note: clip(note, 200), Schedule: schedule, NextAt: next.Format(time.RFC3339), Repeat: repeat, Status: "active", Created: now()}, nil
}

func (h *AgentHub) fireReminders(at time.Time) {
	h.mu.Lock()
	defer h.mu.Unlock()
	changed := false
	for i := range h.ws.Reminders {
		rem := &h.ws.Reminders[i]
		if rem.Status != "active" {
			continue
		}
		if rem.NextAt == "" {
			next, repeat, err := nextAgentReminder(rem.Schedule, at)
			if err != nil {
				rem.Status = "invalid"
			} else {
				rem.NextAt = next.Format(time.RFC3339)
				rem.Repeat = repeat
			}
			changed = true
			continue
		}
		due, err := time.Parse(time.RFC3339, rem.NextAt)
		if err != nil {
			rem.Status = "invalid"
			changed = true
			continue
		}
		if at.Before(due) || !h.canReceiveLocked(rem.AgentID, rem.Channel) {
			continue
		}
		previous := *rem
		if rem.Repeat {
			next, _, err := nextAgentReminder(rem.Schedule, at)
			if err != nil {
				rem.Status = "invalid"
			} else {
				rem.NextAt = next.Format(time.RFC3339)
			}
		} else {
			rem.Status = "fired"
		}
		// Advancing the reminder and saving its pending job happen in one atomic
		// workspace write, so restart cannot enqueue the same occurrence twice.
		if !h.enqueueLocked(agentJob{agent: rem.AgentID, channel: rem.Channel, thread: rem.Thread, trigger: rem.ID + "@" + previous.NextAt, request: "定时跟进提醒：" + rem.Note}) {
			*rem = previous
			changed = true
			continue
		}
		h.traceLocked(AgentTrace{Channel: rem.Channel, Actor: rem.AgentID, Action: "reminder_fired", Reason: rem.Note})
		changed = true
	}
	if changed {
		h.persistLocked()
	}
}

func (h *AgentHub) runReminders(ctx context.Context) {
	h.fireReminders(time.Now())
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case at := <-ticker.C:
			h.fireReminders(at)
		}
	}
}
