// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EditorView, basicSetup } from 'codemirror'
import { markdown } from '@codemirror/lang-markdown'
import { undo } from '@codemirror/commands'
import { completionStatus, startCompletion } from '@codemirror/autocomplete'
import { equationSuggestion } from './equationSuggestion'
import * as equationContext from './equationContext'

// CodeMirror waits 100 ms after typing before it looks for suggestions, and
// takes no key for the list in its first 75 ms.
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const LONG_ENOUGH = 250

let view: EditorView
let enabled: boolean
const open = vi.fn<(from: number, to: number) => void>()

/** `doc` has a "|" marking the cursor. */
function edit(doc: string, extension = equationSuggestion(() => enabled, open)) {
  view = new EditorView({
    parent: document.body,
    doc: doc.replace('|', ''),
    selection: { anchor: doc.indexOf('|') },
    extensions: [extension, basicSetup, markdown()],
  })
  view.focus()
}
function type(text: string) {
  for (const char of text) view.dispatch({ ...view.state.replaceSelection(char), userEvent: 'input.type' })
}
/** A key as the browser sends it; true when the editor took it. */
function key(name: string, keyCode: number, init: KeyboardEventInit = {}): boolean {
  return !view.contentDOM.dispatchEvent(
    new KeyboardEvent('keydown', { key: name, keyCode, bubbles: true, cancelable: true, ...init }),
  )
}
const enter = (init?: KeyboardEventInit) => key('Enter', 13, init)
const tab = (init?: KeyboardEventInit) => key('Tab', 9, init)
const text = () => view.state.doc.toString()
const rows = () => [...document.querySelectorAll('.cm-tooltip-autocomplete li')].map((li) => li.textContent)
const status = () => completionStatus(view.state)
async function offered() {
  await vi.waitFor(() => expect(rows()).toEqual(['Describe an equation…']))
  await later(100)
}

beforeEach(() => {
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  enabled = true
  open.mockReset()
})
afterEach(() => {
  view.destroy()
  vi.restoreAllMocks()
})

describe('the suggestion', () => {
  it('is one row, and Tab opens the window with the range of the $$', async () => {
    edit('Text.\n\n|')
    type('$$')
    await offered()
    expect(tab()).toBe(true)
    expect(open).toHaveBeenCalledExactlyOnceWith(7, 9)
    expect(text()).toBe('Text.\n\n$$')
    expect(status()).toBeNull()
  })

  it('opens the window on a click', async () => {
    edit('Text.\n\n|\n\nMore.')
    type('$$')
    await offered()
    document.querySelector('.cm-tooltip-autocomplete li')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(open).toHaveBeenCalledExactlyOnceWith(7, 9)
    expect(text()).toBe('Text.\n\n$$\n\nMore.')
    expect(status()).toBeNull()
  })

  // The list has only just been drawn, so the press was not meant for it.
  it('keeps a Tab that comes too soon, and takes the next', async () => {
    edit('|')
    type('$$')
    await vi.waitFor(() => expect(status()).toBe('active'), { interval: 1 })
    expect(tab()).toBe(true)
    expect(open).not.toHaveBeenCalled()
    expect(status()).toBe('active')
    await later(100)
    tab()
    expect(open).toHaveBeenCalledOnce()
  })

  it('opens the window once for a held Tab', async () => {
    edit('|')
    type('$$')
    await offered()
    tab()
    tab({ repeat: true })
    tab({ repeat: true })
    expect(open).toHaveBeenCalledOnce()
    expect(text()).toBe('$$')
  })

  it('goes with Esc, and stays away', async () => {
    edit('|')
    type('$$')
    await offered()
    key('Escape', 27)
    expect(status()).toBeNull()
    await later(LONG_ENOUGH)
    expect(rows()).toEqual([])
    expect(text()).toBe('$$')
  })

  it.each([
    ['ArrowUp', 38, 'up'],
    ['ArrowDown', 40, 'down'],
    ['PageUp', 33, 'up'],
    ['PageDown', 34, 'down'],
  ])('goes with %s, which moves the cursor', async (name, keyCode, way) => {
    edit('one\n|\nx + y\n')
    type('$$')
    await offered()
    expect(key(name, keyCode)).toBe(true)
    expect(status()).toBeNull()
    // jsdom has no line heights, so only the direction can be checked.
    const { head } = view.state.selection.main
    expect(way === 'up' ? head < 4 : head > 6).toBe(true)
    expect(open).not.toHaveBeenCalled()
  })

  it('does not appear once the editor has lost the focus', async () => {
    edit('|')
    type('$$')
    view.contentDOM.blur()
    await later(LONG_ENOUGH)
    expect(rows()).toEqual([])
    expect(status()).toBeNull()
  })

  it.each(['x', ' ', '$'])('goes when %j is typed', async (char) => {
    edit('|')
    type('$$')
    await offered()
    type(char)
    await vi.waitFor(() => expect(rows()).toEqual([]))
    expect(text()).toBe('$$' + char)
    expect(open).not.toHaveBeenCalled()
  })

  it('goes with a Backspace, and comes back with the $', async () => {
    edit('|')
    type('$$')
    await offered()
    key('Backspace', 8)
    expect(text()).toBe('$')
    await vi.waitFor(() => expect(rows()).toEqual([]))
    type('$')
    await offered()
  })

  it.each([
    ['the closing $$', '$$\nx\n|'],
    ['the closing $$ of an equation opened after text', 'where $$\nx\n|'],
    ['code', '```\n|\n```'],
    ['the frontmatter', '---\ntitle: T\n|\n---\n'],
    ['a $$ it would close', 'where $$x|'],
    ['a $$ with another after it', 'where | is $$x$$'],
    ['an empty list item', '- |'],
  ])('is not offered for %s', async (_what, doc) => {
    edit(doc)
    type('$$')
    await later(LONG_ENOUGH)
    expect(status()).toBeNull()
    expect(tab()).toBe(false)
  })

  it.each([
    ['after text', 'Text |', 5],
    ['before text', '| x', 0],
    ['in the middle of a line', 'one | two', 4],
  ])('is offered %s, for just the $$', async (_where, doc, from) => {
    edit(doc)
    type('$$')
    await offered()
    expect(tab()).toBe(true)
    expect(open).toHaveBeenCalledExactlyOnceWith(from, from + 2)
    expect(text()).toBe(doc.replace('|', () => '$$'))
  })

  it.each([
    ['Return', 'Enter', 13, 'Text $$\n'],
    ['typing on', '', 0, 'Text $$x'],
  ])('goes with %s after text', async (_how, name, code, result) => {
    edit('Text |')
    type('$$')
    await offered()
    if (name) key(name, code)
    else type('x')
    await vi.waitFor(() => expect(rows()).toEqual([]))
    expect(text()).toBe(result)
    expect(open).not.toHaveBeenCalled()
  })

  it('is not offered when it is not enabled', async () => {
    enabled = false
    edit('|')
    type('$$')
    await later(LONG_ENOUGH)
    expect(status()).toBeNull()
  })

  it('reads the document only just after $$', async () => {
    const read = vi.spyOn(equationContext, 'startsEquation')
    edit('|')
    type('Costs $5, or $$ maybe')
    await later(LONG_ENOUGH)
    startCompletion(view)
    await later(LONG_ENOUGH)
    expect(read).not.toHaveBeenCalled()
  })
})

