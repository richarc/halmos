// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { buildArticle, citedReferences, measure } from './publishBuild'

function sheet(body: string): HTMLElement {
  const el = document.createElement('div')
  el.className = 'sheet'
  el.innerHTML = body
  return el
}
const route = (s: string) => `/_hermes/image?doc=%2Fd.md&src=${encodeURIComponent(s)}`
const png = (b = 'AAAA') => ({ base64: b, mime: 'image/png', error: '' })
function deps(over: Record<string, unknown> = {}) {
  return {
    readImage: vi.fn(async (src: string) => (src.endsWith('.jpg') ? { base64: 'JJJJ', mime: 'image/jpeg', error: '' } : png())),
    toPng: vi.fn(async () => 'PPPP'),
    canvasToPng: vi.fn(() => 'CCCC'),
    ...over,
  } as never as Parameters<typeof buildArticle>[1] & { readImage: ReturnType<typeof vi.fn>; toPng: ReturnType<typeof vi.fn> }
}

describe('buildArticle', () => {
  it('removes the title block', async () => {
    const r = await buildArticle(
      sheet('<header class="title-block"><h1 class="title-block-title">T</h1></header><h2>Next</h2>'),
      deps(),
    )
    expect(r.html).not.toContain('title-block')
    expect(r.html).toContain('<h2>Next</h2>')
  })

  it('cleans as Export HTML does', async () => {
    const root = sheet(
      '<p onclick="x()" style="--math-fit: 0.5">a</p><button>b</button><pre><span class="code-copy">c</span></pre><script>1</script>',
    )
    const r = await buildArticle(root, deps())
    expect(r.html).not.toMatch(/onclick|button|code-copy|script|math-fit/)
    expect(root.innerHTML).toContain('onclick')
  })

  it('keeps ids, drops hp- ids', async () => {
    const r = await buildArticle(sheet('<h2 id="sec:intro">a</h2><p id="hp-x">b</p>'), deps())
    expect(r.html).toContain('id="sec:intro"')
    expect(r.html).not.toContain('hp-x')
  })

  it('keys local images', async () => {
    const d = deps()
    const r = await buildArticle(
      sheet(`<img src="${route('figs/a.png')}"><img src="${route('figs/b.jpg')}"><img src="${route('figs/a.png')}">`),
      d,
    )
    expect(r.html).toBe('<img src="images/1.png"><img src="images/2.jpg"><img src="images/1.png">')
    expect(r.images).toEqual({ 'images/1.png': 'AAAA', 'images/2.jpg': 'JJJJ' })
    expect(d.readImage).toHaveBeenCalledTimes(2)
    expect(r.imageResults).toEqual([
      { src: 'figs/a.png', status: 'sent' },
      { src: 'figs/b.jpg', status: 'sent' },
    ])
  })

  it('rasterises SVG images', async () => {
    const d = deps({ readImage: vi.fn(async () => ({ base64: 'SVG=', mime: 'image/svg+xml', error: '' })) })
    const r = await buildArticle(sheet(`<img src="${route('a.svg')}">`), d)
    expect(d.toPng).toHaveBeenCalledWith('data:image/svg+xml;base64,SVG=', 1)
    expect(r.images).toEqual({ 'images/1.png': 'PPPP' })
    const bad = deps({
      readImage: vi.fn(async () => ({ base64: 'SVG=', mime: 'image/svg+xml', error: '' })),
      toPng: vi.fn(async () => { throw new Error('x') }),
    })
    const r2 = await buildArticle(sheet(`<img src="${route('a.svg')}">`), bad)
    expect(r2.imageResults).toEqual([{ src: 'a.svg', status: 'unsupported' }])
  })

  it('leaves remote and data images', async () => {
    const r = await buildArticle(sheet('<img src="https://x.test/a.png"><img src="data:image/png;base64,AA">'), deps())
    expect(r.html).toContain('src="https://x.test/a.png"')
    expect(r.html).toContain('src="data:image/png;base64,AA"')
    expect(r.imageResults.map((x) => x.status)).toEqual(['remote', 'remote'])
    expect(r.images).toEqual({})
  })

  it('replaces a canvas chart', async () => {
    const r = await buildArticle(
      sheet('<div class="vega-lite-chart"><canvas></canvas></div><div class="vega-lite-chart"><svg></svg></div>'),
      deps(),
    )
    expect(r.html).toContain('<img src="diagrams/1.png">')
    expect(r.html).toContain('<svg>')
    expect(r.images['diagrams/1.png']).toBe('CCCC')
  })

  it('reads live canvases and replaces the clone\'s', async () => {
    const root = sheet('<div class="vega-lite-chart"><canvas></canvas></div><div class="vega-lite-chart"><canvas></canvas></div>')
    const seen: Element[] = []
    const d = deps({ canvasToPng: vi.fn((c: HTMLCanvasElement) => { seen.push(c); return 'C' + seen.length }) })
    const r = await buildArticle(root, d)
    expect(seen).toEqual([...root.querySelectorAll('canvas')])
    expect(seen[0]).toBe(root.querySelectorAll('canvas')[0])
    expect(r.html).toBe('<div class="vega-lite-chart"><img src="diagrams/1.png"></div><div class="vega-lite-chart"><img src="diagrams/2.png"></div>')
    expect(root.querySelectorAll('canvas')).toHaveLength(2)
  })

  it('leaves a canvas that cannot be read', async () => {
    const root = sheet('<div class="vega-lite-chart"><canvas></canvas></div><div class="vega-lite-chart"><canvas></canvas></div>')
    let n = 0
    const d = deps({ canvasToPng: vi.fn(() => { if (n++ === 0) throw new Error('x'); return '' }) })
    const r = await buildArticle(root, d)
    expect(r.html).not.toContain('<img')
    expect(r.html.match(/<canvas/g)).toHaveLength(2)
    expect(r.images).toEqual({})
  })

  it('maps a rejected or unknown read error to unreadable', async () => {
    const d = deps({ readImage: vi.fn(async (s: string) => { if (s === 'a.png') throw new Error('x'); return { base64: '', mime: '', error: 'weird' } }) })
    const r = await buildArticle(sheet(`<img src="${route('a.png')}"><img src="${route('b.png')}">`), d)
    expect(r.imageResults.map((x) => x.status)).toEqual(['unreadable', 'unreadable'])
  })

  it('records not_found, too_large, unreadable', async () => {
    const errs: Record<string, string> = { 'a.png': 'not_found', 'b.png': 'too_large', 'c.png': 'unreadable' }
    const d = deps({ readImage: vi.fn(async (s: string) => ({ base64: '', mime: '', error: errs[s] })) })
    const html = ['a', 'b', 'c'].map((n) => `<img src="${route(n + '.png')}">`).join('')
    const r = await buildArticle(sheet(html), d)
    expect(r.imageResults.map((x) => x.status)).toEqual(['not_found', 'too_large', 'unreadable'])
    expect(r.html).toBe('<img src="a.png"><img src="b.png"><img src="c.png">')
    expect(r.images).toEqual({})
  })

  it('never sends the document path: an image not sent keeps the source as written', async () => {
    const errs: Record<string, string> = { 'figs/a b.png': 'not_found', '../c.png': 'too_large' }
    const d = deps({
      readImage: vi.fn(async (s: string) => (s.endsWith('.svg') ? { base64: 'SSSS', mime: 'image/svg+xml', error: '' } : { base64: '', mime: '', error: errs[s] })),
      toPng: vi.fn(async () => { throw new Error('x') }),
    })
    const doc = (s: string) => `/_hermes/image?doc=%2FUsers%2Fme%2Fsecret%2Fd.md&src=${encodeURIComponent(s)}`
    const html = ['figs/a b.png', '../c.png', 'd.svg', 'figs/a b.png'].map((n) => `<img src="${doc(n)}">`).join('')
    const r = await buildArticle(sheet(html), d)
    expect(r.html).not.toContain('_hermes')
    expect(r.html).not.toContain('secret')
    expect(r.html).toBe('<img src="figs/a b.png"><img src="../c.png"><img src="d.svg"><img src="figs/a b.png">')
  })
})

