package main

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"log/slog"
	"os"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"testing"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// The App menu's role items are built by Wails against globalApplication, so
// one has to exist before a menu can be constructed at all. Created once and
// silenced — application.New logs three banner lines otherwise, and test
// output should be pristine.
var testApp = sync.OnceFunc(func() {
	application.New(application.Options{
		Name:   "Halmos Editor",
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
})

// Every quit — ⌘Q, the menu, the palette, the Dock, logout, restart —
// reaches Go as applicationShouldTerminate, through Options.ShouldQuit. Returning true there
// with a dirty document discards it.
func TestShouldQuitConfirmsAndRefusesWhenDirty(t *testing.T) {
	confirmed := 0
	if shouldQuit(true, false, func() { confirmed++ }) {
		t.Error("a dirty document must not quit before the user chooses")
	}
	if confirmed != 1 {
		t.Errorf("a dirty document must raise the confirm, raised %d", confirmed)
	}
}

func TestShouldQuitAllowsCleanDocument(t *testing.T) {
	confirmed := 0
	if !shouldQuit(false, false, func() { confirmed++ }) {
		t.Error("a clean document must quit")
	}
	if confirmed != 0 {
		t.Errorf("a clean document must not prompt, raised %d", confirmed)
	}
}

// DocumentService.Quit runs after Save or Don't Save, and for a demo's quit
// step, and goes through applicationShouldTerminate again. It must not loop
// back into the confirm.
func TestShouldQuitAllowsApprovedQuitWhenDirty(t *testing.T) {
	confirmed := 0
	if !shouldQuit(true, true, func() { confirmed++ }) {
		t.Error("an approved quit must go through")
	}
	if confirmed != 0 {
		t.Errorf("an approved quit must not prompt, raised %d", confirmed)
	}
}

func TestApproveQuitIsRemembered(t *testing.T) {
	s := newTestService(t)
	if s.quitApproved() {
		t.Fatal("a new service must not start approved")
	}
	s.approveQuit()
	if !s.quitApproved() {
		t.Error("approveQuit must be remembered")
	}
}

// A builder's work is not in the document until committed, so an open builder
// asks before a close or quit even when the document is clean.
func TestMustAskWhenDirtyOrBuilderOpen(t *testing.T) {
	s := newTestService(t)
	if s.mustAsk() {
		t.Fatal("a clean document with no builder open must not ask")
	}
	s.SetBuilderOpen(true)
	if !s.mustAsk() {
		t.Error("an open builder must ask")
	}
	s.SetBuilderOpen(false)
	s.SetDirty(true)
	if !s.mustAsk() {
		t.Error("unsaved changes must ask")
	}
}

// The red button's branch: the clean path
// hides the window instead of quitting, so the app stays in the Dock (#17).
func TestCloseRequestConfirmsWhenDirty(t *testing.T) {
	confirmed, closed := 0, 0
	closeRequest(true, func() { confirmed++ }, func() { closed++ })

	if confirmed != 1 {
		t.Errorf("a dirty document must raise the confirm, raised %d", confirmed)
	}
	if closed != 0 {
		t.Errorf("a dirty document must not close yet, closed %d", closed)
	}
}

func TestCloseRequestClosesWhenClean(t *testing.T) {
	confirmed, closed := 0, 0
	closeRequest(false, func() { confirmed++ }, func() { closed++ })

	if closed != 1 {
		t.Errorf("a clean document must close, closed %d", closed)
	}
	if confirmed != 0 {
		t.Errorf("a clean document must not prompt, raised %d", confirmed)
	}
}

// Find's chords must not shadow anything else in the menu bar (⌘E is Export
// PDF, which is why "Use Selection for Find" is absent). Accelerators live in
// several tables in menu.go, so the source is the one place that sees them
// all; chords are compared as sorted key sets so "alt+cmdorctrl+f" and
// "cmdorctrl+alt+f" collide.
func TestFindItemsHaveUniqueAccelerators(t *testing.T) {
	src, err := os.ReadFile("menu.go")
	if err != nil {
		t.Fatal(err)
	}
	norm := func(chord string) string {
		parts := strings.Split(chord, "+")
		sort.Strings(parts)
		return strings.Join(parts, "+")
	}
	counts := map[string]int{}
	for _, m := range regexp.MustCompile(`"((?:[a-z]+\+)*cmdorctrl(?:\+[a-z0-9\[\]]+)+)"`).FindAllStringSubmatch(string(src), -1) {
		counts[norm(m[1])]++
	}
	if len(findItems) != 4 {
		t.Fatalf("want 4 Find items, got %d", len(findItems))
	}
	for _, it := range findItems {
		if n := counts[norm(it.key)]; n != 1 {
			t.Errorf("%s (%s) appears %d times in menu.go, want exactly once", it.label, it.key, n)
		}
	}
}

// With the window hidden (#17), a menu chord must not edit, save, export or
// print the document nobody can see — final review, Important 1.
func TestWhenVisibleSkipsHiddenWindow(t *testing.T) {
	ran := 0
	whenVisible(false, func() { ran++ })
	if ran != 0 {
		t.Errorf("a document command ran %d times on a hidden window", ran)
	}
}

func TestWhenVisibleRunsOnShownWindow(t *testing.T) {
	ran := 0
	whenVisible(true, func() { ran++ })
	if ran != 1 {
		t.Errorf("a document command on a shown window ran %d times, want 1", ran)
	}
}

// The menu's style ids and the formatter's loader keys are two lists of the
// same thing; a style added to one and not the other would tick nothing or
// fail to load.
func TestCitationStyleIDsMatchFrontend(t *testing.T) {
	src, err := os.ReadFile("frontend/src/lib/citations.ts")
	if err != nil {
		t.Fatal(err)
	}
	block := regexp.MustCompile(`(?s)STYLE_LOADERS[^\n]*\{\n(.*?)\n\}`).FindSubmatch(src)
	if block == nil {
		t.Fatal("no STYLE_LOADERS table in citations.ts")
	}
	want := map[string]bool{}
	for _, m := range regexp.MustCompile(`(?m)^\s*'?([a-z-]+)'?:\s*\(\)`).FindAllSubmatch(block[1], -1) {
		want[string(m[1])] = true
	}
	got := map[string]bool{}
	for _, st := range citationStyles {
		got[st.id] = true
	}
	if len(want) == 0 || !reflect.DeepEqual(got, want) {
		t.Fatalf("menu ids %v, frontend ids %v", got, want)
	}
}

func TestCitationStyleClickAlwaysRebuildsMenu(t *testing.T) {
	s := newTestService(t)
	rebuilt, emitted := 0, 0
	s.onCitationStyleChanged = func() { rebuilt++ }
	for i := 0; i < 2; i++ {
		citationStyleClicked(s, func() { emitted++ })
	}
	if emitted != 2 || rebuilt != 2 {
		t.Fatalf("emitted %d, rebuilt %d; want 2 and 2", emitted, rebuilt)
	}
}

// The menu's body-font values and the frontend's BODY_FONTS keys are two lists
// of the same thing; a value in one and not the other would tick nothing or
// fall back to the default stack.
func TestBodyFontMenuValuesMatchFrontend(t *testing.T) {
	src, err := os.ReadFile("frontend/src/lib/bodyFont.ts")
	if err != nil {
		t.Fatal(err)
	}
	block := regexp.MustCompile(`(?s)BODY_FONTS[^\n]*\{\n(.*?)\n\}`).FindSubmatch(src)
	if block == nil {
		t.Fatal("no BODY_FONTS table in bodyFont.ts")
	}
	want := map[string]bool{}
	for _, m := range regexp.MustCompile(`(?m)^\s*'?([a-z-]+)'?:`).FindAllSubmatch(block[1], -1) {
		want[string(m[1])] = true
	}
	got := map[string]bool{}
	for _, f := range bodyFonts {
		got[f.value] = true
	}
	if len(want) == 0 || !reflect.DeepEqual(got, want) {
		t.Fatalf("menu values %v, frontend values %v", got, want)
	}
}

func TestAppMenuHasAccountAfterAbout(t *testing.T) {
	testApp()
	menu := application.NewMenu()
	addAppMenu(menu, "Halmos Editor", func() {}, nil, newCommandSet())
	app := menu.ItemAt(0).GetSubmenu()
	if app == nil {
		t.Fatal("no app submenu")
	}
	if l := app.ItemAt(0).Label(); !strings.HasPrefix(l, "About") {
		t.Errorf("first item %q, want About", l)
	}
	if l := app.ItemAt(1).Label(); l != "Account…" {
		t.Errorf("second item %q, want Account…", l)
	}
	if menu.FindByRole(application.Quit) == nil {
		t.Error("the hand-built app menu must keep Quit, which registerQuit lists in the palette")
	}
}

// AI Mode… follows Account… and is a command, in a build that has AI mode;
// any other build has neither.
func TestAppMenuHasAIModeOnlyWhenAvailable(t *testing.T) {
	testApp()
	const id = "Halmos Editor › AI Mode…"
	for _, available := range []bool{true, false} {
		opened := 0
		menu := application.NewMenu()
		cmds := newCommandSet()
		addAppMenu(menu, "Halmos Editor", func() {}, aiModeAction(available, func() { opened++ }), cmds)
		if got := menu.ItemAt(0).GetSubmenu().ItemAt(2).Label() == "AI Mode…"; got != available {
			t.Errorf("available %v: AI Mode… after Account… is %v", available, got)
		}
		if got := menu.FindByLabel("AI Mode…") != nil; got != available {
			t.Errorf("available %v: AI Mode… in the menu is %v", available, got)
		}
		r := &commandRegistry{}
		r.replace(cmds)
		if ran := r.run(id); ran != available || (opened == 1) != available {
			t.Errorf("available %v: the command ran %v, opened %d times", available, ran, opened)
		}
	}
}

// Exporting has its own top-level menu, right after File: PDF (⌘E) and HTML,
// which the app makes itself, then Word and LaTeX, which go through the
// portal's conversion.
func TestExportMenu(t *testing.T) {
	testApp()
	menu := application.NewMenu()
	menu.AddSubmenu("File")
	addExportMenu(menu, func(string, ...any) {}, newCommandSet())
	item := menu.ItemAt(1)
	if item == nil || !item.IsSubmenu() || item.Label() != "Export" {
		t.Fatalf("second top-level item is not the Export menu")
	}
	export := item.GetSubmenu()
	want := []string{"Export PDF…", "Export HTML…", "", "Export Word…", "Export LaTeX…"}
	for i, label := range want {
		it := export.ItemAt(i)
		if it == nil {
			t.Fatalf("item %d missing, want %q", i, label)
		}
		if label == "" {
			if !it.IsSeparator() {
				t.Errorf("item %d is %q, want a separator", i, it.Label())
			}
			continue
		}
		if it.Label() != label {
			t.Errorf("item %d is %q, want %q", i, it.Label(), label)
		}
	}
	if export.ItemAt(len(want)) != nil {
		t.Errorf("Export has more than %d items", len(want))
	}
	if acc := export.ItemAt(0).GetAccelerator(); acc != "Cmd+E" && acc != "cmdorctrl+e" {
		t.Errorf("Export PDF… accelerator %q, want ⌘E", acc)
	}
}

// File no longer carries the export items; Print… stays there.
func TestFileMenuHasNoExportItems(t *testing.T) {
	src, err := os.ReadFile("menu.go")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(src), `file.Add("Export`) {
		t.Error("an Export item is still added to File")
	}
	if !strings.Contains(string(src), `file.Add("Print…")`) {
		t.Error("Print… is no longer in File")
	}
}

// clickItem runs a menu item's OnClick callback as AppKit would. Wails keeps
// the callback unexported and its click path needs a running app, so the
// field is reached directly; the test fails, rather than passing vacuously,
// if a Wails upgrade renames it.
func clickItem(t *testing.T, item *application.MenuItem) {
	t.Helper()
	field := reflect.ValueOf(item).Elem().FieldByName("callback")
	if !field.IsValid() {
		t.Fatal("application.MenuItem has no callback field; update clickItem for this Wails version")
	}
	callback := reflect.NewAt(field.Type(), unsafe.Pointer(field.UnsafeAddr())).Elem().Interface().(func(*application.Context))
	callback(nil)
}

// Insert lists Cross-reference… right after Citation…, on ⇧⌘R.
func TestInsertMenuHasCrossReference(t *testing.T) {
	testApp()
	menu := application.NewMenu()
	var emitted []string
	addInsertMenu(menu, func(name string, _ ...any) { emitted = append(emitted, name) }, false, newCommandSet())
	item := menu.ItemAt(0)
	if item == nil || !item.IsSubmenu() || item.Label() != "Insert" {
		t.Fatal("no Insert menu")
	}
	insert := item.GetSubmenu()
	if l := insert.ItemAt(0).Label(); l != "Citation…" {
		t.Errorf("first item %q, want Citation…", l)
	}
	crossref := insert.ItemAt(1)
	if crossref == nil || crossref.Label() != "Cross-reference…" {
		t.Fatal("second Insert item is not Cross-reference…")
	}
	if acc := crossref.GetAccelerator(); acc != "shift+cmdorctrl+r" && acc != "Cmd+Shift+R" {
		t.Errorf("Cross-reference… accelerator %q, want shift+cmdorctrl+r", acc)
	}
	clickItem(t, crossref)
	if !reflect.DeepEqual(emitted, []string{"menu:insert-crossref"}) {
		t.Errorf("Cross-reference… emitted %v, want [menu:insert-crossref]", emitted)
	}
}

// Equation… follows Table… and is a command, in a build that has AI mode; any
// other build has neither.
func TestInsertMenuHasEquationOnlyWithAIMode(t *testing.T) {
	testApp()
	const id = "Insert › Equation…"
	for _, available := range []bool{true, false} {
		menu := application.NewMenu()
		var emitted []string
		cmds := newCommandSet()
		addInsertMenu(menu, func(name string, _ ...any) { emitted = append(emitted, name) }, available, cmds)
		insert := menu.ItemAt(0).GetSubmenu()
		after := ""
		for i := 1; insert.ItemAt(i) != nil; i++ {
			if insert.ItemAt(i).Label() == "Equation…" {
				after = insert.ItemAt(i - 1).Label()
				if acc := insert.ItemAt(i).GetAccelerator(); acc != "" {
					t.Errorf("Equation… has accelerator %q", acc)
				}
			}
		}
		if (after == "Table…") != available || (after != "") != available {
			t.Errorf("available %v: Equation… comes after %q", available, after)
		}
		for _, c := range commandsOf(cmds) {
			if c.ID == id && !c.NeedsDocument {
				t.Error("Equation… does not need a document")
			}
		}
		r := &commandRegistry{}
		r.replace(cmds)
		if ran := r.run(id); ran != available || reflect.DeepEqual(emitted, []string{"menu:insert-equation"}) != available {
			t.Errorf("available %v: the command ran %v, emitted %v", available, ran, emitted)
		}
	}
}

// commandsOf lists a command set the way the palette would see it.
func commandsOf(cmds *commandSet) []Command {
	r := &commandRegistry{}
	r.replace(cmds)
	return r.list()
}

// Table… gets ⇧⌘T, which CodeMirror's keymaps leave free.
func TestInsertTableHasShiftCmdT(t *testing.T) {
	testApp()
	menu := application.NewMenu()
	addInsertMenu(menu, func(string, ...any) {}, false, newCommandSet())
	insert := menu.ItemAt(0).GetSubmenu()
	for i := 0; insert.ItemAt(i) != nil; i++ {
		if it := insert.ItemAt(i); it.Label() == "Table…" {
			if acc := it.GetAccelerator(); acc != "Cmd+Shift+T" {
				t.Errorf("Table… accelerator %q, want Cmd+Shift+T", acc)
			}
			return
		}
	}
	t.Fatal("no Table… item")
}

func TestInsertMenuItemsAreCommands(t *testing.T) {
	testApp()
	menu := application.NewMenu()
	var emitted []string
	cmds := newCommandSet()
	addInsertMenu(menu, func(name string, _ ...any) { emitted = append(emitted, name) }, false, cmds)
	byID := map[string]Command{}
	for _, c := range commandsOf(cmds) {
		byID[c.ID] = c
	}
	for _, id := range []string{
		"Insert › Citation…", "Insert › Cross-reference…", "Insert › Chart…",
		"Insert › Table…", "Insert › Code Block › Python",
	} {
		c, ok := byID[id]
		if !ok {
			t.Errorf("no command %q", id)
			continue
		}
		if !c.NeedsDocument {
			t.Errorf("%q does not need a document", id)
		}
	}
	r := &commandRegistry{}
	r.replace(cmds)
	if !r.run("Insert › Table…") {
		t.Fatal("Insert › Table… did not run")
	}
	if !reflect.DeepEqual(emitted, []string{"menu:insert-table"}) {
		t.Errorf("Insert › Table… emitted %v, want [menu:insert-table]", emitted)
	}
}

func TestExportMenuItemsAreCommands(t *testing.T) {
	testApp()
	menu := application.NewMenu()
	cmds := newCommandSet()
	addExportMenu(menu, func(string, ...any) {}, cmds)
	got := commandsOf(cmds)
	want := []string{"Export PDF…", "Export HTML…", "Export Word…", "Export LaTeX…"}
	if len(got) != len(want) {
		t.Fatalf("got %d commands, want %d: %#v", len(got), len(want), got)
	}
	for i, c := range got {
		if c.Label != want[i] || c.ID != "Export › "+want[i] || !c.NeedsDocument {
			t.Errorf("command %d = %#v, want %q needing a document", i, c, want[i])
		}
	}
}

// Every menu action must be registered through commandSet.item, which is
// what attaches the click handler; an OnClick written in menu.go would be a
// menu item the palette cannot see.
func TestEveryMenuActionIsRegistered(t *testing.T) {
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, "menu.go", nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	ast.Inspect(f, func(n ast.Node) bool {
		call, ok := n.(*ast.CallExpr)
		if !ok {
			return true
		}
		if sel, ok := call.Fun.(*ast.SelectorExpr); ok && sel.Sel.Name == "OnClick" {
			t.Errorf("%s: OnClick in menu.go; register the item with cmds.item instead", fset.Position(call.Pos()))
		}
		return true
	})
}

// Two recent files with the same name are two commands, told apart by id
// and by the folder shown beside them.
func TestSameNamedRecentsAreTwoCommands(t *testing.T) {
	testApp()
	recent := application.NewMenu()
	cmds := newCommandSet()
	var opened []string
	addRecentItems(recent, []string{"/a/notes.md", "/b/notes.md"}, func(p string) { opened = append(opened, p) }, cmds)
	got := commandsOf(cmds)
	var recents []Command
	for _, c := range got {
		if c.Label == "notes.md" {
			recents = append(recents, c)
		}
	}
	if len(recents) != 2 {
		t.Fatalf("got %d notes.md commands, want 2: %#v", len(recents), got)
	}
	if recents[0].ID == recents[1].ID {
		t.Errorf("both recents have id %q", recents[0].ID)
	}
	if recents[0].Detail != "/a" || recents[1].Detail != "/b" {
		t.Errorf("details %q, %q; want /a, /b", recents[0].Detail, recents[1].Detail)
	}
	r := &commandRegistry{}
	r.replace(cmds)
	r.run(recents[1].ID)
	if !reflect.DeepEqual(opened, []string{"/b/notes.md"}) {
		t.Errorf("opened %v, want [/b/notes.md]", opened)
	}
}

// A checkbox run from the palette gets no native toggle from Wails, so its
// action must read the setting, not the item: one run flips it once.
func TestCheckboxCommandRunsTheSameAction(t *testing.T) {
	testApp()
	settings := newTestSettings(t)
	before := settings.Settings().AutoSave
	menu := application.NewMenu()
	cmds := newCommandSet()
	addViewMenu(menu, settings, func(string, ...any) {}, cmds)
	r := &commandRegistry{}
	r.replace(cmds)
	if !r.run("View › Autosave") {
		t.Fatal("View › Autosave did not run")
	}
	if got := settings.Settings().AutoSave; got == before {
		t.Errorf("AutoSave still %v after one run", got)
	}
	r.run("View › Autosave")
	if got := settings.Settings().AutoSave; got != before {
		t.Errorf("AutoSave %v after two runs, want %v", got, before)
	}
}

// The palette's own item heads View, on ⇧⌘P, and works with no document.
func TestViewMenuOpensCommandPalette(t *testing.T) {
	testApp()
	menu := application.NewMenu()
	var emitted []string
	cmds := newCommandSet()
	addViewMenu(menu, newTestSettings(t), func(name string, _ ...any) { emitted = append(emitted, name) }, cmds)
	view := menu.ItemAt(0).GetSubmenu()
	first := view.ItemAt(0)
	if first.Label() != "Command Palette…" || first.GetAccelerator() != "Cmd+Shift+P" {
		t.Fatalf("first View item %q %q, want Command Palette… Cmd+Shift+P", first.Label(), first.GetAccelerator())
	}
	if !view.ItemAt(1).IsSeparator() {
		t.Error("no separator after Command Palette…")
	}
	c := commandsOf(cmds)[0]
	if c.ID != "View › Command Palette…" || c.NeedsDocument {
		t.Errorf("command %#v, want View › Command Palette… without a document", c)
	}
	clickItem(t, first)
	if !reflect.DeepEqual(emitted, []string{"menu:command-palette"}) {
		t.Errorf("emitted %v, want [menu:command-palette]", emitted)
	}
}

// citationStyleMenu builds the Format menu with the given installed styles
// and returns the Citation Style submenu's labels (separators as "-") and a
// registry to run its items through.
func citationStyleMenu(t *testing.T, installed []StyleSummary, emit func(string, ...any)) ([]string, *commandRegistry) {
	t.Helper()
	testApp()
	menu := application.NewMenu()
	cmds := newCommandSet()
	addFormatMenu(menu, newTestService(t), installed, emit, cmds)
	format := menu.ItemAt(0).GetSubmenu()
	var style *application.Menu
	for i := 0; format.ItemAt(i) != nil; i++ {
		if format.ItemAt(i).Label() == "Citation Style" {
			style = format.ItemAt(i).GetSubmenu()
		}
	}
	if style == nil {
		t.Fatal("no Citation Style submenu")
	}
	var labels []string
	for i := 0; style.ItemAt(i) != nil; i++ {
		if it := style.ItemAt(i); it.IsSeparator() {
			labels = append(labels, "-")
		} else {
			labels = append(labels, it.Label())
		}
	}
	r := &commandRegistry{}
	r.replace(cmds)
	return labels, r
}

func TestCitationStyleMenuListsInstalledByTitle(t *testing.T) {
	var got []any
	labels, r := citationStyleMenu(t, []StyleSummary{{ID: "b", Title: "Zeta"}, {ID: "a", Title: "Alpha"}},
		func(name string, data ...any) { got = append([]any{name}, data...) })
	want := []string{"APA", "Chicago (author-date)", "Harvard", "IEEE", "Vancouver", "-", "Alpha", "Zeta", "-", "Find a Style…"}
	if !reflect.DeepEqual(labels, want) {
		t.Fatalf("labels %q", labels)
	}
	if !r.run("Format › Citation Style › Alpha") || !reflect.DeepEqual(got, []any{"menu:citation-style", "a"}) {
		t.Fatalf("installed style emitted %v", got)
	}
	if !r.run("Format › Citation Style › Find a Style…") || !reflect.DeepEqual(got, []any{"menu:citation-style", "find"}) {
		t.Fatalf("Find a Style… emitted %v", got)
	}
}

func TestCitationStyleMenuWithNothingInstalled(t *testing.T) {
	labels, _ := citationStyleMenu(t, nil, func(string, ...any) {})
	want := []string{"APA", "Chicago (author-date)", "Harvard", "IEEE", "Vancouver", "-", "Find a Style…"}
	if !reflect.DeepEqual(labels, want) {
		t.Fatalf("labels %q", labels)
	}
}

func TestHelpMenuStartsWithGettingStarted(t *testing.T) {
	testApp()
	help := application.NewMenu()
	var emitted []string
	shown := false
	cmds := newCommandSet()
	addGettingStarted(help, func() { shown = true }, func(name string, _ ...any) { emitted = append(emitted, name) }, cmds)
	var found *Command
	for _, c := range commandsOf(cmds) {
		if c.ID == "Help › Getting Started" {
			found = &c
		}
	}
	if found == nil {
		t.Fatal("no Help › Getting Started command")
	}
	if found.NeedsDocument {
		t.Error("Getting Started needs a document")
	}
	r := &commandRegistry{}
	r.replace(cmds)
	if !r.run("Help › Getting Started") {
		t.Fatal("did not run")
	}
	if !shown || !reflect.DeepEqual(emitted, []string{"menu:tutorial"}) {
		t.Errorf("shown %v, emitted %v", shown, emitted)
	}
}

// Account… and Word and LaTeX export are in every build, release builds
// (nopaid) included, and so in the palette.
func TestAccountAndPandocExportInEveryBuild(t *testing.T) {
	testApp()
	menu := application.NewMenu()
	cmds := newCommandSet()
	addAppMenu(menu, "Halmos Editor", func() {}, nil, cmds)
	addExportMenu(menu, func(string, ...any) {}, cmds)
	var labels []string
	for _, c := range commandsOf(cmds) {
		labels = append(labels, c.Label)
	}
	for _, want := range []string{"Account…", "Export Word…", "Export LaTeX…"} {
		if !slices.Contains(labels, want) {
			t.Errorf("%q is not a command; got %q", want, labels)
		}
	}
}

// Quit keeps its role, so ⌘Q and the App menu go to AppKit's terminate:,
// which asks Options.ShouldQuit like every other quit (shouldQuit). The
// palette's Quit runs quit, which ends there too.
func TestRegisterQuitKeepsTheRoleAndListsQuit(t *testing.T) {
	testApp()
	menu := application.NewMenu()
	menu.AddRole(application.AppMenu)
	cmds := newCommandSet()
	quits := 0
	registerQuit(menu, cmds, "Halmos Editor", func() { quits++ })

	if menu.FindByRole(application.Quit) == nil {
		t.Fatal("Quit must keep its role")
	}
	var entry *commandEntry
	for _, e := range cmds.entries {
		if e.item == menu.FindByRole(application.Quit) {
			entry = e
		}
	}
	if entry == nil {
		t.Fatal("Quit is not in the palette")
	}
	entry.fn()
	if quits != 1 {
		t.Fatalf("the palette's Quit ran quit %d times", quits)
	}
}

func TestHelpMenuAcknowledgements(t *testing.T) {
	testApp()
	help := application.NewMenu()
	var emitted []string
	shown := false
	cmds := newCommandSet()
	addAcknowledgements(help, func() { shown = true }, func(name string, _ ...any) { emitted = append(emitted, name) }, cmds)
	var found *Command
	for _, c := range commandsOf(cmds) {
		if c.ID == "Help › Acknowledgements" {
			found = &c
		}
	}
	if found == nil {
		t.Fatal("no Help › Acknowledgements command")
	}
	if found.NeedsDocument {
		t.Error("Acknowledgements needs a document")
	}
	r := &commandRegistry{}
	r.replace(cmds)
	if !r.run("Help › Acknowledgements") {
		t.Fatal("did not run")
	}
	if !shown || !reflect.DeepEqual(emitted, []string{"menu:acknowledgements"}) {
		t.Errorf("shown %v, emitted %v", shown, emitted)
	}
}

func TestHelpMenuHasNoLicencesItem(t *testing.T) {
	src, err := os.ReadFile("menu.go")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(src), `help.Add("Licences")`) {
		t.Error("Help → Licences is still in the menu; Acknowledgements replaces it")
	}
}

