package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"hermes/internal/fileio"
)

// The AI-use record is paper.ai.json beside paper.md. The author may edit it
// and shares it through git, so nothing in it may be lost: what Halmos does
// not know is carried as it was read, and a file it cannot read is left alone.

const maxAIRecordBytes = 16 << 20

type aiRecordEntry struct {
	ID            string   `json:"id"`
	At            string   `json:"at"`
	Feature       string   `json:"feature"`
	Halmos        string   `json:"halmos"`
	Provider      string   `json:"provider"`
	Model         string   `json:"model"`
	AnsweredBy    string   `json:"answeredBy"`
	Description   string   `json:"description"`
	Corrections   []string `json:"corrections,omitempty"`
	Context       string   `json:"context,omitempty"`
	LatexGiven    string   `json:"latexGiven"`
	LatexInserted string   `json:"latexInserted"`
	Section       string   `json:"section,omitempty"`
	Fingerprint   string   `json:"fingerprint"`
}

// aiRecordMu is held across each read, merge and write.
var aiRecordMu sync.Mutex

// aiRecord is the file as read: its top-level fields in their order, and the
// entries apart, so that neither is rewritten by being understood.
type aiRecord struct {
	keys    []string
	fields  map[string]json.RawMessage
	entries []json.RawMessage
}

func newAIRecord() *aiRecord {
	return &aiRecord{
		keys:   []string{"format", "entries"},
		fields: map[string]json.RawMessage{"format": json.RawMessage("1")},
	}
}

func aiRecordPath(docPath string) string {
	return strings.TrimSuffix(docPath, filepath.Ext(docPath)) + ".ai.json"
}

// readAIRecord returns the file's bytes and what they hold, or a nil record
// when there is none. A link counts as none: the next write replaces it.
func readAIRecord(path string) ([]byte, *aiRecord, error) {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) || (err == nil && info.Mode()&os.ModeSymlink != 0) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, nil, errors.New("the AI-use record is not a file")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxAIRecordBytes+1))
	if err != nil {
		return nil, nil, err
	}
	if len(data) > maxAIRecordBytes {
		return nil, nil, errors.New("the AI-use record is too large")
	}
	r, err := parseAIRecord(data)
	if err != nil {
		return nil, nil, err
	}
	return data, r, nil
}

func parseAIRecord(data []byte) (*aiRecord, error) {
	bad := errors.New("the AI-use record cannot be read")
	if !json.Valid(data) {
		return nil, bad
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return nil, bad
	}
	r := &aiRecord{fields: map[string]json.RawMessage{}}
	for dec.More() {
		t, err := dec.Token()
		key, ok := t.(string)
		if err != nil || !ok {
			return nil, bad
		}
		var v json.RawMessage
		if err := dec.Decode(&v); err != nil {
			return nil, bad
		}
		// Keeping one of a repeated field would drop the other.
		if slices.Contains(r.keys, key) {
			return nil, bad
		}
		r.keys = append(r.keys, key)
		if key != "entries" {
			r.fields[key] = v
		} else if err := json.Unmarshal(v, &r.entries); err != nil || r.entries == nil {
			return nil, bad
		}
	}
	// Another format is a newer Halmos's, and an object with neither field is
	// some other program's file.
	hasEntries := slices.Contains(r.keys, "entries")
	if format, ok := r.fields["format"]; ok {
		var n float64
		if err := json.Unmarshal(format, &n); err != nil || n != 1 {
			return nil, bad
		}
	} else if !hasEntries {
		return nil, bad
	} else {
		r.keys = slices.Insert(r.keys, 0, "format")
		r.fields["format"] = json.RawMessage("1")
	}
	if !hasEntries {
		r.keys = append(r.keys, "entries")
	}
	return r, nil
}

// encodeJSON is json.Marshal leaving <, > and & as they are.
func encodeJSON(v any) (json.RawMessage, error) {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(b.Bytes(), []byte("\n")), nil
}

