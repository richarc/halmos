// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, unmount, flushSync } from 'svelte'
import AccountDialog from './AccountDialog.svelte'
import type { AccountInfo } from '../bindings/hermes/models'

let cleanup: (() => void) | undefined
afterEach(() => {
  cleanup?.()
  cleanup = undefined
  document.body.innerHTML = ''
})

const ACCOUNT = {
  signedIn: true, email: 'c@x.com', organisation: '', seatSource: '', seatStatus: '',
  deviceName: 'Mac · ABCD', pricingURL: 'https://x/pricing', error: null, subscriptions: true,
} as AccountInfo

function show(account: Partial<AccountInfo>) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const props = {
    open: true, account: { ...ACCOUNT, ...account } as AccountInfo, problem: '',
    onconnect: vi.fn(), onsignout: vi.fn(), onplans: vi.fn(), onclose: vi.fn(),
  }
  const cmp = mount(AccountDialog, { target, props })
  flushSync()
  cleanup = () => unmount(cmp)
  return document.body
}

const button = (root: HTMLElement, label: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)

describe('AccountDialog', () => {
  it('shows the subscription and See Plans when the build has subscriptions', () => {
    const body = show({})
    expect(body.textContent).toContain('Subscription')
    expect(body.textContent).toContain('No subscription')
    expect(button(body, 'See Plans')).toBeTruthy()
  })

  it('says nothing about subscriptions when the build has none', () => {
    const body = show({ subscriptions: false, pricingURL: '' })
    expect(body.textContent).not.toMatch(/subscription/i)
    expect(button(body, 'See Plans')).toBeUndefined()
    expect(body.textContent).toContain('Signed in as')
    expect(body.textContent).toContain('This Mac')
  })

  it('asks a signed-out Mac to connect a free account', () => {
    const body = show({ signedIn: false, email: '' })
    expect(body.textContent).toContain('Not connected. Word and LaTeX export use a free Halmos account.')
    expect(button(body, 'Connect')).toBeTruthy()
  })
})
