package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"go/ast"
	"go/parser"
	"go/token"
	"log"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// memoryAIKeyStore is an aiKeyStore in memory that can fail each method.
type memoryAIKeyStore struct {
	mu                             sync.Mutex
	item                           *aiKey
	failLoad, failSave, failDelete bool
	loads                          int
}

func (m *memoryAIKeyStore) Load() (aiKey, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.loads++
	if m.failLoad {
		return aiKey{}, false, errors.New("load refused")
	}
	if m.item == nil {
		return aiKey{}, false, nil
	}
	return *m.item, true, nil
}

func (m *memoryAIKeyStore) Save(k aiKey) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.failSave {
		return errors.New("save refused")
	}
	m.item = &k
	return nil
}

func (m *memoryAIKeyStore) Delete() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.failDelete {
		return errors.New("delete refused")
	}
	m.item = nil
	return nil
}

func (m *memoryAIKeyStore) want(t *testing.T, want *aiKey) {
	t.Helper()
	m.mu.Lock()
	defer m.mu.Unlock()
	if !reflect.DeepEqual(m.item, want) {
		t.Errorf("stored %+v, want %+v", m.item, want)
	}
}

func newTestAIKeyService(t *testing.T, store aiKeyStore, handler http.HandlerFunc) (*AIKeyService, *[]string) {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	opened := &[]string{}
	return &AIKeyService{
		available: true, // in every build, so the tests run the same in each
		store:     store,
		client:    testAIClient(t, srv.URL),
		settings:  newSettingsStore(filepath.Join(t.TempDir(), "settings.json")),
		openURL: func(u string) error {
			*opened = append(*opened, u)
			return nil
		},
	}, opened
}

func answer(status int) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(status) }
}

// receive receives from c, failing the test rather than hanging it.
func receive[T any](t *testing.T, c <-chan T, what string) T {
	t.Helper()
	select {
	case v := <-c:
		return v
	case <-time.After(5 * time.Second):
		t.Fatalf("timed out waiting for %s", what)
		panic("unreachable")
	}
}

func TestSaveKeyTrimsAndRefusesOddCharacters(t *testing.T) {
	var requests atomic.Int32
	var sent atomic.Value
	store := &memoryAIKeyStore{}
	s, _ := newTestAIKeyService(t, store, func(_ http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		sent.Store(r.Header.Get("x-api-key"))
	})
	for _, key := range []string{"sk 1", "“sk-1”", "", " \n", "sk\n1", "sk\x7f1", "clé", `"sk-1"`, "'sk-1'", "`sk-1`"} {
		if got := s.CheckAndSaveKey("anthropic", key); got != "malformed" {
			t.Errorf("%q: code %q, want malformed", key, got)
		}
	}
	if n := requests.Load(); n != 0 {
		t.Errorf("%d requests for malformed keys", n)
	}
	store.want(t, nil)

	if got := s.CheckAndSaveKey("anthropic", " \n\tsk-1 \r\n"); got != "" {
		t.Fatalf("code %q", got)
	}
	if sent.Load() != "sk-1" {
		t.Errorf("sent %q", sent.Load())
	}
	store.want(t, &aiKey{"anthropic", "sk-1"})

	// The first and last characters allowed.
	if got := s.CheckAndSaveKey("anthropic", "!~"); got != "" {
		t.Errorf("!~: code %q", got)
	}
}

func TestSaveKeyUnknownProvider(t *testing.T) {
	var requests atomic.Int32
	store := &memoryAIKeyStore{}
	s, _ := newTestAIKeyService(t, store, func(http.ResponseWriter, *http.Request) { requests.Add(1) })
	for _, provider := range []string{"", "Anthropic", "mistral"} {
		if got := s.CheckAndSaveKey(provider, "k"); got != "unknown_provider" {
			t.Errorf("%q: code %q", provider, got)
		}
	}
	if requests.Load() != 0 {
		t.Error("a request was sent for an unknown provider")
	}
	store.want(t, nil)
}

func TestFailedCheckKeepsTheOldKey(t *testing.T) {
	old := aiKey{"anthropic", "old"}
	store := &memoryAIKeyStore{item: &old}
	s, _ := newTestAIKeyService(t, store, answer(401))
	if got := s.CheckAndSaveKey("openai", "new"); got != "refused" {
		t.Errorf("code %q, want refused", got)
	}
	store.want(t, &aiKey{"anthropic", "old"})
}

