// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, unmount, flushSync } from 'svelte'

import AIDefaultDialog from './AIDefaultDialog.svelte'

let cleanup: (() => void) | undefined
afterEach(() => {
  cleanup?.()
  cleanup = undefined
  document.body.innerHTML = ''
})

function show(builders = ['chart', 'table']) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const props = { builders, onalways: vi.fn(), ononce: vi.fn() }
  const cmp = mount(AIDefaultDialog, { target, props })
  cleanup = () => unmount(cmp)
  flushSync()
  const button = (label: string) =>
    [...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!
  const text = () => [...target.querySelectorAll('p')].map((p) => p.textContent?.trim())
  return { target, props, button, text }
}

describe('AIDefaultDialog', () => {
  it('asks about both builders', () => {
    const d = show(['table', 'chart'])
    expect(d.target.querySelector('.dialog-title')!.textContent).toBe('Use AI mode by default?')
    expect(d.text()).toEqual([
      'Insert chart and Insert table can open in AI mode from now on.',
      'You can switch AI mode on or off in either window at any time.',
    ])
  })

  it('names only the builder that has AI help', () => {
    const d = show(['chart'])
    expect(d.text()).toEqual([
      'Insert chart can open in AI mode from now on.',
      'You can switch AI mode on or off in the window at any time.',
    ])
  })

  it('has Just This Time apart at the left and Always Use AI Mode as primary', () => {
    const d = show()
    const buttons = [...d.target.querySelectorAll('.modal-buttons button')]
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Just This Time', 'Always Use AI Mode'])
    expect(buttons[0].classList.contains('dialog-alt')).toBe(true)
    expect(buttons[1].classList.contains('primary')).toBe(true)
  })

  it('reports each answer', () => {
    const d = show()
    d.button('Always Use AI Mode').click()
    expect(d.props.onalways).toHaveBeenCalledTimes(1)
    expect(d.props.ononce).not.toHaveBeenCalled()
    d.button('Just This Time').click()
    expect(d.props.ononce).toHaveBeenCalledTimes(1)
    expect(d.props.onalways).toHaveBeenCalledTimes(1)
  })

  it('takes Esc as Just This Time', () => {
    const d = show()
    d.target.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }))
    expect(d.props.ononce).toHaveBeenCalledTimes(1)
    expect(d.props.onalways).not.toHaveBeenCalled()
  })
})
