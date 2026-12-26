package main

import (
	"bytes"
	"context"
	"io"
	"log"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

var aiProviderIDs = []string{"anthropic", "openai", "google"}

// testAIClient is an aiClient whose providers keep their paths and headers
// but are all at base, so no test can reach a real provider.
func testAIClient(t *testing.T, base string) *aiClient {
	t.Helper()
	providers := maps.Clone(aiProviders)
	for id, p := range providers {
		u, err := url.Parse(p.modelsURL)
		if err != nil {
			t.Fatal(err)
		}
		p.modelsURL = base + u.Path
		if u, err = url.Parse(p.generateURL); err != nil {
			t.Fatal(err)
		}
		p.generateURL = base + u.Path
		providers[id] = p
	}
	c := newAIClient("9.9.9")
	c.providers = providers
	return c
}

// roundTrip stands in for the network where a test needs the answer itself.
type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestAIProviderTable(t *testing.T) {
	want := map[string]string{
		"anthropic": "https://api.anthropic.com/v1/models",
		"openai":    "https://api.openai.com/v1/models",
		"google":    "https://generativelanguage.googleapis.com/v1beta/models",
	}
	if len(aiProviders) != len(want) {
		t.Errorf("%d providers, want %d", len(aiProviders), len(want))
	}
	for id, u := range want {
		if got := aiProviders[id].modelsURL; got != u {
			t.Errorf("%s: models address %q, want %q", id, got, u)
		}
	}
	if aiCheckTimeout != 15*time.Second || newAIClient("").timeout != aiCheckTimeout {
		t.Errorf("timeout %v, want 15s", newAIClient("").timeout)
	}
}

func TestAIProviderEquationTable(t *testing.T) {
	want := map[string][2]string{
		"anthropic": {"https://api.anthropic.com/v1/messages", "claude-opus-5-6"},
		"openai":    {"https://api.openai.com/v1/responses", "gpt-6.2-sol"},
		"google":    {"https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:generateContent", "gemini-4-neon"},
	}
	for id, w := range want {
		if p := aiProviders[id]; p.generateURL != w[0] || p.model != w[1] {
			t.Errorf("%s: %q %q, want %q", id, p.generateURL, p.model, w)
		}
	}
	c := newAIClient("")
	if aiEquationTimeout != 120*time.Second || c.equationTimeout != aiEquationTimeout {
		t.Errorf("timeout %v, want 120s", c.equationTimeout)
	}
}

func TestCheckKeyRequest(t *testing.T) {
	const key = "made-up-key"
	for _, tc := range []struct{ provider, path, header, value string }{
		{"anthropic", "/v1/models", "X-Api-Key", key},
		{"openai", "/v1/models", "Authorization", "Bearer " + key},
		{"google", "/v1beta/models", "X-Goog-Api-Key", key},
	} {
		t.Run(tc.provider, func(t *testing.T) {
			var requests atomic.Int32
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				requests.Add(1)
				if r.Method != http.MethodGet || r.RequestURI != tc.path {
					t.Errorf("got %s %s, want GET %s", r.Method, r.RequestURI, tc.path)
				}
				if got := r.Header.Get(tc.header); got != tc.value {
					t.Errorf("%s = %q, want %q", tc.header, got, tc.value)
				}
				for name, values := range r.Header {
					if name != tc.header && strings.Contains(strings.Join(values, " "), key) {
						t.Errorf("the key is also in %s", name)
					}
				}
				version := ""
				if tc.provider == "anthropic" {
					version = "2026-10-21"
				}
				if got := r.Header.Get("anthropic-version"); got != version {
					t.Errorf("anthropic-version = %q, want %q", got, version)
				}
				if got := r.Header.Get("User-Agent"); got != "HalmosEditor/9.9.9" {
					t.Errorf("User-Agent = %q", got)
				}
				if body, _ := io.ReadAll(r.Body); len(body) != 0 {
					t.Errorf("body %q, want none", body)
				}
			}))
			defer srv.Close()
			if code := testAIClient(t, srv.URL).checkKey(context.Background(), tc.provider, key); code != "" {
				t.Errorf("code %q", code)
			}
			if n := requests.Load(); n != 1 {
				t.Errorf("%d requests, want 1", n)
			}
		})
	}
}

