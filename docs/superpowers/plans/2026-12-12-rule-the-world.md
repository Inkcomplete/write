# Rule the World Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A fifth view, `Rule the World · world building`: boards of cards the writer moves, groups in areas and links with labelled lines, kept as plain files under `world/` in the book, usable without a mouse through an Outline, and readable by Claude only where the writer switched it on.

**Architecture:** A card is two files (`world/<id>.md`, its title and text, handled like a story bible entry: autosave, journal, History, conflict screen; and `world/<id>.place.json`, its placing) and a board is one (`world/<id>.board.json`). Placing and board files are sets of `{ v, at }` registers merged field by field in a new record phase of the sync engine, never a conflict and never deleted; the trash is a register, not a move. Everything on screen is derived from the files by one pure function (`buildWorld`); the Board is plain page elements on a panned and zoomed surface with one SVG layer for lines, and the Outline and side panel carry every action for keyboard and screen reader.

**Tech Stack:** TypeScript strict, React 19, Vite, TipTap/ProseMirror (the existing `SceneEditor`), Dexie, Zustand, `yaml`, `@dnd-kit` (already here, for reordering boards only), Vitest + Testing Library, Playwright. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-12-rule-the-world-design.md` (binding; read it with this plan). Points it marks *builder's call* are decided there. Its "Left to the builder" items are decided below under **Decisions**.

**Execution:** subagent-driven, one implementer at a time, each task reviewed. Tasks 1–4, 9 and 10 touch storage, sync, the writer's text or what is sent to Claude; 5–8 are screen work; 11 is documents and the end-to-end story.

## Global Constraints

1. **The writer's text is never lost and never silently overwritten.** A card's text is as safe as a scene's: journalled at the keystroke, autosaved, kept in History, guarded while a sync pass pulls, and never deleted except by `Delete for good` or `Empty trash` on the Trash screen.
2. **No new dependency.** `package.json` and the lock file do not change. AGPL-3.0-only; nothing third-party copied in (no code, icons or assets from React Flow, tldraw, Excalidraw or anywhere else).
3. **No request to any other site.** No analytics, no tracking, no server. `e2e/fonts.spec.ts` checks that the built site references no other origin: no `url(http…)` or `@import` of another origin in CSS, no off-origin link in HTML. SVG is drawn in JSX.
4. **Paths of a book's files are built and read in `src/project/paths.ts` only.** `src/project/paths.test.ts` scans every non-test source file for folder and extension literals; no file but `paths.ts` holds a `world/` literal or the two record endings.
5. **Nothing of `world/` reaches the Word export, Markdown export, e-book, printed book, screenplay exports or a shared copy.** It syncs, and goes in the book zip, because the zip holds everything.
6. **Sideworld does not change** in look or behaviour, except that an entry sent from a card shows one line saying where it came from.
7. **Claude:** nothing on a board is sent by opening or editing it. Each feature needs the writer's own key, the book's assistant switch on, and its own new switch in Settings (both off by default). Only Settled cards are rules. Pictures are never sent, only their descriptions. With the new switches off, every existing request is the same bytes as today (instructions, schema, stable context), so no book's cache is disturbed. The model ids in `src/assistant/defaults.ts` are used as they are.
8. **Never a real key, token or secret** in code or tests; obviously fake values only (`e2e/helpers/fakeClaude.ts` `TEST_KEY`).
9. **Light and dark themes through the existing CSS variables** in `src/app/app.css`; no new colour literal outside a variable. `prefers-reduced-motion` respected: no transition or animation on pan, zoom, dimming or the panel when it is set. State is shown by a mark and words, never colour alone. Every control is reachable by keyboard, keeps focus visible, and returns focus where it came from.
10. **Naming** (`docs/brand/BRANDING.md`, `.superpowers/sdd/common/branding-rulings.md`): the module is named `Rule the World` with the plain words `world building` in quieter text wherever it is a destination (tab, page heading, document title); screen-reader names always hold the plain words. Buttons, errors, confirmations, sync, trash and privacy text stay plain. One short dry line is allowed above an empty state's plain instruction, never instead of it. No exclamation marks; UK-neutral spelling as the app has it; typographic quotes and apostrophes (“ ” ’) in on-screen strings, as the app's newer strings have them (the spec writes straight ones; ruling recorded in the decisions file, as plotris-game.md D18 did).
11. **On-screen strings** the spec gives are used exactly; strings this plan gives are used exactly, so tasks agree with each other. Every invented string goes in the decisions file (Task 11).
12. **Works in novels and screenplays.**
13. **Documents:** `README.md`'s support line (the `### Support` section) stays byte-identical. `docs/backstory.md` is never touched. In `docs/MANUAL.md` no existing heading is renamed or renumbered; new sections go at the end (the last is `## 53. Plotris, the game`). Documentation for every task is written once, in Task 11.
14. **Tests on a slow machine:** CI is several times slower than this one. No test asserts right after an async effect: `findBy…`, `waitFor`, `expect.poll`; no fixed sleeps; no timing assertion tighter than the ones written here.
15. **Commands.** Focused unit tests: `npx vitest run <file>`. Before each commit: `npm run typecheck` and `npm run build`, and the tests near the change (the files touched, their direct callers); a task that changes `src/sync/` runs `npx vitest run src/sync` in full. End-to-end: `CI=1 PW_PORT=<own port> PW_CHROMIUM_PATH=/opt/pw-browsers/chromium_headless_shell npm run e2e -- --trace off <spec>` with a port of your own between 4301 and 4399; never `playwright install`; never kill a process you did not start.
16. **Commits:** `git -c user.name=QAnders -c user.email=QAnders@users.noreply.github.com commit -m "<subject>"`; first line under 72 characters; no trailers of any kind (no `Co-Authored-By`, no `Claude-Session`). Never push. `git status` clean after each task.
17. **TDD:** failing test first, seen failing, then the code. The app builds and its tests pass after every task.

## Review Focus

1. **A world that arrives in parts.** A sync pass, a zip or a hand copy can bring a card's text without its placing file, a placing without its text, or a card whose board file is not here yet. The writer expects the tab to open, the card to appear once both are here, and nothing to be invented meanwhile that later beats the real file. *(Tests: Task 1 `buildWorld` cases; Task 2 "text and placing in different passes".)*
2. **Words typed into a card while something else happens to it:** a sync pass pulls a newer text, the tab is closed half a second after the last key, the card or its board is trashed or merged on another device. Every typed word must be in the card, the trash or History afterwards. *(Tests: Task 4.)*
3. **Two devices whose clocks disagree** by hours. A change made now on the device with the slow clock must take effect at once and still stand after both have synced; a removed line must not come back. *(Tests: Task 1 `setReg`; Task 2 merge and two-device cases.)*
4. **Something reaching Claude that the writer did not switch on:** an Idea or Open question as a rule, a card in the trash or on a trashed board, a picture's bytes, a card title that reads as a heading or an instruction; and a novel's existing requests changing by a byte when the switches are off. *(Tests: Tasks 9 and 10.)*
5. **A document that is not shaped like the owner's:** no headings, one heading, a level skipped (H1 then H3), a heading with no text under it, the same title twice, a title that is only Markdown marks, an empty file, a `.docx` that is not one, 300 headings. Import must preview what it will make and never touch an existing board. *(Tests: Task 8.)*

## Decisions

The spec's "Left to the builder" items, each with its reason. Task 11 records them in `docs/superpowers/decisions/rule-the-world.md` with the cost if wrong.

- **D1 File names.** `world/<id>.md` (card text), `world/<id>.place.json` (card placing), `world/<id>.board.json` (board); every id is 12 characters a–z, 0–9 (`newId`). *Why:* the three kinds are told apart by the path alone, so the sync engine routes a file without reading it, and nothing else under `world/` is the app's. A board has no list of its cards (each card names its board), so two devices adding cards to one board never write the same file.
- **D2 Keys.** Placing: `formatVersion: 1`, `card`, then registers `board`, `place` (`{x, y}`), `width` (`s|m|l`), `state` (`idea|settled|question`), `bin` (`no|trash|gone`), `sideworld` (entry id or `null`), and `lines`: an object keyed by the id of the card a line goes to, each `{ label, gone, at }`. Board: `formatVersion: 1`, `board`, registers `name`, `order` (a number), `bin`, and `areas`: an object keyed by area id, each `{ name, rect, gone }` of registers (`rect` is `{x, y, w, h}`). A register is `{ "v": <value>, "at": "<ISO 8601 with zone>" }`. *Why:* one time per thing that can change alone; a line keyed by its target gives "at most one line in each direction" for free; `gone` is how a removal is remembered. Keys a later version adds are kept and written back after the known ones in name order; a file with `formatVersion` above 1 is never merged or written.
- **D3 The trash is a register, not a move.** `bin: trash` hides a card or board and lists it on the Trash screen; nothing moves to `trash/`. `Delete for good` sets `bin: gone` and deletes the card's text file; the small placing and board files stay for ever. *Why:* the engine carries a deletion only for files with a trash copy (anything else deleted on one device is pushed back by the others), and an older build that sees `trash/` would restore a card as a scene into the manuscript. A register converges with no deletion rule. Cost: a few hundred bytes per deleted card stay in the folder.
- **D4 Lines are straight.** A line runs along the segment joining the two cards' centres, from where it leaves the source card's rectangle to where it meets the target's, with an arrowhead at the target; the label sits at the midpoint on a small chip, always horizontal. A pair of opposite lines is drawn 8 px either side of that segment. *Why:* cheapest to draw and to hit-test (distance to a segment), no routing, readable at 500 lines.
- **D5 Free space is to the right.** New arrivals (a moved, restored, merged or imported card, a new area) go at `x = right edge of everything on the board + 80`, `y = top of everything on the board`; an empty board starts at `(80, 80)`. Several cards arriving together are laid in a grid from there: 4 columns, 300 px across, 280 px down. *Why:* never overlaps, needs no search, and the writer can say where new things appear. Sizes: widths `s` 180, `m` 260 (default), `l` 380 px; a card on the board is at most 240 px tall, the rest shown when it is opened.
- **D6 A card's middle,** for "belongs to an area", is the point `(x + width / 2, y + 60)`. *Why:* a card's height comes from its text and the font on one device; membership must be the same on every device and in the Outline, which draws nothing. Of several areas holding that point the smallest wins.
- **D7 Over the token limit,** settled cards are taken board by board in the boards' order, within a board by title (code-point order, then id), each whole or not at all, skipping one that does not fit and going on. *Why:* the order does not change when cards are moved, so tidying a board never costs a fresh cache, and one very long card does not shut out the rest. The Outline marks each card left out.
- **D8 Reading order** on a board: by `Math.round(y / 60)`, then `x`, then id.
- **D9 Lists and struck-through text** from an imported document are kept as Markdown in the card's text (`- item` and `1. item` one paragraph each, `~~struck~~`), and a deeper heading as a bold paragraph: the editor shows them as typed text, as it does for a Sideworld entry, because it has no list or strike formatting and gets none here (constraint 6).
- **D10 Dragging empty board pans; Shift + dragging empty board draws the selection box** (the spec asks for both on a plain drag).

## File Structure

| File | Responsibility |
|---|---|
| `src/project/paths.ts` | + the `world/` grammar (D1) |
| `src/world/types.ts` | `Reg`, `Placing`, `BoardFile`, `CardMeta`, `CardState`, `CardWidth`, `Bin` |
| `src/world/registers.ts` | `setReg`, `mergeReg`, `EPOCH` |
| `src/world/cardFile.ts` | card text file: parse, serialise |
| `src/world/records.ts` | placing and board files: parse, serialise, `WorldRecord` |
| `src/world/model.ts` | `buildWorld`: files → boards, cards, lines, trash |
| `src/world/layout.ts` | sizes, free space, grid, reading order, area membership |
| `src/world/geometry.ts` | line segments, edge points, hit-testing (Task 7) |
| `src/world/importPlan.ts` | blocks → boards and cards (Task 8) |
| `src/sync/mergeWorld.ts` | field-by-field merge of placing and board files |
| `src/sync/testing/engineBeforeWorld.ts`, `src/sync/worldOlderBuild.test.ts`, `src/sync/worldSync.test.ts` | frozen engine and its tests; two-device tests |
| `src/store/projectStore.ts` | + the world API (Tasks 2–4, 8) |
| `src/app/useWorld.ts` | the open book's world, the open card, actions |
| `src/app/WorldView.tsx`, `WorldBoards.tsx`, `WorldOutline.tsx`, `WorldCardPanel.tsx`, `WorldDialogs.tsx` | the tab, board list, Outline, side panel, its dialogs |
| `src/app/WorldBoard.tsx`, `WorldBoardCard.tsx`, `WorldLines.tsx`, `worldUndo.ts`, `worldViewMemory.ts` | the Board surface, lines, undo, the view kept on the device |
| `src/app/WorldImport.tsx`, `WorldAsk.tsx` | import dialog; Ask Claude on a card |
| `src/app/world.css` | every style of the feature, imported by `WorldView.tsx` |
| `src/assistant/worldRules.ts`, `worldAsk.ts` | the rules block; a card question's request |
| `e2e/helpers/world.ts`, `e2e/world-*.spec.ts` | helpers and specs |

