package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"hermes/internal/fileio"
)

const maxRecents = 10

// A pasted or imported table is inlined into the document, so an enormous file
// would produce an unusable paper rather than a chart. Refuse early and say so.
const maxDataFileBytes = 10 << 20 // 10 MB

type Document struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

type DocumentService struct {
	recentsPath string
	settings    *settingsStore
	drafts      *draftStore
	access      *fileAccess
	// The AI-use record's entries on their way to a file. See
	// airecordkeeper.go for its place after docMu.
	records     *aiRecordKeeper
	dirty       atomic.Bool
	builderOpen atomic.Bool
	// Set by Quit: the user has already answered the unsaved-changes dialog
	// (or a demo is quitting), so shouldQuit lets the quit through.
	approved atomic.Bool
	window   *application.WebviewWindow
	// Notified whenever the recents list changes (add or clear), so the
	// native Open Recent menu can be rebuilt. Set once during startup.
	onRecentsChanged func()
	// Notified when the open document's citation style changes, so the
	// Format → Citation Style ticks can be rebuilt. Set once during startup.
	onCitationStyleChanged func()
	// The open document's `csl:` value ("apa" when it has none), as last
	// reported by the frontend. Guarded by styleMu: SetCitationStyle runs on a
	// binding goroutine and installMenu reads it on the main thread.
	styleMu       sync.Mutex
	citationStyle string
	// Brings the window back to the front. Set once during startup; nil in
	// tests, where there is no window. See PickCitations for why it exists.
	onRefocus func()
	// Hides the window and tells the frontend the document is closed. Set
	// once during startup; nil in tests. See CloseWindow.
	closeWindow func()
	// A file macOS asked us to open before the frontend was listening.
	launch launchFiles
	// Serialises the read-modify-write of the recents file.
	recentsMu sync.Mutex
	// The open document, against which Save checks the file on disk.
	// See docstate.go.
	docMu sync.Mutex
	doc   trackedDoc
	// The document watcher's poll interval and event emitter, injectable
	// for tests; a nil emitDoc emits through Wails. onDocMoved is called,
	// under no lock, before document:moved is emitted. See docwatch.go.
	docTick        time.Duration
	emitDoc        func(name string, data any)
	onDocMoved     func(from, to string)
	watchTick      time.Duration
	emitBibChanged func()
	watchMu        sync.Mutex
	watchCancel    context.CancelFunc
	// The bibliography as ReadBibliography last returned it: the resolved
	// path and the version of its content. The watcher starts from this,
	// not from the file as it is when the watch begins. Guarded by watchMu.
	bibReadPath, bibReadVersion string
	caywBase                    string
	// The app's version, for the start screen. Injectable for tests.
	version func() string
}

func NewDocumentService(recentsPath string) *DocumentService {
	dataDir := filepath.Dir(recentsPath)
	s := &DocumentService{
		recentsPath: recentsPath,
		settings:    newSettingsStore(filepath.Join(dataDir, "settings.json")),
		drafts:      newDraftStore(filepath.Join(dataDir, "drafts")),
		records:     newAIRecordKeeper(filepath.Join(dataDir, "pending-ai-record.json")),
		watchTick:   2 * time.Second,
		docTick:     time.Second,
		caywBase:    "http://127.0.0.1:23119",
		version:     appVersion,
	}
	s.access = newFileAccess(s.openDocPath, s.readRecents, os.Getenv(demoEnv) != "")
	s.drafts.prune(time.Now())
	s.onDocMoved = func(from, to string) {
		_ = s.drafts.move(from, to)
		s.records.move(from, to)
		s.moveRecent(from, to)
	}
	return s
}

// OpenPath reads a document the author chose: one Go handed out (the open
// panel, Finder, the tutorial) or a recent one (see fileaccess.go).
func (s *DocumentService) OpenPath(path string) (Document, error) {
	if !s.access.chosen(path) {
		return Document{}, fileError(errNotChosen, path)
	}
	// Read the path that was checked, as Save writes it.
	path = filepath.Clean(path)
	data, err := os.ReadFile(path)
	if err != nil {
		return Document{}, fileError(err, path)
	}
	s.docMu.Lock()
	s.trackDocument(path, data)
	s.records.dropUntitled()
	s.docMu.Unlock()
	s.addRecent(path)
	return Document{Path: path, Content: string(data)}, nil
}

