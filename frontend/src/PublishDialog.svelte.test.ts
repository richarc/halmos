// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach, type Mock } from 'vitest'
import { mount, unmount, flushSync } from 'svelte'
import type { PublishResult, PublishTarget } from '../bindings/hermes/models'

const { PortalService } = vi.hoisted(() => ({
  PortalService: {
    OpenPortalURL: vi.fn(async (_url: string) => null),
    Article: vi.fn(async (_id: string) => ({}) as Record<string, unknown>),
  },
}))
vi.mock('../bindings/hermes', () => ({ PortalService }))
vi.mock('@wailsio/runtime', () => ({ Browser: { OpenURL: vi.fn() } }))

import { Browser } from '@wailsio/runtime'
import PublishDialog from './PublishDialog.svelte'
import { parseFrontmatter } from './lib/frontmatter'
import { readArticleDetails, type LicenceId } from './lib/articleDetails'
import type { Check } from './lib/articleChecks'
import type { Prepared } from './lib/publishFlow'

const DOC = '---\ntitle: Tides\nauthor: Ann Lee\n---\n# Tides\n'

function prepared(markdown = DOC, checks: Check[] = []): Prepared {
  return {
    details: readArticleDetails(parseFrontmatter(markdown), null),
    checks,
    built: { html: '<p>x</p>', images: {}, imageResults: [], references: [] },
    docPath: '/docs/tides.md',
    source: markdown,
    hasContents: false,
    contents: true,
  }
}

const NEW: PublishTarget = { kind: 'new', articleID: '', version: 0, licence: '', url: '', originalPath: '' }
const VERSION: PublishTarget = {
  kind: 'version', articleID: 'art_1', version: 3, licence: 'CC-BY-SA-4.0', url: 'https://halmos.pub/@ann/tides', originalPath: '',
}
const OK: PublishResult = {
  id: 'art_1', url: 'https://halmos.pub/@ann/tides', versionURL: 'https://halmos.pub/@ann/tides/v1', status: 'published',
  publishedAt: '2026-12-11T10:00:00Z', updatedAt: '2026-12-11T10:00:00Z', version: 1, removed: 0,
}

let cmp: ReturnType<typeof mount> | undefined
let props: {
  open: boolean
  prepared: Prepared | null
  prepareError?: string
  target: PublishTarget
  contents: boolean
  oncontents: Mock<(keep: boolean) => void>
  onpublish: Mock<(licence: LicenceId | null, asNewArticle: boolean) => Promise<PublishResult>>
  onjump: Mock<(line: number) => void>
  onclose: Mock<() => void>
}

function show(over: Partial<typeof props> = {}) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const p = $state({
    open: true,
    prepared: prepared(),
    target: NEW,
    contents: true,
    oncontents: vi.fn(),
    onpublish: vi.fn(async () => OK),
    onjump: vi.fn(),
    onclose: vi.fn(),
    ...over,
  })
  props = p
  cmp = mount(PublishDialog, { target, props })
  flushSync()
  return document.body
}

const button = (label: string) =>
  [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
const pick = (id: string) => {
  const radio = document.body.querySelector<HTMLInputElement>(`input[type="radio"][value="${id}"]`)!
  radio.click()
  flushSync()
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  if (cmp) unmount(cmp)
  cmp = undefined
  document.body.innerHTML = ''
})

