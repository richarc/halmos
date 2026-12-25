package main

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"
)

// newTestEquationService is an EquationService whose providers are handler.
func newTestEquationService(t *testing.T, store aiKeyStore, handler http.HandlerFunc) *EquationService {
	t.Helper()
	keys, _ := newTestAIKeyService(t, store, handler)
	return NewEquationService(keys, nil)
}

// respond is an answer that did not come over the network.
func respond(r *http.Request, status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body)), Request: r}
}

// heldAsk starts an Ask for "held-one" that the server holds until its request's
// context closes, which closed reports. Any other is answered at once.
func heldAsk(t *testing.T) (s *EquationService, result chan EquationAnswer, closed chan struct{}) {
	t.Helper()
	arrived, release := make(chan struct{}), make(chan struct{})
	closed = make(chan struct{})
	s = newTestEquationService(t, &memoryAIKeyStore{item: &aiKey{"anthropic", "k"}}, func(w http.ResponseWriter, r *http.Request) {
		// The server notices a closed connection only once the body is read.
		body, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(body), "held-one") {
			_, _ = io.WriteString(w, providerReply("anthropic", goodAnswer))
			return
		}
		close(arrived)
		select {
		case <-r.Context().Done():
			close(closed)
		case <-release:
		}
	})
	t.Cleanup(sync.OnceFunc(func() { close(release) })) // before the server's own Close
	result = make(chan EquationAnswer, 1)
	go func() { result <- s.Ask(EquationRequest{Description: "held-one"}) }()
	receive(t, arrived, "the request")
	return s, result, closed
}

// wantNoAnswer checks an answer that is only a code.
func wantNoAnswer(t *testing.T, got EquationAnswer, code string) {
	t.Helper()
	if got.Code != code || got.Found || got.Forms == nil || len(got.Forms) != 0 {
		t.Errorf("got %+v, want only the code %q", got, code)
	}
}

func TestAskOneAtATime(t *testing.T) {
	s, result, closed := heldAsk(t)
	got := s.Ask(EquationRequest{Description: "second"})
	if got.Code != "" || !got.Found || len(got.Forms) != 1 {
		t.Errorf("second: got %+v", got)
	}
	wantNoAnswer(t, receive(t, result, "the first answer"), "cancelled")
	receive(t, closed, "the first request's end")
}

func TestAskCancel(t *testing.T) {
	s, result, closed := heldAsk(t)
	s.Cancel()
	wantNoAnswer(t, receive(t, result, "the cancelled answer"), "cancelled")
	receive(t, closed, "the request's end")

	// Cancelling with nothing running does not touch the next one.
	s.Cancel()
	if got := s.Ask(EquationRequest{Description: "second"}); got.Code != "" || !got.Found {
		t.Errorf("after: got %+v", got)
	}

	// An answer that had already arrived is dropped too, a refusal included.
	for _, status := range []int{200, 401} {
		s = newTestEquationService(t, &memoryAIKeyStore{item: &aiKey{"anthropic", "k"}}, answer(500))
		s.keys.client.http.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
			s.Cancel()
			return respond(r, status, providerReply("anthropic", goodAnswer)), nil
		})
		wantNoAnswer(t, s.Ask(EquationRequest{Description: "late"}), "cancelled")
		if got := s.keys.State().Problem; got != "" {
			t.Errorf("%d: problem %q", status, got)
		}
	}
}

func TestAskWithoutKey(t *testing.T) {
	var requests sync.Map
	handler := func(_ http.ResponseWriter, r *http.Request) { requests.Store(r, true) }
	store := &memoryAIKeyStore{}
	s := newTestEquationService(t, store, handler)
	req := EquationRequest{Description: "d"}
	wantNoAnswer(t, s.Ask(req), "no_key")

	store.failLoad = true
	wantNoAnswer(t, s.Ask(req), "keychain_read")

	store = &memoryAIKeyStore{item: &aiKey{"anthropic", "k"}}
	s = newTestEquationService(t, store, handler)
	s.keys.available = false
	wantNoAnswer(t, s.Ask(req), "unavailable")
	if store.loads != 0 {
		t.Errorf("the store was read %d times", store.loads)
	}
	requests.Range(func(any, any) bool {
		t.Error("a request was sent")
		return false
	})
}

