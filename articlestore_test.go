package main

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func TestArticleStoreRoundTrip(t *testing.T) {
	s := newArticleStore(t.TempDir())
	if _, ok, err := s.get("art_a"); ok || err != nil {
		t.Fatalf("missing id: ok=%v err=%v", ok, err)
	}
	want := articleRecord{Path: "/d/a.md", Licence: "CC-BY-4.0", Version: 2, HTMLSHA256: "abc",
		URL: "https://x/a", VersionURL: "https://x/a/v2", PublishedAt: "t1", UpdatedAt: "t2", Status: "published"}
	if err := s.put("art_a", want); err != nil {
		t.Fatal(err)
	}
	got, ok, err := s.get("art_a")
	if err != nil || !ok || got != want {
		t.Fatalf("got %+v ok=%v err=%v", got, ok, err)
	}
}

func TestArticleStoreConcurrentPuts(t *testing.T) {
	s := newArticleStore(t.TempDir())
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			if err := s.put(fmt.Sprintf("art_%d", i), articleRecord{Version: i}); err != nil {
				t.Error(err)
			}
		}(i)
	}
	wg.Wait()
	for i := 0; i < 20; i++ {
		r, ok, err := s.get(fmt.Sprintf("art_%d", i))
		if err != nil || !ok || r.Version != i {
			t.Fatalf("art_%d: %+v ok=%v err=%v", i, r, ok, err)
		}
	}
}

func TestArticleStoreCorruptFile(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "articles.json"), []byte("garbage{"), 0o600); err != nil {
		t.Fatal(err)
	}
	s := newArticleStore(dir)
	if _, _, err := s.get("art_a"); err == nil {
		t.Fatal("get on a corrupt file should fail")
	}
	if err := s.put("art_a", articleRecord{Version: 1}); err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(filepath.Join(dir, "articles.json.corrupt")); err != nil || string(b) != "garbage{" {
		t.Fatalf("corrupt copy: %q %v", b, err)
	}
	if r, ok, err := s.get("art_a"); err != nil || !ok || r.Version != 1 {
		t.Fatalf("after put: %+v ok=%v err=%v", r, ok, err)
	}
}

func TestFrontmatterArticleID(t *testing.T) {
	cases := []struct{ name, doc, want string }{
		{"found", "---\ntitle: T\nhalmos-article: art_x\n---\nbody", "art_x"},
		{"double quoted", "---\nhalmos-article: \"art_x\"\n---\n", "art_x"},
		{"single quoted", "---\nhalmos-article: 'art_x'\n---\n", "art_x"},
		{"trailing spaces", "---  \nhalmos-article: art_x  \n---\n", "art_x"},
		{"crlf", "---\r\ntitle: T\r\nhalmos-article: art_x\r\n---\r\nbody", "art_x"},
		{"outside block", "---\ntitle: T\n---\nhalmos-article: art_x\n", ""},
		{"no block", "halmos-article: art_x\n", ""},
		{"unclosed", "---\nhalmos-article: art_x\n", ""},
		{"empty value", "---\nhalmos-article:\n---\n", ""},
		{"first wins", "---\nhalmos-article: art_a\nhalmos-article: art_b\n---\n", "art_a"},
		{"space before colon", "---\nhalmos-article : art_a\n---\n", "art_a"},
		{"tab before colon", "---\nhalmos-article\t: art_a\nhalmos-article: art_b\n---\n", "art_a"},
		{"first empty wins", "---\nhalmos-article:\nhalmos-article: art_b\n---\n", ""},
		{"indented", "---\n  halmos-article: art_a\n---\n", ""},
		{"longer key", "---\nhalmos-articles: art_a\n---\n", ""},
	}
	for _, c := range cases {
		if got := frontmatterArticleID([]byte(c.doc)); got != c.want {
			t.Errorf("%s: got %q want %q", c.name, got, c.want)
		}
	}
}

func TestArticleStoreUnreadableFileIsNotOverwritten(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "articles.json"), 0o700); err != nil {
		t.Fatal(err)
	}
	s := newArticleStore(dir)
	if err := s.put("art_a", articleRecord{Version: 1}); err == nil {
		t.Fatal("put should fail when the file cannot be read")
	}
	if fi, err := os.Stat(filepath.Join(dir, "articles.json")); err != nil || !fi.IsDir() {
		t.Fatalf("path was overwritten: %v", err)
	}
}
