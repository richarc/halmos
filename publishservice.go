package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/url"
	"os"
	"regexp"
	"strings"
)

// File → Publish…: publishing a document to Halmos Pub through the portal
// (hermesportal docs/api/publish.md). The frontend renders and gathers the
// article; Go sends it, remembers what was published (articlestore.go) and
// answers what a document's halmos-article id refers to. An action_url or
// notice_url is never opened here: the frontend opens it through
// OpenPortalURL, which keeps to the portal's origin.

// PublishAuthor is one name in the byline.
type PublishAuthor struct {
	Name  string `json:"name"`
	ORCID string `json:"orcid,omitempty"`
}

// PublishMetadata is Article details as the frontend checked it. Its JSON
// names are the contract's metadata fields, so it is sent as it is.
type PublishMetadata struct {
	Title      string           `json:"title"`
	Authors    []PublishAuthor  `json:"authors"`
	Abstract   string           `json:"abstract,omitempty"`
	Licence    string           `json:"licence"`
	Lang       string           `json:"lang,omitempty"`
	Topics     []string         `json:"topics,omitempty"`
	Keywords   []string         `json:"keywords,omitempty"`
	References []map[string]any `json:"references,omitempty"`
}

// PublishRequest is what the frontend asks to publish. ArticleID empty is a
// new article; otherwise a new version of it, on top of Version, with
// ChangeNote for the list of versions. Fingerprint stays in the record.
type PublishRequest struct {
	DocPath   string            `json:"docPath"`
	ArticleID string            `json:"articleID"`
	Version   int               `json:"version"`
	HTML      string            `json:"html"`
	Images    map[string]string `json:"images"`
	Metadata  PublishMetadata   `json:"metadata"`
	// ChangeNote is sent only with a new version.
	ChangeNote  string `json:"changeNote"`
	Fingerprint string `json:"fingerprint"`
}

// PublishedRecord is what this Mac remembers of the article a document
// carries the id of. OriginalPath is set when the document is a copy.
type PublishedRecord struct {
	Known        bool   `json:"known"`
	Version      int    `json:"version"`
	URL          string `json:"url"`
	Status       string `json:"status"`
	UpdatedAt    string `json:"updatedAt"`
	Fingerprint  string `json:"fingerprint"`
	OriginalPath string `json:"originalPath"`
}

// PublishResult is a publish's answer. Removed counts the elements and
// attributes the portal's cleaning took out.
type PublishResult struct {
	ID          string       `json:"id"`
	URL         string       `json:"url"`
	VersionURL  string       `json:"versionURL"`
	Status      string       `json:"status"`
	PublishedAt string       `json:"publishedAt"`
	UpdatedAt   string       `json:"updatedAt"`
	Version     int          `json:"version"`
	Removed     int          `json:"removed"`
	Error       *PortalError `json:"error,omitempty"`
}

// PublishTarget says what publishing this document would do. Kind is new (no
// id), version (a new version of ArticleID), copy (the id belongs to the
// document at OriginalPath, which still carries it) or unknown (the portal
// knows no such article of this account's). Licence is the one last
// published from this Mac, or empty.
type PublishTarget struct {
	Kind         string       `json:"kind"`
	ArticleID    string       `json:"articleID"`
	Version      int          `json:"version"`
	Licence      string       `json:"licence"`
	URL          string       `json:"url"`
	OriginalPath string       `json:"originalPath"`
	Error        *PortalError `json:"error,omitempty"`
}

// ArticleVersion is one entry in an article's list of versions.
type ArticleVersion struct {
	Version     int    `json:"version"`
	PublishedAt string `json:"publishedAt"`
	Status      string `json:"status"`
	ChangeNote  string `json:"changeNote"`
}

// ArticleTakedown is what the author is told of a takedown by Halmos.
type ArticleTakedown struct {
	Scope     string `json:"scope"`
	Versions  []int  `json:"versions"`
	Grounds   string `json:"grounds"`
	At        string `json:"at"`
	NoticeURL string `json:"noticeURL"`
}

// ArticleState is an article as the portal holds it (§4).
type ArticleState struct {
	ID       string           `json:"id"`
	URL      string           `json:"url"`
	Status   string           `json:"status"`
	Version  int              `json:"version"`
	Versions []ArticleVersion `json:"versions"`
	Takedown *ArticleTakedown `json:"takedown"`
	// Topics is nil when the answer did not say.
	Topics []string     `json:"-"`
	Error  *PortalError `json:"error,omitempty"`
}

