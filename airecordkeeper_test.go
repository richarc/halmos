package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// recordService is a DocumentService on the data folder dir, its events in log.
func recordService(t *testing.T, dir string) (*DocumentService, *eventLog) {
	t.Helper()
	s := NewDocumentService(filepath.Join(dir, "recents.json"))
	log := &eventLog{}
	s.docTick = testDocTick
	s.emitDoc = log.emit
	t.Cleanup(s.ForgetDocument)
	return s, log
}

func openForRecord(t *testing.T, s *DocumentService, path string) {
	t.Helper()
	if _, err := os.Stat(path); err != nil {
		writeFile(t, path, "text")
	}
	s.access.grant(path)
	if _, err := s.OpenPath(path); err != nil {
		t.Fatal(err)
	}
}

func saveForRecord(t *testing.T, s *DocumentService, path string) {
	t.Helper()
	s.access.grant(path)
	if res, err := s.Save(path, "text", false); err != nil || res.Conflict {
		t.Fatalf("Save: %+v %v", res, err)
	}
}

func wantIDs(t *testing.T, docPath, want string) {
	t.Helper()
	if got := recordIDs(t, aiRecordPath(docPath)); got != want {
		t.Errorf("%s: ids %q, want %q", filepath.Base(docPath), got, want)
	}
}

func wantNoFile(t *testing.T, path string) {
	t.Helper()
	if _, err := os.Lstat(path); !os.IsNotExist(err) {
		t.Errorf("%s is there (%v)", filepath.Base(path), err)
	}
}

// wantFailures checks that record:failed was sent n times, naming the record.
func wantFailures(t *testing.T, log *eventLog, n int) {
	t.Helper()
	events := log.named("record:failed")
	if len(events) != n {
		t.Fatalf("record:failed %d times, want %d", len(events), n)
	}
	for _, e := range events {
		if e.data != "paper.ai.json" {
			t.Errorf("payload %v", e.data)
		}
	}
}

func draft(t *testing.T, s *DocumentService, text string) {
	t.Helper()
	if err := s.WriteDraft("", text); err != nil {
		t.Fatal(err)
	}
}

func discard(t *testing.T, s *DocumentService) {
	t.Helper()
	if err := s.DiscardDraft(""); err != nil {
		t.Fatal(err)
	}
}

func TestRecordWrittenOnInsert(t *testing.T) {
	s, log := recordService(t, t.TempDir())
	doc := filepath.Join(t.TempDir(), "paper.md")
	openForRecord(t, s, doc)
	s.recordInserted(recordEntry("a"))
	s.recordInserted(recordEntry("b"))
	wantIDs(t, doc, "a b")
	wantFailures(t, log, 0)
}

func TestRecordWaitsForFirstSave(t *testing.T) {
	// An empty document path would name a record in the working folder.
	cwd := t.TempDir()
	t.Chdir(cwd)
	s, _ := recordService(t, t.TempDir())
	doc := filepath.Join(t.TempDir(), "paper.md")
	s.recordInserted(recordEntry("a"))
	draft(t, s, "text")
	saveForRecord(t, s, doc)
	discard(t, s)
	wantIDs(t, doc, "a")
	if files, err := os.ReadDir(cwd); err != nil || len(files) != 0 {
		t.Errorf("the working folder holds %v (%v)", files, err)
	}

	// Written once: it does not follow into a second record.
	if err := os.Remove(aiRecordPath(doc)); err != nil {
		t.Fatal(err)
	}
	saveForRecord(t, s, doc)
	wantNoFile(t, aiRecordPath(doc))
}

