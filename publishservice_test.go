package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// publishReply is a §1 answer for art_x.
const publishReply = `{"id":"art_x","url":"https://halmos.pub/@a/p","status":"published","version":1,` +
	`"version_url":"https://halmos.pub/@a/p/v/1","published_at":"2026-12-07T21:45:00Z",` +
	`"updated_at":"2026-12-07T21:45:00Z","html_sha256":"9c1e","removed":{"elements":0,"attributes":0}}`

func newPublishService(t *testing.T, script map[string][]fakeResp) (*PortalService, *fakePortal) {
	t.Helper()
	f := newFakePortal(t, script)
	s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
	s.access.grant(samplePublish().DocPath)
	return s, f
}

func tokenScript(m map[string][]fakeResp) map[string][]fakeResp {
	m["/token"] = []fakeResp{{200, tokenBody("a1", "r2"), nil}}
	return m
}

func samplePublish() PublishRequest {
	return PublishRequest{
		DocPath: "/docs/paper.md",
		HTML:    "<p>Hi</p>",
		Images:  map[string]string{"figs/a.png": "iVBO"},
		Metadata: PublishMetadata{
			Title:      "A paper",
			Authors:    []PublishAuthor{{Name: "Ada Lin", ORCID: "0000-0002-1825-0097"}, {Name: "Tomás"}},
			Abstract:   "Short.",
			Licence:    "CC-BY-4.0",
			Lang:       "en",
			References: []map[string]any{{"id": "k", "type": "book"}},
		},
	}
}

func putRecord(t *testing.T, s *PortalService, id string, r articleRecord) {
	t.Helper()
	if err := s.articles.put(id, r); err != nil {
		t.Fatal(err)
	}
}

func TestPublishTargetNew(t *testing.T) {
	s, _ := newPublishService(t, nil)
	if got := s.PublishTarget("/docs/paper.md", ""); got.Kind != "new" || got.Error != nil {
		t.Errorf("got %+v", got)
	}
}

func TestPublishTargetVersionFromRecord(t *testing.T) {
	s, f := newPublishService(t, tokenScript(map[string][]fakeResp{}))
	putRecord(t, s, "art_x", articleRecord{Path: "/docs/paper.md", Licence: "CC0-1.0", Version: 2, URL: "https://halmos.pub/@a/p"})
	got := s.PublishTarget("/docs/paper.md", "art_x")
	if got.Kind != "version" || got.Version != 2 || got.Licence != "CC0-1.0" || got.ArticleID != "art_x" || got.URL != "https://halmos.pub/@a/p" {
		t.Errorf("got %+v", got)
	}
	if n := f.count("/articles/art_x"); n != 0 {
		t.Errorf("%d HTTP calls for a known article", n)
	}
}

func TestPublishTargetCopy(t *testing.T) {
	dir := t.TempDir()
	orig := filepath.Join(dir, "paper.md")
	os.WriteFile(orig, []byte("---\nhalmos-article: art_x\n---\n# Hi\n"), 0o644)
	s, _ := newPublishService(t, nil)
	putRecord(t, s, "art_x", articleRecord{Path: orig, Licence: "CC0-1.0", Version: 2})
	got := s.PublishTarget(filepath.Join(dir, "copy.md"), "art_x")
	if got.Kind != "copy" || got.OriginalPath != orig {
		t.Errorf("got %+v", got)
	}
}

func TestPublishTargetRenamed(t *testing.T) {
	dir := t.TempDir()
	s, _ := newPublishService(t, nil)
	putRecord(t, s, "art_x", articleRecord{Path: filepath.Join(dir, "old.md"), Licence: "CC0-1.0", Version: 2})
	got := s.PublishTarget(filepath.Join(dir, "new.md"), "art_x")
	if got.Kind != "version" || got.Version != 2 || got.Licence != "CC0-1.0" || got.OriginalPath != "" {
		t.Errorf("got %+v", got)
	}
}

