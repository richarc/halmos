/**
 * What a correction changed, worked out here rather than taken from the
 * model's account, so that a sign changed by mistake shows too.
 */

/** A range of the new text; from === to marks where something was removed. */
export interface DiffRange {
  from: number
  to: number
}

interface Token {
  text: string
  from: number
  to: number
}

// A command is compared whole. White space is no token, so spacing and line
// breaks never differ.
const TOKEN = /\\[a-zA-Z]+|\\[^a-zA-Z]|\S/gu

// The table below has a cell for every pair of differing tokens. Two answers
// within the length limit fit; far longer hand-edited text does not.
const MAX_CELLS = 40_000_000

function tokens(latex: string): Token[] {
  return Array.from(latex.matchAll(TOKEN), (match) => ({
    // A backslash before a line break is the same control space as before a space.
    text: match[0].replace(/^\\\s$/, '\\ '),
    from: match.index,
    to: match.index + match[0].length,
  }))
}

/** The pairs [i, j] of a longest common subsequence, in order. */
function commonPairs(a: Token[], b: Token[]): [number, number][] {
  const width = b.length + 1
  if ((a.length + 1) * width > MAX_CELLS) return []
  // length[i * width + j] is that of a.slice(i) and b.slice(j). MAX_CELLS
  // keeps it within 16 bits.
  const length = new Uint16Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const at = i * width + j
      length[at] =
        a[i].text === b[j].text ? length[at + width + 1] + 1 : Math.max(length[at + width], length[at + 1])
    }
  }
  const pairs: [number, number][] = []
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i].text === b[j].text) pairs.push([i++, j++])
    else if (length[(i + 1) * width + j] >= length[i * width + j + 1]) i++
    else j++
  }
  return pairs
}

/** The parts of next that differ from prev, in order and not touching. */
export function diffLatex(prev: string, next: string): DiffRange[] {
  const a = tokens(prev)
  const b = tokens(next)
  let start = 0
  while (start < a.length && start < b.length && a[start].text === b[start].text) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1].text === b[endB - 1].text) {
    endA--
    endB--
  }

  const ranges: DiffRange[] = []
  // The tokens between two that match: a[i..untilA] became b[j..untilB].
  let i = start
  let j = start
  const gap = (untilA: number, untilB: number) => {
    if (i === untilA && j === untilB) return
    // A removal is marked before what follows it, or at the end of the text.
    const range =
      j < untilB
        ? { from: b[j].from, to: b[untilB - 1].to }
        : { from: b[j]?.from ?? b[j - 1]?.to ?? 0, to: b[j]?.from ?? b[j - 1]?.to ?? 0 }
    const last = ranges.at(-1)
    if (last && next.slice(last.to, range.from).trim() === '') last.to = range.to
    else ranges.push(range)
  }
  for (const [x, y] of commonPairs(a.slice(start, endA), b.slice(start, endB))) {
    gap(start + x, start + y)
    i = start + x + 1
    j = start + y + 1
  }
  gap(endA, endB)
  return ranges
}