// ArticleSummary is one entry of the account's list of articles (§5). Title
// is empty once Halmos has deleted the text of every version.
type ArticleSummary struct {
	ID        string           `json:"id"`
	Title     string           `json:"title"`
	URL       string           `json:"url"`
	Status    string           `json:"status"`
	Version   int              `json:"version"`
	UpdatedAt string           `json:"updatedAt"`
	Takedown  *ArticleTakedown `json:"takedown"`
}

// ArticleList is the account's articles, the latest update first. Available
// is false for a portal without the list.
type ArticleList struct {
	Available  bool             `json:"available"`
	ProfileURL string           `json:"profileURL"`
	Articles   []ArticleSummary `json:"articles"`
	Error      *PortalError     `json:"error,omitempty"`
}

// LocalArticle is what this Mac has of an article: its record, the path it
// was published from and, when Found, the document's text.
type LocalArticle struct {
	Record  PublishedRecord `json:"record"`
	Path    string          `json:"path"`
	Found   bool            `json:"found"`
	Content string          `json:"content"`
}

// Topic is one entry of the site's list of topics (§6).
type Topic struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
}

// TopicGroup is a heading in that list, with its topics in the order to show.
type TopicGroup struct {
	Name   string  `json:"name"`
	Topics []Topic `json:"topics"`
}

// TopicChoices is what the Publish dialog offers: the list, and in Current
// the topics the article has now. No groups and no error is a portal without
// topics.
type TopicChoices struct {
	Groups     []TopicGroup `json:"groups"`
	SuggestURL string       `json:"suggestURL"`
	Current    []string     `json:"current"`
	Error      *PortalError `json:"error,omitempty"`
}

// publishBody is §1's and §2's body. Version is set only for §2. No slug is
// ever sent: the portal makes one from the title.
type publishBody struct {
	HTML     string            `json:"html"`
	Images   map[string]string `json:"images,omitempty"`
	Metadata PublishMetadata   `json:"metadata"`
	Version  *int              `json:"version,omitempty"`
	// ChangeNote, like Version, is §2's only.
	ChangeNote string `json:"change_note,omitempty"`
}

// publishResponse is §1's and §2's answer.
type publishResponse struct {
	ID          string `json:"id"`
	URL         string `json:"url"`
	Status      string `json:"status"`
	Version     int    `json:"version"`
	VersionURL  string `json:"version_url"`
	PublishedAt string `json:"published_at"`
	UpdatedAt   string `json:"updated_at"`
	Removed     struct {
		Elements   int `json:"elements"`
		Attributes int `json:"attributes"`
	} `json:"removed"`
}

// articleResponse is §4's answer, which §3 also gives.
type articleResponse struct {
	ID       string `json:"id"`
	URL      string `json:"url"`
	Status   string `json:"status"`
	Version  int    `json:"version"`
	Versions []struct {
		Version     int    `json:"version"`
		PublishedAt string `json:"published_at"`
		Status      string `json:"status"`
		ChangeNote  string `json:"change_note"`
	} `json:"versions"`
	Topics   []string          `json:"topics"`
	Takedown *takedownResponse `json:"takedown"`
}

type takedownResponse struct {
	Scope     string `json:"scope"`
	Versions  []int  `json:"versions"`
	Grounds   string `json:"grounds"`
	At        string `json:"at"`
	NoticeURL string `json:"notice_url"`
}

func (t *takedownResponse) takedown() *ArticleTakedown {
	if t == nil {
		return nil
	}
	return &ArticleTakedown{Scope: t.Scope, Versions: t.Versions, Grounds: t.Grounds, At: t.At, NoticeURL: t.NoticeURL}
}

func (r articleResponse) state() ArticleState {
	st := ArticleState{ID: r.ID, URL: r.URL, Status: r.Status, Version: r.Version, Versions: []ArticleVersion{}, Topics: r.Topics}
	for _, v := range r.Versions {
		st.Versions = append(st.Versions, ArticleVersion{Version: v.Version, PublishedAt: v.PublishedAt, Status: v.Status, ChangeNote: v.ChangeNote})
	}
	st.Takedown = r.Takedown.takedown()
	return st
}

