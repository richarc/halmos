package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"

	"hermes/internal/fileio"
)

// PortalService is the frontend's way to the Halmos portal: connecting this
// Mac to the person's account, reading who it is connected as, and
// exporting to Word or LaTeX through the portal's Pandoc. Tokens and device
// codes never leave Go; the frontend sees only what it shows.
type PortalService struct {
	auth    *portalAuth
	emit    func(name string, data any)
	openURL func(url string) error
	// run runs a command and waits for it, so none is left behind as a
	// finished process. Replaced in tests.
	run func(name string, args ...string) error
	// today is {date} in exported Word and LaTeX: the Mac's long date, as
	// Export PDF writes it. Replaced in tests.
	today func() string
	// subscriptions is the build's switch (subscriptions_on.go). Without it
	// no seat or pricing data reaches the frontend. Replaced in tests.
	subscriptions bool
	// articles is what this Mac remembers of the articles it published
	// (articlestore.go). One store per file: two would race.
	articles *articleStore
	// access says which paths the author chose (fileaccess.go), shared with
	// DocumentService.
	access *fileAccess
	// exported is the set of paths Export wrote in this run, the only ones
	// RevealExport shows. A sync.Map: the two run on different goroutines.
	exported sync.Map

	// mu guards the pairing in progress. gen counts StartPairing and
	// CancelPairing calls, so a start that was cancelled or overtaken while
	// it waited for its code never begins polling.
	mu     sync.Mutex
	cancel context.CancelFunc
	gen    int
}

// NewPortalService talks to the production portal, or in a development
// build to HALMOS_PORTAL_URL. An override that is not a bare https origin
// leaves the service refusing every call rather than guessing. dataDir
// holds the record of published articles; access is DocumentService's.
func NewPortalService(dataDir string, access *fileAccess) *PortalService {
	origin, err := portalOrigin()
	var auth *portalAuth
	if err != nil {
		log.Printf("portal: %v", err)
	} else {
		auth = newPortalAuth(newPortalClient(origin, appVersion()), newKeychainStore(portalKeychainService))
	}
	return newPortalServiceWith(auth, newArticleStore(dataDir), access,
		func(name string, data any) { application.Get().Event.Emit(name, data) },
		func(u string) error { return application.Get().Browser.OpenURL(u) })
}

func newPortalServiceWith(auth *portalAuth, articles *articleStore, access *fileAccess, emit func(string, any), openURL func(string) error) *PortalService {
	return &PortalService{auth: auth, articles: articles, access: access, emit: emit, openURL: openURL, today: localLongDate, run: runCommand, subscriptions: subscriptions}
}

// errMisconfigured is a new value each time, so a caller that sets a field
// on the one it got changes no other.
func errMisconfigured() *PortalError { return &PortalError{Code: "misconfigured"} }

// AccountInfo is what Account… shows. Error is set when the account could
// not be read (offline, rate limited); SignedIn still says whether this Mac
// holds a credential.
type AccountInfo struct {
	SignedIn     bool   `json:"signedIn"`
	Email        string `json:"email"`
	Organisation string `json:"organisation"`
	SeatSource   string `json:"seatSource"`
	SeatStatus   string `json:"seatStatus"`
	DeviceName   string `json:"deviceName"`
	// PricingURL is the portal's pricing page, for "No subscription".
	PricingURL string       `json:"pricingURL"`
	Error      *PortalError `json:"error"`
	// Subscriptions says whether this build shows subscriptions. Without
	// them SeatSource, SeatStatus and PricingURL are always empty.
	Subscriptions bool `json:"subscriptions"`
}

type meResponse struct {
	User struct {
		Email string `json:"email"`
	} `json:"user"`
	Organisation *struct {
		Name string `json:"name"`
	} `json:"organisation"`
	Seat *struct {
		Source string `json:"source"`
		Status string `json:"status"`
	} `json:"seat"`
	Device struct {
		Name string `json:"name"`
	} `json:"device"`
}

// Account reads GET /me. Which seat pays can change between calls, so it is
// read each time rather than cached.
func (s *PortalService) Account() AccountInfo {
	return s.forBuild(s.account())
}

