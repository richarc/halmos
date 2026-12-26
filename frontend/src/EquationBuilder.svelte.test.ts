// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { mount, unmount, flushSync } from 'svelte'
import { EditorView } from '@codemirror/view'
import type { EquationAnswer, EquationForm } from '../bindings/hermes'

const EquationService = vi.hoisted(() => ({ Ask: vi.fn(), Cancel: vi.fn() }))
vi.mock('../bindings/hermes', () => ({ EquationService }))

import EquationBuilder from './EquationBuilder.svelte'

let cleanup: (() => void) | undefined
beforeEach(() => {
  EquationService.Ask.mockReset()
  EquationService.Cancel.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup?.()
  cleanup = undefined
  document.body.innerHTML = ''
})

const form = (latex: string, extra: Partial<EquationForm> = {}): EquationForm => ({
  latex, summary: `Summary of ${latex}`, changed: '', symbols: [{ symbol: 'a', meaning: `meaning in ${latex}` }], ...extra,
})
const answer = (extra: Partial<EquationAnswer>): EquationAnswer => ({
  code: '', provider: 'anthropic', model: 'asked-for', answeredBy: 'answered', found: true, message: '', forms: [], ...extra,
})
const answers = (...forms: EquationForm[]) => EquationService.Ask.mockResolvedValueOnce(answer({ forms }))
const sent = (n = -1) => EquationService.Ask.mock.calls.at(n)![0]

/** An answer that waits until the test gives it. */
function pending() {
  let give!: (a: EquationAnswer) => void
  EquationService.Ask.mockReturnValueOnce(new Promise<EquationAnswer>((resolve) => (give = resolve)))
  return (a: Partial<EquationAnswer>) => give(answer(a))
}

const settle = async () => {
  await new Promise((r) => setTimeout(r, 0))
  flushSync()
}

async function show(extra: Record<string, unknown> = {}) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const props = {
    provider: 'anthropic' as const, context: '', recordName: 'paper.ai.json', problem: '',
    oninsert: vi.fn(), onshown: vi.fn(), onrefused: vi.fn(), onaccepted: vi.fn(), oncancel: vi.fn(), ...extra,
  }
  const cmp = mount(EquationBuilder, { target, props })
  let mounted = true
  const close = () => {
    if (mounted) void unmount(cmp)
    mounted = false
  }
  cleanup = close
  flushSync()
  await settle()

  const main = target.querySelector<HTMLDialogElement>('dialog.equation-builder')!
  const q = <T extends Element = HTMLElement>(sel: string) => main.querySelector<T>(sel)
  const button = (label: string) =>
    [...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
  const click = async (label: string) => {
    button(label)!.click()
    await settle()
  }
  const box = (id: string) => q<HTMLTextAreaElement>(`#${id}`)!
  const type = (id: string, value: string) => {
    box(id).value = value
    box(id).dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }
  const press = (id: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init })
    box(id).dispatchEvent(e)
    flushSync()
    return e
  }
  const escape = () => {
    main.dispatchEvent(new Event('cancel', { cancelable: true }))
    flushSync()
  }
  const view = () => EditorView.findFromDOM(q('.cm-editor')!)!
  const editLatex = (value: string) => {
    view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: value } })
    flushSync()
  }
  const describe = async (text = 'heat equation') => {
    type('equation-description', text)
    await click('Show Equation')
  }
  const update = async (text: string) => {
    type('equation-change', text)
    await click('Update')
  }
  return {
    target, main, props, q, button, click, box, type, press, escape, editLatex, describe, update, close,
    latex: () => view().state.doc.toString(),
    marked: () => [...main.querySelectorAll('.latex-changed')].map((m) => m.textContent),
    drawing: () => q('.equation-drawing')!,
    notes: () => q('.equation-notes')!.textContent!,
    status: () => q('[role="status"]')!.textContent!.trim(),
    alert: () => q('[role="alert"]'),
    radios: () => [...main.querySelectorAll<HTMLInputElement>('input[type="radio"]')],
    discard: () => target.querySelector('dialog[role="alertdialog"][open]'),
  }
}