// Save writes content to path, which must be the open document or one the
// author chose (see fileaccess.go). When path is the tracked document and
// overwrite is false, it first reads the file, and if another program has
// changed it since the editor last matched it, returns a conflict without
// writing. A missing file is not a conflict: saving recreates it. Any other
// read error is returned rather than written over unchecked.
//
// The AI-use record follows the document, and never makes a save fail.
func (s *DocumentService) Save(path, content string, overwrite bool) (SaveResult, error) {
	s.docMu.Lock()
	from := s.doc.path
	res, err := s.saveLocked(path, content, overwrite)
	if err != nil || res.Conflict {
		s.docMu.Unlock()
		return res, err
	}
	to, emit := s.doc.path, s.emitDoc
	s.records.mu.Lock()
	s.docMu.Unlock()
	failed := s.records.saved(from, to)
	s.records.mu.Unlock()
	if failed {
		reportRecordFailure(emit, to)
	}
	return res, nil
}

// saveLocked is Save without the AI-use record. The caller holds docMu.
func (s *DocumentService) saveLocked(path, content string, overwrite bool) (SaveResult, error) {
	// Not isOpenDoc: that takes docMu.
	open := s.doc.path != "" && filepath.Clean(path) == filepath.Clean(s.doc.path)
	if !open && !s.access.chosen(path) {
		return SaveResult{}, fileError(errNotChosen, path)
	}
	// Write the path that was checked: left uncleaned, a ".." after a
	// symlinked folder would lead somewhere else.
	path = filepath.Clean(path)
	if !overwrite && open {
		disk, err := os.ReadFile(path)
		switch {
		case err == nil:
			if contentVersion(disk) != s.doc.base {
				return SaveResult{Conflict: true}, nil
			}
		case !errors.Is(err, os.ErrNotExist):
			return SaveResult{}, fileError(err, path)
		}
	}
	if err := fileio.WriteFileAtomic(path, []byte(content), 0o644); err != nil {
		return SaveResult{}, fileError(err, path)
	}
	s.trackDocument(path, []byte(content))
	_ = s.drafts.markSaved(path, contentVersion([]byte(content)))
	s.addRecent(path)
	s.dirty.Store(false)
	return SaveResult{}, nil
}

// RecentFiles takes no lock: the list is written atomically, so a concurrent
// update is either fully visible or not visible at all — there is no partial
// state on disk to read. Only the read-modify-write in addRecent needs
// serialising, and it uses readRecents directly to avoid re-entering the lock.
func (s *DocumentService) RecentFiles() []string {
	return s.readRecents()
}

// WelcomeInfo is what the start screen shows besides the recent files.
type WelcomeInfo struct {
	// Version is the bundle's version, "" for an unbundled build.
	Version string `json:"version"`
	// Home lets the screen shorten folders under it to ~. "" if unknown.
	Home string `json:"home"`
}

func (s *DocumentService) WelcomeInfo() WelcomeInfo {
	home, err := os.UserHomeDir()
	if err != nil {
		home = ""
	}
	return WelcomeInfo{Version: s.version(), Home: home}
}

func (s *DocumentService) readRecents() []string {
	data, err := os.ReadFile(s.recentsPath)
	if err != nil {
		return []string{}
	}
	var recents []string
	if err := json.Unmarshal(data, &recents); err != nil {
		return []string{}
	}
	return recents
}

func (s *DocumentService) SetDirty(dirty bool) {
	s.dirty.Store(dirty)
}

func (s *DocumentService) IsDirty() bool {
	return s.dirty.Load()
}

// SetBuilderOpen is told whether the chart or table builder is open. Its work
// is not in the document until committed, so a close or quit with a builder
// open asks first, as one with unsaved changes does.
func (s *DocumentService) SetBuilderOpen(open bool) {
	s.builderOpen.Store(open)
}

