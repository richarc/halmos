// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, unmount, flushSync } from 'svelte'

const { PortalService } = vi.hoisted(() => ({
  PortalService: { Articles: vi.fn(async () => ({ available: true, profileURL: '', articles: [], error: null })) },
}))
vi.mock('../bindings/hermes', () => ({ PortalService }))
vi.mock('@wailsio/runtime', () => ({ Browser: { OpenURL: vi.fn() } }))

import AccountDialog from './AccountDialog.svelte'
import type { AccountInfo } from '../bindings/hermes/models'

let cleanup: (() => void) | undefined
afterEach(() => {
  cleanup?.()
  cleanup = undefined
  document.body.innerHTML = ''
  PortalService.Articles.mockClear()
})

const ACCOUNT = {
  signedIn: true, email: 'c@x.com', organisation: '', seatSource: '', seatStatus: '',
  deviceName: 'Mac · ABCD', pricingURL: 'https://x/pricing', error: null, subscriptions: true,
} as AccountInfo

function show(account: Partial<AccountInfo>, over: { open?: boolean; problem?: string } = {}) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const props = {
    open: true, account: { ...ACCOUNT, ...account } as AccountInfo, problem: '',
    onconnect: vi.fn(), onsignout: vi.fn(), onplans: vi.fn(), onclose: vi.fn(),
    openDoc: null, onopendoc: vi.fn(), ...over,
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
    expect(PortalService.Articles).not.toHaveBeenCalled()
  })

  it('lists the articles of a connected account', async () => {
    const body = show({})
    await vi.waitFor(() => expect(body.textContent).toContain('Nothing published yet.'))
  })

  it.each([
    ['while it is closed', { open: false }],
    ['when the account could not be read', { problem: 'You appear to be offline.' }],
  ])('asks for no articles %s', (_when, over) => {
    show({}, over)
    expect(PortalService.Articles).not.toHaveBeenCalled()
  })
})