describe('PublishDialog', () => {
  it('offers to leave out the contents list only when there is one', () => {
    show()
    expect(document.body.querySelector('.publish-contents')).toBeNull()
    unmount(cmp!)
    document.body.innerHTML = ''
    show({ prepared: { ...prepared(), hasContents: true } })
    const box = document.body.querySelector<HTMLInputElement>('.publish-contents input')!
    expect(box.checked).toBe(true)
    box.click()
    expect(props.oncontents).toHaveBeenCalledWith(false)
  })

  it('takes a note on what changed for a new version, and none for a first publish', async () => {
    show({ target: VERSION })
    const note = document.body.querySelector<HTMLTextAreaElement>('.publish-change-note textarea')!
    expect(note.maxLength).toBe(500)
    note.value = 'Fixed Table 1'
    note.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    button('Publish Version 4')!.click()
    await vi.waitFor(() => expect(props.onpublish).toHaveBeenCalledWith('CC-BY-SA-4.0', false, 'Fixed Table 1'))
    unmount(cmp!)
    document.body.innerHTML = ''
    show()
    expect(document.body.querySelector('.publish-change-note')).toBeNull()
  })

  it('shows the details that will be sent', () => {
    const body = show()
    expect(body.textContent).toContain('Tides')
    expect(body.textContent).toContain('Ann Lee')
    expect(body.textContent).toContain('en')
  })

  it('keeps Publish disabled until a licence is chosen, then enables it', () => {
    show()
    expect(button('Publish')!.disabled).toBe(true)
    pick('CC-BY-4.0')
    expect(button('Publish')!.disabled).toBe(false)
  })

  it('keeps Publish disabled while an error check stands', () => {
    show({ prepared: prepared(DOC, [{ kind: 'size', level: 'error', label: 'The images come to more than 16 MB.' }]) })
    pick('CC-BY-4.0')
    expect(button('Publish')!.disabled).toBe(true)
    expect(document.body.textContent).toContain('The images come to more than 16 MB.')
  })

  it('keeps Publish disabled while a detail error stands', () => {
    show({ prepared: prepared('---\nauthor: Ann\n---\n') })
    pick('CC-BY-4.0')
    expect(button('Publish')!.disabled).toBe(true)
    expect(document.body.textContent).toContain('Add a title: to the frontmatter.')
  })

  it('enables Publish with only warnings', () => {
    show({ prepared: prepared(DOC, [{ kind: 'citation', level: 'warning', label: '[@x] is not in the bibliography', line: 9 }]) })
    pick('CC-BY-4.0')
    expect(button('Publish')!.disabled).toBe(false)
  })

  it('says beside the buttons why Publish is disabled', () => {
    show()
    const reason = () => document.body.querySelector('.modal-buttons .publish-blocked')?.textContent?.trim()
    expect(reason()).toBe('Choose a licence to publish.')
    pick('CC-BY-4.0')
    expect(reason()).toBeUndefined()
    props.prepared = prepared(DOC, [{ kind: 'size', level: 'error', label: 'Too big' }])
    flushSync()
    expect(reason()).toBe('Fix the error under Checks to publish.')
  })

  it('does not say Nothing to fix under an error', () => {
    show({ prepared: prepared(DOC, [{ kind: 'size', level: 'error', label: 'Too big' }]) })
    expect(document.body.textContent).not.toContain('Nothing to fix')
  })

  it('says Nothing to fix when there are no warnings', () => {
    expect(show().textContent).toContain('Nothing to fix')
  })

  it('shows the picker with nothing selected for a new article', () => {
    show()
    const radios = [...document.body.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    expect(radios).toHaveLength(8)
    expect(radios.some((r) => r.checked)).toBe(false)
  })

  it("selects the record's licence for a version and labels the button with the next version", () => {
    show({ target: VERSION })
    expect(document.body.querySelector<HTMLInputElement>('input[value="CC-BY-SA-4.0"]')!.checked).toBe(true)
    expect(button('Publish Version 4')).toBeTruthy()
    expect(button('Publish Version 4')!.disabled).toBe(false)
  })

  it('shows a licence the document sets as fixed, with no picker, and sends no choice', async () => {
    const body = show({ prepared: prepared('---\ntitle: T\nauthor: A\nlicence: CC0-1.0\n---\n') })
    expect(body.querySelector('input[type="radio"]')).toBeNull()
    expect(body.textContent).toContain('CC0 1.0')
    expect(body.textContent).toContain('Set in the document')
    expect(button('Publish')!.disabled).toBe(false)
    button('Publish')!.click()
    await vi.waitFor(() => expect(props.onpublish).toHaveBeenCalledWith(null, false, ''))
  })

  it('is not modal, so the editor stays usable', () => {
    const show2 = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    })
    const original = HTMLDialogElement.prototype.show
    HTMLDialogElement.prototype.show = show2
    try {
      show()
      expect(show2).toHaveBeenCalled()
    } finally {
      HTMLDialogElement.prototype.show = original
    }
  })

  it("opens a licence's own page in the browser", () => {
    show()
    const link = [...document.body.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === 'CC BY 4.0 licence page',
    )!
    link.click()
    expect(Browser.OpenURL).toHaveBeenCalledWith('https://creativecommons.org/licenses/by/4.0/')
  })

  it('offers both choices for a copy', async () => {
    show({ target: { ...VERSION, kind: 'copy', originalPath: '/docs/original.md' } })
    expect(document.body.textContent).toContain('/docs/original.md')
    expect(button("Publish as a New Version of 'Tides'")).toBeTruthy()
    button('Publish as a New Article')!.click()
    await vi.waitFor(() => expect(props.onpublish).toHaveBeenCalledWith('CC-BY-SA-4.0', true, ''))
  })

  it('offers only a new article when the portal does not know the id', () => {
    show({ target: { ...NEW, kind: 'unknown', articleID: 'art_gone' } })
    expect(button('Publish as a New Article')).toBeTruthy()
    expect(button('Publish')).toBeUndefined()
  })

  it('jumps to a check and stays open', () => {
    show({ prepared: prepared(DOC, [{ kind: 'citation', level: 'warning', label: '[@x] is not in the bibliography', line: 9 }]) })
    const entry = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.includes('[@x]'))!
    entry.click()
    expect(props.onjump).toHaveBeenCalledWith(9)
    expect(props.onclose).not.toHaveBeenCalled()
    expect(document.body.querySelector('dialog[open]')).not.toBeNull()
  })

  it('says a first publish adds halmos-article and saves', () => {
    expect(show().textContent).toContain('halmos-article')
    cmp && unmount(cmp)
    document.body.innerHTML = ''
    cmp = undefined
    expect(show({ target: VERSION }).textContent).not.toContain('halmos-article')
  })

  it('shows a new build when prepared changes', () => {
    show()
    props.prepared = prepared('---\ntitle: Currents\nauthor: Ann Lee\n---\n')
    flushSync()
    expect(document.body.textContent).toContain('Currents')
    expect(document.body.textContent).not.toContain('Tides')
  })

  it('has no Cancel while sending, and cannot be closed', async () => {
    let finish!: (r: PublishResult) => void
    show({ onpublish: vi.fn(() => new Promise<PublishResult>((r) => (finish = r))) })
    pick('CC-BY-4.0')
    button('Publish')!.click()
    flushSync()
    expect(button('Cancel')).toBeUndefined()
    expect(document.body.textContent).toContain('Publishing…')
    document.body.querySelector('dialog')!.dispatchEvent(new Event('cancel'))
    expect(props.onclose).not.toHaveBeenCalled()
    finish(OK)
    await vi.waitFor(() => expect(document.body.textContent).toContain('Published'))
  })

  it('shows the address after publishing, with Open in Browser and Copy Link', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    show()
    pick('CC-BY-4.0')
    button('Publish')!.click()
    await vi.waitFor(() => expect(button('Open in Browser')).toBeTruthy())
    expect(props.onpublish).toHaveBeenCalledWith('CC-BY-4.0', false, '')
    expect(document.body.textContent).toContain('https://halmos.pub/@ann/tides')
    expect(document.body.textContent).not.toContain('left out')
    button('Open in Browser')!.click()
    expect(Browser.OpenURL).toHaveBeenCalledWith('https://halmos.pub/@ann/tides')
    button('Copy Link')!.click()
    expect(writeText).toHaveBeenCalledWith('https://halmos.pub/@ann/tides')
  })

  it('says how many parts were left out', async () => {
    show({ target: VERSION, onpublish: vi.fn(async () => ({ ...OK, version: 4, removed: 3 })) })
    button('Publish Version 4')!.click()
    await vi.waitFor(() => expect(document.body.textContent).toContain('Published version 4'))
    expect(document.body.textContent).toContain('Halmos Pub left out 3 parts of the document')
  })

  it('opens the handle page through the portal', async () => {
    show({
      onpublish: vi.fn(async () => ({
        ...OK, error: { status: 403, code: 'handle_required', actionURL: 'https://www.halmoseditor.com/users/handle' },
      })),
    })
    pick('CC-BY-4.0')
    button('Publish')!.click()
    await vi.waitFor(() => expect(button('Choose a Handle')).toBeTruthy())
    expect(document.body.textContent).toContain('3 to 30 characters')
    button('Choose a Handle')!.click()
    expect(PortalService.OpenPortalURL).toHaveBeenCalledWith('https://www.halmoseditor.com/users/handle')
    expect(Browser.OpenURL).not.toHaveBeenCalled()
    expect(button('Publish')!.disabled).toBe(false)
  })

  it.each([
    ['terms_required', 'Read the Terms'],
    ['publishing_suspended', 'Learn More'],
  ])('%s offers %s through the portal', async (code, label) => {
    show({ onpublish: vi.fn(async () => ({ ...OK, error: { status: 403, code, actionURL: 'https://www.halmoseditor.com/x' } })) })
    pick('CC-BY-4.0')
    button('Publish')!.click()
    await vi.waitFor(() => expect(button(label)).toBeTruthy())
    button(label)!.click()
    expect(PortalService.OpenPortalURL).toHaveBeenCalledWith('https://www.halmoseditor.com/x')
  })

  it('a version conflict reads the article, and offers the next version', async () => {
    PortalService.Article.mockResolvedValueOnce({
      id: 'art_1', url: '', status: 'published', version: 5, takedown: null,
      versions: [{ version: 5, publishedAt: '2026-12-09T08:00:00Z', status: 'published', changeNote: '' }],
    })
    const onpublish = vi.fn(async () => ({ ...OK, error: { status: 409, code: 'version_conflict', version: 5 } }))
    show({ target: VERSION, onpublish })
    button('Publish Version 4')!.click()
    // App moves the target on to the version the portal holds.
    await vi.waitFor(() => expect(PortalService.Article).toHaveBeenCalledWith('art_1'))
    props.target = { ...VERSION, version: 5 }
    flushSync()
    await vi.waitFor(() => expect(document.body.textContent).toContain('Version 5 was published from another Mac on'))
    expect(document.body.textContent).toContain('2026')
    expect(button('Cancel')).toBeTruthy()
    button('Publish as Version 6')!.click()
    await vi.waitFor(() => expect(onpublish).toHaveBeenCalledTimes(2))
    expect(onpublish).toHaveBeenLastCalledWith('CC-BY-SA-4.0', false, '')
  })

  it('a takedown offers the notice from the article', async () => {
    PortalService.Article.mockResolvedValueOnce({
      id: 'art_1', url: '', status: 'taken_down', version: 3, versions: [],
      takedown: { scope: 'article', versions: [], grounds: 'x', at: 't', noticeURL: 'https://www.halmoseditor.com/notices/1' },
    })
    show({ target: VERSION, onpublish: vi.fn(async () => ({ ...OK, error: { status: 403, code: 'taken_down' } })) })
    button('Publish Version 4')!.click()
    await vi.waitFor(() => expect(button('View the Notice')).toBeTruthy())
    button('View the Notice')!.click()
    expect(PortalService.OpenPortalURL).toHaveBeenCalledWith('https://www.halmoseditor.com/notices/1')
  })

  it('a missing article offers a new one', async () => {
    const onpublish = vi.fn(async () => ({ ...OK, error: { status: 404, code: 'not_found' } }))
    show({ target: VERSION, onpublish })
    button('Publish Version 4')!.click()
    await vi.waitFor(() => expect(button('Publish as a New Article')).toBeTruthy())
    button('Publish as a New Article')!.click()
    await vi.waitFor(() => expect(onpublish).toHaveBeenLastCalledWith('CC-BY-SA-4.0', true, ''))
  })

  it('shows a plain message for an answer with no next step', async () => {
    show({ onpublish: vi.fn(async () => ({ ...OK, error: { status: 429, code: 'rate_limited', retryAfterSeconds: 120 } })) })
    pick('CC-BY-4.0')
    button('Publish')!.click()
    await vi.waitFor(() => expect(document.body.textContent).toContain('try again in 2 minutes'))
  })

  it('a takedown offers only the notice and Close, never another version', async () => {
    PortalService.Article.mockResolvedValueOnce({
      id: 'art_1', url: '', status: 'taken_down', version: 3, versions: [],
      takedown: { scope: 'article', versions: [], grounds: 'x', at: 't', noticeURL: 'https://www.halmoseditor.com/notices/1' },
    })
    show({ target: VERSION, onpublish: vi.fn(async () => ({ ...OK, error: { status: 403, code: 'taken_down' } })) })
    button('Publish Version 4')!.click()
    await vi.waitFor(() => expect(button('View the Notice')).toBeTruthy())
    expect(button('Publish Version 4')).toBeUndefined()
    const labels = [...document.body.querySelectorAll('.modal-buttons button')].map((b) => b.textContent?.trim())
    expect(labels).toEqual(['View the Notice', 'Close'])
    button('Close')!.click()
    expect(props.onclose).toHaveBeenCalled()
  })

  it('opens only an https address in the browser', async () => {
    show({ onpublish: vi.fn(async () => ({ ...OK, url: 'file:///etc/passwd' })) })
    pick('CC-BY-4.0')
    button('Publish')!.click()
    await vi.waitFor(() => expect(button('Open in Browser')).toBeTruthy())
    button('Open in Browser')!.click()
    expect(Browser.OpenURL).not.toHaveBeenCalled()
  })

  it('says why a build failed, and offers no Publish', () => {
    show({ prepared: null, prepareError: 'Could not prepare the article: preview gone' })
    expect(document.body.textContent).toContain('Could not prepare the article: preview gone')
    expect(document.body.textContent).not.toContain('Preparing the article…')
    expect(button('Publish')).toBeUndefined()
    expect(button('Close')).toBeTruthy()
  })

  it('waits for the build', () => {
    show({ prepared: null })
    expect(document.body.textContent).toContain('Preparing the article…')
    expect(button('Publish')!.disabled).toBe(true)
  })
})
