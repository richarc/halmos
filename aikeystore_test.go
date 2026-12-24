//go:build darwin

package main

import (
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
)

// These touch the real login keychain, under a service name of their own.
// CI runners have no unlocked login keychain, so they are skipped there.
const testAIKeychainService = "com.qxquantum.hermes.ai.test"

func aiKeyStoreForTest(t *testing.T) aiKeyStore {
	t.Helper()
	if os.Getenv("CI") != "" {
		t.Skip("no login keychain on CI")
	}
	s := newAIKeyStore(testAIKeychainService)
	// Before as well as after: an interrupted run can leave the item behind.
	_ = s.Delete()
	t.Cleanup(func() { _ = s.Delete() })
	return s
}

func TestAIKeyStoreRoundTrip(t *testing.T) {
	s := aiKeyStoreForTest(t)
	if _, ok, err := s.Load(); ok || err != nil {
		t.Fatalf("empty Load = ok %v, err %v", ok, err)
	}
	for _, k := range []aiKey{{Provider: "anthropic", Key: "k1"}, {Provider: "openai", Key: "k2"}} {
		if err := s.Save(k); err != nil {
			t.Fatalf("Save: %v", err)
		}
		if got, ok, err := s.Load(); !ok || err != nil || got != k {
			t.Fatalf("Load = %+v %v %v, want %+v", got, ok, err, k)
		}
	}
	if err := s.Delete(); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if _, ok, err := s.Load(); ok || err != nil {
		t.Fatalf("after Delete: ok %v, err %v", ok, err)
	}
	if err := s.Delete(); err != nil {
		t.Fatalf("Delete of a missing item: %v", err)
	}
}

func TestAIKeyStoreUnreadableItem(t *testing.T) {
	s := aiKeyStoreForTest(t)
	if err := keychainSave(testAIKeychainService, "key", []byte("not json")); err != nil {
		t.Fatalf("keychainSave: %v", err)
	}
	_, ok, err := s.Load()
	if ok || err == nil {
		t.Fatalf("Load = ok %v, err %v, want an error", ok, err)
	}
	// The json error quotes characters of the item, which holds a key.
	var syntax *json.SyntaxError
	if errors.As(err, &syntax) || strings.Contains(err.Error(), "invalid character") ||
		strings.Contains(err.Error(), "not json") {
		t.Fatalf("error repeats the item: %v", err)
	}
	k := aiKey{Provider: "google", Key: "k3"}
	if err := s.Save(k); err != nil {
		t.Fatalf("Save over an unreadable item: %v", err)
	}
	if got, ok, err := s.Load(); !ok || err != nil || got != k {
		t.Fatalf("Load = %+v %v %v", got, ok, err)
	}
}
