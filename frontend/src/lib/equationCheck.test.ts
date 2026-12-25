import { describe, it, expect } from 'vitest'
import { checkLatex, checkSymbol, MAX_EXPAND, MAX_LATEX } from './equationCheck'

const tex = String.raw

const HEAT = tex`\begin{aligned}
\rho c_p \frac{\partial T}{\partial t} &= \frac{\partial}{\partial x}\left(k \frac{\partial T}{\partial x}\right)
+ \frac{\partial}{\partial y}\left(k \frac{\partial T}{\partial y}\right) \\
&\quad + \frac{\partial}{\partial z}\left(k \frac{\partial T}{\partial z}\right) + \dot{q}
\end{aligned}`

const MOMENTUM = tex`\begin{aligned}
\frac{\partial (\rho \mathbf{u})}{\partial t} + \nabla \cdot (\rho \mathbf{u} \otimes \mathbf{u})
&= -\nabla p + \nabla \cdot \boldsymbol{\tau} + \rho \mathbf{f}, \\
\boldsymbol{\tau} &= \mu \left( \nabla \mathbf{u} + (\nabla \mathbf{u})^{\mathsf{T}} \right)
- \tfrac{2}{3} \mu (\nabla \cdot \mathbf{u}) \mathbf{I}
\end{aligned}`

function accepted(raw: string): string {
  const result = checkLatex(raw)
  expect(result, raw).toMatchObject({ ok: true })
  return result.ok ? result.latex : ''
}

function refused(raw: string): string {
  const result = checkLatex(raw)
  expect(result, raw).toMatchObject({ ok: false })
  return result.ok ? '' : result.error
}

