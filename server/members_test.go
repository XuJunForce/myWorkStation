package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestMemberInvitationsLimitsRevocationAndPersistence(t *testing.T) {
	a, root := agentApp(t)
	agentCall(t, a, "POST", "/api/agents/invitations", map[string]any{"emails": []string{"bad"}}, 400)
	s := agentCall(t, a, "POST", "/api/agents/invitations", map[string]any{"emails": []string{"friend@example.com", "FRIEND@example.com"}}, 201)
	if len(s.Workspace.Invitations) != 1 {
		t.Fatal("emails not deduplicated")
	}
	inv := s.Workspace.Invitations[0]
	agentCall(t, a, "POST", "/api/agents/join/"+inv.Token, map[string]string{"name": "Friend", "email": "wrong@example.com"}, 400)
	joined := agentCall(t, a, "POST", "/api/agents/join/"+inv.Token, map[string]string{"name": "Friend", "email": inv.Email}, 201)
	_ = joined
	agentCall(t, a, "POST", "/api/agents/join/"+inv.Token, map[string]string{"name": "Again", "email": inv.Email}, 410)
	agentCall(t, a, "PUT", "/api/agents/humans/user", map[string]string{"role": "Member"}, 409)
	s = agentCall(t, a, "POST", "/api/agents/invite-link", map[string]int{"maxUses": 1, "expiryHours": 24}, 201)
	old := s.Workspace.InviteLink.Token
	s = agentCall(t, a, "POST", "/api/agents/invite-link", map[string]int{"maxUses": 1, "expiryHours": 24}, 201)
	agentCall(t, a, "POST", "/api/agents/join/"+old, map[string]string{"name": "Old"}, 410)
	token := s.Workspace.InviteLink.Token
	agentCall(t, a, "POST", "/api/agents/join/"+token, map[string]string{"name": "One"}, 201)
	agentCall(t, a, "POST", "/api/agents/join/"+token, map[string]string{"name": "Two"}, 410)
	reloaded, e := openAgentHub(root)
	if e != nil {
		t.Fatal(e)
	}
	if len(reloaded.ws.Humans) != 3 || reloaded.ws.InviteLink.Uses != 1 {
		t.Fatal("members or link usage not persisted")
	}
	s = agentCall(t, a, "POST", "/api/agents/invite-link", map[string]int{"maxUses": 0}, 201)
	a.agents.mu.Lock()
	a.agents.ws.InviteLink.Expires = time.Now().Add(-time.Hour).Format(time.RFC3339)
	a.agents.mu.Unlock()
	agentCall(t, a, "POST", "/api/agents/join/"+s.Workspace.InviteLink.Token, map[string]string{"name": "Expired"}, 410)
	s = agentCall(t, a, "POST", "/api/agents/invite-link", map[string]int{}, 201)
	agentCall(t, a, "DELETE", "/api/agents/invite-link", nil, 200)
	agentCall(t, a, "POST", "/api/agents/join/"+s.Workspace.InviteLink.Token, map[string]string{"name": "Revoked"}, 410)
	s = agentCall(t, a, "POST", "/api/agents/invitations", map[string]any{"emails": []string{"other@example.com"}}, 201)
	inv = s.Workspace.Invitations[len(s.Workspace.Invitations)-1]
	agentCall(t, a, "DELETE", "/api/agents/invitations/"+inv.ID, nil, 200)
	agentCall(t, a, "POST", "/api/agents/join/"+inv.Token, map[string]string{"name": "Other", "email": inv.Email}, 410)
}
func externalRequest(a *App, method, path, token string, body any) *httptest.ResponseRecorder {
	raw, _ := json.Marshal(body)
	r := httptest.NewRequest(method, "http://127.0.0.1:47821"+path, bytes.NewReader(raw))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	a.handler("").ServeHTTP(w, r)
	return w
}
func TestExternalMemberCredentialsAndChannelIsolation(t *testing.T) {
	a, root := agentApp(t)
	code, b := call(t, a, "POST", "/api/agents/external", map[string]string{"name": "External", "description": "Bridge"})
	if code != 201 {
		t.Fatal(code, b)
	}
	var created struct {
		Credential string `json:"credential"`
		Agent      Agent  `json:"agent"`
	}
	if e := json.Unmarshal([]byte(b), &created); e != nil {
		t.Fatal(e)
	}
	if created.Credential == "" {
		t.Fatal("missing one-time credential")
	}
	keys, e := os.ReadFile(filepath.Join(root, "external-keys.json"))
	if e != nil || strings.Contains(string(keys), created.Credential) {
		t.Fatal("plaintext credential persisted")
	}
	if w := externalRequest(a, "GET", "/api/agents/external/events", "invalid", nil); w.Code != 401 {
		t.Fatal(w.Code)
	}
	if w := externalRequest(a, "GET", "/api/agents/external/events", created.Credential, nil); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := externalRequest(a, "POST", "/api/agents/external/messages", created.Credential, map[string]string{"channel": "ops", "content": "forbidden"}); w.Code != 403 {
		t.Fatal(w.Code)
	}
	w := externalRequest(a, "POST", "/api/agents/external/messages", created.Credential, map[string]string{"channel": "general", "content": "hello", "author": "user"})
	if w.Code != 201 {
		t.Fatal(w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), created.Agent.ID) {
		t.Fatal("identity not enforced")
	}
	_, snapshot := call(t, a, "GET", "/api/agents", nil)
	if strings.Contains(string(snapshot), created.Credential) {
		t.Fatal("credential leaked into snapshot")
	}
	agentCall(t, a, "DELETE", "/api/agents/members/"+created.Agent.ID, nil, 200)
	if w := externalRequest(a, "GET", "/api/agents/external/events", created.Credential, nil); w.Code != 401 {
		t.Fatal("archived credential still usable")
	}
}
func TestMemberRuntimeConfigAndArchivedReadOnly(t *testing.T) {
	a, root := agentApp(t)
	s := agentCall(t, a, "POST", "/api/agents/members", map[string]any{"name": "Config", "runtime": "Codex CLI", "reasoning": "high", "fastMode": true, "env": map[string]string{"HELLO": "world"}}, 201)
	ag := s.Workspace.Agents[len(s.Workspace.Agents)-1]
	if ag.Runtime != "codex" || ag.Reasoning != "high" || !ag.FastMode || ag.Env["HELLO"] != "world" {
		t.Fatal("runtime config dropped")
	}
	agentCall(t, a, "POST", "/api/agents/members/"+ag.ID+"/lifecycle", map[string]string{"action": "update_memory_md", "memoryMd": "custom"}, 200)
	agentCall(t, a, "PUT", "/api/agents/members/"+ag.ID, map[string]string{"specialty": ""}, 200)
	hub, e := openAgentHub(root)
	if e != nil {
		t.Fatal(e)
	}
	saved := hub.ws.Agents[hub.agentIdx(ag.ID)]
	if saved.MemoryMD != "custom" || saved.Specialty != "" {
		t.Fatal("editing config overwrites memory or cannot clear description")
	}
	agentCall(t, a, "DELETE", "/api/agents/members/"+ag.ID, nil, 200)
	agentCall(t, a, "PUT", "/api/agents/members/"+ag.ID, map[string]string{"name": "Changed"}, 409)
	agentCall(t, a, "POST", "/api/agents/members/"+ag.ID+"/lifecycle", map[string]string{"action": "start"}, 409)
}

