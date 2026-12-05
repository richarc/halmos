// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, unmount, flushSync } from 'svelte'
import ConnectDialog from './ConnectDialog.svelte'

let cleanup: (() => void) | undefined
afterEach(() => {
  cleanup?.()
  cleanup = undefined
  document.body.innerHTML = ''
})

function ask(purpose: 'docx' | 'latex' | null) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const props = {
    state: { kind: 'ask' as const }, purpose,
    onconnect: vi.fn(), onreopen: vi.fn(), oncancel: vi.fn(), ondone: vi.fn(),
  }
  const cmp = mount(ConnectDialog, { target, props })
  flushSync()
  cleanup = () => unmount(cmp)
  return document.body.textContent ?? ''
}

describe('ConnectDialog', () => {
  it('asks for a free account for Word, and says the document is not kept', () => {
    const text = ask('docx')
    expect(text).toContain('Export to Word uses a free Halmos account. Connect this Mac?')
    expect(text).toContain('The document is converted on halmoseditor.com and not kept.')
  })

  it('asks for a free account for LaTeX', () => {
    expect(ask('latex')).toContain('Export to LaTeX uses a free Halmos account. Connect this Mac?')
  })

  it('from Account… asks only to connect', () => {
    const text = ask(null)
    expect(text).toContain('Connect this Mac to your Halmos account?')
    expect(text).not.toContain('not kept')
  })
})