describe('EquationBuilder: describe', () => {
  it('opens on the description, naming the provider', async () => {
    const w = await show({ provider: 'google' })
    expect(w.q('.dialog-title')!.textContent).toBe('Insert Equation')
    expect(w.q('label[for="equation-description"]')!.textContent).toBe('Describe the equation')
    expect(w.main.textContent).toContain('Name it, say what problem it solves, or spell out the terms.')
    expect(w.main.textContent).toContain('Your description is sent to Google.')
    expect(document.activeElement).toBe(w.box('equation-description'))
    expect(w.props.onshown).not.toHaveBeenCalledWith(true)
  })

  it('disables Show Equation while the box is blank', async () => {
    const w = await show()
    expect(w.button('Show Equation')!.disabled).toBe(true)
    w.type('equation-description', ' \n')
    expect(w.button('Show Equation')!.disabled).toBe(true)
    w.press('equation-description')
    expect(EquationService.Ask).not.toHaveBeenCalled()
    w.type('equation-description', 'heat')
    expect(w.button('Show Equation')!.disabled).toBe(false)
  })

  it('asks once on Return, with the description unchanged', async () => {
    pending()
    const w = await show()
    const text = 'the "heat" equation\nwith \\alpha'
    w.type('equation-description', text)
    expect(w.press('equation-description').defaultPrevented).toBe(true)
    w.press('equation-description')
    expect(EquationService.Ask).toHaveBeenCalledTimes(1)
    expect(sent()).toEqual({ description: text, context: '', latex: '', corrections: [], failed: '', failedError: '' })
  })

  // WebKit ends a composition before the Return that ended it, and only the
  // key code, 229, still tells.
  it.each([
    ['Shift-Return', { shiftKey: true }],
    ['the Return of a composition', { isComposing: true }],
    ["the Return of a composition in WebKit", { keyCode: 229 }],
  ])('does not ask on %s', async (_name, init) => {
    const w = await show()
    w.type('equation-description', 'heat')
    expect(w.press('equation-description', init).defaultPrevented).toBe(false)
    expect(EquationService.Ask).not.toHaveBeenCalled()
  })

  it('offers the paragraph only when there is one, and never ticks it itself', async () => {
    const none = await show()
    expect(none.q<HTMLInputElement>('input[type="checkbox"]')!.disabled).toBe(true)
    none.close()
    const w = await show({ context: 'A paragraph.' })
    const tick = w.q<HTMLInputElement>('input[type="checkbox"]')!
    expect(tick.disabled).toBe(false)
    expect(tick.checked).toBe(false)
    expect(w.q('details')).toBeNull()
  })

  it('shows exactly the paragraph it sends, at every step', async () => {
    const paragraph = 'Let  $T$ be <b>temperature</b>,\nas "before".'
    const w = await show({ context: paragraph })
    w.q('input[type="checkbox"]')!.click()
    flushSync()
    const line = () => {
      expect(w.q('details summary')!.textContent).toBe('Context: preceding paragraph')
      return w.q('details p')!.textContent
    }
    expect(line()).toBe(paragraph)
    answers(form('a'), form('b'))
    await w.describe()
    expect(sent().context).toBe(paragraph)
    expect(line()).toBe(paragraph)
    await w.click('Use This Form')
    expect(line()).toBe(paragraph)
    answers(form('a+1'))
    await w.update('add one')
    expect(sent().context).toBe(paragraph)
    await w.click('Insert')
    expect(w.props.oninsert.mock.calls[0][0].context).toBe(paragraph)
  })

  it('has no context line when the paragraph is not used', async () => {
    const w = await show({ context: 'A paragraph.' })
    answers(form('a'))
    await w.describe()
    expect(sent().context).toBe('')
    expect(w.q('details')).toBeNull()
    await w.click('Insert')
    expect(w.props.oninsert.mock.calls[0][0].context).toBe('')
  })
})

