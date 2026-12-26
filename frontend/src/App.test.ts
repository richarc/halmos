// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, unmount, flushSync } from 'svelte'
import { EditorView } from '@codemirror/view'
import { undo } from '@codemirror/commands'
import { completionStatus, acceptCompletion, closeCompletion, startCompletion } from '@codemirror/autocomplete'

const { DocumentService, SettingsService, UpdateService, EquationService, listeners, recents, settings, DEFAULT_SETTINGS } = vi.hoisted(() => {
  const listeners: Record<string, (ev: { data: unknown }) => void> = {}
  const recents = { current: [] as string[] }
  const DEFAULT_SETTINGS = {
    printOrientation: 'portrait',
    syncScrolling: false,
    showOutline: false,
    publishContents: true,
    theme: 'system',
    figureAlignment: 'centre',
    chartWidth: 'medium',
    autoSave: true,
    // 'off', not the production default 'unasked': the first-launch question
    // would otherwise open in every test that mounts App.
    updateCheck: 'off',
    spellCheck: true,
    aiMode: 'unasked',
  }
  const settings = { current: { ...DEFAULT_SETTINGS } }
  return {
    listeners,
    recents,
    settings,
    DEFAULT_SETTINGS,
    DocumentService: {
      RecentFiles: vi.fn(async () => recents.current),
      ClearRecents: vi.fn(async () => {
        recents.current = []
      }),
      WelcomeInfo: vi.fn(async () => ({ version: '0.14.0', home: '/Users/ann' })),
      SetDirty: vi.fn(async () => {}),
      SetBuilderOpen: vi.fn(async () => {}),
      WatchBibliography: vi.fn(async () => {}),
      ReadBibliography: vi.fn(async () => ''),
      Open: vi.fn(async () => ({ path: '', content: '' })),
      OpenPath: vi.fn(async () => ({ path: '', content: '' })),
      Save: vi.fn(async () => ({ conflict: false })),
      SaveAs: vi.fn(async () => ''),
      Quit: vi.fn(async () => {}),
      AcceptDiskVersion: vi.fn(async (_version: string) => {}),
      ForgetDocument: vi.fn(async () => {}),
      CloseWindow: vi.fn(async () => {}),
      TakeLaunchFile: vi.fn(async () => ''),
      PickCitations: vi.fn(async () => ''),
      ZoteroStatus: vi.fn(async () => 'ready'),
      ExportPDF: vi.fn(async () => {}),
      ChooseHTMLExportPath: vi.fn(async (_docPath: string) => ''),
      WriteHTMLExport: vi.fn(async (_path: string, _html: string) => {}),
      ReadImageDataURI: vi.fn(async (_docPath: string, _src: string) => 'data:image/png;base64,AA=='),
      ImportData: vi.fn(async () => ''),
      ChooseNewDocumentPath: vi.fn(async () => ''),
      ChooseBibliography: vi.fn(async () => ''),
      ChooseCitationStyle: vi.fn(async () => ''),
      SetCitationStyle: vi.fn(async (_csl: string) => {}),
      CreateDocument: vi.fn(async (path: string, content: string, _bibName: string, _bibContent: string) => ({ path, content })),
      WriteDraft: vi.fn(async (_docPath: string, _content: string) => {}),
      DiscardDraft: vi.fn(async (_docPath: string) => {}),
      RecoverDraft: vi.fn(async (_docPath: string) => ({ found: false, content: '' })),
      RestorePendingRecord: vi.fn(async () => {}),
      SavePastedImage: vi.fn(async (_doc: string, _data: string | null, _ext: string) => 'images/pasted-20261017-140305.png'),
    },
    SettingsService: {
      Settings: vi.fn(async () => settings.current),
      UpdateSettings: vi.fn(async (_next: typeof DEFAULT_SETTINGS) => {}),
      ChangeSettings: vi.fn(async (_base: typeof DEFAULT_SETTINGS, _next: typeof DEFAULT_SETTINGS) => {}),
    },
    EquationService: {
      Ask: vi.fn(async (_req: Record<string, unknown>) => ({}) as Record<string, unknown>),
      Cancel: vi.fn(async () => {}),
      Inserted: vi.fn(async (_e: Record<string, unknown>) => {}),
    },
    UpdateService: {
      CheckForUpdates: vi.fn(async (_force: boolean) => ({
        checked: true, available: false, current: '0.9.0', latest: '0.9.0',
        url: 'https://github.com/richarc/halmos/releases/tag/v0.9.0',
      })),
    },
  }
})

// The style library. Every `csl:` value that is not bundled goes through
// ResolveStyle; by default nothing resolves.
const { StyleService } = vi.hoisted(() => ({
  StyleService: {
    ResolveStyle: vi.fn(async (_csl: string, _docPath: string, _fetch: boolean) => ({ xml: '', title: '', installed: false, error: 'not_found' })),
    LoadIndex: vi.fn(async () => ({ ready: true, error: '', fields: [] as string[], updates: 0 })),
    Search: vi.fn(async (_q: string, _f: string, _fmt: string) => ({ styles: [] as Record<string, unknown>[], total: 0 })),
    Installed: vi.fn(async () => [] as Record<string, unknown>[]),
    PreviewStyle: vi.fn(async (_id: string) => ({ xml: '', title: '', error: 'not_found' })),
    InstallStyle: vi.fn(async (id: string) => ({ id, title: id, error: '' })),
    UpdateAll: vi.fn(async () => ({ id: '', title: '', error: '' })),
  },
}))

// The palette's list. Insert and Format need a document; New does not.
const { CommandService } = vi.hoisted(() => {
  const c = (path: string[], label: string, accelerator = '', needsDocument = true) => ({
    id: [...path, label].join(' › '), path, label, accelerator, checked: false, needsDocument, detail: '',
  })
  const PALETTE_COMMANDS = [
    c(['File'], 'New…', 'Cmd+N', false),
    c(['Insert'], 'Table…', 'Cmd+Shift+T'),
    c(['Format'], 'Bold', 'Cmd+B'),
    c(['View'], 'Autosave', '', false),
  ]
  return {
    CommandService: {
      Commands: vi.fn(async () => ({ commands: PALETTE_COMMANDS, recent: [] as string[] })),
      RunCommand: vi.fn(async (_id: string) => true),
    },
  }
})

// Help → Getting Started. Create writes nothing here; it hands back an entry.
const { TutorialService } = vi.hoisted(() => ({
  TutorialService: {
    State: vi.fn(async () => ({ existing: '', existingEntry: '', suggested: '/Users/ann/Documents/Halmos Tutorial' })),
    ChooseLocation: vi.fn(async () => ''),
    Create: vi.fn(async (folder: string) => ({ entry: `${folder}/getting-started.md`, bundled: false, needsUpdate: false })),
  },
}))

// Signed in with a complimentary seat unless a test says otherwise.
const { PortalService, SIGNED_IN } = vi.hoisted(() => {
  const SIGNED_IN = {
    signedIn: true, email: 'c@x.com', organisation: '', seatSource: 'complimentary', seatStatus: 'active',
    deviceName: 'Mac · ABCD', pricingURL: 'https://www.halmoseditor.com/pricing', error: null,
    subscriptions: true,
  }
  return {
    SIGNED_IN,
    PortalService: {
      Account: vi.fn(async () => ({ ...SIGNED_IN }) as Record<string, unknown>),
      StartPairing: vi.fn(async () => ({
        userCode: 'BDFG-HJKL', verificationURL: 'https://www.halmoseditor.com/device?user_code=BDFG-HJKL',
        expiresIn: 900, error: null,
      }) as Record<string, unknown>),
      CancelPairing: vi.fn(async () => {}),
      SignOut: vi.fn(async () => {}),
      OpenPortalURL: vi.fn(async (_url: string) => null),
      ChooseExportPath: vi.fn(async (_format: string, _docPath: string) => ''),
      ReadExportImage: vi.fn(async (_docPath: string, _src: string) => ({ base64: 'iVBORw==', mime: 'image/png', error: '' })),
      Export: vi.fn(async (_path: string, _req: Record<string, unknown>) => null as Record<string, unknown> | null),
      RevealExport: vi.fn(async (_path: string) => {}),
      PublishTopics: vi.fn(async (articleID: string) => ({
        groups: [{ name: 'Mathematics', topics: [{ id: 'algebra', name: 'Algebra', description: 'Rings.' }] }],
        suggestURL: '',
        current: articleID ? ['algebra'] : [],
      })),
      PublishTarget: vi.fn(async (_docPath: string, articleID: string) =>
        ({ kind: articleID ? 'version' : 'new', articleID, version: articleID ? 1 : 0, licence: '', url: '', originalPath: '' }) as Record<string, unknown>),
      Publish: vi.fn(async (_req: Record<string, unknown>) => ({
        id: 'art_new', url: 'https://halmos.pub/@ann/tides', versionURL: 'https://halmos.pub/@ann/tides/v1',
        status: 'published', publishedAt: 't', updatedAt: 't', version: 1, removed: 0,
      }) as Record<string, unknown>),
      Unpublish: vi.fn(async (id: string) => ({ id, url: '', status: 'unpublished', version: 1, versions: [], takedown: null }) as Record<string, unknown>),
      Articles: vi.fn(async () => ({ available: true, profileURL: '', articles: [], error: null }) as Record<string, unknown>),
      LocalArticle: vi.fn(async (_id: string) => ({
        record: { known: false, version: 0, url: '', status: '', updatedAt: '', fingerprint: '', originalPath: '' },
        path: '', found: false, content: '',
      }) as Record<string, unknown>),
      PublishedRecord: vi.fn(async (_docPath: string, _id: string) =>
        ({ known: false, version: 0, url: '', status: '', updatedAt: '', fingerprint: '', originalPath: '' }) as Record<string, unknown>),
      Article: vi.fn(async (id: string) => ({ id, url: '', status: 'published', version: 1, versions: [], takedown: null }) as Record<string, unknown>),
    },
  }
})

// The user's own AI provider key. AI mode is not in the build unless a test
// says so, as in the default build.
const { AIKeyService, NO_AI } = vi.hoisted(() => {
  const NO_AI = { available: false, builders: [] as string[] | null, provider: '', hasKey: false, problem: '' }
  return {
    NO_AI,
    AIKeyService: {
      State: vi.fn(async () => ({ ...NO_AI })),
      CheckAndSaveKey: vi.fn(async (_provider: string, _key: string) => ''),
      CancelCheck: vi.fn(async () => {}),
      RemoveKey: vi.fn(async () => ''),
      OpenKeyPage: vi.fn(async (_provider: string) => {}),
    },
  }
})

vi.mock('@wailsio/runtime', () => ({
  Events: {
    // Returns its unsubscribe, as the runtime's does; App calls it on unmount.
    On: (name: string, cb: (ev: { data: unknown }) => void) => {
      listeners[name] = cb
      return () => {
        if (listeners[name] === cb) delete listeners[name]
      }
    },
  },
  Browser: { OpenURL: vi.fn() },
}))
// Demo mode is off in every test: Script() returns no script, so App's
// startDemo returns before it touches anything. Defined inside the factory
// because vi.mock is hoisted above any top-level constant.
vi.mock('../bindings/hermes', () => ({
  DocumentService,
  SettingsService,
  UpdateService,
  TutorialService,
  PortalService,
  CommandService,
  StyleService,
  AIKeyService,
  EquationService,
  DemoService: {
    Script: vi.fn(async () => null),
    StartRecording: vi.fn(async () => {}),
    StopRecording: vi.fn(async () => {}),
  },
}))

import { Browser } from '@wailsio/runtime'
import { loadStyleXml } from './lib/citations'

// The real debounce is two seconds; every test here would wait it out.
// App.svelte passes DRAFT_DEBOUNCE_MS to the keeper explicitly so this
// mock is what it sees.
const htmlExport = vi.hoisted(() => ({
  buildStandaloneHTML: vi.fn(
    async (
      _root: HTMLElement,
      _opts: {
        title: string
        bodyFont: string
        css: string
        katexCss: string
        inlineImage: (src: string) => Promise<string | null>
      },
    ) => 'PAGE',
  ),
  loadExportStyles: vi.fn(async () => ({ css: 'DOC CSS', katexCss: 'KATEX CSS' })),
}))
vi.mock('./lib/htmlExport', () => htmlExport)
// jsdom has no canvas: a redraw to PNG is recorded, not performed.
const rasterise = vi.hoisted(() => ({
  toPng: vi.fn(async (_uri: string, _scale?: number) => 'PNGDATA'),
  canvasToPng: vi.fn(() => 'CANVASPNG'),
}))
vi.mock('./lib/rasterise', () => rasterise)
// The article is built from a clone of the preview, which needs the HTML
// export's cleaning pass that is mocked above; the build is tested on its own.
vi.mock('./lib/publishBuild', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/publishBuild')>()),
  buildArticle: vi.fn(async () => ({ html: '<p>Results</p>', images: {}, imageResults: [] })),
}))
// Counted, not replaced: the bibliography tests check when a formatter is built.
const citationsSpy = vi.hoisted(() => ({ created: 0 }))
vi.mock('./lib/citations', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/citations')>()
  return {
    ...real,
    createCitationFormatter: (...args: Parameters<typeof real.createCitationFormatter>) => {
      citationsSpy.created++
      return real.createCitationFormatter(...args)
    },
  }
})
vi.mock('./lib/recoveryDraft', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/recoveryDraft')>()),
  DRAFT_DEBOUNCE_MS: 20,
}))

import App from './App.svelte'
import { articleFingerprint } from './lib/articleStatus'
import { STARTERS, newDocumentText } from './lib/documentTemplate'

// Tracked so afterEach can always unmount, even when a test body throws
// partway through — otherwise a failing assertion leaves App mounted with a
// live $effect still calling DocumentService.SetDirty, which pollutes later
// tests' mock call counts and turns one real failure into a cascade.
let mounted: ReturnType<typeof mount> | undefined

function mountApp() {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const cmp = mount(App, { target })
  mounted = cmp
  flushSync() // Svelte 5 runs onMount in a microtask
  return { target }
}

function buttonByText(root: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)
}

// Shared by the chart-builder and table-builder describes below: both open
// the same recent document the same way, so this is hoisted rather than
// duplicated per describe.
async function openDoc(content: string) {
  recents.current = ['/tmp/paper.md']
  DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/paper.md', content })
  const { target } = mountApp()
  await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
  listeners['menu:open-recent']({ data: '/tmp/paper.md' })
  await vi.waitFor(() => expect(target.textContent).toContain('Results'))
  return target
}

// jsdom does not implement matchMedia at all (not a stub — simply absent), and
// App's onMount calls it unconditionally. Install a default fake before every
// test so mounts outside the theme suite don't crash; theme tests overwrite
// it with their own value before mounting.
function stubMatchMedia(prefersDark: boolean) {
  const listeners: Array<(e: { matches: boolean }) => void> = []
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: () => ({
      matches: prefersDark,
      addEventListener: (_: string, cb: (e: { matches: boolean }) => void) =>
        listeners.push(cb),
      removeEventListener: () => {},
    }),
  })
  return { fire: (matches: boolean) => listeners.forEach((cb) => cb({ matches })) }
}

beforeEach(() => {
  recents.current = []
  settings.current = { ...DEFAULT_SETTINGS }
  vi.clearAllMocks()
  stubMatchMedia(false)
  // applyTheme writes to <html>'s dataset, which outlives unmount (afterEach
  // only clears document.body). Left in place, a stale value from a prior
  // test can make a later assertion pass for the wrong reason.
  document.documentElement.removeAttribute('data-theme')
})

afterEach(() => {
  if (mounted) {
    unmount(mounted)
    mounted = undefined
  }
  document.body.innerHTML = ''
})

