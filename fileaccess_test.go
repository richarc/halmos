package main

import (
	"path/filepath"
	"testing"
)

func TestFileAccessGrant(t *testing.T) {
	a := newFileAccess(func() string { return "" }, func() []string { return nil }, false)
	a.grant("")
	if a.chosen("") || a.chosen(".") {
		t.Error(`grant("") granted something`)
	}
	a.grant("/a/b.md")
	for _, p := range []string{"/a/b.md", "/a/./b.md"} {
		if !a.chosen(p) {
			t.Errorf("chosen(%q) = false, want true", p)
		}
	}
	if a.chosen("/a/c.md") {
		t.Error(`chosen("/a/c.md") = true, want false`)
	}
}

func TestFileAccessRecents(t *testing.T) {
	a := newFileAccess(func() string { return "" }, func() []string { return []string{"/a/b.md"} }, false)
	if !a.chosen("/a/b.md") {
		t.Error("a recent path is not chosen")
	}
	if a.chosen("/a/c.md") {
		t.Error("a path that is not recent is chosen")
	}
}

func TestFileAccessDemo(t *testing.T) {
	a := newFileAccess(func() string { return "" }, func() []string { return nil }, true)
	if !a.chosen("/anywhere/at/all.md") {
		t.Error("demo mode: chosen = false, want true")
	}
}

func TestFileAccessOpenDoc(t *testing.T) {
	open := "/a/b.md"
	a := newFileAccess(func() string { return open }, func() []string { return nil }, false)
	for _, p := range []string{"/a/b.md", "/a/./b.md"} {
		if !a.isOpenDoc(p) {
			t.Errorf("isOpenDoc(%q) = false, want true", p)
		}
	}
	for _, p := range []string{"/a/c.md", ""} {
		if a.isOpenDoc(p) {
			t.Errorf("isOpenDoc(%q) = true, want false", p)
		}
	}
	open = ""
	if !a.isOpenDoc("") {
		t.Error(`nothing open: isOpenDoc("") = false, want true`)
	}
}

// NewDocumentService builds the record over its own open document and recents.
func TestFileAccessDocumentService(t *testing.T) {
	t.Setenv(demoEnv, "")
	dir := t.TempDir()
	s := NewDocumentService(filepath.Join(dir, "recents.json"))
	t.Cleanup(s.ForgetDocument)
	path := filepath.Join(dir, "a.md")
	writeFile(t, path, "text")
	if s.access.chosen(path) || s.access.isOpenDoc(path) {
		t.Fatal("path known before it was opened")
	}
	s.access.grant(path)
	if _, err := s.OpenPath(path); err != nil {
		t.Fatal(err)
	}
	if !s.access.isOpenDoc(path) {
		t.Error("the open document is not isOpenDoc")
	}
	// A new service has no grants, only the recents.
	again := NewDocumentService(filepath.Join(dir, "recents.json"))
	if !again.access.chosen(path) {
		t.Error("a recent document is not chosen")
	}
}
