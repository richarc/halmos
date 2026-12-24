# API Keys for AI Providers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A user can turn on AI mode from the chart and table builders with their own API key, make it the default, and replace or remove the key; hidden from released builds until the first AI feature ships.

**Architecture:** A Go service (`AIKeyService`) checks a key with its provider, keeps it in one Keychain item and never returns it. `App.svelte` owns the state and the three dialogs; each builder only shows a button beside its title, through a new slot in `Dialog.svelte`. A build tag, `aimode`, shows the whole thing in development.

**Tech Stack:** Go, cgo (Security.framework), Wails 3.0.0, Svelte 5, TypeScript, Vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-21-ai-provider-keys-design.md`

## Global Constraints

- The key is never returned to the frontend, logged, put in an address or put in an error. A provider's response body is never read.
- Only a 200 saves a key. A failed or cancelled check, or a failed save, leaves the old key.
- Keychain: service `com.qxquantum.hermes.ai`, account `key`, one JSON item.
- Setting `aiMode`: `unasked` (default), `on`, `off`.
- Timeout 15 s. Redirects refused.
- Copy is the spec's, word for word. In the Provider list the names are Anthropic, OpenAI, Google Gemini; in sentences Anthropic, OpenAI, Google.
- Design system: colours only through tokens, chrome spacing only from 2, 4, 8, 12, 16, 20, 24, 32, 48.
- A default build and a `nopaid` build show no AI button and no AI Mode… item.
- This repository is public: nothing about prices or plans.
- Never type or ask for a real API key in a session. Craig runs Task 1 and the real-key checks in Task 8.

## Review Focus

1. A key pasted with a line break, spaces or quotation marks: spaces and breaks are trimmed; a character inside that no key has is refused without a request. (Task 3)
2. Cancel pressed just as the provider answers: nothing is saved after a cancel that came first. (Task 3)
3. Return pressed in the key field: it checks the key once, and never inserts the chart behind. (Task 5)
4. A Keychain item that is locked or holds something unreadable: the app opens, the button says Enable AI Mode…, and entering a key again works. (Tasks 2, 3)
5. The key removed from the menu while a builder has AI mode on: the button returns to Enable AI Mode… and the pasted data stays. (Task 7)

---

### Task 1: Confirm the providers' answers (Craig, by hand)

**Files:**
- Modify: `docs/superpowers/specs/2026-12-21-ai-provider-keys-design.md` ("Checking a key"), only if an answer differs

Craig runs these in his own terminal; the key is read without being shown and does not reach the shell history. Only the status codes are reported back.

- [x] **Step 1:** Run each with a working key, then with a wrong one:

```zsh
read -rs K
curl -s -o /dev/null -w '%{http_code}\n' -H @<(print -r "x-api-key: $K") -H 'anthropic-version: 2026-10-21' https://api.anthropic.com/v1/models
curl -s -o /dev/null -w '%{http_code}\n' -H @<(print -r "Authorization: Bearer $K") https://api.openai.com/v1/models
curl -s -o /dev/null -w '%{http_code}\n' -H @<(print -r "x-goog-api-key: $K") https://generativelanguage.googleapis.com/v1beta/models
unset K
```

Expected: 200 with a working key. With a wrong one 401, or 400 from Google. If Craig has one, an Anthropic key made for a whole organization: 400 or 403.

- [x] **Step 2:** If an answer differs, correct the spec's table and Task 3's test table before starting Task 3. A provider Craig has no key for stays unconfirmed, and Task 8 says so.

Tasks 2 and 4 do not depend on this one.

---

### Task 2: Keychain item and setting

**Files:**
- Modify: `keychain_darwin.go`, `keychain_other.go`, `settings.go`
- Create: `aikeystore.go`
- Test: `aikeystore_test.go`, `keychain_darwin_test.go`, `settings_test.go`

**Interfaces:**
- Produces:
  - `func keychainLoad(service, account string) (data []byte, ok bool, err error)`, `func keychainSave(service, account string, data []byte) error`, `func keychainDelete(service, account string) error`, on every platform
  - `type aiKey struct { Provider, Key string }`, JSON names `provider` and `key`
  - `type aiKeyStore interface { Load() (aiKey, bool, error); Save(aiKey) error; Delete() error }`
  - `func newAIKeyStore(service string) aiKeyStore`, `const aiKeychainService = "com.qxquantum.hermes.ai"`
  - `Settings.AIMode string` (`json:"aiMode"`)

- [ ] **Step 1: Failing tests**
  - `TestAIKeyStoreRoundTrip` (darwin, skipped when `CI` is set, service `com.qxquantum.hermes.ai.test`, cleaned up): empty Load is `false, nil`; save `{anthropic, k1}`, load equals it; save `{openai, k2}`, load gives only that; delete, then Load is `false, nil`; a second delete is no error.
  - `TestAIKeyStoreUnreadableItem` (same conditions): `keychainSave(testService, "key", []byte("not json"))`, then Load returns an error whose text does not contain `not json`, and Save over it works.
  - `TestAIModeSetting`: default `unasked`; `on`, `off` and `unasked` persist in a fresh service; `"sometimes"` reads back `unasked`; a file without the key reads `unasked`.
- [ ] **Step 2: Run** `go test ./. -run 'TestAIKeyStore|TestAIMode|TestKeychain'`. Expected: does not compile, names undefined.
- [ ] **Step 3: Implement.** Move the C calls out of `keychainStore`'s methods into the three helpers and make those methods use them; their behaviour and error texts stay. An Unmarshal error is not wrapped into the AI store's error, since it can quote the item. Off macOS, load finds nothing and save returns `errNoCredentialStore`.
- [ ] **Step 4: Run** the same command. Expected: PASS, the portal's Keychain tests included.
- [ ] **Step 5: Commit** `ai: Keychain item for a provider key, and the aiMode setting`.

---

### Task 3: Checking a key, and the service

**Files:**
- Create: `aiclient.go`, `aikeyservice.go`, `aimode_on.go` (`//go:build aimode`), `aimode_off.go` (`//go:build !aimode`)
- Modify: `main.go` (create and register the service)
- Test: `aiclient_test.go`, `aikeyservice_test.go`

