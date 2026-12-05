# Inkcomplete Step 10: Writing goals and focus — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (1) A writer can set a word target and an optional deadline for a book, and a daily word goal, and see calmly how they are doing: words today, words this session, a streak, words written on each past day, and how many words a day would finish the book on time. (2) A writer can shut everything else out: a focus mode with no binder or bars, the current line kept in the middle of the screen, the other paragraphs faded if they wish, the full screen, and a session timer that never interrupts typing.

**Not in the spec.** Chosen by the user as step 10. This plan is its design; the rulings below stand in for a spec section and the user can overturn them. Step 11 (comments and review) gets its own plan.

**Architecture:**
- *Goals* (target, deadline, daily goal) are a property of the book, so they live in `project.json` under a new optional key `goals` and merge per key like the title.
- *The word record* lives in the book's own files, in a new folder `stats/`, as **one small JSON file per device**: `stats/<deviceId>.json`. A device only ever writes its own file, so two devices never write the same file and sync never has to merge two writers. Each file holds, per calendar day, the words that device added and removed. The totals for a day are the sum over all files. A device counts only words typed into its own editor, never text that arrives by sync, so a word is counted once, on the device where it was typed.
- Counting happens inside the store's existing save of a scene, in the same transaction, and only when the caller asks for it. Only the autosave path and journal recovery ask. Every other path that writes a scene (sync, imports, conflict choices, restores, the assistant) is therefore not counted without having to remember to opt out.
- Pure modules do the arithmetic (calendar days, the file format, merging, streak, pace). The screens only display their results.
- *Focus* is a state of the writing screen, not a new screen. One TipTap extension, installed in both the prose editor and the script editor, does typewriter scrolling and fading. The Fullscreen API is used when the browser offers it; focus mode works without it.

**Tech stack:** as before. **No new runtime dependencies.** The chart is plain SVG written by hand; dates use `Intl.DateTimeFormat`.

**Depends on:** steps 2–9 merged to `main`. In particular: step 3's settings (`src/settings/settings.ts`, `src/app/SettingsView.tsx`, settings sync), step 4's note pages and story bible (step 4 Task 10, Task 4), step 5's script editor and kind-aware paths (`src/editor/ScriptEditor.tsx`, `src/project/paths.ts`, step 5 Tasks 1 and 4), step 7's look settings (`--write-font`, `--write-size`, `--write-leading`, `--write-measure`, step 7 Task 1) and step 8's history (`keep()`, step 8 Tasks 1–2). Branch from `main` as `claude/goals-focus-step10`.

---

## Global Constraints

1. **Nothing leaves the device or the writer's own storage.** No server, account, analytics, tracking, Notification API, push, sound or vibration. The word record is the writer's own data in the book's own folder; it is never sent to Claude and is in the zip like every other file of the book.
2. **Typing is never interrupted.** No dialog, focus change, scroll jump, sound or layout shift is ever caused by a goal, a count or the timer. Counting can never make a save fail: if the record cannot be written, the scene is saved without counting (Task 5).
3. **A word is counted once.** A device writes only `stats/<its own id>.json`. Text that arrives from another device, an import, a conflict choice, a restore or the assistant is never counted. The totals are sums over device files; no file is ever added to itself.
4. **The book format stays safe.** `formatVersion` stays 1. `goals` is optional and omitted when empty, so a book with no goals is byte-for-byte unchanged. No `stats/` file exists until the first counted word. Unknown keys in `project.json` and in a stats file survive a round trip.
5. **Calm.** No notifications, badges, pop-ups, streak-loss warnings, red colours for being behind, confetti or celebration animations. The only change when the daily goal is met is the quiet text `Goal met today`. Pace sentences are neutral facts.
6. **Everything can be switched off** (Task 6): with goals and progress off nothing is counted and nothing is shown; the focus mode options each have their own switch.
7. **The look is respected.** In focus mode the editor keeps the writer's typeface, size, line spacing and page width from step 7 (the script page keeps Courier, step 7 D9), and the light or dark theme. Design tokens only.
8. **`prefers-reduced-motion: reduce`** turns off every transition this step adds. Typewriter scrolling never animates in any case (D13).
9. Exact UI strings as given; plain UK English in sentences. Apostrophes and quotation marks are typographic in the code (’ “ ”), as in the existing strings; this plan types them straight. Numbers use the existing `formatWords` style (`1,203 words`); dates read `5 December 2026`.
10. Accessible: every control is a real `<button>`, `<a>`, `<input>` or `<select>` with a label; focus is visible and returns to a sensible place; the chart has a table alternative; colour is never the only signal. At 390 px wide no new screen scrolls the page sideways.
11. TDD: failing test first. `npm test`, `npm run typecheck`, `npm run build` pass after every task. Commit per task.

## Review Focus

- Any path that counts words it did not see typed on this device (a pull, a conflict choice, an import, a restore, an accepted continuation), or that counts the same save twice.
- A write to another device's `stats/` file, or a sync rule that can lose days from a stats file.
- A day boundary computed in UTC instead of the device's local time, or a calendar step that breaks across a daylight-saving change.
- A scene save that fails because the stats part of the transaction failed.
- Focus mode trapping keyboard users, swallowing Escape that a dialog or the script editor needed, or leaving the browser in full screen after focus mode ends.
- Typewriter scrolling that moves the page while the writer selects with the mouse, or during IME composition.

## Decisions made in this plan

