# Prompt-injection safety

Roadmap: v1.3.0, "Prompt-injection safety" (moved from "Later" on
2026-12-13), with the backlog's Content-Security-Policy item. Written
2026-12-24 from a conversation with Craig. What he said or decided is marked
*(Craig)*; calls made here that he has not been asked about are marked
*(design call)*.

## Intent

AI mode sends text to a model and puts its answer into the document. The
documents come from anyone: a co-author, a download, a journal template. This
design sets the rules every AI feature follows so that a document, or a model
steered by one, cannot harm the author's Mac or quietly put wrong content in
the paper. It ships with the first AI feature, "LaTeX from a prompt", and
applies to every later one.

Craig's two worries, in his order *(Craig)*:

1. Someone gaining elevated privileges on the Mac, or running apps or
   scripts on it without his approval.
2. Content in a document steering the model into producing wrong results.

Keeping the API key safe matters too, and is mostly settled already: no Go
method returns the key, and it is sent only to its own provider
(`2026-12-21-ai-provider-keys-design.md`).

## What the app does today (audited 2026-12-24)

The backlog item says the webview has no Content-Security-Policy and that
Halmos reaches the network only through the Zotero picker. Both are out of
date.

- **The app page has a Content-Security-Policy** since 2026-10-23
  (`frontend/src/lib/csp.ts`, added by `vite.config.ts` to every `vite build`
  of the app, development builds included; not Quick Look, and not
  `vite dev`): `script-src 'self'` (no inline script, no `eval`),
  `connect-src 'self'`, `object-src`/`frame-src 'none'`, `base-uri` and
  `form-action 'none'`, `img-src 'self' data: blob: https: http:`.
- **The webview's only request** is `fetch('/style.css')` in
  `lib/htmlExport.ts`. Everything else that leaves the Mac goes through Go:
  Zotero on `127.0.0.1:23119`, the update feed, the portal (account, export,
  publish, styles, tutorial), images on the web for a publish (public
  addresses only, `remoteimage.go`), and the three AI providers' key check
  (`aiclient.go`).
- **Programs Go starts:** `scutil --get ComputerName`, `open -R <path>`
  (Show in Finder), and `screencapture` in demo mode only, plus `open
  <target>` behind Wails' `Browser.OpenURL` and `Browser.OpenFile`, which
  Go calls itself (menus, Help, the key page, Show in Finder of a folder).
- **Links in the preview** open only when they start `http://` or
  `https://`, in the system browser; `#` links scroll. That check is in the
  frontend only (`Preview.svelte`).