describe('welcome pane', () => {
  // The pane is the first thing a returning user sees: what the app is and
  // which version, how to start, and the files they were last working on.
  it('shows the app name and version', async () => {
    recents.current = ['/papers/thesis.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome-version')).not.toBeNull())

    expect(target.querySelector('.welcome h1')?.textContent).toBe('Halmos Editor')
    expect(target.querySelector('.welcome-version')?.textContent).toBe('Version 0.14.0')
  })

  // An unbundled build has no Info.plist to read a version from.
  it('hides the version line when there is none', async () => {
    recents.current = ['/papers/thesis.md']
    DocumentService.WelcomeInfo.mockResolvedValueOnce({ version: '', home: '/Users/ann' })
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    await Promise.resolve()
    flushSync()

    expect(target.querySelector('.welcome-version')).toBeNull()
  })

  it('lists recent files by name with the folder under it', async () => {
    recents.current = ['/Users/ann/Papers/qec.md']
    const { target } = mountApp()
    await vi.waitFor(() =>
      expect(target.querySelector('.welcome-recent-folder')?.textContent).toBe('~/Papers'),
    )

    expect(target.querySelector('.welcome-recent-name')?.textContent).toBe('qec.md')
    target.querySelector<HTMLButtonElement>('.welcome-recent')!.click()
    await vi.waitFor(() => expect(DocumentService.OpenPath).toHaveBeenCalledWith('/Users/ann/Papers/qec.md'))
  })

  // The ellipsis itself is CSS and checked by eye; this pins the element the
  // rule targets, one per row.
  it('truncates long folders', async () => {
    recents.current = ['/Users/ann/a/very/deep/folder/that/goes/on/and/on/qec.md', '/Users/ann/b.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelectorAll('.welcome-recent-folder')).toHaveLength(2))
  })

  // Both links open in the system browser — a plain <a href> would navigate
  // the webview away and destroy the app state.
  it('opens the guides and discussions in the browser', async () => {
    recents.current = ['/papers/thesis.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())

    buttonByText(target, 'Guides at halmoseditor.com')!.click()
    expect(Browser.OpenURL).toHaveBeenCalledWith('https://www.halmoseditor.com/guides')
    buttonByText(target, 'Questions and ideas')!.click()
    expect(Browser.OpenURL).toHaveBeenCalledWith('https://github.com/richarc/halmos/discussions')
    expect(target.querySelector('.welcome a[href]')).toBeNull()
    expect(target.querySelector('.welcome-help')?.textContent).toContain('Help → Report an Issue')
  })

  // The hint is drawn by CSS from data-shortcut, so a button's text stays
  // its label.
  it('shows the shortcut hints without changing the labels', async () => {
    recents.current = ['/papers/thesis.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(buttonByText(target, 'New Document')).toBeDefined())

    expect(buttonByText(target, 'New Document')!.dataset.shortcut).toBe('⌘N')
    // Scoped to the welcome pane: the toolbar has its own Open… button.
    expect(buttonByText(target.querySelector('.welcome')!, 'Open…')!.dataset.shortcut).toBe('⌘O')
  })

  // With nothing left to list, the pane goes the way a first launch does:
  // straight into a new templated document.
  it('Clear empties the list and starts a new document', async () => {
    recents.current = ['/papers/thesis.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(buttonByText(target, 'Clear')).toBeDefined())

    buttonByText(target, 'Clear')!.click()

    await vi.waitFor(() => expect(target.querySelector('.welcome')).toBeNull())
    expect(DocumentService.ClearRecents).toHaveBeenCalled()
    await vi.waitFor(() =>
      expect(target.querySelector('.editor-pane')?.textContent).toContain('bibliography: references.bib'),
    )
  })

  it('names the start screen button New Document', async () => {
    recents.current = ['/papers/thesis.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    const welcome = target.querySelector<HTMLElement>('.welcome')!
    expect(buttonByText(welcome, 'New Document')).toBeDefined()
    expect(buttonByText(welcome, 'New document')).toBeUndefined()
  })

  it('offers both New document and Open… when recents exist', async () => {
    recents.current = ['/papers/thesis.md']
    const { target } = mountApp()

    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    expect(buttonByText(target, 'New Document')).toBeDefined()
    expect(buttonByText(target.querySelector('.welcome')!, 'Open…')).toBeDefined()
  })

  it('routes Open… through the same file dialog as the toolbar', async () => {
    recents.current = ['/papers/thesis.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())

    buttonByText(target.querySelector('.welcome')!, 'Open…')!.click()
    flushSync()

    expect(DocumentService.Open).toHaveBeenCalled()
  })
})

describe('new documents', () => {
  const editorText = (target: HTMLElement) =>
    target.querySelector('.editor-pane')?.textContent ?? ''
  const dialog = (target: HTMLElement) =>
    target.querySelector('dialog[aria-label="New document"]') as HTMLDialogElement | null

  it('opens the New… dialog from the welcome pane and File → New', async () => {
    recents.current = ['/papers/thesis.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(buttonByText(target, 'New Document')).toBeDefined())

    buttonByText(target, 'New Document')!.click()
    flushSync()
    expect(dialog(target)?.open).toBe(true)

    buttonByText(target, 'Cancel')!.click()
    flushSync()
    expect(dialog(target)?.open).toBe(false)
    // Cancelling made nothing: the welcome pane is still there.
    expect(target.querySelector('.welcome')).not.toBeNull()

    listeners['menu:new']({ data: null })
    flushSync()
    expect(dialog(target)?.open).toBe(true)
  })

  async function openNewDialog() {
    recents.current = ['/papers/thesis.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(buttonByText(target, 'New Document')).toBeDefined())
    buttonByText(target, 'New Document')!.click()
    flushSync()
    return target
  }

  const radio = (target: HTMLElement, value: string) =>
    dialog(target)!.querySelector(`input[type="radio"][value="${value}"]`) as HTMLInputElement

  it('creates the document and its bibliography beside it, then loads it', async () => {
    DocumentService.ChooseNewDocumentPath.mockResolvedValueOnce('/papers/draft.md')
    const target = await openNewDialog()
    buttonByText(target, 'Create…')!.click()
    flushSync()
    // Step two: the bibliography choice, defaulting to the document's name.
    expect(radio(target, 'same').checked).toBe(true)
    expect(DocumentService.ChooseNewDocumentPath).not.toHaveBeenCalled()
    buttonByText(target, 'Continue…')!.click()

    await vi.waitFor(() => expect(DocumentService.CreateDocument).toHaveBeenCalled())
    const [path, content, bibName, bibContent] = DocumentService.CreateDocument.mock.calls[0]
    expect(path).toBe('/papers/draft.md')
    expect(content).toContain('bibliography: draft.bib')
    expect(content).toContain('csl: apa')
    expect(bibName).toBe('draft.bib')
    expect(bibContent.startsWith('%')).toBe(true)

    await vi.waitFor(() => expect(editorText(target)).toContain('bibliography: draft.bib'))
    expect(target.querySelector('.welcome')).toBeNull()
    // A document that was just written to disk is not dirty.
    expect(target.querySelector('.status-bar')?.textContent).not.toContain('Edited')
    expect(target.querySelector('.status-bar')?.textContent).toContain('draft.md')
  })

  it('creates a bibliography with a different name, adding .bib', async () => {
    DocumentService.ChooseNewDocumentPath.mockResolvedValueOnce('/papers/draft.md')
    const target = await openNewDialog()
    buttonByText(target, 'Create…')!.click()
    flushSync()
    radio(target, 'new').click()
    flushSync()
    expect((buttonByText(target, 'Continue…') as HTMLButtonElement).disabled).toBe(true)
    const name = dialog(target)!.querySelector('input[type="text"]') as HTMLInputElement
    name.value = 'shared'
    name.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    expect((buttonByText(target, 'Continue…') as HTMLButtonElement).disabled).toBe(false)
    buttonByText(target, 'Continue…')!.click()

    await vi.waitFor(() => expect(DocumentService.CreateDocument).toHaveBeenCalled())
    const [, content, bibName, bibContent] = DocumentService.CreateDocument.mock.calls[0]
    expect(content).toContain('bibliography: shared.bib')
    expect(bibName).toBe('shared.bib')
    expect(bibContent.startsWith('%')).toBe(true)
  })

  it('refuses a new bibliography name with a folder in it', async () => {
    const target = await openNewDialog()
    buttonByText(target, 'Create…')!.click()
    flushSync()
    radio(target, 'new').click()
    flushSync()
    const name = dialog(target)!.querySelector('input[type="text"]') as HTMLInputElement
    name.value = 'refs/library.bib'
    name.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    expect((buttonByText(target, 'Continue…') as HTMLButtonElement).disabled).toBe(true)
    expect(dialog(target)!.querySelector('[role="alert"]')?.textContent).toBe(
      'Enter a file name without a folder.',
    )
  })

  it('points at an existing library, relative when beside the document', async () => {
    DocumentService.ChooseNewDocumentPath.mockResolvedValueOnce('/papers/draft.md')
    DocumentService.ChooseBibliography.mockResolvedValueOnce('/papers/lib/refs.bib')
    const target = await openNewDialog()
    buttonByText(target, 'Create…')!.click()
    flushSync()
    radio(target, 'existing').click()
    flushSync()
    expect((buttonByText(target, 'Continue…') as HTMLButtonElement).disabled).toBe(true)
    buttonByText(target, 'Choose…')!.click()
    await vi.waitFor(() => expect(dialog(target)!.textContent).toContain('/papers/lib/refs.bib'))
    expect((buttonByText(target, 'Continue…') as HTMLButtonElement).disabled).toBe(false)
    buttonByText(target, 'Continue…')!.click()

    await vi.waitFor(() => expect(DocumentService.CreateDocument).toHaveBeenCalled())
    const [, content, bibName, bibContent] = DocumentService.CreateDocument.mock.calls[0]
    expect(content).toContain('bibliography: lib/refs.bib')
    expect(bibName).toBe('lib/refs.bib')
    expect(bibContent).toBe('')
  })

  it('points at an existing library absolutely when it is elsewhere', async () => {
    DocumentService.ChooseNewDocumentPath.mockResolvedValueOnce('/papers/draft.md')
    DocumentService.ChooseBibliography.mockResolvedValueOnce('/Users/me/Library/refs.bib')
    const target = await openNewDialog()
    buttonByText(target, 'Create…')!.click()
    flushSync()
    radio(target, 'existing').click()
    flushSync()
    buttonByText(target, 'Choose…')!.click()
    await vi.waitFor(() => expect(dialog(target)!.textContent).toContain('/Users/me/Library/refs.bib'))
    buttonByText(target, 'Continue…')!.click()

    await vi.waitFor(() => expect(DocumentService.CreateDocument).toHaveBeenCalled())
    const [, content, bibName] = DocumentService.CreateDocument.mock.calls[0]
    expect(content).toContain('bibliography: /Users/me/Library/refs.bib')
    expect(bibName).toBe('/Users/me/Library/refs.bib')
  })

  // Names as the Citation Style menu shows them; the values stay the ids
  // that go into the frontmatter.
  it('lists citation styles by name', async () => {
    const target = await openNewDialog()
    const options = [...(dialog(target)!.querySelector('select[name="csl"]') as HTMLSelectElement).options]
    expect(options.map((o) => o.textContent)).toEqual(['APA', 'Chicago (author-date)', 'Harvard', 'IEEE', 'Vancouver'])
    expect(options.map((o) => o.value)).toEqual(['apa', 'chicago-author-date', 'harvard', 'ieee', 'vancouver'])
  })

  it('goes back to the first step without losing the style', async () => {
    const target = await openNewDialog()
    const select = dialog(target)!.querySelector('select[name="csl"]') as HTMLSelectElement
    select.value = 'ieee'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
    buttonByText(target, 'Create…')!.click()
    flushSync()
    buttonByText(target, 'Back')!.click()
    flushSync()
    expect((dialog(target)!.querySelector('select[name="csl"]') as HTMLSelectElement).value).toBe('ieee')
    expect(buttonByText(target, 'Create…')).toBeDefined()
  })

  it('writes the commented template and no bibliography when unticked', async () => {
    recents.current = ['/papers/thesis.md']
    DocumentService.ChooseNewDocumentPath.mockResolvedValueOnce('/papers/notes.md')
    const { target } = mountApp()
    await vi.waitFor(() => expect(buttonByText(target, 'New Document')).toBeDefined())

    buttonByText(target, 'New Document')!.click()
    flushSync()
    const box = dialog(target)!.querySelector('input[name="bibliography"]') as HTMLInputElement
    box.click()
    flushSync()
    expect(dialog(target)!.querySelector('select[name="csl"]')).toBeNull()
    buttonByText(target, 'Create…')!.click()

    await vi.waitFor(() => expect(DocumentService.CreateDocument).toHaveBeenCalled())
    const [, content, bibName] = DocumentService.CreateDocument.mock.calls[0]
    expect(content).toContain('# bibliography: references.bib')
    expect(bibName).toBe('')
  })

  const starterSelect = (target: HTMLElement) =>
    dialog(target)!.querySelector('select[name="starter"]') as HTMLSelectElement
  const furnitureBox = (target: HTMLElement) =>
    dialog(target)!.querySelector('input[name="page-furniture"]') as HTMLInputElement
  const chooseStarter = (target: HTMLElement, id: string) => {
    const select = starterSelect(target)
    select.value = id
    select.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
  }
  const untickBibliography = (target: HTMLElement) => {
    ;(dialog(target)!.querySelector('input[name="bibliography"]') as HTMLInputElement).click()
    flushSync()
  }

  it('offers the seven starters, Blank first, with the box unticked', async () => {
    const target = await openNewDialog()
    const options = [...starterSelect(target).options]
    expect(options.map((o) => o.value)).toEqual(['blank', 'article', 'assignment', 'lab-report', 'essay', 'proposal', 'thesis'])
    expect(options.map((o) => o.textContent)).toEqual([
      'Blank', 'Research article', 'Assignment', 'Lab report', 'Essay', 'Research proposal', 'Thesis or dissertation',
    ])
    expect(starterSelect(target).value).toBe('blank')
    expect(furnitureBox(target).checked).toBe(false)
    expect(dialog(target)!.textContent).toContain(STARTERS[0].hint)
    expect(dialog(target)!.textContent).toContain('Page header and footer')
    chooseStarter(target, 'article')
    expect(dialog(target)!.textContent).toContain(STARTERS[1].hint)
  })

  it('sets the box to each starter\'s default whenever the starter changes', async () => {
    const target = await openNewDialog()
    chooseStarter(target, 'article')
    expect(furnitureBox(target).checked).toBe(true)
    furnitureBox(target).click()
    flushSync()
    expect(furnitureBox(target).checked).toBe(false)
    chooseStarter(target, 'blank')
    expect(furnitureBox(target).checked).toBe(false)
    chooseStarter(target, 'article')
    expect(furnitureBox(target).checked).toBe(true)
  })

  it('creates a research article with the title selected', async () => {
    DocumentService.ChooseNewDocumentPath.mockResolvedValueOnce('/papers/paper.md')
    const target = await openNewDialog()
    chooseStarter(target, 'article')
    untickBibliography(target)
    buttonByText(target, 'Create…')!.click()

    await vi.waitFor(() => expect(DocumentService.CreateDocument).toHaveBeenCalled())
    const [, content] = DocumentService.CreateDocument.mock.calls[0]
    expect(content).toBe(newDocumentText(null, 'apa', { starter: 'article', pageFurniture: true }))
    await vi.waitFor(() => expect(editorText(target)).toContain('Title of the paper'))
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const { from, to } = view.state.selection.main
    expect(view.state.sliceDoc(from, to)).toBe('Title of the paper')
  })

  it('ticks the box for the assignment and shows its hint', async () => {
    const target = await openNewDialog()
    chooseStarter(target, 'assignment')
    expect(furnitureBox(target).checked).toBe(true)
    expect(dialog(target)!.textContent).toContain(
      'Name, course and due date; numbered questions with parts; a worked equation.',
    )
  })

  it('opens a new thesis with its title selected', async () => {
    DocumentService.ChooseNewDocumentPath.mockResolvedValueOnce('/papers/thesis.md')
    const target = await openNewDialog()
    chooseStarter(target, 'thesis')
    untickBibliography(target)
    buttonByText(target, 'Create…')!.click()

    await vi.waitFor(() => expect(DocumentService.CreateDocument).toHaveBeenCalled())
    const [, content] = DocumentService.CreateDocument.mock.calls[0]
    expect(content).toBe(newDocumentText(null, 'apa', { starter: 'thesis', pageFurniture: true }))
    await vi.waitFor(() => expect(editorText(target)).toContain('Title of the thesis'))
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const { from, to } = view.state.selection.main
    expect(view.state.sliceDoc(from, to)).toBe('Title of the thesis')
  })

  it('keeps the starter and the box through the bibliography step', async () => {
    DocumentService.ChooseNewDocumentPath.mockResolvedValueOnce('/papers/paper.md')
    const target = await openNewDialog()
    chooseStarter(target, 'article')
    furnitureBox(target).click()
    flushSync()
    buttonByText(target, 'Create…')!.click()
    flushSync()
    buttonByText(target, 'Continue…')!.click()

    await vi.waitFor(() => expect(DocumentService.CreateDocument).toHaveBeenCalled())
    const [, content] = DocumentService.CreateDocument.mock.calls[0]
    expect(content).toBe(newDocumentText('paper.bib', 'apa', { starter: 'article', pageFurniture: false }))
  })

  it('places the cursor below the frontmatter for a blank document, as before', async () => {
    DocumentService.ChooseNewDocumentPath.mockResolvedValueOnce('/papers/notes.md')
    const target = await openNewDialog()
    untickBibliography(target)
    buttonByText(target, 'Create…')!.click()

    await vi.waitFor(() => expect(DocumentService.CreateDocument).toHaveBeenCalled())
    await vi.waitFor(() => expect(editorText(target)).toContain('# bibliography: references.bib'))
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    expect(view.state.selection.main.head).toBe(view.state.doc.length)
  })

  it('starts again from Blank after the save panel is cancelled', async () => {
    const target = await openNewDialog()
    chooseStarter(target, 'article')
    untickBibliography(target)
    buttonByText(target, 'Create…')!.click()
    await vi.waitFor(() => expect(DocumentService.ChooseNewDocumentPath).toHaveBeenCalled())
    await Promise.resolve()
    expect(DocumentService.CreateDocument).not.toHaveBeenCalled()

    listeners['menu:new']({ data: null })
    flushSync()
    expect(starterSelect(target).value).toBe('blank')
    expect(furnitureBox(target).checked).toBe(false)
  })

  it('does nothing when the save panel is cancelled', async () => {
    const target = await openNewDialog()
    buttonByText(target, 'Create…')!.click()
    flushSync()
    buttonByText(target, 'Continue…')!.click()

    await vi.waitFor(() => expect(DocumentService.ChooseNewDocumentPath).toHaveBeenCalled())
    await Promise.resolve()
    expect(DocumentService.CreateDocument).not.toHaveBeenCalled()
    expect(target.querySelector('.welcome')).not.toBeNull()
  })
})

describe('toolbar', () => {
  it('labels and groups the toolbar buttons', async () => {
    recents.current = []
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.editor-pane')).not.toBeNull())
    expect([...target.querySelectorAll('.toolbar button')].map((b) => b.textContent?.trim())).toEqual([
      'Outline', 'Open…', 'Save', 'Cite…', 'Chart…', 'Table…', 'Publish…', 'Export PDF…',
    ])
    expect(target.querySelectorAll('.toolbar .toolbar-group')).toHaveLength(4)
  })

  it("the Outline button shows the panel's state and toggles it", async () => {
    recents.current = []
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.outline-toggle')).not.toBeNull())
    const toggle = target.querySelector('.outline-toggle') as HTMLButtonElement
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(toggle.title).toBe('Show outline (⌘⌥O)')
    toggle.click()
    await vi.waitFor(() => expect(SettingsService.ChangeSettings).toHaveBeenCalled())
    expect(SettingsService.ChangeSettings.mock.calls[0][1].showOutline).toBe(true)
  })

  it('the Outline button reads as pressed while the outline is shown', async () => {
    recents.current = []
    settings.current = { ...DEFAULT_SETTINGS, showOutline: true }
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.outline')).not.toBeNull())
    const toggle = target.querySelector('.outline-toggle') as HTMLButtonElement
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(toggle.title).toBe('Hide outline (⌘⌥O)')
  })
})

describe('outline panel', () => {
  it('is hidden by default with no reveal arrow', async () => {
    recents.current = []
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.editor-pane')).not.toBeNull())
    expect(target.querySelector('.outline')).toBeNull()
    expect(target.querySelector('.outline-reveal')).toBeNull()
    expect(target.querySelector('.outline-arrow')).toBeNull()
  })

  it('shows when the setting is on and lists the document headings', async () => {
    recents.current = []
    settings.current = { ...DEFAULT_SETTINGS, showOutline: true }
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.outline')).not.toBeNull())
    expect(target.querySelector('.outline-heading')?.textContent).toBe('Outline')

    listeners['menu:open-recent'] // ensure listeners registered
    // Load a document with headings through the open-recent path.
    DocumentService.OpenPath.mockResolvedValueOnce({
      path: '/papers/p.md',
      content: '# One\n\n## Two\n',
    })
    listeners['menu:open-recent']({ data: '/papers/p.md' })
    await vi.waitFor(() =>
      expect([...target.querySelectorAll('.outline-entry')].map((b) => b.textContent?.trim())).toEqual([
        'One',
        'Two',
      ]),
    )
  })

  it('says how to add a heading when there are none', async () => {
    recents.current = []
    settings.current = { ...DEFAULT_SETTINGS, showOutline: true }
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.outline')).not.toBeNull())
    DocumentService.OpenPath.mockResolvedValueOnce({ path: '/papers/plain.md', content: 'Just prose.\n' })
    listeners['menu:open-recent']({ data: '/papers/plain.md' })
    await vi.waitFor(() =>
      expect([...target.querySelectorAll('.outline-empty')].map((p) => p.textContent)).toEqual([
        'No headings yet.',
        'Lines that start with # appear here.',
      ]),
    )
  })

  it('marks top-level headings and titles each row with its text', async () => {
    recents.current = []
    settings.current = { ...DEFAULT_SETTINGS, showOutline: true }
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.outline')).not.toBeNull())
    DocumentService.OpenPath.mockResolvedValueOnce({ path: '/papers/p.md', content: '# One\n\n## Two\n' })
    listeners['menu:open-recent']({ data: '/papers/p.md' })
    await vi.waitFor(() => expect(target.querySelectorAll('.outline-entry')).toHaveLength(2))
    const [one, two] = [...target.querySelectorAll<HTMLButtonElement>('.outline-entry')]
    expect(one.classList.contains('outline-top')).toBe(true)
    expect(two.classList.contains('outline-top')).toBe(false)
    expect([one.title, two.title]).toEqual(['One', 'Two'])
  })

  it('hides through the toolbar button', async () => {
    recents.current = []
    settings.current = { ...DEFAULT_SETTINGS, showOutline: true }
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.outline')).not.toBeNull())

    ;(target.querySelector('.outline-toggle') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(SettingsService.ChangeSettings).toHaveBeenCalled())
    expect(SettingsService.ChangeSettings.mock.calls[0][1].showOutline).toBe(false)
  })
})

describe('first launch', () => {
  it('templates the document when there are no recents', async () => {
    recents.current = []
    const { target } = mountApp()

    await vi.waitFor(() => {
      expect(target.querySelector('.editor-pane')?.textContent).toContain(
        'bibliography: references.bib',
      )
    })
    expect(target.querySelector('.welcome')).toBeNull()
    expect(target.querySelector('.status-bar')?.textContent).not.toContain('Edited')
  })

  it('shows the welcome pane and leaves the document empty when recents exist', async () => {
    recents.current = ['/papers/thesis.md']
    const { target } = mountApp()

    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    expect(target.querySelector('.editor-pane')?.textContent).not.toContain('bibliography')
  })

  it('still templates the document when Settings() rejects', async () => {
    recents.current = []
    SettingsService.Settings.mockRejectedValueOnce(new Error('boom'))
    const { target } = mountApp()

    await vi.waitFor(() => {
      expect(target.querySelector('.editor-pane')?.textContent).toContain(
        'bibliography: references.bib',
      )
    })
    expect(target.querySelector('.welcome')).toBeNull()
  })
})

describe('scroll sync', () => {
  it('does not move the preview while sync is off', async () => {
    settings.current = { ...DEFAULT_SETTINGS }
    recents.current = []
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.cm-scroller')).not.toBeNull())

    const pane = target.querySelector('.preview-pane') as HTMLElement
    Object.defineProperty(pane, 'scrollHeight', { value: 4000, configurable: true })
    const scroller = target.querySelector('.cm-scroller') as HTMLElement
    scroller.dispatchEvent(new Event('scroll'))
    await new Promise((r) => requestAnimationFrame(() => r(null)))

    expect(pane.scrollTop).toBe(0)
  })

  // Deferred review finding, v0.5: the scroll-sync frame was requested and
  // never cancelled. Latent for as long as App is the root component and only
  // unmounts when the process is going away anyway — but it is a leak the
  // moment anything else unmounts it, and App already has teardown to hang it
  // off, so there is no reason to leave it pending.
  //
  // Asserting that cancelAnimationFrame was *called* proves nothing:
  // CodeMirror cancels frames of its own on destroy, so that passes against
  // an App that cancels nothing. This does the accounting instead — every
  // frame requested must have run or been cancelled by the time the unmount
  // returns — which fails against the unfixed App and cannot be satisfied by
  // somebody else's teardown.
  it('leaves no scroll-sync frame pending after unmount', async () => {
    settings.current = { ...DEFAULT_SETTINGS, syncScrolling: true }
    recents.current = []
    const { target } = mountApp()
    await vi.waitFor(() => expect(SettingsService.Settings).toHaveBeenCalled())
    // Wait for onMount's async startup to have finished seeding the template,
    // not merely for the editor to exist. Unmounting between those two points
    // makes doNew() run against a torn-down component — a different race, and
    // not the one under test.
    await vi.waitFor(() =>
      expect(target.querySelector('.editor-pane')?.textContent).toContain('bibliography'),
    )
    flushSync()

    const pending = new Set<number>()
    const realRequest = window.requestAnimationFrame.bind(window)
    const realCancel = window.cancelAnimationFrame.bind(window)
    const request = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb: FrameRequestCallback) => {
        const id = realRequest((t) => {
          pending.delete(id)
          cb(t)
        })
        pending.add(id)
        return id
      })
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
      pending.delete(id)
      realCancel(id)
    })

    const scroller = target.querySelector('.cm-scroller') as HTMLElement
    scroller.dispatchEvent(new Event('scroll')) // queues the frame
    expect(pending.size).toBeGreaterThan(0)

    // Unmount before it runs — the case the finding is about.
    unmount(mounted!)
    mounted = undefined

    expect([...pending]).toEqual([])
    request.mockRestore()
    cancel.mockRestore()
  })

  it('reads the persisted setting at startup', async () => {
    settings.current = { ...DEFAULT_SETTINGS, syncScrolling: true }
    recents.current = []
    mountApp()
    await vi.waitFor(() => expect(SettingsService.Settings).toHaveBeenCalled())
  })

  it('re-reads the setting when the menu changes it', async () => {
    settings.current = { ...DEFAULT_SETTINGS }
    recents.current = []
    mountApp()
    await vi.waitFor(() => expect(SettingsService.Settings).toHaveBeenCalled())

    const before = SettingsService.Settings.mock.calls.length
    settings.current = { ...DEFAULT_SETTINGS, syncScrolling: true }
    listeners['settings:changed']({ data: null })
    await vi.waitFor(() =>
      expect(SettingsService.Settings.mock.calls.length).toBeGreaterThan(before),
    )
  })
})

describe('theme', () => {
  it('applies the persisted explicit theme', async () => {
    settings.current = { ...DEFAULT_SETTINGS, theme: 'dark' }
    recents.current = []
    stubMatchMedia(false)
    mountApp()

    await vi.waitFor(() =>
      expect(document.documentElement.dataset.theme).toBe('dark'),
    )
  })

  it('follows the system preference when the setting is system', async () => {
    settings.current = { ...DEFAULT_SETTINGS }
    recents.current = []
    stubMatchMedia(true)
    mountApp()

    await vi.waitFor(() =>
      expect(document.documentElement.dataset.theme).toBe('dark'),
    )
  })

  it('ignores the system preference when the setting is explicit', async () => {
    // The case most likely to regress: a system change must not override an
    // explicit choice.
    settings.current = { ...DEFAULT_SETTINGS, theme: 'light' }
    recents.current = []
    const media = stubMatchMedia(false)
    mountApp()
    await vi.waitFor(() =>
      expect(document.documentElement.dataset.theme).toBe('light'),
    )

    media.fire(true)
    flushSync()

    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('flips the theme when the system preference changes and the setting is system', async () => {
    // Positive counterpart to the "ignores" test above: proves the change
    // listener is actually wired, not merely that firing it does nothing.
    // Without this, deleting the addEventListener call in App.svelte would
    // leave both tests passing for the wrong reason.
    settings.current = { ...DEFAULT_SETTINGS }
    recents.current = []
    const media = stubMatchMedia(false)
    mountApp()
    await vi.waitFor(() =>
      expect(document.documentElement.dataset.theme).toBe('light'),
    )

    media.fire(true)
    flushSync()

    expect(document.documentElement.dataset.theme).toBe('dark')
  })
})

describe('fold menu', () => {
  const WITH_CODE =
    '# Results\n\nSome prose that explains the numbers.\n\n```js\nconst x = 1\nconst y = 2\n```\n'

  async function mountWithCodeBlock() {
    recents.current = ['/tmp/paper.md']
    DocumentService.OpenPath.mockResolvedValueOnce({
      path: '/tmp/paper.md',
      content: WITH_CODE,
    })
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())

    listeners['menu:open-recent']({ data: '/tmp/paper.md' })
    await vi.waitFor(() => expect(target.textContent).toContain('const x'))
    return target
  }

  it('folds every code block when the menu asks', async () => {
    const target = await mountWithCodeBlock()

    listeners['menu:fold']({ data: 'fold-all-code' })
    flushSync()

    // The placeholder pill is what replaces the hidden lines.
    await vi.waitFor(() =>
      expect(target.querySelector('.cm-foldPlaceholder')).not.toBeNull(),
    )
    // The discriminator from CodeMirror's built-in foldAll: that command
    // would also fold the heading, swallowing this prose along with it.
    // Only the custom fold-all-code command leaves prose outside a fence
    // visible while folding the code block. Scoped to .editor-pane because
    // .preview-pane renders the raw markdown independently of CodeMirror's
    // fold state and would contain the prose regardless of which command ran.
    expect(target.querySelector('.editor-pane')?.textContent).toContain(
      'Some prose that explains the numbers.',
    )
  })

  it('ignores an unknown command name', async () => {
    const target = await mountWithCodeBlock()

    // Must not throw — the same tolerance menu:format already has.
    listeners['menu:fold']({ data: 'not-a-command' })
    flushSync()

    expect(target.querySelector('.cm-foldPlaceholder')).toBeNull()
  })
})

describe('chart builder', () => {
  const WITH_CHART = [
    '# Results',
    '',
    '```vega-lite',
    '{"data": {"values": [{"a": 1}]}, "mark": "line", "encoding": {"x": {"field": "a", "type": "quantitative"}, "y": {"field": "a", "type": "quantitative"}}}',
    '```',
    '',
  ].join('\n')

  const WITH_TRANSFORM = [
    '# Results',
    '',
    '```vega-lite',
    '{"data": {"values": []}, "transform": [{"filter": "true"}], "mark": "line"}',
    '```',
    '',
  ].join('\n')

  it('opens an empty builder from prose', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.querySelector('.chart-builder')).not.toBeNull()
    expect(target.textContent).toContain('Insert chart')
  })

  it('prefills the builder when the cursor is inside a chart block', async () => {
    const target = await openDoc(WITH_CHART)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: WITH_CHART.indexOf('"mark"') } })
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.textContent).toContain('Edit chart')
  })

  it('refuses a spec it cannot model and leaves the document untouched', async () => {
    const target = await openDoc(WITH_TRANSFORM)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const before = view.state.doc.toString()
    view.dispatch({ selection: { anchor: WITH_TRANSFORM.indexOf('"filter"') } })
    listeners['menu:insert-chart']({ data: null })
    flushSync()

    expect(target.querySelector('.chart-builder')).toBeNull()
    expect(target.textContent).toContain('That chart filters or calculates its data ("transform")')
    expect(view.state.doc.toString()).toBe(before)
  })

  it('inserts a fenced block at the cursor on commit', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    listeners['menu:insert-chart']({ data: null })
    flushSync()

    const box = target.querySelector<HTMLTextAreaElement>('#chart-paste')!
    box.value = 'dose,response\n0,1\n5,2\n'
    box.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    for (const [field, value] of [
      ['x', 'dose'],
      ['y', 'response'],
    ]) {
      const el = target.querySelector<HTMLSelectElement>(`select[data-field="${field}"]`)!
      el.value = value
      el.dispatchEvent(new Event('change', { bubbles: true }))
      flushSync()
    }
    ;[...target.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Insert')!
      .click()
    flushSync()

    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const doc = view.state.doc.toString()
    expect(doc).toContain('```vega-lite')
    expect(doc).toContain('"field": "dose"')
    expect(target.querySelector('.chart-builder')).toBeNull()
  })

  // Critical finding: commitChart's insert branch called editor.insertAtCursor,
  // a bare replaceSelection with no leading newline. Leaving the cursor
  // mid-line (the ordinary place it sits after typing a sentence) and
  // inserting a chart merged the fence into the prose line — markdown then
  // rendered the whole dataset as visible text, and Lezer would not parse it
  // as a FencedCode node, so the builder could never reopen it. This is the
  // path that broke; it now goes through insertBlockAtCursor instead.
  it('inserts on its own line even when the cursor sits mid-line, not merged into the prose', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const midLine = view.state.doc.toString().indexOf('Just prose.') + 'Just prose.'.length
    view.dispatch({ selection: { anchor: midLine } })

    listeners['menu:insert-chart']({ data: null })
    flushSync()

    const box = target.querySelector<HTMLTextAreaElement>('#chart-paste')!
    box.value = 'dose,response\n0,1\n5,2\n'
    box.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    for (const [field, value] of [
      ['x', 'dose'],
      ['y', 'response'],
    ]) {
      const el = target.querySelector<HTMLSelectElement>(`select[data-field="${field}"]`)!
      el.value = value
      el.dispatchEvent(new Event('change', { bubbles: true }))
      flushSync()
    }
    ;[...target.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Insert')!
      .click()
    flushSync()

    const doc = view.state.doc.toString()
    expect(doc).toMatch(/(^|\n)```vega-lite/)
    // The original sentence survives whole, on its own line — not merged
    // into the fence, which is what made the document unrenderable and the
    // block unreopenable.
    expect(doc.split('\n')).toContain('Just prose.')
  })

  it('does nothing from the welcome screen', async () => {
    recents.current = ['/tmp/paper.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.querySelector('.chart-builder')).toBeNull()
  })

  it('opens targeting an empty fence rather than refusing it as invalid JSON', async () => {
    const target = await openDoc(['# Results', '', '```vega-lite', '```', ''].join('\n'))
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const content = view.state.doc.toString()
    view.dispatch({ selection: { anchor: content.indexOf('```vega-lite') + 5 } })
    listeners['menu:insert-chart']({ data: null })
    flushSync()

    // Not refused, and not prefilled either — a fresh builder targeted at
    // replacing this block on commit.
    expect(target.querySelector('.chart-builder')).not.toBeNull()
    expect(target.textContent).toContain('Insert chart')
  })

  it('keeps the fence label when updating a labelled chart', async () => {
    const labelled = WITH_CHART.replace('```vega-lite', '```vega-lite {#fig:yield}')
    const target = await openDoc(labelled)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: labelled.indexOf('"mark"') } })
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.textContent).toContain('Edit chart')

    const markSelect = target.querySelector<HTMLSelectElement>('select[data-field="chart-type"]')!
    markSelect.value = 'bar'
    markSelect.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
    ;[...target.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Update')!
      .click()
    flushSync()

    const doc = view.state.doc.toString()
    expect(doc).toContain('```vega-lite {#fig:yield}\n')
    expect(doc).toContain('"mark": "bar"')
  })

  it('replaces exactly the target block in place on an edited-chart commit, leaving prose intact', async () => {
    const target = await openDoc(WITH_CHART)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: WITH_CHART.indexOf('"mark"') } })
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.textContent).toContain('Edit chart')

    const markSelect = target.querySelector<HTMLSelectElement>('select[data-field="chart-type"]')!
    markSelect.value = 'bar'
    markSelect.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()

    ;[...target.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Update')!
      .click()
    flushSync()

    const doc = view.state.doc.toString()
    expect(target.querySelector('.chart-builder')).toBeNull()
    expect((doc.match(/```vega-lite/g) ?? []).length).toBe(1)
    expect(doc).toContain('"mark": "bar"')
    expect(doc).not.toContain('"mark": "line"')
    expect(doc).toContain('# Results')
  })

  // Critical finding: replaceRange used a stashed { from, to } blindly. The
  // chart-builder modal does not block the keyboard, so a stray edit reaching
  // the editor behind it — three characters typed inside the target block —
  // shifted the closing fence without the stashed range knowing, and commit
  // wrote using the stale offsets, leaving the old fence as garbage after the
  // new text. commitChart now re-validates the range against the live
  // document immediately before writing and refuses rather than corrupt it.
  it('refuses to commit when the target block changed while the builder was open', async () => {
    const target = await openDoc(WITH_CHART)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const insidePos = WITH_CHART.indexOf('"mark"')
    view.dispatch({ selection: { anchor: insidePos } })
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.textContent).toContain('Edit chart')

    // Simulates a stray keystroke reaching the editor behind the modal —
    // exactly what the paste-box autofocus in ChartBuilder.svelte exists to
    // prevent in the real app, and exactly what the commit-time validation
    // exists to catch if it happens anyway.
    view.dispatch({ changes: { from: insidePos, to: insidePos, insert: 'XYZ' } })
    const stray = view.state.doc.toString()

    ;[...target.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Update')!
      .click()
    flushSync()

    expect(target.querySelector('.chart-builder')).toBeNull()
    expect(target.textContent).toContain("wasn't changed")
    // The document is exactly the stray edit — commit must refuse rather
    // than write using stale offsets, not merely avoid an obvious corruption.
    expect(view.state.doc.toString()).toBe(stray)
  })

  // Important finding: openChartBuilder had no re-entry guard. Firing
  // menu:insert-chart again while the builder is already open reassigned
  // chartTarget (even though chartInitial's new value would be silently
  // ignored, since ChartBuilder reads `initial` only once at mount) — so a
  // pending Insert silently turned into a Replace of whatever block the
  // cursor now sat in. openChartBuilder now no-ops while chartOpen is true.
  it('a second menu:insert-chart while already open does not turn Insert into Replace', async () => {
    const target = await openDoc(WITH_CHART)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: 0 } }) // in the heading, not inside the chart
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.textContent).toContain('Insert chart')

    // Move into the existing chart and re-fire the menu — must be a no-op
    // while the builder is already open, not a switch to replace mode.
    view.dispatch({ selection: { anchor: WITH_CHART.indexOf('"mark"') } })
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.textContent).toContain('Insert chart')

    // Cursor back to a safe prose position so the commit's outcome (insert
    // vs. replace) is unambiguous.
    view.dispatch({ selection: { anchor: 0 } })

    const box = target.querySelector<HTMLTextAreaElement>('#chart-paste')!
    box.value = 'dose,response\n0,1\n5,2\n'
    box.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    for (const [field, value] of [
      ['x', 'dose'],
      ['y', 'response'],
    ]) {
      const el = target.querySelector<HTMLSelectElement>(`select[data-field="${field}"]`)!
      el.value = value
      el.dispatchEvent(new Event('change', { bubbles: true }))
      flushSync()
    }
    ;[...target.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Insert')!
      .click()
    flushSync()

    const doc = view.state.doc.toString()
    // The original chart survives untouched, and a new one was inserted
    // alongside it — not in place of it.
    expect(doc).toContain('"field": "a"')
    expect(doc).toContain('"field": "dose"')
    expect((doc.match(/```vega-lite/g) ?? []).length).toBe(2)
  })

  // Minor finding: the builder could open on top of the unsaved-changes
  // confirm dialog, leaving that dialog's buttons keyboard-reachable behind a
  // modal with no focus trap. openChartBuilder now refuses while pendingAction
  // is set, same shape as its existing chartOpen/showWelcome guards.
  it('does not open the chart builder over the unsaved-changes confirm dialog', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } }) // make the document dirty
    flushSync()

    listeners['menu:new']({ data: null })
    flushSync()
    // The confirm dialog's content is always in the DOM (see the fix below),
    // so textContent can't tell shown from hidden — check the dialog's own
    // open state instead.
    expect(
      target.querySelector<HTMLDialogElement>('dialog[aria-label="Unsaved changes"]')!.open,
    ).toBe(true) // confirm dialog is up

    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.querySelector('.chart-builder')).toBeNull()
  })

  // Same robustness gap in the other direction: close:confirm fires
  // regardless of what else is on screen, so without a guard it could raise
  // the unsaved-changes dialog behind the chart modal.
  it('does not raise the unsaved-changes dialog while the chart builder is open', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.querySelector('.chart-builder')).not.toBeNull()

    listeners['close:confirm']({ data: null })
    flushSync()

    // The unsaved-changes dialog is now a native <dialog> that App.svelte
    // renders unconditionally (Dialog owns visibility via the `open` prop,
    // not an {#if}), so its "has unsaved changes" text is always present in
    // the DOM regardless of whether pendingAction is set — a textContent
    // check can no longer distinguish shown from hidden. The guard under
    // test (chartOpen, in the close:confirm handler) is unchanged; only the
    // way to observe its effect changes: query the dialog's own open state.
    const confirmDialog = target.querySelector<HTMLDialogElement>(
      'dialog[aria-label="Unsaved changes"]',
    )!
    expect(confirmDialog.open).toBe(false)
    expect(target.querySelector('.chart-builder')).not.toBeNull()
  })

  // A quit or close with a builder open asks before the chart is thrown
  // away, clean document or not; Keep Editing leaves everything as it was.
  it('asks before discarding the chart on quit, and Keep Editing keeps it', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(DocumentService.SetBuilderOpen).toHaveBeenLastCalledWith(true)

    listeners['close:confirm']({ data: null })
    flushSync()

    const ask = target.querySelector<HTMLDialogElement>('dialog[aria-label="Discard chart"]')!
    expect(ask.open).toBe(true)
    expect(ask.textContent).toContain('Discard it and quit?')
    expect(
      target.querySelector<HTMLDialogElement>('dialog[aria-label="Unsaved changes"]')!.open,
    ).toBe(false)

    buttonByText(ask, 'Keep Editing')!.click()
    flushSync()
    expect(ask.open).toBe(false)
    expect(target.querySelector('.chart-builder')).not.toBeNull()
    expect(DocumentService.Quit).not.toHaveBeenCalled()
  })

  // role="alertdialog" makes screen readers announce this dialog as a
  // destructive interruption rather than a plain dialog — dropped once
  // already in this branch and restored, hence a test to keep it that way.
  it('marks the unsaved-changes confirm dialog as an alertdialog', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    const confirmDialog = target.querySelector<HTMLDialogElement>(
      'dialog[aria-label="Unsaved changes"]',
    )!
    expect(confirmDialog.getAttribute('role')).toBe('alertdialog')
  })
})

describe('table builder', () => {
  const WITH_TABLE = ['# Results', '', '| a | b |', '| --- | --- |', '| 1 | 2 |', '', 'After.', ''].join('\n')

  function typeCell(target: HTMLElement, row: number, col: number, value: string) {
    const input = target.querySelector<HTMLInputElement>(`input.td-cell[data-row="${row}"][data-col="${col}"]`)!
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }

  it('opens from the menu and from the toolbar', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    listeners['menu:insert-table']({ data: null })
    flushSync()
    expect(target.querySelector('.table-builder')).not.toBeNull()
    buttonByText(target, 'Cancel')!.click()
    flushSync()
    expect(target.querySelector('.table-builder')).toBeNull()
    buttonByText(target, 'Table…')!.click()
    flushSync()
    expect(target.querySelector('.table-builder')).not.toBeNull()
  })

  it('inserts a padded table at the cursor as its own block', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: view.state.doc.length } })
    listeners['menu:insert-table']({ data: null })
    flushSync()
    typeCell(target, 0, 0, 'x')
    buttonByText(target, 'Insert')!.click()
    flushSync()
    expect(view.state.doc.toString()).toContain('| Column 1 | Column 2 | Column 3 |\n| -------- | -------- | -------- |\n| x        |          |          |')
    expect(target.querySelector('.table-builder')).toBeNull()
  })

  it('inserting above prose leaves a blank line before it, not swallowing the paragraph', async () => {
    const content = '# Results\n\nAfter.\n'
    const target = await openDoc(content)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: content.indexOf('After.') } })
    listeners['menu:insert-table']({ data: null })
    flushSync()
    typeCell(target, 0, 0, 'x')
    buttonByText(target, 'Insert')!.click()
    flushSync()
    const doc = view.state.doc.toString()
    expect(doc).toContain('|\n\nAfter.')
    expect(doc).not.toContain('|\nAfter.')
  })

  it('inserting at the end of a document does not leave a double blank line', async () => {
    const content = '# Results\n\nJust prose.\n'
    const target = await openDoc(content)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: view.state.doc.length } })
    listeners['menu:insert-table']({ data: null })
    flushSync()
    typeCell(target, 0, 0, 'x')
    buttonByText(target, 'Insert')!.click()
    flushSync()
    const doc = view.state.doc.toString()
    expect(doc.endsWith('\n\n')).toBe(false)
    expect(doc.endsWith('|\n')).toBe(true)
  })

  it('replaces the table under the cursor', async () => {
    const target = await openDoc(WITH_TABLE)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: WITH_TABLE.indexOf('| 1') } })
    listeners['menu:insert-table']({ data: null })
    flushSync()
    expect(target.textContent).toContain('Edit table')
    typeCell(target, 0, 1, '42')
    buttonByText(target, 'Update')!.click()
    flushSync()
    const doc = view.state.doc.toString()
    expect(doc).toContain('| a   | b   |\n| --- | --- |\n| 1   | 42  |')
    expect(doc).not.toContain('| 1 | 2 |')
    expect(doc).toContain('After.')
  })

  async function openCaptioned(text: string, at: string) {
    const target = await openDoc(text)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: text.indexOf(at) } })
    listeners['menu:insert-table']({ data: null })
    flushSync()
    return { target, view }
  }

  it('opens a captioned table with the caption in its field, not as a row', async () => {
    const text = '# Results\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n: Yield {#tbl:y}\n'
    const { target } = await openCaptioned(text, '| 1')
    expect(target.querySelectorAll('input.td-cell')).toHaveLength(2)
    expect(target.querySelector<HTMLInputElement>('input[data-field="caption"]')!.value).toBe('Yield')
  })

  it('keeps a heading right after the caption when the builder commits', async () => {
    const text = '# Results\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n: Yield {#tbl:y}\n## Methods\n'
    const { target, view } = await openCaptioned(text, '| 1')
    buttonByText(target, 'Update')!.click()
    flushSync()
    expect(view.state.doc.toString()).toBe(
      '# Results\n\n| a   | b   |\n| --- | --- |\n| 1   | 2   |\n\n: Yield {#tbl:y}\n## Methods\n',
    )
  })

  it('round-trips a wrapped caption and its label', async () => {
    const text = '# Results\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n: Yield by\ngroup {#tbl:y}\n\nAfter.\n'
    const { target, view } = await openCaptioned(text, '| 1')
    buttonByText(target, 'Update')!.click()
    flushSync()
    expect(view.state.doc.toString()).toContain('\n\n: Yield by group {#tbl:y}\n\nAfter.\n')
  })

  it('refuses to commit when the target moved while open', async () => {
    const target = await openDoc(WITH_TABLE)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const inside = WITH_TABLE.indexOf('| 1')
    view.dispatch({ selection: { anchor: inside } })
    listeners['menu:insert-table']({ data: null })
    flushSync()
    view.dispatch({ changes: { from: inside, to: inside, insert: 'XYZ\n\n' } })
    const stray = view.state.doc.toString()
    buttonByText(target, 'Update')!.click()
    flushSync()
    expect(target.textContent).toContain("wasn't changed")
    expect(view.state.doc.toString()).toBe(stray)
    expect(target.querySelector('.table-builder')).toBeNull()
  })

  it('a second menu:insert-table while open is a no-op', async () => {
    const target = await openDoc(WITH_TABLE)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: WITH_TABLE.indexOf('After') } })
    listeners['menu:insert-table']({ data: null })
    flushSync()
    expect(target.textContent).toContain('Insert table')
    view.dispatch({ selection: { anchor: WITH_TABLE.indexOf('| 1') } })
    listeners['menu:insert-table']({ data: null })
    flushSync()
    expect(target.querySelectorAll('.table-builder')).toHaveLength(1)
    expect(target.textContent).toContain('Insert table')
  })

  it('the chart and table builders refuse to open over each other', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    listeners['menu:insert-table']({ data: null })
    flushSync()
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.querySelector('.chart-builder')).toBeNull()
    buttonByText(target, 'Cancel')!.click()
    flushSync()
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    listeners['menu:insert-table']({ data: null })
    flushSync()
    expect(target.querySelector('.table-builder')).toBeNull()
    expect(target.querySelector('.chart-builder')).not.toBeNull()
  })

  it('does not open over the welcome pane', async () => {
    recents.current = ['/tmp/paper.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    listeners['menu:insert-table']({ data: null })
    flushSync()
    expect(target.querySelector('.table-builder')).toBeNull()
  })

  it('quits a clean document once the table is discarded', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    listeners['menu:insert-table']({ data: null })
    flushSync()
    listeners['close:confirm']({ data: null })
    flushSync()
    const ask = target.querySelector<HTMLDialogElement>('dialog[aria-label="Discard table"]')!
    expect(ask.open).toBe(true)

    buttonByText(ask, 'Discard')!.click()
    flushSync()

    expect(target.querySelector('.table-builder')).toBeNull()
    await vi.waitFor(() => expect(DocumentService.Quit).toHaveBeenCalled())
  })
})

describe('insert code block', () => {
  async function openDoc(content: string) {
    recents.current = ['/tmp/paper.md']
    DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/paper.md', content })
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    listeners['menu:open-recent']({ data: '/tmp/paper.md' })
    await vi.waitFor(() => expect(target.textContent).toContain('Results'))
    return target
  }

  it('writes a fence carrying the language the menu named', async () => {
    const target = await openDoc('# Results\n\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!

    listeners['menu:insert-code']({ data: 'python' })
    flushSync()

    expect(view.state.doc.toString()).toContain('```python\n')
  })

  it('writes a bare fence for the Plain text item', async () => {
    const target = await openDoc('# Results\n\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!

    listeners['menu:insert-code']({ data: '' })
    flushSync()

    expect(view.state.doc.toString()).toContain('```\n\n```')
  })

  // Menu events arrive from AppKit through Go's event bus and never touch the
  // DOM, so a modal cannot intercept them — the same reason applyFormat and
  // applyFold carry this guard.
  it('is refused while the chart builder is open', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.querySelector('.chart-builder')).not.toBeNull()
    const before = view.state.doc.toString()

    listeners['menu:insert-code']({ data: 'python' })
    flushSync()

    expect(view.state.doc.toString()).toBe(before)
  })

  it('does nothing from the welcome screen', async () => {
    recents.current = ['/tmp/paper.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const before = view.state.doc.toString()

    listeners['menu:insert-code']({ data: 'python' })
    flushSync()

    expect(view.state.doc.toString()).toBe(before)
  })
})

describe('export PDF', () => {
  // The export dialog names the file after the document, so the path has to
  // reach Go. Nothing static can catch a regression here: ExportPDF's
  // parameter is a plain string, so passing null for an unsaved document
  // would type-check and produce a nonsense filename.
  it('passes an empty path when no document is open', async () => {
    recents.current = ['/papers/thesis.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())

    listeners['menu:export-pdf']({ data: null })
    flushSync()

    expect(DocumentService.ExportPDF).toHaveBeenCalledWith('', { header: '', footer: '', title: '', skipFirstPageHeader: false }, expect.anything())
  })

  it('passes the open document’s path once one is open', async () => {
    recents.current = ['/tmp/paper.md']
    DocumentService.OpenPath.mockResolvedValueOnce({
      path: '/tmp/paper.md',
      content: '# Results\n',
    })
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    listeners['menu:open-recent']({ data: '/tmp/paper.md' })
    await vi.waitFor(() => expect(target.textContent).toContain('Results'))

    listeners['menu:export-pdf']({ data: null })
    flushSync()

    expect(DocumentService.ExportPDF).toHaveBeenCalledWith('/tmp/paper.md', { header: '', footer: '', title: '', skipFirstPageHeader: false }, expect.anything())
  })

  it('passes the frontmatter’s header and footer, titled by the first heading', async () => {
    recents.current = ['/tmp/paper.md']
    DocumentService.OpenPath.mockResolvedValueOnce({
      path: '/tmp/paper.md',
      content: '---\nheader: "{title}"\nfooter: Page {page} of {pages}\n---\n# Results\n',
    })
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    listeners['menu:open-recent']({ data: '/tmp/paper.md' })
    await vi.waitFor(() => expect(target.textContent).toContain('Results'))

    listeners['menu:export-pdf']({ data: null })
    flushSync()

    expect(DocumentService.ExportPDF).toHaveBeenCalledWith(
      '/tmp/paper.md',
      expect.objectContaining({ header: '{title}', footer: 'Page {page} of {pages}', title: 'Results' }),
      expect.anything(),
    )
  })

  it('sends the headings, title and authors for the PDF outline', async () => {
    recents.current = ['/tmp/paper.md']
    DocumentService.OpenPath.mockResolvedValueOnce({
      path: '/tmp/paper.md',
      content: '---\ntitle: A Thesis\nauthor: Ada Lovelace\ntoc: true\n---\n# Results\n\n## For $x$\n',
    })
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    listeners['menu:open-recent']({ data: '/tmp/paper.md' })
    await vi.waitFor(() => expect(target.textContent).toContain('Results'))

    listeners['menu:export-pdf']({ data: null })
    flushSync()

    expect(DocumentService.ExportPDF).toHaveBeenCalledWith('/tmp/paper.md', expect.anything(), {
      headings: [
        { level: 1, text: 'Results', match: 'Results', gaps: [] },
        { level: 2, text: 'For x', match: 'For \u0000', gaps: [1] },
      ],
      title: 'A Thesis',
      authors: ['Ada Lovelace'],
      contents: true,
    })
  })
})

describe('export HTML', () => {
  async function openPaper() {
    recents.current = ['/tmp/paper.md']
    DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/paper.md', content: '# Results\n' })
    const mounted = mountApp()
    await vi.waitFor(() => expect(mounted.target.querySelector('.welcome')).not.toBeNull())
    listeners['menu:open-recent']({ data: '/tmp/paper.md' })
    await vi.waitFor(() => expect(mounted.target.textContent).toContain('Results'))
    return mounted
  }

  it('builds the page from the sheet and writes it where the panel chose', async () => {
    const { target } = await openPaper()
    DocumentService.ChooseHTMLExportPath.mockResolvedValueOnce('/tmp/out/paper.html')

    listeners['menu:export-html']({ data: null })

    await vi.waitFor(() =>
      expect(DocumentService.WriteHTMLExport).toHaveBeenCalledWith('/tmp/out/paper.html', 'PAGE'),
    )
    expect(DocumentService.ChooseHTMLExportPath).toHaveBeenCalledWith('/tmp/paper.md')
    const [root, opts] = htmlExport.buildStandaloneHTML.mock.calls[0]
    expect(root).toBe(target.querySelector('.sheet'))
    expect(opts.bodyFont).toContain('New York')
    expect(opts.css).toBe('DOC CSS')
    expect(opts.katexCss).toBe('KATEX CSS')
    // Local images are read relative to the open document.
    await expect(opts.inlineImage('images/fig.png')).resolves.toBe('data:image/png;base64,AA==')
    expect(DocumentService.ReadImageDataURI).toHaveBeenCalledWith('/tmp/paper.md', 'images/fig.png')
    DocumentService.ReadImageDataURI.mockRejectedValueOnce(new Error('missing'))
    await expect(opts.inlineImage('gone.png')).resolves.toBeNull()
    await vi.waitFor(() => expect(target.querySelector('.toast')?.textContent).toBe('Exported paper.html'))
  })

  it('does nothing more when the panel is cancelled', async () => {
    await openPaper()
    listeners['menu:export-html']({ data: null })
    await vi.waitFor(() => expect(DocumentService.ChooseHTMLExportPath).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    expect(htmlExport.buildStandaloneHTML).not.toHaveBeenCalled()
    expect(DocumentService.WriteHTMLExport).not.toHaveBeenCalled()
  })

  it('reports a failed write', async () => {
    const { target } = await openPaper()
    DocumentService.ChooseHTMLExportPath.mockResolvedValueOnce('/tmp/out/paper.html')
    DocumentService.WriteHTMLExport.mockRejectedValueOnce(new Error('disk full'))
    listeners['menu:export-html']({ data: null })
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toBe('Could not export HTML: Error: disk full'),
    )
  })

  it('abandons the export when another document is opened while the panel is up', async () => {
    const { target } = await openPaper()
    let choose!: (v: string) => void
    DocumentService.ChooseHTMLExportPath.mockReturnValueOnce(new Promise<string>((r) => (choose = r)))
    listeners['menu:export-html']({ data: null })
    await vi.waitFor(() => expect(DocumentService.ChooseHTMLExportPath).toHaveBeenCalled())

    // The panel is not modal to the webview: open another document behind it.
    DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/other.md', content: '# Other\n' })
    listeners['menu:open-recent']({ data: '/tmp/other.md' })
    await vi.waitFor(() => expect(target.textContent).toContain('Other'))

    choose('/tmp/out/paper.html')
    await vi.waitFor(() => expect(target.querySelector('.toast')).not.toBeNull())
    expect(target.querySelector('.toast')?.textContent).toMatch(/changed/)
    expect(DocumentService.WriteHTMLExport).not.toHaveBeenCalled()
  })

  it('is ignored on the welcome screen', async () => {
    recents.current = ['/papers/thesis.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    listeners['menu:export-html']({ data: null })
    flushSync()
    expect(DocumentService.ChooseHTMLExportPath).not.toHaveBeenCalled()
  })
})

describe('figure settings', () => {
  it('publishes the persisted alignment onto the preview pane', async () => {
    settings.current = { ...DEFAULT_SETTINGS, figureAlignment: 'right' }
    recents.current = []
    stubMatchMedia(false)
    const { target } = mountApp()

    await vi.waitFor(() =>
      expect(
        target.querySelector<HTMLElement>('.preview-pane')!.dataset.figureAlign,
      ).toBe('right'),
    )
  })

  it('re-renders the preview when the menu changes the chart width', async () => {
    settings.current = { ...DEFAULT_SETTINGS }
    recents.current = []
    stubMatchMedia(false)
    const { target } = mountApp()
    const pane = target.querySelector<HTMLElement>('.preview-pane')!

    // A chart in the document is what makes the width observable at all.
    const editor = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    // Empty recents triggers App's own first-launch doNew(), which lands
    // asynchronously (after refreshRecents/refreshSettings resolve) and would
    // otherwise clobber a dispatch made before it settles. Wait for it first.
    await vi.waitFor(() => expect(editor.state.doc.length).toBeGreaterThan(0))
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: '```vega-lite\n{"mark":"bar"}\n```\n' },
    })
    await vi.waitFor(() =>
      expect(pane.querySelector('.vega-lite-chart')?.getAttribute('data-spec')).toContain(
        '"width":400',
      ),
    )

    settings.current = { ...DEFAULT_SETTINGS, chartWidth: 'large' }
    listeners['settings:changed']({ data: null })

    await vi.waitFor(() =>
      expect(pane.querySelector('.vega-lite-chart')?.getAttribute('data-spec')).toContain(
        '"width":560',
      ),
    )
  })
})

