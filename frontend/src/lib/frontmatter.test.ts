import { describe, it, expect } from 'vitest'
import { parseFrontmatter, frontmatterKeyChange, hasTitleBlock } from './frontmatter'

describe('parseFrontmatter', () => {
  it('extracts bibliography and csl and strips the block', () => {
    const doc = '---\nbibliography: refs.bib\ncsl: ieee\n---\n# Title\n'
    const fm = parseFrontmatter(doc)
    expect(fm.bibliography).toBe('refs.bib')
    expect(fm.csl).toBe('ieee')
    expect(fm.body).toBe('# Title\n')
  })

  it('extracts the reference formatting keys as raw text', () => {
    const fm = parseFrontmatter(
      '---\ncitation-et-al-min: 3\ncitation-et-al-use-first: 1\ncitation-et-al-subsequent-min: 2\n' +
        'citation-et-al-subsequent-use-first: 1\ncitation-et-al-use-last: false\nbibliography-et-al-min: 7\n' +
        'bibliography-et-al-use-first: 6\nbibliography-et-al-use-last: true\n---\nBody\n',
    )
    expect(fm['citation-et-al-min']).toBe('3')
    expect(fm['citation-et-al-use-first']).toBe('1')
    expect(fm['citation-et-al-subsequent-min']).toBe('2')
    expect(fm['citation-et-al-subsequent-use-first']).toBe('1')
    expect(fm['citation-et-al-use-last']).toBe('false')
    expect(fm['bibliography-et-al-min']).toBe('7')
    expect(fm['bibliography-et-al-use-first']).toBe('6')
    expect(fm['bibliography-et-al-use-last']).toBe('true')
  })

  it('extracts toc and toc-depth', () => {
    const fm = parseFrontmatter('---\ntoc: true\ntoc-depth: 2\n---\nBody\n')
    expect(fm.toc).toBe('true')
    expect(fm['toc-depth']).toBe('2')
    expect(fm.body).toBe('Body\n')
  })

  it('extracts header and footer', () => {
    const fm = parseFrontmatter('---\nheader: "{title}: draft"\nfooter: Page {page} of {pages}\n---\nBody\n')
    expect(fm.header).toBe('{title}: draft')
    expect(fm.footer).toBe('Page {page} of {pages}')
  })

  it('drops a trailing YAML comment from an unquoted value', () => {
    const fm = parseFrontmatter('---\ntoc: true  # a [[toc]] paragraph positions the contents\n---\nBody')
    expect(fm.toc).toBe('true')
  })

  it('keeps a # that is part of the value', () => {
    const fm = parseFrontmatter('---\nbibliography: refs#2.bib\ncsl: "a # b"\n---\nBody')
    expect(fm.bibliography).toBe('refs#2.bib')
    expect(fm.csl).toBe('a # b')
  })

  it('handles quoted values and extra whitespace', () => {
    const doc = '---\nbibliography:  "my refs.bib"\n---\nText'
    const fm = parseFrontmatter(doc)
    expect(fm.bibliography).toBe('my refs.bib')
  })

  it('ignores unknown keys but still strips the block', () => {
    const doc = '---\ntitle: My Paper\n---\nText'
    const fm = parseFrontmatter(doc)
    expect(fm.bibliography).toBeUndefined()
    expect(fm.body).toBe('Text')
  })

  it('returns the document unchanged when there is no frontmatter', () => {
    expect(parseFrontmatter('# Just a doc').body).toBe('# Just a doc')
  })

  it('does not treat a mid-document --- as frontmatter', () => {
    const doc = 'Intro\n\n---\nbibliography: x.bib\n---\n'
    const fm = parseFrontmatter(doc)
    expect(fm.bibliography).toBeUndefined()
    expect(fm.body).toBe(doc)
  })

  it('strips an empty frontmatter block', () => {
    expect(parseFrontmatter('---\n---\n# Title').body).toBe('# Title')
  })

  it('parses a block written with CRLF line endings', () => {
    const doc = '---\r\nbibliography: refs.bib\r\ncsl: ieee\r\n---\r\n# Title\r\n'
    const fm = parseFrontmatter(doc)
    expect(fm.bibliography).toBe('refs.bib')
    expect(fm.csl).toBe('ieee')
    expect(fm.body).toBe('# Title\r\n')
  })

  it('handles an unterminated CRLF block as plain text', () => {
    const doc = '---\r\nbibliography: refs.bib\r\nno closing fence'
    expect(parseFrontmatter(doc).body).toBe(doc)
  })

  it('does not accept a longer run of dashes as the closing fence', () => {
    const doc = '---\ncsl: apa\n----\nstill inside\n---\nreal body'
    const fm = parseFrontmatter(doc)
    expect(fm.csl).toBe('apa')
    expect(fm.body).toBe('real body')
  })

  it('handles an unterminated frontmatter block as plain text', () => {
    const doc = '---\nbibliography: refs.bib\nno closing fence'
    expect(parseFrontmatter(doc).body).toBe(doc)
  })
})

