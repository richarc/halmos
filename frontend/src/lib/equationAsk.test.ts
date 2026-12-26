import { describe, it, expect, vi } from 'vitest'
import type { EquationAnswer, EquationForm, EquationRequest } from '../../bindings/hermes'
import { askEquation } from './equationAsk'
import { checkLatex, MAX_LATEX } from './equationCheck'

const REQUEST: EquationRequest = {
  description: 'mass and energy',
  context: 'A paragraph.',
  latex: '',
  corrections: [],
  failed: '',
  failedError: '',
}

const BAD = String.raw`\frac{a`
const WORSE = String.raw`\def\x{1}`

const form = (latex: string): EquationForm => ({ latex, summary: `About ${latex}`, changed: '', symbols: [] })

const answer = (more: Partial<EquationAnswer> = {}): EquationAnswer => ({
  code: '',
  provider: 'anthropic',
  model: 'asked-for',
  answeredBy: 'answered',
  found: true,
  message: '',
  forms: [form('E = mc^2')],
  ...more,
})

/** An ask that gives these answers in turn. */
function asking(...answers: EquationAnswer[]) {
  const ask = vi.fn<(r: EquationRequest) => Promise<EquationAnswer>>()
  for (const a of answers) ask.mockResolvedValueOnce(a)
  return ask
}

const live = () => true

