import { describe, expect, it } from 'vitest'
import { planEquationInsert } from './equationInsert'

/** Applies the plan where | marks the cursor, or |…| the range replaced. */
function insert(marked: string, latex = 'x = 1'): string {
  const [head, mid, tail] = marked.split('|')
  const text = tail === undefined ? head + mid : head + mid + tail
  const from = head.length
  const to = tail === undefined ? from : from + mid.length
  const plan = planEquationInsert(text, from, to, latex)
  return text.slice(0, plan.from) + plan.insert + text.slice(plan.to)
}

const EQ = '$$\nx = 1\n$$'
const BETWEEN = 'Above.\n\n' + EQ + '\n\nBelow.'

describe('planEquationInsert', () => {
  it.each([
    ['on an empty line between paragraphs', 'Above.\n\n|\n\nBelow.'],
    ['with no blank lines yet', 'Above.\n|\nBelow.'],
    ['beside several blank lines', 'Above.\n\n\n|\n \n\nBelow.'],
    ['at the end of a line', 'Above.|\nBelow.'],
    ['at the start of a line', 'Above.\n|Below.'],
    ['mid-paragraph', 'Above. |Below.'],
    ['replacing a typed $$', 'Above.\n\n|$$|\n\nBelow.'],
    ['replacing a typed $$ under a paragraph', 'Above.\n|$$|\nBelow.'],
  ])('%s', (_name, doc) => {
    expect(insert(doc)).toBe(BETWEEN)
  })

  it('has nothing before it at the start', () => {
    expect(insert('|Below.')).toBe(EQ + '\n\nBelow.')
    expect(insert('\n|\nBelow.')).toBe(EQ + '\n\nBelow.')
  })

  it('ends with a line break at the end', () => {
    expect(insert('Above.|')).toBe('Above.\n\n' + EQ + '\n')
    expect(insert('Above.\n\n|$$|\n\n\n')).toBe('Above.\n\n' + EQ + '\n')
    expect(insert('|')).toBe(EQ + '\n')
  })

  it('keeps the indentation of what follows', () => {
    expect(insert('Above.\n|\n    code')).toBe('Above.\n\n' + EQ + '\n\n    code')
    expect(insert('Above.\n\n|    code')).toBe('Above.\n\n' + EQ + '\n\n    code')
  })

  it('keeps the indentation when the cursor is just after it', () => {
    expect(insert('Above.\n\n    |code')).toBe('Above.\n\n' + EQ + '\n\n    code')
    expect(insert('- a\n  |- b')).toBe('- a\n\n' + EQ + '\n\n  - b')
  })

  it('trims the LaTeX so that $$ stays on its own lines', () => {
    expect(insert('|', '\nx = 1\n')).toBe(EQ + '\n')
  })
})
