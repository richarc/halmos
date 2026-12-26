//go:build equationlist

package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// The equation list, run by hand with a real key when the instructions or a
// model change:
//
//	HALMOS_AI_PROVIDER=anthropic go test -tags equationlist -run TestEquationList -timeout 120m ./.
//
// HALMOS_AI_KEY holds the key, and HALMOS_AI_ONLY, when set, the ids to ask
// for, with commas between them. Each request costs money. The report is a
// Halmos document, to compare by eye: bin/equations-<provider>.md, or
// bin/equations-<provider>-some.md for a run of HALMOS_AI_ONLY, which leaves
// the full run's report alone.
func TestEquationList(t *testing.T) {
	report, err := runEquationList(newAIClient(""), os.Getenv, "bin")
	if err != nil {
		t.Fatal(err)
	}
	t.Log("wrote", report)
}

// listedEquation is an entry of testdata/equations.json. Expected is empty
// when there is no such equation. Latex and Correction are set on a correction.
type listedEquation struct {
	ID          string `json:"id"`
	Field       string `json:"field"`
	Description string `json:"description"`
	Latex       string `json:"latex"`
	Correction  string `json:"correction"`
	Expected    string `json:"expected"`
	Source      string `json:"source"`
	// Inline is for an equation inside a sentence.
	Inline bool `json:"inline"`
}

func readEquationList() ([]listedEquation, error) {
	data, err := os.ReadFile("testdata/equations.json")
	if err != nil {
		return nil, err
	}
	var list []listedEquation
	err = json.Unmarshal(data, &list)
	return list, err
}

// runEquationList asks for the listed equations and writes the report into
// dir. Its error names the settings that are wrong or the requests that failed.
func runEquationList(c *aiClient, getenv func(string) string, dir string) (string, error) {
	k := aiKey{Provider: getenv("HALMOS_AI_PROVIDER"), Key: strings.TrimSpace(getenv("HALMOS_AI_KEY"))}
	if _, ok := c.providers[k.Provider]; !ok {
		return "", fmt.Errorf("HALMOS_AI_PROVIDER is %q: use anthropic, openai or google", k.Provider)
	}
	if k.Key == "" {
		return "", errors.New("HALMOS_AI_KEY is not set")
	}
	list, err := readEquationList()
	if err != nil {
		return "", err
	}
	if list, err = onlyEquations(list, getenv("HALMOS_AI_ONLY")); err != nil {
		return "", err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}

	name := "equations-" + k.Provider
	if strings.TrimSpace(getenv("HALMOS_AI_ONLY")) != "" {
		name += "-some"
	}
	path := filepath.Join(dir, name+".md")
	report := fmt.Sprintf("# Equations from %s\n\nModel asked for: %s\n", k.Provider, c.providers[k.Provider].model)
	var failed []error
	for _, e := range list {
		req := EquationRequest{Description: e.Description, Inline: e.Inline}
		if e.Correction != "" {
			req.Latex, req.Corrections = e.Latex, []string{e.Correction}
		}
		a := c.equation(context.Background(), k, req)
		report += equationSection(e, a)
		// Written after each answer, so that a run cut short keeps what it paid for.
		if err := os.WriteFile(path, []byte(report), 0o644); err != nil {
			return "", err
		}
		if a.Code != "" {
			failed = append(failed, fmt.Errorf("%s: %s", e.ID, a.Code))
		}
		// Every later request would fail in the same way.
		if a.Code == "refused" || a.Code == "no_credit" {
			break
		}
	}
	return path, errors.Join(failed...)
}

// onlyEquations is the entries with these ids, or all of them for "".
func onlyEquations(list []listedEquation, ids string) ([]listedEquation, error) {
	if strings.TrimSpace(ids) == "" {
		return list, nil
	}
	var only []listedEquation
	for _, id := range strings.Split(ids, ",") {
		id = strings.TrimSpace(id)
		i := slices.IndexFunc(list, func(e listedEquation) bool { return e.ID == id })
		if i < 0 {
			return nil, fmt.Errorf("HALMOS_AI_ONLY names %q, which is not in the list", id)
		}
		only = append(only, list[i])
	}
	return only, nil
}

// equationSection is one entry's part of the report.
func equationSection(e listedEquation, a EquationAnswer) string {
	var b strings.Builder
	fmt.Fprintf(&b, "\n## %s\n\n%s\n\n", e.ID, e.Description)
	if e.Correction != "" {
		fmt.Fprintf(&b, "Correction: %s\n\n", e.Correction)
	}
	if e.Inline {
		b.WriteString("Placement: inside a sentence\n\n")
	}
	if e.Expected == "" {
		b.WriteString("**Expected:** not found\n\n")
	} else {
		fmt.Fprintf(&b, "**Expected**\n\n%s", e.display(e.Expected))
	}
	fmt.Fprintf(&b, "Source: %s\n\n", e.Source)

	switch {
	case a.Code != "":
		fmt.Fprintf(&b, "**Request failed:** %s\n", a.Code)
		return b.String()
	case !a.Found:
		fmt.Fprintf(&b, "**Returned by %s:** not found. %s\n", a.AnsweredBy, a.Message)
		return b.String()
	}
	for i, f := range a.Forms {
		fmt.Fprintf(&b, "**Returned by %s, %d of %d**\n\n%s%s\n\n", a.AnsweredBy, i+1, len(a.Forms), e.display(f.Latex), f.Summary)
		if e.Correction != "" {
			fmt.Fprintf(&b, "Changed: %s\n\nBefore:\n\n%sAfter:\n\n%s", f.Changed, latexSource(e.Latex), latexSource(f.Latex))
		}
	}
	return b.String()
}

