// What File → Publish… and Unpublish… say for each answer the publishing
// contract defines (hermesportal docs/api/publish.md), and what they offer
// next. Codes publishing shares with export say what export says.
import type { PortalError } from '../../bindings/hermes/models'
import { messageFor } from './portalMessages'

export type PublishOffer = 'handle' | 'terms' | 'suspended' | 'conflict' | 'notice' | 'new_article' | 'connect' | null

const SHARED = new Set([
  'network',
  'keychain',
  'misconfigured',
  'no_seat',
  'subscription_inactive',
  'past_due',
])

export function publishMessage(err: PortalError): { text: string; offer: PublishOffer } {
  switch (err.code) {
    case 'handle_required':
      return {
        text:
          "A handle is the name in the article's address: 3 to 30 characters of a–z, 0–9 and hyphens, with a letter. " +
          'It can change until the first publish and not after.',
        offer: 'handle',
      }
    case 'terms_required':
      return { text: 'Publishing needs the publishing terms accepted, and they may have changed since.', offer: 'terms' }
    case 'publishing_suspended':
      return { text: 'This account cannot publish at the moment.', offer: 'suspended' }
    case 'version_conflict':
      return { text: `Version ${err.version ?? '?'} was published from another Mac.`, offer: 'conflict' }
    case 'taken_down':
      return { text: 'Halmos Pub has taken this article down, so it cannot gain versions.', offer: 'notice' }
    case 'not_found':
      return {
        text:
          "This document's article is not on this account. Most likely the Mac is connected to a different account, " +
          'or the document came from someone else.',
        offer: 'new_article',
      }
    case 'rate_limited': {
      const minutes = Math.max(1, Math.ceil((err.retryAfterSeconds ?? 60) / 60))
      return { text: `Too many publishes for now; try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, offer: null }
    }
    case 'busy':
      return { text: 'Halmos Pub is busy. Try again in a moment.', offer: null }
    case 'service_unavailable':
      return { text: 'Halmos Pub is restarting. Try again in a minute.', offer: null }
    case 'request_timeout':
      return { text: 'The connection was too slow to send the article.', offer: null }
    case 'reauth':
    case 'signed_out':
      return { text: messageFor(err, 'docx').text, offer: 'connect' }
    case 'changed':
      // The editor's own: the text changed after the dialog drew, so the new
      // build is shown and nothing was sent.
      return { text: 'The document changed. Check the article again.', offer: null }
  }
  if (SHARED.has(err.code)) return { text: messageFor(err, 'docx').text, offer: null }
  const word = err.reason || err.limit
  return { text: word ? `Halmos Pub refused the article: ${word}.` : 'Halmos Pub refused the article.', offer: null }
}
