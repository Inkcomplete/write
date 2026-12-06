# Inkcomplete Assistant (Step 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claude works beside the writer in the editor — fixing slips as they type, offering the next sentence, leaving margin notes and answering questions — using the writer's own API key, which follows them to a new device through their own storage.

**Architecture:** Every assistant feature talks to an `AssistantProvider` interface; the only real implementation calls the Claude Messages API straight from the browser with the writer's key. A pure context builder decides what text is sent and puts the stable part first so it is cached. Editor behaviours are ProseMirror plugins that never change text except through normal, undoable transactions. The API key lives in a vault: encrypted in the browser with a random data key, which is wrapped by a passphrase and optionally by a passkey; only ciphertext is ever written to storage.

**Tech Stack:** As steps 1–2. New runtime dependency: `@anthropic-ai/sdk` (browser use). WebCrypto (AES-GCM, PBKDF2, HKDF) and WebAuthn with the PRF extension; no crypto library.

**Spec:** `docs/superpowers/specs/2026-12-05-inkcomplete-design.md` (section 5.4, "Settings and key sync", step 3 of section 7). Builds on the core and storage plans.

**Before starting, the owner must:** add the scope `https://www.googleapis.com/auth/drive.appdata` to the Google consent screen (Data Access). Nothing changes for Microsoft: the OneDrive app folder already covers it. A Claude API key is needed only for the manual checks in Tasks 5 and 12.

## Global Constraints