// display is latex as it would go into a document. Inside a sentence it is
// written as returned, so that a line break or a $ in it shows as a fault.
func (e listedEquation) display(latex string) string {
	if e.Inline {
		return "The result $" + latex + "$ is in a sentence.\n\n"
	}
	return displayBlock(latex)
}

// displayBlock is latex as a display equation. A blank line would end it.
func displayBlock(latex string) string {
	lines := slices.DeleteFunc(strings.Split(latex, "\n"), func(l string) bool { return strings.TrimSpace(l) == "" })
	return "$$\n" + strings.Join(lines, "\n") + "\n$$\n\n"
}

func latexSource(latex string) string {
	return "```latex\n" + latex + "\n```\n\n"
}

// The tests below check the list and its runner against a stand-in. Their
// names keep them out of -run TestEquationList.

func TestListedEquations(t *testing.T) {
	list, err := readEquationList()
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	corrections, notReal, inline := 0, 0, 0
	for _, e := range list {
		if e.ID == "" || seen[e.ID] {
			t.Errorf("the id %q is empty or used twice", e.ID)
		}
		seen[e.ID] = true
		if e.Field == "" || e.Description == "" || e.Source == "" {
			t.Errorf("%s: field, description or source is missing", e.ID)
		}
		if (e.Latex == "") != (e.Correction == "") || e.Latex != "" && e.Latex == e.Expected {
			t.Errorf("%s: a correction needs latex, correction and another expected form", e.ID)
		}
		if e.Correction != "" {
			corrections++
		}
		if e.Expected == "" {
			notReal++
		}
		if e.Inline {
			inline++
		}
	}
	if len(list) != 54 || corrections != 10 || notReal != 4 || inline != 2 {
		t.Errorf("%d entries, %d corrections, %d not real, %d inline", len(list), corrections, notReal, inline)
	}
	for _, id := range []string{"heat-source", "not-real-1", "fix-sign", "inline-energy", "inline-mean"} {
		if !seen[id] {
			t.Errorf("%s is missing", id)
		}
	}
}

// runList runs the list against a stand-in that answers with answer, and
// returns the report and the author's messages it was sent.
func runList(t *testing.T, env map[string]string, answer func(message string) (int, string)) (report string, messages []string, err error) {
	t.Helper()
	provider := env["HALMOS_AI_PROVIDER"]
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		message := authorMessage(t, provider, body)
		messages = append(messages, message)
		status, reply := answer(message)
		w.WriteHeader(status)
		_, _ = io.WriteString(w, reply)
	}))
	defer srv.Close()
	dir := filepath.Join(t.TempDir(), "bin")
	path, err := runEquationList(testAIClient(t, srv.URL), func(name string) string { return env[name] }, dir)
	if path != "" {
		name := "equations-" + provider + ".md"
		if env["HALMOS_AI_ONLY"] != "" {
			name = "equations-" + provider + "-some.md"
		}
		if want := filepath.Join(dir, name); path != want {
			t.Errorf("the report is %s, want %s", path, want)
		}
		data, readErr := os.ReadFile(path)
		if readErr != nil {
			t.Fatal(readErr)
		}
		report = string(data)
	}
	if strings.Contains(report, equationTestKey) || err != nil && strings.Contains(err.Error(), equationTestKey) {
		t.Error("the key is in the report or the error")
	}
	return report, messages, err
}

func listEnv(provider, only string) map[string]string {
	return map[string]string{"HALMOS_AI_PROVIDER": provider, "HALMOS_AI_KEY": equationTestKey, "HALMOS_AI_ONLY": only}
}

