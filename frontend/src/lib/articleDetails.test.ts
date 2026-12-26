import { describe, it, expect } from 'vitest'
import type { Frontmatter } from './frontmatter'
import {
  LICENCES,
  codePoints,
  isLanguageTag,
  normaliseOrcid,
  plainText,
  readArticleDetails,
  toMetadata,
} from './articleDetails'

function fm(over: Partial<Frontmatter> = {}): Frontmatter {
  return {
    body: '',
    title: 'A title',
    authors: [{ name: 'Ada Lovelace' }],
    lines: { title: 2, author: 3, abstract: 4, licence: 5, lang: 6 },
    bodyStartLine: 1,
    ...over,
  }
}

const fields = (d: ReturnType<typeof readArticleDetails>) => d.errors.map((e) => e.field)

describe('codePoints', () => {
  it('counts code points, not UTF-16 units', () => {
    expect(codePoints('😀'.repeat(300))).toBe(300)
  })
})

describe('title', () => {
  it('allows 300 code points and refuses 301', () => {
    expect(fields(readArticleDetails(fm({ title: '😀'.repeat(300) }), 'CC0-1.0'))).not.toContain('title')
    const d = readArticleDetails(fm({ title: '😀'.repeat(301) }), 'CC0-1.0')
    expect(d.errors).toContainEqual(expect.objectContaining({ field: 'title', line: 2 }))
  })
  it('is required', () => {
    const d = readArticleDetails(fm({ title: undefined, lines: {} }), 'CC0-1.0')
    expect(d.title).toBeNull()
    expect(d.errors).toContainEqual(expect.objectContaining({ field: 'title' }))
  })
  it('is reduced to plain text', () => {
    expect(readArticleDetails(fm({ title: 'On *bold* ideas' }), 'CC0-1.0').title).toBe('On bold ideas')
  })
})

describe('authors', () => {
  it('needs at least one', () => {
    expect(fields(readArticleDetails(fm({ authors: undefined }), 'CC0-1.0'))).toContain('authors')
    expect(fields(readArticleDetails(fm({ authors: [] }), 'CC0-1.0'))).toContain('authors')
  })
  it('allows 50 and refuses 51', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `A${i}` }))
    expect(fields(readArticleDetails(fm({ authors: many(50) }), 'CC0-1.0'))).not.toContain('authors')
    expect(fields(readArticleDetails(fm({ authors: many(51) }), 'CC0-1.0'))).toContain('authors')
  })
  it('limits a name to 200 code points', () => {
    expect(fields(readArticleDetails(fm({ authors: [{ name: 'x'.repeat(200) }] }), 'CC0-1.0'))).not.toContain('authors')
    expect(fields(readArticleDetails(fm({ authors: [{ name: 'x'.repeat(201) }] }), 'CC0-1.0'))).toContain('authors')
  })
  it('keeps affiliation in details but not in metadata', () => {
    const d = readArticleDetails(fm({ authors: [{ name: 'Ada', affiliation: 'Analytical Engine Co' }] }), 'CC0-1.0')
    expect(d.authors[0].affiliation).toBe('Analytical Engine Co')
    expect(toMetadata(d)!.authors[0]).not.toHaveProperty('affiliation')
  })
})

describe('orcid', () => {
  it('normalises', () => {
    expect(normaliseOrcid('0000-0002-1825-0097')).toBe('0000-0002-1825-0097')
    expect(normaliseOrcid('https://orcid.org/0000-0002-1694-233X')).toBe('0000-0002-1694-233X')
    expect(normaliseOrcid('0000-0002-1825-0098')).toBeNull()
    expect(normaliseOrcid('nonsense')).toBeNull()
  })
  it('reports a bad one on the author line', () => {
    const d = readArticleDetails(fm({ authors: [{ name: 'Ada', orcid: '0000-0002-1825-0098' }] }), 'CC0-1.0')
    expect(d.errors).toContainEqual(expect.objectContaining({ field: 'orcid', line: 3 }))
  })
  it('sends the normalised form', () => {
    const d = readArticleDetails(fm({ authors: [{ name: 'Ada', orcid: 'https://orcid.org/0000-0002-1694-233X' }] }), 'CC0-1.0')
    expect(toMetadata(d)!.authors[0].orcid).toBe('0000-0002-1694-233X')
  })
})

describe('abstract', () => {
  it('allows 3000 code points and refuses 3001', () => {
    expect(fields(readArticleDetails(fm({ abstract: 'x'.repeat(3000) }), 'CC0-1.0'))).not.toContain('abstract')
    const d = readArticleDetails(fm({ abstract: 'x'.repeat(3001) }), 'CC0-1.0')
    expect(d.errors).toContainEqual(expect.objectContaining({ field: 'abstract', line: 4 }))
  })
  it('is optional', () => {
    expect(readArticleDetails(fm(), 'CC0-1.0').abstract).toBeNull()
  })
  it('keeps paragraph breaks as one blank line', () => {
    const d = readArticleDetails(fm({ abstract: 'One *a*.\n\n\n\nTwo\nlines.' }), 'CC0-1.0')
    expect(d.abstract).toBe('One a.\n\nTwo lines.')
  })
})