describe('bodyStartLine', () => {
  it('is 1 when there is no frontmatter', () => {
    expect(parseFrontmatter('# Title\n').bodyStartLine).toBe(1)
  })

  it('is the first line after the closing fence', () => {
    // ---(1) bibliography(2) ---(3) → body starts on line 4
    expect(parseFrontmatter('---\nbibliography: r.bib\n---\n# Title\n').bodyStartLine).toBe(4)
  })

  it('counts a multi-line block', () => {
    const src = '---\na: 1\nb: 2\nc: 3\n---\nbody\n'
    expect(parseFrontmatter(src).bodyStartLine).toBe(6)
  })

  it('is 1 for an unterminated block, which is not frontmatter', () => {
    expect(parseFrontmatter('---\nnot closed\n# Title\n').bodyStartLine).toBe(1)
  })
})

describe('frontmatterKeyChange', () => {
  const apply = (doc: string, key: string, value: string) => {
    const c = frontmatterKeyChange(doc, key, value)
    return doc.slice(0, c.from) + c.insert + doc.slice(c.to)
  }

  it('replaces an existing csl line', () => {
    const doc = '---\nbibliography: refs.bib\ncsl: "apa"\n---\n# T\n'
    expect(apply(doc, 'csl', 'ieee')).toBe('---\nbibliography: refs.bib\ncsl: ieee\n---\n# T\n')
  })

  it('replaces the last of two csl lines, the one parseFrontmatter reads', () => {
    const doc = '---\ncsl: apa\ncsl: chicago\n---\n# T\n'
    const out = apply(doc, 'csl', 'ieee')
    expect(out).toBe('---\ncsl: apa\ncsl: ieee\n---\n# T\n')
    expect(parseFrontmatter(out).csl).toBe('ieee')
  })

  it('adds csl before the closing fence', () => {
    const doc = '---\nbibliography: refs.bib\n---\n# T\n'
    expect(apply(doc, 'csl', 'ieee')).toBe('---\nbibliography: refs.bib\ncsl: ieee\n---\n# T\n')
  })

  it('creates a frontmatter block when there is none', () => {
    expect(apply('# T\n', 'csl', 'ieee')).toBe('---\ncsl: ieee\n---\n# T\n')
  })

  it('handles an empty block and CRLF documents', () => {
    expect(apply('---\n---\nx', 'csl', 'ieee')).toBe('---\ncsl: ieee\n---\nx')
    expect(apply('---\r\ncsl: apa\r\n---\r\nx', 'csl', 'ieee')).toBe('---\r\ncsl: ieee\r\n---\r\nx')
    expect(apply('---\r\nbibliography: a.bib\r\n---\r\nx', 'csl', 'ieee')).toBe(
      '---\r\nbibliography: a.bib\r\ncsl: ieee\r\n---\r\nx',
    )
    expect(apply('# T\r\n', 'csl', 'ieee')).toBe('---\r\ncsl: ieee\r\n---\r\n# T\r\n')
  })

  it('quotes values plain YAML would misread, and only those', () => {
    expect(apply('# T', 'csl', 'my styles/x.csl')).toContain('csl: my styles/x.csl\n')
    expect(apply('# T', 'csl', 'a: b')).toContain('csl: "a: b"\n')
    expect(apply('# T', 'csl', 'a #b')).toContain('csl: "a #b"\n')
    expect(apply('# T', 'csl', ' x')).toContain('csl: " x"\n')
  })

  it('does not match a longer key or text outside the block', () => {
    const doc = '---\ncsl-note: x\n---\ncsl: body\n'
    expect(apply(doc, 'csl', 'ieee')).toBe('---\ncsl-note: x\ncsl: ieee\n---\ncsl: body\n')
  })

  it('reads back exactly what it wrote', () => {
    const values = [
      'styles/x.csl', 'my styles/x.csl', 'a#b.csl', 'a: b.csl',
      'my "x": b.csl', 'a\\b:c.csl', "'q'.csl", '"q".csl',
    ]
    for (const value of values) {
      for (const doc of ['# T\n', '---\nbibliography: r.bib\n---\n# T\n', '---\ncsl: old\n---\nx']) {
        expect(parseFrontmatter(apply(doc, 'csl', value)).csl).toBe(value)
      }
    }
  })
})

