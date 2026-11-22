package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestComputerMetadataPersistenceAndValidation(t *testing.T) {
	a, root := agentApp(t)
	agentCall(t, a, "PUT", "/api/agents/computer", map[string]string{"name": "  Studio Mac  ", "description": "Local agents"}, 200)
	reloaded, err := openAgentHub(root)
	if err != nil {
		t.Fatal(err)
	}
	info := reloaded.computerInfoLocked()
	if info.Name != "Studio Mac" || info.Description != "Local agents" || info.Hostname == "" {
		t.Fatalf("metadata not preserved: %+v", info)
	}
	agentCall(t, a, "PUT", "/api/agents/computer", map[string]string{"name": " "}, 400)
	agentCall(t, a, "PUT", "/api/agents/computer", map[string]string{"name": strings.Repeat("名", 101)}, 400)
	agentCall(t, a, "PUT", "/api/agents/computer", map[string]string{"description": strings.Repeat("字", 3001)}, 400)
	if a.agents.computerInfoLocked().Name != "Studio Mac" {
		t.Fatal("invalid update changed metadata")
	}
	agentCall(t, a, "PUT", "/api/agents/computer", map[string]string{"description": ""}, 200)
	if a.agents.computerInfoLocked().Description != "" {
		t.Fatal("description not cleared")
	}
}

func TestComputerMetadataWriteFailureRollsBack(t *testing.T) {
	a, _ := agentApp(t)
	original := a.agents.computerInfoLocked().Name
	// A file cannot serve as the target data directory.
	file := filepath.Join(t.TempDir(), "file")
	if err := os.WriteFile(file, []byte("test"), 0600); err != nil {
		t.Fatal(err)
	}
	a.agents.root = file
	agentCall(t, a, "PUT", "/api/agents/computer", map[string]string{"name": "Unsaved"}, 500)
	if a.agents.computerInfoLocked().Name != original {
		t.Fatal("failed write left optimistic metadata in memory")
	}
}
