package main

import (
	"encoding/base64"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

var testPNG = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")

// allowLoopback lets the tests reach httptest's 127.0.0.1 server.
func allowLoopback(t *testing.T) {
	t.Helper()
	old := remoteDialAllowed
	remoteDialAllowed = func(net.IP) bool { return true }
	t.Cleanup(func() { remoteDialAllowed = old })
}

func remoteImageServer(t *testing.T) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/a.png", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.Header.Get("User-Agent") != "Halmos Editor" || r.Header.Get("Cookie") != "" {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		http.SetCookie(w, &http.Cookie{Name: "c", Value: "1"})
		w.Write(testPNG)
	})
	mux.HandleFunc("/d.svg", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/svg+xml")
		w.Write([]byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`))
	})
	mux.HandleFunc("/page.html", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("<!doctype html><p>hi</p>"))
	})
	mux.HandleFunc("/fake.svg", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/svg+xml")
		w.Write([]byte("<!doctype html><p>not an svg</p>"))
	})
	mux.HandleFunc("/big.png", func(w http.ResponseWriter, r *http.Request) {
		w.Write(append(append([]byte{}, testPNG...), make([]byte, maxExportImageBytes)...))
	})
	mux.HandleFunc("/big-chunked.png", func(w http.ResponseWriter, r *http.Request) {
		w.Write(testPNG)
		w.(http.Flusher).Flush() // no Content-Length
		w.Write(make([]byte, maxExportImageBytes))
	})
	mux.HandleFunc("/gone.png", func(w http.ResponseWriter, r *http.Request) { http.Error(w, "gone", http.StatusGone) })
	mux.HandleFunc("/broken.png", func(w http.ResponseWriter, r *http.Request) { http.Error(w, "x", http.StatusInternalServerError) })
	mux.HandleFunc("/moved.png", func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/a.png", http.StatusFound) })
	mux.HandleFunc("/loop", func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/loop", http.StatusFound) })
	mux.HandleFunc("/to-file", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "file:///etc/passwd", http.StatusFound)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

func TestReadRemoteImage(t *testing.T) {
	allowLoopback(t)
	srv := remoteImageServer(t)
	s := newPortalServiceWith(nil, newArticleStore(t.TempDir()), nil, nil, nil)

	got := s.ReadRemoteImage(srv.URL + "/a.png")
	if got.Error != "" || got.Mime != "image/png" || got.Base64 != base64.StdEncoding.EncodeToString(testPNG) {
		t.Errorf("png: %+v", got)
	}
	if got := s.ReadRemoteImage(srv.URL + "/moved.png"); got.Error != "" || got.Mime != "image/png" {
		t.Errorf("redirect: %+v", got)
	}
	if got := s.ReadRemoteImage(srv.URL + "/d.svg"); got.Error != "" || got.Mime != "image/svg+xml" {
		t.Errorf("svg: %+v", got)
	}

	cases := map[string]string{
		"/page.html":        "unsupported",
		"/fake.svg":         "unsupported",
		"/big.png":          "too_large",
		"/big-chunked.png":  "too_large",
		"/gone.png":         "not_found",
		"/nothing-here.png": "not_found",
		"/broken.png":       "unreadable",
		"/loop":             "unreadable",
		"/to-file":          "unreadable",
	}
	for path, want := range cases {
		if got := s.ReadRemoteImage(srv.URL + path); got.Error != want || got.Base64 != "" {
			t.Errorf("%s: Error %q, %d bytes; want %q", path, got.Error, len(got.Base64), want)
		}
	}
}

func TestReadRemoteImageRefusesOtherURLs(t *testing.T) {
	allowLoopback(t)
	srv := remoteImageServer(t)
	s := newPortalServiceWith(nil, newArticleStore(t.TempDir()), nil, nil, nil)
	withUser := strings.Replace(srv.URL, "http://", "http://me:pw@", 1) + "/a.png"
	for _, u := range []string{"file:///etc/hosts", "ftp://example.com/a.png", "data:image/png;base64,AA", withUser, "http:///a.png", "::"} {
		if got := s.ReadRemoteImage(u); got.Error == "" || got.Base64 != "" {
			t.Errorf("%q: %+v", u, got)
		}
	}
}

// The guard is applied at dial time, to the address actually dialled.
func TestReadRemoteImageRefusesLoopbackWhenGuarded(t *testing.T) {
	srv := remoteImageServer(t)
	s := newPortalServiceWith(nil, newArticleStore(t.TempDir()), nil, nil, nil)
	if got := s.ReadRemoteImage(srv.URL + "/a.png"); got.Error != "unreadable" || got.Base64 != "" {
		t.Errorf("loopback: %+v", got)
	}
}

func TestPublicAddress(t *testing.T) {
	refused := []string{
		"127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0",
		"100.64.0.1", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fc00::1", "ff02::1",
		"::ffff:127.0.0.1", "::ffff:10.0.0.1",
	}
	for _, a := range refused {
		if publicAddress(net.ParseIP(a)) {
			t.Errorf("%s allowed", a)
		}
	}
	for _, a := range []string{"93.184.215.14", "8.8.8.8", "2606:4700:4700::1111"} {
		if !publicAddress(net.ParseIP(a)) {
			t.Errorf("%s refused", a)
		}
	}
	if publicAddress(nil) {
		t.Error("nil allowed")
	}
}
