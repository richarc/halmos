import { describe, it, expect } from 'vitest'
import type { AIProvider } from './aiKey'
import { equationMessage } from './equationMessages'

const NAMES: [AIProvider, string][] = [
  ['anthropic', 'Anthropic'],
  ['openai', 'OpenAI'],
  ['google', 'Google'],
]

describe.each(NAMES)('equationMessage for %s', (provider, n) => {
  const busy = `${n} is busy. Try again in a minute.`

  it.each([
    ['no_credit', `${n} reports a billing problem with this account. Check it at ${n}, then try again.`],
    ['busy', busy],
    ['rejected', `${n} could not take this request. Check your account's settings at ${n}.`],
    [
      'model_gone',
      `This version of Halmos asks for a model that ${n} does not offer to this account. Check for an update to Halmos.`,
    ],
    ['key_changed', 'The key was changed. Try again.'],
    ['declined', `${n} declined this request. Try describing it differently.`],
    ['incomplete', `${n}'s answer was incomplete. Try again.`],
    ['unreachable', `Could not reach ${n}. Check your connection, then try again.`],
    ['undrawable', `${n} returned an equation Halmos cannot draw. Try describing it differently.`],
    ['unavailable', busy],
    ['something_new', busy],
    // The key dialog speaks for these, or there is nothing to say.
    ['', ''],
    ['cancelled', ''],
    ['refused', ''],
    ['no_key', ''],
    ['keychain_read', ''],
  ])('says the right thing for "%s"', (code, message) => {
    expect(equationMessage(code, provider)).toBe(message)
  })
})