// forBuild stamps the build's switch on info and, without subscriptions,
// drops what only they show.
func (s *PortalService) forBuild(info AccountInfo) AccountInfo {
	info.Subscriptions = s.subscriptions
	if !s.subscriptions {
		info.SeatSource, info.SeatStatus, info.PricingURL = "", "", ""
	}
	return info
}

func (s *PortalService) account() AccountInfo {
	if s.auth == nil {
		return AccountInfo{Error: errMisconfigured()}
	}
	cred, ok, perr := s.auth.credential()
	if perr != nil {
		return AccountInfo{Error: perr}
	}
	if !ok {
		return AccountInfo{}
	}
	data, perr := s.auth.authedDo(context.Background(), "GET", "/me", nil, portalTimeout)
	if perr != nil {
		if perr.Code == "reauth" || perr.Code == "signed_out" {
			return AccountInfo{}
		}
		return AccountInfo{SignedIn: true, DeviceName: cred.DeviceName, Error: perr}
	}
	var me meResponse
	if err := json.Unmarshal(data, &me); err != nil {
		return AccountInfo{SignedIn: true, DeviceName: cred.DeviceName, Error: &PortalError{Status: 200, Code: "server_error"}}
	}
	info := AccountInfo{SignedIn: true, Email: me.User.Email, DeviceName: me.Device.Name,
		PricingURL: s.auth.client.origin + "/pricing"}
	if info.DeviceName == "" {
		info.DeviceName = cred.DeviceName
	}
	if me.Organisation != nil {
		info.Organisation = me.Organisation.Name
	}
	if me.Seat != nil {
		info.SeatSource, info.SeatStatus = me.Seat.Source, me.Seat.Status
	}
	return info
}

// PairingInfo is what the connect dialog shows while it waits. The device
// code stays in Go.
type PairingInfo struct {
	UserCode        string       `json:"userCode"`
	VerificationURL string       `json:"verificationURL"`
	ExpiresIn       int          `json:"expiresIn"`
	Error           *PortalError `json:"error"`
}

// PairingEvent is the payload of portal:pairing. State is approved, denied,
// expired or failed; Email is set on approval.
type PairingEvent struct {
	State string       `json:"state"`
	Email string       `json:"email,omitempty"`
	Error *PortalError `json:"error,omitempty"`
}

// StartPairing asks the portal for a code, opens its approval page in the
// browser and polls in the background, reporting the end with a
// portal:pairing event. A pairing already running is cancelled first.
func (s *PortalService) StartPairing() PairingInfo {
	if s.auth == nil {
		return PairingInfo{Error: errMisconfigured()}
	}
	gen := s.cancelPairing()
	p, perr := s.auth.startPairing(context.Background(), deviceName(computerName(), rand.Reader))
	if perr != nil {
		return PairingInfo{Error: perr}
	}
	if !sameOrigin(p.VerificationURIComplete, s.auth.client.origin) {
		return PairingInfo{Error: errMisconfigured()}
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.mu.Lock()
	if s.gen != gen {
		// Cancelled, or another Connect started, while the code was asked for.
		s.mu.Unlock()
		cancel()
		return PairingInfo{Error: &PortalError{Code: "cancelled"}}
	}
	s.cancel = cancel
	s.mu.Unlock()
	if err := s.openURL(p.VerificationURIComplete); err != nil {
		log.Printf("portal: opening the approval page: %v", err)
	}
	go func() {
		defer cancel()
		_, perr := s.auth.pollPairing(ctx, p)
		switch {
		case perr == nil:
			ev := PairingEvent{State: "approved"}
			if info := s.Account(); info.Error == nil {
				ev.Email = info.Email
			}
			s.emit("portal:pairing", ev)
		case perr.Code == "cancelled":
		case perr.Code == "access_denied":
			s.emit("portal:pairing", PairingEvent{State: "denied"})
		case perr.Code == "expired_token":
			s.emit("portal:pairing", PairingEvent{State: "expired"})
		default:
			s.emit("portal:pairing", PairingEvent{State: "failed", Error: perr})
		}
	}()
	return PairingInfo{UserCode: p.UserCode, VerificationURL: p.VerificationURIComplete, ExpiresIn: p.ExpiresIn}
}

// CancelPairing stops polling, and any start still waiting for its code.
// Nothing is emitted for a cancel.
func (s *PortalService) CancelPairing() { s.cancelPairing() }

// cancelPairing is CancelPairing, returning the new generation.
func (s *PortalService) cancelPairing() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.gen++
	if s.cancel != nil {
		s.cancel()
		s.cancel = nil
	}
	return s.gen
}