describe('recovery drafts', () => {
  // vi.clearAllMocks in the top-level beforeEach clears calls, not
  // implementations, so a mockImplementation set by one test here would
  // leak into the next. Put the default back before each.
  beforeEach(() => {
    DocumentService.RecoverDraft.mockImplementation(async () => ({ found: false, content: '' }))
  })

  function recoverDialog(target: HTMLElement) {
    return target.querySelector<HTMLDialogElement>('dialog[aria-label="Recover draft"]')!
  }

  it('writes a draft shortly after typing into a dirty document', async () => {
    const target = await openDoc('# Results\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } })
    flushSync()

    await vi.waitFor(() =>
      expect(DocumentService.WriteDraft).toHaveBeenCalledWith('/tmp/paper.md', 'x# Results\n'),
    )
  })

  it('discards the draft when the document is saved', async () => {
    const target = await openDoc('# Results\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } })
    flushSync()
    await vi.waitFor(() => expect(DocumentService.WriteDraft).toHaveBeenCalled())

    listeners['menu:save']({ data: null })
    await vi.waitFor(() => expect(DocumentService.DiscardDraft).toHaveBeenCalledWith('/tmp/paper.md'))
  })

  it('discards the draft under the untitled key when the first save of a new document renames it', async () => {
    // save() sets `path` and clears dirty in the same tick, so by the time
    // the keeper's effect sees the clean transition, docPath is already the
    // new path — the untitled draft would be orphaned without dirtyPath.
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.cm-scroller')).not.toBeNull())

    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } })
    flushSync()

    DocumentService.SaveAs.mockResolvedValueOnce('/tmp/new.md')
    listeners['menu:save']({ data: null })

    await vi.waitFor(() => expect(DocumentService.DiscardDraft).toHaveBeenCalledWith(''))
  })

  it('writes nothing while Autosave is off', async () => {
    settings.current = { ...DEFAULT_SETTINGS, autoSave: false }
    const target = await openDoc('# Results\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } })
    flushSync()

    await new Promise((r) => setTimeout(r, 80)) // four debounce windows
    expect(DocumentService.WriteDraft).not.toHaveBeenCalled()

    // Prove the harness can observe a write at all, so the assertion above
    // cannot be passing because nothing here is capable of calling
    // WriteDraft in the first place.
    settings.current = { ...DEFAULT_SETTINGS, autoSave: true }
    listeners['settings:changed']({ data: null })
    view.dispatch({ changes: { from: 0, to: 0, insert: 'y' } })
    flushSync()
    await vi.waitFor(() => expect(DocumentService.WriteDraft).toHaveBeenCalled())
  })

  it('offers a newer draft on open, and Restore puts it in the editor as unsaved', async () => {
    DocumentService.RecoverDraft.mockImplementation(async (docPath: string) =>
      docPath === '/tmp/paper.md'
        ? { found: true, content: '# Results\n\nrecovered text\n' }
        : { found: false, content: '' },
    )
    const target = await openDoc('# Results\n')
    await vi.waitFor(() => expect(recoverDialog(target).open).toBe(true))
    expect(recoverDialog(target).getAttribute('role')).toBe('alertdialog')
    expect(target.textContent).toContain('A draft of "paper.md" newer than the file on disk was found')

    buttonByText(recoverDialog(target), 'Restore')!.click()
    flushSync()

    expect(recoverDialog(target).open).toBe(false)
    expect(target.textContent).toContain('recovered text')
    // The file on disk still holds the old text, so the document is dirty.
    expect(target.querySelector('.status-bar')!.textContent).toContain('— Edited')
    expect(DocumentService.DiscardDraft).not.toHaveBeenCalled()
    expect(DocumentService.RestorePendingRecord).not.toHaveBeenCalled()
  })

  it('Discard Draft removes the draft and keeps the file as opened', async () => {
    DocumentService.RecoverDraft.mockImplementation(async (docPath: string) =>
      docPath === '/tmp/paper.md'
        ? { found: true, content: '# Results\n\nrecovered text\n' }
        : { found: false, content: '' },
    )
    const target = await openDoc('# Results\n\nOn disk.\n')
    await vi.waitFor(() => expect(recoverDialog(target).open).toBe(true))

    buttonByText(recoverDialog(target), 'Discard Draft')!.click()
    flushSync()

    expect(recoverDialog(target).open).toBe(false)
    await vi.waitFor(() => expect(DocumentService.DiscardDraft).toHaveBeenCalledWith('/tmp/paper.md'))
    expect(target.textContent).toContain('On disk.')
    expect(target.textContent).not.toContain('recovered text')
    expect(target.querySelector('.status-bar')!.textContent).not.toContain('Edited')
  })

  it('offers an untitled draft at launch and restores it into an unsaved buffer', async () => {
    DocumentService.RecoverDraft.mockImplementation(async (docPath: string) =>
      docPath === '' ? { found: true, content: '# Scratch\n\nnever saved\n' } : { found: false, content: '' },
    )
    const { target } = mountApp()
    await vi.waitFor(() => expect(recoverDialog(target).open).toBe(true))
    expect(target.textContent).toContain('An unsaved untitled document was recovered from the last session')

    buttonByText(recoverDialog(target), 'Restore')!.click()
    flushSync()

    expect(target.textContent).toContain('never saved')
    expect(target.querySelector('.status-bar')!.textContent).toContain('Untitled — Edited')
    expect(target.querySelector('.welcome')).toBeNull()
    // Before the next draft is written, which would replace the copy.
    expect(DocumentService.RestorePendingRecord).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(DocumentService.WriteDraft).toHaveBeenCalledWith('', '# Scratch\n\nnever saved\n'))
    expect(DocumentService.RestorePendingRecord.mock.invocationCallOrder[0]).toBeLessThan(
      DocumentService.WriteDraft.mock.invocationCallOrder[0],
    )
  })

  it('discarding the untitled draft on a first launch still opens the template', async () => {
    DocumentService.RecoverDraft.mockImplementation(async (docPath: string) =>
      docPath === '' ? { found: true, content: '# Scratch\n' } : { found: false, content: '' },
    )
    const { target } = mountApp()
    await vi.waitFor(() => expect(recoverDialog(target).open).toBe(true))

    buttonByText(recoverDialog(target), 'Discard Draft')!.click()
    flushSync()

    await vi.waitFor(() => expect(DocumentService.DiscardDraft).toHaveBeenCalledWith(''))
    // No recents, so the first-launch template takes over as it always has.
    await vi.waitFor(() => expect(target.querySelector('.status-bar')!.textContent).toContain('Untitled'))
    expect(target.textContent).not.toContain('# Scratch')
  })

  it('Esc dismisses the recover dialog without discarding the draft', async () => {
    DocumentService.RecoverDraft.mockImplementation(async (docPath: string) =>
      docPath === '' ? { found: true, content: '# Scratch\n\nnever saved\n' } : { found: false, content: '' },
    )
    const { target } = mountApp()
    await vi.waitFor(() => expect(recoverDialog(target).open).toBe(true))

    recoverDialog(target).dispatchEvent(new Event('cancel'))
    flushSync()

    expect(recoverDialog(target).open).toBe(false)
    expect(DocumentService.DiscardDraft).not.toHaveBeenCalled()
  })

  it('waits for the draft queue before quitting after Save', async () => {
    const target = await openDoc('# Results\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } })
    flushSync()

    listeners['close:confirm']({ data: null })
    flushSync()
    // Scoped to the dialog: the toolbar's own Save button comes first in
    // DOM order and would only save, never quit.
    const confirm = target.querySelector<HTMLElement>('dialog[aria-label="Unsaved changes"]')!
    buttonByText(confirm, 'Save')!.click()

    await vi.waitFor(() => expect(DocumentService.Quit).toHaveBeenCalled())
    const discardOrder = DocumentService.DiscardDraft.mock.invocationCallOrder[0]
    const quitOrder = DocumentService.Quit.mock.invocationCallOrder[0]
    expect(discardOrder).toBeLessThan(quitOrder)
  })

  it('drops a pending draft offer when another document is opened over it', async () => {
    DocumentService.RecoverDraft.mockImplementation(async (docPath: string) =>
      docPath === '' ? { found: true, content: '# Scratch\n\nnever saved\n' } : { found: false, content: '' },
    )
    recents.current = ['/tmp/paper.md']
    DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/paper.md', content: '# Results\n\nOn disk.\n' })
    const { target } = mountApp()
    await vi.waitFor(() => expect(recoverDialog(target).open).toBe(true))

    listeners['menu:open-recent']({ data: '/tmp/paper.md' })
    await vi.waitFor(() => expect(target.textContent).toContain('On disk.'))

    expect(recoverDialog(target).open).toBe(false)
    expect(target.textContent).not.toContain('never saved')
    expect(target.querySelector('.status-bar')!.textContent).not.toContain('Edited')
  })
})

describe('update check', () => {
  const AVAILABLE = {
    checked: true, available: true, current: '0.9.0', latest: '0.10.0',
    url: 'https://github.com/richarc/halmos/releases/tag/v0.10.0',
  }
  function askDialog(target: HTMLElement) {
    return target.querySelector<HTMLDialogElement>('dialog[aria-label="Check for updates"]')!
  }
  function noticeDialog(target: HTMLElement) {
    return target.querySelector<HTMLDialogElement>('dialog[aria-label="Update available"]')!
  }

  // vi.clearAllMocks clears calls, not implementations, so anything a test
  // here sets with mockImplementation would leak into the next. Restore
  // both defaults before each.
  beforeEach(() => {
    UpdateService.CheckForUpdates.mockImplementation(async () => ({
      checked: true, available: false, current: '0.9.0', latest: '0.9.0',
      url: 'https://github.com/richarc/halmos/releases/tag/v0.9.0',
    }))
    DocumentService.RecoverDraft.mockImplementation(async () => ({ found: false, content: '' }))
  })

  it('asks once at first launch, and Check Automatically saves on and checks', async () => {
    settings.current = { ...DEFAULT_SETTINGS, updateCheck: 'unasked' }
    const { target } = mountApp()
    await vi.waitFor(() => expect(askDialog(target).open).toBe(true))
    expect(target.textContent).toContain('Nothing about you or your documents is sent.')
    expect(UpdateService.CheckForUpdates).not.toHaveBeenCalled()

    buttonByText(askDialog(target), 'Check Automatically')!.click()
    flushSync()

    expect(askDialog(target).open).toBe(false)
    await vi.waitFor(() => expect(SettingsService.ChangeSettings).toHaveBeenCalled())
    expect(SettingsService.ChangeSettings.mock.calls[0][1].updateCheck).toBe('on')
    await vi.waitFor(() => expect(UpdateService.CheckForUpdates).toHaveBeenCalledWith(false))
  })

  it("Don't Check saves off and fetches nothing", async () => {
    settings.current = { ...DEFAULT_SETTINGS, updateCheck: 'unasked' }
    const { target } = mountApp()
    await vi.waitFor(() => expect(askDialog(target).open).toBe(true))

    buttonByText(askDialog(target), "Don't Check")!.click()
    flushSync()

    await vi.waitFor(() => expect(SettingsService.ChangeSettings).toHaveBeenCalled())
    expect(SettingsService.ChangeSettings.mock.calls[0][1].updateCheck).toBe('off')
    expect(UpdateService.CheckForUpdates).not.toHaveBeenCalled()
  })

  it('Esc on the question counts as Don\'t Check, so it is asked once', async () => {
    settings.current = { ...DEFAULT_SETTINGS, updateCheck: 'unasked' }
    const { target } = mountApp()
    await vi.waitFor(() => expect(askDialog(target).open).toBe(true))

    askDialog(target).dispatchEvent(new Event('cancel'))
    flushSync()

    expect(askDialog(target).open).toBe(false)
    await vi.waitFor(() => expect(SettingsService.ChangeSettings).toHaveBeenCalled())
    expect(SettingsService.ChangeSettings.mock.calls[0][1].updateCheck).toBe('off')
  })

  it('does not ask while a recovery draft is being offered', async () => {
    settings.current = { ...DEFAULT_SETTINGS, updateCheck: 'unasked' }
    DocumentService.RecoverDraft.mockImplementation(async (docPath: string) =>
      docPath === '' ? { found: true, content: '# Scratch\n' } : { found: false, content: '' },
    )
    const { target } = mountApp()
    await vi.waitFor(() =>
      expect(target.querySelector<HTMLDialogElement>('dialog[aria-label="Recover draft"]')!.open).toBe(true),
    )
    expect(askDialog(target).open).toBe(false)
  })

  it('checks automatically at launch when the setting is on, and shows nothing when up to date', async () => {
    settings.current = { ...DEFAULT_SETTINGS, updateCheck: 'on' }
    // Not a first launch, whose Getting Started hint is a toast of its own.
    recents.current = ['/tmp/paper.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(UpdateService.CheckForUpdates).toHaveBeenCalledWith(false))
    await new Promise((r) => setTimeout(r, 20))
    expect(noticeDialog(target).open).toBe(false)
    expect(target.querySelector('.toast')).toBeNull()
  })

  it('shows the update dialog when a newer version is available, and View Release opens it', async () => {
    settings.current = { ...DEFAULT_SETTINGS, updateCheck: 'on' }
    UpdateService.CheckForUpdates.mockResolvedValueOnce(AVAILABLE)
    const { target } = mountApp()
    await vi.waitFor(() => expect(noticeDialog(target).open).toBe(true))
    expect(target.textContent).toContain('Halmos 0.10.0 is available. You have 0.9.0.')

    buttonByText(noticeDialog(target), 'View Release')!.click()
    flushSync()

    expect(Browser.OpenURL).toHaveBeenCalledWith(AVAILABLE.url)
    expect(noticeDialog(target).open).toBe(false)
  })

  it('Later closes the dialog without opening anything', async () => {
    settings.current = { ...DEFAULT_SETTINGS, updateCheck: 'on' }
    UpdateService.CheckForUpdates.mockResolvedValueOnce(AVAILABLE)
    const { target } = mountApp()
    await vi.waitFor(() => expect(noticeDialog(target).open).toBe(true))

    buttonByText(noticeDialog(target), 'Later')!.click()
    flushSync()

    expect(noticeDialog(target).open).toBe(false)
    expect(Browser.OpenURL).not.toHaveBeenCalled()
  })

  it('does not check at launch when the setting is off', async () => {
    mountApp()
    await vi.waitFor(() => expect(SettingsService.Settings).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(UpdateService.CheckForUpdates).not.toHaveBeenCalled()
  })

  it('Help → Check for Updates… forces a check and says when it is up to date', async () => {
    const { target } = mountApp()
    await vi.waitFor(() => expect(SettingsService.Settings).toHaveBeenCalled())

    listeners['menu:check-updates']({ data: null })

    await vi.waitFor(() => expect(UpdateService.CheckForUpdates).toHaveBeenCalledWith(true))
    await vi.waitFor(() => expect(target.textContent).toContain('Halmos 0.9.0 is up to date.'))
  })

  it('a manual check reports a failure', async () => {
    UpdateService.CheckForUpdates.mockRejectedValueOnce(new Error('the version feed returned 404 Not Found'))
    const { target } = mountApp()
    await vi.waitFor(() => expect(SettingsService.Settings).toHaveBeenCalled())

    listeners['menu:check-updates']({ data: null })

    await vi.waitFor(() =>
      expect(target.textContent).toContain('Could not check for updates: Error: the version feed returned 404 Not Found'),
    )
  })

  it('an automatic check that fails stays quiet', async () => {
    settings.current = { ...DEFAULT_SETTINGS, updateCheck: 'on' }
    // Not a first launch, whose Getting Started hint is a toast of its own.
    recents.current = ['/tmp/paper.md']
    UpdateService.CheckForUpdates.mockRejectedValueOnce(new Error('offline'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { target } = mountApp()
    await vi.waitFor(() => expect(UpdateService.CheckForUpdates).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(target.querySelector('.toast')).toBeNull()
    expect(noticeDialog(target).open).toBe(false)
    warn.mockRestore()
  })

  it('refuses a manual check while the chart builder is open', async () => {
    const target = await openDoc('# Results\n')
    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.querySelector('.chart-builder')).not.toBeNull()

    listeners['menu:check-updates']({ data: null })
    flushSync()

    expect(target.textContent).toContain('Finish or cancel the chart or table before checking for updates.')
    expect(UpdateService.CheckForUpdates).not.toHaveBeenCalled()
  })
})

describe('spell checking setting', () => {
  it('reaches the editor: off in settings means spellcheck="false" on the content element', async () => {
    settings.current = { ...DEFAULT_SETTINGS, spellCheck: false }
    const { target } = mountApp()
    await vi.waitFor(() => expect(SettingsService.Settings).toHaveBeenCalled())
    await vi.waitFor(() =>
      expect(target.querySelector('.cm-content')!.getAttribute('spellcheck')).toBe('false'),
    )
  })

  it('defaults on', async () => {
    const { target } = mountApp()
    await vi.waitFor(() => expect(SettingsService.Settings).toHaveBeenCalled())
    await vi.waitFor(() =>
      expect(target.querySelector('.cm-content')!.getAttribute('spellcheck')).toBe('true'),
    )
  })
})

// #17: closing the window hides it and leaves Hermes in the Dock. The close
// button sends close:confirm with "close"; ⌘Q sends "quit" (or, in older
// tests, null — still a quit).
describe('closing the window', () => {
  it('hides the window after Don\'t Save on a close, rather than quitting', async () => {
    const target = await openDoc('# Results\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } })
    flushSync()

    listeners['close:confirm']({ data: 'close' })
    flushSync()
    const confirm = target.querySelector<HTMLDialogElement>('dialog[aria-label="Unsaved changes"]')!
    expect(confirm.open).toBe(true)
    buttonByText(confirm, "Don't Save")!.click()

    await vi.waitFor(() => expect(DocumentService.CloseWindow).toHaveBeenCalled())
    expect(DocumentService.Quit).not.toHaveBeenCalled()
  })

  it('still quits after Don\'t Save when the payload is not "close"', async () => {
    const target = await openDoc('# Results\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } })
    flushSync()

    listeners['close:confirm']({ data: 'quit' })
    flushSync()
    const confirm = target.querySelector<HTMLElement>('dialog[aria-label="Unsaved changes"]')!
    buttonByText(confirm, "Don't Save")!.click()

    await vi.waitFor(() => expect(DocumentService.Quit).toHaveBeenCalled())
    expect(DocumentService.CloseWindow).not.toHaveBeenCalled()
  })

  it('returns to the welcome pane when the document is closed', async () => {
    const target = await openDoc('# Results\n')
    expect(target.querySelector('.welcome')).toBeNull()

    listeners['document:closed']({ data: null })
    flushSync()

    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    expect(view.state.doc.toString()).toBe('')
  })

  // A clean close skips close:confirm and hides the window straight away, so
  // closeDocument is the only place left to put the builders away.
  it('closes an open builder or New dialog with the document', async () => {
    for (const open of ['menu:insert-chart', 'menu:insert-table', 'menu:new']) {
      const target = await openDoc('# Results\n\nJust prose.\n')
      listeners[open]({ data: null })
      flushSync()
      expect(target.querySelector('.chart-builder, .table-builder, dialog[aria-label="New document"][open]')).not.toBeNull()

      listeners['document:closed']({ data: null })
      flushSync()

      await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
      expect(target.querySelector('.chart-builder, .table-builder, dialog[aria-label="New document"][open]')).toBeNull()
    }
  })

  it('asks about the chart, then about unsaved changes, before closing', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } })
    flushSync()
    listeners['menu:insert-chart']({ data: null })
    flushSync()

    listeners['close:confirm']({ data: 'close' })
    flushSync()
    const ask = target.querySelector<HTMLDialogElement>('dialog[aria-label="Discard chart"]')!
    expect(ask.textContent).toContain('Discard it and close?')
    buttonByText(ask, 'Discard')!.click()
    flushSync()

    expect(target.querySelector('.chart-builder')).toBeNull()
    expect(
      target.querySelector<HTMLDialogElement>('dialog[aria-label="Unsaved changes"]')!.open,
    ).toBe(true)
    expect(DocumentService.CloseWindow).not.toHaveBeenCalled()
  })

  it('closes a clean document once the chart is discarded', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    listeners['menu:insert-chart']({ data: null })
    flushSync()

    listeners['close:confirm']({ data: 'close' })
    flushSync()
    buttonByText(target.querySelector<HTMLElement>('dialog[aria-label="Discard chart"]')!, 'Discard')!.click()
    flushSync()

    await vi.waitFor(() => expect(DocumentService.CloseWindow).toHaveBeenCalled())
  })
})

describe('changes made by another program', () => {
  const MINE = '# Results\n\nMine.\n'
  const THEIRS = '# Results\n\nTheirs.\n'

  // Save resolves { conflict: true } once in some tests below; put the
  // default back so it cannot leak into the next.
  beforeEach(() => {
    DocumentService.Save.mockImplementation(async () => ({ conflict: false }))
    DocumentService.RecoverDraft.mockImplementation(async () => ({ found: false, content: '' }))
  })

  function changed(content: string, version = 'v2', path = '/tmp/paper.md') {
    listeners['document:changed']({ data: { path, version, content } })
    flushSync()
  }

  // Both questions are titled "Changed on disk"; the one up is the open one.
  function openQuestions(target: HTMLElement) {
    return [...target.querySelectorAll<HTMLDialogElement>('dialog[aria-label="Changed on disk"]')].filter((d) => d.open)
  }

  function editorText(target: HTMLElement) {
    return EditorView.findFromDOM(target.querySelector('.cm-editor')!)!.state.doc.toString()
  }

  function typeX(target: HTMLElement) {
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } })
    flushSync()
  }

  async function settledClean() {
    await vi.waitFor(() => expect(DocumentService.SetDirty).toHaveBeenLastCalledWith(false))
  }

  it('reloads a clean document silently', async () => {
    const target = await openDoc(MINE)
    changed(THEIRS)

    expect(editorText(target)).toBe(THEIRS)
    await vi.waitFor(() => expect(target.querySelector('.preview-pane')!.textContent).toContain('Theirs.'))
    expect(openQuestions(target)).toHaveLength(0)
    await vi.waitFor(() => expect(DocumentService.AcceptDiskVersion).toHaveBeenCalledWith('v2'))
    await settledClean()
    expect(target.querySelector('.status-name')!.textContent).not.toContain('Edited')
  })

  // A watcher event from the previous document can land after a switch.
  it('ignores a change for another path', async () => {
    const target = await openDoc(MINE)
    changed(THEIRS, 'v2', '/tmp/other.md')

    expect(editorText(target)).toBe(MINE)
    expect(openQuestions(target)).toHaveLength(0)
    expect(DocumentService.AcceptDiskVersion).not.toHaveBeenCalled()
  })

  it('asks when there are unsaved edits', async () => {
    const target = await openDoc(MINE)
    typeX(target)
    changed(THEIRS)

    const [dlg] = openQuestions(target)
    expect(dlg).toBeDefined()
    expect(dlg.getAttribute('role')).toBe('alertdialog')
    expect(dlg.textContent).toContain('"paper.md" was changed by another program, and there are unsaved changes here.')
    expect(buttonByText(dlg, 'Keep Mine')).toBeDefined()
    expect(buttonByText(dlg, 'Use File')!.classList).toContain('primary')
    expect(editorText(target)).toBe('x' + MINE)
    expect(DocumentService.AcceptDiskVersion).not.toHaveBeenCalled()
  })

  it('Keep Mine keeps the text and accepts the version', async () => {
    const target = await openDoc(MINE)
    typeX(target)
    changed(THEIRS)
    buttonByText(openQuestions(target)[0], 'Keep Mine')!.click()
    flushSync()

    expect(openQuestions(target)).toHaveLength(0)
    expect(editorText(target)).toBe('x' + MINE)
    await vi.waitFor(() => expect(DocumentService.AcceptDiskVersion).toHaveBeenCalledWith('v2'))
    expect(target.querySelector('.status-name')!.textContent).toContain('Edited')
  })

  // Esc must not be destructive, the same rule as the recovery dialog.
  it('Esc on the question keeps mine', async () => {
    const target = await openDoc(MINE)
    typeX(target)
    changed(THEIRS)
    openQuestions(target)[0].dispatchEvent(new Event('cancel'))
    flushSync()

    expect(openQuestions(target)).toHaveLength(0)
    expect(editorText(target)).toBe('x' + MINE)
    await vi.waitFor(() => expect(DocumentService.AcceptDiskVersion).toHaveBeenCalledWith('v2'))
  })

  it('Use File applies the file and accepts it', async () => {
    const target = await openDoc(MINE)
    typeX(target)
    changed(THEIRS)
    buttonByText(openQuestions(target)[0], 'Use File')!.click()
    flushSync()

    expect(openQuestions(target)).toHaveLength(0)
    expect(editorText(target)).toBe(THEIRS)
    await vi.waitFor(() => expect(DocumentService.AcceptDiskVersion).toHaveBeenCalledWith('v2'))
    await settledClean()
  })

  it('a second change replaces the open question', async () => {
    const target = await openDoc(MINE)
    typeX(target)
    changed(THEIRS, 'v2')
    changed('# Results\n\nThird.\n', 'v3')

    expect(openQuestions(target)).toHaveLength(1)
    buttonByText(openQuestions(target)[0], 'Use File')!.click()
    flushSync()

    expect(editorText(target)).toBe('# Results\n\nThird.\n')
    await vi.waitFor(() => expect(DocumentService.AcceptDiskVersion).toHaveBeenCalledWith('v3'))
    expect(DocumentService.AcceptDiskVersion).not.toHaveBeenCalledWith('v2')
  })

  it('a stream of changes on a clean document asks nothing', async () => {
    const target = await openDoc(MINE)
    for (let i = 1; i <= 5; i++) changed(`# Results\n\nVersion ${i}.\n`, `v${i}`)

    expect(openQuestions(target)).toHaveLength(0)
    expect(editorText(target)).toBe('# Results\n\nVersion 5.\n')
    await vi.waitFor(() => expect(DocumentService.AcceptDiskVersion).toHaveBeenLastCalledWith('v5'))
    await settledClean()
  })

  it('Save asks before overwriting, and Overwrite writes', async () => {
    const target = await openDoc(MINE)
    typeX(target)
    DocumentService.Save.mockResolvedValueOnce({ conflict: true })
    listeners['menu:save']({ data: null })

    await vi.waitFor(() => expect(openQuestions(target)).toHaveLength(1))
    const dlg = openQuestions(target)[0]
    expect(dlg.getAttribute('role')).toBe('alertdialog')
    expect(dlg.textContent).toContain(
      '"paper.md" was changed by another program since it was opened. Save anyway and replace those changes?',
    )
    expect(buttonByText(dlg, 'Overwrite')!.classList).toContain('primary')
    buttonByText(dlg, 'Overwrite')!.click()

    await vi.waitFor(() => expect(DocumentService.Save).toHaveBeenLastCalledWith('/tmp/paper.md', 'x' + MINE, true))
    await settledClean()
    expect(openQuestions(target)).toHaveLength(0)
  })

  it('Save asks before overwriting, and Cancel writes nothing', async () => {
    const target = await openDoc(MINE)
    typeX(target)
    DocumentService.Save.mockResolvedValueOnce({ conflict: true })
    listeners['menu:save']({ data: null })

    await vi.waitFor(() => expect(openQuestions(target)).toHaveLength(1))
    buttonByText(openQuestions(target)[0], 'Cancel')!.click()
    flushSync()

    await vi.waitFor(() => expect(openQuestions(target)).toHaveLength(0))
    expect(DocumentService.Save).toHaveBeenCalledTimes(1)
    expect(target.querySelector('.status-name')!.textContent).toContain('Edited')
  })

  it('Esc on the overwrite question writes nothing', async () => {
    const target = await openDoc(MINE)
    typeX(target)
    DocumentService.Save.mockResolvedValueOnce({ conflict: true })
    listeners['menu:save']({ data: null })

    await vi.waitFor(() => expect(openQuestions(target)).toHaveLength(1))
    openQuestions(target)[0].dispatchEvent(new Event('cancel'))
    flushSync()

    await vi.waitFor(() => expect(openQuestions(target)).toHaveLength(0))
    expect(DocumentService.Save).toHaveBeenCalledTimes(1)
    expect(target.querySelector('.status-name')!.textContent).toContain('Edited')
  })

  // The overwrite question belongs to the document it was asked for.
  it('closing the document answers the overwrite question with no', async () => {
    const target = await openDoc(MINE)
    typeX(target)
    DocumentService.Save.mockResolvedValueOnce({ conflict: true })
    listeners['menu:save']({ data: null })
    await vi.waitFor(() => expect(openQuestions(target)).toHaveLength(1))

    listeners['document:closed']({ data: null })
    flushSync()

    await vi.waitFor(() => expect(openQuestions(target)).toHaveLength(0))
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    expect(DocumentService.Save).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), true)
    await settledClean()
  })

  // The quit's Save asks first; a ⌘S while that is up asks again. The quit's
  // save() must get its answer (no), or the unsaved-changes dialog would wait
  // on a promise nothing will ever resolve.
  it('a second overwrite question answers the first with no', async () => {
    const target = await openDoc(MINE)
    typeX(target)
    const unsaved = target.querySelector<HTMLDialogElement>('dialog[aria-label="Unsaved changes"]')!
    DocumentService.Save.mockResolvedValueOnce({ conflict: true }).mockResolvedValueOnce({ conflict: true })
    listeners['close:confirm']({ data: 'quit' })
    flushSync()
    buttonByText(unsaved, 'Save')!.click()
    await vi.waitFor(() => expect(openQuestions(target)).toHaveLength(1))

    listeners['menu:save']({ data: null })
    await vi.waitFor(() => expect(DocumentService.Save).toHaveBeenCalledTimes(2))
    // The first ask was answered no: the quit is abandoned.
    await vi.waitFor(() => expect(unsaved.open).toBe(false))
    expect(openQuestions(target)).toHaveLength(1)

    buttonByText(openQuestions(target)[0], 'Overwrite')!.click()
    await vi.waitFor(() => expect(DocumentService.Save).toHaveBeenCalledTimes(3))
    expect(DocumentService.Save).toHaveBeenLastCalledWith('/tmp/paper.md', 'x' + MINE, true)
    await settledClean()
    expect(DocumentService.Quit).not.toHaveBeenCalled()
  })

  // Saving the editor's text is keeping mine: the disk question goes away.
  it('a save made while the disk question is up clears it', async () => {
    const target = await openDoc(MINE)
    typeX(target)
    changed(THEIRS)
    expect(openQuestions(target)).toHaveLength(1)

    DocumentService.Save.mockResolvedValueOnce({ conflict: true })
    listeners['menu:save']({ data: null })
    await vi.waitFor(() => expect(openQuestions(target)).toHaveLength(2))
    const overwrite = openQuestions(target).find((d) => buttonByText(d, 'Overwrite'))!
    buttonByText(overwrite, 'Overwrite')!.click()

    await vi.waitFor(() => expect(openQuestions(target)).toHaveLength(0))
    await settledClean()
    expect(editorText(target)).toBe('x' + MINE)
  })

  it('quit with Save meets a conflict: Cancel stays, Overwrite quits', async () => {
    const target = await openDoc(MINE)
    typeX(target)
    const unsaved = target.querySelector<HTMLDialogElement>('dialog[aria-label="Unsaved changes"]')!

    DocumentService.Save.mockResolvedValueOnce({ conflict: true })
    listeners['close:confirm']({ data: 'quit' })
    flushSync()
    buttonByText(unsaved, 'Save')!.click()
    await vi.waitFor(() => expect(openQuestions(target)).toHaveLength(1))
    buttonByText(openQuestions(target)[0], 'Cancel')!.click()
    flushSync()
    await vi.waitFor(() => expect(unsaved.open).toBe(false))
    expect(DocumentService.Quit).not.toHaveBeenCalled()
    expect(DocumentService.Save).toHaveBeenCalledTimes(1)
    expect(target.querySelector('.status-name')!.textContent).toContain('Edited')

    DocumentService.Save.mockResolvedValueOnce({ conflict: true })
    listeners['close:confirm']({ data: 'quit' })
    flushSync()
    buttonByText(unsaved, 'Save')!.click()
    await vi.waitFor(() => expect(openQuestions(target)).toHaveLength(1))
    buttonByText(openQuestions(target)[0], 'Overwrite')!.click()

    await vi.waitFor(() => expect(DocumentService.Quit).toHaveBeenCalled())
    expect(DocumentService.Save).toHaveBeenLastCalledWith('/tmp/paper.md', 'x' + MINE, true)
  })

  // menu:new only opens the New… dialog, which can be cancelled with this
  // document still open, so the untitled template (doNew) is what forgets.
  // It is reached from a close with no recents, and from the welcome pane.
  it('new and close forget the document', async () => {
    const target = await openDoc(MINE)
    DocumentService.ForgetDocument.mockClear()
    listeners['document:closed']({ data: null })
    flushSync()
    expect(DocumentService.ForgetDocument).toHaveBeenCalledTimes(1)

    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    DocumentService.ForgetDocument.mockClear()
    buttonByText(target, 'Clear')!.click()
    await vi.waitFor(() => expect(editorText(target)).toContain('bibliography: references.bib'))
    expect(DocumentService.ForgetDocument).toHaveBeenCalledTimes(1)
  })

  function moved(from: string, to: string) {
    listeners['document:moved']({ data: { from, to } })
    flushSync()
  }

  function deleted(path = '/tmp/paper.md') {
    listeners['document:deleted']({ data: { path } })
    flushSync()
  }

  it('follows a moved file', async () => {
    const target = await openDoc(MINE)
    DocumentService.RecentFiles.mockClear()
    moved('/tmp/paper.md', '/tmp/Papers/qec.md')

    expect(target.querySelector('.toast')?.textContent).toBe('Moved to Papers/qec.md')
    expect(target.querySelector('.status-name')!.textContent).toContain('qec.md')
    // Go has already added the new path to recents; only the list is re-read.
    await vi.waitFor(() => expect(DocumentService.RecentFiles).toHaveBeenCalled())

    typeX(target)
    listeners['menu:save']({ data: null })
    await vi.waitFor(() => expect(DocumentService.Save).toHaveBeenCalledWith('/tmp/Papers/qec.md', 'x' + MINE, false))
    await settledClean()
  })

  // Go has already moved the draft; the keeper carries on under the new
  // path and discards nothing.
  it('a move with unsaved edits keeps drafting under the new path', async () => {
    const target = await openDoc(MINE)
    typeX(target)
    moved('/tmp/paper.md', '/tmp/Papers/qec.md')
    typeX(target)

    await vi.waitFor(() => expect(DocumentService.WriteDraft).toHaveBeenLastCalledWith('/tmp/Papers/qec.md', 'xx' + MINE))
    expect(DocumentService.DiscardDraft).not.toHaveBeenCalled()
    expect(target.querySelector('.status-name')!.textContent).toContain('Edited')
  })

  it('ignores a move of another file', async () => {
    const target = await openDoc(MINE)
    moved('/tmp/other.md', '/tmp/Papers/other.md')

    expect(target.querySelector('.toast')).toBeNull()
    expect(target.querySelector('.status-name')!.textContent).toContain('paper.md')
    listeners['menu:save']({ data: null })
    await vi.waitFor(() => expect(DocumentService.Save).toHaveBeenCalledWith('/tmp/paper.md', MINE, false))
  })

  it('a deleted file stays open and unsaved', async () => {
    const target = await openDoc(MINE)
    await settledClean()
    deleted()

    expect(target.querySelector('.toast')?.textContent).toBe('"paper.md" was deleted. Save will recreate it.')
    expect(editorText(target)).toBe(MINE)
    await vi.waitFor(() => expect(DocumentService.SetDirty).toHaveBeenLastCalledWith(true))
    expect(target.querySelector('.status-name')!.textContent).toContain('Edited')

    listeners['menu:save']({ data: null })
    await vi.waitFor(() => expect(DocumentService.Save).toHaveBeenCalledWith('/tmp/paper.md', MINE, false))
    await settledClean()
    expect(target.querySelector('.status-name')!.textContent).not.toContain('Edited')
  })

  // Don't Save accepts the text as it is, so the document goes clean and
  // the draft written for it is discarded rather than left behind.
  it("Don't Save on a deleted file discards its draft", async () => {
    const target = await openDoc(MINE)
    deleted()
    await vi.waitFor(() => expect(DocumentService.SetDirty).toHaveBeenLastCalledWith(true))
    listeners['close:confirm']({ data: 'quit' })
    flushSync()
    const unsaved = target.querySelector<HTMLDialogElement>('dialog[aria-label="Unsaved changes"]')!
    buttonByText(unsaved, "Don't Save")!.click()

    await vi.waitFor(() => expect(DocumentService.Quit).toHaveBeenCalled())
    expect(DocumentService.DiscardDraft).toHaveBeenCalledWith('/tmp/paper.md')
  })

  it('Save As on a deleted file makes it clean', async () => {
    const target = await openDoc(MINE)
    deleted()
    await vi.waitFor(() => expect(DocumentService.SetDirty).toHaveBeenLastCalledWith(true))
    DocumentService.SaveAs.mockResolvedValueOnce('/tmp/again.md')
    listeners['menu:save-as']({ data: null })

    await settledClean()
    expect(target.querySelector('.status-name')!.textContent).toBe('again.md')
  })

  it('ignores a delete of another file', async () => {
    const target = await openDoc(MINE)
    await settledClean()
    deleted('/tmp/other.md')

    expect(target.querySelector('.toast')).toBeNull()
    expect(target.querySelector('.status-name')!.textContent).not.toContain('Edited')
  })

  // Go reports a file that comes back as a change, even with the same bytes.
  // With no edits of its own the document takes it back silently.
  it('a deleted file that comes back is clean again', async () => {
    const target = await openDoc(MINE)
    deleted()
    await vi.waitFor(() => expect(DocumentService.SetDirty).toHaveBeenLastCalledWith(true))
    changed(MINE)

    expect(openQuestions(target)).toHaveLength(0)
    await vi.waitFor(() => expect(DocumentService.AcceptDiskVersion).toHaveBeenCalledWith('v2'))
    await settledClean()
  })

  it('a recovery offer says when the file changed', async () => {
    DocumentService.RecoverDraft.mockImplementation(async (docPath: string) =>
      docPath === '/tmp/paper.md' ? { found: true, content: 'x', changed: true } : { found: false, content: '', changed: false },
    )
    const target = await openDoc(MINE)
    const dlg = target.querySelector<HTMLDialogElement>('dialog[aria-label="Recover draft"]')!
    await vi.waitFor(() => expect(dlg.open).toBe(true))
    expect(dlg.textContent).toContain(
      'A draft of "paper.md" was found, and the file has since been changed by another program. Restore the draft?',
    )
  })
})