describe('licence', () => {
  it('lists the eight ids', () => {
    expect(LICENCES.map((l) => l.id)).toEqual([
      'CC-BY-4.0', 'CC-BY-SA-4.0', 'CC-BY-NC-4.0', 'CC-BY-NC-SA-4.0',
      'CC-BY-ND-4.0', 'CC-BY-NC-ND-4.0', 'CC0-1.0', 'all-rights-reserved',
    ])
  })
  it('takes the document licence over the chosen one', () => {
    const d = readArticleDetails(fm({ licence: 'CC-BY-4.0' }), 'CC0-1.0')
    expect(d.licence).toBe('CC-BY-4.0')
    expect(d.licenceFromDocument).toBe(true)
  })
  it('refuses an unknown document licence, naming the ids', () => {
    const d = readArticleDetails(fm({ licence: 'CC-BY' }), null)
    const e = d.errors.find((x) => x.field === 'licence')!
    expect(e.line).toBe(5)
    for (const l of LICENCES) expect(e.message).toContain(l.id)
  })
  it('needs a choice when the document has none', () => {
    const d = readArticleDetails(fm(), null)
    expect(d.errors).toContainEqual(expect.objectContaining({ field: 'licence' }))
    expect(d.licence).toBeNull()
  })
  it('uses the chosen licence', () => {
    const d = readArticleDetails(fm(), 'CC0-1.0')
    expect(d.licence).toBe('CC0-1.0')
    expect(d.licenceFromDocument).toBe(false)
  })
  it('treats an empty licence key as none', () => {
    const d = readArticleDetails(fm(), 'CC0-1.0')
    expect(d.licenceFromDocument).toBe(false)
  })
})

describe('lang', () => {
  it('recognises tags', () => {
    for (const t of ['en', 'fr-CA', 'zh-Hant-TW']) expect(isLanguageTag(t)).toBe(true)
    for (const t of ['english', 'en_GB', '']) expect(isLanguageTag(t)).toBe(false)
  })
  it('defaults to en', () => {
    expect(readArticleDetails(fm(), 'CC0-1.0').lang).toBe('en')
  })
  it('refuses a bad tag', () => {
    const d = readArticleDetails(fm({ lang: 'en_GB' }), 'CC0-1.0')
    expect(d.errors).toContainEqual(expect.objectContaining({ field: 'lang', line: 6 }))
  })
  it('refuses a tag over 35 bytes', () => {
    const long = 'en-' + 'abcdefgh-'.repeat(4) + 'abcdefgh'
    expect(long.length).toBeGreaterThan(35)
    expect(fields(readArticleDetails(fm({ lang: long }), 'CC0-1.0'))).toContain('lang')
  })
})

describe('plainText', () => {
  it('drops markup and keeps maths', () => {
    expect(plainText('A *bold* [link](http://x) and $\\alpha$')).toBe('A bold link and $\\alpha$')
  })
})

describe('toMetadata', () => {
  it('is null while an error stands, and complete otherwise', () => {
    expect(toMetadata(readArticleDetails(fm(), null))).toBeNull()
    expect(toMetadata(readArticleDetails(fm({ abstract: 'Hi' }), 'CC0-1.0'))).toEqual({
      title: 'A title',
      authors: [{ name: 'Ada Lovelace' }],
      abstract: 'Hi',
      licence: 'CC0-1.0',
      lang: 'en',
    })
  })
  it('reports hasDate', () => {
    expect(readArticleDetails(fm({ date: '2026-01-01' }), 'CC0-1.0').hasDate).toBe(true)
    expect(readArticleDetails(fm(), 'CC0-1.0').hasDate).toBe(false)
  })
})

describe('keywords', () => {
  const read = (keywords: string[]) =>
    readArticleDetails(fm({ keywords, lines: { keywords: 7 } }), 'CC0-1.0')
  it('allows ten and refuses eleven, with the line', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `k${i}`)
    expect(fields(read(many(10)))).not.toContain('keywords')
    expect(read(many(11)).errors).toContainEqual(expect.objectContaining({ field: 'keywords', line: 7 }))
  })
  it('limits one to 60 code points', () => {
    expect(fields(read(['😀'.repeat(60)]))).not.toContain('keywords')
    expect(fields(read(['😀'.repeat(61)]))).toContain('keywords')
  })
  it('refuses two that differ only in capitals', () => {
    expect(fields(read(['moon', 'Moon']))).toContain('keywords')
  })
  it('are sent only when there are some', () => {
    expect(toMetadata(read(['moon']))?.keywords).toEqual(['moon'])
    expect(toMetadata(read([]))).not.toHaveProperty('keywords')
  })
})