- **D1 What is counted.** The net change in the number of words of a scene's text, measured at each save of that scene from this device's editor: `countWords(new body) − countWords(stored body)`, using the existing `countWords`. Positive changes add to the day's `added`, negative ones to `removed`. Counted: scenes that are part of the book, in the prose and the script editor, and text recovered from the journal after a crash (it was typed on this device). Not counted: note pages and story-bible entries (they are not part of the book, as their word counts are not), trashing or restoring a scene, imports, sync, conflict choices, restoring an earlier version, and words of an accepted Claude continuation (D10). *Why:* the daily goal measures writing; structural actions such as moving a long scene to the trash are not "negative writing", while deleting words inside a scene is part of writing and does count.
- **D2 A day is the device's local calendar date at the moment of the save**, written `YYYY-MM-DD`, worked out with `Intl.DateTimeFormat` in the device's current time zone. A writer who travels gets the date where they are. Words typed just before midnight and saved just after (the save delay is 0.5 s) count for the new day. *Why:* it matches what the writer means by "today"; the save moment is the only moment the count is known.
- **D3 One file per device, with two growing counters per day.** `stats/<deviceId>.json` holds `added` and `removed` for each day, never a net figure, so both numbers only grow. The day's total is the sum over files of `added − removed`. If the same file ever reaches a conflict (two copies of the same device's file, for example after a lost response), the merge takes the larger of each counter for each day, which can never lose a day or count one twice. *Why:* two devices never write the same file, so the normal sync engine carries the record with no new conflict cases; growing counters make the one remaining case a safe, automatic merge.
- **D4 A device** is one browser profile on one computer or phone. Its id is a random 12-character id (`newId()`), made the first time it is needed and kept in this browser's own database, never in synced settings and never derived from the hardware. Clearing the browser's data makes a new id; the old file stays in the book and still counts.
- **D5 Goals belong to the book**, including the daily goal, and are stored in `project.json`: `goals: { target?: number; deadline?: 'YYYY-MM-DD'; daily?: number }`. *Why:* the word record is per book, a writer with two books usually writes them at different paces, and goals stored with the book follow it to every device and into the zip.
- **D6 Streak** is the number of calendar days in a row, ending today if today's goal is already met or else ending yesterday, on which the day's total reached the daily goal. It is worked out from the record with the **current** daily goal; with no daily goal there is no streak. A day with no record counts as zero. *Cost if wrong:* raising the goal can shorten the streak shown; storing the goal of each past day would need a goal history in the book.
- **D7 Pace** stays the same all day: `needed per day = ceil((target − words before today) / days left)`, where `words before today = book total now − today's total` and `days left` counts today and the deadline day. With no target nothing is shown; at or over the target it says so; after the deadline it says so.
- **D8 Targets are in words for every kind of book**, screenplays included. The script editor's page count (step 5) stays where it is. *Cost if wrong:* a page target for scripts is a later addition to `goals`.
- **D9 A session** starts when the book is opened in this tab, and again when the writer starts the session timer. Its count is kept in memory only and ends with the tab.
- **D10 Words of an accepted Claude continuation are not counted** as written: the continuation tells the counter how many words it inserted, and the next counted save of that scene subtracts them from its gain. Accepted typo fixes are counted like typing; they rarely change the number of words.
- **D11 Switching off** (`Count words written each day and show progress`, in Settings, synced like the other settings) stops counting and hides the chip and the Progress screen on every device. Files already in `stats/` are kept and come back into view when it is switched on again. This step has no button that deletes the record (see "Out of this plan").
- **D12 Focus mode is a state, not a route.** It is entered with the `Focus` button or `Ctrl+Shift+F` (Control, not Command, on a Mac too, because Chrome on a Mac uses ⌘⇧F) and left with `Escape`, the same shortcut, or `Leave focus mode`. Reloading the page leaves it. Leaving full screen through the browser (which also takes Escape) leaves focus mode as well, so one press of Escape always gets the writer out. In focus mode the script editor's own "Escape, then Tab" exit is switched off and Escape leaves focus mode instead; outside focus mode it works as before.
- **D13 Typewriter scrolling** keeps the line with the caret at the vertical centre of the visible area (`visualViewport` when present, so a phone keyboard is allowed for), after typing, deleting, pasting and keyboard moves. It does not move after a mouse or touch selection until the next key, and not during IME composition. It jumps, never animates. It applies in focus mode only.
- **D14 Fading** dims every paragraph but the one with the caret. In the script editor the unit is a line, except that a character cue with its parentheticals and dialogue fade or show together. Faded text keeps a contrast of at least 3:1 (`--focus-faded`), so it stays readable. Off by default.
- **D15 The session timer** counts up, or down from a number of minutes the writer chooses (1–240, default 25). It is kept in memory, measured from timestamps so a background tab does not slow it, and lasts until it is stopped or the tab closes. When a count-down reaches zero it shows `Time is up`, stops, and tells screen readers once through a polite live region; nothing else happens.
- **D16 Search and replace across the book**, which `docs/FEATURES.md` listed under step 10, is not in this step. The last task rewords that row and adds search and replace as its own planned row.
- **D17 Shortcut list.** `Ctrl+Shift+F`: enter or leave focus mode. `Escape`: leave focus mode (an open popover closes first). No other new shortcuts.

## File Structure

```
src/goals/days.ts                  calendar days — pure                         (new)
src/goals/stats.ts                 stats file format, record, merge — pure      (new)
src/goals/progress.ts              streak, pace, daily series — pure            (new)
src/goals/device.ts                this device's id                             (new)
src/goals/useProgress.ts           today, session, record in memory (zustand)   (new)
src/project/types.ts, manifest.ts  Manifest.goals; readGoals
src/project/wordCount.ts           bookWordCount (shared with the binder)
src/store/db.ts                    table `local` (schema bump)
src/store/projectStore.ts          setGoals, readStats, counted writeScene, saveMergedStats
src/sync/mergeManifest.ts          goals merge
src/sync/syncEngine.ts             stats/ conflict merge
src/sync/syncScheduler.ts          refresh progress after a pull
src/storage/*Provider.ts           recognise stats/<id>.json
src/io/zip.ts                      stats/ in the import
src/history/history.ts             keep() ignores stats/
src/app/autosave.ts, unsavedJournal.ts, useProject.ts   pass the count option
src/editor/continuePlugin.ts       report accepted words
src/settings/settings.ts, src/app/SettingsView.tsx      goals and focus settings
src/app/GoalsDialog.tsx, ProgressChip.tsx, ProgressView.tsx, DailyChart.tsx   (new)
src/app/router.ts, TopBar.tsx, ProjectView.tsx, Binder.tsx, app.css
src/focus/useFocus.ts              focus state, full screen, Escape             (new)
src/focus/timer.ts                 timer state — pure                           (new)
src/editor/focusExtension.ts       typewriter scrolling and fading              (new)
src/editor/SceneEditor.tsx, ScriptEditor.tsx
src/app/FocusBar.tsx, SessionTimer.tsx                                          (new)
e2e/goals-and-focus.spec.ts                                                     (new)
```

---

### Task 1: Calendar days and the word record file

**Files:** create `src/goals/days.ts`, `src/goals/days.test.ts`, `src/goals/stats.ts`, `src/goals/stats.test.ts`.