func TestPublishTargetOtherMac(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles/art_x": {{200, `{"id":"art_x","url":"https://halmos.pub/@a/p","status":"published","version":3,"versions":[]}`, nil}},
	}))
	got := s.PublishTarget("/docs/paper.md", "art_x")
	if got.Kind != "version" || got.Version != 3 || got.Licence != "" || got.ArticleID != "art_x" || got.Error != nil {
		t.Errorf("got %+v", got)
	}
}

func TestPublishTargetUnknown(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles/art_x": {{404, `{"error":"not_found"}`, nil}},
	}))
	if got := s.PublishTarget("/docs/paper.md", "art_x"); got.Kind != "unknown" || got.Error != nil {
		t.Errorf("got %+v", got)
	}
}

func TestPublishTargetOtherErrorIsAnError(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles/art_x": {{500, `{"error":"server_error"}`, nil}},
	}))
	got := s.PublishTarget("/docs/paper.md", "art_x")
	if got.Kind == "unknown" || got.Error == nil || got.Error.Status != 500 {
		t.Errorf("got %+v", got)
	}
}

func TestPublishPostBody(t *testing.T) {
	s, f := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles": {{201, publishReply, nil}},
	}))
	res := s.Publish(samplePublish())
	if res.Error != nil {
		t.Fatal(res.Error)
	}
	if m := f.methods["/articles"]; len(m) != 1 || m[0] != "POST" {
		t.Fatalf("methods %v", m)
	}
	sent := f.bodies["/articles"][0]
	if sent["html"] != "<p>Hi</p>" || sent["images"] == nil {
		t.Errorf("sent %v", sent)
	}
	for _, k := range []string{"slug", "version", "change_note"} {
		if _, has := sent[k]; has {
			t.Errorf("sent %q", k)
		}
	}
	md, _ := sent["metadata"].(map[string]any)
	if md["title"] != "A paper" || md["licence"] != "CC-BY-4.0" || md["lang"] != "en" || md["abstract"] != "Short." || md["references"] == nil {
		t.Errorf("metadata %v", md)
	}
	authors, _ := md["authors"].([]any)
	if len(authors) != 2 {
		t.Fatalf("authors %v", md["authors"])
	}
	if a := authors[0].(map[string]any); a["name"] != "Ada Lin" || a["orcid"] != "0000-0002-1825-0097" {
		t.Errorf("author 0 %v", a)
	}
	if _, has := authors[1].(map[string]any)["orcid"]; has {
		t.Error("an empty orcid was sent")
	}
}

func TestPublishPutBody(t *testing.T) {
	s, f := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles/art_x": {{200, publishReply, nil}},
	}))
	req := samplePublish()
	req.ArticleID, req.Version = "art_x", 2
	if res := s.Publish(req); res.Error != nil {
		t.Fatal(res.Error)
	}
	if m := f.methods["/articles/art_x"]; len(m) != 1 || m[0] != "PUT" {
		t.Fatalf("methods %v", m)
	}
	sent := f.bodies["/articles/art_x"][0]
	if v, _ := sent["version"].(float64); v != 2 {
		t.Errorf("version %v", sent["version"])
	}
	for _, k := range []string{"slug", "change_note"} {
		if _, has := sent[k]; has {
			t.Errorf("sent %q", k)
		}
	}
}

// The path goes into the record, and copiedFrom reads it later, so only a
// path the author chose is taken.
func TestPublishRefusesAnUnchosenPath(t *testing.T) {
	for _, path := range []string{"/dev/zero", "."} {
		s, f := newPublishService(t, nil)
		req := samplePublish()
		req.DocPath = path
		if res := s.Publish(req); res.Error == nil || res.Error.Code != "misconfigured" {
			t.Errorf("%q: %+v", path, res)
		}
		if f.count("/token") != 0 || f.count("/articles") != 0 {
			t.Errorf("%q: sent a request", path)
		}
		if _, ok, _ := s.articles.get("art_x"); ok {
			t.Errorf("%q: wrote a record", path)
		}
	}
}

