# Publish an article, with Article details — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** File → Publish… sends the open document to Halmos Pub as a new article or a new version, after a dialog that shows the article's details and checks; File → Unpublish… withdraws it.

**Architecture:** The frontend reads the details from the frontmatter (`articleDetails.ts`), builds the body from the rendered preview (`publishBuild.ts`), checks both (`articleChecks.ts`), and shows them in `PublishDialog.svelte`. Go (`PortalService`) sends the contract's requests, keeps a record per article in `<data>/hermes/articles.json`, and decides whether a document is new, a new version, or a copy. After a first publish the frontend writes `halmos-article: <id>` into the frontmatter and saves.

**Tech Stack:** Go (Wails v3 services), Svelte 5 + TypeScript, Vitest, markdown-it, `yaml`.

**Spec:** `docs/superpowers/specs/2026-12-10-publish-article-design.md` and `docs/superpowers/specs/2026-12-10-article-details-design.md`. The contract is `../hermesportal/docs/api/publish.md` (agreed 2026-12-08); read it before Tasks 3–4.

## Global Constraints

- Contract limits, exactly: `html` 8 MiB; `images` at most 50, 8 MiB each and 16 MiB together (decoded); whole body 32 MiB; `title` 300 code points; `authors` 1–50, `name` 200 code points; `abstract` 3,000 code points; `lang` 35 bytes; `references` 2,000 entries, 2 MiB. Code points, not UTF-16 units.
- Licence ids, exactly: `CC-BY-4.0`, `CC-BY-SA-4.0`, `CC-BY-NC-4.0`, `CC-BY-NC-SA-4.0`, `CC-BY-ND-4.0`, `CC-BY-NC-ND-4.0`, `CC0-1.0`, `all-rights-reserved`.
- ORCID: `0000-0000-0000-000X` shape, ISO 7064 MOD 11-2 check digit; `https://orcid.org/` prefix accepted and stripped.
- No `slug` is ever sent. No keyboard shortcut for Publish or Unpublish.
- The frontmatter key is `halmos-article`. Its value is the contract's `id` (`art_…`).
- `action_url` and `notice_url` open only through `PortalService.OpenPortalURL` (same origin).
- Tokens stay in Go. Never call the publish API with anything Article details reports as an error.
- No new event without `application.RegisterEvent` in `events.go`; no hand-edited bindings (`wails3 task common:generate:bindings`).
- This repository is public: no prices, plans, limits per account, or launch plans in code comments, guides or commit messages.
- Go tests: `go test ./. ./internal/...` and `go test -tags nopaid ./. ./internal/...`. Frontend: `npm --prefix frontend test` and `npm --prefix frontend run check`.

## Review Focus

- **The document changes while the dialog is open or while sending.** Expected: the dialog rebuilds on change; once sending starts, the result is applied to the document path that was sent, and the id is written into the current text, not a stale copy. Test in Task 8 (`writes the id into the text as it is now`).
- **A first publish whose save then fails** (disk full, external change conflict). Expected: the id stays in the editor buffer, the document is dirty, and the message says to save, so the identity is not lost. Test in Task 8 (`keeps the id when the save fails`).
- **Non-ASCII text at the limits** (an emoji or CJK title of exactly 300 code points). Expected: accepted at 300, refused at 301. Test in Task 2.
- **A frontmatter that is not valid YAML** (the line parser still reads some keys). Expected: `halmos-article` and `licence` are still read by the line parser, and the id is inserted without re-serialising the block. Tests in Tasks 1 and 7.
- **A Mac connected to another account publishing a document with an id from the first.** Expected: `PublishTarget` returns `unknown`, and the dialog offers Publish as a New Article. Test in Task 4.

---

### Task 1: Frontmatter keys for publishing

**Files:**
- Modify: `frontend/src/lib/frontmatter.ts`
- Test: `frontend/src/lib/frontmatter.test.ts`

