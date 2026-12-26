package main

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strings"
)

// equationInstructions is what every model is told. It is a file of its own so
// that it can be reviewed.
//
//go:embed aiequation_instructions.md
var equationInstructions string

// equationSchema is the shape of an answer. It is written out, because a Go
// map would sort the properties, and a model writes them in the order given.
const equationSchema = `{"type":"object","properties":{
"found":{"type":"boolean"},
"message":{"type":"string"},
"forms":{"type":"array","items":{"type":"object","properties":{
"latex":{"type":"string"},
"summary":{"type":"string"},
"changed":{"type":"string"},
"symbols":{"type":"array","items":{"type":"object","properties":{
"symbol":{"type":"string"},
"meaning":{"type":"string"}},
"required":["symbol","meaning"],"additionalProperties":false}}},
"required":["latex","summary","changed","symbols"],"additionalProperties":false}}},
"required":["found","message","forms"],"additionalProperties":false}`

const (
	equationMaxTokens = 16000
	equationMaxAnswer = 1 << 20
	equationMaxForms  = 3
)

// EquationRequest is what one click sends. Latex and Corrections, the new one
// last, are set on a correction; Failed and FailedError on a retry. Inline is
// for an equation inside a sentence.
type EquationRequest struct {
	Description string   `json:"description"`
	Context     string   `json:"context"`
	Inline      bool     `json:"inline,omitempty"`
	Latex       string   `json:"latex"`
	Corrections []string `json:"corrections"`
	Failed      string   `json:"failed"`
	FailedError string   `json:"failedError"`
}

type EquationSymbol struct {
	Symbol  string `json:"symbol"`
	Meaning string `json:"meaning"`
}

type EquationForm struct {
	Latex   string           `json:"latex"`
	Summary string           `json:"summary"`
	Changed string           `json:"changed"`
	Symbols []EquationSymbol `json:"symbols"`
}

// EquationAnswer is an equation, or why there is none: Code is "" or a fixed
// code, and never the provider's words. Forms is never nil.
type EquationAnswer struct {
	Code     string `json:"code"`
	Provider string `json:"provider"`
	// Model is the one asked for, AnsweredBy the one the answer names.
	Model      string         `json:"model"`
	AnsweredBy string         `json:"answeredBy"`
	Found      bool           `json:"found"`
	Message    string         `json:"message"`
	Forms      []EquationForm `json:"forms"`
}

// equationReply is a provider's answer, out of its envelope.
type equationReply struct {
	text, model        string
	complete, declined bool
}

// equation asks k's provider for an equation. The client's errors are dropped,
// as in checkKey.
func (c *aiClient) equation(ctx context.Context, k aiKey, req EquationRequest) EquationAnswer {
	p, ok := c.providers[k.Provider]
	answer := EquationAnswer{Provider: k.Provider, Model: p.model, Forms: []EquationForm{}}
	fail := func(code string) EquationAnswer {
		answer.Code = code
		return answer
	}
	if !ok {
		return fail("rejected")
	}
	body, err := equationBody(k.Provider, p.model, req)
	if err != nil {
		return fail("rejected")
	}

	ctx, cancel := context.WithTimeout(ctx, c.equationTimeout)
	defer cancel()
	r, err := c.newRequest(ctx, http.MethodPost, p.generateURL, bytes.NewReader(body), p, k.Key)
	if err != nil {
		return fail("unreachable")
	}
	r.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(r)
	if err != nil {
		return fail("unreachable")
	}
	defer resp.Body.Close()
	// A redirect is refused, so it is not an answer from the provider.
	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		return fail("unreachable")
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, equationMaxAnswer+1))
	if resp.StatusCode >= 400 {
		return fail(equationFailure(k.Provider, resp.StatusCode, data))
	}
	if err != nil {
		return fail("unreachable")
	}
	if resp.StatusCode != http.StatusOK || len(data) > equationMaxAnswer {
		return fail("incomplete")
	}

	reply, ok := parseReply(k.Provider, data)
	if !ok {
		return fail("incomplete")
	}
	answer.AnsweredBy = reply.model
	if reply.declined {
		return fail("declined")
	}
	if !reply.complete {
		return fail("incomplete")
	}
	found, message, forms, ok := decodeEquation(reply.text)
	if !ok {
		return fail("incomplete")
	}
	if !found {
		answer.Message = message
		return answer
	}
	limit := equationMaxForms
	if req.isCorrection() {
		limit = 1
	}
	answer.Found = true
	answer.Forms = forms[:min(limit, len(forms))]
	return answer
}

