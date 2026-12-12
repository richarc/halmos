package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	"hermes/internal/fileio"
)

// articleRecord is what the editor remembers about a published article,
// keyed by the article id the document's frontmatter carries.
type articleRecord struct {
	Path        string `json:"path"`
	Licence     string `json:"licence"`
	Version     int    `json:"version"`
	HTMLSHA256  string `json:"htmlSHA256"`
	URL         string `json:"url"`
	VersionURL  string `json:"versionURL"`
	PublishedAt string `json:"publishedAt"`
	UpdatedAt   string `json:"updatedAt"`
	Status      string `json:"status"`
	// Fingerprint is the frontend's, of the text this version was built
	// from (lib/articleStatus.ts). Opaque here, and never sent.
	Fingerprint string `json:"fingerprint,omitempty"`
}

// articleStore is <dataDir>/articles.json: an object of records keyed by
// article id, read-merged-written under one lock.
type articleStore struct {
	mu   sync.Mutex
	file string
}

func newArticleStore(dataDir string) *articleStore {
	return &articleStore{file: filepath.Join(dataDir, "articles.json")}
}

// load reads the file; a missing file is an empty set.
func (s *articleStore) load() (map[string]articleRecord, error) {
	data, err := os.ReadFile(s.file)
	if errors.Is(err, os.ErrNotExist) {
		return map[string]articleRecord{}, nil
	}
	if err != nil {
		return nil, err
	}
	m := map[string]articleRecord{}
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, err
	}
	if m == nil {
		m = map[string]articleRecord{}
	}
	return m, nil
}

func (s *articleStore) get(id string) (articleRecord, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	m, err := s.load()
	if err != nil {
		return articleRecord{}, false, err
	}
	r, ok := m[id]
	return r, ok, nil
}

// put stores one record. A file that does not parse is kept as
// articles.json.corrupt and replaced, so it cannot block every later publish;
// any other read error is returned and nothing is overwritten.
func (s *articleStore) put(id string, r articleRecord) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.putLocked(id, r)
}

// setStatus records the article's status as the portal gave it with version,
// and nothing else. Without a record, or with one of a newer version than
// the answer, it does nothing.
func (s *articleStore) setStatus(id, status string, version int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	m, err := s.load()
	if err != nil {
		return err
	}
	r, ok := m[id]
	if !ok || r.Status == status || version < r.Version {
		return nil
	}
	r.Status = status
	return s.putLocked(id, r)
}

// putLocked is put for a caller that holds mu.
func (s *articleStore) putLocked(id string, r articleRecord) error {
	m, err := s.load()
	if err != nil {
		var syn *json.SyntaxError
		var typ *json.UnmarshalTypeError
		if !errors.As(err, &syn) && !errors.As(err, &typ) {
			return err
		}
		// Keep the unreadable file for recovery by hand, then start afresh.
		if err := os.Rename(s.file, s.file+".corrupt"); err != nil {
			return err
		}
		m = map[string]articleRecord{}
	}
	m[id] = r
	data, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(s.file), 0o755); err != nil {
		return err
	}
	return fileio.WriteFileAtomic(s.file, data, 0o600)
}

// frontmatterArticleID returns the halmos-article value in the document's
// leading --- block, or "". The fence rule matches the frontend's: a first
// line of exactly `---` (trailing spaces allowed), closed by a `---` line.
func frontmatterArticleID(doc []byte) string {
	lines := strings.Split(string(bytes.ReplaceAll(doc, []byte("\r\n"), []byte("\n"))), "\n")
	if len(lines) == 0 || strings.TrimRight(lines[0], " ") != "---" {
		return ""
	}
	for i := 1; i < len(lines); i++ {
		if strings.TrimRight(lines[i], " ") == "---" {
			return articleIDIn(lines[1:i])
		}
	}
	return ""
}

// articleKeyLine is a halmos-article line: column 0, spaces or tabs allowed
// before the colon. The first such line decides, even when its value is
// empty; the frontend's frontmatter.ts and articleIdentity.ts keep the same
// rule.
var articleKeyLine = regexp.MustCompile(`^halmos-article[ \t]*:(.*)$`)

func articleIDIn(lines []string) string {
	for _, l := range lines {
		m := articleKeyLine.FindStringSubmatch(l)
		if m == nil {
			continue
		}
		v := strings.TrimSpace(m[1])
		if len(v) >= 2 && (v[0] == '"' || v[0] == '\'') && v[len(v)-1] == v[0] {
			v = v[1 : len(v)-1]
		}
		return v
	}
	return ""
}
