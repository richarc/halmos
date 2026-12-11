// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { articleChecks } from './articleChecks'
import type { ImageResult } from './publishBuild'

const markdown = [
  '# T', // 1
  '', // 2
  'Cited [@nobody].', // 3
  '', // 4
  '![a](figs/a.png)', // 5
  '', // 6
  '![b](https://x/y.png)', // 7
  '', // 8
  '![c](big.png)', // 9
].join('\n')

function root(): HTMLElement {
  const el = document.createElement('div')
  el.innerHTML = `
    <div data-source-line="10"><span class="chart-error">x</span></div>
    <div data-source-line="12"><span class="mermaid-error">x</span></div>
    <p data-source-line="14"><span class="katex-error">x</span></p>`
  return el
}

const size = { htmlBytes: 1, imageCount: 0, imagesTotal: 0, requestBytes: 1, over: [] as never[] }

function input(over: Partial<Parameters<typeof articleChecks>[0]> = {}) {
  return {
    root: document.createElement('div'),
    markdown,
    built: { html: '', images: {}, imageResults: [] as ImageResult[] },
    size,
    unknown: [],
    bibliographyMissing: false,
    crossrefs: { missing: [], duplicates: [] },
    saved: true,
    ...over,
  }
}

describe('articleChecks', () => {
  it('is empty for a clean document', () => {
    expect(articleChecks(input())).toEqual([])
  })

  it('gives one warning for each kind, with its line', () => {
    const checks = articleChecks(
      input({
        root: root(),
        unknown: [{ key: 'nobody', line: 3 }],
        built: {
          html: '',
          images: {},
          imageResults: [
            { src: 'figs/a.png', status: 'not_found' },
            { src: 'https://x/y.png', status: 'not_found' },
          ],
        },
        crossrefs: {
          missing: [{ key: 'fig:y', line: 20 }],
          duplicates: [{ key: 'fig:x', line: 22 }],
        },
      }),
    )
    expect(checks.every((c) => c.level === 'warning')).toBe(true)
    expect(checks).toEqual(
      expect.arrayContaining([
        { kind: 'missing_image', level: 'warning', label: 'figs/a.png was not found', line: 5 },
        {
          kind: 'remote_image',
          level: 'warning',
          label: 'https://x/y.png could not be downloaded',
          line: 7,
        },
        { kind: 'citation', level: 'warning', label: '[@nobody] is not in the bibliography', line: 3 },
        { kind: 'diagram', level: 'warning', label: 'A chart that does not draw', line: 10 },
        { kind: 'diagram', level: 'warning', label: 'A chart that does not draw', line: 12 },
        { kind: 'maths', level: 'warning', label: 'Maths that does not typeset', line: 14 },
        { kind: 'crossref', level: 'warning', label: '@fig:y has no target', line: 20 },
        { kind: 'duplicate_label', level: 'warning', label: 'fig:x is labelled twice', line: 22 },
      ]),
    )
    expect(checks).toHaveLength(8)
  })

  it('warns of a download that failed, and of an image that cannot be sent', () => {
    const checks = articleChecks(
      input({
        built: {
          html: '',
          images: {},
          imageResults: [
            { src: 'https://x/y.png', status: 'unreadable' },
            { src: 'data:image/png;base64,AA', status: 'remote' },
          ],
        },
      }),
    )
    expect(checks).toEqual([
      { kind: 'remote_image', level: 'warning', label: 'https://x/y.png could not be downloaded', line: 7 },
      { kind: 'remote_image', level: 'warning', label: 'data:image/png;base64,AA is not on your Mac: save it beside the document' },
    ])
  })

  it('makes unsendable images errors', () => {
    const checks = articleChecks(
      input({
        built: {
          html: '',
          images: {},
          imageResults: [
            { src: 'big.png', status: 'too_large' },
            { src: 'figs/a.png', status: 'unreadable' },
            { src: 'https://x/y.png', status: 'unsupported' },
          ],
        },
      }),
    )
    expect(checks).toHaveLength(3)
    expect(checks.every((c) => c.kind === 'image_error' && c.level === 'error')).toBe(true)
    expect(checks[0].line).toBe(9)
  })

  it('names each size limit', () => {
    const checks = articleChecks(
      input({ size: { ...size, over: ['html', 'image', 'image_count', 'images_total', 'body'] } }),
    )
    expect(checks.map((c) => c.label)).toEqual([
      "The article's text is over 8 MB.",
      'An image is over 8 MB.',
      'The article has more than 50 images.',
      'The images come to more than 16 MB.',
      'The article is over 32 MB in all.',
    ])
    expect(checks.every((c) => c.kind === 'size' && c.level === 'error')).toBe(true)
  })

  it('errors when unsaved', () => {
    expect(articleChecks(input({ saved: false }))).toEqual([
      { kind: 'unsaved', level: 'error', label: 'Save the document before publishing' },
    ])
  })

  it('warns once when the bibliography did not load', () => {
    expect(articleChecks(input({ bibliographyMissing: true }))).toEqual([
      { kind: 'bibliography', level: 'warning', label: 'The bibliography did not load' },
    ])
  })
})