func TestFailedSaveKeepsTheOldKey(t *testing.T) {
	old := aiKey{"anthropic", "old"}
	store := &memoryAIKeyStore{item: &old, failSave: true}
	s, _ := newTestAIKeyService(t, store, answer(200))
	if got := s.CheckAndSaveKey("openai", "new"); got != "keychain_save" {
		t.Errorf("code %q, want keychain_save", got)
	}
	store.want(t, &aiKey{"anthropic", "old"})
}

// heldCheck starts a check of the key "first" that the server holds until
// release is called. Any other key is accepted at once.
func heldCheck(t *testing.T, store aiKeyStore) (s *AIKeyService, result chan string, release func()) {
	t.Helper()
	arrived, held := make(chan struct{}), make(chan struct{})
	s, _ = newTestAIKeyService(t, store, func(_ http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-api-key") == "first" {
			close(arrived)
			<-held
		}
	})
	release = sync.OnceFunc(func() { close(held) })
	t.Cleanup(release) // before the server's own Close, which waits for it
	result = make(chan string, 1)
	go func() { result <- s.CheckAndSaveKey("anthropic", "first") }()
	receive(t, arrived, "the request")
	return s, result, release
}

func TestCancelledCheckSavesNothing(t *testing.T) {
	store := &memoryAIKeyStore{}
	s, result, release := heldCheck(t, store)
	s.CancelCheck()
	// Before the server answers: cancelling stops the request itself.
	if got := receive(t, result, "the cancelled check"); got != "cancelled" {
		t.Errorf("code %q, want cancelled", got)
	}
	release()
	store.want(t, nil)
}

func TestSecondCheckReplacesTheFirst(t *testing.T) {
	store := &memoryAIKeyStore{}
	s, result, release := heldCheck(t, store)
	if got := s.CheckAndSaveKey("anthropic", "second"); got != "" {
		t.Errorf("second: code %q", got)
	}
	if got := receive(t, result, "the first check"); got != "cancelled" {
		t.Errorf("first: code %q, want cancelled", got)
	}
	release()
	store.want(t, &aiKey{"anthropic", "second"})
}

func TestRemoveKeyCancelsACheck(t *testing.T) {
	store := &memoryAIKeyStore{item: &aiKey{"openai", "old"}}
	s, result, release := heldCheck(t, store)
	if got := s.RemoveKey(); got != "" {
		t.Errorf("RemoveKey: code %q", got)
	}
	if got := receive(t, result, "the cancelled check"); got != "cancelled" {
		t.Errorf("code %q, want cancelled", got)
	}
	release()
	store.want(t, nil)
}

// A 200 that has already arrived when the check is cancelled saves nothing
// either. Cancelling the request cannot stop that one; the generation does.
func TestCancelledCheckIgnoresALateAnswer(t *testing.T) {
	for name, stop := range map[string]func(*AIKeyService){
		"cancel": func(s *AIKeyService) { s.CancelCheck() },
		"remove": func(s *AIKeyService) { s.RemoveKey() },
	} {
		store := &memoryAIKeyStore{}
		s, _ := newTestAIKeyService(t, store, answer(200))
		s.client.http.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
			stop(s)
			return &http.Response{StatusCode: 200, Header: http.Header{}, Body: http.NoBody, Request: r}, nil
		})
		if got := s.CheckAndSaveKey("anthropic", "k"); got != "cancelled" {
			t.Errorf("%s: code %q, want cancelled", name, got)
		}
		store.want(t, nil)
	}
}

// Cancelling with nothing running does not touch the next check.
func TestCancelCheckWithNothingRunning(t *testing.T) {
	store := &memoryAIKeyStore{}
	s, _ := newTestAIKeyService(t, store, answer(200))
	s.CancelCheck()
	if got := s.CheckAndSaveKey("google", "k"); got != "" {
		t.Errorf("code %q", got)
	}
	s.CancelCheck()
	store.want(t, &aiKey{"google", "k"})
}

