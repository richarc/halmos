package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"
)

const equationTestKey = "made-up-key"

const equationSchemaJSON = `{
	"type": "object",
	"properties": {
		"found": {"type": "boolean"},
		"message": {"type": "string"},
		"forms": {"type": "array", "items": {
			"type": "object",
			"properties": {
				"latex": {"type": "string"},
				"summary": {"type": "string"},
				"changed": {"type": "string"},
				"symbols": {"type": "array", "items": {
					"type": "object",
					"properties": {"symbol": {"type": "string"}, "meaning": {"type": "string"}},
					"required": ["symbol", "meaning"],
					"additionalProperties": false
				}}
			},
			"required": ["latex", "summary", "changed", "symbols"],
			"additionalProperties": false
		}}
	},
	"required": ["found", "message", "forms"],
	"additionalProperties": false
}`

const goodAnswer = `{"found":true,"message":"","forms":[{"latex":"E = mc^2","summary":"Mass and energy.","changed":"","symbols":[{"symbol":"E","meaning":"energy"}]}]}`

// jsonString is s as a JSON string.
func jsonString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// providerReply is a complete answer of the provider's, carrying text.
func providerReply(provider, text string) string {
	switch provider {
	case "anthropic":
		return `{"model":"answered-model","stop_reason":"end_turn","content":[{"type":"thinking","thinking":"hm"},{"type":"text","text":` + jsonString(text) + `}]}`
	case "openai":
		return `{"model":"answered-model","status":"completed","output":[{"type":"reasoning","summary":[]},{"type":"message","content":[{"type":"output_text","text":` + jsonString(text) + `}]}]}`
	}
	// Google splits the answer into parts, and marks its thinking.
	half := len(text) / 2
	return `{"modelVersion":"answered-model","candidates":[{"finishReason":"STOP","content":{"parts":[{"text":"hm","thought":true},{"text":` +
		jsonString(text[:half]) + `},{"text":` + jsonString(text[half:]) + `}]}}]}`
}

// askEquation asks the provider's stand-in, which answers with status and body.
func askEquation(t *testing.T, provider string, status int, body string, req EquationRequest) EquationAnswer {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}))
	defer srv.Close()
	return testAIClient(t, srv.URL).equation(context.Background(), aiKey{Provider: provider, Key: equationTestKey}, req)
}

// sentEquation returns the request the provider's stand-in received.
func sentEquation(t *testing.T, provider string, req EquationRequest) (*http.Request, []byte) {
	t.Helper()
	var got *http.Request
	var body []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.Clone(context.Background())
		body, _ = io.ReadAll(r.Body)
		_, _ = io.WriteString(w, providerReply(provider, goodAnswer))
	}))
	defer srv.Close()
	a := testAIClient(t, srv.URL).equation(context.Background(), aiKey{Provider: provider, Key: equationTestKey}, req)
	if a.Code != "" {
		t.Fatalf("%s: code %q", provider, a.Code)
	}
	return got, body
}

func jsonValue(t *testing.T, data string) any {
	t.Helper()
	var v any
	if err := json.Unmarshal([]byte(data), &v); err != nil {
		t.Fatalf("%v in %s", err, data)
	}
	return v
}

func noToolKeys(t *testing.T, v any) {
	t.Helper()
	switch v := v.(type) {
	case map[string]any:
		for k, inner := range v {
			if k == "tools" || k == "functions" || k == "tool_choice" {
				t.Errorf("the request has %q", k)
			}
			noToolKeys(t, inner)
		}
	case []any:
		for _, inner := range v {
			noToolKeys(t, inner)
		}
	}
}

