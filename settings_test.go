package main

import (
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func TestSettingsDefaults(t *testing.T) {
	s := newTestSettings(t)
	if got := s.Settings().PrintOrientation; got != "portrait" {
		t.Errorf("want portrait default, got %q", got)
	}
}

func TestUpdateSettingsPersistsAcrossInstances(t *testing.T) {
	recentsPath := filepath.Join(t.TempDir(), "recents.json")
	s := settingsAt(recentsPath)

	next := s.Settings()
	next.PrintOrientation = "landscape"
	if err := s.UpdateSettings(next); err != nil {
		t.Fatalf("UpdateSettings: %v", err)
	}
	if got := s.Settings().PrintOrientation; got != "landscape" {
		t.Errorf("want landscape after update, got %q", got)
	}

	// A fresh service over the same path reads the persisted value.
	if got := settingsAt(recentsPath).Settings().PrintOrientation; got != "landscape" {
		t.Errorf("want persisted landscape in a new service, got %q", got)
	}
}

func TestUpdateSettingsNormalisesUnknownValues(t *testing.T) {
	s := newTestSettings(t)
	if err := s.UpdateSettings(Settings{PrintOrientation: "diagonal"}); err != nil {
		t.Fatalf("UpdateSettings: %v", err)
	}
	if got := s.Settings().PrintOrientation; got != "portrait" {
		t.Errorf("an unknown value must fall back to the default, got %q", got)
	}
}

func TestUpdateSettingsNotifiesOnlyOnRealChange(t *testing.T) {
	s := newTestSettings(t)
	fired := 0
	s.settings.onChanged = func() { fired++ }

	if err := s.UpdateSettings(Settings{PrintOrientation: "landscape"}); err != nil {
		t.Fatal(err)
	}
	if fired != 1 {
		t.Fatalf("want one notification on change, fired=%d", fired)
	}

	// Re-applying the same value changes nothing, so nothing should rebuild.
	if err := s.UpdateSettings(Settings{PrintOrientation: "landscape"}); err != nil {
		t.Fatal(err)
	}
	if fired != 1 {
		t.Errorf("an unchanged update must not notify, fired=%d", fired)
	}

	// An invalid value normalises back to the current default, which for a
	// store already on landscape *is* a change — back to portrait.
	if err := s.UpdateSettings(Settings{PrintOrientation: "sideways"}); err != nil {
		t.Fatal(err)
	}
	if got := s.Settings().PrintOrientation; got != "portrait" {
		t.Errorf("want normalised portrait, got %q", got)
	}
	if fired != 2 {
		t.Errorf("want a notification for the normalised change, fired=%d", fired)
	}
}

func TestSettingsFallsBackWhenFileIsUnreadable(t *testing.T) {
	for _, tc := range []struct {
		name    string
		content string
	}{
		{"corrupt json", "{not json"},
		{"empty object", "{}"},
		{"null", "null"},
		{"unknown value on disk", `{"printOrientation":"diagonal"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(tc.content), 0o644); err != nil {
				t.Fatal(err)
			}
			s := settingsAt(filepath.Join(dir, "recents.json"))
			if got := s.Settings().PrintOrientation; got != "portrait" {
				t.Errorf("want portrait fallback, got %q", got)
			}
		})
	}
}

func TestSettingsKeepsUnknownKeysFromBreakingLoad(t *testing.T) {
	// A settings file written by a newer version must not lose the keys this
	// version does understand.
	dir := t.TempDir()
	body := `{"printOrientation":"landscape","somethingFromTheFuture":42}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	s := settingsAt(filepath.Join(dir, "recents.json"))
	if got := s.Settings().PrintOrientation; got != "landscape" {
		t.Errorf("want landscape, got %q", got)
	}
}

func TestUpdateSettingsReportsAWriteFailure(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("running as root: directory permissions are not enforced")
	}
	dir := t.TempDir()
	s := settingsAt(filepath.Join(dir, "recents.json"))
	if err := os.Chmod(dir, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o700) })

	// Silently dropping this is what the old SetPrintOrientation did; the
	// caller now gets to know the preference did not stick.
	if err := s.UpdateSettings(Settings{PrintOrientation: "landscape"}); err == nil {
		t.Error("want an error when the settings file cannot be written")
	}
}