- All step 1 and step 2 constraints hold. Network additions: after the writer saves an API key, requests may go to `https://api.anthropic.com`, and only for assistant features that are switched on. No key, no request.
- Calls use `@anthropic-ai/sdk` with browser access enabled; never raw `fetch` to the API. Before writing any SDK call, read the SDK's current README section on browser usage, streaming, structured outputs and errors, and use the names found there.
- Default models, both editable in settings: fixes and continuations `claude-haiku-5-5`; notes and questions `claude-opus-5-5`. Model ids appear in exactly one module (`src/assistant/defaults.ts`).
- Request rules: no `temperature`, `top_p`, `top_k`, no assistant prefill, no `budget_tokens`. Fixes and continuations send `output_config.effort: "low"`; notes and questions `"medium"`. Responses that must be machine-read use structured outputs (`output_config.format`), never text parsing. Always check `stop_reason` before reading content; `refusal` and `max_tokens` are handled outcomes, not crashes. Calls to `claude-opus-5-5` include the server-side fallback beta with `fallbacks: "default"`.
- The stable context (instructions, story bible, other scenes' synopses and facts) comes first and carries the cache breakpoint; the current scene and the question come after it. Nothing time-dependent or random is placed before the breakpoint.
- The assistant never changes manuscript text except: a fix (spelling, typo, obvious punctuation — never rewording), an accepted continuation, or a note's button the writer pressed. Each is one undo step.
- A request is cancelled when the writer types in the text it concerns. A result is discarded if its paragraph changed since the request was sent.
- The API key is never written unencrypted to IndexedDB, localStorage, the journal, a zip, a log or an error message, and never leaves the device except encrypted or in the request header to `api.anthropic.com`.
- Vault parameters: AES-GCM 256 with a fresh 12-byte IV per encryption; passphrase key by PBKDF2-SHA-256, 600,000 iterations, 16-byte random salt; passkey key by HKDF-SHA-256 over the WebAuthn PRF output. Passphrase minimum 12 characters.
- Each behaviour has its own switch. Fix: `on` (fix with undo) / `ask` (suggest, writer accepts) / `off`. Continue: `on` / `off`. Notes: `on` / `off`. All default to `off` until a key is saved, then Fix `on`, Continue `on`, Notes `on`.
- Timings: fix after a paragraph is idle 1.5 s; continue after the caret is idle at the end of the text 2 s, or `Ctrl/Cmd+Enter`; notes after the scene is idle 20 s and has changed, or on request.
- Assistant panel idle texts, exactly: `Add your Claude API key in Settings to switch the assistant on.`, `You are offline. The assistant will be back when you are.`, `The assistant is off for this book.`, `Claude could not be reached. Trying again shortly.`, `Your API key was not accepted. Check it in Settings.`, `You have reached your Claude usage limit for now.`

## Review Focus

1. A fix arrives after the writer has changed that paragraph: it is discarded, never applied to the wrong text. (Task 8)
2. The API key in storage: only ciphertext; wrong passphrase gives a clear message and no partial state; a device with neither passkey nor passphrase can still write, and the key can be re-entered. (Tasks 2–4)
3. An assistant edit and autosave/sync: a fix is an ordinary edit — journalled, saved, synced, undoable — and never bypasses them. (Tasks 8, 9)
4. Cost: no request while the assistant is off, the tab is hidden, or the text has not changed since the last request for that behaviour; the token counter matches the API's reported usage. (Tasks 5, 8–11)
5. A refusal, an overloaded API or a rate limit never blocks typing and never shows a raw error. (Tasks 5, 12)

---

## File Structure

```
src/settings/settings.ts          settings shape, defaults, local store (IndexedDB)
src/settings/settingsSync.ts      load/save the settings file through the storage provider
src/vault/crypto.ts               envelope encryption (pure, WebCrypto)
src/vault/vault.ts                lock state, remember-on-device, set/change/forget key
src/vault/passkey.ts              WebAuthn PRF adapter
src/assistant/types.ts            AssistantProvider, request/result types, errors
src/assistant/defaults.ts         model ids, limits, timings
src/assistant/claudeProvider.ts   the SDK-backed provider
src/assistant/fakeProvider.ts     scripted provider for tests
src/assistant/context.ts          context builder (pure)
src/assistant/usage.ts            session token counter
src/assistant/prompts.ts          instructions and output schemas
src/editor/fixPlugin.ts           fix as you type
src/editor/continuePlugin.ts      grey continuation
src/assistant/notes.ts            notes and facts run
src/app/SettingsView.tsx          settings screen (assistant, key, models, usage)
src/app/UnlockDialog.tsx          passkey / passphrase unlock
src/app/AssistantPanel.tsx        fixes list, notes, ask box, idle states
```

---

### Task 1: Settings

**Files:**
- Create: `src/settings/settings.ts` and test, `src/app/SettingsView.tsx` and test
- Modify: `src/app/router.ts` (route `#/settings`), `src/app/App.tsx`, `src/app/ProjectList.tsx`, `src/app/TopBar.tsx` (a "Settings" link)

**Interfaces:**
- Produces:

```ts
interface Settings {
  version: 1;
  assistant: { fix: 'on' | 'ask' | 'off'; continue: 'on' | 'off'; notes: 'on' | 'off' };
  models: { fast: string; deep: string };
  perBook: Record<string, { assistantOff?: boolean }>;
  updated: string;                       // ISO time of the last change
}
loadSettings(): Promise<Settings>        // defaults when nothing stored
saveSettings(patch: DeepPartial<Settings>): Promise<Settings>
useSettings(): Settings                  // store hook; updates on save
```

- [ ] **Step 1: Write the failing tests**

```tsx
it('returns the defaults when nothing is stored', ...);
it('saveSettings merges a patch, stamps updated and notifies useSettings', ...);
it('an unknown version or malformed stored value falls back to defaults without throwing', ...);
it('settings screen shows the three switches with their options and saves on change', ...);
it('model fields show the defaults and "Reset to default" restores them', ...);
it('per-book switch "Assistant off for this book" is offered when opened from a book', ...);
it('a storage failure shows "Could not save on this device." and keeps the previous value', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (own IndexedDB database `inkcomplete-settings`, one row). **Step 4: Run** — PASS. **Step 5: Commit** `feat: settings`.

### Task 2: Key vault encryption

**Files:**
- Create: `src/vault/crypto.ts`, `crypto.test.ts`

**Interfaces:**
- Produces (all pure over WebCrypto):

```ts
interface WrappedKey { kind: 'passphrase' | 'passkey'; salt: string; iv: string; data: string; credentialId?: string }   // base64url
interface VaultFile { version: 1; secret: { iv: string; data: string }; wraps: WrappedKey[]; updated: string }
createVault(apiKey: string, passphrase: string): Promise<{ file: VaultFile; dataKey: CryptoKey }>
unlockWithPassphrase(file: VaultFile, passphrase: string): Promise<CryptoKey>      // throws WrongPassphraseError
unlockWithPrf(file: VaultFile, prfOutput: ArrayBuffer, credentialId: string): Promise<CryptoKey>
addPasskeyWrap(file: VaultFile, dataKey: CryptoKey, prfOutput: ArrayBuffer, credentialId: string): Promise<VaultFile>
changePassphrase(file: VaultFile, dataKey: CryptoKey, next: string): Promise<VaultFile>
replaceSecret(file: VaultFile, dataKey: CryptoKey, apiKey: string): Promise<VaultFile>
readSecret(file: VaultFile, dataKey: CryptoKey): Promise<string>
```

The data key is random AES-GCM 256, created extractable only for wrapping and re-imported non-extractable for use.

- [ ] **Step 1: Write the failing tests**

```ts
it('round trip: create, unlock with the passphrase, read the same key', ...);
it('a wrong passphrase throws WrongPassphraseError and nothing else', ...);
it('the file contains neither the API key nor the passphrase in any encoding', ...);     // search JSON for raw, base64 and hex forms
it('two vaults for the same key and passphrase differ (fresh salt and IVs)', ...);
it('a passkey wrap unlocks with the right PRF output and fails with another', ...);
it('changePassphrase keeps the secret, drops the old passphrase wrap, keeps passkey wraps', ...);
it('replaceSecret changes the secret under the same data key and a new IV', ...);
it('a tampered ciphertext, IV or salt fails to unlock', ...);
it('a passphrase shorter than 12 characters is refused with WeakPassphraseError', ...);
it('an unknown file version throws UnsupportedVaultError', ...);
it('uses PBKDF2 with 600000 iterations', ...);                                         // spy on crypto.subtle.deriveKey
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS. **Step 5: Commit** `feat: key vault encryption`.

### Task 3: Vault state, passkeys and the unlock flow

**Files:**
- Create: `src/vault/vault.ts`, `src/vault/passkey.ts`, `src/app/UnlockDialog.tsx` and tests
- Modify: `src/app/SettingsView.tsx` and test

**Interfaces:**
- Consumes: Task 2.
- Produces:

```ts
type VaultState = 'none' | 'locked' | 'unlocked';
useVault(): { state: VaultState; hasPasskey: boolean }
setApiKey(apiKey: string, passphrase: string): Promise<void>        // creates or replaces the vault
unlock(method: { passphrase: string } | { passkey: true }): Promise<void>
addPasskey(): Promise<void>                                          // needs unlocked; creates a credential and adds its wrap
getApiKey(): Promise<string | null>                                  // null unless unlocked; decrypted on each call, never cached in a variable
forgetOnThisDevice(): Promise<void>                                  // drops the remembered data key; file stays
removeApiKey(): Promise<void>                                        // deletes the vault everywhere it is stored
passkeySupported(): Promise<boolean>                                 // WebAuthn + PRF available
```

"Remember on this device": the non-extractable data key `CryptoKey` and the `VaultFile` are stored in IndexedDB (`inkcomplete-settings`); the raw key bytes are not recoverable from it.

- [ ] **Step 1: Write the failing tests** (WebAuthn behind an injectable adapter with a fake):

```tsx
it('setApiKey then reload: state is unlocked without asking again', ...);
it('forgetOnThisDevice then reload: state is locked; passphrase unlocks', ...);
it('wrong passphrase shows "That passphrase did not unlock your key." and stays locked', ...);
it('addPasskey registers a credential with the PRF extension and adds a wrap', ...);
it('unlock with a passkey uses the stored credential id and the PRF output', ...);
it('when PRF is unsupported the passkey option is hidden and passphrase still works', ...);
it('a cancelled passkey prompt leaves the state unchanged and offers the passphrase', ...);
it('getApiKey returns null when locked or none', ...);
it('removeApiKey after confirmation deletes the vault; the assistant goes idle', ...);
it('settings: entering a key asks for a passphrase twice, explains that the passphrase is the backup, then offers "Also use a passkey on this device"', ...);
it('the key field is a password input, never pre-filled, and shows only "Key saved · ends in ••••<last 4>"', ...);
it('nothing containing the API key is written to localStorage, the journal or console', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** Before coding `passkey.ts`, read the current WebAuthn PRF extension documentation (creation with `extensions: { prf: {} }`, assertion with `prf: { eval: { first } }`) and record any difference in the report. The relying-party id is the page's host; user verification is required.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: unlock the API key with a passphrase or passkey`.

### Task 4: Settings and vault follow the writer

**Files:**
- Create: `src/settings/settingsSync.ts` and test
- Modify: `src/storage/types.ts`, `gdriveProvider.ts`, `onedriveProvider.ts`, `memoryProvider.ts`, `providerContract.ts`, `googleAuth.ts`, `src/io/zip.ts`, `src/app/StorageView.tsx`, and their tests

**Interfaces:**
- Consumes: `StorageProvider`, Tasks 1 and 3.
- Produces: optional provider capability

```ts
interface AppDataStore { readAppFile(name: string): Promise<{ text: string; revision: string } | null>;
  writeAppFile(name: string, text: string, ifRevision: string | null): Promise<{ revision: string }> }
// StorageProvider gains: appData?: AppDataStore
syncSettings(provider: StorageProvider): Promise<'pulled' | 'pushed' | 'same' | 'unsupported'>
```

Files: `settings.json` (the `Settings` object) and `vault.json` (the `VaultFile`). Google Drive keeps them in the hidden app-data folder (scope `drive.appdata` added to the token request); OneDrive at the root of the app folder; the folder-on-disk provider has no `appData`.

- [ ] **Step 1: Write the failing tests**

```ts
it('contract: appData round trip, conditional write, missing file is null', ...);     // runs for memory, gdrive and onedrive fakes
it('newer remote settings replace local; newer local are pushed; equal does nothing', ...);   // by `updated`
it('a vault found remotely on a device with none becomes local and the state is locked', ...);
it('a local vault is pushed when the remote has none', ...);
it('both sides have different vaults: the newer wins and the older is kept as vault.previous.json', ...);
it('a write conflict is retried once after re-reading', ...);
it('Drive token request now asks for drive.file and drive.appdata, nothing else', ...);
it('zip export contains settings.json and never vault.json or any key material', ...);
it('zip import applies settings.json only when the writer agrees', ...);
it('settings sync runs after sign-in and after every settings or vault change, and never blocks opening a book', ...);
it('a provider without appData reports unsupported and the UI says "Settings stay on this device with folder storage."', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** Before coding the Drive part, read the current Drive v3 page on the application data folder (`spaces=appDataFolder`, `parents: ['appDataFolder']`) and record any difference in the report.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: settings and the encrypted key follow the writer`.

### Task 5: Assistant provider

**Files:**
- Create: `src/assistant/types.ts`, `defaults.ts`, `claudeProvider.ts`, `fakeProvider.ts`, `usage.ts` and tests
- Modify: `package.json`, `vite.config.ts` (the SDK loads in its own lazy chunk; the service worker never caches `api.anthropic.com`)

**Interfaces:**
- Produces:

```ts
interface AssistantRequest { model: 'fast' | 'deep'; stable: string[]; volatile: string; instructions: string;
  schema?: object; maxTokens: number; signal: AbortSignal }
interface AssistantResult<T = string> { value: T; usage: { input: number; cachedRead: number; cacheWrite: number; output: number }; model: string }
class AssistantUnavailable extends Error { reason: 'no-key' | 'bad-key' | 'offline' | 'rate-limit' | 'overloaded' | 'refused' | 'truncated' | 'other' }
interface AssistantProvider {
  complete<T>(req: AssistantRequest): Promise<AssistantResult<T>>;
  stream(req: AssistantRequest, onText: (delta: string) => void): Promise<AssistantResult>;
  countTokens(req: Omit<AssistantRequest, 'signal' | 'maxTokens'>): Promise<number>;
}
getAssistant(): AssistantProvider        // test-replaceable, like getStore
useUsage(): { input: number; cachedRead: number; cacheWrite: number; output: number; requests: number }   // this session
```

- [ ] **Step 1: Write the failing tests** against the SDK client replaced by a stub (module boundary: one factory `makeClient(apiKey)`):

```ts
it('builds the request: stable blocks first with one cache breakpoint on the last, volatile after it', ...);
it('uses the model id from settings for fast and deep', ...);
it('sends effort low for fast, medium for deep, and none of temperature/top_p/top_k/prefill', ...);
it('a schema request uses structured outputs and returns the parsed value', ...);
it('deep requests carry the fallback beta with fallbacks "default"', ...);
it('maps: no key → no-key; 401 → bad-key; 429 → rate-limit; 529 and 5xx → overloaded; network failure → offline; stop_reason refusal → refused; max_tokens → truncated', ...);   // by the SDK's typed error classes, not message text
it('an aborted signal rejects with AbortError and adds nothing to usage', ...);
it('usage adds input, cache read, cache write and output from each response', ...);
it('stream delivers deltas in order and resolves with the full text', ...);
it('the API key is read from the vault per request and appears in no thrown error or log', ...);
it('the SDK is not imported until the first request', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** The SDK retries by itself; add no retry loop.
- [ ] **Step 4: Run** — PASS. **Step 5: Manual check with a real key** (owner or controller): one `complete` on each model from the built app; confirm the browser request succeeds and the second identical request reports cache-read tokens. Record in the report.
- [ ] **Step 6: Commit** `feat: Claude provider`.

### Task 6: What is sent — context builder and scene facts

**Files:**
- Create: `src/assistant/context.ts`, `prompts.ts` and tests
- Modify: `src/project/types.ts`, `sceneFile.ts`, `src/app/Inspector.tsx` and tests

**Interfaces:**
- Produces: `SceneMeta.facts: string[]` (front-matter key `facts`, omitted from the file when empty); `buildContext(input: { manifest; scenes: { meta: SceneMeta; body?: string }[]; currentSceneId: string; bible: { name: string; aliases: string[]; text: string }[] }): { stable: string[]; scene: string }`; `estimateWholeBook(...)`.

- [ ] **Step 1: Write the failing tests**

```ts
it('facts round-trip through the scene file and are absent from the file when empty', ...);
it('a scene file with facts written by a newer app but unknown keys still keeps its unknown keys', ...);
it('stable contains, in binder order, every other scene as title, synopsis and facts — never its body', ...);
it('stable includes only the bible entries whose name or an alias appears in the current scene (whole-word, case-insensitive)', ...);
it('stable is byte-identical for two builds when only the current scene body changed', ...);        // the cache depends on it
it('stable changes when another scene’s synopsis or facts change', ...);
it('the current scene part holds its title, synopsis and full text', ...);
it('trashed scenes are never included', ...);
it('inspector lists facts, lets the writer edit, add and remove them, and saves through autosave', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** The story bible arrives in step 4; until then `bible` is an empty list and the builder is already correct for it. Serialise with stable key order and no timestamps.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: assistant context and scene facts`.

### Task 7: Assistant panel

**Files:**
- Create: `src/app/AssistantPanel.tsx` and test
- Modify: `src/app/ProjectView.tsx`, `app.css`

A fourth region beside the scene card (a tab with it below 1100 px): sections "Fixes", "Notes", "Ask Claude", and the idle message when the assistant cannot run.

- [ ] **Step 1: Write the failing tests**

```tsx
it('shows each of the six exact idle texts in its state', ...);
it('with no key the panel links to Settings and makes no provider call', ...);
it('"The assistant is off for this book." when the per-book switch is off', ...);
it('going offline switches to the offline text and back when online', ...);
it('rate-limit and overloaded states clear by themselves after the next successful call', ...);
it('the panel can be collapsed and remembers that per device', ...);
it('at 390 px it is reachable through a real "Assistant" button with aria-expanded', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** in the design tokens of the existing UI, as in the UI reference's assistant column. **Step 4: Run** — PASS. **Step 5: Commit** `feat: assistant panel`.

### Task 8: Fix as you type

**Files:**
- Create: `src/editor/fixPlugin.ts` and test
- Modify: `src/editor/SceneEditor.tsx`, `src/app/AssistantPanel.tsx` and tests

**Interfaces:**
- Consumes: `getAssistant`, `useSettings`.
- Structured output: `{ fixes: { find: string; replace: string; kind: 'spelling' | 'typo' | 'punctuation' }[] }`. Only the paragraph and its two neighbours are sent as volatile text; the stable context is not sent for fixes.

- [ ] **Step 1: Write the failing tests** (fake provider, fake timers):

```ts
it('asks 1.5 s after typing stops in a paragraph, once per changed paragraph', ...);
it('applies a fix as one transaction that a single undo reverts', ...);
it('a fix is underlined and listed in the panel with before, after and Undo', ...);
it('Undo in the panel restores the original even after other typing elsewhere', ...);
it('a fix whose paragraph changed since the request was sent is discarded', ...);
it('typing in the paragraph aborts its pending request', ...);
it('a fix whose "find" is not present exactly once in the paragraph is discarded', ...);
it('a fix that changes more than one word, or changes a word to a different word of the same language rather than correcting it, is discarded', ...);   // length and edit-distance guard: at most 3 character edits per fix, no added or removed spaces except around punctuation
it('never touches text inside the caret’s current word', ...);
it('marks (bold, italic) across the fixed text are preserved', ...);
it('"ask" mode underlines and lists the suggestion; nothing changes until Accept', ...);
it('"off" mode, hidden tab, locked vault or per-book off: no request at all', ...);
it('a paragraph already checked and unchanged is not sent again', ...);
it('an undone fix is not offered again for that paragraph in this session', ...);
it('a fix is saved by autosave and journalled like typing', ...);
it('provider errors set the panel state and never throw into the editor', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** as a ProseMirror plugin with decorations mapped through transactions. **Step 4: Run** — PASS. **Step 5: Commit** `feat: fix as you type`.

### Task 9: Continue

**Files:**
- Create: `src/editor/continuePlugin.ts` and test
- Modify: `src/editor/SceneEditor.tsx`

Sends the stable context plus the current scene to the fast model; asks for at most one sentence.

- [ ] **Step 1: Write the failing tests**

```ts
it('asks 2 s after the caret rests at the very end of the scene, and on Ctrl/Cmd+Enter', ...);
it('shows the continuation as grey text that is not part of the document', ...);      // not in docToMd output, not counted as words, not saved
it('Tab inserts it as one undo step and removes the grey text', ...);
it('any typing, click elsewhere or Escape dismisses it and aborts a pending request', ...);
it('more than one sentence in the reply is cut to the first', ...);
it('no request when the caret is not at the end, the scene is empty, or Continue is off', ...);
it('a dismissed continuation is not requested again until the text changes', ...);
it('the grey text is hidden from screen readers and announced politely as "Suggestion available. Press Tab to accept."', ...);
it('Tab without a suggestion keeps its normal behaviour', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS. **Step 5: Commit** `feat: continue the sentence`.

### Task 10: Notes and facts

**Files:**
- Create: `src/assistant/notes.ts` and test
- Modify: `src/app/AssistantPanel.tsx`, `src/editor/SceneEditor.tsx` and tests

Structured output from the deep model: `{ notes: { quote: string; kind: 'continuity' | 'pacing' | 'repetition'; note: string; suggestion?: { find: string; replace: string } }[]; facts: string[] }`.

- [ ] **Step 1: Write the failing tests**

```ts
it('runs 20 s after the scene was last changed, only if it changed since the last run, and on "Check this scene"', ...);
it('notes anchor to their quote and show in the margin and the panel', ...);
it('a note whose quote is no longer in the text is shown without an anchor, marked "Text has changed"', ...);
it('a note never changes text; its button applies the suggestion as one undo step', ...);
it('Dismiss removes a note; dismissed notes do not return for unchanged text', ...);
it('returned facts replace the scene’s machine-written facts but keep facts the writer added or edited', ...);   // facts carry an origin flag in memory; the file stores plain strings plus `factsEdited: string[]`
it('editing starts a new 20 s wait and aborts a running request', ...);
it('Notes off: no request; existing notes stay until dismissed', ...);
it('a refusal shows "Claude declined to comment on this scene." and nothing else changes', ...);
it('notes are per device and are not written to the scene file', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS. **Step 5: Commit** `feat: margin notes and scene facts`.

### Task 11: Ask Claude and Check whole book

**Files:**
- Modify: `src/app/AssistantPanel.tsx`, `src/assistant/context.ts` and tests; `src/app/SettingsView.tsx` (usage)

- [ ] **Step 1: Write the failing tests**

```tsx
it('a question is sent with the stable context and the current scene, and the answer streams into the panel', ...);
it('follow-up questions keep the conversation for this scene until "Clear"', ...);
it('Stop aborts the stream and keeps what arrived', ...);
it('the answer is text only; nothing in the manuscript changes', ...);
it('"Check whole book" first shows the token estimate from countTokens and the model, and sends nothing until confirmed', ...);
it('the whole-book check sends every scene’s full text in binder order and lists findings by scene with links', ...);
it('settings show this session’s tokens: sent, read from cache, written, and "about $<n>" using the price table in defaults.ts with the note "Estimate only."', ...);
it('conversation is not saved to storage', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS. **Step 5: Commit** `feat: ask Claude and whole-book check`.

### Task 12: End-to-end, privacy and docs

**Files:**
- Create: `e2e/assistant.spec.ts`, `e2e/helpers/fakeClaude.ts`
- Modify: `public/privacy.html`, `README.md`, `docs/google-setup.md`

- [ ] **Step 1: Write the failing e2e tests** (`context.route` answers `api.anthropic.com` from a scripted fake; a virtual WebAuthn authenticator through the DevTools protocol where PRF is supported, otherwise the passphrase path only):

```ts
test('no request reaches api.anthropic.com before a key is saved', ...);
test('save a key with a passphrase, type "teh cat", it becomes "the cat", Ctrl+Z restores "teh cat"', ...);
test('a grey continuation appears, Tab accepts it, and it is saved after reload', ...);
test('device B: sign in to storage, enter the passphrase, the assistant works without re-entering the key', ...);
test('wrong passphrase on device B: clear message, writing still works', ...);
test('API returns 529: typing is unaffected and the panel shows the could-not-be-reached text', ...);
test('ask a question: the streamed answer appears and the manuscript is unchanged', ...);
test('the stored vault file and all browser storage contain no plain API key', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Fix what the tests expose** in the task that owns it. **Step 4: Run** — all PASS.
- [ ] **Step 5: Update the privacy page** (what is sent to Anthropic, when, and that the project never sees it), the README ("Get going" with a key; what each switch does; cost note) and the Google setup guide (the extra scope).
- [ ] **Step 6: Manual check with a real key**, both models, including a second device. **Step 7: Commit** `test: assistant end to end`.

---

## Out of this plan

- The story bible itself, corkboard and plot grid, and the plot-line gap note (step 4). The context builder already accepts bible entries.
- Screenplay-aware assistance (step 5). Another model provider or a proxy: the `AssistantProvider` interface is the seam; none is built.
- Saving notes or conversations to storage; sharing a key between people.

## Documentation rule (added for every step)

The last task of this step also updates `docs/FEATURES.md` (move this step's row from "Planned" to "Available now", in plain words) and `docs/MANUAL.md` (a section for each new screen and action, using the exact on-screen wording, plus new rows in "If something looks wrong"), and the "Last updated" date in both. The reviewer checks every sentence in the two files against the built app.
