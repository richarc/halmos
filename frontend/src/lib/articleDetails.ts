import type { Frontmatter } from './frontmatter'
import { createMarkdownParser } from './markdownParser'

export type LicenceId =
  | 'CC-BY-4.0'
  | 'CC-BY-SA-4.0'
  | 'CC-BY-NC-4.0'
  | 'CC-BY-NC-SA-4.0'
  | 'CC-BY-ND-4.0'
  | 'CC-BY-NC-ND-4.0'
  | 'CC0-1.0'
  | 'all-rights-reserved'

const CC = 'https://creativecommons.org/licenses/'

export const LICENCES: readonly { id: LicenceId; name: string; summary: string; url: string | null }[] = [
  { id: 'CC-BY-4.0', name: 'CC BY 4.0', summary: 'Anyone may share and adapt it, with credit.', url: `${CC}by/4.0/` },
  {
    id: 'CC-BY-SA-4.0',
    name: 'CC BY-SA 4.0',
    summary: 'Anyone may share and adapt it, with credit, under the same licence.',
    url: `${CC}by-sa/4.0/`,
  },
  {
    id: 'CC-BY-NC-4.0',
    name: 'CC BY-NC 4.0',
    summary: 'Anyone may share and adapt it, with credit, but not commercially.',
    url: `${CC}by-nc/4.0/`,
  },
  {
    id: 'CC-BY-NC-SA-4.0',
    name: 'CC BY-NC-SA 4.0',
    summary: 'Anyone may share and adapt it, with credit, not commercially, under the same licence.',
    url: `${CC}by-nc-sa/4.0/`,
  },
  {
    id: 'CC-BY-ND-4.0',
    name: 'CC BY-ND 4.0',
    summary: 'Anyone may share it unchanged, with credit.',
    url: `${CC}by-nd/4.0/`,
  },
  {
    id: 'CC-BY-NC-ND-4.0',
    name: 'CC BY-NC-ND 4.0',
    summary: 'Anyone may share it unchanged, with credit, but not commercially.',
    url: `${CC}by-nc-nd/4.0/`,
  },
  {
    id: 'CC0-1.0',
    name: 'CC0 1.0',
    summary: 'No rights reserved: anyone may use it for any purpose.',
    url: 'https://creativecommons.org/publicdomain/zero/1.0/',
  },
  {
    id: 'all-rights-reserved',
    name: 'All rights reserved',
    summary: 'Readers may read it; anything more needs your permission.',
    url: null,
  },
]

export interface ArticleAuthor {
  name: string
  orcid?: string
  affiliation?: string
}

export interface ArticleMetadata {
  title: string
  authors: { name: string; orcid?: string }[]
  abstract?: string
  licence: LicenceId
  lang: string
  keywords?: string[]
}

export interface DetailProblem {
  field: 'title' | 'authors' | 'orcid' | 'abstract' | 'licence' | 'lang' | 'keywords'
  message: string
  line?: number
}

export interface ArticleDetails {
  title: string | null
  authors: ArticleAuthor[]
  abstract: string | null
  licence: LicenceId | null
  licenceFromDocument: boolean
  lang: string
  keywords: string[]
  hasDate: boolean
  lines: Frontmatter['lines']
  errors: DetailProblem[]
}

const TITLE_MAX = 300
const AUTHORS_MAX = 50
const NAME_MAX = 200
const ABSTRACT_MAX = 3000
const LANG_MAX_BYTES = 35
const KEYWORDS_MAX = 10
const KEYWORD_MAX = 60

export function codePoints(s: string): number {
  let n = 0
  for (const _ of s) n++
  return n
}

let parser: ReturnType<typeof createMarkdownParser> | null = null

/** Inline Markdown reduced to the text a reader sees; maths stays as `$…$`. */
export function plainText(markdown: string): string {
  parser ??= createMarkdownParser()
  const out: string[] = []
  for (const block of parser.parseInline(markdown, {})) {
    for (const t of block.children ?? []) {
      if (t.type === 'text' || t.type === 'code_inline') out.push(t.content)
      else if (t.type === 'math_inline') out.push(`$${t.content}$`)
      else if (t.type === 'softbreak' || t.type === 'hardbreak') out.push(' ')
    }
  }
  return out.join('').trim()
}

function plainAbstract(markdown: string): string {
  return markdown
    .split(/\n[ \t]*\n/)
    .map((p) => plainText(p))
    .filter((p) => p !== '')
    .join('\n\n')
}

export function normaliseOrcid(s: string): string | null {
  const id = s.trim().replace(/^https:\/\/orcid\.org\//, '')
  if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(id)) return null
  const digits = id.replace(/-/g, '')
  let total = 0
  for (const c of digits.slice(0, 15)) total = (total + Number(c)) * 2
  const check = (12 - (total % 11)) % 11
  return digits[15] === (check === 10 ? 'X' : String(check)) ? id : null
}