func TestSettingsAreReadWithoutTouchingDiskTwice(t *testing.T) {
	// The store loads once and serves from memory, so deleting the file behind
	// its back does not change what it reports.
	dir := t.TempDir()
	s := settingsAt(filepath.Join(dir, "recents.json"))
	if err := s.UpdateSettings(Settings{PrintOrientation: "landscape"}); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(dir, "settings.json")); err != nil {
		t.Fatal(err)
	}
	if got := s.Settings().PrintOrientation; got != "landscape" {
		t.Errorf("want the in-memory value, got %q", got)
	}
}

func TestSyncScrollingDefaultsToOff(t *testing.T) {
	s := newTestSettings(t)
	if s.Settings().SyncScrolling {
		t.Error("want sync scrolling off by default")
	}
}

func TestSyncScrollingPersists(t *testing.T) {
	recentsPath := filepath.Join(t.TempDir(), "recents.json")
	s := settingsAt(recentsPath)

	next := s.Settings()
	next.SyncScrolling = true
	if err := s.UpdateSettings(next); err != nil {
		t.Fatalf("UpdateSettings: %v", err)
	}
	if !settingsAt(recentsPath).Settings().SyncScrolling {
		t.Error("want sync scrolling persisted across instances")
	}
}

func TestSyncScrollingIsIndependentOfOrientation(t *testing.T) {
	// The two settings share one struct and one file; changing either must not
	// disturb the other.
	s := newTestSettings(t)
	if err := s.UpdateSettings(Settings{PrintOrientation: "landscape", SyncScrolling: true}); err != nil {
		t.Fatal(err)
	}
	got := s.Settings()
	if got.PrintOrientation != "landscape" || !got.SyncScrolling {
		t.Errorf("got %+v", got)
	}

	next := got
	next.SyncScrolling = false
	if err := s.UpdateSettings(next); err != nil {
		t.Fatal(err)
	}
	if s.Settings().PrintOrientation != "landscape" {
		t.Error("toggling sync scrolling disturbed the orientation")
	}
}

func TestThemeDefaultsToSystem(t *testing.T) {
	s := newTestSettings(t)
	if got := s.Settings().Theme; got != "system" {
		t.Errorf("want system default, got %q", got)
	}
}

func TestThemePersists(t *testing.T) {
	recentsPath := filepath.Join(t.TempDir(), "recents.json")
	s := settingsAt(recentsPath)

	next := s.Settings()
	next.Theme = "dark"
	if err := s.UpdateSettings(next); err != nil {
		t.Fatalf("UpdateSettings: %v", err)
	}
	if got := settingsAt(recentsPath).Settings().Theme; got != "dark" {
		t.Errorf("want dark persisted, got %q", got)
	}
}

func TestThemeNormalisesUnknownValues(t *testing.T) {
	s := newTestSettings(t)
	for _, bad := range []string{"", "solarized", "DARK", "auto"} {
		if err := s.UpdateSettings(Settings{Theme: bad}); err != nil {
			t.Fatalf("UpdateSettings(%q): %v", bad, err)
		}
		if got := s.Settings().Theme; got != "system" {
			t.Errorf("want %q normalised to system, got %q", bad, got)
		}
	}
}

func TestThemeAcceptsAllThreeLegalValues(t *testing.T) {
	s := newTestSettings(t)
	for _, want := range []string{"system", "light", "dark"} {
		if err := s.UpdateSettings(Settings{Theme: want}); err != nil {
			t.Fatalf("UpdateSettings(%q): %v", want, err)
		}
		if got := s.Settings().Theme; got != want {
			t.Errorf("want %q preserved, got %q", want, got)
		}
	}
}

func TestNormaliseAcceptsSepia(t *testing.T) {
	if got := (Settings{Theme: "sepia"}).normalise().Theme; got != "sepia" {
		t.Errorf("sepia normalised to %q", got)
	}
}

func TestNormaliseClampsBodyFont(t *testing.T) {
	for _, bad := range []string{"", "comic", "Charter"} {
		if got := (Settings{BodyFont: bad}).normalise().BodyFont; got != "new-york" {
			t.Errorf("BodyFont %q normalised to %q, want new-york", bad, got)
		}
	}
	for _, ok := range bodyFontValues {
		if got := (Settings{BodyFont: ok}).normalise().BodyFont; got != ok {
			t.Errorf("BodyFont %q normalised to %q", ok, got)
		}
	}
	if got := defaultSettings().BodyFont; got != "new-york" {
		t.Errorf("default BodyFont = %q", got)
	}
}

