# File and Link Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** If a script ever ran in the app's page, it could not write or open a file the author did not choose, could not read anything beyond the image, `.bib` and `.csl` files a document can name, and could not open any address but `http(s)`.

**Architecture:** One in-memory record in Go, `fileAccess`, holds the paths Go itself handed out (panels, recents, Finder, the tutorial) and reads the open document's path. Every Go method that takes a path from the frontend checks it there. A request filter in front of Wails' runtime refuses the page's `Browser.OpenURL` for anything but `http(s)`.

**Tech Stack:** Go 1.26, Wails `3.0.0` (pinned, not patched), Svelte 5 + TypeScript, vitest.

**Spec:** `docs/superpowers/specs/2026-12-24-prompt-injection-safety-design.md`, sections "Writing", "Opening a document, and reading", "Opening addresses", "Show in Finder", "The backlog's Content-Security-Policy item". The AI rules in the same spec are not in this plan.

## Global Constraints

- Wails stays at `3.0.0`; nothing under the Go module cache is edited.
- This repository is public: no prices, plans or launch details in code, comments, docs or commit messages.
- Go tests: `go test ./. ./internal/...` and `go test -tags nopaid ./. ./internal/...`, both before each commit that touches Go. Frontend: `npm --prefix frontend test` and `npm --prefix frontend run check`.
- A refused path returns `errNotChosen` (`errors.New("Halmos did not choose that file")`), wrapped with `fileError` where the method already uses it, so the frontend's existing error toasts show it. No new frontend dialog.
- Paths are compared after `filepath.Clean`. Nothing is granted for longer than the app runs, except the recents list, which already persists.
- The author's own flows do not change: Open, Open Recent, Finder's Open With, New…, Save, Save As, Export PDF/HTML/Word/LaTeX, Show in Finder, paste an image, Getting Started, bibliographies and styles named in the frontmatter, demo mode.

## Plan calls (not in the spec, made here)

- **No Go method for opening links.** The spec asked for one, with narrowing Wails' own `OpenURL` as the second step. The filter in Task 5 narrows Wails' `OpenURL` itself, which covers every caller, so the frontend keeps calling `Browser.OpenURL` and gains nothing from a second path. `mailto:` is not allowed: nothing in the app opens one.
- **Bibliographies keep any folder.** The spec said "relative to the open document or chosen in a panel". Frontmatter often names a shared `.bib` by absolute path (a Zotero export), so the folder stays free; what changes is that `docPath` must be the open document. The existing `.bib` extension rule, on the name and the symlink target, stays.
- **Style files** (`ResolveStyle`, a `csl:` ending `.csl`) get the same treatment as bibliographies: `docPath` must be the open document, and the symlink target must end `.csl` too. The spec did not name them; they read files the same way.
- **`TutorialService.Create`** writes only into a folder Go handed out (`ChooseLocation`'s answer or `State`'s suggestion).

## Review Focus

1. **A document moved or renamed in Finder while open.** Save, images, the bibliography and paste keep working at the new path, because the watcher updates the tracked path before the frontend hears `document:moved`. Pinned in Task 2 and Task 4.
2. **A recent document opened after a restart.** Grants are gone, but the recents file is Go's own and still opens it. Pinned in Task 4.
3. **A cold launch from Finder.** `file:open` and `TakeLaunchFile` deliver a path the frontend then opens with `OpenPath`; it is granted when it arrives. Pinned in Task 4.
4. **A save over 512 KB.** Wails sends it in chunks; the filter must pass it through intact. Pinned in Task 5.
5. **An untitled document.** The open document's path is `""`; reading an absolute image or `.bib` path from an untitled document still works, and Save goes through Save As. Pinned in Task 4.

---

### Task 1: `fileAccess`, the record of what Go handed out

**Files:**
- Create: `fileaccess.go`, `fileaccess_test.go`
- Modify: `documentservice.go` (`DocumentService` gains `access *fileAccess`; `NewDocumentService` builds it), `docstate.go` (add `openDocPath`), `main.go` (pass `docs.access` to the other services in later tasks)

