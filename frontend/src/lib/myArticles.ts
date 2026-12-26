// The words of Account…'s "My articles": where each article stands on
// Halmos Pub, and what this Mac has of its document.
import type { ArticleSummary, LocalArticle } from '../../bindings/hermes/models'
import { editedSince, longDate, takedownText } from './articleStatus'

/** The document in the editor, when it is a published one and not a copy. */
export interface OpenArticleDoc {
  id: string
  path: string
  /** Whether its text differs from this Mac's version; null when unknown. */
  edited: boolean | null
}

export function standing(a: ArticleSummary): string {
  if (a.status === 'taken_down') return a.takedown ? takedownText(a.takedown) : 'Halmos Pub took this article down.'
  if (a.status === 'unpublished') return 'Unpublished'
  const date = longDate(a.updatedAt)
  const version = `Version ${a.version}${date ? `, ${date}` : ''}`
  return a.takedown ? `${version}. ${takedownText(a.takedown)}` : version
}

/** The line about the article's document, and the path to open; '' for none. */
export function documentRow(a: ArticleSummary, local: LocalArticle, open: OpenArticleDoc | null): { path: string; text: string } {
  // The open document is judged by the editor's text, and by the name it has now.
  const here = open?.id === a.id ? open : null
  const path = here?.path ?? (local.found ? local.path : '')
  if (!path) {
    if (local.path) return { path: '', text: `Its document is no longer at ${local.path}` }
    return { path: '', text: 'This Mac has no record of its document' }
  }
  const name = path.slice(path.lastIndexOf('/') + 1)
  if (local.record.known && a.version > local.record.version) {
    return { path, text: `${name}: version ${a.version} was published from another Mac` }
  }
  const edited = here ? here.edited : editedSince(local.record, a, local.content)
  if (edited === null) return { path, text: name }
  return { path, text: `${name}: ${edited ? 'edited' : 'not edited'} since version ${a.version}` }
}