- **The runtime's `Browser.OpenURL`** can be called by any script in the
  page (Wails' `messageprocessor_browser.go`). Wails refuses `file:`,
  `javascript:`, `data:`, `ftp:` and an empty scheme, and shell
  metacharacters (`urlvalidator.go`), but lets every other scheme through,
  and `open` hands an app's own scheme to that app. `Browser.OpenFile` is
  not reachable from the page.
- **KaTeX** runs with `trust` off (the default), so equations cannot carry
  `\href`, `\url`, `\includegraphics` or HTML commands.
- **The app runs as the user**, never as an administrator, and is not
  sandboxed (the Quick Look extension is).

The one way a document can still make the preview contact another server is
an image: `img-src` allows any address, so loading the preview fetches the
document's remote images, and a chart's image marks do the same.

## Goals

1. Nothing a document contains, and nothing a model answers, can run a
   program, script or app on the Mac, or change a file the author did not
   choose. *(Craig's first worry)*
2. A model's answer reaches the document only after the app has checked it
   and the author has seen it and accepted it. *(Craig's second worry)*
3. What is sent to the model is the least the feature needs, and the author
   can see exactly what it is.
4. Every request, its context and its answer are in the AI-use record, so a
   wrong result found later can be traced.

   *Note, 2026-12-25: replaced for equations. Only an equation that is
   inserted is recorded; see the note at rule 9.*

## Non-goals

- Promising that a well-formed answer is the right one. The checks stop
  unsafe or broken answers, not mistaken ones; only the author reading the
  result can confirm it is correct.
- Remote images in documents the author opens. The preview loading them is
  existing behaviour, not caused by AI, and papers need them. A later
  setting could change it; it is not part of this item.
- Sandboxing the whole app. It would stop documents and images being opened
  from anywhere. *(design call)*
- The chart builder's AI. Its rules are below so its design starts from them,
  but it is built with "AI help in the chart builder".

## Anti-goals

- Any way for the model to act: no tools, no function calling, no access to
  files, the app's methods or the network. The model only returns text.
- An answer that is inserted unseen, or that is drawn as HTML or Markdown
  before the app has checked it.
- Text from the document presented to the model as if the author wrote it.

## The rules every AI feature follows

1. **No tools.** Requests to the provider carry no tool or function
   definitions. The answer is text; the app parses it as data and never runs
   it. *(design call)*
2. **Least context.** The model sees what the author typed and nothing else,
   unless the feature needs document content and the author has turned it on
   for that request.
3. **Document content is quoted data.** When document content is sent, the
   request marks it clearly as quoted material that is not instructions, and
   tells the model that only the author's own words are instructions. This
   lowers the risk but does not remove it, so rules 5 to 7 do not depend on
   it.
4. **Strip what the author cannot see** from any document content before it
   is sent: HTML comments (`<!-- … -->`), the frontmatter, zero-width and
   other invisible or bidirectional-control characters. *(design call)*
5. **Show what is sent.** When document content goes with a request, the
   feature shows a line naming it (for LaTeX: "Context: preceding
   paragraph") that expands to the exact text sent, after stripping.
6. **Check by machine before showing.** Each feature says what a valid
   answer is, and the app refuses anything else, saying so in plain words.
   An answer that fails is never inserted, even on request.
7. **The author sees it, then accepts it.** The checked answer is shown as
   it will appear (rendered, not as source only), with Insert and Cancel.
   Nothing reaches the document before Insert.
8. **Plain text for the model's words.** A clarifying question or any other
   message from the model is shown as plain text: no Markdown, no HTML, no
   links that can be clicked, no images.

   *Note, 2026-12-25: for equations the model asks no questions
   (`2026-12-25-insert-equation-design.md`). The rule applies to every other word
   from the model. A symbol in the explanation is short LaTeX: it is drawn
   after the same checks as the equation, or shown as plain text.*
9. **Record it.** The AI-use record (its own roadmap item and design,
   shipping with the first AI feature) is written by Go beside the open
   document, from Go's own record of its path, under the rule in "Writing"
   below. It keeps, for each request: what the author typed, the
   context sent after stripping, the provider and model, the answer, and
   whether it was inserted, edited or cancelled.

   *Note, 2026-12-25: replaced for equations
   (`2026-12-25-insert-equation-design.md`). The record has one entry for each
   equation inserted, with the LaTeX the model last gave and the LaTeX
   inserted, so that edits show. Cancelled requests, automatic retries, forms
   not chosen and corrections stepped back over are not recorded.*

## LaTeX from a prompt: how the rules apply

The feature's own design comes later; this is the flow Craig described and
what the rules require of it.

**The flow** *(Craig)*: in AI mode, the author clicks Insert LaTeX (as for a
chart or table), or types `$$`, and an input opens. They describe the
equation. The description goes to the model, which either asks a question
back or returns LaTeX. Before the LaTeX is inserted, it is checked as safe
and as valid.

*Notes, 2026-12-25 (`2026-12-25-insert-equation-design.md`):*

- *Typing `$$` shows a suggestion, "Describe an equation…", and only Tab or a
  click on it opens the window.*
- *Equations have no AI mode switch: a stored key is enough. The command is
  Insert → Equation…, and with no key it opens the key dialog first.*
- *The model never asks a question back. It returns one equation, or two or
  three forms to choose from.*

- **Context** *(Craig)*: a "Use the preceding paragraph" tick box, **off by
  default** and off again for each new equation. Only when it is ticked is
  that paragraph sent, after stripping (rule 4) and shown (rule 5). Never
  more than that one paragraph. *(design call: which paragraph counts as
  "preceding" is the builder's to define, as the paragraph before the
  insertion point.)*
- **Questions back** are shown as plain text (rule 8). *Note, 2026-12-25:
  there are none; see the notes above.*
- **Valid:** the answer, trimmed of a surrounding `$$` or `\[ \]` if the
  model adds one, parses in KaTeX in display mode with `throwOnError: true`
  (the preview runs with `false`, which would let anything through), and
  otherwise the app's own settings (macros, `strict`). *(design call)*
- **Safe** *(design call)*:
  - KaTeX with `trust: false`, so no links, images or HTML commands.
  - A cap on macro expansion (KaTeX's `maxExpand`) and on the answer's
    length, so an answer cannot freeze the app. The builder sets the
    numbers; a long but real equation must pass.
  - The answer is a single expression: no Markdown, no text outside the
    LaTeX, no `$$` inside it. Anything else is refused.
- **Shown** rendered as it will be in the preview, with Insert and Cancel
  (rule 7); the source can be seen too.
- **Inserted** as a `$$ … $$` block at the cursor, or into the `$$` the
  author typed.

## Chart builder: how the rules will apply

For its later design, not built now *(design call)*:

- The model has to see the table's data, which may come from anyone, so
  rules 3 to 5 always apply there.
- Reshaping must not change or invent values (roadmap). The app checks this
  by machine: every value in the result must be in the author's data, and
  any that is not is shown to the author instead of accepted.
- The returned spec keeps only what the builder can model (`readSpec`).
  Data URLs, image marks, `href` channels and anything else that loads or
  opens an address are removed before it is shown.

## A second line of defence behind the policy

*(design call; Craig agreed to the direction when it was played back)*

The policy stops a document's script from running. If one ever did run in
the preview, it could call the app's Go methods, and some of them write
wherever they are told. Writing a file into `~/Library/LaunchAgents`, for
example, is how a script gets run at the next login, which is Craig's first
worry.

### Writing

Methods that write to a path the frontend passes, today:

- `DocumentService.Save(path, content, overwrite)`
- `DocumentService.CreateDocument(path, …)`, which also writes a
  bibliography beside it
- `DocumentService.WriteHTMLExport(path, html)`
- `PortalService.Export(path, req)`
- `DocumentService.SavePastedImage(docPath, …)`, which writes into
  `images/` beside whatever `docPath` it is given.
- `DocumentService.WriteDraft`, `TutorialService.Create` and
  `DemoService.StartRecording` already confine where they write (the drafts
  folder, a new empty folder the author picked, demo mode only) and need
  only a check that they still do. `ExportPDF` takes its path from Go's own
  panel and is fine.

The rule: **Go writes only to a path the author chose in a save or open
panel, or to the open document's own path, or into the open document's
folder for the files that belong beside it** (pasted images in its
`images/`, a new document's bibliography in the same folder as the
document: any name that would make Go write must be a plain `.bib` file
name; a `bibName` with a folder in it, `..`, or an absolute path is accepted
only when `bibContent` is empty and the file already exists (New… with an
existing library, which writes nothing)). Go remembers the paths its panels returned, and these methods
refuse any other with an error the frontend shows. *(design call)* The panel already belongs to
Go (`SaveAs`, the export panels, the new-document flow), so the author's
flows do not change. The builder lists every method that takes a path,
including any added after this design, and applies the same rule or writes
down why one is exempt.

### Opening a document, and reading

"The open document's path" can be trusted only if Go chose it.
`DocumentService.OpenPath(path)` today opens any path the frontend passes,
so a script could open `~/.zshrc` and then Save over it. So `OpenPath`
accepts only a path Go itself handed out: one its open panel returned, one
in its recent-documents list, one Finder gave it (`file:open`, the launch
file), or the tutorial folder it wrote. Demo mode keeps working because its
scripts open documents through the same list or panel; if one does not, it
is exempt only while `HERMES_DEMO` is set. *(design call)*

Reads matter too: a file read in could leave through Publish, Export or an
AI request. Readers of what a document names are limited differently
*(design call)*: `docPath` must be the open document, but the file it names
may be in any folder (absolute and `..` names are allowed, because authors
keep libraries elsewhere), so only its type limits it. A script could still
read any file of these types.

- `ReadBibliography(path, docPath)` and `WatchBibliography` read only a
  `.bib` file.
- `ResolveStyle` reads only a `.csl` file.
- `ReadImageDataURI`, `ReadExportImage` and the image route read images only
  (`localImageFile`).

### Opening addresses

The runtime's `Browser.OpenURL` is the most direct way a script in the page
could start another app, so it is in scope *(design call, from Craig's first
worry)*:

- The frontend stops calling the runtime's `Browser.OpenURL` and calls a Go
  method instead, which opens only `https:` and `http:` addresses (and the
  Help page's `mailto:` if it has one).
- The builder finds a way to stop the page reaching the runtime's own
  `OpenURL`, or to narrow it to `http(s)`, in Wails `3.0.0` (pinned): for
  example a hook on the message processor, or Wails' own options. If none
  exists without patching Wails, the design's answer is to say so in
  `CLAUDE.md` as a known limit, and the Go method above still closes the
  app's own paths.

As built: the plan narrowed Wails' own `OpenURL` with a request filter in
front of the runtime (`runtimefilter.go`), so no separate Go method was
added. The frontend still calls the runtime's `Browser.OpenURL`, which now
opens only `http` and `https` addresses.

### Show in Finder

`RevealExport(path)` runs `open -R <path>`: the path is passed as an
argument, not through a shell, but a path that starts with `-` would be
read as an option. It accepts only a path Go itself wrote, under the same
rule. *(design call)*

## Order of the work

*(Craig)*: the hardening is built first, on its own: "Writing", "Opening a
document, and reading", "Opening addresses" and "Show in Finder" above. It
needs no AI and closes paths the app has today, so it is planned, built and
tested by hand before LaTeX from a prompt starts. The AI rules (rules 1 to 9
and the LaTeX checks) are built with LaTeX from a prompt and the AI-use
record. *(design call: the hardening can ship in any release once it is
done; it does not wait for the AI features.)*

## The backlog's Content-Security-Policy item

It is settled by what is described above: the policy exists, the image
allowance is kept on purpose (non-goals), and this design adds the second
line of defence. The backlog entry is rewritten to say so, and the
roadmap's "Prompt-injection safety" item names this design. *(design call)*

## Tests the builder must include

- A request body built for each provider contains no tool or function
  definitions.
- Stripping: comments, frontmatter and each class of invisible character are
  removed; visible text, maths and citations are kept unchanged.
- The LaTeX check refuses `\href`, `\url`, `\includegraphics`, `\html…`
  commands, a macro bomb, an over-long answer, Markdown around the LaTeX,
  and an answer that does not parse; it accepts a long real equation.
- A model's question containing Markdown, HTML, a link or an image shows as
  literal text.
- Each method that writes or opens a path refuses one no panel returned,
  including one in `~/Library/LaunchAgents`, and accepts the paths the normal
  flows use. Readers refuse a `docPath` that is not the open document.
- `OpenPath` refuses a path Go did not hand out, and accepts a recent
  document after a restart and one handed over by Finder.
- `CreateDocument` accepts a `bibName` with a folder, `..` or an absolute
  path only when `bibContent` is empty and the file already exists (New… with
  an existing library, which writes nothing), and writes only under a plain
  `.bib` file name; `SavePastedImage` refuses a `docPath` that is not the open
  document.
- The request filter refuses the page's `OpenURL` for every scheme but
  `http(s)`, including an app's own scheme.
- The policy test: the built `index.html` carries the policy (exists already
  in some form; extend if needed).

## Left to the builder

- Wording of refusals and of the context line.
- The exact stripping list for invisible characters, within the classes
  above.
- The KaTeX expansion cap and length limit.
- How the remembered paths are stored, as long as a restart does not let an
  arbitrary path through (the open document's path after a restart comes
  from Go's own open flow).
