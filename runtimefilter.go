package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"
)

// The page reaches Go's runtime through POST /wails/runtime, and one of the
// calls it can make is Browser.OpenURL. Wails hands any address that is not
// file: to macOS `open`, so a script running in the page could start any
// app that registers a scheme (vnc:, zoommtg:, x-apple.systempreferences:,
// …). runtimeFilter sits in front of Wails' runtime and lets that call
// through only for an http or https address with a host. Go code that calls
// application.Get().Browser.OpenURL itself does not come through here.
//
// What it mirrors is Wails 3.0.0's pkg/application/transport_http.go
// (handleRuntimeRequest, handleChunkedRequest, processBody) and
// messageprocessor_browser.go. It decodes the call with the same struct
// shape and the same encoding/json, so it reads every body exactly as Wails
// does, including key order, case-insensitive keys and repeated keys.
const (
	runtimePath = "/wails/runtime"
	// browserObject is Wails' browserRequest. The filter judges every
	// Browser call, whatever the method, by its url: in Wails 3.0.0 OpenURL
	// is the only Browser method. Revisit this on any Wails upgrade.
	browserObject = 9

	chunkIDHeader    = "x-wails-chunk-id"
	chunkIndexHeader = "x-wails-chunk-index"
	chunkTotalHeader = "x-wails-chunk-total"

	// Wails' chunkTTL, maxChunkTotal, maxChunkBodyBytes and
	// maxAssembledBytes.
	runtimeChunkTTL      = 30 * time.Second
	runtimeMaxChunkTotal = 1024
	runtimeMaxChunkBytes = 1 << 20
	runtimeMaxBodyBytes  = 64 << 20

	// runtimeRefusalTTL is how long a closed chunk set (completed, refused
	// or expired) is remembered, so that no later chunk with its id reaches
	// Wails. Wails drops its own partial copy on a 10 s sweep after
	// chunkTTL, so this only has to be comfortably longer than 40 s.
	runtimeRefusalTTL = 10 * time.Minute

	// runtimeMaxChunkSets caps the ids tracked at once (open sets and
	// closed ones); runtimeMaxChunkID caps an id's length. Wails' own
	// sender uses a 21-character nanoid per call.
	runtimeMaxChunkSets = 4096
	runtimeMaxChunkID   = 128
)

// chunkSet is the filter's own copy of a chunked runtime call. Once closed
// (completed, refused or expired) it keeps no chunks, only the fact that
// every later chunk with its id is refused.
type chunkSet struct {
	total  int
	parts  map[int][]byte
	size   int
	since  time.Time
	closed bool
}

func (s *chunkSet) close(now time.Time) {
	s.closed = true
	s.parts = nil
	s.since = now
}

type runtimeGate struct {
	next http.Handler
	now  func() time.Time

	mu   sync.Mutex
	sets map[string]*chunkSet
}

func runtimeFilter(next http.Handler) http.Handler { return newRuntimeFilter(next) }

func newRuntimeFilter(next http.Handler) *runtimeGate {
	return &runtimeGate{next: next, now: time.Now, sets: map[string]*chunkSet{}}
}

func (g *runtimeGate) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != runtimePath {
		g.next.ServeHTTP(w, r)
		return
	}
	if id := r.Header.Get(chunkIDHeader); id != "" {
		g.serveChunk(w, r, id)
		return
	}
	body, ok := readCapped(r.Body, runtimeMaxBodyBytes)
	g.sweep()
	if !ok || !runtimeCallAllowed(body, r.URL.Query()) {
		refuseRuntimeCall(w)
		return
	}
	r.Body = io.NopCloser(bytes.NewReader(body))
	g.next.ServeHTTP(w, r)
}

