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
	// unmerged holds, by document path, the records that could not be copied or
	// moved to that document's. They are tried again at its next save.
	unmerged map[string][]recordMerge
}

// recordMerge is a merge still to be made from the record of the document at
// from, which is removed afterwards if move is set.
type recordMerge struct {
	from string
	move bool
}

func newAIRecordKeeper(pendingPath string) *aiRecordKeeper {
	return &aiRecordKeeper{
		pendingPath: pendingPath,
		unwritten:   map[string][]aiRecordEntry{},
		unmerged:    map[string][]recordMerge{},
	}
}

// sameRecord reports whether the documents at a and b have one record between
// them, by name or because the two paths lead to one file.
func sameRecord(a, b string) bool {
	return aiRecordPath(a) == aiRecordPath(b) || samePlace(a, b) || samePlace(aiRecordPath(a), aiRecordPath(b))
}

func samePlace(a, b string) bool {
	ai, errA := os.Stat(a)
	bi, errB := os.Stat(b)
	return errA == nil && errB == nil && os.SameFile(ai, bi)
}

// remember keeps a merge into the record of the document at to for later. A
// move already waiting for the same source stays a move.
func (k *aiRecordKeeper) remember(to string, m recordMerge) {
	others := slices.DeleteFunc(k.unmerged[to], func(o recordMerge) bool {
		if o.from != m.from {
			return false
		}
		m.move = m.move || o.move
		return true
	})
	k.unmerged[to] = append(others, m)
}

// claim is told that docPath is now the open document's. Its record is no
// longer another document's to take away, only to copy.
func (k *aiRecordKeeper) claim(docPath string) {
	for to, merges := range k.unmerged {
		for i, m := range merges {
			if to != docPath && m.move && sameRecord(m.from, docPath) {
				merges[i].move = false
			}
		}
	}
}

// merge makes a merge, or remembers it when it fails. One whose source has
// gone counts as made.
func (k *aiRecordKeeper) merge(to string, m recordMerge) {
	if err := mergeAIRecord(m.from, to, m.move); err != nil {
		log.Printf("ai: copying or moving the AI-use record: %v", err)
		k.remember(to, m)
		return
	}
	if !m.move {
		return
	}
	// What others still wait for from there is now here.
	for _, merges := range k.unmerged {
		for i := range merges {
			if merges[i].from == m.from {
				merges[i].from = to
			}
		}
	}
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
	k.claim(to)
	if from != "" && from != to {
		// The copy lacks what from's record still waits for, too.
		for _, m := range k.unmerged[from] {
			k.remember(to, recordMerge{from: m.from})
		}
		k.remember(to, recordMerge{from: from})
		if left := k.unwritten[from]; len(left) > 0 {
			k.unwritten[to] = joinEntries(k.unwritten[to], left)
		}
	}
	merges := k.unmerged[to]
	delete(k.unmerged, to)
	for _, m := range merges {
		k.merge(to, m)
	}
	fresh := k.untitled
	k.untitled = nil
	return k.write(to, fresh)
}

// moved follows a document that was renamed or moved. The caller holds mu.
func (k *aiRecordKeeper) moved(from, to string) {
	k.claim(to)
	merges := k.unmerged[from]
	delete(k.unmerged, from)
	for _, m := range merges {
		k.remember(to, m)
	}
	k.merge(to, recordMerge{from: from, move: true})
	if left := k.unwritten[from]; len(left) > 0 {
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

// opened follows the opening or making of the document at docPath.
func (k *aiRecordKeeper) opened(docPath string) {
	k.dropUntitled()
	k.mu.Lock()
	defer k.mu.Unlock()
	k.claim(docPath)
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
