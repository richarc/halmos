// File → Publish…: the rendered preview, cleaned, with its images keyed as
// files, ready to send to the portal.
import type { ExportImage } from '../../bindings/hermes'
import type { CSLEntry } from './bibliography'
import { findCitationKeys } from './citationKeys'
import { cleanSheet, localImageSource } from './htmlExport'
import { inlineMermaidStyles } from './publishSvg'

export type ImageStatus = 'sent' | 'not_found' | 'too_large' | 'unreadable' | 'unsupported' | 'remote'
export interface ImageResult {
  src: string
  status: ImageStatus
}
export type SizeLimit = 'html' | 'image' | 'image_count' | 'images_total' | 'body'
export interface SizeReport {
  htmlBytes: number
  imageCount: number
  imagesTotal: number
  requestBytes: number
  over: SizeLimit[]
}
export interface BuiltArticle {
  html: string
  images: Record<string, string>
  imageResults: ImageResult[]
  references: CSLEntry[]
}

const MiB = 1024 * 1024
const MAX_HTML = 8 * MiB
const MAX_IMAGE = 8 * MiB
const MAX_IMAGES = 50
const MAX_IMAGES_TOTAL = 16 * MiB
const MAX_BODY = 32 * MiB

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' }

/** Builds the article from a clone of the preview's sheet; `root` is never changed. */
export async function buildArticle(
  root: HTMLElement,
  deps: {
    readImage: (src: string) => Promise<ExportImage>
    /** Downloads an http(s) image the document links to. */
    readRemoteImage: (url: string) => Promise<ExportImage>
    toPng: (dataUri: string, scale?: number) => Promise<string>
    canvasToPng: (c: HTMLCanvasElement) => string
  },
  /** False leaves out the contents list: the article page has an outline. */
  contents = true,
): Promise<Omit<BuiltArticle, 'references'>> {
  const sheet = root.cloneNode(true) as HTMLElement
  cleanSheet(sheet)

  sheet
    .querySelectorAll('[class^="title-block"], [class*=" title-block"]')
    .forEach((el) => el.remove())
  if (!contents) sheet.querySelectorAll('nav.toc').forEach((el) => el.remove())
  sheet.querySelectorAll('[id^="hp-"]').forEach((el) => el.removeAttribute('id'))

  const images: Record<string, string> = {}
  const imageResults: ImageResult[] = []

  // Distinct sources, local and downloaded, in document order, each read
  // once. Local ones are keyed by their source, remote ones by their URL.
  const outcomes = new Map<string, { key: string; status: ImageStatus } | { status: ImageStatus }>()
  let n = 0
  for (const img of sheet.querySelectorAll('img')) {
    const raw = img.getAttribute('src') ?? ''
    const local = localImageSource(raw)
    const remote = local === null && /^https?:\/\//i.test(raw)
    if (local === null && !remote) {
      if (!imageResults.some((r) => r.src === raw)) imageResults.push({ src: raw, status: 'remote' })
      continue
    }
    const src = local ?? raw
    const id = `${remote ? 'remote' : 'local'}:${src}`
    let outcome = outcomes.get(id)
    if (!outcome) {
      outcome = await readOne(remote ? () => deps.readRemoteImage(src) : () => deps.readImage(src), n + 1)
      if ('key' in outcome) n++
      outcomes.set(id, outcome)
      imageResults.push({ src, status: outcome.status })
    }
    // An image not sent keeps the source as the document wrote it: the
    // preview's route carries the document's absolute path.
    img.setAttribute('src', 'key' in outcome ? outcome.key : src)
  }

  async function readOne(reader: () => Promise<ExportImage>, num: number) {
    let read: ExportImage
    try {
      read = await reader()
    } catch {
      return { status: 'unreadable' as ImageStatus }
    }
    if (read.error) {
      const known = ['not_found', 'too_large', 'unreadable', 'unsupported']
      return { status: (known.includes(read.error) ? read.error : 'unreadable') as ImageStatus }
    }
    let ext = EXT[read.mime]
    let data = read.base64
    if (!ext) {
      try {
        data = await deps.toPng(`data:${read.mime};base64,${read.base64}`, 1)
      } catch {
        return { status: 'unsupported' as ImageStatus }
      }
      if (!data) return { status: 'unsupported' as ImageStatus }
      ext = 'png'
    }
    const key = `images/${num}.${ext}`
    images[key] = data
    return { key, status: 'sent' as ImageStatus }
  }

  // cloneNode copies a canvas element but not its pixels: read the live ones.
  const live = [...root.querySelectorAll<HTMLCanvasElement>('.vega-lite-chart canvas')]
  const copies = [...sheet.querySelectorAll<HTMLCanvasElement>('.vega-lite-chart canvas')]
  let d = 0
  live.forEach((canvas, i) => {
    const copy = copies[i]
    if (!copy) return
    let data = ''
    try {
      data = deps.canvasToPng(canvas)
    } catch {
      data = ''
    }
    if (!data) return
    const key = `diagrams/${++d}.png`
    images[key] = data
    const img = sheet.ownerDocument.createElement('img')
    img.setAttribute('src', key)
    copy.replaceWith(img)
  })

  // Mermaid's look is in a <style> the portal does not keep, and computed
  // styles exist only on the live root: copy them across, pair by pair.
  const liveSvgs = [...root.querySelectorAll<SVGSVGElement>('.mermaid-diagram > svg')]
  const svgCopies = [...sheet.querySelectorAll<SVGSVGElement>('.mermaid-diagram > svg')]
  liveSvgs.forEach((svg, i) => {
    if (svgCopies[i]) inlineMermaidStyles(svg, svgCopies[i])
  })

  return { html: sheet.innerHTML, images, imageResults }
}

/** The entries the document cites, in order of first citation. */
export function citedReferences(markdown: string, entries: CSLEntry[]): CSLEntry[] {
  const byId = new Map(entries.map((e) => [e.id, e]))
  const out: CSLEntry[] = []
  for (const { key } of findCitationKeys(markdown)) {
    const e = byId.get(key)
    if (e && !out.includes(e)) out.push(e)
  }
  return out
}

function decodedBytes(b64: string): number {
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
  return (b64.length * 3) / 4 - pad
}

export function measure(html: string, images: Record<string, string>, metadata: unknown): SizeReport {
  const enc = new TextEncoder()
  const htmlBytes = enc.encode(html).length
  const sizes = Object.values(images).map(decodedBytes)
  const imagesTotal = sizes.reduce((a, b) => a + b, 0)
  const requestBytes = enc.encode(JSON.stringify({ html, images, metadata })).length
  const over: SizeLimit[] = []
  if (htmlBytes > MAX_HTML) over.push('html')
  if (sizes.some((s) => s > MAX_IMAGE)) over.push('image')
  if (sizes.length > MAX_IMAGES) over.push('image_count')
  if (imagesTotal > MAX_IMAGES_TOTAL) over.push('images_total')
  if (requestBytes > MAX_BODY) over.push('body')
  return { htmlBytes, imageCount: sizes.length, imagesTotal, requestBytes, over }
}
