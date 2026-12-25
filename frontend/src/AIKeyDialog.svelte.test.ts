// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { mount, unmount, flushSync, tick } from 'svelte'

const AIKeyService = vi.hoisted(() => ({
  CheckAndSaveKey: vi.fn(),
  CancelCheck: vi.fn(),
  OpenKeyPage: vi.fn(),
}))
vi.mock('../bindings/hermes', () => ({ AIKeyService }))

import AIKeyDialog from './AIKeyDialog.svelte'
import type { AIProvider } from './lib/aiKey'

let cleanup: (() => void) | undefined
beforeEach(() => {
  AIKeyService.CheckAndSaveKey.mockReset().mockResolvedValue('')
  AIKeyService.CancelCheck.mockReset().mockResolvedValue(undefined)
  AIKeyService.OpenKeyPage.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup?.()
  cleanup = undefined
  document.body.innerHTML = ''
})

const settle = async () => {
  await new Promise((r) => setTimeout(r, 0))
  flushSync()
}

async function show(extra: { provider?: AIProvider; problem?: string; sends?: 'builder' | 'equation' } = {}) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const props = {
    title: 'Enable AI mode', provider: 'anthropic' as AIProvider, sends: 'builder' as const,
    onsaved: vi.fn(), oncancel: vi.fn(), ...extra,
  }
  const cmp = mount(AIKeyDialog, { target, props })
  let mounted = true
  const close = () => {
    if (mounted) unmount(cmp)
    mounted = false
  }
  cleanup = close
  flushSync()
  await settle()
  const q = <T extends Element>(sel: string) => target.querySelector<T>(sel)!
  const button = (label: string) =>
    [...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!
  const input = q<HTMLInputElement>('input')
  const select = q<HTMLSelectElement>('select')
  const type = (v: string) => {
    input.value = v
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }
  const choose = (v: AIProvider) => {
    select.value = v
    select.dispatchEvent(new Event('change', { bubbles: true }))
    flushSync()
  }
  const press = (key: string) => {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    input.dispatchEvent(e)
    flushSync()
    return e
  }
  const escape = () => {
    q<HTMLDialogElement>('dialog').dispatchEvent(new Event('cancel', { cancelable: true }))
    flushSync()
  }
  const alert = () => target.querySelector('[role="alert"]')
  return { target, props, q, button, input, select, type, choose, press, escape, alert, close }
}

/** A check that stays unanswered until the test answers it. */
function pendingCheck() {
  let answer!: (code: string) => void
  let fail!: (e: Error) => void
  AIKeyService.CheckAndSaveKey.mockReturnValue(
    new Promise<string>((res, rej) => {
      answer = res
      fail = rej
    }),
  )
  return { answer: (c: string) => answer(c), fail: () => fail(new Error('call failed')) }
}

const hint = (name: string) =>
  `The key is kept in the Keychain on this Mac and sent only to ${name}. When you use AI mode, your request and the data in the builder are sent to ${name}.`

