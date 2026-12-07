# Inkcomplete Step 8: History and trash — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A writer can undo a mistake without a zip backup: see earlier versions of a scene and bring one back, restore things from the trash, and empty the trash. As a side effect, the app keeps a copy of any text *before* sync, a conflict choice, an import or Claude replaces it — which closes the remaining cases where sync could leave a text nowhere.

**Step 5b note (notes):** Notes have their own trash (a trash event, step 5b D7); “Delete for good” for notes is designed here and must never let another device push a deleted note back.

**Not in the spec.** Chosen by the user as step 8. This plan is its design; the rulings below stand in for a spec section and the user can overturn them. Steps 9–11, also chosen, get their own plans: 9 e-book and print export, 10 writing goals and focus, 11 comments and review.

**Architecture:** One new local table, `history`, holding past texts of a file keyed by book and path. One small module decides *when* to keep a version and *which* old ones to thin out. Everything that overwrites or deletes text — the autosave path, `applyPull`, `applyRemoteDelete`, conflict resolution, import, the assistant's apply, restore itself — calls one function first: `keep(projectId, path, text, reason)`. History stays on the device; it is not synced and not in the zip. The trash already exists as `trash/` files that sync; this step adds the screen for it and the sync rules for restoring and deleting for good.

**Tech stack:** as before. **No new runtime dependencies** (the word diff is a small in-repo function).

**Depends on:** step 2 merged (sync engine, conflicts). Honours steps 3–7 where present (bible entries, note pages, screenplay scenes, pictures). Branch from `main` as `claude/history-trash-step8`.

---

## Global Constraints

1. **Keep before you replace.** No code path replaces or deletes a file's text or bytes without `keep()` having stored the old content in the same Dexie transaction. A test wraps the store and fails if any write to an existing file row changes its text without a matching history row (exempt: the autosave path, which follows the timing rule in D2).
2. **Restoring never destroys.** Restoring a version first keeps the current text as a version. Restoring from the trash never overwrites a live file.
3. **History never blocks writing.** If the history write fails (quota), the save of the writer's current text still succeeds; the app thins history and shows one calm notice. Current text always wins over old versions for space.
4. **Deleting for good is the only irreversible act in the app** and is always behind a confirmation that names what is lost. It removes the trash file here and in the storage, and that item's history.
5. **History is private to the device.** It is never synced, never sent to Claude, never in a zip. The UI says where it lives and offers `Clear history`.
6. **Sync stays convergent.** The step 2 randomized convergence test, extended with restore, delete-for-good and empty-trash operations, passes ≥300 seeds with the text-survival oracle — where "survives" now means: in a live file, a trash file, a conflict record, **or a history row on a device that held it**.
7. Exact UI strings as given; design tokens; light and dark; keyboard-usable; no sideways page scroll at ≤760 px.
8. TDD: failing test first. `npm test`, `npm run typecheck`, `npm run build` pass after every task. Commit per task.

## Review Focus

- A write or delete path that skips `keep()`.
- Thinning that can remove a version the writer marked to keep, or the only version of a text that exists nowhere else.
- Restore from trash on one device while another device edits, trashes again or deletes for good.
- "Delete for good" reaching something that is not in the trash.
- History growing without bound, or a quota failure stopping a save.

## Decisions made in this plan

- **D1 History is per device and not synced.** A new device starts with no history; Google Drive and OneDrive keep their own file versions as a separate net. *Cost if wrong:* versions cannot be reached from another device; syncing them later means a new folder in the book format.
- **D2 When a version is kept while writing:** the text as it was when the scene was opened, if it then changes; after that at most one every 10 minutes of active editing; and one when the writer leaves the scene after changing it. Versions equal to the previous one are not stored twice.
- **D3 When a version is always kept, regardless of timing**, each with a reason shown to the writer: `Before changes arrived from another device`, `Before it was removed on another device`, `Before you settled a conflict`, `Before an import`, `Before Claude's change` (one per accepted continuation or batch of fixes, not per typo), `Before you restored an older version`, `Before it was moved to the trash`.
- **D4 Thinning:** everything from the last 24 hours; then one per hour for 7 days; one per day for 30 days; one per week after that. Versions the writer marked with `Keep this version` are never thinned. Per book the history is capped at 50 MB (pictures: only the last two replaced versions of each are kept, inside the same cap); over the cap, the oldest unmarked versions go first.
- **D5 Trash restore puts a scene back** after its former neighbour if that still exists, else at the end of its former folder, else at the end of the book. A bible entry returns to its type list; a picture returns to the pictures list.
- **D6 A remotely absent trash file** that is unchanged here means "restored or deleted for good on another device": this device keeps a history version of it and then removes its own copy. (Until now the engine pushed such a file back, which would undo an emptied trash.) A trash file changed here and absent remotely is pushed back, as today.
- **D7 The trash is never emptied automatically.** The trash screen shows its size so the writer can decide.
- **D8 The book's structure has no history view.** `project.json` is kept as a version before every merge and import (so support and a later feature can recover it), but there is no screen for it in this step.

