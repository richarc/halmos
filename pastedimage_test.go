package main

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

func TestPastedImageNameUsesTimestamp(t *testing.T) {
	now := time.Date(2026, 10, 17, 14, 3, 5, 0, time.UTC)
	got := pastedImageName(now, "png", func(string) bool { return false })
	if got != "pasted-20261017-140305.png" {
		t.Errorf("got %q", got)
	}
}

func TestPastedImageNameSuffixesOnCollision(t *testing.T) {
	now := time.Date(2026, 10, 17, 14, 3, 5, 0, time.UTC)
	taken := map[string]bool{
		"pasted-20261017-140305.png":   true,
		"pasted-20261017-140305-2.png": true,
	}
	got := pastedImageName(now, "png", func(n string) bool { return taken[n] })
	if got != "pasted-20261017-140305-3.png" {
		t.Errorf("got %q", got)
	}
}

func TestSavePastedImageWritesBesideDocument(t *testing.T) {
	s, doc := openTracked(t, "one")
	dir := filepath.Dir(doc)
	data := []byte{0x89, 'P', 'N', 'G', 1, 2, 3}

	rel, err := s.SavePastedImage(doc, data, "png")
	if err != nil {
		t.Fatalf("SavePastedImage: %v", err)
	}
	if filepath.ToSlash(filepath.Dir(rel)) != "images" || filepath.Ext(rel) != ".png" || rel[:len("images/pasted-")] != "images/pasted-" {
		t.Errorf("rel = %q", rel)
	}
	got, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(rel)))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, data) {
		t.Errorf("bytes differ")
	}
}

func TestSavePastedImageRefusesUntitled(t *testing.T) {
	s := newTestService(t)
	if _, err := s.SavePastedImage("", []byte{1}, "png"); err == nil {
		t.Fatal("expected error for untitled document")
	}
}

// Clean turns "" into ".", so "." must not pass for the untitled document and
// write into ./images under the working folder.
func TestSavePastedImageRefusesDotWithNothingOpen(t *testing.T) {
	s := newTestService(t)
	t.Chdir(t.TempDir())
	for _, p := range []string{".", "./"} {
		if _, err := s.SavePastedImage(p, []byte{1}, "png"); !errors.Is(err, errNotChosen) {
			t.Errorf("SavePastedImage(%q): %v", p, err)
		}
	}
	if _, err := os.Stat("images"); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("an images folder was made: %v", err)
	}
}

func TestSavePastedImageRejectsUnknownExtension(t *testing.T) {
	s, doc := openTracked(t, "one")
	dir := filepath.Dir(doc)
	if _, err := s.SavePastedImage(doc, []byte{1}, "svg"); err == nil {
		t.Fatal("expected error for svg")
	}
	if _, err := os.Stat(filepath.Join(dir, "images")); err == nil {
		t.Error("images dir created despite rejection")
	}
}

func TestSavePastedImageRejectsEmptyData(t *testing.T) {
	s, doc := openTracked(t, "one")
	dir := filepath.Dir(doc)
	if _, err := s.SavePastedImage(doc, nil, "png"); err == nil {
		t.Fatal("expected error for empty data")
	}
	if _, err := os.Stat(filepath.Join(dir, "images")); err == nil {
		t.Error("images dir created despite rejection")
	}
}

func TestSavePastedImageNeverOverwritesUnderConcurrency(t *testing.T) {
	dir := t.TempDir()
	doc := filepath.Join(dir, "paper.md")
	now := time.Date(2026, 10, 17, 14, 3, 5, 0, time.UTC)
	const n = 8

	rels := make([]string, n)
	errs := make([]error, n)
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rels[i], errs[i] = savePastedImage(now, doc, []byte(fmt.Sprintf("payload-%d", i)), "png")
		}()
	}
	wg.Wait()

	seen := map[string]bool{}
	for i := 0; i < n; i++ {
		if errs[i] != nil {
			t.Fatalf("paste %d: %v", i, errs[i])
		}
		if seen[rels[i]] {
			t.Errorf("path %q returned twice", rels[i])
		}
		seen[rels[i]] = true
		got, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(rels[i])))
		if err != nil {
			t.Fatal(err)
		}
		if string(got) != fmt.Sprintf("payload-%d", i) {
			t.Errorf("%s holds %q, want payload-%d", rels[i], got, i)
		}
	}
	entries, _ := os.ReadDir(filepath.Join(dir, "images"))
	if len(entries) != n {
		t.Errorf("images/ has %d entries, want %d (temp files left behind?)", len(entries), n)
	}
}

func TestSavePastedImageFallsBackWithoutHardLinks(t *testing.T) {
	orig := linkFile
	linkFile = func(string, string) error { return &os.LinkError{Op: "link", Err: syscall.EPERM} }
	t.Cleanup(func() { linkFile = orig })

	dir := t.TempDir()
	doc := filepath.Join(dir, "paper.md")
	now := time.Date(2026, 10, 17, 14, 3, 5, 0, time.UTC)
	// Occupy the first name: the fallback must move on, never overwrite.
	if err := os.MkdirAll(filepath.Join(dir, "images"), 0o755); err != nil {
		t.Fatal(err)
	}
	first := filepath.Join(dir, "images", "pasted-20261017-140305.png")
	if err := os.WriteFile(first, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	data := []byte{0x89, 'P', 'N', 'G', 9}
	rel, err := savePastedImage(now, doc, data, "png")
	if err != nil {
		t.Fatalf("savePastedImage: %v", err)
	}
	if rel != "images/pasted-20261017-140305-2.png" {
		t.Errorf("rel = %q", rel)
	}
	got, _ := os.ReadFile(filepath.Join(dir, filepath.FromSlash(rel)))
	if !bytes.Equal(got, data) {
		t.Errorf("bytes differ")
	}
	if old, _ := os.ReadFile(first); string(old) != "old" {
		t.Errorf("existing file was overwritten")
	}
	entries, _ := os.ReadDir(filepath.Join(dir, "images"))
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".pasted.tmp") {
			t.Errorf("temp file left behind: %s", e.Name())
		}
	}
}

func TestSavePastedImageOtherDoc(t *testing.T) {
	s, _ := openTracked(t, "one")
	dir := t.TempDir()

	if _, err := s.SavePastedImage(filepath.Join(dir, "other.md"), []byte{1}, "png"); !errors.Is(err, errNotChosen) {
		t.Errorf("SavePastedImage = %v, want errNotChosen", err)
	}
	absent(t, filepath.Join(dir, "images"))
}
