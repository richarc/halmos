// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { parseFrontmatter } from './frontmatter'
import { readArticleDetails } from './articleDetails'
import {
  blockedReason,
  blockingProblems,
  prepareArticle,
  prepareFailure,
  remoteImageCache,
  publishMenuAction,
  publishRequest,
  recordArticleId,
  withChosenLicence,
  type Prepared,
} from './publishFlow'
import { articleFingerprint } from './articleStatus'

const DOC = '---\ntitle: Tides\nauthor: Ann Lee\n---\n# Tides\n\nAs [@moon] shows.\n'

function prepared(markdown = DOC, over: Partial<Prepared> = {}): Prepared {
  return {
    details: readArticleDetails(parseFrontmatter(markdown), null),
    checks: [],
    built: { html: '<p>x</p>', images: { 'images/1.png': 'AAAA' }, imageResults: [], references: [] },
    docPath: '/docs/tides.md',
    source: markdown,
    hasContents: false,
    contents: true,
    ...over,
  }
}

describe('withChosenLicence', () => {
  it('fills the licence the author picked and drops the "Choose a licence" error', () => {
    const d = withChosenLicence(prepared().details, 'CC-BY-4.0')
    expect(d.licence).toBe('CC-BY-4.0')
    expect(d.errors).toEqual([])
  })

  it('leaves a licence the document sets alone', () => {
    const p = prepared('---\ntitle: T\nauthor: A\nlicence: CC0-1.0\n---\n')
    expect(withChosenLicence(p.details, 'CC-BY-4.0').licence).toBe('CC0-1.0')
  })
})

describe('blockingProblems', () => {
  it('counts detail errors and error checks, not warnings', () => {
    const p = prepared(DOC, {
      checks: [
        { kind: 'citation', level: 'warning', label: 'w' },
        { kind: 'size', level: 'error', label: 'e' },
      ],
    })
    expect(blockingProblems(p, null)).toBe(2) // no licence, one size error
    expect(blockingProblems(p, 'CC-BY-4.0')).toBe(1)
    expect(blockingProblems({ ...p, checks: [p.checks[0]] }, 'CC-BY-4.0')).toBe(0)
  })
})

describe('blockedReason', () => {
  const size = { kind: 'size', level: 'error', label: 'e' } as const
  it('says what stops Publish, and nothing when nothing does', () => {
    expect(blockedReason(null, null)).toBe('Preparing the article…')
    expect(blockedReason(prepared(), null)).toBe('Choose a licence to publish.')
    expect(blockedReason(prepared(), 'CC-BY-4.0')).toBe('')
    const one = prepared(DOC, { checks: [size] })
    expect(blockedReason(one, 'CC-BY-4.0')).toBe('Fix the error under Checks to publish.')
    expect(blockedReason(one, null)).toBe('Choose a licence and fix the error under Checks to publish.')
    const two = prepared(DOC, { checks: [size, size] })
    expect(blockedReason(two, 'CC-BY-4.0')).toBe('Fix the 2 errors under Checks to publish.')
  })

  it('counts a licence the document sets wrongly as an error, not a choice to make', () => {
    const p = prepared('---\ntitle: T\nauthor: A\nlicence: nope\n---\n')
    expect(blockedReason(p, null)).toBe('Fix the error under Checks to publish.')
  })
})