func (r EquationRequest) isCorrection() bool {
	return r.Latex != "" || len(r.Corrections) > 0
}

// message is the author's message: one JSON object, so that nothing in a
// description or a paragraph can pass for a part of its own.
func (r EquationRequest) message() (string, error) {
	m := struct {
		Description string   `json:"description,omitempty"`
		Background  string   `json:"background,omitempty"`
		Placement   string   `json:"placement"`
		Latex       string   `json:"current_latex,omitempty"`
		Earlier     []string `json:"earlier_corrections,omitempty"`
		Correction  string   `json:"correction,omitempty"`
		Failed      string   `json:"failed_latex,omitempty"`
		FailedError string   `json:"katex_error,omitempty"`
	}{Description: r.Description, Background: r.Context, Placement: "on lines of its own", Latex: r.Latex, Failed: r.Failed, FailedError: r.FailedError}
	if r.Inline {
		m.Placement = "inside a sentence"
	}
	if n := len(r.Corrections); n > 0 {
		m.Earlier, m.Correction = r.Corrections[:n-1], r.Corrections[n-1]
	}
	b, err := encodeJSON(m)
	return string(b), err
}

// equationBody is the request in the provider's shape. It names no tools.
func equationBody(provider, model string, req EquationRequest) ([]byte, error) {
	message, err := req.message()
	if err != nil {
		return nil, err
	}
	type object = map[string]any
	schema := json.RawMessage(equationSchema)
	switch provider {
	case "anthropic":
		return encodeJSON(object{
			"model":    model,
			"system":   equationInstructions,
			"messages": []object{{"role": "user", "content": message}},
			"output_config": object{
				"effort": "medium",
				"format": object{"type": "json_schema", "schema": schema},
			},
			"max_tokens": equationMaxTokens,
		})
	case "openai":
		return encodeJSON(object{
			"model": model,
			"input": []object{
				{"role": "system", "content": equationInstructions},
				{"role": "user", "content": message},
			},
			"text":              object{"format": object{"type": "json_schema", "name": "equation", "strict": true, "schema": schema}},
			"reasoning":         object{"effort": "medium"},
			"max_output_tokens": equationMaxTokens,
			"store":             false,
		})
	}
	// Google names the model in the address.
	return encodeJSON(object{
		"systemInstruction": object{"parts": []object{{"text": equationInstructions}}},
		"contents":          []object{{"role": "user", "parts": []object{{"text": message}}}},
		"generationConfig": object{
			"responseMimeType":   "application/json",
			"responseJsonSchema": schema,
			"thinkingConfig":     object{"thinkingLevel": "MEDIUM"},
			"maxOutputTokens":    equationMaxTokens,
		},
	})
}

// equationFailure turns an error answer into a code. Only the two fields named
// here are read from its body: the rest can repeat part of the key.
func equationFailure(provider string, status int, body []byte) string {
	var e struct {
		Error struct {
			// A string at OpenAI, a number at Google.
			Code    any `json:"code"`
			Details []struct {
				Reason string `json:"reason"`
			} `json:"details"`
		} `json:"error"`
	}
	// A body that does not fit leaves the fields empty.
	_ = json.Unmarshal(body, &e)
	switch {
	// Every provider answers 404 for a model it does not have. OpenAI names the
	// reason too, and can give it with another status.
	case status == 404, provider == "openai" && e.Error.Code == "model_not_found":
		return "model_gone"
	case status == 401:
		return "refused"
	// Google answers 400 to some bad keys.
	case status == 400 && provider == "google":
		for _, d := range e.Error.Details {
			if d.Reason == "API_KEY_INVALID" {
				return "refused"
			}
		}
	case status == 402, status == 429 && provider == "openai" && e.Error.Code == "insufficient_quota":
		return "no_credit"
	case status == 408, status == 429, status >= 500:
		return "busy"
	}
	return "rejected"
}