// #18: Edit → Find.
describe('menu:find', () => {
  it('opens the search panel with a document loaded', async () => {
    const target = await openDoc('# Results\n')

    listeners['menu:find']({ data: 'open' })
    flushSync()

    expect(target.querySelector('.cm-search')).not.toBeNull()
  })

  it('is ignored on the welcome screen', async () => {
    recents.current = ['/tmp/paper.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())

    listeners['menu:find']({ data: 'open' })
    flushSync()

    expect(target.querySelector('.cm-search')).toBeNull()
  })
})

// #19: a .md handed over by Finder — at launch (buffered in Go, collected
// with TakeLaunchFile) or while running (file:open).
describe('opening a file from Finder', () => {
  it('opens a launch file instead of the welcome pane', async () => {
    recents.current = ['/tmp/paper.md']
    DocumentService.TakeLaunchFile.mockResolvedValueOnce('/tmp/x.md')
    DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/x.md', content: '# Launched\n' })
    const { target } = mountApp()

    await vi.waitFor(() => expect(target.textContent).toContain('Launched'))
    expect(DocumentService.OpenPath).toHaveBeenCalledWith('/tmp/x.md')
    expect(target.querySelector('.welcome')).toBeNull()
  })

  it('opens a launch file instead of the first-launch template', async () => {
    DocumentService.TakeLaunchFile.mockResolvedValueOnce('/tmp/x.md')
    DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/x.md', content: '# Launched\n' })
    const { target } = mountApp()

    await vi.waitFor(() => expect(target.textContent).toContain('Launched'))
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    expect(view.state.doc.toString()).toBe('# Launched\n')
  })

  // The untitled draft stays on disk and is offered at the next launch; the
  // file the user just asked for is the one they want to see.
  it('opens a launch file over a pending untitled draft offer', async () => {
    DocumentService.RecoverDraft.mockImplementationOnce(async (docPath: string) =>
      docPath === '' ? { found: true, content: 'never saved' } : { found: false, content: '' },
    )
    DocumentService.TakeLaunchFile.mockResolvedValueOnce('/tmp/x.md')
    DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/x.md', content: '# Launched\n' })
    const { target } = mountApp()

    await vi.waitFor(() => expect(target.textContent).toContain('Launched'))
    expect(
      target.querySelector<HTMLDialogElement>('dialog[aria-label="Recover draft"]')!.open,
    ).toBe(false)
  })

  it('asks about unsaved changes before opening over them', async () => {
    const target = await openDoc('# Results\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } })
    flushSync()
    DocumentService.OpenPath.mockClear()

    listeners['file:open']({ data: '/tmp/y.md' })
    flushSync()

    const confirm = target.querySelector<HTMLDialogElement>('dialog[aria-label="Unsaved changes"]')!
    expect(confirm.open).toBe(true)
    expect(DocumentService.OpenPath).not.toHaveBeenCalled()

    DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/y.md', content: '# Other\n' })
    buttonByText(confirm, "Don't Save")!.click()
    await vi.waitFor(() => expect(DocumentService.OpenPath).toHaveBeenCalledWith('/tmp/y.md'))
  })
})

// Don't Save on New or Open gives the changes up only once another document
// has taken their place: the next step can still be cancelled, or fail.
describe("Don't Save, then New or Open", () => {
  const OLD = '/tmp/paper.md'
  const settled = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    flushSync()
  }
  const send = async (name: string, data: unknown = null) => {
    listeners[name]({ data })
    flushSync()
    await settled()
  }
  const view = (target: HTMLElement) => EditorView.findFromDOM(target.querySelector('.editor-pane .cm-editor')!)!
  const type = (target: HTMLElement, insert: string) => {
    view(target).dispatch({ changes: { from: 0, insert } })
    flushSync()
  }
  const dialog = (target: HTMLElement, label: string) =>
    target.querySelector<HTMLDialogElement>(`dialog[aria-label="${label}"]`)!
  const press = async (root: HTMLElement, label: string) => {
    buttonByText(root, label)!.click()
    await settled()
  }
  /** Edits the open document, asks for `event` and presses Don't Save. */
  async function dontSave(event: string, data: unknown = null) {
    const target = await openDoc('# Results\n')
    type(target, 'x')
    // The recovery draft of the edits is on disk.
    await vi.waitFor(() => expect(DocumentService.WriteDraft).toHaveBeenCalledWith(OLD, 'x# Results\n'))
    DocumentService.SetDirty.mockClear()
    DocumentService.DiscardDraft.mockClear()
    DocumentService.RecoverDraft.mockClear()
    await send(event, data)
    await press(dialog(target, 'Unsaved changes'), "Don't Save")
    return target
  }
  async function expectStillUnsaved(target: HTMLElement) {
    await settled()
    expect(view(target).state.doc.toString()).toBe('x# Results\n')
    expect(DocumentService.SetDirty).not.toHaveBeenCalledWith(false)
    expect(DocumentService.DiscardDraft).not.toHaveBeenCalled()
    // Asked about again, not taken as saved.
    await send('menu:open')
    expect(dialog(target, 'Unsaved changes').open).toBe(true)
  }

  it('keeps the changes unsaved when the New dialog is cancelled', async () => {
    const target = await dontSave('menu:new')
    expect(dialog(target, 'New document').open).toBe(true)
    await press(dialog(target, 'New document'), 'Cancel')
    await expectStillUnsaved(target)
  })

  it("keeps the changes unsaved when New's save panel is cancelled", async () => {
    const target = await dontSave('menu:new')
    await press(dialog(target, 'New document'), 'Create…')
    await press(dialog(target, 'New document'), 'Continue…')
    expect(DocumentService.ChooseNewDocumentPath).toHaveBeenCalled()
    await expectStillUnsaved(target)
  })

  it('keeps the changes unsaved when the new document cannot be made', async () => {
    const target = await dontSave('menu:new')
    DocumentService.ChooseNewDocumentPath.mockResolvedValueOnce('/tmp/new.md')
    DocumentService.CreateDocument.mockRejectedValueOnce(new Error('disk full'))
    await press(dialog(target, 'New document'), 'Create…')
    await press(dialog(target, 'New document'), 'Continue…')
    await expectStillUnsaved(target)
  })

  it('keeps the changes unsaved when the Open panel is cancelled', async () => {
    const target = await dontSave('menu:open')
    expect(DocumentService.Open).toHaveBeenCalled()
    await expectStillUnsaved(target)
  })

  it('keeps the changes unsaved when a recent file cannot be opened', async () => {
    const target = await openDoc('# Results\n')
    type(target, 'x')
    DocumentService.SetDirty.mockClear()
    DocumentService.DiscardDraft.mockClear()
    await send('menu:open-recent', '/tmp/gone.md')
    DocumentService.OpenPath.mockRejectedValueOnce(new Error('not found'))
    await press(dialog(target, 'Unsaved changes'), "Don't Save")
    await expectStillUnsaved(target)
  })

  // The recent file asked for before must not stand in for the Open panel.
  it.each([
    ['fails', () => DocumentService.Save.mockRejectedValueOnce(new Error('disk full'))],
    ['meets a change on disk', () => DocumentService.Save.mockResolvedValueOnce({ conflict: true })],
  ])('Open shows its panel after a save for a recent file %s', async (how, arrange) => {
    const target = await openDoc('# Results\n')
    type(target, 'x')
    await send('menu:open-recent', '/tmp/other.md')
    DocumentService.OpenPath.mockClear()
    DocumentService.Open.mockClear()
    arrange()
    await press(dialog(target, 'Unsaved changes'), 'Save')
    // A conflict has a question of its own, on top.
    const conflict = target.querySelector<HTMLElement>('dialog[aria-label="Changed on disk"][open]')
    expect(conflict !== null).toBe(how !== 'fails')
    if (conflict) await press(conflict, 'Cancel')
    expect(dialog(target, 'Unsaved changes').open).toBe(false)
    await send('menu:open')
    await press(dialog(target, 'Unsaved changes'), "Don't Save")
    expect(DocumentService.OpenPath).not.toHaveBeenCalled()
    expect(DocumentService.Open).toHaveBeenCalledOnce()
  })

  it('a deleted file still counts as unsaved when the Open panel is cancelled', async () => {
    const target = await openDoc('# Results\n')
    await send('document:deleted', { path: OLD })
    DocumentService.SetDirty.mockClear()
    await send('menu:open')
    await press(dialog(target, 'Unsaved changes'), "Don't Save")
    await send('menu:open')
    expect(DocumentService.SetDirty).not.toHaveBeenCalledWith(false)
    expect(dialog(target, 'Unsaved changes').open).toBe(true)
  })

  it('gives the changes and their draft up once another file has opened', async () => {
    DocumentService.Open.mockResolvedValueOnce({ path: '/tmp/other.md', content: '# Other\n' })
    const target = await dontSave('menu:open')
    await vi.waitFor(() => expect(view(target).state.doc.toString()).toBe('# Other\n'))
    await vi.waitFor(() => expect(DocumentService.DiscardDraft).toHaveBeenCalledExactlyOnceWith(OLD))
    expect(DocumentService.SetDirty.mock.calls.at(-1)).toEqual([false])
  })

  it('gives the changes and their draft up once a new document is made', async () => {
    const target = await dontSave('menu:new')
    DocumentService.ChooseNewDocumentPath.mockResolvedValueOnce('/tmp/new.md')
    await press(dialog(target, 'New document'), 'Create…')
    await press(dialog(target, 'New document'), 'Continue…')
    await vi.waitFor(() => expect(DocumentService.DiscardDraft).toHaveBeenCalledExactlyOnceWith(OLD))
    expect(DocumentService.SetDirty.mock.calls.at(-1)).toEqual([false])
  })

  // Opening the same file again is how an author goes back to what is on disk.
  it('does not offer the draft just given up when the same file is opened again', async () => {
    let discarded = () => {}
    DocumentService.DiscardDraft.mockImplementationOnce(
      () => new Promise<void>((resolve) => (discarded = resolve)),
    )
    DocumentService.Open.mockResolvedValueOnce({ path: OLD, content: '# Results\n' })
    const target = await dontSave('menu:open')
    await vi.waitFor(() => expect(DocumentService.DiscardDraft).toHaveBeenCalledWith(OLD))
    await settled()
    expect(DocumentService.RecoverDraft).not.toHaveBeenCalled()
    discarded()
    await vi.waitFor(() => expect(DocumentService.RecoverDraft).toHaveBeenCalledWith(OLD))
    expect(view(target).state.doc.toString()).toBe('# Results\n')
  })

  // The Open panel does not block the window, so typing can go on behind it.
  it('keeps the draft of text typed after Don\'t Save', async () => {
    let choose = (_doc: { path: string; content: string }) => {}
    DocumentService.Open.mockImplementationOnce(() => new Promise((resolve) => (choose = resolve)))
    const target = await dontSave('menu:open')
    type(target, 'y')
    await vi.waitFor(() => expect(DocumentService.WriteDraft).toHaveBeenCalledWith(OLD, 'yx# Results\n'))
    choose({ path: '/tmp/other.md', content: '# Other\n' })
    await vi.waitFor(() => expect(view(target).state.doc.toString()).toBe('# Other\n'))
    await settled()
    expect(DocumentService.DiscardDraft).not.toHaveBeenCalled()
  })
})

describe('dialog titles and button order', () => {
  // Every dialog is mounted while closed (Dialog owns visibility), so its
  // title and footer are in the DOM from the start.
  it('titles each app dialog with its accessible name', async () => {
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('dialog[aria-label="Unsaved changes"]')).not.toBeNull())
    for (const label of ['Unsaved changes', 'Recover draft', 'Zotero', 'Check for updates', 'Update available', 'Unknown citations']) {
      const dlg = target.querySelector(`dialog[aria-label="${label}"]`)!
      expect(dlg.querySelector('h2.dialog-title')?.textContent, label).toBe(label)
    }
  })

  // The alternative action stands apart on the left, as in other Mac apps.
  it("puts Don't Save, Discard Draft and Don't Check on the left", async () => {
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('dialog[aria-label="Unsaved changes"]')).not.toBeNull())
    const alt = (label: string, text: string) =>
      buttonByText(target.querySelector<HTMLElement>(`dialog[aria-label="${label}"]`)!, text)!
    expect(alt('Unsaved changes', "Don't Save").classList).toContain('dialog-alt')
    expect(alt('Recover draft', 'Discard Draft').classList).toContain('dialog-alt')
    expect(alt('Check for updates', "Don't Check").classList).toContain('dialog-alt')
  })

  it('splits the update question into its text and a hint', async () => {
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('dialog[aria-label="Check for updates"]')).not.toBeNull())
    const dlg = target.querySelector('dialog[aria-label="Check for updates"]')!
    expect(dlg.querySelector('.dialog-hint')?.textContent?.trim()).toBe('You can change this later in the Help menu.')
  })
})

describe('unknown citations in the status bar', () => {
  const bib = '@article{a, title={A}, author={Doe, Jane}, year={2020}}'
  const fm = '---\nbibliography: refs.bib\n---\n'

  async function openWithBib(body: string) {
    DocumentService.ReadBibliography.mockResolvedValue(bib)
    return openDoc(`${fm}# Results\n\n${body}\n`)
  }

  afterEach(() => DocumentService.ReadBibliography.mockResolvedValue(''))

  it('shows the unknown citation count in the status bar', async () => {
    const target = await openWithBib('[@a; @b]')
    await vi.waitFor(() =>
      expect(target.querySelector('.status-bar')?.textContent).toContain('1 unknown citation'),
    )
    expect(target.querySelector('.status-bar')?.textContent).not.toContain('citations')
  })

  it('puts the unknown-citations link last in the bar', async () => {
    const target = await openWithBib('[@b]')
    await vi.waitFor(() => expect(target.querySelector('.unknown-count')).not.toBeNull())
    expect(target.querySelector('.status-bar')!.lastElementChild).toBe(target.querySelector('.unknown-count'))
  })

  it('says Edited for unsaved changes', async () => {
    const target = await openWithBib('Prose.')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } })
    flushSync()
    expect(target.querySelector('.status-bar')!.textContent).toContain('paper.md — Edited')
    expect(target.querySelector('.status-bar')!.textContent).not.toContain('•')
  })

  it('pluralises the count', async () => {
    const target = await openWithBib('[@b; @c]')
    await vi.waitFor(() =>
      expect(target.querySelector('.status-bar')?.textContent).toContain('2 unknown citations'),
    )
  })

  it('hides the count without a bibliography', async () => {
    DocumentService.ReadBibliography.mockResolvedValue(bib)
    const target = await openDoc('# Results\n\n[@b]\n')
    await new Promise((r) => setTimeout(r, 400))
    expect(target.querySelector('.status-bar')?.textContent).not.toContain('unknown')
  })

  it('jumps to the line from the list', async () => {
    const target = await openWithBib('[@a]\n\n[@b]')
    const btn = await vi.waitFor(() => {
      const b = target.querySelector<HTMLButtonElement>('.unknown-count')
      expect(b).not.toBeNull()
      return b!
    })
    btn.click()
    flushSync()
    const dlg = target.querySelector<HTMLDialogElement>('dialog[aria-label="Unknown citations"]')!
    expect(dlg.open).toBe(true)
    expect(dlg.textContent).toContain('[@b]')
    expect(dlg.textContent).toContain('Line 8')
    expect(dlg.textContent).toContain('Not found in the bibliography. Click one to go to it.')
    // Return closes it: Close is the dialog's primary.
    expect(buttonByText(dlg, 'Close')!.classList).toContain('primary')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const entry = dlg.querySelector<HTMLButtonElement>('.unknown-list button')!
    entry.click()
    flushSync()
    expect(dlg.open).toBe(false)
    const line = view.state.doc.lineAt(view.state.selection.main.head).number
    expect(line).toBe(8)
  })
})

describe('missing cross-references in the status bar', () => {
  const statusText = (t: HTMLElement) => t.querySelector('.status-bar')?.textContent ?? ''

  it('counts references with no label, singular and plural, without a bibliography', async () => {
    const target = await openDoc('# Results\n\nSee @fig:nope.\n')
    await vi.waitFor(() => expect(statusText(target)).toContain('1 missing cross-reference'))
    expect(statusText(target)).not.toContain('cross-references')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: view.state.doc.length, insert: '\nAnd @tbl:gone.\n' } })
    await vi.waitFor(() => expect(statusText(target)).toContain('2 missing cross-references'))
  })

  it('lists them in the dialog and jumps to the line', async () => {
    const target = await openDoc('# Results\n\nOne.\n\nSee @fig:nope.\n')
    const btn = await vi.waitFor(() => {
      const b = [...target.querySelectorAll<HTMLButtonElement>('.status-bar button')].find((x) =>
        x.textContent?.includes('missing cross-reference'),
      )
      expect(b).toBeTruthy()
      return b!
    })
    btn.click()
    flushSync()
    const dlg = target.querySelector<HTMLDialogElement>('dialog[aria-label="Missing cross-references"]')!
    expect(dlg.open).toBe(true)
    expect(dlg.textContent).toContain(
      'No figure, table or equation has this label, or two share it. Click one to go to it.',
    )
    expect(dlg.textContent).toContain('@fig:nope')
    expect(dlg.textContent).toContain('Line 5')
    dlg.querySelector<HTMLButtonElement>('.unknown-list button')!.click()
    flushSync()
    expect(dlg.open).toBe(false)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(5)
  })

  it('counts and lists a label used twice with the missing ones', async () => {
    const target = await openDoc('# Results\n\nSee @fig:nope.\n\n![A](a.png){#fig:d}\n\n![B](b.png){#fig:d}\n')
    const btn = await vi.waitFor(() => {
      const b = [...target.querySelectorAll<HTMLButtonElement>('.status-bar button')].find((x) =>
        x.textContent?.includes('2 cross-reference problems'),
      )
      expect(b).toBeTruthy()
      return b!
    })
    btn.click()
    flushSync()
    const dlg = target.querySelector<HTMLDialogElement>('dialog[aria-label="Cross-reference problems"]')!
    expect(dlg.open).toBe(true)
    const entries = [...dlg.querySelectorAll('.unknown-entry')].map((e) => e.textContent?.replace(/\s+/g, ' ').trim())
    expect(entries).toEqual(['@fig:nope Line 3', '{#fig:d} used twice Line 7'])
  })
})

describe('bibliography keys that look like cross-references', () => {
  const entry = (id: string) => `@article{${id}, title={T}, author={Doe, Jane}, year={2020}}\n`
  const fm = '---\nbibliography: refs.bib\n---\n# Results\n\nText.\n'
  const toastText = (t: HTMLElement) => t.querySelector('.toast')?.textContent ?? ''
  const WARNING = "These references can't be cited because their keys look like cross-references"
  afterEach(() => DocumentService.ReadBibliography.mockResolvedValue(''))

  async function dismiss(target: HTMLElement) {
    // Toasts clear themselves; wait for the current one to go.
    await vi.waitFor(() => expect(target.querySelector('.toast')).toBeNull(), { timeout: 8000 })
  }

  it('warns once per set of keys, and again when the set changes', async () => {
    DocumentService.ReadBibliography.mockResolvedValue(entry('a') + entry('fig:old'))
    const target = await openDoc(fm)
    await vi.waitFor(() =>
      expect(toastText(target)).toBe(
        `${WARNING} (fig:, tbl:, eq:, sec:): fig:old. Rename them in your reference manager.`,
      ),
    )
    await dismiss(target)
    listeners['bib:changed']({ data: null })
    await new Promise((r) => setTimeout(r, 100))
    expect(toastText(target)).toBe('')

    DocumentService.ReadBibliography.mockResolvedValue(entry('a') + entry('fig:old') + entry('tbl:t'))
    listeners['bib:changed']({ data: null })
    await vi.waitFor(() => expect(toastText(target)).toContain('fig:old, tbl:t.'))
  })

  it('names at most five keys, then how many more', async () => {
    DocumentService.ReadBibliography.mockResolvedValue(
      ['fig:1', 'fig:2', 'fig:3', 'fig:4', 'fig:5', 'fig:6', 'fig:7'].map(entry).join(''),
    )
    const target = await openDoc(fm)
    await vi.waitFor(() =>
      expect(toastText(target)).toContain('fig:1, fig:2, fig:3, fig:4, fig:5 and 2 more. Rename them'),
    )
  })

  it('stays quiet when no key looks like a reference', async () => {
    DocumentService.ReadBibliography.mockResolvedValue(entry('a'))
    const target = await openDoc(fm)
    await new Promise((r) => setTimeout(r, 200))
    expect(toastText(target)).not.toContain(WARNING)
  })
})

describe('reloading the bibliography', () => {
  const bib = '@article{a, title={A}, author={Doe, Jane}, year={2020}}'
  const fm = '---\nbibliography: refs.bib\n---\n'
  afterEach(() => DocumentService.ReadBibliography.mockResolvedValue(''))

  // Building a formatter costs its first formatting pass, so a reload that
  // reads the same text with the same style keeps the formatter it has.
  it('keeps the formatter when the text and style are unchanged', async () => {
    DocumentService.ReadBibliography.mockResolvedValue(bib)
    const target = await openDoc(`${fm}# Results\n\n[@a; @b]\n`)
    await vi.waitFor(() => expect(target.querySelector('.status-bar')?.textContent).toContain('1 unknown citation'))
    const built = citationsSpy.created
    const reads = DocumentService.ReadBibliography.mock.calls.length
    const watches = DocumentService.WatchBibliography.mock.calls.length

    listeners['bib:changed']({ data: null })
    await vi.waitFor(() => expect(DocumentService.WatchBibliography.mock.calls.length).toBe(watches + 1))
    expect(DocumentService.ReadBibliography.mock.calls.length).toBe(reads + 1)
    expect(citationsSpy.created).toBe(built)

    DocumentService.ReadBibliography.mockResolvedValue(`${bib}\n@article{b, title={B}, author={Roe, Max}, year={2021}}`)
    listeners['bib:changed']({ data: null })
    await vi.waitFor(() => expect(target.querySelector('.status-bar')?.textContent).not.toContain('unknown citation'))
    expect(citationsSpy.created).toBe(built + 1)
  })

  it('builds a new formatter when only the style changes', async () => {
    DocumentService.ReadBibliography.mockResolvedValue(bib)
    const target = await openDoc('---\nbibliography: refs.bib\ncsl: apa\n---\n# Results\n\n[@a; @b]\n')
    await vi.waitFor(() => expect(target.querySelector('.status-bar')?.textContent).toContain('1 unknown citation'))
    const built = citationsSpy.created
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const at = view.state.doc.toString().indexOf('apa')
    view.dispatch({ changes: { from: at, to: at + 3, insert: 'ieee' } })
    await vi.waitFor(() => expect(citationsSpy.created).toBe(built + 1))
  })
})

describe('repository styles', () => {
  const bib = '@article{a, title={A}, author={Doe, Jane}, year={2020}}'
  const toastText = (t: HTMLElement) => t.querySelector('.toast')?.textContent ?? ''
  const previewText = (t: HTMLElement) => t.querySelector('.preview-pane')?.textContent ?? ''

  beforeEach(() => DocumentService.ReadBibliography.mockResolvedValue(bib))
  afterEach(() => {
    DocumentService.ReadBibliography.mockResolvedValue('')
    StyleService.ResolveStyle.mockReset()
    StyleService.ResolveStyle.mockResolvedValue({ xml: '', title: '', installed: false, error: 'not_found' })
  })

  async function ieee() {
    return (await loadStyleXml('ieee'))!
  }

  it('formats with the style Go resolves for an id', async () => {
    StyleService.ResolveStyle.mockResolvedValue({ xml: await ieee(), title: 'Nature Communications', installed: false, error: '' })
    const target = await openDoc('---\nbibliography: refs.bib\ncsl: nature-communications\n---\n# Results\n\nSee [@a].\n')
    await vi.waitFor(() => expect(previewText(target)).toContain('See [1]'))
    expect(StyleService.ResolveStyle).toHaveBeenCalledWith('nature-communications', '/tmp/paper.md', false)
    expect(toastText(target)).toBe('')
  })

  it('says when opening the document installed the style', async () => {
    StyleService.ResolveStyle.mockResolvedValue({ xml: await ieee(), title: 'Nature Communications', installed: true, error: '' })
    const target = await openDoc('---\nbibliography: refs.bib\ncsl: nature-communications\n---\n# Results\n\nSee [@a].\n')
    await vi.waitFor(() => expect(toastText(target)).toBe('Installed citation style Nature Communications'))
  })

  it('falls back to APA when the style list cannot be reached', async () => {
    StyleService.ResolveStyle.mockResolvedValue({ xml: '', title: '', installed: false, error: 'offline' })
    const target = await openDoc('---\nbibliography: refs.bib\ncsl: nature-communications\n---\n# Results\n\nSee [@a].\n')
    await vi.waitFor(() =>
      expect(toastText(target)).toBe(
        `Citation style "nature-communications" isn't installed and Halmos can't reach the style list — using APA`,
      ),
    )
    await vi.waitFor(() => expect(previewText(target)).toContain('(Doe, 2020)'))
  })

  it('names a dependent file whose parent is missing', async () => {
    StyleService.ResolveStyle.mockResolvedValue({ xml: '', title: 'X', installed: false, error: 'parent_missing' })
    const target = await openDoc('---\nbibliography: refs.bib\ncsl: styles/x.csl\n---\n# Results\n\nSee [@a].\n')
    await vi.waitFor(() =>
      expect(toastText(target)).toBe(`Citation style styles/x.csl depends on a style Halmos can't find — using APA`),
    )
    expect(StyleService.ResolveStyle).toHaveBeenCalledWith('styles/x.csl', '/tmp/paper.md', false)
  })

  it('keeps the unknown-style message for an id nobody has', async () => {
    const target = await openDoc('---\nbibliography: refs.bib\ncsl: no-such-style\n---\n# Results\n\nSee [@a].\n')
    await vi.waitFor(() => expect(toastText(target)).toBe('Unknown citation style "no-such-style" — using APA'))
  })

  it('fetches a style only once the csl: value has settled', async () => {
    const xml = await ieee()
    StyleService.ResolveStyle.mockImplementation(async (csl: string, _doc: string, fetch: boolean) =>
      fetch ? { xml, title: csl, installed: true, error: '' } : { xml: '', title: '', installed: false, error: 'not_installed' },
    )
    const target = await openDoc('---\nbibliography: refs.bib\ncsl: nat\n---\n# Results\n\nSee [@a].\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    for (const part of ['u', 'r', 'e']) {
      const at = view.state.doc.toString().indexOf('\n---\n# Results')
      view.dispatch({ changes: { from: at, insert: part } })
      flushSync()
      await new Promise((r) => setTimeout(r, 50))
    }
    await vi.waitFor(() => expect(previewText(target)).toContain('See [1]'), { timeout: 4000 })
    const fetched = StyleService.ResolveStyle.mock.calls.filter((c) => c[2]).map((c) => c[0])
    expect(fetched).toEqual(['nature'])
    expect(toastText(target)).toBe('Installed citation style nature')
  })

  it('never asks Go about a bundled style', async () => {
    const target = await openDoc('---\nbibliography: refs.bib\ncsl: ieee\n---\n# Results\n\nSee [@a].\n')
    await vi.waitFor(() => expect(previewText(target)).toContain('See [1]'))
    expect(StyleService.ResolveStyle).not.toHaveBeenCalled()
  })
})