func TestStateNeverCarriesTheKey(t *testing.T) {
	store := &memoryAIKeyStore{item: &aiKey{"openai", "made-up-secret"}}
	s, _ := newTestAIKeyService(t, store, answer(200))
	got := s.State()
	if !got.HasKey || got.Provider != "openai" || got.Problem != "" || !got.Available {
		t.Errorf("got %+v", got)
	}
	data, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), "made-up-secret") {
		t.Errorf("the state carries the key: %s", data)
	}
	var names map[string]any
	if err := json.Unmarshal(data, &names); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"available", "builders", "provider", "hasKey", "problem"} {
		if _, ok := names[name]; !ok {
			t.Errorf("no %q in %s", name, data)
		}
	}

	store.item = nil
	if got := s.State(); got.HasKey || got.Provider != "" || got.Problem != "" {
		t.Errorf("no key: got %+v", got)
	}
	store.failLoad = true
	if got := s.State(); got.HasKey || got.Provider != "" || got.Problem != "keychain_read" {
		t.Errorf("unreadable: got %+v", got)
	}
}

// A build that hides AI mode never touches the Keychain for it.
func TestStateReadsNothingWhenUnavailable(t *testing.T) {
	store := &memoryAIKeyStore{item: &aiKey{"openai", "made-up-secret"}}
	s, _ := newTestAIKeyService(t, store, answer(200))
	s.available = false
	got := s.State()
	if got.Available || got.HasKey || got.Provider != "" || got.Problem != "" || got.Builders == nil {
		t.Errorf("got %+v", got)
	}
	if store.loads != 0 {
		t.Errorf("the store was read %d times", store.loads)
	}
	s.available = true
	if got := s.State(); !got.HasKey || store.loads != 1 {
		t.Errorf("available: got %+v after %d reads", got, store.loads)
	}
	if s := NewAIKeyService(s.settings); s.available != aiModeAvailable {
		t.Errorf("the app's service has available %v, the build %v", s.available, aiModeAvailable)
	}
}

// Nor does it send a key, open a page or reset the setting, whatever calls it.
func TestNothingWorksWhenUnavailable(t *testing.T) {
	var requests atomic.Int32
	old := aiKey{"openai", "made-up-secret"}
	// Both would fail with another code if they were reached.
	store := &memoryAIKeyStore{item: &old, failSave: true, failDelete: true}
	s, opened := newTestAIKeyService(t, store, func(http.ResponseWriter, *http.Request) { requests.Add(1) })
	s.available = false
	if err := s.settings.update(func(c *Settings) { c.AIMode = "on" }); err != nil {
		t.Fatal(err)
	}
	if got := s.CheckAndSaveKey("anthropic", "k"); got != "unavailable" {
		t.Errorf("CheckAndSaveKey: code %q, want unavailable", got)
	}
	if got := s.RemoveKey(); got != "unavailable" {
		t.Errorf("RemoveKey: code %q, want unavailable", got)
	}
	if err := s.OpenKeyPage("anthropic"); err == nil {
		t.Error("OpenKeyPage: no error")
	}
	if n := requests.Load(); n != 0 {
		t.Errorf("%d requests", n)
	}
	if len(*opened) != 0 {
		t.Errorf("opened %q", *opened)
	}
	if got := s.settings.get().AIMode; got != "on" {
		t.Errorf("aiMode is %q, want on", got)
	}
	store.want(t, &aiKey{"openai", "made-up-secret"})
}

// A user's report needs the Keychain's status number; it never needs the key.
func TestKeychainFailuresAreLoggedWithoutTheKey(t *testing.T) {
	var logged bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&logged)
	defer log.SetOutput(previous)

	store := &memoryAIKeyStore{item: &aiKey{"openai", "made-up-secret"}, failLoad: true, failSave: true, failDelete: true}
	s, _ := newTestAIKeyService(t, store, answer(200))
	s.State()
	s.CheckAndSaveKey("openai", "made-up-secret")
	s.RemoveKey()
	for _, want := range []string{"load refused", "save refused", "delete refused"} {
		if strings.Count(logged.String(), want) != 1 {
			t.Errorf("%q is not in the log once: %s", want, logged.String())
		}
	}
	if strings.Contains(logged.String(), "made-up-secret") {
		t.Errorf("the log carries the key: %s", logged.String())
	}
}

