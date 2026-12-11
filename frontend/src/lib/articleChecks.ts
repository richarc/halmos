// File → Publish…: what is wrong with the article before it goes. Errors
// block Publish; warnings do not.
import type { BuiltArticle, SizeLimit, SizeReport } from './publishBuild'
import type { DuplicateLabel, MissingReference } from './crossrefTargets'

export interface Check {
  kind:
    | 'citation'
    | 'bibliography'
    | 'missing_image'
    | 'remote_image'
    | 'image_error'
    | 'diagram'
    | 'maths'
    | 'crossref'
    | 'duplicate_label'
    | 'size'
    | 'unsaved'
  level: 'error' | 'warning'
  label: string
  line?: number
}

const SIZE_LABELS: Record<SizeLimit, string> = {
  html: "The article's text is over 8 MB.",
  image: 'An image is over 8 MB.',
  image_count: 'The article has more than 50 images.',
  images_total: 'The images come to more than 16 MB.',
  body: 'The article is over 32 MB in all.',
}

const IMAGE_ERRORS: Record<string, string> = {
  too_large: 'is over 8 MB',
  unreadable: 'could not be read',
  unsupported: 'is not a type that can be published',
}

function elementLine(el: Element): number | undefined {
  const holder = el.closest('[data-source-line]')
  if (!holder) return undefined
  const n = parseInt(holder.getAttribute('data-source-line') ?? '', 10)
  return Number.isFinite(n) ? n : undefined
}

/** The 1-based line where a Markdown image first names this source. */
function imageLine(markdown: string, src: string): number | undefined {
  const variants = new Set([src])
  try {
    variants.add(encodeURI(src))
    variants.add(decodeURI(src))
  } catch {
    // keep what we have
  }
  const lines = markdown.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('![')) continue
    for (const v of variants) {
      if (lines[i].includes(`](${v}`) || lines[i].includes(`](<${v}`)) return i + 1
    }
  }
  return undefined
}

function add(out: Check[], check: Check): void {
  if (check.line === undefined) delete check.line
  out.push(check)
}

export function articleChecks(input: {
  root: HTMLElement
  markdown: string
  built: Omit<BuiltArticle, 'references'>
  size: SizeReport
  unknown: { key: string; line: number }[]
  bibliographyMissing: boolean
  crossrefs: { missing: MissingReference[]; duplicates: DuplicateLabel[] }
  saved: boolean
}): Check[] {
  const out: Check[] = []
  if (!input.saved) {
    add(out, { kind: 'unsaved', level: 'error', label: 'Save the document before publishing' })
  }
  for (const r of input.built.imageResults) {
    const line = imageLine(input.markdown, r.src)
    if (r.status === 'not_found' && !/^https?:\/\//i.test(r.src)) {
      add(out, { kind: 'missing_image', level: 'warning', label: `${r.src} was not found`, line })
    } else if (/^https?:\/\//i.test(r.src) && (r.status === 'not_found' || r.status === 'unreadable')) {
      add(out, { kind: 'remote_image', level: 'warning', label: `${r.src} could not be downloaded`, line })
    } else if (r.status === 'remote') {
      add(out, {
        kind: 'remote_image',
        level: 'warning',
        label: `${r.src} is not on your Mac: save it beside the document`,
        line,
      })
    } else if (r.status in IMAGE_ERRORS) {
      add(out, { kind: 'image_error', level: 'error', label: `${r.src} ${IMAGE_ERRORS[r.status]}`, line })
    }
  }
  for (const limit of input.size.over) {
    add(out, { kind: 'size', level: 'error', label: SIZE_LABELS[limit] })
  }
  if (input.bibliographyMissing) {
    add(out, { kind: 'bibliography', level: 'warning', label: 'The bibliography did not load' })
  }
  for (const u of input.unknown) {
    add(out, { kind: 'citation', level: 'warning', label: `[@${u.key}] is not in the bibliography`, line: u.line })
  }
  for (const el of input.root.querySelectorAll('.chart-error, .mermaid-error')) {
    add(out, { kind: 'diagram', level: 'warning', label: 'A chart that does not draw', line: elementLine(el) })
  }
  for (const el of input.root.querySelectorAll('.katex-error')) {
    add(out, { kind: 'maths', level: 'warning', label: 'Maths that does not typeset', line: elementLine(el) })
  }
  for (const m of input.crossrefs.missing) {
    add(out, { kind: 'crossref', level: 'warning', label: `@${m.key} has no target`, line: m.line })
  }
  for (const d of input.crossrefs.duplicates) {
    add(out, { kind: 'duplicate_label', level: 'warning', label: `${d.key} is labelled twice`, line: d.line })
  }
  return out
}