**Interfaces:**
- Produces:
  - `var errNotChosen = errors.New("Halmos did not choose that file")`
  - `type fileAccess struct` with `func newFileAccess(openDoc func() string, recents func() []string, demo bool) *fileAccess`
  - `func (a *fileAccess) grant(path string)`: records `filepath.Clean(path)`; ignores `""`.
  - `func (a *fileAccess) chosen(path string) bool`: granted, or in `recents()`, or `a.demo`.
  - `func (a *fileAccess) isOpenDoc(path string) bool`: `filepath.Clean(path) == filepath.Clean(openDoc())`, and `"" == ""` is true.
  - `func (s *DocumentService) openDocPath() string`: `s.doc.path` under `docMu`. Never call it while holding `docMu` (Save does): inside Save compare `s.doc.path` directly.
- `demo` is `os.Getenv(demoEnv) != ""` at construction.

- [ ] **Step 1: Failing tests** in `fileaccess_test.go`:
  - `TestFileAccessGrant`: after `grant("/a/b.md")`, `chosen("/a/b.md")` and `chosen("/a/./b.md")` are true; `chosen("/a/c.md")` is false; `grant("")` grants nothing.
  - `TestFileAccessRecents`: a path in `recents()` is chosen with no grant.
  - `TestFileAccessDemo`: with `demo` true, any path is chosen.
  - `TestFileAccessOpenDoc`: `isOpenDoc` true for the open path and its cleaned form, false for another; true for `""` when nothing is open.
- [ ] **Step 2: Run** `go test ./. -run TestFileAccess`. Expected: does not compile.
- [ ] **Step 3: Implement** the type with a mutex around a `map[string]struct{}`.
- [ ] **Step 4: Run** the same, then both full Go commands. Expected: PASS.
- [ ] **Step 5: Commit** `hardening: record the paths Go handed out`.

### Task 2: Writing only where the author chose

**Files:**
- Modify: `documentservice.go` (`Save`, `ChooseNewDocumentPath`, `CreateDocument`), `htmlexport.go` (`ChooseHTMLExportPath`, `WriteHTMLExport`), `pastedimage.go` (`SavePastedImage`)
- Test: `documentservice_test.go`, `htmlexport_test.go`, `pastedimage_test.go` (existing files; add cases)

**Interfaces:**
- Consumes: Task 1's `fileAccess`, `errNotChosen`, `openDocPath`.
- Produces: no new signatures. `ChooseNewDocumentPath` and `ChooseHTMLExportPath` call `s.access.grant(path)` on a non-empty answer.

Rules:
- `Save(path, …)` writes when `path` is the open document (compare `s.doc.path` inside the lock) or `s.access.chosen(path)`; otherwise `fileError(errNotChosen, path)`, nothing written. `SaveAs` and `CreateDocument` reach `Save` with a path that passes.
- `CreateDocument(path, content, bibName, bibContent)`: `path` must be `chosen`. A non-empty `bibName` must equal `filepath.Base(bibName)`, not be `.` or `..`, and end `.bib` (case-insensitive); otherwise `errNotChosen`, nothing written (not the `.md` either).
- `WriteHTMLExport(path, html)`: `path` must be `chosen`.
- `SavePastedImage(docPath, …)`: `docPath` must be the open document and not `""`.

- [ ] **Step 1: Failing tests**, each with a temp dir and a service whose `access` has no grants unless the test adds them:
  - `TestSaveRefusesUnchosenPath`: `Save(dir+"/Library/LaunchAgents/x.plist", …)` returns `errNotChosen` and the file does not exist.
  - `TestSaveOpenDocument`: after `OpenPath` of a granted path, `Save` to it succeeds.
  - `TestSaveAfterMove`: after the tracked path is changed as `docwatch.go` does on a move, `Save` to the new path succeeds.
  - `TestCreateDocumentBibName`: with the `.md` path granted, `bibName` values `"../x.bib"`, `"/tmp/x.bib"`, `"sub/x.bib"`, `"x.txt"` are refused and neither file is written; `"refs.bib"` writes both.
  - `TestCreateDocumentUnchosen`: an ungranted `.md` path is refused.
  - `TestWriteHTMLExportUnchosen` and `…Chosen`.
  - `TestSavePastedImageOtherDoc`: a `docPath` that is not the open document is refused and no `images/` folder is made.
  - `TestWriteDraftStaysInDrafts`: a `docPath` of `"../../x"` or an absolute path writes only under the drafts folder (the file name is a hash). Expected to pass already; it pins the spec's "still confine".
  - `TestStartRecordingNeedsDemo`: with `HERMES_DEMO` unset, `StartRecording(dir+"/x.mov")` returns `errDemoOff` and writes nothing. Expected to pass already.
