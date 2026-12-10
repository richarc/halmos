# Publish an article

Roadmap: v1.2.0, "Publish an article" (added 2026-10-28, redirected
2026-12-04). Written 2026-12-10 from the roadmap note and the publishing
contract (`hermesportal/docs/api/publish.md`, agreed 2026-12-08), without a
question round. Calls made here that neither of those makes are marked
*(design call)*. The dialog's details and checks are their own design,
`2026-12-10-article-details-design.md`. This document is everything around
it.

## Intent

An author publishes the open document to Halmos Pub as a public article
under their handle, and the page looks like the preview. Publishing again
adds a new version at the same address. The author can unpublish. The
editor renders the article and the portal cleans and serves it, so what is
sent is the preview itself.

The roadmap left two questions open for planning, and both are settled
here:
- **Where Publish lives:** the File menu and the command palette.
- **Where the article's identity is kept:** in the document's frontmatter,
  with a record in the app's data to catch copies.

## Goals

1. **File → Publish…** builds the article from the preview, shows the
   Publish dialog (Article details), and on confirmation sends it as a new
   article or a new version.
2. The body sent is the preview's sheet, with the title block removed,
   nothing executable left, local images as separate files, and charts and
   diagrams as they were drawn.
3. A renamed or moved document republishes to the same article. A copied
   one asks before doing so.
4. Every answer the contract defines has a plain message and, where there
   is one, a next step. Choosing a handle and accepting the terms open the
   portal's page.
5. **File → Unpublish…** withdraws the article, after the author confirms.

## Non-goals

- The persistent published state, the version list, the change note, and
  showing a takedown. Those belong to the Published status item. This item
  shows only the result of the publish just made.
- Choosing a slug. None is sent, so the portal makes one from the title
  *(design call: one less thing to get wrong on a first publish; the
  contract lets a later editor send one)*.
- "My articles", the list of the author's articles. That is the contract's
  `GET /articles`, at M1.3.
- Sending the Markdown source. The contract sends rendered HTML only.
- Publishing from Quick Look, or publishing several documents at once.

## Anti-goals

- **A page that differs from the preview without the author being told.**
  A non-zero `removed` count is always shown.
- **A copy of a document silently replacing someone's published article.**
  Without the copy check, a "v2 draft" copy published by mistake would
  become the latest version, with no undo.
- **Losing an article's identity.** If the identity is lost, the next
  publish makes a second article, and the original address stays with the
  old text.
- **Opening any page that is not on the portal's origin.**
  `OpenPortalURL`'s same-origin rule stays.

## Current state

- `PortalService` (`portalservice.go`) pairs the device and exports
  through `auth.authedDo`. `portalClient.do` takes any method.
  `decodePortalError` reads `error`, `reason`, `limit` and `pricing_url`,
  but not `action_url` or `version`.
- `OpenPortalURL` opens a URL only on the portal's origin.
- `lib/htmlExport.ts`'s `buildStandaloneHTML` clones the preview's sheet,
  removes buttons, scripts and active attributes, and clears `--math-fit`.
- `lib/exportDiagrams.ts` and `lib/rasterise.ts` turn a chart or diagram
  (canvas or SVG) into a PNG.
- `lib/exportRequest.ts` checks the conversion limits.
  `ReadExportImage` reads a local image with `not_found`, `too_large`
  and `unreadable`.
- Bibliography entries are CSL-JSON already (`lib/citations.ts`,
  `retrieveItem`). `findCitationKeys` lists the keys a document cites.
- Export Word…/LaTeX… open the Connect dialog when the Mac is not
  connected. Publish does the same.

## Design

### The commands

- **File → Publish…** and **File → Unpublish…**, after the Export submenu
  and before Print…, registered with `commandSet.item`, so the command
  palette lists them. No keyboard shortcut *(design call: publishing is
  public and permanent; it should not be one slip away)*.
- Both need Connect. Not connected → the Connect dialog, as export does.
- Publish… on a document that has never been saved says it must be saved
  first, and offers Save As… *(design call: images and the bibliography
  resolve against the document's folder, and the identity is written into
  the file)*.

### The article's identity