// write puts the parts together by hand: marshalling a map would reorder the
// fields.
func (r *aiRecord) write(path string) error {
	var b bytes.Buffer
	b.WriteByte('{')
	for i, key := range r.keys {
		if i > 0 {
			b.WriteByte(',')
		}
		name, err := encodeJSON(key)
		if err != nil {
			return err
		}
		b.Write(name)
		b.WriteByte(':')
		if key != "entries" {
			b.Write(r.fields[key])
			continue
		}
		b.WriteByte('[')
		for j, e := range r.entries {
			if j > 0 {
				b.WriteByte(',')
			}
			b.Write(e)
		}
		b.WriteByte(']')
	}
	b.WriteByte('}')
	var out bytes.Buffer
	if err := json.Indent(&out, b.Bytes(), "", "  "); err != nil {
		return err
	}
	out.WriteByte('\n')
	// Writing more than can be read would shut Halmos out of the file.
	if out.Len() > maxAIRecordBytes {
		return errors.New("the AI-use record is too large")
	}
	return fileio.ReplaceFileAtomic(path, out.Bytes(), 0o644)
}

func compactJSON(v json.RawMessage) string {
	var b bytes.Buffer
	if err := json.Compact(&b, v); err != nil {
		return string(v)
	}
	return b.String()
}

// entryKey is the entry's id, or all of it when it has none.
func entryKey(e json.RawMessage) string {
	var fields map[string]json.RawMessage
	var id string
	if json.Unmarshal(e, &fields) == nil && json.Unmarshal(fields["id"], &id) == nil && id != "" {
		return "id:" + id
	}
	return compactJSON(e)
}

// add appends the entries not yet there. lossless is false when one was
// passed over that differs from the entry already under its id.
func (r *aiRecord) add(entries []json.RawMessage) (changed, lossless bool) {
	have := map[string]string{}
	for _, e := range r.entries {
		have[entryKey(e)] = compactJSON(e)
	}
	lossless = true
	for _, e := range entries {
		key := entryKey(e)
		if old, ok := have[key]; ok {
			lossless = lossless && old == compactJSON(e)
			continue
		}
		have[key] = compactJSON(e)
		r.entries = append(r.entries, e)
		changed = true
	}
	return changed, lossless
}

// addToAIRecord adds the entries to the record of the document at docPath.
func addToAIRecord(docPath string, entries []aiRecordEntry) error {
	if len(entries) == 0 {
		return nil
	}
	raw := make([]json.RawMessage, len(entries))
	for i, e := range entries {
		var err error
		if raw[i], err = encodeJSON(e); err != nil {
			return err
		}
	}

	aiRecordMu.Lock()
	defer aiRecordMu.Unlock()
	path := aiRecordPath(docPath)
	_, r, err := readAIRecord(path)
	if err != nil {
		return err
	}
	missing := r == nil
	if missing {
		r = newAIRecord()
	}
	if changed, _ := r.add(raw); !changed && !missing {
		return nil
	}
	return r.write(path)
}

// mergeAIRecord copies, or moves, the record of the document at from to that
// of the document at to, adding to any record already there.
func mergeAIRecord(from, to string, move bool) error {
	src, dst := aiRecordPath(from), aiRecordPath(to)
	if src == dst {
		return nil
	}

	aiRecordMu.Lock()
	defer aiRecordMu.Unlock()
	// One file under two names, as after a change of capitals on a disk that
	// ignores them: removing the old name would remove the record.
	if a, err := os.Lstat(src); err == nil {
		if b, err := os.Lstat(dst); err == nil && os.SameFile(a, b) {
			if move {
				return os.Rename(src, dst)
			}
			return nil
		}
	}
	data, source, err := readAIRecord(src)
	if err != nil || source == nil {
		return err
	}
	_, target, err := readAIRecord(dst)
	if err != nil {
		return err
	}
	lossless := true
	if target == nil {
		if err := fileio.ReplaceFileAtomic(dst, data, 0o644); err != nil {
			return err
		}
	} else {
		var changed bool
		changed, lossless = target.add(source.entries)
		for _, key := range source.keys {
			if key == "entries" {
				continue
			}
			if old, ok := target.fields[key]; !ok {
				target.keys = append(target.keys, key)
				target.fields[key] = source.fields[key]
				changed = true
			} else if compactJSON(old) != compactJSON(source.fields[key]) {
				lossless = false
			}
		}
		if changed {
			if err := target.write(dst); err != nil {
				return err
			}
		}
	}
	// The old file stays when it holds something the new one could not take.
	if move && lossless {
		return os.Remove(src)
	}
	return nil
}

// equationFingerprint finds an inserted equation again whatever its spacing.
// The leading 1- changes if what it covers does.
func equationFingerprint(latex string) string {
	sum := sha256.Sum256([]byte(strings.Join(strings.Fields(latex), "")))
	return "1-" + hex.EncodeToString(sum[:])
}