// Publish…, Article Status… and Unpublish… close the File menu, in their own group after
// Print…, with no accelerator, and each emits its event.
func TestFileMenuHasPublish(t *testing.T) {
	testApp()
	file := application.NewMenu()
	file.Add("Print…")
	var emitted []string
	cmds := newCommandSet()
	addPublishItems(file, func(name string, _ ...any) { emitted = append(emitted, name) }, cmds)
	want := []string{"Print…", "", "Publish…", "Article Status…", "Unpublish…"}
	for i, label := range want {
		it := file.ItemAt(i)
		if it == nil {
			t.Fatalf("item %d missing, want %q", i, label)
		}
		if label == "" {
			if !it.IsSeparator() {
				t.Errorf("item %d is %q, want a separator", i, it.Label())
			}
			continue
		}
		if it.Label() != label {
			t.Errorf("item %d is %q, want %q", i, it.Label(), label)
		}
	}
	if file.ItemAt(len(want)) != nil {
		t.Errorf("File has more than %d items", len(want))
	}
	for i, ev := range map[int]string{2: "menu:publish", 3: "menu:article-status", 4: "menu:unpublish"} {
		it := file.ItemAt(i)
		if acc := it.GetAccelerator(); acc != "" {
			t.Errorf("%q has accelerator %q", it.Label(), acc)
		}
		clickItem(t, it)
		if emitted[len(emitted)-1] != ev {
			t.Errorf("%q emitted %v, want %s", it.Label(), emitted, ev)
		}
	}
	for _, c := range commandsOf(cmds) {
		if !c.NeedsDocument {
			t.Errorf("%q does not need a document", c.Label)
		}
	}
	if len(commandsOf(cmds)) != 3 {
		t.Errorf("want 3 commands, got %d", len(commandsOf(cmds)))
	}
}
