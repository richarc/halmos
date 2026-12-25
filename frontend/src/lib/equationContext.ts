/**
 * What the equation window reads from the text around the insertion point.
 * The paragraph is sent to an AI provider, so nothing the author cannot see
 * may be in it (docs/superpowers/specs/2026-12-24-prompt-injection-safety-design.md).
 */

import type Token from 'markdown-it/lib/token.mjs'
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
 * over: only top-level paragraphs count.
 */
export function precedingParagraph(markdown: string, line: number): string {
  const parsed = parse(markdown, line)
  const { tokens, env, starts } = parsed
  const comments = commentRanges(parsed)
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

/**
 * Whether an equation may go in at the offset: not in the frontmatter, nor in
 * maths, a heading or a table, though just before and just after those is
 * fine. Code is left to the editor's own parse (isWithinCode).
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

  for (const { type, map, meta } of tokens) {
    if ((type !== 'heading_open' && type !== 'table_open') || !map) continue
    // A table's caption is part of it.
    const last: number = meta?.captionLastLine ?? map[1] - 1
    if (line < map[0] || line > last) continue
    const outside = (line === map[0] && before.trim() === '') || (line === last && after.trim() === '')
    if (!outside) return false
  }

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
