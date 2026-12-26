# Publishing an article

File → Publish… puts the open document on Halmos Pub as a public article.
The page looks like the preview. Publish again and the new text becomes a
new version at the same address.

Publish…, Article Status… and Unpublish… are at the end of the File menu
and in the command palette. They have no keyboard shortcut. Publish… is
also in the toolbar.

---

## Before you start

- **Connect a Halmos account.** Publishing needs one. If the Mac is not
  connected, Halmos asks you to connect it (Account… in the Halmos Editor
  menu, or Connect when prompted).
- **Save the document.** Publish reads the saved file's name and location,
  so an untitled document has to be saved first.
- **Choose a handle.** The handle is the name in your article's address.
  Choose it once, on the page Halmos opens when it is missing. It is 3 to
  30 characters of a to z, 0 to 9 and hyphens, with at least one letter. You can
  change it until your first publish. After that it is fixed.
- **Accept the publishing terms.** If they are not accepted, or have
  changed, Halmos opens the page where you read and accept them.

## The Publish dialog

File → Publish… builds the article from the preview and opens the Publish
dialog. It shows two things: the details the page will carry, and a list
of checks.

The dialog stays open beside the document. You can fix a problem in the
editor while it is open, and the dialog rebuilds as you type. Click a
check, or the line number beside a detail, and the editor goes to that
line.

### Details