func TestRefusedKeyIsRemembered(t *testing.T) {
	// The server refuses every question and accepts every key check.
	status := 401
	handler := func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			w.WriteHeader(status)
		}
	}
	store := &memoryAIKeyStore{item: &aiKey{"anthropic", "k"}}
	s := newTestEquationService(t, store, handler)
	refuse := func() {
		t.Helper()
		wantNoAnswer(t, s.Ask(EquationRequest{Description: "d"}), "refused")
		if got := s.keys.State(); !got.HasKey || got.Problem != "refused" {
			t.Errorf("after a refusal: got %+v", got)
		}
	}
	wantState := func(when, problem string) {
		t.Helper()
		if got := s.keys.State().Problem; got != problem {
			t.Errorf("%s: problem %q, want %q", when, got, problem)
		}
	}

	for _, key := range []string{"k", "other"} {
		refuse()
		if got := s.keys.CheckAndSaveKey("anthropic", key); got != "" {
			t.Fatalf("saving %q: code %q", key, got)
		}
		wantState("after saving "+key, "")
	}

	refuse()
	store.failSave = true
	if got := s.keys.CheckAndSaveKey("anthropic", "new"); got != "keychain_save" {
		t.Fatalf("code %q", got)
	}
	wantState("after a failed save", "refused")
	store.failSave = false

	store.failDelete = true
	s.keys.RemoveKey()
	wantState("after a failed removal", "refused")
	store.failDelete = false
	if got := s.keys.RemoveKey(); got != "" {
		t.Fatalf("RemoveKey: code %q", got)
	}
	wantState("after removal", "")
	// The same key, put back without a check.
	store.item = &aiKey{"anthropic", "other"}
	wantState("after removal and return", "")

	status = 529
	wantNoAnswer(t, s.Ask(EquationRequest{Description: "d"}), "busy")
	wantState("after busy", "")

	// The key is replaced while its request runs: only the one sent is marked.
	s.keys.client.http.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
		if err := store.Save(aiKey{"anthropic", "newer"}); err != nil {
			return nil, err
		}
		return respond(r, 401, ""), nil
	})
	wantNoAnswer(t, s.Ask(EquationRequest{Description: "d"}), "refused")
	wantState("after the old key's refusal", "")
}

// A refusal says nothing of a key saved or removed since it was sent.
func TestRefusalOfAnOlderSaveIsIgnored(t *testing.T) {
	key := aiKey{"anthropic", "k"}
	for name, change := range map[string]func(s *AIKeyService, store *memoryAIKeyStore) string{
		"saved again": func(s *AIKeyService, _ *memoryAIKeyStore) string {
			return s.CheckAndSaveKey(key.Provider, key.Key)
		},
		"removed and put back": func(s *AIKeyService, store *memoryAIKeyStore) string {
			code := s.RemoveKey()
			_ = store.Save(key)
			return code
		},
	} {
		store := &memoryAIKeyStore{item: &key}
		s := newTestEquationService(t, store, answer(500))
		s.keys.client.http.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
			if r.Method != http.MethodPost {
				return respond(r, 200, "{}"), nil // the key check
			}
			if code := change(s.keys, store); code != "" {
				t.Errorf("%s: code %q", name, code)
			}
			return respond(r, 401, ""), nil
		})
		wantNoAnswer(t, s.Ask(EquationRequest{Description: "d"}), "refused")
		if got := s.keys.State(); !got.HasKey || got.Problem != "" {
			t.Errorf("%s: got %+v", name, got)
		}
	}
}

