/**
 * The versions of an equation in the Insert Equation window: what the model
 * gave, what the author made of it, and what a correction or Insert sends on.
 * Pure, and a version is never changed in place, so Back is dropping the last.
 */
import type { EquationRequest } from '../../bindings/hermes'
import type { AnsweredBy, ShownForm } from './equationAsk'
import { checkLatex } from './equationCheck'
import { diffLatex, type DiffRange } from './equationDiff'

/** What the author asked with. `context` is '' unless it was sent. */
export interface Asked {
  description: string
  context: string
  /** True for an equation inside a sentence, and left out for a block. */
  inline?: boolean
}

export interface Version {
  /** As the model gave it. */
  form: ShownForm
  by: AnsweredBy
  /** The LaTeX as the author left it. */
  text: string
  /** `text` once checked, or null while it cannot be drawn. */
  latex: string | null
  /** The last good drawing. */
  html: string
  /** Those that led here, in order. */
  corrections: string[]
  /** Where `text` differs from the version before, until the author edits it. */
  marks: DiffRange[]
}

export interface EquationResult {
  latex: string
  /** The LaTeX the model last gave, so that edits by hand show. */
  given: string
  description: string
  corrections: string[]
  context: string
  by: AnsweredBy
}

export function firstVersion(form: ShownForm, by: AnsweredBy): Version {
  return { form, by, text: form.latex, latex: form.latex, html: form.html, corrections: [], marks: [] }
}

export function editedVersion(version: Version, text: string, inline = false): Version {
  const checked = checkLatex(text, inline)
  return {
    ...version,
    text,
    latex: checked.ok ? checked.latex : null,
    html: checked.ok ? checked.html : version.html,
    marks: [],
  }
}

export function correctedVersion(previous: Version, form: ShownForm, correction: string, by: AnsweredBy): Version {
  return {
    ...firstVersion(form, by),
    corrections: [...previous.corrections, correction],
    marks: diffLatex(previous.text, form.latex),
  }
}

/** Whether the model's sentences and symbols may no longer match the text. */
export function isEdited(version: Version): boolean {
  return version.text !== version.form.latex
}

export function firstRequest(asked: Asked): EquationRequest {
  return { ...asked, latex: '', corrections: [], failed: '', failedError: '' }
}

export function updateRequest(version: Version, asked: Asked, correction: string): EquationRequest {
  return { ...firstRequest(asked), latex: version.text, corrections: [...version.corrections, correction] }
}

/** What Insert hands over, or null while the LaTeX cannot be drawn. */
export function equationResult(version: Version, asked: Asked): EquationResult | null {
  const { latex, form, corrections, by } = version
  return latex === null ? null : { ...asked, latex, given: form.latex, corrections, by }
}
