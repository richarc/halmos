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