---

### Task 1: File formats, paths and the world model

**Files:**
- Modify: `src/project/paths.ts`, `src/project/paths.test.ts`, `src/share/shareRecord.ts` (export its time check only)
- Create: `src/world/types.ts`, `registers.ts`, `cardFile.ts`, `records.ts`, `model.ts`, `layout.ts`
- Test: `src/world/registers.test.ts`, `cardFile.test.ts`, `records.test.ts`, `model.test.ts`, `layout.test.ts`

**Interfaces:**
- Consumes: `readFrontMatter`, `str` (`src/project/sceneFile.ts`); `isAppId` (`src/project/ids.ts`); `countWords`.
- Produces (paths.ts): `WORLD_FOLDER = 'world'`; `cardTextPath(id)`, `cardPlacingPath(id)`, `boardFilePath(id): string`; `cardIdOf(path)`, `placingIdOf(path)`, `boardIdOf(path): string | null`; `isCardTextPath(path)`, `isWorldRecordPath(path)` (placing or board), `inWorldFolder(path): boolean`. **`SYNCED_FOLDERS` is not changed in this task** (Task 2 does it, with the engine).
- Produces (types.ts):
  ```ts
  export type CardState = 'idea' | 'settled' | 'question';
  export type CardWidth = 's' | 'm' | 'l';
  export type Bin = 'no' | 'trash' | 'gone';
  export interface Reg<T> { v: T; at: string }
  export interface CardMeta { id: string; title: string; updated: string; extra?: Record<string, unknown> }
  export interface LineRec { label: string; gone: boolean; at: string; extra?: Record<string, unknown> }
  export interface Placing { card: string; board: Reg<string>; place: Reg<{ x: number; y: number }>; width: Reg<CardWidth>; state: Reg<CardState>; bin: Reg<Bin>; sideworld: Reg<string | null>; lines: Record<string, LineRec>; extra?: Record<string, unknown> }
  export interface Rect { x: number; y: number; w: number; h: number }
  export interface AreaRec { name: Reg<string>; rect: Reg<Rect>; gone: Reg<boolean>; extra?: Record<string, unknown> }
  export interface BoardFile { board: string; name: Reg<string>; order: Reg<number>; bin: Reg<Bin>; areas: Record<string, AreaRec>; extra?: Record<string, unknown> }
  ```
- Produces (registers.ts): `EPOCH: string`; `setReg<T>(reg: Reg<T>, v: T, now?: Date): Reg<T>`; `mergeReg<T>(a: Reg<T>, b: Reg<T>): Reg<T>`.
- Produces (cardFile.ts): `parseCardFile(text): { meta: CardMeta; body: string }`, `serializeCardFile(meta, body): string` (front matter `id`, `title`, `updated`, unknown keys kept; exactly as `bibleFile.ts` does, without `type` and `aliases`).
- Produces (records.ts): `MAX_WORLD_RECORD_CHARS = 200_000`; `newPlacing(card: string, boardId: string, at: Date): Placing`; `newBoardFile(board: string, name: string, order: number, at: Date): BoardFile`; `type WorldRecord = { kind: 'placing'; value: Placing } | { kind: 'board'; value: BoardFile }`; `parseWorldRecord(path: string, text: string): WorldRecord | 'newer' | null`; `serializeWorldRecord(r: WorldRecord): string`.
- Produces (model.ts):
  ```ts
  export interface WorldCard { id: string; title: string; body: string; words: number; boardId: string | null; x: number; y: number; width: CardWidth; state: CardState; bin: Bin; binAt: string | null; sideworld: string | null }
  export interface WorldArea extends Rect { id: string; name: string }
  export interface WorldBoard { id: string; name: string; order: number; bin: Bin; binAt: string | null; areas: WorldArea[] }
  export interface WorldLine { from: string; to: string; label: string }
  export interface World { boards: WorldBoard[]; trashedBoards: WorldBoard[]; cards: Map<string, WorldCard>; lines: WorldLine[]; unplaced: string[]; unreadable: number; newer: number }
  export function buildWorld(files: readonly { path: string; text: string }[]): World;
  export function isLive(world: World, card: WorldCard): boolean;            // bin 'no' and on a board in `boards`
  export function cardsOn(world: World, boardId: string): WorldCard[];        // live, in reading order
  export function connectionsOf(world: World, cardId: string): { out: { card: WorldCard; label: string }[]; in: { card: WorldCard; label: string }[] };
  ```
- Produces (layout.ts): `CARD_W = { s: 180, m: 260, l: 380 }`, `CARD_MAX_H = 240`, `GRID = { columns: 4, dx: 300, dy: 280 }`, `FREE_GAP = 80`; `cardMiddle(c: { x; y; width }): { x; y }`; `areaOf(board: WorldBoard, card: WorldCard): WorldArea | null`; `readingOrder<T extends { id; x; y }>(cards: T[]): T[]`; `freeSpot(world: World, boardId: string): { x: number; y: number }`; `gridFrom(origin: { x; y }, count: number): { x; y }[]`.

- [ ] **Step 1: Write the failing tests**

  `paths.test.ts` (added cases):
  - `'world paths'`: `cardTextPath('k3j4h5g6f7d8')` is `world/k3j4h5g6f7d8.md`; `cardPlacingPath` ends `.place.json`; `boardFilePath` ends `.board.json`; each `…IdOf` reads its own path back and is `null` for the other two, for `world/readme.md`, `world/K3J4H5G6F7D8.md`, `world/x/k3j4h5g6f7d8.md`, `world/k3j4h5g6f7d8.md~`.
  - `parsePath`, `splitBookPath`, `isNotePath`, `isPicturePath`, `isStatsPath`, `isSharePath` are null or false for all three world paths.
  - `syncedFileKind(p)` is `'text'` for the three with `[...SYNCED_FOLDERS, WORLD_FOLDER]`, `null` with today's `SYNCED_FOLDERS` list passed explicitly, and `null` for `world/notes.txt` with either.
  - the forbidden list gains `['a world/ literal', /['"`]world\//]` and `['a world record ending', /\.(place|board)\.json/]`.

  `registers.test.ts`:
  - `setReg` on an unchanged value returns the same object; `setReg({ v: 1, at: '2030-01-01T00:00:00.000Z' }, 2, new Date('2026-12-12T10:00:00Z')).at` is `'2030-01-01T00:00:00.001Z'` (a change here always beats what this device holds: Review Focus 3).
  - `mergeReg` takes the later `at`; with equal `at` takes the value whose `JSON.stringify` is greater, the same whichever is first; an `at` that is not a time loses to any that is.

  `records.test.ts`:
  - a placing and a board file round-trip (`parse(serialize(x))` equals `x`); the text is `JSON.stringify` with two-space indent and a final newline, known keys in the order of D2, `lines` and `areas` keys sorted.
  - a top-level key `"colour": "red"` and a key inside a line survive a round trip and are written after the known keys.
  - `formatVersion: 2` → `'newer'`; not JSON, an array, a `card` that is not the path's id, a text longer than `MAX_WORLD_RECORD_CHARS` → `null`.
  - a register with a value this version does not know (`width: { v: 'xl' }`), a missing register, a `place` of `{ x: 'a' }` or `Infinity` → the default (`m`; `idea`; `no`; `{0,0}`; `null`) at `EPOCH`, never a throw; coordinates are rounded to integers and clamped to ±100 000; a label is one line, at most 40 characters.

  `model.test.ts` (files written with the serialisers):
  - one board, two cards, one line: `boards` has it, `cardsOn` lists both in reading order, `lines` is `[{ from, to, label: 'feeds' }]`, `connectionsOf(to).in[0].label` is `'feeds'`.
  - **Review Focus 1:** a text file with no placing → the card is in `cards` with `boardId: null` and its id in `unplaced`; a placing with no text file → no card; a card whose board file is absent → `unplaced`; a card whose board has `bin: gone` → not `unplaced`, `isLive` false; a line to a card that does not exist, to a card with `bin: trash`, or with `gone: true` → not in `lines`; a file that does not parse → counted in `unreadable`, `'newer'` in `newer`, and the rest still builds.
  - a card with `bin: no` on a board with `bin: trash` is not live and is not listed by `cardsOn`; the board is in `trashedBoards`.
  - boards sort by `order`, then id.
  - 300 cards and 500 lines build in under 200 ms.

  `layout.test.ts`: `cardMiddle({ x: 100, y: 100, width: 'm' })` is `{ x: 230, y: 160 }`; `areaOf` picks the smallest of two nested areas and `null` outside; `readingOrder` puts `(300, 62)` before `(100, 118)` and `(100, 62)` before `(300, 62)`; `freeSpot` is `{ 80, 80 }` on an empty board and `right edge + 80, top` otherwise (an `l` card at `x: 100` gives `560`), counting areas; `gridFrom({ x: 0, y: 0 }, 5)[4]` is `{ x: 0, y: 280 }`.

- [ ] **Step 2: Run them and see them fail** — `npx vitest run src/world src/project/paths.test.ts`; expected: the new files do not exist.
- [ ] **Step 3: Implement `paths.ts`** — three regular expressions beside `SHARE_RE`; the header comment gains a paragraph for `world/` in the style of the others; `syncedFileKind` gets a branch for `WORLD_FOLDER` before the generic one.
- [ ] **Step 4: Implement `types.ts`, `registers.ts`, `cardFile.ts`, `records.ts`** — `records.ts` opens with the format rules as a comment, after `src/share/shareRecord.ts`: later builds only add keys; a new value of a known key needs a higher `formatVersion`; every time is ISO 8601 with a zone (reuse the check `shareRecord.ts` has: export its `timeOf`).
- [ ] **Step 5: Implement `model.ts` and `layout.ts`** — `buildWorld` writes nothing and never throws.
- [ ] **Step 6: Run** `npx vitest run src/world src/project/paths.test.ts src/share`, `npm run typecheck`, `npm run build`; expected: all pass.
- [ ] **Step 7: Commit** — `World files: paths, card text, placing and board records`

### Task 2: Sync — field-by-field merge, the record phase, an older build, the zip

**Files:**
- Create: `src/sync/mergeWorld.ts`, `src/sync/testing/engineBeforeWorld.ts`
- Modify: `src/project/paths.ts` (`SYNCED_FOLDERS` gains `WORLD_FOLDER`), `src/sync/syncEngine.ts`, `src/store/projectStore.ts`, `src/io/zip.ts`, `src/storage/providerContract.ts`
- Test: `src/sync/mergeWorld.test.ts`, `src/sync/worldSync.test.ts`, `src/sync/worldOlderBuild.test.ts`, `src/io/zip.test.ts`, `src/project/paths.test.ts`

**Interfaces:**
- Consumes: Task 1's `parseWorldRecord`, `serializeWorldRecord`, `mergeReg`, path functions; `store.writeRawFile(projectId, path, text)` to make world files in tests (the store API comes in Task 3).
- Produces (mergeWorld.ts): `mergePlacing(local: Placing, remote: Placing): Placing`; `mergeBoardFile(local: BoardFile, remote: BoardFile): BoardFile`; `mergeWorldRecord(local: WorldRecord, remote: WorldRecord): WorldRecord`. Every register by `mergeReg`; a line or an area present on one side only is kept; a line on both by the later `at` (equal: by content); unknown keys from both, `local`'s winning.
- Produces (store): `worldSnapshot(projectId)` (as `notesSnapshot`, for `WORLD_FOLDER`); `saveMergedWorld(projectId, path, text, expectedLocalRev, remote: { text: string; remoteRev: string }): Promise<boolean>` (as `saveMergedShare`; throws for a path that is not a world record); `applyCardRemoved(projectId, path, expectedLocalRev): Promise<boolean>` (as `applyTrashRemoved`, for a card text path: keeps the text as a `remote-delete` version first, and refuses without it). `recordConflict` and `listConflicts` leave world records out, as they do share records.
- Produces (engine): world records are handled **before** the text loop, card text in it.