func articlePath(id string) string { return "/articles/" + url.PathEscape(id) }

// articleIDPattern is what an answer's id must look like before it is used:
// it is written into the document's frontmatter, so nothing that could
// break the YAML line (spaces, colons, newlines) gets through.
var articleIDPattern = regexp.MustCompile(`^[a-z]+_[A-Za-z0-9]{1,64}$`)

// articlePagesHost is where the contract puts every article's url and
// version_url.
const articlePagesHost = "halmos.pub"

// articleURLAllowed reports whether an answer's url or version_url may be
// shown and opened: https on halmos.pub, with no port or user info. A
// development build pointed at another portal (HALMOS_PORTAL_URL) also
// accepts that portal's host, and pub.<host>, where a portal that splits its
// hosts serves its articles.
func articleURLAllowed(raw, origin string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Opaque != "" || u.Port() != "" {
		return false
	}
	if u.Host == articlePagesHost {
		return true
	}
	if origin == productionPortalOrigin {
		return false
	}
	o, err := url.Parse(origin)
	return err == nil && o.Host != "" && (u.Host == o.Host || u.Host == "pub."+o.Host)
}

func (s *PortalService) origin() string {
	if s.auth == nil {
		return productionPortalOrigin
	}
	return s.auth.client.origin
}

// validPublish reports whether a §1 or §2 answer can be used. want is the
// article's id for §2, empty for §1.
func (s *PortalService) validPublish(out publishResponse, want string) bool {
	return articleIDPattern.MatchString(out.ID) && (want == "" || out.ID == want) && out.Version > 0 &&
		articleURLAllowed(out.URL, s.origin()) && articleURLAllowed(out.VersionURL, s.origin())
}

// copiedFrom is the path of the document the one at docPath is a copy of,
// or "". Another file published under this id: if it still carries the id,
// this document is a copy of it; if not, it was renamed or moved.
func copiedFrom(r articleRecord, docPath, articleID string) string {
	if r.Path == "" || r.Path == docPath {
		return ""
	}
	if doc, err := os.ReadFile(r.Path); err == nil && frontmatterArticleID(doc) == articleID {
		return r.Path
	}
	return ""
}

// PublishedRecord answers from this Mac's record alone, with no call, so a
// document's status shows as it opens, offline too.
func (s *PortalService) PublishedRecord(docPath, articleID string) PublishedRecord {
	r, ok, err := s.articles.get(articleID)
	if err != nil {
		log.Printf("publish: reading the article record: %v", err)
	}
	if !ok {
		return PublishedRecord{}
	}
	out := r.published()
	out.OriginalPath = copiedFrom(r, docPath, articleID)
	return out
}

// published is the record as the frontend sees it, for the document it names.
func (r articleRecord) published() PublishedRecord {
	return PublishedRecord{
		Known: true, Version: r.Version, URL: r.URL, Status: r.Status, UpdatedAt: r.UpdatedAt, Fingerprint: r.Fingerprint,
	}
}

// LocalArticle finds the document an article was published from: the file
// this Mac's record names, if it still carries the article's id. The path
// comes from the record, never from the page, and is granted so that the
// document can be opened.
func (s *PortalService) LocalArticle(articleID string) LocalArticle {
	r, ok, err := s.articles.get(articleID)
	if err != nil {
		log.Printf("publish: reading the article record: %v", err)
	}
	if !ok {
		return LocalArticle{}
	}
	out := LocalArticle{Record: r.published(), Path: r.Path}
	if r.Path == "" {
		return out
	}
	doc, err := os.ReadFile(r.Path)
	if err != nil || frontmatterArticleID(doc) != articleID {
		return out
	}
	s.access.grant(r.Path)
	out.Found, out.Content = true, string(doc)
	return out
}

// PublishTarget answers what publishing the document at docPath, whose
// frontmatter carries articleID, would do. A record of this Mac's answers
// without a call; otherwise the portal is asked.
func (s *PortalService) PublishTarget(docPath, articleID string) PublishTarget {
	if articleID == "" {
		return PublishTarget{Kind: "new"}
	}
	r, ok, err := s.articles.get(articleID)
	if err != nil {
		log.Printf("publish: reading the article record: %v", err)
	}
	if ok {
		t := PublishTarget{Kind: "version", ArticleID: articleID, Version: r.Version, Licence: r.Licence, URL: r.URL}
		if orig := copiedFrom(r, docPath, articleID); orig != "" {
			t.Kind, t.OriginalPath = "copy", orig
		}
		return t
	}
	// Published from another Mac, or this one's record was lost.
	st, perr := s.readArticle("GET", articleID)
	if perr != nil {
		if perr.Status == 404 && perr.Code == "not_found" {
			return PublishTarget{Kind: "unknown", ArticleID: articleID}
		}
		return PublishTarget{ArticleID: articleID, Error: perr}
	}
	return PublishTarget{Kind: "version", ArticleID: articleID, Version: st.Version, URL: st.URL}
}