describe('Return after $$', () => {
  it.each([
    ['at once', 0],
    ['while the list is on its way', 60],
    ['as the list appears', 110],
    ['with the list open', LONG_ENOUGH],
  ])('makes a new line %s', async (_when, wait) => {
    edit('Text.\n\n|')
    type('$$')
    if (wait) await later(wait)
    expect(enter()).toBe(true)
    expect(text()).toBe('Text.\n\n$$\n')
    expect(status()).toBeNull()
    await later(LONG_ENOUGH)
    expect(rows()).toEqual([])
    type('x')
    enter()
    type('$$')
    await later(LONG_ENOUGH)
    expect(enter()).toBe(true)
    expect(text()).toBe('Text.\n\n$$\nx\n$$\n')
    expect(open).not.toHaveBeenCalled()
  })

  it('makes a new line just after Esc', async () => {
    edit('|')
    type('$$')
    await offered()
    key('Escape', 27)
    enter()
    expect(text()).toBe('$$\n')
  })

  it('makes a new line after typing on, with the old row still drawn', async () => {
    edit('|')
    type('$$')
    await offered()
    type('x')
    expect(rows()).toEqual(['Describe an equation…'])
    enter()
    expect(text()).toBe('$$x\n')
    expect(open).not.toHaveBeenCalled()
    await later(LONG_ENOUGH)
    expect(rows()).toEqual([])
  })

  it('makes a new line for each repeat of a held Return', async () => {
    edit('|')
    type('$$')
    await offered()
    enter()
    enter({ repeat: true })
    enter({ repeat: true })
    expect(text()).toBe('$$\n\n\n')
    expect(open).not.toHaveBeenCalled()
  })

  it('makes a new line with Shift held', async () => {
    edit('|')
    type('$$')
    await offered()
    enter({ shiftKey: true })
    expect(text()).toBe('$$\n')
    expect(open).not.toHaveBeenCalled()
  })

  it('undoes in the same steps as without the suggestion', async () => {
    const steps = async (extension?: []) => {
      edit('Text.\n\n|', extension)
      type('$$')
      await later(LONG_ENOUGH)
      expect(status()).toBe(extension ? null : 'active')
      enter()
      const seen = [text()]
      while (undo(view)) seen.push(text())
      return seen
    }
    const without = await steps([])
    view.destroy()
    expect(await steps()).toEqual(without)
  })

  // An input method's Return confirms what it is composing, here the $$.
  it.each(['Enter', 'Tab'])('leaves %s to an input method', async (name) => {
    edit('$|')
    view.contentDOM.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    const composed = view.contentDOM.querySelector('.cm-line')!.firstChild as Text
    composed.data = '$$'
    document.getSelection()!.collapse(composed, 2)
    await vi.waitFor(() => expect(view.composing).toBe(true))
    await offered()
    expect(key(name, 229, { isComposing: true })).toBe(false)
    expect(open).not.toHaveBeenCalled()
    expect(text()).toBe('$$')
  })
})

describe('the keys around it', () => {
  it('leaves bracket closing and list markers as they were', async () => {
    edit('|')
    view.contentDOM.focus()
    type('- one')
    enter()
    expect(text()).toBe('- one\n- ')
    const { from, to } = view.state.selection.main
    const handled = view.state.facet(EditorView.inputHandler).some((h) => h(view, from, to, '(', () => view.state.update({})))
    expect(handled).toBe(true)
    expect(text()).toBe('- one\n- ()')
    key('Backspace', 8)
    expect(text()).toBe('- one\n- ')
  })
})