- [ ] **Step 1: Freeze the engine** — copy `src/sync/syncEngine.ts` as it is at this task's first commit to `src/sync/testing/engineBeforeWorld.ts`, with the header and the import-path changes `engineBeforeShares.ts` has (commit id, "never bring it up to date"). No other change.
- [ ] **Step 2: Write the failing tests**

  `mergeWorld.test.ts`:
  - **field by field:** A moves the card (`place` at 10:00), B changes its state (`state` at 10:01) → the merge has both, in either argument order.
  - **lines:** A adds a line to X, B adds one to Y → both; A removes the line to X at 10:05 (`gone: true`), B still holds it from 10:00 → gone; B relabels it at 10:06 → back with B's label.
  - **an older copy never undoes:** `mergePlacing(newer, older)` and `mergePlacing(older, newer)` both serialise to `newer`'s text.
  - **Review Focus 3:** equal times on both sides with different values → the same result in both orders; `merge(merge(a, b), c)` equals `merge(a, merge(b, c))` for three copies of one card (known keys).
  - boards: A renames, B reorders, A adds an area, B trashes the board → all four hold.
  - unknown keys: `local`'s `"colour"` wins, `remote`'s `"pin"` is kept.

  `worldSync.test.ts` (on `twoDevices()` of `src/sync/testing/syncHarness.ts`, over the in-memory storage and, for the first three, S3 and the fake Google Drive as `sharesSync.test.ts` does):
  - `'moving a card on one device while its text is edited on another never reaches the conflict screen'`: after both sync twice, both hold the new place and the new text, `listConflicts` is empty on both.
  - `'two devices adding cards to one board both keep their cards'`.
  - `'a line removed here is not brought back by the other device’s older copy'`.
  - `'both devices edit one card’s text: a conflict, as for a story bible entry'`: `listConflicts` has the card's text path on the second device.
  - **Review Focus 1:** `'text and placing in different passes'`: the storage holds only the text file at the first pass and the placing at the second; after the first, `buildWorld` lists the card in `unplaced` and this device has written no placing file; after the second it is on its board at the other device's place.
  - `'deleted for good elsewhere'`: A's placing says `bin: gone` and A's text file is gone from the storage; B (clean, synced) ends with no text file, a `remote-delete` version holding the text, and the placing still there. With B's text changed and not yet pushed: B keeps its text, pushes it back, and A gets the file again (the card is then listed in the trash).
  - **Review Focus 3:** B's clock is three hours behind (stamps made with `setReg` and a `now` three hours early, over A's copy): B's change is the one both hold after syncing.
  - `'a world record in a newer format is left alone'`: neither merged nor written over, on either side.
  - `'a record the storage lost is put back'`; `'a record that fails to write fails the pass as a text file would'` (`outcome` is not `ok`; it is counted as waiting).

  `worldOlderBuild.test.ts` (modelled line by line on `sharesOlderBuild.test.ts`, `OLD_FOLDERS = ['manuscript', 'bible', 'trash', 'notes', 'images', 'stats', 'shares']`, over every storage):
  - `'the frozen engine knows no rule for world files'`.
  - `'the older device opens and syncs the text; no world file is listed, pulled, changed or removed'`.
  - `'a device on this build and an older one take turns; every world file and the text survive'`, byte for byte.
  - the known limit, measured as the shares test measures its own: an older tab on a device whose database already holds world files.

  `zip.test.ts`: a book with a board, two cards and a line zips and imports to the same world files, byte for byte; a `world/` entry that is none of the three kinds, or whose record does not read as itself, is skipped without a word; a book with no world zips exactly as before (same entry list).

  `paths.test.ts`: `SYNCED_FOLDERS` now ends with `'world'`; `BOOK_FOLDERS` unchanged.

- [ ] **Step 3: Run them and see them fail** — `npx vitest run src/sync/mergeWorld.test.ts src/sync/worldSync.test.ts src/sync/worldOlderBuild.test.ts src/io/zip.test.ts`.
- [ ] **Step 4: Implement `mergeWorld.ts`.**
- [ ] **Step 5: Implement the store's three methods and the two conflict filters.**
- [ ] **Step 6: Implement the engine.**
  - `SYNCED_FOLDERS` gains `WORLD_FOLDER`; `providerContract.ts` gains the two cases it has for share records, for the three world kinds and strays under `world/`.
  - `run()`: world record paths are taken out of `paths` and handled first by `syncWorldRecords(paths)`, from `store.worldSnapshot`; a tombstone for one is dropped (the app never deletes a record). *Why first:* a device must hold `bin: gone` before the text pass meets the missing text file, or it would push the text back.
  - `handleWorldRecord(path, local, remote)` follows `handleShare` branch for branch with `parseWorldRecord` / `mergeWorldRecord` / `serializeWorldRecord` / `saveMergedWorld`, plus: `'newer'` on either side is left alone as `handleRecord` leaves a newer word record. Unlike `syncRecords`, an error is not swallowed: it ends the pass as a text file's would (the arrangement is the writer's work).
  - `handleRemotelyAbsent`: for `isCardTextPath(path)`, the file is removed here (`applyCardRemoved`) only when it is clean, was synced, the pass may pull, the listing shows this book's `project.json`, a direct read confirms it is gone, and this device's placing for the card reads `bin: gone`; otherwise it is pushed again.
  - `openRemoteProject`: a world record that cannot be read or stored never stops the book from opening (the exception stats and shares have).
  - `countWaiting` (`src/sync/syncScheduler.ts`) and `StorageView.tsx`'s `record` are left as they are: a world file waiting to go up does make the book "not saved yet".
- [ ] **Step 7: Implement the zip** — `readZip` wants the three world kinds (ids by `ID_RE`); `importZip` keeps a world record that reads as one exactly as it is, and rewrites a card text file only when its front-matter id is not the file's (as an entry is).
- [ ] **Step 8: Run** `npx vitest run src/sync src/io src/project/paths.test.ts src/storage`, `npm run typecheck`, `npm run build`; expected: all pass, the frozen engines' older tests included.
- [ ] **Step 9: Commit** — `Sync: world files merge field by field, never a conflict`

### Task 3: The store — boards, cards, lines, trash, restore, merge, move

**Files:**
- Modify: `src/store/projectStore.ts`, `src/history/history.ts`
- Test: `src/store/projectStore.world.test.ts`, `src/export/world.absent.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces (all on `ProjectStore`, each one transaction over `db.files` (+ `db.tombstones`), each writing through `putFile` so it is pushed like any change; a placing or board file is always written as *read again, changed with `setReg`, merged with what is stored*, so a change made meanwhile in another tab or by a sync pass is kept):
  ```ts
  worldFiles(projectId): Promise<{ path: string; text: string }[]>
  createBoard(projectId, name: string): Promise<string>
  changeBoard(projectId, boardId, change: { name?: string; order?: number }): Promise<boolean>
  setArea(projectId, boardId, areaId: string, change: { name?: string; rect?: Rect; gone?: boolean }): Promise<boolean>   // makes the area when new
  createCard(projectId, input: { boardId: string; title: string; body?: string; x: number; y: number; width?: CardWidth; state?: CardState }): Promise<string>
  readCard(projectId, id): Promise<{ meta: CardMeta; body: string }>                         // NotFoundError when no text file
  writeCard(projectId, meta: CardMeta, body: string, options?: WriteOptions): Promise<void>   // as writeBibleEntry: refuses a missing card, keeps History
  placeCards(projectId, changes: { id: string; boardId?: string; x?: number; y?: number; width?: CardWidth; state?: CardState; sideworld?: string | null }[]): Promise<number>
  setLine(projectId, from: string, to: string, change: { label?: string; gone?: boolean }): Promise<'set' | 'same' | 'no-card'>
  flipLine(projectId, from: string, to: string): Promise<'flipped' | 'taken' | 'no-line'>     // 'taken': a line the other way exists
  trashCards(projectId, ids: string[]): Promise<void>
  trashBoard(projectId, boardId): Promise<void>
  restoreCard(projectId, id): Promise<TrashRestore>
  restoreBoard(projectId, boardId): Promise<TrashRestore>
  mergeBoards(projectId, fromId, intoId): Promise<MergeUndo | null>
  undoMerge(projectId, undo: MergeUndo): Promise<void>
  moveCardToBoard(projectId, id, boardId): Promise<boolean>                                  // free space (D5); lines kept
  worldWordCount(projectId): Promise<number>                                                  // live cards only
  ```
  `MergeUndo = { fromId: string; intoId: string; areaId: string; cards: { id: string; x: number; y: number }[] }`.
- Extends: `TrashKind` gains `'card' | 'board'`; `TrashItem` gains `cards?: number` (a board's); `TrashRestore.kind` gains `'card' | 'board'`, `TrashRestore.where` gains `'board' | 'other-board' | 'new-board'`, and `TrashRestore` gains `boardId?: string`, `boardTitle?: string`. `trashIndex` lists world rows (their `path` is the card's text path or the board's file path); `restoreFromTrash(path)` and `deleteForGood(path)` take those two kinds of path and throw `NotInTrashError` for a world path that is not in the trash; `emptyTrash` takes them too; `removedFromTrash` and `restoreRemoved` know a card (it comes back as a new Idea card, by `restoreCard`'s rule for a board that is gone). `history.ts` `itemIdOf` reads a card's id from its text path.

- [ ] **Step 1: Write the failing tests** (`projectStore.world.test.ts`, on `freshStore()`; the world is read back with `buildWorld(await store.worldFiles(id))`):
  - `'a new board is last in the order; renaming and reordering keep the other'`.
  - `'a new card has a text file and a placing file and nothing else changes'`: every other file row (`text`, `localRev`, `remoteRev`, `dirty`) and `project.json` are identical before and after `createCard`, `placeCards`, `setLine`, `setArea`, `trashCards`.
  - `'placeCards moves three cards in one write each and leaves their text files untouched'`.
  - `'at most one line in each direction'`: a second `setLine(a, b, { label: 'needs' })` relabels; `setLine(b, a, {})` makes the other direction; `flipLine(a, b)` with `b → a` present is `'taken'` and changes nothing; otherwise `a → b` is gone and `b → a` holds its label.
  - `'a change over a stored time in the future still takes effect'` (Review Focus 3): the stored placing's `state.at` is tomorrow; `placeCards([{ id, state: 'settled' }])` → `buildWorld` says settled.
  - `'trash and restore a card'`: `trashIndex` has one row `{ kind: 'card', title: 'Devourers' }`; its lines are not in `world.lines`; `restoreCard` gives `where: 'board'` and the lines are back.
  - `'trash a board'`: one row `{ kind: 'board', title: 'Magic', cards: 12 }` and no card rows; `restoreBoard` brings back the board, its areas, its cards and their lines, including a line to another board.
  - `'a card trashed on its own, its board then deleted for good'`: `restoreCard` puts it on the first board at `freeSpot` (`where: 'other-board'`, `boardTitle`); with no board left it makes `Restored cards` (`where: 'new-board'`).
  - `'delete a card for good'`: the text row is gone, a tombstone stands if it was ever pushed, the placing reads `bin: gone`, its History is cleared; `deleteForGood` on a card that is not in the trash throws `NotInTrashError` and changes nothing.
  - `'delete a board for good takes its cards'`; `'emptyTrash takes cards and boards'` and counts them in `removed`.
  - `'mergeBoards'`: every card of `from` is on `into`, together, with the offsets between them kept, inside a new area named after `from` whose rectangle holds every card's middle and starts at `freeSpot(into)`; lines are as before; `from` reads `bin: gone` and is in no list; `undoMerge` puts every card back at its old place, removes the area and brings the board back. Merging a board into itself, or a board in the trash, is `null`.
  - `'writeCard keeps the stored text as a version'` (as `projectStore.history.test.ts` does for an entry) and `'writeCard refuses a card whose text file is gone'`.
  - `'worldWordCount counts live cards only'`.

  `src/export/world.absent.test.ts`: a novel and a screenplay, each built twice (with and without a board of three cards and a line): the Word export, the Markdown export, the e-book, the print document, the Fountain/FDX/PDF text and a shared copy's document are byte-identical in both. (Use the entry points the existing export tests use.)

- [ ] **Step 2: Run and see them fail** — `npx vitest run src/store/projectStore.world.test.ts src/export/world.absent.test.ts`.
- [ ] **Step 3: Implement the read and the two private helpers** — `worldFiles` (key range over `WORLD_FOLDER`), `updatePlacing(projectId, cardId, change: (p: Placing) => Placing)`, `updateBoardFile(projectId, boardId, change)`; nothing is written when the result serialises to what is stored.
- [ ] **Step 4: Implement boards, cards, lines, areas, `moveCardToBoard`, `worldWordCount`.** Names: a new board with an empty name is `Untitled board`; a title is trimmed to one line, at most 200 characters.
- [ ] **Step 5: Implement the trash:** `trashCards`, `trashBoard`, `restoreCard`, `restoreBoard`, the world rows of `trashIndex` (a board's `title` is its name; `words` and `bytes` are its cards' sums; `trashedAt` is the `bin` register's time), the two dispatches, `emptyTrash`, `removedFromTrash`/`restoreRemoved`. Deleting for good: the tombstone first, then the text row, then `bin: gone`.
- [ ] **Step 6: Implement `mergeBoards` and `undoMerge`.** The area's rectangle: the cards' bounding box (each `CARD_W[width]` wide, `CARD_MAX_H` tall) with 40 px on every side and 40 more on top.
- [ ] **Step 7: Run** `npx vitest run src/store src/history src/export/world.absent.test.ts src/app/TrashScreen.test.tsx`, `npm run typecheck`, `npm run build`; expected: all pass.
- [ ] **Step 8: Commit** — `Store: boards, cards, lines, the trash and merging for world files`

### Task 4: A card's text is as safe as a scene's — the open card, drafts, sync guard, conflicts, History, Wordict

**Files:**
- Create: `src/app/useWorld.ts`
- Modify: `src/app/autosave.ts`, `src/app/unsavedJournal.ts`, `src/app/useProject.ts` (load and refresh also load the world), `src/sync/syncScheduler.ts`, `src/store/projectStore.ts` (`resolveConflict`, `restoreVersion`, `pictureUses`, `titleOfFile`), `src/app/ConflictView.tsx`, `src/app/restoreVersion.ts`, `src/app/historyWords.ts`, `src/app/InsertPicture.tsx` (`PictureWhere` gains `'card'`), `src/goals/placeTime.ts` callers, `src/app/UnProgress.tsx`, `src/app/router.ts`
- Test: `src/app/useWorld.test.ts`, `src/app/autosave.card.test.ts`, `src/app/unsavedJournal.card.test.ts`, `src/sync/syncScheduler.world.test.ts`, `src/store/projectStore.world.conflict.test.ts`, `src/app/WordictView.unprogress.test.tsx`, `src/app/router.test.ts`

**Interfaces:**
- Consumes: Task 3's store API.
- Produces (router.ts): `BookView` gains `'world'`; `#/p/<id>/world` parses to it; `worldHref(projectId, target?: { board?: string; card?: string }): string` (`?board=…&card=…`); `bookHref(id, { view: 'world' })` gives the same without a query.
- Produces (useWorld.ts, a Zustand store like `src/notes/useNotes.ts`):
  ```ts
  export interface WorldState {
    projectId: string | null; world: World;
    openCardId: string | null; card: { meta: CardMeta; body: string } | null; cardMissing: string | null;
    load(projectId: string): Promise<void>;                       // never rejects
    openCard(id: string | null): Promise<void>;
    showPulledCard(projectId: string, id: string, card: { meta: CardMeta; body: string }): void;
    closeCard(projectId: string, id: string): void;
    saveCard(meta: CardMeta, body: string, projectId?: string, keep?: WriteOptions['keep']): Promise<boolean>;
    /** Runs one store change, reads the world again, asks for a sync. Resolves the change's own result. */
    act<T>(change: (store: ProjectStore, projectId: string) => Promise<T>): Promise<T | null>;
  }
  export const useWorld: UseBoundStore<StoreApi<WorldState>>;
  export function resetWorld(): void;
  ```