describe('reference formatting options', () => {
  const two = '@article{a, title={A}, author={Doe, Jane and Roe, Kim}, year={2020}}'
  const three = '@article{a, title={A}, author={Doe, Jane and Roe, Kim and Poe, Lee}, journal={J}, year={2020}}'
  const toastText = (t: HTMLElement) => t.querySelector('.toast')?.textContent ?? ''
  const previewText = (t: HTMLElement) => t.querySelector('.preview-pane')?.textContent ?? ''

  afterEach(() => {
    DocumentService.ReadBibliography.mockResolvedValue('')
    StyleService.ResolveStyle.mockReset()
    StyleService.ResolveStyle.mockResolvedValue({ xml: '', title: '', installed: false, error: 'not_found' })
  })

  it('the preview follows citation-et-al-min', async () => {
    DocumentService.ReadBibliography.mockResolvedValue(two)
    const target = await openDoc('---\nbibliography: refs.bib\ncitation-et-al-min: 2\n---\n# Results\n\nSee [@a].\n')
    await vi.waitFor(() => expect(previewText(target)).toContain('(Doe et al., 2020)'))
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const line = 'citation-et-al-min: 2\n'
    const at = view.state.doc.toString().indexOf(line)
    view.dispatch({ changes: { from: at, to: at + line.length, insert: '' } })
    flushSync()
    await vi.waitFor(() => expect(previewText(target)).toContain('(Doe & Roe, 2020)'))
  })

  it('applies to a resolved style', async () => {
    DocumentService.ReadBibliography.mockResolvedValue(three)
    StyleService.ResolveStyle.mockResolvedValue({ xml: (await loadStyleXml('ieee'))!, title: 'X', installed: false, error: '' })
    const target = await openDoc(
      '---\nbibliography: refs.bib\ncsl: x\nbibliography-et-al-min: 2\nbibliography-et-al-use-first: 1\n---\n# Results\n\nSee [@a].\n',
    )
    await vi.waitFor(() => expect(previewText(target)).toContain('J. Doe et al.'))
  })

  it('keeps the formatter when nothing changed', async () => {
    DocumentService.ReadBibliography.mockResolvedValue(two)
    const target = await openDoc('---\nbibliography: refs.bib\ncitation-et-al-min: 2\n---\n# Results\n\nSee [@a].\n')
    await vi.waitFor(() => expect(previewText(target)).toContain('(Doe et al., 2020)'))
    const before = citationsSpy.created
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: view.state.doc.length, insert: 'More prose.\n' } })
    flushSync()
    await new Promise((r) => setTimeout(r, 400))
    expect(citationsSpy.created).toBe(before)
  })

  it('says when a value is ignored', async () => {
    const target = await openDoc('---\ncitation-et-al-min: lots\n---\n# Results\n')
    await vi.waitFor(
      () => expect(toastText(target)).toBe('citation-et-al-min must be a whole number from 1 to 100 — ignored'),
      { timeout: 3000 },
    )
  })

  it('says nothing while a value is being typed', async () => {
    const target = await openDoc('---\ncitation-et-al-use-last: t\n---\n# Results\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    for (const ch of ['r', 'u', 'e']) {
      await new Promise((r) => setTimeout(r, 150))
      const at = view.state.doc.toString().indexOf('\n---\n# Results')
      view.dispatch({ changes: { from: at, insert: ch } })
      flushSync()
    }
    await new Promise((r) => setTimeout(r, 1500))
    expect(toastText(target)).not.toContain('ignored')
  })
})

describe('csl style files in an unsaved document', () => {
  async function typeIntoUntitled(text: string) {
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.cm-editor')).not.toBeNull())
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
    return target
  }
  const toastText = (t: HTMLElement) => t.querySelector('.toast')?.textContent

  it('asks to save when only a .csl style is named', async () => {
    const target = await typeIntoUntitled('---\ncsl: my.csl\n---\n# Results\n')
    await vi.waitFor(() => expect(toastText(target)).toBe('Save the document to load my.csl'))
  })

  it('names both files when a bibliography is also set', async () => {
    const target = await typeIntoUntitled('---\nbibliography: refs.bib\ncsl: my.csl\n---\n# Results\n')
    await vi.waitFor(() =>
      expect(toastText(target)).toBe('Save the document to load refs.bib and my.csl'),
    )
  })
})

describe('Format → Citation Style', () => {
  const editorText = (t: HTMLElement) => EditorView.findFromDOM(t.querySelector('.cm-editor')!)!.state.doc.toString()

  it('writes csl into the frontmatter from the menu', async () => {
    const target = await openDoc('# Results\n')
    listeners['menu:citation-style']({ data: 'ieee' })
    await vi.waitFor(() => expect(editorText(target)).toContain('csl: ieee'))
    await vi.waitFor(() => expect(DocumentService.SetDirty).toHaveBeenLastCalledWith(true))
  })

  const finder = (t: HTMLElement) => t.querySelector<HTMLElement>('dialog[aria-label="Find a style"][open]')

  async function useFromFinder(target: HTMLElement) {
    listeners['menu:citation-style']({ data: 'find' })
    await vi.waitFor(() => expect(finder(target)).not.toBeNull())
    await vi.waitFor(() => expect(finder(target)!.querySelectorAll('[role="option"]').length).toBe(1))
    buttonByText(finder(target)!, 'Use Style')!.click()
  }

  it('Find a Style… opens the finder', async () => {
    const target = await openDoc('# Results\n')
    listeners['menu:citation-style']({ data: 'find' })
    await vi.waitFor(() => expect(finder(target)).not.toBeNull())
    expect(StyleService.LoadIndex).toHaveBeenCalled()
  })

  it('Use Style writes csl: into an untitled document', async () => {
    StyleService.Search.mockResolvedValue({
      styles: [{ id: 'nature-communications', title: 'Nature Communications', titleShort: '', format: 'numeric', fields: [], parent: 'nature', parentTitle: 'Nature', installed: false, update: false }],
      total: 1,
    })
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.cm-editor')).not.toBeNull())
    await useFromFinder(target)
    await vi.waitFor(() => expect(editorText(target)).toContain('csl: nature-communications'))
    expect(StyleService.InstallStyle).toHaveBeenCalledWith('nature-communications')
    await vi.waitFor(() => expect(finder(target)).toBeNull())
    StyleService.Search.mockResolvedValue({ styles: [], total: 0 })
  })

  it('Choose a file… writes a relative path for a chosen style file', async () => {
    recents.current = ['/doc/dir/p.md']
    DocumentService.OpenPath.mockResolvedValueOnce({ path: '/doc/dir/p.md', content: '# Results\n' })
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    listeners['menu:open-recent']({ data: '/doc/dir/p.md' })
    await vi.waitFor(() => expect(target.textContent).toContain('Results'))
    DocumentService.ChooseCitationStyle.mockResolvedValueOnce('/doc/dir/styles/x.csl')
    listeners['menu:citation-style']({ data: 'find' })
    await vi.waitFor(() => expect(finder(target)).not.toBeNull())
    buttonByText(finder(target)!, 'Choose a file…')!.click()
    await vi.waitFor(() => expect(editorText(target)).toContain('csl: styles/x.csl'))
    expect(finder(target)).toBeNull()
  })

  it('does nothing when the style file panel is cancelled', async () => {
    const target = await openDoc('# Results\n')
    listeners['menu:citation-style']({ data: 'find' })
    await vi.waitFor(() => expect(finder(target)).not.toBeNull())
    buttonByText(finder(target)!, 'Choose a file…')!.click()
    await vi.waitFor(() => expect(DocumentService.ChooseCitationStyle).toHaveBeenCalled())
    await Promise.resolve()
    expect(editorText(target)).not.toContain('csl:')
  })

  it('asks to save first for a style file in an untitled document', async () => {
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.cm-editor')).not.toBeNull())
    DocumentService.ChooseCitationStyle.mockClear()
    listeners['menu:citation-style']({ data: 'find' })
    await vi.waitFor(() => expect(finder(target)).not.toBeNull())
    buttonByText(finder(target)!, 'Choose a file…')!.click()
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toBe('Save the document before choosing a style file'),
    )
    expect(DocumentService.ChooseCitationStyle).not.toHaveBeenCalled()
  })

  it('an installed style from the menu writes its id', async () => {
    StyleService.Installed.mockResolvedValueOnce([{ id: 'the-lancet', title: 'The Lancet' }])
    const target = await openDoc('# Results\n')
    listeners['menu:citation-style']({ data: 'the-lancet' })
    await vi.waitFor(() => expect(editorText(target)).toContain('csl: the-lancet'))
  })

  it('ignores an id from the menu that is not installed', async () => {
    const target = await openDoc('# Results\n')
    listeners['menu:citation-style']({ data: 'not-installed' })
    await vi.waitFor(() => expect(StyleService.Installed).toHaveBeenCalled())
    await Promise.resolve()
    expect(editorText(target)).not.toContain('csl:')
  })

  it('ignores Insert while the finder is open', async () => {
    const target = await openDoc('# Results\n\nword\n')
    listeners['menu:citation-style']({ data: 'find' })
    await vi.waitFor(() => expect(finder(target)).not.toBeNull())
    const before = editorText(target)
    listeners['menu:insert-code']({ data: 'python' })
    listeners['menu:insert-chart']({ data: null })
    await Promise.resolve()
    flushSync()
    expect(editorText(target)).toBe(before)
    expect(target.querySelector('.chart-builder')).toBeNull()
  })

  it('ignores the format menu while the finder is open', async () => {
    const target = await openDoc('# Results\n\nword\n')
    listeners['menu:citation-style']({ data: 'find' })
    await vi.waitFor(() => expect(finder(target)).not.toBeNull())
    const before = editorText(target)
    listeners['menu:format']({ data: 'bold' })
    await Promise.resolve()
    flushSync()
    expect(editorText(target)).toBe(before)
  })

  it('keeps the caret in the body text after a style choice', async () => {
    const target = await openDoc('# Results\n\nSome prose here.\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const anchor = view.state.doc.toString().indexOf('prose')
    view.dispatch({ selection: { anchor } })
    listeners['menu:citation-style']({ data: 'ieee' })
    await vi.waitFor(() => expect(view.state.doc.toString()).toContain('csl: ieee'))
    const after = view.state.doc.toString()
    expect(after.slice(view.state.selection.main.head)).toMatch(/^prose here/)
  })

  it('leaves the document clean when the style is already written', async () => {
    const target = await openDoc('---\ncsl: ieee\n---\n# Results\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const before = view.state.doc.toString()
    listeners['menu:citation-style']({ data: 'ieee' })
    await Promise.resolve()
    flushSync()
    expect(view.state.doc.toString()).toBe(before)
    expect(DocumentService.SetDirty).not.toHaveBeenLastCalledWith(true)
  })

  it('reports the current style to Go', async () => {
    const target = await openDoc('---\ncsl: ieee\n---\n# Results\n')
    await vi.waitFor(() => expect(DocumentService.SetCitationStyle).toHaveBeenLastCalledWith('ieee'))
    listeners['menu:citation-style']({ data: 'harvard' })
    await vi.waitFor(() => expect(DocumentService.SetCitationStyle).toHaveBeenLastCalledWith('harvard'))
    void target
  })

  it('reports apa when the document has no csl', async () => {
    await openDoc('# Results\n')
    await vi.waitFor(() => expect(DocumentService.SetCitationStyle).toHaveBeenLastCalledWith('apa'))
  })
})

describe('Zotero picker failure', () => {
  const NOT_RUNNING = "Zotero isn't running. Open Zotero, then try again."
  const NO_BBT =
    "Zotero is running but the Better BibTeX plugin isn't installed. Halmos uses it to pick citations and to export your library as a .bib file."
  const INSTALL_URL = 'https://retorque.re/zotero-better-bibtex/installation/'

  function zoteroDialog(target: HTMLElement) {
    return target.querySelector<HTMLDialogElement>('dialog[aria-label="Zotero"]')!
  }

  beforeEach(() => {
    DocumentService.PickCitations.mockImplementation(async () => {
      throw new Error('zotero picker unavailable')
    })
  })
  afterEach(() => {
    DocumentService.PickCitations.mockImplementation(async () => '')
    DocumentService.ZoteroStatus.mockImplementation(async () => 'ready')
  })

  it('explains that Zotero is not running', async () => {
    DocumentService.ZoteroStatus.mockImplementation(async () => 'not-running')
    const { target } = mountApp()
    listeners['menu:insert-citation']({ data: undefined })
    await vi.waitFor(() => expect(zoteroDialog(target).open).toBe(true))
    expect(zoteroDialog(target).textContent).toContain(NOT_RUNNING)
  })

  it('falls back to the not-running message when the status check itself fails', async () => {
    DocumentService.ZoteroStatus.mockImplementation(async () => {
      throw new Error('boom')
    })
    const { target } = mountApp()
    listeners['menu:insert-citation']({ data: undefined })
    await vi.waitFor(() => expect(zoteroDialog(target).open).toBe(true))
    expect(zoteroDialog(target).textContent).toContain(NOT_RUNNING)
  })

  it('explains that Better BibTeX is missing and offers the install page', async () => {
    DocumentService.ZoteroStatus.mockImplementation(async () => 'no-better-bibtex')
    const { target } = mountApp()
    listeners['menu:insert-citation']({ data: undefined })
    await vi.waitFor(() => expect(zoteroDialog(target).open).toBe(true))
    const text = zoteroDialog(target).textContent ?? ''
    expect(text).toContain(NO_BBT)
    expect(text).toContain('You can also type [@ to cite from your .bib without Zotero.')

    buttonByText(zoteroDialog(target), 'Open Install Page')!.click()
    expect(Browser.OpenURL).toHaveBeenCalledWith(INSTALL_URL)
  })

  it('shows the error itself when Zotero reports ready', async () => {
    DocumentService.ZoteroStatus.mockImplementation(async () => 'ready')
    const { target } = mountApp()
    listeners['menu:insert-citation']({ data: undefined })
    await vi.waitFor(() => expect(target.querySelector('.toast')?.textContent).toContain('zotero picker unavailable'))
    expect(zoteroDialog(target).open).toBe(false)
  })
})

describe('citation completion and hover in the mounted app', () => {
  const bib = '@article{smith2020, title={On Things}, author={Smith, Jane}, year={2020}}'
  const fm = '---\nbibliography: refs.bib\n---\n'

  afterEach(() => DocumentService.ReadBibliography.mockResolvedValue(''))
  // jsdom's Range has no geometry; CodeMirror measures the selection with it.
  beforeEach(() => {
    Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
    Range.prototype.getBoundingClientRect = () => new DOMRect()
  })

  async function openWithBib(body: string) {
    DocumentService.ReadBibliography.mockResolvedValue(bib)
    const target = await openDoc(`${fm}# Results\n\n${body}\n`)
    // The preview formats the citation once the formatter has loaded.
    await vi.waitFor(() => expect(target.querySelector('.preview-pane')?.textContent).toContain('Smith'))
    return { target, view: EditorView.findFromDOM(target.querySelector('.cm-editor')!)! }
  }

  it('opens the completion popup while typing [@ and letters', async () => {
    const { view } = await openWithBib('See [@smith2020].\n\nAlso ')
    const at = view.state.doc.toString().indexOf('Also ') + 5
    view.dispatch({ selection: { anchor: at } })
    view.focus()
    let pos = at
    for (const ch of '[@smi') {
      view.dispatch({ changes: { from: pos, insert: ch }, selection: { anchor: pos + 1 }, userEvent: 'input.type' })
      pos++
    }
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'), { timeout: 2000 })
  })

  it('shows a hover tooltip over a key in the editor', async () => {
    const { target, view } = await openWithBib('See [@smith2020].')
    const pos = view.state.doc.toString().indexOf('smith2020') + 2
    // jsdom has no layout: pin the coordinate mapping to the key, then move
    // the mouse over the line the way a real pointer would.
    view.posAtCoords = (() => pos) as typeof view.posAtCoords
    view.coordsAtPos = (() => ({ top: 0, bottom: 20, left: 0, right: 10 })) as typeof view.coordsAtPos
    const line = [...view.contentDOM.querySelectorAll('.cm-line')].find((l) => l.textContent?.includes('smith2020'))!
    line.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 5, clientY: 5 }))
    await vi.waitFor(() => expect(document.querySelector('.cm-citation-tooltip')?.textContent).toContain('Smith'), {
      timeout: 2000,
    })
  })
})

describe('pasting an image', () => {
  function pasteEvent(items: { type: string; kind: string; file?: Blob }[], types: string[], text = '') {
    const ev = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'clipboardData', {
      value: {
        items: items.map((i) => ({ kind: i.kind, type: i.type, getAsFile: () => i.file ?? null })),
        types,
        getData: (t: string) => (t === 'text/plain' ? text : ''),
        files: [],
      },
    })
    return ev
  }
  const png = () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })

  it('saves it and inserts a link with the cursor in the alt text', async () => {
    const target = await openDoc('# Results\n\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: view.state.doc.length } })
    const ev = pasteEvent([{ kind: 'file', type: 'image/png', file: png() }], ['Files'])
    view.contentDOM.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)

    await vi.waitFor(() => expect(view.state.doc.toString()).toContain('![](images/pasted-20261017-140305.png)'))
    expect(DocumentService.SavePastedImage).toHaveBeenCalledWith('/tmp/paper.md', 'AQID', 'png')
    const at = view.state.doc.toString().indexOf('![](') + 2
    expect(view.state.selection.main.head).toBe(at)
  })

  it('shows a message in an untitled document', async () => {
    recents.current = []
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.cm-editor')).not.toBeNull())
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.contentDOM.dispatchEvent(pasteEvent([{ kind: 'file', type: 'image/png', file: png() }], ['Files']))
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toBe('Save the document before pasting images'),
    )
    expect(DocumentService.SavePastedImage).not.toHaveBeenCalled()
  })

  it('refuses an image type it cannot save', async () => {
    const target = await openDoc('# Results\n\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const bmp = new Blob([new Uint8Array([1])], { type: 'image/bmp' })
    view.contentDOM.dispatchEvent(pasteEvent([{ kind: 'file', type: 'image/bmp', file: bmp }], ['Files']))
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toBe('This image type cannot be pasted'),
    )
    expect(DocumentService.SavePastedImage).not.toHaveBeenCalled()
  })

  it('shows the failure message for an empty image and writes nothing', async () => {
    const target = await openDoc('# Results\n\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const empty = new Blob([], { type: 'image/png' })
    view.contentDOM.dispatchEvent(pasteEvent([{ kind: 'file', type: 'image/png', file: empty }], ['Files']))
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toContain('Could not paste the image'),
    )
    expect(DocumentService.SavePastedImage).not.toHaveBeenCalled()
  })

  it('leaves a paste with text and an image to the normal text paste', async () => {
    const target = await openDoc('# Results\n\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const ev = pasteEvent(
      [
        { kind: 'string', type: 'text/plain' },
        { kind: 'file', type: 'image/png', file: png() },
      ],
      ['text/plain', 'Files'],
      'hello',
    )
    view.contentDOM.dispatchEvent(ev)
    await new Promise((r) => setTimeout(r, 20))
    expect(DocumentService.SavePastedImage).not.toHaveBeenCalled()
    expect(view.state.doc.toString()).toContain('hello')
  })
})

describe('Word and LaTeX export', () => {
  async function openPaper(content = '# Results\n') {
    recents.current = ['/tmp/paper.md']
    DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/paper.md', content })
    const m = mountApp()
    await vi.waitFor(() => expect(m.target.querySelector('.welcome')).not.toBeNull())
    listeners['menu:open-recent']({ data: '/tmp/paper.md' })
    await vi.waitFor(() => expect(m.target.textContent).toContain('Results'))
    return m
  }
  const dialog = (root: HTMLElement, label: string) =>
    root.querySelector<HTMLElement>(`dialog[aria-label="${label}"][open]`)

  it('asks to connect before the first export', async () => {
    PortalService.Account.mockResolvedValueOnce({ ...SIGNED_IN, signedIn: false, email: '' })
    const { target } = await openPaper()
    listeners['menu:export-pandoc']({ data: 'docx' })
    await vi.waitFor(() => expect(dialog(target, 'Connect to Halmos')).not.toBeNull())
    expect(dialog(target, 'Connect to Halmos')!.textContent).toContain('Export to Word')
    expect(PortalService.ChooseExportPath).not.toHaveBeenCalled()
  })

  it('shows the code while waiting', async () => {
    PortalService.Account.mockResolvedValueOnce({ ...SIGNED_IN, signedIn: false, email: '' })
    const { target } = await openPaper()
    listeners['menu:export-pandoc']({ data: 'docx' })
    await vi.waitFor(() => expect(dialog(target, 'Connect to Halmos')).not.toBeNull())
    buttonByText(dialog(target, 'Connect to Halmos')!, 'Connect')!.click()
    await vi.waitFor(() => expect(dialog(target, 'Connect to Halmos')!.textContent).toContain('BDFG-HJKL'))
    expect(PortalService.StartPairing).toHaveBeenCalled()
  })

  it('continues the export once approved', async () => {
    PortalService.Account.mockResolvedValueOnce({ ...SIGNED_IN, signedIn: false, email: '' })
    const { target } = await openPaper()
    listeners['menu:export-pandoc']({ data: 'docx' })
    await vi.waitFor(() => expect(dialog(target, 'Connect to Halmos')).not.toBeNull())
    buttonByText(dialog(target, 'Connect to Halmos')!, 'Connect')!.click()
    await vi.waitFor(() => expect(dialog(target, 'Connect to Halmos')!.textContent).toContain('BDFG-HJKL'))
    listeners['portal:pairing']({ data: { state: 'approved', email: 'c@x.com' } })
    await vi.waitFor(() => expect(PortalService.ChooseExportPath).toHaveBeenCalledWith('docx', '/tmp/paper.md'))
  })

  it('sends the page header and footer', async () => {
    await openPaper('---\ntitle: Tides\nheader: "{title}"\nfooter: Page {page} of {pages}\n---\n# Results\n')
    PortalService.ChooseExportPath.mockResolvedValueOnce('/tmp/out/paper.tex')
    listeners['menu:export-pandoc']({ data: 'latex' })
    await vi.waitFor(() => expect(PortalService.Export).toHaveBeenCalled())
    const [, req] = PortalService.Export.mock.calls[0]
    expect(req.pageFurniture).toEqual({
      header: '{title}', footer: 'Page {page} of {pages}', title: 'Tides', skipFirstPageHeader: true,
    })
  })

  it('sends no page furniture without a header or footer', async () => {
    await openPaper('# Results\n')
    PortalService.ChooseExportPath.mockResolvedValueOnce('/tmp/out/paper.docx')
    listeners['menu:export-pandoc']({ data: 'docx' })
    await vi.waitFor(() => expect(PortalService.Export).toHaveBeenCalled())
    expect(PortalService.Export.mock.calls[0][1].pageFurniture).toBeUndefined()
  })

  it('sends the CSL with the reference formatting options', async () => {
    await openPaper('---\ncitation-et-al-min: 2\n---\n# Results\n')
    PortalService.ChooseExportPath.mockResolvedValueOnce('/tmp/out/paper.docx')
    listeners['menu:export-pandoc']({ data: 'docx' })
    await vi.waitFor(() => expect(PortalService.Export).toHaveBeenCalled())
    const [, req] = PortalService.Export.mock.calls[0]
    expect(String(req.csl)).toMatch(/<citation [^>]*et-al-min="2"/)
  })

  it('sends the resolved style for a repository id', async () => {
    StyleService.ResolveStyle.mockResolvedValue({ xml: '<style>parent</style>', title: 'Nature Communications', installed: false, error: '' })
    await openPaper('---\ncsl: nature-communications\n---\n# Results\n')
    PortalService.ChooseExportPath.mockResolvedValueOnce('/tmp/out/paper.docx')
    listeners['menu:export-pandoc']({ data: 'docx' })
    await vi.waitFor(() => expect(PortalService.Export).toHaveBeenCalled())
    const [, req] = PortalService.Export.mock.calls[0]
    expect(req.csl).toBe('<style>parent</style>')
    StyleService.ResolveStyle.mockReset()
    StyleService.ResolveStyle.mockResolvedValue({ xml: '', title: '', installed: false, error: 'not_found' })
  })

  it('sends the document with its style and writes where the panel chose', async () => {
    const { target } = await openPaper()
    PortalService.ChooseExportPath.mockResolvedValueOnce('/tmp/out/paper.docx')
    listeners['menu:export-pandoc']({ data: 'docx' })
    await vi.waitFor(() => expect(PortalService.Export).toHaveBeenCalled())
    const [out, req] = PortalService.Export.mock.calls[0]
    expect(out).toBe('/tmp/out/paper.docx')
    expect(req.format).toBe('docx')
    expect(req.markdown).toBe('# Results\n')
    expect(String(req.csl)).toContain('<style')
    await vi.waitFor(() => expect(target.querySelector('.toast')?.textContent).toContain('Exported paper.docx'))
    buttonByText(target.querySelector('.toast')!, 'Show in Finder')!.click()
    expect(PortalService.RevealExport).toHaveBeenCalledWith('/tmp/out/paper.docx')
  })

  it('sends a reference in the abstract as the number the preview shows', async () => {
    await openPaper('---\nabstract: As @fig:a shows.\n---\n\n# Results\n\n![A](a.png){#fig:a}\n')
    PortalService.ChooseExportPath.mockResolvedValueOnce('/tmp/out/paper.tex')
    listeners['menu:export-pandoc']({ data: 'latex' })
    await vi.waitFor(() => expect(PortalService.Export).toHaveBeenCalled())
    const [, req] = PortalService.Export.mock.calls[0]
    expect(req.markdown).toContain('abstract: As Figure\u00a01 shows.')
    expect(req.markdown).toContain('![A](a.png){#fig:a}')
  })

  it('sends no [[toc]] marker, which Pandoc would print as text', async () => {
    await openPaper('---\ntoc: true\n---\nTitle page.\n\n[[toc]]\n\n# Results\n')
    PortalService.ChooseExportPath.mockResolvedValueOnce('/tmp/out/paper.tex')
    listeners['menu:export-pandoc']({ data: 'latex' })
    await vi.waitFor(() => expect(PortalService.Export).toHaveBeenCalled())
    const [, req] = PortalService.Export.mock.calls[0]
    expect(req.markdown).not.toContain('[[toc]]')
    expect(req.markdown).toContain('toc: true')
  })

  it('offers plans on no_seat', async () => {
    const { target } = await openPaper()
    PortalService.ChooseExportPath.mockResolvedValueOnce('/tmp/out/paper.docx')
    PortalService.Export.mockResolvedValueOnce({ status: 402, code: 'no_seat', pricingURL: 'https://www.halmoseditor.com/pricing' })
    listeners['menu:export-pandoc']({ data: 'docx' })
    await vi.waitFor(() => expect(dialog(target, 'Halmos subscription')).not.toBeNull())
    const d = dialog(target, 'Halmos subscription')!
    expect(d.textContent).toContain("This account can't use that service yet.")
    buttonByText(d, 'See Plans')!.click()
    expect(PortalService.OpenPortalURL).toHaveBeenCalledWith('https://www.halmoseditor.com/pricing')
    expect(PortalService.SignOut).not.toHaveBeenCalled()
  })

  // A release build: Go drops the pricing URL, so there is no plans alert.
  it('toasts a 402 with no pricing URL and opens no alert', async () => {
    const { target } = await openPaper()
    PortalService.ChooseExportPath.mockResolvedValueOnce('/tmp/out/paper.docx')
    PortalService.Export.mockResolvedValueOnce({ status: 402, code: 'no_seat' })
    listeners['menu:export-pandoc']({ data: 'docx' })
    await vi.waitFor(() => expect(target.querySelector('.toast')?.textContent).toBe("This account can't use that service yet."))
    expect(dialog(target, 'Halmos subscription')).toBeNull()
  })

  it('does not send when a check fails', async () => {
    const { target } = await openPaper('# Results\n\n[[[[[[[x]]]]]]]\n')
    PortalService.ChooseExportPath.mockResolvedValueOnce('/tmp/out/paper.docx')
    listeners['menu:export-pandoc']({ data: 'latex' })
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toBe(
        'Line 3 nests square brackets more than 6 deep, which the export service refuses.',
      ),
    )
    expect(PortalService.Export).not.toHaveBeenCalled()
  })

  it('redraws a document image that is not PNG, JPEG or GIF at its own size', async () => {
    await openPaper('# Results\n\n![A](fig.webp)\n')
    PortalService.ChooseExportPath.mockResolvedValueOnce('/tmp/out/paper.docx')
    PortalService.ReadExportImage.mockResolvedValueOnce({ base64: 'UklGRg==', mime: 'image/webp', error: '' })
    listeners['menu:export-pandoc']({ data: 'docx' })
    await vi.waitFor(() => expect(PortalService.Export).toHaveBeenCalled())
    expect(rasterise.toPng).toHaveBeenCalledWith('data:image/webp;base64,UklGRg==', 1)
    const req = PortalService.Export.mock.calls[0][1] as { markdown: string; images: Record<string, string> }
    expect(req.images['images/1.png']).toBe('PNGDATA')
    expect(req.markdown).toContain('![A](images/1.png)')
  })

  it('abandons the export when the document is edited while the panel is up', async () => {
    const { target } = await openPaper()
    let choose!: (v: string) => void
    PortalService.ChooseExportPath.mockReturnValueOnce(new Promise<string>((r) => (choose = r)))
    listeners['menu:export-pandoc']({ data: 'docx' })
    await vi.waitFor(() => expect(PortalService.ChooseExportPath).toHaveBeenCalled())
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, insert: 'Edited ' } })
    choose('/tmp/out/paper.docx')
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toBe('Export cancelled: the document changed'),
    )
    expect(PortalService.Export).not.toHaveBeenCalled()
  })

  it('starts one connection however often Connect is pressed', async () => {
    PortalService.Account.mockResolvedValueOnce({ ...SIGNED_IN, signedIn: false, email: '' })
    const { target } = await openPaper()
    let started!: (v: Record<string, unknown>) => void
    PortalService.StartPairing.mockReturnValueOnce(new Promise((r) => (started = r)))
    listeners['menu:export-pandoc']({ data: 'docx' })
    await vi.waitFor(() => expect(dialog(target, 'Connect to Halmos')).not.toBeNull())
    const connect = buttonByText(dialog(target, 'Connect to Halmos')!, 'Connect')!
    connect.click()
    flushSync()
    buttonByText(dialog(target, 'Connect to Halmos')!, 'Connect')?.click()
    expect(PortalService.StartPairing).toHaveBeenCalledTimes(1)
    started({ userCode: 'BDFG-HJKL', verificationURL: 'https://www.halmoseditor.com/device', expiresIn: 900, error: null })
    await vi.waitFor(() => expect(dialog(target, 'Connect to Halmos')!.textContent).toContain('BDFG-HJKL'))
  })

  it('drops a code that arrives after Cancel', async () => {
    PortalService.Account.mockResolvedValueOnce({ ...SIGNED_IN, signedIn: false, email: '' })
    const { target } = await openPaper()
    let started!: (v: Record<string, unknown>) => void
    PortalService.StartPairing.mockReturnValueOnce(new Promise((r) => (started = r)))
    listeners['menu:export-pandoc']({ data: 'docx' })
    await vi.waitFor(() => expect(dialog(target, 'Connect to Halmos')).not.toBeNull())
    buttonByText(dialog(target, 'Connect to Halmos')!, 'Connect')!.click()
    flushSync()
    buttonByText(dialog(target, 'Connect to Halmos')!, 'Cancel')!.click()
    expect(PortalService.CancelPairing).toHaveBeenCalled()
    started({ userCode: 'BDFG-HJKL', verificationURL: 'https://www.halmoseditor.com/device', expiresIn: 900, error: null })
    await new Promise((r) => setTimeout(r, 0))
    flushSync()
    expect(dialog(target, 'Connect to Halmos')).toBeNull()
  })

  it('Account shows the seat and signs out', async () => {
    const { target } = mountApp()
    listeners['menu:account']({ data: null })
    await vi.waitFor(() => expect(dialog(target, 'Halmos account')?.textContent).toContain('c@x.com'))
    const d = dialog(target, 'Halmos account')!
    expect(d.textContent).toContain('Complimentary')
    expect(d.textContent).toContain('Mac · ABCD')
    buttonByText(d, 'Sign Out')!.click()
    await vi.waitFor(() => expect(PortalService.SignOut).toHaveBeenCalled())
    await vi.waitFor(() => expect(dialog(target, 'Halmos account')?.textContent).toContain('Not connected'))
  })
})

