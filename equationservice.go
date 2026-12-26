package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"log"
	"sync"
	"time"
)

// EquationService is the frontend's way to ask the user's AI provider for an
// equation, one question at a time.
type EquationService struct {
	keys *AIKeyService
	// docs has the open document, for recording an inserted equation.
	docs *DocumentService

	// mu guards the question in progress. gen counts questions and cancels:
	// an answer is returned only if it is unchanged.
	mu     sync.Mutex
	cancel context.CancelFunc
	gen    int
}

// EquationInserted is what the frontend knows of an equation it has just put
// into the document. Context is empty when the paragraph was not sent.
type EquationInserted struct {
	Provider      string   `json:"provider"`
	Model         string   `json:"model"`
	AnsweredBy    string   `json:"answeredBy"`
	Description   string   `json:"description"`
	Corrections   []string `json:"corrections"`
	Context       string   `json:"context"`
	LatexGiven    string   `json:"latexGiven"`
	LatexInserted string   `json:"latexInserted"`
	Section       string   `json:"section"`
}

func NewEquationService(keys *AIKeyService, docs *DocumentService) *EquationService {
	return &EquationService{keys: keys, docs: docs}
}

// Ask sends req to the stored key's provider, cancelling any question still in
// progress. Besides the codes of an answer it returns cancelled, no_key,
// keychain_read and, when AI mode is not available, unavailable.
func (s *EquationService) Ask(req EquationRequest) EquationAnswer {
	fail := func(code string) EquationAnswer {
		return EquationAnswer{Code: code, Forms: []EquationForm{}}
	}
	if !s.keys.available {
		return fail("unavailable")
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s.mu.Lock()
	gen := s.cancelLocked()
	s.cancel = cancel
	s.mu.Unlock()

	var answer EquationAnswer
	// Counted before the key is read: a save in between only costs the note
	// that the key was refused.
	writes := s.keys.writeCount()
	k, ok, err := s.keys.storedKey()
	switch {
	case err != nil:
		log.Printf("ai: reading the key: %v", err)
		answer = fail("keychain_read")
	case !ok:
		answer = fail("no_key")
	default:
		answer = s.keys.client.equation(ctx, k, req)
	}

	s.mu.Lock()
	cancelled := s.gen != gen
	if !cancelled {
		s.cancel = nil
	}
	s.mu.Unlock()
	if cancelled {
		return fail("cancelled")
	}
	// Outside mu: it can wait for a write to the Keychain, and Cancel must not.
	if answer.Code == "refused" {
		s.keys.keyRefused(k, writes)
	}
	return answer
}

// Cancel stops the question in progress. Its answer is not returned, even if
// it has just arrived; only a refusal that Ask is already noting still is.
func (s *EquationService) Cancel() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cancelLocked()
}

// cancelLocked stops any question and returns the new generation.
func (s *EquationService) cancelLocked() int {
	if s.cancel != nil {
		s.cancel()
		s.cancel = nil
	}
	s.gen++
	return s.gen
}

// Inserted adds the equation to the open document's AI-use record. If that
// cannot be written, record:failed says so and the entry is kept for the next
// save (airecordkeeper.go).
func (s *EquationService) Inserted(e EquationInserted) {
	id := make([]byte, 16)
	_, _ = rand.Read(id) // never fails
	s.docs.recordInserted(aiRecordEntry{
		ID:            hex.EncodeToString(id),
		At:            time.Now().UTC().Format(time.RFC3339),
		Feature:       "equation",
		Halmos:        s.docs.version(),
		Provider:      e.Provider,
		Model:         e.Model,
		AnsweredBy:    e.AnsweredBy,
		Description:   e.Description,
		Corrections:   e.Corrections,
		Context:       e.Context,
		LatexGiven:    e.LatexGiven,
		LatexInserted: e.LatexInserted,
		Section:       e.Section,
		Fingerprint:   equationFingerprint(e.LatexInserted),
	})
}
