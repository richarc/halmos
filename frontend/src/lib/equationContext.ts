/**
 * What the equation window reads from the text around the insertion point.
 * The paragraph is sent to an AI provider, so nothing the author cannot see
 * may be in it (docs/superpowers/specs/2026-12-24-prompt-injection-safety-design.md).
 */

import type Token from 'markdown-it/lib/token.mjs'
import { equationPlugin } from './equations'
import { parseFrontmatter } from './frontmatter'
import { createMarkdownParser } from './markdownParser'
import { tableCaptionPlugin } from './tableCaptions'

// The two rules that change what is a paragraph: a table's caption line, and
// a one-line labelled equation.
const md = createMarkdownParser().use(tableCaptionPlugin).use(equationPlugin)

/** Format and control characters (not tab or line break), variation selectors, blank Hangul fillers. */
const INVISIBLE =
  /(?![\t\n])[\p{Cf}\p{Cc}\u{fe00}-\u{fe0f}\u{e0100}-\u{e01ef}\u{115f}\u{1160}\u{3164}\u{ffa0}]/gu
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g
const CODE_SPAN = /(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g
/** What may stand beside an image on its own line. */
const BESIDE_IMAGE = /^\s*(?:\{#fig:[^}]*\})?\s*$/

function removeInvisible(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(INVISIBLE, '')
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
 * included. A comment mark inside code is visible text, so code is blanked
 * before looking.
 */
function commentRanges({ body, tokens, starts }: Parsed): [number, number][] {
  const blank = (text: string) => text.replace(/[^\n]/g, ' ')
  let masked = body
  for (const token of tokens) {
    if ((token.type !== 'fence' && token.type !== 'code_block') || !token.map) continue
    const from = starts[token.map[0]]
    const to = starts[token.map[1]] ?? body.length
    masked = masked.slice(0, from) + blank(masked.slice(from, to)) + masked.slice(to)
  }
  masked = masked.replace(CODE_SPAN, blank)
  return [...masked.matchAll(COMMENT)].map((m) => [m.index, m.index + m[0].length])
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
 * The paragraph the cursor is in or the nearest one above it in the same
 * section, as its Markdown source. Quotes, lists and footnotes are passed
 * over: only top-level paragraphs count.
 */
export function precedingParagraph(markdown: string, line: number): string {
  const parsed = parse(markdown, line)
  const { body, tokens, env, starts } = parsed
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
    let from = starts[map[0]]
    const end = starts[map[1]] ?? body.length
    let text = ''
    for (const [open, close] of comments) {
      if (close <= from || open >= end) continue
      text += body.slice(from, Math.max(from, open))
      from = close
    }
    const paragraph = stripHidden(text + body.slice(from, end)).trim()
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
  for (const [i, { type, level, map }] of parsed.tokens.entries()) {
    if (type !== 'heading_open' || level !== 0 || !map || map[0] > parsed.line) continue
    const start = parsed.starts[map[0]]
    if (comments.some(([from, to]) => start >= from && start < to)) continue
    section = stripHidden(parsed.tokens[i + 1].content).trim()
  }
  return section
}

/** Whether the line is a lone `$$` that opens an equation rather than closing one. */
export function opensEquation(markdown: string, line: number): boolean {
  const parsed = parse(markdown, line, true)
  if (parsed.body.split('\n')[parsed.line]?.trim() !== '$$') return false
  return parsed.tokens.some((t) => t.type === 'math_block' && t.map?.[0] === parsed.line)
}
