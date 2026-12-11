// The article's id lives in the document's own frontmatter, so republishing
// finds it again. Only lines of the leading block are touched; the YAML is
// never parsed and written back, so comments and odd blocks survive.
import { BLOCK_RE } from './frontmatter'

export const ARTICLE_KEY = 'halmos-article'

const KEY_LINE = new RegExp(`^${ARTICLE_KEY}[ \\t]*:`)

export function withArticleId(markdown: string, id: string): string {
  const line = `${ARTICLE_KEY}: ${id}`
  const match = BLOCK_RE.exec(markdown)
  if (!match) {
    const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
    return `---${eol}${line}${eol}---${eol}${markdown}`
  }
  const block = match[0]
  const eol = block.includes('\r\n') ? '\r\n' : '\n'
  // Split the block into its lines, keeping the closing fence and what
  // follows it exactly as they were.
  const lines = block.split(/\r?\n/)
  const trailingEmpty = lines[lines.length - 1] === ''
  if (trailingEmpty) lines.pop()
  const closeIndex = lines.length - 1
  const inner = lines.slice(1, closeIndex)
  // The first halmos-article line is the one every reader takes; it is
  // replaced and any later ones removed, so no reader can see another id.
  const at = inner.findIndex((l) => KEY_LINE.test(l))
  const kept = inner.filter((l, i) => i <= at || !KEY_LINE.test(l))
  if (at >= 0) kept[at] = line
  else kept.push(line)
  const out = [lines[0], ...kept, lines[closeIndex]].join(eol) + (trailingEmpty ? eol : '')
  return out + markdown.slice(block.length)
}