func TestThemeIsIndependentOfTheOtherSettings(t *testing.T) {
	s := newTestSettings(t)
	if err := s.UpdateSettings(Settings{
		PrintOrientation: "landscape",
		SyncScrolling:    true,
		Theme:            "dark",
	}); err != nil {
		t.Fatal(err)
	}
	next := s.Settings()
	next.Theme = "light"
	if err := s.UpdateSettings(next); err != nil {
		t.Fatal(err)
	}
	got := s.Settings()
	if got.PrintOrientation != "landscape" || !got.SyncScrolling {
		t.Errorf("changing the theme disturbed the other settings: %+v", got)
	}
}

func TestFigureSettingsDefaults(t *testing.T) {
	s := newTestSettings(t)
	got := s.Settings()
	if got.FigureAlignment != "centre" {
		t.Errorf("want centre default, got %q", got.FigureAlignment)
	}
	if got.ChartWidth != "medium" {
		t.Errorf("want medium default, got %q", got.ChartWidth)
	}
}

func TestFigureSettingsPersist(t *testing.T) {
	recentsPath := filepath.Join(t.TempDir(), "recents.json")
	s := settingsAt(recentsPath)

	next := s.Settings()
	next.FigureAlignment = "left"
	next.ChartWidth = "large"
	if err := s.UpdateSettings(next); err != nil {
		t.Fatalf("UpdateSettings: %v", err)
	}

	got := settingsAt(recentsPath).Settings()
	if got.FigureAlignment != "left" || got.ChartWidth != "large" {
		t.Errorf("want the pair persisted across instances, got %+v", got)
	}
}

func TestFigureAlignmentNormalisesUnknownValues(t *testing.T) {
	s := newTestSettings(t)
	for _, bad := range []string{"", "center", "CENTRE", "justified"} {
		if err := s.UpdateSettings(Settings{FigureAlignment: bad}); err != nil {
			t.Fatalf("UpdateSettings(%q): %v", bad, err)
		}
		if got := s.Settings().FigureAlignment; got != "centre" {
			t.Errorf("want %q normalised to centre, got %q", bad, got)
		}
	}
}

func TestChartWidthNormalisesUnknownValues(t *testing.T) {
	s := newTestSettings(t)
	for _, bad := range []string{"", "enormous", "MEDIUM", "400"} {
		if err := s.UpdateSettings(Settings{ChartWidth: bad}); err != nil {
			t.Fatalf("UpdateSettings(%q): %v", bad, err)
		}
		if got := s.Settings().ChartWidth; got != "medium" {
			t.Errorf("want %q normalised to medium, got %q", bad, got)
		}
	}
}

func TestFigureSettingsAcceptEveryLegalValue(t *testing.T) {
	s := newTestSettings(t)
	for _, want := range []string{"left", "centre", "right"} {
		if err := s.UpdateSettings(Settings{FigureAlignment: want}); err != nil {
			t.Fatalf("UpdateSettings(%q): %v", want, err)
		}
		if got := s.Settings().FigureAlignment; got != want {
			t.Errorf("want %q preserved, got %q", want, got)
		}
	}
	for _, want := range []string{"small", "medium", "large"} {
		if err := s.UpdateSettings(Settings{ChartWidth: want}); err != nil {
			t.Fatalf("UpdateSettings(%q): %v", want, err)
		}
		if got := s.Settings().ChartWidth; got != want {
			t.Errorf("want %q preserved, got %q", want, got)
		}
	}
}

func TestPaperSizeDefaultsToA4(t *testing.T) {
	if got := defaultSettings().PaperSize; got != "a4" {
		t.Fatalf("PaperSize = %q, want %q", got, "a4")
	}
}

func TestPaperSizeNormalisesUnknownValues(t *testing.T) {
	// A hand-edited settings file, or a stale binding call, must not leave the
	// app holding a paper it cannot draw.
	got := Settings{PaperSize: "foolscap"}.normalise().PaperSize
	if got != "a4" {
		t.Fatalf("PaperSize = %q, want %q", got, "a4")
	}
	if got := (Settings{PaperSize: "letter"}).normalise().PaperSize; got != "letter" {
		t.Fatalf("PaperSize = %q, want %q", got, "letter")
	}
}