// Clearing the recent files leaves the open document publishable.
func TestPublishTakesTheOpenDocument(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles": {{201, publishReply, nil}},
	}))
	s.access = newTestAccess("/docs/open.md")
	req := samplePublish()
	req.DocPath = "/docs/open.md"
	if res := s.Publish(req); res.Error != nil {
		t.Fatal(res.Error)
	}
}

func TestPublishStoresRecord(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles": {{201, publishReply, nil}},
	}))
	req := samplePublish()
	res := s.Publish(req)
	if res.Error != nil {
		t.Fatal(res.Error)
	}
	if res.ID != "art_x" || res.Version != 1 || res.URL != "https://halmos.pub/@a/p" || res.VersionURL != "https://halmos.pub/@a/p/v/1" ||
		res.Status != "published" || res.PublishedAt != "2026-12-07T21:45:00Z" || res.UpdatedAt != "2026-12-07T21:45:00Z" {
		t.Errorf("result %+v", res)
	}
	r, ok, err := s.articles.get("art_x")
	if err != nil || !ok {
		t.Fatalf("no record: %v", err)
	}
	sum := sha256.Sum256([]byte(req.HTML))
	want := articleRecord{Path: req.DocPath, Licence: "CC-BY-4.0", Version: 1, HTMLSHA256: hex.EncodeToString(sum[:]),
		URL: "https://halmos.pub/@a/p", VersionURL: "https://halmos.pub/@a/p/v/1",
		PublishedAt: "2026-12-07T21:45:00Z", UpdatedAt: "2026-12-07T21:45:00Z", Status: "published"}
	if r != want {
		t.Errorf("record %+v, want %+v", r, want)
	}
}

func TestPublishRemovedSum(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles": {{201, `{"id":"art_x","url":"https://halmos.pub/@a/p","version_url":"https://halmos.pub/@a/p/v/1","version":1,"removed":{"elements":2,"attributes":3}}`, nil}},
	}))
	if res := s.Publish(samplePublish()); res.Removed != 5 {
		t.Errorf("Removed %d, want 5", res.Removed)
	}
}

func TestPublishVersionConflict(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles/art_x": {{409, `{"error":"version_conflict","version":4}`, nil}},
	}))
	before := articleRecord{Path: "/docs/paper.md", Licence: "CC0-1.0", Version: 2, Status: "published"}
	putRecord(t, s, "art_x", before)
	req := samplePublish()
	req.ArticleID, req.Version = "art_x", 2
	res := s.Publish(req)
	if res.Error == nil || res.Error.Code != "version_conflict" || res.Error.Version != 4 {
		t.Fatalf("got %+v", res)
	}
	if r, _, _ := s.articles.get("art_x"); r != before {
		t.Errorf("record changed to %+v", r)
	}
}

func TestPublishRequestTimeoutKeepsItsCode(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles": {{408, `{"error":"request_timeout"}`, nil}},
	}))
	if res := s.Publish(samplePublish()); res.Error == nil || res.Error.Code != "request_timeout" {
		t.Errorf("got %+v", res)
	}
}

func TestUnpublish(t *testing.T) {
	s, f := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles/art_x": {{200, `{"id":"art_x","url":"https://halmos.pub/@a/p","status":"unpublished","version":2,` +
			`"versions":[{"version":1,"published_at":"t1","status":"published","change_note":""},{"version":2,"published_at":"t2","status":"published","change_note":"Fixed"}],"takedown":null}`, nil}},
	}))
	putRecord(t, s, "art_x", articleRecord{Path: "/docs/paper.md", Version: 2, Status: "published"})
	st := s.Unpublish("art_x")
	if st.Error != nil {
		t.Fatal(st.Error)
	}
	if m := f.methods["/articles/art_x"]; len(m) != 1 || m[0] != "DELETE" {
		t.Fatalf("methods %v", m)
	}
	if st.ID != "art_x" || st.Status != "unpublished" || st.Version != 2 || len(st.Versions) != 2 ||
		st.Versions[1].ChangeNote != "Fixed" || st.Versions[1].PublishedAt != "t2" || st.Takedown != nil {
		t.Errorf("state %+v", st)
	}
	if r, _, _ := s.articles.get("art_x"); r.Status != "unpublished" || r.Path != "/docs/paper.md" {
		t.Errorf("record %+v", r)
	}
}

