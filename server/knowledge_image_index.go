package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/gob"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"time"
)

// Each article has an atomic checkpoint. Records are immutable once published
// to readers. An edit can reuse the OCR even when its caption has changed.
type knowledgeImageRecord struct {
	Stamp  string
	OCR    string
	Vector []float32
}

type knowledgeImageIndex struct {
	Hash    string
	Text    string
	Records map[string]knowledgeImageRecord
}

type knowledgeImageProgress struct {
	Total   int    `json:"total"`
	Indexed int    `json:"indexed"`
	Running bool   `json:"running"`
	Error   string `json:"error,omitempty"`
}

type imageIndexJob struct {
	id     string
	images []knowledgeImage
	stamps map[string]string
	ocr    map[string]string
	err    error
}

func (k *Knowledge) imageKey(image knowledgeImage) string {
	return hashString("image-v1\n" + k.embedding + "\n" + image.Asset + "\n" + image.context)
}

func readImageRecords(path string) map[string]knowledgeImageRecord {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	var entries map[string]knowledgeImageRecord
	if gob.NewDecoder(io.LimitReader(f, 64<<20)).Decode(&entries) != nil {
		return nil // A missing or damaged cache is rebuilt from the original.
	}
	return entries
}

func (k *Knowledge) runImageIndex(ctx context.Context, a *App) {
	defer close(k.imageDone)
	for {
		select {
		case <-ctx.Done():
			return
		case <-k.imageSync:
			err := k.syncImageIndex(ctx, a)
			k.mu.Lock()
			k.imageProgress.Running = false
			if err != nil && ctx.Err() == nil {
				k.imageProgress.Error = err.Error()
			}
			k.mu.Unlock()
		}
	}
}

func (k *Knowledge) syncImageIndex(ctx context.Context, a *App) error {
	dir := filepath.Join(k.root, "knowledge-images")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	items := a.knowledgeItems()
	k.mu.Lock()
	docs := maps.Clone(k.disk.Documents)
	previous := k.imageIndex
	k.imageProgress.Running = true
	k.imageProgress.Error = ""
	k.mu.Unlock()

	// Restore the available records for the entire library before doing
	// expensive work on new images. A restart never waits for a full rebuild.
	ready := make(map[string]knowledgeImageIndex)
	var jobs []imageIndexJob
	total, indexed := 0, 0
	for id, item := range items {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		doc := docs[id]
		if !doc.matches(item, k.embedding) {
			continue
		}
		old := previous[id].Records
		if old == nil {
			old = readImageRecords(filepath.Join(dir, hashString(id)+".gob"))
		}
		job := imageIndexJob{id: id, stamps: map[string]string{}, ocr: map[string]string{}}
		index := knowledgeImageIndex{Hash: doc.Hash, Records: map[string]knowledgeImageRecord{}}
		for _, record := range old {
			job.ocr[record.Stamp] = record.OCR
		}
		for _, image := range knowledgeItemImages(item).Images {
			if image.Asset == "" {
				continue
			}
			info, err := os.Lstat(filepath.Join(k.root, "assets", image.Asset))
			if err != nil || !info.Mode().IsRegular() {
				continue
			}
			key := k.imageKey(image)
			if job.stamps[key] != "" {
				continue
			}
			total++
			stamp := fmt.Sprintf("%s:%d:%d", image.Asset, info.Size(), info.ModTime().UnixNano())
			job.stamps[key] = stamp
			if record := old[key]; record.Stamp == stamp && len(record.Vector) > 0 {
				index.Records[key] = record
				index.Text += record.OCR + "\n"
				indexed++
			} else {
				job.images = append(job.images, image)
			}
		}
		ready[id] = index
		if len(job.images) > 0 || len(index.Records) != len(old) {
			jobs = append(jobs, job)
		}
	}
	k.mu.Lock()
	k.imageIndex = ready
	k.imageProgress.Total, k.imageProgress.Indexed = total, indexed
	k.mu.Unlock()
	sort.Slice(jobs, func(i, j int) bool { return items[jobs[i].id].Updated > items[jobs[j].id].Updated })

	// Only remove checkpoints belonging to articles that no longer exist.
	files, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	live := make(map[string]bool, len(items))
	for id := range items {
		live[hashString(id)+".gob"] = true
	}
	for _, f := range files {
		if filepath.Ext(f.Name()) == ".gob" && !live[f.Name()] {
			if err := os.Remove(filepath.Join(dir, f.Name())); err != nil {
				return err
			}
		}
	}

	// One OCR producer and one Ollama consumer overlap work on different
	// hardware. Keep the queue short and give interactive queries priority.
	ctx, cancel := context.WithCancel(ctx)
	prepared := make(chan imageIndexJob, 1)
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer close(prepared)
		for _, job := range jobs {
			if ctx.Err() != nil {
				return
			}
			job.err = k.recognizeImages(ctx, job)
			select {
			case prepared <- job:
			case <-ctx.Done():
				return
			}
		}
	}()
	defer func() { cancel(); <-done }()
	var lastErr error
	consecutiveFailures := 0
	for job := range prepared {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if len(k.imageSync) != 0 {
			return nil // Rescan changed articles first.
		}
		index := ready[job.id]
		index.Records = maps.Clone(index.Records)
		if job.err == nil {
			job.err = k.vectorizeImages(ctx, job, &index)
		}
		if job.err != nil {
			// Do not checkpoint a failed OCR batch as permanently empty.
			// Skip isolated failures but back off when the service is down.
			lastErr = job.err
			consecutiveFailures++
			if consecutiveFailures >= 3 {
				return lastErr
			}
			continue
		}
		consecutiveFailures = 0
		var buffer bytes.Buffer
		if err := gob.NewEncoder(&buffer).Encode(index.Records); err != nil {
			return err
		}
		if err := atomicWrite(dir, hashString(job.id)+".gob", buffer.Bytes()); err != nil {
			return err
		}
		k.mu.Lock()
		if current := k.disk.Documents[job.id]; current.Hash == index.Hash && !current.Updating {
			k.imageIndex[job.id] = index
			k.imageProgress.Indexed += len(job.images)
		}
		k.mu.Unlock()
	}
	return errors.Join(ctx.Err(), lastErr)
}