**Interfaces:**
- Produces: `Author.orcid?: string`; `Frontmatter.licence?: string` (from `licence` or `license`, `licence` winning), `Frontmatter.lang?: string`, `Frontmatter['halmos-article']?: string`; `Frontmatter.lines: Partial<Record<'title' | 'author' | 'abstract' | 'date' | 'licence' | 'lang', number>>` (1-based document line of each top-level key, always present, `{}` without frontmatter).

- [ ] **Step 1: Write the failing tests** in `frontmatter.test.ts`, `describe('publishing keys')`:
  - `licence: CC-BY-4.0` → `licence === 'CC-BY-4.0'`; `license: CC0-1.0` → `'CC0-1.0'`; both present → the `licence` value.
  - `lang: fr-CA` → `lang === 'fr-CA'`.
  - `halmos-article: art_8f3k2m9q4x` → `fm['halmos-article'] === 'art_8f3k2m9q4x'`, also when the block is not valid YAML (`footer: Page {page}: x` plus a stray `[` line).
  - `author: [{name: Ada Lin, orcid: 0000-0002-1825-0097}, Tomás Ferreira]` → `authors` `[{name:'Ada Lin', orcid:'0000-0002-1825-0097'}, {name:'Tomás Ferreira'}]`; the orcid is kept as written (validation is Task 2).
  - `lines`: for `---\ntitle: T\nauthor: A\nlicence: CC0-1.0\n---` → `{ title: 2, author: 3, licence: 4 }`.
- [ ] **Step 2: Run** `npm --prefix frontend test -- src/lib/frontmatter.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Add `licence`, `license`, `lang`, `halmos-article` to `KNOWN_KEYS` (line parser), map `license` to `licence` unless `licence` is set; read `orcid` in `readMetadata`'s author loop as `affiliation` is read; record `lines` from the line parser's loop (block line *i* is document line *i + 2*).
- [ ] **Step 4: Run** the same command. Expected: PASS, with the file's existing tests.
- [ ] **Step 5: Commit** `frontmatter: licence, lang, an author's orcid and halmos-article`.

### Task 2: Article details

**Files:**
- Create: `frontend/src/lib/articleDetails.ts`
- Test: `frontend/src/lib/articleDetails.test.ts`

**Interfaces:**
- Consumes: `Frontmatter` (Task 1).
- Produces:
  ```ts
  export type LicenceId = 'CC-BY-4.0' | 'CC-BY-SA-4.0' | 'CC-BY-NC-4.0' | 'CC-BY-NC-SA-4.0' | 'CC-BY-ND-4.0' | 'CC-BY-NC-ND-4.0' | 'CC0-1.0' | 'all-rights-reserved'
  export const LICENCES: readonly { id: LicenceId; name: string; summary: string; url: string | null }[]
  export interface ArticleAuthor { name: string; orcid?: string; affiliation?: string }
  export interface ArticleMetadata { title: string; authors: { name: string; orcid?: string }[]; abstract?: string; licence: LicenceId; lang: string }
  export interface DetailProblem { field: 'title' | 'authors' | 'orcid' | 'abstract' | 'licence' | 'lang'; message: string; line?: number }
  export interface ArticleDetails {
    title: string | null; authors: ArticleAuthor[]; abstract: string | null
    licence: LicenceId | null; licenceFromDocument: boolean; lang: string; hasDate: boolean
    lines: Frontmatter['lines']; errors: DetailProblem[]
  }
  export function readArticleDetails(fm: Frontmatter, chosenLicence: LicenceId | null): ArticleDetails
  export function toMetadata(d: ArticleDetails): ArticleMetadata | null   // null while d.errors is not empty
  export function normaliseOrcid(s: string): string | null              // '0000-0002-1825-0097' or null
  export function isLanguageTag(s: string): boolean
  export function plainText(markdown: string): string
  export function codePoints(s: string): number
  ```

