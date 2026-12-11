// File → Publish…: preparing the article for the dialog, the request it
// sends, and writing the article's id back into the document afterwards.
// publishBuild (and the HTML export code it shares) is imported on first
// use, so none of it is in the startup bundle.
import type { ExportImage, PublishRequest } from '../../bindings/hermes/models'
import { readArticleDetails, toMetadata, type ArticleDetails, type LicenceId } from './articleDetails'
import { articleChecks, type Check } from './articleChecks'
import { ARTICLE_KEY, withArticleId } from './articleIdentity'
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

/** The contract's body, or null while anything blocks it. */
export function publishRequest(
  p: Prepared,
  chosen: LicenceId | null,
  articleID: string,
  version: number,
): PublishRequest | null {
  if (blockingProblems(p, chosen) > 0) return null
  const metadata = toMetadata(withChosenLicence(p.details, chosen))
  if (!metadata) return null
  return {
    docPath: p.docPath,
    articleID,
    version,
    html: p.built.html,
    images: p.built.images,
    metadata: { ...metadata, references: p.built.references as unknown as PublishRequest['metadata']['references'] },
  }
}

export async function prepareArticle(input: {
  root: HTMLElement
  markdown: string
  docPath: string
  /** The bibliography's text, '' when there is none. */
  bibText: string
  bibliographyMissing: boolean
  unknown: { key: string; line: number }[]
  crossrefs: { missing: MissingReference[]; duplicates: DuplicateLabel[] }
  deps: {
    readImage: (src: string) => Promise<ExportImage>
    toPng: (dataUri: string, scale?: number) => Promise<string>
    canvasToPng: (c: HTMLCanvasElement) => string
  }
}): Promise<Prepared> {
  const { buildArticle, citedReferences, measure } = await import('./publishBuild')
  const built = await buildArticle(input.root, input.deps)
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
  return { details, checks, built: { ...built, references }, docPath: input.docPath, source: input.markdown }
}

/**
 * After a publish made a new article, its id goes into the document as it is
 * now (not as it was sent), and the document is saved: the id is the only
 * link to the article.
 */
export async function recordArticleId(
  id: string,
  doc: { text: () => string; replace: (text: string) => void; save: () => Promise<boolean> },
): Promise<'unchanged' | 'saved' | 'unsaved'> {
  const text = doc.text()
  if (parseFrontmatter(text)[ARTICLE_KEY] === id) return 'unchanged'
  doc.replace(withArticleId(text, id))
  return (await doc.save()) ? 'saved' : 'unsaved'
}