**Interfaces:**

```ts
// days.ts
export type Day = string;                                       // 'YYYY-MM-DD'
export function isDay(s: string): boolean;                      // shape and a real calendar date
export function localDay(at: Date, timeZone?: string): Day;     // Intl.DateTimeFormat('en-CA', { timeZone, year, month, day }); undefined = this device's zone
export function addDays(day: Day, n: number): Day;              // calendar arithmetic on the label (Date.UTC), never local midnights
export function daysBetween(from: Day, to: Day): number;        // whole days, negative when `to` is earlier
export function formatDay(day: Day): string;                    // '5 December 2026'
export function formatShortDay(day: Day): string;               // '5 Dec'

// stats.ts
export interface DayCount { added: number; removed: number; }
export interface StatsFile { formatVersion: 1; device: string; days: Record<Day, DayCount>; extra?: Record<string, unknown>; }
export class InvalidStatsError extends Error {}
export const STATS_DIR = 'stats/';
export function statsPath(deviceId: string): string;            // 'stats/<id>.json'
export function deviceOfStatsPath(path: string): string | null; // only /^stats\/([a-z0-9]{12})\.json$/
export function emptyStats(device: string): StatsFile;
export function parseStats(text: string): StatsFile;            // throws InvalidStatsError for bad JSON, wrong formatVersion, missing device
export function serializeStats(f: StatsFile): string;
export function recordDelta(f: StatsFile, day: Day, delta: number): StatsFile;   // delta 0 returns the same object
export function mergeSameDevice(a: StatsFile, b: StatsFile): StatsFile;          // per day, max of added and max of removed (D3)
export function dailyTotals(files: StatsFile[]): Map<Day, number>;               // sum of added − removed per day
```

**The file, exactly** (keys in this order, days sorted, two-space indent, one trailing newline):

```json
{
  "formatVersion": 1,
  "device": "k3j4h5g6f7d8",
  "days": {
    "2026-12-04": { "added": 1530, "removed": 210 },
    "2026-12-05": { "added": 312, "removed": 0 }
  }
}
```

Each day sits on one line, so a file in a folder or a Git repository changes by one line a day. Unknown top-level keys are kept in `extra` and written back after `days`. On read, a day whose key is not a real date, or whose counters are not whole numbers ≥ 0, is left out of the parsed days (and so left out of the totals).

- [ ] **Step 1: Failing tests (days)** — `localDay` for one instant in `Europe/London`, `America/Los_Angeles`, `Pacific/Auckland` and `Asia/Kolkata` gives the expected different dates; 23:59:59 and 00:00:00 local fall on different days; the night the clocks change in `Europe/London` (29 March and 25 October 2026) is one day, not zero or two; `addDays` across month ends, a leap day (`2028-02-29`) and a year end; `daysBetween` is the inverse of `addDays` for ±1,000 days (property test); `isDay('2026-02-30')` is false; `formatDay('2026-12-05')` is `5 December 2026` and `formatShortDay` is `5 Dec`.
- [ ] **Step 2: Failing tests (stats)** — the example above round trips byte for byte; unknown keys survive; days come out sorted whatever order they went in; bad days are dropped and good ones kept; `parseStats` throws `InvalidStatsError` for `{}`, `formatVersion: 2`, invalid JSON; `recordDelta(+120)` then `(−30)` on one day gives `{ added: 120, removed: 30 }`, a new day starts at zero, `0` returns the same object; `mergeSameDevice` is commutative, associative and idempotent (property test) and never lowers a counter; `dailyTotals` sums several files and handles a negative day; `deviceOfStatsPath` refuses `stats/a.json`, `stats/K3J4H5G6F7D8.json`, `stats/x/y.json` and `manuscript/k3j4h5g6f7d8.json`.
- [ ] **Step 3–4:** FAIL → implement → PASS. **Commit:** `feat: calendar days and the per-device word record format`.

---

### Task 2: Streak, pace and the daily series

**Files:** create `src/goals/progress.ts`, `src/goals/progress.test.ts`; modify `src/project/wordCount.ts` + test, `src/app/Binder.tsx`.

**Interfaces:**

```ts
export interface Goals { target?: number; deadline?: Day; daily?: number; }
export function streak(totals: Map<Day, number>, daily: number | undefined, today: Day): number;    // D6
export type Pace =
  | { kind: 'no-target' }
  | { kind: 'reached' }                                                 // book total ≥ target
  | { kind: 'no-deadline'; remaining: number }
  | { kind: 'passed'; remaining: number }                               // deadline before today
  | { kind: 'on'; remaining: number; daysLeft: number; perDay: number }; // D7
export function pace(goals: Goals, bookWords: number, todayTotal: number, today: Day): Pace;
export interface SeriesDay { day: Day; total: number; met: boolean | null; }   // null when there is no daily goal
export function series(totals: Map<Day, number>, daily: number | undefined, today: Day, length: 14 | 30 | 90): SeriesDay[];   // oldest first, days with no record as 0
export function summary(days: SeriesDay[]): { sum: number; average: number; metDays: number; best: SeriesDay | null };
// wordCount.ts
export function bookWordCount(index: SceneIndexEntry[]): number;      // the figure the binder shows (note pages left out, step 4 Task 10)
```

**Pace, exactly:** `remaining = target − bookWords`; if `remaining ≤ 0` → `reached`; no deadline → `no-deadline`; `daysLeft = daysBetween(today, deadline) + 1`; `daysLeft < 1` → `passed`; else `perDay = ceil((target − (bookWords − todayTotal)) / daysLeft)`.