- [ ] **Step 1: Write the failing tests:**
  - `codePoints('😀'.repeat(300)) === 300`; title of 300 such characters has no `title` error, 301 has one.
  - No title → error `{ field: 'title' }`; no author → `{ field: 'authors' }`; 51 authors → error; a 201-code-point name → error.
  - `normaliseOrcid('0000-0002-1825-0097') === '0000-0002-1825-0097'`; `normaliseOrcid('https://orcid.org/0000-0002-1694-233X') === '0000-0002-1694-233X'`; `normaliseOrcid('0000-0002-1825-0098') === null`; a bad ORCID gives `{ field: 'orcid', line: lines.author }`.
  - Abstract of 3,000 code points passes, 3,001 fails.
  - `licence: CC-BY-4.0` in the document → `licence 'CC-BY-4.0'`, `licenceFromDocument true`, chosen licence ignored; `licence: CC-BY` → error naming the eight ids, with `line: lines.licence`; no document licence and `chosenLicence null` → error `{ field: 'licence' }`; chosen `CC0-1.0` → `licence 'CC0-1.0'`, `licenceFromDocument false`.
  - `isLanguageTag('en')`, `('fr-CA')`, `('zh-Hant-TW')` true; `('english')`, `('en_GB')`, `('')` false. Absent `lang` → `'en'`. A bad `lang` → error. A tag over 35 bytes → error.
  - `plainText('A *bold* [link](http://x) and $\\alpha$')` → `'A bold link and $\\alpha$'`; the abstract keeps paragraph breaks as one blank line.
  - Affiliation kept in `authors`, absent from `toMetadata(...).authors`. `hasDate` true when `fm.date` is set. `toMetadata` returns null while any error stands.
- [ ] **Step 2: Run** `npm --prefix frontend test -- src/lib/articleDetails.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement.** `plainText` walks markdown-it inline tokens from `createMarkdownParser()`: `text` and `code_inline` content, `math_inline` as `$` + content + `$`, `softbreak`/`hardbreak` as a space, everything else dropped. `isLanguageTag`: `/^[a-zA-Z]{2,3}(-[a-zA-Z]{4})?(-([a-zA-Z]{2}|\d{3}))?(-[a-zA-Z\d]{5,8}|-\d[a-zA-Z\d]{3})*$/` plus the 35-byte cap. The `LICENCES` copy:

  | id | name | summary | url |
  |---|---|---|---|
  | `CC-BY-4.0` | CC BY 4.0 | Anyone may share and adapt it, with credit. | `https://creativecommons.org/licenses/by/4.0/` |
  | `CC-BY-SA-4.0` | CC BY-SA 4.0 | Anyone may share and adapt it, with credit, under the same licence. | `…/by-sa/4.0/` |
  | `CC-BY-NC-4.0` | CC BY-NC 4.0 | Anyone may share and adapt it, with credit, but not commercially. | `…/by-nc/4.0/` |
  | `CC-BY-NC-SA-4.0` | CC BY-NC-SA 4.0 | Anyone may share and adapt it, with credit, not commercially, under the same licence. | `…/by-nc-sa/4.0/` |
  | `CC-BY-ND-4.0` | CC BY-ND 4.0 | Anyone may share it unchanged, with credit. | `…/by-nd/4.0/` |
  | `CC-BY-NC-ND-4.0` | CC BY-NC-ND 4.0 | Anyone may share it unchanged, with credit, but not commercially. | `…/by-nc-nd/4.0/` |
  | `CC0-1.0` | CC0 1.0 | No rights reserved: anyone may use it for any purpose. | `https://creativecommons.org/publicdomain/zero/1.0/` |
  | `all-rights-reserved` | All rights reserved | Readers may read it; anything more needs your permission. | `null` |

- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `publish: article details from the frontmatter`.

### Task 3: Go — the article record and error fields

**Files:**
- Create: `articlestore.go`, `articlestore_test.go`
- Modify: `portalclient.go` (`PortalError`, `decodePortalError`), `portalclient_test.go`

**Interfaces:**
- Produces:
  ```go
  type articleRecord struct {
      Path, Licence, HTMLSHA256, URL, VersionURL, PublishedAt, UpdatedAt, Status string
      Version int
  }
  type articleStore struct { mu sync.Mutex; file string }   // file: <dataDir>/articles.json
  func newArticleStore(dataDir string) *articleStore
  func (s *articleStore) get(id string) (articleRecord, bool, error)
  func (s *articleStore) put(id string, r articleRecord) error   // read-merge-write under mu, fileio.WriteFileAtomic, 0o600
  func frontmatterArticleID(doc []byte) string                   // the halmos-article value in a leading --- block, or ""
  ```
  `PortalError` gains `ActionURL string \`json:"actionURL,omitempty"\`` and `Version int \`json:"version,omitempty"\``, decoded from `action_url` and `version`.