// Publish sends a new article (§1) or a new version of one (§2) and, on
// success, records what was published. On any error the record is left as
// it was.
func (s *PortalService) Publish(req PublishRequest) PublishResult {
	if s.auth == nil {
		return PublishResult{Error: errMisconfigured()}
	}
	// The path goes into the record, and copiedFrom reads it later. The open
	// document counts too: Clear empties the recent files it may rest on.
	if req.DocPath != "" && !s.access.chosen(req.DocPath) && !s.access.readsBeside(req.DocPath) {
		return PublishResult{Error: errMisconfigured()}
	}
	body := publishBody{HTML: req.HTML, Images: req.Images, Metadata: req.Metadata}
	method, path := "POST", "/articles"
	if req.ArticleID != "" {
		method, path = "PUT", articlePath(req.ArticleID)
		v := req.Version
		body.Version = &v
		body.ChangeNote = strings.TrimSpace(req.ChangeNote)
	}
	data, perr := s.auth.authedDo(context.Background(), method, path, body, portalConvertTimeout)
	if perr != nil {
		return PublishResult{Error: perr}
	}
	var out publishResponse
	if err := json.Unmarshal(data, &out); err != nil || !s.validPublish(out, req.ArticleID) {
		return PublishResult{Error: &PortalError{Status: 200, Code: "server_error"}}
	}
	sum := sha256.Sum256([]byte(req.HTML))
	rec := articleRecord{
		Path: req.DocPath, Licence: req.Metadata.Licence, Version: out.Version,
		HTMLSHA256: hex.EncodeToString(sum[:]), URL: out.URL, VersionURL: out.VersionURL,
		PublishedAt: out.PublishedAt, UpdatedAt: out.UpdatedAt, Status: out.Status,
		Fingerprint: req.Fingerprint,
	}
	// The article is published whatever happens to the record: without it,
	// PublishTarget asks the portal next time.
	if err := s.articles.put(out.ID, rec); err != nil {
		log.Printf("publish: writing the article record: %v", err)
	}
	return PublishResult{
		ID: out.ID, URL: out.URL, VersionURL: out.VersionURL, Status: out.Status,
		PublishedAt: out.PublishedAt, UpdatedAt: out.UpdatedAt, Version: out.Version,
		Removed: out.Removed.Elements + out.Removed.Attributes,
	}
}

// Unpublish withdraws the whole article (§3) and marks this Mac's record of
// it, if there is one, with the status the portal answers.
func (s *PortalService) Unpublish(articleID string) ArticleState {
	st, perr := s.readArticle("DELETE", articleID)
	if perr != nil {
		return ArticleState{Error: perr}
	}
	s.recordStatus(st)
	return st
}

// recordStatus keeps the status the portal gave in this Mac's record. The
// record's version stays: it is the one last published from here, and a
// newer one must still meet version_conflict when this document publishes.
func (s *PortalService) recordStatus(st ArticleState) {
	if err := s.articles.setStatus(st.ID, st.Status, st.Version); err != nil {
		log.Printf("publish: writing the article record: %v", err)
	}
}

// Article reads the article's state (§4) and records its status.
func (s *PortalService) Article(articleID string) ArticleState {
	st, perr := s.readArticle("GET", articleID)
	if perr != nil {
		return ArticleState{Error: perr}
	}
	s.recordStatus(st)
	return st
}

