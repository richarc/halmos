import { describe, it, expect } from 'vitest'
import type { ArticleState, PublishedRecord } from '../../bindings/hermes/models'
import { withArticleId } from './articleIdentity'
import { ARTICLE_ID_RE, articleFingerprint, editedSince, statusLabel, takedownText, versionRows } from './articleStatus'

const TEXT = '---\ntitle: Tides\n---\n# Tides\n'
const RECORD: PublishedRecord = {
  known: true, version: 2, url: 'https://halmos.pub/@ann/tides', status: 'published', updatedAt: '2026-12-09T10:02:00Z',
  fingerprint: articleFingerprint(TEXT), originalPath: '',
}
const NONE: PublishedRecord = { known: false, version: 0, url: '', status: '', updatedAt: '', fingerprint: '', originalPath: '' }
const STATE: ArticleState = {
  id: 'art_1', url: RECORD.url, status: 'published', version: 2, takedown: null,
  versions: [
    { version: 1, publishedAt: '2026-12-07T21:45:00Z', status: 'published', changeNote: '' },
    { version: 2, publishedAt: '2026-12-09T10:02:00Z', status: 'published', changeNote: 'Fixed Table 1' },
  ],
}

describe('articleFingerprint', () => {
  it('is the same once the id is written, replaced, or the line endings change', () => {
    const f = articleFingerprint(TEXT)
    expect(articleFingerprint(withArticleId(TEXT, 'art_8f3k'))).toBe(f)
    expect(articleFingerprint(withArticleId(withArticleId(TEXT, 'art_1'), 'art_2'))).toBe(f)
    expect(articleFingerprint(TEXT.replace(/\n/g, '\r\n'))).toBe(f)
    expect(articleFingerprint('# Hi\n')).toBe(articleFingerprint(withArticleId('# Hi\n', 'art_1')))
  })
  it('differs when the text or another key does', () => {
    const f = articleFingerprint(TEXT)
    expect(articleFingerprint(TEXT + 'x')).not.toBe(f)
    expect(articleFingerprint(TEXT.replace('title: Tides', 'title: Tidal'))).not.toBe(f)
    expect(articleFingerprint(TEXT.replace('# Tides', '# Tidse'))).not.toBe(f)
  })
})

describe('editedSince', () => {
  it('compares the text with what this Mac published', () => {
    expect(editedSince(RECORD, STATE, TEXT)).toBe(false)
    expect(editedSince(RECORD, null, TEXT + 'more')).toBe(true)
  })
  it('does not say when it cannot tell', () => {
    expect(editedSince(NONE, STATE, TEXT)).toBeNull()
    expect(editedSince({ ...RECORD, fingerprint: '' }, STATE, TEXT)).toBeNull()
    expect(editedSince({ ...RECORD, originalPath: '/a.md' }, STATE, TEXT)).toBeNull()
    expect(editedSince(RECORD, { ...STATE, version: 3 }, TEXT)).toBeNull()
  })
})

describe('statusLabel', () => {
  const label = (r: PublishedRecord, s: ArticleState | null, edited: boolean | null = false) => statusLabel(r, s, edited)
  it('shows nothing when nobody knows the article', () => expect(label(NONE, null)).toBeNull())
  it('answers from the record before the portal does', () => {
    expect(label(RECORD, null)).toEqual({ text: 'Published version 2', alert: false })
    expect(label(RECORD, null, true)).toEqual({ text: 'Published version 2, edited since', alert: false })
    expect(label({ ...RECORD, status: 'unpublished' }, null)?.text).toBe('Unpublished')
    expect(label({ ...RECORD, status: 'taken_down' }, null)).toEqual({ text: 'Taken down', alert: true })
  })
  it('answers from the portal alone for an article from another Mac', () =>
    expect(label(NONE, STATE, null)?.text).toBe('Published version 2'))
  it('lets the portal overrule the record', () => {
    expect(label(RECORD, { ...STATE, status: 'taken_down' }, true)).toEqual({ text: 'Taken down', alert: true })
    expect(label({ ...RECORD, status: 'taken_down' }, STATE)?.text).toBe('Published version 2')
  })
  it('names a copy, a newer version, and a latest version taken down', () => {
    expect(label({ ...RECORD, originalPath: '/a.md' }, STATE, null)?.text).toBe('Copy of a published article')
    expect(label(RECORD, { ...STATE, version: 3 }, null)?.text).toBe('Newer version published')
    const down = { ...STATE, versions: [STATE.versions![0], { ...STATE.versions![1], status: 'taken_down' }] }
    expect(label(RECORD, down)).toEqual({ text: 'Version 2 taken down', alert: true })
  })
})

describe('versionRows', () => {
  it('lists newest first and marks the latest and what was taken down', () => {
    const rows = versionRows({ ...STATE, versions: [{ ...STATE.versions![0], status: 'taken_down' }, STATE.versions![1]] })
    expect(rows.map((r) => [r.version, r.mark, r.note])).toEqual([[2, 'Latest', 'Fixed Table 1'], [1, 'Taken down', '']])
    expect(rows[0].date).toContain('2026')
  })
  it('copes with no list', () => expect(versionRows({ ...STATE, versions: null as never })).toEqual([]))
})

describe('takedownText', () => {
  const t = { scope: 'article', versions: [], grounds: 'terms', at: '2026-12-10T12:00:00Z', noticeURL: '' }
  it('says what, when and why', () => {
    expect(takedownText(t)).toMatch(/^Halmos Pub took this article down on .*2026.* for breaking the publishing terms\.$/)
    expect(takedownText({ ...t, scope: 'version', versions: [1], grounds: 'legal', at: '' })).toBe(
      'Halmos Pub took down version 1 for legal reasons.',
    )
    expect(takedownText({ ...t, scope: 'version', versions: [1, 2, 4], grounds: 'other', at: 'x' })).toBe(
      'Halmos Pub took down versions 1, 2 and 4.',
    )
  })
})

describe('ARTICLE_ID_RE', () => {
  it('takes only what the portal makes', () => {
    expect(ARTICLE_ID_RE.test('art_8f3k2m9q4x')).toBe(true)
    for (const bad of ['', 'art_', 'art_a b', '../x', 'art_a/b']) expect(ARTICLE_ID_RE.test(bad)).toBe(false)
  })
})
