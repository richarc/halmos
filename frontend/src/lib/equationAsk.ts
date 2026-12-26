/**
 * One click's asking: check what came back, and retry once if none of it can be
 * drawn. The author pays for each request, so there are never more than two.
 */
import type { EquationAnswer, EquationRequest } from '../../bindings/hermes'
import { checkAnswer, checkSymbol, hasComment, MAX_LATEX } from './equationCheck'

export interface ShownForm {
  latex: string
  html: string
  summary: string
  changed: string
  symbols: { html: string | null; symbol: string; meaning: string }[]
}

export interface AnsweredBy {
  provider: string
  model: string
  answeredBy: string
}

export type AskResult =
  | { kind: 'forms'; forms: ShownForm[]; by: AnsweredBy }
  | { kind: 'not-found'; message: string }
  | { kind: 'failed'; code: string }

const failed = (code: string): AskResult => ({ kind: 'failed', code })

/** `live` says whether the answer is still wanted. */
export async function askEquation(
  ask: (r: EquationRequest) => Promise<EquationAnswer>,
  request: EquationRequest,
  live: () => boolean,
): Promise<AskResult> {
  const comments = hasComment(request.latex)
  let next = request
  for (let attempt = 1; attempt <= 2; attempt++) {
    let answer: EquationAnswer
    try {
      answer = await ask(next)
    } catch {
      return failed(live() ? 'busy' : 'cancelled')
    }
    if (!live()) return failed('cancelled')
    if (answer.code) return failed(answer.code)
    if (!answer.found) return { kind: 'not-found', message: answer.message }

    const forms: ShownForm[] = []
    let error = ''
    for (const { latex, summary, changed, symbols } of answer.forms ?? []) {
      const checked = checkAnswer(latex, comments, request.inline)
      if (!checked.ok) {
        error ||= checked.error
        continue
      }
      forms.push({
        latex: checked.latex,
        html: checked.html,
        summary,
        changed,
        symbols: (symbols ?? []).map((s) => ({ ...s, html: checkSymbol(s.symbol) })),
      })
    }
    if (forms.length) {
      const { provider, model, answeredBy } = answer
      return { kind: 'forms', forms, by: { provider, model, answeredBy } }
    }
    next = { ...request, failed: (answer.forms?.[0]?.latex ?? '').slice(0, MAX_LATEX), failedError: error }
  }
  return failed('undrawable')
}