// SignOut forgets this Mac's credential. The device stays listed on the
// portal until the person removes it there.
func (s *PortalService) SignOut() error {
	if s.auth == nil {
		return errMisconfigured()
	}
	s.CancelPairing()
	return s.auth.signOut()
}

// OpenPortalURL opens a URL the portal sent (a pricing, billing or approval
// page) only if it is on the origin being talked to.
func (s *PortalService) OpenPortalURL(url string) *PortalError {
	if s.auth == nil || !sameOrigin(url, s.auth.client.origin) {
		return errMisconfigured()
	}
	if err := s.openURL(url); err != nil {
		return &PortalError{Code: "network"}
	}
	return nil
}

// pandocExportTarget is where the export panel opens and the name it
// offers: beside the document — a .tex names its images by their paths, so
// it belongs there — named after it.
func pandocExportTarget(format, docPath string) (dir, name string) {
	ext := ".docx"
	if format == "latex" {
		ext = ".tex"
	}
	if docPath == "" {
		return "", "Untitled" + ext
	}
	base := filepath.Base(docPath)
	return filepath.Dir(docPath), strings.TrimSuffix(base, filepath.Ext(base)) + ext
}

// ChooseExportPath asks where Export → Export Word… or Export LaTeX… should
// write, before anything is sent: a cancelled save sends nothing. "" means
// cancelled. The answer is a path the author chose (see fileaccess.go).
func (s *PortalService) ChooseExportPath(format, docPath string) (string, error) {
	dir, name := pandocExportTarget(format, docPath)
	title, filter, pattern := "Export Word", "Word documents", "*.docx"
	if format == "latex" {
		title, filter, pattern = "Export LaTeX", "LaTeX files", "*.tex"
	}
	dialog := application.Get().Dialog.SaveFile().
		SetMessage(title).
		SetFilename(name).
		AddFilter(filter, pattern)
	if dir != "" {
		dialog = dialog.SetDirectory(dir)
	}
	path, err := dialog.PromptForSingleSelection()
	if err == nil {
		s.access.grant(path)
	}
	return path, err
}

// maxExportImageBytes is the portal's per-image limit (decoded).
const maxExportImageBytes = 8 << 20

// ExportImage is one image beside the document, for a Word export. Mime is
// detected from the bytes, except SVG, which the frontend rasterises.
type ExportImage struct {
	Base64 string `json:"base64"`
	Mime   string `json:"mime"`
	Error  string `json:"error"`
}

// ReadExportImage reads an image the document references, resolved the way
// the preview resolves it. Error is not_found, too_large or unreadable.
// docPath must be the open document, or it is not_found: src resolves
// against it, so any other would let the caller pick the folder.
func (s *PortalService) ReadExportImage(docPath, src string) ExportImage {
	// isOpenDoc cleans, so with nothing open "." would pass for "", and then
	// resolve against the working directory.
	if (docPath != "" && filepath.Clean(docPath) == ".") || !s.access.isOpenDoc(docPath) {
		return ExportImage{Error: "not_found"}
	}
	path, _, ok := localImageFile(src, docPath)
	if !ok {
		return ExportImage{Error: "not_found"}
	}
	info, err := os.Stat(path)
	if err != nil {
		return ExportImage{Error: "not_found"}
	}
	if info.Size() > maxExportImageBytes {
		return ExportImage{Error: "too_large"}
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return ExportImage{Error: "unreadable"}
	}
	mime := http.DetectContentType(data)
	if strings.EqualFold(filepath.Ext(path), ".svg") {
		mime = "image/svg+xml"
	}
	return ExportImage{Base64: base64.StdEncoding.EncodeToString(data), Mime: mime}
}

