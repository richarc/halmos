// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, unmount, flushSync } from 'svelte'
import { EditorView } from '@codemirror/view'
import LatexBox from './LatexBox.svelte'

let cleanup: (() => void) | undefined
afterEach(() => {
  cleanup?.()
  cleanup = undefined
  document.body.innerHTML = ''
})

function show(value: string, marks: { from: number; to: number }[] = []) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const props = $state({ value, marks, disabled: false, onedit: vi.fn() })
  const cmp = mount(LatexBox, {
    target,
    props: {
      get value() { return props.value },
      set value(v: string) { props.value = v },
      get marks() { return props.marks },
      get disabled() { return props.disabled },
      onedit: props.onedit,
    },
  })
  cleanup = () => void unmount(cmp)
  flushSync()
  const view = EditorView.findFromDOM(target.querySelector<HTMLElement>('.cm-editor')!)!
  const type = (insert: string, from = view.state.doc.length) => {
    view.dispatch({ changes: { from, insert } })
    flushSync()
  }
  const marked = () => [...target.querySelectorAll('.latex-changed')].map((m) => m.textContent)
  return { target, props, view, type, marked, removed: () => target.querySelectorAll('.latex-removed') }
}

describe('LatexBox', () => {
  it('is a named text box holding the value', () => {
    const b = show('a+b')
    const box = b.target.querySelector('[role="textbox"]')!
    expect(box.getAttribute('aria-label')).toBe('LaTeX')
    expect(box.getAttribute('spellcheck')).toBe('false')
    expect(b.view.state.doc.toString()).toBe('a+b')
    expect(b.props.onedit).not.toHaveBeenCalled()
  })

  it('reports what the author types', () => {
    const b = show('a+b')
    b.type('+c')
    expect(b.props.value).toBe('a+b+c')
    expect(b.props.onedit).toHaveBeenCalledTimes(1)
  })

  it('marks a change, and a removal with words', () => {
    const b = show('a-b+c', [{ from: 1, to: 2 }, { from: 5, to: 5 }])
    expect(b.marked()).toEqual(['-'])
    expect(b.removed()).toHaveLength(1)
    expect(b.removed()[0].getAttribute('title')).toBe('Something was removed here')
    expect(b.view.state.doc.toString()).toBe('a-b+c')
  })

  // Even if the parent leaves its marks as they were.
  it('clears the marks on an edit', () => {
    const b = show('a-b+c', [{ from: 1, to: 2 }, { from: 5, to: 5 }])
    b.type('d')
    expect(b.marked()).toEqual([])
    expect(b.removed()).toHaveLength(0)
  })

  it('takes a new value and marks without calling it an edit', () => {
    const b = show('a+b', [{ from: 0, to: 1 }])
    b.type('x')
    b.props.onedit.mockClear()
    b.props.value = 'p-q'
    b.props.marks = [{ from: 1, to: 2 }]
    flushSync()
    expect(b.view.state.doc.toString()).toBe('p-q')
    expect(b.marked()).toEqual(['-'])
    expect(b.props.onedit).not.toHaveBeenCalled()
  })

  it('takes new marks for the same text', () => {
    const b = show('a+b')
    b.props.marks = [{ from: 0, to: 1 }]
    flushSync()
    expect(b.marked()).toEqual(['a'])
  })

  it('cannot be edited while disabled', () => {
    const b = show('a+b')
    b.props.disabled = true
    flushSync()
    expect(b.view.state.readOnly).toBe(true)
    expect(b.view.contentDOM.getAttribute('contenteditable')).toBe('false')
    b.props.disabled = false
    flushSync()
    expect(b.view.contentDOM.getAttribute('contenteditable')).toBe('true')
  })
})
