package main

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// newTestAccess is an access with openDoc open, no recents and no grants.
func newTestAccess(openDoc string) *fileAccess {
	return newFileAccess(func() string { return openDoc }, func() []string { return nil }, false)
}

func newTestPortalService(t *testing.T, f *fakePortal, store credentialStore) (*PortalService, *[]string) {
	t.Helper()
	a, _ := newTestAuth(f, store)
	opened := &[]string{}
	s := newPortalServiceWith(a, newArticleStore(t.TempDir()), newTestAccess(""), func(string, any) {}, func(u string) error {
		*opened = append(*opened, u)
		return nil
	})
	return s, opened
}

func TestServiceAccountSignedOut(t *testing.T) {
	f := newFakePortal(t, nil)
	s, _ := newTestPortalService(t, f, &memoryStore{})
	got := s.Account()
	if got.SignedIn || got.Error != nil {
		t.Errorf("got %+v", got)
	}
	if f.count("/me") != 0 {
		t.Error("asked /me with no credential")
	}
}

func TestServiceAccountMe(t *testing.T) {
	f := newFakePortal(t, map[string][]fakeResp{
		"/token": {{200, tokenBody("a1", "r2"), nil}},
		"/me": {{200, `{"user":{"email":"c@x.com"},"organisation":{"name":"Acme","slug":"acme"},` +
			`"seat":{"id":7,"source":"complimentary","status":"active"},"device":{"id":42,"name":"Mac · ABCD"}}`, nil}},
	})
	s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
	s.subscriptions = true
	got := s.Account()
	want := AccountInfo{SignedIn: true, Email: "c@x.com", Organisation: "Acme", SeatSource: "complimentary", SeatStatus: "active", DeviceName: "Mac · ABCD", PricingURL: f.srv.URL + "/pricing", Subscriptions: true}
	if got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}

	f2 := newFakePortal(t, map[string][]fakeResp{
		"/token": {{200, tokenBody("a1", "r2"), nil}},
		"/me":    {{200, `{"user":{"email":"c@x.com"},"organisation":null,"seat":null,"device":{"id":42,"name":"Mac · ABCD"}}`, nil}},
	})
	s2, _ := newTestPortalService(t, f2, signedIn(t, f2, "r1"))
	if got := s2.Account(); !got.SignedIn || got.SeatSource != "" || got.Organisation != "" || got.Email != "c@x.com" {
		t.Errorf("no seat: %+v", got)
	}
}

func TestServiceAccountReauthIsSignedOut(t *testing.T) {
	f := newFakePortal(t, map[string][]fakeResp{"/token": {{400, `{"error":"invalid_grant"}`, nil}}})
	s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
	if got := s.Account(); got.SignedIn || got.Error != nil {
		t.Errorf("got %+v, want signed out", got)
	}
}

const meWithSeat = `{"user":{"email":"c@x.com"},"organisation":{"name":"Acme","slug":"acme"},` +
	`"seat":{"id":7,"source":"complimentary","status":"active"},"device":{"id":42,"name":"Mac · ABCD"}}`

// Every AccountInfo says whether this build shows subscriptions, the early
// returns included: otherwise a development build reading a signed-out or
// offline account would turn the plans alert off.
func TestServiceAccountCarriesSubscriptionsOnEveryPath(t *testing.T) {
	for _, on := range []bool{true, false} {
		paths := map[string]func() *PortalService{
			"misconfigured": func() *PortalService { return &PortalService{} },
			"no credential": func() *PortalService {
				s, _ := newTestPortalService(t, newFakePortal(t, nil), &memoryStore{})
				return s
			},
			"reauth": func() *PortalService {
				f := newFakePortal(t, map[string][]fakeResp{"/token": {{400, `{"error":"invalid_grant"}`, nil}}})
				s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
				return s
			},
			"server error": func() *PortalService {
				f := newFakePortal(t, map[string][]fakeResp{
					"/token": {{200, tokenBody("a1", "r2"), nil}},
					"/me":    {{500, `{"error":"server_error","error_description":"x"}`, nil}},
				})
				s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
				return s
			},
			"bad json": func() *PortalService {
				f := newFakePortal(t, map[string][]fakeResp{
					"/token": {{200, tokenBody("a1", "r2"), nil}},
					"/me":    {{200, `not json`, nil}},
				})
				s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
				return s
			},
			"signed in": func() *PortalService {
				f := newFakePortal(t, map[string][]fakeResp{
					"/token": {{200, tokenBody("a1", "r2"), nil}},
					"/me":    {{200, meWithSeat, nil}},
				})
				s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
				return s
			},
		}
		for name, mk := range paths {
			s := mk()
			s.subscriptions = on
			if got := s.Account(); got.Subscriptions != on {
				t.Errorf("%s, subscriptions %v: got %+v", name, on, got)
			}
		}
	}
}