func TestArticleReadsStateAndTakedown(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles/art_x": {{200, `{"id":"art_x","url":"https://halmos.pub/@a/p","status":"published","version":2,"versions":[],` +
			`"takedown":{"scope":"version","versions":[1],"grounds":"terms","at":"t","notice_url":"https://www.halmoseditor.com/n/1"}}`, nil}},
	}))
	st := s.Article("art_x")
	if st.Error != nil || st.Takedown == nil || st.Takedown.Scope != "version" || len(st.Takedown.Versions) != 1 ||
		st.Takedown.NoticeURL != "https://www.halmoseditor.com/n/1" {
		t.Errorf("state %+v", st)
	}
	if _, ok, _ := s.articles.get("art_x"); ok {
		t.Error("Article wrote a record")
	}
}

func TestOpenPortalURLRefusesOffOriginActionURL(t *testing.T) {
	s, f := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles": {{403, `{"error":"handle_required","action_url":"https://my.halmos.pub/users/handle"}`, nil}},
	}))
	res := s.Publish(samplePublish())
	if res.Error == nil || res.Error.ActionURL != "https://my.halmos.pub/users/handle" {
		t.Fatalf("got %+v", res)
	}
	if perr := s.OpenPortalURL(res.Error.ActionURL); perr == nil {
		t.Error("an action_url on another host was opened")
	}
	if perr := s.OpenPortalURL(f.srv.URL + "/users/handle"); perr != nil {
		t.Errorf("same-origin action_url refused: %+v", perr)
	}
}

// An answer whose id would not be a safe frontmatter value, or whose url or
// version_url is not an https page on halmos.pub, is refused and not recorded.
func TestPublishRefusesUntrustedAnswers(t *testing.T) {
	good := map[string]any{"id": "art_x", "url": "https://halmos.pub/@a/p", "version_url": "https://halmos.pub/@a/p/v/1", "version": 1, "status": "published"}
	bad := map[string]map[string]any{
		"id with a newline": {"id": "art_x\nevil: 1"},
		"id with a space":   {"id": "art x"},
		"id without prefix": {"id": "x"},
		"url on http":       {"url": "http://halmos.pub/@a/p"},
		"url elsewhere":     {"url": "https://evil.test/@a/p"},
		"url lookalike":     {"url": "https://halmos.pub.evil.test/p"},
		"url file":          {"url": "file:///etc/passwd"},
		"version_url":       {"version_url": "https://evil.test/v/1"},
		"version zero":      {"version": 0},
	}
	for name, change := range bad {
		t.Run(name, func(t *testing.T) {
			reply := map[string]any{}
			for k, v := range good {
				reply[k] = v
			}
			for k, v := range change {
				reply[k] = v
			}
			body, _ := json.Marshal(reply)
			s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{"/articles": {{201, string(body), nil}}}))
			res := s.Publish(samplePublish())
			if res.Error == nil || res.Error.Status != 200 || res.Error.Code != "server_error" || res.ID != "" || res.URL != "" {
				t.Errorf("got %+v", res)
			}
			if all, err := s.articles.load(); err != nil || len(all) != 0 {
				t.Errorf("records %v, %v", all, err)
			}
		})
	}
}