func TestRecordSurvivesUndoAndRedo(t *testing.T) {
	data := t.TempDir()
	s, _ := recordService(t, data)
	pending := filepath.Join(data, "pending-ai-record.json")
	doc := filepath.Join(t.TempDir(), "paper.md")
	s.recordInserted(recordEntry("a"))
	draft(t, s, "text")
	if info, err := os.Stat(pending); err != nil {
		t.Error(err)
	} else if info.Mode().Perm() != 0o600 {
		t.Errorf("mode %v", info.Mode())
	}
	discard(t, s)
	wantNoFile(t, pending)
	draft(t, s, "text")
	saveForRecord(t, s, doc)
	wantIDs(t, doc, "a")
}

func TestRecordSurvivesCrash(t *testing.T) {
	data := t.TempDir()
	before, _ := recordService(t, data)
	before.recordInserted(recordEntry("a"))
	draft(t, before, "text")

	s, _ := recordService(t, data)
	doc := filepath.Join(t.TempDir(), "paper.md")
	if d, err := s.RecoverDraft(""); err != nil || !d.Found {
		t.Fatalf("draft %+v %v", d, err)
	}
	s.ForgetDocument()
	s.RestorePendingRecord()
	s.RestorePendingRecord()
	s.recordInserted(recordEntry("b"))
	saveForRecord(t, s, doc)
	wantIDs(t, doc, "a b")
}

func TestRecordDiscardedWithDraft(t *testing.T) {
	data := t.TempDir()
	before, _ := recordService(t, data)
	before.recordInserted(recordEntry("a"))
	draft(t, before, "text")

	s, _ := recordService(t, data)
	doc := filepath.Join(t.TempDir(), "paper.md")
	s.ForgetDocument()
	discard(t, s)
	s.RestorePendingRecord()
	saveForRecord(t, s, doc)
	wantNoFile(t, aiRecordPath(doc))
}

// The copy belongs to one draft: it goes when a new untitled document's draft
// replaces that one, and when there is no draft to offer.
func TestRecordCopyGoesWithItsDraft(t *testing.T) {
	data := t.TempDir()
	pending := filepath.Join(data, "pending-ai-record.json")
	before, _ := recordService(t, data)
	before.recordInserted(recordEntry("a"))
	draft(t, before, "text")

	s, _ := recordService(t, data)
	draft(t, s, "another document")
	wantNoFile(t, pending)

	draft(t, before, "text")
	if err := os.Remove(s.drafts.file("")); err != nil {
		t.Fatal(err)
	}
	if d, err := s.RecoverDraft(""); err != nil || d.Found {
		t.Fatalf("draft %+v %v", d, err)
	}
	wantNoFile(t, pending)
}

// Restoring is for the untitled document only.
func TestRecordNotRestoredIntoASavedDocument(t *testing.T) {
	data := t.TempDir()
	before, _ := recordService(t, data)
	before.recordInserted(recordEntry("a"))
	draft(t, before, "text")

	s, _ := recordService(t, data)
	doc := filepath.Join(t.TempDir(), "paper.md")
	openForRecord(t, s, doc)
	s.RestorePendingRecord()
	saveForRecord(t, s, doc)
	wantNoFile(t, aiRecordPath(doc))
}

func TestRecordSaveAs(t *testing.T) {
	s, _ := recordService(t, t.TempDir())
	dir := t.TempDir()
	doc, copied := filepath.Join(dir, "paper.md"), filepath.Join(dir, "copy.md")
	openForRecord(t, s, doc)
	s.recordInserted(recordEntry("a"))
	writeRecord(t, aiRecordPath(copied), `{"format": 1, "entries": [{"id": "x"}]}`)
	saveForRecord(t, s, copied)
	s.recordInserted(recordEntry("b"))
	wantIDs(t, copied, "x a b")
	wantIDs(t, doc, "a")
}

