# Article details before publishing

Roadmap: v1.2.0, "Article details before publishing" (added 2026-12-04).
Written 2026-12-10 from the roadmap note and the publishing contract
(`hermesportal/docs/api/publish.md`, agreed 2026-12-08), without a question
round. Calls made here that neither of those makes are marked
*(design call)*.

## Intent

Publishing puts a document on a public page that search engines index
and other people cite. Every version is kept at its own address, and a
mistake is fixed only by publishing a new version. So before anything is
sent, the author sees exactly what the article page will say about the
article (title, authors, abstract, licence, language) and what in the
document would look wrong on that page.

This item is the first step of the Publish command: the **details and
checks** the author confirms before the editor sends. Sending, the
article's identity, and what happens after are the "Publish an article"
item. The published state, versions and the change note shown in the list
of versions are the "Published status" item.

## Goals

1. Publish opens a dialog showing the metadata that will be sent, read from
   the frontmatter: title, authors (with ORCID where given), abstract,
   licence and language. What the dialog shows is what is sent, value for
   value.
2. Anything the portal would refuse is caught here and blocks Publish, with
   what to change and the line to change it on.
3. Anything that would publish but look wrong on the page is a warning. The
   author can still publish, and can jump to each cause in the document.
4. The licence is a deliberate choice, made before the first publish of
   each article and shown at every publish.

## Non-goals

- Editing the metadata in the dialog. The frontmatter is the source of
  truth, and the dialog sends the author there *(design call: one source
  of truth, and the next publish reads the same values)*. The licence is the
  one exception (below).
- Choosing the slug. The portal makes it from the title; if Publish an
  article offers a choice, it does so there.
- Showing the rendered article page. The preview already shows the body;
  the dialog shows what the page adds around it.
- Checking references against DOIs, or flagging citations of an earlier
  version of an article. Those are M1.4's reference check.
- Verifying an ORCID. The contract says it is not verified, and the page
  shows it as plain text.
- Topics. They are added to the metadata at M1.3.

## Anti-goals

- A dialog that shows one thing and sends another. Values are normalised
  (trimmed, plain text) before they are shown, not after.
- Changing the document without the author doing it.
- Warnings that cry wolf. A warning is raised only for what the reader
  would actually see wrong on the page. Something the page handles fine
  (an SVG image, which is rasterised) is not a warning.
- A refusal the editor could have predicted. The portal counts refused
  publishes against the author's rate limit, so the editor
  sends nothing it knows the portal will refuse.

## Current state

- `lib/frontmatter.ts` reads `title`, `author` (a string, a list, or maps
  with `name` and `affiliation`), `date` and `abstract`, with
  `abstractLine`. It has no `orcid`, `licence` or `lang`.
- Unknown citations are found by `unknownCitations` (`lib/citationKeys.ts`)
  and listed by `UnknownCitations.svelte`, where each entry jumps to its
  line.
- The renderer reports cross-references with no target and duplicate
  labels (`crossrefs.missing`, `crossrefs.duplicates` in
  `lib/renderer.ts`).
- Failures in the preview are marked by class: `.chart-error`,
  `.mermaid-error`, `.katex-error`, `.cite-error`, `.crossref-error`.
- `PortalService.ReadExportImage` reads a local image and reports
  `not_found`, `too_large` or `unreadable`. `lib/exportRequest.ts` plans
  and checks images against the conversion limits.
- Charts take their data inline only (`lib/charts.ts` refuses URLs), so a
  chart has no data file that can go missing. The roadmap's "a chart whose
  data file is absent" becomes "a chart that does not draw": a
  `.chart-error`, which covers bad data as well as a bad spec.
- Nothing about publishing exists in the editor yet.

## Design

### Where it sits

Publish (owned by Publish an article) first builds the article from the
current render, exactly as it will be sent: body HTML, image list and
metadata. Then it opens the **Publish dialog** on that build. The dialog
has two sections, **Details** and **Checks**, and one primary button:
**Publish**, or **Publish Version N** when the article exists. Cancel sends
nothing. The checks run on the build itself, not on a second parse, so a
check cannot disagree with what is sent.

If the document changes while the dialog is open, the dialog rebuilds
and shows the new values. It never sends a stale build *(design call)*.

### Details

Each value is shown as it will appear on the page. Under it is the
frontmatter key it came from, with a link that jumps to its line.

| Shown | From the frontmatter | Sent as | Rules (contract) |
|---|---|---|---|
| Title | `title` | `metadata.title` | Required; plain text; at most 300 code points |
| Authors | `author`: a name, a list, or maps with `name`, `affiliation`, `orcid` | `metadata.authors` | 1 to 50; `name` at most 200 code points; `orcid` optional, `0000-0000-0000-000X` with a valid check digit |
| Abstract | `abstract` | `metadata.abstract` | Optional; plain text, paragraphs separated by a blank line; at most 3,000 code points |
| Licence | `licence` (or `license`), else the dialog's choice | `metadata.licence` | Required; one of the eight ids |
| Language | `lang` | `metadata.lang` | Optional BCP 47 tag, at most 35 bytes; `en` when absent |

- **Plain text.** The title and abstract may hold Markdown. They are sent
  as the text a reader sees: emphasis and links lose their markup, and
  inline maths keeps its TeX between `$` *(design call: the page draws
  these as text, and TeX is what a reader of maths recognises)*. The dialog
  shows that text, so an author who sees `$\alpha$` knows the page will
  show it too.