func TestArticleRefusesUntrustedAnswers(t *testing.T) {
	for name, reply := range map[string]string{
		"other id":   `{"id":"art_y","url":"https://halmos.pub/@a/p","status":"published","version":2,"versions":[]}`,
		"bad url":    `{"id":"art_x","url":"https://evil.test/@a/p","status":"published","version":2,"versions":[]}`,
		"no version": `{"id":"art_x","url":"https://halmos.pub/@a/p","status":"published","versions":[]}`,
	} {
		t.Run(name, func(t *testing.T) {
			s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
				"/articles/art_x": {{200, reply, nil}, {200, reply, nil}, {200, reply, nil}},
			}))
			if st := s.Article("art_x"); st.Error == nil || st.Error.Code != "server_error" || st.URL != "" {
				t.Errorf("Article %+v", st)
			}
			if got := s.PublishTarget("/docs/paper.md", "art_x"); got.Error == nil || got.Error.Code != "server_error" || got.URL != "" {
				t.Errorf("PublishTarget %+v", got)
			}
			putRecord(t, s, "art_x", articleRecord{Path: "/docs/paper.md", Version: 2, Status: "published"})
			if st := s.Unpublish("art_x"); st.Error == nil || st.Error.Code != "server_error" {
				t.Errorf("Unpublish %+v", st)
			}
			if r, _, _ := s.articles.get("art_x"); r.Status != "published" {
				t.Errorf("record changed to %+v", r)
			}
		})
	}
}

func TestArticleURLHosts(t *testing.T) {
	prod := productionPortalOrigin
	for _, c := range []struct {
		origin, url string
		ok          bool
	}{
		{prod, "https://halmos.pub/@a/p", true},
		{prod, "https://www.halmoseditor.com/@a/p", false},
		{prod, "https://halmos.pub:8443/@a/p", false},
		{prod, "https://user@halmos.pub/@a/p", false},
		{"https://tunnel.test", "https://tunnel.test/@a/p", true},
		{"https://tunnel.test", "https://halmos.pub/@a/p", true},
		{"https://tunnel.test", "https://other.test/@a/p", false},
		// A portal that serves articles from its own pub. host.
		{"https://portal.test", "https://pub.portal.test/@a/p", true},
		{"https://portal.test", "http://pub.portal.test/@a/p", false},
		{"https://portal.test", "https://pub.portal.test.other.test/@a/p", false},
		{"https://portal.test", "https://my.portal.test/@a/p", false},
		{prod, "https://pub.www.halmoseditor.com/@a/p", false},
	} {
		if got := articleURLAllowed(c.url, c.origin); got != c.ok {
			t.Errorf("articleURLAllowed(%q, %q) = %v", c.url, c.origin, got)
		}
	}
}

// The change note goes with a new version only; the fingerprint is this
// Mac's and never goes at all.
func TestPublishChangeNoteAndFingerprint(t *testing.T) {
	s, f := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles":       {{201, publishReply, nil}},
		"/articles/art_x": {{200, publishReply, nil}, {200, publishReply, nil}},
	}))
	req := samplePublish()
	req.ChangeNote, req.Fingerprint = "  Fixed Table 1\n", "1-abc"
	if res := s.Publish(req); res.Error != nil {
		t.Fatal(res.Error)
	}
	req.ArticleID, req.Version = "art_x", 1
	if res := s.Publish(req); res.Error != nil {
		t.Fatal(res.Error)
	}
	req.ChangeNote = "   "
	if res := s.Publish(req); res.Error != nil {
		t.Fatal(res.Error)
	}
	post, puts := f.bodies["/articles"][0], f.bodies["/articles/art_x"]
	if _, has := post["change_note"]; has {
		t.Error("a new article was sent a change note")
	}
	if puts[0]["change_note"] != "Fixed Table 1" {
		t.Errorf("change_note %v", puts[0]["change_note"])
	}
	if _, has := puts[1]["change_note"]; has {
		t.Error("an empty change note was sent")
	}
	for _, b := range append(puts, post) {
		if _, has := b["fingerprint"]; has {
			t.Error("the fingerprint was sent")
		}
	}
	if r, _, _ := s.articles.get("art_x"); r.Fingerprint != "1-abc" {
		t.Errorf("recorded fingerprint %q", r.Fingerprint)
	}
}

