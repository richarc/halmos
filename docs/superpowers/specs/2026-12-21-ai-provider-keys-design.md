# API keys for AI providers

Roadmap: v1.3.0, "API keys for AI providers" (added 2026-12-13). Written
2026-12-21 from a conversation with Craig, who approved the screens. Calls
made here that he has not been asked about are marked *(design call)*.

## Intent

The chart and table builders work without AI and stay that way. A user who
wants AI help turns it on from inside the builder, with their own API key,
and can make it the default. This design covers the key, the switch and the
default. What AI does inside a builder is designed with each AI feature.

## Goals

1. From Insert chart, a user with no key can enter one and be back in the
   builder with AI mode on, their pasted data untouched.
2. After that, one click turns AI mode on or off.
3. The key can be replaced or removed at any time.
4. The key is stored only in the Keychain and sent only to its provider.

## Non-goals

- The AI controls and prompts, and any call other than the key check.
- More than one key at a time. The roadmap said "one or more"; Craig chose
  one, to start simple.
- Choosing a model. Halmos picks one per provider.
- AI help for tables, which needs a roadmap item of its own.

## Anti-goals

- **A button that turns on nothing.** See "Release".
- **Losing a working key.** A new key replaces the old one only after it
  has been accepted and saved.
- **Nagging.** With no key the builder has one quiet button and no message.
- **Showing or logging a key**, or any part of one.

## The screens

They follow the Halmos Design System. Its Dialog page has the rule for a
button beside the title, added for this design.

### The button

At the right of the builder's title, in Insert and Edit alike
*(design call: Edit)*.

| State | Button |
|---|---|
| No key stored | `Enable AI Mode…`, opens the key dialog |
| Key stored | `AI Mode`, a toggle: `aria-pressed`, `border` fill when on |

The toggle changes this opening of the builder only, never the default
*(design call)*. The default applies to Insert, as its wording says; Edit
always opens with AI mode off *(design call: opening an existing chart should
not look different until the user asks for it)*. Turning AI mode off hides the AI controls and changes
nothing the user has entered.

### Enable AI mode (the key dialog)

Opens over the builder.

- "AI mode uses your own API key. The provider bills you for what you use."
- **Provider**: Anthropic, OpenAI, Google Gemini. Anthropic is first and
  selected.
- **API key**: a password field, with spell checking and autofill off.
- **Get a key from Anthropic**: opens the provider's key page in the browser.
- "The key is kept in the Keychain on this Mac and sent only to Anthropic.
  When you use AI mode, your request and the data in the builder are sent to
  Anthropic."
- Footer: Cancel, **Check and Save**.

The provider's name in the link and the text follows the choice. Changing
provider clears the key field and any error *(design call)*. Check and Save
is disabled while the field is empty.

While checking, the fields and Check and Save are disabled and the button
reads "Checking…". Cancel and Esc stop the check, and a key whose check was
cancelled is never saved, even if the answer arrives later.

### Use AI mode by default?

Shown when a key is accepted from a builder and the question has not been
answered before.

- "Insert chart and Insert table can open in AI mode from now on."
- "You can switch AI mode on or off in either window at any time."
- Footer: **Just This Time** at the left, **Always Use AI Mode** as primary.

Esc means Just This Time. Either answer returns to the builder with AI mode
on. The text names only the builders that have AI help in that release. A key
accepted from a feature outside the builders returns to that feature, without
this question.

### AI mode (changing the key)

Halmos Editor menu → AI Mode…, under Account…, and in the command palette.
It opens over a builder, so a key can be changed without losing the work in
it, and does nothing while any other dialog is open *(design call)*.

- **Provider**, and "Saved in the Keychain" with **Replace**.
- A checkbox for the default: "Open Insert chart and Insert table in AI
  mode". It is saved at once and names only the builders that have AI help.
  While no builder has AI help it is not shown.
- Footer: **Remove Key** at the left, **Done** as primary.

Replace, or choosing another provider, shows an empty key field with Cancel
and Check and Save. Cancel goes back to the stored key and provider.

Remove Key acts without a second question *(design call: the user can paste
the key again)*. It deletes the key, resets the default to not asked, and
closes the dialog; a builder underneath goes back to `Enable AI Mode…`, its
work kept. The key still exists at the provider, so a toast says
"Key removed from this Mac. To cancel it, delete it at Anthropic."

With no key stored, the menu item opens the key dialog. Once the key is
accepted this dialog follows, not the question about the default, because the
checkbox is here. The default is then recorded as answered, but only if the
checkbox was shown: otherwise it stays not asked, so the question still comes
when a builder first has AI help.

## Checking a key

Go asks the provider for its list of models. This generates nothing.

| Provider | Request | Key header |
|---|---|---|
| Anthropic | `GET https://api.anthropic.com/v1/models` | `x-api-key`, with `anthropic-version: 2026-10-21` |
| OpenAI | `GET https://api.openai.com/v1/models` | `Authorization: Bearer` |
| Google Gemini | `GET https://generativelanguage.googleapis.com/v1beta/models` | `x-goog-api-key` |