- After the first successful publish, the editor adds one line to the
  frontmatter:

  ```yaml
  halmos-article: art_8f3k2m9q4x
  ```

  It goes after the last key, keeping the document's line endings and
  touching nothing else. The editor then **saves the document**. Before the
  first publish, the dialog says that it will do this.
- **Why it is saved automatically:** the identity is the only link to the
  article. Unsaved, it can be lost to a quit or a revert, and the next
  publish would make a second article *(design call)*. Pandoc and the
  preview ignore the key.
- **Why the frontmatter:** the id travels with the file. A rename, a move,
  sync to another Mac, or a collaborator's copy all keep it, so each
  republishes to the right place. The id is not a secret: every call on it
  checks that the article belongs to the caller.
- **A record in the app's data:** `<data>/hermes/articles.json`, one entry
  per article id. It holds:
  - the path last published from
  - the licence of the latest version
  - the version number and the `html_sha256` last sent
  - `url` and `version_url`
  - `published_at` and `updated_at`

  Written under one lock, the way `stylelibrary.go` writes
  `library.json`. Article details reads the previous licence from it, and
  Published status reads the rest.
- **Copy check.** At Publish…, if the record holds this id under a
  different path and a file still exists there with the same
  `halmos-article` id, the document is a copy. The dialog asks:
  - **Publish as a New Version of "<title>"**
  - **Publish as a New Article**, which replaces the id once it is
    published

  A path that no longer exists counts as a rename. The record takes the new
  path without asking.
- **Another Mac.** The id arrives in the file without a local record. The
  editor reads the article's state (`GET /articles/{id}`) to learn its
  version and address. The licence picker then starts with nothing
  selected (Article details).

### Building the article

`lib/publishBuild.ts` (new) builds from the current preview, after it has
finished rendering: citations formatted, charts and diagrams drawn. It
waits on the same signal Export HTML waits on. It returns the body HTML,
the images, the metadata (from Article details) and a size report.

**Body**
- Clone the sheet (never change the live one) and remove the title block:
  the page draws it from the metadata.
- Remove buttons, `.code-copy`, scripts, event and other active
  attributes, and `--math-fit`, as `buildStandaloneHTML` does. Factor that
  shared pass out of `htmlExport.ts` rather than copy it.
- Keep `id`s, so cross-references and footnotes work. Remove any `id`
  starting `hp-`, which cleaning would remove anyway.

**Images**
- Each distinct local image gets the key `images/<n>.<ext>`, the scheme
  conversion uses. Its `src` in the body becomes exactly that key, undoing
  the `/_hermes/image` route the preview uses.
- Images are read through `ReadExportImage`. A PNG, JPEG or GIF is sent as
  it is. An SVG is rasterised to PNG with `rasterise.ts`, as for Word.
- Remote and `data:` sources are left in place. Cleaning removes them, and
  Article details has already warned.

**Charts and diagrams**
- SVG stays inline in the body: the contract allows it, and it stays sharp.
- A chart drawn on a canvas is replaced by an `<img>` of its PNG, keyed
  `diagrams/<n>.png`, since cleaning keeps no canvas *(design call)*.

**References**
- The CSL-JSON entries of the keys the document cites, and only those, in
  citation order.

**Size report**
- The contract's limits, measured as they will be sent:
  - the HTML in UTF-8 bytes
  - the number of images
  - each image and all of them together, decoded
  - the whole request, with base64 and JSON overhead
- An overrun names the part to shrink (Article details shows it as an
  error).

### Sending

- `PortalService.Publish(req PublishRequest) (PublishResult,
  *PortalError)`:
  - `POST /articles` when the request has no article id.
  - `PUT /articles/{id}` with the `version` the editor knows of (and the
    change note, from Published status) when it has one.
- Go computes `html_sha256` over the HTML as sent, stores it in the record
  with the response, and returns the result.
- Requests go through `authedDo`, with the convert timeout. A 32 MiB body
  is uploaded in one request. The portal answers `408` if it does not arrive
  within 15 s, and the editor reports that as a slow connection.
- `PortalService.Unpublish(id)` is `DELETE /articles/{id}`.
  `PortalService.Article(id)` is `GET /articles/{id}`.
- `decodePortalError` gains `action_url` and `version`, carried on
  `PortalError` as `ActionURL` and `Version`. `ActionURL` is opened only
  through `OpenPortalURL`.