func TestRecordFollowsMove(t *testing.T) {
	s, log := recordService(t, t.TempDir())
	doc := filepath.Join(t.TempDir(), "paper.md")
	openForRecord(t, s, doc)
	s.recordInserted(recordEntry("a"))
	moved := filepath.Join(t.TempDir(), "moved.md")
	if err := os.Rename(doc, moved); err != nil {
		t.Fatal(err)
	}
	// The event is sent after the record has moved.
	waitFor(t, func() bool { return len(log.named("document:moved")) > 0 }, 5*time.Second)
	wantNoFile(t, aiRecordPath(doc))
	s.recordInserted(recordEntry("b"))
	wantIDs(t, moved, "a b")
}

func TestRecordFailureRetriesOnSave(t *testing.T) {
	s, log := recordService(t, t.TempDir())
	doc := filepath.Join(t.TempDir(), "paper.md")
	openForRecord(t, s, doc)
	writeRecord(t, aiRecordPath(doc), "{")
	s.recordInserted(recordEntry("a"))
	wantFailures(t, log, 1)
	saveForRecord(t, s, doc)
	wantFailures(t, log, 1)
	// Each entry is reported once.
	s.recordInserted(recordEntry("b"))
	wantFailures(t, log, 2)

	writeRecord(t, aiRecordPath(doc), `{"format": 1, "entries": [{"id": "x"}]}`)
	saveForRecord(t, s, doc)
	wantIDs(t, doc, "x a b")
	wantFailures(t, log, 2)
}

// An untitled document's entry fails for the first time at its first save.
func TestRecordFailureAtFirstSave(t *testing.T) {
	s, log := recordService(t, t.TempDir())
	doc := filepath.Join(t.TempDir(), "paper.md")
	writeRecord(t, aiRecordPath(doc), "{")
	s.recordInserted(recordEntry("a"))
	saveForRecord(t, s, doc)
	saveForRecord(t, s, doc)
	wantFailures(t, log, 1)
	if err := os.Remove(aiRecordPath(doc)); err != nil {
		t.Fatal(err)
	}
	saveForRecord(t, s, doc)
	wantIDs(t, doc, "a")
}

func TestRecordFailureSurvivesOpeningAnother(t *testing.T) {
	s, log := recordService(t, t.TempDir())
	dir := t.TempDir()
	doc, other := filepath.Join(dir, "paper.md"), filepath.Join(dir, "other.md")
	openForRecord(t, s, doc)
	writeRecord(t, aiRecordPath(doc), "{")
	s.recordInserted(recordEntry("a"))

	openForRecord(t, s, other)
	saveForRecord(t, s, other)
	wantNoFile(t, aiRecordPath(other))
	s.ForgetDocument()

	openForRecord(t, s, doc)
	if err := os.Remove(aiRecordPath(doc)); err != nil {
		t.Fatal(err)
	}
	saveForRecord(t, s, doc)
	wantIDs(t, doc, "a")
	wantFailures(t, log, 1)
}

func TestRecordFailureFollowsMove(t *testing.T) {
	s, log := recordService(t, t.TempDir())
	doc := filepath.Join(t.TempDir(), "paper.md")
	openForRecord(t, s, doc)
	writeRecord(t, aiRecordPath(doc), "{")
	s.recordInserted(recordEntry("a"))
	moved := filepath.Join(t.TempDir(), "moved.md")
	if err := os.Rename(doc, moved); err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return len(log.named("document:moved")) > 0 }, 5*time.Second)
	saveForRecord(t, s, s.openDocPath())
	wantIDs(t, moved, "a")
	if readRecord(t, aiRecordPath(doc)) != "{" {
		t.Error("the damaged record changed")
	}
	wantFailures(t, log, 1)
}

func TestRecordFailureSaveAs(t *testing.T) {
	s, log := recordService(t, t.TempDir())
	dir := t.TempDir()
	doc, copied := filepath.Join(dir, "paper.md"), filepath.Join(dir, "copy.md")
	openForRecord(t, s, doc)
	writeRecord(t, aiRecordPath(doc), "{")
	s.recordInserted(recordEntry("a"))
	saveForRecord(t, s, copied)
	wantIDs(t, copied, "a")

	// The original still waits for its own.
	openForRecord(t, s, doc)
	if err := os.Remove(aiRecordPath(doc)); err != nil {
		t.Fatal(err)
	}
	saveForRecord(t, s, doc)
	wantIDs(t, doc, "a")
	wantFailures(t, log, 1)
}