func TestPublishedRecord(t *testing.T) {
	dir := t.TempDir()
	orig := filepath.Join(dir, "paper.md")
	os.WriteFile(orig, []byte("---\nhalmos-article: art_x\n---\n# Hi\n"), 0o644)
	s, f := newPublishService(t, nil)
	if got := s.PublishedRecord(orig, "art_x"); got.Known {
		t.Errorf("got %+v with no record", got)
	}
	putRecord(t, s, "art_x", articleRecord{Path: orig, Version: 2, URL: "https://halmos.pub/@a/p", Status: "published", UpdatedAt: "u", Fingerprint: "1-abc"})
	want := PublishedRecord{Known: true, Version: 2, URL: "https://halmos.pub/@a/p", Status: "published", UpdatedAt: "u", Fingerprint: "1-abc"}
	if got := s.PublishedRecord(orig, "art_x"); got != want {
		t.Errorf("got %+v", got)
	}
	want.OriginalPath = orig
	if got := s.PublishedRecord(filepath.Join(dir, "copy.md"), "art_x"); got != want {
		t.Errorf("copy: got %+v", got)
	}
	if n := f.count("/articles/art_x"); n != 0 {
		t.Errorf("%d HTTP calls", n)
	}
}

// Reading an article updates the record's status and nothing else: a newer
// version there must still meet version_conflict on the next publish.
func TestArticleRecordsOnlyTheStatus(t *testing.T) {
	reply := func(version, status string) fakeResp {
		return fakeResp{200, `{"id":"art_x","url":"https://halmos.pub/@a/p","status":"` + status + `","version":` + version + `,"versions":[]}`, nil}
	}
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles/art_x": {reply("3", "taken_down"), reply("1", "published")},
	}))
	before := articleRecord{Path: "/docs/paper.md", Version: 2, Status: "published", Fingerprint: "1-abc"}
	putRecord(t, s, "art_x", before)
	if st := s.Article("art_x"); st.Error != nil {
		t.Fatal(st.Error)
	}
	want := before
	want.Status = "taken_down"
	if r, _, _ := s.articles.get("art_x"); r != want {
		t.Errorf("record %+v", r)
	}
	// An answer older than the record is left out of it.
	if st := s.Article("art_x"); st.Error != nil {
		t.Fatal(st.Error)
	}
	if r, _, _ := s.articles.get("art_x"); r != want {
		t.Errorf("record %+v after an older answer", r)
	}
}

func TestArticleMakesNoRecord(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/articles/art_x": {{200, `{"id":"art_x","url":"https://halmos.pub/@a/p","status":"published","version":3,"versions":[]}`, nil}},
	}))
	if st := s.Article("art_x"); st.Error != nil {
		t.Fatal(st.Error)
	}
	if _, ok, _ := s.articles.get("art_x"); ok {
		t.Error("reading an article made a record")
	}
}

const topicsReply = `{"groups":[{"name":"Physics","topics":[{"id":"quantum-science","name":"Quantum science","description":"Qubits."}]},` +
	`{"name":"Mathematics","topics":[{"id":"algebra","name":"Algebra","description":"Rings."}]}],"suggest_url":"https://www.halmoseditor.com/community"}`

func articleTopicsReply(topics string) string {
	return `{"id":"art_x","url":"https://halmos.pub/@a/p","status":"published","version":2,"versions":[]` + topics + `}`
}

func TestPublishSendsTopicsAndKeywords(t *testing.T) {
	s, f := newPublishService(t, tokenScript(map[string][]fakeResp{"/articles": {{201, publishReply, nil}}}))
	req := samplePublish()
	req.Metadata.Topics, req.Metadata.Keywords = []string{"algebra"}, []string{"surface code"}
	if res := s.Publish(req); res.Error != nil {
		t.Fatal(res.Error)
	}
	md, _ := f.bodies["/articles"][0]["metadata"].(map[string]any)
	if got, _ := json.Marshal([]any{md["topics"], md["keywords"]}); string(got) != `[["algebra"],["surface code"]]` {
		t.Errorf("sent %s", got)
	}
}