- [ ] **Step 2: Run** `go test ./. -run 'TestSave|TestCreateDocument|TestWriteHTMLExport|TestSavePastedImage'`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the rules above. The existing tests that call these methods directly grant their paths first.
- [ ] **Step 4: Run** the same, then both full Go commands. Expected: PASS.
- [ ] **Step 5: Commit** `hardening: write only to files the author chose`.

### Task 3: Export and Show in Finder

**Files:**
- Modify: `portalservice.go` (`ChooseExportPath`, `Export`, `RevealExport`, `ReadExportImage`, `NewPortalService`, `newPortalServiceWith`), `main.go`
- Test: `portalservice_test.go`

**Interfaces:**
- Consumes: Task 1's `*fileAccess`.
- Produces: `func NewPortalService(dataDir string, access *fileAccess) *PortalService`; `PortalService` gains `access *fileAccess` and a set of paths `Export` wrote.

Rules:
- `ChooseExportPath` grants its answer. `Export(path, req)` refuses an unchosen `path` with `&PortalError{Code: "misconfigured"}` before any request is sent, and records `path` as written after it writes.
- `RevealExport(path)` runs only for a path `Export` wrote in this run; otherwise `errNotChosen`, nothing run.
- `ReadExportImage(docPath, src)` returns the not-found answer it gives today for a bad image when `docPath` is not the open document.

- [ ] **Step 1: Failing tests:**
  - `TestExportRefusesUnchosenPath`: no request reaches the test server, no file is written.
  - `TestRevealExportOnlyWrittenPaths`: the fake `run` is not called for `"-a"`, for `"/Applications/Calculator.app"`, or for a chosen path not yet exported; it is called with `open -R <path>` after a successful export to that path.
  - `TestReadExportImageOtherDoc`.
- [ ] **Step 2: Run** `go test ./. -run 'TestExport|TestRevealExport|TestReadExportImage'`. Expected: FAIL.
- [ ] **Step 3: Implement**; `main.go` passes `docs.access`. Existing portal tests build the service with an access that grants their paths.
- [ ] **Step 4: Run** the same, then both full Go commands. Expected: PASS.
- [ ] **Step 5: Commit** `hardening: export and Show in Finder only where the author chose`.

### Task 4: Opening documents, and reading

**Files:**
- Modify: `documentservice.go` (`OpenPath`, `ReadBibliography`, `WatchBibliography`), `htmlexport.go` (`ReadImageDataURI`), `localimages.go` (`localImages` becomes `localImagesFor(access *fileAccess) func(http.Handler) http.Handler`), `styleservice.go` (`ResolveStyle`, constructor), `tutorialservice.go` (`State`, `ChooseLocation`, `Create`, constructor), `main.go` (the `ApplicationOpenedWithFile` hook grants `p` before `arrive`; `Middleware: localImagesFor(docs.access)`)
- Test: `documentservice_test.go`, `htmlexport_test.go`, `localimages_test.go`, `styleservice_test.go`, `tutorialservice_test.go`

**Interfaces:**
- Consumes: Task 1.
- Produces: `NewStyleService(dataDir string, access *fileAccess)`, `NewTutorialService(dataDir string, access *fileAccess)`, `localImagesFor(access *fileAccess) func(http.Handler) http.Handler`.

Rules:
- `OpenPath(path)` reads only a `chosen` path; otherwise `fileError(errNotChosen, path)` and nothing is tracked or added to recents. `Open()`'s panel answer is granted before it calls `OpenPath`.
- Finder: the hook in `main.go` calls `docs.access.grant(p)` for every path it receives, before `arrive`.
- Tutorial: `State` grants its suggested folder and its `ExistingEntry`; `ChooseLocation` grants its answer; `Create(folder)` refuses an ungranted folder with `errNotChosen`, and grants the entry it returns.
- Readers: `ReadBibliography`, `WatchBibliography`, `ReadImageDataURI`, `ResolveStyle` (for a `.csl` file) and the image route treat a `docPath` that is not the open document as not found, as each already does for a missing file. `WatchBibliography` with such a `docPath` stops watching. `ResolveStyle` also requires the symlink target to end `.csl`, as `bibliographyFile` does for `.bib`.