describe('citedReferences', () => {
  it('returns cited entries in first-citation order', () => {
    const e = (id: string) => ({ id, type: 'book' })
    expect(citedReferences('See [@b] and [@a; @b].', [e('a'), e('b'), e('c')]).map((x) => x.id)).toEqual(['b', 'a'])
  })
})

describe('measure', () => {
  const MiB = 1024 * 1024
  const b64 = (bytes: number) => {
    const chars = Math.ceil(bytes / 3) * 4
    const pad = (chars * 3) / 4 - bytes
    return 'A'.repeat(chars - pad) + '='.repeat(pad)
  }
  it('flags html', () => {
    expect(measure('a'.repeat(8 * MiB), {}, {}).over).not.toContain('html')
    expect(measure('a'.repeat(8 * MiB + 1), {}, {}).over).toContain('html')
  })
  it('flags image count', () => {
    const imgs = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`images/${i}.png`, 'AAAA']))
    expect(measure('', imgs, {}).over).toContain('image_count')
  })
  it('flags one big image and total', () => {
    expect(measure('', { 'images/1.png': b64(8 * MiB) }, {}).over).toEqual([])
    expect(measure('', { 'images/1.png': b64(8 * MiB + 1) }, {}).over).toContain('image')
    const r = measure('', { a: b64(8 * MiB), b: b64(8 * MiB), c: 'AAAA' }, {})
    expect(r.over).toContain('images_total')
  })
  it('counts the request and flags body', () => {
    const r = measure('x', { a: 'QUJD' }, { t: 1 })
    expect(r.requestBytes).toBe(new TextEncoder().encode('{"html":"x","images":{"a":"QUJD"},"metadata":{"t":1}}').length)
    expect(r.imagesTotal).toBe(3)
    expect(measure('', { a: b64(8 * MiB), b: b64(8 * MiB), c: b64(8 * MiB) }, {}).over).toContain('body')
  })
})