// A slow Keychain write holds the key service's lock, and not Cancel.
func TestCancelDoesNotWaitForTheKey(t *testing.T) {
	s := newTestEquationService(t, &memoryAIKeyStore{item: &aiKey{"anthropic", "k"}}, answer(500))
	asked := make(chan struct{})
	s.keys.client.http.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
		s.keys.mu.Lock()
		close(asked)
		return respond(r, 401, ""), nil
	})
	result := make(chan EquationAnswer, 1)
	go func() { result <- s.Ask(EquationRequest{Description: "d"}) }()
	receive(t, asked, "the request")
	cancelled := make(chan struct{})
	go func() {
		// The question is over once its cancel is gone, and Ask then has only
		// the refusal to note.
		for running := true; running; time.Sleep(time.Millisecond) {
			s.mu.Lock()
			running = s.cancel != nil
			s.mu.Unlock()
		}
		s.Cancel()
		close(cancelled)
	}()
	receive(t, cancelled, "Cancel")
	s.keys.mu.Unlock()
	receive(t, result, "the answer")
}

func testInserted() EquationInserted {
	return EquationInserted{
		Provider: "anthropic", Model: "asked", AnsweredBy: "answered",
		Description: "a sum", Corrections: []string{"from zero"}, Context: "The paragraph.",
		LatexGiven: "a+b", LatexInserted: "a + b", Section: "Methods",
	}
}

func TestInsertedFillsTheEntry(t *testing.T) {
	docs, _ := recordService(t, t.TempDir())
	docs.version = func() string { return "1.2.3" }
	doc := filepath.Join(t.TempDir(), "paper.md")
	openForRecord(t, docs, doc)
	s := NewEquationService(nil, docs)
	s.Inserted(testInserted())
	s.Inserted(testInserted())

	var f struct{ Entries []aiRecordEntry }
	if err := json.Unmarshal([]byte(readRecord(t, aiRecordPath(doc))), &f); err != nil {
		t.Fatal(err)
	}
	if len(f.Entries) != 2 || f.Entries[0].ID == f.Entries[1].ID {
		t.Fatalf("got %+v", f.Entries)
	}
	got := f.Entries[0]
	if !regexp.MustCompile("^[0-9a-f]{32}$").MatchString(got.ID) {
		t.Errorf("id %q", got.ID)
	}
	if at, err := time.Parse(time.RFC3339, got.At); err != nil || !strings.HasSuffix(got.At, "Z") || time.Since(at).Abs() > time.Minute {
		t.Errorf("at %q (%v)", got.At, err)
	}
	want := aiRecordEntry{
		ID: got.ID, At: got.At, Feature: "equation", Halmos: "1.2.3",
		Provider: "anthropic", Model: "asked", AnsweredBy: "answered",
		Description: "a sum", Corrections: []string{"from zero"}, Context: "The paragraph.",
		LatexGiven: "a+b", LatexInserted: "a + b", Section: "Methods",
		Fingerprint: equationFingerprint("a+b"),
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestInsertedNeverHoldsTheKey(t *testing.T) {
	const key = "test-key-that-must-not-leak"
	s := newTestEquationService(t, &memoryAIKeyStore{item: &aiKey{"anthropic", key}}, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, providerReply("anthropic", goodAnswer))
	})
	data := t.TempDir()
	s.docs, _ = recordService(t, data)
	if got := s.Ask(EquationRequest{Description: "d"}); got.Code != "" {
		t.Fatalf("Ask: %+v", got)
	}
	s.Inserted(testInserted())
	draft(t, s.docs, "text")
	doc := filepath.Join(t.TempDir(), "paper.md")
	pending := readRecord(t, filepath.Join(data, "pending-ai-record.json"))
	saveForRecord(t, s.docs, doc)
	for _, text := range []string{pending, readRecord(t, aiRecordPath(doc))} {
		if !strings.Contains(text, "a sum") || strings.Contains(text, key) {
			t.Errorf("record:\n%s", text)
		}
	}
	if _, err := os.Stat(doc); err != nil {
		t.Error(err)
	}
}