describe('askEquation', () => {
  it('shows the forms that pass, after one request', async () => {
    const ask = asking(answer({ forms: [form('$$a = 1$$'), form(BAD), form('b = 2')] }))
    const result = await askEquation(ask, REQUEST, live)
    expect(ask.mock.calls).toEqual([[REQUEST]])
    expect(result).toMatchObject({
      kind: 'forms',
      forms: [{ latex: 'a = 1' }, { latex: 'b = 2' }],
      by: { provider: 'anthropic', model: 'asked-for', answeredBy: 'answered' },
    })
  })

  it('draws the equation and its symbols, keeping a symbol that cannot be drawn as text', async () => {
    const ask = asking(
      answer({
        forms: [
          {
            latex: 'E = mc^2',
            summary: 'Energy.',
            changed: 'Nothing.',
            symbols: [
              { symbol: 'E', meaning: 'energy' },
              { symbol: BAD, meaning: 'broken' },
            ],
          },
        ],
      }),
    )
    const result = await askEquation(ask, REQUEST, live)
    if (result.kind !== 'forms') throw new Error(result.kind)
    const [shown] = result.forms
    expect(shown).toMatchObject({ latex: 'E = mc^2', summary: 'Energy.', changed: 'Nothing.' })
    expect(shown.html).toContain('katex-display')
    expect(shown.symbols).toEqual([
      { html: expect.stringContaining('class="katex"'), symbol: 'E', meaning: 'energy' },
      { html: null, symbol: BAD, meaning: 'broken' },
    ])
  })

  it('draws a symbol itself, whatever else the answer holds', async () => {
    const symbols = [{ symbol: 'E', meaning: 'energy', html: '<img src=x>' }]
    const result = await askEquation(asking(answer({ forms: [{ ...form('E'), symbols }] })), REQUEST, live)
    if (result.kind !== 'forms') throw new Error(result.kind)
    expect(result.forms[0].symbols[0].html).toContain('class="katex"')
  })

  it('asks once more, with the first form and its error, when none passes', async () => {
    const ask = asking(
      answer({ forms: [form(BAD), form(WORSE)] }),
      answer({ answeredBy: 'second', forms: [form('a = 1')] }),
    )
    const result = await askEquation(ask, REQUEST, live)
    const first = checkLatex(BAD)
    if (first.ok) throw new Error('the bad LaTeX passed')
    expect(ask.mock.calls).toEqual([[REQUEST], [{ ...REQUEST, failed: BAD, failedError: first.error }]])
    expect(result).toMatchObject({ kind: 'forms', forms: [{ latex: 'a = 1' }], by: { answeredBy: 'second' } })
  })

  it.each([
    ['a comment', 'a = 1 % and b', '% is not allowed'],
    ['a comment after a line break', 'a \\\\% b', '% is not allowed'],
    ['an invisible character', 'a = \u{200b}1', 'nvisible characters are not allowed'],
  ])('asks once more when the answer has %s', async (_what, latex, error) => {
    const ask = asking(answer({ forms: [form(latex)] }), answer({ forms: [form('a = 1')] }))
    const result = await askEquation(ask, REQUEST, live)
    expect(ask).toHaveBeenCalledTimes(2)
    expect(ask.mock.calls[1][0]).toMatchObject({ failed: latex, failedError: expect.stringContaining(error) })
    expect(result).toMatchObject({ kind: 'forms', forms: [{ latex: 'a = 1' }] })
  })

  it.each(['50\\%', 'a\r\n\t+ b'])('takes %j, which hides nothing', async (latex) => {
    const ask = asking(answer({ forms: [form(latex)] }))
    expect(await askEquation(ask, REQUEST, live)).toMatchObject({ kind: 'forms' })
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it("keeps the author's own comment through a correction", async () => {
    const latex = 'a = 1 % my note\n+ c'
    const correction = { ...REQUEST, latex: 'a = 1 % my note\n+ b', corrections: ['b is c'] }
    expect(await askEquation(asking(answer({ forms: [form(latex)] })), correction, live)).toMatchObject({
      kind: 'forms',
      forms: [{ latex }],
    })
    // An escaped one is no comment.
    const ask = asking(answer({ forms: [form(latex)] }), answer())
    await askEquation(ask, { ...correction, latex: '50\\% + b' }, live)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('cuts the LaTeX it sends back to the limit', async () => {
    const ask = asking(answer({ forms: [form('x'.repeat(MAX_LATEX + 500))] }), answer())
    await askEquation(ask, REQUEST, live)
    expect(ask.mock.calls[1][0].failed).toBe('x'.repeat(MAX_LATEX))
  })

  it('says that it goes inside a sentence on the retry too, with the reason', async () => {
    const ask = asking(answer({ forms: [form('\\text{$x$}')] }), answer({ forms: [form('a\n+ b')] }))
    const result = await askEquation(ask, { ...REQUEST, inline: true }, live)
    expect(ask.mock.calls[1][0]).toMatchObject({ inline: true, failed: '\\text{$x$}', failedError: expect.stringContaining('no $') })
    expect(result).toMatchObject({ kind: 'forms', forms: [{ latex: 'a + b' }] })
  })

  it('gives up after two requests', async () => {
    const bad = answer({ forms: [form(BAD)] })
    const ask = asking(bad, bad, answer())
    expect(await askEquation(ask, REQUEST, live)).toEqual({ kind: 'failed', code: 'undrawable' })
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('reports a failed retry as itself', async () => {
    const ask = asking(answer({ forms: [form(BAD)] }), answer({ code: 'busy', found: false, forms: [] }))
    expect(await askEquation(ask, REQUEST, live)).toEqual({ kind: 'failed', code: 'busy' })
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('makes no second request once the question is no longer wanted', async () => {
    let wanted = true
    const ask = vi.fn(async () => {
      wanted = false
      return answer({ forms: [form(BAD)] })
    })
    expect(await askEquation(ask, REQUEST, () => wanted)).toEqual({ kind: 'failed', code: 'cancelled' })
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('is cancelled during the retry, after two requests', async () => {
    let wanted = true
    const ask = asking(answer({ forms: [form(BAD)] }))
    ask.mockImplementationOnce(async () => {
      wanted = false
      return answer()
    })
    expect(await askEquation(ask, REQUEST, () => wanted)).toEqual({ kind: 'failed', code: 'cancelled' })
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('is cancelled, not busy, when the request is rejected after a cancel', async () => {
    let wanted = true
    const ask = vi.fn(() => {
      wanted = false
      return Promise.reject(new Error('lost'))
    })
    expect(await askEquation(ask, REQUEST, () => wanted)).toEqual({ kind: 'failed', code: 'cancelled' })
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('passes on the message when there is no equation', async () => {
    const message = '  No <b>such</b> equation.  '
    const ask = asking(answer({ found: false, message, forms: [] }))
    expect(await askEquation(ask, REQUEST, live)).toEqual({ kind: 'not-found', message })
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('passes on a code, without a retry', async () => {
    const ask = asking(answer({ code: 'declined', found: false, forms: [] }))
    expect(await askEquation(ask, REQUEST, live)).toEqual({ kind: 'failed', code: 'declined' })
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('calls a rejected request busy, without a retry', async () => {
    const ask = vi.fn(() => Promise.reject(new Error('lost')))
    expect(await askEquation(ask, REQUEST, live)).toEqual({ kind: 'failed', code: 'busy' })
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