Each detail comes from the frontmatter. The dialog shows what will be
sent, and where it came from. See [Writing documents for
Halmos](authoring.md#frontmatter-exactly-fourteen-keys) for the keys.

| Detail | Comes from |
|---|---|
| Title | `title` |
| Authors | `author`: names, or entries with a `name` and optionally an `orcid` |
| Abstract | `abstract` (optional) |
| Keywords | `keywords` (optional): a list, or one line separated by commas |
| Topics | The dialog's list (optional) |
| Licence | `licence` (or `license`), or the dialog's picker |
| Language | `lang`; `en` when you do not set it |

Two things are left out on purpose:

- **Dates.** The `date` in the frontmatter is not sent. The page shows the
  day you published.
- **Affiliations.** An author's `affiliation` is not shown on the article
  page yet. The dialog says so beside it.

### Licence

Every article needs a licence, and Halmos does not choose one for you.

- If the frontmatter has a `licence:` line with one of the names below, the
  dialog shows it as set in the document.
- Otherwise the dialog shows a list. Nothing is selected on a first
  publish; pick one. For later versions, the licence the last version used
  is selected. Your choice is not written into the document.

Each choice has a link to the licence's own page.

| Licence | What it means |
|---|---|
| CC BY 4.0 (`CC-BY-4.0`) | Anyone may share and adapt it, with credit. |
| CC BY-SA 4.0 (`CC-BY-SA-4.0`) | Anyone may share and adapt it, with credit, under the same licence. |
| CC BY-NC 4.0 (`CC-BY-NC-4.0`) | Anyone may share and adapt it, with credit, but not commercially. |
| CC BY-NC-SA 4.0 (`CC-BY-NC-SA-4.0`) | Anyone may share and adapt it, with credit, not commercially, under the same licence. |
| CC BY-ND 4.0 (`CC-BY-ND-4.0`) | Anyone may share it unchanged, with credit. |
| CC BY-NC-ND 4.0 (`CC-BY-NC-ND-4.0`) | Anyone may share it unchanged, with credit, but not commercially. |
| CC0 1.0 (`CC0-1.0`) | No rights reserved: anyone may use it for any purpose. |
| All rights reserved (`all-rights-reserved`) | Readers may read it; anything more needs your permission. |

A `licence:` value that is not in this list is an error.

### Topics and keywords

Both help readers find the article, and neither is required.

**Topics** come from the list Halmos Pub keeps. Each topic has a page that
lists its articles. Open **Choose up to 3 topics** in the dialog, type to
narrow the list, and tick the ones that fit. If none does, choose none.
With 3 chosen, use **Remove** beside one to choose another.
**Suggest a topic…** opens the community page, where you can ask for one
that is missing.

Your choice is not written into the document. When you publish a new
version, the topics the article has now are already ticked. Clear them all
and the new version has none. If the topics cannot be loaded, a new version
waits until they can, so it does not lose them by accident. A first publish
does not wait.

**Keywords** are your own words, from the frontmatter:

```markdown
keywords: [surface code, logical readout]
```

There can be up to 10, of 60 characters or fewer each. They show on the
article and have no page of their own.

### Contents list

If the document has a contents list (`toc: true`), the dialog shows
**Include the contents list**. The article page draws an outline of its own,
so you may not want both. Clear the box to leave the list out of the article.
The document and its preview do not change, and Halmos remembers the choice
for the next publish.

### Checks

Checks find what would look wrong on the page, or what Halmos Pub would
refuse.

**Errors** stop Publish until you fix them:

- the document is not saved
- no title, no author, or no licence
- a `licence:` or `lang:` value that is not valid, or an ORCID that is not
  valid
- more than 10 keywords, one that is too long, or the same one twice
- an image that is too large, cannot be read, or is not a type that can be
  published
- an article over the size limits shown in the check

**Warnings** do not stop Publish. They are grouped by kind:

- citations that are not in the bibliography, or a bibliography that did
  not load
- images that were not found
- images on the web that could not be downloaded
- charts and diagrams that do not draw
- maths that does not typeset
- cross-references with no target, and labels used twice

An ORCID is written in an author entry:

```markdown
author:
  - name: Ada Lovelace
    orcid: 0000-0002-1825-0097
```

Both the bare form and the `https://orcid.org/…` form work.

## What the page shows

The page is the preview's sheet, without the title block, which the page
draws itself from the details. Images beside the document are sent with
it. Images on the web are downloaded when you publish and sent with it
too, because Halmos Pub shows only images it holds; one that cannot be
downloaded is listed in the check. Charts and diagrams are sent as drawn.

Halmos Pub cleans the page and removes anything that could run code or
that its pages do not allow. If that removes something, the dialog tells
you how many parts, and says the page differs from the preview.

When Publish succeeds the dialog shows the address, with Copy Link and
Open in Browser.

## The article's address

Pages are at halmos.pub, under your handle. The address stays the same for
the life of the article.

## Versions

Each publish after the first is a new version at the same address.
Readers see the latest version.

When you publish a new version, **What changed** in the Publish dialog takes
a short note, up to 500 characters. It is optional. Readers see it in the
article's list of versions.

If the same article was published from another Mac since this one last
did, Halmos says so and offers to publish as the next version.

## Article status

When a document has been published, the status bar says so beside the file
name:

| Status bar | Meaning |
|---|---|
| Published version 2 | The text is as you published it, or Halmos cannot tell |
| Published version 2, edited since | The text has changed since you published it from this Mac |
| Newer version published | Another Mac has published a later version |
| Copy of a published article | The file is a copy; the published original is elsewhere |
| Unpublished | You withdrew the article |
| Taken down, or Version 2 taken down | Halmos Pub removed the article, or its latest version |

Click it, or choose File → Article Status…, for the address, every version
with its date and note, and the reason for a takedown with a link to the
notice.

"Edited since" compares the document's text only. It does not notice a
changed image file, bibliography or choice of topics. It also cannot compare with a version
published from another Mac.

When you open a published document, Halmos asks Halmos Pub for the article's
state, using your connected account. It sends the article's id and none of
the document's text. If you are offline or not connected, the status bar
shows what this Mac last knew.

## My articles

Account… in the Halmos Editor menu lists every article on the connected
account under **My articles**, the latest update first. Each one shows its
address, its version and date, or that it was unpublished or taken down.
**View Profile** opens your page on Halmos Pub, once you have published
something.

Under each article is its document on this Mac:

| Line | Meaning |
|---|---|
| paper.md: not edited since version 2 | The text is as you published it |
| paper.md: edited since version 2 | The text has changed since |
| paper.md: version 3 was published from another Mac | This Mac cannot compare with that version |
| Its document is no longer at … | The file was moved, renamed or deleted, or no longer has its halmos-article line |
| This Mac has no record of its document | It was published from another Mac |

**Open Document** opens the file, and asks about unsaved changes in the one
you have open first. If a file was moved or renamed, open it from its new
place. After its next publish, the list finds it there.

"Edited" is the same comparison as in the status bar. The list sends Halmos
Pub nothing about your documents.

## The halmos-article line

After the first publish, Halmos adds a line to the frontmatter and saves
the document:

```markdown
halmos-article: art_…
```

**Keep it.** It is what links this file to its article. With it, you can
rename or move the file and the next publish is still a new version of
the same article. Without it, the next publish would make a second
article.

If you copy a published document, the copy carries the line too. Halmos
notices that the original is elsewhere and asks before publishing. You can
publish the copy as a new version of the original article, or as a new
article.

If the line names an article that is not on the connected account, Halmos
says so. Most likely the Mac is connected to a different account, or the
document came from someone else. You can publish it as a new article.

## Unpublishing

File → Unpublish… withdraws the article, after you confirm. The address
then says "Removed by its author".

Publish the document again and the article comes back at the same address.

Halmos Pub can also take an article down itself. Such an article cannot
gain new versions. The dialog links the notice that explains why.
