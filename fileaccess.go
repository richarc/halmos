package main

import (
	"errors"
	"path/filepath"
	"slices"
	"sync"
)

// errNotChosen refuses a path that came from the webview and that the author
// never chose.
var errNotChosen = errors.New("Halmos did not choose that file")

// fileAccess records the paths Go itself handed to the frontend, so that a
// path coming back can be checked against them: a script running in the
// webview must not be able to name a file the author did not choose.
type fileAccess struct {
	openDoc func() string
	recents func() []string
	// A demo script names its own files, so demo mode counts every path.
	demo    bool
	mu      sync.Mutex
	granted map[string]struct{}
}

func newFileAccess(openDoc func() string, recents func() []string, demo bool) *fileAccess {
	return &fileAccess{openDoc: openDoc, recents: recents, demo: demo, granted: map[string]struct{}{}}
}

// grant records a path Go handed out. An empty path grants nothing.
func (a *fileAccess) grant(path string) {
	if path == "" {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	a.granted[filepath.Clean(path)] = struct{}{}
}

// chosen reports whether path was granted or is a recent document.
func (a *fileAccess) chosen(path string) bool {
	if a.demo {
		return true
	}
	path = filepath.Clean(path)
	a.mu.Lock()
	_, ok := a.granted[path]
	a.mu.Unlock()
	return ok || slices.ContainsFunc(a.recents(), func(r string) bool { return filepath.Clean(r) == path })
}

// isOpenDoc reports whether path is the open document. With nothing open,
// only the empty path matches.
func (a *fileAccess) isOpenDoc(path string) bool {
	// Clean turns "" into ".", on both sides alike.
	return filepath.Clean(path) == filepath.Clean(a.openDoc())
}
