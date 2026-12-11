// File → Publish…: Mermaid's colours and fonts as attributes.
//
// Mermaid draws its SVG unstyled and puts the look in a <style> element
// inside it. The portal's cleaner (contract: Cleaning) writes no <style>
// element, so without this every shape falls back to a black fill. It keeps
// SVG presentation attributes and style attributes with a fixed set of
// properties, each value checked; a value it refuses is removed and counted.
// So the computed values, which exist only in the live preview, are copied
// onto the copy being published, as values that pass those checks, and the
// <style> elements are removed. Export HTML and PDF keep the <style>.

const NUMBER = '[+-]?(?:\\d{1,9}(?:\\.\\d{1,20})?|\\.\\d{1,20})(?:[eE][+-]?\\d{1,2})?'
const LENGTH = `${NUMBER}(?:px|em|ex|rem|%|pt|pc|cm|mm|in|ch|vw|vh|vmin|vmax|mu)?`
const NUMBER_RE = new RegExp(`^${NUMBER}$`)
const LENGTH_RE = new RegExp(`^${LENGTH}$`)
const LENGTHS_RE = new RegExp(`^${LENGTH}(?:(?:\\s*,\\s*|\\s+)${LENGTH}){0,31}$`)
const HEX_RE = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const FUNC_COLOUR_RE = new RegExp(
  `^(?:rgba?|hsla?)\\(\\s*${NUMBER}%?(?:(?:\\s*,\\s*|\\s+|\\s*\\/\\s*)${NUMBER}%?(?:deg)?){2,3}\\s*\\)$`,
)
const WORD_RE = /^[A-Za-z]{1,32}$/
const KEYWORDS_RE = /^[A-Za-z][A-Za-z-]{0,31}(?:\s+[A-Za-z][A-Za-z-]{0,31}){0,3}$/
const IDENT = '(?![Hh][Pp]-)[A-Za-z_][A-Za-z0-9_:.-]{0,127}'
const URL_FRAGMENT_RE = new RegExp(`^url\\(\\s*["']?[^"')]*?#(${IDENT})["']?\\s*\\)$`)
const FAMILY_RE = /^(?:"[A-Za-z0-9 _-]{1,64}"|'[A-Za-z0-9 _-]{1,64}'|[A-Za-z][A-Za-z0-9_-]{0,63}(?: [A-Za-z0-9_-]{1,64}){0,4})$/

type Check = (v: string) => string | null

const colour: Check = (v) => (HEX_RE.test(v) || FUNC_COLOUR_RE.test(v) || WORD_RE.test(v) ? v : null)
const urlRef: Check = (v) => {
  if (v === 'none') return v
  const m = URL_FRAGMENT_RE.exec(v)
  return m ? `url(#${m[1]})` : null
}
const paint: Check = (v) => (v === 'none' ? v : v.startsWith('url(') ? urlRef(v) : colour(v))
const length: Check = (v) => (LENGTH_RE.test(v) || v === 'auto' ? v : null)
const number: Check = (v) => (NUMBER_RE.test(v) ? v : null)
const keyword: Check = (v) => (KEYWORDS_RE.test(v) ? v : null)
const lengthOrKeyword: Check = (v) => length(v) ?? keyword(v)
const numberOrKeyword: Check = (v) => number(v) ?? keyword(v)
const dasharray: Check = (v) => (v === 'none' || LENGTHS_RE.test(v) ? v : null)
// The names the portal accepts, in order; a name it would refuse (such as
// -apple-system) is left out rather than losing the whole list.
const fontFamily: Check = (v) => {
  const names = v
    .split(',')
    .map((n) => n.trim())
    .filter((n) => FAMILY_RE.test(n))
    .slice(0, 10)
  return names.length ? names.join(', ') : null
}
// WebKit computes a centred block's text-align as -webkit-center.
const textAlign: Check = (v) => keyword(v.replace(/^-webkit-/, ''))

interface Prop {
  check: Check
  inherited: boolean
  /** The value an element has with no rule setting it; undefined: always written on the root. */
  initial?: string[]
}

