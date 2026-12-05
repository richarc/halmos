# Word and LaTeX export for any connected account

Roadmap: v1.1.0, "Word and LaTeX export for any connected account"
(added 2026-11-01). Written 2026-12-05 from the roadmap note, without a
question round; the calls made here that the note does not make are marked
*(design call)*.

## Intent

Word and LaTeX export are built and work in development builds (v1.1.0's
"Export to DOCX and LaTeX", done 2026-10-20). Release builds hide them,
together with Account…, behind the `nopaid` build tag, because they used to
need a paid subscription. The portal now converts for any connected device,
with or without a subscription (deployed 2026-12-05; contract
`hermesportal/docs/api/device-flow.md`, "Conversion is free"). This item makes
release builds show Export Word…, Export LaTeX… and Account…, keeps
subscription wording out of them, and brings the guides and the tutorial in
line: export needs a free Halmos account and an internet connection, and the
document is converted and not kept.

## Goals

1. A release build (`wails3 task release`, still built with `nopaid`) shows
   **Account…** in the app menu and **Export Word…** and **Export LaTeX…** in
   the Export menu and the command palette.
2. A release build never mentions a subscription, plan, seat, pricing or
   billing: not in Account…, not in an export error.
3. The `nopaid` tag keeps one meaning: it hides the parts of the account that
   depend on payment. Those are the Subscription row and See Plans in
   Account…, and the See Plans / Open Billing alert for a `402`.
4. The guides, README and the Getting Started tutorial describe export as it
   is in v1.1.0, and the guide gains a section on connecting.

## Non-goals

- Running Pandoc on the Mac. It stays on the server. Bundling it would mean
  porting the portal's conversion to Go, signing and shipping Pandoc and
  pandoc-crossref for each platform, and releasing the editor for every
  conversion fix. Reconsider if users ask for offline export.
- Anything about payment: the pricing page, seats, billing. Payment is in
  "Later" in the product roadmap (moved 2026-12-04).
- Changing the export itself: the request, the conversion, error handling
  other than the subscription cases, or the LaTeX output (a separate M1.1
  portal item).
- Social login, auto-update, or the v1.1.0 release itself.
- Changing the connect flow (device pairing). Only its wording changes.

## Anti-goals

- A release build that says "subscription", "plan" or "See Plans", or links
  to `/pricing`. The pricing page is not deployed, so the link would lead
  nowhere.
- A v1.0.0 editor being told it can export to Word. The tutorial and the
  guides on the site reach editors that cannot.
- A v1.1.0 editor released before the portal serves conversion to accounts
  with no seat. It already does, but the production check is still open
  (below).

## Current state

- `paidfeatures_on.go` / `paidfeatures_off.go`: `const paidFeatures`, false
  under `nopaid`. `menu.go` passes it to `addAppMenu` (Account…) and
  `addExportMenu` (Word, LaTeX). Nothing else reads it.
- `Taskfile.yml` `release` builds with `EXTRA_TAGS=nopaid` and refuses a
  binary without the tag. Its error text says the tag hides "Account… and
  Word and LaTeX export". CI runs the Go tests both with and without the tag.
