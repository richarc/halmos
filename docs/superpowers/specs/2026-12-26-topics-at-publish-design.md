# Topics and keywords at publish time

Serves the roadmap item "Topics at publish time" (v1.3.0). Approved
2026-12-26. Contract: the portal's `docs/api/publish.md` §1, §4 and §6.

## Goals

1. The author can list an article under up to 3 topics from the site's list.
2. The author can give up to 10 keywords of their own.
3. A new version keeps the article's topics unless the author changes them.

## Topics

- Chosen in the Publish dialog, under Details, and not written into the
  document. They are optional.
- The list comes from `GET /topics` each time the dialog opens. The editor
  ships no list of its own, because names, groups and order can change.
- For a document that is already published, the article's topics are read
  from the portal and are selected when the dialog opens. The portal's
  answer is used rather than this Mac's record: another Mac may have
  published since.
- A version sent without topics has none. So while the article's topics are
  loading, or could not be loaded, Publish is disabled for a new version.
  The dialog says why and offers Try Again.
- A new article has no topics to lose, so a list that does not load does not
  stop it.
- A portal that answers 404 to `GET /topics` does not know topics. The row
  is not shown and publishing works as before.
- An article the portal does not know (404) has no topics to keep. Publish
  stays available, and its answer offers a new article, as before.
- A sign-in that has ended offers Connect, as a publish does.
- At 3 topics the rest are disabled, with a line saying so above the list.
  Each chosen topic has Remove beside it, because a search can hide its box.
- "Suggest a topic…" opens the list's `suggest_url` through
  `OpenPortalURL`, which keeps to the portal's origin.

## Keywords

- A frontmatter key, `keywords:`, which is Pandoc's name for it: a list, or
  one line separated by commas. The dialog shows them with a link to the
  line, as it does the title.
- Spaces are tidied and empty entries dropped before they are shown, so what
  is shown is what is sent.
- More than 10, one over 60 characters, or two that differ only in capitals
  are errors, with the line. They stop Publish.
- A change to them counts as an edit since publishing, because they are in
  the document's text. A change of topics alone does not.

## Not included

- Topics in the frontmatter.
- The topics of a published article in Article Status….
- Suggesting topics or keywords from the text.

## Parts

- `publishservice.go`: `PublishTopics(articleID)` answers the list, the
  suggest address and the article's current topics in one result, or one
  error. `PublishMetadata` gains `topics` and `keywords`.
- `lib/frontmatter.ts` reads `keywords`; `lib/articleDetails.ts` checks it.
- `TopicPicker.svelte` draws the row; `lib/topics.ts` holds the filter.
- `PublishDialog.svelte` loads the topics and passes the choice to Publish.
