package main

import (
	"bytes"
	"encoding/base64"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"syscall"
	"time"
)

// File → Publish… downloads the images a document links to on the web, so
// they are sent with the article: halmos.pub serves images only from itself.
// A document can come from anyone and the bytes end up on a public page, so
// only public addresses are fetched, checked on the address each connection
// actually dials (which covers redirects and DNS rebinding).

const (
	remoteImageTimeout   = 20 * time.Second
	remoteImageRedirects = 5
)

var errRemoteRefused = errors.New("remote image: refused")

// remoteDialAllowed decides whether an address may be dialled. Tests replace
// it, because httptest listens on 127.0.0.1.
var remoteDialAllowed = publicAddress

// sharedAddressSpace is carrier-grade NAT (RFC 6598), private in practice.
var sharedAddressSpace = netip.MustParsePrefix("100.64.0.0/10")

// publicAddress is false for loopback, private, link-local, unspecified,
// multicast and broadcast addresses, IPv4-mapped IPv6 included.
func publicAddress(ip net.IP) bool {
	a, ok := netip.AddrFromSlice(ip)
	if !ok {
		return false
	}
	a = a.Unmap()
	switch {
	case !a.IsValid(), a.IsLoopback(), a.IsPrivate(), a.IsUnspecified(),
		a.IsLinkLocalUnicast(), a.IsLinkLocalMulticast(), a.IsInterfaceLocalMulticast(), a.IsMulticast():
		return false
	case a.Is4() && (sharedAddressSpace.Contains(a) || a.As4()[0] == 0 || a == netip.AddrFrom4([4]byte{255, 255, 255, 255})):
		return false
	}
	return true
}

var remoteImageClient = newRemoteImageClient()

func newRemoteImageClient() *http.Client {
	dialer := &net.Dialer{
		Timeout: 10 * time.Second,
		Control: func(_, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil || !remoteDialAllowed(net.ParseIP(host)) {
				return errRemoteRefused
			}
			return nil
		},
	}
	return &http.Client{
		Transport: &http.Transport{
			Proxy:                 nil, // dial the image's host itself, so the guard sees it
			DialContext:           dialer.DialContext,
			ForceAttemptHTTP2:     true,
			TLSHandshakeTimeout:   10 * time.Second,
			ResponseHeaderTimeout: remoteImageTimeout,
			MaxIdleConns:          4,
			IdleConnTimeout:       30 * time.Second,
		},
		Timeout: remoteImageTimeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= remoteImageRedirects || remoteImageURL(req.URL) != nil {
				return errRemoteRefused
			}
			return nil
		},
		// No Jar: no cookies are kept or sent.
	}
}

// remoteImageURL is nil for an http or https URL with a host and no
// user name or password.
func remoteImageURL(u *url.URL) error {
	if (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return errRemoteRefused
	}
	return nil
}

// ReadRemoteImage downloads an image the document links to, for File →
// Publish…. Error is not_found (404 or 410), too_large, unsupported (not an
// image) or unreadable (anything else, a refused address included). Mime is
// detected from the bytes, except SVG, which the frontend rasterises.
func (s *PortalService) ReadRemoteImage(rawURL string) ExportImage {
	u, err := url.Parse(rawURL)
	if err != nil || remoteImageURL(u) != nil {
		return ExportImage{Error: "unreadable"}
	}
	req, err := http.NewRequest(http.MethodGet, u.String(), nil)
	if err != nil {
		return ExportImage{Error: "unreadable"}
	}
	req.Header.Set("User-Agent", "Halmos Editor")
	req.Header.Set("Accept", "image/*")
	resp, err := remoteImageClient.Do(req)
	if err != nil {
		return ExportImage{Error: "unreadable"}
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone:
		return ExportImage{Error: "not_found"}
	case resp.StatusCode < 200 || resp.StatusCode > 299:
		return ExportImage{Error: "unreadable"}
	case resp.ContentLength > maxExportImageBytes:
		return ExportImage{Error: "too_large"}
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxExportImageBytes+1))
	if err != nil {
		return ExportImage{Error: "unreadable"}
	}
	if len(data) > maxExportImageBytes {
		return ExportImage{Error: "too_large"}
	}
	kind := http.DetectContentType(data)
	if !strings.HasPrefix(kind, "image/") {
		mediaType, _, _ := mime.ParseMediaType(resp.Header.Get("Content-Type"))
		if mediaType != "image/svg+xml" || !bytes.Contains(data, []byte("<svg")) {
			return ExportImage{Error: "unsupported"}
		}
		kind = "image/svg+xml"
	}
	return ExportImage{Base64: base64.StdEncoding.EncodeToString(data), Mime: kind}
}
