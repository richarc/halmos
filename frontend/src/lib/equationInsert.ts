/**
 * The change that puts an equation into the document: a $$ block on lines of
 * its own, one blank line from the text on each side. `from` and `to` are
 * the cursor, or the typed $$ being replaced.
 */
export function planEquationInsert(
  text: string,
  from: number,
  to: number,
  latex: string,
): { from: number; to: number; insert: string } {
  // Just after a line's indentation counts as the start of the line, or the
  // text there would lose it.
  const lineStart = text.lastIndexOf('\n', from - 1) + 1
  if (/^[ \t]+$/.test(text.slice(lineStart, from)) && /^[ \t]*[^ \t\r\n]/.test(text.slice(from))) {
    if (to === from) to = lineStart
    from = lineStart
  }
  const before = text.slice(0, from).replace(/[ \t\r\n]+$/, '')
  // Blank lines go; the next line's indentation stays.
  let end = to + /^(?:[ \t]*\r?\n)*/.exec(text.slice(to))![0].length
  const rest = text.slice(end)
  if (rest.trim() === '') end = text.length
  // Splitting a line: the spaces at the split would start the new one.
  else if (end === to && text.slice(text.lastIndexOf('\n', to - 1) + 1, to).trim() !== '') {
    end += /^[ \t]*/.exec(rest)![0].length
  }
  const block = '$$\n' + latex.trim() + '\n$$'
  return {
    from: before.length,
    to: end,
    insert: (before ? '\n\n' : '') + block + (end < text.length ? '\n\n' : '\n'),
  }
}

// An opening bracket, quote or emphasis mark: a space after it would show, or
// stop it from opening. A straight quote or a * can also close.
const OPENING = /(?:[\s([{‘“‚„«‹]|(?:^|[\s([{‘“])["'*~]+)$/

/**
 * The change that puts an equation inside a line of text as $…$, with a space
 * where the text would touch it or stop the $ from being read. `cursor` is
 * just after the closing $.
 */
export function planInlineInsert(
  text: string,
  from: number,
  to: number,
  latex: string,
): { from: number; to: number; insert: string; cursor: number } {
  const before = text.slice(0, from).split('\n').at(-1)!
  const lead = before === '' || OPENING.test(before) ? '' : ' '
  // An _ after the $ would stop it from closing, as a letter does.
  const tail = /^[\p{L}\p{N}$_]/u.test(text.slice(to)) ? ' ' : ''
  const maths = `${lead}$${latex}$`
  return { from, to, insert: maths + tail, cursor: from + maths.length }
}
