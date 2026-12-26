<script lang="ts">
  import { onMount, tick, untrack, flushSync } from 'svelte'
  import { Browser } from '@wailsio/runtime'
  import { AIKeyService, DocumentService, DemoService, EquationService, PortalService, CommandService, StyleService, SettingsService, UpdateService } from '../bindings/hermes'
  import type {
    Settings, Draft, UpdateResult, WelcomeInfo, AccountInfo, PortalError, ConvertRequest, ResolvedStyle, TutorialResult,
    ArticleState, PublishedRecord, PublishResult, PublishTarget, AIState,
  } from '../bindings/hermes/models'
  import ConnectDialog, { type ConnectState } from './ConnectDialog.svelte'
  import PublishDialog from './PublishDialog.svelte'
  import ArticleStatus from './ArticleStatus.svelte'
  import { ARTICLE_ID_RE, editedSince, statusLabel } from './lib/articleStatus'
  import { plainText, type LicenceId } from './lib/articleDetails'
  import {
    prepareArticle,
    prepareFailure,
    publishMenuAction,
    publishRequest,
    recordArticleId,
    remoteImageCache,
    type Prepared,
  } from './lib/publishFlow'
  import { publishMessage } from './lib/publishMessages'
  import type { DuplicateLabel, MissingReference } from './lib/crossrefTargets'
  import AccountDialog from './AccountDialog.svelte'
  import CommandPalette from './CommandPalette.svelte'
  import {
    planImages, finalizeImages, checkRequest, buildBibliography, withReferencesHeading,
    type ExportFormat, type ResolvedImage, type ConvertBody,
  } from './lib/exportRequest'
  import { diagramImages, replaceDiagramFences } from './lib/exportDiagrams'
  import { abstractReferencesForExport, labelForExport } from './lib/exportCrossrefs'
  import { authorsForExport } from './lib/exportMetadata'
  import { tocMarkerForExport } from './lib/exportToc'
  import { canvasToPng, toPng } from './lib/rasterise'
  import { messageFor, problemMessage } from './lib/portalMessages'
  import Editor from './Editor.svelte'
  import Preview from './Preview.svelte'
  import { bodyFontStack } from './lib/bodyFont'
  import { renderDocument, type RenderOptions } from './lib/renderer'
  import { timed } from './lib/perf'
  import { type OutlineEntry } from './lib/outline'
  import Outline from './Outline.svelte'
  import { debounce } from './lib/debounce'
  import { splitRecent } from './lib/recentPath'
  import { createAdaptiveWait } from './lib/adaptiveWait'
  import { runDemo, type DemoActions } from './lib/demo'
  import { createDraftKeeper, DRAFT_DEBOUNCE_MS } from './lib/recoveryDraft'
  import {
    NEW_DOCUMENT_TEMPLATE,
    BIBLIOGRAPHY_SEED,
    newDocumentText,
    titleSelection,
    type StarterId,
    bibliographyReference,
  } from './lib/documentTemplate'
  import NewDocument, { type BibliographyChoice } from './NewDocument.svelte'
  import StyleFinder from './StyleFinder.svelte'
  import GettingStarted from './GettingStarted.svelte'
  import Acknowledgements from './Acknowledgements.svelte'
  import { applyStyleOptions, hasStyleOptions, readStyleOptions, STYLE_OPTION_KEYS } from './lib/styleOptions'
  import { parseFrontmatter, frontmatterKeyChange } from './lib/frontmatter'
  import { pageFurniture } from './lib/pageFurniture'
  import { type CSLEntry } from './lib/bibliography'
  import { createBibParser } from './lib/bibLoader'
  import type { CitationContext } from './lib/citationCompletion'
  import { resolveTheme, applyTheme, type ThemeSetting } from './lib/theme'
  import { createCitationFormatter, isBundledStyle, isStyleFile, loadStyleXml, STYLE_IDS, type CitationFormatter } from './lib/citations'
  import {
    unresolvedInsertionMessage,
    unsavedBibliographyMessage,
  } from './lib/citationFeedback'
  import type { StateCommand } from '@codemirror/state'
  import {
    toggleHeading,
    toggleBulletList,
    toggleOrderedList,
    toggleBlockquote,
    toggleBold,
    toggleItalic,
    toggleInlineCode,
    toggleStrikethrough,
  } from './lib/markdownCommands'
  import { foldCode, unfoldCode, unfoldAll } from '@codemirror/language'
  import type { Command } from '@codemirror/view'
  import { foldAllCodeBlocks } from './lib/foldCommands'
  import ChartBuilder from './ChartBuilder.svelte'
  import TableBuilder from './TableBuilder.svelte'
  import EquationBuilder, { type EquationResult } from './EquationBuilder.svelte'
  import { equationPlace, insertionLine, precedingParagraph, readsAsInline, sectionAt, type EquationPlace } from './lib/equationContext'
  import { planEquationInsert, planInlineInsert } from './lib/equationInsert'
  import AIKeyDialog from './AIKeyDialog.svelte'
  import AIDefaultDialog from './AIDefaultDialog.svelte'
  import AIModeDialog from './AIModeDialog.svelte'
  import { keyMessage, providerName, type AIProvider } from './lib/aiKey'
  import { parsePipeTable, serializePipeTable, type PipeTable } from './lib/pipeTable'
  import Dialog from './Dialog.svelte'
  import UnknownCitations from './UnknownCitations.svelte'
  import EquationName, { type NameError } from './EquationName.svelte'
  import { KIND_WORD, type CrossrefTarget } from './lib/crossrefs'
  import { pickable } from './lib/crossrefCompletion'
  import { shadowedKeys } from './lib/citationCompletion'
  import { unknownCitations } from './lib/citationKeys'
  import { readSpec, type BuilderState } from './lib/chartSpec'
  import { refusalMessage } from './lib/chartLabels'
  import type { ChartWidth, FigureAlignment } from './lib/figures'
  import { fileErrorText } from './lib/fileError'
  import { DiskState, type DiskChange } from './lib/diskState.svelte'
  import { subscribeAppEvents } from './lib/appEvents'
  import { pdfOutline } from './lib/pdfOutline'
  import {
    DEFAULT_PAPER_SIZE,
    DEFAULT_ORIENTATION,
    type PaperSize,
    type PageOrientation,
  } from './lib/paper'

  let path = $state<string | null>(null)
  let content = $state('')
  let savedContent = $state('')
  let html = $state('')
  let recents = $state<string[]>([])
  // The start screen's version line and the home folder its recent files
  // shorten to ~. Empty until Go answers, and for an unbundled build.
  let welcomeInfo = $state<WelcomeInfo>({ version: '', home: '' })
  const welcomeRecents = $derived(recents.map((r) => ({ path: r, ...splitRecent(r, welcomeInfo.home) })))
  let pendingAction = $state<'quit' | 'close' | 'open' | 'new' | null>(null)
  let pendingRecentPath = $state<string | null>(null)
  let welcomeDismissed = $state(false)
  let toastMsg = $state('')
  // A toast may carry one button, such as Show in Finder after an export.
  let toastAction = $state<{ label: string; run: () => void } | null>(null)
  // Connecting to the Halmos portal and exporting or publishing through it.
  // pendingExport is what a connection was started for, resumed once it is
  // approved.
  let connectState = $state<ConnectState | null>(null)
  let pendingExport = $state<ExportFormat | 'publish' | null>(null)
  let accountOpen = $state(false)
  let account = $state<AccountInfo | null>(null)
  let accountProblem = $state('')
  let portalAlert = $state<{ text: string; button: string; url: string } | null>(null)
  let editorWidth = $state(50)
  let editor: ReturnType<typeof Editor>
  let preview: ReturnType<typeof Preview>
  let syncScrolling = $state(false)
  let showOutline = $state(false)
  let outline = $state<OutlineEntry[]>([])

  let autoSave = $state(true)
  // A draft found on open (or the untitled one at launch), awaiting the
  // user's Restore / Discard Draft. Null when no dialog is up. `key` is the
  // docPath it was offered for, captured up front so Discard Draft still
  // targets the right draft after dismissRecovery has cleared `recovery`.
  // `changed` means another program changed the file after the draft's
  // edits began, which the dialog says.
  let recovery = $state<{ key: string; content: string; changed: boolean } | null>(null)
  // What Go's document watcher said about the open file: a change awaiting
  // Keep Mine / Use File, or a delete (lib/diskState.svelte.ts).
  const disk = new DiskState()
  // A Save that found the file changed on disk, awaiting Overwrite / Cancel.
  // Holds the resolver of askOverwrite's promise; null when no dialog is up.
  let overwriteAnswer = $state<((overwrite: boolean) => void) | null>(null)
  // One toast per document for a failing draft write: a toast every two
  // seconds while typing would be worse than no insurance.
  let draftWriteWarned = false

  type UpdateCheckSetting = 'unasked' | 'on' | 'off'
  let updateCheck = $state<UpdateCheckSetting>('unasked')
  // The first-launch question; true only until it has been answered once.
  let askUpdates = $state(false)
  let zoteroHelp = $state<'not-running' | 'no-better-bibtex' | null>(null)
  // A newer version, awaiting Later / View Release. Null when no dialog is up.
  let updateNotice = $state<UpdateResult | null>(null)
  let spellCheck = $state(true)

  // The keeper decides when a draft is written and discarded; recovery.go
  // decides whether one is worth offering back. Go's own errors are
  // reported here, once, because the keeper swallows them by design.
  const drafts = createDraftKeeper(
    {
      write: (docPath, text) =>
        DocumentService.WriteDraft(docPath, text).catch((err) => {
          if (draftWriteWarned) return
          draftWriteWarned = true
          toast(`Could not write a recovery draft: ${err}`)
        }),
      discard: (docPath) =>
        DocumentService.DiscardDraft(docPath).catch((err) => console.warn('DiscardDraft:', err)),
    },
    DRAFT_DEBOUNCE_MS,
  )

  // Every render feeds both the preview and the outline; one function so a
  // call site cannot update one and leave the other a document behind.
  function renderInto(text: string) {
    const opts: RenderOptions = { formatter, chartWidth, docPath: path }
    // `hermes:render` in Web Inspector: markdown-it, KaTeX, citeproc — the
    // JS half of a preview update. The DOM half is `hermes:preview-dom`.
    const result = timed('render', () => renderDocument(text, opts))
    html = result.html
    outline = result.outline
    crossrefTargets = result.crossrefs.targets
    lastCrossrefs = result.crossrefs
    // Missing references and labels used twice share the status-bar count
    // and the dialog, in line order, each shown as it is written.
    const { missing, duplicates } = result.crossrefs
    const problems = [
      ...missing.map((m) => ({ key: `@${m.key}`, line: m.line })),
      ...duplicates.map((d) => ({ key: `{#${d.key}} used twice`, line: d.line })),
    ].sort((a, b) => a.line - b.line)
    missingRefs = problems
    duplicateLabels = duplicates.length > 0
    if (problems.length === 0) missingOpen = false
  }

  // The last render's cross-reference targets, read by the editor's list when
  // it opens. Not reactive: nothing redraws when they change.
  let crossrefTargets: CrossrefTarget[] = []
  // The same render's misses and repeated labels, for Publish's checks.
  let lastCrossrefs: { missing: MissingReference[]; duplicates: DuplicateLabel[] } = { missing: [], duplicates: [] }

  // References whose label no figure, table or equation has, and labels a
  // second target repeats, from the last render, so no extra parse is needed.
  let missingRefs = $state<{ key: string; line: number }[]>([])
  let duplicateLabels = $state(false)
  const missingCount = $derived(
    `${missingRefs.length} ${duplicateLabels ? 'cross-reference problem' : 'missing cross-reference'}` +
      (missingRefs.length === 1 ? '' : 's'),
  )
  let missingOpen = $state(false)
  function jumpToMissing(line: number) {
    missingOpen = false
    jumpToLine(line)
  }

  // The panel's own arrows. The View menu owns the same setting; Go writes
  // only the field changed here, so nothing set in between is lost.
  async function setOutlineShown(shown: boolean) {
    try {
      const current: Settings = await SettingsService.Settings()
      await SettingsService.ChangeSettings(current, { ...current, showOutline: shown })
    } catch (err) {
      toast(`Could not save outline visibility: ${err}`)
    }
  }

  // An explicit jump moves both panes, whatever Sync Scrolling says: the
  // author chose that heading, and following is a different thing from
  // being taken there.
  function jumpToLine(line: number) {
    editor.goToLine(line)
    preview.syncToLine(line, editor.lineCount())
  }
  let themeSetting = $state<ThemeSetting>('system')
  let chartWidth = $state<ChartWidth>('medium')
  let figureAlign = $state<FigureAlignment>('centre')
  let paperSize = $state<PaperSize>(DEFAULT_PAPER_SIZE)
  let bodyFont = $state('new-york')
  let orientation = $state<PageOrientation>(DEFAULT_ORIENTATION)
  let systemPrefersDark = $state(false)
  let scrollFrame: number | null = null
  let toastTimer: ReturnType<typeof setTimeout>
  let formatter = $state<CitationFormatter | undefined>(undefined)
  let bibEntries = $state.raw<CSLEntry[]>([])
  // Guards against a stale ReadBibliography response landing after a newer
  // request (e.g. rapid frontmatter edits or back-to-back bib:changed
  // events): each call captures its generation and bails after every await
  // if a later call has since started, so the latest call always wins.
  let reloadGeneration = 0

  const fm = $derived(parseFrontmatter(content))
  // Svelte's $derived always treats an object return value as "changed" on
  // recomputation (safe_not_equal short-circuits true for objects), so an
  // effect reading fm.bibliography/fm.csl directly would rerun on every
  // keystroke, not just when those fields actually change — since content
  // (and therefore fm) changes on every keystroke. Deriving the primitive
  // fields separately lets each one's own equality check (plain !==) gate
  // correctly, so the reload effect below only fires on a real change.
  const fmBibliography = $derived(fm.bibliography)
  const citationContext = $derived<CitationContext | null>(
    formatter && fmBibliography
      ? { entries: bibEntries, has: (k) => formatter!.has(k), reference: (k) => formatter!.reference(k), bibName: fmBibliography }
      : null,
  )
  const fmCsl = $derived(fm.csl)
  // The reference formatting keys' raw text as one string, so the reload
  // below reruns when one of them changes and not on every keystroke.
  const OPTION_WARNING_DELAY_MS = 1000
  const fmStyleOptions = $derived(JSON.stringify(STYLE_OPTION_KEYS.map((k) => fm[k] ?? '')))
  const styleOptions = $derived.by(() => {
    const raw: string[] = JSON.parse(fmStyleOptions)
    return readStyleOptions(Object.fromEntries(STYLE_OPTION_KEYS.map((k, i) => [k, raw[i]])))
  })

  // A value that was ignored says so once per document, until the set of
  // them changes, and only after it has stood for a second: `t` on the way
  // to `true` is not a mistake yet.
  let warnedOptions = ''
  $effect(() => {
    const invalid = styleOptions.invalid.join('; ')
    const key = `${path ?? ''}\n${invalid}`
    if (!invalid) {
      warnedOptions = key
      return
    }
    if (key === warnedOptions) return
    const timer = setTimeout(() => {
      warnedOptions = key
      toast(invalid)
    }, OPTION_WARNING_DELAY_MS)
    return () => clearTimeout(timer)
  })

  // Format → Citation Style ticks the current style; tell Go whenever it
  // changes (including on open and close, where content changes under it).
  $effect(() => {
    void DocumentService.SetCitationStyle(fmCsl ?? 'apa')
  })

  // Citation keys the bibliography does not have. unknownCitations parses the
  // whole document, so this is never run per keystroke: debounced on text
  // change, immediate when the formatter (or the bibliography name) changes.
  let unknown = $state<{ key: string; line: number }[]>([])
  let unknownOpen = $state(false)
  function recountUnknown(text: string) {
    const f = formatter
    unknown = f && fmBibliography ? unknownCitations(text, (k) => f.has(k)) : []
    if (unknown.length === 0) unknownOpen = false
  }
  const recountUnknownSoon = debounce(recountUnknown, 300)
  $effect(() => {
    void formatter
    void fmBibliography
    recountUnknownSoon.cancel()
    untrack(() => recountUnknown(content))
  })
  function jumpToUnknown(line: number) {
    unknownOpen = false
    jumpToLine(line)
  }

  // The wait follows the cost of the last update: twice the measured time,
  // between 60 and 300 ms, starting at 100 until the first measurement. The
  // measurement takes in the preview's DOM work as well as the render —
  // flushSync runs the effect that reconciles the sheet here rather than in
  // the microtask Svelte would otherwise use — so a chart-heavy document
  // that is cheap to render but dear to lay out is still waited for.
  //
  // The wait alone is trailing-edge: keystrokes arriving faster than it
  // reset it every time, and the preview shows nothing until they stop. A
  // fast typist gets there in bursts; the demo player (lib/demo.ts) types
  // at a fixed cadence with no pauses at all and starved the preview for a
  // whole paragraph. The maximum wait, four times the current wait, bounds
  // that: during continuous typing the preview still updates, and since the
  // wait is twice the last update's cost, those updates take at most about
  // an eighth of the time.
  const previewWait = createAdaptiveWait({ initial: 100, min: 60, max: 300, factor: 2 })
  const updatePreview = debounce(
    (text: string) => {
      const start = performance.now()
      renderInto(text)
      flushSync()
      previewWait.record(performance.now() - start)
    },
    previewWait.wait,
    () => previewWait.wait() * 4,
  )

  const filename = $derived(path ? path.split('/').pop() : 'Untitled')
  // Dirty means "differs from what's on disk" — typing back to the saved
  // text (or emptying a never-saved doc) clears it again. A deleted file
  // differs from a disk that no longer holds it.
  const dirty = $derived(content !== savedContent || disk.gone)

  // Keep the Go side (window-close hook) in sync with the derived flag.
  $effect(() => {
    void DocumentService.SetDirty(dirty)
  })

  // Every input the keeper cares about, in one place. `path ?? ''` is the
  // untitled key on the Go side.
  $effect(() => {
    drafts.update(path ?? '', content, dirty, autoSave)
  })
  const showWelcome = $derived(
    !welcomeDismissed && path === null && content === '' && recents.length > 0,
  )

  // The toast is a popover, so that it shows above a modal dialog, which is in
  // the browser's top layer. Raised for every toast, the same words included:
  // hidden first, because showing one that is up does not move it above a
  // dialog opened since. A WebKit without popovers ignores the attribute and
  // shows a plain fixed element, under any dialog. So does one where a call
  // fails: a popover that was never shown is display: none, so the attribute
  // comes off, and goes back on for the next toast.
  let toastEl = $state<HTMLDivElement>()
  // New for every toast. Not a count: some toasts come from an effect, which
  // would read it to add one and so run again without end.
  let toastShown = $state.raw({})
  $effect(() => {
    void toastShown
    if (typeof toastEl?.showPopover !== 'function') return
    try {
      toastEl.setAttribute('popover', 'manual')
      toastEl.hidePopover()
      toastEl.showPopover()
    } catch (err) {
      console.warn('showPopover:', err)
      toastEl.removeAttribute('popover')
    }
  })

  function toast(msg: string, action: { label: string; run: () => void } | null = null) {
    toastMsg = msg
    toastAction = action
    toastShown = {}
    clearTimeout(toastTimer)
    // Longer with a button, so there is time to reach it.
    toastTimer = setTimeout(() => {
      toastMsg = ''
      toastAction = null
    }, action ? 8000 : 4000)
  }

  // Reload the bibliography when the document's frontmatter changes it,
  // when the document path changes, or on bib:changed from the watcher.
  // Parses .bib text in a Web Worker and keeps the last result (bibLoader.ts).
  const bibParser = createBibParser()
  // What the current formatter was built from, so a reload that finds the
  // same text and style keeps it. Null when there is nothing to keep.
  let loadedBib: { text: string; csl: string; xml: string | null } | null = null

  // The keys last warned about, so a reload of the same bibliography does not
  // repeat the warning. Emptied when none are left, so they can warn again.
  let warnedShadowed = ''
  function warnShadowed(keys: string[]) {
    const set = [...keys].sort().join('\n')
    if (set === warnedShadowed) return
    warnedShadowed = set
    if (keys.length === 0) return
    const shown = keys.slice(0, 5).join(', ')
    const more = keys.length > 5 ? ` and ${keys.length - 5} more` : ''
    toast(
      `These references can't be cited because their keys look like cross-references (fig:, tbl:, eq:, sec:): ${shown}${more}. Rename them in your reference manager.`,
    )
  }

  // How long a `csl:` value naming a style that is not installed must stay
  // unchanged before Halmos fetches it.
  const STYLE_FETCH_DELAY_MS = 1000

  // Why a document's style could not be used, for ResolveStyle's error word.
  function styleProblem(csl: string, error: string): string {
    switch (error) {
      case 'not_found':
        return `Unknown citation style "${csl}" — using APA`
      case 'offline':
      case 'busy':
        return `Citation style "${csl}" isn't installed and Halmos can't reach the style list — using APA`
      case 'parent_missing':
        return `Citation style ${csl} depends on a style Halmos can't find — using APA`
      default:
        return `Citation style could not be loaded: ${csl} — using APA`
    }
  }

  async function reloadBibliography() {
    const gen = ++reloadGeneration
    const wanted = fmBibliography ?? null
    if (!wanted || !path) {
      formatter = undefined
      bibEntries = []
      loadedBib = null
      // A named bibliography resolves relative to the document, so an unsaved
      // document cannot load one. Say so rather than failing silently.
      const styleFile = fmCsl && isStyleFile(fmCsl) ? fmCsl : undefined
      const unsaved = unsavedBibliographyMessage(wanted ?? undefined, path ?? null)
      // One toast: a second would replace the first. A style file is named
      // too, since it resolves against the saved document just as the .bib does.
      if (unsaved) toast(styleFile ? `${unsaved} and ${styleFile}` : unsaved)
      else if (styleFile && !path) toast(`Save the document to load ${styleFile}`)
      void DocumentService.WatchBibliography('', path ?? '')
      return
    }
    try {
      const text = await DocumentService.ReadBibliography(wanted, path)
      if (gen !== reloadGeneration) return // superseded by a newer request
      const csl = fmCsl ?? 'apa'
      // Anything not bundled is Go's to resolve: a style file (relative to
      // the document, like the bibliography), an installed style, or one
      // from the CSL repository, installed on the way. A dependent style
      // comes back as its parent's XML. A failure falls back to APA below,
      // never to no citations.
      let xml: string | null = null
      let resolved: ResolvedStyle | null = null
      if (!isBundledStyle(csl)) {
        const docPath = path
        const resolve = (fetch: boolean) =>
          StyleService.ResolveStyle(csl, docPath, fetch).catch(
            () => ({ xml: '', title: '', installed: false, error: 'unreadable' }) as ResolvedStyle,
          )
        resolved = await resolve(false)
        if (gen !== reloadGeneration) return // superseded while the style was resolved
        // Not installed: fetch it only once the value has stopped changing,
        // so typing `csl: nature-communications` does not install Nature on
        // the way. Every keystroke starts a new generation.
        if (resolved.error === 'not_installed') {
          await new Promise((r) => setTimeout(r, STYLE_FETCH_DELAY_MS))
          if (gen !== reloadGeneration) return
          resolved = await resolve(true)
          if (gen !== reloadGeneration) return
        }
        xml = resolved.xml || null
      }
      // The frontmatter's reference formatting options are applied to the
      // style's XML; a bundled style is loaded here so it can be changed.
      const { options } = styleOptions
      if (hasStyleOptions(options)) {
        if (!resolved) xml = await loadStyleXml(csl)
        if (gen !== reloadGeneration) return
        if (xml !== null) xml = applyStyleOptions(xml, options)
      }
      // Building a formatter costs its first formatting pass (up to 0.9 s on
      // a long paper), so the same text and style keep the one there is:
      // saving an untitled document, for one, changes the path but not these.
      if (formatter && loadedBib && loadedBib.text === text && loadedBib.csl === csl && loadedBib.xml === xml) {
        void DocumentService.WatchBibliography(wanted, path)
        return
      }
      const { entries, warnings } = await bibParser.parse(text)
      if (gen !== reloadGeneration) return // superseded while it was parsed
      if (warnings.length)
        toast(`Bibliography: ${warnings.length} entr${warnings.length === 1 ? 'y' : 'ies'} could not be parsed`)
      let next: CitationFormatter
      let styleNotice: string | null = null
      let installedNotice: string | null = null
      if (resolved) {
        try {
          if (xml === null) throw new Error(resolved.error)
          next = await createCitationFormatter(entries, csl, xml)
          if (resolved.installed) installedNotice = `Installed citation style ${resolved.title || csl}`
        } catch {
          if (gen !== reloadGeneration) return
          next = await createCitationFormatter(entries, 'apa')
          styleNotice = styleProblem(csl, xml === null ? resolved.error : 'invalid')
        }
      } else {
        next = await createCitationFormatter(entries, csl, xml ?? undefined)
      }
      if (gen !== reloadGeneration) return // superseded while the style loaded
      formatter = next
      bibEntries = entries
      warnShadowed(shadowedKeys(entries))
      loadedBib = styleNotice ? null : { text, csl, xml }
      if (styleNotice) toast(styleNotice)
      else if (installedNotice) toast(installedNotice)
    } catch (err) {
      if (gen !== reloadGeneration) return // superseded by a newer request
      formatter = undefined
      bibEntries = []
      loadedBib = null
      toast(fileErrorText('bibliography', err, wanted))
    }
    void DocumentService.WatchBibliography(wanted, path)
  }

  $effect(() => {
    void fmBibliography
    void fmCsl
    void fmStyleOptions
    void path
    void reloadBibliography()
  })

  // Re-render when the FORMATTER or the chart width changes (bib loaded or
  // reloaded, style change, View → Chart Width). content is read untracked:
  // content changes flow through the debounced typing path, not this
  // immediate effect.
  $effect(() => {
    void formatter
    void chartWidth
    // The editor's unknown-key marks read the same bibliography.
    editor?.refreshCitations()
    renderInto(untrack(() => content))
  })

  async function insertCitation() {
    // Same reasoning as the builderOpen guards below: a builder's modal
    // does not block the keyboard, so this must refuse to touch the document
    // while it's open rather than trust that focus alone kept it out.
    if (builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    try {
      const picked = await DocumentService.PickCitations()
      if (picked) {
        editor.insertAtCursor(picked)
        // Zotero supplies the key; only the document's .bib can resolve it.
        // Warn when the two disagree, which is the common Zotero setup error.
        const f = formatter
        if (f) {
          const unresolved = unresolvedInsertionMessage(
            picked,
            (key) => f.has(key),
            fmBibliography ?? null,
          )
          if (unresolved) toast(unresolved)
        }
      }
    } catch (e) {
      // Ask why only now: probing before every pick would add two requests to
      // the path that works. A status check that itself fails means Zotero
      // did not answer, which reads the same as not running.
      let status = 'not-running'
      try {
        status = await DocumentService.ZoteroStatus()
      } catch {
        // keep the default
      }
      if (status === 'ready') toast(String(e))
      else zoteroHelp = status === 'no-better-bibtex' ? 'no-better-bibtex' : 'not-running'
    }
  }

  // Insert → Cross-reference…: the editor's list at the cursor, every kind in
  // it. Refused while anything modal is up, as insertCitation is.
  function insertCrossref() {
    if (showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen || pendingAction || equationAsk) return
    if (!crossrefTargets.some(pickable)) {
      toast("There's nothing to refer to yet. Give a figure or table a caption, or add a display equation.")
      return
    }
    if (!editor.openCrossrefList()) toast("Cross-references can't go inside code, maths or frontmatter.")
  }

  // An unnamed equation chosen from the list waits here while its name is
  // asked. `typed` is what `[from, to)` held then, checked again before writing.
  let equationAsk = $state<{ target: CrossrefTarget; from: number; to: number; typed: string } | null>(null)
  let equationError = $state<NameError | null>(null)

  // What was refused by the editor, said with the target's kind word.
  function refusedToast(t: CrossrefTarget, why: 'moved' | 'own-line') {
    const word = KIND_WORD[t.kind].toLowerCase()
    toast(
      why === 'moved'
        ? `That ${word} moved, so no reference was added.`
        : `That reference is on the ${word}'s own line, so it wasn't added.`,
    )
  }

  // A target without a label was chosen: a figure or table is labelled from
  // its caption straight away; an equation needs a name first.
  function pickCrossref(target: CrossrefTarget, from: number, to: number) {
    if (showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen || pendingAction || equationAsk) return
    if (target.kind === 'eq') {
      equationError = null
      equationAsk = { target, from, to, typed: editor.textInRange(from, to) }
      return
    }
    const result = editor.applyReference(target, from, to)
    if (result === 'moved' || result === 'own-line') refusedToast(target, result)
  }

  function nameEquation(name: string) {
    const ask = equationAsk
    if (!ask) return
    // The document may have changed under the dialog (a reload from disk).
    const result =
      editor.textInRange(ask.from, ask.to) === ask.typed
        ? editor.applyReference(ask.target, ask.from, ask.to, name)
        : 'moved'
    if (result === 'ok' || result === 'moved' || result === 'own-line') {
      equationAsk = null
      if (result !== 'ok') refusedToast(ask.target, result)
      return
    }
    equationError = result
  }

  const FORMAT_COMMANDS: Record<string, StateCommand> = {
    'heading:0': toggleHeading(0),
    'heading:1': toggleHeading(1),
    'heading:2': toggleHeading(2),
    'heading:3': toggleHeading(3),
    'heading:4': toggleHeading(4),
    'heading:5': toggleHeading(5),
    'heading:6': toggleHeading(6),
    bullet: toggleBulletList,
    ordered: toggleOrderedList,
    quote: toggleBlockquote,
    bold: toggleBold,
    italic: toggleItalic,
    code: toggleInlineCode,
    strike: toggleStrikethrough,
  }

  // AI mode in the builders, with the user's own provider key: the button
  // beside a builder's title, the key dialog, the question about the default
  // and the app menu's AI Mode…. Go keeps the key (aikeyservice.go); this
  // knows only whether there is one, and whose. Until State() answers, or
  // when AI mode is not available, there is nothing to see.
  type AIDialog =
    | { kind: 'key'; from: 'builder' | 'menu'; provider: AIProvider; problem: string }
    // `opens` is the window to open once there is a key; null over an open one.
    | { kind: 'key'; from: 'equation'; provider: AIProvider; problem: string; opens: EquationWanted | null }
    | { kind: 'default' }
    | { kind: 'mode'; problem: string }
  let aiState = $state.raw<AIState>({ available: false, builders: [], provider: '', hasKey: false, problem: '' })
  let aiMode = $state<'unasked' | 'on' | 'off'>('unasked')
  let aiDialog = $state<AIDialog | null>(null)
  let aiOn = $state(false) // this opening of the builder
  const aiBuilders = $derived(aiState.builders ?? [])

  function setAIState(next: AIState) {
    aiState = next
    aiReadFailed = false
    if (next.hasKey) {
      equationProvider = next.provider as AIProvider
      return
    }
    aiOn = false
    if (aiDialog?.kind === 'mode') aiDialog = null
  }

  // The default is for Insert; Edit opens with AI mode off. It needs both the
  // state and the settings, and a builder can be open before the launch reads
  // of either have ended, so the first answer of each applies it again, until
  // the button is pressed or a key is saved. A later change to the default
  // leaves the open builder alone.
  let aiAwaitsDefault = false
  let aiStateRead = false
  let aiModeRead = false
  function openInAIMode(insert: boolean) {
    aiAwaitsDefault = insert
    applyAIDefault()
  }
  function applyAIDefault() {
    aiOn = aiAwaitsDefault && aiMode === 'on' && aiState.hasKey
    if (aiStateRead && aiModeRead) aiAwaitsDefault = false
  }

  // Read at launch and after every save, cancel and removal. The latest read
  // wins; one that fails changes nothing. True when its answer was used.
  let aiReads = 0
  // Whether the latest read failed, so that aiState may be out of date.
  let aiReadFailed = false
  async function refreshAIState(): Promise<boolean> {
    const read = ++aiReads
    try {
      const next = await AIKeyService.State()
      if (read !== aiReads) return false
      setAIState(next)
    } catch (err) {
      console.warn('AIKeyService.State:', err)
      if (read === aiReads) aiReadFailed = true
      return false
    }
    aiStateRead = true
    if (aiAwaitsDefault) applyAIDefault()
    return true
  }

  /** A builder's `ai` prop: null hides its button. */
  function aiFor(builder: 'chart' | 'table') {
    if (!aiState.available || !aiBuilders.includes(builder)) return null
    return { hasKey: aiState.hasKey, on: aiOn, onclick: pressAIButton }
  }

  function pressAIButton() {
    aiAwaitsDefault = false
    if (aiState.hasKey) aiOn = !aiOn
    else aiDialog = { kind: 'key', from: 'builder', provider: 'anthropic', problem: aiState.problem }
  }

  // App menu → AI Mode…. Over a builder, but over no other dialog.
  function openAIMode() {
    if (!aiState.available || aiDialog || otherDialogOpen) return
    aiDialog = aiState.hasKey
      ? { kind: 'mode', problem: '' }
      : { kind: 'key', from: 'menu', provider: 'anthropic', problem: aiState.problem }
  }

  async function aiKeySaved(provider: AIProvider) {
    const saved = aiDialog
    if (saved?.kind !== 'key') return
    aiAwaitsDefault = false
    if (equation) equationKeySaved = true
    const read = await refreshAIState()
    // Closed while the state was read, by Discard or with the document.
    if (aiDialog !== saved) return
    // Go has said the key is saved, so without an answer it counts as stored.
    if (!read) setAIState({ ...aiState, provider, hasKey: true, problem: '' })
    if (aiState.problem) {
      aiDialog = { ...saved, provider, problem: aiState.problem }
      return
    }
    if (saved.from === 'equation') {
      aiDialog = null
      if (saved.opens) showEquationWindow(saved.opens)
      return
    }
    const ask = aiState.hasKey && aiMode === 'unasked' && aiBuilders.length > 0
    if (saved.from === 'builder') {
      aiOn = aiState.hasKey
      aiDialog = ask ? { kind: 'default' } : null
      return
    }
    aiDialog = aiState.hasKey ? { kind: 'mode', problem: '' } : null
    // The dialog's checkbox stands for the question, so it counts as answered.
    if (ask) void setAIMode('off')
  }

  function cancelAIKey() {
    const back = aiDialog?.kind === 'key' && aiDialog.from === 'menu' && aiState.hasKey
    closeAIDialog()
    if (back) aiDialog = { kind: 'mode', problem: '' }
  }

  function closeAIDialog() {
    if (aiDialog?.kind === 'key') void cancelAICheck()
    aiDialog = null
  }

  // Go may have saved the key just before the cancel reached it, so the state
  // is read again once the cancel is through.
  async function cancelAICheck() {
    try {
      await AIKeyService.CancelCheck()
    } catch (err) {
      console.warn('AIKeyService.CancelCheck:', err)
    }
    await refreshAIState()
  }

  function answerAIDefault(mode: 'on' | 'off') {
    aiDialog = null
    void setAIMode(mode)
  }

  async function setAIMode(mode: 'on' | 'off') {
    try {
      const current: Settings = await SettingsService.Settings()
      await SettingsService.ChangeSettings(current, { ...current, aiMode: mode })
      aiMode = mode
    } catch (err) {
      toast(`Could not save the AI mode setting: ${err}`)
    }
  }

  async function removeAIKey() {
    const provider = aiState.provider as AIProvider
    let problem: string
    try {
      problem = await AIKeyService.RemoveKey()
    } catch {
      problem = 'keychain_delete'
    }
    if (problem) {
      if (aiDialog?.kind === 'mode') aiDialog = { kind: 'mode', problem }
      else toast(keyMessage(problem, provider))
      return
    }
    // Go has reset the setting too. This also closes the dialog.
    aiMode = 'unasked'
    setAIState({ ...aiState, provider: '', hasKey: false, problem: '' })
    toast(`Key removed from this Mac. To cancel it, delete it at ${providerName(provider)}.`)
    await refreshAIState()
  }

  let chartOpen = $state(false)
  let tableOpen = $state(false)
  // The Insert Equation window: the text it was opened on and where in it the
  // equation goes, both checked again before anything is written.
  let equation = $state.raw<{ text: string; place: EquationPlace; context: string; section: string } | null>(null)
  const equationOpen = $derived(equation !== null)
  // The one list of the builders, for every guard that keeps the document still
  // while one is up.
  const builderOpen = $derived(chartOpen || tableOpen || equationOpen)
  let chartInitial: BuilderState | null = $state(null)
  let chartTarget: { from: number; to: number; info: string } | null = null

  function openChartBuilder() {
    // A second trigger while the builder is already open must be a no-op,
    // not a way to silently retarget it: ChartBuilder reads `initial` once at
    // mount, so reassigning chartInitial here would be ignored — but
    // chartTarget WOULD update, turning a pending insert into a replace of
    // whatever block the cursor happens to be in.
    if (builderOpen) return
    if (newOpen || styleFinderOpen || tutorialOpen) return
    // Same guard as applyFormat: menu items fire regardless of focus, so
    // without it this would act on the hidden document behind the welcome pane.
    if (showWelcome) return
    // The unsaved-changes confirm dialog must stay the only modal on screen —
    // opening the builder on top of it would leave its buttons keyboard-
    // reachable behind a chart modal with no focus trap. The AI dialogs open
    // over a builder, never under one.
    if (pendingAction || aiDialog) return

    const block = editor.enclosingChartBlock()
    if (!block) {
      chartInitial = null
      chartTarget = null
      showChartBuilder()
      return
    }

    // An empty fence has no JSON to read, but that's not a refusal case: a
    // fresh builder targeted at replacing this (empty) block is exactly the
    // right thing to open.
    if (block.spec.trim() === '') {
      chartInitial = null
      chartTarget = { from: block.from, to: block.to, info: block.info }
      showChartBuilder()
      return
    }

    const result = readSpec(block.spec)
    if (!result.ok) {
      toast(
        result.reason === 'invalid-json'
          ? "That chart block isn't valid JSON, so it can't be opened here."
          : refusalMessage(result.unconsumed),
      )
      return
    }
    chartInitial = result.state
    chartTarget = { from: block.from, to: block.to, info: block.info }
    showChartBuilder()
  }

  function showChartBuilder() {
    openInAIMode(chartInitial === null)
    chartOpen = true
  }

  function commitChart(spec: string) {
    // A replaced chart keeps its whole info string, so a `{#fig:id}` label survives.
    const block = '```' + (chartTarget?.info ?? 'vega-lite') + '\n' + spec + '\n```'
    if (chartTarget) {
      // chartTarget is a raw offset pair captured when the builder opened and
      // never remapped against later document changes, so it cannot be
      // trusted blindly at commit time — guards elsewhere keep the document
      // still while the builder is open, but this is the safety net that
      // holds even if one of those guards is missing or a future change adds
      // a new way to edit the document. Re-check that the range still looks
      // like a vega-lite block before overwriting it.
      const current = editor.textInRange(chartTarget.from, chartTarget.to)
      if (!current.startsWith('```vega-lite') || !current.endsWith('```')) {
        toast("That chart moved while the builder was open, so it wasn't changed.")
        chartOpen = false
        chartInitial = null
        chartTarget = null
        return
      }
      editor.replaceRange(chartTarget.from, chartTarget.to, block)
    } else {
      editor.insertBlockAtCursor(block + '\n')
    }
    chartOpen = false
    chartInitial = null
    chartTarget = null
    // Every commit re-folds every vega-lite block in the document, including
    // ones the user had deliberately left unfolded — not just the block just
    // inserted or replaced.
    editor.runCommand(foldAllCodeBlocks)
  }

  // The equation window holds nothing to lose until it has shown an equation.
  let equationShown = $state(false)
  const builderHasWork = $derived(chartOpen || tableOpen || equationShown)

  // Go is told, so a close or quit asks first while a builder holds work
  // that is not yet in the document.
  $effect(() => {
    void DocumentService.SetBuilderOpen(builderHasWork)
  })

  // A close or quit that arrived while a builder was open, waiting on the
  // "Discard the chart?" dialog.
  let builderClose: 'close' | 'quit' | null = $state(null)
  const builderWord = $derived(chartOpen ? 'chart' : equationOpen ? 'equation' : 'table')

  function discardBuilderAndContinue() {
    const intent = builderClose
    builderClose = null
    if (!intent) return
    closeAIDialog()
    closeChartBuilder()
    closeTableBuilder()
    closeEquation()
    pendingAction = intent
    if (!dirty) finishPending()
  }

  function closeChartBuilder() {
    chartOpen = false
    chartInitial = null
    chartTarget = null
  }

  let tableInitial: PipeTable | null = $state(null)
  let tableTarget: { from: number; to: number } | null = null
  // The exact text captured at the target range when the builder opened.
  // commitTable compares against this rather than merely re-parsing the live
  // range: parsePipeTable is deliberately lenient about trailing rows (it
  // treats any non-blank line after the delimiter as a data row, pipes or
  // not), so a stray edit that inserts a bogus row ahead of the table's own
  // rows — pushing the tail of the original block out of the stashed
  // [from, to) window — still parses "successfully" even though it is no
  // longer the table that was opened. An exact-text check catches that;
  // parsePipeTable alone would not.
  let tableOriginalText = ''

  // Mirrors openChartBuilder guard for guard; see the comments there.
  function openTableBuilder() {
    if (builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    if (showWelcome) return
    if (pendingAction || aiDialog) return

    const block = editor.enclosingTable()
    if (!block) {
      tableInitial = null
      tableTarget = null
      showTableBuilder()
      return
    }
    // The caption is part of the range but not of the table.
    const result = parsePipeTable(editor.textInRange(block.from, block.tableTo))
    if (!result.ok) {
      // Rare: Lezer only produces a Table for text that is one. Refuse rather
      // than open a fresh builder targeted at a block we could not read.
      toast("That table couldn't be read, so it can't be opened here.")
      return
    }
    tableInitial = { ...result.table, caption: block.caption?.caption ?? '', label: block.caption?.label ?? undefined }
    tableTarget = { from: block.from, to: block.to }
    tableOriginalText = block.text
    showTableBuilder()
  }

  function showTableBuilder() {
    openInAIMode(tableInitial === null)
    tableOpen = true
  }

  function closeTableBuilder() {
    tableOpen = false
    tableInitial = null
    tableTarget = null
    tableOriginalText = ''
  }

  function commitTable(table: PipeTable) {
    const text = serializePipeTable(table)
    if (tableTarget) {
      // Same safety net as commitChart: the range was captured when the
      // builder opened and is not remapped, so prove it still holds the same
      // table before overwriting it.
      const current = editor.textInRange(tableTarget.from, tableTarget.to)
      if (current !== tableOriginalText) {
        toast("That table moved while the builder was open, so it wasn't changed.")
        closeTableBuilder()
        return
      }
      editor.replaceRange(tableTarget.from, tableTarget.to, text)
    } else {
      // Unlike commitChart's fence, a GFM table does not terminate itself —
      // its last row keeps absorbing whatever text follows until a blank
      // line breaks it, so a plain trailing '\n' here would turn the next
      // paragraph into a bogus table row. Separate with a blank line, unless
      // one is already there (or there is nothing after the cursor at all),
      // in which case a bare '\n' avoids tripling up into two blank lines.
      const separator = editor.isFollowedByBlankLine() ? '\n' : '\n\n'
      editor.insertBlockAtCursor(text + separator)
    }
    closeTableBuilder()
  }

  // Insert → Equation…, with the user's own provider key.
  let equationProblem = $state('')
  // The last provider there was a key for: the window still names it while
  // the key is missing.
  let equationProvider = $state<AIProvider>('anthropic')
  const recordName = $derived(path ? path.split('/').pop()!.replace(/\.[^.]*$/, '') + '.ai.json' : '')

  // Counts the documents opened, so that a window asked for in one does not
  // open in the next. A rename or Save As is the same document.
  let documentsOpened = 0
  /** `typed` is a $$ for the equation to replace. */
  type EquationWanted = { typed: { from: number; to: number } | null; doc: number }

  /** Where the equation would go, or null, and a toast if the cursor is why. */
  function placeWanted({ typed, doc }: EquationWanted): EquationPlace | null {
    if (doc !== documentsOpened || showWelcome || dialogOpen) return null
    if (typed && editor.textInRange(typed.from, typed.to) !== '$$') return null
    const at = typed ? typed.from : editor.blockPosition()
    const text = editor.currentText()
    const place = at === null ? null : equationPlace(text, at, typed?.to)
    if (!place) {
      toast('Put the cursor in the text to insert an equation.')
      return null
    }
    // Most LaTeX starts with a backslash, and a $ before it would pair with the
    // equation's own. Said now, as each request costs the author money.
    if (place.inline && !readsAsInline(text, place, '\\alpha')) {
      toast('Another $ in this paragraph would break the equation. Write it as \\$ first.')
      return null
    }
    return place
  }

  async function openEquation(typed: { from: number; to: number } | null) {
    if (showWelcome || dialogOpen) return
    const wanted: EquationWanted = { typed, doc: documentsOpened }
    // Read afresh, as a key can have been refused since. If that fails, the
    // state is what it was.
    await refreshAIState()
    if (!aiState.available || !placeWanted(wanted)) return
    if (aiState.hasKey && !aiState.problem) showEquationWindow(wanted)
    else askEquationKey(wanted, aiState.problem)
  }

  function askEquationKey(opens: EquationWanted | null, problem: string) {
    aiDialog = { kind: 'key', from: 'equation', provider: equationProvider, problem, opens }
  }

  function showEquationWindow(wanted: EquationWanted) {
    const place = placeWanted(wanted)
    if (!place) return
    const { from, to, inline } = place
    const text = editor.currentText()
    // What is read around it is without the typed $$.
    const around = text.slice(0, from) + text.slice(to)
    const line = inline ? around.slice(0, from).split('\n').length : insertionLine(around, from)
    equation = { text, place, context: precedingParagraph(around, line, inline), section: sectionAt(around, line) }
  }

  // The key is missing or was refused, and the window waits under the dialog.
  // While another dialog is up the key dialog waits too, until that one closes.
  // By then a new key may be stored, and the refusal was of the one before: no
  // dialog opens, and the window is told, so that it says to try again. When the
  // state could not be read, the refusal is taken at its word.
  let equationRefusal = $state.raw<((keyReplaced: boolean) => void) | null>(null)
  // Whether a key was saved over the window since the last refusal, and has not
  // worked yet. Its refusal is then no typing mistake: the check accepted it.
  let equationKeySaved = false
  async function equationKeyRefused(): Promise<boolean> {
    const asking = equation
    await refreshAIState()
    if (!asking || equation !== asking) return false
    return new Promise((resolve) => (equationRefusal = resolve))
  }
  $effect(() => {
    if (!equationRefusal || aiDialog || otherDialogOpen || leaving) return
    const answer = equationRefusal
    equationRefusal = null
    const keyReplaced = untrack(() => !aiReadFailed && aiState.hasKey && !aiState.problem)
    if (!keyReplaced) {
      const restricted = equationKeySaved && untrack(() => aiState.problem) === 'refused'
      equationKeySaved = false
      untrack(() => askEquationKey(null, restricted ? 'restricted' : aiState.problem))
    }
    answer(keyReplaced)
  })

  function sayRecordFailed(record: string) {
    toast(`The equation was inserted, but Halmos could not write ${record}.`)
  }

  function insertEquation(result: EquationResult) {
    if (!equation) return
    const { text, place, section } = equation
    if (editor.currentText() !== text) {
      equationProblem = 'The document changed while this window was open. Copy the LaTeX and insert it by hand.'
      return
    }
    if (place.inline && !readsAsInline(text, place, result.latex)) {
      equationProblem = 'Something else in this paragraph, such as a $ sign, would break this equation. Copy the LaTeX and insert it by hand.'
      return
    }
    const plan = place.inline ? planInlineInsert : planEquationInsert
    editor.insertEquation(plan(text, place.from, place.to, result.latex))
    const { description, corrections, context, by } = result
    const inserted = { ...by, description, corrections, context, latexGiven: result.given, latexInserted: result.latex, section }
    const record = recordName || 'the AI-use record'
    EquationService.Inserted(inserted).catch((err) => {
      console.warn('EquationService.Inserted:', err)
      sayRecordFailed(record)
    })
    leaveEquation()
  }

  function closeEquation() {
    equation = null
    equationShown = false
    equationProblem = ''
    equationRefusal = null
    equationKeySaved = false
  }

  // The window can have opened from the key dialog, which has gone, so the
  // browser may have nowhere to put the focus back.
  function leaveEquation() {
    closeEquation()
    void tick().then(() => editor.focus())
  }

  function applyFormat(name: string) {
    // Menu accelerators fire regardless of focus, so a guard is required:
    // without it, Cmd-B on the welcome screen would edit a hidden document —
    // and, for the same reason, Cmd-B while the chart builder modal is open
    // would edit the document behind it.
    // Find a Style… too: its search field holds the focus, not the editor.
    if (showWelcome || builderOpen || styleFinderOpen) return
    const cmd = FORMAT_COMMANDS[name]
    if (cmd) editor.runCommand(cmd)
  }

  // Edit → Find (#18). Same guard as applyFormat: the accelerators fire on
  // the welcome screen and over the builders too.
  function applyFind(cmd: string) {
    if (showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    if (cmd === 'open' || cmd === 'replace' || cmd === 'next' || cmd === 'previous') editor.find(cmd)
  }

  const FOLD_COMMANDS: Record<string, Command> = {
    'fold-block': foldCode,
    'unfold-block': unfoldCode,
    'fold-all-code': foldAllCodeBlocks,
    'unfold-all': unfoldAll,
  }

  function applyFold(name: string) {
    // Same guard as applyFormat: menu accelerators fire regardless of focus,
    // so without it a chord on the welcome screen — or with the chart
    // builder open — would act on a hidden document.
    if (showWelcome || builderOpen) return
    const cmd = FOLD_COMMANDS[name]
    if (cmd) editor.runCommand(cmd)
  }

  function insertCodeBlock(language: string) {
    // Same guard as applyFormat and applyFold: menu items fire regardless of
    // focus, so without it this would write into the hidden document behind
    // the welcome pane — or into the one behind the chart builder, which
    // cannot intercept an event arriving through Go's bus.
    if (showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    editor.insertCodeBlockAtCursor(language)
  }

  // Export → Export HTML…. The page is built from the rendered preview, which
  // only exists here, so Go only asks where and writes. htmlExport and the
  // KaTeX assets it loads are imported on first use: they are not part of
  // the startup bundle.
  // The header and footer come from the frontmatter, the title from the
  // first heading in the outline (lib/pageFurniture.ts); the bookmarks and
  // properties from the outline and frontmatter (lib/pdfOutline.ts).
  function exportPDF() {
    const furniture = pageFurniture(fm, outline[0]?.text ?? '', filename)
    void DocumentService.ExportPDF(path ?? '', furniture, pdfOutline(outline, fm)).catch((e) => toast(String(e)))
  }

  async function exportHTML() {
    if (showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    const docPath = path ?? ''
    try {
      const target = await DocumentService.ChooseHTMLExportPath(docPath)
      if (!target) return
      // The panel is not modal to the webview: the document may have
      // changed, and a page built from the new one would be saved under the
      // old one's name with its images resolved against the wrong folder.
      const moved = () => (path ?? '') !== docPath || showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen
      if (moved()) {
        toast('Export cancelled: the document changed')
        return
      }
      const { buildStandaloneHTML, loadExportStyles } = await import('./lib/htmlExport')
      const { css, katexCss } = await loadExportStyles()
      const root = await preview.exportRoot()
      // exportRoot waits up to 10 s for charts and diagrams to hydrate.
      if (moved()) {
        toast('Export cancelled: the document changed')
        return
      }
      const page = await buildStandaloneHTML(root, {
        title: (filename ?? 'Untitled').replace(/\.[^.]+$/, ''),
        bodyFont: bodyFontStack(bodyFont),
        css,
        katexCss,
        inlineImage: (src) => DocumentService.ReadImageDataURI(docPath, src).catch(() => null),
      })
      await DocumentService.WriteHTMLExport(target, page)
      toast(`Exported ${target.split('/').pop()}`)
    } catch (e) {
      toast(`Could not export HTML: ${e}`)
    }
  }

  // Export → Export Word… / Export LaTeX…. The document is converted by Pandoc
  // on the Halmos portal (PortalService.Export); everything sent is built
  // here from what the editor holds, and checked first, because a refusal
  // the document caused is counted against the person's limits. The first export on
  // a Mac that is not connected asks to connect, then carries on.
  async function exportPandoc(format: ExportFormat) {
    if (showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    const acct = await PortalService.Account()
    if (!acct.signedIn) {
      if (acct.error) {
        toast(messageFor(acct.error, format).text)
        return
      }
      pendingExport = format
      connectState = { kind: 'ask' }
      return
    }
    await runExport(format)
  }

  const formatName = (format: ExportFormat) => (format === 'docx' ? 'Word' : 'LaTeX')

  async function runExport(format: ExportFormat) {
    if (showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    const docPath = path ?? ''
    const source = content
    try {
      const target = await PortalService.ChooseExportPath(format, docPath)
      if (!target) return
      // As exportHTML: the panel is not modal to the webview.
      // Unlike the HTML page, the request is built from the text, matched
      // against what the preview drew, so an edit made meanwhile cancels too.
      const moved = () =>
        (path ?? '') !== docPath || content !== source || showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen
      if (moved()) {
        toast('Export cancelled: the document changed')
        return
      }
      const body = await buildConvertBody(format, docPath, source)
      if (moved()) {
        toast('Export cancelled: the document changed')
        return
      }
      const problem = checkRequest(body)
      if (problem) {
        toast(problemMessage(problem))
        return
      }
      toast(`Exporting to ${formatName(format)}…`)
      const err = await PortalService.Export(target, body as ConvertRequest)
      if (err) {
        handlePortalError(err, format)
        return
      }
      toast(`Exported ${target.split('/').pop()}`, {
        label: 'Show in Finder',
        run: () => void PortalService.RevealExport(target),
      })
    } catch (e) {
      toast(`Could not export to ${formatName(format)}: ${e}`)
    }
  }

  // buildConvertBody gathers the request: for Word, charts and diagrams as
  // the preview drew them and each local image read beside the document
  // (anything not PNG, JPEG or GIF redrawn as PNG); the citation style's XML;
  // and only the cited part of the bibliography.
  async function buildConvertBody(format: ExportFormat, docPath: string, source: string): Promise<ConvertBody> {
    let markdown = source
    markdown = labelForExport(markdown)
    markdown = abstractReferencesForExport(markdown)
    markdown = authorsForExport(markdown)
    markdown = tocMarkerForExport(markdown)
    const images: Record<string, string> = {}
    if (format === 'docx') {
      const root = await preview.exportRoot()
      const diagrams = replaceDiagramFences(markdown, await diagramImages(root))
      markdown = diagrams.markdown
      Object.assign(images, diagrams.images)
    }
    const plan = planImages(markdown, format, docPath !== '')
    const resolved: ResolvedImage[] = []
    for (const ref of plan.refs) {
      const img = await PortalService.ReadExportImage(docPath, ref.src)
      let ext: ResolvedImage['ext'] = null
      let data = img.base64
      if (!img.error) {
        if (img.mime === 'image/png') ext = 'png'
        else if (img.mime === 'image/jpeg') ext = 'jpg'
        else if (img.mime === 'image/gif') ext = 'gif'
        else {
          // At its own size: a photo doubled would pass the 8 MB limit.
          data = await toPng(`data:${img.mime};base64,${img.base64}`, 1).catch(() => '')
          if (data) ext = 'png'
        }
      }
      if (ext) images[`${ref.key}.${ext}`] = data
      resolved.push({ key: ref.key, src: ref.src, ext })
    }
    markdown = finalizeImages(plan.markdown, resolved)
    // The style that formats: a dependent style's parent, as in the preview.
    const resolvedXml =
      fmCsl && !isBundledStyle(fmCsl)
        ? (await StyleService.ResolveStyle(fmCsl, docPath, true).catch(() => null))?.xml || null
        : await loadStyleXml(fmCsl ?? 'apa')
    let csl = resolvedXml ?? (await loadStyleXml('apa')) ?? undefined
    // The same reference formatting options the preview uses.
    if (csl !== undefined && hasStyleOptions(styleOptions.options)) csl = applyStyleOptions(csl, styleOptions.options)
    const bibText =
      fmBibliography && path ? await DocumentService.ReadBibliography(fmBibliography, path).catch(() => '') : ''
    const bibliography = buildBibliography(markdown, bibText)
    if (bibliography) markdown = withReferencesHeading(markdown)
    const body: ConvertBody = { format, markdown, csl, bibliography }
    if (format === 'docx' && Object.keys(images).length) body.images = images
    // The same running header and footer Export PDF draws.
    const furniture = pageFurniture(fm, outline[0]?.text ?? '', filename)
    if (furniture.header || furniture.footer) body.pageFurniture = furniture
    return body
  }

  function handlePortalError(err: PortalError, format: ExportFormat) {
    const m = messageFor(err, format)
    if (m.action === 'connect') {
      pendingExport = format
      connectState = { kind: 'ask' }
    } else if ((m.action === 'pricing' || m.action === 'billing') && err.pricingURL) {
      portalAlert = { text: m.text, button: m.action === 'pricing' ? 'See Plans' : 'Open Billing', url: err.pricingURL }
    } else {
      toast(m.text)
    }
  }

  async function startConnect() {
    if (connectState?.kind === 'starting' || connectState?.kind === 'waiting') return
    connectState = { kind: 'starting' }
    const info = await PortalService.StartPairing()
    // Cancelled while the code was asked for: Go has already dropped it.
    if (connectState?.kind !== 'starting') return
    if (info.error) {
      connectState = { kind: 'failed', message: messageFor(info.error, 'docx').text }
      return
    }
    connectState = { kind: 'waiting', code: info.userCode, url: info.verificationURL }
  }

  function cancelConnect() {
    if (connectState?.kind === 'waiting' || connectState?.kind === 'starting') void PortalService.CancelPairing()
    connectState = null
    pendingExport = null
  }

  function onPairing(ev: { state: string; email?: string; error?: PortalError | null }) {
    if (connectState?.kind !== 'waiting') return
    if (ev.state === 'approved') {
      void refreshArticle()
      const resume = pendingExport
      pendingExport = null
      if (resume) {
        connectState = null
        toast(`Connected as ${ev.email || 'your Halmos account'} · a confirmation email was sent`)
        if (resume === 'publish') void startPublish()
        else void runExport(resume)
      } else {
        connectState = { kind: 'connected', email: ev.email ?? '' }
      }
    } else if (ev.state === 'denied') {
      connectState = { kind: 'failed', message: 'The request was denied.' }
    } else if (ev.state === 'expired') {
      connectState = { kind: 'failed', message: 'The code expired before it was approved.' }
    } else {
      connectState = {
        kind: 'failed',
        message: ev.error ? messageFor(ev.error, 'docx').text : 'Something went wrong while connecting.',
      }
    }
  }

  // App menu → Account…: who this Mac is connected as, read fresh each time.
  async function openAccount() {
    accountOpen = true
    account = null
    accountProblem = ''
    const info = await PortalService.Account()
    account = info
    accountProblem = info.error ? messageFor(info.error, 'docx').text : ''
  }

  // My articles → Open Document: as Open Recent, but the open document only
  // needs the dialog out of its way.
  function openArticleDocument(p: string) {
    if (p !== path && (builderOpen || newOpen || styleFinderOpen || tutorialOpen)) {
      toast('Close the other window first.')
      return
    }
    accountOpen = false
    if (p !== path) requestOpenRecent(p)
  }

  async function signOut() {
    await PortalService.SignOut()
    account = { ...(account as AccountInfo), signedIn: false, email: '', seatSource: '', seatStatus: '', error: null }
    accountProblem = ''
  }

  // File → Publish… and Unpublish…. The article is built from the preview
  // and checked in the Publish dialog (lib/publishFlow.ts); Go sends it. A
  // new article's id is written into the document, which is then saved: the
  // id is the only link to the article.
  let publishOpen = $state(false)
  let publishTarget = $state<PublishTarget>({ kind: 'new', articleID: '', version: 0, licence: '', url: '', originalPath: '' })
  let publishPrepared = $state.raw<Prepared | null>(null)
  /** Set when the last build threw; the dialog says it and offers no Publish. */
  let publishPrepareError = $state('')
  // The Publish dialog's contents choice, kept in the settings.
  let publishContents = $state(true)
  async function setPublishContents(keep: boolean) {
    publishContents = keep
    preparePublishSoon.cancel()
    void preparePublish()
    try {
      const current: Settings = await SettingsService.Settings()
      await SettingsService.ChangeSettings(current, { ...current, publishContents: keep })
    } catch (err) {
      toast(`Could not save the contents choice: ${err}`)
    }
  }
  /** True from Publish pressed until the portal answers. */
  let publishSending = false
  let publishGeneration = 0
  // Downloads for the open dialog, so rebuilding on each edit fetches nothing again.
  const publishRemoteImages = remoteImageCache((url) => PortalService.ReadRemoteImage(url))
  let unpublishAsk = $state<{ id: string; title: string } | null>(null)

  const publishBlocked = () => showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen

  // A second Publish… while the dialog is open brings it forward: starting
  // again would rebuild under the author and could race a send in flight.
  function focusPublishDialog() {
    const d = document.querySelector<HTMLDialogElement>('dialog.publish-dialog')
    const button =
      d?.querySelector<HTMLButtonElement>('.modal-buttons .primary:not(:disabled)') ??
      d?.querySelector<HTMLButtonElement>('button:not(:disabled)')
    button?.focus()
  }

  async function openPublish() {
    if (publishMenuAction('publish', { open: publishOpen, sending: publishSending }) === 'focus') {
      focusPublishDialog()
      return
    }
    if (publishBlocked()) return
    // Images and the bibliography resolve against the document's folder,
    // and the id is written into the file.
    if (!path) {
      toast('Save the document before publishing.', { label: 'Save As…', run: () => void saveAs() })
      return
    }
    const acct = await PortalService.Account()
    if (!acct.signedIn) {
      if (acct.error) {
        toast(publishMessage(acct.error).text)
        return
      }
      pendingExport = 'publish'
      connectState = { kind: 'ask' }
      return
    }
    await startPublish()
  }

  async function startPublish() {
    if (publishBlocked() || !path) return
    const docPath = path
    const t = await PortalService.PublishTarget(docPath, fm['halmos-article'] ?? '')
    if (path !== docPath || publishBlocked()) return
    if (t.error || !t.kind) {
      const m = publishMessage(t.error ?? { status: 0, code: 'server_error' })
      if (m.offer === 'connect') {
        pendingExport = 'publish'
        connectState = { kind: 'ask' }
      } else {
        toast(m.text)
      }
      return
    }
    publishTarget = t
    publishPrepared = null
    publishPrepareError = ''
    publishOpen = true
    void preparePublish()
  }

  // Builds from the text as it is now, rendered into the preview first so
  // the two agree. A build that a newer one overtook is dropped. A build that
  // throws leaves no article to send: the dialog says why and offers no
  // Publish until a later build succeeds.
  async function preparePublish(): Promise<Prepared | null> {
    const generation = ++publishGeneration
    const docPath = path ?? ''
    const source = content
    let p: Prepared
    try {
      updatePreview.cancel()
      renderInto(source)
      flushSync()
      const root = await preview.exportRoot()
      let bibText = ''
      let bibliographyMissing = false
      if (fmBibliography && docPath) {
        try {
          bibText = await DocumentService.ReadBibliography(fmBibliography, docPath)
        } catch {
          bibliographyMissing = true
        }
      }
      p = await prepareArticle({
        root,
        markdown: source,
        docPath,
        contents: publishContents,
        bibText,
        bibliographyMissing,
        unknown,
        crossrefs: lastCrossrefs,
        deps: {
          readImage: (src) => PortalService.ReadExportImage(docPath, src),
          readRemoteImage: publishRemoteImages.read,
          toPng,
          canvasToPng,
        },
      })
    } catch (err) {
      if (generation !== publishGeneration || !publishOpen) return null
      publishPrepared = null
      publishPrepareError = prepareFailure(err)
      return null
    }
    if (generation !== publishGeneration || !publishOpen) return null
    publishPrepared = p
    publishPrepareError = ''
    return p
  }

  const preparePublishSoon = debounce(() => void preparePublish(), 500)
  $effect(() => {
    void content
    if (untrack(() => publishOpen)) preparePublishSoon()
  })
  $effect(() => () => preparePublishSoon.cancel())

  // `licence` is the picker's choice, null when the document sets one.
  async function sendPublish(licence: LicenceId | null, asNewArticle: boolean, changeNote: string, topics: string[]): Promise<PublishResult> {
    preparePublishSoon.cancel()
    // Only the build the author saw is sent. If the text changed since, the
    // new build is shown instead, and Publish is pressed again.
    let p = publishPrepared
    const stale = !p || p.source !== content || p.docPath !== (path ?? '') || p.contents !== publishContents
    if (stale) {
      await preparePublish()
      p = null
    }
    const t = publishTarget
    const req = p && publishRequest(p, licence, asNewArticle ? '' : t.articleID, asNewArticle ? 0 : t.version, changeNote, topics)
    if (!req) {
      return {
        id: '', url: '', versionURL: '', status: '', publishedAt: '', updatedAt: '', version: 0, removed: 0,
        error: { status: 0, code: 'changed' },
      }
    }
    let r: PublishResult
    publishSending = true
    try {
      r = await PortalService.Publish(req)
    } finally {
      publishSending = false
    }
    if (r.error) {
      // The portal holds a newer version: the next try builds on it.
      if (r.error.code === 'version_conflict' && r.error.version) publishTarget = { ...publishTarget, version: r.error.version }
      if (publishMessage(r.error).offer === 'connect') {
        closePublish()
        pendingExport = 'publish'
        connectState = { kind: 'ask' }
      }
      return r
    }
    if (path !== req.docPath) {
      toast(`Published, but the document was closed, so it does not carry the article's id (${r.id}).`)
      return r
    }
    // Into the text as it is now, as one undoable change, then saved.
    const kept = await recordArticleId(r.id, {
      text: () => content,
      replace: (text) => editor.reloadContent(text, true),
      save,
    })
    if (kept === 'unsaved') toast('Published. Save the document to keep its link to the article.')
    if (kept === 'unwritten') toast(`Published, but the article's id (${r.id}) could not be written into the document.`)
    articleState = null // what the portal said before this publish
    void refreshArticle()
    return r
  }

  function closePublish() {
    preparePublishSoon.cancel()
    publishRemoteImages.clear()
    publishGeneration++
    publishOpen = false
    publishPrepared = null
    publishPrepareError = ''
  }

  function requestUnpublish() {
    if (publishMenuAction('unpublish', { open: publishOpen, sending: publishSending }) === 'refuse') {
      toast('Close the Publish dialog first.')
      return
    }
    if (publishBlocked()) return
    const id = fm['halmos-article']
    if (!id) {
      toast('This document is not published.')
      return
    }
    const title = fm.title ? plainText(fm.title) : ''
    unpublishAsk = { id, title: title || (filename ?? 'Untitled') }
  }

  // The id stays in the frontmatter: publishing again is a new version at
  // the same address.
  async function confirmUnpublish() {
    const ask = unpublishAsk
    unpublishAsk = null
    if (!ask) return
    const st = await PortalService.Unpublish(ask.id)
    if (st.error) {
      const m = publishMessage(st.error)
      if (m.offer === 'connect') {
        pendingExport = null
        connectState = { kind: 'ask' }
      } else {
        toast(m.text)
      }
      return
    }
    if (ask.id === articleID) {
      articleGeneration++ // an answer still on its way is older than this one
      articleChecking = false
      articleError = null
      articleState = st
    }
    toast(`Unpublished '${ask.title}'.`)
  }

  // Where the published document stands (lib/articleStatus.ts), for the
  // status bar and File → Article Status…. This Mac's record answers as the
  // document opens; the portal is asked once the id has stood still, so
  // typing one asks nothing on the way, and again when the dialog opens. A
  // failure shows only in the dialog.
  const ARTICLE_CHECK_DELAY_MS = 1000
  const NO_RECORD: PublishedRecord = { known: false, version: 0, url: '', status: '', updatedAt: '', fingerprint: '', originalPath: '' }
  const articleID = $derived.by(() => {
    const id = fm['halmos-article'] ?? ''
    return path && ARTICLE_ID_RE.test(id) ? id : ''
  })
  let articleRecord = $state.raw<PublishedRecord>(NO_RECORD)
  let articleState = $state.raw<ArticleState | null>(null)
  let articleError = $state.raw<PortalError | null>(null)
  let articleChecking = $state(false)
  let articleEdited = $state<boolean | null>(null)
  let articleStatusOpen = $state(false)
  let articleGeneration = 0
  const articleStatus = $derived(articleID ? statusLabel(articleRecord, articleState, articleEdited) : null)

  async function refreshArticle(wait = 0) {
    const generation = ++articleGeneration
    const id = articleID
    const docPath = path
    articleChecking = false
    if (!id || !docPath) return
    const rec = await PortalService.PublishedRecord(docPath, id).catch(() => NO_RECORD)
    if (generation !== articleGeneration) return
    articleRecord = rec
    articleChecking = true
    if (wait > 0) {
      await new Promise((r) => setTimeout(r, wait))
      if (generation !== articleGeneration) return
    }
    const st = await PortalService.Article(id).catch(() => null)
    if (generation !== articleGeneration) return
    articleChecking = false
    articleError = st ? (st.error ?? null) : { status: 0, code: 'network' }
    if (st && !st.error) articleState = st
  }

  $effect(() => {
    void articleID
    void path
    untrack(() => {
      articleRecord = NO_RECORD
      articleState = null
      articleError = null
      articleEdited = null
      void refreshArticle(ARTICLE_CHECK_DELAY_MS)
    })
  })

  // Compared a moment after the last edit: it reads the whole text.
  const compareArticle = debounce(() => {
    articleEdited = articleID ? editedSince(articleRecord, articleState, content) : null
  }, 300)
  $effect(() => {
    void content
    void articleRecord
    void articleState
    compareArticle()
  })
  $effect(() => () => {
    compareArticle.cancel()
    articleGeneration++
  })

  function openArticleStatus() {
    if (publishOpen) {
      toast('Close the Publish dialog first.')
      return
    }
    if (publishBlocked()) return
    articleStatusOpen = true
    void refreshArticle()
  }

  // Format → Citation Style. Writes `csl:` through the editor so it is one
  // undo step and marks the document dirty like any other edit. `find`
  // opens Find a Style…; anything else is a bundled or installed style's id.
  async function applyCitationStyle(choice: string) {
    // Same guard as applyFormat: the menu fires over the welcome pane and
    // over the builders and the New dialog.
    if (showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    if (choice === 'find') {
      styleFinderOpen = true
      return
    }
    if (!STYLE_IDS.includes(choice)) {
      const installed = (await StyleService.Installed().catch(() => null)) ?? []
      if (!installed.some((st) => st.id === choice)) return
      if (showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    }
    writeCitationStyle(choice)
  }

  function writeCitationStyle(value: string) {
    const change = frontmatterKeyChange(content, 'csl', value)
    // Choosing the style already written would only dirty the document.
    if (content.slice(change.from, change.to) === change.insert) return
    editor.applyChange(change.from, change.to, change.insert)
  }

  // Find a Style… installed the style; an id needs no saved document.
  function useFoundStyle(id: string) {
    // Closed meanwhile (the document was closed): this is no longer the
    // document the style was chosen for.
    if (!styleFinderOpen) return
    styleFinderOpen = false
    if (showWelcome || builderOpen || newOpen) return
    writeCitationStyle(id)
  }

  // Find a Style… → Choose a file…, for a style not in the repository.
  async function chooseStyleFile() {
    styleFinderOpen = false
    if (showWelcome || builderOpen || newOpen) return
    if (path === null) {
      toast('Save the document before choosing a style file')
      return
    }
    const docPath = path
    let chosen = ''
    try {
      chosen = await DocumentService.ChooseCitationStyle()
    } catch (e) {
      toast(String(e))
      return
    }
    if (!chosen) return
    // The panel is not modal to the webview: the document may have changed.
    if (path !== docPath || showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    writeCitationStyle(bibliographyReference(chosen, docPath))
  }

  let styleFinderOpen = $state(false)

  // Help → Getting Started. GettingStarted.svelte gets the tutorial written;
  // its entry then opens like a recent file, so an unsaved document is asked
  // about first.
  let tutorialOpen = $state(false)

  // Help → Acknowledgements: the third-party licence notices. Any command
  // closes it first (beforeCommand below), so it never sits under another
  // dialog.
  let acknowledgementsOpen = $state(false)

  function requestAcknowledgements() {
    if (builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    acknowledgementsOpen = true
  }

  function requestTutorial() {
    if (builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    tutorialOpen = true
  }

  function tutorialStarted(result: TutorialResult) {
    if (!tutorialOpen) return
    tutorialOpen = false
    requestOpenRecent(result.entry)
    if (result.needsUpdate) toast('This is the tutorial that came with Halmos. An update brings the latest.')
  }

  const PASTE_EXTENSIONS: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
  }

  // The binding takes []byte, which Wails sends as a base64 string.
  function blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () => reject(reader.error)
      reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
      reader.readAsDataURL(blob)
    })
  }

  // Editor paste handler for a clipboard that holds an image and no text. The
  // image file is written at once and is not part of undo; the link goes in
  // through the editor, so it dirties the document and undoes like any text.
  async function pasteImage(file: Blob, type: string) {
    if (showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    if (path === null) {
      toast('Save the document before pasting images')
      return
    }
    const ext = PASTE_EXTENSIONS[type]
    if (!ext) {
      toast('This image type cannot be pasted')
      return
    }
    const docPath = path
    try {
      if (file.size === 0) throw new Error('the pasted image is empty')
      const rel = await DocumentService.SavePastedImage(docPath, await blobToBase64(file), ext)
      // The write is async: do not drop a link into a different document.
      if (path !== docPath || showWelcome || builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
      editor.insertImageLink(rel)
    } catch (e) {
      toast(`Could not paste the image: ${e}`)
    }
  }

  function onEditorChange(text: string) {
    content = text
    // Back to the text the window was opened on: Insert works again.
    if (text === equation?.text) equationProblem = ''
    welcomeDismissed = true
    updatePreview(text)
    recountUnknownSoon(text)
  }

  // `cursor` is 'end' for a document created a moment ago, so typing starts
  // below its frontmatter; the 'start' default is for opening a file, which
  // must not relocate where ⌘⇧C and the Format-menu commands act.
  function loadDocument(
    docPath: string,
    docContent: string,
    cursor: 'start' | 'end' | { from: number; to: number } = 'start',
    givenUp: string | null = null,
  ) {
    // Before anything changes: the keeper must not read the swap from a
    // dirty old document to a clean new one as a save of the old one. The
    // draft of text typed since Don't Save stays: only `givenUp` was given up.
    if (content === givenUp) drafts.giveUp(path ?? '')
    else drafts.reset()
    documentsOpened++
    draftWriteWarned = false
    // A swap makes any pending offer moot; the draft file stays on disk and
    // is offered again when that document is next opened.
    recovery = null
    disk.reset()
    // The question was about the document going away; nothing is written.
    answerOverwrite(false)
    path = docPath
    content = docContent
    welcomeDismissed = true
    editor.setContent(docContent, cursor) // fires onEditorChange, queueing a render
    savedContent = docContent
    // Render now rather than after the debounce, and drop the queued pass: it
    // would only re-render this same text.
    updatePreview.cancel()
    renderInto(docContent)
    void refreshRecents()
    void offerDraft(docPath)
  }

  // Asks Go whether a draft is worth offering for docPath ('' for untitled)
  // and raises the dialog if so. Go has already dropped a draft the file has
  // caught up with, so found means newer and different. A failure to ask is
  // logged, not shown: the cost is one missed offer.
  async function offerDraft(docPath: string) {
    try {
      // The same file can be opened again to go back to what is on disk: the
      // draft given up for it must be gone before Go looks.
      await drafts.settle()
      const draft: Draft = await DocumentService.RecoverDraft(docPath)
      if (!draft.found) return
      // The document may have been swapped again while we waited.
      if ((path ?? '') !== docPath) return
      recovery = { key: docPath, content: draft.content, changed: draft.changed }
    } catch (err) {
      console.warn('RecoverDraft:', err)
    }
  }

  function restoreDraft() {
    const draft = recovery
    recovery = null
    if (!draft) return
    // Before the next draft is written, which replaces the entries kept with it.
    if (draft.key === '') {
      void DocumentService.RestorePendingRecord().catch((err) => console.warn('RestorePendingRecord:', err))
    }
    // savedContent is left as the file's text (or '' for untitled), so the
    // restored document is dirty: nothing on disk holds this text yet. The
    // draft file itself stays until the next clean transition — it is still
    // the only copy.
    editor.setContent(draft.content, 'start') // fires onEditorChange, queueing a render
    content = draft.content
    welcomeDismissed = true
    updatePreview.cancel()
    renderInto(draft.content)
  }

  // Closes the dialog without touching the draft file: Esc (or any other
  // native dismissal) must not be destructive. The draft stays on disk and
  // is offered again the next time this document is opened, the same as a
  // document swap.
  function dismissRecovery() {
    recovery = null
    // A first launch with no recents goes to the template, as it would have
    // without a draft to ask about. Only the untitled path can be here with
    // an empty buffer.
    if (path === null && content === '' && recents.length === 0) doNew()
  }

  // document:changed from Go's watcher. Halmos's own saves never send it.
  // A clean document takes the new text without asking; a dirty one asks.
  function onDiskChange(change: DiskChange) {
    if (disk.changed(change, path, () => dirty) === 'reload') useDiskVersion(change, false)
  }

  // `undoable` is false for the silent reload and true for Use File, so ⌘Z
  // brings back the text the user chose to replace.
  function useDiskVersion(change: { version: string; content: string }, undoable: boolean) {
    editor.reloadContent(change.content, undoable) // fires onEditorChange, queueing a render
    content = change.content
    savedContent = change.content
    acceptDiskVersion(change.version)
  }

  // A failure is logged, not shown: the cost is one extra conflict question
  // at the next Save.
  function acceptDiskVersion(version: string) {
    void DocumentService.AcceptDiskVersion(version).catch((err) => console.warn('AcceptDiskVersion:', err))
  }

  // Keep Mine, and Esc: the edits stay and stay unsaved, and the file's
  // version becomes the base, so the next Save does not ask about it again.
  function keepMine() {
    const change = disk.keepMine()
    if (change) acceptDiskVersion(change.version)
  }

  function useFile() {
    const change = disk.useFile()
    if (change) useDiskVersion(change, true)
  }

  // document:moved: another program renamed or moved the open file. Go has
  // already re-pointed its tracking, moved the draft and added the new path
  // to recents; the path effects re-arm the bibliography watcher and re-key
  // the draft keeper.
  function onDiskMove(move: { from: string; to: string }) {
    const to = disk.moved(move, path)
    if (to === null) return
    path = to
    toast(`Moved to ${to.split('/').slice(-2).join('/')}`)
    void refreshRecents()
  }

  // document:deleted: the text stays open, unsaved, until Save recreates it.
  function onDiskDelete(gone: { path: string }) {
    if (!disk.deleted(gone, path)) return
    toast(`"${filename}" was deleted. Save will recreate it.`)
  }

  // Resolves true on Overwrite, false on Cancel or Esc. A second ask (a Save
  // from the unsaved-changes dialog while this one is up) answers the first
  // with false, so that save() does not wait for ever.
  function askOverwrite(): Promise<boolean> {
    answerOverwrite(false)
    return new Promise((resolve) => (overwriteAnswer = resolve))
  }

  function answerOverwrite(overwrite: boolean) {
    const resolve = overwriteAnswer
    overwriteAnswer = null
    resolve?.(overwrite)
  }

  function discardRecoveredDraft() {
    // Captured before dismissRecovery clears `recovery`: the key the draft
    // was offered under, not the live path, which the first-launch
    // fallthrough below may already have moved on from.
    const key = recovery?.key ?? path ?? ''
    dismissRecovery()
    void DocumentService.DiscardDraft(key).catch((err) => console.warn('DiscardDraft:', err))
  }

  // The first-launch question, answered once. Both answers are stored, so
  // the dialog never comes back; Esc is "Don't Check" for the same reason.
  async function answerUpdateQuestion(answer: 'on' | 'off') {
    askUpdates = false
    try {
      const current: Settings = await SettingsService.Settings()
      await SettingsService.ChangeSettings(current, { ...current, updateCheck: answer })
    } catch (err) {
      toast(`Could not save the update-check setting: ${err}`)
      return
    }
    if (answer === 'on') void checkForUpdates(false)
  }

  // manual: Help → Check for Updates…, which ignores the daily throttle and
  // always reports. Automatic: at launch, which only speaks up when there is
  // something to say — an offline launch must not nag.
  async function checkForUpdates(manual: boolean) {
    if (manual && builderOpen) {
      toast(`Finish or cancel the ${equationOpen ? 'equation' : 'chart or table'} before checking for updates.`)
      return
    }
    try {
      const result: UpdateResult = await UpdateService.CheckForUpdates(manual)
      if (result.available) {
        updateNotice = result
        return
      }
      if (manual) toast(`Halmos ${result.current} is up to date.`)
    } catch (err) {
      if (manual) toast(`Could not check for updates: ${err}`)
      else console.warn('CheckForUpdates:', err)
    }
  }

  function viewRelease() {
    const notice = updateNotice
    updateNotice = null
    if (notice) void Browser.OpenURL(notice.url)
  }

  async function refreshRecents() {
    recents = (await DocumentService.RecentFiles()) ?? []
  }

  // The start screen's Clear. With no recents the pane has nothing to show,
  // so this ends the way a first launch does: in a new templated document.
  async function clearRecents() {
    await DocumentService.ClearRecents()
    await refreshRecents()
    doNew()
  }

  async function refreshSettings() {
    const s: Settings = await SettingsService.Settings()
    syncScrolling = s.syncScrolling
    showOutline = s.showOutline
    autoSave = s.autoSave
    // Go clamps to the three values, so the cast is a spelling of what the
    // binding cannot express.
    updateCheck = s.updateCheck as UpdateCheckSetting
    spellCheck = s.spellCheck
    themeSetting = s.theme as ThemeSetting
    // Go normalises both on the way out, so the cast is a spelling of what
    // the binding cannot express rather than an unchecked assumption.
    chartWidth = s.chartWidth as ChartWidth
    figureAlign = s.figureAlignment as FigureAlignment
    paperSize = s.paperSize as PaperSize
    bodyFont = s.bodyFont
    publishContents = s.publishContents
    aiMode = s.aiMode as typeof aiMode
    aiModeRead = true
    if (aiAwaitsDefault) applyAIDefault()
    orientation = s.printOrientation as PageOrientation
    applyTheme(resolveTheme(themeSetting, systemPrefersDark))
  }

  // Scroll fires in bursts; one measurement per frame is plenty, and coalescing
  // keeps a fast scroll from forcing layout dozens of times.
  function onEditorScroll() {
    if (!syncScrolling || scrollFrame !== null) return
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = null
      if (!syncScrolling) return
      preview.syncToLine(editor.topVisibleLine(), editor.lineCount())
    })
  }

  function requestNew() {
    // menu:new fires regardless of focus (and regardless of whether the
    // chart builder modal is covering the editor), so this must refuse
    // rather than swap the whole document out from under an open modal.
    if (builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    if (dirty) {
      pendingAction = 'new'
      return
    }
    newGivenUp = null
    newOpen = true
  }

  // File → New… is two prompts: this dialog (bibliography? which style?) and
  // then the native save panel. The order is forced by the frontmatter: the
  // live `bibliography:` key names a `.bib` after the document's own stem,
  // which is not known until the panel has been answered.
  let newOpen = $state(false)
  // The text given up with Don't Save to get to the dialog, null for none.
  let newGivenUp: string | null = null

  async function createDocument(
    bibliography: BibliographyChoice | null,
    csl: string,
    start: { starter: StarterId; pageFurniture: boolean },
  ) {
    newOpen = false
    const givenUp = newGivenUp
    try {
      const chosen = await DocumentService.ChooseNewDocumentPath()
      if (!chosen) return // cancelled
      // The frontmatter value and CreateDocument's bibName are the same
      // string: both resolve against the document, so what the document
      // says is exactly what gets created (or, for an existing file, found).
      // Only an existing file needs the document's folder to be known, which
      // is why this runs after the save panel rather than in the dialog.
      const { name: bibName, seed } = bibliographyFor(bibliography, chosen)
      const text = newDocumentText(bibName === '' ? null : bibName, csl, start)
      const doc = await DocumentService.CreateDocument(chosen, text, bibName, seed)
      // A starter with a title placeholder opens with it selected, so typing
      // replaces it; otherwise typing continues below the frontmatter.
      loadDocument(doc.path, doc.content, titleSelection(doc.content) ?? 'end', givenUp)
    } catch (err) {
      toast(`Could not create document: ${err}`)
    }
  }

  function bibliographyFor(
    choice: BibliographyChoice | null,
    docPath: string,
  ): { name: string; seed: string } {
    if (choice === null) return { name: '', seed: '' }
    switch (choice.kind) {
      case 'same': {
        const stem = docPath.replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '')
        return { name: `${stem}.bib`, seed: BIBLIOGRAPHY_SEED }
      }
      case 'new':
        return { name: choice.name, seed: BIBLIOGRAPHY_SEED }
      case 'existing':
        // No seed: the file exists, and CreateDocument leaves an existing
        // file alone regardless.
        return { name: bibliographyReference(choice.path, docPath), seed: '' }
    }
  }

  // The first-launch scratch document: an untitled, templated buffer. Every
  // other route to a new document goes through createDocument above, which
  // saves and names the file first; this stays for the launch with nothing
  // to show, where a dialog before the window has even settled would be
  // hostile.
  function doNew() {
    drafts.reset()
    documentsOpened++
    draftWriteWarned = false
    // A swap makes any pending offer moot; the draft file stays on disk and
    // is offered again when that document is next opened.
    recovery = null
    disk.reset()
    answerOverwrite(false)
    path = null
    // Untitled: Go stops watching the old file and checking saves against it.
    void DocumentService.ForgetDocument().catch((err) => console.warn('ForgetDocument:', err))
    // 'end' lands the cursor (and focus) below the frontmatter so the user
    // can start typing immediately; loadDocument() below relies on the
    // 'start' default instead, since opening a file must not relocate where
    // ⌘⇧C and the Format-menu commands act.
    editor.setContent(NEW_DOCUMENT_TEMPLATE, 'end') // fires onEditorChange, queueing a render
    content = NEW_DOCUMENT_TEMPLATE
    // savedContent is seeded too: dirty is derived as content !== savedContent,
    // so seeding only content would make every new document dirty on creation
    // and prompt on close despite the user never touching it. The two
    // assignments must stay in the same synchronous block (no `await` or
    // `flushSync()` between them): Svelte defers effects to a microtask, so
    // as long as both run before the next tick, the Go side's SetDirty(dirty)
    // effect only ever observes the settled, non-dirty state. Splitting them
    // across a suspension point would let that effect fire on the transient
    // content !== savedContent gap and send SetDirty(true) for a fresh,
    // untouched template — prompting to save on close for a document the
    // user never edited.
    savedContent = NEW_DOCUMENT_TEMPLATE
    updatePreview.cancel() // the render below supersedes it
    renderInto(NEW_DOCUMENT_TEMPLATE)
    welcomeDismissed = true
  }

  function requestOpen() {
    // Same reasoning as requestNew: menu:open must not swap the document out
    // from under an open chart builder modal, or the New… dialog.
    if (builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    if (dirty) {
      pendingAction = 'open'
      // One may be left from an Open Recent whose save did not go through.
      pendingRecentPath = null
      return
    }
    void doOpen()
  }

  async function doOpen(givenUp: string | null = null) {
    try {
      const doc = await DocumentService.Open()
      if (!doc.path) return // cancelled
      loadDocument(doc.path, doc.content, 'start', givenUp)
    } catch (err) {
      toast(fileErrorText('open', err, 'file'))
    }
  }

  function requestOpenRecent(p: string) {
    // Same reasoning as requestNew: menu- and welcome-pane-triggered opens
    // must not swap the document out from under an open chart builder modal,
    // or the New… dialog.
    if (builderOpen || newOpen || styleFinderOpen || tutorialOpen) return
    if (dirty) {
      pendingAction = 'open'
      pendingRecentPath = p
      return
    }
    void openRecent(p)
  }

  async function openRecent(p: string, givenUp: string | null = null) {
    try {
      const doc = await DocumentService.OpenPath(p)
      loadDocument(doc.path, doc.content, 'start', givenUp)
    } catch (err) {
      toast(fileErrorText('open', err, p))
    }
  }

  /** Returns true if the document was saved (false = cancelled/failed). */
  async function save(): Promise<boolean> {
    const snapshot = content // what we're writing (content may change mid-await)
    try {
      if (path) {
        const docPath = path
        const result = await DocumentService.Save(docPath, snapshot, false)
        // Another program changed the file since Halmos last matched it, and
        // nothing was written. Replacing that is the user's call.
        if (result.conflict) {
          if (!(await askOverwrite())) return false
          // The document may have been closed or swapped while asking.
          if (path !== docPath) return false
          await DocumentService.Save(docPath, snapshot, true)
        }
      } else {
        const newPath = await DocumentService.SaveAs(snapshot)
        if (!newPath) return false // cancelled
        path = newPath
        // A rename starts a new document's one-toast-per-document guard;
        // the old path's failure (if any) says nothing about this one.
        draftWriteWarned = false
        void refreshRecents()
      }
      savedContent = snapshot
      // Saving the editor's text is keeping mine; Go's Save has re-tracked
      // the version on disk, so the Keep Mine / Use File question is moot.
      disk.reset()
      return true
    } catch (err) {
      toast(fileErrorText('save', err, path ?? ''))
      return false
    }
  }

  async function saveAs() {
    const snapshot = content
    try {
      const newPath = await DocumentService.SaveAs(snapshot)
      if (!newPath) return
      path = newPath
      savedContent = snapshot
      disk.gone = false
      // Same reasoning as the Save-As branch of save(): a new document
      // should not inherit a warning already shown for the old one.
      draftWriteWarned = false
      void refreshRecents()
    } catch (err) {
      toast(fileErrorText('save', err, path ?? ''))
    }
  }

  async function confirmSave() {
    // By the time save() resolves, the dirty effect has queued the draft's
    // discard, and finishPending's quit branch settles it.
    if (leaving) return
    const saved = await save()
    // Don't Save was pressed meanwhile, and it finishes what was asked for.
    if (leaving) return
    if (!saved) pendingAction = null
    // Text that changed during the save is not saved: the dialog stays.
    else if (!dirty) finishPending()
  }

  function cancelPending() {
    if (leaving) return
    pendingAction = null
    pendingRecentPath = null
  }

  // Set from when a close or quit gives up the changes, or has nothing left to
  // ask, until the document has gone. There is no way back in between: the text
  // counts as saved by then, so another question could only lose it.
  let leaving = $state(false)

  async function confirmDiscard() {
    // Before the changes are given up: Keep Editing must keep them unsaved.
    if (leaving || askAboutBuilderFirst()) return
    // New and Open can still be cancelled, or fail. The text stays unsaved, and
    // its draft stays, until loadDocument puts another document in its place.
    if (pendingAction === 'new' || pendingAction === 'open') {
      finishPending(true)
      return
    }
    leaving = true
    savedContent = content // treat current text as accepted; clears dirty
    disk.gone = false
    try {
      await DocumentService.SetDirty(false)
    } catch (err) {
      console.warn('SetDirty:', err)
    }
    // The dirty effect above has queued the draft's discard by now; a quit
    // that follows must not outrun it.
    await drafts.settle()
    finishPending(true)
  }

  // An equation asked for before a close or quit can arrive behind the
  // unsaved-changes dialog. It is asked about before the close goes on, while
  // the document's own changes are still unsaved, or once they are saved.
  function askAboutBuilderFirst(): boolean {
    if (!builderHasWork || (pendingAction !== 'quit' && pendingAction !== 'close')) return false
    builderClose = pendingAction
    pendingAction = null
    return true
  }

  /** `givenUp`: the author has given up the changes, so nothing more is asked. */
  function finishPending(givenUp = false) {
    if (!givenUp && askAboutBuilderFirst()) return
    const action = pendingAction
    const recentPath = pendingRecentPath
    pendingAction = null
    pendingRecentPath = null
    // With no action the close or quit has already gone through.
    if (!action) return
    if (action === 'quit' || action === 'close') {
      void leave(action)
      return
    }
    leaving = false
    const text = givenUp ? content : null
    if (action === 'new') {
      newGivenUp = text
      newOpen = true
    } else if (recentPath) void openRecent(recentPath, text)
    else void doOpen(text)
  }

  async function leave(how: 'quit' | 'close') {
    leaving = true
    // Whatever waited for the changes to be given up does not carry on after it.
    pendingAction = null
    pendingRecentPath = null
    // The window goes too, and a dialog must not flash up over it.
    equationRefusal = null
    try {
      await drafts.settle()
      await (how === 'quit' ? DocumentService.Quit() : DocumentService.CloseWindow())
    } catch (err) {
      console.warn('leave:', err)
    } finally {
      leaving = false
    }
  }

  function onDividerKeydown(e: KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const step = e.key === 'ArrowLeft' ? -2 : 2
    editorWidth = Math.min(80, Math.max(20, editorWidth + step))
  }

  function startDrag(e: MouseEvent) {
    e.preventDefault()
    const move = (ev: MouseEvent) => {
      editorWidth = Math.min(80, Math.max(20, (ev.clientX / window.innerWidth) * 100))
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  // Demo mode (demo.go, lib/demo.ts): the script's verbs map onto the same
  // functions the menus and builders call, so a recording shows exactly what
  // a person would see. Each action throws on what it cannot do, and the
  // player stops there and names the step.
  const demoActions: DemoActions = {
    async open(p) {
      const doc = await DocumentService.OpenPath(p)
      loadDocument(doc.path, doc.content)
    },
    goto: (line) => editor.goToLine(line),
    typeChar: (c) => editor.insertAtCursor(c),
    menu(name) {
      if (name === 'insert-chart') return openChartBuilder()
      if (name === 'insert-table') return openTableBuilder()
      const [verb, arg] = name.split(/\s+/, 2)
      if (verb === 'format' && arg && FORMAT_COMMANDS[arg]) return applyFormat(arg)
      throw new Error(`unknown menu name ${JSON.stringify(name)}`)
    },
    chart(spec) {
      if (!chartOpen) throw new Error('the chart builder is not open')
      commitChart(spec)
    },
    table(source) {
      if (!tableOpen) throw new Error('the table builder is not open')
      const parsed = parsePipeTable(source)
      if (!parsed.ok) throw new Error(`the body is not a pipe table (${parsed.reason})`)
      commitTable(parsed.table)
    },
    fullscreen: () => DemoService.Fullscreen(),
    record: (p) => DemoService.StartRecording(p),
    stop: () => DemoService.StopRecording(),
    async quit() {
      await drafts.settle()
      await DocumentService.Quit()
    },
  }

  // Go hid the window (#17): the app stays in the Dock, and a click on it
  // brings back the welcome pane rather than the document just closed. Only
  // reached clean — a dirty close goes through the unsaved-changes dialog
  // first — so there is nothing here to save.
  function closeDocument() {
    pendingAction = null
    pendingRecentPath = null
    leaving = false
    drafts.reset()
    documentsOpened++
    draftWriteWarned = false
    recovery = null
    disk.reset()
    answerOverwrite(false)
    // A builder or the New dialog left open would come back over the welcome
    // pane on the next Dock click, aimed at a document that is gone.
    closeAIDialog()
    closeChartBuilder()
    closeTableBuilder()
    closeEquation()
    newOpen = false
    styleFinderOpen = false
    tutorialOpen = false
    paletteOpen = false
    path = null
    void DocumentService.ForgetDocument().catch((err) => console.warn('ForgetDocument:', err))
    editor.setContent('')
    content = ''
    savedContent = ''
    welcomeDismissed = false
    updatePreview.cancel()
    renderInto('')
    // Mirrors first launch: with no recents the welcome pane has nothing to
    // show, so start a templated document instead.
    if (recents.length === 0) doNew()
  }

  // Something modal is on screen: a dialog, the New… sheet or a builder.
  // ⇧⌘P consults dialogOpen, and AI Mode…, which opens over a builder,
  // otherDialogOpen; the per-action guards above keep their own lists.
  // Publish… is apart: it is not modal, so the builders open while it is up,
  // and the AI dialogs that follow a key check must too.
  const otherModalOpen = $derived(
    newOpen ||
      styleFinderOpen ||
      tutorialOpen ||
      acknowledgementsOpen ||
      pendingAction !== null ||
      builderClose !== null ||
      recovery !== null ||
      disk.change !== null ||
      overwriteAnswer !== null ||
      equationAsk !== null ||
      missingOpen ||
      unknownOpen ||
      zoteroHelp !== null ||
      askUpdates ||
      updateNotice !== null ||
      connectState !== null ||
      articleStatusOpen ||
      unpublishAsk !== null ||
      accountOpen ||
      portalAlert !== null,
  )
  const otherDialogOpen = $derived(otherModalOpen || publishOpen)
  const dialogOpen = $derived(builderOpen || aiDialog !== null || otherDialogOpen)

  // The command palette (⇧⌘P, View → Command Palette…). It closes before
  // any other menu command runs (onMenu below), and focus goes back first —
  // to the editor, whose selection CodeMirror kept, or on the welcome screen
  // to whatever had it — so a command acts exactly as it would from the menu.
  let paletteOpen = $state(false)
  let paletteReturn: Element | null = null
  function togglePalette() {
    if (paletteOpen) {
      closePalette()
      return
    }
    if (dialogOpen) return
    paletteReturn = document.activeElement
    paletteOpen = true
  }
  function closePalette() {
    if (!paletteOpen) return
    paletteOpen = false
    // The field goes before focus moves and before any command runs, so
    // nothing sees a palette that is on its way out.
    flushSync()
    const back = paletteReturn
    paletteReturn = null
    if (!showWelcome) editor.focus()
    else if (back instanceof HTMLElement && back.isConnected) back.focus()
  }
  // A dialog that opens on its own (a change on disk, the update notice)
  // takes the focus; the palette just goes.
  $effect(() => {
    if (dialogOpen) untrack(() => (paletteOpen = false))
  })
  // RunCommand is false when the menu was rebuilt since the list was read:
  // the command is gone, and there is nothing to say about it.
  async function runFromPalette(id: string) {
    closePalette()
    try {
      await CommandService.RunCommand(id)
    } catch (err) {
      toast(`Could not run the command: ${err}`)
    }
  }

  async function startDemo() {
    let steps: Awaited<ReturnType<typeof DemoService.Script>>
    try {
      steps = await DemoService.Script()
    } catch (err) {
      toast(`Demo script: ${err}`)
      return
    }
    if (!steps?.length) return
    const result = await runDemo(
      steps,
      demoActions,
      (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    )
    if (!result.ok) {
      toast(`Demo stopped at step ${result.step} (${result.verb}): ${result.message}`)
    }
  }

  onMount(() => {
    // Asked from here, not pushed from Go: Go cannot know when this page is
    // ready to be told, and a script that starts before the editor exists
    // would type into nothing.
    void startDemo()
    // Every event Go sends, its payload typed from events.go. A menu
    // command while the palette is open closes it first, focus and selection
    // restored, then does what it does from the menu — ⌘Q included; running a
    // palette entry arrives here too, after the palette has closed
    // (lib/appEvents.ts decides which events are commands).
    const unsubscribe = subscribeAppEvents(
      {
        'menu:new': requestNew,
        'menu:open': requestOpen,
        'menu:tutorial': requestTutorial,
        'menu:acknowledgements': requestAcknowledgements,
        'menu:open-recent': (ev) => requestOpenRecent(ev.data),
        'menu:save': () => void save(),
        'menu:save-as': () => void saveAs(),
        'close:confirm': (ev) => {
          // 'close' from the window's close button, 'quit' from ⌘Q. Anything
          // else is treated as a quit, the older and safer reading.
          const intent = ev.data === 'close' ? 'close' : 'quit'
          // Already on the way out, with nothing left to ask.
          if (leaving) {
            void leave(pendingAction === 'quit' ? 'quit' : intent)
            return
          }
          // Go asks with a builder open even for a clean document (mustAsk), so
          // an uncommitted chart, table or equation is never dropped without a
          // word. Its dialog comes first; the unsaved-changes one, if needed,
          // after.
          if (builderHasWork) {
            builderClose = intent
            return
          }
          pendingAction = intent
          // Clean by now (a builder Go saw has since closed): nothing to ask.
          if (!dirty) finishPending()
        },
        'document:closed': closeDocument,
        'document:changed': (ev) => onDiskChange(ev.data),
        'document:moved': (ev) => onDiskMove(ev.data),
        'document:deleted': (ev) => onDiskDelete(ev.data),
        // Finder's Open With while running (#19); same path as Open Recent, so
        // unsaved changes are asked about first.
        'file:open': (ev) => requestOpenRecent(ev.data),
        'recents:changed': () => void refreshRecents(),
        'bib:changed': () => void reloadBibliography(),
        'menu:insert-citation': () => void insertCitation(),
        'menu:insert-crossref': () => insertCrossref(),
        'menu:export-pdf': () => exportPDF(),
        'menu:export-html': () => void exportHTML(),
        'menu:export-pandoc': (ev) => {
          if (ev.data === 'docx' || ev.data === 'latex') void exportPandoc(ev.data)
        },
        'menu:publish': () => void openPublish(),
        'menu:article-status': () => openArticleStatus(),
        'menu:unpublish': () => requestUnpublish(),
        'menu:account': () => void openAccount(),
        'menu:ai-mode': openAIMode,
        'portal:pairing': (ev) => onPairing(ev.data),
        'menu:insert-chart': () => openChartBuilder(),
        'menu:insert-table': () => openTableBuilder(),
        'menu:insert-equation': () => void openEquation(null),
        'record:failed': (ev) => sayRecordFailed(ev.data),
        // '' is the Plain text item, and a legitimate payload — a bare fence.
        'menu:insert-code': (ev) => insertCodeBlock(ev.data),
        'menu:format': (ev) => applyFormat(ev.data),
        'menu:find': (ev) => applyFind(ev.data),
        'menu:citation-style': (ev) => void applyCitationStyle(ev.data),
        'menu:fold': (ev) => applyFold(ev.data),
        'settings:changed': () => void refreshSettings(),
        'menu:check-updates': () => void checkForUpdates(true),
        'menu:command-palette': togglePalette,
      },
      {
        beforeCommand: () => {
          closePalette()
          acknowledgementsOpen = false
        },
      },
    )

    const media = window.matchMedia('(prefers-color-scheme: dark)')
    systemPrefersDark = media.matches
    const onSchemeChange = (e: MediaQueryListEvent | { matches: boolean }) => {
      systemPrefersDark = e.matches
      applyTheme(resolveTheme(themeSetting, systemPrefersDark))
    }
    media.addEventListener('change', onSchemeChange)

    // Independent of the reads below and only cosmetic, so it neither waits
    // for them nor holds them up.
    DocumentService.WelcomeInfo().then(
      (info) => (welcomeInfo = info),
      (err) => console.warn('WelcomeInfo:', err),
    )

    // Not waited for either: the Keychain can take its time.
    void refreshAIState()

    void (async () => {
      // allSettled, not all: these two reads are independent, and a rejection
      // from either must not stop the other's effect from applying, nor skip
      // the templating check below. Promise.all would let one rejection sink
      // both — turning a settings-load failure into a blank, template-less
      // editor on top of the settings failure itself.
      //
      // The third read is the file Finder launched us to open (#19), asked
      // for after file:open is subscribed above so no request falls between
      // the two: Go buffers until this call and emits from then on.
      let launchFile = ''
      const takeLaunch = DocumentService.TakeLaunchFile().then(
        (p) => (launchFile = p),
        (err) => console.warn('TakeLaunchFile:', err),
      )
      await Promise.allSettled([refreshRecents(), refreshSettings(), takeLaunch])
      if (launchFile) {
        // The file the user just asked for wins over the untitled draft
        // offer and the template; an untitled draft stays on disk and is
        // offered at the next launch.
        requestOpenRecent(launchFile)
      } else {
        // A crash with an untitled document leaves a draft under the
        // 'untitled' key; this is the one moment it can be offered. The
        // dialog's Discard Draft falls through to the template below when
        // there are no recents; Restore replaces it.
        await offerDraft('')
        // A recovery offer is the more urgent dialog; the update question and
        // the automatic check wait for a launch with nothing else on screen.
        if (recovery !== null) return
        // A first launch has nothing to put in the welcome pane, so go
        // straight into a templated document rather than an empty one — the
        // user who has never seen Hermes is exactly the one the template is
        // for.
        if (recents.length === 0) {
          doNew()
          // A hint, so it never covers a message that got there first.
          if (!toastMsg) toast('New to Halmos? Help → Getting Started walks you through it.')
        }
      }
      if (updateCheck === 'unasked') askUpdates = true
      else if (updateCheck === 'on') void checkForUpdates(false)
    })()

    return () => {
      unsubscribe()
      media.removeEventListener('change', onSchemeChange)
      // App is the root component, so in production this runs only as the
      // process is going away — but a pending frame that outlives its
      // component is a leak the moment anything else unmounts it, and the
      // teardown it belongs in already exists.
      if (scrollFrame !== null) cancelAnimationFrame(scrollFrame)
    }
  })
</script>

<div class="app">
  <header class="toolbar">
    <div class="toolbar-group" role="group" aria-label="Outline">
      <button
        class="outline-toggle"
        aria-pressed={showOutline}
        title={showOutline ? 'Hide outline (⌘⌥O)' : 'Show outline (⌘⌥O)'}
        onclick={() => void setOutlineShown(!showOutline)}>Outline</button
      >
    </div>
    <div class="toolbar-group" role="group" aria-label="File">
      <button onclick={requestOpen}>Open…</button>
      <button onclick={() => void save()}>Save</button>
    </div>
    <div class="toolbar-group" role="group" aria-label="Insert">
      <button onclick={() => void insertCitation()}>Cite…</button>
      <button onclick={openChartBuilder}>Chart…</button>
      <button onclick={openTableBuilder}>Table…</button>
    </div>
    <div class="toolbar-group toolbar-end" role="group" aria-label="Publish and export">
      <button onclick={() => void openPublish()}>Publish…</button>
      <button onclick={exportPDF}>Export PDF…</button>
    </div>
  </header>

  <main class="panes">
    {#if showOutline}
      <Outline entries={outline} onjump={jumpToLine} />
    {/if}
    <section class="editor-pane" style="width: {editorWidth}%">
      <Editor bind:this={editor} citations={() => citationContext} crossrefs={() => crossrefTargets} onpickcrossref={pickCrossref} equationHelp={() => aiState.available && aiState.hasKey && !aiState.problem} ondescribeequation={(from, to) => void openEquation({ from, to })} onchange={onEditorChange} onformat={applyFormat} onscroll={onEditorScroll} onpasteimage={pasteImage} spellcheck={spellCheck} />
    </section>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -- WAI-ARIA "window splitter" pattern: a focusable separator with arrow-key resizing is the recommended markup -->
    <div
      class="divider"
      onmousedown={startDrag}
      onkeydown={onDividerKeydown}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize editor and preview panes"
      aria-valuenow={Math.round(editorWidth)}
      aria-valuemin={20}
      aria-valuemax={80}
      tabindex="0"
    ></div>
    <Preview bind:this={preview} {html} {figureAlign} {paperSize} {bodyFont} {orientation} />
  </main>

  <footer class="status-bar">
    <span class="status-name">{filename}{dirty ? ' — Edited' : ''}</span>
    {#if articleStatus}
      <button class="link-button article-status" class:article-down={articleStatus.alert} onclick={openArticleStatus}
        >{articleStatus.text}</button
      >
    {/if}
    {#if unknown.length > 0}
      <button class="link-button unknown-count" onclick={() => (unknownOpen = true)}
        >{unknown.length} unknown citation{unknown.length === 1 ? '' : 's'}</button
      >
    {/if}
    {#if missingRefs.length > 0}
      <button class="link-button unknown-count" onclick={() => (missingOpen = true)}
        >{missingCount}</button
      >
    {/if}
  </footer>

  {#if showWelcome}
    <div class="welcome">
      <aside class="welcome-side">
        <div class="welcome-title">
          <h1>Halmos Editor</h1>
          {#if welcomeInfo.version}
            <p class="welcome-version">Version {welcomeInfo.version}</p>
          {/if}
        </div>
        <div class="welcome-actions">
          <button class="primary" data-shortcut="⌘N" onclick={requestNew}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>New Document</button
          >
          <button data-shortcut="⌘O" onclick={requestOpen}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>Open…</button
          >
          <button onclick={requestTutorial}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z" /><path d="M4 21V5M9 8h6M9 12h4" /></svg>Getting Started</button
          >
        </div>
        <!-- Buttons, not <a href>: a real link would navigate the webview
             away and take the app state with it. Same route the preview's
             links take. -->
        <div class="welcome-help">
          <button class="welcome-link" onclick={() => void Browser.OpenURL('https://www.halmoseditor.com/guides')}
            >Guides at halmoseditor.com</button
          >
          <button class="welcome-link" onclick={() => void Browser.OpenURL('https://github.com/richarc/halmos/discussions')}
            >Questions and ideas</button
          >
          <p>Found a bug? Help → Report an Issue… fills in the version for you.</p>
        </div>
      </aside>
      <section class="welcome-main" aria-label="Recent files">
        <div class="welcome-recents-head">
          <h2>Recent files</h2>
          <button class="welcome-link welcome-clear" onclick={() => void clearRecents()}>Clear</button>
        </div>
        <ul class="welcome-recents">
          {#each welcomeRecents as r (r.path)}
            <li>
              <button class="welcome-recent" title={r.path} onclick={() => requestOpenRecent(r.path)}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>
                <span class="welcome-recent-text">
                  <span class="welcome-recent-name">{r.name}</span>
                  <span class="welcome-recent-folder">{r.folder}</span>
                </span>
              </button>
            </li>
          {/each}
        </ul>
      </section>
    </div>
  {/if}

  <!-- Both builders are placed ahead of NewDocument and the confirm Dialog
       below: those two are mounted unconditionally (they own visibility via
       their own `open` prop, not an {#if}), so their footer buttons —
       including ones labelled "Cancel" — are always present in the DOM.
       Putting the builders first means a plain `document.querySelectorAll`
       lookup (as the test helpers here do) finds the builder's own button
       first, matching what a user actually sees on top. -->
  {#if chartOpen}
    <ChartBuilder
      initial={chartInitial}
      docPath={path ?? ''}
      oncommit={commitChart}
      oncancel={closeChartBuilder}
      ai={aiFor('chart')}
    />
  {/if}

  {#if tableOpen}
    <TableBuilder initial={tableInitial} oncommit={commitTable} oncancel={closeTableBuilder} ai={aiFor('table')} />
  {/if}

  {#if equation}
    <EquationBuilder
      provider={equationProvider}
      context={equation.context}
      inline={equation.place.inline}
      {recordName}
      problem={equationProblem}
      oninsert={insertEquation}
      onshown={(shown) => (equationShown = shown)}
      onrefused={equationKeyRefused}
      onaccepted={() => (equationKeySaved = false)}
      oncancel={leaveEquation}
    />
  {/if}

  <!-- After the builders, which they open over. The two that can follow a key
       check wait while another modal dialog asks something, such as "Discard
       the chart?", rather than open over it. -->
  {#if aiDialog?.kind === 'key'}
    {#key aiDialog}
      <AIKeyDialog
        title={aiState.hasKey ? 'AI mode' : 'Enable AI mode'}
        provider={aiDialog.provider}
        problem={aiDialog.problem}
        sends={aiDialog.from === 'equation' || (aiDialog.from === 'menu' && aiBuilders.length === 0) ? 'equation' : 'builder'}
        onsaved={(provider) => void aiKeySaved(provider)}
        oncancel={cancelAIKey}
      />
    {/key}
  {:else if aiDialog?.kind === 'default' && !otherModalOpen}
    <AIDefaultDialog
      builders={aiBuilders}
      onalways={() => answerAIDefault('on')}
      ononce={() => answerAIDefault('off')}
    />
  {:else if aiDialog?.kind === 'mode' && !otherModalOpen}
    <AIModeDialog
      provider={aiState.provider as AIProvider}
      builders={aiBuilders}
      isDefault={aiMode === 'on'}
      problem={aiDialog.problem}
      ondefault={(on) => void setAIMode(on ? 'on' : 'off')}
      onreplace={(provider) => (aiDialog = { kind: 'key', from: 'menu', provider, problem: '' })}
      onremove={() => void removeAIKey()}
      onclose={closeAIDialog}
    />
  {/if}

  <NewDocument open={newOpen} onclose={() => (newOpen = false)} oncreate={(b, c, s) => void createDocument(b, c, s)} />
  <GettingStarted open={tutorialOpen} onclose={() => (tutorialOpen = false)} onstarted={tutorialStarted} />
  <Acknowledgements open={acknowledgementsOpen} onclose={() => (acknowledgementsOpen = false)} />
  <StyleFinder
    open={styleFinderOpen}
    onclose={() => (styleFinderOpen = false)}
    onuse={useFoundStyle}
    onchoosefile={() => void chooseStyleFile()}
  />

  <Dialog
    open={pendingAction !== null}
    label="Unsaved changes"
    title="Unsaved changes"
    role="alertdialog"
    onclose={cancelPending}
  >
    <p>"{filename}" has unsaved changes.</p>
    {#snippet footer()}
      <button class="dialog-alt" onclick={() => void confirmDiscard()}>Don't Save</button>
      <button onclick={cancelPending}>Cancel</button>
      <button class="primary" onclick={() => void confirmSave()}>Save</button>
    {/snippet}
  </Dialog>

  <Dialog
    open={builderClose !== null}
    label={`Discard ${builderWord}`}
    title={`Discard the ${builderWord}?`}
    role="alertdialog"
    onclose={() => (builderClose = null)}
  >
    <p>
      The {builderWord} you are building is not in the document yet.
      Discard it and {builderClose === 'quit' ? 'quit' : 'close'}?
    </p>
    {#snippet footer()}
      <button class="dialog-alt" onclick={discardBuilderAndContinue}>Discard</button>
      <button class="primary" onclick={() => (builderClose = null)}>Keep Editing</button>
    {/snippet}
  </Dialog>

  <Dialog
    open={recovery !== null}
    label="Recover draft"
    title="Recover draft"
    role="alertdialog"
    onclose={dismissRecovery}
  >
    {#if path === null}
      <p>An unsaved untitled document was recovered from the last session. Restore it?</p>
    {:else if recovery?.changed}
      <p>A draft of "{filename}" was found, and the file has since been changed by another program. Restore the draft?</p>
    {:else}
      <p>A draft of "{filename}" newer than the file on disk was found. Restore it?</p>
    {/if}
    {#snippet footer()}
      <button class="dialog-alt" onclick={discardRecoveredDraft}>Discard Draft</button>
      <button class="primary" onclick={restoreDraft}>Restore</button>
    {/snippet}
  </Dialog>

  <Dialog
    open={disk.change !== null}
    label="Changed on disk"
    title="Changed on disk"
    role="alertdialog"
    onclose={keepMine}
  >
    <p>"{filename}" was changed by another program, and there are unsaved changes here.</p>
    {#snippet footer()}
      <button onclick={keepMine}>Keep Mine</button>
      <button class="primary" onclick={useFile}>Use File</button>
    {/snippet}
  </Dialog>

  <Dialog
    open={overwriteAnswer !== null}
    label="Changed on disk"
    title="Changed on disk"
    role="alertdialog"
    onclose={() => answerOverwrite(false)}
  >
    <p>"{filename}" was changed by another program since it was opened. Save anyway and replace those changes?</p>
    {#snippet footer()}
      <button onclick={() => answerOverwrite(false)}>Cancel</button>
      <button class="primary" onclick={() => answerOverwrite(true)}>Overwrite</button>
    {/snippet}
  </Dialog>

  <EquationName
    open={equationAsk !== null}
    error={equationError}
    oninsert={nameEquation}
    oncancel={() => (equationAsk = null)}
  />

  <UnknownCitations
    open={missingOpen}
    items={missingRefs}
    onclose={() => (missingOpen = false)}
    onjump={jumpToMissing}
    title={duplicateLabels ? 'Cross-reference problems' : 'Missing cross-references'}
    hint="No figure, table or equation has this label, or two share it. Click one to go to it."
    display={(key) => key}
  />
  <UnknownCitations open={unknownOpen} items={unknown} onclose={() => (unknownOpen = false)} onjump={jumpToUnknown} />

  <Dialog open={zoteroHelp !== null} label="Zotero" title="Zotero" onclose={() => (zoteroHelp = null)}>
    {#if zoteroHelp === 'no-better-bibtex'}
      <p>Zotero is running but the Better BibTeX plugin isn't installed. Halmos uses it to pick citations and to export your library as a .bib file.</p>
      <p>You can also type [@ to cite from your .bib without Zotero.</p>
    {:else}
      <p>Zotero isn't running. Open Zotero, then try again.</p>
    {/if}
    {#snippet footer()}
      {#if zoteroHelp === 'no-better-bibtex'}
        <button class="dialog-alt" onclick={() => void Browser.OpenURL('https://retorque.re/zotero-better-bibtex/installation/')}>Open Install Page</button>
      {/if}
      <button class="primary" onclick={() => (zoteroHelp = null)}>OK</button>
    {/snippet}
  </Dialog>

  <Dialog open={askUpdates} label="Check for updates" title="Check for updates" onclose={() => void answerUpdateQuestion('off')}>
    <p>
      Halmos can fetch a small file from GitHub once a day to see whether a newer version exists.
      Nothing about you or your documents is sent.
    </p>
    <p class="dialog-hint">You can change this later in the Help menu.</p>
    {#snippet footer()}
      <button class="dialog-alt" onclick={() => void answerUpdateQuestion('off')}>Don't Check</button>
      <button class="primary" onclick={() => void answerUpdateQuestion('on')}>Check Automatically</button>
    {/snippet}
  </Dialog>

  <Dialog open={updateNotice !== null} label="Update available" title="Update available" onclose={() => (updateNotice = null)}>
    {#if updateNotice}
      <p>Halmos {updateNotice.latest} is available. You have {updateNotice.current}.</p>
    {/if}
    {#snippet footer()}
      <button onclick={() => (updateNotice = null)}>Later</button>
      <button class="primary" onclick={viewRelease}>View Release</button>
    {/snippet}
  </Dialog>

  <ConnectDialog
    state={connectState}
    purpose={pendingExport}
    onconnect={() => void startConnect()}
    onreopen={(url) => void PortalService.OpenPortalURL(url)}
    oncancel={cancelConnect}
    ondone={() => (connectState = null)}
  />

  <ArticleStatus
    open={articleStatusOpen}
    {articleID}
    record={articleRecord}
    article={articleState}
    error={articleError}
    checking={articleChecking}
    edited={articleEdited}
    onpublish={() => {
      articleStatusOpen = false
      void openPublish()
    }}
    onconnect={() => {
      articleStatusOpen = false
      pendingExport = null
      connectState = { kind: 'ask' }
    }}
    onclose={() => (articleStatusOpen = false)}
  />
  <PublishDialog
    open={publishOpen}
    prepared={publishPrepared}
    prepareError={publishPrepareError}
    target={publishTarget}
    contents={publishContents}
    oncontents={(keep) => void setPublishContents(keep)}
    onpublish={sendPublish}
    onjump={jumpToLine}
    onconnect={() => {
      closePublish()
      pendingExport = 'publish'
      connectState = { kind: 'ask' }
    }}
    onclose={closePublish}
  />

  <Dialog
    open={unpublishAsk !== null}
    label="Unpublish"
    title="Unpublish"
    role="alertdialog"
    onclose={() => (unpublishAsk = null)}
  >
    {#if unpublishAsk}
      <p>Unpublish '{unpublishAsk.title}'? Its address will say 'Removed by its author'. Publishing again later restores it at the same address.</p>
    {/if}
    {#snippet footer()}
      <button onclick={() => (unpublishAsk = null)}>Cancel</button>
      <button class="primary" onclick={() => void confirmUnpublish()}>Unpublish</button>
    {/snippet}
  </Dialog>

  <AccountDialog
    open={accountOpen}
    {account}
    problem={accountProblem}
    openDoc={articleID && path && !articleRecord.originalPath ? { id: articleID, path, edited: articleEdited } : null}
    onopendoc={openArticleDocument}
    onconnect={() => {
      accountOpen = false
      pendingExport = null
      connectState = { kind: 'ask' }
    }}
    onsignout={() => void signOut()}
    onplans={(url) => void PortalService.OpenPortalURL(url)}
    onclose={() => (accountOpen = false)}
  />

  <Dialog
    open={portalAlert !== null}
    label="Halmos subscription"
    title="Halmos subscription"
    role="alertdialog"
    onclose={() => (portalAlert = null)}
  >
    {#if portalAlert}<p>{portalAlert.text}</p>{/if}
    {#snippet footer()}
      <button onclick={() => (portalAlert = null)}>Close</button>
      <button
        class="primary"
        onclick={() => {
          if (portalAlert) void PortalService.OpenPortalURL(portalAlert.url)
          portalAlert = null
        }}>{portalAlert?.button ?? 'See Plans'}</button
      >
    {/snippet}
  </Dialog>

  <CommandPalette
    open={paletteOpen}
    welcome={showWelcome}
    onclose={closePalette}
    onrun={(id) => void runFromPalette(id)}
  />

  {#if toastMsg}
    <div class="toast" role="status" popover="manual" bind:this={toastEl}>{toastMsg}{#if toastAction}<button
          class="link-button toast-action"
          onclick={() => toastAction?.run()}>{toastAction.label}</button
        >{/if}</div>
  {/if}
</div>