describe('publishRequest', () => {
  it('is the contract body with the cited references', () => {
    const refs = [{ id: 'moon', type: 'book', title: 'Moon' }]
    const p = prepared(DOC, { built: { html: '<p>x</p>', images: { 'images/1.png': 'AAAA' }, imageResults: [], references: refs } })
    expect(publishRequest(p, 'CC-BY-4.0', 'art_1', 3)).toEqual({
      docPath: '/docs/tides.md',
      articleID: 'art_1',
      version: 3,
      html: '<p>x</p>',
      images: { 'images/1.png': 'AAAA' },
      metadata: { title: 'Tides', authors: [{ name: 'Ann Lee' }], licence: 'CC-BY-4.0', lang: 'en', references: refs },
      changeNote: '',
      fingerprint: articleFingerprint(DOC),
    })
  })

  it('carries the change note, trimmed, for a new version only', () => {
    expect(publishRequest(prepared(), 'CC-BY-4.0', 'art_1', 3, ' Fixed Table 1\n')?.changeNote).toBe('Fixed Table 1')
    expect(publishRequest(prepared(), 'CC-BY-4.0', '', 0, 'Fixed Table 1')?.changeNote).toBe('')
  })

  it('carries the topics when some are chosen', () => {
    expect(publishRequest(prepared(), 'CC-BY-4.0', 'art_1', 3, '', ['algebra'])?.metadata.topics).toEqual(['algebra'])
    expect(publishRequest(prepared(), 'CC-BY-4.0', 'art_1', 3)?.metadata).not.toHaveProperty('topics')
  })

  it('is null while anything blocks', () => {
    expect(publishRequest(prepared(), null, '', 0)).toBeNull()
    const p = prepared(DOC, { checks: [{ kind: 'unsaved', level: 'error', label: 'Save' }] })
    expect(publishRequest(p, 'CC-BY-4.0', '', 0)).toBeNull()
  })
})

describe('prepareArticle', () => {
  it('builds, cites, measures and checks the document', async () => {
    const root = document.createElement('div')
    root.innerHTML = '<p data-source-line="7">As <span class="cite-error">moon</span> shows.</p><img src="https://x/y.png">'
    const p = await prepareArticle({
      root,
      markdown: DOC,
      docPath: '/docs/tides.md',
      bibText: '@book{moon, title={Moon}, author={Ray, Sam}, year={2001}}',
      contents: true,
      bibliographyMissing: false,
      unknown: [],
      crossrefs: { missing: [{ key: 'fig:gone', line: 9 }], duplicates: [] },
      deps: {
        readImage: vi.fn(),
        readRemoteImage: vi.fn(async () => ({ base64: '', mime: '', error: 'not_found' })),
        toPng: vi.fn(),
        canvasToPng: vi.fn(),
      },
    })
    expect(p.docPath).toBe('/docs/tides.md')
    expect(p.source).toBe(DOC)
    expect(p.details.title).toBe('Tides')
    expect(p.built.references.map((r) => r.id)).toEqual(['moon'])
    expect(p.checks.map((c) => c.kind)).toEqual(['remote_image', 'crossref'])
  })

  it('reports an unsaved document as an error', async () => {
    const p = await prepareArticle({
      root: document.createElement('div'),
      markdown: DOC,
      docPath: '',
      bibText: '',
      contents: true,
      bibliographyMissing: false,
      unknown: [],
      crossrefs: { missing: [], duplicates: [] },
      deps: { readImage: vi.fn(), readRemoteImage: vi.fn(), toPng: vi.fn(), canvasToPng: vi.fn() },
    })
    expect(p.checks).toContainEqual({ kind: 'unsaved', level: 'error', label: 'Save the document before publishing' })
  })
})