func TestRunnerReport(t *testing.T) {
	for _, provider := range aiProviderIDs {
		report, messages, err := runList(t, listEnv(provider, "heat-source, not-real-1,fix-sign"), func(message string) (int, string) {
			switch {
			case strings.Contains(message, "Harrowgate"):
				return 200, providerReply(provider, `{"found":false,"message":"No such equation is known.","forms":[]}`)
			case strings.Contains(message, "current_latex"):
				return 200, providerReply(provider, `{"found":true,"message":"","forms":[{"latex":"after = 1","summary":"Corrected.","changed":"The sign.","symbols":[]}]}`)
			}
			return 200, providerReply(provider, `{"found":true,"message":"","forms":[{"latex":"first\n\n= 1","summary":"One.","changed":"","symbols":[]},{"latex":"second = 2","summary":"Two.","changed":"","symbols":[]}]}`)
		})
		if err != nil || len(messages) != 3 {
			t.Fatalf("%s: %d requests, error %v", provider, len(messages), err)
		}
		if !strings.Contains(messages[2], `"correction":"the last term`) || !strings.Contains(messages[2], "+ r V = 0") {
			t.Errorf("%s: the correction was sent as %s", provider, messages[2])
		}
		for _, want := range []string{
			"# Equations from " + provider + "\n",
			"\n## heat-source\n\nheat equation with a source term\n\n**Expected**\n\n$$\n\\rho c_p",
			"**Returned by answered-model, 1 of 2**\n\n$$\nfirst\n= 1\n$$\n\nOne.\n",
			"**Returned by answered-model, 2 of 2**\n\n$$\nsecond = 2\n$$\n\nTwo.\n",
			"**Expected:** not found\n",
			"**Returned by answered-model:** not found. No such equation is known.\n",
			"Changed: The sign.\n\nBefore:\n\n```latex\n\\frac{\\partial V}{\\partial t}",
			"+ r V = 0\n```\n\nAfter:\n\n```latex\nafter = 1\n```\n",
		} {
			if !strings.Contains(report, want) {
				t.Errorf("%s: no %q in\n%s", provider, want, report)
			}
		}
	}
}

func TestRunnerAsksForTheWholeList(t *testing.T) {
	list, err := readEquationList()
	if err != nil {
		t.Fatal(err)
	}
	report, messages, err := runList(t, listEnv("anthropic", ""), func(string) (int, string) {
		return 200, providerReply("anthropic", goodAnswer)
	})
	if err != nil || len(messages) != len(list) || strings.Count(report, "\n## ") != len(list) {
		t.Errorf("%d requests and %d sections for %d entries, error %v", len(messages), strings.Count(report, "\n## "), len(list), err)
	}
}

func TestRunnerInsideASentence(t *testing.T) {
	report, messages, err := runList(t, listEnv("anthropic", "inline-energy,heat-source"), func(string) (int, string) {
		return 200, providerReply("anthropic", goodAnswer)
	})
	if err != nil || len(messages) != 2 {
		t.Fatalf("%d requests, error %v", len(messages), err)
	}
	if !strings.Contains(messages[0], `"placement":"inside a sentence"`) || !strings.Contains(messages[1], `"placement":"on lines of its own"`) {
		t.Errorf("sent %q", messages)
	}
	sentence, block, _ := strings.Cut(report, "\n## heat-source\n")
	if !strings.Contains(sentence, "Placement: inside a sentence\n") || !strings.Contains(sentence, "The result $E = mc^2$ is in a sentence.\n") || strings.Contains(sentence, "$$") {
		t.Errorf("inline section\n%s", sentence)
	}
	if strings.Contains(block, "Placement:") || !strings.Contains(block, "$$\nE = mc^2\n$$\n") {
		t.Errorf("block section\n%s", block)
	}
}

func TestRunnerFailedRequests(t *testing.T) {
	// One failure is reported and the rest are still asked for.
	report, messages, err := runList(t, listEnv("openai", "heat-source,burgers"), func(message string) (int, string) {
		if strings.Contains(message, "heat") {
			return 500, `{"error":{"message":"the provider's words"}}`
		}
		return 200, providerReply("openai", goodAnswer)
	})
	if err == nil || err.Error() != "heat-source: busy" || len(messages) != 2 {
		t.Errorf("%d requests, error %v", len(messages), err)
	}
	if !strings.Contains(report, "**Request failed:** busy") || !strings.Contains(report, "E = mc^2") || strings.Contains(report, "the provider's words") {
		t.Errorf("report\n%s", report)
	}

	// A refused key, or one with no credit, stops the run.
	for status, code := range map[int]string{401: "refused", 402: "no_credit"} {
		_, messages, err = runList(t, listEnv("google", ""), func(string) (int, string) { return status, "{}" })
		if err == nil || err.Error() != "heat-source: "+code || len(messages) != 1 {
			t.Errorf("%d: %d requests, error %v", status, len(messages), err)
		}
	}
}

func TestRunnerSettings(t *testing.T) {
	for _, tc := range []struct {
		provider, key, only, want string
	}{
		{"", equationTestKey, "", "HALMOS_AI_PROVIDER"},
		{"../other", equationTestKey, "", "HALMOS_AI_PROVIDER"},
		{"openai", "", "", "HALMOS_AI_KEY"},
		{"openai", " \n", "", "HALMOS_AI_KEY"},
		{"openai", equationTestKey, "heat-source,no-such-id", "no-such-id"},
	} {
		env := map[string]string{"HALMOS_AI_PROVIDER": tc.provider, "HALMOS_AI_KEY": tc.key, "HALMOS_AI_ONLY": tc.only}
		report, messages, err := runList(t, env, func(string) (int, string) { return 500, "" })
		if err == nil || !strings.Contains(err.Error(), tc.want) || len(messages) != 0 || report != "" {
			t.Errorf("%+v: %d requests, error %v", tc, len(messages), err)
		}
	}
}