describe('publishing', () => {
  const DOC = '---\ntitle: Tides\nauthor: Ann Lee\nlicence: CC-BY-4.0\n---\n# Results\n'
  async function openPaper(content = DOC) {
    recents.current = ['/tmp/paper.md']
    DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/paper.md', content })
    const m = mountApp()
    await vi.waitFor(() => expect(m.target.querySelector('.welcome')).not.toBeNull())
    listeners['menu:open-recent']({ data: '/tmp/paper.md' })
    await vi.waitFor(() => expect(m.target.textContent).toContain('Results'))
    return m
  }
  const dialog = (root: HTMLElement, label: string) =>
    root.querySelector<HTMLElement>(`dialog[aria-label="${label}"][open]`)
  const editorText = (root: HTMLElement) => EditorView.findFromDOM(root.querySelector('.cm-editor')!)!.state.doc.toString()

  async function publishNow(target: HTMLElement) {
    listeners['menu:publish']({ data: null })
    await vi.waitFor(() => expect(buttonByText(dialog(target, 'Publish')!, 'Publish')?.disabled).toBe(false))
    buttonByText(dialog(target, 'Publish')!, 'Publish')!.click()
  }

  it('asks to connect first, then carries on publishing', async () => {
    PortalService.Account.mockResolvedValueOnce({ ...SIGNED_IN, signedIn: false, email: '' })
    const { target } = await openPaper()
    listeners['menu:publish']({ data: null })
    await vi.waitFor(() => expect(dialog(target, 'Connect to Halmos')).not.toBeNull())
    expect(PortalService.PublishTarget).not.toHaveBeenCalled()
    buttonByText(dialog(target, 'Connect to Halmos')!, 'Connect')!.click()
    await vi.waitFor(() => expect(dialog(target, 'Connect to Halmos')!.textContent).toContain('BDFG-HJKL'))
    listeners['portal:pairing']({ data: { state: 'approved', email: 'c@x.com' } })
    await vi.waitFor(() => expect(PortalService.PublishTarget).toHaveBeenCalledWith('/tmp/paper.md', ''))
    await vi.waitFor(() => expect(dialog(target, 'Publish')).not.toBeNull())
  })

  it('says to save a document that has never been saved', async () => {
    const { target } = mountApp()
    listeners['menu:publish']({ data: null })
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toContain('Save the document before publishing.'),
    )
    expect(PortalService.Account).not.toHaveBeenCalled()
    expect(PortalService.PublishTarget).not.toHaveBeenCalled()
  })

  it('sends the preview with the details and cited references', async () => {
    const { target } = await openPaper()
    await publishNow(target)
    await vi.waitFor(() => expect(PortalService.Publish).toHaveBeenCalled())
    expect(PortalService.Publish.mock.calls[0][0]).toEqual({
      docPath: '/tmp/paper.md',
      articleID: '',
      version: 0,
      html: '<p>Results</p>',
      images: {},
      metadata: { title: 'Tides', authors: [{ name: 'Ann Lee' }], licence: 'CC-BY-4.0', lang: 'en', references: [] },
      changeNote: '',
      fingerprint: articleFingerprint(DOC),
    })
    await vi.waitFor(() => expect(dialog(target, 'Publish')!.textContent).toContain('https://halmos.pub/@ann/tides'))
  })

  it('shows a build the text changed under before sending it', async () => {
    const { target } = await openPaper()
    listeners['menu:publish']({ data: null })
    await vi.waitFor(() => expect(buttonByText(dialog(target, 'Publish')!, 'Publish')?.disabled).toBe(false))
    expect(dialog(target, 'Publish')!.textContent).toContain('Tides')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const at = view.state.doc.toString().indexOf('Tides')
    view.dispatch({ changes: { from: at, to: at + 5, insert: 'Currents' } })
    buttonByText(dialog(target, 'Publish')!, 'Publish')!.click()
    await vi.waitFor(() => expect(dialog(target, 'Publish')!.textContent).toContain('The document changed. Check the article again.'))
    expect(dialog(target, 'Publish')!.textContent).toContain('Currents')
    expect(PortalService.Publish).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(buttonByText(dialog(target, 'Publish')!, 'Publish')?.disabled).toBe(false))
    buttonByText(dialog(target, 'Publish')!, 'Publish')!.click()
    await vi.waitFor(() => expect(PortalService.Publish).toHaveBeenCalledTimes(1))
    expect(PortalService.Publish.mock.calls[0][0]).toMatchObject({
      metadata: { title: 'Currents', licence: 'CC-BY-4.0' },
    })
  })

  it('writes the id into the text as it is now', async () => {
    const { target } = await openPaper()
    let answer!: (r: Record<string, unknown>) => void
    PortalService.Publish.mockReturnValueOnce(new Promise((r) => (answer = r)))
    await publishNow(target)
    await vi.waitFor(() => expect(PortalService.Publish).toHaveBeenCalled())
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: view.state.doc.length, insert: '\nTyped while sending.\n' } })
    answer({
      id: 'art_new', url: 'https://halmos.pub/@ann/tides', versionURL: '', status: 'published',
      publishedAt: 't', updatedAt: 't', version: 1, removed: 0,
    })
    await vi.waitFor(() => expect(DocumentService.Save).toHaveBeenCalled())
    const [savedPath, saved] = DocumentService.Save.mock.calls[0] as unknown as [string, string]
    expect(savedPath).toBe('/tmp/paper.md')
    expect(saved).toContain('halmos-article: art_new')
    expect(saved).toContain('Typed while sending.')
    expect(editorText(target)).toBe(saved)
    // One undoable change: undo takes the id back out and keeps the typing.
    undo(view)
    expect(editorText(target)).not.toContain('halmos-article')
    expect(editorText(target)).toContain('Typed while sending.')
  })

  it('keeps the id when the save fails', async () => {
    const { target } = await openPaper()
    DocumentService.Save.mockRejectedValueOnce(new Error('disk full'))
    await publishNow(target)
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toBe('Published. Save the document to keep its link to the article.'),
    )
    expect(editorText(target)).toContain('halmos-article: art_new')
    await vi.waitFor(() => expect(DocumentService.SetDirty).toHaveBeenLastCalledWith(true))
  })

  it('republishes a document that has an id as a version, without writing it again', async () => {
    const { target } = await openPaper(DOC.replace('---\n# ', 'halmos-article: art_old\n---\n# '))
    PortalService.Publish.mockResolvedValueOnce({
      id: 'art_old', url: 'https://halmos.pub/@ann/tides', versionURL: '', status: 'published',
      publishedAt: 't', updatedAt: 't', version: 2, removed: 0,
    })
    listeners['menu:publish']({ data: null })
    await vi.waitFor(() => expect(buttonByText(dialog(target, 'Publish')!, 'Publish Version 2')?.disabled).toBe(false))
    buttonByText(dialog(target, 'Publish')!, 'Publish Version 2')!.click()
    await vi.waitFor(() => expect(dialog(target, 'Publish')!.textContent).toContain('Published version 2'))
    expect(PortalService.Publish.mock.calls[0][0]).toMatchObject({
      articleID: 'art_old', version: 1, metadata: { topics: ['algebra'] },
    })
    expect(DocumentService.Save).not.toHaveBeenCalled()
  })

  it('does not offer Publish when it cannot tell what publishing would do', async () => {
    PortalService.PublishTarget.mockResolvedValueOnce({
      kind: '', articleID: 'art_old', version: 0, licence: '', url: '', originalPath: '', error: { status: 0, code: 'network' },
    })
    const { target } = await openPaper(DOC.replace('---\n# ', 'halmos-article: art_old\n---\n# '))
    listeners['menu:publish']({ data: null })
    await vi.waitFor(() => expect(target.querySelector('.toast')?.textContent).toBe("Couldn't reach halmoseditor.com."))
    expect(dialog(target, 'Publish')).toBeNull()
  })

  it('opens from the toolbar', async () => {
    const { target } = await openPaper()
    buttonByText(target.querySelector<HTMLElement>('.toolbar')!, 'Publish…')!.click()
    await vi.waitFor(() => expect(dialog(target, 'Publish')).not.toBeNull())
  })

  it('leaves the contents list out when asked, and remembers it', async () => {
    const { target } = await openPaper(DOC.replace('title:', 'toc: true\ntitle:'))
    listeners['menu:publish']({ data: null })
    const box = () => dialog(target, 'Publish')?.querySelector<HTMLInputElement>('.publish-contents input')
    await vi.waitFor(() => expect(box()?.checked).toBe(true))
    box()!.click()
    await vi.waitFor(() => expect(SettingsService.ChangeSettings).toHaveBeenCalled())
    expect(SettingsService.ChangeSettings.mock.calls[0][1].publishContents).toBe(false)
    const { buildArticle } = await import('./lib/publishBuild')
    await vi.waitFor(() => expect(vi.mocked(buildArticle).mock.lastCall?.[2]).toBe(false))
    expect(vi.mocked(buildArticle).mock.calls[0][2]).toBe(true)
  })

  it('offers no contents choice for a document without a contents list', async () => {
    const { target } = await openPaper()
    listeners['menu:publish']({ data: null })
    await vi.waitFor(() => expect(dialog(target, 'Publish')!.textContent).toContain('Language'))
    expect(dialog(target, 'Publish')!.querySelector('.publish-contents')).toBeNull()
  })

  describe('status', () => {
    const WITH_ID = DOC.replace('---\n#', 'halmos-article: art_old\n---\n#')
    const record = (over: Record<string, unknown> = {}) => ({
      known: true, version: 1, url: 'https://halmos.pub/@ann/tides', status: 'published', updatedAt: 't',
      fingerprint: articleFingerprint(WITH_ID), originalPath: '', ...over,
    })
    const bar = (target: HTMLElement) => target.querySelector('.article-status')?.textContent

    it('shows nothing, and asks nothing, for a document that is not published', async () => {
      const { target } = await openPaper()
      await new Promise((r) => setTimeout(r, 1200))
      expect(bar(target)).toBeUndefined()
      expect(PortalService.PublishedRecord).not.toHaveBeenCalled()
      expect(PortalService.Article).not.toHaveBeenCalled()
    })

    it('answers from the record, then the portal, and notices an edit', async () => {
      PortalService.PublishedRecord.mockResolvedValueOnce(record())
      const { target } = await openPaper(WITH_ID)
      await vi.waitFor(() => expect(bar(target)).toBe('Published version 1'))
      expect(PortalService.Article).not.toHaveBeenCalled()
      const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
      view.dispatch({ changes: { from: view.state.doc.length, insert: 'More.' } })
      await vi.waitFor(() => expect(bar(target)).toBe('Published version 1, edited since'))
      view.dispatch({ changes: { from: view.state.doc.length - 5, to: view.state.doc.length } })
      await vi.waitFor(() => expect(bar(target)).toBe('Published version 1'))
      PortalService.Article.mockResolvedValueOnce({ id: 'art_old', url: '', status: 'taken_down', version: 1, versions: [], takedown: null })
      await vi.waitFor(() => expect(bar(target)).toBe('Taken down'), { timeout: 3000 })
      expect(PortalService.Article).toHaveBeenCalledTimes(1)
    })

    it('says nothing when the portal cannot be read', async () => {
      PortalService.PublishedRecord.mockResolvedValueOnce(record())
      PortalService.Article.mockResolvedValueOnce({ error: { status: 0, code: 'network' } })
      const { target } = await openPaper(WITH_ID)
      await vi.waitFor(() => expect(PortalService.Article).toHaveBeenCalled(), { timeout: 3000 })
      expect(bar(target)).toBe('Published version 1')
      expect(target.querySelector('.toast')).toBeNull()
    })

    it('opens from the bar and from the menu, and leads to Publish', async () => {
      PortalService.PublishedRecord.mockResolvedValue(record())
      try {
        const { target } = await openPaper(WITH_ID)
        await vi.waitFor(() => expect(bar(target)).toBe('Published version 1'))
        target.querySelector<HTMLButtonElement>('.article-status')!.click()
        await vi.waitFor(() => expect(dialog(target, 'Article Status')?.textContent).toContain('https://halmos.pub/@ann/tides'))
        buttonByText(dialog(target, 'Article Status')!, 'Close')!.click()
        flushSync()
        expect(dialog(target, 'Article Status')).toBeNull()
        listeners['menu:article-status']({ data: null })
        await vi.waitFor(() => expect(dialog(target, 'Article Status')).not.toBeNull())
        buttonByText(dialog(target, 'Article Status')!, 'Publish New Version…')!.click()
        await vi.waitFor(() => expect(dialog(target, 'Publish')).not.toBeNull())
        expect(dialog(target, 'Article Status')).toBeNull()
      } finally {
        PortalService.PublishedRecord.mockResolvedValue({ known: false, version: 0, url: '', status: '', updatedAt: '', fingerprint: '', originalPath: '' })
      }
    })

    it('shows the status after a first publish and after unpublishing', async () => {
      const { target } = await openPaper()
      PortalService.PublishedRecord.mockResolvedValue(record({ fingerprint: articleFingerprint(DOC) }))
      try {
        await publishNow(target)
        await vi.waitFor(() => expect(bar(target)).toBe('Published version 1'))
        buttonByText(dialog(target, 'Publish')!, 'Close')!.click()
        flushSync()
        listeners['menu:unpublish']({ data: null })
        await vi.waitFor(() => expect(dialog(target, 'Unpublish')).not.toBeNull())
        buttonByText(dialog(target, 'Unpublish')!, 'Unpublish')!.click()
        await vi.waitFor(() => expect(bar(target)).toBe('Unpublished'))
      } finally {
        PortalService.PublishedRecord.mockResolvedValue({ known: false, version: 0, url: '', status: '', updatedAt: '', fingerprint: '', originalPath: '' })
      }
    })
  })

  describe('my articles', () => {
    const summary = { id: 'art_old', title: 'Tides', url: 'https://halmos.pub/@ann/tides', status: 'published', version: 1, updatedAt: '', takedown: null }
    async function openDocument(target: HTMLElement, path: string) {
      PortalService.Articles.mockResolvedValueOnce({ available: true, profileURL: '', articles: [summary], error: null })
      PortalService.LocalArticle.mockResolvedValueOnce({
        record: { known: true, version: 1, url: '', status: 'published', updatedAt: '', fingerprint: '', originalPath: '' },
        path, found: true, content: '# Other\n',
      })
      listeners['menu:account']({ data: null })
      await vi.waitFor(() => expect(buttonByText(dialog(target, 'Halmos account')!, 'Open Document')).toBeTruthy())
      DocumentService.OpenPath.mockClear()
      buttonByText(dialog(target, 'Halmos account')!, 'Open Document')!.click()
      flushSync()
    }

    it('opens an article\'s document from Account', async () => {
      const { target } = await openPaper()
      DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/other.md', content: '# Other\n' })
      await openDocument(target, '/tmp/other.md')
      expect(dialog(target, 'Halmos account')).toBeNull()
      await vi.waitFor(() => expect(editorText(target)).toBe('# Other\n'))
    })

    it('asks about unsaved changes first', async () => {
      const { target } = await openPaper()
      EditorView.findFromDOM(target.querySelector('.cm-editor')!)!.dispatch({ changes: { from: 0, insert: 'x' } })
      flushSync()
      await openDocument(target, '/tmp/other.md')
      expect(dialog(target, 'Unsaved changes')).not.toBeNull()
      expect(DocumentService.OpenPath).not.toHaveBeenCalled()
    })

    it('goes back to the document when it is the open one', async () => {
      const { target } = await openPaper(DOC.replace('---\n# ', 'halmos-article: art_old\n---\n# '))
      EditorView.findFromDOM(target.querySelector('.cm-editor')!)!.dispatch({ changes: { from: 0, insert: '' } })
      await openDocument(target, '/tmp/paper.md')
      expect(dialog(target, 'Halmos account')).toBeNull()
      expect(dialog(target, 'Unsaved changes')).toBeNull()
      expect(DocumentService.OpenPath).not.toHaveBeenCalled()
    })
  })

  it('asks before unpublishing', async () => {
    const { target } = await openPaper(DOC.replace('---\n# ', 'halmos-article: art_old\n---\n# '))
    listeners['menu:unpublish']({ data: null })
    await vi.waitFor(() => expect(dialog(target, 'Unpublish')).not.toBeNull())
    expect(dialog(target, 'Unpublish')!.textContent).toContain(
      "Unpublish 'Tides'? Its address will say 'Removed by its author'. Publishing again later restores it at the same address.",
    )
    expect(PortalService.Unpublish).not.toHaveBeenCalled()
    buttonByText(dialog(target, 'Unpublish')!, 'Unpublish')!.click()
    await vi.waitFor(() => expect(PortalService.Unpublish).toHaveBeenCalledWith('art_old'))
    expect(editorText(target)).toContain('halmos-article: art_old')
  })

  it('cancelling Unpublish sends nothing', async () => {
    const { target } = await openPaper(DOC.replace('---\n# ', 'halmos-article: art_old\n---\n# '))
    listeners['menu:unpublish']({ data: null })
    await vi.waitFor(() => expect(dialog(target, 'Unpublish')).not.toBeNull())
    buttonByText(dialog(target, 'Unpublish')!, 'Cancel')!.click()
    flushSync()
    expect(dialog(target, 'Unpublish')).toBeNull()
    expect(PortalService.Unpublish).not.toHaveBeenCalled()
  })

  it('says a document without an id is not published', async () => {
    const { target } = await openPaper()
    listeners['menu:unpublish']({ data: null })
    await vi.waitFor(() => expect(target.querySelector('.toast')?.textContent).toBe('This document is not published.'))
    expect(PortalService.Unpublish).not.toHaveBeenCalled()
  })
})

// CodeMirror ignores accept and move keys for interactionDelay (75 ms)
// after the list opens, so a test waits that out the way a person would.
const listReady = () => new Promise((r) => setTimeout(r, 100))

describe('picking a cross-reference', () => {
  // jsdom's Range has no geometry; CodeMirror measures the selection with it.
  beforeEach(() => {
    Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
    Range.prototype.getBoundingClientRect = () => new DOMRect()
  })

  const DOC = '# Results\n\nSee \n\n$$\na = b\n$$\n'

  async function openAt(content: string, at: number) {
    const target = await openDoc(content)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: at } })
    return { target, view }
  }

  function nameField(target: HTMLElement) {
    return target.querySelector<HTMLInputElement>('input[placeholder="bayes"]')!
  }

  function typeName(target: HTMLElement, name: string) {
    const input = nameField(target)
    input.value = name
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }

  it('Insert → Cross-reference… lists the targets at the cursor', async () => {
    const { target, view } = await openAt(DOC, DOC.indexOf('See ') + 4)
    listeners['menu:insert-crossref']({ data: null })
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
    expect(document.querySelector('li.cm-crossref-option .cm-completionLabel')?.textContent).toBe('Unnamed equation')
  })

  it('Insert → Cross-reference… says so when there is nothing to refer to', async () => {
    const { target, view } = await openAt('# Results\n\nSee \n', 15)
    listeners['menu:insert-crossref']({ data: null })
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toBe(
        "There's nothing to refer to yet. Give a figure or table a caption, or add a display equation.",
      ),
    )
    expect(completionStatus(view.state)).toBeNull()
  })

  it('Insert → Cross-reference… in code says a reference cannot go there', async () => {
    const doc = '# Results\n\n```\ncode\n```\n\n![Yield](a.png)\n'
    const { target, view } = await openAt(doc, doc.indexOf('code'))
    listeners['menu:insert-crossref']({ data: null })
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toBe(
        "Cross-references can't go inside code, maths or frontmatter.",
      ),
    )
    expect(completionStatus(view.state)).toBeNull()
  })

  it('Insert → Cross-reference… in maths says a reference cannot go there', async () => {
    const doc = '# Results\n\nSee $x + y$ here.\n\n![Yield](a.png)\n'
    const { target } = await openAt(doc, doc.indexOf('+'))
    listeners['menu:insert-crossref']({ data: null })
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toBe(
        "Cross-references can't go inside code, maths or frontmatter.",
      ),
    )
  })

  it('does not say so when the menu is refused for another reason', async () => {
    const { target } = await openAt('# Results\n\nSee \n', 15)
    listeners['menu:insert-table']({ data: null })
    flushSync()
    listeners['menu:insert-crossref']({ data: null })
    await new Promise((r) => setTimeout(r, 50))
    expect(target.querySelector('.toast')?.textContent ?? '').not.toContain('nothing to refer to')
  })

  it('does nothing while the table builder is open', async () => {
    const { view } = await openAt(DOC, DOC.indexOf('See ') + 4)
    listeners['menu:insert-table']({ data: null })
    flushSync()
    listeners['menu:insert-crossref']({ data: null })
    await new Promise((r) => setTimeout(r, 50))
    expect(completionStatus(view.state)).toBeNull()
  })

  it('asks for a name before referring to an unnamed equation, and keeps asking until it is usable', async () => {
    const { target, view } = await openAt(DOC, DOC.indexOf('See ') + 4)
    listeners['menu:insert-crossref']({ data: null })
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
    await listReady()
    acceptCompletion(view)
    flushSync()
    const dialog = target.querySelector('dialog[aria-label="Name this equation"]')!
    expect(dialog.hasAttribute('open')).toBe(true)
    expect(dialog.textContent).toContain('Halmos writes {#eq:name} after the equation.')

    buttonByText(dialog as HTMLElement, 'Insert')!.click()
    flushSync()
    expect(dialog.textContent).toContain('Type a name.')

    typeName(target, 'a b')
    buttonByText(dialog as HTMLElement, 'Insert')!.click()
    flushSync()
    expect(dialog.textContent).toContain('Use letters, digits, - _ or . only, no spaces.')
    expect(dialog.hasAttribute('open')).toBe(true)

    typeName(target, 'bayes')
    buttonByText(dialog as HTMLElement, 'Insert')!.click()
    flushSync()
    expect(view.state.doc.toString()).toBe('# Results\n\nSee @eq:bayes\n\n$$\na = b\n$$ {#eq:bayes}\n')
    expect(dialog.hasAttribute('open')).toBe(false)
  })

  it('says so when another equation has the name', async () => {
    const doc = DOC + '\n$$\nc\n$$ {#eq:bayes}\n'
    const { target, view } = await openAt(doc, doc.indexOf('See ') + 4)
    listeners['menu:insert-crossref']({ data: null })
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
    // In document order: the unnamed equation, then the named one.
    const options = [...document.querySelectorAll('li.cm-crossref-option .cm-completionLabel')].map((e) => e.textContent)
    expect(options).toEqual(['Unnamed equation', 'Equation 1'])
    await listReady()
    acceptCompletion(view)
    flushSync()
    typeName(target, 'bayes')
    const dialog = target.querySelector('dialog[aria-label="Name this equation"]') as HTMLElement
    buttonByText(dialog, 'Insert')!.click()
    flushSync()
    expect(dialog.textContent).toContain('Another equation already has that name.')
  })

  it('Cancel leaves the document as it was', async () => {
    const { target, view } = await openAt(DOC, DOC.indexOf('See ') + 4)
    listeners['menu:insert-crossref']({ data: null })
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
    await listReady()
    acceptCompletion(view)
    flushSync()
    const dialog = target.querySelector('dialog[aria-label="Name this equation"]') as HTMLElement
    buttonByText(dialog, 'Cancel')!.click()
    flushSync()
    expect(dialog.hasAttribute('open')).toBe(false)
    expect(view.state.doc.toString()).toBe(DOC)
  })

  it('toasts and writes nothing when the equation went away while the name was asked', async () => {
    const { target, view } = await openAt(DOC, DOC.indexOf('See ') + 4)
    listeners['menu:insert-crossref']({ data: null })
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
    await listReady()
    acceptCompletion(view)
    flushSync()
    const eq = view.state.doc.toString().indexOf('a = b')
    view.dispatch({ changes: { from: eq, to: eq + 5, insert: 'c = d' } })
    typeName(target, 'bayes')
    const dialog = target.querySelector('dialog[aria-label="Name this equation"]') as HTMLElement
    buttonByText(dialog, 'Insert')!.click()
    flushSync()
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toBe('That equation moved, so no reference was added.'),
    )
    expect(view.state.doc.toString()).toBe('# Results\n\nSee \n\n$$\nc = d\n$$\n')
    expect(dialog.hasAttribute('open')).toBe(false)
  })

  it("refuses a reference on an unlabelled table's own caption line, and says so", async () => {
    const doc = '# Results\n\n| a |\n| --- |\n| 1 |\n\n: Crops, as @tbl:\n'
    const { target, view } = await openAt(doc, doc.length - 1)
    startCompletion(view)
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
    await listReady()
    acceptCompletion(view)
    flushSync()
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toBe("That reference is on the table's own line, so it wasn't added."),
    )
    expect(view.state.doc.toString()).toBe(doc)
    closeCompletion(view)
  })

  it('labels an unlabelled figure straight away when it is chosen', async () => {
    const doc = '# Results\n\nSee @fig:\n\n![Yield](a.png)\n'
    const { view } = await openAt(doc, doc.indexOf('@fig:') + 5)
    // Typing opens the list; here it is asked for directly.
    startCompletion(view)
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
    await listReady()
    acceptCompletion(view)
    flushSync()
    expect(view.state.doc.toString()).toBe('# Results\n\nSee @fig:yield\n\n![Yield](a.png){#fig:yield}\n')
    closeCompletion(view)
  })
})

describe('command palette', () => {
  // The recovery tests leave RecoverDraft offering a draft, whose dialog
  // would rightly keep the palette shut.
  beforeEach(() => {
    DocumentService.RecoverDraft.mockImplementation(async () => ({ found: false, content: '' }))
  })
  const TEXT = 'Some words here.\n\n# Results\n'
  const palette = (target: HTMLElement) => target.querySelector('.palette')
  const options = (target: HTMLElement) => [...target.querySelectorAll<HTMLElement>('.palette [role="option"]')]
  const togglePalette = () => {
    listeners['menu:command-palette']({ data: null })
    flushSync()
  }

  async function openWithSelection() {
    const target = await openDoc(TEXT)
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: 5, head: 10 } })
    togglePalette()
    await vi.waitFor(() => expect(options(target).length).toBeGreaterThan(0))
    return { target, view }
  }

  it('opens on menu:command-palette and closes when it is sent again', async () => {
    const { target } = await openWithSelection()
    expect(palette(target)).not.toBeNull()
    expect(CommandService.Commands).toHaveBeenCalledOnce()
    togglePalette()
    expect(palette(target)).toBeNull()
  })

  it('does not open over the New dialog or a builder', async () => {
    const target = await openDoc(TEXT)
    listeners['menu:new']({ data: null })
    flushSync()
    togglePalette()
    expect(palette(target)).toBeNull()
    buttonByText(target, 'Cancel')!.click()
    flushSync()

    listeners['menu:insert-chart']({ data: null })
    flushSync()
    expect(target.querySelector('.chart-builder')).not.toBeNull()
    togglePalette()
    expect(palette(target)).toBeNull()
  })

  it('does not open over the table builder', async () => {
    const target = await openDoc(TEXT)
    listeners['menu:insert-table']({ data: null })
    flushSync()
    togglePalette()
    expect(palette(target)).toBeNull()
  })

  it('gives the editor back its focus and selection before running a command', async () => {
    const { target, view } = await openWithSelection()
    expect(view.hasFocus).toBe(false)
    let seen: { focused: boolean; from: number; to: number; open: boolean } | null = null
    CommandService.RunCommand.mockImplementationOnce(async () => {
      const { from, to } = view.state.selection.main
      seen = { focused: view.hasFocus, from, to, open: palette(target) !== null }
      return true
    })
    options(target).find((o) => o.textContent?.includes('Insert: Table…'))!.click()
    flushSync()
    expect(CommandService.RunCommand).toHaveBeenCalledWith('Insert › Table…')
    expect(seen).toEqual({ focused: true, from: 5, to: 10, open: false })
  })

  it('returns focus to the editor with the selection unchanged on Esc', async () => {
    const { target, view } = await openWithSelection()
    const input = target.querySelector<HTMLInputElement>('.palette input')!
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    flushSync()
    expect(palette(target)).toBeNull()
    expect(view.hasFocus).toBe(true)
    expect(view.state.selection.main.from).toBe(5)
    expect(view.state.selection.main.to).toBe(10)
    expect(CommandService.RunCommand).not.toHaveBeenCalled()
  })

  it('closes for another menu command, which then acts on the restored selection', async () => {
    const { target, view } = await openWithSelection()
    listeners['menu:format']({ data: 'bold' })
    flushSync()
    expect(palette(target)).toBeNull()
    expect(view.state.doc.toString()).toBe('Some **words** here.\n\n# Results\n')
  })

  it('closes quietly when the command has gone since the list was read', async () => {
    const { target } = await openWithSelection()
    CommandService.RunCommand.mockResolvedValueOnce(false)
    options(target).find((o) => o.textContent?.includes('Format: Bold'))!.click()
    flushSync()
    await Promise.resolve()
    await Promise.resolve()
    flushSync()
    expect(palette(target)).toBeNull()
    expect(target.querySelector('.toast')).toBeNull()
  })

  it('opens on the welcome screen without the commands that need a document', async () => {
    recents.current = ['/papers/thesis.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    togglePalette()
    await vi.waitFor(() => expect(options(target).length).toBeGreaterThan(0))
    const texts = options(target).map((o) => o.querySelector('.palette-text')?.textContent)
    expect(texts).toEqual(['File: New…', 'View: Autosave'])
    expect(texts.some((t) => t?.startsWith('Insert:'))).toBe(false)
  })
})

describe('Getting Started', () => {
  const ENTRY = '/Users/ann/Documents/Halmos Tutorial/getting-started.md'
  const tutorialDialog = (t: HTMLElement) => t.querySelector<HTMLDialogElement>('dialog[aria-label="Getting Started"]')
  const isOpen = (d: HTMLDialogElement | null) => !!d && (d.open || d.hasAttribute('open'))

  async function start(target: HTMLElement) {
    listeners['menu:tutorial']({ data: null })
    flushSync()
    await vi.waitFor(() => expect(buttonByText(target, 'Start')?.disabled).toBe(false))
    buttonByText(target, 'Start')!.click()
  }

  it('menu:tutorial opens the dialog', async () => {
    recents.current = ['/tmp/paper.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    expect(isOpen(tutorialDialog(target))).toBe(false)
    listeners['menu:tutorial']({ data: null })
    flushSync()
    expect(isOpen(tutorialDialog(target))).toBe(true)
  })

  it('the start screen has a Getting Started button', async () => {
    recents.current = ['/tmp/paper.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    buttonByText(target.querySelector('.welcome')!, 'Getting Started')!.click()
    flushSync()
    expect(isOpen(tutorialDialog(target))).toBe(true)
  })

  it('opens the entry when Start finishes', async () => {
    recents.current = ['/tmp/paper.md']
    DocumentService.OpenPath.mockResolvedValueOnce({ path: ENTRY, content: '# Getting Started with Halmos\n' })
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    await start(target)
    await vi.waitFor(() => expect(DocumentService.OpenPath).toHaveBeenCalledWith(ENTRY))
    expect(isOpen(tutorialDialog(target))).toBe(false)
  })

  it('opens the entry through the dirty guard', async () => {
    const target = await openDoc('# Results\n\nJust prose.\n')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } })
    flushSync()
    DocumentService.OpenPath.mockClear()
    await start(target)
    await vi.waitFor(() =>
      expect(target.querySelector<HTMLDialogElement>('dialog[aria-label="Unsaved changes"]')!.open).toBe(true),
    )
    expect(DocumentService.OpenPath).not.toHaveBeenCalled()
  })

  it('says when the bundled copy was used because the app is old', async () => {
    recents.current = ['/tmp/paper.md']
    TutorialService.Create.mockResolvedValueOnce({ entry: ENTRY, bundled: true, needsUpdate: true })
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    await start(target)
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toContain(
        'This is the tutorial that came with Halmos. An update brings the latest.',
      ),
    )
  })

  it('does not open over the New dialog', async () => {
    recents.current = ['/tmp/paper.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    listeners['menu:new']({ data: null })
    flushSync()
    listeners['menu:tutorial']({ data: null })
    flushSync()
    expect(isOpen(tutorialDialog(target))).toBe(false)
  })

  it('a first launch points at Getting Started', async () => {
    recents.current = []
    const { target } = mountApp()
    await vi.waitFor(() =>
      expect(target.querySelector('.toast')?.textContent).toContain(
        'New to Halmos? Help → Getting Started walks you through it.',
      ),
    )
  })

  it('a launch with recent files does not', async () => {
    recents.current = ['/tmp/paper.md']
    const { target } = mountApp()
    await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
    await new Promise((r) => setTimeout(r, 20))
    expect(target.querySelector('.toast')?.textContent ?? '').not.toContain('New to Halmos?')
  })
})