**Interfaces:**
- Consumes: Task 2's store and setting.
- Produces, bound to the frontend:
  - `type AIState struct { Available bool; Builders []string; Provider string; HasKey bool; Problem string }`, JSON names in lower camel case
  - `func (s *AIKeyService) State() AIState`
  - `func (s *AIKeyService) CheckAndSaveKey(provider, key string) string`: `""` when saved, else a code
  - `func (s *AIKeyService) CancelCheck()`
  - `func (s *AIKeyService) RemoveKey() string`
  - `func (s *AIKeyService) OpenKeyPage(provider string) error`
  - Codes: `malformed`, `refused`, `not_usable`, `no_credit`, `busy`, `unreachable`, `cancelled`, `keychain_read`, `keychain_save`, `keychain_delete`, `unknown_provider`
- Produces, in Go: `func NewAIKeyService(settings *settingsStore) *AIKeyService`; `func (s *AIKeyService) storedKey() (aiKey, bool, error)` for the AI features; `const aiModeAvailable` and `var aiBuilders []string` (`true` and `{"chart", "table"}` with the tag; `false` and empty without).
- Provider ids: `anthropic`, `openai`, `google`. One table holds each one's models address, key header and key page, as in the spec.

- [ ] **Step 1: Failing client tests**, against `httptest` servers put in place of the addresses.
  - `TestCheckKeyRequest`: for each provider, one GET to its path, the key in its own header and nowhere else, Anthropic's version header `2026-10-21`, no body.
  - `TestCheckKeyAnswers`, for every provider unless named:

    | Status | Code |
    |---|---|
    | 200 | `""` |
    | 401 | `refused` |
    | 400 | google `refused`; anthropic `not_usable`; openai `busy` |
    | 403 | `not_usable` |
    | 402 | `no_credit` |
    | 429, 500, 529, 302, 418 | `busy` |

  - `TestCheckKeyDoesNotFollowRedirects`: the redirect's target receives no request.
  - `TestCheckKeyUnreachable`: a closed server, and a timeout shortened in the test, both give `unreachable`.
- [ ] **Step 2: Failing service tests**, with an in-memory `aiKeyStore` that can fail each method.
  - `TestSaveKeyTrimsAndRefusesOddCharacters`: `" \n\tsk-1 \r\n"` is sent and saved as `sk-1`; `"sk 1"`, `"“sk-1”"` and `""` give `malformed` with no request.
  - `TestFailedCheckKeepsTheOldKey`: with `{anthropic, old}` stored, a 401 for openai leaves it stored.
  - `TestFailedSaveKeepsTheOldKey`: gives `keychain_save`; the old key is still there.
  - `TestCancelledCheckSavesNothing`: the server holds its answer; `CancelCheck`; then it answers 200: the result is `cancelled` and the store is empty.
  - `TestSecondCheckReplacesTheFirst`: a check started while one is waiting cancels it; only the second key is stored.
  - `TestStateNeverCarriesTheKey`: the JSON of `State()` does not contain the key; provider and `hasKey` are right; a store that cannot be read gives `hasKey` false and `keychain_read`.
  - `TestRemoveKeyResetsTheDefault`: `aiMode` goes from `on` to `unasked`; when deleting fails the code is `keychain_delete` and `aiMode` stays `on`.
  - `TestOpenKeyPage`: the spec's three addresses; an unknown provider is an error and opens nothing.
