package main

import (
	"encoding/json"
	"errors"
	"log"
	"os"
	"path/filepath"
	"slices"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"

	"hermes/internal/fileio"
)

// aiRecordKeeper takes each entry of the AI-use record (airecord.go) to the
// record of the document it belongs to, and holds those with nowhere to go yet.
//
// A caller that acts on the open document locks mu before it lets go of docMu,
// so that keeper work happens in the order the document changed, and does the
// file work under mu alone. Nothing here takes docMu.
type aiRecordKeeper struct {
	mu sync.Mutex
	// untitled holds the entries of a document with no path yet. pendingPath
	// is their copy on disk, kept for as long as the untitled recovery draft.
	untitled    []aiRecordEntry
	pendingPath string
	// unwritten holds, by document path, the entries that could not be
	// written. Each has been reported, and is tried again at the next save.
	unwritten map[string][]aiRecordEntry
}

func newAIRecordKeeper(pendingPath string) *aiRecordKeeper {
	return &aiRecordKeeper{pendingPath: pendingPath, unwritten: map[string][]aiRecordEntry{}}
}

// joinEntries is a and what b adds to it, in a new slice.
func joinEntries(a, b []aiRecordEntry) []aiRecordEntry {
	out := slices.Clone(a)
	for _, e := range b {
		if !slices.ContainsFunc(out, func(o aiRecordEntry) bool { return o.ID == e.ID }) {
			out = append(out, e)
		}
	}
	return out
}

// write adds fresh, and what an earlier write left over, to the record of the
// document at docPath. failed means fresh entries could not be written, which
// is to be reported. The caller holds mu.
func (k *aiRecordKeeper) write(docPath string, fresh []aiRecordEntry) (failed bool) {
	entries := joinEntries(k.unwritten[docPath], fresh)
	if err := addToAIRecord(docPath, entries); err != nil {
		log.Printf("ai: writing the AI-use record: %v", err)
		k.unwritten[docPath] = entries
		return len(fresh) > 0
	}
	delete(k.unwritten, docPath)
	return false
}

// saved follows a save of the document at from ("" for an untitled one) to to.
// The caller holds mu.
func (k *aiRecordKeeper) saved(from, to string) (failed bool) {
	if from != "" && from != to {
		if err := mergeAIRecord(from, to, false); err != nil {
			log.Printf("ai: copying the AI-use record: %v", err)
		}
		if left := k.unwritten[from]; len(left) > 0 {
			k.unwritten[to] = joinEntries(k.unwritten[to], left)
		}
	}
	fresh := k.untitled
	k.untitled = nil
	return k.write(to, fresh)
}

// move follows a document that was renamed or moved.
func (k *aiRecordKeeper) move(from, to string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if err := mergeAIRecord(from, to, true); err != nil {
		log.Printf("ai: moving the AI-use record: %v", err)
	}
	if left := k.unwritten[from]; len(left) > 0 && from != to {
		k.unwritten[to] = joinEntries(k.unwritten[to], left)
		delete(k.unwritten, from)
	}
}

// dropUntitled forgets an untitled document's entries when it is left. Their
// copy on disk stays: it goes with the draft.
func (k *aiRecordKeeper) dropUntitled() {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.untitled = nil
}

// writePending makes the copy on disk hold what is held now. With nothing held
// it is removed: any copy there belongs to a draft that is being replaced.
func (k *aiRecordKeeper) writePending() error {
	k.mu.Lock()
	defer k.mu.Unlock()
	if len(k.untitled) == 0 {
		return k.removePendingLocked()
	}
	data, err := encodeJSON(k.untitled)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(k.pendingPath), 0o700); err != nil {
		return err
	}
	// 0600, as for the draft beside it.
	return fileio.WriteFileAtomic(k.pendingPath, data, 0o600)
}

func (k *aiRecordKeeper) removePending() error {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.removePendingLocked()
}

func (k *aiRecordKeeper) removePendingLocked() error {
	if err := os.Remove(k.pendingPath); !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// restorePending takes back the copy on disk. The caller holds mu.
func (k *aiRecordKeeper) restorePending() error {
	data, err := os.ReadFile(k.pendingPath)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var entries []aiRecordEntry
	if err := json.Unmarshal(data, &entries); err != nil {
		return err
	}
	k.untitled = joinEntries(k.untitled, entries)
	return nil
}

// recordInserted records an inserted equation in the open document's record,
// or holds it until an untitled document is saved.
func (s *DocumentService) recordInserted(e aiRecordEntry) {
	s.docMu.Lock()
	docPath, emit := s.doc.path, s.emitDoc
	s.records.mu.Lock()
	s.docMu.Unlock()

	failed := false
	if docPath == "" {
		s.records.untitled = append(s.records.untitled, e)
	} else {
		failed = s.records.write(docPath, []aiRecordEntry{e})
	}
	s.records.mu.Unlock()
	if failed {
		reportRecordFailure(emit, docPath)
	}
}

// RestorePendingRecord takes back the entries of an untitled document whose
// draft is restored after a crash. The frontend calls it with the restoring,
// before the next WriteDraft, which would replace the copy.
func (s *DocumentService) RestorePendingRecord() {
	s.docMu.Lock()
	untitled := s.doc.path == ""
	s.records.mu.Lock()
	s.docMu.Unlock()
	defer s.records.mu.Unlock()
	// Held entries go into whatever is saved next, so never beside a document
	// that already has a path.
	if !untitled {
		return
	}
	if err := s.records.restorePending(); err != nil {
		log.Printf("ai: restoring the AI-use record: %v", err)
	}
}

// reportRecordFailure tells the frontend that the record of the document at
// docPath could not be written. Call it under no lock.
func reportRecordFailure(emit func(name string, data any), docPath string) {
	if emit == nil {
		emit = func(name string, data any) { application.Get().Event.Emit(name, data) }
	}
	emit("record:failed", filepath.Base(aiRecordPath(docPath)))
}