func TestEquationRequestBody(t *testing.T) {
	system := jsonString(equationInstructions)
	user := jsonString(`{"description":"heat equation","placement":"on lines of its own"}`)
	for _, tc := range []struct{ provider, path, header, value, body string }{
		{"anthropic", "/v1/messages", "X-Api-Key", equationTestKey, `{
			"model": "claude-opus-5-6",
			"system": ` + system + `,
			"messages": [{"role": "user", "content": ` + user + `}],
			"output_config": {"effort": "medium", "format": {"type": "json_schema", "schema": ` + equationSchemaJSON + `}},
			"max_tokens": 16000
		}`},
		{"openai", "/v1/responses", "Authorization", "Bearer " + equationTestKey, `{
			"model": "gpt-6.2-sol",
			"input": [{"role": "system", "content": ` + system + `}, {"role": "user", "content": ` + user + `}],
			"text": {"format": {"type": "json_schema", "name": "equation", "strict": true, "schema": ` + equationSchemaJSON + `}},
			"reasoning": {"effort": "medium"},
			"max_output_tokens": 16000,
			"store": false
		}`},
		{"google", "/v1beta/models/gemini-4-neon:generateContent", "X-Goog-Api-Key", equationTestKey, `{
			"systemInstruction": {"parts": [{"text": ` + system + `}]},
			"contents": [{"role": "user", "parts": [{"text": ` + user + `}]}],
			"generationConfig": {
				"responseMimeType": "application/json",
				"responseJsonSchema": ` + equationSchemaJSON + `,
				"thinkingConfig": {"thinkingLevel": "MEDIUM"},
				"maxOutputTokens": 16000
			}
		}`},
	} {
		t.Run(tc.provider, func(t *testing.T) {
			r, body := sentEquation(t, tc.provider, EquationRequest{Description: "heat equation"})
			if r.Method != http.MethodPost || r.RequestURI != tc.path {
				t.Errorf("got %s %s, want POST %s", r.Method, r.RequestURI, tc.path)
			}
			got := jsonValue(t, string(body))
			if want := jsonValue(t, tc.body); !reflect.DeepEqual(got, want) {
				t.Errorf("body\n%s\nwant\n%s", body, tc.body)
			}
			noToolKeys(t, got)
			// The order of the schema's properties is the order a model writes in.
			var compact bytes.Buffer
			if err := json.Compact(&compact, []byte(equationSchemaJSON)); err != nil {
				t.Fatal(err)
			}
			if !bytes.Contains(body, compact.Bytes()) {
				t.Errorf("the schema is not sent in order: %s", body)
			}
			if got := r.Header.Get(tc.header); got != tc.value {
				t.Errorf("%s = %q, want %q", tc.header, got, tc.value)
			}
			for name, values := range r.Header {
				if name != tc.header && strings.Contains(strings.Join(values, " "), equationTestKey) {
					t.Errorf("the key is also in %s", name)
				}
			}
			if bytes.Contains(body, []byte(equationTestKey)) {
				t.Error("the key is in the body")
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
			if got := r.Header.Get("Content-Type"); got != "application/json" {
				t.Errorf("Content-Type = %q", got)
			}
		})
	}
}

// authorMessage is the author's message in a request's body, as sent.
func authorMessage(t *testing.T, provider string, body []byte) string {
	t.Helper()
	var b struct {
		Messages, Input []struct{ Role, Content string }
		Contents        []struct{ Parts []struct{ Text string } }
	}
	if err := json.Unmarshal(body, &b); err != nil {
		t.Fatal(err)
	}
	switch provider {
	case "anthropic":
		return b.Messages[0].Content
	case "openai":
		return b.Input[1].Content
	}
	return b.Contents[0].Parts[0].Text
}

func TestEquationMessageParts(t *testing.T) {
	const awkward = "He said \"\\frac{a}{b}\"\nand <b>"
	const block, sentence = "on lines of its own", "inside a sentence"
	for _, tc := range []struct {
		name string
		req  EquationRequest
		want map[string]any
	}{
		{"first", EquationRequest{Description: awkward},
			map[string]any{"placement": block, "description": awkward}},
		{"paragraph", EquationRequest{Description: "d", Context: "c"},
			map[string]any{"placement": block, "description": "d", "background": "c"}},
		{"inside a sentence", EquationRequest{Description: "d", Inline: true},
			map[string]any{"placement": sentence, "description": "d"}},
		{"correction and retry inside a sentence", EquationRequest{Description: "d", Inline: true, Latex: "x", Corrections: []string{"one"}, Failed: "$", FailedError: "e"},
			map[string]any{"placement": sentence, "description": "d", "current_latex": "x", "correction": "one", "failed_latex": "$", "katex_error": "e"}},
		{"first correction", EquationRequest{Description: "d", Latex: "x", Corrections: []string{"one"}},
			map[string]any{"placement": block, "description": "d", "current_latex": "x", "correction": "one"}},
		{"later correction", EquationRequest{Description: "d", Latex: "x", Corrections: []string{"one", "two", "three"}},
			map[string]any{"placement": block, "description": "d", "current_latex": "x", "correction": "three", "earlier_corrections": []any{"one", "two"}}},
		{"retry", EquationRequest{Description: "d", Failed: "\\bad", FailedError: "no such command"},
			map[string]any{"placement": block, "description": "d", "failed_latex": "\\bad", "katex_error": "no such command"}},
		{"retry of a correction", EquationRequest{Description: "d", Context: "c", Latex: "x", Corrections: []string{"one", "two"}, Failed: "\\bad", FailedError: "e"},
			map[string]any{"placement": block, "description": "d", "background": "c", "current_latex": "x", "correction": "two", "earlier_corrections": []any{"one"}, "failed_latex": "\\bad", "katex_error": "e"}},
	} {
		for _, provider := range aiProviderIDs {
			_, body := sentEquation(t, provider, tc.req)
			message := authorMessage(t, provider, body)
			if got := jsonValue(t, message); !reflect.DeepEqual(got, any(tc.want)) {
				t.Errorf("%s, %s: message %s, want %v", provider, tc.name, message, tc.want)
			}
			if strings.Contains(message, "u003c") {
				t.Errorf("%s, %s: < is escaped in %s", provider, tc.name, message)
			}
		}
	}
}

func TestEquationAnswer(t *testing.T) {
	form := func(latex string) string {
		return `{"latex":` + jsonString(latex) + `,"summary":"s","changed":"c","symbols":[]}`
	}
	answer := func(forms ...string) string {
		return `{"found":true,"message":"","forms":[` + strings.Join(forms, ",") + `]}`
	}
	parsed := func(latex ...string) []EquationForm {
		forms := []EquationForm{}
		for _, l := range latex {
			forms = append(forms, EquationForm{Latex: l, Summary: "s", Changed: "c", Symbols: []EquationSymbol{}})
		}
		return forms
	}
	correction := EquationRequest{Latex: "x", Corrections: []string{"y"}}
	good := EquationAnswer{Found: true, Forms: []EquationForm{{
		Latex: "E = mc^2", Summary: "Mass and energy.",
		Symbols: []EquationSymbol{{Symbol: "E", Meaning: "energy"}},
	}}}
	bad := EquationAnswer{Code: "incomplete", Forms: []EquationForm{}}

	for _, tc := range []struct {
		name, text string
		req        EquationRequest
		want       EquationAnswer
	}{
		{"good", goodAnswer, EquationRequest{}, good},
		{"extra field", strings.Replace(goodAnswer, `"found"`, `"note":"n","found"`, 1), EquationRequest{}, bad},
		{"extra field in a form", strings.Replace(goodAnswer, `"latex"`, `"note":"n","latex"`, 1), EquationRequest{}, bad},
		{"extra field in a symbol", strings.Replace(goodAnswer, `"symbol"`, `"unit":"J","symbol"`, 1), EquationRequest{}, bad},
		{"missing field", strings.Replace(goodAnswer, `"message":"",`, "", 1), EquationRequest{}, bad},
		{"missing field in a form", strings.Replace(goodAnswer, `"changed":"",`, "", 1), EquationRequest{}, bad},
		{"missing field in a symbol", strings.Replace(goodAnswer, `,"meaning":"energy"`, "", 1), EquationRequest{}, bad},
		{"field in another case", strings.Replace(goodAnswer, `"latex"`, `"Latex"`, 1), EquationRequest{}, bad},
		{"wrong type", strings.Replace(goodAnswer, `"found":true`, `"found":"yes"`, 1), EquationRequest{}, bad},
		{"null field", strings.Replace(goodAnswer, `"message":""`, `"message":null`, 1), EquationRequest{}, bad},
		{"null form", answer("null"), EquationRequest{}, bad},
		{"null symbols", strings.Replace(answer(form("a")), "[]", "null", 1), EquationRequest{}, bad},
		{"text after the JSON", goodAnswer + " done", EquationRequest{}, bad},
		{"not JSON", "E = mc^2", EquationRequest{}, bad},
		{"no forms", answer(), EquationRequest{}, bad},
		{"empty latex", answer(form("")), EquationRequest{}, bad},
		{"blank latex", answer(form(" \n")), EquationRequest{}, bad},
		{"four forms", answer(form("a"), form("b"), form("c"), form("d")), EquationRequest{},
			EquationAnswer{Found: true, Forms: parsed("a", "b", "c")}},
		{"two forms on a correction", answer(form("a"), form("b")), correction,
			EquationAnswer{Found: true, Forms: parsed("a")}},
		{"not found", `{"found":false,"message":"I do not know it.","forms":[` + form("a") + `]}`, EquationRequest{},
			EquationAnswer{Message: "I do not know it.", Forms: []EquationForm{}}},
	} {
		for _, provider := range aiProviderIDs {
			want := tc.want
			want.Provider, want.Model, want.AnsweredBy = provider, aiProviders[provider].model, "answered-model"
			got := askEquation(t, provider, 200, providerReply(provider, tc.text), tc.req)
			if !reflect.DeepEqual(got, want) {
				t.Errorf("%s, %s: %#v, want %#v", provider, tc.name, got, want)
			}
		}
	}
}

func TestEquationStops(t *testing.T) {
	text := jsonString(goodAnswer)
	anthropic := func(stop string) string {
		return `{"stop_reason":` + jsonString(stop) + `,"content":[{"type":"text","text":` + text + `}]}`
	}
	openai := func(status, content string) string {
		return `{"status":` + jsonString(status) + `,"output":[{"type":"message","content":[` + content + `]}]}`
	}
	output := `{"type":"output_text","text":` + text + `}`
	google := func(finish string) string {
		return `{"candidates":[{"finishReason":` + jsonString(finish) + `,"content":{"parts":[{"text":` + text + `}]}}]}`
	}
	for _, tc := range []struct{ provider, name, body, code string }{
		{"anthropic", "end_turn", anthropic("end_turn"), ""},
		{"anthropic", "refusal", anthropic("refusal"), "declined"},
		{"anthropic", "max_tokens", anthropic("max_tokens"), "incomplete"},
		{"anthropic", "two text blocks", `{"stop_reason":"end_turn","content":[{"type":"text","text":"Thinking aloud."},{"type":"text","text":` + text + `}]}`, ""},
		{"anthropic", "no text", `{"stop_reason":"end_turn","content":[]}`, "incomplete"},
		{"openai", "completed", openai("completed", output), ""},
		{"openai", "refusal", openai("completed", `{"type":"refusal","refusal":"no"}`), "declined"},
		{"openai", "incomplete", openai("incomplete", output), "incomplete"},
		{"openai", "an item that is not a message", `{"status":"completed","output":[{"type":"message","content":[` + output + `]},{"type":"other","content":[{"type":"output_text","text":"Something else."}]}]}`, ""},
		{"openai", "no text", openai("completed", ""), "incomplete"},
		{"google", "STOP", google("STOP"), ""},
		{"google", "SAFETY", google("SAFETY"), "declined"},
		{"google", "RECITATION", google("RECITATION"), "declined"},
		{"google", "BLOCKLIST", google("BLOCKLIST"), "declined"},
		{"google", "PROHIBITED_CONTENT", google("PROHIBITED_CONTENT"), "declined"},
		{"google", "blocked prompt", `{"promptFeedback":{"blockReason":"OTHER"}}`, "declined"},
		{"google", "MAX_TOKENS", google("MAX_TOKENS"), "incomplete"},
		{"google", "no candidates", `{}`, "incomplete"},
		{"google", "not JSON", "<html>", "incomplete"},
		{"google", "too long", google("STOP") + strings.Repeat(" ", 1<<20), "incomplete"},
	} {
		got := askEquation(t, tc.provider, 200, tc.body, EquationRequest{})
		if got.Code != tc.code || got.Found != (tc.code == "") || got.Forms == nil {
			t.Errorf("%s, %s: %#v, want code %q", tc.provider, tc.name, got, tc.code)
		}
	}
}

func TestEquationFailures(t *testing.T) {
	var logged bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&logged)
	defer log.SetOutput(previous)

	check := func(name, provider, code string, got EquationAnswer) {
		t.Helper()
		want := EquationAnswer{Code: code, Provider: provider, Model: aiProviders[provider].model, Forms: []EquationForm{}}
		// The whole answer, so that nothing of the provider's or the key is in it.
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s, %s: %#v, want code %q", provider, name, got, code)
		}
	}
	const words = `{"error":{"message":"provider-words ` + equationTestKey + `"}}`
	const invalidKey = `{"error":{"code":400,"message":"provider-words","details":[{"reason":"API_KEY_INVALID"}]}}`
	const otherReason = `{"error":{"code":400,"message":"provider-words","details":[{"reason":"OTHER"}]}}`
	const noQuota = `{"error":{"code":"insufficient_quota","message":"provider-words"}}`

	const noModel = `{"error":{"code":"model_not_found","message":"provider-words"}}`

	for _, tc := range []struct {
		status    int
		body      string
		code      string
		providers []string
	}{
		{401, words, "refused", aiProviderIDs},
		{400, invalidKey, "refused", []string{"google"}},
		{400, invalidKey, "rejected", []string{"anthropic", "openai"}},
		{400, otherReason, "rejected", []string{"google"}},
		{400, words, "rejected", aiProviderIDs},
		{402, words, "no_credit", aiProviderIDs},
		{429, noQuota, "no_credit", []string{"openai"}},
		{429, noQuota, "busy", []string{"anthropic", "google"}},
		{429, words, "busy", aiProviderIDs},
		{408, words, "busy", aiProviderIDs},
		{500, words, "busy", aiProviderIDs},
		{529, "provider-words", "busy", aiProviderIDs},
		{403, words, "rejected", aiProviderIDs},
		{404, words, "model_gone", aiProviderIDs},
		{404, noModel, "model_gone", aiProviderIDs},
		{400, noModel, "model_gone", []string{"openai"}},
		{403, noModel, "model_gone", []string{"openai"}},
		{403, noModel, "rejected", []string{"anthropic", "google"}},
	} {
		for _, provider := range tc.providers {
			check(http.StatusText(tc.status), provider, tc.code, askEquation(t, provider, tc.status, tc.body, EquationRequest{}))
		}
	}

	closed := httptest.NewServer(http.NotFoundHandler())
	closed.Close()
	followed := false
	target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { followed = true }))
	defer target.Close()
	redirect := httptest.NewServer(http.RedirectHandler(target.URL, http.StatusTemporaryRedirect))
	defer redirect.Close()
	release := make(chan struct{})
	slow := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-release }))
	defer slow.Close()
	// The headers arrive, and the rest does not.
	stalled := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, "{")
		w.(http.Flusher).Flush()
		<-release
	}))
	defer stalled.Close()
	defer close(release)

	for _, provider := range aiProviderIDs {
		for name, base := range map[string]string{"closed": closed.URL, "redirect": redirect.URL, "timeout": slow.URL, "stalled": stalled.URL} {
			c := testAIClient(t, base)
			c.equationTimeout = 100 * time.Millisecond
			check(name, provider, "unreachable", c.equation(context.Background(), aiKey{Provider: provider, Key: equationTestKey}, EquationRequest{}))
		}
	}
	if followed {
		t.Error("the redirect was followed")
	}
	if logged.Len() != 0 {
		t.Errorf("a request logged %q", logged.String())
	}
}
