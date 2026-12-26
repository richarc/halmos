/**
 * The checks on LaTeX a model returned, before it is drawn or inserted. It is
 * untrusted: the html made here is the only HTML the equation window draws,
 * and the latex goes between $$ lines, or single $, in the document.
 */
import katex from 'katex'
import { hasInvisible } from './equationContext'

export const MAX_LATEX = 6000
export const MAX_EXPAND = 1000
const MAX_SYMBOL = 200

export type LatexCheck = { ok: true; latex: string; html: string } | { ok: false; error: string }

// With trust off KaTeX draws some of these as red text instead of throwing,
// and a definition could change other equations.
const REFUSED = /^\\(verb(@.*)?|href|url|includegraphics|html.*|def|gdef|edef|xdef|let|futurelet|global|long|newcommand|renewcommand|providecommand)$/

// Commands as KaTeX's lexer reads them: \\def is a line break and the word
// "def". Comments are deliberately not skipped: KaTeX does not take every % for
// one, so a command is refused wherever it is. \verb is refused too, as reading
// its literal text here could hide the commands after it.
const COMMANDS = /(\\[a-zA-Z@]+)|\\[^]/g

const COMMENT_LINE = /^\s*%/
const NO_COMMENT = 'A comment with % is not allowed.'

/** Trimmed, but keeping the space of a final control space, "\ ". */
function trim(text: string): string {
  const trimmed = text.trim()
  const backslashes = /\\*$/.exec(trimmed)![0].length
  return backslashes % 2 === 1 && text.trimEnd() !== text ? `${trimmed} ` : trimmed
}

/** The LaTeX without the delimiters a model may add, and without blank lines. */
function tidy(raw: string): string {
  let text = trim(raw.replace(/\r\n?/g, '\n'))
  const wrapped =
    text.length >= 4 &&
    ((text.startsWith('$$') && text.endsWith('$$')) || (text.startsWith('\\[') && text.endsWith('\\]')))
  if (wrapped) text = text.slice(2, -2)
  // A blank line would end the $$ block early.
  const lines = text.split('\n').filter((line) => line.trim() !== '')
  // Joining drops the last line's break, which trim needs to see after a "\".
  return trim(lines.join('\n') + (/\s$/.test(text) ? '\n' : ''))
}

function check(raw: string, limit: number, displayMode: boolean): LatexCheck {
  const refuse = (error: string): LatexCheck => ({ ok: false, error })
  const latex = tidy(raw)
  if (latex.split('\n').every((line) => line === '' || COMMENT_LINE.test(line))) return refuse('The LaTeX is empty.')
  if (latex.length > limit) return refuse(`The LaTeX is longer than ${limit} characters.`)
  // Even in a comment, $$ would close the block in the document.
  if (latex.includes('$$')) return refuse('The LaTeX must be one expression, with no $$ inside it.')
  // ~~~ is also LaTeX spacing: only on the first line does it look like a fence.
  if (latex.includes('```') || latex.startsWith('~~~')) return refuse('The LaTeX must not be in a code fence.')
  for (const [, command] of latex.matchAll(COMMANDS)) {
    if (command && REFUSED.test(command)) return refuse(`${command} is not allowed.`)
  }
  try {
    // throwOnError, unlike the preview, so that nothing half-drawn passes.
    const html = katex.renderToString(latex, { displayMode, throwOnError: true, trust: false, maxExpand: MAX_EXPAND })
    return { ok: true, latex, html }
  } catch (error) {
    // Not only KaTeX's ParseError: deep nesting overflows the stack.
    return refuse(error instanceof Error ? error.message : String(error))
  }
}

/**
 * With `inline`, for LaTeX that goes between single $ in a sentence: on one
 * line, as a line of it starting with "-" or "#" would start a list or a
 * heading, and drawn as it will appear there.
 */
export function checkLatex(raw: string, inline = false): LatexCheck {
  if (!inline) return check(raw, MAX_LATEX, true)
  // Joining the lines would hide what follows the comment.
  if (hasComment(raw)) return { ok: false, error: NO_COMMENT }
  let latex = tidy(raw)
  const wrapped = /^\$([^$][^]*)\$$/.exec(latex) ?? /^\\\(([^]*)\\\)$/.exec(latex)
  if (wrapped) latex = wrapped[1].trim()
  latex = latex.replace(/[ \t]*\n[ \t]*/g, ' ')
  // A control space at the end: Pandoc wants no space before the closing $.
  while (/(?<!\\)(?:\\\\)*\\ $/.test(latex)) latex = latex.slice(0, -2).trimEnd()
  if (latex.match(/\\[^]|\$/g)?.includes('$')) {
    return { ok: false, error: 'Inside a sentence the LaTeX must have no $ in it, not even in \\text.' }
  }
  return check(latex, MAX_LATEX, false)
}

/** Whether there is a % that is not \%, so that LaTeX would not draw what follows. */
export function hasComment(latex: string): boolean {
  return latex.match(/\\[^]|%/g)?.includes('%') ?? false
}

/**
 * checkLatex for a model's answer, which must also hold nothing the author
 * would not see drawn. `comments` is for a correction of LaTeX that has some:
 * those are the author's.
 */
export function checkAnswer(raw: string, comments: boolean, inline = false): LatexCheck {
  if (!comments && hasComment(raw)) return { ok: false, error: NO_COMMENT }
  if (hasInvisible(raw.replace(/\r\n?/g, '\n'))) return { ok: false, error: 'Invisible characters are not allowed.' }
  return checkLatex(raw, inline)
}

/** A symbol of the explanation as inline HTML, or null to show it as plain text. */
export function checkSymbol(raw: string): string | null {
  const result = check(raw, MAX_SYMBOL, false)
  return result.ok ? result.html : null
}
