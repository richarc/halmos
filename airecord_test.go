package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func recordEntry(id string) aiRecordEntry {
	return aiRecordEntry{ID: id, Feature: "equation", Description: "d " + id}
}

func readRecord(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func writeRecord(t *testing.T, path, text string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func recordIDs(t *testing.T, path string) string {
	t.Helper()
	var f struct {
		Entries []struct {
			ID string `json:"id"`
		} `json:"entries"`
	}
	if err := json.Unmarshal([]byte(readRecord(t, path)), &f); err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, e := range f.Entries {
		ids = append(ids, e.ID)
	}
	return strings.Join(ids, " ")
}

func TestAIRecordPath(t *testing.T) {
	for doc, want := range map[string]string{
		"/a/paper.md":          "/a/paper.ai.json",
		"/a/my.paper.markdown": "/a/my.paper.ai.json",
		"/a/README":            "/a/README.ai.json",
	} {
		if got := aiRecordPath(doc); got != want {
			t.Errorf("aiRecordPath(%q) = %q, want %q", doc, got, want)
		}
	}
}

func TestAIRecordAdd(t *testing.T) {
	doc := filepath.Join(t.TempDir(), "paper.md")
	rec := aiRecordPath(doc)

	first := recordEntry("a")
	first.LatexInserted = "a < b & c > d"
	if err := addToAIRecord(doc, []aiRecordEntry{first}); err != nil {
		t.Fatal(err)
	}
	text := readRecord(t, rec)
	if !strings.HasPrefix(text, "{\n  \"format\": 1,\n  \"entries\": [\n    {\n      \"id\": \"a\",") || !strings.HasSuffix(text, "}\n") {
		t.Errorf("layout:\n%s", text)
	}
	if !strings.Contains(text, `"latexInserted": "a < b & c > d"`) {
		t.Errorf("<, > or & escaped:\n%s", text)
	}
	for _, omitted := range []string{"corrections", "context", "section"} {
		if strings.Contains(text, omitted) {
			t.Errorf("empty %s written", omitted)
		}
	}
	if info, err := os.Stat(rec); err != nil || info.Mode().Perm() != 0o644 {
		t.Errorf("mode: %v %v", info.Mode(), err)
	}

	writeRecord(t, rec, `{"format": 1, "note": {"big": 12345678901234567890}, "entries": [
		{"id": "a", "mine": 1.50000000000000000001},
		{"id": "t", "feature": "table"}
	]}`)
	if err := addToAIRecord(doc, []aiRecordEntry{recordEntry("b")}); err != nil {
		t.Fatal(err)
	}
	if err := addToAIRecord(doc, []aiRecordEntry{recordEntry("b"), recordEntry("a")}); err != nil {
		t.Fatal(err)
	}
	if got := recordIDs(t, rec); got != "a t b" {
		t.Errorf("ids = %q", got)
	}
	text = readRecord(t, rec)
	for _, kept := range []string{"12345678901234567890", "1.50000000000000000001", `"feature": "table"`} {
		if !strings.Contains(text, kept) {
			t.Errorf("lost %s:\n%s", kept, text)
		}
	}
}

func TestAIRecordLeavesDamagedFileAlone(t *testing.T) {
	for name, text := range map[string]string{
		"not JSON":           "{",
		"empty":              "",
		"two values":         `{"entries": []} {}`,
		"not an object":      "[]",
		"null":               "null",
		"entries not a list": `{"entries": {}}`,
		"entries null":       `{"entries": null}`,
		// A newer Halmos's layout, or another program's file.
		"format 2":             `{"format": 2, "entries": []}`,
		"format a string":      `{"format": "1", "entries": []}`,
		"format null":          `{"format": null, "entries": []}`,
		"no format or entries": `{"name": "x"}`,
		"empty object":         "{}",
		// Keeping one of the two would drop the other's entries.
		"entries twice": `{"entries": [{"id": "x"}], "entries": []}`,
		"too large":     `{"entries": []}` + strings.Repeat(" ", 16<<20),
	} {
		t.Run(name, func(t *testing.T) {
			doc := filepath.Join(t.TempDir(), "paper.md")
			writeRecord(t, aiRecordPath(doc), text)
			if err := addToAIRecord(doc, []aiRecordEntry{recordEntry("a")}); err == nil {
				t.Error("no error")
			}
			if readRecord(t, aiRecordPath(doc)) != text {
				t.Error("file changed")
			}
		})
	}
	t.Run("folder", func(t *testing.T) {
		doc := filepath.Join(t.TempDir(), "paper.md")
		if err := os.Mkdir(aiRecordPath(doc), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := addToAIRecord(doc, []aiRecordEntry{recordEntry("a")}); err == nil {
			t.Error("no error")
		}
		if info, err := os.Stat(aiRecordPath(doc)); err != nil || !info.IsDir() {
			t.Error("folder replaced")
		}
	})
}

func TestAIRecordLink(t *testing.T) {
	dir := t.TempDir()
	doc := filepath.Join(dir, "paper.md")
	other := filepath.Join(dir, "other.json")
	text := `{"format": 1, "entries": [{"id": "theirs"}]}`
	writeRecord(t, other, text)
	if err := os.Symlink(other, aiRecordPath(doc)); err != nil {
		t.Fatal(err)
	}
	if err := addToAIRecord(doc, []aiRecordEntry{recordEntry("a")}); err != nil {
		t.Fatal(err)
	}
	if readRecord(t, other) != text {
		t.Error("linked file changed")
	}
	if info, err := os.Lstat(aiRecordPath(doc)); err != nil || !info.Mode().IsRegular() {
		t.Error("not a plain file")
	}
	if got := recordIDs(t, aiRecordPath(doc)); got != "a" {
		t.Errorf("ids = %q", got)
	}
}

func TestAIRecordMerge(t *testing.T) {
	source := `{"format": 1, "note": "n", "entries": [{"id": "a"}, {"id": "b"}, {"hand": true}]}`
	setup := func(t *testing.T) (from, to string) {
		dir := t.TempDir()
		from, to = filepath.Join(dir, "old.md"), filepath.Join(dir, "new.md")
		writeRecord(t, aiRecordPath(from), source)
		return from, to
	}
	gone := func(path string) bool {
		_, err := os.Lstat(path)
		return os.IsNotExist(err)
	}

	for _, move := range []bool{false, true} {
		from, to := setup(t)
		if err := mergeAIRecord(from, to, move); err != nil {
			t.Fatal(err)
		}
		if readRecord(t, aiRecordPath(to)) != source {
			t.Errorf("move %v: not the same record", move)
		}
		if gone(aiRecordPath(from)) != move {
			t.Errorf("move %v: source gone = %v", move, !move)
		}

		from, to = setup(t)
		writeRecord(t, aiRecordPath(to), `{"format": 1, "entries": [{"id": "c"}, {"id": "a"}, {"hand": true}]}`)
		if err := mergeAIRecord(from, to, move); err != nil {
			t.Fatal(err)
		}
		if got := recordIDs(t, aiRecordPath(to)); got != "c a  b" {
			t.Errorf("move %v: ids = %q", move, got)
		}
		if !strings.Contains(readRecord(t, aiRecordPath(to)), `"note": "n"`) {
			t.Errorf("move %v: unknown field lost", move)
		}
		if gone(aiRecordPath(from)) != move {
			t.Errorf("move %v onto a record: source gone = %v", move, !move)
		}
	}

	// What the other record cannot hold stays where it was.
	for name, target := range map[string]string{
		"same id, other content":  `{"entries": [{"id": "a", "edited": true}]}`,
		"same field, other value": `{"note": "mine", "entries": []}`,
	} {
		from, to := setup(t)
		writeRecord(t, aiRecordPath(to), target)
		if err := mergeAIRecord(from, to, true); err != nil {
			t.Fatal(err)
		}
		if gone(aiRecordPath(from)) || readRecord(t, aiRecordPath(from)) != source {
			t.Errorf("%s: source removed or changed", name)
		}
	}

	from, _ := setup(t)
	if err := mergeAIRecord(from, filepath.Join(t.TempDir(), "no-folder", "new.md"), true); err == nil {
		t.Error("unwritable target: no error")
	}
	if readRecord(t, aiRecordPath(from)) != source {
		t.Error("unwritable target: source changed")
	}

	for _, damaged := range []string{"source", "target"} {
		from, to := setup(t)
		a, b := source, "{"
		if damaged == "source" {
			a, b = "{", source
		}
		writeRecord(t, aiRecordPath(from), a)
		writeRecord(t, aiRecordPath(to), b)
		if err := mergeAIRecord(from, to, true); err == nil {
			t.Errorf("damaged %s: no error", damaged)
		}
		if readRecord(t, aiRecordPath(from)) != a || readRecord(t, aiRecordPath(to)) != b {
			t.Errorf("damaged %s: a file changed", damaged)
		}
	}

	dir := t.TempDir()
	to := filepath.Join(dir, "new.md")
	if err := mergeAIRecord(filepath.Join(dir, "none.md"), to, true); err != nil {
		t.Errorf("no source: %v", err)
	}
	if !gone(aiRecordPath(to)) {
		t.Error("no source: a record was written")
	}
}

// A link counts as no record: at the source nothing is taken from it, and at
// the target it is replaced and the file it leads to left alone.
func TestAIRecordMergeLink(t *testing.T) {
	text := `{"format": 1, "entries": [{"id": "a"}]}`
	theirs := `{"format": 1, "entries": [{"id": "theirs"}]}`
	for _, move := range []bool{false, true} {
		for _, link := range []string{"source", "target"} {
			dir := t.TempDir()
			from, to, other := filepath.Join(dir, "old.md"), filepath.Join(dir, "new.md"), filepath.Join(dir, "other.json")
			writeRecord(t, other, theirs)
			linked, plain := aiRecordPath(from), aiRecordPath(to)
			if link == "target" {
				linked, plain = plain, linked
			}
			writeRecord(t, plain, text)
			if err := os.Symlink(other, linked); err != nil {
				t.Fatal(err)
			}
			if err := mergeAIRecord(from, to, move); err != nil {
				t.Fatal(err)
			}
			if got := readRecord(t, aiRecordPath(to)); got != text {
				t.Errorf("move %v, link at the %s: target holds %s", move, link, got)
			}
			if info, err := os.Lstat(aiRecordPath(to)); err != nil || !info.Mode().IsRegular() {
				t.Errorf("move %v, link at the %s: the target is not a plain file", move, link)
			}
			if readRecord(t, other) != theirs {
				t.Errorf("move %v, link at the %s: linked file changed", move, link)
			}
			if info, err := os.Lstat(linked); link == "source" && (err != nil || info.Mode()&os.ModeSymlink == 0) {
				t.Errorf("move %v: the link at the source is gone", move)
			}
		}
	}
}

func TestAIRecordFailedMergeKeepsBoth(t *testing.T) {
	from := filepath.Join(t.TempDir(), "old.md")
	locked := t.TempDir()
	to := filepath.Join(locked, "new.md")
	a, b := `{"format": 1, "entries": [{"id": "a"}]}`, `{"format": 1, "entries": [{"id": "b"}]}`
	writeRecord(t, aiRecordPath(from), a)
	writeRecord(t, aiRecordPath(to), b)
	if err := os.Chmod(locked, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(locked, 0o700) })
	if err := mergeAIRecord(from, to, true); err == nil {
		t.Error("no error")
	}
	if readRecord(t, aiRecordPath(from)) != a || readRecord(t, aiRecordPath(to)) != b {
		t.Error("a file changed")
	}
}

func TestAIRecordMergeOntoItself(t *testing.T) {
	text := `{"format": 1, "entries": [{"id": "a"}]}`
	stat := func(t *testing.T, path string) os.FileInfo {
		t.Helper()
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		return info
	}
	for _, move := range []bool{false, true} {
		dir := t.TempDir()
		doc := filepath.Join(dir, "paper.md")
		writeRecord(t, aiRecordPath(doc), text)
		before := stat(t, aiRecordPath(doc))
		// Another extension gives the same record name.
		for _, to := range []string{doc, filepath.Join(dir, "paper.markdown")} {
			if err := mergeAIRecord(doc, to, move); err != nil {
				t.Fatal(err)
			}
			if !os.SameFile(before, stat(t, aiRecordPath(doc))) || readRecord(t, aiRecordPath(doc)) != text {
				t.Errorf("move %v to %s: record changed", move, filepath.Base(to))
			}
		}

		capital := filepath.Join(dir, "Paper.md")
		info, err := os.Stat(aiRecordPath(capital))
		if err != nil || !os.SameFile(before, info) {
			t.Logf("move %v: capitals not tested, as this disk tells them apart", move)
			continue
		}
		if err := mergeAIRecord(doc, capital, move); err != nil {
			t.Fatal(err)
		}
		if !os.SameFile(before, stat(t, aiRecordPath(capital))) || readRecord(t, aiRecordPath(capital)) != text {
			t.Errorf("move %v, capitals: record changed", move)
		}
		names, err := os.ReadDir(dir)
		if err != nil {
			t.Fatal(err)
		}
		want := "paper.ai.json"
		if move {
			want = "Paper.ai.json"
		}
		if len(names) != 1 || names[0].Name() != want {
			t.Errorf("move %v, capitals: folder holds %v, want %s", move, names, want)
		}
	}
}

func TestEquationFingerprint(t *testing.T) {
	a := equationFingerprint(`E = m c^2 - \frac{1}{2}`)
	if b := equationFingerprint("E=mc^2\n\t- \\frac{1}{2}\r\n"); a != b {
		t.Errorf("spacing changed it: %s %s", a, b)
	}
	if b := equationFingerprint(`E = m c^2 + \frac{1}{2}`); a == b {
		t.Error("flipped sign, same fingerprint")
	}
	if !strings.HasPrefix(a, "1-") || len(a) != 2+64 {
		t.Errorf("form: %s", a)
	}
}