// ConvertRequest is what the frontend asks to convert: POST
// /services/convert's body, less the page furniture, which arrives as Export
// PDF's PageFurniture and is sent in the contract's shape (convertBody).
// Optional fields are left out when empty.
type ConvertRequest struct {
	Format        string            `json:"format"`
	Markdown      string            `json:"markdown"`
	Bibliography  string            `json:"bibliography,omitempty"`
	CSL           string            `json:"csl,omitempty"`
	Images        map[string]string `json:"images,omitempty"`
	PageFurniture *PageFurniture    `json:"pageFurniture,omitempty"`
}

// convertBody is the request as the portal reads it.
type convertBody struct {
	Format        string            `json:"format"`
	Markdown      string            `json:"markdown"`
	Bibliography  string            `json:"bibliography,omitempty"`
	CSL           string            `json:"csl,omitempty"`
	Images        map[string]string `json:"images,omitempty"`
	PageFurniture *convertFurniture `json:"page_furniture,omitempty"`
}

// convertFurniture is the contract's page_furniture: Export PDF's header,
// footer, title and first-page rule, with {date}'s value already written.
type convertFurniture struct {
	Header              string `json:"header"`
	Footer              string `json:"footer"`
	Title               string `json:"title"`
	Date                string `json:"date"`
	SkipFirstPageHeader bool   `json:"skip_first_page_header"`
}

// Export converts the document and writes the result to path, atomically,
// like a save. path must be one the author chose, or nothing is sent. It
// returns nil on success.
func (s *PortalService) Export(path string, req ConvertRequest) *PortalError {
	perr := s.export(path, req)
	// Without subscriptions a 402 offers no plans: the frontend opens the
	// plans alert only with a pricing URL.
	if perr != nil && !s.subscriptions {
		perr.PricingURL = ""
	}
	return perr
}

func (s *PortalService) export(path string, req ConvertRequest) *PortalError {
	if s.auth == nil {
		return errMisconfigured()
	}
	if !s.access.chosen(path) {
		return errMisconfigured()
	}
	// Write the path that was checked: left uncleaned, a ".." after a
	// symlinked folder would lead somewhere else.
	path = filepath.Clean(path)
	if req.Format == "latex" {
		req.Images = nil // the portal refuses images with LaTeX
	}
	body := convertBody{Format: req.Format, Markdown: req.Markdown, Bibliography: req.Bibliography, CSL: req.CSL, Images: req.Images}
	// Nothing to draw is no furniture, as for Export PDF.
	if req.PageFurniture != nil {
		if f := req.PageFurniture.normalised(); !f.empty() {
			body.PageFurniture = &convertFurniture{
				Header: f.Header, Footer: f.Footer, Title: f.Title,
				Date: s.today(), SkipFirstPageHeader: f.SkipFirstPageHeader,
			}
		}
	}
	data, perr := s.auth.authedDo(context.Background(), "POST", "/services/convert", body, portalConvertTimeout)
	if perr != nil {
		return perr
	}
	var out struct {
		ContentBase64 string `json:"content_base64"`
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return &PortalError{Status: 200, Code: "server_error"}
	}
	content, err := base64.StdEncoding.DecodeString(out.ContentBase64)
	if err != nil || len(content) == 0 {
		return &PortalError{Status: 200, Code: "server_error"}
	}
	if err := fileio.WriteFileAtomic(path, content, 0o644); err != nil {
		return &PortalError{Code: "write_failed"}
	}
	s.exported.Store(path, true)
	return nil
}

// revealCommand selects a file in Finder.
func revealCommand(path string) []string { return []string{"open", "-R", path} }

// RevealExport shows an exported file in Finder (the toast's Show in
// Finder). Wails' Browser.OpenFile opens a file or folder, but cannot select
// one inside its folder. Only a file Export wrote in this run is shown;
// anything else is errNotChosen.
func (s *PortalService) RevealExport(path string) error {
	path = filepath.Clean(path)
	if _, ok := s.exported.Load(path); !ok {
		return errNotChosen
	}
	c := revealCommand(path)
	return s.run(c[0], c[1:]...)
}

func runCommand(name string, args ...string) error { return exec.Command(name, args...).Run() }