describe('remoteImageCache', () => {
  const png = { base64: 'AA', mime: 'image/png', error: '' }

  it('downloads each URL once until cleared', async () => {
    const read = vi.fn(async () => png)
    const cache = remoteImageCache(read)
    expect(await cache.read('https://x/a.png')).toEqual(png)
    await cache.read('https://x/a.png')
    await Promise.all([cache.read('https://x/b.png'), cache.read('https://x/b.png')])
    expect(read).toHaveBeenCalledTimes(2)
    cache.clear()
    await cache.read('https://x/a.png')
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('keeps a failed download but not one that threw', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({ base64: '', mime: '', error: 'unreadable' })
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValue(png)
    const cache = remoteImageCache(read)
    expect((await cache.read('https://x/a.png')).error).toBe('unreadable')
    expect((await cache.read('https://x/a.png')).error).toBe('unreadable')
    await expect(cache.read('https://x/b.png')).rejects.toThrow('x')
    expect(await cache.read('https://x/b.png')).toEqual(png)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('serves rebuilds of the article from the cache', async () => {
    const read = vi.fn(async () => png)
    const cache = remoteImageCache(read)
    const root = document.createElement('div')
    root.innerHTML = '<img src="https://x/a.png">'
    const build = () =>
      prepareArticle({
        root,
        markdown: DOC,
        docPath: '/docs/tides.md',
        bibText: '',
        contents: true,
      bibliographyMissing: false,
        unknown: [],
        crossrefs: { missing: [], duplicates: [] },
        deps: { readImage: vi.fn(), readRemoteImage: cache.read, toPng: vi.fn(), canvasToPng: vi.fn() },
      })
    const first = await build()
    const second = await build()
    expect(read).toHaveBeenCalledTimes(1)
    expect(second.built.images).toEqual(first.built.images)
    expect(second.built.images).toEqual({ 'images/1.png': 'AA' })
  })
})

describe('recordArticleId', () => {
  it('writes the id into the text as it is at that moment, then saves', async () => {
    let text = DOC
    const replace = vi.fn((t: string) => (text = t))
    const save = vi.fn(async () => true)
    const doc = { text: () => text, replace, save }
    text = DOC + '\nTyped during the send.\n'
    expect(await recordArticleId('art_9', doc)).toBe('saved')
    expect(text).toContain('halmos-article: art_9')
    expect(text).toContain('Typed during the send.')
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('changes nothing when the document already carries the id', async () => {
    const text = '---\ntitle: T\nhalmos-article: art_9\n---\n'
    const doc = { text: () => text, replace: vi.fn(), save: vi.fn(async () => true) }
    expect(await recordArticleId('art_9', doc)).toBe('unchanged')
    expect(doc.replace).not.toHaveBeenCalled()
    expect(doc.save).not.toHaveBeenCalled()
  })

  it('says so when the save fails, keeping the id in the text', async () => {
    let text = DOC
    const doc = { text: () => text, replace: (t: string) => (text = t), save: vi.fn(async () => false) }
    expect(await recordArticleId('art_9', doc)).toBe('unsaved')
    expect(text).toContain('halmos-article: art_9')
  })

  it('writes and saves nothing when the id would not read back as written', async () => {
    const doc = { text: () => DOC, replace: vi.fn(), save: vi.fn(async () => true) }
    expect(await recordArticleId("'art_9'", doc)).toBe('unwritten')
    expect(doc.replace).not.toHaveBeenCalled()
    expect(doc.save).not.toHaveBeenCalled()
  })

  it('removes a second halmos-article line so the new id is the one read', async () => {
    let text = '---\nhalmos-article:\nhalmos-article: art_old\n---\n'
    const doc = { text: () => text, replace: (t: string) => (text = t), save: vi.fn(async () => true) }
    expect(await recordArticleId('art_9', doc)).toBe('saved')
    expect(text).toBe('---\nhalmos-article: art_9\n---\n')
  })
})

describe('publishMenuAction', () => {
  it('Publish… brings an open Publish dialog forward instead of starting again', () => {
    expect(publishMenuAction('publish', { open: false, sending: false })).toBe('open')
    expect(publishMenuAction('publish', { open: true, sending: false })).toBe('focus')
    expect(publishMenuAction('publish', { open: true, sending: true })).toBe('focus')
  })

  it('Unpublish… waits while the Publish dialog is open or a send is in flight', () => {
    expect(publishMenuAction('unpublish', { open: false, sending: false })).toBe('ask')
    expect(publishMenuAction('unpublish', { open: true, sending: false })).toBe('refuse')
    expect(publishMenuAction('unpublish', { open: false, sending: true })).toBe('refuse')
  })
})

describe('prepareFailure', () => {
  it('says the article could not be prepared, and why', () => {
    expect(prepareFailure(new Error('preview gone'))).toBe('Could not prepare the article: preview gone')
    expect(prepareFailure('boom')).toBe('Could not prepare the article: boom')
    expect(prepareFailure(undefined)).toBe('Could not prepare the article.')
  })
})