const fmOf = (block: string) => parseFrontmatter(`---\n${block}\n---\nBody\n`)

describe('metadata', () => {
  it('reads a title, quoted or not', () => {
    expect(fmOf('title: "Yield: a study"').title).toBe('Yield: a study')
    expect(fmOf("title: 'It''s'").title).toBe("It's")
  })

  it('reads a single author as a name', () => {
    expect(fmOf('author: Ada Lovelace').authors).toEqual([{ name: 'Ada Lovelace' }])
  })

  it('reads a flow list of authors', () => {
    expect(fmOf('author: [Ada Lovelace, Mary Somerville]').authors).toEqual([
      { name: 'Ada Lovelace' },
      { name: 'Mary Somerville' },
    ])
  })

  it('reads a block list mixing maps and names', () => {
    const fm = fmOf(
      'author:\n  - name: Ada Lovelace\n    affiliation: University of London\n  - Mary Somerville',
    )
    expect(fm.authors).toEqual([
      { name: 'Ada Lovelace', affiliation: 'University of London' },
      { name: 'Mary Somerville' },
    ])
  })

  it('drops entries without a string name and ignores other fields', () => {
    const fm = fmOf(
      'author:\n  - affiliation: Nowhere\n  - name: 42\n  - name: Ada Lovelace\n    email: ada@example.org',
    )
    expect(fm.authors).toEqual([{ name: 'Ada Lovelace' }])
  })

  it('reads abstracts in literal, folded and plain styles', () => {
    expect(fmOf('abstract: |\n  One.\n  Two.').abstract).toBe('One.\nTwo.\n')
    expect(fmOf('abstract: >-\n  One.\n  Two.').abstract).toBe('One. Two.')
    expect(fmOf('abstract: One line.').abstract).toBe('One line.')
  })

  it('locates the abstract in the document', () => {
    expect(parseFrontmatter('---\ntitle: T\nabstract: |\n  First line.\n---\n').abstractLine).toBe(4)
    expect(parseFrontmatter('---\ntitle: T\nabstract: One line.\n---\n').abstractLine).toBe(3)
  })

  it('keeps a date as the string written', () => {
    expect(fmOf('date: 26 October 2026').date).toBe('26 October 2026')
    expect(fmOf('date: 2026-10-26').date).toBe('2026-10-26')
  })

  it('shows a number-like date or title as written', () => {
    expect(fmOf('date: 2026.10').date).toBe('2026.10')
    expect(fmOf('title: 1.50').title).toBe('1.50')
    expect(fmOf('date: 2026').date).toBe('2026')
  })

  it('leaves the six keys working when the block is not valid YAML', () => {
    const fm = parseFrontmatter('---\ncsl: ieee\nfooter: Page {page}: draft\ntitle: T\n---\n')
    expect(fm.csl).toBe('ieee')
    expect(fm.footer).toBe('Page {page}: draft')
    expect(fm.title).toBeUndefined()
  })

  it('adds nothing for a block without the four keys', () => {
    const fm = fmOf('csl: ieee')
    expect(hasTitleBlock(fm)).toBe(false)
    expect(fm).toEqual({ body: 'Body\n', bodyStartLine: 4, csl: 'ieee', lines: {} })
  })

  it('reports a title block when any of the four keys is set', () => {
    expect(hasTitleBlock(fmOf('title: T'))).toBe(true)
    expect(hasTitleBlock(fmOf('author: Ada'))).toBe(true)
    expect(hasTitleBlock(fmOf('date: 2026'))).toBe(true)
    expect(hasTitleBlock(fmOf('abstract: A'))).toBe(true)
  })

  it('frontmatterKeyChange ignores an indented key inside an abstract', () => {
    const doc = '---\nabstract: |\n  csl: x\ncsl: apa\n---\nBody\n'
    const c = frontmatterKeyChange(doc, 'csl', 'ieee')
    expect(doc.slice(0, c.from) + c.insert + doc.slice(c.to)).toBe(
      '---\nabstract: |\n  csl: x\ncsl: ieee\n---\nBody\n',
    )
  })
})