// mustAsk is whether a close or quit goes through the frontend's confirm
// (close:confirm) rather than straight ahead.
func (s *DocumentService) mustAsk() bool {
	return s.dirty.Load() || s.builderOpen.Load()
}

// WriteDraft, DiscardDraft and RecoverDraft are the recovery-draft bindings.
// The frontend decides *when* (lib/recoveryDraft.ts: debounced while dirty,
// discarded on the dirty-to-clean transition); the store decides whether a
// draft is still worth offering. See recovery.go.
//
// The untitled draft has a copy of its AI-use record entries beside it, which
// is written first, so that a crash cannot leave the text without them, and
// goes when the draft does. A problem with it is logged: the draft matters more.
func (s *DocumentService) WriteDraft(docPath, content string) error {
	if docPath == "" {
		if err := s.records.writePending(); err != nil {
			log.Printf("ai: keeping the AI-use record with the draft: %v", err)
		}
	}
	base := ""
	s.docMu.Lock()
	if docPath != "" && docPath == s.doc.path {
		base = s.doc.base
	}
	s.docMu.Unlock()
	return s.drafts.write(docPath, content, base)
}

func (s *DocumentService) DiscardDraft(docPath string) error {
	err := s.drafts.discard(docPath)
	if err == nil && docPath == "" {
		s.dropPendingRecord()
	}
	return err
}

func (s *DocumentService) RecoverDraft(docPath string) (Draft, error) {
	draft, err := s.drafts.find(docPath)
	if err == nil && !draft.Found && docPath == "" {
		s.dropPendingRecord()
	}
	return draft, err
}

func (s *DocumentService) dropPendingRecord() {
	if err := s.records.removePending(); err != nil {
		log.Printf("ai: removing the draft's AI-use record: %v", err)
	}
}

func (s *DocumentService) Open() (Document, error) {
	path, err := application.Get().Dialog.OpenFile().
		SetTitle("Open Markdown File").
		AddFilter("Markdown files", "*.md;*.markdown").
		PromptForSingleSelection()
	if err != nil || path == "" {
		return Document{}, err
	}
	s.access.grant(path)
	return s.OpenPath(path)
}

// ImportData opens a native picker for a delimited data file and returns its
// contents. The reading half is split into readDataFile so it stays testable,
// the same way ReadBibliography is testable while Open is not.
//
// docPath is the open document's, "" for an untitled one: the panel starts
// in its folder, where a document's data usually sits (the tutorial's
// rainfall.csv). Any file can still be picked.
func (s *DocumentService) ImportData(docPath string) (string, error) {
	dialog := application.Get().Dialog.OpenFile().
		SetTitle("Import Data").
		AddFilter("Data files", "*.csv;*.tsv;*.txt")
	if docPath != "" {
		dialog.SetDirectory(filepath.Dir(docPath))
	}
	path, err := dialog.PromptForSingleSelection()
	if err != nil || path == "" {
		return "", err
	}
	return readDataFile(path)
}

func readDataFile(path string) (string, error) {
	info, err := os.Stat(path)
	if err != nil {
		return "", fileError(err, path)
	}
	if info.Size() > maxDataFileBytes {
		return "", fmt.Errorf("that file is %d MB; the limit is %d MB because the data is stored in the document",
			info.Size()>>20, maxDataFileBytes>>20)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", fileError(err, path)
	}
	return string(b), nil
}

func (s *DocumentService) SaveAs(content string) (string, error) {
	path, err := application.Get().Dialog.SaveFile().
		SetMessage("Save Markdown File").
		SetFilename("untitled.md").
		PromptForSingleSelection()
	if err != nil || path == "" {
		return "", err
	}
	s.access.grant(path)
	// The save panel has already asked about replacing an existing file.
	if _, err := s.Save(path, content, true); err != nil {
		return "", err
	}
	return path, nil
}