func TestPublishTopicsForANewArticle(t *testing.T) {
	s, f := newPublishService(t, tokenScript(map[string][]fakeResp{"/topics": {{200, topicsReply, nil}}}))
	got := s.PublishTopics("")
	if got.Error != nil || len(got.Groups) != 2 || got.Groups[0].Topics[0].ID != "quantum-science" ||
		got.SuggestURL != "https://www.halmoseditor.com/community" || got.Current == nil || len(got.Current) != 0 {
		t.Errorf("got %+v", got)
	}
	if m := f.methods["/topics"]; len(m) != 1 || m[0] != "GET" {
		t.Errorf("methods %v", m)
	}
}

func TestPublishTopicsReadsTheArticlesOwn(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/topics":         {{200, topicsReply, nil}},
		"/articles/art_x": {{200, articleTopicsReply(`,"topics":["algebra"]`), nil}},
	}))
	got := s.PublishTopics("art_x")
	if got.Error != nil || len(got.Current) != 1 || got.Current[0] != "algebra" {
		t.Errorf("got %+v", got)
	}
}

// A version sent without topics loses them, so an article whose topics are
// not known is an error and never "none".
func TestPublishTopicsNeverGuessesNone(t *testing.T) {
	for name, article := range map[string]fakeResp{
		"refused":    {500, `{"error":"server_error"}`, nil},
		"not json":   {200, `<html>`, nil},
		"not said":   {200, articleTopicsReply(""), nil},
		"other's id": {200, `{"id":"art_y","url":"https://halmos.pub/@a/p","status":"published","version":2,"topics":[]}`, nil},
	} {
		s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
			"/topics": {{200, topicsReply, nil}}, "/articles/art_x": {article},
		}))
		if got := s.PublishTopics("art_x"); got.Error == nil {
			t.Errorf("%s: got %+v", name, got)
		}
	}
}

func TestPublishTopicsListErrors(t *testing.T) {
	for name, list := range map[string]fakeResp{
		"refused": {500, "", nil}, "not json": {200, "<html>", nil}, "empty": {200, "{}", nil},
	} {
		s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{"/topics": {list}}))
		if got := s.PublishTopics(""); got.Error == nil || got.Groups == nil {
			t.Errorf("%s: got %+v", name, got)
		}
	}
}

func TestPublishTopicsUnknownArticleHasNone(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{
		"/topics":         {{200, topicsReply, nil}},
		"/articles/art_x": {{404, `{"error":"not_found"}`, nil}},
	}))
	if got := s.PublishTopics("art_x"); got.Error != nil || len(got.Groups) != 2 || len(got.Current) != 0 {
		t.Errorf("got %+v", got)
	}
}

func TestPublishTopicsPortalWithoutTopics(t *testing.T) {
	s, f := newPublishService(t, tokenScript(map[string][]fakeResp{}))
	if got := s.PublishTopics("art_x"); got.Error != nil || got.Groups == nil || len(got.Groups) != 0 {
		t.Errorf("got %+v", got)
	}
	if n := f.count("/articles/art_x"); n != 0 {
		t.Errorf("%d reads of the article", n)
	}
}

const articlesReply = `{"profile_url":"https://halmos.pub/@a","articles":[` +
	`{"title":"Tides","id":"art_x","url":"https://halmos.pub/@a/p","status":"unpublished","version":2,"updated_at":"2026-12-12T16:30:00Z","takedown":null},` +
	`{"title":null,"id":"art_y","url":"https://halmos.pub/@a/q","status":"taken_down","version":1,"updated_at":"u",` +
	`"takedown":{"scope":"article","versions":[1],"grounds":"legal","at":"t","notice_url":"https://www.halmoseditor.com/n/1"}}]}`