## File Structure

```
src/store/db.ts                 history table (schema bump)
src/history/history.ts          keep, list, read, mark, thin, clear       (new)
src/history/policy.ts           timing (D2) and thinning (D4) — pure      (new)
src/history/diff.ts             word diff — pure                          (new)
src/store/projectStore.ts       keep() calls; restoreFromTrash, deleteForGood, emptyTrash, trashIndex
src/sync/syncEngine.ts          keep() before pull/delete; D6; restore and delete-for-good rules
src/app/autosave.ts             timing rule
src/app/HistoryPanel.tsx, VersionView.tsx                                 (new)
src/app/TrashScreen.tsx                                                   (new)
src/app/router.ts               #/p/<id>/trash
e2e/history.spec.ts, e2e/trash.spec.ts                                    (new)
```

---

### Task 1: History store and policy

**Files:** modify `src/store/db.ts`; create `src/history/history.ts`, `policy.ts`, tests.

**Interfaces:**

```ts
export type KeepReason = 'opened' | 'writing' | 'left' | 'pull' | 'remote-delete' | 'conflict' | 'import' | 'assistant' | 'restore' | 'trash';
export interface Version { id: string; projectId: string; path: string; at: string; reason: KeepReason; words: number; bytes: number; marked: boolean; title: string; }
keep(projectId: string, path: string, content: string | Uint8Array, reason: KeepReason, title: string): Promise<void>;   // no-op when equal to the newest version of that path
listVersions(projectId: string, path: string): Promise<Version[]>;            // newest first
readVersion(id: string): Promise<{ version: Version; text?: string; bytes?: Uint8Array }>;
markVersion(id: string, marked: boolean): Promise<void>;
thin(projectId: string, now: Date): Promise<{ removed: number }>;
clearHistory(projectId: string, path?: string): Promise<void>;
historySize(projectId: string): Promise<number>;
// policy.ts (pure)
shouldKeepWhileWriting(lastKeptAt: Date | null, now: Date, openedTextKept: boolean): boolean;
toThin(versions: Version[], now: Date, capBytes: number): string[];   // ids to remove
```

- [ ] **Step 1: Failing tests** — the database upgrade keeps every existing row; `keep` de-duplicates against the newest version only; `toThin` for each band of D4 on a generated timeline, never returns a marked version, enforces the cap oldest-first, and always leaves the newest version of every path; deleting a book removes its history; a quota error inside `keep` is caught, triggers `thin`, retries once, and then resolves without throwing (constraint 3) while reporting `history-full` to a notice store; history rows are not returned by `listFiles`, `syncSnapshot` or the zip export (constraint 5).
- [ ] **Step 2–4:** FAIL → implement → PASS. `thin` runs after `keep` at most once an hour per book. **Commit:** `feat: version history store`.

---

### Task 2: Keep before every replace

**Files:** modify `src/store/projectStore.ts`, `src/sync/syncEngine.ts`, `src/app/autosave.ts`, `src/io/importIntoProject.ts`, the assistant's apply path (when step 3 is present), tests.