export function isLanguageTag(s: string): boolean {
  if (new TextEncoder().encode(s).length > LANG_MAX_BYTES) return false
  return /^[a-zA-Z]{2,3}(-[a-zA-Z]{4})?(-([a-zA-Z]{2}|\d{3}))?(-[a-zA-Z\d]{5,8}|-\d[a-zA-Z\d]{3})*$/.test(s)
}

export function readArticleDetails(fm: Frontmatter, chosenLicence: LicenceId | null): ArticleDetails {
  const errors: DetailProblem[] = []
  const lines = fm.lines
  const problem = (field: DetailProblem['field'], message: string, line?: number) =>
    errors.push(line === undefined ? { field, message } : { field, message, line })

  const title = fm.title !== undefined ? plainText(fm.title) : ''
  if (title === '') {
    problem('title', 'Add a title: to the frontmatter.', lines.title)
  } else if (codePoints(title) > TITLE_MAX) {
    problem('title', `Shorten the title to ${TITLE_MAX} characters or fewer.`, lines.title)
  }

  const authors: ArticleAuthor[] = (fm.authors ?? []).map((a) => ({ ...a }))
  if (authors.length === 0) {
    problem('authors', 'Add an author: to the frontmatter.', lines.author)
  } else if (authors.length > AUTHORS_MAX) {
    problem('authors', `Use ${AUTHORS_MAX} authors or fewer.`, lines.author)
  }
  for (const a of authors) {
    if (codePoints(a.name) > NAME_MAX) {
      problem('authors', `Shorten the author name "${a.name.slice(0, 20)}…" to ${NAME_MAX} characters or fewer.`, lines.author)
    }
    if (a.orcid !== undefined) {
      const id = normaliseOrcid(a.orcid)
      if (id === null) {
        problem('orcid', `"${a.orcid}" is not a valid ORCID iD. Use the form 0000-0002-1825-0097.`, lines.author)
      } else {
        a.orcid = id
      }
    }
  }

  const abstractText = fm.abstract !== undefined ? plainAbstract(fm.abstract) : ''
  if (codePoints(abstractText) > ABSTRACT_MAX) {
    problem('abstract', `Shorten the abstract to ${ABSTRACT_MAX} characters or fewer.`, lines.abstract)
  }

  let licence: LicenceId | null = null
  const docLicence = fm.licence?.trim() ?? ''
  const licenceFromDocument = docLicence !== ''
  if (licenceFromDocument) {
    const found = LICENCES.find((l) => l.id === docLicence)
    if (found) {
      licence = found.id
    } else {
      problem(
        'licence',
        `"${docLicence}" is not a licence Halmos can publish under. Use one of: ${LICENCES.map((l) => l.id).join(', ')}.`,
        lines.licence,
      )
    }
  } else if (chosenLicence !== null) {
    licence = chosenLicence
  } else {
    problem('licence', 'Choose a licence.', lines.licence)
  }

  const lang = fm.lang?.trim() || 'en'
  if (fm.lang !== undefined && fm.lang.trim() !== '' && !isLanguageTag(lang)) {
    problem('lang', `"${lang}" is not a language tag. Use a form like en or fr-CA.`, lines.lang)
  }

  const keywords = fm.keywords ?? []
  if (keywords.length > KEYWORDS_MAX) {
    problem('keywords', `Use ${KEYWORDS_MAX} keywords or fewer.`, lines.keywords)
  }
  const seen = new Set<string>()
  for (const k of keywords) {
    if (codePoints(k) > KEYWORD_MAX) {
      problem('keywords', `Shorten the keyword "${[...k].slice(0, 20).join('')}…" to ${KEYWORD_MAX} characters or fewer.`, lines.keywords)
    }
    if (seen.has(k.toLowerCase())) {
      problem('keywords', `The keyword "${k}" is there twice.`, lines.keywords)
    }
    seen.add(k.toLowerCase())
  }

  return {
    title: title === '' ? null : title,
    authors,
    abstract: abstractText === '' ? null : abstractText,
    licence,
    licenceFromDocument,
    lang,
    keywords,
    hasDate: fm.date !== undefined && fm.date !== '',
    lines,
    errors,
  }
}

export function toMetadata(d: ArticleDetails): ArticleMetadata | null {
  if (d.errors.length > 0 || d.title === null || d.licence === null) return null
  const meta: ArticleMetadata = {
    title: d.title,
    authors: d.authors.map((a) => (a.orcid ? { name: a.name, orcid: a.orcid } : { name: a.name })),
    licence: d.licence,
    lang: d.lang,
  }
  if (d.abstract !== null) meta.abstract = d.abstract
  if (d.keywords.length > 0) meta.keywords = d.keywords
  return meta
}
