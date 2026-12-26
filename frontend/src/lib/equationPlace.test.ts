// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { equationPlace, precedingParagraph, readsAsInline, startsEquation } from './equationContext'
import { planInlineInsert } from './equationInsert'
import { render } from './renderer'

const TABLE = '| a | b |\n| --- | --- |\n| 1 | 2 |'

/** The document and the offsets: ¦ is the cursor, or just after a typed $$. */
function at(marked: string): [text: string, from: number, to: number] {
  const to = marked.indexOf('¦')
  const text = marked.replace('¦', '')
  return [text, text.slice(to - 2, to) === '$$' ? to - 2 : to, to]
}
const place = (marked: string) => equationPlace(...at(marked))

function insert(marked: string, latex: string): string {
  const [text] = at(marked)
  const spot = place(marked)
  if (!spot?.inline) throw new Error('not inline: ' + marked)
  expect(readsAsInline(text, spot, latex)).toBe(true)
  const plan = planInlineInsert(text, spot.from, spot.to, latex)
  const out = text.slice(0, plan.from) + plan.insert + text.slice(plan.to)
  expect(out.slice(0, plan.cursor).endsWith('$' + latex + '$')).toBe(true)
  return out
}

/** What the preview shows: the inline equations' LaTeX, and all the rest. */
function shown(markdown: string) {
  const root = document.createElement('div')
  root.innerHTML = render(markdown)
  expect(root.querySelector('.katex-display, .katex-error')).toBeNull()
  const maths = [...root.querySelectorAll('.katex')].map((k) => {
    const latex = k.querySelector('annotation')!.textContent
    k.remove()
    return latex
  })
  // A heading's id is made from its text.
  for (const heading of root.querySelectorAll('[id]')) heading.removeAttribute('id')
  return { maths, rest: root.innerHTML.replace(/\s+/g, '') }
}

describe('inside a line of text', () => {
  it.each([
    ['at the end', 'now is the time¦', 'now is the time $x$'],
    ['after a space', 'now is the time ¦', 'now is the time $x$'],
    ['in place of $$', 'now is the time for an equation $$¦', 'now is the time for an equation $x$'],
    ['in place of $$ that touches the text', 'where$$¦is', 'where $x$ is'],
    ['mid-line', 'one ¦two', 'one $x$ two'],
    ['mid-line before the space', 'one¦ two', 'one $x$ two'],
    ['inside a word', 'on¦e', 'on $x$ e'],
    ['at the start', '¦one two', '$x$ one two'],
    ['in place of $$ at the start', '$$¦ one two', '$x$ one two'],
    ['before a full stop', 'It is ¦.', 'It is $x$.'],
    ['against a full stop', 'It is¦.', 'It is $x$.'],
    ['before a digit', 'It is ¦5', 'It is $x$ 5'],
    ['before an accented letter', 'one ¦été', 'one $x$ été'],
    ['before other maths', 'One ¦$T$', 'One $x$ $T$'],
    ['after other maths', 'One $T$¦ two', 'One $T$ $x$ two'],
    ['after display maths in a sentence', 'One $$T$$ and ¦', 'One $$T$$ and $x$', true],
    ['in brackets', 'the rate (¦) falls', 'the rate ($x$) falls'],
    ['in straight quotes', 'the "¦" one', 'the "$x$" one'],
    ['in curly quotes', 'the “¦” one', 'the “$x$” one'],
    ['after a closing quote', 'the "rate"¦', 'the "rate" $x$'],
    ['in bold', 'One **¦two**', 'One **$x$ two**'],
    ['after bold', 'One **two**¦', 'One **two** $x$'],
    ['in a list item', '- one\n- two¦\n- three', '- one\n- two $x$\n- three'],
    ['before a list mark', '- one\n¦- two', '- one\n- $x$ two'],
    ['in an empty list item', '- one\n- ¦', '- one\n- $x$', true],
    ['in an empty heading', '# ¦', '# $x$', true],
    ['in an empty quote', 'One.\n\n>¦', 'One.\n\n> $x$', true],
    ['before a task box', '- ¦[ ] one', '- [ ] $x$ one'],
    ['in a numbered list', '1. one ¦two', '1. one $x$ two'],
    ['in a quote', '> one\n> two¦', '> one\n> two $x$'],
    ['at the start of a quote', '¦> one', '> $x$ one'],
    ['in a heading', '## One ¦two', '## One $x$ two'],
    ['at the end of a heading', '## One¦\n\nText.', '## One $x$\n\nText.'],
    ['before a heading mark', '¦## One', '## $x$ One'],
    ['after a closed heading', '## One ##¦', '## One $x$ ##'],
    ['in an underlined heading', 'One¦\n===', 'One $x$\n==='],
    ['in a hard-wrapped paragraph', 'one\ntwo ¦three\nfour', 'one\ntwo $x$ three\nfour'],
    ['at the start of a wrapped line', 'one\n¦two', 'one\n$x$ two'],
    ['at a line break of two spaces', 'one  ¦\ntwo', 'one $x$  \ntwo'],
    ['at a line break of a backslash', 'one\\¦\ntwo', 'one $x$\\\ntwo'],
    ['after a link', '[one](https://example.org)¦', '[one](https://example.org) $x$'],
    ['in a link’s text', '[one ¦two](https://example.org)', '[one $x$ two](https://example.org)'],
    ['after code', '`one`¦', '`one` $x$'],
    ['in a footnote', 'One.[^1]\n\n[^1]: two¦', 'One.[^1]\n\n[^1]: two $x$'],
    ['under a block', '$$\na\n$$\ntext¦', '$$\na\n$$\ntext $x$', true],
    ['under an image', '![a](b.png)\ntext¦', '![a](b.png)\ntext $x$'],
    ['below the frontmatter', '---\ntitle: T\n---\n¦one', '---\ntitle: T\n---\n$x$ one'],
    ['past an invisible character', '- o\u{200b}ne ¦two', '- o\u{200b}ne $x$ two'],
  ] as [string, string, string, boolean?][])('%s', (_where, marked, result, unrendered) => {
    expect(insert(marked, 'x')).toBe(result)
    if (unrendered) return
    const [text, from, to] = at(marked)
    const before = shown(text.slice(0, from) + text.slice(to))
    for (const latex of ['x', "f'", '-1', '\\{ y \\}', '\\frac{a}{b}', 'E = mc^2', '\\text{if } x']) {
      const after = shown(insert(marked, latex))
      expect(after.rest).toBe(before.rest)
      expect(after.maths).toContain(latex)
      expect(after.maths).toHaveLength(before.maths.length + 1)
    }
  })

  // The $ of "$5" would pair with the one before "\alpha".
  it('sees that something before it would spoil it', () => {
    const doc = 'It costs $5 and '
    const spot = equationPlace(doc, doc.length)!
    expect(insert(doc + '¦', 'x')).toBe(doc + '$x$')
    expect(readsAsInline(doc, spot, '\\alpha')).toBe(false)
  })
})