- [ ] **Step 1: Failing tests** — streak: no daily goal → 0; today met and the three days before → 4; today not yet met but yesterday and the day before met → 2 (today does not break it); a gap day stops it; a day with no record stops it; a negative day stops it; a record years long runs in under 50 ms. Pace: each kind; the deadline day itself gives `daysLeft: 1`; `perDay` does not change as `todayTotal` and `bookWords` grow together during a day (property test); rounding is always up. Series: lengths 14, 30 and 90 end today; missing days are 0; `met` is null with no goal. Summary: average counts days with nothing written; `best` is the highest day, the latest of equal days. `bookWordCount` equals the sum the binder showed before the change (the binder now calls it).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: streak and pace arithmetic`.

---

### Task 3: Goals in project.json

**Files:** modify `src/project/types.ts`, `src/project/manifest.ts`, `src/store/projectStore.ts`, `src/sync/mergeManifest.ts`, and their tests.

**Interfaces:**

```ts
// Manifest gains: goals?: Goals            (Goals from src/goals/progress.ts; omitted when it has no key)
export function readGoals(m: Manifest): Goals;   // drops a value that is not a whole number in range or not a real date; never throws
// ProjectStore, one read-modify-write transaction:
setGoals(projectId: string, goals: Goals): Promise<void>;   // empty → removes the key
```

Ranges: `target` 1–10,000,000; `daily` 1–100,000; `deadline` any real date (the dialog refuses past dates; the file may hold one).

**Merge:** `target`, `deadline` and `daily` each merge three-way with the existing `merge3`. A key removed on one side and unchanged on the other is removed. Clash sentences, exactly:
- `The book's target was changed on both devices. It keeps this device's target.`
- `The book's deadline was changed on both devices. It keeps this device's deadline.`
- `The book's daily goal was changed on both devices. It keeps this device's daily goal.`

- [ ] **Step 1: Failing tests** — a manifest without `goals` parses, and serialises to identical bytes; `setGoals({})` on a book without goals writes nothing; a value of the wrong type or out of range stays in the file but `readGoals` leaves it out; store: set, change, clear, and two interleaved `setGoals` calls from two store instances both land when they touch different keys. Merge: each key on one side only is taken; both sides different → this device's value and the matching sentence; both sides the same → no clash; the existing `mergeManifest` property test stays commutative with goals added to its generator.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: book goals in project.json with safe merging`.

---

### Task 4: The stats folder travels with the book

**Files:** modify `src/storage/localProvider.ts`, `src/storage/gdriveProvider.ts`, `src/storage/onedriveProvider.ts` (step 2 Task 12), the S3 provider (step 6), `src/storage/memoryProvider.ts`, `src/storage/providerContract.ts`, `src/sync/syncEngine.ts`, `src/store/projectStore.ts`, `src/io/zip.ts`, `src/history/history.ts` and the step 8 guard test, and their tests.

Today the providers list only `project.json` and `manuscript|bible|trash/<name>.md` (plus what steps 5 and 7 added). The sync engine already handles any listed path, and pushes back a file that is missing remotely unless it is a trashed scene, which is right for `stats/` too.

**Interfaces:**

```ts
// ProjectStore
saveMergedStats(projectId: string, path: string, text: string, expectedLocalRev: number): Promise<boolean>;   // like saveMergedManifest
```

