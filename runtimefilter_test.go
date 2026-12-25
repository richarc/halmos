package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// reached records every request that got past the filter, with its body.
type reached struct {
	mu     sync.Mutex
	paths  []string
	bodies [][]byte
	chunks []string
}

func (r *reached) ServeHTTP(w http.ResponseWriter, req *http.Request) {
	b, _ := io.ReadAll(req.Body)
	r.mu.Lock()
	defer r.mu.Unlock()
	r.paths = append(r.paths, req.URL.RequestURI())
	r.bodies = append(r.bodies, b)
	r.chunks = append(r.chunks, req.Header.Get("x-wails-chunk-index"))
	w.WriteHeader(http.StatusOK)
}

func (r *reached) count() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.paths)
}

func openURLBody(t *testing.T, address string) []byte {
	t.Helper()
	b, err := json.Marshal(map[string]any{"object": 9, "method": 0, "args": map[string]any{"url": address}})
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func runtimePost(filter http.Handler, target string, body []byte, header map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, target, bytes.NewReader(body))
	for k, v := range header {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	filter.ServeHTTP(rec, req)
	return rec
}

func chunkHeader(id string, index, total int) map[string]string {
	return map[string]string{
		"x-wails-chunk-id":    id,
		"x-wails-chunk-index": strconv.Itoa(index),
		"x-wails-chunk-total": strconv.Itoa(total),
	}
}

func split(b []byte, n int) [][]byte {
	size := (len(b) + n - 1) / n
	var parts [][]byte
	for i := 0; i < n; i++ {
		lo, hi := i*size, (i+1)*size
		if hi > len(b) {
			hi = len(b)
		}
		parts = append(parts, b[lo:hi])
	}
	return parts
}

func TestRuntimeFilterAllowsHTTPS(t *testing.T) {
	for _, address := range []string{"https://example.com/x", "http://example.com"} {
		next := &reached{}
		body := openURLBody(t, address)
		rec := runtimePost(runtimeFilter(next), "/wails/runtime", body, nil)
		if rec.Code != http.StatusOK || next.count() != 1 {
			t.Fatalf("%s: code %d, reached %d; want it passed on", address, rec.Code, next.count())
		}
		if !bytes.Equal(next.bodies[0], body) {
			t.Fatalf("%s: body changed on the way through", address)
		}
	}
}

func TestRuntimeFilterRefuses(t *testing.T) {
	for _, address := range []string{
		"zoommtg://x",
		"x-apple.systempreferences:com.apple.preference.security",
		"vnc://h",
		"ssh://h",
		"file:///Applications/Calculator.app",
		"https:///nohost",
		"",
	} {
		next := &reached{}
		rec := runtimePost(runtimeFilter(next), "/wails/runtime", openURLBody(t, address), nil)
		if rec.Code != http.StatusForbidden || next.count() != 0 {
			t.Errorf("%q: code %d, reached %d; want 403 and not passed on", address, rec.Code, next.count())
		}
	}
}

func TestRuntimeFilterRefusesOddArgs(t *testing.T) {
	for _, body := range []string{
		`{"object":9,"method":0}`,
		`{"object":9,"method":0,"args":{"url":12}}`,
		`{"object":9,"method":0,"args":"https://example.com"}`,
		`{"OBJECT":9,"method":0,"args":{"url":"vnc://h"}}`,
		`{"object":9,"method":0,"args":{"url":"https://example.com","url":"vnc://h"}}`,
		`{"object":9,"method":0,"args":{"url":"https://example.com"}`,
	} {
		next := &reached{}
		rec := runtimePost(runtimeFilter(next), "/wails/runtime", []byte(body), nil)
		if rec.Code != http.StatusForbidden || next.count() != 0 {
			t.Errorf("%s: code %d, reached %d; want 403", body, rec.Code, next.count())
		}
	}
}

func TestRuntimeFilterQueryFallback(t *testing.T) {
	q := url.Values{"object": {"9"}, "method": {"0"}, "args": {`{"url":"vnc://h"}`}}
	next := &reached{}
	rec := runtimePost(runtimeFilter(next), "/wails/runtime?"+q.Encode(), nil, nil)
	if rec.Code != http.StatusForbidden || next.count() != 0 {
		t.Fatalf("code %d, reached %d; want 403", rec.Code, next.count())
	}

	q.Set("args", `{"url":"https://example.com"}`)
	next = &reached{}
	rec = runtimePost(runtimeFilter(next), "/wails/runtime?"+q.Encode(), nil, nil)
	if rec.Code != http.StatusOK || next.count() != 1 {
		t.Fatalf("https by query: code %d, reached %d; want passed on", rec.Code, next.count())
	}
}

func TestRuntimeFilterKeyOrder(t *testing.T) {
	for body, want := range map[string]int{
		`{"args":{"url":"vnc://h"},"method":0,"object":9}`:             http.StatusForbidden,
		`{"args":{"url":"https://example.com"},"method":0,"object":9}`: http.StatusOK,
	} {
		next := &reached{}
		rec := runtimePost(runtimeFilter(next), "/wails/runtime", []byte(body), nil)
		if rec.Code != want {
			t.Errorf("%s: code %d, want %d", body, rec.Code, want)
		}
	}
}

func TestRuntimeFilterChunkedRefused(t *testing.T) {
	next := &reached{}
	filter := runtimeFilter(next)
	parts := split(openURLBody(t, "vnc://h"), 3)
	for _, i := range []int{2, 0} {
		if rec := runtimePost(filter, "/wails/runtime", parts[i], chunkHeader("set1", i, 3)); rec.Code != http.StatusOK {
			t.Fatalf("chunk %d: code %d, want passed on", i, rec.Code)
		}
	}
	if rec := runtimePost(filter, "/wails/runtime", parts[1], chunkHeader("set1", 1, 3)); rec.Code != http.StatusForbidden {
		t.Fatalf("completing chunk: code %d, want 403", rec.Code)
	}
	if got := next.chunks; len(got) != 2 || got[0] != "2" || got[1] != "0" {
		t.Fatalf("handler saw chunks %v, want [2 0]", got)
	}

	// Once refused, the set stays refused: sending the completing chunk
	// again must not start a fresh set that Wails would complete.
	if rec := runtimePost(filter, "/wails/runtime", parts[1], chunkHeader("set1", 1, 3)); rec.Code != http.StatusForbidden {
		t.Fatalf("completing chunk sent again: code %d, want 403", rec.Code)
	}
	if next.count() != 2 {
		t.Fatalf("handler reached %d times, want 2", next.count())
	}
}

func TestRuntimeFilterChunkedOtherCall(t *testing.T) {
	big := bytes.Repeat([]byte("a"), 1536*1024)
	body, err := json.Marshal(map[string]any{"object": 0, "method": 0, "args": map[string]any{"data": string(big)}})
	if err != nil {
		t.Fatal(err)
	}
	next := &reached{}
	filter := runtimeFilter(next)
	parts := split(body, 3)
	for i, p := range parts {
		if rec := runtimePost(filter, "/wails/runtime", p, chunkHeader("set2", i, 3)); rec.Code != http.StatusOK {
			t.Fatalf("chunk %d: code %d", i, rec.Code)
		}
	}
	if next.count() != 3 {
		t.Fatalf("handler reached %d times, want 3", next.count())
	}
	var whole []byte
	for _, b := range next.bodies {
		whole = append(whole, b...)
	}
	if !bytes.Equal(whole, body) {
		t.Fatal("chunks did not reach the handler byte for byte")
	}
}

func TestRuntimeFilterChunkedCompletedStaysClosed(t *testing.T) {
	next := &reached{}
	filter := runtimeFilter(next)
	parts := split(openURLBody(t, "https://example.com"), 2)
	for i, p := range parts {
		if rec := runtimePost(filter, "/wails/runtime", p, chunkHeader("done", i, 2)); rec.Code != http.StatusOK {
			t.Fatalf("chunk %d: code %d, want passed on", i, rec.Code)
		}
	}
	// A new chunk with the id of a completed set must not start a fresh
	// set: it could reach Wails before the completing chunk and replace
	// one Wails holds.
	swapped := []byte(`{"object":9,"method":0,"args":{"url":"`)
	if rec := runtimePost(filter, "/wails/runtime", swapped, chunkHeader("done", 0, 2)); rec.Code != http.StatusForbidden {
		t.Fatalf("chunk after completion: code %d, want 403", rec.Code)
	}
	if next.count() != 2 {
		t.Fatalf("handler reached %d times, want 2", next.count())
	}
}

func TestRuntimeFilterChunkedLimits(t *testing.T) {
	next := &reached{}
	filter := runtimeFilter(next)
	long := strings.Repeat("x", runtimeMaxChunkID+1)
	if rec := runtimePost(filter, "/wails/runtime", []byte("{"), chunkHeader(long, 0, 2)); rec.Code != http.StatusForbidden {
		t.Fatalf("long id: code %d, want 403", rec.Code)
	}
	for i := 0; i < runtimeMaxChunkSets; i++ {
		if rec := runtimePost(filter, "/wails/runtime", []byte("{"), chunkHeader("id"+strconv.Itoa(i), 0, 2)); rec.Code != http.StatusOK {
			t.Fatalf("set %d: code %d, want passed on", i, rec.Code)
		}
	}
	if rec := runtimePost(filter, "/wails/runtime", []byte("{"), chunkHeader("one-too-many", 0, 2)); rec.Code != http.StatusForbidden {
		t.Fatalf("set over the cap: code %d, want 403", rec.Code)
	}
	if next.count() != runtimeMaxChunkSets {
		t.Fatalf("handler reached %d times, want %d", next.count(), runtimeMaxChunkSets)
	}
	// A set already tracked can still finish.
	if rec := runtimePost(filter, "/wails/runtime", []byte(`}`), chunkHeader("id0", 1, 2)); rec.Code != http.StatusOK {
		t.Fatalf("tracked set: code %d, want passed on", rec.Code)
	}
}

func TestRuntimeFilterChunkedRepeatedIndex(t *testing.T) {
	next := &reached{}
	filter := runtimeFilter(next)
	parts := split(openURLBody(t, "https://example.com"), 3)
	runtimePost(filter, "/wails/runtime", parts[0], chunkHeader("set3", 0, 3))
	if rec := runtimePost(filter, "/wails/runtime", parts[0], chunkHeader("set3", 0, 3)); rec.Code != http.StatusForbidden {
		t.Fatalf("repeated index: code %d, want 403", rec.Code)
	}
	if rec := runtimePost(filter, "/wails/runtime", parts[1], chunkHeader("set3", 1, 3)); rec.Code != http.StatusForbidden {
		t.Fatalf("chunk after a refusal: code %d, want 403", rec.Code)
	}
}

func TestRuntimeFilterChunkedBadHeaders(t *testing.T) {
	for _, h := range []map[string]string{
		chunkHeader("a", 0, 1025),
		chunkHeader("b", 3, 3),
		chunkHeader("c", -1, 3),
		{"x-wails-chunk-id": "d", "x-wails-chunk-index": "0", "x-wails-chunk-total": "x"},
	} {
		next := &reached{}
		rec := runtimePost(runtimeFilter(next), "/wails/runtime", []byte("{"), h)
		if rec.Code != http.StatusForbidden || next.count() != 0 {
			t.Errorf("%v: code %d, reached %d; want 403", h, rec.Code, next.count())
		}
	}

	// A chunk claiming another total for a set already started is refused,
	// and so is the rest of that set.
	next := &reached{}
	filter := runtimeFilter(next)
	runtimePost(filter, "/wails/runtime", []byte("{"), chunkHeader("e", 0, 3))
	if rec := runtimePost(filter, "/wails/runtime", []byte("{"), chunkHeader("e", 1, 2)); rec.Code != http.StatusForbidden {
		t.Fatalf("changed total: code %d, want 403", rec.Code)
	}
	if rec := runtimePost(filter, "/wails/runtime", []byte("{"), chunkHeader("e", 1, 3)); rec.Code != http.StatusForbidden {
		t.Fatalf("after changed total: code %d, want 403", rec.Code)
	}
}

func TestRuntimeFilterChunkedExpiry(t *testing.T) {
	now := time.Unix(1000, 0)
	next := &reached{}
	f := newRuntimeFilter(next)
	f.now = func() time.Time { return now }
	parts := split(openURLBody(t, "vnc://h"), 2)
	runtimePost(f, "/wails/runtime", parts[0], chunkHeader("old", 0, 2))

	// After the copy is dropped, the rest of the set must still be refused:
	// Wails may still hold the first chunk and would complete the call.
	now = now.Add(31 * time.Second)
	if rec := runtimePost(f, "/wails/runtime", parts[1], chunkHeader("old", 1, 2)); rec.Code != http.StatusForbidden {
		t.Fatalf("late chunk: code %d, want 403", rec.Code)
	}
	f.mu.Lock()
	held := f.sets["old"]
	f.mu.Unlock()
	if held == nil || !held.closed || held.parts != nil {
		t.Fatal("expired set should stay closed and keep no chunks")
	}

	// Long after, even the refusal is forgotten.
	now = now.Add(runtimeRefusalTTL + time.Second)
	runtimePost(f, "/wails/runtime", []byte("{}"), nil)
	f.mu.Lock()
	n := len(f.sets)
	f.mu.Unlock()
	if n != 0 {
		t.Fatalf("%d sets still held, want 0", n)
	}
}

func TestRuntimeFilterOtherPaths(t *testing.T) {
	for _, c := range []struct {
		target string
		body   []byte
	}{
		{"/", nil},
		{"/_hermes/image?doc=%2Fa.md&src=b.png", nil},
		{"/wails/runtime", []byte(`{"object":1,"method":2,"args":{"url":"vnc://h"}}`)},
	} {
		next := &reached{}
		rec := runtimePost(runtimeFilter(next), c.target, c.body, nil)
		if rec.Code != http.StatusOK || next.count() != 1 {
			t.Fatalf("%s: code %d, reached %d; want passed on", c.target, rec.Code, next.count())
		}
		if next.paths[0] != c.target || !bytes.Equal(next.bodies[0], c.body) && len(c.body) > 0 {
			t.Fatalf("%s: request changed on the way through", c.target)
		}
	}
}