Checked in the providers' documentation on 2026-12-21, except that Google's
page for this request does not name its header; `x-goog-api-key` is from its
API key page. Try all three with real keys before building the dialog.

Spaces and line breaks around a pasted key are trimmed. A key with a space or
a non-ASCII character inside is refused without a request.

| Answer | Result | Message |
|---|---|---|
| 200 | Saved | – |
| 401; from Google also 400 | Refused | "Anthropic did not accept this key. Check that you copied all of it." |
| 403; from Anthropic also 400 | Not usable | "This key does not have permission to be used here. Check its settings at Anthropic." |
| 402 | No credit | "Anthropic reports a billing problem with this account. Check it at Anthropic, then try again." |
| 429, 5xx | Busy | "Anthropic could not check the key just now. Try again in a minute." |
| No connection, or 15 s passed | Unreachable | "Could not reach Anthropic. Check your connection, then try again." |
| Anything else | Busy | as above |

Only a 200 saves the key. Every failure keeps what was typed. Three
providers need an extra sentence:

- **Google, refused:** "A new key can take a minute to start working."
  Google documents this delay.
- **OpenAI, refused:** "A restricted key must be allowed to list models."
  OpenAI answers 401 for a missing permission as well as for a wrong key.
- **Anthropic, not usable:** "Use a key made for one workspace." A key made
  for a whole organization must name a workspace in every request, which
  Halmos does not ask for. The documentation does not give the status for
  this case; confirm it with such a key.

A 200 shows that the key is real, not that the account has credit. An AI
feature still has to handle being refused.

The provider's own error text is never shown or logged, because it can repeat
part of the key.

## When a stored key stops working

An AI feature whose request gets a 401 opens the key dialog, with the
provider selected and the "did not accept this key" message showing. Only a
401 does this: on a real request a 400 or 403 can have other causes, such as
a spending limit, so each AI feature words those itself and does not share
the table above.

The stored key stays until it is replaced or removed. Cancel returns to the
builder with AI mode off; everything else still works. Until the key is
replaced or Halmos restarts, turning AI mode on opens the key dialog again
instead of sending another request that would fail.

## Storage and code

- **Keychain:** one item, service `com.qxquantum.hermes.ai`, account `key`,
  holding the provider and key as JSON. One item means that switching
  provider is a single update, so there is never a moment with two keys or
  none. It uses the C functions in `keychain_darwin.go`. The portal's
  `credentialStore` is typed for its sign-in and is not changed.
- **Go service**, a new one beside `PortalService`: read the state (provider,
  and whether there is a key), check and save, remove, open the key page.
  **No method returns the key.** It passes from the webview to Go once, when
  it is saved; the field is cleared when the dialog closes. The AI features
  read it in Go.
- **Requests** go from Go, to fixed addresses, with redirects refused and the
  answer's size limited, as `portalClient` does.
- **Setting:** `aiMode` in `Settings`: `unasked` (the default), `on`, `off`,
  shaped like `updateCheck`. `on` with no key counts as off.
- **Key pages:** `https://platform.claude.com/keys/api-keys`,
  `https://platform.openai.com/settings/organization/api-keys`,
  `https://aistudio.google.com/apikey`. Fixed in Go.
- **Models:** one name per provider in one table in Go, filled in by the first
  AI feature.
- **`Dialog.svelte`** gains an optional slot beside the title.
- **`App.svelte`** owns the new dialogs, as it does the others, and adds them
  to `dialogOpen`. If a quit or close arrives while one of them is over a
  builder, "Discard the chart?" still comes first, and Discard closes both.

### Keychain failures

- **Saving fails:** "Could not save the key in the Keychain." What was typed
  stays, and an older key is untouched.
- **Reading fails:** the button is `Enable AI Mode…` and the key dialog says
  "Could not read the key from the Keychain. Enter it again."
- **Removing fails:** the dialog stays open and says so.

## Release

The button and the menu item ship in the same release as the first AI
feature that uses them, and each builder gets its button only when it has AI
help. Until then the code can be merged but not shown. "Prompt-injection
safety" ships with it too, as the roadmap says.

"LaTeX from a prompt" uses the same key and key dialog, but not the switch or
the default, which belong to the builders.

## Tests

- **Go:** each row of both tables, per provider, against a test server; the
  key goes only in its header, never in the address, an error or a log;
  redirects refused; a cancelled check saves nothing; a failed check or save
  leaves the old key; the setting's three values. The Keychain round trip is
  skipped on CI, as the portal's is.
- **Frontend:** the button in each state; pasted data kept through the whole
  flow; the question asked once, and again after Remove Key; Cancel and Esc
  close only the top dialog; Edit opening with AI mode off; the menu item over
  a builder; the checkbox hidden while no builder has AI help; changing provider and cancelling; each message.
- **By hand:** a real key from each provider, a wrong one, no network, a quit
  with the key dialog open, and all three themes.

## Left to the builder

Names of the service, its methods and the components; how a check is
cancelled; how the code stays hidden until release.