- [ ] **Step 1: Failing tests (providers)** — added to the contract suite, so every provider runs it: `stats/k3j4h5g6f7d8.json` writes, reads back, is listed and keeps the `ifRevision` rules; Drive and OneDrive create the `stats` sub-folder once and reuse it; the folder provider still ignores junk, including `stats/notes.txt`, `stats/.DS_Store` and `stats/k3j4h5g6f7d8.json~`; content type for Drive is `application/json; charset=UTF-8`.
- [ ] **Step 2: Failing tests (sync)** — with two stores and two `MemoryProvider`s over one map: A's `stats/A.json` reaches B and B's reaches A, with no conflict; B never writes `stats/A.json` (assert the provider's write log); a book opened from storage on a new device pulls every stats file; a stats file removed by hand from the storage is pushed back by its device and by any device holding a clean copy; a conflict on a `stats/` path (made by a lost response, using `failNext`) is merged with `mergeSameDevice`, saved through `saveMergedStats` and pushed over the remote revision, records no conflict for the writer, and loses no day from either side; a stats file that cannot be parsed on either side is left as a normal conflict and never merged; the randomized convergence test gains "type in a scene with counting" as an operation and its oracle checks that every device's file ends identical everywhere and that each device's counters never went down.
- [ ] **Step 3: Failing tests (zip, history)** — export already includes `stats/`; import keeps `stats/<id>.json` files exactly (new pattern `/^stats\/[a-z0-9]{12}\.json$/` beside the existing ones) and still ignores any other path under `stats/`; `keep()` is a no-op for `stats/` paths and the step 8 guard test lists `stats/` as exempt (the record is counts, not writing, and is rebuilt by growth; history would fill with it).
- [ ] **Step 4–5:** FAIL → implement → PASS. **Commit:** `feat: per-device word records sync, zip and merge safely`.

---

### Task 5: Counting words as they are saved

**Files:** create `src/goals/device.ts`, `src/goals/useProgress.ts`, tests; modify `src/store/db.ts`, `src/store/projectStore.ts`, `src/app/useProject.ts`, `src/app/autosave.ts`, `src/app/unsavedJournal.ts`, `src/sync/syncScheduler.ts`, `src/editor/continuePlugin.ts` (step 3 Task 9), and their tests.

**Interfaces:**

```ts
// db.ts: a new version after the highest present (4 today; steps 7 and 8 add theirs), table local: 'key'  → { key: string; value: string }
// device.ts
export function deviceId(store: ProjectStore): Promise<string>;    // reads or creates 'deviceId' in `local`; one id per database
// ProjectStore
writeScene(projectId: string, meta: SceneMeta, body: string, opts?: { count?: { device: string; day: Day; discount: number } }):
  Promise<{ counted: number; blocked: boolean }>;
readStats(projectId: string): Promise<{ files: StatsFile[]; unreadable: string[] }>;   // all stats/ files; unreadable paths listed, never thrown
// useProgress.ts (zustand)
interface ProgressState {
  projectId: string | null;
  today: Day;
  totals: Map<Day, number>;              // all devices, as last read
  sessionStart: string;                  // ISO time
  sessionWords: number;
  ownBlocked: boolean;                   // this device's own file is unreadable
  load(projectId: string): Promise<void>;
  refresh(projectId: string): Promise<void>;
  afterSave(projectId: string, counted: number): void;
  newSession(): void;
}
export function noteAssistedWords(projectId: string, sceneId: string, words: number): void;
export function takeAssistedWords(projectId: string, sceneId: string): number;   // returns and clears
```

**`writeScene` with `count`**, inside its existing transaction: if the scene is a note page (`meta.page === 'note'`, step 4 Task 10), or `count` is absent, nothing is counted. Else `raw = countWords(body) − countWords(stored body)`; `counted = raw > 0 ? Math.max(0, raw − discount) : raw`; if `counted !== 0`, read this device's file (or start `emptyStats(device)`), apply `recordDelta(file, day, counted)` and write it through `putFile`. If this device's file exists but cannot be parsed, it is **not** overwritten: nothing is counted and `blocked: true` is returned. If the transaction fails for any reason while counting was asked for, `writeScene` runs once more without counting, so the scene's text is saved (constraint 2). A title-only change has `raw = 0` and does not touch the record.

**Who passes `count`:** `autosave.ts` `write()` (through `useProject.saveScene`, which gains the same optional argument) and `unsavedJournal.ts` `recoverEntry()`, both only when the setting from Task 6 is on, with `day = localDay(new Date())` taken at write time and `discount = takeAssistedWords(...)`. No other caller passes it. The step 3 continuation, when the writer accepts it, calls `noteAssistedWords` with the words it inserted.

**Refreshing:** `useProgress.load` runs when a book opens (and starts the session, D9); `afterSave` adds `counted` to the session and today's total without reading the store; `syncScheduler` calls `refresh` after a pass that pulled anything; a one-minute interval, running only while a book is open, moves `today` on at midnight.

- [ ] **Step 1: Failing tests (store)** — the database upgrade keeps every existing row and adds `local`; `deviceId` is stable across store instances on one database and differs between two databases; typing 120 words then deleting 30 in two saves gives `{ added: 120, removed: 30 }` for that day in `stats/<id>.json`; a save with no `count` changes nothing in `stats/`; a note page is not counted; a title-only save does not write the stats file; an unreadable own file stays byte-for-byte and returns `blocked: true` while the scene is saved; a forced failure in the stats write (stub `putFile` for `stats/` paths to throw) still saves the scene; `discount` reduces a gain but never a loss and never below zero; `readStats` lists files from several devices and names unreadable ones.
- [ ] **Step 2: Failing tests (callers)** — with fake timers: typing in the prose editor and in the script editor is counted once per save; a pull that changes the open scene (step 2 Task 5 path) does not count; `resolveConflict` in all three choices, `importIntoProject`, zip import, the step 8 restore, trash and restore from trash count nothing (assert the stats file is unchanged after each); journal recovery after a simulated crash counts the recovered words once, and a second recovery of the same entry counts nothing; an accepted continuation of 14 words followed by 6 typed words counts 6; two devices (two stores, `MemoryProvider`s, alternate syncs) typing 100 and 50 words in different scenes both show a total of 150 for the day and neither device's own file holds the other's words; the minute interval moves `today` at 23:59 → 00:00 local with fake time and the session count is unchanged by the date change; with the setting off, nothing is counted.
- [ ] **Step 3–4:** FAIL → implement → PASS. **Commit:** `feat: count the words written on this device`.

---

### Task 6: Settings and the goals dialog

**Files:** create `src/app/GoalsDialog.tsx` + test; modify `src/settings/settings.ts`, `src/app/SettingsView.tsx`, their tests, `src/app/app.css`.

**Settings shape** (step 3 `Settings`, added keys; missing or malformed values fall back to these defaults; synced like the rest):

```ts
goals: { on: boolean };                                         // default true
focus: { fullScreen: boolean; typewriter: boolean; fade: boolean };   // default true, true, false
```

**Strings (Settings).** Section `Goals and progress`: switch `Count words written each day and show progress`, help `When this is off, nothing is counted or shown. Words already counted stay in the book's files.` Section `Focus mode`: checkboxes `Use the full screen`, `Keep the line you are typing in the middle of the screen`, `Fade all paragraphs but the one you are in`; help under the section `Enter focus mode with the Focus button or Ctrl+Shift+F. Press Escape to leave.`

**Strings (dialog).** Title `Goals for this book`. Field `Target for the book` with the unit `words` after it, help `Leave empty for no target.` Field `Deadline` (`<input type="date">`, `min` today), help `Optional. Inkcomplete works out how many words a day would finish the book by then.` Field `Daily goal` with the unit `words a day`, help `Words added in a day, on all your devices together.` Buttons `Save` and `Cancel`. Errors, shown under the field and linked with `aria-describedby`: `Enter a whole number of words, or leave it empty.` (not a whole number or out of the Task 3 range) and `Choose today or a later date.`. A deadline without a target is allowed and saved; the Progress screen then shows the deadline without a pace.

- [ ] **Step 1: Failing tests** — defaults; a stored settings object from step 3 without these keys loads with the defaults; changing each switch saves and is seen by `useSettings`; every string above; the dialog opens with the book's current goals, saves through `setGoals` only when something changed, `Cancel` and `Escape` change nothing, focus moves to the first field on open and back to the button that opened it on close; validation for `0`, `-5`, `1.5`, `10000001`, an empty field and yesterday's date; the dialog is a native `<dialog>` with an accessible name and fits a 390 px screen with no sideways scroll.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: goal and focus settings, and the goals dialog`.

---

### Task 7: Progress chip and Progress screen

**Files:** create `src/app/ProgressChip.tsx`, `src/app/ProgressView.tsx`, `src/app/DailyChart.tsx`, tests; modify `src/app/router.ts`, `src/app/TopBar.tsx`, `src/app/ProjectView.tsx`, `src/app/App.tsx`, `src/app/app.css`.

**Route:** `#/p/<id>/progress` → `{ name: 'progress'; projectId }`, beside `conflicts` and `storage` (or as a view of step 4 Task 1's book route if that shape is the one on `main`), with `progressHref(projectId)`. `ProjectView`'s `view` gains `'progress'`; the book stays mounted, so sync keeps running.

**Strings (chip)** — a link to the Progress screen in the top bar, before `Storage`; absent when the setting is off:
- no daily goal: `<n> words today` (`1 word today`; a negative day shows `−35 words today`);
- daily goal not yet met: `<n> of <goal> words today`;
- met: `Goal met today`, after a check icon that is hidden from screen readers.
- At ≤760 px the visible text shortens to `<n>` or `<n> / <goal>` (or the check icon alone when met) and the full sentence stays in the link as visually hidden text.

**Strings (screen).** Heading `Progress`; link `Back to writing`. Intro: `How much you have written, counted on each of your devices and added together.`
- Section `Today`: `<n> words today.` or `<n> of <goal> words today.` or `Goal met today.`; when the streak is 1 or more, `Streak: <n> day(s).` with help `Days in a row on which you met your daily goal. Today counts once you meet it.`; then `This session: <n> words since <HH:MM>.` (24-hour time).
- Section `This book`: with a target, `<total> of <target> words · <pct>%` and a `<progress>` labelled `Progress towards your target` (the percentage is rounded down and may exceed 100); without one, `<total> words. No target set.` Deadline line: `Deadline: <date> · <n> day(s) left.`, or `The deadline is today.`, or `The deadline has passed.` Pace line, only for `on`: `To finish on time, write about <perDay> words a day.`; for `reached`: `You have reached your target.` Button `Set goals…` when no goal is set, otherwise `Change goals…`, opening the Task 6 dialog.
- Section `Words written each day`: `<fieldset>` with legend `Show` and radio buttons `Last 14 days` (default), `Last 30 days`, `Last 90 days`; a summary sentence `<sum> words in the last <n> days, about <average> a day.` followed, when there is a daily goal, by ` Daily goal met on <k> of <n> days.`; the chart; then `<details>` with summary `Show these days as a table` holding a table with caption `Words written each day`, columns `Day`, `Words`, `Daily goal met` (`Yes`, `No`, or `—` without a goal), newest day first.
- Nothing recorded yet: `Nothing counted yet. Words you write from now on are counted here.` in place of the chart and table.
- Footer: `Each device keeps its own count in the book's "stats" folder, so nothing is counted twice. Days follow this device's clock. Nothing is sent anywhere.`
- This device's own file unreadable: a notice `The word count from this device could not be read, so new words are not being counted. The file is stats/<id>.json in the book's folder.`
- Setting off: `Goals and progress are switched off.` and a link `Turn them on in Settings`.

**Chart (`DailyChart`).** Plain SVG drawn at the measured width of its container (`ResizeObserver`), 180 px high, so text keeps its real size at 390 px. One `<rect>` per day, height proportional to `max(total, 0)`, fill `--accent`; each has a `<title>` `<date>: <n> words` for pointer users. The vertical scale runs from 0 to the larger of the highest day and the daily goal, rounded up to a round number, labelled at 0 and at the top. A dashed line in `--muted` at the daily goal, labelled `Goal <goal>`. Day labels under the first, middle and last bar (`5 Dec`). The `<svg>` has `role="img"` and `aria-labelledby` pointing at the summary sentence; bars and labels are `aria-hidden`. No animation. Tokens only, so the dark theme works without extra rules.

- [ ] **Step 1: Failing tests** — every string in each state (no goals, daily only, target only, target and deadline, reached, deadline today, passed, negative day, off, unreadable own file, nothing recorded); chip text and accessible name at both widths (`matchMedia` stubbed); the chip updates after a counted save and after `refresh` without a reload, and does not re-render the editor (render counter); `Goal met today` appears without any live-region announcement, dialog or focus change; the range radios change the number of bars and table rows; table and bars agree day for day; a negative day draws a zero-height bar and shows `−35` in the table; the SVG's text is labelled through the summary; keyboard: every control reachable in order, `Change goals…` returns focus after the dialog; at 390 px no sideways scroll (assert `scrollWidth` of the screen root); route parsing and `progressHref` round trip.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: progress chip and Progress screen with a daily chart`.

---

### Task 8: Focus mode

**Files:** create `src/focus/useFocus.ts`, `src/app/FocusBar.tsx`, tests; modify `src/app/ProjectView.tsx`, `src/app/TopBar.tsx`, `src/editor/ScriptEditor.tsx` (an `escapeLeaves` prop, default `true`), `src/app/SyncStatus.tsx` (a compact form), `src/app/app.css`.

**Interfaces:**

```ts
interface FocusState { on: boolean; enter(): Promise<void>; leave(): Promise<void>; toggle(): Promise<void>; }
export const useFocus: UseBoundStore<StoreApi<FocusState>>;
```

`enter` sets `on`, then, when `settings.focus.fullScreen` is on and `document.fullscreenEnabled`, calls `document.documentElement.requestFullscreen()`; a refusal is ignored (focus mode carries on without full screen). `leave` exits full screen only if focus mode entered it. A `fullscreenchange` to no full-screen element while `on` (the browser's own Escape) calls `leave`. A `hashchange` calls `leave`.

**Behaviour.** The `Focus` button sits in the top bar while a page is open in the editor (a scene, a note page or a story-bible entry) and carries `aria-keyshortcuts="Control+Shift+F"` and the tooltip `Focus mode (Ctrl+Shift+F)`. `Ctrl+Shift+F` toggles it from anywhere in the book. In focus mode the top bar, panel toggles, binder, inspector and scene header get the `hidden` attribute (so their React state is kept and they leave the accessibility tree); the editor pane fills the window (`100dvh`) on `--surface`, the page keeps the step 7 measure and is centred. The save-failure banner and any sync state other than "saved" stay visible. A bar at the bottom (`FocusBar`, 36 px, text `--muted`) holds, from left to right: the session timer (Task 10), `<n> words this session` when goals are on, the compact sync status when it is not "saved", a button `Focus settings` opening a popover with the three checkboxes from Task 6 (changes save to settings), and a button `Leave focus mode`. Entering puts focus in the editor at the same caret and announces once in a polite live region `Focus mode. Press Escape to leave.`; leaving puts focus back in the editor and announces `Left focus mode.`

**Escape** (D12): the focus root listens to `keydown` in the bubbling phase and leaves focus mode on `Escape` when `!event.defaultPrevented && !event.isComposing`. Popovers and dialogs handle their own Escape and call `preventDefault`, so the first Escape closes them. A step 3 continuation that Escape dismisses also calls `preventDefault`. The script editor receives `escapeLeaves={false}` in focus mode, so its own Escape handling does nothing there.

- [ ] **Step 1: Failing tests** — the button appears only with a page open; `Ctrl+Shift+F` enters and leaves, and `Cmd+Shift+F` does nothing; binder, inspector, top bar and toggles are `hidden` and keep their state (an expanded folder is still expanded after leaving); typing in focus mode saves and journals exactly as outside (same autosave path); full screen is requested only when the setting is on and `fullscreenEnabled` is true (stub both); a rejected request leaves focus mode on and shows nothing; Escape leaves and exits full screen; a `fullscreenchange` to `null` leaves; Escape inside the open `Focus settings` popover closes the popover only; Escape during IME composition does nothing; in a screenplay, Escape leaves focus mode and the next Escape then Tab leaves the script as step 5 specifies; navigating to another scene's link (hash change) leaves focus mode; the save-failure banner stays visible; focus lands in the editor on entering and leaving; the two announcements; the computed `--write-font`, `--write-size`, `--write-leading` and `--write-measure` on the editor root are the same in and out of focus mode, and the script editor keeps its Courier stack; dark theme uses the dark `--surface` (test the class and token, not a colour); at 390 px nothing scrolls sideways and the bar wraps onto two lines rather than overflowing.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: focus mode with full screen and Escape to leave`.

---

### Task 9: Typewriter scrolling and fading

**Files:** create `src/editor/focusExtension.ts` + test; modify `src/editor/SceneEditor.tsx`, `src/editor/ScriptEditor.tsx`, `src/app/app.css`.

**Interfaces:**

```ts
/** Pure: how far to scroll so the caret line's middle sits at the middle of the visible area. */
export function centreDelta(caret: { top: number; bottom: number }, viewport: { top: number; height: number }): number;
export const FocusExtension: Extension;    // installed always in both editors; reads useFocus and settings at run time, so toggling never remounts the editor
/** Pure: the block range that stays bright for a given caret position (D14). */
export function currentUnit(doc: ProseMirrorNode, pos: number, kind: 'prose' | 'script'): { from: number; to: number };
```

**Typewriter** (D13): a ProseMirror plugin view. After a transaction that changed the document or the selection, when focus mode and `settings.focus.typewriter` are on, the last input was a key (tracked from `keydown` / `beforeinput` versus `pointerdown`) and no composition is under way, it reads `view.coordsAtPos(selection.head)` and sets the scroll container's `scrollTop` by `centreDelta`, using `window.visualViewport` (`offsetTop`, `height`) when present and the container's box otherwise. The editor pane gets `padding-block: 50dvh` in focus mode with typewriter on, so the first and last lines can reach the middle. `scroll-behavior` is `auto`.

**Fading** (D14): when focus mode and `settings.focus.fade` are on, a decoration adds class `is-current` to the node range from `currentUnit`; CSS sets `color: var(--focus-faded)` on the other blocks of `.manuscript` and of the script page. New tokens `--focus-faded` for light and dark, each at least 3:1 against `--surface` (test computes the ratio from the token values in `app.css`). `transition: color 120ms` only inside `@media (prefers-reduced-motion: no-preference)`. Toggling either setting dispatches a meta transaction so decorations update at once.

- [ ] **Step 1: Failing tests** — `centreDelta` for a caret above, at and below the middle, and with a visual viewport smaller than the window (keyboard open); the plugin with a stubbed `coordsAtPos`: scrolls after typing, Enter, Backspace, paste and arrow keys; does not scroll after a `pointerdown` selection until the next key; does not scroll between `compositionstart` and `compositionend`, and scrolls once after; does nothing outside focus mode or with the setting off; `currentUnit` in prose is the paragraph, and in a script is the line, or the whole character–parenthetical–dialogue run when the caret is in one; fading adds `is-current` to exactly one unit and none when off; changing the setting while the editor is open updates without remounting (the editor instance is the same object); contrast of `--focus-faded` in both themes; the transition rule sits only inside the reduced-motion media query.
- [ ] **Step 2–4:** FAIL → implement → PASS. Real layout is checked in the Task 11 e2e. **Commit:** `feat: typewriter scrolling and fading in both editors`.

---

### Task 10: Session timer

**Files:** create `src/focus/timer.ts`, `src/focus/timer.test.ts`, `src/app/SessionTimer.tsx` + test; modify `src/app/FocusBar.tsx`, `src/app/TopBar.tsx`, `src/goals/useProgress.ts`.

**Interfaces (pure state, times in milliseconds from `Date.now()`):**

```ts
export type TimerState =
  | { kind: 'idle'; last: { minutes: number; words: number } | null }
  | { kind: 'running'; mode: 'up' | 'down'; lengthMs: number | null; startedAt: number; pausedMs: number }
  | { kind: 'paused'; mode: 'up' | 'down'; lengthMs: number | null; startedAt: number; pausedMs: number; pausedAt: number }
  | { kind: 'done'; lengthMs: number };
export function start(mode: 'up' | 'down', minutes: number | null, now: number): TimerState;
export function pause(s: TimerState, now: number): TimerState;
export function resume(s: TimerState, now: number): TimerState;
export function stop(s: TimerState, now: number, words: number): TimerState;     // → idle with `last`
export function elapsed(s: TimerState, now: number): number;
export function shown(s: TimerState, now: number): string;                        // '12:34', '1:02:05'; count-down shows time left
export function tick(s: TimerState, now: number): TimerState;                     // running count-down at or past its length → done
```

**Strings.** Idle: button `Timer`. Popover heading `Session timer`; radio buttons `Count up` and `Count down`; for count down a field `Minutes` (default 25), help `From 1 to 240.`, error `Enter a whole number from 1 to 240.`; button `Start`. Running: the button shows the time (`12:34`), with the visually hidden prefix `Session timer `, and opens a popover with `Pause` (or `Resume`) and `Stop`. Paused: `12:34 paused`. Count-down finished: `Time is up`, and once, in a polite live region, `Your <n>-minute session has ended.` After `Stop` or the end: `Last session: <m> min · <n> words` until the next start.

**Behaviour.** The timer lives in a zustand store over the pure state. Starting calls `useProgress.newSession()` (D9). One `setInterval` of 1 s runs only while the timer is running and the page is visible; on `visibilitychange` to visible the shown time is recomputed from timestamps. Only `SessionTimer` subscribes to the ticking value, so the editor never re-renders on a tick. The timer shows in the focus bar and, while running or paused, in the top bar beside the progress chip. Nothing about the timer ever moves focus, opens a dialog, scrolls, plays a sound or shows a notification.

- [ ] **Step 1: Failing tests (pure)** — up and down; pause and resume add no time; a count-down reaches `done` exactly at its length; 25 minutes of a throttled tab (one `tick` after 25 minutes) shows `done`, not a drift; `shown` formats under and over an hour; invalid transitions (pause when idle) return the same state.
- [ ] **Step 2: Failing tests (component)** — every string; validation of `0`, `241`, `2.5`; typing in the editor while the timer runs and when it ends keeps focus and caret in the editor and the text saved (the end changes nothing in the document, the selection or `document.activeElement`); the live message is announced once; the session count resets on start and `Last session` shows the session's words and minutes; the editor's render count does not grow with ticks; the interval stops when hidden and when stopped; keyboard use of the popover with Escape closing it first (Task 8 rule); 390 px fits.
- [ ] **Step 3–4:** FAIL → implement → PASS. **Commit:** `feat: session timer that never interrupts`.

---

### Task 11: End-to-end, README, features and manual

**Files:** create `e2e/goals-and-focus.spec.ts`; modify `README.md`, `docs/FEATURES.md`, `docs/MANUAL.md`, `docs/screenshots/`.

- [ ] **Step 1: e2e** (`CI=1 PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npm run e2e`), one spec with these tests: (goals) create a book, open Progress, `Set goals…` with target 50,000, a deadline 30 days ahead and a daily goal of 100; type 60 words → the chip reads `60 of 100 words today`; type 50 more → `Goal met today`, and nothing else on the page changed (no dialog, focus still in the editor); reload → same; the pace sentence matches the formula. (day boundary) with `page.clock` set to 23:58 local, type 30 words, run the clock past midnight, type 20 → the table shows 30 and 20 on two rows and the chip shows `20 of 100 words today`. (two devices, folder provider as in step 2's e2e) device A types 100 words in scene 1, device B 50 in scene 2, both sync twice → each Progress screen shows 150 for today; the folder holds exactly two files in `stats/`; B's file does not contain A's words. (zip) export, import as a new book, the Progress table is the same. (focus) open a scene, press `Ctrl+Shift+F` → binder and top bar are hidden and `document.fullscreenElement` is set; type 60 lines → the caret's centre stays within one line height of the viewport's middle; switch on fading → only the current paragraph has full colour; Escape → back to normal, not in full screen, caret where it was. (screenplay) the same in a screenplay: Tab still changes the line type in focus mode, Escape leaves focus mode, then Escape and Tab leave the script. (look) with typeface Atkinson Hyperlegible and size 22 px from step 7, the editor's computed font family and size are the same in focus mode; in dark colour scheme the focus background is the dark surface. (reduced motion) with `reducedMotion: 'reduce'`, the faded paragraphs' `transition-duration` is `0s`. (timer) start a 1-minute count-down, keep typing, run the clock 61 s → `Time is up`, focus and text untouched. (switch off) turn off goals and progress → no chip, Progress shows the off message, typing adds nothing to `stats/`. (narrow) at 390 px, Progress, the goals dialog and focus mode have no sideways scroll. (privacy) no request leaves the origin during the whole run except the chosen provider's.
- [ ] **Step 2: README** — "Goals and progress" and "Focus mode" under "Get going", two or three sentences each, saying that counts are kept per device in the book's own files and are never sent anywhere; screenshots `progress.png` (light) and `focus.png` (dark) at deviceScaleFactor 2, with alt text.
- [ ] **Step 3: FEATURES.md** — move step 10 from "Planned" to "Available now" in plain words: book target, deadline and daily goal; words today, this session and on each day, with a streak; focus mode with full screen, the current line in the middle, optional fading and a session timer. Add a new planned row for search and replace across the book (D16).
- [ ] **Step 4: MANUAL.md** — a section "Goals and progress" (setting goals, what the chip shows, the Progress screen, how words are counted: per device, net words added, days by the device's clock, what is not counted, where the record is kept) and a section "Focus mode" (entering and leaving, the three options, the session timer), using the exact on-screen wording; a "Keyboard shortcuts" list with `Ctrl+Shift+F` (Control on a Mac too) and `Escape`; new rows in "If something looks wrong": "The word count from this device could not be read…" (what it means; the file to repair or remove), "Today's words look too low after working on another device" (that device has not synced yet), "Focus mode did not go full screen" (the browser or the setting does not allow it; focus mode still works), "Words I wrote yesterday count for today" (saved after midnight, or the device's clock or time zone changed).
- [ ] **Step 5:** full suite, typecheck, build, e2e — PASS. **Commit:** `docs: goals and focus in the README, features and manual; e2e`.

---

## Out of this plan

- Deleting or resetting the word record from inside the app (the files can be removed by hand from the book's folder); editing past days.
- Goals per chapter or per scene beyond the existing scene `wordTarget`; page targets for screenplays (D8); a goal history for past days (D6).
- Writing time statistics (how long the writer wrote each day); the timer is not recorded.
- Reminders, notifications, sounds, ambient noise, and any "streak at risk" message.
- Search and replace across the book (D16).
- A focus mode for the corkboard, plot grid or Progress screen.

## Self-review

- Every part of the chosen scope is covered: target, deadline and daily goal (Tasks 3, 6); per-session count (Task 5, shown in Tasks 7, 8, 10); words per day as history in the book's own storage, one file per device, merged without double counting (Tasks 1, 4, 5); streak and deadline maths (Task 2); chip and Progress screen with an SVG chart and a table (Task 7); switching off (Task 6); focus mode, full screen, Escape (Task 8); typewriter scrolling and fading for both editors (Task 9); a timer that never interrupts (Task 10); dark theme, look settings and reduced motion (Tasks 8, 9, 11); 390 px and the keyboard list (every task, Task 11).
- The one sync change is the automatic merge of a `stats/` conflict with growing counters (D3, Task 4); every other part of the record uses the engine unchanged, because each file has a single writer.
- Counting is opt-in per call (Task 5), so no existing or future write path counts by accident; the tests list every known path that must not count.
- Types defined before use: `Day`, `StatsFile` (1), `Goals`, `Pace`, `bookWordCount` (2), `Manifest.goals`, `setGoals` (3), `saveMergedStats` (4), `deviceId`, counted `writeScene`, `useProgress` (5), settings keys (6), `useFocus` (8), `FocusExtension` (9), `TimerState` (10).

## Documentation rule (added for every step)

The last task of this step also updates `docs/FEATURES.md` (move this step's row from "Planned" to "Available now", in plain words) and `docs/MANUAL.md` (a section for each new screen and action, using the exact on-screen wording, plus new rows in "If something looks wrong"), and the "Last updated" date in both. The reviewer checks every sentence in the two files against the built app.
