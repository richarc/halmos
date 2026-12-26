import { describe, it, expect } from 'vitest'
import { PROVIDERS, keyMessage, insertNames, type AIProvider } from './aiKey'

const ALL: AIProvider[] = ['anthropic', 'openai', 'google']
const NAMES: Record<AIProvider, string> = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google' }

describe('PROVIDERS', () => {
  it('lists the providers in the order, with list and sentence names', () => {
    expect(PROVIDERS).toEqual([
      { id: 'anthropic', label: 'Anthropic', name: 'Anthropic' },
      { id: 'openai', label: 'OpenAI', name: 'OpenAI' },
      { id: 'google', label: 'Google Gemini', name: 'Google' },
    ])
  })
})

describe('keyMessage', () => {
  const refused = (n: string) => `${n} did not accept this key. Check that you copied all of it.`
  const notUsable = (n: string) => `This key does not have permission to be used here. Check its settings at ${n}.`
  const busy = (n: string) => `${n} could not check the key just now. Try again in a minute.`

  const EXPECTED: Record<string, (p: AIProvider) => string> = {
    '': () => '',
    cancelled: () => '',
    refused: (p) =>
      refused(NAMES[p]) +
      (p === 'google' ? ' A new key can take a minute to start working.' : '') +
      (p === 'openai' ? ' A restricted key must be allowed to list models.' : ''),
    restricted: (p) =>
      `${NAMES[p]} accepted this key but refused the request. If the key is restricted, it must also be allowed to generate text.`,
    malformed: (p) => refused(NAMES[p]),
    not_usable: (p) => notUsable(NAMES[p]) + (p === 'anthropic' ? ' Use a key made for one workspace.' : ''),
    no_credit: (p) => `${NAMES[p]} reports a billing problem with this account. Check it at ${NAMES[p]}, then try again.`,
    busy: (p) => busy(NAMES[p]),
    unreachable: (p) => `Could not reach ${NAMES[p]}. Check your connection, then try again.`,
    keychain_save: () => 'Could not save the key in the Keychain.',
    keychain_read: () => 'Could not read the key from the Keychain. Enter it again.',
    keychain_delete: () => 'Could not remove the key from the Keychain.',
    unknown_provider: (p) => busy(NAMES[p]),
    something_new: (p) => busy(NAMES[p]),
  }

  for (const [code, want] of Object.entries(EXPECTED)) {
    it(`words "${code}" for each provider`, () => {
      for (const p of ALL) expect(keyMessage(code, p)).toBe(want(p))
    })
  }
})

describe('insertNames', () => {
  it.each([
    [[], ''],
    [['chart'], 'Insert chart'],
    [['table'], 'Insert table'],
    [['chart', 'table'], 'Insert chart and Insert table'],
    [['table', 'chart'], 'Insert chart and Insert table'],
  ])('names %j', (builders, want) => {
    expect(insertNames(builders)).toBe(want)
  })
})