- [ ] **Step 1: Write the failing tests:** `TestArticleStoreRoundTrip` (put then get; a missing id is `ok == false`); `TestArticleStoreConcurrentPuts` (20 goroutines, distinct ids, all present after); `TestArticleStoreCorruptFile` (garbage file → `get` returns an error, `put` replaces it); `TestFrontmatterArticleID` (found; quoted value; CRLF; outside the block → `""`; no block → `""`); `TestDecodePortalErrorActionURLAndVersion` (`{"error":"handle_required","action_url":"https://www.halmoseditor.com/users/handle"}` and `{"error":"version_conflict","version":3}`).
- [ ] **Step 2: Run** `go test ./. -run 'ArticleStore|FrontmatterArticleID|DecodePortalErrorActionURL'`. Expected: FAIL to compile.
- [ ] **Step 3: Implement** as the interfaces say.
- [ ] **Step 4: Run** the same command, then `go test ./. ./internal/...`. Expected: PASS.
- [ ] **Step 5: Commit** `portal: the article record, action_url and version on errors`.

### Task 4: Go — PublishTarget, Publish, Unpublish, Article

**Files:**
- Modify: `portalservice.go` (fields, constructor), `main.go:76` (`NewPortalService(dataDir)`, the same dir `NewStyleService` gets)
- Create: `publishservice.go`, `publishservice_test.go`

**Interfaces:**
- Consumes: Task 3.
- Produces (bound to the frontend; regenerate bindings):
  ```go
  type PublishAuthor struct { Name string `json:"name"`; ORCID string `json:"orcid,omitempty"` }
  type PublishMetadata struct {
      Title string `json:"title"`; Authors []PublishAuthor `json:"authors"`
      Abstract string `json:"abstract,omitempty"`; Licence string `json:"licence"`
      Lang string `json:"lang,omitempty"`; References []map[string]any `json:"references,omitempty"`
  }
  type PublishRequest struct {
      DocPath string `json:"docPath"`; ArticleID string `json:"articleID"`; Version int `json:"version"`
      HTML string `json:"html"`; Images map[string]string `json:"images"`; Metadata PublishMetadata `json:"metadata"`
  }
  type PublishResult struct {
      ID, URL, VersionURL, Status, PublishedAt, UpdatedAt string; Version int
      Removed int `json:"removed"`   // elements + attributes
      Error *PortalError `json:"error,omitempty"`
  }
  type PublishTarget struct {
      Kind string `json:"kind"`   // "new" | "version" | "copy" | "unknown"
      ArticleID string; Version int; Licence, URL, OriginalPath string
      Error *PortalError `json:"error,omitempty"`
  }
  type ArticleVersion struct { Version int; PublishedAt, Status, ChangeNote string }
  type ArticleTakedown struct { Scope string; Versions []int; Grounds, At, NoticeURL string }
  type ArticleState struct {
      ID, URL, Status string; Version int; Versions []ArticleVersion; Takedown *ArticleTakedown
      Error *PortalError `json:"error,omitempty"`
  }
  func (s *PortalService) PublishTarget(docPath, articleID string) PublishTarget
  func (s *PortalService) Publish(req PublishRequest) PublishResult
  func (s *PortalService) Unpublish(articleID string) ArticleState
  func (s *PortalService) Article(articleID string) ArticleState
  ```
  JSON tags for the Go-to-frontend structs are lowerCamel (`versionURL`, `publishedAt`, `noticeURL`, …); the wire structs to and from the portal are separate and snake_case, as `convertBody` is.