- `AccountDialog.svelte` shows a **Subscription** row (`seatLabel`: "No
  subscription", "Personal plan", …) and a **See Plans** button when there is
  no seat and `pricingURL` is set. Signed out, it says "Word and LaTeX export
  use your Halmos account."
- `PortalService.Account` (`portalservice.go`) fills `SeatSource`,
  `SeatStatus` and `PricingURL` (origin + `/pricing`) from `GET /me`.
- `portalMessages.ts` maps `no_seat` and `subscription_inactive` to "Word and
  LaTeX export need a Halmos subscription." (action `pricing`) and
  `past_due` to a payment message (action `billing`). `App.svelte`'s
  `handlePortalError` opens the "Halmos subscription" alert with See Plans or
  Open Billing for those. Conversion no longer answers `402`, but the
  contract keeps the `402` codes for the paid endpoints (DOI lookup,
  reference check), which the editor does not call yet.
- `ConnectDialog.svelte`, asked by an export: "Export to Word uses your
  Halmos account. Connect this Mac?" and "Your browser opens
  halmoseditor.com, where you sign in and approve this Mac."
- Comments in `App.svelte` (`exportPandoc`) and `lib/exportRequest.ts` say a
  refusal is "charged to the person's seat". Since 2026-12-05 the portal
  charges failures to the person.
- Text that says export is not available or needs a subscription:
  `docs/getting-started.md` (Export section, "need a Halmos account with a
  subscription", "not open yet"), `docs/authoring.md` (the note near the top),
  `README.md` ("Exporting to Word and LaTeX": "Not in the released app yet",
  "shows the connection and the subscription").
- The tutorial (`docs/tutorial/getting-started.md`, Next steps) says "Export
  makes a PDF or a web page." The portal serves the tutorial to every editor,
  and `tutorial.json`'s `min_editor` (now `0.16.0`) decides which editors
  take the served copy instead of their own bundled one.

## Design

### 1. The build switch

Rename the idea from "paid features" to "subscriptions" *(design call)*,
since what it gates is the subscription, not the account or export:

- `paidfeatures_on.go` / `paidfeatures_off.go` become `subscriptions_on.go`
  / `subscriptions_off.go` with `const subscriptions`. The tag stays
  `nopaid`: the release task, CI and the binary check already use it, and a
  rename buys nothing.
- The comment says what it gates now: the Subscription row and See Plans in
  Account…, and the plans and billing alert. On in development builds, off
  in release builds until payment ships ("Later" in the product roadmap,
  not v1.2.0 as the roadmap note says; the note is out of date).
- `menu.go`: `addAppMenu` always adds Account…; `addExportMenu` always adds
  the separator, Export Word… and Export LaTeX…. Both lose their `paid`
  parameter.
- `Taskfile.yml`'s error for a binary without the tag says it "would show
  subscriptions and plans". The CI comment changes to match.

### 2. Telling the frontend

The frontend needs to know whether to show subscriptions. Add one field to
`AccountInfo`, `subscriptions bool`, set from the constant in
`PortalService.Account` *(design call: an existing call that Account… and
every export already make, rather than a new binding)*. Regenerate the
bindings.

With `subscriptions` false, `PortalService.Account` also leaves `SeatSource`,
`SeatStatus` and `PricingURL` empty, so nothing about seats reaches the
webview *(design call)*.

`subscriptions` is set on every return path of `Account`, the early ones
included (signed out, refused sign-in, errors), through the helper the Tests
section asks for *(design call)*. Otherwise an early return in a development
build reads as `false` and turns the plans alert off.

### 3. Account…

`AccountDialog.svelte`:

- Show the Subscription row and See Plans only when `account.subscriptions`.
- Signed out: "Not connected. Word and LaTeX export use a free Halmos
  account." *(design call)*, in both builds: an account is free whether or
  not subscriptions exist.

### 4. Export errors

- `handlePortalError` opens the plans or billing alert only when the last
  account read had `subscriptions` true. Otherwise it shows the message as a
  toast with no button.
- The `402` messages stay as they are for development builds. Conversion no
  longer answers `402`, so a release build will not see them; if one arrives,
  the toast reads "Word and LaTeX export need a Halmos subscription.", which
  is wrong. Change the `no_seat` / `subscription_inactive` text to one that
  holds in both builds: "This account can't use that service yet."
  *(design call)*. Keep the `pricing` action for development builds.
- `past_due` gets a text that holds in both builds too: "This account's
  payment needs attention on halmoseditor.com." *(design call)*, keeping the
  `billing` action for development builds. It cannot arrive from
  conversion, but no release-build text may mention a subscription.
- The "Halmos subscription" alert keeps its title; release builds never open
  it.

### 5. Connect wording

`ConnectDialog.svelte`, the `ask` state:

- Export-started: "Export to Word uses a free Halmos account. Connect this
  Mac?" (and LaTeX).
- The hint gains one sentence: "The document is converted on
  halmoseditor.com and not kept." *(design call)*, shown only when an export
  started the connection.
- The button stays **Connect**, matching the site's welcome page.

### 6. Comments

`App.svelte` (`exportPandoc`) and `lib/exportRequest.ts`: "charged to the
person's seat" becomes "counted against the person's limits".

### 7. Guides, README and tutorial

- `docs/getting-started.md`, Export section: drop "not open yet" and the
  subscription. Word and LaTeX export need a free Halmos account and an
  internet connection; the document, the cited part of the bibliography,
  the style and, for Word, its images are sent to halmoseditor.com,
  converted and not kept. Keep the existing bullets on images and raw HTML.
- `docs/getting-started.md` gains a section, **Connecting to Halmos**
  *(design call: placed just before the Export section)*: what an account
  is for (Word and LaTeX export today), that it is free, the first export
  or **Halmos Editor → Account… → Connect** starts it, the browser opens
  halmoseditor.com with a code to match, approve, and the confirmation
  email. Account… shows the account and this Mac; Sign Out forgets the
  connection on this Mac, and the site removes the Mac from the account.
  The sign-in is kept in the macOS Keychain.
- `docs/authoring.md`: remove the note that Word and LaTeX export are not in
  the released app.
- `README.md`, "Exporting to Word and LaTeX": remove "Not in the released
  app yet" and its paragraph; "shows the connection and the subscription"
  becomes "shows the connection"; add "free" and the internet connection.
- Tutorial, Next steps: "**Export** makes a PDF or a web page, and, with a
  free Halmos account, a Word or LaTeX file." Set `tutorial.json`'s
  `min_editor` to `1.1.0`, so v1.0.0 editors keep their bundled tutorial,
  which does not mention it *(design call)*. `TestBundledTutorialIsValid`
  and `lib/tutorialContent.test.ts` must still pass.
- No guide or tutorial text says "subscription" afterwards.

### Ordering with the portal

The guides reach the site through `mix hermes.docs.sync` from a tag, and the
tutorial through the portal's own sync. Both sync from the v1.1.0 tag after
the release, never from `main` before it: the site would otherwise tell
v1.0.0 users about an export they do not have. That is portal work, under
the product roadmap's M1.1 row; this design only says which tag.

## Tests

- Replace `paidfeatures_test.go` and `paidfeatures_nopaid_test.go` with the
  same pair for `subscriptions`.
- `menu_test.go`: the app menu always has Account… second; the Export menu
  always lists PDF, HTML, a separator, Word, LaTeX; the palette lists Word
  and LaTeX. The test that release builds hide them (line ~604) inverts: it
  runs under `nopaid` too and checks they are present.
- `portalservice_test.go`: with `subscriptions` false, `Account` returns no
  seat and no pricing URL; true, as today. Since the constant is fixed per
  build, test the function that fills `AccountInfo` with the flag as an
  argument *(design call)*.
- Frontend: `AccountDialog` hides the row and See Plans when `subscriptions`
  is false; `handlePortalError` (or its extracted decision) toasts instead
  of alerting; `portalMessages.test.ts` for the new `no_seat` text;
  `ConnectDialog` wording; `portalMessages.test.ts` checks no message text
  contains "subscription".
- Run `go test ./. ./internal/...` and `go test -tags nopaid ./.
  ./internal/...`, and the frontend tests.
- By hand, on a release-style build (`wails3 task darwin:package:universal
  EXTRA_TAGS=nopaid`, or `release` with `ALLOW_DIRTY=true`): the menus show
  the three items; Connect from an account with no seat; export to Word and
  to LaTeX; Account… shows no Subscription row.

## Dependencies and open checks

- The product roadmap's M1.1 row still lists "a check on production from an
  account with no seat" for the portal. Do it before releasing v1.1.0; it
  does not block building this.
- Accounts must be creatable from the approval page the editor opens (the
  "Accounts and Connect" row says free accounts arrive with this release).
  Confirm in the portal before release that a person with no account can
  sign up there and approve the Mac.
- With `min_editor` at `1.1.0`, a v1.0.0 user who creates the tutorial sees
  "This is the tutorial that came with Halmos. An update brings the latest."
  That is intended: by then v1.1.0 exists.
- The CLAUDE.md paragraph on paid features changes to describe
  `subscriptions`.
- The roadmap note's "which v1.2.0 drops" is out of date (payment is in
  "Later"); correct it when this item is ticked.

## Left to the builder

- Exact wording of the new guide section, within the points above.
- Whether `handlePortalError`'s decision is extracted for testing or tested
  through `App.test.ts`.
- File order of the commits.
