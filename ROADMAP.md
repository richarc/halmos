# Halmos Roadmap

Halmos is a desktop editor for writing academic papers in markdown, with LaTeX
math and Vega-Lite charts rendered live and exported to PDF. Releases follow
[Semantic Versioning](https://semver.org). This file lists planned and
in-progress work only; [CHANGELOG.md](CHANGELOG.md) records what has shipped,
and git history holds the earlier versions of this file with the design notes
for each release.

## Direction

The product direction, agreed 2026-10-12, and the order of releases are set
in the Halmos product roadmap, which also covers the hosted back end at
halmoseditor.com. Its milestones are named after the editor releases here:
M1.1 is v1.1.0. Each release section below opens with the milestone it
serves, and lists the editor's own work for it. AI in Halmos removes
routine work but does not write the paper. Redirected 2026-12-04: from
v1.2.0 the editor publishes a document to the web as an article, on a
publishing site for academic and technical writing; the releases below
were reordered around that.

## v1.2.0 — Publish to the web

Serves: M1.2

Publish a document from the editor as an article on the web: a public page
under the author's own handle, with its equations, figures, charts and
reference list as the preview shows them. Was "Citations and equations
right" until 2026-12-04; that work is in v1.4.0 and "Later" below.

Not released on its own (decided 2026-12-23): what is built here ships in
v1.3.0, and is tested against the test instance until then. This section
stays until v1.3.0 is released.

- [x] **Publish an article.** A **Publish** command sends the open
      document to the Halmos publishing site, where it becomes a public
      page under the author's profile. It needs Connect. Republishing
      updates the same address; the user can unpublish. The contract
      change comes first, and the site serves it before this release.
      Contract agreed 2026-12-08: the editor adds up a publish before
      sending it (32 MiB in all, 8 MiB of HTML) and says which part to
      shrink. From 2026-12-08 the site serves the handle page: a publish
      answered `handle_required` opens its `action_url`, and the editor
      can say before it opens what a handle is (3 to 30 of `a-z`, `0-9`
      and `-`, with a letter, as `docs/api/publish.md` gives it).
      From 2026-12-10 the site serves the publish API, behind a switch
      that is turned on with this release. The site removes Mermaid's
      `<style>` from a diagram, and a flowchart's boxes then draw black
      over their labels: the editor writes the styles it needs (fill,
      stroke, label colour) onto the elements before sending.
      Contract addition 2026-12-10 (`docs/api/publish.md` §1): a slug
      the portal makes from the title never answers `slug_taken`, it
      gains `-2`, `-3`, …; a slug the editor sends that is a reserved
      word is `400 invalid_request`, `reason: slug`, and the editor says
      so before sending, from the list in §1.
      Added 2026-10-28 as "Publish a document to share it", a link to
      send to colleagues; redirected 2026-12-04 to public articles and
      moved here from v1.4.0.
      Decided 2026-12-07: the editor sends the rendered preview as HTML,
      without its title block, with its images as files and the
      article's details (title, authors, abstract, licence, cited
      references) as structured data.
      Designed 2026-12-10 (spec `2026-12-10-publish-article`): File →
      Publish… and Unpublish…, no shortcut; the article's id is written
      into the frontmatter as `halmos-article` after the first publish,
      and the document saved; a record in the app's data catches a copy
      publishing over the original. Built and checked by hand
      2026-12-12; images the document links to on the web are
      downloaded and sent with the article. Added and checked by hand
      2026-12-13: a Publish… button in the toolbar, left of Export PDF…
      (a plain button, not a menu: Article Status is in the status bar,
      Unpublish stays in the File menu), and a choice in the dialog to
      leave the contents list out of the article, since the site shows
      an outline beside it.