describe('checkLatex', () => {
  it('has the limits of the design', () => {
    expect(MAX_LATEX).toBe(6000)
    expect(MAX_EXPAND).toBe(1000)
  })

  it('accepts long real equations and draws them in display mode', () => {
    expect(accepted(HEAT)).toBe(HEAT)
    expect(accepted(MOMENTUM)).toBe(MOMENTUM)
    const result = checkLatex(HEAT)
    expect(result.ok && result.html).toContain('katex-display')
  })

  it('accepts maths inside text', () => {
    accepted(tex`\text{if $x>0$}`)
  })

  it('trims one surrounding pair of delimiters', () => {
    expect(accepted('$$ x $$')).toBe('x')
    expect(accepted(tex`\[ x \]`)).toBe('x')
    expect(accepted('  $$\nx\n$$\n')).toBe('x')
    refused('$$ $$ x $$ $$')
  })

  it('removes blank lines, whatever the line endings', () => {
    expect(accepted('a\n\n+ b\n \t\n+ c')).toBe('a\n+ b\n+ c')
    expect(accepted('a\r\n\r\n+ b\r\r+ c')).toBe('a\n+ b\n+ c')
  })

  it.each([
    tex`\href{https://example.com}{x}`,
    tex`\url{https://example.com}`,
    tex`\includegraphics{a.png}`,
    tex`\htmlClass{a}{x}`,
    tex`\htmlStyle{color:red}{x}`,
    tex`\htmlData{a=b}{x}`,
    tex`\htmlId{a}{x}`,
    tex`\html@mathml{x}{y}`,
    tex`\def\a{x} \a`,
    tex`\gdef\a{x}`,
    tex`\edef\a{x}`,
    tex`\xdef\a{x}`,
    tex`\let\a=b`,
    tex`\futurelet\a\b c`,
    tex`\global\def\a{x}`,
    tex`\long\def\a{x}`,
    tex`\newcommand{\a}{x}`,
    tex`\renewcommand{\alpha}{x}`,
    tex`\providecommand{\a}{x}`,
  ])('refuses %s by name', (raw) => {
    expect(refused(raw)).toContain('is not allowed')
  })

  it.each([
    // After a line break.
    tex`a \\\def\b{x}`,
    // After a comment.
    'x % note\n\\def\\a{y}',
    // A percent sign with an accent is not a comment to KaTeX.
    'x %\u{301} \\def\\a{y} \\a',
    // \verb with a backslash as its delimiter ends at the next backslash.
    tex`\verb\a\\def\b{x}`,
    // Inside a comment too: refused wherever it is written.
    'x % \\href{a}{b}',
  ])('refuses a command hidden as in %j', (raw) => {
    expect(refused(raw)).toContain('is not allowed')
  })

  it.each([
    'x % \\verb\n\\gdef\\alpha{y} \\alpha\n+z',
    'x % \\verb\n\\href{https://example.com}{z}\n+z',
    'x % \\verb\n\\htmlStyle{color:red}{z}\n+z',
    'x % \\verb*\n\\includegraphics{a}\n+z',
    tex`\verb|\def| + x`,
    tex`\verb*|a| + x`,
    tex`\verb@x@`,
  ])('refuses %j, since \\verb could hide a command', (raw) => {
    expect(refused(raw)).toContain('is not allowed')
  })

  it('takes a comment alone as empty', () => {
    expect(refused('% prose only')).toContain('empty')
    expect(refused('$$\n% one\n\n  % two\n$$')).toContain('empty')
    accepted('% note\nx')
    accepted(tex`\%`)
  })

  it('keeps the space of a final control space', () => {
    expect(accepted('x \\ ')).toBe('x \\ ')
    expect(accepted('$$\nx \\\n\n$$')).toBe('x \\ ')
    expect(accepted(tex`$$ x \\ $$`)).toBe(tex`x \\`)
    refused('x \\')
  })

  it('takes ~~~ for a fence only on the first line', () => {
    accepted('a\n~~~ + b')
    refused('~~~\nx\n~~~')
    refused('$$\n~~~latex\nx\n$$')
    refused('x ```')
  })

  it('does not take other text for a refused command', () => {
    accepted(tex`a \\def`)
    accepted(tex`a \\href`)
    accepted(tex`\leftarrow \longrightarrow`)
    expect(refused(tex`\hrefx{a}`)).toContain('Undefined control sequence')
    expect(refused(tex`\defx`)).toContain('Undefined control sequence')
  })

  it.each([
    'Here it is: $$x$$',
    'x $$ y',
    'x % $$',
    '$$x$$\nwhere x is a length',
    '```latex\nx\n```',
    '~~~\nx',
  ])('refuses %j, which is more than one expression', (raw) => {
    refused(raw)
  })

  it('refuses empty and over-long text', () => {
    refused('')
    refused(' \n \n ')
    refused('$$$$')
    refused(tex`\[ \]`)
    accepted('x'.repeat(MAX_LATEX))
    expect(refused('x'.repeat(MAX_LATEX + 1))).toContain('longer than')
  })

  it('refuses what KaTeX cannot draw', () => {
    expect(refused(tex`\frac{a`)).toContain('KaTeX parse error')
    refused('{'.repeat(3000) + '}'.repeat(3000))
  })

  it('refuses a macro bomb written with \\def', () => {
    refused(tex`\def\a{xx}\def\b{\a\a\a\a\a\a\a\a}\def\c{\b\b\b\b\b\b\b\b}\c\c\c\c`)
  })

  it('caps macro expansion', () => {
    expect(refused(tex`\iff `.repeat(600))).toContain('Too many expansions')
  })
})

describe('checkSymbol', () => {
  it('draws a symbol inline', () => {
    for (const raw of [tex`\alpha`, tex`\dot{q}`]) {
      const html = checkSymbol(raw)
      expect(html).toContain('class="katex"')
      expect(html).not.toContain('katex-display')
    }
  })

  it.each([tex`\href{x}{y}`, tex`\def\a{x}`, tex`\frac{`, 'x % \\verb\n\\href{a}{b}\n+z', 'x $$ y', '', 'x'.repeat(201)])(
    'is null for %j',
    (raw) => {
      expect(checkSymbol(raw)).toBeNull()
    },
  )

  it('allows 200 characters', () => {
    expect(checkSymbol('x'.repeat(200))).not.toBeNull()
  })
})
