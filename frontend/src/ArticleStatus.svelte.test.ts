// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, unmount, flushSync } from 'svelte'
import type { ArticleState, PortalError, PublishedRecord } from '../bindings/hermes/models'

const { PortalService } = vi.hoisted(() => ({ PortalService: { OpenPortalURL: vi.fn(async (_url: string) => null) } }))
vi.mock('../bindings/hermes', () => ({ PortalService }))
vi.mock('@wailsio/runtime', () => ({ Browser: { OpenURL: vi.fn() } }))

import { Browser } from '@wailsio/runtime'
import ArticleStatus from './ArticleStatus.svelte'

const URL = 'https://halmos.pub/@ann/tides'
const NONE: PublishedRecord = { known: false, version: 0, url: '', status: '', updatedAt: '', fingerprint: '', originalPath: '' }
const RECORD: PublishedRecord = { ...NONE, known: true, version: 2, url: URL, status: 'published', updatedAt: '2026-12-09T10:02:00Z' }
const ARTICLE: ArticleState = {
  id: 'art_1', url: URL, status: 'published', version: 2, takedown: null,
  versions: [
    { version: 1, publishedAt: '2026-12-07T12:00:00Z', status: 'published', changeNote: '' },
    { version: 2, publishedAt: '2026-12-09T12:00:00Z', status: 'published', changeNote: 'Fixed Table 1' },
  ],
}

let cmp: ReturnType<typeof mount> | undefined
function show(over: Record<string, unknown> = {}) {
  const props = {
    open: true, articleID: 'art_1', record: RECORD, article: ARTICLE as ArticleState | null, error: null as PortalError | null,
    checking: false, edited: null as boolean | null, onpublish: vi.fn(), onconnect: vi.fn(), onclose: vi.fn(), ...over,
  }
  cmp = mount(ArticleStatus, { target: document.body, props })
  flushSync()
  return props
}
const text = () => document.body.textContent!.replace(/\s+/g, ' ')
const button = (label: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)

afterEach(() => {
  if (cmp) unmount(cmp)
  cmp = undefined
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('ArticleStatus', () => {
  it('shows the address and the versions, newest first, with their notes', () => {
    show({ edited: true })
    expect(text()).toContain(URL)
    expect(text()).toContain('The text has been edited since version 2 was published.')
    const rows = [...document.body.querySelectorAll('.article-versions li')].map((l) => l.textContent!.replace(/\s+/g, ' '))
    expect(rows[0]).toMatch(/Version 2 .*2026.*Latest.*Fixed Table 1/)
    expect(rows[1]).toContain('Version 1')
    button('Open in Browser')!.click()
    expect(Browser.OpenURL).toHaveBeenCalledWith(URL)
  })

  it('says what an unedited text does not cover', () => {
    show({ edited: false })
    expect(text()).toContain('The text is the same as version 2. Changes to images and the bibliography are not checked.')
  })

  it('shows the record while the portal is asked, and when it cannot be', () => {
    show({ article: null, checking: true })
    expect(text()).toContain('Version 2 is published')
    expect(text()).toContain('Checking Halmos Pub…')
    unmount(cmp!)
    document.body.innerHTML = ''
    const props = show({ article: null, error: { status: 0, code: 'signed_out' } })
    expect(text()).toContain('Version 2 is published')
    button('Connect…')!.click()
    expect(props.onconnect).toHaveBeenCalled()
  })

  it('says why an article was taken down, links the notice and offers no publish', () => {
    show({
      article: {
        ...ARTICLE, status: 'taken_down',
        takedown: { scope: 'article', versions: [], grounds: 'legal', at: '', noticeURL: 'https://www.halmoseditor.com/n/1' },
      },
    })
    expect(text()).toContain('Halmos Pub took this article down for legal reasons.')
    expect(button('Publish New Version…')).toBeUndefined()
    button('View the Notice')!.click()
    expect(PortalService.OpenPortalURL).toHaveBeenCalledWith('https://www.halmoseditor.com/n/1')
  })

  it('still offers a new version when one version was taken down', () => {
    const props = show({
      article: { ...ARTICLE, takedown: { scope: 'version', versions: [1], grounds: 'terms', at: '', noticeURL: '' } },
    })
    expect(text()).toContain('Halmos Pub took down version 1 for breaking the publishing terms.')
    button('Publish New Version…')!.click()
    expect(props.onpublish).toHaveBeenCalled()
  })

  it('names a newer version from another Mac', () => {
    show({ article: { ...ARTICLE, version: 3 } })
    expect(text()).toContain('Version 3 was published from another Mac. This Mac last published version 2.')
  })

  it('says a document without an id, or of another account, is not published from here', () => {
    show({ articleID: '', record: NONE, article: null })
    expect(text()).toContain('This document is not published.')
    expect(button('Copy Link')).toBeUndefined()
    expect(button('Publish…')).toBeDefined()
    unmount(cmp!)
    document.body.innerHTML = ''
    show({ record: NONE, article: null, error: { status: 404, code: 'not_found' } })
    expect(text()).toContain("This document's article is not on this account.")
  })

  it('never opens an address that is not https', () => {
    show({ article: null, record: { ...RECORD, url: 'file:///etc/passwd' } })
    button('Open in Browser')!.click()
    expect(Browser.OpenURL).not.toHaveBeenCalled()
  })
})