describe('a block', () => {
  it.each([
    ['on an empty line', 'One.\n¦\nTwo.'],
    ['on an empty first line', '¦\nOne.'],
    ['before an alert', 'One.\n\n¦> [!NOTE]\n> Two.'],
    ['before an alert in a list', '¦- > [!TIP]\n  > Two.'],
    ['on a line of spaces', 'One.\n\n  ¦\n'],
    ['in an empty document', '¦'],
    ['for a lone $$', 'One.\n\n$$¦\n\nTwo.'],
    ['for a lone $$ under text', 'One.\n$$¦\nTwo.'],
    ['just after a $$ block', '$$\na\n$$¦\n'],
    ['just before a $$ block', '¦$$\na\n$$\n'],
    ['after a labelled block', '$$ a $$ {#eq:a}¦\n'],
    ['after an image alone', '![a](b.png)¦\n'],
    ['before an image alone', '¦![a](b.png){#fig:a}\n'],
    ['after an image on a line of its own under text', 'One.\n![a](b.png)¦'],
    ['after [[toc]]', '[[toc]]¦\n'],
    ['before a table', '¦' + TABLE],
    ['after a table', TABLE + '¦\n'],
    ['after a table’s caption', TABLE + '\n\n: Values {#tbl:v}¦'],
    ['after a rule', 'One.\n\n- - -¦\n'],
    ['after a heading’s underline', 'One\n-¦\n'],
  ])('%s', (_where, marked) => {
    const [, from, to] = at(marked)
    const typed = _where.includes('lone')
    expect(typed ? place(marked) : equationPlace(at(marked)[0], to)).toEqual({ from: typed ? from : to, to, inline: false })
  })
})