describe('AIKeyDialog', () => {
  it('shows the text for the chosen provider', async () => {
    const d = await show()
    expect(d.q('.dialog-title').textContent).toBe('Enable AI mode')
    expect(d.target.textContent).toContain('AI mode uses your own API key. The provider bills you for what you use.')
    expect([...d.select.options].map((o) => o.textContent)).toEqual(['Anthropic', 'OpenAI', 'Google Gemini'])
    expect(d.select.value).toBe('anthropic')
    expect(d.target.textContent).toContain(hint('Anthropic'))
    expect(d.button('Get a key from Anthropic')).toBeTruthy()
    d.choose('google')
    expect(d.target.textContent).toContain(hint('Google'))
    expect(d.button('Get a key from Google')).toBeTruthy()
    expect(d.target.textContent).not.toContain('Anthropic did')
  })

  it('says what is sent for an equation', async () => {
    const d = await show({ sends: 'equation' })
    const hint = (name: string) =>
      `The key is kept in the Keychain on this Mac and sent only to ${name}. When you ask for an equation, your description is sent to ${name}, and the preceding paragraph if you choose it.`
    expect(d.q('.dialog-hint').textContent!.trim()).toBe(hint('Anthropic'))
    d.choose('openai')
    expect(d.q('.dialog-hint').textContent!.trim()).toBe(hint('OpenAI'))
  })

  it('clears the field and the message when the provider changes', async () => {
    AIKeyService.CheckAndSaveKey.mockResolvedValue('refused')
    const d = await show()
    d.type('made-up')
    d.button('Check and Save').click()
    await settle()
    expect(d.alert()).toBeTruthy()
    d.choose('openai')
    expect(d.input.value).toBe('')
    expect(d.alert()).toBeNull()
    expect(d.input.hasAttribute('aria-invalid')).toBe(false)
  })

  it('has a private field with the focus', async () => {
    const d = await show()
    expect(d.input.type).toBe('password')
    expect(d.input.getAttribute('autocomplete')).toBe('off')
    expect(d.input.getAttribute('spellcheck')).toBe('false')
    expect(document.activeElement).toBe(d.input)
  })

  it('disables Check and Save for an empty or blank field', async () => {
    const d = await show()
    expect(d.button('Check and Save').disabled).toBe(true)
    d.type('   ')
    expect(d.button('Check and Save').disabled).toBe(true)
    d.press('Enter')
    expect(AIKeyService.CheckAndSaveKey).not.toHaveBeenCalled()
    d.type('made-up')
    expect(d.button('Check and Save').disabled).toBe(false)
  })

  it('disables all but Cancel while checking', async () => {
    pendingCheck()
    const d = await show()
    d.type('made-up')
    d.button('Check and Save').click()
    flushSync()
    expect(d.button('Checking…').disabled).toBe(true)
    expect(d.select.disabled).toBe(true)
    expect(d.input.disabled).toBe(true)
    expect(d.button('Cancel').disabled).toBe(false)
  })

  it('checks once on Return, and keeps the key press to itself', async () => {
    pendingCheck()
    const d = await show()
    const behind = vi.fn()
    document.body.addEventListener('keydown', behind)
    d.type('made-up')
    const e = d.press('Enter')
    d.press('Enter')
    document.body.removeEventListener('keydown', behind)
    expect(AIKeyService.CheckAndSaveKey).toHaveBeenCalledTimes(1)
    expect(AIKeyService.CheckAndSaveKey).toHaveBeenCalledWith('anthropic', 'made-up')
    expect(e.defaultPrevented).toBe(true)
    expect(behind).not.toHaveBeenCalled()
  })

  it('calls onsaved once and clears the field when the key is saved', async () => {
    const d = await show()
    d.type('made-up')
    d.button('Check and Save').click()
    await settle()
    expect(d.props.onsaved).toHaveBeenCalledTimes(1)
    expect(d.input.value).toBe('')
  })

  // The parent reads the state again before it closes the dialog.
  it('stays disabled once the key is saved, and Cancel and Esc do nothing', async () => {
    const d = await show()
    d.type('made-up')
    d.button('Check and Save').click()
    await settle()
    expect(d.button('Checking…').disabled).toBe(true)
    expect(d.input.disabled).toBe(true)
    expect(d.select.disabled).toBe(true)
    expect(d.button('Cancel').disabled).toBe(true)
    d.button('Cancel').click()
    d.escape()
    expect(d.props.oncancel).not.toHaveBeenCalled()
    d.close()
    expect(AIKeyService.CancelCheck).not.toHaveBeenCalled()
    expect(d.props.onsaved).toHaveBeenCalledTimes(1)
  })

  // The parent's title follows whether a key is stored, which changes as the
  // dialog closes.
  it('keeps the title it opened with', async () => {
    const props = $state({ title: 'Enable AI mode', provider: 'anthropic' as AIProvider, sends: 'builder' as const, onsaved: vi.fn(), oncancel: vi.fn() })
    const target = document.createElement('div')
    document.body.appendChild(target)
    const cmp = mount(AIKeyDialog, { target, props })
    cleanup = () => void unmount(cmp)
    flushSync()
    props.title = 'AI mode'
    flushSync()
    expect(target.querySelector('.dialog-title')!.textContent).toBe('Enable AI mode')
    expect(target.querySelector('dialog')!.getAttribute('aria-label')).toBe('Enable AI mode')
  })

  it('shows a refusal against the field and keeps the key', async () => {
    AIKeyService.CheckAndSaveKey.mockResolvedValue('refused')
    const d = await show()
    d.type('made-up')
    d.button('Check and Save').click()
    await settle()
    const alert = d.alert()!
    expect(alert.textContent).toBe('Anthropic did not accept this key. Check that you copied all of it.')
    expect(d.input.value).toBe('made-up')
    expect(d.input.getAttribute('aria-invalid')).toBe('true')
    expect(d.input.getAttribute('aria-describedby')).toBe(alert.id)
    expect(d.input.disabled).toBe(false)
    expect(document.activeElement).toBe(d.input)
    expect(d.target.innerHTML).not.toContain('made-up')
    expect(d.props.onsaved).not.toHaveBeenCalled()
  })

  it('shows the busy sentence when the call itself fails', async () => {
    AIKeyService.CheckAndSaveKey.mockRejectedValue(new Error('call failed'))
    const d = await show()
    d.type('made-up')
    d.button('Check and Save').click()
    await settle()
    expect(d.alert()!.textContent).toBe('Anthropic could not check the key just now. Try again in a minute.')
    expect(d.button('Check and Save').disabled).toBe(false)
    expect(d.input.disabled).toBe(false)
  })

  describe.each([
    ['Cancel', (d: Awaited<ReturnType<typeof show>>) => d.button('Cancel').click()],
    ['Esc', (d: Awaited<ReturnType<typeof show>>) => d.escape()],
  ])('%s', (_name, leave) => {
    it('stops the check, and a late answer saves nothing', async () => {
      const check = pendingCheck()
      const d = await show()
      d.type('made-up')
      d.button('Check and Save').click()
      flushSync()
      leave(d)
      flushSync()
      expect(AIKeyService.CancelCheck).toHaveBeenCalledTimes(1)
      expect(d.props.oncancel).toHaveBeenCalledTimes(1)
      expect(d.input.value).toBe('')
      check.answer('')
      await settle()
      expect(d.props.onsaved).not.toHaveBeenCalled()
      d.close()
      expect(AIKeyService.CancelCheck).toHaveBeenCalledTimes(1)
    })
  })

  it('stops the check when the parent closes it', async () => {
    const check = pendingCheck()
    const d = await show()
    d.type('made-up')
    d.button('Check and Save').click()
    flushSync()
    d.close()
    expect(AIKeyService.CancelCheck).toHaveBeenCalledTimes(1)
    check.answer('')
    await settle()
    expect(d.props.onsaved).not.toHaveBeenCalled()
  })

  it('says on opening that the stored key could not be read, above the fields', async () => {
    const d = await show({ problem: 'keychain_read' })
    const note = d.q('#ai-key-note')
    expect(note.textContent).toBe('Could not read the key from the Keychain. Enter it again.')
    expect(note.compareDocumentPosition(d.select) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(d.input.getAttribute('aria-describedby')).toBe('ai-key-note')
    expect(d.input.hasAttribute('aria-invalid')).toBe(false)
    expect(d.alert()).toBeNull()
  })

  it('shows any other problem as the error under the field', async () => {
    const d = await show({ provider: 'openai', problem: 'refused' })
    expect(d.select.value).toBe('openai')
    expect(d.alert()!.textContent).toContain('OpenAI did not accept this key.')
    expect(d.input.getAttribute('aria-invalid')).toBe('true')
  })

  it("opens the chosen provider's key page", async () => {
    const d = await show()
    d.choose('google')
    d.button('Get a key from Google').click()
    expect(AIKeyService.OpenKeyPage).toHaveBeenCalledWith('google')
  })
})