func TestFigureSettingsAreIndependentOfTheOthers(t *testing.T) {
	s := newTestSettings(t)
	if err := s.UpdateSettings(Settings{
		PrintOrientation: "landscape",
		SyncScrolling:    true,
		Theme:            "dark",
		FigureAlignment:  "right",
		ChartWidth:       "small",
	}); err != nil {
		t.Fatal(err)
	}
	next := s.Settings()
	next.ChartWidth = "large"
	if err := s.UpdateSettings(next); err != nil {
		t.Fatal(err)
	}
	got := s.Settings()
	if got.PrintOrientation != "landscape" || !got.SyncScrolling ||
		got.Theme != "dark" || got.FigureAlignment != "right" {
		t.Errorf("changing the chart width disturbed the other settings: %+v", got)
	}
}

func TestShowOutlineDefaultsToOff(t *testing.T) {
	s := newTestSettings(t)
	if s.Settings().ShowOutline {
		t.Error("want the outline hidden by default")
	}
}

func TestShowOutlinePersists(t *testing.T) {
	recentsPath := filepath.Join(t.TempDir(), "recents.json")
	s := settingsAt(recentsPath)

	next := s.Settings()
	next.ShowOutline = true
	if err := s.UpdateSettings(next); err != nil {
		t.Fatalf("UpdateSettings: %v", err)
	}
	if !settingsAt(recentsPath).Settings().ShowOutline {
		t.Error("want the outline setting persisted across instances")
	}
}

func TestAutoSaveDefaultsToOn(t *testing.T) {
	s := newTestSettings(t)
	if !s.Settings().AutoSave {
		t.Error("autosave must default to on")
	}
}

func TestAutoSavePersists(t *testing.T) {
	recentsPath := filepath.Join(t.TempDir(), "recents.json")
	s := settingsAt(recentsPath)
	next := s.Settings()
	next.AutoSave = false
	if err := s.UpdateSettings(next); err != nil {
		t.Fatalf("UpdateSettings: %v", err)
	}
	if settingsAt(recentsPath).Settings().AutoSave {
		t.Error("want autosave off after update, in a fresh service")
	}
}

// A settings file written before this field existed has no autoSave key.
// The loader used to unmarshal into a zero Settings, so an absent bool read
// as false — which would have switched autosave off for every existing
// install on upgrade. Absent keys must take the default instead.
func TestSettingsFileWithoutAutoSaveKeyReadsAsOn(t *testing.T) {
	dir := t.TempDir()
	body := `{"printOrientation":"landscape","syncScrolling":true}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	got := settingsAt(filepath.Join(dir, "recents.json")).Settings()
	if !got.AutoSave {
		t.Error("an absent autoSave key must read as the default, on")
	}
	if got.PrintOrientation != "landscape" || !got.SyncScrolling {
		t.Errorf("present keys must still be read: %+v", got)
	}
}

func TestUpdateCheckDefaultsToUnasked(t *testing.T) {
	if got := newTestSettings(t).Settings().UpdateCheck; got != "unasked" {
		t.Errorf("want unasked, got %q", got)
	}
}

func TestUpdateCheckPersistsAndClamps(t *testing.T) {
	recentsPath := filepath.Join(t.TempDir(), "recents.json")
	s := settingsAt(recentsPath)
	for _, v := range []string{"on", "off"} {
		next := s.Settings()
		next.UpdateCheck = v
		if err := s.UpdateSettings(next); err != nil {
			t.Fatalf("UpdateSettings(%q): %v", v, err)
		}
		if got := settingsAt(recentsPath).Settings().UpdateCheck; got != v {
			t.Errorf("want %q persisted, got %q", v, got)
		}
	}
	// Anything else is not a state the app can act on.
	next := s.Settings()
	next.UpdateCheck = "sometimes"
	if err := s.UpdateSettings(next); err != nil {
		t.Fatal(err)
	}
	if got := s.Settings().UpdateCheck; got != "unasked" {
		t.Errorf("an unknown value must clamp to unasked, got %q", got)
	}
}

// A settings file from before the field existed has no updateCheck key; the
// loader unmarshals over the defaults, so it reads as unasked and the user
// is asked once, as a fresh install would be.
func TestSettingsFileWithoutUpdateCheckKeyReadsAsUnasked(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"autoSave":false}`), 0o644); err != nil {
		t.Fatal(err)
	}
	got := settingsAt(filepath.Join(dir, "recents.json")).Settings()
	if got.UpdateCheck != "unasked" || got.AutoSave {
		t.Errorf("want unasked with autoSave still false, got %+v", got)
	}
}