func TestServiceAccountWithoutSubscriptionsSendsNoSeat(t *testing.T) {
	f := newFakePortal(t, map[string][]fakeResp{
		"/token": {{200, tokenBody("a1", "r2"), nil}},
		"/me":    {{200, meWithSeat, nil}},
	})
	s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
	s.subscriptions = false
	got := s.Account()
	want := AccountInfo{SignedIn: true, Email: "c@x.com", Organisation: "Acme", DeviceName: "Mac · ABCD"}
	if got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestServiceExportWithoutSubscriptionsDropsPricingURL(t *testing.T) {
	for _, on := range []bool{true, false} {
		f := newFakePortal(t, map[string][]fakeResp{
			"/token":            {{200, tokenBody("a1", "r2"), nil}},
			"/services/convert": {{402, `{"error":"no_seat","error_description":"x","pricing_url":"https://example.com/pricing"}`, nil}},
		})
		s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
		s.subscriptions = on
		out := filepath.Join(t.TempDir(), "paper.docx")
		s.access.grant(out)
		perr := s.Export(out, ConvertRequest{Format: "docx", Markdown: "# Hi"})
		if perr == nil || perr.Code != "no_seat" {
			t.Fatalf("subscriptions %v: got %+v, want no_seat", on, perr)
		}
		want := ""
		if on {
			want = "https://example.com/pricing"
		}
		if perr.PricingURL != want {
			t.Errorf("subscriptions %v: PricingURL %q, want %q", on, perr.PricingURL, want)
		}
	}
}

func convertReply(data string) string {
	return `{"format":"docx","filename":"document.docx","content_base64":"` + base64.StdEncoding.EncodeToString([]byte(data)) + `"}`
}

func TestServiceExportWritesFile(t *testing.T) {
	f := newFakePortal(t, map[string][]fakeResp{
		"/token":            {{200, tokenBody("a1", "r2"), nil}},
		"/services/convert": {{200, convertReply("PK\x03\x04docx"), nil}},
	})
	s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
	out := filepath.Join(t.TempDir(), "paper.docx")
	s.access.grant(out)
	if perr := s.Export(out, ConvertRequest{Format: "docx", Markdown: "# Hi", Images: map[string]string{"images/1.png": "iVBO"}}); perr != nil {
		t.Fatal(perr)
	}
	if b, _ := os.ReadFile(out); string(b) != "PK\x03\x04docx" {
		t.Errorf("wrote %q", b)
	}
	sent := f.bodies["/services/convert"][0]
	if sent["format"] != "docx" || sent["markdown"] != "# Hi" || sent["images"] == nil {
		t.Errorf("sent %v", sent)
	}
	if _, has := sent["bibliography"]; has {
		t.Error("an empty bibliography must be left out, not sent empty")
	}
}

func TestServiceExportSendsNoImagesForLatex(t *testing.T) {
	f := newFakePortal(t, map[string][]fakeResp{
		"/token":            {{200, tokenBody("a1", "r2"), nil}},
		"/services/convert": {{200, convertReply(`\documentclass{article}`), nil}},
	})
	s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
	out := filepath.Join(t.TempDir(), "paper.tex")
	s.access.grant(out)
	if perr := s.Export(out, ConvertRequest{Format: "latex", Markdown: "x", Images: map[string]string{"a.png": "x"}}); perr != nil {
		t.Fatal(perr)
	}
	if _, has := f.bodies["/services/convert"][0]["images"]; has {
		t.Error("images sent with latex, which the portal refuses")
	}
}

func TestServiceExportErrorPassesThrough(t *testing.T) {
	f := newFakePortal(t, map[string][]fakeResp{
		"/token":            {{200, tokenBody("a1", "r2"), nil}},
		"/services/convert": {{402, `{"error":"no_seat","pricing_url":"https://p/pricing"}`, nil}},
	})
	s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
	s.subscriptions = true // without them the pricing URL is dropped (TestServiceExportWithoutSubscriptionsDropsPricingURL)
	out := filepath.Join(t.TempDir(), "paper.docx")
	s.access.grant(out)
	perr := s.Export(out, ConvertRequest{Format: "docx", Markdown: "x"})
	if perr == nil || perr.Code != "no_seat" || perr.PricingURL != "https://p/pricing" {
		t.Fatalf("got %+v", perr)
	}
	if _, err := os.Stat(out); !os.IsNotExist(err) {
		t.Error("a file was written for a failed export")
	}
}

func TestReadExportImage(t *testing.T) {
	dir := t.TempDir()
	doc := filepath.Join(dir, "paper.md")
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
	os.WriteFile(filepath.Join(dir, "a.png"), png, 0o644)
	os.WriteFile(filepath.Join(dir, "d.svg"), []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`), 0o644)
	os.WriteFile(filepath.Join(dir, "big.png"), make([]byte, 9<<20), 0o644)
	s := newPortalServiceWith(nil, newArticleStore(t.TempDir()), newTestAccess(doc), nil, nil)

	if got := s.ReadExportImage(doc, "a.png"); got.Mime != "image/png" || got.Base64 != base64.StdEncoding.EncodeToString(png) || got.Error != "" {
		t.Errorf("png: %+v", got)
	}
	if got := s.ReadExportImage(doc, "d.svg"); got.Mime != "image/svg+xml" || got.Error != "" {
		t.Errorf("svg: %+v", got)
	}
	if got := s.ReadExportImage(doc, "big.png"); got.Error != "too_large" || got.Base64 != "" {
		t.Errorf("big: Error %q, %d bytes", got.Error, len(got.Base64))
	}
	if got := s.ReadExportImage("", "a.png"); got.Error == "" {
		t.Error("an untitled document resolved a relative image")
	}
	if got := s.ReadExportImage(doc, "missing.png"); got.Error == "" {
		t.Error("a missing image gave no error")
	}
}

func TestOpenPortalURLRefusesOtherHosts(t *testing.T) {
	f := newFakePortal(t, nil)
	s, opened := newTestPortalService(t, f, &memoryStore{})
	if perr := s.OpenPortalURL(f.srv.URL + "/pricing"); perr != nil {
		t.Errorf("same origin refused: %+v", perr)
	}
	if perr := s.OpenPortalURL("https://elsewhere.example/pricing"); perr == nil || perr.Code != "misconfigured" {
		t.Errorf("other host: %+v", perr)
	}
	if len(*opened) != 1 || !strings.HasSuffix((*opened)[0], "/pricing") {
		t.Errorf("opened %v", *opened)
	}
}

func TestStartPairingEmitsApproval(t *testing.T) {
	f := newFakePortal(t, nil)
	f.script = map[string][]fakeResp{
		"/device/authorize": {{200, `{"device_code":"dc","user_code":"BDFG-HJKL","verification_uri_complete":"` + f.srv.URL + `/device?user_code=BDFG-HJKL","expires_in":900,"interval":5}`, nil}},
		"/device/token":     {{200, tokenBody("a1", "r1"), nil}},
		"/me":               {{200, `{"user":{"email":"c@x.com"},"organisation":null,"seat":null,"device":{"id":42,"name":"Mac"}}`, nil}},
	}
	a, _ := newTestAuth(f, &memoryStore{})
	events := make(chan PairingEvent, 1)
	opened := []string{}
	s := newPortalServiceWith(a, newArticleStore(t.TempDir()), newTestAccess(""), func(name string, data any) {
		if name == "portal:pairing" {
			events <- data.(PairingEvent)
		}
	}, func(u string) error { opened = append(opened, u); return nil })
	info := s.StartPairing()
	if info.Error != nil || info.UserCode != "BDFG-HJKL" {
		t.Fatalf("StartPairing = %+v", info)
	}
	select {
	case ev := <-events:
		if ev.State != "approved" || ev.Email != "c@x.com" {
			t.Errorf("event %+v", ev)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no portal:pairing event")
	}
	if len(opened) != 1 || !strings.Contains(opened[0], "user_code=BDFG-HJKL") {
		t.Errorf("opened %v", opened)
	}
	name, _ := f.bodies["/device/authorize"][0]["device_name"].(string)
	if !strings.Contains(name, " · ") {
		t.Errorf("device_name %q has no suffix", name)
	}
}

func TestPandocExportTarget(t *testing.T) {
	if dir, name := pandocExportTarget("docx", "/a/b/paper.md"); dir != "/a/b" || name != "paper.docx" {
		t.Errorf("docx: %q %q", dir, name)
	}
	if dir, name := pandocExportTarget("latex", ""); dir != "" || name != "Untitled.tex" {
		t.Errorf("latex untitled: %q %q", dir, name)
	}
}

func TestRevealCommandSelectsTheFileInFinder(t *testing.T) {
	if got := strings.Join(revealCommand("/a/b c/paper.docx"), "|"); got != "open|-R|/a/b c/paper.docx" {
		t.Errorf("got %q", got)
	}
}

// A Cancel, or a second Connect, while the code is still being asked for
// must leave no pairing polling behind: a stray poller would collect a
// device for a code the person never compared. Final review, Important 3.
func TestCancelDuringStartLeavesNoPoller(t *testing.T) {
	release := make(chan struct{})
	var polls atomic.Int32
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/device/authorize":
			<-release
			fmt.Fprintf(w, `{"device_code":"dc","user_code":"AAAA-BBBB","verification_uri_complete":"https://%s/device","expires_in":900,"interval":1}`, r.Host)
		case "/api/v1/device/token":
			polls.Add(1)
			w.WriteHeader(400)
			w.Write([]byte(`{"error":"authorization_pending"}`))
		}
	}))
	defer srv.Close()
	a := newPortalAuth(testClient(srv), &memoryStore{})
	a.sleep = func(ctx context.Context, d time.Duration) error { return sleepCtx(ctx, 10*time.Millisecond) }
	s := newPortalServiceWith(a, newArticleStore(t.TempDir()), newTestAccess(""), func(string, any) {}, func(string) error { return nil })

	done := make(chan PairingInfo)
	go func() { done <- s.StartPairing() }()
	time.Sleep(50 * time.Millisecond)
	s.CancelPairing()
	close(release)
	info := <-done
	if info.Error == nil || info.Error.Code != "cancelled" {
		t.Fatalf("StartPairing = %+v, want cancelled", info)
	}
	time.Sleep(100 * time.Millisecond)
	if n := polls.Load(); n != 0 {
		t.Errorf("%d polls after a cancelled start", n)
	}
}

func TestSecondStartCancelsTheFirst(t *testing.T) {
	var polls atomic.Int32
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/device/authorize":
			fmt.Fprintf(w, `{"device_code":"dc","user_code":"AAAA-BBBB","verification_uri_complete":"https://%s/device","expires_in":900,"interval":1}`, r.Host)
		case "/api/v1/device/token":
			polls.Add(1)
			w.WriteHeader(400)
			w.Write([]byte(`{"error":"authorization_pending"}`))
		}
	}))
	defer srv.Close()
	a := newPortalAuth(testClient(srv), &memoryStore{})
	a.sleep = func(ctx context.Context, d time.Duration) error { return sleepCtx(ctx, 20*time.Millisecond) }
	s := newPortalServiceWith(a, newArticleStore(t.TempDir()), newTestAccess(""), func(string, any) {}, func(string) error { return nil })
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); s.StartPairing() }()
	}
	wg.Wait()
	time.Sleep(30 * time.Millisecond)
	s.CancelPairing()
	before := polls.Load()
	time.Sleep(150 * time.Millisecond)
	if after := polls.Load(); after != before {
		t.Errorf("polling went on after CancelPairing: %d then %d", before, after)
	}
}

// The Word export reads images the document names, through the same rules as
// the preview: an image, never any other file.
func TestReadExportImageReadsOnlyImages(t *testing.T) {
	dir := t.TempDir()
	doc := filepath.Join(dir, "main.md")
	if err := os.WriteFile(filepath.Join(dir, "notes.txt"), []byte("SECRET"), 0o600); err != nil {
		t.Fatal(err)
	}
	got := (&PortalService{access: newTestAccess(doc)}).ReadExportImage(doc, "notes.txt")
	if got.Error != "not_found" || got.Base64 != "" {
		t.Errorf("ReadExportImage(notes.txt) = %+v, want not_found and no bytes", got)
	}
}

func TestServiceExportSendsPageFurniture(t *testing.T) {
	f := newFakePortal(t, map[string][]fakeResp{
		"/token":            {{200, tokenBody("a1", "r2"), nil}},
		"/services/convert": {{200, convertReply("PK"), nil}},
	})
	s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
	s.today = func() string { return "29 October 2026" }
	out := filepath.Join(t.TempDir(), "paper.docx")
	s.access.grant(out)
	req := ConvertRequest{Format: "docx", Markdown: "x", PageFurniture: &PageFurniture{
		Header: "{title}", Footer: "Page {page}\nof {pages}", Title: "Tides", SkipFirstPageHeader: true,
	}}
	if perr := s.Export(out, req); perr != nil {
		t.Fatal(perr)
	}
	sent := f.bodies["/services/convert"][0]
	got, _ := sent["page_furniture"].(map[string]any)
	want := map[string]any{
		"header": "{title}", "footer": "Page {page} of {pages}", "title": "Tides",
		"date": "29 October 2026", "skip_first_page_header": true,
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("page_furniture %v, want %v", got, want)
	}
	if _, has := sent["pageFurniture"]; has {
		t.Error("the binding's own field name reached the portal")
	}
}

func TestServiceExportLeavesOutEmptyFurniture(t *testing.T) {
	for _, pf := range []*PageFurniture{nil, {Title: "Tides"}, {Header: " \n "}} {
		f := newFakePortal(t, map[string][]fakeResp{
			"/token":            {{200, tokenBody("a1", "r2"), nil}},
			"/services/convert": {{200, convertReply("PK"), nil}},
		})
		s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
		out := filepath.Join(t.TempDir(), "paper.docx")
		s.access.grant(out)
		if perr := s.Export(out, ConvertRequest{Format: "docx", Markdown: "x", PageFurniture: pf}); perr != nil {
			t.Fatal(perr)
		}
		if _, has := f.bodies["/services/convert"][0]["page_furniture"]; has {
			t.Errorf("%+v: furniture sent with nothing to draw", pf)
		}
	}
}

func TestLocalLongDateIsToday(t *testing.T) {
	if got := localLongDate(); got == "" || !strings.Contains(got, strconv.Itoa(time.Now().Year())) {
		t.Fatalf("got %q", got)
	}
}

func TestRevealExportRunsOpenAndReportsItsError(t *testing.T) {
	s := newPortalServiceWith(nil, newArticleStore(t.TempDir()), newTestAccess(""), func(string, any) {}, func(string) error { return nil })
	s.exported.Store("/tmp/a.docx", true)
	var gotName string
	var gotArgs []string
	boom := errors.New("boom")
	s.run = func(name string, args ...string) error {
		gotName, gotArgs = name, args
		return boom
	}
	err := s.RevealExport("/tmp/a.docx")
	if gotName != "open" || strings.Join(gotArgs, " ") != "-R /tmp/a.docx" {
		t.Fatalf("ran %q %q", gotName, gotArgs)
	}
	if err != boom {
		t.Fatalf("err = %v", err)
	}
}

func TestExportRefusesUnchosenPath(t *testing.T) {
	f := newFakePortal(t, map[string][]fakeResp{
		"/token":            {{200, tokenBody("a1", "r2"), nil}},
		"/services/convert": {{200, convertReply("PK"), nil}},
	})
	s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
	out := filepath.Join(t.TempDir(), "paper.docx")
	perr := s.Export(out, ConvertRequest{Format: "docx", Markdown: "x"})
	if perr == nil || perr.Code != "misconfigured" {
		t.Errorf("got %+v, want misconfigured", perr)
	}
	if n := f.count("/token") + f.count("/services/convert"); n != 0 {
		t.Errorf("%d requests sent", n)
	}
	if _, err := os.Stat(out); !os.IsNotExist(err) {
		t.Error("a file was written")
	}
}

func TestRevealExportOnlyWrittenPaths(t *testing.T) {
	f := newFakePortal(t, map[string][]fakeResp{
		"/token":            {{200, tokenBody("a1", "r2"), nil}},
		"/services/convert": {{200, convertReply("PK"), nil}},
	})
	s, _ := newTestPortalService(t, f, signedIn(t, f, "r1"))
	var ran []string
	s.run = func(name string, args ...string) error {
		ran = append(ran, name+" "+strings.Join(args, " "))
		return nil
	}
	out := filepath.Join(t.TempDir(), "paper.docx")
	s.access.grant(out)
	for _, path := range []string{"-a", "/Applications/Calculator.app", out} {
		if err := s.RevealExport(path); !errors.Is(err, errNotChosen) {
			t.Errorf("RevealExport(%q) = %v, want errNotChosen", path, err)
		}
	}
	if len(ran) != 0 {
		t.Fatalf("ran %q before any export", ran)
	}
	if perr := s.Export(out, ConvertRequest{Format: "docx", Markdown: "x"}); perr != nil {
		t.Fatal(perr)
	}
	if err := s.RevealExport(out); err != nil {
		t.Fatal(err)
	}
	if want := []string{"open -R " + out}; !reflect.DeepEqual(ran, want) {
		t.Errorf("ran %q, want %q", ran, want)
	}
}

func TestReadExportImageOtherDoc(t *testing.T) {
	dir := t.TempDir()
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
	image := filepath.Join(dir, "a.png")
	if err := os.WriteFile(image, png, 0o644); err != nil {
		t.Fatal(err)
	}
	// A relative docPath of "." would resolve against the working directory.
	t.Chdir(dir)
	doc := filepath.Join(dir, "paper.md")
	for _, c := range []struct{ open, docPath, src string }{
		{doc, filepath.Join(dir, "other.md"), "a.png"},
		{doc, "", image},
		{"", doc, "a.png"},
		{"", ".", "a.png"},
		{"", "./", "a.png"},
	} {
		s := &PortalService{access: newTestAccess(c.open)}
		if got := s.ReadExportImage(c.docPath, c.src); got.Error != "not_found" || got.Base64 != "" {
			t.Errorf("open %q, docPath %q: got %+v, want not_found and no bytes", c.open, c.docPath, got)
		}
	}
	// The untitled document may still name an image by its full path.
	s := &PortalService{access: newTestAccess("")}
	if got := s.ReadExportImage("", image); got.Error != "" {
		t.Errorf("untitled, absolute path: %+v", got)
	}
}

func TestMisconfiguredErrorIsNotShared(t *testing.T) {
	a := errMisconfigured()
	a.Reason = "changed"
	b := errMisconfigured()
	if a == b || b.Reason != "" || b.Code != "misconfigured" {
		t.Fatalf("a=%p b=%p %+v", a, b, b)
	}
}
