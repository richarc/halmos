import { describe, it, expect } from 'vitest'
import type { ArticleSummary, LocalArticle } from '../../bindings/hermes/models'
import { articleFingerprint } from './articleStatus'
import { documentRow, standing } from './myArticles'

const article = (over: Partial<ArticleSummary> = {}): ArticleSummary => ({
  id: 'art_x', title: 'Tides', url: 'https://halmos.pub/@a/tides', status: 'published', version: 2,
  updatedAt: '2026-12-12T16:30:00Z', takedown: null, ...over,
})
const TEXT = '---\nhalmos-article: art_x\n---\n# Hi\n'
const local = (over: Partial<LocalArticle> = {}, version = 2): LocalArticle => ({
  record: {
    known: true, version, url: '', status: 'published', updatedAt: '', fingerprint: articleFingerprint(TEXT), originalPath: '',
  },
  path: '/docs/paper.md', found: true, content: TEXT, ...over,
})
const NONE: LocalArticle = {
  record: { known: false, version: 0, url: '', status: '', updatedAt: '', fingerprint: '', originalPath: '' },
  path: '', found: false, content: '',
}

describe('standing', () => {
  it('gives the version and its date', () => {
    expect(standing(article())).toMatch(/^Version 2, .*2026/)
    expect(standing(article({ updatedAt: '' }))).toBe('Version 2')
  })
  it('says what is off the site', () => {
    expect(standing(article({ status: 'unpublished' }))).toBe('Unpublished')
    expect(standing(article({ status: 'taken_down' }))).toBe('Halmos Pub took this article down.')
    const takedown = { scope: 'article', versions: [1], grounds: 'terms', at: '', noticeURL: '' }
    expect(standing(article({ status: 'taken_down', takedown }))).toBe(
      'Halmos Pub took this article down for breaking the publishing terms.',
    )
  })
  it('keeps the version when only an earlier one was taken down', () => {
    const takedown = { scope: 'version', versions: [1], grounds: 'legal', at: '', noticeURL: '' }
    expect(standing(article({ updatedAt: '', takedown }))).toBe('Version 2. Halmos Pub took down version 1 for legal reasons.')
  })
})

describe('documentRow', () => {
  it('says whether the document was edited since', () => {
    expect(documentRow(article(), local(), null)).toEqual({ path: '/docs/paper.md', text: 'paper.md: not edited since version 2' })
    expect(documentRow(article(), local({ content: TEXT + 'More.' }), null).text).toBe('paper.md: edited since version 2')
  })
  it('says nothing of edits it cannot tell', () => {
    const old = local()
    old.record = { ...old.record, fingerprint: '' }
    expect(documentRow(article(), old, null).text).toBe('paper.md')
  })
  it('does not compare with a version from another Mac', () => {
    expect(documentRow(article({ version: 3 }), local(), null).text).toBe('paper.md: version 3 was published from another Mac')
  })
  it('says where a document that is gone was, with nothing to open', () => {
    expect(documentRow(article(), local({ found: false, content: '' }), null)).toEqual({
      path: '', text: 'Its document is no longer at /docs/paper.md',
    })
  })
  it('says so without a record', () => {
    expect(documentRow(article(), NONE, null)).toEqual({ path: '', text: 'This Mac has no record of its document' })
  })
  it('judges the open document by the editor, under its present name', () => {
    const open = { id: 'art_x', path: '/docs/renamed.md', edited: true }
    expect(documentRow(article(), local({ found: false, content: '' }), open)).toEqual({
      path: '/docs/renamed.md', text: 'renamed.md: edited since version 2',
    })
    expect(documentRow(article(), NONE, { ...open, edited: null }).text).toBe('renamed.md')
    expect(documentRow(article(), local(), { ...open, id: 'art_other' }).path).toBe('/docs/paper.md')
  })
})