// ChooseNewDocumentPath asks where a new document should live. It is the
// first half of File → New…: the frontend needs the chosen name before it can
// compose the document, because the live `bibliography:` key names a `.bib`
// after the document's own stem. Empty when the panel is cancelled.
//
// The panel's own "Replace?" prompt is what guards an existing `.md`; nothing
// here checks for one.
func (s *DocumentService) ChooseNewDocumentPath() (string, error) {
	path, err := application.Get().Dialog.SaveFile().
		SetMessage("New Markdown Document").
		SetFilename("untitled.md").
		PromptForSingleSelection()
	if err != nil {
		return "", err
	}
	s.access.grant(path)
	return path, nil
}

// ChooseBibliography is the open panel behind "an existing file" in the New
// Document flow. It returns "" when the author cancels, so the caller can
// tell a cancel from an error, as ChooseNewDocumentPath does.
func (s *DocumentService) ChooseBibliography() (string, error) {
	return application.Get().Dialog.OpenFile().
		SetTitle("Choose Bibliography").
		AddFilter("BibTeX files", "*.bib").
		PromptForSingleSelection()
}

// ChooseCitationStyle is the open panel behind Format → Citation Style →
// Other Style File…. It returns "" when the author cancels.
func (s *DocumentService) ChooseCitationStyle() (string, error) {
	return application.Get().Dialog.OpenFile().
		SetTitle("Choose Citation Style").
		AddFilter("CSL styles", "*.csl").
		PromptForSingleSelection()
}

// SetCitationStyle records the open document's `csl:` value (the frontend
// sends "apa" when there is none) so the menu can tick it. The menu is only
// rebuilt on a real change.
func (s *DocumentService) SetCitationStyle(csl string) {
	s.styleMu.Lock()
	changed := s.citationStyle != csl
	s.citationStyle = csl
	s.styleMu.Unlock()
	if changed {
		s.rebuildStyleMenu()
	}
}

// rebuildStyleMenu asks for the menu to be rebuilt so the ticks match the
// stored style. Menu clicks call it unconditionally: a checkbox flips itself
// when clicked, so without a rebuild a click on the ticked item leaves it
// unticked.
func (s *DocumentService) rebuildStyleMenu() {
	if s.onCitationStyleChanged != nil {
		s.onCitationStyleChanged()
	}
}

// currentCitationStyle is what the menu ticks; "apa" until the frontend says
// otherwise, because that is the formatter's default.
func (s *DocumentService) currentCitationStyle() string {
	s.styleMu.Lock()
	defer s.styleMu.Unlock()
	if s.citationStyle == "" {
		return "apa"
	}
	return s.citationStyle
}

// CreateDocument is the second half: it writes the document, and — when
// bibName is set — a bibliography beside it, resolved the same way a
// `bibliography:` key is. A bibliography that already exists is left exactly
// as it is: a library beside the chosen name is what the author wants to
// point at, not something to replace with a seed. Only bibContent's write is
// conditional; the document itself is always written, since the save panel
// has already confirmed any replacement.
//
// path must be one the author chose. A bibliography is only ever written in
// the document's own folder, under a plain `.bib` name; a bibName leading
// elsewhere may only point, with no seed, at a file that is already there.
//
// Split from the dialog so it is testable without one, the same reason
// feedbackURL and closeRequest are separate from what calls them.
func (s *DocumentService) CreateDocument(path, content, bibName, bibContent string) (Document, error) {
	if !s.access.chosen(path) {
		return Document{}, fileError(errNotChosen, path)
	}
	path = filepath.Clean(path)
	if bibName != "" {
		bibPath := resolveAgainstDoc(bibName, path)
		if !mayNameBibliography(bibName, bibPath, bibContent) {
			return Document{}, fileError(errNotChosen, bibPath)
		}
		if _, err := os.Stat(bibPath); os.IsNotExist(err) {
			if err := fileio.WriteFileAtomic(bibPath, []byte(bibContent), 0o644); err != nil {
				return Document{}, fileError(fmt.Errorf("creating bibliography: %w", err), bibPath)
			}
		} else if err != nil {
			return Document{}, fileError(fmt.Errorf("checking for bibliography: %w", err), bibPath)
		}
	}
	// Not Save: a new document takes no record from the one it replaces.
	s.docMu.Lock()
	defer s.docMu.Unlock()
	if _, err := s.saveLocked(path, content, true); err != nil {
		return Document{}, err
	}
	s.records.dropUntitled()
	return Document{Path: path, Content: content}, nil
}