func TestCheckKeyAnswers(t *testing.T) {
	const key = "made-up-key"
	var logged bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&logged)
	defer log.SetOutput(previous)

	for _, tc := range []struct {
		status    int
		code      string
		providers []string
	}{
		{200, "", aiProviderIDs},
		{401, "refused", aiProviderIDs},
		{400, "refused", []string{"google"}},
		{400, "not_usable", []string{"anthropic"}},
		{400, "busy", []string{"openai"}},
		{403, "not_usable", aiProviderIDs},
		{402, "no_credit", aiProviderIDs},
		{429, "busy", aiProviderIDs},
		{500, "busy", aiProviderIDs},
		{529, "busy", aiProviderIDs},
		{302, "busy", aiProviderIDs},
		{418, "busy", aiProviderIDs},
		{204, "busy", aiProviderIDs}, // only a 200 accepts a key
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(tc.status)
			if tc.status != http.StatusNoContent {
				_, _ = io.WriteString(w, "Incorrect API key provided: "+key)
			}
		}))
		for _, provider := range tc.providers {
			if got := testAIClient(t, srv.URL).checkKey(context.Background(), provider, key); got != tc.code {
				t.Errorf("%s %d: code %q, want %q", provider, tc.status, got, tc.code)
			}
		}
		srv.Close()
	}
	if logged.Len() != 0 {
		t.Errorf("a check logged %q", logged.String())
	}
}

// unreadBody fails the test when it is read, and records its closing.
type unreadBody struct {
	t      *testing.T
	closed bool
}

func (b *unreadBody) Read([]byte) (int, error) {
	b.t.Error("the answer's body was read")
	return 0, io.EOF
}

func (b *unreadBody) Close() error {
	b.closed = true
	return nil
}

// The body can repeat part of the key, so it is never read.
func TestCheckKeyLeavesTheBodyUnread(t *testing.T) {
	for _, status := range []int{200, 401, 500} {
		body := &unreadBody{t: t}
		c := testAIClient(t, "http://provider.test")
		c.http.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: status, Header: http.Header{}, Body: body, Request: r}, nil
		})
		c.checkKey(context.Background(), "openai", "k")
		if !body.closed {
			t.Errorf("%d: the body was not closed", status)
		}
	}
}

func TestCheckKeyDoesNotFollowRedirects(t *testing.T) {
	var followed atomic.Int32
	target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { followed.Add(1) }))
	defer target.Close()
	srv := httptest.NewServer(http.RedirectHandler(target.URL, http.StatusFound))
	defer srv.Close()
	for _, provider := range aiProviderIDs {
		if got := testAIClient(t, srv.URL).checkKey(context.Background(), provider, "k"); got != "busy" {
			t.Errorf("%s: code %q, want busy", provider, got)
		}
	}
	if n := followed.Load(); n != 0 {
		t.Errorf("the redirect's target received %d requests", n)
	}
}

func TestCheckKeyUnreachable(t *testing.T) {
	closed := httptest.NewServer(http.NotFoundHandler())
	closed.Close()
	release := make(chan struct{})
	slow := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-release }))
	defer slow.Close()
	defer close(release)
	for _, provider := range aiProviderIDs {
		if got := testAIClient(t, closed.URL).checkKey(context.Background(), provider, "k"); got != "unreachable" {
			t.Errorf("%s, closed server: code %q", provider, got)
		}
		c := testAIClient(t, slow.URL)
		c.timeout = 20 * time.Millisecond
		if got := c.checkKey(context.Background(), provider, "k"); got != "unreachable" {
			t.Errorf("%s, timeout: code %q", provider, got)
		}
	}
}
