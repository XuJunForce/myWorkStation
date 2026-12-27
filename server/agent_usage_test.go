package main

import (
	"encoding/json"
	"testing"
	"time"
)

func TestAccountQuotaFollowsExecutionDevice(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	h.offlineMode = false
	const member = "renamed-local"
	h.ws.Agents = append(h.ws.Agents, Agent{ID: member, Runtime: "codex", Computer: "former-host.local", Enabled: true})
	ag := &h.ws.Agents[len(h.ws.Agents)-1]
	h.quota.account = accountQuota{Checked: now(), Primary: &quotaWindow{Minutes: 300, Used: 15}, Secondary: &quotaWindow{Minutes: 10080, Used: 22}}
	h.quota.expires = time.Now().Add(time.Hour)
	check := func(label string, allowed bool) {
		t.Helper()
		code, b := call(t, a, "GET", "/api/agents/members/"+member+"/usage", nil)
		var got accountQuota
		if code != 200 || json.Unmarshal(b, &got) != nil {
			t.Fatalf("%s: response %d %s", label, code, b)
		}
		if !allowed {
			if got != (accountQuota{}) {
				t.Fatalf("%s exposed a local quota: %s", label, b)
			}
			return
		}
		if got.Checked != h.quota.account.Checked || got.Primary == nil || *got.Primary != *h.quota.account.Primary || got.Secondary == nil || *got.Secondary != *h.quota.account.Secondary {
			t.Fatalf("%s: wrong windows %s", label, b)
		}
	}
	check("old computer label", true)
	ag.WorkerID = "paired-executor"
	ag.Computer = "local"
	check("paired despite label", false)
	ag.WorkerID = ""
	ag.RuntimeCommand = "other-codex"
	check("custom command", false)
	ag.RuntimeCommand = ""
	ag.Env = map[string]string{"CODEX_HOME": "other"}
	check("custom environment", false)
	ag.Env = nil
	ag.Archived = true
	check("archived", false)
	ag.Archived = false
	ag.Runtime = "claude"
	check("other runtime", false)
	ag.Runtime = "codex"
	h.offlineMode = true
	check("offline", false)
	h.offlineMode = false
	check("local again", true)
}