// mayNameBibliography reports whether CreateDocument accepts bibName, which
// resolves to bibPath. A library the author keeps in another folder has no
// seed and already exists, so nothing is written for it.
func mayNameBibliography(bibName, bibPath, seed string) bool {
	if !strings.EqualFold(filepath.Ext(bibName), ".bib") {
		return false
	}
	if bibName == filepath.Base(bibName) {
		return true
	}
	info, err := os.Stat(bibPath)
	return seed == "" && err == nil && info.Mode().IsRegular()
}

// paperPoints returns a paper's width and height in PostScript points, which
// is the unit NSPrintInfo works in. An unknown name falls back to A4 rather
// than to a zero-sized page.
func paperPoints(size string, landscape bool) (float64, float64) {
	w, h := 595.28, 841.89 // A4
	if size == "letter" {
		w, h = 612, 792
	}
	if landscape {
		return h, w
	}
	return w, h
}

// paperPWGName is the PWG paper name matching paperPoints' dimensions. It is
// set on NSPrintInfo alongside the size, because setting the size alone leaves
// the default printer's inherited name in place and some AppKit paths
// re-derive the size from the name. Unknown names fall back to A4, in step
// with paperPoints, so the pair can never name one paper and measure another.
func paperPWGName(size string) string {
	if size == "letter" {
		return "na-letter"
	}
	return "iso-a4"
}

// pdfExportFilename is the name the save dialog offers: the document's own
// name with a .pdf extension. An unsaved document has no path, so it gets the
// same placeholder Save As uses.
func pdfExportFilename(docPath string) string {
	if docPath == "" {
		return "untitled.pdf"
	}
	base := filepath.Base(docPath)
	return strings.TrimSuffix(base, filepath.Ext(base)) + ".pdf"
}

// ExportPDF asks for a destination and renders the document there with no
// print panel. The panel is deliberately not used: paper size is a setting
// now, because the preview draws the sheet at that size, and the panel's own
// paper picker would be a second source of truth for the same fact — a user
// who changed it there would get a PDF whose measure did not match the sheet
// they wrote against.
//
// furniture is the running header and footer from the document's frontmatter
// (lib/pageFurniture.ts); empty templates draw nothing. outline is the
// bookmarks and the Title and Author properties (lib/pdfOutline.ts), added
// after rendering, off the main thread (pdfexport.go); this returns once the
// export has started.
func (s *DocumentService) ExportPDF(docPath string, furniture PageFurniture, outline PDFOutline) error {
	if s.window == nil {
		return nil
	}
	path, err := application.Get().Dialog.SaveFile().
		SetMessage("Export PDF").
		SetFilename(pdfExportFilename(docPath)).
		PromptForSingleSelection()
	if err != nil || path == "" {
		return err
	}
	set := s.settings.get()
	landscape := set.PrintOrientation == "landscape"
	w, h := paperPoints(set.PaperSize, landscape)
	id := pending.add(outline)
	if !exportPDF(s.window.NativeWindow(), path, paperPWGName(set.PaperSize), landscape, w, h, furniture.normalised(), set.BodyFont, id) {
		pending.take(id)
		return fmt.Errorf("could not export the PDF")
	}
	return nil
}

// PrintDocument opens the system print panel. Picking a printer and a tray is
// a job the panel is genuinely good at; picking paper is not, which is why
// Export PDF does not go through here.
func (s *DocumentService) PrintDocument() {
	if s.window == nil {
		return
	}
	if !printWithOrientation(s.window.NativeWindow(), s.settings.get().PrintOrientation == "landscape") {
		// Fallback: Wails' built-in print (hardcodes landscape upstream).
		_ = s.window.Print()
	}
}