- **Affiliation** is read but not sent, because the contract has no field
  for it. The dialog shows each author's affiliation greyed out, with "Not
  shown on Halmos Pub yet" *(design call: say so, rather than silently drop
  what the author wrote)*. Adding it is a contract change, which only gains
  fields.
- **ORCID** is a new optional `orcid` key in an author map, the shape
  Quarto uses. Accepted forms: the bare 16 characters with hyphens, or
  `https://orcid.org/` in front, which is stripped before sending. Pandoc's
  Word and LaTeX export ignores the key, and so does the preview's title
  block.
- **Licence.** The frontmatter's `licence:` (or `license:`), when it names
  a known id, decides it. The dialog then shows it as fixed, "Set in the
  document". Otherwise the dialog shows a picker:
  - **First publish:** nothing is selected until the author picks one, so
    the choice is always deliberate.
  - **Later versions:** the licence the previous version was published
    with is selected, kept by Publish an article with the article's
    identity.
  - **Each licence** shows its plain-English name and one line on what
    readers may do, for example "CC BY 4.0: anyone may share and adapt it,
    with credit". There is a link to the licence's own page, opened in the
    browser.
  - **No guessed default** *(design call)*. The editor does not pick a
    licence for the author, and does not write the choice into the
    document. A `licence:` value that is not one of the ids is an error
    naming the ids.
- **Language** is Pandoc's `lang` key. A value that is not a well-formed
  BCP 47 tag is an error. The value is checked for well-formedness only,
  not against the language registry.
- **Date** is not sent: the page shows the publish date. The dialog says
  so under the title when the frontmatter has a `date` *(design call)*.

### Checks

Two levels. Each entry names the cause and its line, and jumps there the
way `UnknownCitations` does. The dialog stays open while the author fixes
things, and the checks rebuild.

**Errors: Publish is disabled until they are fixed**
- No title; title too long.
- No author; more than 50; a name too long; an ORCID that is malformed or
  fails its check digit.
- Abstract too long.
- No licence chosen; a `licence:` value that is not an id; a `lang:`
  value that is not a tag.
- An image the article needs that cannot be sent: `too_large`,
  `unreadable`, or a type the portal refuses. The size limits (8 MiB of
  HTML, 50 images, 8 MiB each, 16 MiB of images, 32 MiB in all) are
  measured by Publish an article's builder and reported here as errors,
  naming the part to shrink.
- The document is unsaved and has never been saved. Images and the
  bibliography resolve against the document's folder, so an unsaved
  document cannot publish them *(design call)*.

**Warnings: Publish stays enabled**
- **Citations that do not resolve.** Keys not in the bibliography, or a
  bibliography that is named but did not load. The page would show the
  key in place of the citation.
- **Missing images.** A local image that is `not_found`. The page would
  drop it and keep its caption.
- **Remote images.** An `http(s)` image source. Cleaning removes any image
  that is not sent as a file, so it would not appear. The fix is to save
  the image beside the document.
- **Charts and diagrams that do not draw.** A `.chart-error` or
  `.mermaid-error` in the build.
- **Maths that does not typeset.** A `.katex-error`.
- **Cross-references with no target, and duplicate labels.**

Each warning group shows a count and expands to its entries. When there
are no warnings, the section says "Nothing to fix" in one line.

### Where the code goes

- `lib/frontmatter.ts`: read `orcid` per author, `licence`/`license` and
  `lang`.
- `lib/articleDetails.ts` (new, no DOM): from the frontmatter, it returns
  the metadata to send, the values to show, and the errors with their lines.
  It also holds the licence list, the ORCID check digit (ISO 7064 MOD 11-2)
  and the BCP 47 shape check.
- `lib/articleChecks.ts` (new): from the build (the rendered body, the
  image results and the renderer's crossref report) and the unknown
  citations, it returns the warnings and the image and size errors.
- `PublishDialog.svelte` (new), on `Dialog.svelte`. Its jump to a line
  reuses the editor's existing jump.
- Go: nothing new for this item. Images are read through the same
  `ReadExportImage` path, or its publish equivalent in Publish an article.
- `docs/authoring.md` documents the new keys (`licence`, `lang`, an
  author's `orcid`), and the publishing guide written with Publish an
  article explains the dialog.

### Tests

- `articleDetails`: every contract limit at its boundary and one past it
  (counted in code points, not UTF-16 units); author shapes (string, list,
  map with and without `orcid`); ORCID check digit, including the `X`
  digit and the `https://orcid.org/` form; `licence` and `license`; an
  unknown id; `lang` accepted and refused; Markdown in the title and
  abstract reduced to the text shown; affiliation kept for display and
  absent from the metadata.
- `articleChecks`: one fixture document with each warning, and one with
  none; image results mapped to an error or a warning as above.
- `PublishDialog`: Publish is disabled while any error stands, enabled with
  only warnings, and sends exactly the metadata shown. Jumping to a line
  closes nothing. A document change rebuilds the dialog.

## Depends on

- **Publish an article** builds the article and sends it, decides where
  the article's identity (and with it the previous version's licence) is
  kept, and owns the command. This item is built with it or after it. Its
  plan should be written once that item's design settles the build step.
- **Published status** shows the version state and owns the change note.
  When the article exists, the change-note field sits in this dialog,
  under Details.

## Left to the builder

- The dialog's layout and wording within the house style (`style.css`,
  `Dialog.svelte`).
- The one-line summary for each licence, kept accurate to the licence's
  own deed.
- Whether the plain-text reduction of the title and abstract reuses the
  renderer's inline pass or a smaller walk over markdown-it's tokens, as
  long as the dialog shows the result.
