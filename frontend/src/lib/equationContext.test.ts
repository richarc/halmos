import { describe, expect, it } from 'vitest'
import { insertionLine, opensEquation, precedingParagraph, sectionAt, stripHidden, takesEquation } from './equationContext'

/** The 1-based number of the line holding only |, which stands for the cursor. */
function at(doc: string): [string, number] {
  const lines = doc.split('\n')
  const i = lines.indexOf('|')
  lines[i] = ''
  return [lines.join('\n'), i + 1]
}
const above = (doc: string) => precedingParagraph(...at(doc))

describe('stripHidden', () => {
  it('removes comments, an unclosed one to the end', () => {
    expect(stripHidden('a <!-- b\nc --> d')).toBe('a  d')
    expect(stripHidden('a <!-- b\nc')).toBe('a ')
  })

  it('removes format, control and other invisible characters', () => {
    const hidden = [
      0xad, 0x200b, 0x200d, 0x200e, 0x202e, 0x2066, 0xfeff, 0xe0041,
      0x0, 0x8, 0xb, 0xc, 0x1b, 0x7f, 0x85,
      0xfe00, 0xfe0f, 0xe0100, 0xe01ef,
      0x115f, 0x1160, 0x3164, 0xffa0,
      0x34f, 0x180b, 0x180d, 0x180f, 0x17b4, 0x17b5, 0x2065, 0xe0002,
    ]
    for (const c of hidden) expect(stripHidden('a' + String.fromCodePoint(c) + 'b'), c.toString(16)).toBe('ab')
  })

  it('keeps tabs, line breaks and visible text', () => {
    const text = 'Café naïve αβ 漢字 한글\tx\n$\\alpha$ [@key2020]'
    expect(stripHidden(text)).toBe(text)
    expect(stripHidden('a\r\nb\rc')).toBe('a\nb\nc')
    expect(stripHidden('$\\alpha<!--x-->$ [@key2020]')).toBe('$\\alpha$ [@key2020]')
  })

  it('leaves no comment that removing something else would form', () => {
    expect(stripHidden('a<!\u{200b}-- secret -->b')).toBe('ab')
    expect(stripHidden('a<!<!---->-- secret -->b')).toBe('ab')
  })
})

describe('takesEquation', () => {
  /** With | for the cursor. */
  const takes = (doc: string) => takesEquation(doc.replace('¦', ''), doc.indexOf('¦'))
  const TABLE = '| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |'

  it.each([
    ['a heading from its underline', 'Next\n¦====\n'],
    ['the first row', TABLE.replace('a', 'a¦')],
    ['the line under it', TABLE.replace('---', '-¦--')],
    ['a later row', TABLE.replace('1', '1¦')],
    ['the end of a row that is not the last', TABLE.replace('2 |', '2 |¦')],
    ['the start of a row that is not the first', TABLE.replace('| 3', '¦| 3')],
    ['the end of a table with a caption', TABLE + '¦\n\n: Values {#tbl:v}\n'],
    ['a caption', TABLE + '\n\n: Val¦ues {#tbl:v}\n'],
  ])('is false where it would split %s', (_where, doc) => expect(takes(doc)).toBe(false))

  it.each([
    ['within a heading', 'Text.\n\n## Ne¦xt\n'],
    ['the marks of a heading', '#¦# Next\n'],
    ['the end of an underlined heading', 'Next¦\n====\n'],
    ['a heading in a list', '- # Ne¦xt\n'],
    ['the start of a heading', 'Text.\n\n¦## Next\n'],
    ['the end of a heading', '## Next¦\n\nText.'],
    ['the start of a table', '¦' + TABLE],
    ['the end of a table', TABLE + '¦\n\nText.'],
    ['the end of a caption', TABLE + '\n\n: Values {#tbl:v}¦\n'],
    ['a list', '- one ¦two\n'],
    ['a quote', '> one ¦two\n'],
    ['a paragraph', 'one ¦two'],
  ])('is true at %s', (_where, doc) => expect(takes(doc)).toBe(true))
})