// Quit is what runs after the user resolves the unsaved-changes dialog, and
// for a demo's quit step. Wails' Quit goes through applicationShouldTerminate
// and so through shouldQuit; approving first keeps it from asking again.
func (s *DocumentService) Quit() {
	s.approveQuit()
	application.Get().Quit()
}

func (s *DocumentService) approveQuit()       { s.approved.Store(true) }
func (s *DocumentService) quitApproved() bool { return s.approved.Load() }

// TakeLaunchFile returns the file Hermes was launched to open ("" if none) and
// marks the frontend ready, so later requests arrive as file:open events. The
// frontend calls it once, after subscribing to file:open. See launchfiles.go.
func (s *DocumentService) TakeLaunchFile() string {
	return s.launch.take()
}

// CloseWindow is what runs after the user resolves the unsaved-changes dialog
// raised by the close button. It hides the window rather than quitting, so the
// app stays in the Dock (#17); a clean close takes the same path from main.go.
// ShowLicences opens the bundle's licences folder in Finder, for the
// Acknowledgements page. Unbundled there is no folder, and the error says so.
// OpenFile, not OpenURL: the bundle name has a space (see CLAUDE.md).
func (s *DocumentService) ShowLicences() error {
	dir, err := licencesFolder(resourcePath)
	if err != nil {
		return fmt.Errorf("the licence files are only in the packaged app: %w", err)
	}
	return application.Get().Browser.OpenFile(dir)
}

func (s *DocumentService) CloseWindow() {
	if s.closeWindow != nil {
		s.closeWindow()
	}
}

func (s *DocumentService) ClearRecents() {
	s.recentsMu.Lock()
	_ = os.Remove(s.recentsPath)
	s.recentsMu.Unlock()
	s.notifyRecentsChanged()
}

// addRecent moves path to the front of the list. The read-modify-write is
// serialised because Wails runs each binding call on its own goroutine: two
// overlapping saves would otherwise both read the old list and the second
// write would discard the first one's entry.
func (s *DocumentService) addRecent(path string) {
	s.recentsMu.Lock()
	err := s.storeRecentLocked(path)
	s.recentsMu.Unlock()
	if err != nil {
		return
	}
	s.notifyRecentsChanged()
}

// moveRecent replaces from with to at the front of the list, after the open
// document was moved, in one read-modify-write and one notification.
func (s *DocumentService) moveRecent(from, to string) {
	s.recentsMu.Lock()
	recents := slices.DeleteFunc(s.readRecents(), func(p string) bool { return p == from })
	err := s.writeRecentsLocked(withRecent(recents, to))
	s.recentsMu.Unlock()
	if err != nil {
		return
	}
	s.notifyRecentsChanged()
}

func (s *DocumentService) storeRecentLocked(path string) error {
	return s.writeRecentsLocked(withRecent(s.readRecents(), path))
}

// withRecent moves path to the front of recents, capped at maxRecents.
func withRecent(recents []string, path string) []string {
	recents = slices.DeleteFunc(recents, func(p string) bool { return p == path })
	recents = slices.Insert(recents, 0, path)
	return recents[:min(len(recents), maxRecents)]
}

func (s *DocumentService) writeRecentsLocked(recents []string) error {
	if err := os.MkdirAll(filepath.Dir(s.recentsPath), 0o755); err != nil {
		return err
	}
	data, err := json.Marshal(recents)
	if err != nil {
		return err
	}
	return fileio.WriteFileAtomic(s.recentsPath, data, 0o644)
}

func (s *DocumentService) notifyRecentsChanged() {
	if s.onRecentsChanged != nil {
		s.onRecentsChanged()
	}
}

func (s *DocumentService) refocusWindow() {
	if s.onRefocus != nil {
		s.onRefocus()
	}
}

// resolveAgainstDoc resolves a path named inside a document — a bibliography
// or an image — against the document's own location. Package-level rather than
// a method because it never touched the receiver and the local-image route
// needs the same rule; one copy is the point, so the two cannot diverge.
func resolveAgainstDoc(path, docPath string) string {
	if filepath.IsAbs(path) {
		return path
	}
	return filepath.Join(filepath.Dir(docPath), path)
}

