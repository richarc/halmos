// The words about the user's own AI provider key. The codes are AIKeyService's
// (aikeyservice.go, aiclient.go); a provider's own text is never shown.

export type AIProvider = 'anthropic' | 'openai' | 'google'

/** `label` is the name in the Provider list, `name` the one in sentences. */
export const PROVIDERS: { id: AIProvider; label: string; name: string }[] = [
  { id: 'anthropic', label: 'Anthropic', name: 'Anthropic' },
  { id: 'openai', label: 'OpenAI', name: 'OpenAI' },
  { id: 'google', label: 'Google Gemini', name: 'Google' },
]

export function providerName(provider: AIProvider): string {
  return PROVIDERS.find((p) => p.id === provider)?.name ?? provider
}

/** What to say about a code, or '' when there is nothing to say. */
export function keyMessage(code: string, provider: AIProvider): string {
  const name = providerName(provider)
  const refused = `${name} did not accept this key. Check that you copied all of it.`
  switch (code) {
    case '':
    case 'cancelled':
      return ''
    case 'refused':
      if (provider === 'google') return `${refused} A new key can take a minute to start working.`
      if (provider === 'openai') return `${refused} A restricted key must be allowed to list models.`
      return refused
    // App.svelte's own: the check accepted the key, and the request did not.
    case 'restricted':
      return `${name} accepted this key but refused the request. If the key is restricted, it must also be allowed to generate text.`
    case 'malformed':
      return refused
    case 'not_usable': {
      const text = `This key does not have permission to be used here. Check its settings at ${name}.`
      return provider === 'anthropic' ? `${text} Use a key made for one workspace.` : text
    }
    case 'no_credit':
      return `${name} reports a billing problem with this account. Check it at ${name}, then try again.`
    case 'unreachable':
      return `Could not reach ${name}. Check your connection, then try again.`
    case 'keychain_save':
      return 'Could not save the key in the Keychain.'
    case 'keychain_read':
      return 'Could not read the key from the Keychain. Enter it again.'
    case 'keychain_delete':
      return 'Could not remove the key from the Keychain.'
    default:
      return `${name} could not check the key just now. Try again in a minute.`
  }
}

/** The names of the builders that have AI help, chart before table. */
export function insertNames(builders: string[]): string {
  return [
    ['chart', 'Insert chart'],
    ['table', 'Insert table'],
  ]
    .filter(([id]) => builders.includes(id))
    .map(([, name]) => name)
    .join(' and ')
}
