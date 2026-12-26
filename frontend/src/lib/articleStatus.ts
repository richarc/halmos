// Where a published document stands: what the status bar and File → Article
// Status… say, from this Mac's record and, once it has answered, the portal.
import type { ArticleState, ArticleTakedown, PublishedRecord } from '../../bindings/hermes/models'
import { withArticleId } from './articleIdentity'

/** An id the portal could have made; the same rule as Go's articleIDPattern. */
export const ARTICLE_ID_RE = /^[a-z]+_[A-Za-z0-9]{1,64}$/

/**
 * A short stand-in for the text, to tell whether it was edited since it was
 * published. The id's line and the line endings do not count, so writing the
 * id after a first publish is not an edit. Not a security hash (cyrb53): it
 * runs while the author types. The leading 1 is its version; a change to what
 * it covers must change it.
 */
export function articleFingerprint(markdown: string): string {
  const text = withArticleId(markdown.replace(/\r\n/g, '\n'), 'art_0')
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0)
  return `1-${text.length.toString(36)}-${hash.toString(36)}`
}

const newerElsewhere = (record: PublishedRecord, state: Pick<ArticleState, 'version'> | null) =>
  record.known && state !== null && state.version > record.version

/** Whether the text differs from what this Mac last published; null when it cannot be told. */
export function editedSince(
  record: PublishedRecord,
  state: Pick<ArticleState, 'version'> | null,
  text: string,
): boolean | null {
  if (!record.known || !record.fingerprint || record.originalPath || newerElsewhere(record, state)) return null
  return record.fingerprint !== articleFingerprint(text)
}

/** The status bar's words, or null when there is nothing to say. */
export function statusLabel(
  record: PublishedRecord,
  state: ArticleState | null,
  edited: boolean | null,
): { text: string; alert: boolean } | null {
  if (!record.known && !state) return null
  const status = state?.status ?? record.status
  const version = state?.version ?? record.version
  if (status === 'taken_down') return { text: 'Taken down', alert: true }
  if (status === 'unpublished') return { text: 'Unpublished', alert: false }
  if (record.originalPath) return { text: 'Copy of a published article', alert: false }
  if (state?.versions?.find((v) => v.version === version)?.status === 'taken_down') {
    return { text: `Version ${version} taken down`, alert: true }
  }
  if (newerElsewhere(record, state)) return { text: 'Newer version published', alert: false }
  return { text: `Published version ${version}${edited ? ', edited since' : ''}`, alert: false }
}

/** A date from the portal as the Mac writes it; '' when it is not one. */
export function longDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { dateStyle: 'long' })
}

export interface VersionRow {
  version: number
  date: string
  mark: string
  note: string
}

/** The list of versions, newest first. */
export function versionRows(state: ArticleState): VersionRow[] {
  return [...(state.versions ?? [])]
    .sort((a, b) => b.version - a.version)
    .map((v) => ({
      version: v.version,
      date: longDate(v.publishedAt),
      mark: v.status === 'taken_down' ? 'Taken down' : v.version === state.version ? 'Latest' : '',
      note: v.changeNote,
    }))
}

const GROUNDS: Record<string, string> = {
  terms: ' for breaking the publishing terms',
  legal: ' for legal reasons',
}

/** What Halmos Pub took down, when, and on which grounds. */
export function takedownText(t: ArticleTakedown): string {
  const on = longDate(t.at)
  const when = on ? ` on ${on}` : ''
  const why = GROUNDS[t.grounds] ?? ''
  const versions = t.versions ?? []
  if (t.scope !== 'version' || versions.length === 0) return `Halmos Pub took this article down${when}${why}.`
  const list =
    versions.length === 1 ? `version ${versions[0]}` : `versions ${versions.slice(0, -1).join(', ')} and ${versions.at(-1)}`
  return `Halmos Pub took down ${list}${when}${why}.`
}