// parseReply takes a provider's answer out of its envelope.
func parseReply(provider string, data []byte) (equationReply, bool) {
	var r equationReply
	switch provider {
	case "anthropic":
		var a struct {
			Model      string `json:"model"`
			StopReason string `json:"stop_reason"`
			Content    []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		}
		if json.Unmarshal(data, &a) != nil {
			return r, false
		}
		r.model = a.Model
		r.complete = a.StopReason == "end_turn"
		r.declined = a.StopReason == "refusal"
		for _, block := range a.Content {
			if block.Type == "text" {
				r.text = block.Text
			}
		}
	case "openai":
		var o struct {
			Model  string `json:"model"`
			Status string `json:"status"`
			Output []struct {
				Type    string `json:"type"`
				Content []struct {
					Type string `json:"type"`
					Text string `json:"text"`
				} `json:"content"`
			} `json:"output"`
		}
		if json.Unmarshal(data, &o) != nil {
			return r, false
		}
		r.model = o.Model
		r.complete = o.Status == "completed"
		for _, item := range o.Output {
			for _, content := range item.Content {
				switch {
				case content.Type == "refusal":
					r.declined = true
				case content.Type == "output_text" && item.Type == "message":
					r.text = content.Text
				}
			}
		}
	case "google":
		var g struct {
			ModelVersion   string `json:"modelVersion"`
			PromptFeedback struct {
				BlockReason string `json:"blockReason"`
			} `json:"promptFeedback"`
			Candidates []struct {
				FinishReason string `json:"finishReason"`
				Content      struct {
					Parts []struct {
						Text    string `json:"text"`
						Thought bool   `json:"thought"`
					} `json:"parts"`
				} `json:"content"`
			} `json:"candidates"`
		}
		if json.Unmarshal(data, &g) != nil {
			return r, false
		}
		r.model = g.ModelVersion
		r.declined = g.PromptFeedback.BlockReason != ""
		if len(g.Candidates) == 0 {
			break
		}
		candidate := g.Candidates[0]
		r.complete = candidate.FinishReason == "STOP"
		switch candidate.FinishReason {
		case "SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT":
			r.declined = true
		}
		var text strings.Builder
		for _, part := range candidate.Content.Parts {
			if !part.Thought {
				text.WriteString(part.Text)
			}
		}
		r.text = text.String()
	}
	return r, true
}

// decodeEquation reads the model's JSON, and refuses anything that is not
// exactly equationSchema's shape, with a LaTeX in every form and at least one
// form when found.
func decodeEquation(text string) (found bool, message string, forms []EquationForm, ok bool) {
	var rawForms []json.RawMessage
	if !exactObject([]byte(text), map[string]any{"found": &found, "message": &message, "forms": &rawForms}) {
		return false, "", nil, false
	}
	forms = []EquationForm{}
	for _, raw := range rawForms {
		f := EquationForm{Symbols: []EquationSymbol{}}
		var rawSymbols []json.RawMessage
		if !exactObject(raw, map[string]any{"latex": &f.Latex, "summary": &f.Summary, "changed": &f.Changed, "symbols": &rawSymbols}) {
			return false, "", nil, false
		}
		for _, rawSymbol := range rawSymbols {
			var s EquationSymbol
			if !exactObject(rawSymbol, map[string]any{"symbol": &s.Symbol, "meaning": &s.Meaning}) {
				return false, "", nil, false
			}
			f.Symbols = append(f.Symbols, s)
		}
		forms = append(forms, f)
	}
	// A "not found" answer's forms are never used.
	if found && (len(forms) == 0 || slices.ContainsFunc(forms, func(f EquationForm) bool { return strings.TrimSpace(f.Latex) == "" })) {
		return false, "", nil, false
	}
	return found, message, forms, true
}

// exactObject decodes a JSON object that has these keys and no others, none of
// them null. Go's own decoder lets a key be missing, or in another case.
func exactObject(data []byte, fields map[string]any) bool {
	var object map[string]json.RawMessage
	if json.Unmarshal(data, &object) != nil || len(object) != len(fields) {
		return false
	}
	for name, into := range fields {
		raw, ok := object[name]
		if !ok || string(raw) == "null" || json.Unmarshal(raw, into) != nil {
			return false
		}
	}
	return true
}
