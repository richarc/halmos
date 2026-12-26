# Describing an equation

Insert → Equation… writes an equation from a description. You name the
equation, say what problem it solves, or spell out its terms, and an AI
model writes the LaTeX. You check it, correct it in words or by hand, and
insert it.

**Halmos checks that an equation can be drawn. It does not check that it is
right.** A model can leave out a term, change a sign or give you a different
equation, and the result will still look correct on the page. Check every
equation against a source you trust before you use it.

---

## Your key

This uses your own API key from Anthropic, OpenAI or Google Gemini. An API
key is a long password that a provider gives you for use in other programs.
The provider bills you for what you use.

The first time you choose Insert → Equation…, Halmos asks for the key:

1. Choose the **Provider**.
2. Click **Get a key from Anthropic** (or your provider's name). The page
   where you make a key opens in your browser.
3. Copy the key, paste it into **API key** and click **Check and Save**.

Halmos checks the key by asking the provider for its list of models. If the
provider accepts it, Halmos saves it in the Keychain on this Mac. The key is
sent only to that provider. It is never written into a document, the
settings file or the AI-use record.

Halmos Editor → AI Mode… shows which provider the key is for. **Replace**
changes the key, and **Remove Key** deletes it from this Mac. To cancel the
key itself, delete it on the provider's site. Halmos holds one key at a
time, and chooses the model.

## Describe it

Put the cursor where the equation should go and choose
**Insert → Equation…**. It is also in the command palette. It has no
keyboard shortcut. In a line of text the equation goes inside the sentence.
On an empty line it goes on lines of its own.

You can also type `$$`, on an empty line or in a line of text. Once a key is
saved, Halmos suggests **Describe an equation…**. Press Tab or click it to
open the window. To write the equation by hand, keep typing: Return still
starts a new line, and Esc hides the suggestion.

Under **Describe the equation**, write any of these:

- a name: "the Black–Scholes equation"
- a problem: "heat flow through a rod that loses heat along its sides"
- the terms: "the time derivative of u equals D times the second derivative
  of u in x, minus k times u"

**Use the preceding paragraph** sends one paragraph of your document with
the description, so that the model can follow your topic and notation. It is
off each time the window opens. When you tick it, **Context: preceding
paragraph** appears. Click that to read the exact text that will be sent. It
is the paragraph the cursor is in, or the nearest one above it in the same
section. A `$$` you typed to open the window is left out. If there is no
paragraph, the box cannot be ticked.

Click **Show Equation**, or press Return. Shift-Return starts a new line in
the box.

## Choose a form

Some descriptions fit more than one equation, for example in one dimension
or in three. Halmos then shows two or three forms, each drawn, with a line
saying what it assumes. Select one and click **Use This Form**. If none
fits, change the text under **Or describe it differently** and click **Show
Equation** again.

Often there is only one form, and you go straight to the next step.

## Check and correct

The window shows the equation, what it is and what it assumes, and what each
symbol means. These words come from the model too. They are there to help you
check, and are not inserted.

**In words.** Write the change under **What should change?** and click
**Update**. For example: "the last term should be negative".

**By hand.** Edit the **LaTeX** box, and the equation follows as you type.
While the text cannot be drawn, Halmos says "This LaTeX cannot be drawn yet"
and you cannot insert it. Halmos also refuses LaTeX that defines commands,
holds links, images, `\verb` or HTML commands, or is over 6,000 characters.
Inside a sentence it also refuses a `$` (write `\$` for a dollar sign), a
`%` comment, and what only works on lines of its own, such as `align` and
`\tag`.
After an edit, the model's explanation is marked "Before your edits",
because it may no longer match.

**The marks.** After an update, Halmos compares the new LaTeX with the
version before it and marks every part that differs. A small mark also shows
where something was removed. Halmos makes this comparison itself and does
not rely on what the model says it changed. If something is marked that you
did not ask to change, look at it closely. The marks are not inserted.

**Back** returns to the version before, then to the forms or the
description. It sends nothing.

## Insert it

**Insert** puts the equation into the document, and one undo removes it.
Where the cursor was decides how it goes in:

- **In a line of text**, it goes in at the cursor as `$…$`, with a space
  where the text would touch it. This works in paragraphs, lists, quotes and
  headings.
- **On an empty line**, it goes in as a `$$` block on lines of its own. It
  also does beside a table, a `$$` block, `[[toc]]` or an image that is alone
  on its line. A block has no number until you refer to it: see [Referring to
  figures, tables and
  equations](authoring.md#referring-to-figures-tables-and-equations).

A `$$` you typed to open the window is replaced.

Nothing is written into the document before you click Insert. If you cancel
after an equation has been shown, Halmos asks "Discard the equation?" first.

## What is sent, and to whom

Requests go from your Mac straight to the provider whose key you saved. They
do not pass through Halmos's servers.

| What | When |
|---|---|
| Your description | Every request |
| Halmos's fixed instructions to the model | Every request |
| Whether the equation goes inside a sentence or on lines of its own | Every request |
| Your key, and Halmos's name and version | Every request |
| The preceding paragraph | Every request, if you ticked the box |
| The current LaTeX, with your edits, the change you ask for, and the corrections before it | When you click Update |
| The LaTeX that Halmos could not use, and the reason | When Halmos asks again (see below) |

Nothing else in the document is sent: not the rest of the text, the title,
the file name or the bibliography. Comments (`<!-- … -->`) and invisible
characters are taken out of the paragraph before you see it and before it is
sent.

If the model's answer cannot be drawn, or Halmos refuses it, for example for
a comment (`%`), invisible characters or a `$` inside a sentence, Halmos asks once more by itself, so one click can make two
requests. It never makes more than two.

Halmos asks OpenAI not to store the request. What any provider keeps, and
for how long, is set by its own terms.

## The AI-use record

Many journals ask authors to say how they used AI. When you insert an
equation, Halmos records it in a file beside the document. For `paper.md`
the file is `paper.ai.json`. If the document has not been saved yet, the
file is written the first time you save it. If you close the document
without saving, there is no record.

Each inserted equation has one entry:

| In the file | What it holds |
|---|---|
| `id` | A random name for the entry |
| `at` | The date and time, in UTC |
| `feature` | `equation` |
| `halmos` | The version of Halmos |
| `provider`, `model` | The provider, and the model Halmos asked for |
| `answeredBy` | The model that the answer names |
| `description` | Your description |
| `corrections` | Your corrections, in order, if there were any |
| `context` | The paragraph, if it was sent |
| `latexGiven` | The LaTeX as the model last gave it |
| `latexInserted` | The LaTeX you inserted, with your edits |
| `section` | The heading it went under, if there is one |
| `fingerprint` | A code worked out from the inserted LaTeX, ignoring spaces |

Forms you did not choose, corrections you went back over, and windows you
cancelled are not recorded.

**It goes where the folder goes.** If you share the folder or keep it in
git, your co-authors get the record too, including your descriptions and any
paragraph that was sent. Halmos does not send it anywhere, and Publish and
the exports leave it out.

**You can edit it.** It is a plain text file, so it is a note of what was
done and not proof. Halmos adds to the file and keeps what is already in it.
Deleting an equation from the document does not delete its entry.

If you rename or move the document while it is open in Halmos, the record
moves with it. Save As copies the record to the new name. If the copy fails,
the new record starts without the earlier entries. Halmos tries again each
time you save, until you quit. If you rename the
document while Halmos does not have it open, rename the record too.

If Halmos cannot write the file, the equation stays in the document and
Halmos says "The equation was inserted, but Halmos could not write
paper.ai.json." This happens, for example, when an edit has left the file
broken. Halmos leaves the file as it is and tries again each time you save,
until you quit. Repair the file, then save the document.

## When it does not work

| Halmos says (with your provider's name) | What to do |
|---|---|
| Anthropic did not accept this key. | Paste the key again, or make a new one. |
| Anthropic accepted this key but refused the request. | If the key is restricted, allow it to generate text on the provider's site, or use another key. |
| The key was changed. Try again. | The request used the key you have since replaced. Ask again. |
| This version of Halmos asks for a model that Anthropic does not offer to this account. | Choose Help → Check for Updates…. |
| Anthropic reports a billing problem with this account. | Check your account on the provider's site. |
| Anthropic is busy. | Try again in a minute. |
| Anthropic could not write this equation: | The model did not know the name, or found no equation in the description. The reason follows. Spell out the terms. |
| Anthropic returned an equation Halmos cannot draw. | Describe it differently, or in smaller parts. |
| Put the cursor in the text to insert an equation. | The cursor is in the frontmatter, in code, in a table, inside another equation, or in part of a link, image or citation. Move it. |
| Another $ in this paragraph would break the equation. | A `$` before the cursor, as in "$5", would pair with the equation's own. Write it as `\$`, then choose Insert → Equation… again. Nothing was sent. |
| Something else in this paragraph, such as a $ sign, would break this equation. | Copy the LaTeX and insert it by hand. Check the paragraph for a stray `$` or backtick. |
| The document changed while this window was open. | Copy the LaTeX and insert it by hand. |

What you typed stays in the window, so you can try again.