// null in the frontend would break every builders.includes().
func TestStateBuildersIsNeverNull(t *testing.T) {
	want := 0
	if aiModeAvailable {
		want = 2
	}
	s, _ := newTestAIKeyService(t, &memoryAIKeyStore{}, answer(200))
	if got := s.State().Builders; got == nil || len(got) != want {
		t.Errorf("builders %#v, want %d", got, want)
	}
	saved := aiBuilders
	defer func() { aiBuilders = saved }()
	aiBuilders = nil
	if got := s.State().Builders; got == nil {
		t.Error("builders is nil")
	}
}

func TestStoredKey(t *testing.T) {
	store := &memoryAIKeyStore{}
	s, _ := newTestAIKeyService(t, store, answer(200))
	if k, ok, err := s.storedKey(); ok || err != nil || k != (aiKey{}) {
		t.Errorf("no key: %+v %v %v", k, ok, err)
	}
	want := aiKey{"google", "k"}
	store.item = &want
	if k, ok, err := s.storedKey(); !ok || err != nil || k != want {
		t.Errorf("got %+v %v %v", k, ok, err)
	}
	for _, bad := range []aiKey{{}, {"google", ""}, {"", "made-up-secret"}, {"mistral", "made-up-secret"}} {
		store.item = &bad
		k, ok, err := s.storedKey()
		if ok || err == nil || k != (aiKey{}) {
			t.Errorf("%+v: got %+v %v %v, want an error", bad, k, ok, err)
		} else if strings.Contains(err.Error(), "made-up-secret") {
			t.Errorf("the error carries the key: %v", err)
		}
		if got := s.State(); got.HasKey || got.Provider != "" || got.Problem != "keychain_read" {
			t.Errorf("%+v: state %+v", bad, got)
		}
	}
}

func TestRemoveKeyResetsTheDefault(t *testing.T) {
	store := &memoryAIKeyStore{item: &aiKey{"openai", "k"}, failDelete: true}
	s, _ := newTestAIKeyService(t, store, answer(200))
	if err := s.settings.update(func(c *Settings) { c.AIMode = "on" }); err != nil {
		t.Fatal(err)
	}
	if got := s.RemoveKey(); got != "keychain_delete" {
		t.Errorf("code %q, want keychain_delete", got)
	}
	store.want(t, &aiKey{"openai", "k"})
	if got := s.settings.get().AIMode; got != "on" {
		t.Errorf("after a failed delete aiMode is %q, want on", got)
	}
	store.failDelete = false
	if got := s.RemoveKey(); got != "" {
		t.Errorf("code %q", got)
	}
	store.want(t, nil)
	if got := s.settings.get().AIMode; got != "unasked" {
		t.Errorf("aiMode is %q, want unasked", got)
	}
}

func TestOpenKeyPage(t *testing.T) {
	s, opened := newTestAIKeyService(t, &memoryAIKeyStore{}, answer(200))
	for _, provider := range aiProviderIDs {
		if err := s.OpenKeyPage(provider); err != nil {
			t.Errorf("%s: %v", provider, err)
		}
	}
	if err := s.OpenKeyPage("mistral"); err == nil {
		t.Error("an unknown provider is not an error")
	}
	want := []string{
		"https://platform.claude.com/keys/api-keys",
		"https://platform.openai.com/settings/organization/api-keys",
		"https://aistudio.google.com/apikey",
	}
	if !reflect.DeepEqual(*opened, want) {
		t.Errorf("opened %q, want %q", *opened, want)
	}
}

// Wails logs every bound call's arguments at Debug, and CheckAndSaveKey's
// are a key. Its default level, Info, leaves them out; main.go must not
// choose another level or logger.
func TestMainKeepsWailsLogLevel(t *testing.T) {
	f, err := parser.ParseFile(token.NewFileSet(), "main.go", nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	ast.Inspect(f, func(n ast.Node) bool {
		lit, ok := n.(*ast.CompositeLit)
		if !ok {
			return true
		}
		if sel, ok := lit.Type.(*ast.SelectorExpr); !ok || sel.Sel.Name != "Options" {
			return true
		}
		found = true
		for _, e := range lit.Elts {
			if kv, ok := e.(*ast.KeyValueExpr); ok {
				if name, ok := kv.Key.(*ast.Ident); ok && (name.Name == "LogLevel" || name.Name == "Logger") {
					t.Errorf("application.Options sets %s, which can log API keys", name.Name)
				}
			}
		}
		return true
	})
	if !found {
		t.Error("no application.Options in main.go")
	}
}
