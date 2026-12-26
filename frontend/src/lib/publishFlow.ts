// File → Publish…: preparing the article for the dialog, the request it
// sends, and writing the article's id back into the document afterwards.
// publishBuild (and the HTML export code it shares) is imported on first
// use, so none of it is in the startup bundle.
import type { ExportImage, PublishRequest } from '../../bindings/hermes/models'
import { readArticleDetails, toMetadata, type ArticleDetails, type LicenceId } from './articleDetails'
import { articleChecks, type Check } from './articleChecks'
import { ARTICLE_KEY, withArticleId } from './articleIdentity'
import { articleFingerprint } from './articleStatus'
import { parseBib } from './bibliography'
import type { DuplicateLabel, MissingReference } from './crossrefTargets'
import { parseFrontmatter } from './frontmatter'
import type { BuiltArticle } from './publishBuild'

export interface Prepared {
  details: ArticleDetails
  checks: Check[]
  built: BuiltArticle
  docPath: string
  /** The text the build was made from, so a stale build is never sent. */
  source: string
  /** Whether the document has a contents list, and whether this build kept it. */
  hasContents: boolean
  contents: boolean
}

/** The details as they will be sent once the author has picked `chosen`. */
export function withChosenLicence(d: ArticleDetails, chosen: LicenceId | null): ArticleDetails {
  if (d.licenceFromDocument || chosen === null) return d
  return { ...d, licence: chosen, errors: d.errors.filter((e) => e.field !== 'licence') }
}

/** How many things stop Publish: detail errors and error checks. */
export function blockingProblems(p: Prepared, chosen: LicenceId | null): number {
  return withChosenLicence(p.details, chosen).errors.length + p.checks.filter((c) => c.level === 'error').length
}

/** Why Publish is disabled, for beside the button; '' when it is not. */
export function blockedReason(p: Prepared | null, chosen: LicenceId | null): string {
  if (!p) return 'Preparing the article…'
  const needsLicence = !p.details.licenceFromDocument && chosen === null
  const errors = blockingProblems(p, chosen) - (needsLicence ? 1 : 0)
  const fix = errors === 1 ? 'fix the error under Checks' : `fix the ${errors} errors under Checks`
  if (needsLicence) return errors > 0 ? `Choose a licence and ${fix} to publish.` : 'Choose a licence to publish.'
  return errors > 0 ? `F${fix.slice(1)} to publish.` : ''
}

/** The contract's body, or null while anything blocks it. */
export function publishRequest(
  p: Prepared,
  chosen: LicenceId | null,
  articleID: string,
  version: number,
  /** What changed, for a new version; a new article has none. */
  changeNote = '',
  /** Ids from the site's list; for a version, all it is to have. */
  topics: string[] = [],
): PublishRequest | null {
  if (blockingProblems(p, chosen) > 0) return null
  const metadata = toMetadata(withChosenLicence(p.details, chosen))
  if (!metadata) return null
  const references = p.built.references as unknown as PublishRequest['metadata']['references']
  return {
    docPath: p.docPath,
    articleID,
    version,
    html: p.built.html,
    images: p.built.images,
    metadata: { ...metadata, ...(topics.length > 0 ? { topics } : {}), references },
    changeNote: articleID ? changeNote.trim() : '',
    fingerprint: articleFingerprint(p.source),
  }
}

export async function prepareArticle(input: {
  root: HTMLElement
  markdown: string
  docPath: string
  /** Keep the document's contents list, when it has one. */
  contents: boolean
  /** The bibliography's text, '' when there is none. */
  bibText: string
  bibliographyMissing: boolean
  unknown: { key: string; line: number }[]
  crossrefs: { missing: MissingReference[]; duplicates: DuplicateLabel[] }
  deps: {
    readImage: (src: string) => Promise<ExportImage>
    readRemoteImage: (url: string) => Promise<ExportImage>
    toPng: (dataUri: string, scale?: number) => Promise<string>
    canvasToPng: (c: HTMLCanvasElement) => string
  }
}): Promise<Prepared> {
  const { buildArticle, citedReferences, measure } = await import('./publishBuild')
  const built = await buildArticle(input.root, input.deps, input.contents)
  const references = input.bibText ? citedReferences(input.markdown, parseBib(input.bibText).entries) : []
  const details = readArticleDetails(parseFrontmatter(input.markdown), null)
  const size = measure(built.html, built.images, { ...(toMetadata(details) ?? details), references })
  const checks = articleChecks({
    root: input.root,
    markdown: input.markdown,
    built,
    size,
    unknown: input.unknown,
    bibliographyMissing: input.bibliographyMissing,
    crossrefs: input.crossrefs,
    saved: input.docPath !== '',
  })
  return {
    details,
    checks,
    built: { ...built, references },
    docPath: input.docPath,
    source: input.markdown,
    hasContents: input.root.querySelector('nav.toc') !== null,
    contents: input.contents,
  }
}

/**
 * Remote images downloaded for the Publish dialog, kept by URL while it is
 * open: the article is rebuilt on every edit, and typing must not download
 * them again. A download that failed is kept too; one that threw is not.
 */
export function remoteImageCache(download: (url: string) => Promise<ExportImage>): {
  read: (url: string) => Promise<ExportImage>
  clear: () => void
} {
  const kept = new Map<string, Promise<ExportImage>>()
  return {
    read(url) {
      let p = kept.get(url)
      if (!p) {
        p = download(url)
        kept.set(url, p)
        p.catch(() => {
          if (kept.get(url) === p) kept.delete(url)
        })
      }
      return p
    },
    clear: () => kept.clear(),
  }
}

/**
 * After a publish made a new article, its id goes into the document as it is
 * now (not as it was sent), and the document is saved: the id is the only
 * link to the article.
 */
export async function recordArticleId(
  id: string,
  doc: { text: () => string; replace: (text: string) => void; save: () => Promise<boolean> },
): Promise<'unchanged' | 'saved' | 'unsaved' | 'unwritten'> {
  const text = doc.text()
  if (parseFrontmatter(text)[ARTICLE_KEY] === id) return 'unchanged'
  const next = withArticleId(text, id)
  // Written only if every reader would read this id back from it.
  if (parseFrontmatter(next)[ARTICLE_KEY] !== id) return 'unwritten'
  doc.replace(next)
  return (await doc.save()) ? 'saved' : 'unsaved'
}

/**
 * What File → Publish… and Unpublish… do given the Publish dialog's state:
 * Publish… brings an open dialog forward rather than starting again, and
 * Unpublish… waits until the dialog is closed and nothing is being sent.
 */
export function publishMenuAction(
  item: 'publish' | 'unpublish',
  state: { open: boolean; sending: boolean },
): 'open' | 'focus' | 'ask' | 'refuse' {
  if (item === 'publish') return state.open ? 'focus' : 'open'
  return state.open || state.sending ? 'refuse' : 'ask'
}

/** What the Publish dialog says when building the article threw. */
export function prepareFailure(err: unknown): string {
  const reason = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  return reason ? `Could not prepare the article: ${reason}` : 'Could not prepare the article.'
}