- [ ] **Step 1: Failing tests:**
  - `TestOpenPathRefusesUnchosen`: `OpenPath(home+"/.zshrc")` fails with `errNotChosen`; then `Save` to that path also fails.
  - `TestOpenPathRecentAfterRestart`: a new service over the same recents file opens a recent path with no grants.
  - `TestOpenPathFinderGrant`: after `access.grant(p)` (what the hook does), `OpenPath(p)` succeeds.
  - `TestTutorialCreateUngranted` and `TestTutorialCreateFromChooseLocation`; the returned entry then opens with `OpenPath`.
  - `TestReadBibliographyOtherDoc`, `TestReadImageDataURIOtherDoc`, `TestLocalImageRouteOtherDoc` (404), `TestResolveStyleOtherDoc`, `TestResolveStyleSymlinkToNonCSL`.
  - `TestReadersUntitled`: with nothing open, an absolute image path and an absolute `.bib` path with `docPath ""` still read.
  - `TestReadersAfterMove`: after a tracked move, the new `docPath` reads.
- [ ] **Step 2: Run** `go test ./. -run 'TestOpenPath|TestTutorial|TestRead|TestLocalImage|TestResolveStyle'`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement**; update existing tests and `main.go` to the new constructors.
- [ ] **Step 4: Run** the same, then both full Go commands, then `npm --prefix frontend test` (the frontend did not change; this proves the bindings still match). Expected: PASS.
- [ ] **Step 5: Commit** `hardening: open and read only what Go handed out`.

### Task 5: The page's `Browser.OpenURL` opens only `http(s)`

**Files:**
- Create: `runtimefilter.go`, `runtimefilter_test.go`
- Modify: `main.go` (`Middleware` chains `runtimeFilter` before `localImagesFor(docs.access)`)

**Interfaces:**
- Produces: `func runtimeFilter(next http.Handler) http.Handler`.

What Wails `3.0.0` does, which the filter relies on (read in `pkg/application`): the app's `Assets.Middleware` is the outermost handler, so it sees every request first (`application.go`, the `middlewares` list). A runtime call is `POST /wails/runtime` with a JSON body `{"object": int, "method": int, "args": {...}}`; `object` 9 is Browser and `method` 0 is OpenURL, with `args.url` (`messageprocessor.go`, `messageprocessor_browser.go`). With an empty body the same three come from the query string (`transport_http.go` `processBody`). A body over 512 KB arrives in chunks carrying `x-wails-chunk-id`, `x-wails-chunk-index` and `x-wails-chunk-total`, in any order; Wails acts when the last one arrives (`handleChunkedRequest`).

Rule: for `/wails/runtime`, when the call is object 9, the filter lets it through only if `args.url` parses as an absolute URL with scheme `http` or `https` and a host; otherwise it answers `403` and Wails never sees it. Every other request passes through with its body unchanged. For chunks, the filter keeps its own copy of each chunk by id, passes every chunk on except the one that completes the set, assembles the set when that one arrives, and refuses or passes it by the same rule; copies are dropped after 30 s, as Wails drops its own (`chunkTTL`), and a set of more than 1024 chunks is refused (`maxChunkTotal`).

- [ ] **Step 1: Failing tests**, driving `runtimeFilter` around a handler that records what reached it:
  - `TestRuntimeFilterAllowsHTTPS`: `https://example.com/x` and `http://example.com` reach the handler.
  - `TestRuntimeFilterRefuses`: each of `zoommtg://x`, `x-apple.systempreferences:com.apple.preference.security`, `vnc://h`, `ssh://h`, `file:///Applications/Calculator.app`, `https:///nohost`, `""` gets `403` and does not reach the handler.
  - `TestRuntimeFilterQueryFallback`: an empty body with `object=9&method=0&args={"url":"vnc://h"}` is refused.
  - `TestRuntimeFilterKeyOrder`: a body with `args` before `object` is judged the same.
  - `TestRuntimeFilterChunkedRefused`: a refused OpenURL split into three chunks sent in order 2, 0, 1: the handler sees chunks 2 and 0 and never the completing one.
  - `TestRuntimeFilterChunkedOtherCall`: a 1.5 MB non-Browser call in chunks reaches the handler whole, byte for byte.
  - `TestRuntimeFilterOtherPaths`: `/`, `/_hermes/image?…` and a non-Browser runtime call pass through unchanged.