func TestMemberAvatarAndRuntimeExecution(t *testing.T) {
	a, _ := agentApp(t)
	s := agentCall(t, a, "PUT", "/api/agents/humans/user", map[string]string{"avatarStyle": "cloud"}, 200)
	if s.Workspace.Humans[0].AvatarStyle != "cloud" {
		t.Fatal("avatar selection not saved")
	}
	agentCall(t, a, "PUT", "/api/agents/members/codex", map[string]string{"avatarUrl": "https://outside.invalid/avatar.png"}, 400)
	s = agentCall(t, a, "PUT", "/api/agents/members/codex", map[string]string{"avatarStyle": "star"}, 200)
	if s.Workspace.Agents[a.agents.agentIdx("codex")].AvatarStyle != "star" {
		t.Fatal("agent avatar not saved")
	}
	bin := t.TempDir()
	script := "#!/bin/sh\nprintf '%s\\n' \"$MEMBER_TEST_VALUE\" \"$@\"\nprintf 'stdin='; cat\n"
	if err := os.WriteFile(filepath.Join(bin, "codex"), []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	ag := Agent{Runtime: "codex", Model: "test-model", Reasoning: "high", FastMode: true, Env: map[string]string{"MEMBER_TEST_VALUE": "injected"}}
	out, e := a.agents.runRealIn(context.Background(), ag, "test prompt", bin)
	if e != nil {
		t.Fatal(e)
	}
	for _, want := range []string{"injected", "--model\ntest-model", "model_reasoning_effort=\"high\"", "service_tier=\"fast\"", "stdin=test prompt"} {
		if !strings.Contains(out, want) {
			t.Fatalf("runtime omitted %q", want)
		}
	}
}
