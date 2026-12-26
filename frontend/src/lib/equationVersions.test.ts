import { describe, it, expect } from 'vitest'
import type { ShownForm } from './equationAsk'
import { correctedVersion, editedVersion, equationResult, firstVersion, isEdited, updateRequest } from './equationVersions'

const by = { provider: 'anthropic', model: 'asked-for', answeredBy: 'answered' }
const form = (latex: string): ShownForm => ({ latex, html: `<i>${latex}</i>`, summary: '', changed: '', symbols: [] })
const asked = { description: 'heat', context: 'A paragraph.' }

describe('equation versions', () => {
  it('starts as the form the model gave', () => {
    const v = firstVersion(form('a+b'), by)
    expect(v).toMatchObject({ text: 'a+b', latex: 'a+b', html: '<i>a+b</i>', corrections: [], marks: [] })
    expect(isEdited(v)).toBe(false)
  })

  it('keeps the last drawing of an edit that does not draw', () => {
    const drawn = editedVersion(firstVersion(form('a+b'), by), 'a+c')
    const broken = editedVersion(drawn, 'a+\\frac{')
    expect(broken).toMatchObject({ text: 'a+\\frac{', latex: null, html: drawn.html })
    expect(isEdited(broken)).toBe(true)
    expect(isEdited(editedVersion(broken, 'a+b'))).toBe(false)
  })

  it('compares a correction with the text as the author left it', () => {
    const v = editedVersion(firstVersion(form('a+b'), by), 'a+c')
    const next = correctedVersion(v, form('a-c'), 'flip it', by)
    expect(next.marks).toEqual([{ from: 1, to: 2 }])
    expect(next.corrections).toEqual(['flip it'])
    expect(v.corrections).toEqual([])
    expect(editedVersion(next, 'a-cd').marks).toEqual([])
  })

  it('asks with the edited text, and every correction still standing', () => {
    const v = correctedVersion(firstVersion(form('a'), by), form('b'), 'first', by)
    expect(updateRequest(editedVersion(v, 'b+1'), asked, 'second')).toEqual({
      description: 'heat', context: 'A paragraph.', latex: 'b+1', corrections: ['first', 'second'], failed: '', failedError: '',
    })
  })

  it('inserts the checked text, without the blank lines of the box', () => {
    const v = editedVersion(firstVersion(form('a'), by), '\na\n\n+ b\n')
    expect(equationResult(v, asked)).toEqual({
      latex: 'a\n+ b', given: 'a', description: 'heat', corrections: [], context: 'A paragraph.', by,
    })
    expect(equationResult(editedVersion(v, ''), asked)).toBeNull()
  })

  it('keeps an equation inside a sentence to its rules, through edits and corrections', () => {
    const v = editedVersion(firstVersion(form('a'), by), 'a\n+ b', true)
    expect(v.latex).toBe('a + b')
    expect(v.html).not.toContain('katex-display')
    expect(editedVersion(v, 'a % b', true).latex).toBeNull()
    expect(updateRequest(v, { ...asked, inline: true }, 'more').inline).toBe(true)
  })
})