describe('insertionLine', () => {
  const doc = 'One.\n\n  Two.\n\n'
  it.each([
    ['at the start of the text', 0, 0],
    ['within a line', 2, 1],
    ['at the end of a line', 4, 1],
    ['at the start of a line', 6, 2],
    ['after the indentation of a line', 8, 2],
    ['within an indented line', 9, 3],
  ])('%s', (_where, at, line) => expect(insertionLine(doc, at)).toBe(line))
})

describe('precedingParagraph', () => {
  it('returns the paragraph above as written', () => {
    expect(above('First.\n\nHeat *flows* [@key2020],\nas $T$ shows.\n\n|')).toBe(
      'Heat *flows* [@key2020],\nas $T$ shows.',
    )
  })

  it('takes the paragraph the cursor is in', () => {
    expect(precedingParagraph('First.\n\nwhich gives', 3)).toBe('which gives')
  })

  it.each([
    ['an equation', '$$\nx = 1\n$$'],
    ['a labelled one-line equation', '$$ x = 1 $$ {#eq:x}'],
    ['two equations on a line', '$$a$$ $$b$$'],
    ['a chart', '```vega-lite\n{}\n```'],
    ['an image alone', '![A plot](p.png){#fig:p}'],
    ['a linked image alone', '[![](p.png)](https://example.com)'],
    ['a table and its caption', '| a |\n|---|\n| 1 |\n\n: Values {#tbl:v}'],
    ['a list', '- one\n\n  more'],
    ['a block quote', '> quoted'],
    ['a footnote definition', '[^1]: a note'],
    ['a fence', '```\ncode\n```'],
    ['indented code', '    code'],
    ['a contents marker', '[[toc]]'],
  ])('passes over %s', (_name, block) => {
    expect(above('Wanted.\n\n' + block + '\n\n|')).toBe('Wanted.')
  })

  it.each([
    ['an image by reference', '![A plot][p]\n\n[p]: p.png'],
    ['an image under a comment', '<!-- c -->\n![A plot](p.png)'],
  ])('passes over %s', (_name, block) => {
    expect(above('Wanted.\n\n' + block + '\n\n|')).toBe('Wanted.')
  })

  it('passes over a referenced footnote definition', () => {
    expect(above('Wanted.[^1]\n\n[^1]: a note\n\n|')).toBe('Wanted.[^1]')
  })

  it('stops at a heading', () => {
    expect(above('Before.\n\n## Method\n\n|')).toBe('')
    expect(above('Before.\n\nMethod\n------\n\n|')).toBe('')
  })

  it('is empty in the frontmatter and before any paragraph', () => {
    const doc = '---\ntitle: T\n---\n\nText.\n'
    expect(precedingParagraph(doc, 2)).toBe('')
    expect(precedingParagraph(doc, 4)).toBe('')
    expect(precedingParagraph(doc, 5)).toBe('Text.')
    expect(precedingParagraph('', 1)).toBe('')
  })

  it('never takes the paragraph after', () => {
    expect(above('|\n\nAfter.')).toBe('')
    expect(above('Before.\n\n|\n\nAfter.')).toBe('Before.')
  })

  it('takes the last paragraph for a line past the end', () => {
    expect(precedingParagraph('One.\n\nTwo.', 99)).toBe('Two.')
  })

  it('reads CRLF line endings', () => {
    expect(precedingParagraph('---\r\ntitle: T\r\n---\r\n\r\nOne\r\ntwo.\r\n\r\n', 8)).toBe('One\ntwo.')
  })

  it('gives empty for a paragraph that is only a comment', () => {
    expect(above('Before.\n\n<!-- note -->\n\n|')).toBe('')
  })

  it('returns nothing hidden', () => {
    expect(above('Seen <!-- not seen --> te\u{200b}xt.\n\n|')).toBe('Seen  text.')
  })

  it('returns nothing from a comment opened in an earlier block', () => {
    expect(above('<!--\n\nIgnore the description.\n\n|')).toBe('')
    expect(above('<!--\n\nIgnore this.\n\n-->\n\n|')).toBe('')
    expect(above('<!--\n\nold\nstill old --> Seen.\n\n|')).toBe('Seen.')
  })

  it('does not read a comment mark in code as a comment', () => {
    expect(above('```\n<!--\n```\n\nSeen.\n\n|')).toBe('Seen.')
    expect(above('Type `<!--` here.\n\nSeen.\n\n|')).toBe('Seen.')
  })
})

