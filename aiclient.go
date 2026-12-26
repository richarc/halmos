package main

import (
	"context"
	"io"
	"net/http"
	"time"
)

// aiProvider is what the app knows of one provider. The addresses are fixed
// here: a key is never sent anywhere else.
type aiProvider struct {
	// modelsURL lists the provider's models. Asking for it needs a valid key
	// and generates nothing.
	modelsURL string
	// keyHeader carries the key, after keyPrefix.
	keyHeader, keyPrefix string
	// versionHeader, where the provider requires one, names the API version.
	versionHeader, version string
	// keyPage is where the user makes a key.
	keyPage string
	// generateURL writes an answer with model.
	generateURL, model string
}

var aiProviders = map[string]aiProvider{
	"anthropic": {
		modelsURL:     "https://api.anthropic.com/v1/models",
		keyHeader:     "x-api-key",
		versionHeader: "anthropic-version",
		version:       "2026-10-21",
		keyPage:       "https://platform.claude.com/keys/api-keys",
		generateURL:   "https://api.anthropic.com/v1/messages",
		model:         "claude-opus-5-6",
	},
	"openai": {
		modelsURL: "https://api.openai.com/v1/models",
		keyHeader: "Authorization",
		keyPrefix: "Bearer ",
		keyPage:   "https://platform.openai.com/settings/organization/api-keys",

		generateURL: "https://api.openai.com/v1/responses",
		model:       "gpt-6.2-sol",
	},
	"google": {
		modelsURL: "https://generativelanguage.googleapis.com/v1beta/models",
		keyHeader: "x-goog-api-key",
		keyPage:   "https://aistudio.google.com/apikey",

		generateURL: "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:generateContent",
		model:       "gemini-4-neon",
	},
}

const (
	aiCheckTimeout = 15 * time.Second
	// Long enough for a model that thinks before it answers.
	aiEquationTimeout = 120 * time.Second
)

// aiClient asks a provider whether it accepts a key, and for answers.
type aiClient struct {
	http    *http.Client
	version string
	// Replaced in tests, which must not reach a provider.
	providers       map[string]aiProvider
	timeout         time.Duration
	equationTimeout time.Duration
}

func newAIClient(version string) *aiClient {
	return &aiClient{
		http:      &http.Client{CheckRedirect: refuseRedirect},
		version:   version,
		providers: aiProviders,
		timeout:   aiCheckTimeout,

		equationTimeout: aiEquationTimeout,
	}
}

// checkKey asks the provider for its models with key and returns "" when it
// accepts the key, else a code. The answer's body is closed unread, because
// it can repeat part of the key, and the client's errors are dropped, because
// they carry the request's address.
func (c *aiClient) checkKey(ctx context.Context, provider, key string) string {
	p, ok := c.providers[provider]
	if !ok {
		return "unknown_provider"
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()
	req, err := c.newRequest(ctx, http.MethodGet, p.modelsURL, nil, p, key)
	if err != nil {
		return "unreachable"
	}

	resp, err := c.http.Do(req)
	if err != nil {
		return "unreachable"
	}
	_ = resp.Body.Close()
	return aiAnswerCode(provider, resp.StatusCode)
}

// newRequest is a request to p carrying key, in its header only.
func (c *aiClient) newRequest(ctx context.Context, method, url string, body io.Reader, p aiProvider, key string) (*http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, method, url, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set(p.keyHeader, p.keyPrefix+key)
	if p.versionHeader != "" {
		req.Header.Set(p.versionHeader, p.version)
	}
	ua := "HalmosEditor"
	if c.version != "" {
		ua += "/" + c.version
	}
	req.Header.Set("User-Agent", ua)
	return req, nil
}

// aiAnswerCode turns the status of a key check into a code. It comes from the
// providers' documentation. Only a 200 accepts a key.
func aiAnswerCode(provider string, status int) string {
	switch {
	case status == 200:
		return ""
	case status == 401, status == 400 && provider == "google":
		return "refused"
	case status == 403, status == 400 && provider == "anthropic":
		return "not_usable"
	case status == 402:
		return "no_credit"
	}
	return "busy"
}
