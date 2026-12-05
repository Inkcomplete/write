# Inkcomplete Step 4: Planning — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the writer three planning tools on top of the manuscript: a story bible (characters, places, notes, research), a corkboard (one card per scene, drag to reorder) and a plot grid (scenes by plot lines, with a beat template and a note where a thread goes quiet).

**Architecture:** No new storage concepts. Bible entries are files `bible/<id>.md` in the existing project store, so zip export, sync and conflicts already carry them. Plot lines, cells, the beat template and beat assignments live in `project.json` and change only through read-modify-write store methods, so two tabs or two devices merge instead of overwriting. Corkboard and plot grid are two more views of one book behind the same route, lock and journal as the Write view. Everything in this step is computed locally; nothing calls Claude.

**Tech stack:** as steps 1–3 (TypeScript strict, React, Zustand, Dexie, `@dnd-kit`, Vitest, Playwright). **No new runtime dependencies.**

**Spec:** `docs/superpowers/specs/2026-12-05-inkcomplete-design.md` — §5.1 (project format), §5.4 (bible in the assistant's context; the plot-line gap note), §6 (screens). Visual reference: the Corkboard and Plot grid mockups (same tokens as the design pass in `src/app/app.css`).

**Depends on:** step 2 (sync engine, `mergeManifest`) and step 3 (context builder) merged to `main`. Branch from `main` as `claude/planning-step4`.

---

## Global Constraints

These bind every task. Reviewers check each one.

1. **Text is never lost.** A bible entry's text goes through the same path as a scene's: the synchronous unsaved-text journal (`src/app/unsavedJournal.ts`) on every keystroke, autosave, flush before navigation, recovery on open. No new editor path that skips the journal.
2. **One tab per book** (`src/app/bookLock.ts`) covers all three views. A view never opens a book without the lock.
3. **`project.json` changes are read-modify-write.** Every change to the binder, plot lines, cells, beat template or beats goes through a `ProjectStore` method that loads the current manifest inside one Dexie transaction, applies a pure function and saves. No component holds a manifest and writes it back whole.
4. **Sync-safe.** Anything added to `project.json` is merged by `mergeManifest` per item (per plot line id, per cell key, per scene id), never whole-object last-writer-wins. Unknown manifest keys written by a newer version survive a round trip through this version.
5. **Format.** `formatVersion` stays 1. New keys are optional on read with a default. File names are ids, never titles. Numbering ("3.2") is computed, never stored.
6. **Exact UI strings** given in a task are used verbatim. Plain English, sentence case, no jargon.
7. **Accessible without a mouse.** Every drag has a keyboard or button alternative. The plot grid is a real `<table>` with `<th scope>`. Controls are real `<button>`/`<a>`/`<input>`; focus is visible; focus returns to a sensible place after a dialog or a move.
8. **Design tokens only.** Colours, borders, radii and fonts come from the variables in `src/app/app.css`. Light and dark themes both work; no hard-coded colours.
9. **Small screens.** At ≤760 px the corkboard is one column and the plot grid scrolls sideways inside its own container with the Scene column sticky; the page itself never scrolls sideways.
10. **Nothing leaves the device** because of this step. No network call is added.
11. TDD: failing test first, then code. `npm test`, `npm run typecheck` and `npm run build` pass at the end of every task. Commit per task.

## Review Focus

- A path where typing in a bible entry could be lost (tab close, navigation, lock loss, failed write).
- A manifest write that is not read-modify-write, or a merge that drops a plot line, a cell or a beat.
- Trashing a bible entry on one device and the sync engine re-creating or losing it on another.
- Reordering on the corkboard that changes anything but the binder, or that moves a scene somewhere the binder tree would not allow.
- Keyboard-only use of the corkboard and the plot grid.

## Decisions made in this plan

Record these in the ledger as rulings; the user can overturn them.

- **D1 Bible order is not stored.** Entries are listed from the files, grouped by type, sorted by title. No manifest list to merge. *Cost if wrong:* the writer cannot hand-order characters; adding an order list later is additive.
- **D2 Beats are stored in `project.json` as `beats: Record<sceneId, beatId>`**, merged per scene id like cells. `beatTemplate` holds the template id. Changing template keeps the map; ids that the new template lacks are simply not shown, and come back if the writer switches back. *Cost if wrong:* a stale id sits in the file; harmless.
- **D3 The gap note is titled "Noticed", not "Claude noticed".** It is computed on the device with no Claude call, and the app must not imply otherwise. *Cost if wrong:* a string change.
- **D4 A gap** is three or more consecutive scenes without a cell for a plot line, counted only after that line's first cell (a thread that has not started yet is not quiet). A run that reaches the end of the book counts.
- **D5 Corkboard groups** are the top-level binder folders. Scenes at the top level, outside any folder, form a first group titled "No chapter". Nested folders are flattened inside their top-level group, in manuscript order, each card showing its computed number.
- **D6 Bible entry types** are `character`, `place`, `note`, `research`. Bible entries use only `id`, `title`, `type`, `aliases`, `updated` in front matter (plus preserved unknown keys); scene-only keys are not written.

## File Structure

```
src/project/types.ts          + BibleType, BibleMeta, Manifest.beats
src/project/bibleFile.ts      parse/serialise bible/<id>.md            (new)
src/project/manifest.ts       beats default, unknown-key round trip
src/project/beats.ts          the three templates                      (new)
src/project/plotGrid.ts       rows, gaps — pure                        (new)
src/project/corkboard.ts      groups, move targets — pure              (new)
src/store/projectStore.ts     bible + plot methods
src/sync/mergeManifest.ts     beats merge
src/sync/syncEngine.ts        trash rule covers bible/
src/assistant/…               context builder is fed real bible entries
src/app/router.ts             view + bible routes
src/app/ViewTabs.tsx          Write | Corkboard | Plot grid            (new)
src/app/Binder.tsx            Story bible section
src/app/BibleEditor.tsx       entry editor                             (new)
src/app/Corkboard.tsx, CorkCard.tsx                                    (new)
src/app/PlotGrid.tsx, PlotCell.tsx, GapNotes.tsx                       (new)
e2e/planning.spec.ts                                                   (new)
```

---

### Task 1: Routes and view tabs

**Files:** modify `src/app/router.ts`, `src/app/router.test.ts`, `src/app/ProjectView.tsx`, `src/app/TopBar.tsx`, `src/app/app.css`; create `src/app/ViewTabs.tsx`, `src/app/ViewTabs.test.tsx`.

**Interfaces:**

```ts
export type BookView = 'write' | 'corkboard' | 'plot';
export type Route =
  | { name: 'list' }
  | { name: 'book'; projectId: string; view: BookView; sceneId: string | null; bibleId: string | null };
// #/p/<id>            → write, nothing selected
// #/p/<id>/s/<scene>  → write, scene
// #/p/<id>/b/<entry>  → write, bible entry
// #/p/<id>/corkboard  → corkboard
// #/p/<id>/plot       → plot
export function bookHref(projectId: string, target?: { sceneId?: string; bibleId?: string; view?: BookView }): string;
```

- [ ] **Step 1: Failing tests** — `parseHash` for each of the five shapes and for junk (`#/p/x/unknown` → list); `bookHref` round trips; `ViewTabs` renders a `<nav aria-label="Views">` with three links `Write`, `Corkboard`, `Plot grid`, the current one carrying `aria-current="page"`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Update every existing `bookHref(projectId, sceneId)` caller. `ProjectView` keeps one lock, one journal recovery and one store subscription for all views and switches the main area on `route.view`; for now corkboard and plot render a heading only. Switching view flushes the pending autosave first, exactly as navigating between scenes does. Tabs sit in the top bar after the book title, styled like the mockup's header tabs (accent underline on the current one).
- [ ] **Step 4: Run** all tests, typecheck, build — PASS. **Commit:** `feat: view tabs and routes for corkboard and plot grid`.

---

### Task 2: Bible file format and store methods

**Files:** create `src/project/bibleFile.ts`, `src/project/bibleFile.test.ts`; modify `src/project/types.ts`, `src/store/projectStore.ts`, `src/store/projectStore.test.ts`.

**Interfaces:**

```ts
export type BibleType = 'character' | 'place' | 'note' | 'research';
export const BIBLE_TYPES: readonly BibleType[];
export interface BibleMeta { id: string; title: string; type: BibleType; aliases: string[]; updated: string; extra?: Record<string, unknown>; }
export function parseBibleFile(text: string): { meta: BibleMeta; body: string };
export function serializeBibleFile(meta: BibleMeta, body: string): string;

// ProjectStore
createBibleEntry(projectId: string, type: BibleType, title: string): Promise<BibleMeta>;
readBibleEntry(projectId: string, id: string): Promise<{ meta: BibleMeta; body: string }>;
writeBibleEntry(projectId: string, meta: BibleMeta, body: string): Promise<void>;
bibleIndex(projectId: string): Promise<BibleMeta[]>;      // grouped by BIBLE_TYPES order, then title (locale compare)
trashBibleEntry(projectId: string, id: string): Promise<void>;   // moves bible/<id>.md to trash/<id>.md, leaves a tombstone like trash() does for scenes
```

- [ ] **Step 1: Failing tests** — round trip is byte-stable; unknown front-matter keys survive; a missing or unknown `type` reads as `note`; `aliases` missing → `[]`, a single string → one-element list, blanks and duplicates (case-insensitive) dropped on write; store: create/read/write/index order; `writeBibleEntry` bumps the local revision so sync sees it; `trashBibleEntry` removes it from the index, puts the text in `trash/`, and records what a scene trash records; reading a trashed id throws the store's not-found error.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement**, sharing the front-matter helpers with `sceneFile.ts` rather than copying them. **Step 4:** PASS. **Commit:** `feat: story bible entries in the project store`.

---

### Task 3: Bible survives sync, zip and trash

**Files:** modify `src/sync/syncEngine.ts`, `src/sync/syncEngine.test.ts`, `src/io/zip.test.ts`.

The sync engine deletes a remotely absent file locally only when it is a manuscript file whose trash copy is in the same listing; everything else is pushed again. A trashed bible entry must get the same treatment or the other device will resurrect it.

- [ ] **Step 1: Failing tests** — (a) device A creates a bible entry, sync, device B sees it; (b) A edits, B edits a different entry, both survive; (c) both edit the same entry → a conflict is recorded for `bible/<id>.md` and neither text is lost; (d) A trashes an entry, sync, B's copy leaves the index and B holds `trash/<id>.md`; (e) A trashes while B has unsynced edits to the same entry → B's text is not deleted (conflict, as for scenes); (f) the binder repair rule ("a manuscript file missing from the binder is re-added") does **not** add bible ids to the binder; (g) zip export then import keeps bible entries and their types. Extend the engine's randomized convergence test to create, edit and trash bible entries.
- [ ] **Step 2: Run** — expect (d) and (e) to fail. **Step 3: Implement** by generalising the trash rule from `manuscript/` to `manuscript/` and `bible/` in one place. **Step 4:** PASS, including the convergence seeds. **Commit:** `feat: sync and trash rules cover the story bible`.

---

### Task 4: Story bible in the binder, and the entry editor

**Files:** modify `src/app/Binder.tsx`, `src/app/useProject.ts`, `src/app/ProjectView.tsx`, `src/app/Inspector.tsx`, `src/app/app.css`; create `src/app/BibleEditor.tsx`, `src/app/BibleEditor.test.tsx`; tests alongside.

- [ ] **Step 1: Failing tests** — the binder shows a second section headed `Story bible` under the manuscript tree, with sub-headings `Characters`, `Places`, `Notes`, `Research` (a sub-heading with no entries is hidden), each entry a link to `#/p/<id>/b/<entry>`; a button `Add to story bible` opens a small menu of the four types (`Character`, `Place`, `Note`, `Research`), creates `Untitled <type>` and opens it with the title selected; an empty bible shows `Nothing here yet. Add the people and places of your book.`; the editor area shows a title field, a `Type` select, an `Also called` field (comma-separated aliases, help text `Other names used in the book, separated by commas.`) and the same rich-text editor as a scene; typing writes the journal synchronously and autosaves; switching to a scene and back shows the text; `Move to trash` asks `Move "<title>" to the trash?` via the existing confirm dialog and then selects nothing; the inspector's scene card is replaced by nothing for a bible entry (assistant panel stays).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Reuse `SceneEditor` for the body; generalise the autosave/journal draft key from "scene id" to "file path" (`manuscript/<id>.md` or `bible/<id>.md`) so recovery (`recoverUnsaved`, `recoverBook`) handles both — existing journal entries written under the old key must still be recovered (test this). The draft stays bound to the entry it was typed in.
- [ ] **Step 4:** PASS. **Commit:** `feat: story bible in the binder with an entry editor`.

---

### Task 5: Feed the bible to the assistant

**Files:** modify the step 3 call sites that build context (`src/assistant/…`), and their tests.

The step 3 context builder already takes bible entries and includes those whose title or an alias appears in the current scene (whole word, case-insensitive). Until now it was handed an empty list.

- [ ] **Step 1: Failing tests** — at each call site (fix, continue, notes, ask) the builder receives `bibleIndex` entries with bodies; an entry named in the scene is in the stable block, one not named is not; an alias match counts; changing an unrelated bible entry does not change the stable block's bytes (cache stays warm); with the assistant off, no bible file is read for this purpose.
- [ ] **Step 2–4:** FAIL → implement → PASS. Bible bodies are read once per scene open and after a bible save, not per keystroke. **Commit:** `feat: assistant reads matching story bible entries`.

---

### Task 6: Corkboard

**Files:** create `src/project/corkboard.ts`, `src/project/corkboard.test.ts`, `src/app/Corkboard.tsx`, `src/app/CorkCard.tsx`, tests; modify `src/app/ProjectView.tsx`, `src/app/app.css`.

**Interfaces (pure):**

```ts
export interface CorkGroup { folderId: string | null; title: string; scenes: CorkScene[]; words: number; }
export interface CorkScene { id: string; number: string; title: string; synopsis: string; pov: string; status: SceneStatus; words: number; parentId: string | null; index: number; }
export function corkGroups(binder: BinderNode[], index: SceneIndexEntry[]): CorkGroup[];
/** Where a card dropped before `beforeSceneId` (or at the end of `groupFolderId`) lands in the binder tree. */
export function dropTarget(binder: BinderNode[], sceneId: string, groupFolderId: string | null, beforeSceneId: string | null): { parentId: string | null; index: number };
```

**Strings:** heading `Corkboard`; hint `Drag a card to move its scene in the manuscript.`; button `Add scene`; group header `<level> <n> · <title> · <k> scene(s) · <w> words` (level word omitted when the folder has none; `outline only` in place of the word count when the group's total is 0); empty book `No scenes yet. Add a scene to start your corkboard.`; card menu button `Move…` with items `Move up`, `Move down`, `Move to <group title>` for each other group.

- [ ] **Step 1: Failing tests (pure)** — groups per D5; numbers match `sceneNumber`; word totals; `dropTarget` within a group, across groups, into an empty group, before a scene that sits in a nested folder (lands in that nested folder at that position), and dropping a card onto its own position is a no-op.
- [ ] **Step 2: Failing tests (component)** — cards show number, title, synopsis, POV, status label and word count; the title is a link to the scene in the Write view; `Move down` reorders and the binder in the store changes through `updateBinder` (assert the manifest, and that scene files' revisions did not change); focus stays on the moved card's `Move…` button; a polite live region announces `Moved "<title>" to position <n> in <group>.`; `Add scene` adds `Untitled scene` to the end of the last group (or the top level when there are no folders) and focuses its title for renaming; synopsis is edited in the Write view's scene card, not here.
- [ ] **Step 3: Implement.** `@dnd-kit` sortable across groups with the keyboard sensor enabled; every move goes `updateBinder(projectId, b => moveNode(b, id, target.parentId, target.index))`. Grid: `repeat(auto-fill, minmax(220px, 1fr))`; one column at ≤760 px. Cards are white (surface token) with the 1 px border and the status as a small soft-accent pill.
- [ ] **Step 4:** PASS. **Commit:** `feat: corkboard`.

---

### Task 7: Plot lines, cells and beats in the store and the merge

**Files:** modify `src/project/types.ts`, `src/project/manifest.ts`, `src/store/projectStore.ts`, `src/sync/mergeManifest.ts`, tests for each; create `src/project/beats.ts`, `src/project/beats.test.ts`.

**Interfaces:**

```ts
// Manifest gains: beats: Record<string, string>   (sceneId → beatId; default {})
export interface BeatTemplate { id: 'three-acts' | 'save-the-cat' | 'heros-journey'; title: string; beats: { id: string; title: string }[]; }
export const BEAT_TEMPLATES: readonly BeatTemplate[];

// ProjectStore — each is one read-modify-write transaction
addPlotLine(projectId: string, title: string): Promise<PlotLine>;
renamePlotLine(projectId: string, id: string, title: string): Promise<void>;
movePlotLine(projectId: string, id: string, toIndex: number): Promise<void>;
removePlotLine(projectId: string, id: string): Promise<void>;         // also removes its cells
setCell(projectId: string, sceneId: string, plotLineId: string, text: string): Promise<void>;  // trimmed; '' deletes the key
setBeatTemplate(projectId: string, id: BeatTemplate['id'] | null): Promise<void>;
setBeat(projectId: string, sceneId: string, beatId: string | null): Promise<void>;
```

**Templates** (titles shown to the writer; ids are the kebab-case of the title):

- `three-acts` "Three acts": Setup, Inciting incident, Threshold, Rising action, Midpoint, Crisis, Climax, Resolution.
- `save-the-cat` "Save the Cat": Opening image, Theme stated, Set-up, Catalyst, Debate, Break into two, B story, Fun and games, Midpoint, Bad guys close in, All is lost, Dark night of the soul, Break into three, Finale, Final image.
- `heros-journey` "Hero's journey": Ordinary world, Call to adventure, Refusal of the call, Meeting the mentor, Crossing the threshold, Tests, allies and enemies, Approach, Ordeal, Reward, The road back, Resurrection, Return with the elixir.

- [ ] **Step 1: Failing tests** — manifest: a file without `beats` parses with `{}`; a manifest with an unknown top-level key keeps it after parse → serialise (constraint 4; if `parseManifest` drops unknown keys today, fix that here); an unknown `beatTemplate` id is kept in the file and treated as "none" in the UI. Store: each method; `removePlotLine` drops exactly that line's cells; `setCell` on a missing plot line or scene throws; two interleaved calls from two store instances on the same database both land. Trash: trashing a scene leaves its cells and beat in the file (restore brings them back) — they are ignored while the scene is not in the binder. Merge (`mergeManifest`): beats merge per scene id with the same three-way rule as cells; a same-key clash keeps local and reports a clash sentence `"<scene title>" has a different beat on the other device.`; one side removing a plot line while the other edits one of its cells → the line and the cell are kept and a clash is reported (never silently drop the writer's text).
- [ ] **Step 2–4:** FAIL → implement → PASS. Check with the existing `mergeManifest` property test that merge stays commutative on beats. **Commit:** `feat: plot lines, cells and beats with safe merging`.

---

### Task 8: Plot grid

**Files:** create `src/project/plotGrid.ts`, `src/project/plotGrid.test.ts`, `src/app/PlotGrid.tsx`, `src/app/PlotCell.tsx`, tests; modify `src/app/ProjectView.tsx`, `src/app/app.css`.

**Interface (pure):** `plotRows(manifest, index): { sceneId; number; title; beatId: string | null; cells: Record<plotLineId, string> }[]` in manuscript order.

**Strings:** heading `Plot grid`; hint `Rows are scenes. Columns are plot lines. Empty cells show where a thread goes quiet.`; select label `Beat template` with options `None`, `Three acts`, `Save the Cat`, `Hero's journey`; button `Add plot line`; column headers `Beat`, `Scene`, then plot line titles; empty cell shows `·`; no plot lines yet: `No plot lines yet. Add one for each thread you want to follow, such as a debt, a romance or a secret.`; no scenes: `No scenes yet.`; column menu `Rename`, `Move left`, `Move right`, `Delete plot line`; delete confirm `Delete the plot line "<title>" and its <n> note(s)?`.

- [ ] **Step 1: Failing tests** — `plotRows` order, numbers, trashed scenes absent. Component: a `<table>` with a `<caption class="visually-hidden">`, `<th scope="col">` headers, each row's scene cell a `<th scope="row">` linking to the scene; the `Beat` column is hidden when the template is `None`, otherwise each row has a `<select>` (accessible name `Beat for <scene title>`) of that template's beats plus `—`; a cell is a button named `<plot line>, <scene title>: <text or "empty">`; activating it turns it into a textarea, `Enter` or blur saves through `setCell`, `Shift+Enter` makes a new line, `Escape` cancels; arrow keys move between cells when not editing; an unsaved cell edit is flushed before the view or the book changes; adding a plot line appends a column and puts focus in its title for renaming; deleting asks first and returns focus to `Add plot line`; `Move left` is disabled on the first column.
- [ ] **Step 2–4:** FAIL → implement → PASS. Layout: container `overflow-x: auto`, `Scene` column sticky on the left, minimum column width 180 px, cells in the UI font at the small size, empty cells muted. **Commit:** `feat: plot grid with beat templates`.

---

### Task 9: Where a thread goes quiet

**Files:** modify `src/project/plotGrid.ts` + test; create `src/app/GapNotes.tsx` + test; modify `src/app/PlotGrid.tsx`.

**Interface (pure):**

```ts
export interface PlotGap { plotLineId: string; title: string; fromSceneId: string; toSceneId: string; count: number; toEnd: boolean; lastSceneId: string; }
export function plotGaps(rows: ReturnType<typeof plotRows>, plotLines: PlotLine[], min = 3): PlotGap[];
```

- [ ] **Step 1: Failing tests** — rule D4: no gap before a line's first cell; a run of two is not a gap, three is; several gaps in one line are all reported; a run reaching the last scene has `toEnd: true`; a line with no cells at all reports nothing; fewer than three scenes in the book reports nothing; whitespace-only cells cannot exist (Task 7) but are treated as empty if met.
- [ ] **Step 2: Component tests** — under the table, a `<section aria-labelledby>` headed `Noticed` lists one sentence per gap: mid-book `"<line>" is not in <n> scenes in a row, from <a> to <b>.`; to the end `"<line>" has no scene after <last>. Does it return, or does it end there?` (scene references are `<number> <title>` and link to the scene); the cells in a gap carry a soft warning background (the `--warn-*` tokens — add their dark-theme overrides here, a deferred item from the design pass); no gaps → the section is not rendered; the list updates as cells change without a reload.
- [ ] **Step 3–4:** implement → PASS. No network call, no Claude call (D3). **Commit:** `feat: note where a plot line goes quiet`.

---

### Task 10: Labels, a complete mark, sections and note pages in the Write view

Asked for by the user after the plan was first written. Four small additions to the binder, all stored so that they sync and merge per item.

**Files:** modify `src/project/types.ts`, `src/project/manifest.ts`, `src/project/sceneFile.ts`, `src/project/binder.ts`, `src/project/wordCount.ts`, `src/store/projectStore.ts`, `src/sync/mergeManifest.ts`, `src/app/Binder.tsx`, `src/app/BinderRow.tsx`, `src/app/Inspector.tsx`, `src/app/CorkCard.tsx`, `src/app/app.css`; create `src/app/LabelPicker.tsx`, `src/app/LabelManager.tsx`; tests alongside.

**Format:**

```ts
export type FolderLevel = 'act' | 'part' | 'chapter' | 'section';
export interface Label { id: string; title: string; colour: 'teal' | 'amber' | 'red' | 'blue' | 'violet' | 'grey'; }
// Manifest gains: labels: Label[]                      (default: the three starters below)
// Folder node gains: labels?: string[]; done?: boolean; note?: string   (note = free text, e.g. "sent to Anna 3 March")
// SceneMeta gains:  labels: string[]; done: boolean; page: 'text' | 'note'   (front-matter keys omitted when empty/false/'text')
```

Starter labels in a new book: `Needs review` (amber), `Rework` (red), `Sent for proofreading` (blue). The writer can rename, recolour, add and delete labels.

**Behaviour and strings:**

- **Labels.** Each chapter, section and scene row has a menu item `Labels…` opening a list of checkboxes, with `Manage labels…` at the bottom (rename, colour, `Add a label`, `Delete`; deleting asks `Delete the label "<title>"? It is removed from <n> place(s).`). Labels show as small coloured pills after the title in the binder (title text always present; colour is never the only signal) and on corkboard cards. A label on a folder can carry a short note, field `Note for this label` — this is where "sent for proof regarding…" details go — shown as the pill's tooltip and in the inspector. A filter above the binder, `Show: All` / one label, dims rows without that label.
- **Complete mark.** Menu item `Mark as complete` / `Mark as not complete` on chapters, sections and scenes. A complete row shows a check icon before the title with the accessible text `Complete`. A chapter is not marked automatically; when every scene in it is complete the row offers a one-press `Mark chapter as complete` hint. Group headers on the corkboard show `<k> of <n> complete`.
- **Sections.** `Add section` appears next to `Add chapter` and inside a chapter's menu; it creates a folder with level `section`. Numbering stays computed; a section inside a chapter is numbered `<chapter>.<section>` and its scenes after it.
- **Note pages.** `Add note page` in any folder's menu and at the top level creates a page with `page: 'note'`, titled `Untitled note`, shown with a pencil icon and the accessible text `Note page`. A note page opens in the same editor (same journal and autosave), and is **not part of the book**: left out of word counts, numbering, the corkboard, the plot grid, manuscript export (step 6 DOCX, step 5 PDF/FDX/Fountain) and the assistant's "other scenes" context; it is still in the zip and synced. Menu item `Turn into a scene` / `Turn into a note page` switches it. The inspector shows `Note page · not part of the book.`

- [ ] **Step 1: Failing tests** — format: old files without the new keys parse with defaults and re-serialise to identical bytes (no churn for existing books); new keys round trip; an unknown label id on a row is kept in the file and not shown; an unknown colour reads as `grey`. Store: `setLabels`, `toggleDone`, `setFolderLabelNote`, `addLabel`, `renameLabel`, `removeLabel` (also strips the id from folders in the same transaction; scenes drop a dead id lazily on their next save), `setPageKind` — each read-modify-write. Merge: `labels` list merges per id (rename on one device and recolour on the other both land); a folder's `labels`, `done` and `note` merge per folder three-way, clash keeps this device's with the sentence `"<title>" was labelled differently on the other device. This device's labels are kept.`; a label deleted on one device and applied on the other is kept (never drop the writer's mark silently). Word count and `sceneNumber` skip note pages; corkboard and `plotRows` skip them. UI: every string above; all of it usable with the keyboard; pills meet contrast in both themes.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** Colours come from six new token pairs (`--label-<colour>-bg` / `-fg`) defined for light and dark in `app.css`. **Step 4:** PASS. **Commit:** `feat: labels, complete marks, sections and note pages`.

---

### Task 11: End-to-end, README, screenshots

**Files:** create `e2e/planning.spec.ts`; modify `README.md`, `docs/screenshots/`.

- [ ] **Step 1: e2e** (`CI=1 PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npm run e2e`) — (1) create a book with two chapters and four scenes, open Corkboard, move a card to the other chapter with the keyboard only, open Write and see the binder changed; (2) add a character with an alias, type, reload the page mid-typing, text is there; trash it, it is gone from the binder and present in the exported zip under `trash/`; (3) Plot grid: add two plot lines, fill cells with the keyboard, pick `Three acts`, set a beat, reload, everything is still there; leave one line empty for three scenes and see the `Noticed` sentence; (3b) label a chapter `Needs review`, mark a scene complete, add a section and a note page, reload, all still there, and the book's word count does not include the note page; (4) two tabs: the second tab cannot open the same book's corkboard (one-tab rule); (5) at 390 px wide neither view scrolls the page sideways; (6) no request leaves the origin during the whole run.
- [ ] **Step 2: README** — move "Corkboard and plot grid" from "What's next" to "What it is"; add a short "Plan your book" part under "Get going" (story bible, corkboard, plot grid, one or two sentences each); new screenshots `corkboard.png` and `plot-grid.png` taken at deviceScaleFactor 2 in the light theme, with alt text.
- [ ] **Step 3:** full suite, typecheck, build, e2e — PASS. **Commit:** `docs: planning tools in the README; e2e for corkboard, bible and plot grid`.

---

## Out of this plan

- Screenplay mode and its tab (step 5). Corkboard and plot grid will work for screenplay projects without change, since they read only the binder and scene metadata.
- Claude writing into the plot grid or the bible, and Claude-generated notes about plot (the gap note here is local arithmetic). The assistant only *reads* the bible (Task 5).
- Filtering the corkboard or plot grid by label; due dates or assignees on labels; a history of when a label was set.
- Hand-ordering bible entries, images in bible entries, custom entry types, custom beat templates, editing a template's beat names.
- Restoring from trash in the UI (still a zip-level operation, as for scenes).
- Printing or exporting the corkboard or grid.

## Self-review

- Spec §5.1: bible files with `type` and `aliases` (Task 2); plot grid as `plotLines[]` plus `cells` keyed `sceneId:plotLineId` (Task 7); beat template in `project.json` (Task 7). §5.4: bible entries by name or alias in context (Task 5); gap note from `project.json` only (Task 9). §6: binder shows manuscript tree and story bible (Task 4); corkboard grouped, drag rewrites the binder (Task 6); plot grid with the three templates labelling rows (Task 8).
- One addition to the format beyond the spec's wording: `beats` (D2). The spec says a template "labels rows" without saying where a row's label is kept; this is the smallest place that syncs correctly.
- Types used across tasks are defined before use: `BookView` (1), `BibleMeta` (2), `CorkGroup` (6), `BeatTemplate`/store methods (7), `plotRows` (8), `PlotGap` (9).

## Documentation rule (added for every step)

The last task of this step also updates `docs/FEATURES.md` (move this step's row from "Planned" to "Available now", in plain words) and `docs/MANUAL.md` (a section for each new screen and action, using the exact on-screen wording, plus new rows in "If something looks wrong"), and the "Last updated" date in both. The reviewer checks every sentence in the two files against the built app.
