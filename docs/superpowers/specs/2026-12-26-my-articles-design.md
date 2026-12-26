# My articles

Serves the roadmap item "My articles" (v1.3.0). Contract: the portal's
`docs/api/publish.md` §5, `GET /articles`.

## Goals

1. The author sees every article on their account from the editor.
2. For each, they see whether the document on this Mac has changed since.
3. They can go to the document, the article and their profile from there.

## What it shows

- A "My articles" section in Account…, under the account's details, when the
  Mac is connected. It is read each time the dialog opens, in the order the
  portal gives: the latest update first.
- Each article has its title, its address, its version and date, or
  "Unpublished" or what Halmos Pub says of a takedown, with View the Notice.
  The address is a link only while the article is published: otherwise it
  leads to a page saying it was removed.
- A title is null once Halmos has deleted every version's text. The row says
  "Title no longer kept".
- View Profile opens `profile_url`. It is not shown before a first publish.

## The document on this Mac

- This Mac's record gives the document's path. The document is found if the
  file is there and still carries the article's id.
- Found: its name, whether it was edited since, and Open Document. "Edited"
  is the status bar's comparison, of the text only.
- The open document is judged by the text in the editor, saved or not, and
  is found under its present name even if it was renamed since.
- A later version published from another Mac cannot be compared, and says so.
- Not found: where the document was. No record: this Mac has none.
- Open Document goes through the same steps as Open Recent, so unsaved
  changes are asked about first.

## When it cannot be read

- The account's own problem (offline, signed out) is shown once, and the
  list is not asked for.
- If only the list fails, the section says so and offers Try Again.
- A portal that answers 404 does not have the list. The section is not shown.
- An answer with an entry that is not valid is refused whole, as for one
  article.

## Not included

- Publishing or unpublishing from the list.
- Finding a document that was moved while closed.
- Search or filters.

## Parts

- `publishservice.go`: `Articles()` reads the list and records each status;
  `LocalArticle(articleID)` answers the record and, if found, the document's
  text. It takes no path. It grants the path it returns, so that Open
  Document may open it.
- `lib/myArticles.ts`: the words for each row.
- `MyArticles.svelte`: the section, in `AccountDialog.svelte`.