describe('AI mode', () => {
  const PROSE = '# Results\n\nJust prose.\n'
  const CHART = '# Results\n\n```vega-lite\n{"data": {"values": [{"a": 1}]}, "mark": "line", "encoding": {"x": {"field": "a", "type": "quantitative"}, "y": {"field": "a", "type": "quantitative"}}}\n```\n'
  const TABLE = '# Results\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n'

  // What Go holds. The mocks below read and write it as AIKeyService and
  // SettingsService do.
  let go = { ...NO_AI }

  beforeEach(() => {
    go = { ...NO_AI, available: true, builders: ['chart', 'table'] }
    DocumentService.RecoverDraft.mockImplementation(async () => ({ found: false, content: '' }))
    AIKeyService.State.mockImplementation(async () => ({ ...go }))
    AIKeyService.CheckAndSaveKey.mockImplementation(async (provider) => {
      go = { ...go, provider, hasKey: true, problem: '' }
      return ''
    })
    AIKeyService.RemoveKey.mockImplementation(async () => {
      go = { ...go, provider: '', hasKey: false }
      settings.current = { ...settings.current, aiMode: 'unasked' }
      return ''
    })
    SettingsService.ChangeSettings.mockImplementation(async (_base, next) => {
      settings.current = { ...next }
    })
  })
  afterEach(() => {
    AIKeyService.State.mockImplementation(async () => ({ ...NO_AI }))
    AIKeyService.CheckAndSaveKey.mockImplementation(async () => '')
    AIKeyService.RemoveKey.mockImplementation(async () => '')
    SettingsService.ChangeSettings.mockImplementation(async () => {})
  })

  /** Every mocked call has answered and what it changed is on screen. */
  async function settled() {
    await new Promise((resolve) => setTimeout(resolve, 0))
    flushSync()
  }
  async function start(doc = PROSE, aiMode = 'unasked') {
    settings.current = { ...DEFAULT_SETTINGS, aiMode }
    const target = await openDoc(doc)
    await settled()
    return target
  }
  const send = (name: string, data: unknown = null) => {
    listeners[name]({ data })
    flushSync()
  }
  const withKey = (provider = 'anthropic') => {
    go = { ...go, provider, hasKey: true }
  }
  /** The dialogs that are open, by accessible name, the builders included. */
  const open = (target: HTMLElement) =>
    [...target.querySelectorAll('dialog[open]')].map((d) => d.getAttribute('aria-label'))
  const dialog = (target: HTMLElement, label: string) =>
    target.querySelector<HTMLDialogElement>(`dialog[aria-label="${label}"][open]`)!
  const keyDialog = (target: HTMLElement) => target.querySelector('#ai-key')?.closest('dialog') ?? null
  const chart = (target: HTMLElement) => target.querySelector<HTMLElement>('.chart-builder')!
  const table = (target: HTMLElement) => target.querySelector<HTMLElement>('.table-builder')!
  /** The builder's AI button: its text, and whether it is pressed. */
  const button = (builder: HTMLElement) => {
    const b = builder.querySelector('.dialog-head button')
    return b && [b.textContent?.trim(), b.getAttribute('aria-pressed')]
  }
  const press = (root: HTMLElement, text: string) => {
    buttonByText(root, text)!.click()
    flushSync()
  }
  const paste = (target: HTMLElement) => {
    const box = target.querySelector<HTMLTextAreaElement>('#chart-paste')!
    box.value = 'dose,response\n0,1\n5,2\n'
    box.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }
  const pasted = (target: HTMLElement) => target.querySelector<HTMLTextAreaElement>('#chart-paste')!.value
  const typeKey = (target: HTMLElement) => {
    const field = target.querySelector<HTMLInputElement>('#ai-key')!
    field.value = 'made-up'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }
  const saveKey = async (target: HTMLElement) => {
    typeKey(target)
    press(target, 'Check and Save')
    await settled()
  }
  const esc = (d: Element) => {
    d.dispatchEvent(new Event('cancel', { cancelable: true }))
    flushSync()
  }
  const provider = (target: HTMLElement, id: string) => target.querySelector<HTMLSelectElement>(id)!
  const savedModes = () => SettingsService.ChangeSettings.mock.calls.map(([, next]) => next.aiMode)

  it('shows no button and opens nothing from the menu when the build has no AI mode', async () => {
    go = { ...go, available: false, provider: 'anthropic', hasKey: true }
    const target = await start(PROSE, 'on')
    send('menu:ai-mode')
    expect(open(target)).toEqual([])
    send('menu:insert-chart')
    expect(button(chart(target))).toBeNull()
    esc(chart(target))
    send('menu:insert-table')
    expect(button(table(target))).toBeNull()
  })

  it('shows the button only in a builder that has AI help', async () => {
    go = { ...go, builders: ['chart'], provider: 'anthropic', hasKey: true }
    const target = await start(PROSE, 'on')
    send('menu:insert-chart')
    expect(button(chart(target))).toEqual(['AI Mode', 'true'])
    esc(chart(target))
    send('menu:insert-table')
    expect(button(table(target))).toBeNull()
  })

  it('takes a null list of builders as none', async () => {
    go = { ...go, builders: null }
    const target = await start()
    send('menu:insert-chart')
    expect(button(chart(target))).toBeNull()
  })

  it.each([
    ['Always Use AI Mode', 'on'],
    ['Just This Time', 'off'],
  ])('enables AI mode from the builder: %s', async (answer, aiMode) => {
    const target = await start()
    send('menu:insert-chart')
    paste(target)
    expect(button(chart(target))).toEqual(['Enable AI Mode…', null])
    press(chart(target), 'Enable AI Mode…')
    expect(open(target)).toEqual(['Insert chart', 'Enable AI mode'])
    await saveKey(target)
    expect(AIKeyService.CheckAndSaveKey).toHaveBeenCalledExactlyOnceWith('anthropic', 'made-up')
    expect(open(target)).toEqual(['Insert chart', 'Use AI mode by default?'])
    expect(dialog(target, 'Use AI mode by default?').textContent).toContain('Insert chart and Insert table can open')
    press(target, answer)
    await settled()
    expect(open(target)).toEqual(['Insert chart'])
    expect(savedModes()).toEqual([aiMode])
    expect(button(chart(target))).toEqual(['AI Mode', 'true'])
    expect(pasted(target)).toBe('dose,response\n0,1\n5,2\n')
  })

  it.each(['on', 'off'])('goes straight back to the builder when the default is already %s', async (aiMode) => {
    const target = await start(PROSE, aiMode)
    send('menu:insert-table')
    press(table(target), 'Enable AI Mode…')
    await saveKey(target)
    expect(open(target)).toEqual(['Insert table'])
    expect(button(table(target))).toEqual(['AI Mode', 'true'])
    expect(SettingsService.ChangeSettings).not.toHaveBeenCalled()
  })

  it('says so when the default cannot be saved, and asks again next time', async () => {
    SettingsService.ChangeSettings.mockRejectedValueOnce(new Error('disk full'))
    const target = await start()
    send('menu:insert-chart')
    press(chart(target), 'Enable AI Mode…')
    await saveKey(target)
    press(target, 'Always Use AI Mode')
    await settled()
    expect(target.querySelector('.toast')?.textContent).toContain('disk full')
    expect(button(chart(target))).toEqual(['AI Mode', 'true'])
    esc(chart(target))
    send('menu:insert-chart')
    expect(button(chart(target))).toEqual(['AI Mode', 'false'])
  })

  it.each([
    ['menu:insert-chart', CHART, '"mark"', 'Edit chart'],
    ['menu:insert-table', TABLE, '| 1', 'Edit table'],
  ])('%s: Insert follows the default and Edit opens with AI mode off', async (event, doc, inside, title) => {
    withKey()
    const target = await start(doc, 'on')
    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    const builder = () => target.querySelector<HTMLElement>('.chart-builder, .table-builder')!
    view.dispatch({ selection: { anchor: 0 } })
    send(event)
    expect(button(builder())).toEqual(['AI Mode', 'true'])
    esc(builder())
    view.dispatch({ selection: { anchor: doc.indexOf(inside) } })
    send(event)
    expect(builder().getAttribute('aria-label')).toBe(title)
    expect(button(builder())).toEqual(['AI Mode', 'false'])
  })

  it('counts a default of on as off without a key', async () => {
    const target = await start(PROSE, 'on')
    send('menu:insert-chart')
    expect(button(chart(target))).toEqual(['Enable AI Mode…', null])
    // A key added from the menu does not turn this opening on either.
    send('menu:ai-mode')
    await saveKey(target)
    press(target, 'Done')
    expect(button(chart(target))).toEqual(['AI Mode', 'false'])
  })

  it('toggles this opening only', async () => {
    withKey()
    const target = await start(PROSE, 'on')
    send('menu:insert-chart')
    press(chart(target), 'AI Mode')
    expect(button(chart(target))).toEqual(['AI Mode', 'false'])
    esc(chart(target))
    send('menu:insert-chart')
    expect(button(chart(target))).toEqual(['AI Mode', 'true'])
    expect(SettingsService.ChangeSettings).not.toHaveBeenCalled()
  })

  it('Esc in the key dialog closes only that dialog', async () => {
    const target = await start()
    send('menu:insert-chart')
    paste(target)
    press(chart(target), 'Enable AI Mode…')
    esc(keyDialog(target)!)
    await settled()
    expect(open(target)).toEqual(['Insert chart'])
    expect(button(chart(target))).toEqual(['Enable AI Mode…', null])
    expect(pasted(target)).toContain('dose')
  })

  // Go can have saved the key just before the cancel reached it.
  it('shows a key that was saved just before Cancel', async () => {
    const target = await start()
    send('menu:insert-chart')
    press(chart(target), 'Enable AI Mode…')
    AIKeyService.CheckAndSaveKey.mockImplementationOnce(() => new Promise(() => {}))
    AIKeyService.CancelCheck.mockImplementation(async () => withKey())
    typeKey(target)
    press(target, 'Check and Save')
    press(keyDialog(target)!, 'Cancel')
    await settled()
    AIKeyService.CancelCheck.mockImplementation(async () => {})
    expect(open(target)).toEqual(['Insert chart'])
    expect(button(chart(target))).toEqual(['AI Mode', 'false'])
  })

  it('from the menu, asks for a key and then shows the AI mode dialog', async () => {
    const target = await start()
    send('menu:ai-mode')
    expect(open(target)).toEqual(['Enable AI mode'])
    await saveKey(target)
    expect(open(target)).toEqual(['AI mode'])
    expect(savedModes()).toEqual(['off'])
    const box = target.querySelector<HTMLInputElement>('.ai-check input')!
    expect(box.checked).toBe(false)
    box.click()
    await settled()
    expect(savedModes()).toEqual(['off', 'on'])
    expect(box.checked).toBe(true)
    press(target, 'Done')
    expect(open(target)).toEqual([])
  })

  it('leaves the question unasked while no builder has AI help', async () => {
    go = { ...go, builders: [] }
    const target = await start()
    send('menu:ai-mode')
    await saveKey(target)
    expect(open(target)).toEqual(['AI mode'])
    expect(target.querySelector('.ai-check')).toBeNull()
    expect(SettingsService.ChangeSettings).not.toHaveBeenCalled()
  })

  it('Cancel in the key dialog from the menu closes everything without a key', async () => {
    const target = await start()
    send('menu:ai-mode')
    press(keyDialog(target)!, 'Cancel')
    await settled()
    expect(open(target)).toEqual([])
  })

  it('Replace, then Cancel, returns to the stored provider', async () => {
    withKey('google')
    const target = await start(PROSE, 'off')
    send('menu:ai-mode')
    expect(open(target)).toEqual(['AI mode'])
    press(target, 'Replace')
    expect(provider(target, '#ai-provider').value).toBe('google')
    press(keyDialog(target)!, 'Cancel')
    await settled()
    expect(open(target)).toEqual(['AI mode'])
    expect(provider(target, '#ai-mode-provider').value).toBe('google')

    const list = provider(target, '#ai-mode-provider')
    list.value = 'openai'
    list.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
    expect(provider(target, '#ai-provider').value).toBe('openai')
    await saveKey(target)
    expect(provider(target, '#ai-mode-provider').value).toBe('openai')
  })

  it('replaces the key over a builder, whose AI mode stays on', async () => {
    withKey()
    const target = await start(PROSE, 'on')
    send('menu:insert-chart')
    paste(target)
    send('menu:ai-mode')
    expect(open(target)).toEqual(['Insert chart', 'AI mode'])
    press(target, 'Replace')
    await saveKey(target)
    press(target, 'Done')
    expect(open(target)).toEqual(['Insert chart'])
    expect(button(chart(target))).toEqual(['AI Mode', 'true'])
    expect(pasted(target)).toContain('dose')
  })

  it('does nothing from the menu while another dialog is open', async () => {
    withKey()
    const target = await start()
    send('menu:account')
    send('menu:ai-mode')
    expect(open(target)).toEqual(['Halmos account'])
    await settled()
    press(dialog(target, 'Halmos account'), 'Done')

    const view = EditorView.findFromDOM(target.querySelector('.cm-editor')!)!
    view.dispatch({ changes: { from: 0, insert: 'x' } })
    flushSync()
    send('close:confirm', 'close')
    send('menu:ai-mode')
    expect(open(target)).toEqual(['Unsaved changes'])
  })

  it('removes the key over a builder in AI mode', async () => {
    withKey('google')
    const target = await start(PROSE, 'on')
    send('menu:insert-chart')
    paste(target)
    send('menu:ai-mode')
    press(target, 'Remove Key')
    await settled()
    expect(open(target)).toEqual(['Insert chart'])
    expect(button(chart(target))).toEqual(['Enable AI Mode…', null])
    expect(pasted(target)).toContain('dose')
    expect(target.querySelector('.toast')?.textContent).toBe(
      'Key removed from this Mac. To cancel it, delete it at Google.',
    )
    // The default went with it, so the question comes again.
    press(chart(target), 'Enable AI Mode…')
    await saveKey(target)
    expect(open(target)).toEqual(['Insert chart', 'Use AI mode by default?'])
  })

  it('names Anthropic when its key is removed', async () => {
    withKey()
    const target = await start()
    send('menu:ai-mode')
    press(target, 'Remove Key')
    await settled()
    expect(target.querySelector('.toast')?.textContent).toBe(
      'Key removed from this Mac. To cancel it, delete it at Anthropic.',
    )
  })

  it('keeps the dialog open and says so when the key cannot be removed', async () => {
    withKey()
    AIKeyService.RemoveKey.mockImplementation(async () => 'keychain_delete')
    const target = await start(PROSE, 'on')
    send('menu:insert-chart')
    send('menu:ai-mode')
    press(target, 'Remove Key')
    await settled()
    expect(dialog(target, 'AI mode').querySelector('[role="alert"]')?.textContent).toBe(
      'Could not remove the key from the Keychain.',
    )
    expect(button(chart(target))).toEqual(['AI Mode', 'true'])
    expect(target.querySelector('.toast')).toBeNull()
  })

  it.each(['builder', 'menu'])('says when the stored key could not be read, from the %s', async (from) => {
    go = { ...go, problem: 'keychain_read' }
    const target = await start()
    if (from === 'builder') {
      send('menu:insert-chart')
      press(chart(target), 'Enable AI Mode…')
    } else send('menu:ai-mode')
    expect(keyDialog(target)!.textContent).toContain('Could not read the key from the Keychain. Enter it again.')
  })

  it('opens without AI mode when the state cannot be read', async () => {
    AIKeyService.State.mockImplementation(async () => {
      throw new Error('no answer')
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const target = await start()
    send('menu:insert-chart')
    expect(button(chart(target))).toBeNull()
    esc(chart(target))
    send('menu:insert-table')
    expect(button(table(target))).toBeNull()
    expect(warn).toHaveBeenCalledWith('AIKeyService.State:', expect.any(Error))
    warn.mockRestore()
  })

  it('a quit over the key dialog asks about the chart, and Discard closes both', async () => {
    const target = await start()
    send('menu:insert-chart')
    press(chart(target), 'Enable AI Mode…')
    send('close:confirm', 'quit')
    expect(open(target)).toEqual(['Insert chart', 'Enable AI mode', 'Discard chart'])
    expect(AIKeyService.CancelCheck).not.toHaveBeenCalled()
    press(dialog(target, 'Discard chart'), 'Discard')
    expect(open(target)).toEqual([])
    expect(AIKeyService.CancelCheck).toHaveBeenCalled()
    await vi.waitFor(() => expect(DocumentService.Quit).toHaveBeenCalled())
  })

  // The check can finish while "Discard the chart?" waits for an answer.
  it('holds the question about the default behind Discard the chart?', async () => {
    const target = await start()
    send('menu:insert-chart')
    press(chart(target), 'Enable AI Mode…')
    let accept = () => {}
    AIKeyService.CheckAndSaveKey.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          accept = () => {
            withKey()
            resolve('')
          }
        }),
    )
    typeKey(target)
    press(target, 'Check and Save')
    send('close:confirm', 'quit')
    accept()
    await settled()
    expect(open(target)).toEqual(['Insert chart', 'Discard chart'])
    press(target, 'Keep Editing')
    expect(open(target)).toEqual(['Insert chart', 'Use AI mode by default?'])
  })

  // Publish… is not modal: the builders open while it is up, so the question
  // has to come too, or it would wait, unseen, and keep the builders shut.
  it.each([
    ['menu:insert-chart', 'Insert chart'],
    ['menu:insert-table', 'Insert table'],
  ])('%s: asks about the default with the Publish dialog open', async (event, title) => {
    const target = await start()
    send('menu:publish')
    await vi.waitFor(() => expect(open(target)).toEqual(['Publish']))
    send('menu:ai-mode')
    expect(open(target)).toEqual(['Publish'])
    send(event)
    press(dialog(target, title), 'Enable AI Mode…')
    await saveKey(target)
    expect(open(target)).toContain('Use AI mode by default?')
    press(target, 'Always Use AI Mode')
    await settled()
    expect(savedModes()).toEqual(['on'])
    expect(button(dialog(target, title))).toEqual(['AI Mode', 'true'])
    esc(dialog(target, title))
    expect(open(target)).toEqual(['Publish'])
    send(event)
    expect(open(target)).toContain(title)
  })

  /** Holds the next call of a mock until `answer` is called. */
  function hold<T>(mock: { mockImplementationOnce: (fn: () => Promise<T>) => unknown }) {
    let answer!: (value: T) => void
    let fail!: (err: Error) => void
    const held = new Promise<T>((resolve, reject) => {
      answer = resolve
      fail = reject
    })
    mock.mockImplementationOnce(() => held)
    return { answer, fail }
  }

  // The launch reads can end after the first builder is open, in either order.
  it.each([
    ['the key', ['settings', 'state']],
    ['the settings', ['state', 'settings']],
  ])('applies the default to an open Insert when %s is read last', async (_last, order) => {
    withKey()
    const late = {
      state: hold(AIKeyService.State),
      settings: hold(SettingsService.Settings),
    }
    const target = await start()
    send('menu:insert-chart')
    const read = async (which: string) => {
      if (which === 'state') late.state.answer({ ...go })
      else late.settings.answer({ ...DEFAULT_SETTINGS, aiMode: 'on' })
      await settled()
    }
    await read(order[0])
    expect(button(chart(target))).not.toEqual(['AI Mode', 'true'])
    await read(order[1])
    expect(button(chart(target))).toEqual(['AI Mode', 'true'])
  })

  it('a late default does not undo the button, nor reach Edit', async () => {
    withKey()
    const settle = async () => {
      late.answer({ ...DEFAULT_SETTINGS, aiMode: 'on' })
      await settled()
    }
    let late = hold(SettingsService.Settings)
    const target = await start()
    send('menu:insert-chart')
    press(chart(target), 'AI Mode')
    press(chart(target), 'AI Mode')
    await settle()
    expect(button(chart(target))).toEqual(['AI Mode', 'false'])
    unmount(mounted!)
    mounted = undefined
    document.body.innerHTML = ''

    late = hold(SettingsService.Settings)
    const edited = await start(CHART)
    const view = EditorView.findFromDOM(edited.querySelector('.cm-editor')!)!
    view.dispatch({ selection: { anchor: CHART.indexOf('"mark"') } })
    send('menu:insert-chart')
    await settle()
    expect(chart(edited).getAttribute('aria-label')).toBe('Edit chart')
    expect(button(chart(edited))).toEqual(['AI Mode', 'false'])
  })

  it('a default changed over a builder leaves this opening alone', async () => {
    withKey()
    const target = await start(PROSE, 'off')
    send('menu:insert-chart')
    send('menu:ai-mode')
    target.querySelector<HTMLInputElement>('.ai-check input')!.click()
    await settled()
    send('settings:changed')
    await settled()
    press(target, 'Done')
    expect(button(chart(target))).toEqual(['AI Mode', 'false'])
  })

  it('says that a removal failed when the dialog has gone', async () => {
    withKey()
    const target = await start()
    send('menu:ai-mode')
    const removal = hold(AIKeyService.RemoveKey)
    press(target, 'Remove Key')
    press(target, 'Done')
    removal.answer('keychain_delete')
    await settled()
    expect(open(target)).toEqual([])
    expect(target.querySelector('.toast')?.textContent).toBe('Could not remove the key from the Keychain.')
  })

  it.each(['builder', 'menu'])('asks again when a key just saved cannot be read, from the %s', async (from) => {
    const target = await start()
    if (from === 'builder') {
      send('menu:insert-chart')
      press(chart(target), 'Enable AI Mode…')
    } else send('menu:ai-mode')
    AIKeyService.State.mockImplementationOnce(async () => ({ ...go, provider: '', hasKey: false, problem: 'keychain_read' }))
    const list = provider(target, '#ai-provider')
    list.value = 'openai'
    list.dispatchEvent(new Event('change', { bubbles: true }))
    await saveKey(target)
    expect(keyDialog(target)!.textContent).toContain('Could not read the key from the Keychain. Enter it again.')
    expect(provider(target, '#ai-provider').value).toBe('openai')
    // It is a fresh dialog, and works.
    await saveKey(target)
    expect(keyDialog(target)).toBeNull()
    expect(open(target)).toContain(from === 'builder' ? 'Use AI mode by default?' : 'AI mode')
  })

  // Go has said the key is saved; not hearing the state changes nothing.
  it('takes a saved key as stored when the state cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const target = await start()
    send('menu:insert-chart')
    press(chart(target), 'Enable AI Mode…')
    AIKeyService.State.mockImplementationOnce(async () => {
      throw new Error('no answer')
    })
    await saveKey(target)
    press(target, 'Just This Time')
    expect(button(chart(target))).toEqual(['AI Mode', 'true'])
    expect(warn).toHaveBeenCalledWith('AIKeyService.State:', expect.any(Error))
    warn.mockRestore()
  })

  it('ignores a read that ends after a later one', async () => {
    const target = await start()
    send('menu:insert-chart')
    press(chart(target), 'Enable AI Mode…')
    const early = hold(AIKeyService.State)
    const before = { ...go }
    press(keyDialog(target)!, 'Cancel')
    await settled()
    press(chart(target), 'Enable AI Mode…')
    await saveKey(target)
    press(target, 'Just This Time')
    expect(button(chart(target))).toEqual(['AI Mode', 'true'])
    early.answer(before)
    await settled()
    expect(button(chart(target))).toEqual(['AI Mode', 'true'])
  })

  // jsdom has no popovers, nor a top layer: what can be checked is that each
  // toast is raised, after the dialogs that were open before it.
  describe('messages over a dialog', () => {
    const calls: string[] = []
    beforeEach(() => {
      calls.length = 0
      const record = (name: string) =>
        function (this: HTMLElement) {
          calls.push(`${name} ${this.className}: ${this.textContent}`)
        }
      Object.assign(HTMLElement.prototype, { showPopover: record('show'), hidePopover: record('hide') })
    })
    afterEach(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'showPopover')
      Reflect.deleteProperty(HTMLElement.prototype, 'hidePopover')
    })
    const shown = () => calls.filter((c) => c.startsWith('show'))

    it('raises a toast over a builder, and the same one again', async () => {
      withKey()
      const target = await start()
      send('menu:insert-chart')
      send('menu:ai-mode')
      SettingsService.ChangeSettings.mockRejectedValueOnce(new Error('disk full')).mockRejectedValueOnce(new Error('disk full'))
      const box = target.querySelector<HTMLInputElement>('.ai-check input')!
      const message = 'show toast: Could not save the AI mode setting: Error: disk full'
      box.click()
      await settled()
      expect(target.querySelector('.toast')!.getAttribute('popover')).toBe('manual')
      expect(target.querySelector('.toast')!.getAttribute('role')).toBe('status')
      expect(shown()).toEqual([message])
      box.click()
      await settled()
      expect(shown()).toEqual([message, message])
      // Hidden first: showing one that is already up would not move it.
      expect(calls.at(-2)).toMatch(/^hide/)
      press(target, 'Remove Key')
      await settled()
      expect(shown().at(-1)).toBe('show toast: Key removed from this Mac. To cancel it, delete it at Anthropic.')
    })

    // With popover="manual" a toast that was never shown is display: none.
    it.each(['showPopover', 'hidePopover'])('shows a toast without a popover when %s throws', async (method) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const target = await start()
      const working = Reflect.get(HTMLElement.prototype, method)
      Reflect.set(HTMLElement.prototype, method, () => {
        throw new Error('InvalidStateError')
      })
      expect(() => send('menu:unpublish')).not.toThrow()
      const el = target.querySelector('.toast')!
      expect(el.textContent).toBe('This document is not published.')
      expect(el.hasAttribute('popover')).toBe(false)
      expect(shown()).toEqual([])
      expect(warn).toHaveBeenCalledWith('showPopover:', expect.any(Error))
      warn.mockRestore()
      // The next one, in the same element, is raised as usual.
      Reflect.set(HTMLElement.prototype, method, working)
      send('menu:unpublish')
      expect(target.querySelector('.toast')).toBe(el)
      expect(el.getAttribute('popover')).toBe('manual')
      expect(shown()).toEqual(['show toast: This document is not published.'])
    })

    it('keeps a toast that is up when a dialog opens', async () => {
      const target = await start()
      send('menu:unpublish')
      expect(shown()).toHaveLength(1)
      const el = target.querySelector('.toast')
      expect(el).not.toBeNull()
      send('menu:insert-chart')
      expect(target.querySelector('.toast')).toBe(el)
      expect(calls.filter((c) => c.startsWith('hide')).length).toBeLessThanOrEqual(1)
    })
  })

  it('closes with the document', async () => {
    const target = await start()
    send('menu:ai-mode')
    send('document:closed')
    await settled()
    expect(open(target)).not.toContain('Enable AI mode')
    expect(AIKeyService.CancelCheck).toHaveBeenCalled()
  })

  it('no builder opens over an AI dialog', async () => {
    const target = await start()
    send('menu:ai-mode')
    send('menu:insert-chart')
    send('menu:insert-table')
    expect(open(target)).toEqual(['Enable AI mode'])
  })

  it('replaces Acknowledgements when opened from the menu', async () => {
    const target = await start()
    send('menu:acknowledgements')
    expect(open(target)).toEqual(['Acknowledgements'])
    send('menu:ai-mode')
    expect(open(target)).toEqual(['Enable AI mode'])
  })

  // ⇧⌘P is not a command that closes Acknowledgements, and the palette would
  // open behind it.
  it('keeps the command palette shut while Acknowledgements is open', async () => {
    const target = await start()
    send('menu:acknowledgements')
    send('menu:command-palette')
    expect(target.querySelector('.palette')).toBeNull()
    expect(open(target)).toEqual(['Acknowledgements'])
  })

  it('waits behind Acknowledgements when a key check ends under it', async () => {
    const target = await start()
    send('menu:ai-mode')
    const check = hold<string>(AIKeyService.CheckAndSaveKey)
    typeKey(target)
    press(target, 'Check and Save')
    send('menu:acknowledgements')
    withKey()
    check.answer('')
    await settled()
    expect(open(target)).toEqual(['Acknowledgements'])
    dialog(target, 'Acknowledgements').dispatchEvent(new Event('cancel', { cancelable: true }))
    flushSync()
    expect(open(target)).toEqual(['AI mode'])
  })

  // The state is read again between the save and the dialog closing.
  it('Esc and Cancel after the key is saved lose nothing', async () => {
    const target = await start()
    send('menu:insert-chart')
    paste(target)
    press(chart(target), 'Enable AI Mode…')
    const state = hold(AIKeyService.State)
    await saveKey(target)
    expect(open(target)).toEqual(['Insert chart', 'Enable AI mode'])
    press(keyDialog(target)!, 'Cancel')
    esc(keyDialog(target)!)
    expect(open(target)).toEqual(['Insert chart', 'Enable AI mode'])
    state.answer({ ...go })
    await settled()
    expect(open(target)).toEqual(['Insert chart', 'Use AI mode by default?'])
    expect(button(chart(target))).toEqual(['AI Mode', 'true'])
    expect(pasted(target)).toContain('dose,response')
    expect(AIKeyService.CancelCheck).not.toHaveBeenCalled()
  })

  it('keeps the command palette shut while an AI dialog is open', async () => {
    withKey()
    const target = await start()
    send('menu:ai-mode')
    send('menu:command-palette')
    expect(target.querySelector('.palette')).toBeNull()
    press(target, 'Done')
    send('menu:command-palette')
    expect(target.querySelector('.palette')).not.toBeNull()
  })
})

