package main

import "testing"

func TestChannelDetailsPersistAndClearMembers(t *testing.T) {
	a, root := agentApp(t)
	s := agentCall(t, a, "PUT", "/api/agents/channels/general", map[string]any{"notification": "mentions", "collapseLong": true, "archived": true, "left": true, "members": []string{}}, 200)
	c := s.Workspace.Channels[0]
	if c.ID != "general" || c.Notification != "mentions" || !c.CollapseLong || !c.Archived || !c.Left || len(c.Members) != 0 {
		t.Fatalf("channel update lost fields: %+v", c)
	}
	agentCall(t, a, "POST", "/api/agents/messages", map[string]any{"channel": "general", "content": "blocked while archived"}, 409)
	reopened, err := openStore(root)
	if err != nil {
		t.Fatal(err)
	}
	s = agentCall(t, reopened, "GET", "/api/agents", nil, 200)
	c = s.Workspace.Channels[0]
	if c.Notification != "mentions" || !c.CollapseLong || !c.Archived || !c.Left || len(c.Members) != 0 {
		t.Fatalf("channel preferences did not survive reload: %+v", c)
	}
	agentCall(t, a, "PUT", "/api/agents/channels/general", map[string]any{"notification": "invalid", "archived": false}, 400)
	s = agentCall(t, a, "GET", "/api/agents", nil, 200)
	if !s.Workspace.Channels[0].Archived {
		t.Fatal("invalid update partially mutated the channel")
	}
}

func TestStopChannelOnlyCancelsItsOwnTurns(t *testing.T) {
	a, _ := agentApp(t)
	h := a.agents
	stopped, other := false, false
	h.mu.Lock()
	h.ws.Agents[0].ActiveIn = "details-root"
	h.ws.Agents[1].ActiveIn = "other-root"
	h.ws.Messages = append(h.ws.Messages, AgentMessage{ID: "details-root", Channel: "general"}, AgentMessage{ID: "other-root", Channel: "ops"})
	h.cancels[h.ws.Agents[0].ID] = func() { stopped = true }
	h.cancels[h.ws.Agents[1].ID] = func() { other = true }
	h.mu.Unlock()
	agentCall(t, a, "PUT", "/api/agents/channels/general", map[string]any{"action": "stop"}, 200)
	if !stopped || other {
		t.Fatalf("stop scope wrong: target=%v other=%v", stopped, other)
	}
}
