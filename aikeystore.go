package main

import (
	"encoding/json"
	"errors"
)

// aiKeychainService names the Keychain item holding the user's own AI
// provider key.
const aiKeychainService = "com.qxquantum.hermes.ai"

// aiKeyAccount is the one account under that service. One item means that
// changing provider is a single update, so there are never two keys.
const aiKeyAccount = "key"

// aiKey is the stored key and the provider it belongs to.
type aiKey struct {
	Provider string `json:"provider"`
	Key      string `json:"key"`
}

// aiKeyStore keeps at most one AI key.
type aiKeyStore interface {
	Load() (aiKey, bool, error)
	Save(aiKey) error
	Delete() error
}

// keychainAIKeyStore keeps the key as JSON in a generic password item.
type keychainAIKeyStore struct{ service string }

func newAIKeyStore(service string) aiKeyStore { return keychainAIKeyStore{service: service} }

func (s keychainAIKeyStore) Load() (aiKey, bool, error) {
	data, ok, err := keychainLoad(s.service, aiKeyAccount)
	if !ok || err != nil {
		return aiKey{}, false, err
	}
	var k aiKey
	if err := json.Unmarshal(data, &k); err != nil {
		// Not wrapped: the json error can quote the item, which holds a key.
		return aiKey{}, false, errors.New("keychain: unreadable AI key")
	}
	return k, true, nil
}

func (s keychainAIKeyStore) Save(k aiKey) error {
	data, err := json.Marshal(k)
	if err != nil {
		return err
	}
	return keychainSave(s.service, aiKeyAccount, data)
}

func (s keychainAIKeyStore) Delete() error {
	return keychainDelete(s.service, aiKeyAccount)
}