describe('EquationBuilder: choose a form', () => {
  async function choosing(extra = {}) {
    const w = await show(extra)
    answers(form('a'), form('b'), form('c'))
    await w.describe('several')
    return w
  }

  it('offers several forms, the first selected and focused', async () => {
    const w = await choosing()
    expect(w.main.textContent).toContain('This has a few common forms. Choose one.')
    expect(w.status()).toBe('This has a few common forms. Choose one.')
    expect(w.q('.equation-asked')!.textContent).toBe('several')
    expect(w.radios().map((r) => r.checked)).toEqual([true, false, false])
    expect(document.activeElement).toBe(w.radios()[0])
    expect(w.main.querySelectorAll('.equation-drawing .katex')).toHaveLength(3)
    expect(w.main.textContent).toContain('Summary of b')
    expect(w.props.onshown).toHaveBeenLastCalledWith(true)
  })

  it('uses the chosen form without sending anything', async () => {
    const w = await choosing()
    w.radios()[1].click()
    flushSync()
    await w.click('Use This Form')
    expect(EquationService.Ask).toHaveBeenCalledTimes(1)
    expect(w.latex()).toBe('b')
    expect(document.activeElement).toBe(w.box('equation-change'))
  })

  it('lets the keyboard reach a drawing, to scroll it, and a click on it choose', async () => {
    const w = await choosing()
    const drawings = [...w.main.querySelectorAll<HTMLElement>('.equation-form .equation-drawing')]
    for (const d of drawings) {
      expect(d.tabIndex).toBe(0)
      expect(d.getAttribute('aria-label')).toBe('Equation')
    }
    drawings[1].click()
    flushSync()
    expect(w.radios()[1].checked).toBe(true)
    expect(document.activeElement).toBe(w.radios()[1])
    // The radio is still described by the equation itself.
    const described = w.q(`#${w.radios()[1].getAttribute('aria-describedby')}`)!
    expect(described.querySelector('.katex')).toBeTruthy()
    expect(described.hasAttribute('aria-label')).toBe(false)
  })

  it('uses the form on Return, but not on the held Return that asked', async () => {
    const w = await choosing()
    const enter = (repeat: boolean) => {
      w.radios()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }))
      flushSync()
    }
    enter(true)
    expect(w.radios()).toHaveLength(3)
    enter(false)
    expect(w.latex()).toBe('a')
  })

  it('describes it differently as a new first request', async () => {
    const w = await choosing()
    expect(w.box('equation-redescribe').value).toBe('several')
    w.type('equation-redescribe', 'the second kind')
    expect(w.q('.equation-asked')!.textContent).toBe('several')
    answers(form('z'))
    w.press('equation-redescribe')
    await settle()
    expect(sent()).toMatchObject({ description: 'the second kind', latex: '', corrections: [] })
    expect(w.latex()).toBe('z')
    await w.click('Insert')
    expect(w.props.oninsert.mock.calls[0][0].description).toBe('the second kind')
  })

  it('records the description the form came from, not one typed since', async () => {
    const w = await choosing()
    w.type('equation-redescribe', 'never sent')
    await w.click('Use This Form')
    await w.click('Insert')
    expect(w.props.oninsert.mock.calls[0][0].description).toBe('several')
  })

  it('keeps the forms when describing it differently fails or is cancelled', async () => {
    const w = await choosing()
    w.type('equation-redescribe', 'other')
    EquationService.Ask.mockResolvedValueOnce(answer({ code: 'busy' }))
    await w.click('Show Equation')
    expect(w.alert()!.textContent).toContain('Anthropic is busy. Try again in a minute.')
    expect(w.radios()).toHaveLength(3)
    pending()
    await w.click('Show Equation')
    expect(w.button('Use This Form')!.disabled).toBe(true)
    await w.click('Cancel')
    expect(w.radios()).toHaveLength(3)
    expect(w.box('equation-redescribe').value).toBe('other')
    expect(document.activeElement).toBe(w.box('equation-redescribe'))
  })
})

