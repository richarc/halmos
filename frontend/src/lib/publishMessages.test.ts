import { describe, it, expect } from 'vitest'
import type { PortalError } from '../../bindings/hermes/models'
import { publishMessage } from './publishMessages'
import { messageFor } from './portalMessages'

const err = (status: number, code: string, extra: Partial<PortalError> = {}): PortalError => ({ status, code, ...extra })

describe('publishMessage', () => {
  it('handle_required says what a handle is and offers to choose one', () => {
    const m = publishMessage(err(403, 'handle_required', { actionURL: 'https://www.halmoseditor.com/users/handle' }))
    expect(m.offer).toBe('handle')
    expect(m.text).toContain('3 to 30 characters')
    expect(m.text).toContain('It can change until the first publish and not after.')
  })

  it('terms_required offers the terms', () => {
    const m = publishMessage(err(403, 'terms_required'))
    expect(m.offer).toBe('terms')
    expect(m.text).toBe('Publishing needs the publishing terms accepted, and they may have changed since.')
  })

  it('publishing_suspended offers to learn more', () => {
    const m = publishMessage(err(403, 'publishing_suspended'))
    expect(m.offer).toBe('suspended')
    expect(m.text).toBe('This account cannot publish at the moment.')
  })

  it('version_conflict names the version and offers the conflict choice', () => {
    const m = publishMessage(err(409, 'version_conflict', { version: 4 }))
    expect(m.offer).toBe('conflict')
    expect(m.text).toBe('Version 4 was published from another Mac.')
  })

  it('taken_down offers the notice', () => {
    const m = publishMessage(err(403, 'taken_down'))
    expect(m.offer).toBe('notice')
    expect(m.text).toBe('Halmos Pub has taken this article down, so it cannot gain versions.')
  })

  it('not_found offers a new article', () => {
    const m = publishMessage(err(404, 'not_found'))
    expect(m.offer).toBe('new_article')
    expect(m.text).toContain("This document's article is not on this account.")
  })

  it('rate_limited says when to try again', () => {
    const m = publishMessage(err(429, 'rate_limited', { retryAfterSeconds: 120 }))
    expect(m.offer).toBeNull()
    expect(m.text).toContain('try again in 2 minutes')
    expect(publishMessage(err(429, 'rate_limited', { retryAfterSeconds: 30 })).text).toContain('try again in 1 minute.')
  })

  it('request_timeout is a slow connection', () => {
    const m = publishMessage(err(408, 'request_timeout'))
    expect(m.offer).toBeNull()
    expect(m.text).toBe('The connection was too slow to send the article.')
  })

  it.each(['reauth', 'signed_out'])('%s offers to connect', (code) => {
    const m = publishMessage(err(401, code))
    expect(m.offer).toBe('connect')
    expect(m.text).toBe(messageFor(err(401, code), 'docx').text)
  })

  it.each([
    ['busy', 'Halmos Pub is busy. Try again in a moment.'],
    ['service_unavailable', 'Halmos Pub is restarting. Try again in a minute.'],
  ])('%s has its own publishing wording', (code, text) => {
    const m = publishMessage(err(503, code))
    expect(m.offer).toBeNull()
    expect(m.text).toBe(text)
    expect(m.text).not.toMatch(/export/i)
  })

  it.each(['network', 'keychain', 'misconfigured'])(
    '%s says what export says',
    (code) => {
      const m = publishMessage(err(0, code))
      expect(m.offer).toBeNull()
      expect(m.text).toBe(messageFor(err(0, code), 'docx').text)
    },
  )

  it('a 400 names the fixed reason word', () => {
    const m = publishMessage(err(400, 'invalid_request', { reason: 'orcid' }))
    expect(m.offer).toBeNull()
    expect(m.text).toBe('Halmos Pub refused the article: orcid.')
  })

  it('a 413 names the fixed limit word', () => {
    expect(publishMessage(err(413, 'payload_too_large', { limit: 'images_total' })).text).toBe(
      'Halmos Pub refused the article: images_total.',
    )
  })

  it('anything else is a refusal', () => {
    expect(publishMessage(err(409, 'slug_taken')).text).toBe('Halmos Pub refused the article.')
  })
})