- [ ] **Step 3: Run** `go test ./. -run 'TestCheckKey|TestSaveKey|TestFailed|TestCancelled|TestSecondCheck|TestState|TestRemoveKey|TestOpenKeyPage'`. Expected: does not compile.
- [ ] **Step 4: Implement.** Use `PortalService`'s generation counter for cancelling: under one mutex, compare the generation and save, so a cancel comes wholly before or wholly after a save. A key may hold only the characters `!` to `~`, without `"`, `'` or a backquote.
- [ ] **Step 5: Run** the same command, then `go test ./. ./internal/...`, the same with `-tags aimode`, and with `-tags nopaid`. Expected: PASS.
- [ ] **Step 6:** `wails3 task common:generate:bindings`; `frontend/bindings/hermes` has `AIKeyService`.
- [ ] **Step 7: Commit** `ai: check a provider key and keep it in the Keychain`.

---

### Task 4: A slot beside the dialog title, and the builders' button

**Files:**
- Modify: `frontend/src/Dialog.svelte`, `ChartBuilder.svelte`, `TableBuilder.svelte`, `frontend/public/style.css`
- Create: `frontend/src/AIModeButton.svelte`
- Test: `frontend/src/Dialog.test.ts`, `ChartBuilder.test.ts`, `TableBuilder.test.ts`

**Interfaces:**
- Produces:
  - `Dialog` prop `titleAction?: Snippet`
  - `AIModeButton` props `{ hasKey: boolean; on: boolean; onclick: () => void }`
  - on both builders, `ai?: { hasKey: boolean; on: boolean; onclick: () => void } | null`, default `null` (no button)

- [ ] **Step 1: Failing tests**
  - Dialog: with `titleAction`, `.dialog-head` holds the `h2` first and the action second; without it the markup is as today, with no `.dialog-head`.
  - Each builder: no `ai`, no button; `hasKey: false` gives `Enable AI Mode…` with no `aria-pressed`; `hasKey: true` gives `AI Mode` with `aria-pressed` equal to `on`; a click calls `onclick` once and commits nothing.
  - Each builder with `ai` set: on opening, focus is where it is today (`#chart-paste`, the first header cell), not on the button.
- [ ] **Step 2: Run** `cd frontend && npx vitest run src/Dialog.test.ts src/ChartBuilder.test.ts src/TableBuilder.test.ts`. Expected: the new tests fail.
- [ ] **Step 3: Implement.** `.dialog-head`: flex, centred, space between, gap 12px, 12px below, its title without a margin. `.dialog-head button[aria-pressed="true"]`: `var(--border)` fill. The button has `type="button"`.
- [ ] **Step 4: Run** the same tests, `npx vitest run src/lib/styleContract.test.ts` and `npm run check`. Expected: PASS, 0 errors.
- [ ] **Step 5: Commit** `builders: a mode button beside the title`.

---

### Task 5: The words, and the key dialog

**Files:**
- Create: `frontend/src/lib/aiKey.ts`, `frontend/src/AIKeyDialog.svelte`
- Modify: `frontend/public/style.css`
- Test: `frontend/src/lib/aiKey.test.ts`, `frontend/src/AIKeyDialog.svelte.test.ts`

**Interfaces:**
- Consumes: `AIKeyService` (Task 3).
- Produces:
  - `type AIProvider = 'anthropic' | 'openai' | 'google'`; `PROVIDERS: { id: AIProvider; label: string; name: string }[]` in the spec's order
  - `keyMessage(code: string, provider: AIProvider): string`
  - `insertNames(builders: string[]): string`: `Insert chart`, `Insert table`, `Insert chart and Insert table`, or `''`
  - `AIKeyDialog` props `{ title: string; provider: AIProvider; problem?: string; onsaved: () => void; oncancel: () => void }`, mounted only while open