func (k *Knowledge) recognizeImages(ctx context.Context, job imageIndexJob) error {
	if runtime.GOOS != "darwin" {
		return nil
	}
	var paths, stamps []string
	seen := map[string]bool{}
	for _, image := range job.images {
		stamp := job.stamps[k.imageKey(image)]
		if _, ok := job.ocr[stamp]; ok || seen[stamp] {
			continue
		}
		seen[stamp] = true
		paths = append(paths, filepath.Join(k.root, "assets", image.Asset))
		stamps = append(stamps, stamp)
	}
	for len(paths) > 0 && ctx.Err() == nil {
		count := min(len(paths), 32)
		batch, cancel := context.WithTimeout(ctx, 90*time.Second)
		args := append([]string{filepath.Join("scripts", "knowledge-image-ocr.swift")}, paths[:count]...)
		out, err := exec.CommandContext(batch, "/usr/bin/swift", args...).Output()
		cancel()
		if err != nil {
			return fmt.Errorf("图片文字识别未完成，将在下次同步重试：%w", err)
		}
		scanner := bufio.NewScanner(bytes.NewReader(out))
		for i := 0; i < count; i++ {
			var text string
			if !scanner.Scan() || json.Unmarshal(scanner.Bytes(), &text) != nil {
				return errors.New("图片文字识别结果不完整，将在下次同步重试")
			}
			job.ocr[stamps[i]] = text
		}
		paths, stamps = paths[count:], stamps[count:]
	}
	return ctx.Err()
}

func (k *Knowledge) vectorizeImages(ctx context.Context, job imageIndexJob, index *knowledgeImageIndex) error {
	for len(job.images) > 0 {
		k.mu.Lock()
		busy := k.running || time.Since(k.lastQuery) < time.Second
		k.mu.Unlock()
		if busy {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(250 * time.Millisecond):
				continue
			}
		}
		count := min(2, len(job.images))
		inputs := make([]string, 0, count)
		for _, image := range job.images[:count] {
			ocr := job.ocr[job.stamps[k.imageKey(image)]]
			description := knowledgeImageText(image.context, 260)
			if ocr != "" {
				description += "\n图中文字：" + knowledgeImageText(ocr, 260)
			}
			inputs = append(inputs, description)
		}
		vectors, err := k.embedKnowledgeImages(ctx, inputs)
		if err != nil {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(time.Second):
				vectors, err = k.embedKnowledgeImages(ctx, inputs)
			}
		}
		if err != nil {
			return err
		}
		for i, image := range job.images[:count] {
			key := k.imageKey(image)
			stamp := job.stamps[key]
			text := job.ocr[stamp]
			index.Records[key] = knowledgeImageRecord{Stamp: stamp, OCR: text, Vector: vectors[i]}
			index.Text += text + "\n"
		}
		job.images = job.images[count:]
	}
	return nil
}