- [x] **Article details before publishing.** Title, authors and abstract
      are read from the frontmatter and shown for the author to confirm,
      with the licence the article is published under. Publishing warns
      about what would look wrong on the page: citations that do not
      resolve, missing images, a chart whose data file is absent. Added
      2026-12-04. Designed 2026-12-10 (spec `2026-12-10-article-details`):
      values are fixed in the frontmatter (new keys `licence`, `lang` and
      an author's `orcid`), the licence picked when it is not; errors
      block, warnings jump to their line; charts take inline data only,
      so "a chart that does not draw" stands for the absent data file.
      Built and checked by hand 2026-12-12; when Publish is disabled,
      the dialog says why beside the buttons.
- [x] **Published status.** The editor shows that a document is
      published, its address, and whether the document has changed since
      it was last published. Each publish after the first is a new
      version of the article, with an optional note on what changed;
      the editor shows which version is live, and when the site has
      taken an article or a version down, what it says about why. Added
      2026-12-04. Designed 2026-12-12 (spec `2026-12-12-published-status`),
      built and checked by hand 2026-12-13: the status bar and File →
      Article Status…; "edited since" compares the text only, not image
      files or the bibliography.

## v1.3.0 — Profiles and discovery

Serves: M1.3

The site gains full profiles, topics, search and following. The editor
gains its first AI features, which call an AI provider with the user's own
API key (added 2026-12-13). Every AI result is shown before it is inserted,
and nothing is written into the document without the user accepting it. Was "Knowing what to cite" until 2026-12-04; that work is
in "Later" below.

Next, as of 2027-01-02: "AI help in the chart builder", the last feature
left to build here. It has no spec yet, so it starts with the design,
including the A2UI comparison the item asks for.

- [x] **Topics at publish time.** The author picks the topics an article
      is listed under, from the site's list, and can add keywords of
      their own, which show on the article and count in the site's
      search. Added 2026-12-04; keywords added 2026-12-25. Designed
      2026-12-26 (spec `2026-12-26-topics-at-publish`): up to 3 topics,
      picked in the Publish dialog and not written into the document; a
      new version starts with the article's own, and waits if they cannot
      be loaded. Keywords are a frontmatter key, `keywords`. Built and
      checked by hand 2026-12-26.
- [x] **My articles.** Account… lists the account's published articles,
      each with its address and whether the local document has changed,
      and links to the author's profile. Added 2026-12-04. Designed and
      built 2026-12-26 (spec `2026-12-26-my-articles`); it also opens an
      article's document. Checked by hand 2026-12-26.
- [x] **API keys for AI providers.** The user stores an API key for one of
      Anthropic, OpenAI and Google Gemini, one at a time, and the AI
      features below use it. With no key, they say what is needed and open the place
      to add one. Keys go in the system's secure store (the Keychain on the
      Mac, as the account's sign-in does), never in the settings file, the
      document or a log, and are sent only to their own provider, from Go
      and not the webview. A key is checked before it is saved, and
      can be replaced and removed. A button in the chart and table builders
      turns on AI mode, asks for the key the first time and offers to make
      AI mode the default; Halmos picks the model. Designed 2026-12-21
      (`docs/superpowers/specs/2026-12-21-ai-provider-keys-design.md`). It
      is shown to users with the first AI feature, not before. Added
      2026-12-13.
      Built, and checked by hand 2026-12-24. Shown in every build from
      2026-12-25, with LaTeX from a prompt, which also opens the key dialog
      again when a provider no longer accepts the key. The chart and table
      builders show no AI button until they have AI help.
- [x] **LaTeX from a prompt.** The user describes a formula, or gives a
      hint of one, and gets properly formed LaTeX at the cursor, shown
      rendered before it is inserted. A result KaTeX cannot parse is never
      inserted as if it were right. Needs "API keys for AI providers".
      *Moved from "Later" on 2026-12-13*, where it had no release.
      Built 2026-12-25 as Insert → Equation…
      (`docs/superpowers/specs/2026-12-25-insert-equation-design.md`,
      guide `docs/ai-equations.md`): describe, choose a form, correct in
      words or by hand, insert. Before the release, the equation list is run
      by hand against all three providers and Craig judges the results.
- [ ] **AI help in the chart builder.** AI helps put the user's data into
      the shape a chart needs and builds a suitable chart from it, as a
      Vega-Lite spec that opens in the existing chart builder (`readSpec`)
      for editing. If the builder cannot model the spec, say so instead of
      inserting it unseen. Reshaping must not change or invent values: the
      user sees the data before and after. Needs "API keys for AI
      providers". To explore at planning: [A2UI](https://a2ui.org/), a
      format in which the AI describes controls and the app draws them from
      a fixed catalogue of its own, to show the right controls for choosing
      the Vega-Lite elements. Compare it with having the AI fill in the
      builder's existing controls.
      *Was "Chart from a prompt" in "Later"; moved and widened on
      2026-12-13.*
- [x] **Prompt-injection safety.** An opened document must not be able to
      instruct the AI, or reach the stored API keys. Document text and data
      go into a prompt strictly as data, and what comes back is treated as
      untrusted. Prerequisite: the Content-Security-Policy item in the
      backlog, which is settled and built as part of this one. Ships with
      the first AI feature, not after it.
      The spec is
      `docs/superpowers/specs/2026-12-24-prompt-injection-safety-design.md`.
      Its file and link hardening and, with LaTeX from a prompt, its AI
      rules are built (2026-12-25). The rules hold for every later AI
      feature.
      *Moved from "Later" on 2026-12-13.*
- [x] **AI-use record.** Every AI result that is inserted is recorded
      automatically: the author's words, model and version, what the model
      gave and what was inserted, so that edits show. A cancelled request
      is not recorded (reworded 2026-12-25; it was "every Halmos AI action").
      Use that is not recorded cannot be recovered later, so this ships
      with the first AI feature.
      - Kept beside the document in plain text (for example
        `paper.ai.json`), not in the frontmatter, so it goes into git and
        to co-authors with the paper. It never holds an API key.
      - Each entry is anchored to its section and a hash of the inserted
        text, so Halmos can tell whether that text survives, was rewritten
        or was deleted.
      - The user can edit the record, so it is not tamper-proof evidence,
        and Halmos never says it is.
      *Split from "AI-use record and disclosure statement" in "Later" on
      2026-12-13*; the statement and the logging of other tools stay there.
      Built 2026-12-25 with LaTeX from a prompt. The entries hold what is
      needed to check whether the text survives; the check itself comes with
      the statement.
- [ ] **Release v1.3.0**, once the items above are done and the site
      serves them. Added 2026-12-04. From 2026-12-23 it also releases
      v1.2.0's publish work, which has no release of its own; the release
      notes cover both. Before it, run the equation list by hand against
      all three AI providers and judge the results (see "LaTeX from a
      prompt").

## v1.4.0 — References as the network

Serves: M1.4

Getting a reference right (DOI lookup, reference check, `@cite` search),
through the hosted service the editor connects to from v1.1.0, and citing
an article published with Halmos in one step. Was "Charts, tables and
sharing" until 2026-12-04; charts and tables are in "Later" below, and
publishing is v1.2.0.

- [ ] **DOI lookup.** Paste a DOI or article URL and get a `.bib` entry added
      to the document's bibliography (Crossref).
      *Moved to v1.2.0 on 2026-11-01, and to v1.4.0 on 2026-12-04.*
- [ ] **Reference check.** Flags duplicate entries, missing fields, and
      retracted papers (Retraction Watch data in Crossref).
      Also offered before publishing an article.
      *Moved to v1.2.0 on 2026-11-01, and to v1.4.0 on 2026-12-04.*
- [ ] **Find a reference by describing it (`@cite` search).** Type a
      description instead of a key, such as `[@cite transformer attention
      Vaswani]` or `[@cite "double descent in deep learning"]`, and get a
      short list of matching papers from scholarly catalogues (OpenAlex,
      Semantic Scholar, Crossref), each with its title, authors, year,
      venue and DOI. The user picks one; its BibTeX is added to the
      document's `.bib` (not added again if the DOI is already there) and
      the `@key` replaces the search at the cursor. Built first as a plain
      catalogue search with no AI; a later release adds AI to build the search and rank what comes back. Every result is a
      record the catalogue returned, never an entry Halmos wrote. Shares
      the DOI lookup's route to a `.bib` entry (v1.4.0). Decide the trigger
      in the spec: typed `@cite` in the editor, an Insert menu item and a
      palette command. Added 2026-10-31 in v1.3.0; moved to v1.2.0 the same day,
      and to v1.4.0 on 2026-12-04.
- [ ] **Cite a Halmos article.** Paste the address of an article on the
      publishing site and get its `.bib` entry, by the DOI lookup's
      route. The published article then links to the one it cites. The
      address of one version cites that version; the reference check
      warns when a cited version has been superseded. Added
      2026-12-04.
- [ ] **Release v1.4.0**, once the items above are done and the hosted
      service serves them. Added 2026-12-04.

## v1.5.0 — Windows

Serves: M1.5

The Windows version, and auto-update on the Mac and Windows, built once
the publishing work is done, so one
client is built and tested while that work changes. Moved from v1.1.0 on
2026-12-04.

- [ ] **Windows and Linux versions.** Moved here on 2026-10-18 from the
      backlog and v1.0.0. Many users are on Windows. The paths, menus and
      print behaviour are currently macOS-focused.
      PDF export, from a review on 2026-10-30: on Windows the app runs in
      WebView2, which is Chromium, so Export PDF needs its own route there
      (WebView2's print to PDF, or Chromium's own PDF printing through it).
      Chromium is the better printer: confirm in a spike whether it gives
      running headers and footers with page numbers, bookmarks from the
      headings, tagged PDF and CSS page-margin boxes. `pdfstamp_darwin.go`
      is PDFKit and does not port, so move the header and footer drawing
      into shared Go (pdfcpu, as the v1.0.0 bookmarks step does), leaving
      each platform only to render the preview to a PDF at the paper size.
      The same document will break pages differently on Mac and Windows
      (different fonts and line breaking; New York is macOS-only), while
      each PDF still matches its own preview; say so in the docs. Only a
      separate typesetter such as Typst would make the two identical, at the
      cost of the PDF no longer matching the preview.
      *Moved to v1.1.0 on 2026-11-01, and to v1.5.0 on 2026-12-04.* Windows
      is the requirement; Linux
      ships with it only if it costs little more, otherwise it follows.

- [ ] **Auto-update.** Moved from v1.0.0 on 2026-10-18. Without
      something like Sparkle, everyone who downloads a release stays on it
      until they think to check. Tolerable at first; the main complaint later.
      One constraint to note now: Sparkle validates that an update is signed by
      the same team, so if the Developer ID ever changes — an individual
      enrolment becoming an organization one, say — that needs a transitional
      release. Cheapest while there are few users.
      *Status 2026-10-11*: since v0.10.0 Halmos checks a feed
      (`updates/latest.json`) and tells the user a newer version exists, but
      downloading and installing it is still manual.
      *Moved to v1.1.0 on 2026-11-01*: with the Windows version, which needs
      its own update route. *Moved to v1.5.0 on 2026-12-05*: with the
      Windows version again, so the Mac and Windows get it together.
- [ ] **Release v1.5.0**, once the items above are done. Added
      2026-12-04.

## Later — AI help with equations, citations, charts and tables

Not scheduled. These were v1.2.0 to v1.4.0 until 2026-12-04, when
publishing came first; they get a release number when they are scheduled,
after v1.5.0. Every AI result is shown before it is inserted, and nothing
is written into the document without the user accepting it. The AI only
ever cites what is in the user's `.bib` file or Zotero library, or a real
record the user finds and picks from a scholarly catalogue, so it cannot
invent a reference.

- [ ] **AI-use disclosure statement.** Many publishers now ask
      authors to declare generative AI use: the tool and version, what it
      was used for, and where in the paper. Authors piece this together
      from memory at submission, and the wording rules differ by journal,
      the same shape of problem as citation styles. Expanded 2026-10-24:
      - Built on the AI-use record (v1.3.0), which covers Halmos's own AI
        actions. This widens it to all AI use: a "Log AI use" entry covers
        tools used elsewhere (a chat assistant for language editing, a
        translator, a coding assistant); an optional "Was this
        AI-generated?" prompt after a large paste, off by default.
      - The statement describes the paper as submitted, not every draft,
        from what the record says survives.
      - Disclosure styles, like citation styles: a template per journal or
        publisher policy saying what to state, in what words and where
        (methods, acknowledgements or a declaration section). Halmos drafts
        the statement from the record; the user edits it and inserts it as
        ordinary markdown, so it exports with the rest. A plain default
        covers journals with no template.
      - An optional report listing every entry (date, tool, purpose,
        section, survived or not), for a co-author, supervisor or editor.
      Open: manual logging and the statement need no AI back end, so they could ship before the AI features; which publishers' policies to template
      first; whether the paste prompt helps or nags. Check each publisher's
      current policy wording before writing its template.
      *Moved to v1.2.0 on 2026-11-01*: with the first AI feature. Templates
      for universities' AI-use declarations in assignments come before
      publishers' ones.
- [ ] **AI usage meter.** Added 2026-10-31. The editor shows the
      account's AI use (Account… and beside the AI commands), warns before
      it runs out, and when it has, says so and links to the account page
      on the portal. The portal reports the usage; the editor holds no
      limits or prices of its own.
      *Moved to v1.2.0 on 2026-11-01*: with the first AI feature.
- [ ] **Uncited-claim check.** Point out statements that look like they
      need a citation. Suggests, never writes.
      *Moved to v1.3.0 on 2026-11-01*: first in this release.
- [ ] **Suggest references for the text at the cursor** from the user's
      library: the highlighted text if there is a selection, otherwise the
      sentence or paragraph around the cursor. Each suggestion comes with the
      reason it fits. The user chooses what to insert.
- [ ] **`@cite` search ranked by AI.** The v1.4.0 search, with the AI
      turning the description into a better search and ranking what comes
      back. Results stay records the catalogue returned, never an entry the
      AI wrote. Added 2026-10-31.
- [ ] **Search the PDFs in the user's Zotero library** to find where a
      source supports a claim. Decide whether the index is built locally or
      on the server; unpublished work and licensed PDFs argue for local.
- [ ] **Diagram from a prompt.** Describe the diagram (a flowchart, a
      sequence, a state machine, a class or entity diagram); the result is
      a ` ```mermaid ` fence, shown rendered with its source, editable,
      before it is inserted. If Mermaid cannot parse it, say so instead of
      inserting it. Like AI help in the chart builder (v1.3.0), it writes the source the
      editor already renders, so the diagram stays editable by hand.
      *Added 2026-11-01.*
- [ ] **AI help in the table builder.** AI mode in Insert table, with the
      user's own key, as in the chart builder (v1.3.0). What it does is not
      designed yet; "Table from pasted text" below may be part of it. Needs
      "API keys for AI providers". *Added 2026-12-21.*
- [ ] **Table from pasted text** (a copied spreadsheet range, a PDF table),
      opened in the table builder.
      *Moved to v1.4.0 on 2026-11-01*: after the citation work.

## Backlog (unscheduled)

Ideas noted along the way, not yet committed to a release:

- **Contributor licence agreement** before accepting outside pull
  requests. Moved out of v1.1.0 and deferred indefinitely on 2026-12-06.
  Today every commit is the author's, so the licence of future versions
  can still be changed; outside contributions without an agreement would
  remove that option.
- **Move the portal and style catalogue code into `internal/`.** Left over
  from the pre-1.0 clean-up (v1.0.0): their tests share stand-ins with the
  main package, so choose how to split those first. Noted 2026-11-03.
- **Pointer, captions and waits in demo mode.** For recording demos and
  training videos with `HERMES_DEMO` scripts. Noted 2027-01-01.
  - `move` and `click`: a visible pointer that travels to a control and
    clicks it, so a viewer sees what was used. Today a chart appears with
    nothing shown being clicked.
  - `caption`: text shown over the window while the script runs.
  - `wait`: go on once something has appeared, instead of after a fixed
    `pause`.
  - The macOS menu bar, file panels and Zotero's picker stay out of a
    script's reach.
  - Wails' built-in MCP server was looked at for this and not chosen: it
    does not record, an agent's timing varies between takes, and the
    page's Content-Security-Policy blocks the address it sends results to.
    It could still help with testing and drafting scripts, in a
    development build only.
- **A Problem set starter** in the New dialog: numbered questions, each
  with a worked answer under it. Noted 2026-11-01.
- **Check Dirac notation.** Confirm that `\ket`, `\bra` and `\braket`
  render well in the preview and in every export. Noted 2026-11-01.
- **Quantum circuit diagrams.** What `quantikz` does in LaTeX; Mermaid does
  not draw circuits. Investigate a circuit builder like the chart builder.
  Noted 2026-11-01.
- **Try Pele as the diagram renderer.** Pele (`pele`, MIT, from the
  Obsidian team) reads Mermaid 12.1 syntax and draws SVG with no
  dependencies: about 230 KB against Mermaid's 1.6 MB, and well under a
  millisecond a diagram. It would make diagrams appear at once, shrink
  Quick Look's single script (8.4 MB, mostly Mermaid), and drop the
  Mermaid 12 settings `lib/mermaid.ts` pins. The swap is one function,
  `renderMermaid`, whose SVG the HTML and Word exports already use. Not
  before 1.0: it was four weeks old with 23 releases when noted, against
  the 1.0 dependency hold, and it draws with its own layout and look, so
  every existing diagram would change. Compare both renderers on the
  diagrams in `docs/` first; Quick Look could move before the app.
  Noted 2026-11-01.
- **Word export keeps working citations**, so co-authors can edit the
  `.docx` without breaking references. Moved from v1.1.0 on 2026-10-31:
  it matters most once review is a loop (review import, below), and
  it invites co-authors to treat the Word file as the master copy.
  *Moved to the backlog on 2026-11-01.*
- **Import review changes from a returned Word document.** Added
  2026-10-31. Word export is mostly a hand-off, and the common loop is
  a supervisor or co-author returning the `.docx` with tracked changes
  and comments, which the author now copies into the Markdown by hand.
  Import the returned file and show its tracked changes and comments as
  suggestions against the Markdown, one paragraph at a time, beside the
  source; the user accepts or rejects each, and the Markdown stays the
  master copy. It works because Halmos knows what it exported: keep a
  snapshot of the text each export sent, have the portal convert the
  returned file with Pandoc keeping tracked changes and comments,
  compare paragraph by paragraph against the snapshot, and map each
  change back to its source lines. Only prose changes are offered:
  citations, charts, cross-references, labels and frontmatter are never
  re-imported from Word. It needs Connect; the
  contract change comes first, and the portal serves it before this
  release. Open at planning: where the snapshot is kept (beside the
  document, or in the app's data folder keyed by document), what
  happens when the Markdown changed after the export, how a change that
  spans paragraphs or touches a citation is shown, and whether comments
  can be kept as Markdown comments.
  *Moved to the backlog on 2026-11-01.*
- **A release workflow.** CI arrived on 2026-08-23 — `ci.yml` runs the
  frontend suite and audit on Linux and the Go suite, build and
  govulncheck on macOS, and `codeql.yml` alongside it — but nothing
  releases. Do the first release by hand so the steps are understood, then
  move `wails3 task release` into a tag-triggered workflow. *Status
  2026-10-11*: every release from v0.9.0 to v0.11.4 has been cut by hand
  with `wails3 task release`, so the manual steps are understood; the
  workflow is what remains. That needs the
  Developer ID certificate and an App Store Connect API key as repository
  secrets, which is the part worth getting right rather than fast: a
  leaked signing identity is not revocable in any comfortable way. The
  API key matters more than convenience here — unlike an app-specific
  password it is not tied to a personal Apple ID, and it can be revoked
  on its own.
  *Status 2026-10-18*: the workflow exists (`release.yml`): a `v*` tag
  produces a notarized draft release. Tick this when a real release has
  gone through it. It notarizes with the Apple ID and an app-specific
  password for now, by choice; `release` already accepts an API key, and
  switching is a change to the workflow's build step. Parked the same
  day: the workflow is disabled on GitHub and releases are still cut by
  hand until the secrets are set up.
  *Moved to the Backlog 2026-10-31*: not needed for 1.0. Its one gain over
  the hand release is a build of exactly the tagged commit, which the
  pre-1.0 clean-up gets by making `release` refuse a working tree that is
  not clean or not at the tag. The cost it would add is the signing
  identity held as GitHub secrets. The workflow stays in the repository,
  disabled.
- **More reference formatting options.** Follows the v0.16.0 author-list
  keys (2026-10-29), same mechanism. Candidates from the CSL
  specification: `and` ("and" versus "&"), `initialize-with` and
  `initialize` (initials and their punctuation), `name-as-sort-order`
  ("Smith, J." order), `delimiter-precedes-last` (the serial comma),
  `page-range-format`, and the `disambiguate-…` options (how two "Smith
  2020" citations are told apart). Ask users which they need first.
- **Numbered headings and section references.** Split from the v0.15.0
  cross-references (2026-10-25). Decide whether headings are numbered
  (per document, in frontmatter), the format ("3", "3.2", "3.2.1") and
  its style in the preview and PDF, then add `{#sec:id}` labels and
  `@sec:id` references with the same pick-from-a-list completion. The
  citation parser already treats `sec:` keys as references. Pandoc's
  `numberSections` and pandoc-crossref's `sec:` labels carry it into Word
  and LaTeX, which needs a portal check.
- **Charts and diagrams as figures in LaTeX export.** Today Vega-Lite and
  Mermaid blocks reach the `.tex` as code, so they are not figures there
  and a cross-reference to one does not resolve (found designing the
  v0.15.0 cross-references, 2026-10-25). Word already gets them as PNG
  images (`lib/exportDiagrams.ts`). Explore sending LaTeX the same images,
  or PDF/SVG for sharp print, and what the portal needs to bundle image
  files with the `.tex` (a zip, or images embedded some other way).
- **Sync scrolling stutters on large, complex documents.** With Sync
  Scrolling off the editor scrolls smoothly; with it on, a long document
  full of charts and maths is jumpy (reported 2026-10-25). The preview had
  moved in whole source lines, so a wrapped paragraph held it still and
  then jumped; that is fixed (`lineAtHeight`). What remains is not in
  script: timed in a dev build, each sync took a median 1 ms (max 6 ms) at
  60 a second, with no anchor re-measuring, nearly all of it in setting the
  preview's `scrollTop`. The likely cost is WebKit painting the newly
  exposed preview on the main thread, since the preview is scrolled from
  script while the editor scrolls on WebKit's scrolling thread. Not yet
  confirmed: the one Timelines recording had Screenshots on, which
  dominated every frame. Next: record with Screenshots off, Sync Scrolling
  on and off, and read the Layout & Rendering track (see the
  `web-inspector` skill). Possible fixes depend on that: composited layers
  for charts and formulas, or easing the preview toward its target rather
  than setting it each frame.
- From the Markdown-books review (2026-10-23):
  - ePub export. Pandoc produces it with little extra work, so it would
    be a fourth format on the portal's existing conversion endpoint.
    Matters less for papers than for books; schedule it if users ask.
  - Not adopted, with reasons: one file per chapter (the file-tree
    decision below still stands; Halmos is for papers), hosting documents
    online (out of scope, see v1.0.0), and MyST-style `{note}` blocks
    (Halmos's GitHub-style alerts travel better).
- From the pre-1.0 review (2026-10-23), deferred with reasons:
  - Split `App.svelte` (1,945 lines at the review, 3,018 on 2026-12-25,
    after the publish dialogs; the guard against acting while a dialog is
    open was copied 18 times at the review).
  - Split `DocumentService` (37 methods over 9 concerns). A refactor, no
    defect. On 2027-01-01 the project layout was compared with the Wails 3
    project structure guide: it matches, no refactoring is needed, and
    this split and the move into `internal/` above were left as they are.
  - A diagnostics log, so a user can send one with a support request.
    Plan it with the Windows version in v1.5.0.
  - Type the Go → JS events and pin the remaining Go/TS constants with
    tests, as the existing ones are.
  - Editing a citation reformats every citation (186 ms at 200); use
    citeproc's incremental update.
  - Each preview update re-parses all the rendered HTML (29 of 38 ms on a
    50-page paper); re-parse only changed blocks.
  - The startup bundle grew 25% since v0.4: KaTeX is bundled twice and
    the `.bib` parser loads before it is needed.
  - Clear the render timing measures, which grow by a few MB an hour.
  - Tighten Quick Look's offline rules.

- Revisit Vite 8 once the upstream Rolldown lone-surrogate bug is fixed
  (v0.1 pinned Vite 7 to keep KaTeX's lexer intact).
- File a Wails issue for the hardcoded landscape print orientation (their
  code carries a TODO inviting a config option; Halmos ships its own print
  path meanwhile).
- The chart hydrator runs twice on first open. The document renders once
  immediately and again when the bibliography loads, so the first hydrate
  pass is abandoned by the generation guard part-way through its embeds and
  the second does them over — every first-open `hermes:hydrate-charts`
  reading is one large entry followed by a 170–200 ms one (seen 2026-09-05
  during the v0.11 A/B). Correct, but wasted work. Either delay the first
  render until the formatter is known, or let the second pass adopt the
  first's finished embeds instead of starting from the placeholders.
- Security hardening for third-party documents. The app page has had a
  Content-Security-Policy since 2026-10-23 (`frontend/src/lib/csp.ts`): only the
  app's own scripts run, and the page sends requests only to the app itself,
  so a chart's remote data is not fetched. Images may still load from anywhere,
  on purpose, because papers use them, so opening a document can fetch a remote
  image (or a chart's image mark) and show that server it was opened. A setting
  to block those could come later. The second line of defence, built
  2026-12-25, is in Go: it checks the paths and addresses the page passes it,
  so a script that did run in the page could not write or open files the
  author did not choose, read anything beyond the image, `.bib` and `.csl`
  files a document can name, or open anything but `http` and `https` addresses
  (`docs/superpowers/specs/2026-12-24-prompt-injection-safety-design.md`).
- ~~Two document types: single-file, and a multi-part type living in a
  directory.~~ **Dropped 2026-08-06.** Halmos stays single-file. The research
  found the deciding question was not "one file or many" but what the preview
  shows while you edit one part, and that the honest cost was not the
  rendering: scroll sync's anchors are a flat integer line space that would
  need a second dimension, `dirty` is one buffer against one saved copy, the
  bibliography watcher is explicitly a single watcher, and picking a part needs
  a file-tree pane that is probably larger than all the rendering work
  combined. Two document types also means two code paths through save, dirty,
  watch, sync and export, tested twice, forever. The organisational problem it
  was meant to solve is being approached instead by making long blocks
  collapsible in the editor.

- Leftovers from the v0.11.4 final review, judged minor:
  - A file opened from Finder while a builder or the New dialog is open is
    ignored with no message (`requestOpenRecent` returns early).
  - A file opened from Finder while the unsaved-changes dialog is up for a
    close or quit replaces that pending action, so Don't Save opens the
    file instead of closing or quitting.
- The `.md` association is by extension only (`CFBundleTypeExtensions`). If
  Open With turns out to miss Halmos on some macOS version, add
  `LSItemContentTypes` with `net.daringfireball.markdown`. Wails' Info.plist
  template has no field for it, so it would be a hand edit that
  `update:build-assets` drops.

- Spelling and Grammar submenu (Edit menu). Wails has no spelling roles,
  so `toggleContinuousSpellChecking:`, `checkSpelling:` and
  `showGuessPanel:` can only be sent from Objective-C via cgo. Not built in
  v0.10.0 because the Check Spelling setting covers the on/off case.
- Whole-document spell check. WebKit checks only the word typed and the
  word the caret leaves, never a loaded document. A full pass needs a
  JavaScript dictionary run over the text.
- Layered charts in the chart builder (points over error bars, a regression
  line over a scatter). Needs `layer` and `transform` in the
  `buildSpec`/`readSpec` round trip; `PASSTHROUGH_KEYS` excludes them today.
- Bug (to confirm): white space at the top of each page in Print….
  Export PDF… was fixed on 2026-10-22 (46mm top margin instead of 25mm),
  but Print… was left alone: it uses 30pt `NSPrintInfo` margins and the
  paper chosen in the print panel, on top of the same `@page` rule from
  `lib/paper.ts`. Reproduce first: print a multi-page document to PDF from
  the panel on A4 and US Letter, portrait and landscape, and measure the
  top margin. If it is wrong, decide whether Print… should use the same
  margin rule as Export PDF…. Moved from v0.15.0 on 2026-10-24.
- Headers and footers in File → Print…. Export PDF… draws them on the
  rendered file; Print… sends pages to the print panel, so there is no file
  to draw on. It would need its own drawing step, or Print… could render a
  stamped PDF and print that.

- Leftovers from the v0.12.0 reviews, judged minor:
  - Opening a document that uses a different bibliography leaves the
    previous one in effect for the editor's citation features (autocomplete,
    hover, underlines, unknown count) until the new one loads, typically
    under half a second.
  - The unknown-citation list can show the previous document's keys for up
    to 300 ms after opening another document with the same bibliography.
  - Right after Zotero starts, while Better BibTeX is still loading, Halmos
    says Better BibTeX is not installed. A "starting, try again" message
    would be more accurate.
  - The same inline footnote written twice (`^[see @a]` twice in one
    paragraph) puts the second one's underline and line number on the
    first. The preview is unaffected. Needs per-note offset tracking in
    `lib/citationKeys.ts`.
  - The unknown-citation count parses the whole document a second time on
    each typing pause, alongside the preview render. Derive it from the
    render's citations if large documents feel slow.

- Leftovers from the v0.14.0 reviews, judged minor:
  - Task lists and alerts: an empty `- [ ]` shows a lone checkbox; nested
    task-list spacing is unchecked; an alert marker line ending in two
    trailing spaces (a hard break) stays a plain blockquote.
  - Copy button: no message if the clipboard write fails; it can overlap a
    long first line; it is a white chip on the sepia sheet; it shows on every
    fenced block, while the docs say highlighted blocks.
  - Pasted images: if the document changes mid-paste the saved file is left
    unused with no message; a paste refused by the editor's guards gives no
    feedback; no size limit; a crash mid-write can leave a `.pasted.tmp*`
    file.
  - HTML export: an untitled document exports as `Untitled.html` while the PDF
    is `untitled.pdf`; `lang="en"` is fixed; no size limit on embedded images
    (the docs say so). The PDF save panel, unlike the HTML one, does not open
    beside the document.
  - Quick Look: a chart whose data comes from a web address is drawn empty
    (by design: the content rules block it); the release's `network.server`
    guard passes if `codesign -d` itself errors.
  - Tests: the chart-exclusion test for the copy button is weak; the contrast
    test's theme discovery would miss a theme name with digits or hyphens;
    the post-export abort path has no test of its own.
  - Autocomplete's maths and frontmatter checks are bounded for speed:
    display maths spanning a blank line, and frontmatter over 100 lines,
    are not recognised.
  - A `.csl` style file is not watched; edits on disk need the style chosen
    again or the document reopened. By design in v0.12.0.
  - Numeric styles (IEEE, Vancouver) show `[1]` in every hover tooltip,
    and number a citation inside a footnote by its position in the source.
- Re-record the citations demo (`docs/demos/citations.demo`) to show
  autocomplete, hover, the unknown-citation list and the style menu. Needs
  Screen Recording granted to the signed app (see the `demo-mode` skill).

### Deferred review findings

Real findings from the v0.4, v0.5 and v0.8 code reviews and from manual
testing, judged not to block those releases. Recorded so they are not
rediscovered from scratch; struck as they are fixed.

What is left is not a queue. Both entries are decisions — one an accepted
limitation, one a test deliberately not written — kept here because the
reasoning is the useful part and would otherwise have to be worked out again
by whoever next notices the behaviour:

- Scroll-sync anchor density is sparser inside blockquotes and list items: the
  markdown-it core rule stamps `data-source-line` on top-level blocks only, so
  a long list is one anchor rather than several. Interpolation keeps this
  near-exact for uniform content; it degrades only when a list item contains a
  chart or a large image.
- `Editor.topVisibleLine()` has no test, and the reviewer argued *against*
  adding the obvious one: under jsdom `posAtCoords` returns null so the
  function always yields 1, which is also what the happy path returns for
  offset 0 — a test asserting 1 would pass against an implementation that
  dropped the null check entirely. Testing it honestly needs a real layout
  engine.