const SVG_PROPS: Record<string, Prop> = {
  fill: { check: paint, inherited: true, initial: ['rgb(0, 0, 0)', 'black', '#000', '#000000'] },
  stroke: { check: paint, inherited: true, initial: ['none', 'rgba(0, 0, 0, 0)', 'transparent'] },
  'stroke-width': { check: length, inherited: true, initial: ['1px', '1'] },
  'stroke-dasharray': { check: dasharray, inherited: true, initial: ['none'] },
  'stroke-linecap': { check: keyword, inherited: true, initial: ['butt'] },
  'stroke-linejoin': { check: keyword, inherited: true, initial: ['miter'] },
  'stroke-opacity': { check: number, inherited: true, initial: ['1'] },
  'fill-opacity': { check: number, inherited: true, initial: ['1'] },
  opacity: { check: number, inherited: false, initial: ['1'] },
  'font-family': { check: fontFamily, inherited: true },
  'font-size': { check: lengthOrKeyword, inherited: true },
  'font-weight': { check: numberOrKeyword, inherited: true, initial: ['normal', '400'] },
  'font-style': { check: keyword, inherited: true, initial: ['normal'] },
  'text-anchor': { check: keyword, inherited: true, initial: ['start'] },
  'dominant-baseline': { check: keyword, inherited: false, initial: ['auto'] },
  'marker-start': { check: urlRef, inherited: true, initial: ['none'] },
  'marker-mid': { check: urlRef, inherited: true, initial: ['none'] },
  'marker-end': { check: urlRef, inherited: true, initial: ['none'] },
}

// Properties the portal keeps in an HTML element's style attribute that
// Mermaid's labels are drawn with. Written on every element inside a
// foreignObject, not only where they change: the published page's own CSS
// (for p, say) would otherwise beat what the label inherits.
const LABEL_PROPS: Record<string, Check> = {
  color: colour,
  'font-family': fontFamily,
  'font-size': lengthOrKeyword,
  'font-weight': numberOrKeyword,
  'font-style': keyword,
  'line-height': lengthOrKeyword,
  'text-align': textAlign,
  'white-space': keyword,
}
const TRANSPARENT = new Set(['transparent', 'rgba(0, 0, 0, 0)'])

const SKIP = new Set(['style', 'title', 'desc'])

/** Copies `live`'s computed styles onto `copy`, its clone, and removes the copy's <style> elements. */
export function inlineMermaidStyles(live: SVGSVGElement, copy: SVGSVGElement): void {
  const view = live.ownerDocument.defaultView
  if (!view) return
  walk(live, copy, null, false)
  copy.querySelectorAll('style').forEach((el) => el.remove())
  // The portal refuses a declaration with `!`; Mermaid writes classDef
  // styles with !important. The presentation attributes above carry the
  // value that won.
  for (const el of [copy, ...copy.querySelectorAll('[style]')]) {
    const style = el.getAttribute('style')
    if (style?.includes('!')) el.setAttribute('style', style.replace(/\s*!\s*important/gi, ''))
  }

  function walk(l: Element, c: Element, parent: CSSStyleDeclaration | null, inHtml: boolean): void {
    if (SKIP.has(l.localName)) return
    const computed = view!.getComputedStyle(l)
    if (inHtml) label(computed, c)
    else shape(computed, parent, c)
    const html = inHtml || l.localName === 'foreignObject'
    const lc = l.children
    const cc = c.children
    if (lc.length !== cc.length) return
    for (let i = 0; i < lc.length; i++) {
      if (lc[i].localName === cc[i].localName) walk(lc[i], cc[i], computed, html)
    }
  }
}

function shape(computed: CSSStyleDeclaration, parent: CSSStyleDeclaration | null, c: Element): void {
  for (const [name, prop] of Object.entries(SVG_PROPS)) {
    const raw = computed.getPropertyValue(name).trim()
    if (!raw) continue
    const existing = c.getAttribute(name)
    if (existing !== null) {
      // A url(#…) the element names itself (a marker, a gradient) stays.
      if (existing.trim().startsWith('url(')) continue
    } else {
      const same =
        prop.inherited && parent
          ? parent.getPropertyValue(name).trim() === raw
          : prop.initial !== undefined && prop.initial.includes(raw)
      if (same) continue
    }
    const value = prop.check(raw)
    if (value !== null && value !== existing) c.setAttribute(name, value)
  }
}

function label(computed: CSSStyleDeclaration, c: Element): void {
  const set = new Map<string, string>()
  for (const [name, check] of Object.entries(LABEL_PROPS)) {
    const value = check(computed.getPropertyValue(name).trim())
    if (value !== null) set.set(name, value)
  }
  const bg = colour(computed.getPropertyValue('background-color').trim())
  if (bg !== null && !TRANSPARENT.has(bg)) set.set('background-color', bg)
  if (!set.size) return
  const kept = (c.getAttribute('style') ?? '')
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d && !set.has(d.split(':')[0].trim().toLowerCase()))
  const added = [...set].map(([k, v]) => `${k}: ${v}`)
  c.setAttribute('style', [...kept, ...added].join('; ') + ';')
}