- [ ] **Step 1: Write the failing tests** against an `httptest` portal, as the export tests do:
  - `TestPublishTargetNew`: `articleID ""` → `Kind "new"`.
  - `TestPublishTargetVersionFromRecord`: record at the same path → `Kind "version"`, `Version` and `Licence` from the record, no HTTP call.
  - `TestPublishTargetCopy`: record at another path, a file there with the same `halmos-article` → `Kind "copy"`, `OriginalPath` set.
  - `TestPublishTargetRenamed`: record at a path that no longer exists → `Kind "version"`.
  - `TestPublishTargetOtherMac`: no record, `GET /articles/{id}` answers 200 with version 3 → `Kind "version"`, `Version 3`, `Licence ""`.
  - `TestPublishTargetUnknown`: no record, GET answers `404 not_found` → `Kind "unknown"`.
  - `TestPublishPostBody`: no id → `POST /api/v1/articles`, body has `html`, `images`, `metadata` with the contract's snake_case fields, and no `slug` and no `version` keys.
  - `TestPublishPutBody`: id `art_x`, version 2 → `PUT /api/v1/articles/art_x` with `"version": 2` and no `slug`.
  - `TestPublishStoresRecord`: on 201, the record holds `Path`, `Licence`, `Version`, `URL`, and `HTMLSHA256` equal to `sha256.Sum256([]byte(req.HTML))` hex.
  - `TestPublishRemovedSum`: `removed {elements: 2, attributes: 3}` → `Removed 5`.
  - `TestPublishVersionConflict`: 409 → `Error.Code "version_conflict"`, `Error.Version 4`; the record unchanged.
  - `TestUnpublish`: `DELETE /api/v1/articles/art_x`, returns the state, record `Status "unpublished"`.
  - `TestOpenPortalURLRefusesOffOriginActionURL`: an `action_url` on another host is refused.
- [ ] **Step 2: Run** `go test ./. -run 'PublishTarget|Publish|Unpublish|OpenPortalURLRefuses'`. Expected: FAIL to compile.
- [ ] **Step 3: Implement.** `PortalService` gains `articles *articleStore`; `NewPortalService(dataDir string)`, and `newPortalServiceWith` takes the store. Requests go through `s.auth.authedDo` with `portalConvertTimeout`. A `408` keeps its code (`request_timeout`) for the frontend's message.
- [ ] **Step 4: Run** `go test ./. ./internal/...` and `go test -tags nopaid ./. ./internal/...`, then `wails3 task common:generate:bindings`. Expected: PASS; bindings gain the four methods.
- [ ] **Step 5: Commit** `portal: publish, unpublish and read an article`.

### Task 5: File → Publish… and Unpublish…

**Files:**
- Modify: `menu.go` (File menu, after the Export submenu, before Print…), `events.go`, `menu_test.go`, `frontend/src/lib/appEvents.ts`

**Interfaces:**
- Produces: events `menu:publish` and `menu:unpublish`, both `application.Void`; items registered with `cmds.item(..., commandOpts{needsDocument: true})`, no accelerator.