describe('nowhere', () => {
  it.each([
    ['in a table', TABLE.replace('1', '1¦')],
    ['in inline maths', 'One $a¦ + b$'],
    ['in the frontmatter', '---\ntitle¦: T\n---\n'],
    ['in inline code', 'One `a¦b`'],
    ['in a link’s address', '[one](https://exa¦mple.org)'],
    ['in a citation', 'One [@smi¦th]'],
    ['in an image’s text', 'See ![o¦ne](b.png) here'],
    ['in [[toc]]', '[[t¦oc]]'],
    ['at the start of a heading’s underline', 'One\n¦==='],
  ])('%s', (_where, marked) => expect(place(marked)).toBeNull())
})

describe('startsEquation', () => {
  const starts = (marked: string) => startsEquation(marked.replace('¦', ''), marked.indexOf('¦'))

  it.each([
    ['alone', 'One.\n\n$$¦'],
    ['after text', 'where $$¦'],
    ['mid-line', 'where $$¦ is'],
    ['at the start of a line', '$$¦ is the rate\n\nMore.\n\n$$\na\n$$'],
    ['on a wrapped line', 'one\ntwo $$¦\nthree'],
    ['in a list item', '- where $$¦'],
    ['in a heading', '# Where $$¦'],
    ['after a closed one', 'where $$x$$ and $$¦'],
    ['after inline maths', 'where $x$ and $$¦'],
    ['after a price', 'costs $5 and $$¦'],
    ['after one in another paragraph', 'where $$\n\nand $$¦'],
    ['in brackets', 'the rate ($$¦)'],
    ['after a closed one in the list item above', '- where $$x$$\n- and $$¦'],
    ['after one in code above', '- type `$$`\n- and $$¦'],
    ['after one in the paragraph above, in a quote', '> where $$\n>\n> - and $$¦'],
    ['under a block with a blank line in it', '$$\na\n\nb\n$$\nand $$¦'],
    ['under a fence with a blank line in it', '```\n$$\n\n$$ $$\n```\nand $$¦'],
    ['alone under a heading with a $$', '# Cost $$\n$$¦'],
  ])('%s', (_where, marked) => expect(starts(marked)).toBe(true))

  it.each([
    ['closing one', 'where $$x$$¦'],
    ['closing one from the line before', 'where $$x\n= y$$¦'],
    ['closing one from a line above a list mark', 'where $$x\n+ y$$¦'],
    ['closing one from a line above a heading mark', 'where $$x\n# y$$¦'],
    ['closing one from a line above a quote mark', 'where $$x\n> y$$¦'],
    ['closing one from two lines above', 'where $$x\n+ y\n+ z$$¦'],
    ['closing one above a heading mark and a list mark', 'where $$x\n# y\n+ z$$¦'],
    ['closing one in a list', '- where $$x\n  + y$$¦'],
    ['closing one in a quote', '> where $$x\n> + y$$¦'],
    ['alone, closing one above a list mark', 'where $$x\n+ y\n$$¦'],
    ['closing one at the start of a line', '$$x$$¦'],
    ['closing one before more text', 'where $$x$$¦ is'],
    ['with another after it', 'where $$¦ is $$'],
    ['with a pair after it', 'where $$¦ is $$x$$'],
    ['with another on the next line', 'where $$¦ is\nthe $$'],
    ['the third $', 'where $$$¦'],
    ['before a $', 'where $$¦$'],
    ['escaped', 'where \\$$¦'],
    ['whose first $ closes maths', 'where $x$$¦'],
    ['in maths', 'where $x $$¦ y$'],
    ['in inline code', 'where `a $$¦ b`'],
    ['in a fence', '```\nwhere $$¦\n```'],
    ['in indented code', 'One.\n\n    where $$¦'],
    ['in the frontmatter', '---\ntitle: One $$¦\n---\n'],
    ['in a table', TABLE.replace('1', '1 $$¦')],
    ['in a block', '$$\na $$¦\n$$'],
    ['after an image alone', '![a](b.png) $$¦'],
    ['in an empty list item', '- $$¦'],
    ['before a list mark', '$$¦- one'],
    ['not just typed', 'where $$ ¦'],
  ])('not %s', (_where, marked) => expect(starts(marked)).toBe(false))
})

describe('the paragraph an equation in a sentence is read with', () => {
  it.each([
    ['at column 0', 'One.\n\nTwo\nthree.', 3, 'Two\nthree.'],
    ['in a list item', 'One.\n\n- two\n- three', 4, '- three'],
    ['in a quote', 'One.\n\n> two', 3, '> two'],
    ['without comments', 'One <!-- not --> two.', 1, 'One  two.'],
    ['none in a heading', 'One.\n\n# Two', 3, ''],
  ])('%s', (_where, doc, line, paragraph) => expect(precedingParagraph(doc, line, true)).toBe(paragraph))
})