describe('EquationBuilder: check and correct', () => {
  async function checking(first = form('a+b'), extra = {}) {
    const w = await show(extra)
    answers(first)
    await w.describe()
    return w
  }

  it('goes straight to the equation when there is one form', async () => {
    const w = await checking()
    expect(w.drawing().querySelector('.katex')).toBeTruthy()
    expect(w.notes()).toContain('Summary of a+b')
    expect(w.notes()).toContain('meaning in a+b')
    expect(w.q('label[for="equation-change"]')!.textContent).toBe('What should change?')
    expect(w.latex()).toBe('a+b')
    expect(w.status()).toBe('Summary of a+b')
    expect(document.activeElement).toBe(w.box('equation-change'))
    expect(w.marked()).toEqual([])
    expect(w.props.onshown).toHaveBeenLastCalledWith(true)
  })

  it('updates with the hand edit and every correction still standing', async () => {
    const w = await checking()
    w.editLatex('a+b+c')
    answers(form('a-b+c', { changed: 'Made b negative.' }))
    await w.update('make b negative')
    expect(sent()).toEqual({
      description: 'heat equation', context: '', latex: 'a+b+c', corrections: ['make b negative'], failed: '', failedError: '',
    })
    expect(w.latex()).toBe('a-b+c')
    expect(w.notes()).toContain('Made b negative.')
    expect(w.status()).toBe('Summary of a-b+c Made b negative.')
    expect(w.box('equation-change').value).toBe('')
    answers(form('a-b+d'))
    w.type('equation-change', 'c is d')
    expect(w.press('equation-change', { isComposing: true }).defaultPrevented).toBe(false)
    expect(w.press('equation-change').defaultPrevented).toBe(true)
    await settle()
    expect(sent()).toMatchObject({ latex: 'a-b+c', corrections: ['make b negative', 'c is d'] })
  })

  it('disables Update while the box is blank or the LaTeX does not draw', async () => {
    const w = await checking()
    expect(w.button('Update')!.disabled).toBe(true)
    w.type('equation-change', 'x')
    expect(w.button('Update')!.disabled).toBe(false)
    w.editLatex('\\frac{')
    expect(w.button('Update')!.disabled).toBe(true)
    w.press('equation-change')
    expect(EquationService.Ask).toHaveBeenCalledTimes(1)
  })

  it('marks a sign the model did not mention, until the author types', async () => {
    const w = await checking(form('a+b+c'))
    answers(form('a-b+d', { changed: 'c is now d.' }))
    await w.update('call c d')
    expect(w.marked()).toEqual(['-', 'd'])
    w.editLatex('a-b+d+e')
    expect(w.marked()).toEqual([])
  })

  it('marks nothing when only the spacing changed', async () => {
    const w = await checking(form('a+b'))
    answers(form('a +\n b'))
    await w.update('space it out')
    expect(w.marked()).toEqual([])
  })

  it('goes back through the versions, the forms and the description', async () => {
    const w = await show()
    answers(form('a'), form('b'))
    await w.describe('as  typed')
    await w.click('Use This Form')
    w.editLatex('a+1')
    answers(form('a+2'))
    await w.update('two')
    answers(form('a+3'))
    await w.update('three')
    w.type('equation-change', 'not sent yet')

    w.button('Back')!.focus()
    await w.click('Back')
    expect(w.latex()).toBe('a+2')
    expect(w.notes()).toContain('Summary of a+2')
    expect(w.notes()).toContain('meaning in a+2')
    expect(w.box('equation-change').value).toBe('not sent yet')
    expect(document.activeElement).toBe(w.button('Back'))
    await w.click('Back')
    expect(w.latex()).toBe('a+1')
    expect(w.notes()).toContain('Before your edits')
    expect(EquationService.Ask).toHaveBeenCalledTimes(3)

    answers(form('a+4'))
    await w.update('four')
    expect(sent()).toMatchObject({ latex: 'a+1', corrections: ['four'] })
    await w.click('Back')
    await w.click('Back')
    expect(w.radios()).toHaveLength(2)
    expect(document.activeElement).toBe(w.radios()[0])
    await w.click('Back')
    expect(w.box('equation-description').value).toBe('as  typed')
    expect(document.activeElement).toBe(w.box('equation-description'))
    expect(EquationService.Ask).toHaveBeenCalledTimes(4)
  })

  it('puts the correction back in an empty box, to be reworded', async () => {
    const w = await checking()
    answers(form('a-b'))
    await w.update('make b negative')
    w.editLatex('a-b+c')
    await w.click('Back')
    expect(w.latex()).toBe('a+b')
    expect(w.box('equation-change').value).toBe('make b negative')
    expect(w.button('Update')!.disabled).toBe(false)
  })

  it('drops a correction it put back when Back leaves for the forms, but not one typed', async () => {
    const w = await show()
    answers(form('a'), form('b'))
    await w.describe('several')
    await w.click('Use This Form')
    answers(form('a+1'))
    await w.update('add one')
    await w.click('Back')
    expect(w.box('equation-change').value).toBe('add one')
    await w.click('Back')
    await w.click('Use This Form')
    expect(w.box('equation-change').value).toBe('')
    w.type('equation-change', 'my own words')
    await w.click('Back')
    await w.click('Use This Form')
    expect(w.box('equation-change').value).toBe('my own words')
  })

  it('goes back to the description when there was one form', async () => {
    const w = await checking()
    await w.click('Back')
    expect(w.box('equation-description').value).toBe('heat equation')
  })

  it('says the notes are from before a hand edit', async () => {
    const w = await checking()
    expect(w.main.textContent).not.toContain('Before your edits')
    const before = w.drawing().innerHTML
    w.editLatex('a+c')
    expect(w.notes()).toContain('Before your edits')
    expect(w.drawing().innerHTML).not.toBe(before)
    expect(w.button('Insert')!.disabled).toBe(false)
  })

  it('keeps the last drawing while the LaTeX cannot be drawn', async () => {
    const w = await checking()
    w.editLatex('a+c')
    const before = w.drawing().innerHTML
    w.editLatex('a+\\frac{')
    expect(w.drawing().innerHTML).toBe(before)
    expect(w.drawing().classList.contains('stale')).toBe(true)
    expect(w.q('.equation-undrawn')!.textContent).toBe('This LaTeX cannot be drawn yet')
    expect(w.status()).toBe('This LaTeX cannot be drawn yet')
    expect(w.main.textContent).not.toMatch(/KaTeX|Expected/)
    expect(w.button('Insert')!.disabled).toBe(true)
    w.editLatex('a')
    expect(w.main.textContent).not.toContain('This LaTeX cannot be drawn yet')
    expect(w.button('Insert')!.disabled).toBe(false)
  })

  it.each(['\\def\\x{1}\\x', '\\href{http://b}{a}', 'a $$ b'])('holds a hand edit to the same checks: %s', async (bad) => {
    const w = await checking()
    w.editLatex(bad)
    expect(w.button('Insert')!.disabled).toBe(true)
  })

  it('gives what was inserted, and what the model last gave', async () => {
    const w = await checking()
    answers(form('a-b'))
    await w.update('make b negative')
    w.editLatex('a-b\n\n+c')
    await w.click('Insert')
    expect(w.props.oninsert).toHaveBeenCalledExactlyOnceWith({
      latex: 'a-b\n+c', given: 'a-b', description: 'heat equation', corrections: ['make b negative'], context: '',
      by: { provider: 'anthropic', model: 'asked-for', answeredBy: 'answered' },
    })
  })

  it('says where the record goes', async () => {
    const w = await checking()
    expect(w.main.textContent).toContain('When you insert it, Halmos records this in paper.ai.json')
    w.close()
    const untitled = await checking(form('a'), { recordName: '' })
    expect(untitled.main.textContent).toContain('When you insert it, Halmos records this beside the document once it is saved')
  })

  it("shows the parent's problem beside the buttons", async () => {
    const w = await checking(form('a'), { problem: 'The document changed.' })
    const alert = w.q('.modal-buttons [role="alert"]')!
    expect(alert.textContent).toBe('The document changed.')
  })
})