- [ ] **Step 2: Run** `go test ./. -run TestRuntimeFilter`. Expected: does not compile.
- [ ] **Step 3: Implement**; the body is read once and restored with `io.NopCloser(bytes.NewReader(b))`, capped at the same 64 MiB Wails uses (`maxAssembledBytes`).
- [ ] **Step 4: Run** the same, then both full Go commands. Expected: PASS.
- [ ] **Step 5: Commit** `hardening: the page opens only http and https addresses`.

### Task 6: Documentation, roadmap and the check by hand

**Files:**
- Modify: `CLAUDE.md` (a bullet on `fileAccess`, the rule, `errNotChosen`, `runtimeFilter`, and that a new path-taking method must check `fileAccess` or say why not), `frontend/src/lib/csp.ts` (its header says "Not in development": correct to "not in `vite dev`"), `ROADMAP.md` (rewrite the backlog's Content-Security-Policy entry: the policy exists since 2026-10-23, remote images are allowed on purpose, and this hardening is the second line of defence; the "Prompt-injection safety" item names the spec and says the hardening is built), `../ROADMAP.md` (the same in the M1.3 "Prompt-injection safety" row)

- [ ] **Step 1: Write** the text above. Keep the roadmap edits as guarded single-block replacements; `grep -c '^- \['` and `grep '^## '` are unchanged in both roadmaps.
- [ ] **Step 2: Run** `../bin/check-roadmaps`. Expected: `ok`.
- [ ] **Step 3: Build** `wails3 task build && wails3 task run`, and confirm the binary is new (`strings "bin/Halmos Editor" | grep -c "Halmos did not choose that file"` is at least 1).
- [ ] **Step 4: Craig checks the normal flows still work**, each once: Open; Open Recent; double-click a `.md` in Finder with the app closed and with it open; New… with a new bibliography; Save; Save As; move the open document in Finder, then edit and Save; paste an image; Export PDF, HTML, Word; Show in Finder on the export toast; Getting Started (new and "earlier"); a document whose frontmatter names an absolute `.bib` and a `.csl` file; a link in the preview opens in the browser; Help → Guides.
- [ ] **Step 5: Refusals, in a dev build** (`wails3 task run:test`, then Safari → Develop → the app → Console; see the `web-inspector` skill):
  The page has no global for the runtime or the bindings (they are bundled
  into the app's script), so these send the same requests the runtime sends.
  Paste this helper once. Do not `import('/wails/runtime.js')` instead: a
  second copy of the runtime takes over the app's event delivery.

  ```js
  rt = (object, args) => fetch('/wails/runtime', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-wails-client-id': window._wails.clientId },
    body: JSON.stringify({ object, method: 0, args }),
  }).then(async (r) => console.log(r.status, await r.text()))
  ```

  - `Browser.OpenURL` with another scheme. Expected: `403 Halmos refused this
    call from the page`, and nothing opens.

    ```js
    rt(9, { url: 'vnc://localhost' })
    ```

  - `Browser.OpenURL` with a web address. Expected: `200`, and the browser
    opens the page.

    ```js
    rt(9, { url: 'https://example.com' })
    ```

  - `DocumentService.Save` (binding id 494444433). Put your macOS account name
    in `home`. Expected: `422`, with "Halmos did not choose that file" in the
    answer.

    ```js
    home = '/Users/YOUR_NAME'
    rt(0, { 'call-id': 'check-save', methodID: 494444433, args: [home + '/Library/LaunchAgents/test.plist', 'test', true] })
    ```

    Then in Terminal, `ls ~/Library/LaunchAgents/test.plist` says no such
    file.

  - `DocumentService.OpenPath` (binding id 3640861155). Expected: the same
    `422`, and none of the file's text in the answer. `.zshrc` must not be in
    Open Recent, or it counts as chosen.

    ```js
    rt(0, { 'call-id': 'check-open', methodID: 3640861155, args: [home + '/.zshrc'] })
    ```

  A `422` that says "unknown bound method id" means the ids have changed: take
  the new ones from `frontend/bindings/hermes/documentservice.ts`. Run these
  without `HERMES_DEMO` set, which counts every path as chosen.
- [ ] **Step 6: Commit** `docs: file and link hardening`.
