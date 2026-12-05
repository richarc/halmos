# Word and LaTeX export for any connected account Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Release builds show Account…, Export Word… and Export LaTeX…, with no subscription wording anywhere in them, and the guides and tutorial describe export as free with an account.

**Architecture:** The `nopaid` build tag stops gating menu items and gates only subscriptions, through a renamed constant `subscriptions`. Go decides what reaches the webview: `PortalService` carries the flag, stamps it on every `AccountInfo`, and clears seat and pricing data (in `Account` and in `Export`'s errors) when it is off. The frontend shows the Subscription row and See Plans only from what Go sends.

**Tech Stack:** Go (Wails v3.0.0), Svelte 5 + TypeScript, Vitest, Markdown docs.

**Spec:** `docs/superpowers/specs/2026-12-05-free-export-design.md`

## Global Constraints

- The build tag stays `nopaid`; `wails3 task release` keeps building with it and keeps refusing a binary without it.
- A release build never shows "subscription", "plan", "See Plans", "Open Billing" or a `/pricing` link.
- The button is called **Connect**.
- Bindings in `frontend/bindings/` are regenerated (`wails3 task common:generate:bindings`), never hand-edited.
- Run Go tests as `go test ./. ./internal/...` **and** `go test -tags nopaid ./. ./internal/...`.
- Guides and tutorial text: plain English; export "needs a free Halmos account and an internet connection"; the document is "converted and not kept".
- `hermes` is public: no prices, plans or commercial reasons in any file here.

## Review Focus

1. An `AccountInfo` returned on an early path (no credential, Keychain error, reauth, offline, bad JSON) in a development build must still carry `subscriptions: true`, or the plans alert silently disappears in development — Task 2 tests every path.
2. A `402` reaching a release build (from a portal regression) must show a toast with no button and no subscription wording — Task 2 (Go clears `PricingURL`) and Task 3 (App test with no `pricingURL`).
3. The Account… dialog in a release build for a signed-in account with no seat must show no Subscription row and no See Plans — Task 3.
4. The tutorial served by the portal must not reach a v1.0.0 editor once it mentions Word — Task 4 (`min_editor` 1.1.0, checked by the bundled-tutorial tests).
5. No guide, README section or tutorial file says "subscription" after the change — Task 4 grep step.

---

### Task 1: Menus always offer Account… and Word/LaTeX; the switch is renamed `subscriptions`

**Files:**
- Delete: `paidfeatures_on.go`, `paidfeatures_off.go`, `paidfeatures_test.go`, `paidfeatures_nopaid_test.go`
- Create: `subscriptions_on.go`, `subscriptions_off.go`, `subscriptions_test.go`, `subscriptions_nopaid_test.go`
- Modify: `menu.go` (`installMenu` ~line 46 and 137, `addAppMenu` ~585, `addExportMenu` ~600)
- Modify: `menu_test.go` (calls at ~235, ~258, ~404; replace the two `…WithoutPaidFeatures…` tests at ~604–640)
- Modify: `Taskfile.yml` (~line 218 error text), `.github/workflows/ci.yml` (~line 102 comment), `CLAUDE.md` (the "Paid features are behind one build-time switch" paragraph)

**Interfaces:**
- Produces: `const subscriptions bool` (true without the tag, false with `nopaid`); `addAppMenu(menu *application.Menu, name string, onAccount func(), cmds *commandSet)`; `addExportMenu(menu *application.Menu, emit func(string, ...any), cmds *commandSet)`.

- [ ] **Step 1: Write the failing tests**

`subscriptions_test.go` (`//go:build !nopaid`): `TestSubscriptionsOnByDefault` fails if `!subscriptions`. `subscriptions_nopaid_test.go` (`//go:build nopaid`): `TestSubscriptionsOffWithNopaid` fails if `subscriptions`.

In `menu_test.go`, drop the `paid` argument from every `addAppMenu`/`addExportMenu` call, delete `TestAppMenuWithoutPaidFeaturesHasNoAccount` and `TestExportMenuWithoutPaidFeatures`, and add one test that runs in both builds:

```go
// Account… and Word and LaTeX export are in every build, release builds
// (nopaid) included, and so in the palette.
func TestAccountAndPandocExportInEveryBuild(t *testing.T) {
	testApp()
	menu := application.NewMenu()
	cmds := newCommandSet()
	addAppMenu(menu, "Halmos Editor", func() {}, cmds)
	addExportMenu(menu, func(string, ...any) {}, cmds)
	var labels []string
	for _, c := range commandsOf(cmds) {
		labels = append(labels, c.Label)
	}
	for _, want := range []string{"Account…", "Export Word…", "Export LaTeX…"} {
		if !slices.Contains(labels, want) {
			t.Errorf("%q is not a command; got %q", want, labels)
		}
	}
}
```

- [ ] **Step 2: Run to verify they fail**

Run: `go test -run 'Subscriptions|InEveryBuild|AppMenu|ExportMenu' . ; go test -tags nopaid -run 'Subscriptions|InEveryBuild' .`
Expected: compile failure (`undefined: subscriptions`, too many arguments to `addAppMenu`).

- [ ] **Step 3: Implement**

`git rm` the four `paidfeatures*` files. `subscriptions_on.go` (`//go:build !nopaid`) declares `const subscriptions = true` with the comment: it decides whether the app shows what depends on payment — the Subscription row and See Plans in Account…, and the plans and billing alert for a `402`; off in release builds (`wails3 task release` builds with `nopaid`) until payment ships; on in development builds so that work can be tried; Account… and Word and LaTeX export are in every build. `subscriptions_off.go` (`//go:build nopaid`): `const subscriptions = false`, "See subscriptions_on.go."

`menu.go`: remove the `paid` parameter and its `if` from `addAppMenu` and `addExportMenu` (Export keeps the separator before Word), update both callers in `installMenu`, and the doc comments ("paid is paidFeatures…", "so they are left out without paid").

`Taskfile.yml` error text: `"The release binary was built without the nopaid tag: it would show subscriptions and plans."` CI comment: release builds hide subscriptions (nopaid). `CLAUDE.md`: rewrite the paragraph — the switch is `subscriptions` (`subscriptions_on.go`, or `subscriptions_off.go` under `nopaid`); without it `PortalService` sends no seat or pricing data and the frontend shows no Subscription row, See Plans or billing alert; Account… and Word/LaTeX export are in every build; `release` builds with `nopaid` until payment ships and refuses a binary without it; test both tags.

- [ ] **Step 4: Run to verify they pass**

Run: `go test ./. ./internal/... && go test -tags nopaid ./. ./internal/... && go build -o /dev/null .`
Expected: all `ok`. (`grep -rn paidFeatures --include='*.go' .` prints nothing.)

- [ ] **Step 5: Commit**

```bash
git add -A subscriptions_*.go paidfeatures_*.go menu.go menu_test.go Taskfile.yml .github/workflows/ci.yml CLAUDE.md
git commit -m "menu: Account… and Word and LaTeX export in every build; nopaid hides only subscriptions"
```

---

### Task 2: PortalService sends subscription data only when subscriptions are on

**Files:**
- Modify: `portalservice.go` (`PortalService` struct, `newPortalServiceWith` ~line 60, `AccountInfo` ~70, `Account` ~101, `Export` ~347)
- Test: `portalservice_test.go`
- Regenerate: `frontend/bindings/hermes/models.ts`

**Interfaces:**
- Consumes: `const subscriptions` (Task 1).
- Produces: `PortalService.subscriptions bool` (set from the constant in `newPortalServiceWith`; tests set it directly); `AccountInfo.Subscriptions bool` with json tag `"subscriptions"`, so the TS model gains `subscriptions: boolean`; with it false, `AccountInfo` has empty `SeatSource`, `SeatStatus`, `PricingURL`, and an `Export` error has empty `PricingURL`.

- [ ] **Step 1: Write the failing tests**

In `portalservice_test.go`:

- `TestServiceAccountCarriesSubscriptionsOnEveryPath`: for `subscriptions` true and false, set `s.subscriptions` and check `Account().Subscriptions` equals it on each path — no credential (`newFakePortal(t, nil)` with `&memoryStore{}`), reauth (`/token` 400 `invalid_grant`), a `/me` 500 (signed in with an error), `/me` returning `not json`, and a good `/me`. Also `auth == nil` (`&PortalService{subscriptions: v}`).
- `TestServiceAccountWithoutSubscriptionsSendsNoSeat`: the good `/me` from `TestServiceAccountMe` with `s.subscriptions = false` returns `SeatSource == ""`, `SeatStatus == ""`, `PricingURL == ""`, and still `Email == "c@x.com"`, `Organisation == "Acme"`, `DeviceName == "Mac · ABCD"`.
- `TestServiceExportWithoutSubscriptionsDropsPricingURL`: `/services/convert` answers `402` `{"error":"no_seat","error_description":"x","pricing_url":"https://example.com/pricing"}`; with `s.subscriptions = false` the returned error has `Code == "no_seat"` and `PricingURL == ""`; with true, `PricingURL == "https://example.com/pricing"`.
- `TestServiceAccountMe`: its `want` gains `Subscriptions: true` (the test service is built with the constant, which is true without the tag); under `nopaid` it must set `s.subscriptions = true` first, so set it explicitly in the test.

- [ ] **Step 2: Run to verify they fail**

Run: `go test -run 'TestServiceAccount|TestServiceExportWithoutSubscriptions' .`
Expected: compile failure, `s.subscriptions undefined`.

- [ ] **Step 3: Implement**

Add `subscriptions bool` to `PortalService`, set to the constant in `newPortalServiceWith`. Add `Subscriptions bool \`json:"subscriptions"\`` to `AccountInfo` (comment: whether this build shows subscriptions; without them the seat and pricing fields are empty). Rename the current body of `Account` to `account() AccountInfo` and make `Account` return `s.forBuild(s.account())`, where `forBuild(info AccountInfo) AccountInfo` sets `Subscriptions` and, when false, clears the three fields. In `Export`, before returning a non-nil `*PortalError`, clear its `PricingURL` when `!s.subscriptions` (one place: wrap the existing body the same way, `export` + `Export`).

Run `wails3 task common:generate:bindings`.

- [ ] **Step 4: Run to verify they pass**

Run: `go test ./. ./internal/... && go test -tags nopaid ./. ./internal/...`
Expected: all `ok`. `grep -n subscriptions frontend/bindings/hermes/models.ts` shows the new field.

- [ ] **Step 5: Commit**

```bash
git add portalservice.go portalservice_test.go frontend/bindings
git commit -m "portal: send seat and pricing data only when subscriptions are on"
```

---

### Task 3: The frontend shows no subscription wording without subscriptions

**Files:**
- Modify: `frontend/src/AccountDialog.svelte`, `frontend/src/ConnectDialog.svelte`, `frontend/src/lib/portalMessages.ts`, `frontend/src/App.svelte` (comment in `exportPandoc` ~line 918), `frontend/src/lib/exportRequest.ts` (header comment)
- Create: `frontend/src/AccountDialog.svelte.test.ts`, `frontend/src/ConnectDialog.svelte.test.ts`
- Test: `frontend/src/lib/portalMessages.test.ts`, `frontend/src/App.test.ts`

**Interfaces:**
- Consumes: `AccountInfo.subscriptions: boolean` (Task 2); with it false, `seatSource`/`pricingURL` arrive empty and a `PortalError.pricingURL` arrives empty.
- Produces: nothing later tasks use.

`handlePortalError` already opens the plans alert only when `err.pricingURL` is set, so with Task 2 it needs no change: a release build gets a toast. *(Plan call: this carries out the design's §4 rule — alert only with subscriptions — through what Go sends, with no extra frontend state.)*

- [ ] **Step 1: Write the failing tests**

`portalMessages.test.ts`:
- replace "offers plans for a missing or inactive subscription": `no_seat` and `subscription_inactive` give `{ text: "This account can't use that service yet.", action: 'pricing' }`;
- replace "sends a failed payment to billing": `past_due` gives `{ text: "This account's payment needs attention on halmoseditor.com.", action: 'billing' }`;
- add "never mentions a subscription": for every code in `['no_seat','subscription_inactive','past_due','reauth','signed_out','rate_limited','busy','service_unavailable','network','misconfigured','keychain','write_failed','conversion_failed','invalid_request','payload_too_large','unknown']`, `messageFor(err(code), 'docx').text` does not match `/subscription|plan\b/i`.

`AccountDialog.svelte.test.ts` (jsdom, `mount`/`unmount`/`flushSync` as in `GettingStarted.svelte.test.ts`; Dialog renders into `document.body`):
- signed in, `subscriptions: true`, `seatSource: ''`, `pricingURL: 'https://x/pricing'`: the text contains "Subscription" and "No subscription", and a "See Plans" button exists;
- signed in, `subscriptions: false`, `seatSource: ''`, `pricingURL: ''`: `document.body.textContent` does not match `/subscription/i`, no "See Plans" button, and "Signed in as" and "This Mac" are shown;
- signed out: the text contains "Not connected. Word and LaTeX export use a free Halmos account." and a "Connect" button.

`ConnectDialog.svelte.test.ts`, state `{ kind: 'ask' }`:
- `purpose: 'docx'`: text contains "Export to Word uses a free Halmos account. Connect this Mac?" and "The document is converted on halmoseditor.com and not kept.";
- `purpose: 'latex'`: "Export to LaTeX uses a free Halmos account. Connect this Mac?";
- `purpose: null`: "Connect this Mac to your Halmos account?" and **not** "not kept".

`App.test.ts`:
- `SIGNED_IN` gains `subscriptions: true`;
- "offers plans on no_seat" expects the new text `"This account can't use that service yet."`;
- add "toasts a 402 with no pricing URL and opens no alert": `PortalService.Export` resolves `{ status: 402, code: 'no_seat' }` (no `pricingURL`); after `menu:export-pandoc`, `dialog(target, 'Halmos subscription')` stays null and the toast text is "This account can't use that service yet." (use the file's existing toast helper).

- [ ] **Step 2: Run to verify they fail**

Run: `cd frontend && npx vitest run src/lib/portalMessages.test.ts src/AccountDialog.svelte.test.ts src/ConnectDialog.svelte.test.ts src/App.test.ts`
Expected: FAIL on the new texts and the subscriptions-off dialog.

- [ ] **Step 3: Implement**

- `portalMessages.ts`: the two new texts above, actions unchanged.
- `AccountDialog.svelte`: the Subscription row needs `account.subscriptions && !problem`; See Plans needs `account.subscriptions` as well as its current conditions; signed-out text as above.
- `ConnectDialog.svelte`: the two export intros say "a free Halmos account"; in the `ask` state, when `purpose` is set, a second `dialog-hint` paragraph "The document is converted on halmoseditor.com and not kept."
- Comments: `App.svelte` `exportPandoc` and `exportRequest.ts` — "charged to the person's seat" becomes "counted against the person's limits".

- [ ] **Step 4: Run to verify they pass**

Run: `cd frontend && npm test --silent`
Expected: all test files pass.

- [ ] **Step 5: Commit**

```bash
git add frontend/src
git commit -m "account: no subscription wording without subscriptions; export asks for a free account"
```

---

### Task 4: Guides, README and tutorial describe free export

**Files:**
- Modify: `docs/getting-started.md` (Export section ~line 459, new section before it), `docs/authoring.md` (~lines 13–15), `README.md` ("Exporting to Word and LaTeX", ~line 427), `docs/tutorial/getting-started.md` (Next steps ~line 216), `docs/tutorial/tutorial.json`
- Test: existing `TestBundledTutorialIsValid` (Go) and `frontend/src/lib/tutorialContent.test.ts`

**Interfaces:** none.

- [ ] **Step 1: Edit the guide**

`docs/getting-started.md`: replace the paragraph "Word and LaTeX export come with Halmos accounts, which are not open yet … which account this Mac is connected to." with: **Export → Export Word…** and **Export → Export LaTeX…** convert the document with Pandoc on halmoseditor.com, with citations and the reference list in the document's citation style. They need a free Halmos account and an internet connection (see Connecting to Halmos). Keep the four bullets after it.

Add, immediately before that rewritten Word and LaTeX paragraph (inside `## 6. Getting the document out`, after the HTML paragraph), a subsection `### Connecting to Halmos` covering: an account is free and is what Word and LaTeX export use; start it with the first Word or LaTeX export, or **Halmos Editor → Account… → Connect**; Halmos shows a code and opens halmoseditor.com, where you sign in or create an account, check the code matches and approve this Mac; a confirmation email follows; **Account…** shows the account and this Mac; **Sign Out** forgets the connection on this Mac, and halmoseditor.com removes the Mac from the account; the sign-in is kept in the macOS Keychain.

- [ ] **Step 2: Edit authoring, README and the tutorial**

- `docs/authoring.md`: delete the paragraph "Where this guide mentions Word and LaTeX export: those come with Halmos accounts in v1.1.0 …" and the blank line after it.
- `README.md` "Exporting to Word and LaTeX": delete the "Not in the released app yet…" paragraph; "They need a Halmos account" becomes "They need a free Halmos account and an internet connection"; "shows the connection and the subscription" becomes "shows the connection".
- `docs/tutorial/getting-started.md` Next steps: `- **Export** makes a PDF or a web page, and, with a free Halmos account, a Word or LaTeX file.`
- `docs/tutorial/tutorial.json`: `"min_editor": "1.1.0"`.

- [ ] **Step 3: Check the wording and the tutorial tests**

Run: `grep -n -i 'subscription\|not open yet\|not in the released app' docs/getting-started.md docs/authoring.md docs/tutorial/*.md README.md`
Expected: no output.

Run: `go test -run TestBundledTutorial . && (cd frontend && npx vitest run src/lib/tutorialContent.test.ts)`
Expected: `ok` and pass. (The `0.16.0` in `tutorialbundle_test.go` and `tutorialclient_test.go` is the app version or a sample manifest, not this file's `min_editor`; leave it.)

- [ ] **Step 4: Commit**

```bash
git add docs/getting-started.md docs/authoring.md README.md docs/tutorial
git commit -m "docs: Word and LaTeX export need a free account; connecting to Halmos"
```

---

### Task 5: Check a release-style build and tick the roadmap

**Files:**
- Modify: `ROADMAP.md` (the v1.1.0 item "Word and LaTeX export for any connected account"), `../ROADMAP.md` (M1.1 row "Word and LaTeX export, free")

- [ ] **Step 1: Run everything**

Run: `go test ./. ./internal/... && go test -tags nopaid ./. ./internal/... && go build -o /dev/null . && (cd frontend && npm test --silent)`
Expected: all pass.

- [ ] **Step 2: Build as a release does, and try it**

Run: `wails3 task darwin:package:universal EXTRA_TAGS=nopaid && go version -m "bin/Halmos Editor.app/Contents/MacOS/Halmos Editor" | grep -- '-tags=.*nopaid'`
Expected: the grep prints the tags line.

Then, by hand in `bin/Halmos Editor.app`: the app menu has Account…; Export has Word… and LaTeX…; ⇧⌘P lists both; Account… for an account with no seat shows no Subscription row or See Plans; Export Word… on a document with a citation and a chart produces a `.docx`; Export LaTeX… produces a `.tex`. Report what was checked; if no test account is available, say so rather than skipping silently.

- [ ] **Step 3: Tick the roadmap item**

In `ROADMAP.md`, with a guarded single-block replacement (assert the old text occurs once; compare `grep -c '^- \['` and `grep '^## '` before and after): `- [ ] **Word and LaTeX export for any connected account.**` becomes `- [x]`; replace "Narrow the `nopaid` tag to the account parts not yet live, which v1.2.0 drops." with "Narrow the `nopaid` tag to subscriptions, which go when payment ships."; append "Done <date>: release builds show Account…, Export Word… and Export LaTeX…; `nopaid` hides only subscriptions (`subscriptions`). Spec and plan `2026-12-05-free-export`."

In `../ROADMAP.md`'s M1.1 row "Word and LaTeX export, free", "showing it in release builds not started" becomes "showing it in release builds done on `main` <date>, not released". Run `../bin/check-roadmaps`; expected `ok`.

- [ ] **Step 4: Commit (editor repository only)**

```bash
git add ROADMAP.md
git commit -m "roadmap: tick Word and LaTeX export for any connected account"
```

The product repository's change is left uncommitted for the user, unless they ask.