func TestRecordNotCarriedToAnotherDocument(t *testing.T) {
	for name, leave := range map[string]func(*testing.T, *DocumentService, string){
		"open": openForRecord,
		"create": func(t *testing.T, s *DocumentService, path string) {
			s.access.grant(path)
			if _, err := s.CreateDocument(path, "text", "", ""); err != nil {
				t.Fatal(err)
			}
		},
		"close": func(_ *testing.T, s *DocumentService, _ string) { s.ForgetDocument() },
	} {
		t.Run(name, func(t *testing.T) {
			data := t.TempDir()
			s, _ := recordService(t, data)
			doc := filepath.Join(t.TempDir(), "paper.md")
			s.recordInserted(recordEntry("a"))
			draft(t, s, "text")
			leave(t, s, doc)
			// The copy belongs to the draft, which is still there.
			if _, err := os.Stat(filepath.Join(data, "pending-ai-record.json")); err != nil {
				t.Error(err)
			}
			saveForRecord(t, s, doc)
			wantNoFile(t, aiRecordPath(doc))
		})
	}
}

// A new document made while another is open is not a copy of it.
func TestRecordNotCopiedToANewDocument(t *testing.T) {
	s, _ := recordService(t, t.TempDir())
	dir := t.TempDir()
	doc, created := filepath.Join(dir, "paper.md"), filepath.Join(dir, "new.md")
	openForRecord(t, s, doc)
	s.recordInserted(recordEntry("a"))
	s.access.grant(created)
	if _, err := s.CreateDocument(created, "text", "", ""); err != nil {
		t.Fatal(err)
	}
	wantNoFile(t, aiRecordPath(created))
}

// The untitled document stays open when another cannot be opened or made, or
// when it cannot be saved, so its entry stays too.
func TestRecordKeptWhenLeavingFails(t *testing.T) {
	s, _ := recordService(t, t.TempDir())
	dir := t.TempDir()
	missing, doc := filepath.Join(dir, "none", "paper.md"), filepath.Join(dir, "paper.md")
	s.access.grant(missing)
	s.recordInserted(recordEntry("a"))
	if _, err := s.OpenPath(missing); err == nil {
		t.Error("OpenPath: no error")
	}
	if _, err := s.CreateDocument(missing, "text", "", ""); err == nil {
		t.Error("CreateDocument: no error")
	}
	if _, err := s.Save(missing, "text", false); err == nil {
		t.Error("Save: no error")
	}
	saveForRecord(t, s, doc)
	wantIDs(t, doc, "a")
}

// A copy that cannot be read costs the entries, never the draft.
func TestRecordDamagedCopy(t *testing.T) {
	data := t.TempDir()
	s, _ := recordService(t, data)
	doc := filepath.Join(t.TempDir(), "paper.md")
	writeRecord(t, filepath.Join(data, "pending-ai-record.json"), "{")
	s.RestorePendingRecord()
	s.recordInserted(recordEntry("a"))
	draft(t, s, "text")
	saveForRecord(t, s, doc)
	wantIDs(t, doc, "a")
	if strings.Contains(readRecord(t, aiRecordPath(doc)), "null") {
		t.Error("an empty entry was written")
	}
}

const mendedRecord = `{"format": 1, "entries": [{"id": "x"}, {"id": "a"}]}`

// renameForRecord renames the open document and waits until Halmos has
// followed it.
func renameForRecord(t *testing.T, s *DocumentService, log *eventLog, to string) {
	t.Helper()
	before := len(log.named("document:moved"))
	if err := os.Rename(s.openDocPath(), to); err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return len(log.named("document:moved")) > before }, 5*time.Second)
}