func TestArticlesReadsTheList(t *testing.T) {
	s, f := newPublishService(t, tokenScript(map[string][]fakeResp{"/articles": {{200, articlesReply, nil}}}))
	putRecord(t, s, "art_x", articleRecord{Path: "/docs/paper.md", Version: 2, Status: "published"})
	got := s.Articles()
	if got.Error != nil || !got.Available || got.ProfileURL != "https://halmos.pub/@a" || len(got.Articles) != 2 {
		t.Fatalf("got %+v", got)
	}
	a, b := got.Articles[0], got.Articles[1]
	if a.ID != "art_x" || a.Title != "Tides" || a.Status != "unpublished" || a.Version != 2 || a.UpdatedAt != "2026-12-12T16:30:00Z" || a.Takedown != nil {
		t.Errorf("first %+v", a)
	}
	if b.Title != "" || b.Takedown == nil || b.Takedown.Grounds != "legal" || b.Takedown.NoticeURL != "https://www.halmoseditor.com/n/1" {
		t.Errorf("second %+v", b)
	}
	if m := f.methods["/articles"]; len(m) != 1 || m[0] != "GET" {
		t.Errorf("methods %v", m)
	}
	if r, _, _ := s.articles.get("art_x"); r.Status != "unpublished" || r.Version != 2 {
		t.Errorf("record %+v", r)
	}
	if _, ok, _ := s.articles.get("art_y"); ok {
		t.Error("reading the list made a record")
	}
}

func TestArticlesNoneYet(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{"/articles": {{200, `{"profile_url":null,"articles":[]}`, nil}}}))
	if got := s.Articles(); got.Error != nil || !got.Available || got.ProfileURL != "" || got.Articles == nil || len(got.Articles) != 0 {
		t.Errorf("got %+v", got)
	}
}

func TestArticlesPortalWithoutTheList(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{}))
	if got := s.Articles(); got.Error != nil || got.Available || got.Articles == nil {
		t.Errorf("got %+v", got)
	}
}

func TestArticlesRefusesUntrustedAnswers(t *testing.T) {
	entry := func(id, url, version string) string {
		return `{"profile_url":null,"articles":[{"title":"T","id":"` + id + `","url":"` + url + `","status":"published","version":` + version + `}]}`
	}
	for name, reply := range map[string]string{
		"not json":   `<html>`,
		"no list":    `{}`,
		"bad id":     entry("art x", "https://halmos.pub/@a/p", "1"),
		"bad url":    entry("art_x", "https://evil.test/@a/p", "1"),
		"no version": entry("art_x", "https://halmos.pub/@a/p", "0"),
	} {
		t.Run(name, func(t *testing.T) {
			s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{"/articles": {{200, reply, nil}}}))
			if got := s.Articles(); got.Error == nil || got.Error.Code != "server_error" || len(got.Articles) != 0 {
				t.Errorf("got %+v", got)
			}
		})
	}
}

func TestArticlesDropsAProfileElsewhere(t *testing.T) {
	s, _ := newPublishService(t, tokenScript(map[string][]fakeResp{"/articles": {{200, `{"profile_url":"https://evil.test/@a","articles":[]}`, nil}}}))
	if got := s.Articles(); got.Error != nil || got.ProfileURL != "" {
		t.Errorf("got %+v", got)
	}
}

func TestLocalArticle(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "paper.md")
	text := "---\nhalmos-article: art_x\n---\n# Hi\n"
	s, _ := newPublishService(t, nil)
	if got := s.LocalArticle("art_x"); got.Record.Known || got.Found || got.Path != "" {
		t.Errorf("no record: %+v", got)
	}
	putRecord(t, s, "art_x", articleRecord{Path: path, Version: 2, Fingerprint: "1-abc"})

	// Gone, or another article's: where it was, but neither read nor opened.
	for name, write := range map[string]func(){
		"missing": func() {},
		"other":   func() { os.WriteFile(path, []byte("---\nhalmos-article: art_y\n---\nsecret\n"), 0o644) },
	} {
		write()
		got := s.LocalArticle("art_x")
		if !got.Record.Known || got.Record.Version != 2 || got.Path != path || got.Found || got.Content != "" {
			t.Errorf("%s: %+v", name, got)
		}
		if s.access.chosen(path) {
			t.Errorf("%s: the path was granted", name)
		}
	}

	os.WriteFile(path, []byte(text), 0o644)
	got := s.LocalArticle("art_x")
	if !got.Found || got.Path != path || got.Content != text || got.Record.Fingerprint != "1-abc" {
		t.Errorf("found: %+v", got)
	}
	if !s.access.chosen(path) {
		t.Error("the document cannot be opened")
	}
}