- [ ] **Step 1: Failing tests** — the guard test of constraint 1 (a store wrapper that records every change to an existing row's text and asserts a history row with the old text exists, run across the whole existing store, sync and import test suites); each reason in D3 is produced by its path and by no other; the autosave timing of D2 with fake timers (open, type, 9 minutes → one version; 11 minutes → two; leave → one more; reopen without typing → none); `applyPull` keeps the old local text when it overwrites a clean file; `applyRemoteDelete` keeps it before deleting; all three conflict choices keep the side that is replaced; the step 2 "known limit" scenario (a file removed by hand in the storage, a stale device pushing first, a clean device pulling over newer text) now ends with the newer text in that device's history with the reason `Before changes arrived from another device`.
- [ ] **Step 2–4:** FAIL → implement → PASS. `keep` is called inside the same transaction as the write it guards. **Commit:** `feat: keep a version before anything replaces text`.

---

### Task 3: Word diff

**Files:** create `src/history/diff.ts` + test.

**Interface:** `diffWords(before: string, after: string): { kind: 'same' | 'added' | 'removed'; text: string }[]` — tokens are words, whitespace runs and punctuation; paragraphs that are wholly unchanged collapse to one `same` part.

- [ ] **Step 1: Failing tests** — identical, wholly different, insert, delete, moved paragraph (shown as removed + added), Unicode words and emoji not split, 20,000-word scene with scattered edits in under 300 ms, concatenating `same`+`added` parts gives `after` exactly and `same`+`removed` gives `before` exactly (property test).
- [ ] **Step 2–4:** FAIL → implement (Myers on tokens with a paragraph-level pass first; fall back to paragraph-only diff above a size limit) → PASS. **Commit:** `feat: word-level diff`.

---

### Task 4: History panel

**Files:** create `src/app/HistoryPanel.tsx`, `src/app/VersionView.tsx`, tests; modify `src/app/Inspector.tsx`, `src/app/ProjectView.tsx`, `src/app/app.css`.

**Strings.** Inspector tab `History`. Intro: `Earlier versions of this scene, kept on this device only.` Each row: date and time (`Today 14:32`, `Yesterday 09:10`, `3 March 2027 21:05`), the reason sentence from D3 or `While you were writing` / `When you opened it` / `When you left it`, and `<n> words`. Row actions: `View`, `Keep this version` / `Stop keeping` (a kept version shows a pin icon with the text `Kept`). The view shows the version with a switch `Show what changed since then` (additions and removals marked with both colour and underline / strike-through, never colour alone), and buttons `Restore this version`, `Copy the text`, `Close`. Restore confirm: `Replace the current text with the version from <date>? The current text is kept as a version first.` After: status `Restored the version from <date>.` Empty: `No earlier versions yet. Inkcomplete keeps one when you start changing a scene, and every ten minutes while you write.` Footer: `<n> versions · <size> on this device` and `Clear this scene's history` (confirm `Delete all <n> earlier versions of "<title>"? Versions you chose to keep are deleted too.`).

- [ ] **Step 1: Failing tests** — every string; restore flushes a pending edit, keeps the current text (reason `restore`), writes through the normal save path so the journal, autosave and sync see an ordinary edit, and puts focus back in the editor; restoring while the vault/lock/another tab state forbids editing is refused like any edit; the panel works for bible entries, note pages and screenplay scenes (the diff shows Fountain as plain text); a version is read-only and selectable; the list updates when a new version is kept without a reload; long lists are windowed (1,000 versions render under 100 ms).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: view and restore earlier versions`.

---

### Task 5: Trash in the store and the sync engine

**Files:** modify `src/store/projectStore.ts`, `src/sync/syncEngine.ts`, tests.

**Interfaces:**

```ts
trashIndex(projectId): Promise<{ path: string; id: string; kind: 'scene' | 'bible' | 'picture' | 'copy'; title: string; trashedAt: string; words: number; bytes: number }[]>;   // 'copy' = the extra entries sync makes, "(this device)" / "(other device)"
restoreFromTrash(projectId, path: string): Promise<{ restoredTo: string }>;   // D5; refuses to overwrite a live file — a live file with that id makes the restore a new scene
deleteForGood(projectId, path: string): Promise<void>;   // trash/ paths only; tombstone so the storage copy is removed
emptyTrash(projectId): Promise<{ removed: number }>;
```

`trash()` gains the bookkeeping D5 needs: the scene's former parent id and former previous sibling id, written into the trashed file's front matter as `trashedFrom` (an unknown key to older versions, which preserve it).

- [ ] **Step 1: Failing tests (store)** — each method; restore positions per D5 in all three cases; restoring a scene whose id is live again creates a new id and leaves both; `deleteForGood` on a non-trash path throws and changes nothing; it keeps nothing in history (constraint 4) and removes that item's existing history; `emptyTrash` is one transaction.
- [ ] **Step 2: Failing tests (sync)** — A restores, B (clean) follows: the scene is live on both, the trash copy gone from both and from the storage; A restores while B edits the same trashed text's extra copy → nothing lost; A deletes for good, B clean → B keeps a history version (reason `remote-delete`) then removes its copy (D6); A deletes for good while B restored the same item → the restore wins (the live scene stays; a delete never reaches outside the trash); A empties the trash while B is offline holding a *changed* trash file → B pushes it back and A sees it in the trash again; D6 never fires for a `manuscript/` or `bible/` path; the round 2 and round 3 trash scenarios from step 2 Task 4 still pass. Extend the convergence test with restore, delete-for-good and empty-trash and the widened oracle of constraint 6.
- [ ] **Step 3–4:** implement → PASS. **Commit:** `feat: restore from trash and delete for good, safely across devices`.

---

### Task 6: Trash screen

**Files:** create `src/app/TrashScreen.tsx` + test; modify `src/app/router.ts`, `src/app/Binder.tsx`, `src/app/ViewTabs.tsx`.

**Strings.** A `Trash` link at the bottom of the binder with the count (`Trash · 4`), route `#/p/<id>/trash`. Heading `Trash`. Intro: `Things you moved to the trash stay here until you delete them for good.` Table columns `Name`, `Kind` (`Scene`, `Story bible`, `Picture`, `Extra copy`), `Moved to trash`, `Size`; row actions `View`, `Restore`, `Delete for good`. Above the table: `<n> item(s) · <size>` and `Empty the trash`. Confirms: `Delete "<title>" for good? This cannot be undone. Its earlier versions are deleted too.` and `Delete all <n> item(s) in the trash for good? This cannot be undone.` — the confirm button reads `Delete for good` and is not the default. After restore: `Restored "<title>" to <place>.` with a link `Open it`. Empty: `The trash is empty.` Extra copies carry the help text `A second copy that syncing kept so no text was lost.`

- [ ] **Step 1: Failing tests** — every string and action; `View` shows the text read-only (a picture as an image with its description) and offers the item's history; sorting by date by default; the table is a real table; the count in the binder updates live; focus after an action moves to the next row or the empty message; nothing here is reachable for a live (non-trash) file.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: trash screen`.

---

### Task 7: Space, notices and settings

**Files:** modify the settings screen, `src/app/TopBar.tsx` notice area, `src/history/history.ts`, tests.

**Strings.** Settings section `History on this device`: `Inkcomplete keeps earlier versions of your scenes on this device so you can go back. They are not synced and are not sent anywhere.` Per book: `<title> · <n> versions · <size>` with `Clear history`. A line `Trash: <size>` linking to the trash. Notice when history had to be cut for space: `This browser is short of space, so the oldest earlier versions were removed. Your current text is safe.`

- [ ] **Step 1: Failing tests** — sizes are correct and update; clearing asks first and never touches current text, trash or conflict records; the space notice appears once per session; with history cleared, the next change keeps a version again; the README-level claim "not sent anywhere" is backed by a test that runs a full sync and an assistant request with history present and asserts no request body or storage write contains a history-only text.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: history size, clearing and space notice`.

---

### Task 8: End-to-end, README

**Files:** create `e2e/history.spec.ts`, `e2e/trash.spec.ts`; modify `README.md`, `docs/screenshots/`.

- [ ] **Step 1: e2e** — (history) write, replace the text, open History, view what changed, restore, the old text is back and the replaced text is itself a version; reload, history persists; mark a version to keep. (trash) trash a scene, see it in the trash, restore it to its place; trash again and delete for good, it is gone from the zip export too. (two devices, folder provider) A trashes and deletes for good while B is clean → B's trash empties and B's history has the text; A overwrites a scene that B then pulls → B's History shows `Before changes arrived from another device` and can restore it; settle a conflict → the replaced side is in History. (space) stub the quota so history cannot grow → typing still saves and the notice shows. 390 px wide, no sideways scroll. No request leaves the origin beyond the provider's.
- [ ] **Step 2: README** — "Go back to an earlier version" and "The trash" under "Get going"; in "Your books are yours" and "Security", one sentence each: history is kept on the device only and is not encrypted there; update the backup advice (a zip is still the only copy that survives clearing the browser if no storage is connected); screenshots of the History panel and the trash.
- [ ] **Step 3:** full suite, typecheck, build, e2e — PASS. **Commit:** `docs: history and trash in the README; e2e`.

---

## Out of this plan

- Syncing history between devices; history in the zip; browsing the storage provider's own file versions from inside the app.
- A history view for the book's structure (binder, plot grid, labels) — kept, but not shown (D8).
- Comparing any two versions with each other (only a version against the current text); merging parts of a version.
- Automatic emptying of the trash; a "recently deleted" time limit.
- Encrypting history at rest.

## Self-review

- The user's choice "History and trash" is covered: earlier versions and restore (Tasks 1–4), restore from trash and empty it (Tasks 5–6), and the remaining sync limit — text overwritten by a pull after a hand deletion in the storage — is closed by keeping a version before every pull and remote delete (Task 2), tested by name.
- The one sync-engine behaviour change is D6 (a clean, remotely absent trash file is removed instead of pushed back); it is safe only because Task 2 lands first, so Task 5 depends on Task 2.
- Types defined before use: `Version`, `keep` (1), reasons used (2), `diffWords` (3), trash methods (5).

## Documentation rule (added for every step)

The last task of this step also updates `docs/FEATURES.md` (move this step's row from "Planned" to "Available now", in plain words) and `docs/MANUAL.md` (a section for each new screen and action, using the exact on-screen wording, plus new rows in "If something looks wrong"), and the "Last updated" date in both. The reviewer checks every sentence in the two files against the built app.