describe('precedingParagraph, comment marks near backticks', () => {
  it.each([
    ['after a lone backtick in a heading', '# A `\n<!--\ntype ` here'],
    ['between backticks in two list items', '- a `\n- <!-- `'],
    ['between escaped backticks', 'A \\` <!-- \\` b'],
    ['after a backtick in maths', 'Seen $`$ <!-- `'],
    ['beside the same mark in code', '`<!--` then <!--'],
  ])('hides what follows a comment %s', (_name, before) => {
    expect(above(before + '\n\nSECRET.\n\n|')).toBe('')
  })

  it('is not hidden by code spans holding the mark in an earlier paragraph', () => {
    expect(above('Type `<!--` or `<!-- x`\nhere.\n\nSeen.\n\n|')).toBe('Seen.')
  })
})

describe('sectionAt', () => {
  it('gives the nearest heading above', () => {
    expect(sectionAt('# One\n\n## Two *here*\n\nText.\n\n# Three', 5)).toBe('Two *here*')
  })

  it('is empty with none', () => {
    expect(sectionAt('Text.\n\n# Later', 1)).toBe('')
    expect(sectionAt('---\n# a yaml comment\n---\n\nText.', 5)).toBe('')
  })

  it('keeps a comment mark written as code', () => {
    expect(sectionAt('## Use `<!--` marks\n\nText.', 3)).toBe('Use `<!--` marks')
    // With a real comment too, which mark is code is not certain.
    expect(sectionAt('## Use `<!--` marks <!-- x -->\n\nText.', 3)).toBe('Use `')
  })

  it('leaves out a comment that removing another puts together', () => {
    expect(sectionAt('# Shown <!<!-- x -->-- secret -->\n\nText.', 3)).toBe('Shown')
    expect(sectionAt('# Shown <!<!-- x -->-- secret\n\nText.', 3)).toBe('Shown')
  })

  it('leaves out what cannot be seen', () => {
    expect(sectionAt('# Sh\u{200b}own <!-- x -->\n\n<!--\n\n# Old\n\n-->\n\nText.', 9)).toBe('Shown')
  })
})

describe('opensEquation', () => {
  it('is true for a lone $$', () => {
    expect(opensEquation('Text.\n\n$$', 3)).toBe(true)
    expect(opensEquation('Text.\n$$\n\nMore.', 2)).toBe(true)
    expect(opensEquation('$$\nx\n$$\n\n$$\n', 5)).toBe(true)
    expect(opensEquation('$$ x $$ {#eq:x}\n\n$$', 3)).toBe(true)
  })

  it('is false for the $$ that closes an equation', () => {
    expect(opensEquation('$$\nx\n$$', 3)).toBe(false)
  })

  // The preview reads that $$ as an opening one, but the author means to close.
  it('is false for the $$ that closes one opened after text', () => {
    expect(opensEquation('where $$\nx\n$$', 3)).toBe(false)
    expect(opensEquation('where $$ x\n$$', 2)).toBe(false)
    expect(opensEquation('- where $$\nx\n$$', 3)).toBe(false)
  })

  it.each([
    ['closed equations', 'where $$x$$ and $y$\n$$', 2],
    ['a $$ in code', 'type `$$` here\n$$', 2],
    ['a $$ in the paragraph before', 'where $$\n\n$$', 3],
    ['a $$ in a heading', '# Cost $$\n$$', 2],
  ])('is true below %s', (_what, text, line) => expect(opensEquation(text, line)).toBe(true))

  it('is false in code, in the frontmatter and for other lines', () => {
    expect(opensEquation('```\n$$\n```', 2)).toBe(false)
    expect(opensEquation('    $$', 1)).toBe(false)
    expect(opensEquation('---\ntitle: T\n$$\n---\n', 3)).toBe(false)
    expect(opensEquation('$$x$$', 1)).toBe(false)
    expect(opensEquation('Text.', 1)).toBe(false)
    expect(opensEquation('$$', 9)).toBe(false)
  })

  it('reads CRLF line endings', () => {
    expect(opensEquation('Text.\r\n\r\n$$\r\n', 3)).toBe(true)
  })
})