- Tokens stay in Go, as for export. The frontend sees the result and the
  error code only.

### Answers and what the editor says

| Answer | The dialog says | And offers |
|---|---|---|
| `201` / `200` | "Published" (or "Published version N") with the address | Open in Browser, Copy Link |
| `removed` not zero | Also: "Halmos Pub left out N parts of the document that its pages do not allow, so the page differs from the preview." | – |
| `403 handle_required` | A handle is the name in the article's address: 3 to 30 characters of a–z, 0–9 and hyphens, with a letter. It can change until the first publish and not after. | Choose a Handle (opens `action_url`), then Publish again |
| `403 terms_required` | Publishing needs the publishing terms accepted, and they may have changed since. | Read the Terms (opens `action_url`) |
| `403 publishing_suspended` | This account cannot publish at the moment. | Learn More (opens `action_url`) |
| `409 version_conflict` | Version N was published from another Mac on <date>. | Read the article, then: Publish as Version N+1, or Cancel |
| `403 taken_down` | Halmos Pub has taken this article down, so it cannot gain versions. | View the Notice (the `notice_url` from `GET`) |
| `404 not_found` on a version | This document's article is not on this account. Most likely the Mac is connected to a different account, or the document came from someone else. | Publish as a New Article (replaces the id), or Cancel |
| `429` | Too many publishes for now; try again in N minutes (from `Retry-After`). | – |
| `401`, network, `408` | As export says them, with `408` as "The connection was too slow to send the article." | – |
| `400`, `413`, others | "Halmos Pub refused the article" and the contract's fixed `reason` or `limit` word. These should not happen, since Article details checks first. | – |

### Unpublish

- File → Unpublish… on a document with a `halmos-article` id asks first:
  "Unpublish '<title>'? Its address will say 'Removed by its author'.
  Publishing again later restores it at the same address."
- On a document without an id, it says the document is not published.
- The id stays in the frontmatter, because publishing again is a new
  version at the same address (contract §2). The record takes the state
  `GET` returns.

### Guides

- A new `docs/publishing.md` guide: connecting, the handle, the details and
  checks, what the page shows, versions, unpublishing, and what the
  `halmos-article` line is and why to keep it.
- `docs/authoring.md` lists `halmos-article` with the other frontmatter
  keys.
- The tutorial is not changed for this item *(design call: publishing is a
  public act, and the tutorial's documents are practice)*.

### Tests

- Go:
  - the request bodies for POST and PUT, field for field against the
    contract, with no slug and with `version`
  - `decodePortalError` with `action_url` and `version`
  - the record store: write and read, the copy check, a rename, a
    concurrent write
  - `html_sha256` over the HTML as sent
  - `ActionURL` refused off-origin
- TS:
  - `publishBuild`: the title block removed; active attributes and `hp-`
    ids removed; ids kept; image keys and rewritten `src`; SVG rasterised;
    a canvas chart replaced by a PNG; remote images untouched; references
    only those cited; each size limit at its boundary
  - adding the id: a frontmatter with and without a trailing blank line,
    CRLF, and comments kept
- Svelte:
  - each row of the answers table shows its message and offer
  - a first publish adds the id and saves
  - Unpublish asks before sending
- By hand, before release, against the portal while it is still gated:
  - publish the renderer's test document, and check the page against the
    preview with `removed` at 0
  - publish a version
  - unpublish, and publish again
  - publish from a copy, and from a renamed file
  - the handle and terms pages

## Order and release

- The portal serves the contract, gated and unused, before this editor
  release. The editor switches it on, as the cross-repository rule
  requires.
- The cleaning allowlist is tested against the renderer's test document
  on the portal. Any renderer change in v1.2.0 that adds an element is
  sent there before release, or it is removed on publish.
- Build order in the editor:
  1. This item's Go side and `publishBuild`.
  2. The Publish dialog with Article details.
  3. Published status.
  4. The guide.

## Left to the builder

- The dialog's progress state while the request is in flight. Cancel is
  not offered once sending starts *(design call: a `POST` cut off may still
  have published, and the editor would never learn the id)*.
- How the build waits for the preview to settle, reusing Export HTML's
  wait.
- The exact wording, within the house style.