describe('EquationBuilder: waiting and failures', () => {
  it('waits, and Cancel keeps everything and ignores a late answer', async () => {
    const w = await show({ context: 'A paragraph.' })
    const give = pending()
    await w.describe('kept')
    expect(w.button('Asking Anthropic…')!.disabled).toBe(true)
    expect(w.status()).toBe('Asking Anthropic…')
    expect(w.box('equation-description').disabled).toBe(true)
    expect(w.q<HTMLInputElement>('input[type="checkbox"]')!.disabled).toBe(true)
    expect(document.activeElement).toBe(w.button('Cancel'))
    await w.click('Cancel')
    expect(EquationService.Cancel).toHaveBeenCalledTimes(1)
    expect(w.props.oncancel).not.toHaveBeenCalled()
    expect(w.box('equation-description').value).toBe('kept')
    expect(w.box('equation-description').disabled).toBe(false)
    expect(document.activeElement).toBe(w.box('equation-description'))
    give({ forms: [form('late')] })
    await settle()
    expect(w.q('.cm-editor')).toBeNull()
    expect(w.alert()).toBeNull()
    expect(w.props.onshown).not.toHaveBeenCalledWith(true)
  })

  it('a late answer does not end the question asked after it', async () => {
    const w = await show()
    const late = pending()
    await w.describe('first')
    await w.click('Cancel')
    const next = pending()
    await w.describe('second')
    late({ forms: [form('late')] })
    await settle()
    expect(w.button('Asking Anthropic…')).toBeTruthy()
    next({ forms: [form('n')] })
    await settle()
    expect(w.latex()).toBe('n')
  })

  it('Esc during an update goes back to the equation with everything kept', async () => {
    const w = await show()
    answers(form('a'))
    await w.describe()
    w.editLatex('a+1')
    const give = pending()
    await w.update('make it b')
    expect(w.button('Asking Anthropic…')!.disabled).toBe(true)
    expect(w.button('Insert')!.disabled).toBe(true)
    expect(w.button('Back')!.disabled).toBe(true)
    expect(w.box('equation-change').disabled).toBe(true)
    expect(w.q('.cm-content')!.getAttribute('contenteditable')).toBe('false')
    w.escape()
    await settle()
    give({ forms: [form('b')] })
    await settle()
    expect(w.discard()).toBeNull()
    expect(w.latex()).toBe('a+1')
    expect(w.box('equation-change').value).toBe('make it b')
  })

  it('stops the question when the parent closes the window', async () => {
    const w = await show()
    const give = pending()
    await w.describe()
    w.close()
    expect(EquationService.Cancel).toHaveBeenCalledTimes(1)
    give({ code: 'refused' })
    await settle()
    expect(w.props.onrefused).not.toHaveBeenCalled()
    expect(w.props.onshown).not.toHaveBeenCalledWith(true)
  })

  it.each(['Cancel', 'Esc'])('%s closes at once before an equation is shown, and asks after', async (how) => {
    const w = await show()
    const leave = async () => (how === 'Esc' ? w.escape() : w.click('Cancel'))
    await leave()
    expect(w.props.oncancel).toHaveBeenCalledTimes(1)
    answers(form('a'))
    await w.describe()
    await leave()
    expect(w.props.oncancel).toHaveBeenCalledTimes(1)
    expect(w.discard()!.textContent).toContain('Discard the equation?')
    await w.click('Keep Editing')
    expect(w.discard()).toBeNull()
    expect(w.latex()).toBe('a')
    await leave()
    await w.click('Discard')
    expect(w.props.oncancel).toHaveBeenCalledTimes(2)
  })

  it('still asks after going back to the description', async () => {
    const w = await show()
    answers(form('a'))
    await w.describe()
    await w.click('Back')
    await w.click('Cancel')
    expect(w.discard()).toBeTruthy()
    expect(w.props.oncancel).not.toHaveBeenCalled()
  })

  const HOSTILE = '<b>x</b> [a](http://b) ![c](d)'

  it("shows why there is no equation, as plain text", async () => {
    const w = await show()
    EquationService.Ask.mockResolvedValueOnce(answer({ found: false, message: HOSTILE }))
    await w.describe('the Nobody equation')
    expect(w.alert()!.textContent).toContain('Anthropic could not write this equation:')
    expect(w.alert()!.textContent).toContain(HOSTILE)
    expect(w.main.querySelector('b, a, img')).toBeNull()
    expect(w.box('equation-description').value).toBe('the Nobody equation')
    expect(document.activeElement).toBe(w.box('equation-description'))
    expect(w.box('equation-description').getAttribute('aria-describedby')).toContain(w.alert()!.id)
  })

  it('keeps the equation, the hand edit and the correction when a correction finds nothing', async () => {
    const w = await show()
    answers(form('a'))
    await w.describe()
    w.editLatex('a+1')
    EquationService.Ask.mockResolvedValueOnce(answer({ found: false, message: 'No such term.' }))
    await w.update('add the Nobody term')
    expect(w.alert()!.textContent).toContain('Anthropic could not write this equation:')
    expect(w.alert()!.textContent).toContain('No such term.')
    expect(w.latex()).toBe('a+1')
    expect(w.notes()).toContain('Summary of a')
    expect(w.box('equation-change').value).toBe('add the Nobody term')
    expect(document.activeElement).toBe(w.box('equation-change'))
    expect(w.button('Insert')!.disabled).toBe(false)
  })

  it("shows the model's words as plain text everywhere", async () => {
    const w = await show()
    const hostile = { summary: HOSTILE, changed: HOSTILE, symbols: [{ symbol: '\\href{http://b}{a}', meaning: HOSTILE }] }
    answers(form('a', hostile), form('b', hostile))
    await w.describe()
    expect(w.main.textContent).toContain(HOSTILE)
    expect(w.main.querySelector('b, a, img')).toBeNull()
    await w.click('Use This Form')
    expect(w.notes().split(HOSTILE)).toHaveLength(4)
    expect(w.notes()).toContain('\\href{http://b}{a}')
    expect(w.main.querySelector('b, a, img')).toBeNull()
  })

  it.each(['refused', 'no_key', 'keychain_read'])('%s asks for a key and keeps what was typed', async (code) => {
    const w = await show()
    answers(form('a'))
    await w.describe('kept')
    EquationService.Ask.mockResolvedValueOnce(answer({ code }))
    await w.update('kept too')
    expect(w.props.onrefused).toHaveBeenCalledTimes(1)
    expect(w.alert()).toBeNull()
    expect(w.latex()).toBe('a')
    expect(w.box('equation-change').value).toBe('kept too')
    expect(w.box('equation-change').disabled).toBe(false)
  })

  it('says that the key was accepted once the provider has answered with it', async () => {
    const w = await show()
    EquationService.Ask.mockResolvedValueOnce(answer({ code: 'refused' }))
    await w.describe()
    expect(w.props.onaccepted).not.toHaveBeenCalled()
    EquationService.Ask.mockResolvedValueOnce(answer({ found: false, message: 'No.' }))
    await w.describe()
    expect(w.props.onaccepted).toHaveBeenCalledTimes(1)
  })

  it('says to try again when the refusal was of a key since replaced', async () => {
    const w = await show({ onrefused: vi.fn(async () => true) })
    EquationService.Ask.mockResolvedValueOnce(answer({ code: 'refused' }))
    await w.describe('kept')
    expect(w.alert()!.textContent!.trim()).toBe('The key was changed. Try again.')
    expect(w.box('equation-description').value).toBe('kept')
  })

  it('says what went wrong with an update, and clears it when the author types', async () => {
    const w = await show()
    answers(form('a'))
    await w.describe()
    EquationService.Ask.mockResolvedValueOnce(answer({ code: 'unreachable' }))
    await w.update('x')
    expect(w.alert()!.textContent!.trim()).toBe('Could not reach Anthropic. Check your connection, then try again.')
    expect(document.activeElement).toBe(w.box('equation-change'))
    w.type('equation-change', 'xy')
    expect(w.alert()).toBeNull()
  })
})
