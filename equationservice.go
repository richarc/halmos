package main

import (
	"context"
	"log"
	"sync"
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

func NewEquationService(keys *AIKeyService, docs *DocumentService) *EquationService {
	return &EquationService{keys: keys, docs: docs}
}

// Ask sends req to the stored key's provider, cancelling any question still in
// progress. Besides the codes of an answer it returns cancelled, no_key,
// keychain_read and, in a build without AI mode, unavailable.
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
	defer s.mu.Unlock()
	if s.gen != gen {
		return fail("cancelled")
	}
	s.cancel = nil
	if answer.Code == "refused" {
		s.keys.keyRefused(k)
	}
	return answer
}

// Cancel stops the question in progress. Its answer is not returned, even if
// it has already arrived.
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
