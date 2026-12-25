package main

import (
	"context"
	"errors"
	"log"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// AIKeyService is the frontend's way to the user's own AI provider key:
// checking and saving one, saying whether there is one, removing it, and
// opening the page where the provider issues them. No method returns the key;
// the AI features read it in Go with storedKey. In a build without AI mode it
// does nothing: no request, no Keychain access, no page opened.
type AIKeyService struct {
	// available is aiModeAvailable, the build's switch; a field so the tests
	// cover both values in every build.
	available bool
	store     aiKeyStore
	client    *aiClient
	settings  *settingsStore
	openURL   func(url string) error

	// mu guards the check in progress, and every write to the store, so a
	// cancel comes wholly before a save or wholly after it. gen counts
	// checks, cancels and removals: a check saves only if it is unchanged.
	mu     sync.Mutex
	cancel context.CancelFunc
	gen    int
	// refused is the key a provider last would not accept, or zero. It is
	// held in memory only, and guarded by mu.
	refused aiKey
	// writes counts the saves and removals, and is guarded by mu.
	writes int
}

func NewAIKeyService(settings *settingsStore) *AIKeyService {
	return &AIKeyService{
		available: aiModeAvailable,
		store:     newAIKeyStore(aiKeychainService),
		client:    newAIClient(appVersion()),
		settings:  settings,
		openURL:   func(u string) error { return application.Get().Browser.OpenURL(u) },
	}
}

// AIState is what the frontend knows about AI mode. It never holds the key.
type AIState struct {
	// Available is the build's switch (aimode_on.go).
	Available bool `json:"available"`
	// Builders lists the builders that have AI help; never nil.
	Builders []string `json:"builders"`
	Provider string   `json:"provider"`
	HasKey   bool     `json:"hasKey"`
	// Problem is keychain_read when the stored key could not be read, and
	// refused when its provider would not accept it.
	Problem string `json:"problem"`
}

// State says whether there is a key, and whose. In a build without AI mode it
// leaves the Keychain alone.
func (s *AIKeyService) State() AIState {
	state := AIState{Available: s.available, Builders: append([]string{}, aiBuilders...)}
	if !s.available {
		return state
	}
	k, ok, err := s.storedKey()
	if err != nil {
		// Here and below, a store's error is a status number or fixed text,
		// never the key.
		log.Printf("ai: reading the key: %v", err)
		state.Problem = "keychain_read"
		return state
	}
	state.Provider, state.HasKey = k.Provider, ok
	s.mu.Lock()
	defer s.mu.Unlock()
	if ok && k == s.refused {
		state.Problem = "refused"
	}
	return state
}

// writeCount is for keyRefused, and is taken before the key is read.
func (s *AIKeyService) writeCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.writes
}

// keyRefused records that k's provider would not accept it, so that State asks
// for a new key while k is the one stored. A refusal from before the latest
// save or removal is ignored: the same key may have been accepted since.
func (s *AIKeyService) keyRefused(k aiKey, writes int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.writes == writes {
		s.refused = k
	}
}

// storedKey reads the key for the AI features. An item that does not name a
// known provider, or has no key, is an error, as one that cannot be read is.
func (s *AIKeyService) storedKey() (aiKey, bool, error) {
	k, ok, err := s.store.Load()
	if err != nil || !ok {
		return aiKey{}, false, err
	}
	if _, known := aiProviders[k.Provider]; !known || k.Key == "" {
		return aiKey{}, false, errors.New("keychain: unusable AI key")
	}
	return k, true, nil
}

// CheckAndSaveKey asks the provider about key and stores it if accepted,
// replacing the one before. It returns "" when saved, else a code; whatever
// goes wrong, the old key stays. A check already running is cancelled. In a
// build without AI mode it returns unavailable.
//
// Wails logs the arguments of every bound call at Debug level, and one of
// these is the key. The app keeps Wails' default level, Info, so it is not
// logged: never set LogLevel or Logger in main.go
// (TestMainKeepsWailsLogLevel).
func (s *AIKeyService) CheckAndSaveKey(provider, key string) string {
	if !s.available {
		return "unavailable"
	}
	if _, ok := aiProviders[provider]; !ok {
		return "unknown_provider"
	}
	key = strings.TrimSpace(key)
	if !wellFormedAIKey(key) {
		return "malformed"
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s.mu.Lock()
	gen := s.cancelLocked()
	s.cancel = cancel
	s.mu.Unlock()

	code := s.client.checkKey(ctx, provider, key)

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.gen != gen {
		return "cancelled"
	}
	s.cancel = nil
	if code != "" {
		return code
	}
	if err := s.store.Save(aiKey{Provider: provider, Key: key}); err != nil {
		log.Printf("ai: saving the key: %v", err)
		return "keychain_save"
	}
	s.refused = aiKey{}
	s.writes++
	return ""
}

// wellFormedAIKey reports whether key could be one: visible ASCII only, and
// no quotes, which mean it was copied out of code.
func wellFormedAIKey(key string) bool {
	if key == "" {
		return false
	}
	for _, r := range key {
		if r < '!' || r > '~' || r == '"' || r == '\'' || r == '`' {
			return false
		}
	}
	return true
}

// CancelCheck stops the check in progress. Its key is not saved, even if the
// provider has already answered.
func (s *AIKeyService) CancelCheck() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cancelLocked()
}

// cancelLocked stops any check and returns the new generation.
func (s *AIKeyService) cancelLocked() int {
	if s.cancel != nil {
		s.cancel()
		s.cancel = nil
	}
	s.gen++
	return s.gen
}

// RemoveKey deletes the key and sets aiMode back to unasked. It returns ""
// or keychain_delete, when the key and the setting are as they were. A check
// in progress is cancelled, so it cannot save a key after this. In a build
// without AI mode it returns unavailable.
func (s *AIKeyService) RemoveKey() string {
	if !s.available {
		return "unavailable"
	}
	s.mu.Lock()
	s.cancelLocked()
	err := s.store.Delete()
	if err == nil {
		s.refused = aiKey{}
		s.writes++
	}
	s.mu.Unlock()
	if err != nil {
		log.Printf("ai: removing the key: %v", err)
		return "keychain_delete"
	}
	// Outside mu: the store's onChanged rebuilds the menu. A failure is only
	// logged: the key is gone, which is what was asked. The old default stays,
	// though, and a key added later would find it: with "on", Insert opens in
	// AI mode without the question.
	if err := s.settings.update(func(c *Settings) { c.AIMode = "unasked" }); err != nil {
		log.Printf("ai: resetting aiMode: %v", err)
	}
	return ""
}

// OpenKeyPage opens the provider's page for making a key in the browser. In a
// build without AI mode it returns an error.
func (s *AIKeyService) OpenKeyPage(provider string) error {
	if !s.available {
		return errors.New("AI mode is not available in this build")
	}
	p, ok := aiProviders[provider]
	if !ok {
		return errors.New("unknown AI provider")
	}
	return s.openURL(p.keyPage)
}
