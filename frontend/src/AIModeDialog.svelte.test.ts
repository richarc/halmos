// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, unmount, flushSync } from 'svelte'

import AIModeDialog from './AIModeDialog.svelte'
import type { AIProvider } from './lib/aiKey'

let cleanup: (() => void) | undefined
afterEach(() => {
  cleanup?.()
  cleanup = undefined
  document.body.innerHTML = ''
})

function show(extra: { provider?: AIProvider; builders?: string[]; isDefault?: boolean; problem?: string } = {}) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  // State, so a test can change a prop as App does.
  const props = $state({
    provider: 'anthropic' as AIProvider,
    builders: ['chart', 'table'],
    isDefault: false,
    problem: undefined as string | undefined,
    ondefault: vi.fn(),
    onreplace: vi.fn(),
    onremove: vi.fn(),
    onclose: vi.fn(),
    ...extra,
  })
  const cmp = mount(AIModeDialog, { target, props })
  cleanup = () => unmount(cmp)
  flushSync()
  const button = (label: string) =>
    [...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!
  const select = target.querySelector('select')!
  const choose = (v: AIProvider) => {
    select.value = v
    select.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
  }
  const box = () => target.querySelector<HTMLInputElement>('input[type="checkbox"]')
  const alert = () => target.querySelector('[role="alert"]')
  return { target, props, button, select, choose, box, alert }
}

describe('AIModeDialog', () => {
  it('shows the stored provider and that the key is saved', () => {
    const d = show({ provider: 'google' })
    expect(d.target.querySelector('.dialog-title')!.textContent).toBe('AI mode')
    expect([...d.select.options].map((o) => o.textContent)).toEqual(['Anthropic', 'OpenAI', 'Google Gemini'])
    expect(d.select.value).toBe('google')
    expect(d.select.labels?.[0]?.textContent).toBe('Provider')
    expect(d.target.textContent).toContain('Saved in the Keychain')
    expect(d.alert()).toBeNull()
  })

  it('asks to replace the key of the current provider', () => {
    const d = show({ provider: 'openai' })
    d.button('Replace').click()
    expect(d.props.onreplace).toHaveBeenCalledExactlyOnceWith('openai')
  })

  it('asks to replace with another provider, and keeps showing the stored one', () => {
    const d = show()
    d.choose('google')
    expect(d.props.onreplace).toHaveBeenCalledExactlyOnceWith('google')
    expect(d.select.value).toBe('anthropic')
    d.button('Replace').click()
    expect(d.props.onreplace).toHaveBeenLastCalledWith('anthropic')
  })

  it('follows the provider it is given', () => {
    const d = show()
    d.choose('google')
    d.props.provider = 'google'
    flushSync()
    expect(d.select.value).toBe('google')
    d.choose('openai')
    expect(d.select.value).toBe('google')
  })

  it.each([
    [['chart', 'table'], 'Open Insert chart and Insert table in AI mode'],
    [['chart'], 'Open Insert chart in AI mode'],
  ])('labels the checkbox for %j', (builders, label) => {
    const d = show({ builders })
    expect(d.box()!.labels?.[0]?.textContent?.trim()).toBe(label)
  })

  it('has no checkbox while no builder has AI help', () => {
    const d = show({ builders: [] })
    expect(d.box()).toBeNull()
    expect(d.target.textContent).not.toContain('in AI mode')
  })

  it.each([false, true])('reports a change at once and still shows isDefault %s', (isDefault) => {
    const d = show({ isDefault })
    expect(d.box()!.checked).toBe(isDefault)
    d.box()!.click()
    expect(d.props.ondefault).toHaveBeenCalledExactlyOnceWith(!isDefault)
    flushSync()
    expect(d.box()!.checked).toBe(isDefault)
  })

  it('follows isDefault once it changes, and can change back', () => {
    const d = show()
    d.props.ondefault.mockImplementation((on: boolean) => (d.props.isDefault = on))
    d.box()!.click()
    flushSync()
    expect(d.box()!.checked).toBe(true)
    d.box()!.click()
    flushSync()
    expect(d.box()!.checked).toBe(false)
    expect(d.props.ondefault.mock.calls).toEqual([[true], [false]])
  })

  it('has Remove Key apart at the left and Done as primary', () => {
    const d = show()
    const buttons = [...d.target.querySelectorAll('.modal-buttons button')]
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Remove Key', 'Done'])
    expect(buttons[0].classList.contains('dialog-alt')).toBe(true)
    expect(buttons[1].classList.contains('primary')).toBe(true)
    d.button('Remove Key').click()
    expect(d.props.onremove).toHaveBeenCalledTimes(1)
    expect(d.props.onclose).not.toHaveBeenCalled()
  })

  it.each([
    ['Done', (d: ReturnType<typeof show>) => d.button('Done').click()],
    ['Esc', (d: ReturnType<typeof show>) =>
      d.target.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }))],
  ])('closes on %s', (_name, leave) => {
    const d = show()
    leave(d)
    expect(d.props.onclose).toHaveBeenCalledTimes(1)
    expect(d.props.onremove).not.toHaveBeenCalled()
  })

  it('says that the key could not be removed', () => {
    const d = show()
    d.props.problem = 'keychain_delete'
    flushSync()
    expect(d.alert()!.textContent).toBe('Could not remove the key from the Keychain.')
  })
})
