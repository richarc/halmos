package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"sync"

	"hermes/internal/fileio"
)

// Settings holds every persisted user preference in one value. Adding a
// preference means adding a field with a json tag, a default in
// defaultSettings, and a clamp in normalise — persistence, change
// notification, the menu rebuild, and the frontend binding all follow with no
// further wiring.
type Settings struct {
	PrintOrientation string `json:"printOrientation"`
	SyncScrolling    bool   `json:"syncScrolling"`
	Theme            string `json:"theme"`
	FigureAlignment  string `json:"figureAlignment"`
	ChartWidth       string `json:"chartWidth"`
	PaperSize        string `json:"paperSize"`
	ShowOutline      bool   `json:"showOutline"`
	// Writes a recovery draft while the document is dirty. See recovery.go.
	AutoSave bool `json:"autoSave"`
	// Whether Hermes may fetch the version feed: "unasked" until the first
	// launch has put the question, then "on" or "off". See update.go.
	UpdateCheck string `json:"updateCheck"`
	// Native spell checking on the document's prose. Applied by the
	// frontend as the editor's spellcheck attribute; WebKit's own
	// continuous-checking flag is registered on in spellcheck_darwin.go.
	SpellCheck bool `json:"spellCheck"`
	// Body typeface of the document, by key. The CSS stacks live in
	// frontend/src/lib/bodyFont.ts; menu_test.go keeps the two key lists equal.
	BodyFont string `json:"bodyFont"`
	// Whether a published article keeps the document's contents list. The
	// article page draws an outline of its own. Set in the Publish dialog.
	PublishContents bool `json:"publishContents"`
	// AI mode: "unasked" until the question has been put, then "on" or
	// "off". "on" with no stored key counts as off. See aikeystore.go.
	AIMode string `json:"aiMode"`
}

// bodyFonts is the View → Body Font menu, in display order.
var bodyFonts = []struct{ label, value string }{
	{"New York", "new-york"},
	{"Charter", "charter"},
	{"Iowan Old Style", "iowan"},
	{"Palatino", "palatino"},
	{"Georgia", "georgia"},
	{"System Sans", "system-sans"},
}

var bodyFontValues = func() []string {
	v := make([]string, len(bodyFonts))
	for i, f := range bodyFonts {
		v[i] = f.value
	}
	return v
}()

func defaultSettings() Settings {
	return Settings{
		PrintOrientation: "portrait",
		SyncScrolling:    false,
		Theme:            "system",
		FigureAlignment:  "centre",
		ChartWidth:       "medium",
		PaperSize:        "a4",
		ShowOutline:      false,
		AutoSave:         true,
		UpdateCheck:      "unasked",
		SpellCheck:       true,
		BodyFont:         "new-york",
		PublishContents:  true,
		AIMode:           "unasked",
	}
}

// normalise replaces any value outside a field's allowed set with that field's
// default. It runs on the way in from disk *and* on the way in from a caller,
// so neither a hand-edited settings file nor a bad binding call can leave the
// app holding a preference it cannot act on.
func (s Settings) normalise() Settings {
	// SyncScrolling, ShowOutline, AutoSave, SpellCheck and PublishContents need no clause:
	// every value a bool can hold is valid.
	// Only fields with a restricted set of legal values are clamped here.
	if s.PrintOrientation != "portrait" && s.PrintOrientation != "landscape" {
		s.PrintOrientation = defaultSettings().PrintOrientation
	}
	if s.Theme != "system" && s.Theme != "light" && s.Theme != "dark" && s.Theme != "sepia" {
		s.Theme = defaultSettings().Theme
	}
	// Hermes spells this `centre` throughout; the frontend maps it to CSS's
	// `center` at the boundary, so `center` is not a legal value here.
	if s.FigureAlignment != "left" && s.FigureAlignment != "centre" && s.FigureAlignment != "right" {
		s.FigureAlignment = defaultSettings().FigureAlignment
	}
	if s.ChartWidth != "small" && s.ChartWidth != "medium" && s.ChartWidth != "large" {
		s.ChartWidth = defaultSettings().ChartWidth
	}
	if s.PaperSize != "a4" && s.PaperSize != "letter" {
		s.PaperSize = defaultSettings().PaperSize
	}
	if !slices.Contains(bodyFontValues, s.BodyFont) {
		s.BodyFont = defaultSettings().BodyFont
	}
	if s.UpdateCheck != "unasked" && s.UpdateCheck != "on" && s.UpdateCheck != "off" {
		s.UpdateCheck = defaultSettings().UpdateCheck
	}
	if s.AIMode != "unasked" && s.AIMode != "on" && s.AIMode != "off" {
		s.AIMode = defaultSettings().AIMode
	}
	return s
}

// settingsStore owns the settings file. It reads it once and then serves from
// memory, writing only when a value actually changes, so a menu rebuild reads
// no file.
type settingsStore struct {
	path string

	mu      sync.Mutex
	current Settings
	loaded  bool

	// Notified after a change is persisted, so the native menu can be rebuilt
	// and the frontend told. Set once during startup.
	onChanged func()
}

func newSettingsStore(path string) *settingsStore {
	return &settingsStore{path: path}
}

func (st *settingsStore) get() Settings {
	st.mu.Lock()
	defer st.mu.Unlock()
	return st.loadLocked()
}

// set persists next and reports whether it could be written. A value that
// normalises to what is already stored is a no-op: no write, no notification,
// so re-picking the menu item that is already selected does not rebuild the
// menu underneath the user.
func (st *settingsStore) set(next Settings) error {
	return st.update(func(s *Settings) { *s = next })
}

// update applies change to the stored value and persists the result, with
// the read, the change and the write under one lock, so two changes to
// different fields cannot overwrite each other.
func (st *settingsStore) update(change func(*Settings)) error {
	st.mu.Lock()
	next := st.loadLocked()
	change(&next)
	next = next.normalise()
	if next == st.loadLocked() {
		st.mu.Unlock()
		return nil
	}
	// Persist before committing to memory, so a failed write leaves the store
	// reporting what is actually on disk.
	if err := st.persist(next); err != nil {
		st.mu.Unlock()
		return err
	}
	st.current = next
	st.mu.Unlock()

	if st.onChanged != nil {
		st.onChanged()
	}
	return nil
}

// loadLocked reads the file on first use. A missing, unreadable, or malformed
// file is not an error: the defaults are a complete, usable state, and losing
// a preference is not worth refusing to start over. Fields absent from the
// file normalise to their defaults, so a settings file written by an older
// version stays readable.
func (st *settingsStore) loadLocked() Settings {
	if st.loaded {
		return st.current
	}
	st.current = defaultSettings()
	st.loaded = true
	if data, err := os.ReadFile(st.path); err == nil {
		// Over the defaults, not a zero value: a key absent from the file
		// (one written before the field existed) keeps its default. With a
		// zero value an absent bool read as false, which is wrong for any
		// bool whose default is true.
		parsed := defaultSettings()
		if err := json.Unmarshal(data, &parsed); err == nil {
			st.current = parsed.normalise()
		}
	}
	return st.current
}

func (st *settingsStore) persist(s Settings) error {
	if err := os.MkdirAll(filepath.Dir(st.path), 0o755); err != nil {
		return err
	}
	data, err := json.Marshal(s)
	if err != nil {
		return err
	}
	return fileio.WriteFileAtomic(st.path, data, 0o644)
}
