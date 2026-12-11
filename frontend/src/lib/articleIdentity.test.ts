import { describe, expect, it } from 'vitest'
import { withArticleId } from './articleIdentity'

describe('withArticleId', () => {
  it('adds the id as the last line of the block', () => {
    expect(withArticleId('---\ntitle: A\n---\nBody\n', 'art_x')).toBe(
      '---\ntitle: A\nhalmos-article: art_x\n---\nBody\n',
    )
  })
  it('replaces an existing value in place', () => {
    expect(withArticleId('---\nhalmos-article: old\ntitle: A\n---\nBody', 'art_x')).toBe(
      '---\nhalmos-article: art_x\ntitle: A\n---\nBody',
    )
  })
  it('keeps CRLF line endings', () => {
    expect(withArticleId('---\r\ntitle: A\r\n---\r\nBody\r\n', 'art_x')).toBe(
      '---\r\ntitle: A\r\nhalmos-article: art_x\r\n---\r\nBody\r\n',
    )
  })
  it('keeps comments and invalid YAML apart from the new line', () => {
    const doc = '---\n# note\ntitle: [unclosed\n  : : \n---\nBody'
    expect(withArticleId(doc, 'art_x')).toBe(
      '---\n# note\ntitle: [unclosed\n  : : \nhalmos-article: art_x\n---\nBody',
    )
  })
  it('handles an empty block', () => {
    expect(withArticleId('---\n---\nBody', 'art_x')).toBe('---\nhalmos-article: art_x\n---\nBody')
  })
  it('adds a block when there is none', () => {
    expect(withArticleId('Body\n', 'art_x')).toBe('---\nhalmos-article: art_x\n---\nBody\n')
    expect(withArticleId('Body\r\nmore\r\n', 'art_x')).toBe(
      '---\r\nhalmos-article: art_x\r\n---\r\nBody\r\nmore\r\n',
    )
  })

  it('replaces the first halmos-article line and removes any later ones', () => {
    expect(withArticleId('---\nhalmos-article: a\ntitle: A\nhalmos-article: b\n---\nBody', 'art_x')).toBe(
      '---\nhalmos-article: art_x\ntitle: A\n---\nBody',
    )
  })

  it('replaces a line with space before the colon', () => {
    expect(withArticleId('---\nhalmos-article : a\n---\nBody', 'art_x')).toBe('---\nhalmos-article: art_x\n---\nBody')
  })

  it('leaves an indented halmos-article line alone', () => {
    expect(withArticleId('---\nx:\n  halmos-article: a\n---\nBody', 'art_x')).toBe(
      '---\nx:\n  halmos-article: a\nhalmos-article: art_x\n---\nBody',
    )
  })
})