- [ ] **Step 1: Write the failing test** `TestFileMenuHasPublish`: the File menu lists "Publish…" then "Unpublish…" between the Export submenu and "Print…", neither has an accelerator, and running each emits its event (as the export items' tests do). `events_test.go` then fails until both names are registered.
- [ ] **Step 2: Run** `go test ./. -run 'FileMenuHasPublish|Events'`. Expected: FAIL.
- [ ] **Step 3: Implement**, and add both to `subscribeAppEvents`'s handler type.
- [ ] **Step 4: Run** `go test ./. ./internal/...` and `wails3 task common:generate:bindings`. Expected: PASS.
- [ ] **Step 5: Commit** `menu: File → Publish… and Unpublish…`.

### Task 6: Building the article

**Files:**
- Modify: `frontend/src/lib/htmlExport.ts` (export `cleanSheet`, used by `buildStandaloneHTML`)
- Create: `frontend/src/lib/publishBuild.ts`, `frontend/src/lib/publishBuild.test.ts`

**Interfaces:**
- Consumes: `CSLEntry` (`lib/bibliography.ts`), `findCitationKeys`, `toPng`/`canvasToPng` (`lib/rasterise.ts`), `ExportImage` from the bindings.
- Produces:
  ```ts
  // htmlExport.ts: removes buttons, .code-copy, scripts, active attributes and --math-fit, in place
  export function cleanSheet(sheet: HTMLElement): void
  // publishBuild.ts
  export type ImageStatus = 'sent' | 'not_found' | 'too_large' | 'unreadable' | 'unsupported' | 'remote'
  export interface ImageResult { src: string; status: ImageStatus }
  export type SizeLimit = 'html' | 'image' | 'image_count' | 'images_total' | 'body'
  export interface SizeReport { htmlBytes: number; imageCount: number; imagesTotal: number; requestBytes: number; over: SizeLimit[] }
  export interface BuiltArticle { html: string; images: Record<string, string>; imageResults: ImageResult[]; references: CSLEntry[] }
  export async function buildArticle(root: HTMLElement, deps: {
    readImage: (src: string) => Promise<ExportImage>
    toPng: (dataUri: string, scale?: number) => Promise<string>
    canvasToPng: (c: HTMLCanvasElement) => string
  }): Promise<Omit<BuiltArticle, 'references'>>
  export function citedReferences(markdown: string, entries: CSLEntry[]): CSLEntry[]  // cited keys only, in first-citation order
  export function measure(html: string, images: Record<string, string>, metadata: unknown): SizeReport
  ```

- [ ] **Step 1: Write the failing tests** (jsdom root built from HTML strings):
  - `removes the title block`: every element whose class starts `title-block` is gone; the next heading stays.
  - `cleans as Export HTML does`: `onclick`, `<button>`, `.code-copy`, `<script>`, `--math-fit` gone; `htmlExport`'s existing tests still pass with `cleanSheet` factored out.
  - `keeps ids, drops hp- ids`: `id="sec:intro"` kept, `id="hp-x"` removed.
  - `keys local images`: two `<img>` on `/_hermes/image?doc=…&src=figs%2Fa.png` and one on `figs/b.jpg` → `src` becomes `images/1.png` and `images/2.jpg`; the same source twice gets one key; `images` holds their base64.
  - `rasterises SVG images`: a `mime 'image/svg+xml'` result goes through `toPng(…, 1)` and is keyed `.png`; a `toPng` rejection gives `unsupported`.
  - `leaves remote and data images`: `https://…` and `data:` sources untouched, status `remote`.
  - `replaces a canvas chart`: `.vega-lite-chart canvas` → `<img src="diagrams/1.png">`; an inline `<svg>` chart left as it is.
  - `records not_found, too_large, unreadable` from `readImage`, leaving those `<img>` untouched.
  - `citedReferences`: a document citing `b` then `a`, entries `a, b, c` → `[b, a]`.
  - `measure`: HTML of 8 MiB exactly is not over, one byte more is `html`; 51 images → `image_count`; an image of 8 MiB + 1 decoded → `image`; 16 MiB + 1 together → `images_total`; `requestBytes` counts base64 and the JSON around it, and over 32 MiB → `body`.
- [ ] **Step 2: Run** `npm --prefix frontend test -- src/lib/publishBuild.test.ts src/lib/htmlExport.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Clone `root`, `cleanSheet`, then the image and chart passes. Decoded size of base64 is `len * 3 / 4` minus padding. `measure` serialises `{ html, images, metadata }` with `JSON.stringify` and takes its UTF-8 length.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `publish: build the article from the preview`.

### Task 7: Checks and the article id

**Files:**
- Create: `frontend/src/lib/articleChecks.ts`, `frontend/src/lib/articleChecks.test.ts`, `frontend/src/lib/articleIdentity.ts`, `frontend/src/lib/articleIdentity.test.ts`

**Interfaces:**
- Consumes: Tasks 2 and 6; `MissingReference`, `DuplicateLabel` from `lib/crossrefTargets.ts`.
- Produces:
  ```ts
  export interface Check {
    kind: 'citation' | 'bibliography' | 'missing_image' | 'remote_image' | 'image_error' | 'diagram' | 'maths' | 'crossref' | 'duplicate_label' | 'size' | 'unsaved'
    level: 'error' | 'warning'; label: string; line?: number
  }
  export function articleChecks(input: {
    root: HTMLElement; markdown: string; built: Omit<BuiltArticle, 'references'>; size: SizeReport
    unknown: { key: string; line: number }[]; bibliographyMissing: boolean
    crossrefs: { missing: MissingReference[]; duplicates: DuplicateLabel[] }; saved: boolean
  }): Check[]
  // articleIdentity.ts
  export const ARTICLE_KEY = 'halmos-article'
  export function withArticleId(markdown: string, id: string): string
  ```

- [ ] **Step 1: Write the failing tests:**
  - `articleChecks`: one fixture document with an unknown citation, a missing image, a remote image, a `.chart-error`, a `.mermaid-error`, a `.katex-error`, a missing cross-reference and a duplicate label → one `warning` each, with the source line (element's closest `[data-source-line]`; an image's line from its Markdown). `too_large`, `unreadable`, `unsupported` → `error` `image_error`. Each `size.over` entry → `error` `size` naming the part (`'The article's text is over 8 MB'`, …). `saved false` → `error` `unsaved`. A clean document → `[]`. `bibliographyMissing` → one `warning` `bibliography`.
  - `withArticleId`: inserts `halmos-article: art_x` as the block's last line; replaces an existing value in place; keeps CRLF line endings; keeps comments and a block that is not valid YAML byte for byte apart from the new line; a document with no frontmatter gets `---\nhalmos-article: art_x\n---\n` in front.
- [ ] **Step 2: Run** `npm --prefix frontend test -- src/lib/articleChecks.test.ts src/lib/articleIdentity.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `withArticleId` edits lines inside `BLOCK_RE`'s match; it never re-serialises YAML.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `publish: checks before publishing; the article id in the frontmatter`.

### Task 8: The Publish dialog and the flow

**Files:**
- Create: `frontend/src/PublishDialog.svelte`, `frontend/src/PublishDialog.svelte.test.ts`, `frontend/src/lib/publishMessages.ts`, `frontend/src/lib/publishMessages.test.ts`
- Modify: `frontend/src/App.svelte` (menu handlers, the pending action after Connect, building, writing the id and saving, Unpublish), `frontend/src/App.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 4, 6, 7; `Dialog.svelte`; `PortalService.OpenPortalURL`; `Browser.OpenURL` for a licence's url.
- Produces:
  ```ts
  // publishMessages.ts
  export type PublishOffer = 'handle' | 'terms' | 'suspended' | 'conflict' | 'notice' | 'new_article' | 'connect' | null
  export function publishMessage(err: PortalError): { text: string; offer: PublishOffer }
  // PublishDialog.svelte props
  interface Props {
    open: boolean
    prepared: Prepared | null          // rebuilt by App when the text changes (debounced 500 ms)
    target: PublishTarget
    onpublish: (licence: LicenceId, asNewArticle: boolean) => Promise<PublishResult>
    onjump: (line: number) => void
    onclose: () => void
  }
  interface Prepared { details: ArticleDetails; checks: Check[]; built: BuiltArticle; docPath: string }
  ```
  `pendingExport` in `App.svelte` widens to `ExportFormat | 'publish'`, so Connect resumes the publish.

- [ ] **Step 1: Write the failing tests:**
  - `publishMessage`: one test per row of the spec's answers table, asserting the text and offer, e.g. `handle_required` → offer `'handle'` and text containing `3 to 30 characters`; `version_conflict` → `'conflict'`; `not_found` → `'new_article'`; `rate_limited` with `retryAfterSeconds 120` → `'try again in 2 minutes'`; `request_timeout` → `'The connection was too slow to send the article.'`; `reauth` and `signed_out` → `'connect'`; codes publishing shares with export (`network`, `busy`, `service_unavailable`, `keychain`, `misconfigured`) reuse `messageFor`'s text from `lib/portalMessages.ts`.
  - `PublishDialog`: Publish disabled while any `error` check or detail error stands; enabled with only warnings; the licence picker shows when `licenceFromDocument` is false, with nothing selected for `Kind "new"` and the record's licence for `"version"`; the button reads `Publish` for new and `Publish Version 4` for version 3; `Kind "copy"` shows both choices; clicking a check calls `onjump` with its line and leaves the dialog open; a first publish shows the note that the document will gain `halmos-article` and be saved; a result with `removed 3` shows the "left out 3 parts" line; a new `prepared` re-renders the values; while sending there is no Cancel.
  - `App`: `menu:publish` with no account opens Connect, then publishing resumes; on a never-saved document it says to save first; `writes the id into the text as it is now` (text edited during the send keeps the edit and gains the id); `keeps the id when the save fails` (the buffer holds the id, the document is dirty, the message says to save); `menu:unpublish` asks before calling `PortalService.Unpublish`, and on a document without `halmos-article` says it is not published.
- [ ] **Step 2: Run** `npm --prefix frontend test -- src/lib/publishMessages.test.ts src/PublishDialog.svelte.test.ts src/App.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `App.svelte`, `openPublish()` follows `exportPandoc`'s guards and Connect; it calls `PortalService.PublishTarget(path, fm['halmos-article'] ?? '')`, then `prepare()`: `preview.exportRoot()`, `buildArticle`, `citedReferences(content, parseBib(bibText).entries)`, `readArticleDetails`, `measure` (on the metadata from `toMetadata`, or the details while it is null), `articleChecks`. `onpublish` sends `PortalService.Publish` with `ArticleID ''` when `asNewArticle`; on success with a new id it applies `withArticleId` to the current `content` through `editor.setContent` (undoable) and `await save()`. Unpublish asks with `Dialog.svelte`: "Unpublish '<title>'? Its address will say 'Removed by its author'. Publishing again later restores it at the same address."
- [ ] **Step 4: Run** `npm --prefix frontend test` and `npm --prefix frontend run check`. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `publish: the Publish dialog, and Unpublish`.

### Task 9: Guides

**Files:**
- Create: `docs/publishing.md`
- Modify: `docs/authoring.md` (frontmatter keys: `licence`, `lang`, an author's `orcid`, `halmos-article`), README's guide list if it lists guides

- [ ] **Step 1: Write `docs/publishing.md`:** connecting; the handle (3 to 30 characters of a–z, 0–9 and hyphens, with a letter; fixed after the first publish); the details and where each comes from; the licences with their summaries (Task 2's table); the checks; what the page shows; versions; unpublishing; the `halmos-article` line, why it is added and why to keep it; that a copy asks before publishing over the original. No prices, plans or limits.
- [ ] **Step 2: Run** the renderer's doc tests: `npm --prefix frontend test -- src/lib/tutorialContent.test.ts` and any guide test that walks `docs/`. Expected: PASS.
- [ ] **Step 3: Commit** `docs: publishing guide; frontmatter keys for publishing`.

### Task 10: Check by hand against the gated portal

- [ ] **Step 1:** `wails3 task build && wails3 task run`, with `HALMOS_PORTAL_URL` set to the portal origin where publishing is enabled for the test account. Confirm the binary has the change: `strings "bin/Halmos Editor" | grep halmos-article`.
- [ ] **Step 2:** Publish the renderer's test document (`docs/test-document.md`); compare the page with the preview; `removed` is 0. If not, list what was removed and raise it in the portal's allowlist before release.
- [ ] **Step 3:** Publish a second version; unpublish; publish again (same address); publish from a copy (the choice appears); from a renamed file (no question); an account with no handle (handle page opens); the terms page.
- [ ] **Step 4:** Record the results in the roadmap item "Publish an article" in `ROADMAP.md`, update its row in `../ROADMAP.md`, run `../bin/check-roadmaps`, and commit in each repository.

---

## Self-review notes

- Spec coverage: commands (Task 5), identity and copy check (3, 4, 7, 8), building (6), sending and answers (4, 8), unpublish (4, 8), details and checks (1, 2, 7, 8), guides (9), hand checks (10). The change note and the persistent status are Published status, not here.
- Not built here, on purpose: slug, change note, "My articles", topics.