- [ ] **Step 1: Failing tests for the words.** `keyMessage` for every code in Task 3 and all three providers, against the spec's sentences. The extra sentences appear only for google `refused`, openai `refused` and anthropic `not_usable`. `malformed` uses the `refused` sentence without the extra one. `cancelled` gives `''`. An unknown code gives the `busy` sentence. `insertNames` for each case, in chart-then-table order whatever the input's.
- [ ] **Step 2: Failing dialog tests**
  - The spec's text, with the provider's name changing in the link and the hint when the provider changes; changing it clears the field and the message.
  - The field is `type="password"`, `autocomplete="off"`, `spellcheck="false"`, and has the focus on opening.
  - Check and Save is disabled while the field is empty or only spaces.
  - While checking, the button reads `Checking…` and it, the list and the field are disabled; Cancel is not.
  - Return in the field checks once; a second Return while checking does nothing more.
  - `""` calls `onsaved` once. `refused` shows its message in `role="alert"`, keeps the typed key and sets `aria-invalid`.
  - Cancel and Esc call `CancelCheck` and `oncancel`; an answer that arrives afterwards does not call `onsaved`.
  - `problem: 'keychain_read'` shows "Could not read the key from the Keychain. Enter it again." on opening.
  - The link calls `OpenKeyPage` with the chosen provider.
- [ ] **Step 3: Run** `npx vitest run src/lib/aiKey.test.ts src/AIKeyDialog.svelte.test.ts`. Expected: FAIL, modules not found.
- [ ] **Step 4: Implement**, with `Dialog`. The approved mockup's field styles: labels `--muted`, 4px label gap, 12px between fields, error text and border `--cite-error-fg`, link 12px `--accent`. Text that is not an error (`keychain_read`) goes above the fields.
- [ ] **Step 5: Run** the same tests, the style contract and `npm run check`. Expected: PASS.
- [ ] **Step 6: Commit** `ai: the dialog that takes a provider key`.

---

### Task 6: The question about the default, and the AI mode dialog

**Files:**
- Create: `frontend/src/AIDefaultDialog.svelte`, `frontend/src/AIModeDialog.svelte`
- Test: `frontend/src/AIDefaultDialog.svelte.test.ts`, `frontend/src/AIModeDialog.svelte.test.ts`

**Interfaces:**
- Consumes: `PROVIDERS`, `insertNames`, `keyMessage` (Task 5).
- Produces, both mounted only while open:
  - `AIDefaultDialog` props `{ builders: string[]; onalways: () => void; ononce: () => void }`
  - `AIModeDialog` props `{ provider: AIProvider; builders: string[]; isDefault: boolean; problem?: string; ondefault: (on: boolean) => void; onreplace: (provider: AIProvider) => void; onremove: () => void; onclose: () => void }`

- [ ] **Step 1: Failing tests**
  - Default: the spec's text for two builders. For one: "Insert chart can open in AI mode from now on." and "You can switch AI mode on or off in the window at any time." `Just This Time` has `dialog-alt`; Esc calls `ononce`; `Always Use AI Mode` is primary and calls `onalways`.
  - AI mode: the provider is selected; "Saved in the Keychain"; Replace calls `onreplace` with the current provider; choosing another calls it with that one; the checkbox shows `isDefault` and calls `ondefault` at once; with no builders there is no checkbox; Remove Key has `dialog-alt`; Done and Esc call `onclose`; `problem: 'keychain_delete'` shows "Could not remove the key from the Keychain." in `role="alert"`.
- [ ] **Step 2: Run** `npx vitest run src/AIDefaultDialog.svelte.test.ts src/AIModeDialog.svelte.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add the `keychain_delete` sentence to `keyMessage`.
- [ ] **Step 4: Run** the same tests, `aiKey.test.ts` and `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `ai: make AI mode the default, and change the key`.

---

### Task 7: Joining it up in the app and the menu

**Files:**
- Modify: `frontend/src/App.svelte`, `menu.go` (`addAppMenu`, `installMenu`), `events.go`
- Test: `frontend/src/App.test.ts` (add `AIKeyService` to the bindings mock, `aiMode: 'unasked'` to `DEFAULT_SETTINGS`), `menu_test.go`

**Interfaces:**
- Consumes: everything above.
- Produces: event `menu:ai-mode` (`application.Void`); `addAppMenu(menu, name, onAccount, onAIMode func(), cmds)`, where a nil `onAIMode` adds no item. App state:

```ts
type AIDialog =
  | { kind: 'key'; from: 'builder' | 'menu'; provider: AIProvider; problem: string }
  | { kind: 'default' }
  | { kind: 'mode'; problem: string }
let aiDialog = $state<AIDialog | null>(null)
let aiOn = $state(false) // this opening of the builder
```