- Produces (autosave.ts): `PendingSave` gains `{ kind: 'card'; projectId; meta: CardMeta; body }`; `pendingCardSaveFor(projectId, id)`; `useCardDraft(projectId)` (as `useBibleDraft`, reading `useWorld`). (unsavedJournal.ts): `CARD_JOURNAL_PREFIX = 'inkcomplete:unsaved-card:'`; `DraftKind` gains `'card'`; `journalCardEdit(…)`, `cardJournalEntry(projectId, id)`; `recoverUnsaved` and `recoverBook` apply card records with `writeCard`.
- Produces: `HistoryItemKind` gains `'card'` (word: `card`); `store.restoreVersion` resolves `{ kind: 'card', id, changed }`.

- [ ] **Step 1: Write the failing tests** (Review Focus 2 lives here)
  - `autosave.card.test.ts`: `'a card edit is journalled at once and written after SAVE_DELAY_MS'`; `'flushPendingSave writes a card with the scenes'`; `'a failed card save stays pending and is tried again'`; `'card words are not counted as progress'` (the day's counted words are unchanged after typing 50 words into a card).
  - `unsavedJournal.card.test.ts`: `'a card typed into and the tab closed: the next start writes it'` (a record under `CARD_JOURNAL_PREFIX`, store untouched → after `recoverUnsaved` the card's body is the typed one and the record is gone); `'a record for a card whose text file is gone is kept as a new Idea card on the first board'` (never dropped).
  - `syncScheduler.world.test.ts` (as `syncScheduler.test.ts` does for an entry): `'text pulled into the open card with no edit waiting is shown at once'`; `'text pulled while the writer types in the card: the typed text stays, and the next pass makes a conflict'`; `'the card’s text removed by a pass while typed in: the file stays and is pushed back'`; `'a card trashed on another device while open here: its panel closes only once nothing is being typed, and the words are in the trashed card'`; `'a pass that changes only placing files reloads the world and never the open card’s editor'`.
  - `projectStore.world.conflict.test.ts`: `'Keep this device'` → the card holds this device's text and the other text is a new card titled `Devourers (other device)` in the trash, on the same board; `'Keep other device'` → the other text, with `Devourers (this device)` in the trash and a `conflict` version kept; `'Keep both'` → both live, the copy beside the original at `x + CARD_W[width] + 40`. The placing file is untouched by all three.
  - `useWorld.test.ts`: `'load builds the world and a failed read keeps what is shown'`; `'act reloads and asks for a sync'`; `'opening a card with unsaved text opens from that text'`.
  - `WordictView.unprogress.test.tsx`: with 300 words in Sideworld and 200 on live cards the lore line reads `500 words in Sideworld and Rule the World, 1,000 in the book.`; with no card words it reads as today; a trashed card's words are not counted.
  - `router.test.ts`: `parseHash('#/p/b1/world?card=c1')` is the book route with `view: 'world'`; `worldHref('b1', { board: 'x', card: 'y' })` round-trips.
  - `ProjectView.test.tsx` (added): with the route on `world`, time is credited to `planning`.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement `router.ts` and `useWorld.ts`;** `useProject.load` and `refresh` call `useWorld.getState().load(projectId)` where they call `useNotes`' load.
- [ ] **Step 4: Implement the card draft and journal** in `autosave.ts` and `unsavedJournal.ts` (the generic `useDraft` takes `CardMeta`; no `words` counter is passed).
- [ ] **Step 5: Implement the sync guard** — `syncScheduler.ts` `fileOf` gives `{ kind: 'card' }` for a card text path, `openFileOf` reads `useWorld`'s `openCardId`, and `settleFile` and the watched `applyRemoteDelete` get the branch an entry has, with `cardJournalEntry`, `writeCard`, `showPulledCard`, `closeCard`. After a pass that pulled, the world is loaded again (where the notes are).
- [ ] **Step 6: Implement conflicts, History and pictures** — `resolveConflict` for a card text path as tested; `ConflictView` names it `card` (`This card changed while you were looking. Check it again.`) and reloads an open card after a choice; `restoreVersion` (store and `src/app/restoreVersion.ts`) handles a card; `pictureUses` also reads live cards' text (after the entries); `titleOfFile` reads a card's title.
- [ ] **Step 7: Implement Wordict** — `ProjectView.tsx`: `view === 'world'` is the place `planning`; `UnProgress.tsx` adds `worldWordCount` to the lore figure and names both when card words are above 0.
- [ ] **Step 8: Run** `npx vitest run src/app/autosave src/app/unsavedJournal src/app/useWorld.test.ts src/sync src/store src/app/ConflictView.test.tsx src/app/WordictView.unprogress.test.tsx src/app/router.test.ts src/app/ProjectView.test.tsx`, `npm run typecheck`, `npm run build`.
- [ ] **Step 9: Commit** — `World: card text is journalled, guarded in sync, kept in History`

### Task 5: The tab, the board list, the Outline and the side panel

Fully usable before any canvas exists: after this task every goal of the spec except the drawn Board, import, merge and Claude can be done from the Outline.

**Files:**
- Create: `src/app/WorldView.tsx`, `WorldBoards.tsx`, `WorldOutline.tsx`, `WorldCardPanel.tsx`, `WorldDialogs.tsx`, `worldViewMemory.ts`, `world.css`, `e2e/helpers/world.ts`
- Modify: `src/app/ModuleName.tsx`, `ViewTabs.tsx`, `ProjectView.tsx`, `BibleEditor.tsx`, `src/store/projectStore.ts` (`sendCardToSideworld`)
- Test: `src/app/WorldView.test.tsx`, `WorldOutline.test.tsx`, `WorldCardPanel.test.tsx`, `WorldDialogs.test.tsx`, `ViewTabs.test.tsx`, `ModuleName.test.tsx`, `BibleEditor.test.tsx`, `e2e/world-outline.spec.ts`

**Interfaces:**
- Consumes: `useWorld`, `useCardDraft`, `worldHref`, the store API; `SceneEditor`, `PictureHostFor`, `Modal`, `useMenu`, `HistoryPanel`, `BIBLE_TYPE_LABELS`.
- Produces: `MODULES.world = { name: 'Rule the World', plain: 'world building' }`; `<WorldView projectId kind />`; `<WorldCardPanel projectId cardId onClose />` (the same component in Board and Outline); `worldViewMemory.ts`: `readWorldView(projectId): { mode: 'board' | 'outline'; boardId: string | null; boards: Record<string, { x: number; y: number; zoom: number }> }`, `rememberWorldView(projectId, change)` (`localStorage` key `inkcomplete.world.view.<projectId>`; reading and writing never throw); `store.sendCardToSideworld(projectId, cardId, type: BibleType): Promise<string>` (makes the entry with the card's title and text and `fromCard: <cardId>` in its front matter, which `BibleMeta.extra` keeps, and sets the card's `sideworld` register); `e2e/helpers/world.ts`: `openWorld(page)`, `addBoard(page, name)`, `addCard(page, title, text?)` (through the Outline), `seedWorld(page, title, files)` (builds a book zip with `fflate` and opens it through the app's own zip import, so the app gains no test hook).
- Strings (exact):
  - Tab and heading: `Rule the World` + quiet `· world building`. View switch, a group named `View`: `Board`, `Outline` (`aria-pressed`). Until Task 6, `Board` shows `The board is drawn in the next step.`; that sentence is removed in Task 6.
  - Empty state: `No world yet. The book has been waiting anyway.` then `Add a board, or import a document you already have.` with **Add a board** and **Import a document…** (the second is disabled until Task 8).
  - Board list, a `nav` named `Boards`: one button per board (`aria-current` on the open one) while there are at most 8 and the window is wider than 760 px, else a select named `Board`; **Add a board**; a menu button named `Menu for the board “Magic”` with `Rename`, `Move up`, `Move down`, `Merge into…` (Task 8), `Mark all cards as…` (Task 8), `Move to trash`. Boards are also reordered by dragging (`@dnd-kit/sortable`, as the corkboard does). A new board is `Untitled board` with its name selected.
  - Outline: each board a section (a button with `aria-expanded` in an `h3`), each area a section inside it, then `Not in an area`; a last section `Not on a board yet` for `world.unplaced`, shown only when it has cards. Per board: **Add a card**, **Add an area**; per area menu: `Rename`, `Delete area`. A card row: a tick box named `Select “Devourers”`, then a button with the title (`Untitled card` when empty), the state mark (`✓` or `?`, none for an idea) with the state in visually hidden words, and `3 connections` / `1 connection` / nothing for none. With one or more ticked: `3 cards selected` and `Move to area…`, `Move to board…`, `Change state…`, `Move to trash`.
  - Side panel, a region named `Card`: `Title`; `State`: `Idea`, `Settled`, `Open question`; `Width`: `Narrow`, `Medium`, `Wide`; the editor named `Card text`; `Area: Magic` or `Not in an area` with **Move to area…**; `Connections` (`No connections yet.`); **Link to…**, **Send to Sideworld…** (or **Open in Sideworld**), **Move to board…**, **Move to trash**; a disclosure `History`; **Close**. Ask Claude comes in Task 10.
  - Connections, each a button to the other card: outgoing `feeds → The Emptiness`, without a label `→ The Emptiness`; incoming `← becomes, from Devourers`, without a label `← from Devourers`; on another board ` · Multiverse` is added. Beside each: an input named `Label of the line to The Emptiness` (or `…from Devourers`), `Flip`, `Remove`. A flip that is `'taken'`: `There is already a line from “The Emptiness” to “Devourers”.`
  - Dialogs: `Link “Devourers” to…` with `Search cards`, the results as radio buttons (`The Emptiness · Multiverse`), `Label (optional)`, **Link**, **Cancel**; over 50 results `Showing the first 50. Type more to narrow it down.`; none `No card matches.` — `Move “Devourers” to…` (boards as radio buttons) **Move** — `Move “Devourers” to an area` (the board's areas and `Not in an area`) **Move** — `Send “Devourers” to Sideworld`: `Kind of entry` (`BIBLE_TYPE_LABELS`), `This makes a story bible entry with the card’s title and text. It is a copy: later changes to one do not change the other.`, **Send**, **Cancel**.
  - Status line (`role="status"`), with **Undo** where given: `Moved “Devourers” to the trash.` **Undo** — `Moved the board “Magic” to the trash, with its 12 cards.` **Undo** — `Moved “Devourers” to the board “Multiverse”.` — `“Devourers” is now a story bible entry.` — `Linked “Devourers” to “The Emptiness”.`
  - Files that cannot be shown: `2 files in this book’s world folder could not be read and are left as they are.`; `3 cards were made by a newer version of Inkcomplete and are not shown. Update the app to see them.`
  - In `BibleEditor`, only for an entry whose `meta.extra.fromCard` is a card that exists: `Sent from Rule the World.` and a link `Open the card`.

- [ ] **Step 1: Write the failing tests**
  - `ModuleName.test.tsx`, `ViewTabs.test.tsx`: the tabs read, in order, `Write`, `Make a Scene corkboard`, `Plotris plot grid`, `Rule the World world building`, `Procrastinote notes`; the same in a screenplay with `Script` first; the fourth links to `#/p/<id>/world`.
  - `WorldView.test.tsx`: `'a book with no boards shows the empty state with its two actions'`; `'Add a board makes Untitled board and opens it with the name selected'`; `'on a screen narrower than 760 px it opens in Outline, and Board is still offered'` (`matchMedia` stubbed; a remembered `board` mode is not used there); `'the mode and the open board are remembered on this device'`; `'the document title names the module with its plain words'`; `'unreadable and newer files are said, and nothing is written'`.
  - `WorldOutline.test.tsx`: `'cards are listed under their area in reading order, the rest under Not in an area'`; `'a row says title, state and connections'` (accessible name `Devourers, Settled, 3 connections`); `'Add a card puts Untitled card at the board’s free spot and opens its panel with the title selected'`; `'ticking two rows and Move to trash trashes both, with Undo'`; `'a card with no placing is listed under Not on a board yet and Move to board… places it'` (Review Focus 1); `'Move up is disabled on the first board'`.
  - `WorldCardPanel.test.tsx`: `'typing a title and text is saved through the card draft'` (`waitFor` the stored text); `'changing the state writes the placing file only'`; `'connections are listed as sentences, out then in, with the board named when it is another'` (the four forms above, exactly); `'Remove takes the line away and Flip turns it'`; `'Escape closes the panel and focus returns to the row it was opened from'`; `'Open in Sideworld shows once sent, and Send to Sideworld… again once the entry is in the trash'`; `'History lists the card’s versions and Restore brings one back'`.
  - `WorldDialogs.test.tsx`: `'Link to… finds a card on another board by a word of its title, then of its text; it never offers the card itself or a card in the trash'`; `'a second link the same way changes the label and says nothing is added'`; `'Send to Sideworld makes an entry of the chosen kind with the card’s title and text, and later edits to either leave the other'`.
  - `BibleEditor.test.tsx`: an entry with `fromCard` shows the line and link; one without shows nothing new (its markup is as before).
  - `e2e/world-outline.spec.ts`: with the keyboard alone, in a novel and in a screenplay: open the tab, add a board, add two cards, type a title and text in each, mark one Settled, link them with the label `feeds`, see `feeds → …` in the panel, move one to a second board, trash and Undo; reload and find everything there; `storedFiles` holds the three kinds of world file and `project.json` is unchanged. Dark theme: the panel's text passes on its background (the check `e2e/theme.spec.ts` uses).
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement the module name, the tab and the route in `ProjectView`** (the non-write branch renders `<WorldView>`; the place is already `planning`).
- [ ] **Step 4: Implement `worldViewMemory.ts`, `WorldView`, `WorldBoards`.**
- [ ] **Step 5: Implement `WorldOutline` and the selection bar.**
- [ ] **Step 6: Implement `WorldCardPanel`** — the editor is `SceneEditor` inside `PictureHostFor` with `where="card"`, as `BibleEditor` mounts it, without the assistant plugins and without the notes margin (post-its on cards are a non-goal).
- [ ] **Step 7: Implement `WorldDialogs`, `sendCardToSideworld` and the `BibleEditor` line.**
- [ ] **Step 8: Implement `world.css`** — existing variables only; a `@media (prefers-reduced-motion: reduce)` block that removes every transition of the feature.
- [ ] **Step 9: Run** the unit tests above, `npm run typecheck`, `npm run build`, then `e2e/world-outline.spec.ts`, `e2e/header.spec.ts`, `e2e/bible.spec.ts`, `e2e/theme.spec.ts`.
- [ ] **Step 10: Commit** — `Rule the World: the tab, boards, the Outline and the card panel`

### Task 6: The Board — pan, zoom, cards, drag, selection, areas, keyboard, undo

**Files:**
- Create: `src/app/WorldBoard.tsx`, `WorldBoardCard.tsx`, `worldUndo.ts`
- Modify: `src/app/WorldView.tsx`, `WorldOutline.tsx` and `WorldCardPanel.tsx` (their actions go through the undo stack), `world.css`, `e2e/helpers/world.ts`
- Test: `src/app/worldUndo.test.ts`, `src/app/WorldBoard.test.tsx`, `e2e/world-board.spec.ts`

**Interfaces:**
- Consumes: Task 5's view, `useWorld.act`, `placeCards`, `setArea`, `createCard`, `trashCards`, `restoreCard`, `areaOf`, `cardsOn`, `freeSpot`, `readWorldView`/`rememberWorldView`.
- Produces: `<WorldBoard projectId boardId selected: string[] onSelect(ids: string[]) onOpen(cardId: string) />`; `worldUndo.ts`: `interface UndoStep { undo(): Promise<void>; redo(): Promise<void> }`, `createUndoStack(limit = 100): { push(step: UndoStep): void; undo(): Promise<boolean>; redo(): Promise<boolean>; clear(): void }`, `useWorldUndo()` (one stack per mounted `WorldView`, cleared when it unmounts); pure helpers exported from `WorldBoard.tsx` for tests: `ZOOM = { min: 0.25, max: 2, steps: [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2] }`, `zoomAbout(view: { x; y; zoom }, point: { x; y }, zoom: number): { x; y; zoom }`, `fitView(content: Rect | null, viewport: { w; h }): { x; y; zoom }`, `nearestInDirection(from: WorldCard, cards: WorldCard[], dir: 'left' | 'right' | 'up' | 'down'): WorldCard | null`.
- Behaviour and strings (exact):
  - The surface is one element moved with `transform: translate(x, y) scale(zoom)`; areas, then the line layer (Task 7), then cards. During a drag, a pan or a pinch the transform and the dragged elements are moved through refs inside `requestAnimationFrame`; the store is written once, on release. A card on the board shows its title, state mark and a plain-text excerpt of its text (emphasis marks removed, a picture as `[Picture: <description>]`), at most `CARD_MAX_H` tall; there is no editor on the board.
  - Toolbar: **Card**, **Area**, `Zoom out` (shown `−`), a readout `100%`, `Zoom in` (shown `+`), **Fit**.
  - Pointer: drag a card to move it (all selected cards move with it); click selects one and opens the panel; Shift+click adds or removes; double-click on empty board makes `Untitled card` there with its title selected in the panel; drag on empty board pans; Shift+drag on empty board draws the selection box (D10); wheel pans; Ctrl/Cmd+wheel and a two-finger pinch zoom about the pointer, between 25% and 200%; **Area** then a drag draws an area, and **Area** by keyboard makes one of 480 × 320 at the free spot, with `Name of the area` focused; an area is moved by its name bar (its cards move with it) and resized by its four corners; an area's menu has `Rename` and `Delete area`.
  - Keyboard and screen reader: the viewport is a tab stop named `Board Magic`; the cards are a list named `Cards on the board Magic`, each a tab stop in reading order named `Devourers. Settled. In the area Magic. 3 connections.` (`Not in an area.`, `No connections.`). On a card: arrows go to the nearest card in that direction, Enter opens the panel, Escape in the panel returns to the card, Alt+arrow moves it 20 px, Delete moves it to the trash. On the viewport: arrows pan 80 px, `+` and `−` zoom, `0` fits. Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z undo and redo whenever focus is in the view and not in a text field or the editor.
  - Announced (`role="status"`, half a second after the last key of a run): `“Devourers” moved.`; when the area changed `“Devourers” moved into the area “Places”.` or `“Devourers” moved out of its area.`; `Undone.`, `Redone.`, `Nothing to undo.`, `Nothing to redo.`
  - Undo covers, for this visit: moves of cards and areas, resizes, new and deleted cards (undoing a new card moves it to the trash; undoing a delete restores it), new and deleted areas, and (from Tasks 7 and 8) lines and merges. Typing in a card is the editor's own undo.
  - Each board's pan and zoom are remembered on the device (`rememberWorldView`), written at most once a second.

- [ ] **Step 1: Write the failing tests**
  - `worldUndo.test.ts`: `'undo then redo runs the step’s two halves in order'`; `'a new step after an undo drops what could be redone'`; `'the 101st step drops the first'`; `'undo with nothing to undo resolves false'`.
  - `WorldBoard.test.tsx`: `zoomAbout` keeps the board point under the pointer where it was (to 0.01 px) and clamps to 25% and 200%; `fitView` of an empty board is `{ zoom: 1 }` at the origin and of content wider than the viewport is at most 1 with the whole rectangle inside; `nearestInDirection` picks the card to the right over a nearer one above; `'cards are in the DOM in reading order with the four-part name'`; `'Alt+ArrowRight moves the focused card 20 px, writes once after the run, and says it moved'` (`findByRole('status')`); `'moving a card into an area says so'`; `'Delete trashes the card and Ctrl+Z brings it back'`; `'Enter opens the panel and Escape returns focus to the card'`; `'dragging an area’s name bar moves its cards with it, in one undo step'`; `'deleting an area leaves its cards where they are'`; `'the readout follows the zoom and the view is remembered per board'`; `'with prefers-reduced-motion the surface has no transition'`.
  - `e2e/world-board.spec.ts`: drag a card with the mouse and find its new place stored (`expect.poll` on `storedFiles`); Shift+click a second and drag both; Shift+drag a box round three; pan by dragging empty board and zoom with Ctrl+wheel, **Fit** shows every card (each card's box is inside the viewport); double-click makes a card; draw an area round two cards and the Outline lists them under it; reload: the same pan and zoom; at 390 px wide the tab opens in Outline and **Board** still works with touch drag; **300 cards and 500 lines** (`seedWorld`): open the board, drag one card across it and pan, and the card ends where it was dropped (a completion check, not a timing one).
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement `worldUndo.ts`** and route Task 5's trash, move and state actions through it.
- [ ] **Step 4: Implement the surface, pan and zoom** (pointer capture on the viewport; `touch-action: none` on it; `wheel` listened to non-passively).
- [ ] **Step 5: Implement `WorldBoardCard`, dragging and selection** (`React.memo`; a card re-renders only when its own data or selection changes).
- [ ] **Step 6: Implement areas.**
- [ ] **Step 7: Implement the keyboard, the list semantics and the announcements.**
- [ ] **Step 8: Run** the unit tests, `npm run typecheck`, `npm run build`, `e2e/world-board.spec.ts`, `e2e/world-outline.spec.ts`.
- [ ] **Step 9: Commit** — `Rule the World: the board, with pan, zoom, areas, keyboard and undo`

### Task 7: Lines on the Board

**Files:**
- Create: `src/world/geometry.ts`, `src/app/WorldLines.tsx`
- Modify: `src/app/WorldBoard.tsx`, `WorldBoardCard.tsx`, `world.css`
- Test: `src/world/geometry.test.ts`, `src/app/WorldLines.test.tsx`, `e2e/world-lines.spec.ts`

**Interfaces:**
- Consumes: `world.lines`, `connectionsOf`, `setLine`, `flipLine`, the undo stack, `worldHref`.
- Produces (geometry.ts): `edgePoint(rect: Rect, toward: { x; y }): { x; y }` (where the segment from the rectangle's centre toward the point leaves it); `segmentBetween(a: Rect, b: Rect, offset: number): { x1; y1; x2; y2 } | null` (`null` when the rectangles overlap; `offset` shifts it sideways, 8 for one of an opposite pair and −8 for the other); `distanceToSegment(p, s): number`; `hitLine(p: { x; y }, segments: { id: string; s: Segment }[], tolerance: number): string | null` (the nearest within tolerance); `arrowHead(s: Segment, size: number): string` (an SVG `points` value). `<WorldLines world boardId rects: Map<string, Rect> selected: string[] onGo(cardId) />`, drawn in the Board's SVG layer; a card's rectangle is its place, `CARD_W[width]` and its measured height (one `ResizeObserver` for the board; `CARD_MAX_H / 2` until measured).
- Behaviour and strings (exact):
  - A small round handle on a card's right edge (pointer only, not a tab stop: the keyboard uses **Link to…**). Dragging from it shows the line being drawn; released on another card it makes the line, and an input named `Label of the line` opens at its middle with focus: Enter or leaving it saves, Escape leaves it without a label. Released anywhere else, nothing is made. Double-clicking a line opens the same input.
  - Clicking a line selects it and shows `Flip` and `Delete` at its middle; Delete or Backspace removes a selected line. Hit tolerance 8 px on screen at any zoom.
  - A line whose other end is on another board is a short stub to a tag button at the card's edge: outgoing on the right `→ The Emptiness · Multiverse` (with a label, `feeds → The Emptiness · Multiverse`), incoming on the left `← Devourers · Magic`; several stack downward. Activating one goes to that board, selects that card, brings it to the middle and focuses it.
  - With exactly one card selected, its lines and the cards at their other ends stay at full strength and everything else on the board (cards, areas, lines, tags) is dimmed to 35% opacity; the panel's Connections list is the same information in words.
  - Announced: `Linked “Devourers” to “The Emptiness”.`; `Removed the line from “Devourers” to “The Emptiness”.` New, deleted, flipped and relabelled lines are undo steps.

- [ ] **Step 1: Write the failing tests**
  - `geometry.test.ts`: two cards side by side → the segment runs from the first's right edge to the second's left edge at their centres' height; one above the other → bottom edge to top edge; overlapping → `null`; an opposite pair → two parallel segments 16 px apart; `distanceToSegment` beyond an end measures to the end point; `hitLine` picks the nearer of two crossing lines and `null` at 9 px with tolerance 8; `arrowHead` points along the segment at its end.
  - `WorldLines.test.tsx`: `'a line to a card in the trash is not drawn, and is drawn again once the card is restored'`; `'a line to another board is a tag named → The Emptiness · Multiverse, and activating it goes there and selects that card'`; `'selecting a card dims every card that is not at the other end of one of its lines'` (by class, in both directions); `'double-clicking a line opens its label; Enter saves “becomes”, Escape leaves it as it was'`; `'Flip on a selected line turns it, and says so when a line the other way exists'`; `'drawing a line and Ctrl+Z removes it'`.
  - `e2e/world-lines.spec.ts`: drag from one card's handle to another, type `feeds`, press Enter; the label shows on the line and the panel says `feeds → …`; select the source and the unconnected third card is dimmed; link across boards with **Link to…**, activate the tag and land on the other board with the card selected; trash the target and the line is gone, restore it from the Trash screen and the line is back.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement `geometry.ts`.**
- [ ] **Step 4: Implement `WorldLines`** — one `<svg>` under the cards; each line a `<line>`, an invisible wider `<line>` to take the pointer, a `<polygon>` head and a label; labels and the two buttons are page elements over the SVG so they take focus.
- [ ] **Step 5: Implement drawing from the handle, the label input, selection, tags and dimming.**
- [ ] **Step 6: Run** the unit tests, `npm run typecheck`, `npm run build`, `e2e/world-lines.spec.ts`, `e2e/world-board.spec.ts` (its 300-card case now draws 500 lines).
- [ ] **Step 7: Commit** — `Rule the World: lines, labels, tags across boards, what a card touches`

### Task 8: Whole-board actions — merge, mark all, the Trash screen, import a document

**Files:**
- Create: `src/world/importPlan.ts`, `src/app/WorldImport.tsx`, `src/io/fixtures/world-bible.docx` (made in the test set-up or by hand in Word-compatible XML with `fflate`; fictional text, three heading levels, a list, bold, italics, struck-through text, one picture, one table)
- Modify: `src/io/importMarkdown.ts`, `src/io/importDocx.ts`, `src/io/splitManuscript.ts` (export `plainTitle`), `src/store/projectStore.ts` (`importWorld`), `src/app/WorldDialogs.tsx`, `WorldBoards.tsx`, `WorldView.tsx`, `TrashScreen.tsx`
- Test: `src/io/importRich.test.ts`, `src/world/importPlan.test.ts`, `src/store/projectStore.world.import.test.ts`, `src/app/WorldImport.test.tsx`, `src/app/WorldDialogs.test.tsx`, `src/app/TrashScreen.test.tsx`, `e2e/world-import.spec.ts`

**Interfaces:**
- Consumes: `mergeBoards`/`undoMerge`, `placeCards`, `trashIndex`, `restoreFromTrash`, `deleteForGood`, `gridFrom`, the undo stack.
- Produces (io): `type RichBlock = { kind: 'h'; level: 1 | 2 | 3 | 4 | 5 | 6; text: string } | { kind: 'p'; text: string }`; `markdownToRichBlocks(md: string): RichBlock[]`; `textToRichBlocks(text: string): RichBlock[]`; `docxToRichBlocks(data: ArrayBuffer): Promise<{ blocks: RichBlock[]; dropped: Dropped }>`. **The existing `markdownToBlocks`, `textToBlocks`, `htmlToBlocks`, `docxToBlocks` and `splitManuscript` do not change** (their tests pass untouched).
- Produces (importPlan.ts): `interface ImportPlan { boards: { name: string; cards: { title: string; body: string }[] }[]; shape: 'boards' | 'one-level' | 'no-headings' }`; `planWorldImport(blocks: RichBlock[], fileName: string): ImportPlan`.
- Produces (store): `importWorld(projectId, boards: { name: string; state: CardState; cards: { title: string; body: string }[] }[]): Promise<string[]>` (the new boards' ids; one transaction; each board's cards at `gridFrom({ x: 80, y: 80 }, n)` in the given order, width `m`).
- Rules of `planWorldImport`:
  - *Board level* is the highest heading level (smallest number) that occurs more than once; *card level* is the next level present below it; deeper headings become a paragraph `**<heading>**` in the card's text. A heading above the board level that occurs once (a document title) makes nothing.
  - Text between a board's heading and its first card is a first card with the board's name. Text before the first board heading is a first card on the first board, titled with the single heading above it or else the file's name.
  - A board level with no level below it (`one-level`): one board, named after the single heading above it or else the file, with a card per heading.
  - No level occurs more than once (`no-headings`, also with no headings at all): one board named after the highest heading if there is one, else the file, with one card of that name holding the whole text.
  - A heading with no text under it is a card with an empty text. Titles are plain text (`plainTitle`, fallback `Untitled`), at most 200 characters. The file's name is used without its extension. Paragraphs are joined by a blank line.
- Rules of the rich readers: Markdown list lines (`-`, `*`, `+`, `1.`) are one paragraph each, written `- item` or `1. item`, nested ones with their indent dropped; `~~struck~~` is kept as typed; a table's lines are paragraphs. Word: mammoth with the style map `"strike => s"`; a list item is `- item` (in an ordered list `1. item`); `<s>` becomes `~~…~~`; a table cell is a paragraph; pictures are left out and counted in `dropped.images`.
- Strings (exact):
  - `Merge “Magic” into…`: the other boards as radio buttons; `Every card of “Magic” moves to the board you choose, into a new area named “Magic”. Lines are kept. The board “Magic” is then removed.`; **Merge**, **Cancel**. After: `Merged “Magic” into “Multiverse”.` **Undo** (offered until the writer leaves the page; also an undo step).
  - `Mark all cards on “Magic” as…`: `Idea`, `Settled`, `Open question`; **Mark**. After: `Marked 12 cards as Settled.` **Undo**.
  - Trash screen: kinds `Card` and `Board`; a board's row title `Board: Magic, 12 cards` (`1 card`); a card with no title `Untitled card`. Restored: `Restored “Devourers” to the board “Magic”.` — `Restored “Devourers” to the board “Multiverse”. Its own board is gone.` — `Restored “Devourers” to a new board, “Restored cards”. Its own board is gone.` — `Restored the board “Magic” with its 12 cards.` Each with the screen's existing link to where it went (`worldHref`). The delete question for a board: `Delete the board “Magic” and its 12 cards for good? This cannot be undone.`; for a card, the screen's existing question for an entry with `card` in place of `entry`. `View` on a card shows its text; a board has no `View`.
  - `Import a document`: `Choose a Word (.docx), Markdown or plain-text file. It is read on this device.`; the preview, a table named `What will be made`: per board a tick box `Import “Magic”` (ticked), its name, `12 cards`, and a select `Cards start as` (`Idea`, `Settled`, `Open question`); under it `This adds 11 boards with 84 cards. It never changes or replaces a board you already have.`; when pictures were left out `3 pictures in the document are left out. Add them to a card afterwards.`; `one-level`: `This document has one level of headings, so it becomes one board with a card for each heading.`; `no-headings`: `This document has no repeated headings, so it becomes one board with one card holding all of its text.`; **Import**, **Cancel**. Refusals: a `.pdf` → `PDF files cannot be imported. Use a Word, Markdown or plain-text file.`; an empty file → `This file is empty.`; a `.docx` that cannot be read → the message `docxToBlocks` throws. With nothing ticked **Import** is disabled. After: `Added 11 boards with 84 cards.`, the first new board opened.

- [ ] **Step 1: Write the failing tests**
  - `importRich.test.ts`: all six Markdown heading levels come back with their level; a nested list becomes one `- ` paragraph per item; `~~gone~~` survives; bold and italics are as `markdownToBlocks` gives them; the `.docx` fixture gives three heading levels, `- ` items, `**bold**`, `*italic*`, `~~struck~~`, the table's cells as paragraphs and `dropped.images` of 1. The existing `importDocx.test.ts` and `splitManuscript.test.ts` pass unchanged.
  - `importPlan.test.ts` (Review Focus 5): H1×1, H2×3, H3×8 → 3 boards named by the H2s, cards by H3, the H1 making nothing; text between an H2 and its first H3 → a first card named as the board; H1×3 and H2×6 → boards by H1; **a level skipped** (H1×2, H3×4) → cards by H3; H2×5 only, under one H1 → `one-level`, one board named after the H1; H2×5 with no H1 → named after the file (`bible` for `bible.docx`); one H1 and one H2 → `no-headings`, one board named after the H1; no headings → one board and one card named after the file; a heading with nothing under it → a card with empty text; two cards with the same title → both kept; a heading of `***` → `Untitled`; an H4 under a card → `**…**` in its text; 300 headings → 300 cards; no blocks → `{ boards: [] }`.
  - `projectStore.world.import.test.ts`: `'importing adds boards and changes no existing file'` (every row that was there is identical after; the new boards come after the old in the order); `'cards are laid out in a grid in document order'` (the fifth at `{ 80, 360 }`); `'each board’s cards get the chosen state'`; `'nothing is linked'`.
  - `WorldImport.test.tsx`: `'the preview lists the boards with their number of cards, each ticked, each Idea'`; `'unticking a board changes the count sentence and leaves it out'`; `'choosing Settled for one board marks only its cards'`; `'a PDF, an empty file and a broken .docx are refused with their sentence and nothing is made'`; `'pictures left out are counted'`; `'nothing is written until Import'` (`worldFiles` unchanged while the preview is open).
  - `WorldDialogs.test.tsx` (added): `'Merge into… moves the cards into an area named after the board, removes it, and Undo puts everything back'`; `'Mark all cards as Settled changes every live card of the board and no other'`.
  - `TrashScreen.test.tsx` (added): `'a trashed board is one row, Board: Magic, 12 cards, and its cards are not listed'`; `'a card trashed on its own is a row of its own'`; each of the four restore sentences; `'Delete for good asks first and then the card’s text file is gone'`; `'Empty trash takes cards and boards'`.
  - `e2e/world-import.spec.ts`: import a Markdown file of three chapters; the preview shows three boards with their counts; untick one, set another to Settled, **Import**; two boards exist with their cards in a grid; merge one into the other and **Undo**; trash a board, see its one row on the Trash screen, restore it.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement the rich readers** (sharing the existing files' internals; the existing exports keep their behaviour byte for byte).
- [ ] **Step 4: Implement `planWorldImport` and `store.importWorld`.**
- [ ] **Step 5: Implement `WorldImport`** and enable **Import a document…** in the empty state; add it to the board list as a button after **Add a board**.
- [ ] **Step 6: Implement the two board dialogs** and their menu items.
- [ ] **Step 7: Implement the Trash screen's rows and sentences.**
- [ ] **Step 8: Run** the unit tests, `npx vitest run src/io src/app/ImportExport.test.tsx`, `npm run typecheck`, `npm run build`, `e2e/world-import.spec.ts`, `e2e/trash.spec.ts`.
- [ ] **Step 9: Commit** — `Rule the World: merge boards, import a document, rows in the trash`

### Task 9: Claude — the world's rules with scene checks and the whole-book check

**Files:**
- Create: `src/assistant/worldRules.ts`
- Modify: `src/assistant/defaults.ts` (`WORLD_LIMITS` only; no model id changes), `prompts.ts`, `context.ts`, `notes.ts`, `ask.ts`, `assistantStore.ts`, `src/settings/settings.ts`, `src/app/SettingsView.tsx`, `bookContext.ts`, `AskSection.tsx`, `AssistantPanel.tsx`, `WorldView.tsx`, `WorldOutline.tsx`, `src/editor/notesPlugin.ts`, `continuePlugin.ts`, `e2e/helpers/fakeClaude.ts`
- Test: `src/assistant/worldRules.test.ts`, `context.world.test.ts`, `notes.world.test.ts`, `ask.world.test.ts`, `prompts.world.test.ts`, `src/settings/settings.test.tsx`, `src/app/bookContext.world.test.ts`, `SettingsView.test.tsx`, `AssistantPanel.test.tsx`, `WorldView.test.tsx`, `src/editor/notesPlugin.test.ts`, `e2e/world-claude.spec.ts`

**Interfaces:**
- Consumes: `World`, `cardsOn`, `isLive`; `estimateTokens`, `pictureTextForClaude`; the fake provider (`src/assistant/fakeProvider.ts`).
- Produces (defaults.ts): `WORLD_LIMITS = { maxTokens: 12_000 } as const`.
- Produces (settings.ts): `Settings['assistant']` gains `worldRules: 'on' | 'off'` and `worldAsk: 'on' | 'off'`, both `'off'` by default, with `GLOBAL_FIELDS` entries `assistant.worldRules` and `assistant.worldAsk` (so they merge and sync like the other switches, and an older version keeps them as unknown fields).
- Produces (worldRules.ts):
  ```ts
  export interface WorldRuleRef { number: number; cardId: string; title: string }
  export interface WorldRules { block: string; rules: WorldRuleRef[]; leftOut: { cardId: string; title: string }[]; tokens: number }
  export function buildWorldRules(world: World): WorldRules | null;            // null with no settled live card
  export function lineSentence(from: string, label: string, to: string, toState: CardState): string;
  export function worldReadsText(rules: WorldRules | null, why: 'on' | 'switch-off' | 'book-off'): string;
  ```
- Produces (prompts.ts): `WORLD_TEXT` (below); `instructionsFor(book, kind, options?: { world?: boolean })`: without `world` the result is the same string object as today.
- Produces (context.ts): `ContextInput` gains `world?: WorldRules`; `buildContext` and `estimateWholeBook` put `world.block` **first** in `stable` and return `world: { rules, leftOut }` beside what they return today; without it both return exactly what they return today.
- Produces (notes.ts): `NoteKind` gains `'world'` (`NOTE_KIND_LABEL.world = 'World'`); `NoteAnswer` gains `rule?: { cardId: string; title: string }`; `notesSchema(options: { script: boolean; world: boolean }): object` (returns `NOTES_SCHEMA` or `SCREENPLAY_NOTES_SCHEMA` themselves when `world` is false); `readNotesAnswer(value, kinds, rules?: readonly WorldRuleRef[])`: a `world` note whose `rule` is not a number in `rules` is dropped.
- Produces (ask.ts): `wholeBookSchema(world: boolean)`; `FindingGroup.notes` becomes `{ text: string; rule?: { cardId: string; title: string } }[]`; `groupFindings(value, scenes, rules?)`.
- Produces (bookContext.ts): `loadWorldRules(projectId): WorldRules | null`: `null` unless a key is saved, the book's assistant is on, `assistant.worldRules` is `'on'` and a settled live card exists; read from `useWorld` with unsaved card text first (`pendingCardSaveFor`). `bookContext`, `askContext` and `wholeBookInput` pass it on. (assistantStore.ts): `setWorldNotice(projectId, text)`, `useWorldNotice(projectId)`.
- The block (exact; `WORLD_TEXT`):
  ```
  # The world’s rules: the writer’s settled world-building cards

  ## [1] Devourers (board: Magic)
  <the card’s text, pictures as [picture: <description>]>
  Devourers feeds The Emptiness (an idea, not settled).
  Devourers needs Souls.

  ## [2] …
  ```
  Order D7. Titles and board names on one line. A line with no label: `Devourers is linked to The Emptiness.` The other end's state: nothing when settled, ` (an idea, not settled)`, ` (an open question, not settled)`; never its text. A line to a card that is not live is not written. A card with no text and no lines is still a rule (its title). Numbers count the cards that are sent.
- `WORLD_TEXT` instructions, appended after a request's own (and after a screenplay's) when `world` is set:
  - every kind: `The world’s rules, when given, are settled facts of the story’s world. Only what is listed there is a rule: a card described as an idea or an open question is not.`
  - `notes`, also: `Also leave a "world" note where the scene breaks one of the world’s rules. Its "rule" is the number in square brackets of the rule it breaks, its "quote" the passage that breaks it, and its "note" says in one sentence how.`
  - `wholeBook`, also: `A finding may name a rule of the world the book breaks: add "rule", the number in square brackets.`
  - `continue` and `ask`, also: `Stay true to them.`
- Strings (exact):
  - Settings, after `Notes on my scene`: `Check against the world’s rules` — `Sends your Settled cards from Rule the World with notes on a scene, questions about a scene, Continue from here and the whole-book check. Ideas and open questions are not sent. Never with typo fixes.` (On / Off); `Questions about your world` — `Lets you ask Claude about a card. The card, the cards one line away and your Settled cards are sent when you ask.` (On / Off).
  - On the tab, under the heading (not shown with no key saved): `Claude reads 23 settled cards, about 5,400 tokens` (`1 settled card`; tokens to the nearest 100, `en-GB` grouping); over the limit `Claude reads 21 of 23 settled cards, about 11,900 tokens. The rest do not fit.`; none settled `Claude reads nothing yet: no card is marked Settled.`; switch off `Claude reads nothing from your boards. To change that, switch on “Check against the world’s rules” in Settings.`; book off `Claude reads nothing from your boards: the assistant is off for this book.` In the Outline a card left out carries `Not sent to Claude: over the limit`.
  - Assistant panel, once per book in a session, the first time a request leaves cards out: `2 settled cards did not fit and were not sent to Claude. Rule the World shows which.` (`1 settled card did not fit and was not sent…`).
  - A world note's row: the kind `World`, Claude's sentence, `Rule: Devourers`, and **Show the rule** (named `Show the rule “Devourers”`), which goes to `worldHref(projectId, { card })`. A whole-book finding with a rule has the same line and button. If the card is no longer live the button is replaced by `This rule is no longer on a board.`

- [ ] **Step 1: Write the failing tests** (Review Focus 4 lives here)
  - `worldRules.test.ts`: `'only settled live cards are rules'`: an idea, an open question, a settled card in the trash and a settled card on a trashed board are not in the block, by title or text; `'the block, byte for byte'` for two boards and three cards, against the format above; `'a line to an idea says so and never gives its text'`; `'a line to a card in the trash is not written'`; `'pictures go as their descriptions'` (no `images/` path, no file name in the block); `'a title with a line break or a leading # stays one line under its own heading'`; `'over 12,000 tokens whole cards are left out, never part of one, in the order of D7, a long one skipped and a later short one kept'`; `'moving a card changes nothing in the block'`; `'no settled card gives null'`; `worldReadsText` for each of the five sentences, including `Claude reads 23 settled cards, about 5,400 tokens`.
  - `prompts.world.test.ts`: for every `PromptKind` and both kinds of book, `instructionsFor(book, kind)` and `instructionsFor(book, kind, { world: false })` are `toBe` today's string; with `world: true` they are that string followed by the sentences above; `fix` never takes `world` (the fix plugin does not pass it).
  - `context.world.test.ts`: without `world`, `buildContext` and `estimateWholeBook` return objects `toEqual` to today's for the fixtures of `context.test.ts`; with it, `stable[0]` is the block and the rest is as before.
  - `notes.world.test.ts`: `notesSchema({ script: false, world: false })` is `toBe(NOTES_SCHEMA)`; with `world` the kind's `enum` ends with `'world'` and `rule` is an optional integer; `readNotesAnswer` keeps a world note with `rule: 2` as `{ kind: 'world', rule: { cardId, title } }`, drops one with `rule: 9`, with no rule, or when no rules were sent; the ten-note limit counts world notes too.
  - `ask.world.test.ts`: `groupFindings` attaches the rule to a finding that names one and leaves the others as `{ text }`.
  - `settings.test.tsx`: both switches default to `off`, survive a round trip of the settings file, and a file from before them reads as `off`.
  - `bookContext.world.test.ts`: `loadWorldRules` is `null` with the switch off, with the book's assistant off, with no key, and with no settled card; with all three on it holds the settled card's **unsaved** text; the fix request built for the same book has no world text anywhere.
  - `notesPlugin.test.ts` (added): with rules, the request's `instructions`, `schema` and `stable[0]` carry the world; a returned world note is published with its rule; the limits on automatic runs are unchanged (the existing tests pass untouched); in a screenplay the schema holds both `unfilmable` and `world`.
  - `AssistantPanel.test.tsx` (added): `'a world note shows its rule and Show the rule goes to the card'`; `'the left-out sentence is said once for a book, not again at the next request'`.
  - `SettingsView.test.tsx` (added): the two switches with their exact labels and notes, off at first.
  - `WorldView.test.tsx` (added): the five sentences of the count line in their five conditions; nothing with no key.
  - `e2e/world-claude.spec.ts` (with `FakeClaude`): with the switch off, a notes request's body contains no card title; switch it on, mark one of two cards Settled: the next notes request holds the settled card's title and not the idea's; the fake answers with a world note naming rule 1: the margin shows it, **Show the rule** opens the card; the tab shows `Claude reads 1 settled card, about … tokens`; a typo-fix request never holds a card.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement `worldRules.ts` and `WORLD_LIMITS`.**
- [ ] **Step 4: Implement the prompts, the context, the notes and whole-book schemas and readers.**
- [ ] **Step 5: Implement the settings fields and the two switches.**
- [ ] **Step 6: Implement `loadWorldRules` and thread it** through `bookContext`, `askContext`, `wholeBookInput`; `ContextLoader` (`src/editor/continuePlugin.ts`) returns `world?` too; the notes and continue plugins and `AskSection` pass `{ world: context.world !== undefined }` to `instructionsFor`, the notes plugin and the whole-book check choose their schema and reader by it; the whole-book confirm sentence gains `, with your world’s rules` after `, with your story bible` when they go.
- [ ] **Step 7: Implement the notice, the note row and finding row, the tab's count line and the Outline's mark.**
- [ ] **Step 8: Run** `npx vitest run src/assistant src/settings src/editor src/app/AssistantPanel.test.tsx src/app/SettingsView.test.tsx src/app/WorldView.test.tsx src/app/bookContext.world.test.ts src/app/askInBook.test.tsx src/app/notesInBook.test.tsx src/app/continueInBook.test.tsx src/app/screenplayAssistant.test.tsx`, `npm run typecheck`, `npm run build`, `e2e/world-claude.spec.ts`, `e2e/assistant.spec.ts`, `e2e/screenplay-assistant.spec.ts`.
- [ ] **Step 9: Commit** — `Claude: settled cards as the world's rules, and the world note`

### Task 10: Ask Claude on a card, with Keep as a card

**Files:**
- Create: `src/assistant/worldAsk.ts`, `src/app/WorldAsk.tsx`
- Modify: `src/assistant/prompts.ts` (`WORLD_ASK_TEXT`), `src/app/WorldCardPanel.tsx`, `world.css`, `e2e/helpers/fakeClaude.ts`
- Test: `src/assistant/worldAsk.test.ts`, `src/app/WorldAsk.test.tsx`, `e2e/world-claude.spec.ts` (added cases)

**Interfaces:**
- Consumes: `buildWorldRules`, `connectionsOf`, `lineSentence`, `getAssistant().stream`, `ASK_LIMITS`, `Probe`/`useAssistantStatus` as `AskSection` uses them, `createCard`, `setLine`, the undo stack.
- Produces (worldAsk.ts):
  ```ts
  export const READY_QUESTIONS = ['What does this contradict?', 'What is missing here?', 'What follows from this?'] as const;
  export interface CardAskRequest { instructions: string; stable: string[]; volatile: string; sent: { card: string; neighbours: string[]; settled: string[]; leftOut: number } }
  export function buildCardAsk(world: World, cardId: string, question: string): CardAskRequest | null;   // null when the card is not live
  export function sentSummary(sent: CardAskRequest['sent']): string;
  export function keptCard(question: string, cardTitle: string, answer: string): { title: string; body: string };
  ```
- What is sent: `stable` is the rules block (settled live cards within `WORLD_LIMITS`, **whatever the rules switch says**: this feature has its own switch); `volatile` is
  ```
  # The card the writer is asking about

  ## Devourers (board: Magic; settled)
  <text>
  <its lines, out then in, as sentences>

  # The cards one line away

  ## The Emptiness (board: Multiverse; an idea, not settled)
  <text>

  # The writer’s question
  What does this contradict?
  ```
  Neighbours: every live card one line away in either direction, on any board, in any state, each marked `settled`, `an idea, not settled` or `an open question, not settled`, in D7's order; a neighbour that is also a settled rule is given once, here. Pictures as descriptions. `instructions` (`WORLD_ASK_TEXT.instructions`, exact): `You answer a writer’s question about one card of their world-building notes for a work of fiction.` / `The card, the cards linked to it and the world’s settled rules are given. A card marked as an idea or an open question is not settled: never treat it as a rule, and say so when your answer leans on one.` / `Answer what was asked, plainly and briefly, in the same spelling variety (British or American) as the cards. Say so when the cards do not settle the question.` / `Reply in plain text: no Markdown headings, tables or bold.`
- Strings (exact): section heading `Ask Claude`; the three ready questions as buttons; a box named `Your own question`; **Ask**; **Stop**; `What is sent` (a disclosure) opening `Sent with a question: this card, 4 cards one line away and 23 settled cards.` (`1 card`, `no cards one line away`, `no settled cards`; with cards left out, ` 2 settled cards do not fit and are not sent.`) and the three lists of titles; the answer in a region named `Claude’s answer`; **Keep as a card**; after it `Kept as a card, linked to “Devourers”.` When it cannot be used: no key `Add a Claude API key in Settings to ask about a card.`; switch off `Asking about a card is off. Switch on “Questions about your world” in Settings.`; book off `The assistant is off for this book.`; too long `This card and the cards linked to it are too long to ask about in one go.`; other failures, `askFailureText(reason)`; stopped, `Stopped.`
- Keep as a card: a new Idea card on the asked card's board, titled `Claude on “Devourers”: What does this contradict?` (at most 200 characters), its text the answer, at `x + CARD_W[width] + 60` of the asked card and its `y`, moved down 280 px at a time while another live card's middle is within 140 px; a line **from the new card to the asked card** labelled `about`. One undo step. The asked card is never changed.

- [ ] **Step 1: Write the failing tests**
  - `worldAsk.test.ts` (Review Focus 4): `'the card, each card one line away in either direction on any board, and the settled cards are sent'`, byte for byte against the format above; `'an idea one line away is marked an idea, not settled'`; `'a card two lines away, a card in the trash and a card on a trashed board are not sent'`; `'pictures go as descriptions'`; `'a neighbour that is settled is given once'`; `'sentSummary'` for its singular, zero and left-out forms; `'keptCard'` cuts the title at 200 characters and keeps the answer whole; `buildCardAsk` of a trashed card is `null`.
  - `WorldAsk.test.tsx` (fake provider): `'with the switch off nothing is sent and the sentence says how to switch it on'` (the provider records no call); the same for no key and for the book's assistant off; `'a ready question streams its answer and Stop ends it'` (`findByText` on the partial answer); `'What is sent lists exactly the titles in the request'`; `'the answer never changes the card'` (its text and placing rows are identical before and after); `'Keep as a card makes an Idea card with the answer, linked to the card that was asked about, and Ctrl+Z takes it away'`; `'over the input limit the request is not sent'`; `'the rules switch being off does not stop the settled cards going with a card question'`.
  - `e2e/world-claude.spec.ts` (added): switch on `Questions about your world`, open a card, press `What does this contradict?`; the fake's recorded request holds the card and its neighbour and no card two lines away; the answer streams; **Keep as a card** and the new card is on the board with a line to the asked card.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement `worldAsk.ts` and `WORLD_ASK_TEXT`.**
- [ ] **Step 4: Implement `WorldAsk`** (model `deep`, `maxTokens: ASK_LIMITS.maxTokens`, the size check against `ASK_LIMITS.maxInputTokens` before sending, the status and probe handling `AskSection` has; one question at a time; no conversation is kept between questions) and mount it in the panel after Connections.
- [ ] **Step 5: Run** `npx vitest run src/assistant src/app/WorldAsk.test.tsx src/app/WorldCardPanel.test.tsx`, `npm run typecheck`, `npm run build`, `e2e/world-claude.spec.ts`.
- [ ] **Step 6: Commit** — `Claude: ask about a card, and keep the answer as a card`

### Task 11: Documents, decisions, manual checks, and the owner's story end to end

**Files:**
- Create: `docs/superpowers/decisions/rule-the-world.md`, `e2e/world-story.spec.ts`, `e2e/fixtures/world-bible.md` (fictional: a title, eleven chapter headings, rules under them, one named `Rule 3: Only the living cast`), `docs/screenshots/world-board.png`, `world-outline.png`, `world-import.png`, `world-ask.png`
- Modify: `docs/MANUAL.md`, `docs/FEATURES.md`, `README.md`, `public/privacy.html`, `SECURITY.md`, `docs/brand/BRANDING.md`, `docs/manual-checks.md`, `e2e/manual.spec.ts` only if it counts sections
- Test: `e2e/world-story.spec.ts`, `e2e/manual.spec.ts`, `e2e/fonts.spec.ts`, `e2e/about.spec.ts`, then the full unit and e2e suites once

**Interfaces:**
- Consumes: everything above, as built. Every on-screen string quoted in a document is copied from the source file, not from this plan.

- [ ] **Step 1: Write `e2e/world-story.spec.ts`** — the spec's "Success, as the owner would see it", one test, with `FakeClaude`:
  1. import `world-bible.md`; the preview lists eleven boards; **Import**; eleven boards exist;
  2. **Merge into…** one board into another; ten boards, the merged cards inside an area named after the board that went;
  3. **Mark all cards as…** `Settled` on the board that holds `Rule 3: Only the living cast`;
  4. with **Link to…** from `Devourers`, pick `The Emptiness` on another board and type `feeds`; on the board the tag reads `feeds → The Emptiness · <board>`;
  5. select `Devourers`: the panel lists `feeds → The Emptiness · <board>` and the unconnected cards are dimmed;
  6. with `Questions about your world` on, press `What does this contradict?`: the request holds `Devourers` and `The Emptiness (… an idea, not settled)`, and the answer shows;
  7. with `Check against the world’s rules` and `Notes on my scene` on, write a scene in which a machine casts a spell and press `Check this scene`; the fake answers with a world note naming the rule's number: the margin shows `Rule: Rule 3: Only the living cast`, and **Show the rule** opens that card in Rule the World.
  Every wait is a `expect(...).toBe…` on a locator or an `expect.poll`.
- [ ] **Step 2: Run it** — `CI=1 PW_PORT=<own port> PW_CHROMIUM_PATH=/opt/pw-browsers/chromium_headless_shell npm run e2e -- --trace off e2e/world-story.spec.ts`; expected: pass (a failure here is a bug in an earlier task: report it, do not bend the test).
- [ ] **Step 3: `docs/MANUAL.md`** — new sections at the end, each a page of the manual site: `## 54. Rule the World: boards and cards` (the tab, Board and Outline, boards, cards, states, areas, the side panel, moving around, undo, where the files are and that they can be read without Inkcomplete), `## 55. Lines between cards` (drawing, labels, flip, across boards, what selecting shows), `## 56. Import a document onto boards` (the rules of Task 8 in plain words, with the lists-and-struck-text limit of D9), `## 57. Send a card to Sideworld`, `## 58. Rule the World and Claude` (the two switches, exactly what is sent and when, the limit and the count line, the world note, Ask Claude, Keep as a card), `## 59. Rule the World with the keyboard and a screen reader`. Inside existing sections, without touching a heading: the trash (rows for cards and boards, the four restore sentences), Wordict (lore now counts card words; time on the tab is planning), keyboard shortcuts (the Board's keys), the sections on Claude's switches and on what an older version of the app does with a folder it does not know (`world/` is ignored by it and kept), the zip backup, the conflict screen (a card's text), History (a card's text), and wherever the four tabs are listed. Module named `Rule the World (world building)` on first mention in each section.
- [ ] **Step 4: `docs/FEATURES.md`** — under Planning, `**Rule the World (world building).**` in the list's voice (boards, cards, states, areas, lines, Outline, import, send to Sideworld, plain files, what it is left out of); under Claude, one item for the rules and one for asking about a card, each naming its switch and saying what is never sent. Move nothing from Planned that was not there.
- [ ] **Step 5: `README.md`** — a short `### Build your world` after `### Plan your book`, a line under `### Use Claude (optional)`, the screenshots; the `### Support` section byte-identical (`git diff` shows no line of it).
- [ ] **Step 6: `public/privacy.html`** — "What is stored where": the `world/` files in the book's folder, and each board's view kept on the device only; "What Anthropic receives": Settled cards with the four kinds of request when `Check against the world’s rules` is on, and with a card question the card, the cards one line away and the Settled cards when `Questions about your world` is on; nothing by opening or editing a board; never with typo fixes; pictures never, only descriptions. No link to another origin.
- [ ] **Step 7: `SECURITY.md`** — world files are input, not truth (hand edits, a zip, another device): read by one parser each, never executed, never able to carry a link or markup onto the screen; what leaves the device and under which switch.
- [ ] **Step 8: `docs/brand/BRANDING.md`** — the Modules table gains `**Rule the World**` | `World building: a board of cards, areas and lines` | a dry line of the owner's kind (proposal: `Total dominion over a place that does not exist yet`); the Full line-up gains the name; the Name check table gains a row dated 2026-12-12: try npm, GitHub and one web search once each; where a site cannot be reached write `Not checked`, as Wordict's row does. Sideworld's row ("World building and story bible") is the owner's wording and is left; the overlap is recorded in the decisions file for the owner.
- [ ] **Step 9: `docs/superpowers/decisions/rule-the-world.md`** — in the form of `plotris-game.md`: the spec's builder's calls adopted as written; D1–D10 above; every ruling made while building; each with its cost if wrong; then **every on-screen string**, marked `spec` or `invented`; the typographic-apostrophe ruling; what was left unverified.
- [ ] **Step 10: `docs/manual-checks.md`** — `## 19. Rule the World` before the Appendix: a board of 300 cards and 500 lines pans, zooms and drags without visible lag on an ordinary laptop (Chrome, Firefox, Safari); pinch and two-finger pan on a trackpad and on a phone and tablet; VoiceOver and NVDA read the Board as a list with the four-part names and hear moves and new lines; the whole Outline journey with a keyboard only; dark theme and 200% browser zoom; `prefers-reduced-motion`; two real devices over Google Drive, OneDrive and S3 (move on one, edit text on the other; delete for good on one); a real `.docx` of the owner's bible; a real key: the cached rate on the second request, and a real world note.
- [ ] **Step 11: Screenshots** — at 1280 × 800, light theme, from the story test's book: `world-board.png` (a board with an area, lines and one card selected), `world-outline.png`, `world-import.png` (the preview), `world-ask.png` (an answer with Keep as a card); taken with a throwaway Playwright script that is not committed. If one cannot be taken here, name it in the report as owed.
- [ ] **Step 12: Run everything once** — `npm test`, `npm run typecheck`, `npm run build`, then the full e2e suite with the command of constraint 15 and no spec named; expected: all pass, `e2e/fonts.spec.ts` and the paths scan included.
- [ ] **Step 13: Commit** — per document group, so a restart loses little: `End-to-end: the owner's Rule the World story`, `Documents: Rule the World in the manual, features and README`, `Documents: privacy, security, branding and decisions for Rule the World`.

## Self-Review

- **Spec coverage.** Goals 1–9: boards (Tasks 3, 5, 8), cards and areas (3, 5, 6), lines (3, 5, 7), what a card touches (5, 7), import (8), Sideworld (5), Claude (9, 10), keyboard and screen reader (5, 6), plain files that sync and zip (1, 2). Trash and restore (3, 8). History, Wordict (4). Left out of exports (3). Every builder's call of the spec is in a task; every "Left to the builder" item is under Decisions; wording and the decisions file are Task 11.
- **Not built, by the spec:** drawing tools, automatic layout, lines to anything but a card, post-its and find-and-replace in cards, a board as a picture, Claude changing a card, two people on one board.
- **Where the spec and the code disagree** (ruled above): a plain drag on empty board cannot both pan and select (D10); the editor has no list or strike formatting, so imported lists and struck text are kept as Markdown text (D9); the sync engine cannot carry a plain file deletion, so the trash is a register and deleting for good leaves the small record files (D3); "its middle" needs a height no file holds (D6).
- **Types** used across tasks are defined once: Task 1 (`World`, `Placing`, `BoardFile`, paths), Task 3 (store API, `MergeUndo`, the trash extensions), Task 4 (`useWorld`, `worldHref`, the card draft), Task 6 (`UndoStep`), Task 9 (`WorldRules`, `WorldRuleRef`).