// Articles reads every article of the account's (§5) and records the status
// of those this Mac has a record of.
func (s *PortalService) Articles() ArticleList {
	fail := func(perr *PortalError) ArticleList { return ArticleList{Articles: []ArticleSummary{}, Error: perr} }
	if s.auth == nil {
		return fail(errMisconfigured())
	}
	data, perr := s.auth.authedDo(context.Background(), "GET", "/articles", nil, portalConvertTimeout)
	if perr != nil {
		if perr.Status == 404 {
			return fail(nil)
		}
		return fail(perr)
	}
	var list struct {
		ProfileURL string `json:"profile_url"`
		Articles   []struct {
			ID        string            `json:"id"`
			Title     string            `json:"title"`
			URL       string            `json:"url"`
			Status    string            `json:"status"`
			Version   int               `json:"version"`
			UpdatedAt string            `json:"updated_at"`
			Takedown  *takedownResponse `json:"takedown"`
		} `json:"articles"`
	}
	if err := json.Unmarshal(data, &list); err != nil || list.Articles == nil {
		return fail(&PortalError{Status: 200, Code: "server_error"})
	}
	out := ArticleList{Available: true, Articles: []ArticleSummary{}}
	if articleURLAllowed(list.ProfileURL, s.origin()) {
		out.ProfileURL = list.ProfileURL
	}
	for _, a := range list.Articles {
		if !articleIDPattern.MatchString(a.ID) || a.Version <= 0 || !articleURLAllowed(a.URL, s.origin()) {
			return fail(&PortalError{Status: 200, Code: "server_error"})
		}
		out.Articles = append(out.Articles, ArticleSummary{
			ID: a.ID, Title: a.Title, URL: a.URL, Status: a.Status, Version: a.Version, UpdatedAt: a.UpdatedAt, Takedown: a.Takedown.takedown(),
		})
	}
	for _, a := range out.Articles {
		s.recordStatus(ArticleState{ID: a.ID, Status: a.Status, Version: a.Version})
	}
	return out
}

// PublishTopics reads the list of topics and, for an article already
// published, the topics it has. A version sent without topics has none, so
// if either read fails the answer is the error, never an empty Current.
func (s *PortalService) PublishTopics(articleID string) TopicChoices {
	none := TopicChoices{Groups: []TopicGroup{}, Current: []string{}}
	fail := func(perr *PortalError) TopicChoices {
		c := none
		c.Error = perr
		return c
	}
	if s.auth == nil {
		return fail(errMisconfigured())
	}
	data, perr := s.auth.authedDo(context.Background(), "GET", "/topics", nil, portalConvertTimeout)
	if perr != nil {
		if perr.Status == 404 {
			return none
		}
		return fail(perr)
	}
	var list struct {
		Groups     []TopicGroup `json:"groups"`
		SuggestURL string       `json:"suggest_url"`
	}
	if err := json.Unmarshal(data, &list); err != nil || len(list.Groups) == 0 {
		return fail(&PortalError{Status: 200, Code: "server_error"})
	}
	for i := range list.Groups {
		if list.Groups[i].Topics == nil {
			list.Groups[i].Topics = []Topic{}
		}
	}
	out := TopicChoices{Groups: list.Groups, SuggestURL: list.SuggestURL, Current: []string{}}
	if articleID == "" {
		return out
	}
	st, perr := s.readArticle("GET", articleID)
	switch {
	case perr == nil:
		// A portal that serves the list always answers topics here.
		if st.Topics == nil {
			return fail(&PortalError{Status: 200, Code: "server_error"})
		}
		out.Current = st.Topics
	case perr.Status == 404 && perr.Code == "not_found":
		// Not this account's article: publishing says so and offers a new one.
	default:
		return fail(perr)
	}
	return out
}

// readArticle sends a GET or DELETE on the article and reads §4's answer.
func (s *PortalService) readArticle(method, articleID string) (ArticleState, *PortalError) {
	if s.auth == nil {
		return ArticleState{}, errMisconfigured()
	}
	if articleID == "" {
		return ArticleState{}, &PortalError{Code: "invalid_request"}
	}
	data, perr := s.auth.authedDo(context.Background(), method, articlePath(articleID), nil, portalConvertTimeout)
	if perr != nil {
		return ArticleState{}, perr
	}
	// An answer about another article, or with a url off the article
	// pages' host, is not used.
	var out articleResponse
	if err := json.Unmarshal(data, &out); err != nil || out.ID != articleID || !articleIDPattern.MatchString(out.ID) ||
		out.Version <= 0 || !articleURLAllowed(out.URL, s.origin()) {
		return ArticleState{}, &PortalError{Status: 200, Code: "server_error"}
	}
	return out.state(), nil
}
