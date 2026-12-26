import { describe, it, expect } from 'vitest'
import { diffLatex } from './equationDiff'

const tex = String.raw

/** The marked text of each range; '' is a removal. */
const marked = (prev: string, next: string) => diffLatex(prev, next).map((r) => next.slice(r.from, r.to))

describe('diffLatex', () => {
  it('ignores spacing and line breaks', () => {
    expect(diffLatex('a+b=c', 'a + b\n  = c')).toEqual([])
    expect(diffLatex(tex`a \\ b`, 'a\\\\\nb')).toEqual([])
    expect(diffLatex('a \\ b', 'a \\\nb')).toEqual([])
    expect(diffLatex('', '')).toEqual([])
  })

  it('marks a changed sign alone', () => {
    expect(diffLatex('a - b', 'a + b')).toEqual([{ from: 2, to: 3 }])
  })

  it('compares commands whole', () => {
    expect(marked(tex`x + \alpha`, tex`x + \beta`)).toEqual([tex`\beta`])
    expect(marked(tex`\tau`, tex`\tan`)).toEqual([tex`\tan`])
  })

  it('marks an added term', () => {
    expect(marked('a + b = 0', 'a + b + c = 0')).toEqual(['+ c'])
  })

  it('marks where a term was removed', () => {
    expect(diffLatex('a + b + c = 0', 'a + c = 0')).toEqual([{ from: 4, to: 4 }])
    expect(diffLatex('a + b', 'a')).toEqual([{ from: 1, to: 1 }])
    expect(diffLatex('a', '')).toEqual([{ from: 0, to: 0 }])
  })

  it('keeps separate changes apart', () => {
    expect(marked('a + b + c + d', 'x + b + c + y')).toEqual(['x', 'y'])
  })

  it('joins changes with only space between them', () => {
    expect(marked('a b c', 'x  y c')).toEqual(['x  y'])
  })

  it('finds a flipped sign and a renamed symbol in the heat equation', () => {
    const prev = tex`\rho c_p \frac{\partial T}{\partial t} = \nabla \cdot (k \nabla T) + \dot{q}`
    const next = tex`\rho c_p \frac{\partial T}{\partial t}
  = \nabla \cdot (\lambda \nabla T) - \dot{q}`
    expect(marked(prev, next)).toEqual([tex`\lambda`, '-'])
  })

  it('does not split a surrogate pair', () => {
    expect(marked(tex`\text{😀}`, tex`\text{😃}`)).toEqual(['😃'])
  })

  it('compares 6000 characters in under 500 ms', () => {
    const prev = 'abcdefghij'.repeat(600)
    const next = 'jihgfedcba'.repeat(600)
    const start = performance.now()
    expect(diffLatex(prev, next).length).toBeGreaterThan(0)
    expect(performance.now() - start).toBeLessThan(500)
  })

  it('marks the whole middle of texts too long to compare', () => {
    const prev = 'a' + 'bc'.repeat(10000) + 'z'
    const next = 'a' + 'de'.repeat(10000) + 'z'
    expect(diffLatex(prev, next)).toEqual([{ from: 1, to: next.length - 1 }])
  })
})