var errNotBibliography = errors.New("not a bibliography file")

// bibliographyFile refuses anything but a .bib file, by the name asked for
// and by the file a symlink leads to, as localImageFile does for images: the
// path comes from a document, and a document can come from anyone. A missing
// file returns the os error, which the frontend reads as no bibliography yet.
func bibliographyFile(resolved string) error {
	isBib := func(p string) bool { return strings.EqualFold(filepath.Ext(p), ".bib") }
	if !isBib(resolved) {
		return errNotBibliography
	}
	target, err := filepath.EvalSymlinks(resolved)
	if err != nil {
		return err
	}
	if !isBib(target) {
		return errNotBibliography
	}
	return nil
}

// ReadBibliography reads a .bib the document at docPath names. docPath must
// be the open document (readsBeside), or the file reads as missing.
func (s *DocumentService) ReadBibliography(path, docPath string) (string, error) {
	resolved := resolveAgainstDoc(path, docPath)
	if !s.access.readsBeside(docPath) {
		return "", fileError(os.ErrNotExist, resolved)
	}
	if err := bibliographyFile(resolved); err != nil {
		return "", fileError(err, resolved)
	}
	data, err := os.ReadFile(resolved)
	if err != nil {
		return "", fileError(err, resolved)
	}
	s.watchMu.Lock()
	s.bibReadPath, s.bibReadVersion = resolved, contentVersion(data)
	s.watchMu.Unlock()
	return string(data), nil
}

// WatchBibliography (re)arms the single bibliography watcher. An empty path,
// or a docPath that is not the open document, stops watching. The goroutine
// polls mtime+size and notifies on change; a missing file keeps polling and
// notifies when it appears.
func (s *DocumentService) WatchBibliography(path, docPath string) {
	// Before watchMu: readsBeside takes docMu.
	beside := s.access.readsBeside(docPath)
	s.watchMu.Lock()
	defer s.watchMu.Unlock()
	if s.watchCancel != nil {
		s.watchCancel()
		s.watchCancel = nil
	}
	if path == "" || !beside {
		return
	}
	resolved := resolveAgainstDoc(path, docPath)
	ctx, cancel := context.WithCancel(context.Background())
	s.watchCancel = cancel

	var readVersion string
	if s.bibReadPath == resolved {
		readVersion = s.bibReadVersion
	}

	notify := s.emitBibChanged
	if notify == nil {
		notify = func() { application.Get().Event.Emit("bib:changed") }
	}

	// The stat says when to look; the content says whether to emit. Zotero's
	// "Keep updated" export rewrites the file often, and each bib:changed
	// re-parses and re-formats the whole bibliography in the editor, so a
	// rewrite with the same bytes is not a change. The last version is kept
	// across a file that goes missing, so one that comes back unchanged is
	// not a change either.
	go func() {
		var lastMod time.Time
		var lastSize int64
		var lastVersion string
		known := false
		if info, err := os.Stat(resolved); err == nil {
			lastMod, lastSize, known = info.ModTime(), info.Size(), true
			if b, err := os.ReadFile(resolved); err == nil {
				lastVersion = contentVersion(b)
			}
		}
		// The editor read the file before it asked for this watch, and a
		// large library can take seconds to format in between. A rewrite in
		// that gap is a change the editor has not seen.
		if readVersion != "" && lastVersion != "" && readVersion != lastVersion {
			notify()
		}
		ticker := time.NewTicker(s.watchTick)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				info, err := os.Stat(resolved)
				if err != nil {
					known = false
					continue
				}
				if !known || !info.ModTime().Equal(lastMod) || info.Size() != lastSize {
					b, err := os.ReadFile(resolved)
					if err != nil {
						continue // looked at again on the next tick
					}
					lastMod, lastSize, known = info.ModTime(), info.Size(), true
					if v := contentVersion(b); v != lastVersion {
						lastVersion = v
						notify()
					}
				}
			}
		}
	}()
}