// movedFromDamaged opens dir/paper.md, whose record is damaged, and renames it
// to dir/moved.md.
func movedFromDamaged(t *testing.T) (s *DocumentService, log *eventLog, dir, doc, moved string) {
	t.Helper()
	s, log = recordService(t, t.TempDir())
	dir = realPath(t, t.TempDir()) // as a followed move reports it
	doc, moved = filepath.Join(dir, "paper.md"), filepath.Join(dir, "moved.md")
	openForRecord(t, s, doc)
	writeRecord(t, aiRecordPath(doc), "{")
	renameForRecord(t, s, log, moved)
	return s, log, dir, doc, moved
}

func TestRecordFailedMoveRetried(t *testing.T) {
	s, log, _, doc, moved := movedFromDamaged(t)
	s.recordInserted(recordEntry("b"))
	saveForRecord(t, s, moved)
	wantIDs(t, moved, "b")
	if readRecord(t, aiRecordPath(doc)) != "{" {
		t.Error("the damaged record changed")
	}

	writeRecord(t, aiRecordPath(doc), mendedRecord)
	saveForRecord(t, s, moved)
	saveForRecord(t, s, moved)
	wantIDs(t, moved, "b x a")
	wantNoFile(t, aiRecordPath(doc))
	wantFailures(t, log, 0)
}

func TestRecordFailedCopyRetried(t *testing.T) {
	s, log := recordService(t, t.TempDir())
	dir := t.TempDir()
	doc, copied := filepath.Join(dir, "paper.md"), filepath.Join(dir, "copy.md")
	openForRecord(t, s, doc)
	s.recordInserted(recordEntry("a"))
	writeRecord(t, aiRecordPath(copied), "{")
	saveForRecord(t, s, copied) // fails the test if Save does
	saveForRecord(t, s, copied)

	writeRecord(t, aiRecordPath(copied), `{"format": 1, "entries": [{"id": "x"}]}`)
	saveForRecord(t, s, copied)
	saveForRecord(t, s, copied)
	wantIDs(t, copied, "x a")
	wantIDs(t, doc, "a")
	wantFailures(t, log, 0)
}

func TestRecordFailedMoveThenRenamedAgain(t *testing.T) {
	s, log, dir, doc, moved := movedFromDamaged(t)
	s.recordInserted(recordEntry("b"))
	again := filepath.Join(dir, "again.md")
	renameForRecord(t, s, log, again)
	writeRecord(t, aiRecordPath(doc), mendedRecord)
	saveForRecord(t, s, again)
	wantIDs(t, again, "b x a")
	wantNoFile(t, aiRecordPath(doc))
	wantNoFile(t, aiRecordPath(moved))
}

// The copy gets the entries, and the renamed document still takes the file.
func TestRecordFailedMoveThenSaveAs(t *testing.T) {
	s, _, dir, doc, moved := movedFromDamaged(t)
	copied := filepath.Join(dir, "copy.md")
	saveForRecord(t, s, copied)
	writeRecord(t, aiRecordPath(doc), mendedRecord)
	saveForRecord(t, s, copied)
	wantIDs(t, copied, "x a")
	wantIDs(t, doc, "x a")
	openForRecord(t, s, moved)
	saveForRecord(t, s, moved)
	wantIDs(t, moved, "x a")
	wantNoFile(t, aiRecordPath(doc))
}

// Saving back over the renamed document leaves it the file still to be moved.
func TestRecordFailedMoveThenSavedBack(t *testing.T) {
	s, _, dir, doc, moved := movedFromDamaged(t)
	s.recordInserted(recordEntry("b"))
	third := filepath.Join(dir, "third.md")
	saveForRecord(t, s, third)
	s.recordInserted(recordEntry("c"))
	saveForRecord(t, s, moved)
	writeRecord(t, aiRecordPath(doc), mendedRecord)
	saveForRecord(t, s, moved)
	wantIDs(t, moved, "b c x a")
	wantNoFile(t, aiRecordPath(doc))
}