func TestAIModeSetting(t *testing.T) {
	recentsPath := filepath.Join(t.TempDir(), "recents.json")
	s := settingsAt(recentsPath)
	if got := s.Settings().AIMode; got != "unasked" {
		t.Errorf("default: want unasked, got %q", got)
	}
	// unasked last but one, so it has to overwrite a stored value.
	for _, v := range []string{"on", "off", "unasked", "on"} {
		next := s.Settings()
		next.AIMode = v
		if err := s.UpdateSettings(next); err != nil {
			t.Fatalf("UpdateSettings(%q): %v", v, err)
		}
		if got := settingsAt(recentsPath).Settings().AIMode; got != v {
			t.Errorf("want %q persisted, got %q", v, got)
		}
	}
	next := s.Settings()
	next.AIMode = "sometimes"
	if err := s.UpdateSettings(next); err != nil {
		t.Fatal(err)
	}
	if got := s.Settings().AIMode; got != "unasked" {
		t.Errorf("an unknown value must clamp to unasked, got %q", got)
	}

	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"autoSave":false}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := settingsAt(filepath.Join(dir, "recents.json")).Settings().AIMode; got != "unasked" {
		t.Errorf("a file without the key: want unasked, got %q", got)
	}
}

func TestSpellCheckDefaultsToOn(t *testing.T) {
	if !newTestSettings(t).Settings().SpellCheck {
		t.Error("spell checking must default to on")
	}
}

func TestSpellCheckPersists(t *testing.T) {
	recentsPath := filepath.Join(t.TempDir(), "recents.json")
	s := settingsAt(recentsPath)
	next := s.Settings()
	next.SpellCheck = false
	if err := s.UpdateSettings(next); err != nil {
		t.Fatal(err)
	}
	if settingsAt(recentsPath).Settings().SpellCheck {
		t.Error("want off after update, in a fresh service")
	}
}

// A settings file from before the field existed reads as on: the loader
// unmarshals over the defaults.
func TestSettingsFileWithoutSpellCheckKeyReadsAsOn(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"autoSave":false}`), 0o644); err != nil {
		t.Fatal(err)
	}
	got := settingsAt(filepath.Join(dir, "recents.json")).Settings()
	if !got.SpellCheck || got.AutoSave {
		t.Errorf("want spellCheck on with autoSave still off, got %+v", got)
	}
}

// Each change is applied to what is stored when it runs, so two changes to
// different fields both survive, however they interleave.
func TestSettingsUpdateIsAtomic(t *testing.T) {
	s := newTestSettings(t)
	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			change := func(x *Settings) { x.PaperSize = "letter" }
			if i%2 == 1 {
				change = func(x *Settings) { x.Theme = "dark" }
			}
			if err := s.settings.update(change); err != nil {
				t.Error(err)
			}
		}(i)
	}
	wg.Wait()
	if got := s.Settings(); got.PaperSize != "letter" || got.Theme != "dark" {
		t.Fatalf("lost a change: %+v", got)
	}
}

// The frontend sends what it read and what it wants; only the fields it
// changed are written, so a change made in between survives.
func TestChangeSettingsKeepsConcurrentField(t *testing.T) {
	s := newTestSettings(t)
	base := s.Settings()
	if err := s.updateSettings(func(x *Settings) { x.PaperSize = "letter" }); err != nil {
		t.Fatal(err)
	}
	next := base
	next.ShowOutline = !base.ShowOutline
	if err := s.ChangeSettings(base, next); err != nil {
		t.Fatal(err)
	}
	got := s.Settings()
	if got.ShowOutline != next.ShowOutline || got.PaperSize != "letter" {
		t.Fatalf("got %+v", got)
	}
}

func TestChangeSettingsNoChangeWritesNothing(t *testing.T) {
	s := newTestSettings(t)
	fired := 0
	s.settings.onChanged = func() { fired++ }
	x := s.Settings()
	if err := s.ChangeSettings(x, x); err != nil {
		t.Fatal(err)
	}
	if fired != 0 {
		t.Fatalf("fired %d", fired)
	}
}

func newTestSettings(t *testing.T) *SettingsService {
	t.Helper()
	return NewSettingsService(newSettingsStore(filepath.Join(t.TempDir(), "settings.json")))
}

func newTestUpdates(t *testing.T) *UpdateService {
	t.Helper()
	dir := t.TempDir()
	return NewUpdateService(dir, newSettingsStore(filepath.Join(dir, "settings.json")))
}

// settingsAt is the settings service over the store a DocumentService keeps
// beside recentsPath, the way main.go builds it.
func settingsAt(recentsPath string) *SettingsService {
	return NewSettingsService(NewDocumentService(recentsPath).settings)
}