describe('publishing keys', () => {
  const fmOf = (block: string) => parseFrontmatter(`---\n${block}\n---\nBody\n`)

  it('reads licence, and license as a fallback', () => {
    expect(fmOf('licence: CC-BY-4.0').licence).toBe('CC-BY-4.0')
    expect(fmOf('license: CC0-1.0').licence).toBe('CC0-1.0')
    expect(fmOf('license: CC0-1.0\nlicence: CC-BY-4.0').licence).toBe('CC-BY-4.0')
    expect(fmOf('licence: CC-BY-4.0\nlicense: CC0-1.0').licence).toBe('CC-BY-4.0')
  })

  it('reads lang', () => {
    expect(fmOf('lang: fr-CA').lang).toBe('fr-CA')
  })

  it('reads halmos-article, even from a block that is not valid YAML', () => {
    expect(fmOf('halmos-article: art_8f3k2m9q4x')['halmos-article']).toBe('art_8f3k2m9q4x')
    const fm = fmOf('footer: Page {page}: x\n[\nhalmos-article: art_8f3k2m9q4x')
    expect(fm['halmos-article']).toBe('art_8f3k2m9q4x')
  })

  // One rule with articleIdentity.ts and Go's frontmatterArticleID: the first
  // halmos-article line at column 0 wins; spaces or tabs before the colon.
  it('reads the first halmos-article line, allowing space before the colon', () => {
    expect(fmOf('halmos-article: art_a\nhalmos-article: art_b')['halmos-article']).toBe('art_a')
    expect(fmOf('halmos-article : art_a')['halmos-article']).toBe('art_a')
    expect(fmOf('halmos-article\t: art_a\nhalmos-article: art_b')['halmos-article']).toBe('art_a')
    expect(fmOf('halmos-article:\nhalmos-article: art_b')['halmos-article']).toBeUndefined()
    expect(fmOf('  halmos-article: art_a')['halmos-article']).toBeUndefined()
  })

  it('reads an author orcid as written', () => {
    const fm = fmOf('author: [{name: Ada Lin, orcid: 0000-0002-1825-0097}, Tomás Ferreira]')
    expect(fm.authors).toEqual([{ name: 'Ada Lin', orcid: '0000-0002-1825-0097' }, { name: 'Tomás Ferreira' }])
  })

  it('records the document line of each key', () => {
    const fm = parseFrontmatter('---\ntitle: T\nauthor: A\nlicence: CC0-1.0\n---\n')
    expect(fm.lines).toEqual({ title: 2, author: 3, licence: 4 })
    expect(parseFrontmatter('no block').lines).toEqual({})
  })
})

describe('keywords', () => {
  const read = (yaml: string) => parseFrontmatter(`---\n${yaml}\n---\n`)
  it('reads a line separated by commas', () => {
    expect(read('keywords: surface code,  logical   readout, ').keywords).toEqual(['surface code', 'logical readout'])
  })
  it('reads flow and block lists, keeping a comma inside an entry', () => {
    expect(read('keywords: [moon, 2026]').keywords).toEqual(['moon', '2026'])
    expect(read('keywords:\n  - "tides, spring"\n  - moon').keywords).toEqual(['tides, spring', 'moon'])
  })
  it('gives nothing for an empty key or another shape', () => {
    expect(read('keywords:').keywords).toBeUndefined()
    expect(read('keywords:\n  a: b').keywords).toBeUndefined()
  })
  it('records the line', () => {
    expect(read('title: T\nkeywords: moon').lines.keywords).toBe(3)
  })
})
