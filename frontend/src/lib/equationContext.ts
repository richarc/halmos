/**
 * What the equation window reads from the text around the insertion point.
 * The paragraph is sent to an AI provider, so nothing the author cannot see
 * may be in it (docs/superpowers/specs/2026-12-24-prompt-injection-safety-design.md).
 */

import type Token from 'markdown-it/lib/token.mjs'
import { planInlineInsert } from './equationInsert'
import { equationPlugin } from './equations'
import { parseFrontmatter } from './frontmatter'
import { createMarkdownParser } from './markdownParser'
import { mathRangesIn } from './spellcheck'
import { tableCaptionPlugin } from './tableCaptions'

// The two rules that change what is a paragraph: a table's caption line, and
// a one-line labelled equation.
const md = createMarkdownParser().use(tableCaptionPlugin).use(equationPlugin)

/**
 * Format and control characters (not tab or line break), variation selectors,
 * blank Hangul fillers and whatever else Unicode says is not displayed.
 */
const INVISIBLE =
  /(?![\t\n])[\p{Cf}\p{Cc}\u{fe00}-\u{fe0f}\u{e0100}-\u{e01ef}\u{115f}\u{1160}\u{3164}\u{ffa0}\p{Default_Ignorable_Code_Point}]/gu
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g
const OPENER = /<!--/g
/** What may stand beside an image on its own line. */
const BESIDE_IMAGE = /^\s*(?:\{#fig:[^}]*\})?\s*$/

function removeInvisible(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(INVISIBLE, '')
}

/** Whether the text holds a character that stripHidden would remove as invisible. */
export function hasInvisible(text: string): boolean {
  return text.replace(INVISIBLE, '') !== text
}

export function stripHidden(text: string): string {
  let out = removeInvisible(text)
  // Until nothing changes: removing one comment can put another together.
  for (let previous = ''; previous !== out; ) {
    previous = out
    out = out.replace(COMMENT, '')
  }
  return out
}

interface Parsed {
  body: string
  /** The asked-for line within the body, from 0; negative in the frontmatter. */
  line: number
  tokens: Token[]
  /** Holds the link definitions the parse found. */
  env: object
  /** Offset of each body line. */
  starts: number[]
}

function parse(markdown: string, line: number, upToLine = false): Parsed {
  const { body, bodyStartLine } = parseFrontmatter(removeInvisible(markdown))
  const at = line - bodyStartLine
  const lines = body.split('\n')
  const starts: number[] = []
  let offset = 0
  for (const text of lines) {
    starts.push(offset)
    offset += text.length + 1
  }
  const source = upToLine ? lines.slice(0, at + 1).join('\n') : body
  const env = {}
  return { body, line: at, tokens: md.parse(source, env), env, starts }
}

/**
 * Where the body's comments are, a comment left open in an earlier block
 * included. A <!-- the parser reads as code is visible text, so it is blanked
 * before looking; one it cannot be certain of counts as a comment.
 */
function commentRanges({ body, tokens, starts }: Parsed): [number, number][] {
  let masked = body
  const blankOpeners = ([first, next]: [number, number]) => {
    const from = starts[first]
    const to = starts[next] ?? body.length
    masked = masked.slice(0, from) + masked.slice(from, to).replace(OPENER, '    ') + masked.slice(to)
  }
  // Inline tokens say what their code spans hold, not where they are, so a
  // block's marks are code only if its code spans account for every one.
  const inCode = new Map<string, { map: [number, number]; count: number }>()
  for (const { type, map, children } of tokens) {
    if (!map) continue
    if (type === 'fence' || type === 'code_block') blankOpeners(map)
    if (type !== 'inline') continue
    const block = inCode.get(String(map)) ?? { map, count: 0 }
    for (const child of children ?? []) {
      if (child.type === 'code_inline') block.count += child.content.match(OPENER)?.length ?? 0
    }
    inCode.set(String(map), block)
  }
  for (const { map, count } of inCode.values()) {
    const source = body.slice(starts[map[0]], starts[map[1]] ?? body.length)
    if (count > 0 && source.match(OPENER)?.length === count) blankOpeners(map)
  }
  return [...masked.matchAll(COMMENT)].map((m) => [m.index, m.index + m[0].length])
}

/** The source of the lines a block maps to, without what is in comments. */
function uncommented({ body, starts }: Parsed, comments: [number, number][], map: [number, number]): string {
  let from = starts[map[0]]
  const end = starts[map[1]] ?? body.length
  let text = ''
  for (const [open, close] of comments) {
    if (close <= from || open >= end) continue
    text += body.slice(from, Math.max(from, open))
    from = close
  }
  return text + body.slice(from, end)
}

/** An image or display maths with nothing else is a figure or equation, not prose. */
function isProse(inline: Token): boolean {
  if (inline.content.trim() === '[[toc]]') return false
  const children = inline.children ?? []
  const isBlock = (t: Token) => t.type === 'image' || t.type === 'math_block'
  if (!children.some(isBlock)) return true
  return !children.every(
    (t) =>
      isBlock(t) ||
      ['link_open', 'link_close', 'softbreak', 'hardbreak'].includes(t.type) ||
      (t.type === 'text' && BESIDE_IMAGE.test(t.content)),
  )
}

/**
 * The line, from 1, an equation inserted at `at` comes after. At the start of
 * a line, indentation aside, it goes before that line (planEquationInsert), so
 * what is read for it must stop at the line above: 0 when there is none.
 */
export function insertionLine(text: string, at: number): number {
  const above = text.slice(0, at).split('\n')
  return above.at(-1)!.trim() === '' ? above.length - 1 : above.length
}

/**
 * The paragraph the cursor is in or the nearest one above it in the same
 * section, as its Markdown source. Quotes, lists and footnotes are passed
 * over: only top-level paragraphs count, except that with `within`, for an
 * equation inside a sentence, the one the cursor is in is taken wherever it is.
 */
export function precedingParagraph(markdown: string, line: number, within = false): string {
  const parsed = parse(markdown, line)
  const { tokens, env, starts } = parsed
  const comments = commentRanges(parsed)
  if (within) {
    const i = inlineTokenAt(tokens, parsed.line)
    if (tokens[i - 1]?.type === 'paragraph_open') {
      return stripHidden(uncommented(parsed, comments, tokens[i].map!)).trim()
    }
  }
  for (let i = tokens.length - 1; i >= 0; i--) {
    const { type, level, map } = tokens[i]
    // Inline footnotes make paragraphs with no map.
    if (level !== 0 || !map || map[0] > parsed.line) continue
    if (type === 'heading_open') {
      if (comments.some(([from, to]) => starts[map[0]] >= from && starts[map[0]] < to)) continue
      return ''
    }
    if (type !== 'paragraph_open') continue
    const paragraph = stripHidden(uncommented(parsed, comments, map)).trim()
    // Judged once stripped: a comment beside an image does not make it prose.
    if (isProse(md.parseInline(paragraph, env)[0])) return paragraph
  }
  return ''
}

/** The text of the heading above the line, or ''. */
export function sectionAt(markdown: string, line: number): string {
  const parsed = parse(markdown, line)
  const comments = commentRanges(parsed)
  let section = ''
  for (const { type, level, map } of parsed.tokens) {
    if (type !== 'heading_open' || level !== 0 || !map || map[0] > parsed.line) continue
    const start = parsed.starts[map[0]]
    if (comments.some(([from, to]) => start >= from && start < to)) continue
    // Parsed again without its comments: a <!-- written as code stays. Until
    // nothing changes, as in stripHidden.
    let heading = uncommented(parsed, comments, map)
    for (let previous = ''; previous !== heading; ) {
      previous = heading
      const again = parse(heading, 1)
      heading = uncommented(again, commentRanges(again), [0, again.starts.length])
    }
    section = md.parse(heading, {})[1]?.content.trim() ?? ''
  }
  return section
}

/** The source of a $$ block that ends, with any label. */
const CLOSED_BLOCK = /\$\$[\s\S]*\$\$\s*(?:\{#eq:[^}]*\})?\s*$/

/** The index of the token holding the text of the line, or -1. */
function inlineTokenAt(tokens: Token[], line: number): number {
  return tokens.findIndex(({ type, map }) => type === 'inline' && map && map[0] <= line && line < map[1])
}

/** The table whose rows or caption the line is one of. */
function tableAt(tokens: Token[], line: number): Token | undefined {
  // A table's caption is part of it.
  return tokens.find(
    ({ type, map, meta }) =>
      type === 'table_open' && map && map[0] <= line && line <= (meta?.captionLastLine ?? map[1] - 1),
  )
}

/**
 * Whether an equation may go in at the offset: not in the frontmatter, nor in
 * maths, a table or the line under a heading, though just before and just
 * after those is fine. Code is left to the editor's own parse (isWithinCode).
 */
export function takesEquation(text: string, at: number): boolean {
  const above = text.slice(0, at).split('\n')
  const { line, tokens } = parse(text, above.length)
  if (line < 0) return false
  // The body's lines as they are: the parsed ones have lost characters.
  const lines = text.split('\n').slice(above.length - 1 - line)
  const source = (from: number, to: number) => lines.slice(from, to).join('\n')
  const before = above.at(-1)!
  const after = lines[line].slice(before.length)

  const table = tableAt(tokens, line)
  if (table) {
    const last: number = table.meta?.captionLastLine ?? table.map![1] - 1
    const outside = (line === table.map![0] && before.trim() === '') || (line === last && after.trim() === '')
    if (!outside) return false
  }
  // The === under a heading's text.
  const underline = tokens.some((t) => t.type === 'heading_open' && t.map && t.map[1] - 1 === line && t.map[0] < line)
  if (underline && after.trim() !== '') return false

  // The innermost block the line is in.
  let block: Token | undefined
  for (const token of tokens) {
    const { map } = token
    if (!map || map[0] > line || map[1] <= line) continue
    if (!block?.map || map[1] - map[0] <= block.map[1] - block.map[0]) block = token
  }
  if (!block?.map) return true
  const [first, end] = block.map
  if (block.type === 'math_block') {
    if (line === first && before.trim() === '') return true
    return line === end - 1 && after.trim() === '' && CLOSED_BLOCK.test(source(first, end))
  }
  const offset = source(first, line).length + (line > first ? 1 : 0) + before.length
  return mathRangesIn(source(first, end)).every(({ from, to }) => offset <= from || offset >= to)
}

/**
 * Whether the line is a lone `$$` that opens an equation rather than closing
 * one. Right under a paragraph with a `$$` of its own left open ("where $$"),
 * it is there to close that one, though Markdown reads it as opening another.
 */
export function opensEquation(markdown: string, line: number): boolean {
  const parsed = parse(markdown, line, true)
  if (parsed.body.split('\n')[parsed.line]?.trim() !== '$$') return false
  const { tokens } = parsed
  if (!tokens.some((t) => t.type === 'math_block' && t.map?.[0] === parsed.line)) return false
  const above = tokens.find((t, i) => t.type === 'inline' && t.map?.[1] === parsed.line && tokens[i - 1].type === 'paragraph_open')
  // A closed $$ pair and code have tokens of their own; an open one is text.
  return !above?.children?.some((t) => t.type === 'text' && t.content.includes('$$'))
}

/** Where an equation goes: a $$ block, or $…$ inside a sentence. */
export interface EquationPlace {
  from: number
  to: number
  inline: boolean
}

/** List, quote and heading marks with no text after them yet. */
const MARKS_ONLY = /^[ \t]*(?:(?:[-+*]|\d{1,9}[.)]|>|#{1,6})(?:[ \t]+|$))+$/
/** What such marks can be instead: "- - -" is a rule, and "-" can underline a heading. */
const OWN_LINES = ['hr', 'heading_open', 'fence', 'code_block', 'math_block']
const ALERT = /^\[!(?:note|tip|important|warning|caution)\]$/i
const TASK_BOX = /^\[[ xX]\](?:[ \t]+|$)/

/** The line's text without its marks, and the rest of its paragraph. */
interface LineText {
  above: string
  text: string
  below: string
  /** Where `text` starts in the line. */
  start: number
}

function lineText({ content, map }: Token, line: number, source: string): LineText | null {
  const lines = content.split('\n')
  const n = line - map![0]
  let text = (lines[n] ?? '').trim()
  let start = source.lastIndexOf(text)
  if (start < 0) return null
  const box = n === 0 && /(?:[-+*]|\d[.)])[ \t]+$/.test(source.slice(0, start)) ? TASK_BOX.exec(text) : null
  if (box) {
    start += box[0].length
    text = text.slice(box[0].length)
  }
  const join = (part: string[]) => part.map((l) => l + '\n').join('')
  return { above: join(lines.slice(0, n)), text, below: join(lines.slice(n + 1)), start }
}

type Without = ReturnType<typeof without>

/** The document without a typed $$, and the line it was on. */
function without(text: string, from: number, to: number) {
  const rest = text.slice(0, from) + text.slice(to)
  const lineStart = rest.slice(0, from).lastIndexOf('\n') + 1
  const source = rest.slice(lineStart).split('\n', 1)[0]
  const { body, bodyStartLine } = parseFrontmatter(rest)
  const line = rest.slice(0, from).split('\n').length - bodyStartLine
  // Unlike parse, with the invisible characters: offsets must be the document's.
  return { rest, lineStart, source, line, tokens: line < 0 ? [] : md.parse(body, {}) }
}

/**
 * Where the equation asked for at the cursor goes, or in place of a typed $$
 * from `from` to `to`: inside the line if that has text, else a block. Null
 * where it would split something or could not be read as maths.
 */
export function equationPlace(text: string, from: number, to = from): EquationPlace | null {
  return placeIn(text, without(text, from, to), from, to)
}

function placeIn(text: string, parsed: Without, from: number, to: number): EquationPlace | null {
  const { rest, lineStart, source, line, tokens } = parsed
  const block = { from, to, inline: false }
  const typed = to > from
  // A $$ alone on its line is offered only where opensEquation allows it.
  if (typed && source.trim() === '') return block
  if (!takesEquation(rest, from)) return null
  if (source.trim() === '' || tableAt(tokens, line)) return block

  let at = from
  const token = tokens[inlineTokenAt(tokens, line)]
  const found = token && lineText(token, line, source)
  if (found) {
    const start = lineStart + found.start
    let end = start + found.text.length
    // Anything more on an alert's first line makes it a plain quote.
    if (ALERT.test(found.text) && rest.slice(lineStart, at).trim() === '') return block
    const alone = md.parseInline(found.text, {})[0]
    if (!isProse(alone)) {
      if (at <= start || at >= end) return block
      if (alone.content === '[[toc]]') return null
    }
    // Not before a list mark, nor after a heading's closing marks.
    if (at < start && !(typed && rest.slice(at, start).trim() === '')) at = start
    // Spaces or a backslash that break the line must stay at its end.
    const breaks = found.below !== '' && /(?: {2,}|\\)$/.exec(source)
    if (breaks) end = Math.min(end, lineStart + breaks.index)
    if (at > end && (breaks || rest.slice(end, at).trim() !== '')) at = end
  } else if (
    MARKS_ONLY.test(source) &&
    !tokens.some(({ type, map }) => OWN_LINES.includes(type) && map && map[0] <= line && line < map[1])
  ) {
    at = lineStart + source.length
  } else return block

  // What is replaced must be where the equation goes.
  if (typed && at !== from) return null
  const place = { from: at, to: typed ? to : at, inline: true }
  return readsInline(text, parsed, place, 'x') ? place : null
}

/** What the parser makes of a document, apart from spaces and line breaks. */
function outline(tokens: Token[]): string {
  return tokens
    .map(({ type, tag, attrs, content, children }) => {
      if (type === 'text') return content.replace(/\s+/g, '')
      if (type === 'softbreak' || type === 'hardbreak') return ''
      // An image's own text is not drawn, so maths in it is not either.
      if (type === 'inline') return outline(children ?? [])
      return `\0${type} ${tag} ${JSON.stringify(attrs)} ${content}\0`
    })
    .join('')
}

/**
 * Whether the LaTeX put inside the line there is read as one inline equation,
 * and all the rest as before. A stray $ earlier in the paragraph, a link's
 * address or a code span would spoil it.
 */
export function readsAsInline(text: string, place: EquationPlace, latex: string): boolean {
  return readsInline(text, without(text, place.from, place.to), place, latex)
}

function readsInline(text: string, parsed: Without, { from, to }: EquationPlace, latex: string): boolean {
  const { rest, source, tokens } = parsed
  // An empty list item has no paragraph until there is something in it.
  const filler = MARKS_ONLY.test(source) ? 'x' : ''
  const { insert } = planInlineInsert(text, from, to, latex)
  const read = (source: string) => outline(md.parse(parseFrontmatter(source).body, {}))
  const before = filler ? read(rest.slice(0, from) + filler + rest.slice(from)) : outline(tokens)
  const after = read(text.slice(0, from) + insert + text.slice(to))
  const equation = `\0math_inline math null ${latex}\0`
  for (let i = after.indexOf(equation); i >= 0; i = after.indexOf(equation, i + 1)) {
    if (after.slice(0, i) + filler + after.slice(i + equation.length) === before) return true
  }
  return false
}

/** The marks a line can start with, the way Markdown nests them. */
const MARKS = /^[ \t]*(?:>[ \t]?|(?:[-+*]|\d{1,9}[.)]|#{1,6})(?:[ \t]+|$))*/

/**
 * Whether a $$ at the offset closes one left open on a line above, back to the
 * last blank line. A line of LaTeX can start with "+" or "#", which Markdown
 * takes for a new block, so the marks are dropped and the lines read as one.
 */
function closesFromAbove({ rest, line, tokens }: Without, from: number): boolean {
  const above = rest.slice(0, from).split('\n').slice(-1 - line)
  let first = 0
  const closes = (end: number) => {
    const text = above.slice(first, end).map((l) => l.replace(MARKS, '')).join('\n')
    return md.parseInline(text + '$$', {})[0].children?.at(-1)?.type === 'math_block'
  }
  // A closed block's own $$ do not count.
  for (const { type, map } of tokens) {
    if (['math_block', 'fence', 'code_block'].includes(type) && map && map[1] <= line) first = Math.max(first, map[1])
  }
  for (let n = first; n < line; n++) if (/^[\s>]*$/.test(above[n])) first = n + 1
  // Nor does one in a heading, which ends with its line, unless the heading is
  // itself a line of LaTeX.
  for (const { type, map } of tokens) {
    if (type === 'heading_open' && map && map[0] >= first && map[1] <= line && !closes(map[0])) first = map[1]
  }
  return closes(line + 1)
}

/**
 * Whether the $$ typed just before the offset starts an equation, alone on its
 * line or in a line of text. The parser decides what it would pair with.
 */
export function startsEquation(text: string, at: number): boolean {
  const from = at - 2
  if (text.slice(from, at) !== '$$' || /[$\\]/.test(text[from - 1] ?? '') || text[at] === '$') return false
  const parsed = without(text, from, at)
  const { rest, lineStart, source, line, tokens } = parsed
  if (line < 0 || closesFromAbove(parsed, from)) return false
  if (source === '') return opensEquation(text, text.slice(0, at).split('\n').length)

  const token = tokens[inlineTokenAt(tokens, line)]
  const found = token && lineText(token, line, source)
  if (!found || (found.above + found.text + found.below).trim() === '') return false
  const start = lineStart + found.start
  const before = found.above + rest.slice(start, Math.max(start, from))
  const after = rest.slice(Math.max(start, from), start + found.text.length) + '\n' + found.below
  const inline = (source: string) => md.parseInline(source, {})[0].children ?? []
  if (inline(before + '$$').at(-1)?.type === 'math_block') return false
  // "$x$$": the first $ of the two closed that one.
  if (/\S$/.test(before) && inline(before + '$').at(-1)?.type === 'math_inline') return false
  if (inline('$$y' + after)[0]?.type === 'math_block') return false
  return placeIn(text, parsed, from, at)?.inline ?? false
}
