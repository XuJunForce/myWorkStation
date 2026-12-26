package main

import (
	"encoding/json"
	"os"
	"path/filepath"
)

// Only tests which exercise populated workspaces opt in to these fixtures.
func openStore(root string) (*App, error) { return openWorkspace(root, nil) }
func openFixtureStore(root string) (*App, error) {
	for _, name := range []string{"agents.json", "monitor.json"} {
		file := filepath.Join(root, name)
		if _, err := os.Stat(file); os.IsNotExist(err) {
			b, e := os.ReadFile(filepath.Join("..", "tests", "fixtures", name))
			if e != nil {
				return nil, e
			}
			if name == "agents.json" {
				defer os.Remove(file)
			}
			if e = os.WriteFile(file, b, 0600); e != nil {
				return nil, e
			}
		}
	}
	return openWorkspace(root, nil)
}
func fixtureMonitorBoard() MonitorBoard {
	b, e := os.ReadFile("../tests/fixtures/monitor.json")
	if e != nil {
		panic(e)
	}
	var board MonitorBoard
	if e = json.Unmarshal(b, &board); e != nil {
		panic(e)
	}
	return board
}
