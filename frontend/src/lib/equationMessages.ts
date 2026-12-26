// The words for a request that gave no equation. The codes are EquationService's
// (aiequation.go, equationservice.go), askEquation's and, for key_changed, the
// window's; a provider's own text is never shown.

import { providerName, type AIProvider } from './aiKey'

/** What to say about a code, or '' when there is nothing to say. */
export function equationMessage(code: string, provider: AIProvider): string {
  const name = providerName(provider)
  switch (code) {
    case '':
    case 'cancelled':
    // The window opens the key dialog for these.
    case 'refused':
    case 'no_key':
    case 'keychain_read':
      return ''
    case 'no_credit':
      return `${name} reports a billing problem with this account. Check it at ${name}, then try again.`
    case 'rejected':
      return `${name} could not take this request. Check your account's settings at ${name}.`
    case 'model_gone':
      return `This version of Halmos asks for a model that ${name} does not offer to this account. Check for an update to Halmos.`
    // An old key was refused after a new one had been saved.
    case 'key_changed':
      return 'The key was changed. Try again.'
    case 'declined':
      return `${name} declined this request. Try describing it differently.`
    case 'incomplete':
      return `${name}'s answer was incomplete. Try again.`
    case 'unreachable':
      return `Could not reach ${name}. Check your connection, then try again.`
    case 'undrawable':
      return `${name} returned an equation Halmos cannot draw. Try describing it differently.`
    default:
      return `${name} is busy. Try again in a minute.`
  }
}