- [ ] **Step 1: Failing Go tests.** `AI Mode…` comes straight after `Account…` and is a palette command when `onAIMode` is given; with nil it is absent. `installMenu` passes nil unless `aiModeAvailable`.
- [ ] **Step 2: Failing App tests**
  - `State()` with `available: false`: no button in either builder. `builders: ['chart']`: a button in the chart builder only.
  - The whole flow: paste data, Enable AI Mode…, save a key, the question, Always: `ChangeSettings` gets `aiMode: 'on'`, the button is pressed and the paste box still holds the data. The same with Just This Time: `aiMode: 'off'`, button pressed.
  - With `aiMode: 'off'` or `'on'`, saving a key from a builder goes straight back to it with AI mode on.
  - Opening: `on` with a key starts Insert pressed and Edit not pressed; `on` without a key shows `Enable AI Mode…`. The toggle never calls `ChangeSettings`, and the next opening follows the default again.
  - Esc in the key dialog closes only that dialog; the builder stays.
  - Menu, no key: key dialog, then the AI mode dialog, and `aiMode` goes from `unasked` to `off`. With `builders: []` it stays `unasked`.
  - Menu, key stored: AI mode dialog; Replace, then Cancel, returns to it with the stored provider.
  - Menu over a builder works; with Unsaved changes or any other dialog open it does nothing.
  - Remove Key over a builder in AI mode: the button is `Enable AI Mode…`, the pasted data is there, and the toast reads "Key removed from this Mac. To cancel it, delete it at Anthropic." When it fails, the dialog stays with its message.
  - `State()` rejecting at launch: the app opens and the builders have no button.
  - `close:confirm` with the key dialog over a builder: "Discard the chart?" shows; Discard closes both and calls `CancelCheck`.
  - ⇧⌘P does nothing while `aiDialog` is open.
- [ ] **Step 3: Run** `go test ./. -run 'Menu|Event'` and `npx vitest run src/App.test.ts`. Expected: the new tests fail.
- [ ] **Step 4: Implement.** Read `State()` at launch and after every save, cancel and remove. Split `dialogOpen` into the two builders and everything else, and use the second part to guard `menu:ai-mode`. Save the setting as `setOutlineShown` does. The dialogs come after the builders in the markup. The menu's callback shows the window first, as Account… does.
- [ ] **Step 5: Run** both, then the whole of `npx vitest run`, `npm run check`, and `go test ./. ./internal/...` plain, with `-tags aimode` and with `-tags nopaid`. Expected: PASS.
- [ ] **Step 6: Commit** `ai: AI mode in the builders and the app menu`.

---

### Task 8: Documentation and the check by hand

**Files:**
- Modify: `CLAUDE.md`, `frontend/CLAUDE.md`, `ROADMAP.md` (the item stays open)

- [x] **Step 1: Document** in `CLAUDE.md`: the service, that no method returns the key, the one Keychain item, the `aimode` tag, and how to show it to users (delete the two tag files, set `aiBuilders` to the builders that have AI help). In `frontend/CLAUDE.md`: the dialogs and who owns the state. No `CHANGELOG.md` entry yet: users see nothing.
- [x] **Step 2: Note in `ROADMAP.md`** that the key work is built and hidden, and that the first AI feature must do two things: show it, and build "When a stored key stops working" (401 opens the key dialog through `problem: 'refused'`, and again until the key is replaced). Run `../bin/check-roadmaps`. Expected: `ok`.
- [x] **Step 3: Default build.** `wails3 task build`; open the app: no button in either builder, no AI Mode… item.
- [x] **Step 4: Development build.** `wails3 task darwin:build EXTRA_TAGS=aimode`; `go version -m "bin/Halmos Editor" | grep aimode` finds the tag. Start that binary directly: `wails3 task run` would rebuild without the tag.
- [x] **Step 5: Craig checks**
  1. The flow from Insert chart and from Insert table, with a real key for each provider he has.
  2. A wrong key, and the network off.
  3. Cancel during a check. The old key still works afterwards.
  4. Restart: the key and the default are still there. Keychain Access shows one item, `com.qxquantum.hermes.ai`.
  5. ⌘Q with the key dialog open over a chart.
  6. Tab order, Esc and focus in each dialog, and all three themes against the approved mockups.
  7. Edit chart opens with AI mode off.
- [x] **Step 6: Commit** `docs: AI mode and provider keys`.