describe('insert equation', () => {
  const HEAT = '\\frac{\\partial u}{\\partial t} = \\alpha \\nabla^2 u'
  const DOC = '# Results\n\nThe rod cools.\n\nIt is thin.\n\n## Next\n\nLater text.\n'
  const CHANGED = 'The document changed while this window was open. Copy the LaTeX and insert it by hand.'
  const REFUSED = 'Anthropic did not accept this key. Check that you copied all of it.'
  const KEY_CHANGED = 'The key was changed. Try again.'
  const RESTRICTED =
    'Anthropic accepted this key but refused the request. If the key is restricted, it must also be allowed to generate text.'
  const IN_TEXT = 'Put the cursor in the text to insert an equation.'

  // What Go holds, as in 'AI mode' above, but with no builder that has AI help.
  let go = { ...NO_AI }
  beforeEach(() => {
    go = { ...NO_AI, available: true, provider: 'anthropic', hasKey: true }
    DocumentService.RecoverDraft.mockImplementation(async () => ({ found: false, content: '' }))
    AIKeyService.State.mockImplementation(async () => ({ ...go }))
    AIKeyService.CheckAndSaveKey.mockImplementation(async (provider) => {
      go = { ...go, provider, hasKey: true, problem: '' }
      return ''
    })
    EquationService.Ask.mockImplementation(async () => answer())
  })
  afterEach(() => {
    AIKeyService.State.mockImplementation(async () => ({ ...NO_AI }))
    AIKeyService.CheckAndSaveKey.mockImplementation(async () => '')
  })

  const answer = (extra: Record<string, unknown> = {}) => ({
    code: '', provider: 'anthropic', model: 'asked-for', answeredBy: 'answered', found: true, message: '',
    forms: [{ latex: HEAT, summary: 'The heat equation.', symbols: [], changed: '' }], ...extra,
  })
  async function settled() {
    await new Promise((resolve) => setTimeout(resolve, 0))
    flushSync()
  }
  const send = async (name: string, data: unknown = null) => {
    listeners[name]({ data })
    flushSync()
    await settled()
  }
  const view = (target: HTMLElement) => EditorView.findFromDOM(target.querySelector('.editor-pane .cm-editor')!)!
  const text = (target: HTMLElement) => view(target).state.doc.toString()
  async function start(doc = DOC, cursor = doc.indexOf('It is') + 'It is thin.'.length) {
    const target = await openDoc(doc)
    view(target).dispatch({ selection: { anchor: cursor } })
    await settled()
    return target
  }
  /** Opens the window from the menu, with the cursor after "It is thin.". */
  async function startOpen(doc?: string, cursor?: number) {
    const target = await start(doc, cursor)
    await send('menu:insert-equation')
    return target
  }
  const open = (target: HTMLElement) =>
    [...target.querySelectorAll('dialog[open]')].map((d) => d.getAttribute('aria-label'))
  const dialog = (target: HTMLElement, label: string) =>
    target.querySelector<HTMLDialogElement>(`dialog[aria-label="${label}"][open]`)!
  const keyDialog = (target: HTMLElement) => target.querySelector('#ai-key')?.closest('dialog') as HTMLDialogElement
  const box = (target: HTMLElement) => target.querySelector<HTMLTextAreaElement>('#equation-description')!
  const toastText = (target: HTMLElement) => target.querySelector('.toast')?.textContent ?? ''
  const press = async (root: HTMLElement, label: string) => {
    buttonByText(root, label)!.click()
    await settled()
  }
  const esc = async (d: Element) => {
    d.dispatchEvent(new Event('cancel', { cancelable: true }))
    await settled()
  }
  const fill = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }
  const saveKey = async (target: HTMLElement) => {
    fill(target.querySelector<HTMLInputElement>('#ai-key')!, 'made-up')
    await press(keyDialog(target), 'Check and Save')
  }
  /** Types a description and gets the equation. */
  const show = async (target: HTMLElement) => {
    fill(box(target), 'heat equation')
    await press(target, 'Show Equation')
  }
  const paragraph = async (target: HTMLElement) => {
    const tick = target.querySelector<HTMLInputElement>('.equation-paragraph input')!
    if (tick.disabled) return null
    tick.click()
    flushSync()
    return target.querySelector('.equation-context p')!.textContent
  }

  describe('opening', () => {
    it('opens on the paragraph above, with the provider and the record', async () => {
      go = { ...go, provider: 'openai' }
      const target = await startOpen()
      expect(open(target)).toEqual(['Insert Equation'])
      expect(target.textContent).toContain('Your description is sent to OpenAI.')
      expect(await paragraph(target)).toBe('It is thin.')
      await show(target)
      expect(target.textContent).toContain('When you insert it, Halmos records this in paper.ai.json')
    })

    it.each([
      ['a paragraph, reads it', 'It is thin.', 'It is thin.', 'Results'],
      ['a heading, has no paragraph', '## Next', null, 'Next'],
      // A block, which goes above that line.
      ['an image, reads what is above it', '![A rod](rod.png)', 'It is thin.', 'Results'],
    ])('at the start of %s', async (_what, line, context, section) => {
      const doc = DOC.replace('## Next', '![A rod](rod.png)\n\n## Next')
      const target = await startOpen(doc, doc.indexOf(line))
      expect(await paragraph(target)).toBe(context)
      await show(target)
      await press(target, 'Insert')
      expect(EquationService.Inserted.mock.calls[0][0]).toMatchObject({ section, context: context ?? '' })
    })

    it('does nothing in a build without AI mode', async () => {
      go = { ...go, available: false }
      const target = await startOpen('```\nResults\n```\n', 5)
      expect(open(target)).toEqual([])
      expect(toastText(target)).toBe('')
    })

    it('does nothing on the welcome screen', async () => {
      recents.current = ['/tmp/paper.md']
      const { target } = mountApp()
      await vi.waitFor(() => expect(target.querySelector('.welcome')).not.toBeNull())
      await send('menu:insert-equation')
      expect(open(target)).toEqual([])
    })

    it.each([
      ['menu:insert-chart', 'Insert chart'],
      ['menu:insert-table', 'Insert table'],
      ['menu:new', 'New document'],
      ['menu:ai-mode', 'AI mode'],
      ['menu:publish', 'Publish'],
    ])('does nothing while %s is open', async (event, label) => {
      const target = await start()
      await send(event)
      await vi.waitFor(() => expect(open(target)).toEqual([label]))
      await send('menu:insert-equation')
      expect(open(target)).toEqual([label])
    })

    it('keeps the other builders and a second window out', async () => {
      const target = await startOpen()
      fill(box(target), 'heat')
      for (const event of ['menu:insert-equation', 'menu:insert-chart', 'menu:insert-table', 'menu:new']) await send(event)
      expect(open(target)).toEqual(['Insert Equation'])
      expect(box(target).value).toBe('heat')
    })

    it.each([
      ['code', '# Results\n\n```python\nx = 1\n```\n', 'x = 1'],
      ['frontmatter', '---\ntitle: Results\n---\n\nText.\n', 'title'],
      ['maths', '# Results\n\n$$\nE = mc^2\n$$\n', 'mc^2'],
    ])('says where to put the cursor when it is in %s', async (_what, doc, inside) => {
      // No key: the author must not add one only to be told this.
      go = { ...go, provider: '', hasKey: false }
      const target = await startOpen(doc, doc.indexOf(inside) + 1)
      expect(open(target)).toEqual([])
      expect(toastText(target)).toBe(IN_TEXT)
    })

    // The Keychain can take its time.
    it('does not open over what opened while the key was read', async () => {
      const target = await start()
      let read = () => {}
      AIKeyService.State.mockImplementationOnce(() => new Promise((resolve) => (read = () => resolve({ ...go }))))
      await send('menu:insert-equation')
      await send('menu:insert-chart')
      read()
      await settled()
      expect(open(target)).toEqual(['Insert chart'])
    })

    it('does not open in another document than it was asked for', async () => {
      const target = await start()
      let read = () => {}
      AIKeyService.State.mockImplementationOnce(() => new Promise((resolve) => (read = () => resolve({ ...go }))))
      await send('menu:insert-equation')
      DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/other.md', content: '# Other\n\nText.\n' })
      await send('menu:open-recent', '/tmp/other.md')
      expect(text(target)).toContain('Other')
      read()
      await settled()
      expect(open(target)).toEqual([])
    })

    it('does not open once the document is closed', async () => {
      const target = await start()
      let read = () => {}
      AIKeyService.State.mockImplementationOnce(() => new Promise((resolve) => (read = () => resolve({ ...go }))))
      await send('menu:insert-equation')
      recents.current = []
      await send('recents:changed')
      await send('document:closed')
      read()
      await settled()
      expect(open(target)).toEqual([])
    })
  })

  describe('the key', () => {
    it('asks for a key first, then opens without the question about the default', async () => {
      go = { ...go, builders: ['chart'], provider: '', hasKey: false }
      const target = await startOpen()
      expect(open(target)).toEqual(['Enable AI mode'])
      expect(keyDialog(target).textContent).toContain('When you ask for an equation, your description is sent to Anthropic')
      await saveKey(target)
      expect(open(target)).toEqual(['Insert Equation'])
      expect(SettingsService.ChangeSettings).not.toHaveBeenCalled()
    })

    it.each(['Cancel', 'Esc'])('%s opens nothing', async (how) => {
      go = { ...go, provider: '', hasKey: false }
      const target = await startOpen()
      if (how === 'Esc') await esc(keyDialog(target))
      else await press(keyDialog(target), 'Cancel')
      expect(open(target)).toEqual([])
    })

    it.each([
      ['refused', { problem: 'refused' }, REFUSED],
      ['unreadable', { provider: '', hasKey: false, problem: 'keychain_read' }, 'Could not read the key from the Keychain. Enter it again.'],
    ])('asks again for a key that is %s', async (_what, state, message) => {
      go = { ...go, ...state }
      const target = await startOpen()
      expect(open(target)).not.toContain('Insert Equation')
      expect(keyDialog(target).textContent).toContain(message)
      await saveKey(target)
      expect(open(target)).toEqual(['Insert Equation'])
    })

    it('does not open in another document than the key was asked for', async () => {
      go = { ...go, provider: '', hasKey: false }
      const target = await startOpen()
      DocumentService.OpenPath.mockResolvedValueOnce({ path: '/tmp/other.md', content: '# Other\n\nText.\n' })
      await send('menu:open-recent', '/tmp/other.md')
      await saveKey(target)
      expect(open(target)).toEqual([])
    })

    it.each(['accepted', 'cancelled', 'dismissed with Esc'])('refused while asking: the window is still there once the key dialog is %s', async (how) => {
      const target = await startOpen()
      EquationService.Ask.mockImplementationOnce(async () => {
        go = { ...go, problem: 'refused' }
        return answer({ code: 'refused', forms: [] })
      })
      await show(target)
      expect(open(target)).toEqual(['Insert Equation', 'AI mode'])
      expect(keyDialog(target).textContent).toContain(REFUSED)
      expect(keyDialog(target).textContent).toContain('and the preceding paragraph if you choose it.')
      if (how === 'accepted') await saveKey(target)
      else if (how === 'cancelled') await press(keyDialog(target), 'Cancel')
      else await esc(keyDialog(target))
      expect(open(target)).toEqual(['Insert Equation'])
      expect(box(target).value).toBe('heat equation')
      await press(target, 'Show Equation')
      expect(target.querySelector('.equation-notes')).not.toBeNull()
    })

    describe('that passes the check but is refused for the request', () => {
      const refuse = () =>
        EquationService.Ask.mockImplementationOnce(async () => {
          go = { ...go, problem: 'refused' }
          return answer({ code: 'refused', forms: [] })
        })
      const again = (target: HTMLElement) => press(target, 'Show Equation')

      it('says so when it was saved since the last refusal', async () => {
        const target = await startOpen()
        refuse()
        await show(target)
        expect(keyDialog(target).textContent).toContain(REFUSED)
        await saveKey(target)
        refuse()
        await again(target)
        expect(keyDialog(target).textContent).toContain(RESTRICTED)
        expect(keyDialog(target).textContent).not.toContain(REFUSED)
        // Nothing was saved in between, so there is nothing new to say of it.
        await press(keyDialog(target), 'Cancel')
        refuse()
        await again(target)
        expect(keyDialog(target).textContent).toContain(REFUSED)
      })

      it('does not say so once it has worked', async () => {
        const target = await startOpen()
        refuse()
        await show(target)
        await saveKey(target)
        await again(target)
        expect(target.querySelector('.equation-notes')).not.toBeNull()
        refuse()
        fill(target.querySelector<HTMLTextAreaElement>('#equation-change')!, 'flip the sign')
        await press(target, 'Update')
        expect(keyDialog(target).textContent).toContain(REFUSED)
      })

      it('does not say so in the next window', async () => {
        const target = await startOpen()
        refuse()
        await show(target)
        await saveKey(target)
        await press(target, 'Cancel')
        await send('menu:insert-equation')
        refuse()
        await show(target)
        expect(keyDialog(target).textContent).toContain(REFUSED)
      })
    })

    it.each([
      ['no_key', { provider: '', hasKey: false }, 'Enable AI mode'],
      ['keychain_read', { provider: '', hasKey: false, problem: 'keychain_read' }, 'Could not read the key from the Keychain.'],
    ])('%s while asking: asks for a key, and the window still names the provider', async (code, state, message) => {
      const target = await startOpen()
      EquationService.Ask.mockImplementationOnce(async () => {
        go = { ...go, ...state }
        return answer({ code, forms: [] })
      })
      await show(target)
      expect(keyDialog(target).textContent).toContain(message)
      expect(dialog(target, 'Insert Equation').textContent).toContain('Your description is sent to Anthropic.')
    })

    it('names the new provider in the window when the key changes', async () => {
      const target = await startOpen()
      const named = () => /Your description is sent to (\w*)\./.exec(dialog(target, 'Insert Equation').textContent!)![1]
      await send('menu:ai-mode')
      AIKeyService.RemoveKey.mockImplementationOnce(async () => {
        go = { ...go, provider: '', hasKey: false }
        return ''
      })
      await press(target, 'Remove Key')
      expect(open(target)).toEqual(['Insert Equation'])
      expect(named()).toBe('Anthropic')
      await send('menu:ai-mode')
      const list = target.querySelector<HTMLSelectElement>('#ai-provider')!
      list.value = 'google'
      list.dispatchEvent(new Event('change', { bubbles: true }))
      await saveKey(target)
      await press(target, 'Done')
      expect(named()).toBe('Google')
    })

    it('leaves the window alone when a quit is asked while the refused key is read', async () => {
      const target = await startOpen()
      await show(target)
      let read = () => {}
      EquationService.Ask.mockImplementationOnce(async () => answer({ code: 'refused', forms: [] }))
      AIKeyService.State.mockImplementationOnce(
        () => new Promise((resolve) => (read = () => resolve({ ...go, problem: 'refused' }))),
      )
      fill(target.querySelector<HTMLTextAreaElement>('#equation-change')!, 'flip the sign')
      await press(target, 'Update')
      await send('close:confirm', 'quit')
      read()
      await settled()
      expect(open(target)).toEqual(['Insert Equation', 'Discard equation'])
    })

    it.each([
      ['Keep Editing', true],
      ['Discard', false],
    ])('waits for a dialog that is up, then asks for the key: %s', async (choice, asks) => {
      const target = await startOpen()
      await show(target)
      let read = () => {}
      EquationService.Ask.mockImplementationOnce(async () => answer({ code: 'refused', forms: [] }))
      AIKeyService.State.mockImplementationOnce(
        () => new Promise((resolve) => (read = () => resolve({ ...go, problem: 'refused' }))),
      )
      fill(target.querySelector<HTMLTextAreaElement>('#equation-change')!, 'flip the sign')
      await press(target, 'Update')
      await send('close:confirm', 'quit')
      read()
      await settled()
      await press(dialog(target, 'Discard equation'), choice)
      expect(open(target)).toEqual(asks ? ['Insert Equation', 'AI mode'] : [])
      if (asks) expect(keyDialog(target).textContent).toContain(REFUSED)
    })

    it('does not ask for the key again when a new one was saved meanwhile', async () => {
      const target = await startOpen()
      let refuse = () => {}
      EquationService.Ask.mockImplementationOnce(
        () => new Promise((resolve) => (refuse = () => resolve(answer({ code: 'refused', forms: [] })))),
      )
      await show(target)
      AIKeyService.RemoveKey.mockImplementationOnce(async () => {
        go = { ...go, provider: '', hasKey: false }
        return ''
      })
      await send('menu:ai-mode')
      await press(target, 'Remove Key')
      await send('menu:ai-mode')
      refuse()
      await settled()
      await saveKey(target)
      await press(target, 'Done')
      expect(open(target)).toEqual(['Insert Equation'])
      // The request got nowhere, and only the window can say so.
      expect(target.querySelector('#equation-failure')?.textContent).toContain(KEY_CHANGED)
    })

    // Go ignores the old key's refusal, but still answers with it.
    it.each(['closed', 'still up'])('an old key refused after a new one was saved, AI Mode… %s: says to try again', async (when) => {
      const target = await startOpen()
      let refuse = () => {}
      EquationService.Ask.mockImplementationOnce(
        () => new Promise((resolve) => (refuse = () => resolve(answer({ code: 'refused', forms: [] })))),
      )
      await show(target)
      await send('menu:ai-mode')
      AIKeyService.RemoveKey.mockImplementationOnce(async () => {
        go = { ...go, provider: '', hasKey: false }
        return ''
      })
      await press(target, 'Remove Key')
      await send('menu:ai-mode')
      await saveKey(target)
      if (when === 'closed') await press(target, 'Done')
      refuse()
      await settled()
      if (when === 'still up') {
        expect(open(target)).toEqual(['Insert Equation', 'AI mode'])
        await press(target, 'Done')
      }
      expect(open(target)).toEqual(['Insert Equation'])
      expect(target.querySelector('#equation-failure')?.textContent).toContain(KEY_CHANGED)
      expect(box(target).value).toBe('heat equation')
      await press(target, 'Show Equation')
      expect(target.querySelector('#equation-failure')).toBeNull()
      expect(target.querySelector('.equation-notes')).not.toBeNull()
    })

    it('asks for a key when the state cannot be read after a refusal', async () => {
      const target = await startOpen()
      EquationService.Ask.mockImplementationOnce(async () => {
        AIKeyService.State.mockImplementationOnce(() => Promise.reject(new Error('lost')))
        return answer({ code: 'refused', forms: [] })
      })
      await show(target)
      expect(open(target)).toEqual(['Insert Equation', 'AI mode'])
      expect(target.querySelector('#equation-failure')).toBeNull()
      await saveKey(target)
      expect(open(target)).toEqual(['Insert Equation'])
    })

    it('does not ask when a new key was saved after the state could not be read', async () => {
      const target = await startOpen()
      let refuse = () => {}
      EquationService.Ask.mockImplementationOnce(
        () => new Promise((resolve) => (refuse = () => resolve(answer({ code: 'refused', forms: [] })))),
      )
      await show(target)
      go = { ...go, provider: '', hasKey: false }
      AIKeyService.RemoveKey.mockImplementationOnce(async () => '')
      await send('menu:ai-mode')
      await press(target, 'Remove Key')
      await send('menu:ai-mode')
      AIKeyService.State.mockImplementationOnce(() => Promise.reject(new Error('lost')))
      refuse()
      await settled()
      await saveKey(target)
      await press(target, 'Done')
      expect(open(target)).toEqual(['Insert Equation'])
      expect(target.querySelector('#equation-failure')?.textContent).toContain(KEY_CHANGED)
    })

    // The menu's key dialog says what the app does with a key.
    it.each([
      [[], 'When you ask for an equation'],
      [['chart'], 'your request and the data in the builder are sent'],
    ])('from AI Mode… with builders %j', async (builders, sentence) => {
      go = { ...go, builders, provider: '', hasKey: false }
      const target = await start()
      await send('menu:ai-mode')
      expect(keyDialog(target).textContent).toContain(sentence)
    })
  })

  describe('inserting', () => {
    it('is one undo step, with the cursor after the block', async () => {
      const target = await startOpen(DOC, DOC.indexOf('\n## Next'))
      await show(target)
      await press(target, 'Insert')
      expect(open(target)).toEqual([])
      const block = `$$\n${HEAT}\n$$\n\n`
      expect(text(target)).toBe(DOC.replace('## Next', () => block + '## Next'))
      expect(view(target).state.selection.main.head).toBe(text(target).indexOf('## Next'))
      expect(document.activeElement).toBe(view(target).contentDOM)
      undo(view(target))
      expect(text(target)).toBe(DOC)
    })

    it('does not join the typing just before it in one undo step', async () => {
      const target = await start()
      const at = view(target).state.selection.main.head
      view(target).dispatch({ changes: { from: at, insert: ' Very.' }, selection: { anchor: at + 6 }, userEvent: 'input.type' })
      await send('menu:insert-equation')
      await show(target)
      await press(target, 'Insert')
      undo(view(target))
      expect(text(target)).toBe(DOC.replace('thin.', 'thin. Very.'))
    })

    it('keeps a selection, and goes after it', async () => {
      const target = await start()
      const from = DOC.indexOf('It is')
      view(target).dispatch({ selection: { anchor: from + 'It is thin.'.length, head: from } })
      await send('menu:insert-equation')
      await show(target)
      await press(target, 'Insert')
      expect(text(target)).toContain('It is thin. $')
    })

    it('records what was sent and what went in', async () => {
      const target = await startOpen()
      expect(await paragraph(target)).toBe('It is thin.')
      await show(target)
      const latex = EditorView.findFromDOM(target.querySelector('.equation-builder .cm-editor')!)!
      latex.dispatch({ changes: { from: latex.state.doc.length, insert: ' + q' } })
      flushSync()
      EquationService.Inserted.mockImplementationOnce(async () => {
        // Straight after the text changes, never before.
        expect(text(target)).toContain('+ q')
      })
      await press(target, 'Insert')
      expect(EquationService.Inserted).toHaveBeenCalledExactlyOnceWith({
        provider: 'anthropic', model: 'asked-for', answeredBy: 'answered',
        description: 'heat equation', corrections: [], context: 'It is thin.',
        latexGiven: HEAT, latexInserted: HEAT + ' + q', section: 'Results',
      })
    })

    // Go normalises nothing: the editor's line breaks are not the file's.
    it('puts it in the right place in a file with Windows line ends', async () => {
      const crlf = DOC.replaceAll('\n', '\r\n')
      const target = await startOpen(crlf, DOC.indexOf('It is') + 'It is thin.'.length)
      await show(target)
      await press(target, 'Insert')
      expect(text(target)).toBe(DOC.replace('thin.', () => `thin. $${HEAT}$`))
    })

    it('writes nothing when the document changed, until it is as it was', async () => {
      const target = await startOpen()
      await show(target)
      view(target).dispatch({ changes: { from: 0, insert: 'x' } })
      flushSync()
      await press(target, 'Insert')
      expect(text(target)).toBe('x' + DOC)
      expect(EquationService.Inserted).not.toHaveBeenCalled()
      expect(open(target)).toEqual(['Insert Equation'])
      expect(dialog(target, 'Insert Equation').textContent).toContain(CHANGED)
      view(target).dispatch({ changes: { from: 0, to: 1 } })
      flushSync()
      expect(dialog(target, 'Insert Equation').textContent).not.toContain(CHANGED)
      await press(target, 'Insert')
      expect(EquationService.Inserted).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['Save As', 'new.ai.json', async () => {
        DocumentService.SaveAs.mockResolvedValueOnce('/tmp/new.md')
        await send('menu:save-as')
      }],
      ['a rename', 'moved.ai.json', () => send('document:moved', { from: '/tmp/paper.md', to: '/tmp/moved.md' })],
    ])('goes in after %s while the window is open, naming the new record', async (_what, record, rename) => {
      const target = await startOpen()
      await show(target)
      expect(target.textContent).toContain('Halmos records this in paper.ai.json')
      await rename()
      expect(open(target)).toEqual(['Insert Equation'])
      expect(target.textContent).toContain(`Halmos records this in ${record}`)
      await press(target, 'Insert')
      expect(open(target)).toEqual([])
      expect(text(target)).toContain(HEAT)
      expect(EquationService.Inserted).toHaveBeenCalledTimes(1)
    })

    it('writes nothing into a clean document reloaded from disk', async () => {
      const target = await startOpen()
      await show(target)
      const changed = DOC + 'More.\n'
      await send('document:changed', { path: '/tmp/paper.md', version: 'v2', content: changed })
      expect(text(target)).toBe(changed)
      await press(target, 'Insert')
      expect(text(target)).toBe(changed)
      expect(EquationService.Inserted).not.toHaveBeenCalled()
      expect(dialog(target, 'Insert Equation').textContent).toContain(CHANGED)
    })

    it('opens without the message of the time before', async () => {
      const target = await startOpen()
      await show(target)
      view(target).dispatch({ changes: { from: 0, insert: 'x' } })
      flushSync()
      await press(target, 'Insert')
      await press(target, 'Cancel')
      await press(dialog(target, 'Discard equation'), 'Discard')
      expect(open(target)).toEqual([])
      await send('menu:insert-equation')
      expect(target.textContent).not.toContain(CHANGED)
    })

    it.each([
      ['a saved document', '/tmp/paper.md', 'paper.ai.json'],
      ['an untitled one', '', 'the AI-use record'],
    ])('says so when Go cannot be told of the equation in %s', async (_what, docPath, record) => {
      let target: HTMLElement
      if (docPath) target = await start()
      else {
        recents.current = []
        target = mountApp().target
        await settled()
      }
      await send('menu:insert-equation')
      await show(target)
      EquationService.Inserted.mockImplementationOnce(() => Promise.reject(new Error('lost')))
      await press(target, 'Insert')
      expect(text(target)).toContain(HEAT)
      expect(toastText(target)).toBe(`The equation was inserted, but Halmos could not write ${record}.`)
    })

    it('says when the record could not be written', async () => {
      const target = await start()
      await send('record:failed', 'paper.ai.json')
      expect(toastText(target)).toBe('The equation was inserted, but Halmos could not write paper.ai.json.')
    })
  })

  describe('in a line of text', () => {
    beforeEach(() => {
      Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
      Range.prototype.getBoundingClientRect = () => new DOMRect()
    })
    const SENTENCE = 'now is the time for an equation'
    const recorded = { description: 'heat equation', latexGiven: HEAT, latexInserted: HEAT, section: 'Results' }

    it('takes a $$ typed at the end of a sentence', async () => {
      const doc = `# Results\n\n${SENTENCE} `
      const target = await start(doc, doc.length)
      view(target).focus()
      for (const char of '$$') view(target).dispatch({ ...view(target).state.replaceSelection(char), userEvent: 'input.type' })
      flushSync()
      await vi.waitFor(() => expect(document.querySelector('li.cm-equation-option')).not.toBeNull())
      await new Promise((resolve) => setTimeout(resolve, 100))
      view(target).contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', keyCode: 9, bubbles: true, cancelable: true }))
      await settled()
      expect(open(target)).toEqual(['Insert Equation'])
      // The paragraph is the one the cursor is in, without the $$.
      expect(await paragraph(target)).toBe(SENTENCE)
      await show(target)
      expect(EquationService.Ask.mock.calls.at(-1)![0]).toMatchObject({ inline: true, context: SENTENCE })
      // Drawn as it will appear in the sentence.
      expect(target.querySelector('.equation-drawing .katex')).not.toBeNull()
      expect(target.querySelector('.equation-drawing .katex-display')).toBeNull()
      await press(target, 'Insert')
      expect(text(target)).toBe(`${doc}$${HEAT}$`)
      expect(view(target).state.selection.main.head).toBe(text(target).length)
      expect(EquationService.Inserted).toHaveBeenCalledTimes(1)
      expect(EquationService.Inserted.mock.calls[0][0]).toMatchObject({ ...recorded, context: SENTENCE })
      undo(view(target))
      expect(text(target)).toBe(`${doc}$$`)
    })

    it.each([
      ['the end', `${SENTENCE}|`, `${SENTENCE} $${HEAT}$`],
      ['the middle', 'now is |the time', `now is $${HEAT}$ the time`],
      ['the start', '|now is the time', `$${HEAT}$ now is the time`],
    ])('goes in from the menu at %s', async (_where, marked, after) => {
      const doc = `# Results\n\n${marked.replace('|', '')}\n\nMore.\n`
      const target = await startOpen(doc, 11 + marked.indexOf('|'))
      expect(await paragraph(target)).toBe(marked.replace('|', ''))
      await show(target)
      await press(target, 'Insert')
      expect(text(target)).toBe(`# Results\n\n${after}\n\nMore.\n`)
      const { head } = view(target).state.selection.main
      expect(text(target).slice(0, head).endsWith(`$${HEAT}$`)).toBe(true)
      expect(EquationService.Inserted.mock.calls[0][0]).toMatchObject(recorded)
      undo(view(target))
      expect(text(target)).toBe(doc)
    })

    it('goes into a heading', async () => {
      const target = await startOpen(DOC, DOC.indexOf('## Next') + '## Next'.length)
      await show(target)
      await press(target, 'Insert')
      expect(text(target)).toBe(DOC.replace('## Next', () => `## Next $${HEAT}$`))
      expect(EquationService.Inserted.mock.calls[0][0]).toMatchObject({ section: 'Next' })
    })

    it('is a block on an empty line', async () => {
      const target = await startOpen(DOC, DOC.indexOf('\n## Next'))
      await show(target)
      expect(EquationService.Ask.mock.calls.at(-1)![0].inline).toBeUndefined()
      expect(target.querySelector('.equation-drawing .katex-display')).not.toBeNull()
      await press(target, 'Insert')
      expect(text(target)).toBe(DOC.replace('## Next', () => `$$\n${HEAT}\n$$\n\n## Next`))
    })

    // Said before anything is asked, or a key added, as the request costs money.
    it.each([
      ['the menu', ''],
      ['a typed $$', '$$'],
    ])('does not open from %s after a $ that would spoil it', async (_how, typed) => {
      // The suggestion needs a key.
      if (!typed) go = { ...go, provider: '', hasKey: false }
      const doc = '# Results\n\nIt costs $5 and '
      const target = await start(doc, doc.length)
      if (typed) {
        view(target).focus()
        for (const char of typed) view(target).dispatch({ ...view(target).state.replaceSelection(char), userEvent: 'input.type' })
        flushSync()
        await vi.waitFor(() => expect(document.querySelector('li.cm-equation-option')).not.toBeNull())
        await new Promise((resolve) => setTimeout(resolve, 100))
        view(target).contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', keyCode: 9, bubbles: true, cancelable: true }))
        await settled()
      } else await send('menu:insert-equation')
      expect(open(target)).toEqual([])
      expect(toastText(target)).toBe('Another $ in this paragraph would break the equation. Write it as \\$ first.')
      expect(text(target)).toBe(doc + typed)
    })

    it.each([
      ['an escaped $', 'It costs \\$5 and '],
      ['other maths', 'With $x$ and '],
    ])('opens after %s', async (_what, line) => {
      const doc = '# Results\n\n' + line
      const target = await startOpen(doc, doc.length)
      expect(open(target)).toEqual(['Insert Equation'])
      await show(target)
      await press(target, 'Insert')
      expect(text(target)).toBe(`${doc}$${HEAT}$`)
    })

    // Only the LaTeX tells: the two backticks would make a code span.
    it('puts nothing in when the LaTeX itself would be misread', async () => {
      const doc = '# Results\n\nA ` here and '
      const target = await startOpen(doc, doc.length)
      EquationService.Ask.mockImplementationOnce(async () =>
        answer({ forms: [{ latex: "\\text{`a'}", summary: '', symbols: [], changed: '' }] }))
      await show(target)
      await press(target, 'Insert')
      expect(text(target)).toBe(doc)
      expect(open(target)).toEqual(['Insert Equation'])
      expect(EquationService.Inserted).not.toHaveBeenCalled()
      expect(dialog(target, 'Insert Equation').textContent).toContain('would break this equation')
    })
  })

  describe('from a typed $$', () => {
    beforeEach(() => {
      Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
      Range.prototype.getBoundingClientRect = () => new DOMRect()
    })

    const SPLIT = DOC.replace('## Next', () => '\n\n## Next')
    const TYPED = DOC.replace('## Next', () => '$$\n\n## Next')
    const row = () => document.querySelector('li.cm-equation-option')
    /** Types $$ on an empty line below "It is thin.". */
    async function typed() {
      const target = await start(SPLIT, SPLIT.indexOf('\n\n## Next'))
      view(target).focus()
      for (const char of '$$') view(target).dispatch({ ...view(target).state.replaceSelection(char), userEvent: 'input.type' })
      flushSync()
      expect(text(target)).toBe(TYPED)
      return target
    }
    /** Chooses the suggestion with Tab. */
    async function choose(target: HTMLElement) {
      await vi.waitFor(() => expect(row()).not.toBeNull())
      await new Promise((resolve) => setTimeout(resolve, 100))
      view(target).contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', keyCode: 9, bubbles: true, cancelable: true }))
      await settled()
    }

    it('replaces the $$ with the equation, in one undo step', async () => {
      const target = await typed()
      await choose(target)
      expect(open(target)).toEqual(['Insert Equation'])
      expect(await paragraph(target)).toBe('It is thin.')
      await show(target)
      await press(target, 'Insert')
      expect(text(target)).toBe(DOC.replace('## Next', () => `$$\n${HEAT}\n$$\n\n## Next`))
      undo(view(target))
      expect(text(target)).toBe(TYPED)
    })

    it('leaves the $$ when the window is closed, with the cursor after it', async () => {
      const target = await typed()
      await choose(target)
      await press(target, 'Cancel')
      expect(open(target)).toEqual([])
      expect(text(target)).toBe(TYPED)
      expect(document.activeElement).toBe(view(target).contentDOM)
      expect(view(target).state.selection.main.head).toBe(TYPED.indexOf('$$') + 2)
      expect(row()).toBeNull()
    })

    it('does not open once the $$ has changed', async () => {
      const target = await typed()
      let read = () => {}
      AIKeyService.State.mockImplementationOnce(() => new Promise((resolve) => (read = () => resolve({ ...go }))))
      await choose(target)
      const at = TYPED.indexOf('$$')
      view(target).dispatch({ changes: { from: at, to: at + 1 } })
      read()
      await settled()
      expect(open(target)).toEqual([])
    })

    it.each([
      ['no key is stored', { provider: '', hasKey: false }],
      ['the key was refused', { problem: 'refused' }],
      ['the build has no AI mode', { available: false }],
    ])('is not suggested when %s', async (_what, state) => {
      go = { ...go, ...state }
      await typed()
      await new Promise((resolve) => setTimeout(resolve, 250))
      expect(row()).toBeNull()
    })
  })

  describe('closing', () => {
    const building = () => DocumentService.SetBuilderOpen.mock.calls.at(-1)

    it('tells Go only once there is an equation to lose', async () => {
      const target = await startOpen()
      expect(building()).toEqual([false])
      await show(target)
      expect(building()).toEqual([true])
      await press(target, 'Insert')
      expect(building()).toEqual([false])
    })

    it('a quit asks about the equation, then about unsaved changes', async () => {
      const target = await start()
      view(target).dispatch({ changes: { from: 0, insert: 'x' } })
      flushSync()
      await send('menu:insert-equation')
      await show(target)
      await send('close:confirm', 'quit')
      const ask = dialog(target, 'Discard equation')
      expect(ask.textContent).toContain('Discard the equation?')
      expect(open(target)).toEqual(['Insert Equation', 'Discard equation'])
      await press(ask, 'Keep Editing')
      expect(open(target)).toEqual(['Insert Equation'])
      expect(building()).toEqual([true])
      await send('close:confirm', 'quit')
      await press(dialog(target, 'Discard equation'), 'Discard')
      expect(open(target)).toEqual(['Unsaved changes'])
      expect(building()).toEqual([false])
      expect(DocumentService.Quit).not.toHaveBeenCalled()
    })

    // The equation arrives behind the unsaved-changes dialog.
    it.each([
      ['Save', 'quit', []],
      ["Don't Save", 'quit', ['Unsaved changes']],
      ["Don't Save", 'close', ['Unsaved changes']],
    ])('%s on %s asks about an equation that has arrived since', async (choice, how, after) => {
      const target = await start()
      view(target).dispatch({ changes: { from: 0, insert: 'x' } })
      flushSync()
      await send('menu:insert-equation')
      let give = () => {}
      EquationService.Ask.mockImplementationOnce(() => new Promise((resolve) => (give = () => resolve(answer()))))
      await show(target)
      await send('close:confirm', how)
      expect(open(target)).toEqual(['Insert Equation', 'Unsaved changes'])
      give()
      await settled()
      await press(dialog(target, 'Unsaved changes'), choice)
      expect(open(target)).toEqual(['Insert Equation', 'Discard equation'])
      const gone = how === 'quit' ? DocumentService.Quit : DocumentService.CloseWindow
      expect(gone).not.toHaveBeenCalled()

      // The unsaved changes are still unsaved until the author says otherwise.
      await press(dialog(target, 'Discard equation'), 'Discard')
      expect(open(target)).toEqual(after)
      if (after.length) await press(dialog(target, 'Unsaved changes'), choice)
      await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1))
    })

    /** Unsaved changes, a request the test answers, and a close or quit asked for. */
    async function leaving(how: string) {
      const target = await start()
      view(target).dispatch({ changes: { from: 0, insert: 'x' } })
      flushSync()
      await send('menu:insert-equation')
      let give: (extra?: Record<string, unknown>) => void = () => {}
      EquationService.Ask.mockImplementationOnce(() => new Promise((resolve) => (give = (extra) => resolve(answer(extra)))))
      await show(target)
      await send('close:confirm', how)
      expect(open(target)).toEqual(['Insert Equation', 'Unsaved changes'])
      return { target, give, gone: how === 'quit' ? DocumentService.Quit : DocumentService.CloseWindow }
    }

    // Asking then, and Keep Editing, would leave the given-up text as saved.
    it.each(['quit', 'close'])("does not ask once the changes are being given up: %s", async (how) => {
      const { target, give, gone } = await leaving(how)
      let clean = () => {}
      DocumentService.SetDirty.mockImplementationOnce(() => new Promise<undefined>((resolve) => (clean = () => resolve(undefined))))
      await press(dialog(target, 'Unsaved changes'), "Don't Save")
      give()
      await settled()
      expect(gone).not.toHaveBeenCalled()
      clean()
      await settled()
      expect(open(target)).not.toContain('Discard equation')
      await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1))
    })

    it('has no way back once the changes are being given up', async () => {
      const { target, gone } = await leaving('quit')
      let clean = () => {}
      DocumentService.SetDirty.mockImplementationOnce(() => new Promise<undefined>((resolve) => (clean = () => resolve(undefined))))
      await press(dialog(target, 'Unsaved changes'), "Don't Save")
      await press(dialog(target, 'Unsaved changes'), 'Cancel')
      clean()
      await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1))
    })

    /** Holds the giving up of the changes until the test lets it go on. */
    async function dontSave(target: HTMLElement) {
      let clean = () => {}
      DocumentService.SetDirty.mockImplementationOnce(() => new Promise<undefined>((resolve) => (clean = () => resolve(undefined))))
      await press(dialog(target, 'Unsaved changes'), "Don't Save")
      return async () => {
        clean()
        await settled()
      }
    }

    // Save, then Don't Save while it runs: the text counts as saved by then, so
    // the save's end must not stop the way out.
    it.each([
      ['fails', () => Promise.reject(new Error('disk full'))],
      ['ends in a conflict', async () => ({ conflict: true })],
      ['is done', async () => ({ conflict: false })],
    ])('a slow save that %s does not stop a quit without it', async (how, end) => {
      const { target, give, gone } = await leaving('quit')
      let finish = () => {}
      DocumentService.Save.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(end()))))
      await press(dialog(target, 'Unsaved changes'), 'Save')
      const goOn = await dontSave(target)
      give()
      finish()
      await settled()
      const asks = [...target.querySelectorAll<HTMLElement>('dialog[open]')].at(-1)!
      if (how === 'ends in a conflict') {
        expect(asks.getAttribute('aria-label')).not.toBe('Unsaved changes')
        await press(asks, 'Cancel')
      }
      expect(open(target)).not.toContain('Discard equation')
      await goOn()
      await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1))
    })

    it('a Save As panel that is cancelled does not stop a quit without saving', async () => {
      recents.current = []
      const { target } = mountApp()
      await settled()
      view(target).dispatch({ changes: { from: 0, insert: 'x' } })
      flushSync()
      await send('close:confirm', 'quit')
      let cancelPanel = () => {}
      DocumentService.SaveAs.mockImplementationOnce(() => new Promise((resolve) => (cancelPanel = () => resolve(''))))
      await press(dialog(target, 'Unsaved changes'), 'Save')
      const goOn = await dontSave(target)
      cancelPanel()
      await settled()
      await goOn()
      await vi.waitFor(() => expect(DocumentService.Quit).toHaveBeenCalledTimes(1))
    })

    it('Cancel during a save that fails leaves the changes unsaved', async () => {
      const { target, gone } = await leaving('quit')
      let fail = () => {}
      DocumentService.Save.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = () => reject(new Error('disk full')))))
      await press(dialog(target, 'Unsaved changes'), 'Save')
      await press(dialog(target, 'Unsaved changes'), 'Cancel')
      fail()
      await settled()
      expect(open(target)).toEqual(['Insert Equation'])
      expect(DocumentService.SetDirty.mock.calls.at(-1)).toEqual([true])
      expect(gone).not.toHaveBeenCalled()
    })

    // The changes are given up only when another document takes their place, so
    // a close or quit asked for before that asks about them.
    it.each(['close', 'quit'])('a %s from the New dialog asks about changes not yet given up', async (how) => {
      const target = await start()
      view(target).dispatch({ changes: { from: 0, insert: 'x' } })
      flushSync()
      await send('menu:new')
      await press(dialog(target, 'Unsaved changes'), "Don't Save")
      expect(open(target)).toEqual(['New document'])
      await send('close:confirm', how)
      expect(open(target)).toContain('Unsaved changes')
      const gone = how === 'quit' ? DocumentService.Quit : DocumentService.CloseWindow
      expect(gone).not.toHaveBeenCalled()
      await press(dialog(target, 'Unsaved changes'), 'Cancel')
      expect(open(target)).toEqual(['New document'])

      await send('close:confirm', how)
      await press(dialog(target, 'Unsaved changes'), "Don't Save")
      await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1))
    })

    it('a quit asked for while the Open panel is up asks about changes not yet given up', async () => {
      const target = await start()
      view(target).dispatch({ changes: { from: 0, insert: 'x' } })
      flushSync()
      DocumentService.Open.mockImplementationOnce(() => new Promise(() => {}))
      await send('menu:open')
      await press(dialog(target, 'Unsaved changes'), "Don't Save")
      await send('close:confirm', 'quit')
      expect(open(target)).toEqual(['Unsaved changes'])
      expect(DocumentService.Quit).not.toHaveBeenCalled()
      await press(dialog(target, 'Unsaved changes'), "Don't Save")
      await vi.waitFor(() => expect(DocumentService.Quit).toHaveBeenCalledTimes(1))
    })

    it('a quit asks about new text after a close without saving', async () => {
      const { target, gone } = await leaving('close')
      await press(dialog(target, 'Unsaved changes'), "Don't Save")
      await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1))
      await send('document:closed')
      view(target).dispatch({ changes: { from: 0, insert: 'y' } })
      flushSync()
      await send('close:confirm', 'quit')
      expect(open(target)).toEqual(['Unsaved changes'])
      expect(DocumentService.Quit).not.toHaveBeenCalled()
    })

    it('a close asked for while a quit goes through does not replace it', async () => {
      const { target } = await leaving('quit')
      const goOn = await dontSave(target)
      await send('close:confirm', 'close')
      await goOn()
      await vi.waitFor(() => expect(DocumentService.Quit).toHaveBeenCalledTimes(1))
    })

    it('still quits when Go cannot be told that the changes are given up', async () => {
      const { target, gone } = await leaving('quit')
      DocumentService.SetDirty.mockImplementationOnce(() => Promise.reject(new Error('lost')))
      await press(dialog(target, 'Unsaved changes'), "Don't Save")
      await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1))
    })

    it('a quit asked for while the changes are being given up goes through too', async () => {
      const { target, give } = await leaving('close')
      let clean = () => {}
      DocumentService.SetDirty.mockImplementationOnce(() => new Promise<undefined>((resolve) => (clean = () => resolve(undefined))))
      await press(dialog(target, 'Unsaved changes'), "Don't Save")
      give()
      await settled()
      await send('close:confirm', 'quit')
      expect(open(target)).not.toContain('Discard equation')
      await vi.waitFor(() => expect(DocumentService.Quit).toHaveBeenCalledTimes(1))
      clean()
    })

    it('asks when the equation arrives during the save, and the document stays saved', async () => {
      const { target, give, gone } = await leaving('quit')
      let saved = () => {}
      DocumentService.Save.mockImplementationOnce(() => new Promise((resolve) => (saved = () => resolve({ conflict: false }))))
      await press(dialog(target, 'Unsaved changes'), 'Save')
      give()
      await settled()
      saved()
      await settled()
      await press(dialog(target, 'Discard equation'), 'Keep Editing')
      expect(open(target)).toEqual(['Insert Equation'])
      expect(DocumentService.SetDirty.mock.calls.at(-1)).toEqual([false])
      expect(gone).not.toHaveBeenCalled()
    })

    it('asks again about text that changed during the save', async () => {
      const { target, gone } = await leaving('quit')
      let saved = () => {}
      DocumentService.Save.mockImplementationOnce(() => new Promise((resolve) => (saved = () => resolve({ conflict: false }))))
      await press(dialog(target, 'Unsaved changes'), 'Save')
      view(target).dispatch({ changes: { from: 0, insert: 'y' } })
      saved()
      await settled()
      expect(open(target)).toEqual(['Insert Equation', 'Unsaved changes'])
      expect(gone).not.toHaveBeenCalled()
      await press(dialog(target, 'Unsaved changes'), 'Save')
      await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1))
    })

    it.each(['Save', "Don't Save"])('%s does not bring up the key dialog on the way out', async (choice) => {
      const { target, give, gone } = await leaving('quit')
      go = { ...go, problem: 'refused' }
      give({ code: 'refused', forms: [] })
      await settled()
      expect(open(target)).toEqual(['Insert Equation', 'Unsaved changes'])
      gone.mockImplementationOnce(() => new Promise<undefined>(() => {}))
      await press(dialog(target, 'Unsaved changes'), choice)
      await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1))
      await settled()
      expect(open(target)).toEqual(['Insert Equation'])
    })

    it('Discard closes the key dialog over the window too', async () => {
      const target = await startOpen()
      await show(target)
      await send('menu:ai-mode')
      await send('close:confirm', 'close')
      await press(dialog(target, 'Discard equation'), 'Discard')
      expect(open(target)).toEqual([])
      await vi.waitFor(() => expect(DocumentService.CloseWindow).toHaveBeenCalled())
    })

    it('asks nothing before an equation is shown', async () => {
      const target = await startOpen()
      fill(box(target), 'heat')
      await send('close:confirm', 'quit')
      expect(open(target)).toEqual(['Insert Equation'])
      await vi.waitFor(() => expect(DocumentService.Quit).toHaveBeenCalled())
    })

    it('closes with the document, and stops the question', async () => {
      const target = await startOpen()
      EquationService.Ask.mockImplementationOnce(() => new Promise(() => {}))
      await show(target)
      await send('document:closed')
      expect(open(target)).toEqual([])
      expect(EquationService.Cancel).toHaveBeenCalled()
      expect(building()).toEqual([false])
    })
  })
})
