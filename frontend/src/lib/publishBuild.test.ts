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
    readRemoteImage: vi.fn(async (url: string) => (url.endsWith('.jpg') ? { base64: 'RJRJ', mime: 'image/jpeg', error: '' } : png('RRRR'))),
    toPng: vi.fn(async () => 'PPPP'),
    canvasToPng: vi.fn(() => 'CCCC'),
    ...over,
  } as never as Parameters<typeof buildArticle>[1] & {
    readImage: ReturnType<typeof vi.fn>
    readRemoteImage: ReturnType<typeof vi.fn>
    toPng: ReturnType<typeof vi.fn>
  }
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

  it('leaves out the contents list only when asked', async () => {
    const body = '<nav class="toc"><h2>Contents</h2><ul><li><a href="#a">A</a></li></ul></nav><h2 id="a">A</h2>'
    const root = sheet(body)
    expect((await buildArticle(root, deps())).html).toBe(body)
    expect((await buildArticle(root, deps(), false)).html).toBe('<h2 id="a">A</h2>')
    expect(root.innerHTML).toBe(body)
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

  it('downloads remote images and keys them with the local ones', async () => {
    const d = deps()
    const r = await buildArticle(
      sheet(
        `<img src="https://x.test/a.png"><img src="${route('figs/b.jpg')}"><img src="http://x.test/c.jpg"><img src="https://x.test/a.png">`,
      ),
      d,
    )
    expect(r.html).toBe('<img src="images/1.png"><img src="images/2.jpg"><img src="images/3.jpg"><img src="images/1.png">')
    expect(r.images).toEqual({ 'images/1.png': 'RRRR', 'images/2.jpg': 'JJJJ', 'images/3.jpg': 'RJRJ' })
    expect(d.readRemoteImage).toHaveBeenCalledTimes(2)
    expect(d.readRemoteImage).toHaveBeenCalledWith('https://x.test/a.png')
    expect(d.readImage).toHaveBeenCalledTimes(1)
    expect(r.imageResults).toEqual([
      { src: 'https://x.test/a.png', status: 'sent' },
      { src: 'figs/b.jpg', status: 'sent' },
      { src: 'http://x.test/c.jpg', status: 'sent' },
    ])
  })

  it('rasterises a downloaded SVG and keeps the URL of one that failed', async () => {
    const d = deps({
      readRemoteImage: vi.fn(async (url: string) =>
        url.endsWith('.svg')
          ? { base64: 'SVG=', mime: 'image/svg+xml', error: '' }
          : { base64: '', mime: '', error: url.includes('big') ? 'too_large' : 'not_found' },
      ),
    })
    const r = await buildArticle(
      sheet('<img src="https://x.test/d.svg"><img src="https://x.test/gone.png"><img src="https://x.test/big.png">'),
      d,
    )
    expect(d.toPng).toHaveBeenCalledWith('data:image/svg+xml;base64,SVG=', 1)
    expect(r.html).toBe('<img src="images/1.png"><img src="https://x.test/gone.png"><img src="https://x.test/big.png">')
    expect(r.imageResults).toEqual([
      { src: 'https://x.test/d.svg', status: 'sent' },
      { src: 'https://x.test/gone.png', status: 'not_found' },
      { src: 'https://x.test/big.png', status: 'too_large' },
    ])
  })

  it('reports a download that threw as unreadable', async () => {
    const d = deps({ readRemoteImage: vi.fn(async () => { throw new Error('x') }) })
    const r = await buildArticle(sheet('<img src="https://x.test/a.png">'), d)
    expect(r.imageResults).toEqual([{ src: 'https://x.test/a.png', status: 'unreadable' }])
  })

  it('leaves data images', async () => {
    const d = deps()
    const r = await buildArticle(sheet('<img src="data:image/png;base64,AA">'), d)
    expect(r.html).toContain('src="data:image/png;base64,AA"')
    expect(r.imageResults.map((x) => x.status)).toEqual(['remote'])
    expect(r.images).toEqual({})
    expect(d.readRemoteImage).not.toHaveBeenCalled()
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

describe('buildArticle: Mermaid diagrams', () => {
  // jsdom does not read a <style> inside an <svg> as a stylesheet (WebKit
  // does), so the rules Mermaid writes there are also put in the document's
  // head here, which jsdom cascades.
  const RULES = [
    '#m1 { font-family: "trebuchet ms", verdana, arial, sans-serif; font-size: 16px; fill: #333; }',
    '#m1 .node rect { fill: #ececff; stroke: #9370db; stroke-width: 2px; }',
    '#m1 .flowchart-link { stroke: #333; fill: none; }',
    '#m1 .marker { fill: #555; stroke: #555; }',
    '#m1 .label { color: #333; }',
    '#m1 .edgeLabel { background-color: rgba(232, 232, 232, 0.8); text-align: center; }',
    '#m2 { font-family: -apple-system, "Segoe UI", sans-serif; }',
  ].join('\n')
  const SVG =
    `<svg id="m1" xmlns="http://www.w3.org/2000/svg" style="max-width: 200px;"><style>${'#m1 .node rect { fill: #ececff; }'}</style>` +
    '<defs><marker id="m1_arrow"><path class="marker" d="M0,0L10,5"></path></marker></defs>' +
    '<g class="node"><rect width="10" height="10"></rect>' +
    '<foreignObject width="10" height="10"><div class="label" style="display: table-cell; line-height: 1.5;"><span class="edgeLabel"><p>x</p></span></div></foreignObject></g>' +
    '<path class="flowchart-link" d="M0,0L1,1" marker-end="url(#m1_arrow)"></path>' +
    '<text>t</text>' +
    '<rect class="custom" style="fill:#f9f !important;stroke:#333 !important" width="1" height="1"></rect></svg>'

  function mount(body: string): { root: HTMLElement; done: () => void } {
    const style = document.createElement('style')
    style.textContent = RULES
    document.head.append(style)
    const root = sheet(body)
    document.body.append(root)
    return { root, done: () => { style.remove(); root.remove() } }
  }
  function parse(html: string): HTMLElement {
    const el = document.createElement('div')
    el.innerHTML = html
    return el
  }

  it('writes the stylesheet\'s colours and fonts onto the copy and drops the style element', async () => {
    const { root, done } = mount(`<div class="mermaid-diagram">${SVG}</div>`)
    try {
      const out = parse((await buildArticle(root, deps())).html)
      expect(out.querySelector('style')).toBeNull()
      const svg = out.querySelector('svg')!
      expect(svg.getAttribute('fill')).toBe('rgb(51, 51, 51)')
      expect(svg.getAttribute('font-family')).toBe('"trebuchet ms", verdana, arial, sans-serif')
      expect(svg.getAttribute('font-size')).toBe('16px')
      const rect = out.querySelector('.node rect')!
      expect(rect.getAttribute('fill')).toBe('rgb(236, 236, 255)')
      expect(rect.getAttribute('stroke')).toBe('rgb(147, 112, 219)')
      expect(rect.getAttribute('stroke-width')).toBe('2px')
      expect(out.querySelector('.marker')!.getAttribute('fill')).toBe('rgb(85, 85, 85)')
      const link = out.querySelector('.flowchart-link')!
      // WebKit computes fill: none as none; jsdom as transparent black.
      expect(['none', 'rgba(0, 0, 0, 0)']).toContain(link.getAttribute('fill'))
      expect(link.getAttribute('stroke')).toBe('rgb(51, 51, 51)')
      expect(link.getAttribute('marker-end')).toBe('url(#m1_arrow)')
      // Inherits the root's fill unchanged: nothing written.
      expect(out.querySelector('text')!.hasAttribute('fill')).toBe(false)
      // The live preview keeps its style element and gains nothing.
      expect(root.querySelector('svg style')).not.toBeNull()
      expect(root.querySelector('.node rect')!.hasAttribute('fill')).toBe(false)
    } finally {
      done()
    }
  })

  it('writes label styles into the HTML inside foreignObject', async () => {
    const { root, done } = mount(`<div class="mermaid-diagram">${SVG}</div>`)
    try {
      const out = parse((await buildArticle(root, deps())).html)
      const label = out.querySelector('.label')!.getAttribute('style')!
      expect(label).toContain('display: table-cell')
      expect(label).toContain('color: rgb(51, 51, 51)')
      expect(label).toMatch(/font-family: "trebuchet ms", verdana, arial, sans-serif/)
      expect(label).toContain('font-size: 16px')
      expect(label.match(/line-height/g)).toHaveLength(1)
      const edge = out.querySelector('.edgeLabel')!.getAttribute('style')!
      expect(edge).toContain('background-color: rgba(232, 232, 232, 0.8)')
      expect(edge).toContain('text-align: center')
      expect(out.querySelector('p')!.getAttribute('style')).toContain('color: rgb(51, 51, 51)')
      expect(out.querySelector('p')!.getAttribute('style')).not.toContain('background-color')
    } finally {
      done()
    }
  })

  it('drops !important, which the portal refuses, from inline styles', async () => {
    const { root, done } = mount(`<div class="mermaid-diagram">${SVG}</div>`)
    try {
      const out = parse((await buildArticle(root, deps())).html)
      const custom = out.querySelector('.custom')!
      expect(custom.getAttribute('style')).toBe('fill:#f9f;stroke:#333')
    } finally {
      done()
    }
  })

  it('writes only font names the portal accepts', async () => {
    const { root, done } = mount('<div class="mermaid-diagram"><svg id="m2"><text>t</text></svg></div>')
    try {
      const out = parse((await buildArticle(root, deps())).html)
      expect(out.querySelector('svg')!.getAttribute('font-family')).toBe('"Segoe UI", sans-serif')
    } finally {
      done()
    }
  })

  it('leaves charts\' SVG alone', async () => {
    const { root, done } = mount('<div class="vega-lite-chart"><svg id="m1"><style>x{}</style><rect></rect></svg></div>')
    try {
      const html = (await buildArticle(root, deps())).html
      expect(html).toBe('<div class="vega-lite-chart"><svg id="m1"><style>x{}</style><rect></rect></svg></div>')
    } finally {
      done()
    }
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
