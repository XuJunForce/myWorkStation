package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDPSKUpdateSchedule(t *testing.T) {
	at := func(s string) time.Time {
		v, e := time.Parse(time.RFC3339, s)
		if e != nil {
			t.Fatal(e)
		}
		return v
	}
	for _, c := range []struct {
		now, last string
		due       bool
	}{
		{"2026-11-16T09:59:59+08:00", "2026-11-15T10:00:00+08:00", false},
		{"2026-11-16T10:00:00+08:00", "2026-11-15T10:00:00+08:00", true},
		{"2026-11-16T10:00:00+08:00", "2026-11-16T09:00:00+08:00", true},
		{"2026-11-16T19:00:00+08:00", "2026-11-16T10:00:00+08:00", false},
		{"2026-11-16T19:00:00+08:00", "2026-11-15T10:00:00+08:00", true},
		{"2026-11-16T02:00:00Z", "2026-11-16T01:59:00Z", true},
	} {
		if got := updateCheckDue(at(c.now), at(c.last)); got != c.due {
			t.Errorf("now %s last %s: %v", c.now, c.last, got)
		}
	}
	if !updateCheckDue(time.Now(), time.Time{}) {
		t.Fatal("first launch must check immediately")
	}
}
func TestDPSKReleaseChannelsAndNoDowngrade(t *testing.T) {
	releases := []harnessRelease{{Tag: "dsh-v0.2.2-rc.10", Prerelease: true}, {Tag: "desktop-v99.0.0"}, {Tag: "dsh-v0.2.2-rc.3", Prerelease: true}, {Tag: "dsh-v9.0.0", Draft: true}}
	_, v, e := chooseHarnessRelease("0.2.2-rc.1", releases)
	if e != nil || v != "0.2.2-rc.10" {
		t.Fatal(v, e)
	}
	for _, current := range []string{"0.2.2", "0.3.0-rc.1"} {
		r, _, e := chooseHarnessRelease(current, releases)
		if e != nil || r.Tag != "" {
			t.Fatal("offered preview to stable or downgraded", current, r, e)
		}
	}
	releases = append(releases, harnessRelease{Tag: "dsh-v0.2.2"})
	_, v, e = chooseHarnessRelease("0.2.2-rc.10", releases)
	if e != nil || v != "0.2.2" {
		t.Fatal(v, e)
	}
}
func fixtureDPSK(t *testing.T) *DPSK {
	t.Helper()
	root := t.TempDir()
	repo := filepath.Join(root, "original")
	if e := os.MkdirAll(filepath.Join(repo, "apps/cli"), 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(filepath.Join(repo, "apps/cli/package.json"), []byte(`{"version":"0.2.2-rc.1"}`), 0600); e != nil {
		t.Fatal(e)
	}
	d := &DPSK{repo: repo, updatePath: filepath.Join(root, "dpsk-update.json"), state: "stopped"}
	d.loadUpdateState()
	return d
}
func TestDPSKCheckPersistenceAndNetworkFailure(t *testing.T) {
	d := fixtureDPSK(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode([]harnessRelease{{Tag: "dsh-v0.2.2-rc.3", Prerelease: true}})
	}))
	defer server.Close()
	d.checkUpdates(context.Background(), server.Client(), server.URL)
	if !d.updates.Available || d.updates.Latest != "0.2.2-rc.3" {
		t.Fatal(d.updates)
	}
	loaded := &DPSK{repo: d.repo, updatePath: d.updatePath}
	loaded.loadUpdateState()
	if !loaded.updates.Available || loaded.updates.Error != "" {
		t.Fatal("original checkout failed to reload", loaded.updates)
	}
	server.Close()
	d.checkUpdates(context.Background(), server.Client(), server.URL)
	if !d.updates.Available || !strings.Contains(d.updates.Error, "检查更新失败") {
		t.Fatal("network failure hid previously discovered release", d.updates)
	}
}
func TestDPSKFailedDownloadKeepsCurrentCheckout(t *testing.T) {
	d := fixtureDPSK(t)
	original := d.repo
	d.updates.Installing = true
	d.updates.Available = true
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	d.installUpdate(ctx, "dsh-v0.2.2-rc.3")
	if d.repo != original || d.updates.Current != "0.2.2-rc.1" || d.updates.Installing || d.updates.Error == "" {
		t.Fatal("failed download changed active checkout", d.updates)
	}
	if _, e := os.Stat(filepath.Join(original, "apps/cli/package.json")); e != nil {
		t.Fatal(e)
	}
}

func TestDPSKBuiltReleaseActivationAndRollback(t *testing.T) {
	for _, saveFails := range []bool{false, true} {
		t.Run(fmt.Sprint(saveFails), func(t *testing.T) {
			d := fixtureDPSK(t)
			original := d.repo
			d.updates.Installing = true
			d.updates.Available = true
			d.updates.Latest = "0.2.2-rc.3"
			if saveFails {
				if e := os.Mkdir(d.updatePath, 0700); e != nil {
					t.Fatal(e)
				}
			}
			var target string
			d.updateRunner = func(_ context.Context, _ io.Writer, name string, args ...string) error {
				if name == "git" && args[0] == "init" {
					target = args[1]
				}
				if name == "bash" {
					if e := os.MkdirAll(filepath.Join(target, "apps/cli"), 0700); e != nil {
						return e
					}
					return os.WriteFile(filepath.Join(target, "apps/cli/package.json"), []byte(`{"version":"0.2.2-rc.3"}`), 0600)
				}
				// The downloaded source has its own release manifest, before build starts.
				if name == "git" && len(args) > 2 && args[2] == "checkout" {
					if e := os.MkdirAll(filepath.Join(target, "apps/cli"), 0700); e != nil {
						return e
					}
					return os.WriteFile(filepath.Join(target, "apps/cli/package.json"), []byte(`{"version":"0.2.2-rc.3"}`), 0600)
				}
				return nil
			}
			d.installUpdate(context.Background(), "dsh-v0.2.2-rc.3")
			if saveFails {
				if d.repo != original || d.updates.Current != "0.2.2-rc.1" || !d.updates.Available || d.updates.Error == "" {
					t.Fatal("failed activation did not restore old checkout", d.updates)
				}
			} else {
				if d.repo == original || d.updates.Current != "0.2.2-rc.3" || d.updates.Available || d.updates.Installing || d.updates.Error != "" {
					t.Fatal("release was not activated", d.updates)
				}
				loaded := &DPSK{repo: original, updatePath: d.updatePath}
				loaded.loadUpdateState()
				if loaded.repo != d.repo || loaded.updates.Current != "0.2.2-rc.3" {
					t.Fatal("new version lost after workbench restart", loaded.updates)
				}
			}
		})
	}
}