// A document now at the old path keeps the record there.
func TestRecordFailedMoveLeavesAnotherDocumentsRecord(t *testing.T) {
	for name, take := range map[string]func(*testing.T, *DocumentService, string){
		"open": openForRecord,
		"save": saveForRecord,
		"create": func(t *testing.T, s *DocumentService, path string) {
			s.access.grant(path)
			if _, err := s.CreateDocument(path, "text", "", ""); err != nil {
				t.Fatal(err)
			}
		},
		"another name for it": func(t *testing.T, s *DocumentService, path string) {
			writeFile(t, path, "text")
			link := filepath.Join(t.TempDir(), "link")
			if err := os.Symlink(filepath.Dir(path), link); err != nil {
				t.Fatal(err)
			}
			openForRecord(t, s, filepath.Join(link, filepath.Base(path)))
		},
	} {
		t.Run(name, func(t *testing.T) {
			s, _, _, doc, moved := movedFromDamaged(t)
			take(t, s, doc)
			writeRecord(t, aiRecordPath(doc), mendedRecord)
			openForRecord(t, s, moved)
			saveForRecord(t, s, moved)
			wantIDs(t, moved, "x a")
			wantIDs(t, doc, "x a")
		})
	}
}

func TestRecordFailedMoveSourceGone(t *testing.T) {
	s, _, _, doc, moved := movedFromDamaged(t)
	if err := os.Remove(aiRecordPath(doc)); err != nil {
		t.Fatal(err)
	}
	saveForRecord(t, s, moved)
	writeRecord(t, aiRecordPath(doc), mendedRecord)
	saveForRecord(t, s, moved)
	wantIDs(t, doc, "x a")
	wantNoFile(t, aiRecordPath(moved))
}

// A copy still to be made follows its source to a new name.
func TestRecordFailedCopySourceMoves(t *testing.T) {
	s, log := recordService(t, t.TempDir())
	dir := realPath(t, t.TempDir())
	doc, copied := filepath.Join(dir, "paper.md"), filepath.Join(dir, "copy.md")
	openForRecord(t, s, doc)
	s.recordInserted(recordEntry("a"))
	writeRecord(t, aiRecordPath(copied), "{")
	saveForRecord(t, s, copied)

	openForRecord(t, s, doc)
	renameForRecord(t, s, log, filepath.Join(dir, "moved.md"))
	openForRecord(t, s, copied)
	if err := os.Remove(aiRecordPath(copied)); err != nil {
		t.Fatal(err)
	}
	saveForRecord(t, s, copied)
	wantIDs(t, copied, "a")
}

// A save that comes while a move is being followed finds the record moved.
func TestRecordSaveDuringMove(t *testing.T) {
	s, _ := recordService(t, t.TempDir())
	dir := realPath(t, t.TempDir())
	doc, moved, copied := filepath.Join(dir, "paper.md"), filepath.Join(dir, "moved.md"), filepath.Join(dir, "copy.md")
	openForRecord(t, s, doc)
	s.recordInserted(recordEntry("a"))

	release, done := make(chan struct{}), make(chan struct{})
	s.docMu.Lock()
	hook := s.onDocMoved
	s.onDocMoved = func(from, to string) {
		defer close(done)
		<-release
		hook(from, to)
	}
	s.docMu.Unlock()
	if err := os.Rename(doc, moved); err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return s.openDocPath() == moved }, 5*time.Second)
	saveForRecord(t, s, copied)
	close(release)
	// The save may also have come before the hook, which is then not called.
	select {
	case <-done:
	case <-time.After(time.Second):
	}
	wantIDs(t, copied, "a")
	wantIDs(t, moved, "a")
	wantNoFile(t, aiRecordPath(doc))
}
