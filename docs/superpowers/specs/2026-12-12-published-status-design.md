# Published status

Roadmap: v1.2.0, "Published status" (added 2026-12-04). Written 2026-12-12
from the roadmap note, the publishing contract
(`hermesportal/docs/api/publish.md`) and the code of "Publish an article",
without a question round. Calls made here that none of those makes are
marked *(design call)*.

## Intent

An author opens a document they published earlier and can see, without
looking for it, that it is published and whether they have edited it since.
One click gives the address, the versions and, if Halmos Pub has taken
something down, what it says about why. When they publish again they can say
what changed.

## Goals

1. The status bar says where the document stands.
2. A dialog, from the status bar and from File → Article Status…, shows the
   address, the versions with their dates and notes, and any takedown.
3. The Publish dialog takes an optional note on what changed, for every
   publish after the first.

## Non-goals

- The list of all the author's articles (M1.3).
- Comparing a version's text with the document.
- Links to single versions: the contract gives no address for each, and the
  editor never builds one.

## Anti-goals

- **Saying "not edited" when something was.** The editor compares the text
  and says that it compares only the text.
- **Hiding that another Mac published a newer version.** Reading the state
  never changes the version number this Mac's record holds, so the next
  publish still meets the version conflict and the author still chooses.
- **An error on opening a document.** Offline, or not connected, the status
  comes from this Mac's record and nothing is said.

## Design

### Has it changed since

- Publish sends Go a `fingerprint` of the text it was built from, and the
  record in `articles.json` keeps it. It is not sent to the portal.
- The fingerprint ignores the `halmos-article` line's value and the kind of
  line endings, so writing the id after the first publish is not an edit.
- The editor compares it with the current text, unsaved edits included.
- **Why not `html_sha256`**, which the contract offers for this *(design
  call)*: the built HTML holds charts and diagrams as drawn, with computed
  styles, so it can differ with no edit, and building it on each edit is
  slow. The cost: a changed image file or `.bib` is not noticed, and the
  dialog says so; and a version published from another Mac cannot be
  compared, and the dialog says nothing about edits.
- A record written before this change has no fingerprint; it is treated the
  same way until the next publish.

### Reading the state

- Opening a document whose frontmatter carries a well-formed id reads this
  Mac's record at once, then asks the portal for the article (§4) once, in
  the background, after the id has stood still for a second *(design call:
  a takedown would otherwise stay unseen until the next publish)*. Opening
  the dialog asks again.
- `Article` writes the status it read into the record, and only the status,
  unless the record has moved on to a newer version.

### The status bar

One button after the file name. The first that applies:

| State | Text |
|---|---|
| The article is taken down | Taken down |
| Unpublished | Unpublished |
| The document is a copy; the original is still there | Copy of a published article |
| The latest version is taken down | Version N taken down |
| A newer version than this Mac's | Newer version published |
| The text differs from what was published | Published version N, edited since |
| Otherwise | Published version N |

Nothing is shown when the document has no id, or when neither the record nor
the portal knows it. Takedowns take the error colour.

### The dialog

- The address, with Copy Link and Open in Browser.
- Where it stands, in a sentence, and whether the text was edited.
- A takedown: what, when, on which grounds, and View the Notice, which
  opens through `OpenPortalURL`.
- The versions, newest first: number, date, "Latest" or "Taken down", and
  the change note.
- Publish New Version…, which opens the Publish dialog. Not offered when the
  whole article is taken down.
- If the portal could not be read, why, under what the record knows.
- Without an id it says the document is not published and offers Publish….

### The change note

- A text field in the Publish dialog, "What changed (optional)", when the
  publish is a new version. At most 500 characters.
- Sent as `change_note` on `PUT` only, trimmed, left out when empty.
- Readers see it in the list of versions, and the dialog says so.

### Tests

- Go: the note on PUT and never on POST; the fingerprint recorded and not
  sent; the record read with no call; a copy; the status written, a newer
  record left alone.
- TS: the fingerprint across an id being written and CRLF; each row of the
  status table; the dialogs; App: the bar after opening, editing and
  publishing.
- By hand: publish, edit, publish with a note, unpublish; and a takedown,
  from the test portal's `/admin` once it has one.
