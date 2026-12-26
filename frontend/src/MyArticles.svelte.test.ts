// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { mount, unmount, flushSync } from 'svelte'

const { PortalService, Browser } = vi.hoisted(() => ({
  PortalService: { Articles: vi.fn(), LocalArticle: vi.fn(), OpenPortalURL: vi.fn(async (_url: string) => null) },
  Browser: { OpenURL: vi.fn(async (_url: string) => {}) },
}))
vi.mock('../bindings/hermes', () => ({ PortalService }))
vi.mock('@wailsio/runtime', () => ({ Browser }))

import MyArticles from './MyArticles.svelte'

const NONE = {
  record: { known: false, version: 0, url: '', status: '', updatedAt: '', fingerprint: '', originalPath: '' },
  path: '', found: false, content: '',
}
const article = (over: Record<string, unknown> = {}) => ({
  id: 'art_x', title: 'Tides', url: 'https://halmos.pub/@a/tides', status: 'published', version: 2, updatedAt: '', takedown: null, ...over,
})
const list = (articles: unknown[], over: Record<string, unknown> = {}) => ({
  available: true, profileURL: 'https://halmos.pub/@a', articles, error: null, ...over,
})

let cleanup: (() => void) | undefined
beforeEach(() => {
  vi.clearAllMocks()
  PortalService.LocalArticle.mockResolvedValue(NONE)
})
afterEach(() => {
  cleanup?.()
  cleanup = undefined
  document.body.innerHTML = ''
})

function show() {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const onopen = vi.fn()
  const cmp = mount(MyArticles, { target, props: { openDoc: null, onopen } })
  flushSync()
  cleanup = () => unmount(cmp)
  return { target, onopen }
}
const button = (root: HTMLElement, label: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)

describe('MyArticles', () => {
  it('lists the articles, and opens the article, the profile and the document', async () => {
    PortalService.Articles.mockResolvedValueOnce(list([article()]))
    PortalService.LocalArticle.mockResolvedValueOnce({
      ...NONE, record: { ...NONE.record, known: true, version: 2 }, path: '/docs/paper.md', found: true, content: '# Hi',
    })
    const { target, onopen } = show()
    expect(target.textContent).toContain('Reading your articles…')
    await vi.waitFor(() => expect(button(target, 'Open Document')).toBeTruthy())
    expect(PortalService.LocalArticle).toHaveBeenCalledExactlyOnceWith('art_x')
    expect(target.textContent).toContain('Tides')
    expect(target.textContent).toContain('Version 2')
    expect(target.textContent).not.toContain('Reading your articles…')
    button(target, 'halmos.pub/@a/tides')!.click()
    expect(Browser.OpenURL).toHaveBeenLastCalledWith('https://halmos.pub/@a/tides')
    button(target, 'View Profile')!.click()
    expect(Browser.OpenURL).toHaveBeenLastCalledWith('https://halmos.pub/@a')
    button(target, 'Open Document')!.click()
    expect(onopen).toHaveBeenCalledExactlyOnceWith('/docs/paper.md')
  })

  it('shows the address of an article that is off the site as text, and its notice', async () => {
    const takedown = { scope: 'article', versions: [1], grounds: 'legal', at: '', noticeURL: 'https://www.halmoseditor.com/n/1' }
    PortalService.Articles.mockResolvedValueOnce(list([article({ title: '', status: 'taken_down', takedown })]))
    const { target } = show()
    await vi.waitFor(() => expect(target.textContent).toContain('Title no longer kept'))
    expect(target.textContent).toContain('halmos.pub/@a/tides')
    expect(button(target, 'halmos.pub/@a/tides')).toBeUndefined()
    button(target, 'View the Notice')!.click()
    expect(PortalService.OpenPortalURL).toHaveBeenCalledWith('https://www.halmoseditor.com/n/1')
  })

  it('draws a title as text', async () => {
    PortalService.Articles.mockResolvedValueOnce(list([article({ title: '<img src=x>' })]))
    const { target } = show()
    await vi.waitFor(() => expect(target.textContent).toContain('<img src=x>'))
    expect(target.querySelector('img')).toBeNull()
  })

  it('says when nothing is published yet', async () => {
    PortalService.Articles.mockResolvedValueOnce(list([], { profileURL: '' }))
    const { target } = show()
    await vi.waitFor(() => expect(target.textContent).toContain('Nothing published yet.'))
    expect(button(target, 'View Profile')).toBeUndefined()
  })

  it('shows nothing for a portal without the list', async () => {
    PortalService.Articles.mockResolvedValueOnce(list([], { available: false }))
    const { target } = show()
    await vi.waitFor(() => expect(target.textContent?.trim()).toBe(''))
  })

  it.each([
    ['answers an error', () => PortalService.Articles.mockResolvedValueOnce(list([], { error: { status: 0, code: 'network' } }))],
    ['throws', () => PortalService.Articles.mockRejectedValueOnce(new Error('x'))],
  ])('offers to try again when the list %s', async (_how, arrange) => {
    arrange()
    const { target } = show()
    await vi.waitFor(() => expect(target.textContent).toContain('Your articles could not be read.'))
    PortalService.Articles.mockResolvedValueOnce(list([article()]))
    button(target, 'Try Again')!.click()
    await vi.waitFor(() => expect(target.textContent).toContain('Tides'))
    expect(target.textContent).not.toContain('could not be read')
  })

  it('still lists an article whose document cannot be looked up', async () => {
    PortalService.Articles.mockResolvedValueOnce(list([article(), article({ id: 'art_y', title: 'Waves' })]))
    PortalService.LocalArticle.mockRejectedValueOnce(new Error('x'))
    const { target } = show()
    await vi.waitFor(() => expect(target.textContent).toContain('This Mac has no record of its document'))
    expect(target.textContent).toContain('Tides')
    expect(target.textContent).toContain('Waves')
  })
})