// serveChunk keeps a copy of each chunk and passes it on, except the one
// that completes the set: that one is passed on only if the assembled call
// is allowed. Wails acts only when it has every chunk, so refusing the last
// one is enough. Every chunk passed on is one Wails stores; anything Wails
// would treat differently (a repeated index, a changed total, an oversized
// chunk) is refused here, and so is the rest of its set, so the two copies
// never disagree about which chunks a set holds. A set is closed once
// complete, whether passed or refused, so its id is never reused.
func (g *runtimeGate) serveChunk(w http.ResponseWriter, r *http.Request, id string) {
	chunk, readOK := readCapped(r.Body, runtimeMaxChunkBytes)
	total, totalErr := strconv.Atoi(r.Header.Get(chunkTotalHeader))
	index, indexErr := strconv.Atoi(r.Header.Get(chunkIndexHeader))

	g.mu.Lock()
	now := g.now()
	g.sweepLocked(now)
	set := g.sets[id]
	if set == nil && (len(id) > runtimeMaxChunkID || len(g.sets) >= runtimeMaxChunkSets) {
		g.mu.Unlock()
		refuseRuntimeCall(w)
		return
	}
	if set == nil {
		set = &chunkSet{total: total, parts: map[int][]byte{}, since: now}
		g.sets[id] = set
	}
	valid := readOK && totalErr == nil && indexErr == nil &&
		total > 0 && total <= runtimeMaxChunkTotal &&
		index >= 0 && index < total &&
		!set.closed && set.total == total &&
		!hasPart(set, index) &&
		set.size+len(chunk) <= runtimeMaxBodyBytes
	if !valid {
		set.close(now)
		g.mu.Unlock()
		refuseRuntimeCall(w)
		return
	}
	set.parts[index] = chunk
	set.size += len(chunk)
	if len(set.parts) < set.total {
		g.mu.Unlock()
		g.pass(w, r, chunk)
		return
	}
	assembled := make([]byte, 0, set.size)
	for i := 0; i < set.total; i++ {
		assembled = append(assembled, set.parts[i]...)
	}
	allowed := runtimeCallAllowed(assembled, r.URL.Query())
	// Closed either way, never forgotten here: the completing chunk reaches
	// Wails only after the lock is released, and a chunk with the same id
	// taken as the start of a new set could get there first and replace one
	// Wails holds, so Wails would assemble a call that was never judged.
	set.close(now)
	g.mu.Unlock()

	if !allowed {
		refuseRuntimeCall(w)
		return
	}
	g.pass(w, r, chunk)
}

func hasPart(set *chunkSet, index int) bool {
	_, ok := set.parts[index]
	return ok
}

func (g *runtimeGate) pass(w http.ResponseWriter, r *http.Request, body []byte) {
	r.Body = io.NopCloser(bytes.NewReader(body))
	g.next.ServeHTTP(w, r)
}

func (g *runtimeGate) sweep() {
	g.mu.Lock()
	g.sweepLocked(g.now())
	g.mu.Unlock()
}

// sweepLocked closes sets older than Wails keeps them, dropping their
// chunks, and forgets closed sets after runtimeRefusalTTL.
func (g *runtimeGate) sweepLocked(now time.Time) {
	for id, set := range g.sets {
		age := now.Sub(set.since)
		switch {
		case set.closed && age > runtimeRefusalTTL:
			delete(g.sets, id)
		case !set.closed && age > runtimeChunkTTL:
			set.close(now)
		}
	}
}

// runtimeCallAllowed reads the call as Wails' processBody does: the JSON
// body, or with an empty body the query string. Every call but a Browser
// call passes; a body Wails could not read either is refused.
func runtimeCallAllowed(body []byte, query url.Values) bool {
	var call struct {
		Object *int            `json:"object"`
		Method *int            `json:"method"`
		Args   json.RawMessage `json:"args"`
	}
	if len(body) > 0 {
		if json.Unmarshal(body, &call) != nil {
			return false
		}
	} else {
		if s := query.Get("object"); s != "" {
			if n, err := strconv.Atoi(s); err == nil {
				call.Object = &n
			}
		}
		if s := query.Get("args"); s != "" {
			var args json.RawMessage
			if json.Unmarshal([]byte(s), &args) == nil {
				call.Args = args
			}
		}
	}
	if call.Object == nil || *call.Object != browserObject {
		return true
	}
	// Wails reads the url from args as a map (Args.AsMap().String("url")).
	var args map[string]any
	if json.Unmarshal(call.Args, &args) != nil {
		return false
	}
	address, ok := args["url"].(string)
	return ok && isWebAddress(address)
}

// isWebAddress is true for an absolute http or https address with a host.
// url.Parse lowercases the scheme, as Wails' own check reads it.
func isWebAddress(address string) bool {
	u, err := url.Parse(address)
	if err != nil {
		return false
	}
	return (u.Scheme == "http" || u.Scheme == "https") && u.Host != ""
}

// readCapped reads at most limit bytes; ok is false on a read error or a
// longer body.
func readCapped(body io.Reader, limit int64) ([]byte, bool) {
	if body == nil {
		return nil, true
	}
	b, err := io.ReadAll(io.LimitReader(body, limit+1))
	if err != nil || int64(len(b)) > limit {
		return nil, false
	}
	return b, true
}

func refuseRuntimeCall(w http.ResponseWriter) {
	http.Error(w, "Halmos refused this call from the page", http.StatusForbidden)
}
