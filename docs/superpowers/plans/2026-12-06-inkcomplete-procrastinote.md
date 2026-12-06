# Inkcomplete Step 5b: Procrastinote — notes everywhere — Implementation Plan

> **Owner's answers (2026-12-06) — binding; where a decision or task below differs, these win and the pre-flight scan must reconcile the text:**
> 1. Post-it colours: four (yellow, green, blue, pink), yellow by default.
> 2. Notes beside the text are shown when a scene opens; hiding them is remembered on this device.
> 3. Loose notes CAN be attached later: every note has `Attach to…` (this overrides the plan's "a loose note stays loose").
> 4. The Ask panel's `Include the notes on this scene` box is remembered per book (this overrides "off every time"). The privacy page and MANUAL must say so plainly.
> Left as planned (not asked, may be revisited): no name on notes unless typed in Settings; text notes in screenplays; no "Delete for good" until the trash step; Claude's notes get "Keep as a note".

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The writer can stick a note, shown as a post-it, almost anywhere in a book: on selected words in a scene, on a whole scene, on a chapter or section, on a story bible entry (whole or selected words), on a plot grid cell or a whole plot line. A scene's notes show beside its text, like the review pane in Word, and on its corkboard card. Notes can be answered, resolved, reopened, recoloured and moved to the trash and back. **Procrastinote · notes** is a new page that lists every note in the book, every note page, and the writer's **loose notes**, which belong to nothing and are added on that page. Notes follow the book to every device, never change the book's text, are never lost, and reach Claude only when the writer ticks a box on the Ask panel.

**Owner's request (verbatim, 2026-12-06):** "I'd like notes to be able to be added pretty much everywhere, kind of like the review view in Word, and the Procrastinote is then a page that lists all notes. You should be able to add 'loose' notes to in the list. Notes should look like post-it's". The owner's five answers are recorded in `.superpowers/sdd/common/carry-forward.md` ("Notes / Procrastinote") and are followed as written.

**Not in the spec.** The design spec has no notes. This plan stands in for a spec section, adapted from the comments half of `docs/superpowers/plans/2026-12-05-inkcomplete-comments-and-sharing.md` (step 11). Every step 11 decision is kept, changed or dropped explicitly in the table "Step 11 decisions, one by one" below. The decisions here are rulings the owner can overturn.

**Architecture:** A note is a set of small files under a new book folder `notes/`, **one file per event** (a note, a reply, an edit, resolve, reopen, trash, restore, re-attach, recolour), each written once and **never changed or deleted** by the app. Two devices therefore never write the same file, so sync needs no merge rule and no conflict screen for anything the app does; the engine's only change is that providers list the new folder. What a note says, where it is attached, its colour and whether it is open, resolved or in the trash are all *folded* from its events (newest event wins, ties by id). A note's target (scene, folder, story bible entry, plot cell, plot line, or nothing) and, for selected words, its anchor (the quoted words with a little text either side) live in the note's own file, never in the scene, the entry or `project.json`. Anchors are found again in the text each time it is shown. Notes are read from the existing `files` table into a small Zustand store (`useNotes`), rebuilt after every sync pass that changed something; there is no new Dexie table. The Procrastinote page and every in-place view (editor margin, binder, Sideworld, Plotris, Make a Scene) read that one store. **No server, no new runtime dependency, `formatVersion` unchanged.**

**Tech stack:** as before (TypeScript strict, React, Vite, TipTap/ProseMirror, Dexie, Zustand, Vitest, Playwright, `yaml`). **No new runtime dependencies.**

**Depends on:** steps 2, 3 and 4 and **step 5 (screenplay) merged to `main`**: `src/project/paths.ts`, `formatVersion: 2` for screenplays, `ScriptEditor` and `src/editor/scriptLines.ts`, the `.fountain` journal prefix. Branch from `main` as `claude/procrastinote-step5b`. If step 5 is not merged when this starts, stop: Task 1 and Task 11 rely on its files.

**Before Task 1,** run `git log main --oneline -5` and read `src/project/paths.ts`, `src/storage/{local,gdrive,onedrive}Provider.ts` (`list`), `src/sync/syncEngine.ts` (`trashCopyOf`, `handleRemotelyAbsent`, the front-matter guard) and `src/io/zip.ts` (`importable`) as they are on `main`. Names below are as at HEAD of `claude/screenplay-step5` on 2026-12-06 (commit `2f0c4f3`); report any that moved.

---

## Global Constraints

1. **A note is never lost and never deleted by the app.** No code path removes or rewrites a file under `notes/`: not an edit, not a resolve, not trashing the note, not trashing or deleting its scene, entry, folder or plot line, not a sync pass, not a zip import, not an older device. "Move to trash" writes a `trash` event; the note stays in `notes/` and comes back with `Restore`. A note whose target has gone stays in the Procrastinote list, marked as such. `ProjectStore.addNoteEvent` refuses (throws `NoteExistsError`) to write a path that already exists.
2. **No note action writes to `manuscript/`, `bible/`, `trash/` or `project.json`.** Adding, answering, editing, resolving, re-anchoring, recolouring, trashing or restoring a note writes exactly one new file under `notes/` and nothing else. A test in Task 2 asserts that every other file row (text, `localRev`, `remoteRev`, `dirty`) and every scene-index row is identical before and after each action. A book with no notes is byte-for-byte unchanged and syncs exactly as before.
3. **Older versions are safe.** `formatVersion` stays 1 for a novel and 2 for a screenplay. `main` before this step and step 5 list only `manuscript/`, `bible/` and `trash/` (`BOOK_FOLDERS` in each provider's `list`) and never delete a folder they do not list; Task 1 proves it for each provider by listing a book that holds `notes/` with the old folder list and running a full sync pass on it.
4. **`parsePath` and `splitBookPath` return `null` for every `notes/` path.** So the sync engine's trash and deletion rules (`trashCopyOf`, `handleRemotelyAbsent`, `removeRemote`), the scene index, `reconcileBinder` and the conflict "Keep both" never apply to a note file. Note paths are built and read only by `notePath`, `isNotePath` and `noteIdOf` in `src/project/paths.ts` (step 5 constraint 5 stands: no other file builds a book path from literals).
5. **Notes stay private unless the writer asks.** Notes are never sent to Claude except by the Ask panel's `Include the notes on this scene` box (Task 10), are never in the fix, continue, notes or whole-book requests, never in a PDF, FDX or Fountain export (step 5), and never in a Word export until step 11 adds its own tick box. The zip backup holds them, because it holds everything.
6. **The writer's text is never touched.** The editor plugin only decorates; it never changes the document. Highlights, margin and markers add no step to the editor's undo history, no keystroke to the unsaved journal, and no save of a scene or entry.
7. **Exact UI strings** as given, in UK English, curly quotes and apostrophes in prose strings, plain words everywhere except headings and empty states (`branding-rulings.md` B1–B3). Module destinations show the module name then the plain word (`Procrastinote · notes`). Screen-reader names always contain the plain word.
8. **Looks and access.** Design tokens only, light and dark; every post-it colour pair passes 4.5:1 (tested from `app.css`, like `labelColours.test.ts`); highlighted words are marked by underline **and** background, never colour alone; status is shown in words (`Resolved`), not colour; every new control is reachable and usable with the keyboard alone, keeps focus visible, and returns focus to a sensible place after a dialog or action; no sideways page scroll at 390 px; `forced-colors` gives every post-it a visible border.
9. **No new storage machinery.** No Dexie schema bump; note files are ordinary rows of the `files` table, synced, zipped and deleted with the book like any other. One tab per book (the existing lock) holds for note actions.
10. TDD: failing test first. `npm test`, `npm run typecheck` and `npm run build` pass after every task; e2e at the end (`CI=1 PW_CHROMIUM_PATH=/opt/pw-browsers/chromium_headless_shell npm run e2e -- --trace off`). Commit per task, authored as `QAnders <QAnders@users.noreply.github.com>` from the repo config, **no trailers** (implementer-rules.md, owner's section). One implementer at a time.
11. **Review routing** (carry-forward, process B): each task below is marked **Own review** (it touches the writer's text, storage, sync, trash, zip or what is sent to Claude) or **Screen work** (no task review; covered by the final whole-step review, which must be told which tasks were not reviewed, and by the implementer's own browser check). Minor findings wait for the step's final fix wave (process A).

## Review Focus

- Any path that removes or rewrites a `notes/` file, or a note that vanishes from the list: target trashed, target deleted, sync from an older device, zip round trip, a note file edited or deleted by hand in Drive.
- Any write to `manuscript/`, `bible/`, `trash/` or `project.json` caused by a note action (constraint 2), or any change to the editor's document or undo history caused by highlights (constraint 6).
- A `notes/` path reaching `parsePath`, `trashPathFor`, the scene index or the conflict "Keep both" (constraint 4).
- Two devices showing different text, status, colour or target for the same note after both synced (folding must be deterministic).
- An anchor landing on the wrong words after an edit elsewhere, a pull from another device, or in a screenplay line.
- Note text reaching any Claude request without the box ticked, or the box being on when the writer did not turn it on (default off, not remembered).
- Contrast or colour-only signals in the post-it look; keyboard traps between the editor and the margin.

## Decisions made in this plan

Record these as rulings; the owner can overturn them.

- **D1 One folder, one file per event, written once.** Notes live in `notes/<id>.md` (YAML front matter like a scene, then plain text). Every change is a new file: a note, a reply, an edit of a note or reply, resolve, reopen, trash, restore, attach (move the note to another target, refresh an anchor, or make it loose) and colour. The app never changes or deletes a note file. *Why:* step 11 D1 already made replies and status events separate files, but left edits and anchor refreshes as rewrites of a file two devices could both change, which needed an auto-merge rule and `keep()` from step 8 (not built). Making every change a new file removes both: two devices can only ever add different files, so the existing engine converges with no new rule and no conflict screen. *Cost if wrong:* more small files (a busy book might hold a few thousand; each is under 1 kB, and the providers already page their listings). Changes step 11 D1.
- **D2 Folding events into a note** (`foldNotes`, pure). For each field the newest event wins, ordered by `at` and then by `id`, so every device computes the same result from the same files: **status** from `resolve`/`reopen` (default open); **trashed** from `trash`/`restore` (per note, or per reply with `about`); **target** from the `note` event and `attach` events; **colour** from the `note` event and `colour` events (default `yellow`). **Wording:** an `edit` names the wordings it replaces in `base` (a list of ids: the message itself or earlier edits). The *leaves* are the message and its edits that no other edit names in `base`. The shown wording is the newest leaf; any other leaf is shown under it as `Another wording, from another device:`. A later edit names every current leaf in `base`, so the second wording goes away once the writer has seen it and saved. *Why:* no wording is ever lost, and two devices editing at once see both. Replaces step 11 D6 (kept, generalised) and Task 4's `settleCommentConflict` (dropped).
- **D3 Targets and anchors live in the note file.** Exactly these targets, stored under `target` in the `note` and `attach` events:

  | Target | `target` in the file | Anchor |
  |---|---|---|
  | Selected words in a scene or note page | `{ kind: scene, id: <sceneId>, anchor: {quote, prefix, suffix, start} }` | yes |
  | Whole scene or note page | `{ kind: scene, id: <sceneId> }` | — |
  | Chapter, section or any folder | `{ kind: folder, id: <folderId> }` | — |
  | Whole story bible entry | `{ kind: entry, id: <entryId> }` | — |
  | Selected words in a story bible entry | `{ kind: entry, id: <entryId>, anchor: {…} }` | yes |
  | Plot grid cell | `{ kind: cell, scene: <sceneId>, line: <plotLineId> }` (the parts of `cellKey`) | — |
  | Whole plot line | `{ kind: plotline, id: <plotLineId> }` | — |
  | Loose note | `null` | — |

  The anchor keeps step 11 D2 unchanged: `quote` (the exact words as the writer sees them, without Markdown marks), `prefix` and `suffix` (up to 32 characters either side, cut at paragraph edges) and `start` (the offset of the quote in the plain text). Every `note` and `attach` event also stores `on`, the target's name as it was then (`2.3 Night ferry`, `Chapter 2: The Storm`, `Mara`, `Debt × 2.3 Night ferry`), so a note whose target has gone can still say what it was on. *Why:* the scene file, the entry file and `project.json` never change because of a note, so a note can never conflict with the text and older devices never see a difference. Keeps step 11 D2; extends it to the new targets.
- **D4 Finding the words again** keeps step 11 D3 word for word (exact match scored by context and nearness to `start`; then with spaces collapsed and curly and straight quotes treated alike; then, for a quote of 20 characters or more, the place where `prefix` and `suffix` still match with between half and twice the quote's length between them, shown with `The words have changed since this note was made.`; else **unplaced**: kept, shown first in the margin with its quoted words, and offering `Attach to the selected words` and `Make it a note on the whole scene` (for an entry: `Make it a note on the whole entry`). Nothing deletes it; if the writer undoes the deletion, the first step finds the words again. The plain text is the text of the editor's text blocks joined by `"\n"`: for a Markdown scene, note page or entry it is built with `mdToDoc` (`src/editor/markdown.ts`); for a screenplay scene it is the `text` of each `parseFountain` line, which is exactly what each `line` node holds (`scriptContent` in `src/editor/scriptLines.ts`).
- **D5 Anchors are refreshed only when the writer leaves the scene or entry** (or the editor flushes), and only for notes whose quoted words were changed while it was open (the plugin maps positions live as the writer types). A refresh is an `attach` event with the new anchor and the same target. A note whose words were all deleted is not refreshed: it keeps its old quote so undo can bring it back. Keeps step 11 D4; the write is now a new event, never a rewrite.
- **D6 What happens to a note when its target changes.** Nothing is ever written: where a note belongs is worked out each time from the book as it is (`placeOf`, pure).
  - *Edited:* D4 and D5. *Moved* in the binder, renumbered, or turned into a note page or back: the note follows its id. *Renamed:* the note shows the new name; `on` keeps the old one for gone targets only.
  - *Trashed* (the scene or entry file is under `trash/`): the note leaves the margin and markers and is listed under `No longer in the book` with `The scene this note was on is in the trash.` (or `…story bible entry…`). When the file comes back (a restore in step 8, or a sync), the note is back in place by itself.
  - *Gone* (no file anywhere, a removed folder or plot line, a cell whose scene or line is gone): listed under `No longer in the book` with the sentence for its kind and `It was on: <on>`, and the button `Make it a loose note` (an `attach` event with target `null`).
  - *Merged from another device:* a conflict's "Keep both" copy gets a new id, so notes stay on the original scene; a `project.json` merge cannot touch notes; notes added on both devices simply both arrive.
  - A note is **never** deleted because its target went (constraint 1).
- **D7 The trash for notes is an event, not a move.** `Move to trash` on a note writes a `trash` event (on a reply, a `trash` event with `about: <replyId>`); `Restore` writes `restore`. Trashed notes are hidden everywhere except Procrastinote's `In the trash` filter. Deleting for good is not in this step. *Why:* the sync engine propagates a deletion only for scenes and entries with a trash copy; anything else deleted on one device is pushed back by the others, so moving note files would make trashed notes reappear. Events converge with no engine change. Changes step 11 D7 (which moved files into `trash/`).
- **D8 Sync.** No change to `syncEngine.ts` logic. The providers list `notes/` (Task 1); the engine then treats a note file like any other: new on one side → pulled or pushed; never deleted (`trashCopyOf` is `null` for it, so a note file missing remotely is pushed again); a note file changed outside the app while this device holds it clean → pulled (the folding reads whatever it says). Two devices cannot write the same note path (fresh 12-character ids). The one case that can still reach the conflict screen is a note file edited by hand on Drive into something without front matter while this device has not yet pushed it; the conflict card for a `notes/` path offers only `Keep this device` and `Keep other device`, and the version not kept is saved as a new **loose note** holding that text, so it is not lost and nothing note-shaped lands in `trash/`. Unreadable note files are kept untouched and counted on the Procrastinote page. Drops step 11 Task 4's comment merge rules; the share-record merge stays in step 11.
- **D9 Older versions, zip and `formatVersion`.** `formatVersion` is not bumped: an older device ignores `notes/` (constraint 3) and keeps syncing the book's text, so bumping would lock writers out of their own books for no safety gain. Known limits, written in the MANUAL: an older version does not show notes; a zip it exports, or a copy it makes when moving the book to another folder, has no notes (they stay in the old folder and on updated devices); a zip from this version imported by an older version loses its notes. Zip export from this version holds `notes/`; zip import accepts `notes/<id>.md` with an id the app could have made (`ID_RE`). A zip from before this step imports unchanged.
- **D10 No new table.** `useNotes` reads every `notes/` row of the open book from the `files` table (a key-range query `[projectId+'notes/'] … [projectId+'notes/￿']`), parses and folds them. It is rebuilt when the book opens, after each note action, after `refreshBook` (every sync pass that pulled, pushed or found a conflict) and after a zip import. 2,000 events fold in under 50 ms (test). *Why:* no migration, nothing to keep in step with the files. Replaces step 11 Task 3's `commentIndex` table (dropped).
- **D11 Where notes can be added, and from where.** Every target in D3. Text-range and whole notes on scenes, note pages and story bible entries from the editor (button and `Ctrl+Alt+M`); whole notes on scenes, folders and story bible entries from their binder row menu; on plot cells from the opened cell; on plot lines from the plot line's menu; on a scene from its corkboard card; loose notes from the Procrastinote page. Changes step 11 D5 (which allowed only scenes and note pages, and no story bible).
- **D12 Screenplay scenes.** Whole-scene notes work in a screenplay everywhere a novel scene's do (binder, scene header, corkboard, plot grid, Procrastinote). Notes on selected words work in the script editor too (Task 11): the anchor is found in the plain text of the script lines (D4), so typing, retyping a line or a forcing mark the app adds never moves it. *Cost if wrong:* if step 5's `ScriptEditor` turns out not to hold one text block per line, Task 11 stops and reports, and screenplays keep whole-scene notes only. Changes step 11 D5.
- **D13 The Procrastinote page** is a fourth view, after Plotris: tab `Procrastinote · notes`, route `#/p/<id>/notes`. It lists every note of every kind, every note page and every loose note, in **book order**: `Loose notes` first; then each top-level folder of the binder in order, holding its own notes, then its sections' and scenes' notes (each scene's notes in text order, then its plot cells' notes); then `Plotris · plot grid` (plot-line notes); then `Sideworld · story bible` (by entry, in story-bible order); then `Note pages`; then `No longer in the book`. Filters: `Show` (open, resolved, in the trash, everything), `On` (the kinds), `Label` (step 11 D9: notes on scenes and folders that carry the label, or whose chapter or section carries it; notes have no labels of their own), a search box, and "only the notes on one thing" from a target's `See its notes`. Filters live in the URL query. Replaces step 11's Review list (Task 7).
- **D14 Note pages are unchanged and listed.** A note page stays a page in the binder (`page: note` in its scene file), called "note page" in buttons and menus. Procrastinote lists each one as a page card (not a post-it) with its title, its first 140 characters and `Open`. Nothing about a note page changes on disk. The step 4 Inspector heading `Procrastinote · note page` becomes the plain heading `Note page` with a link `Listed in Procrastinote · notes`; the line `Feels like work. Isn’t writing.` moves to the Procrastinote page as its tagline. *Why:* Procrastinote now names the notes page (the module named as a destination, ruling B2); the card names one page. The branding module map changes to: **Procrastinote = notes (post-its, loose notes and note pages), shown on the Procrastinote page.** The controller updates `branding-rulings.md` B1 when the plan is accepted. *Cost if wrong:* one heading and one link.
- **D15 Notes in place.** *Editor:* noted words are highlighted; a **notes margin** beside the text shows the open post-its of the scene or entry, each lined up with its words where there is room (pushed down when they would overlap), whole-scene notes and unplaced notes at the top, like Word's review pane. The margin shows when the editor pane is at least 760 px wide; otherwise the scene header's `Notes · <n>` button opens the same post-its as a full-width panel over the text (this is the phone layout at 390 px). Resolved notes are hidden behind `Show resolved (<n>)`. *Elsewhere:* a small post-it marker with the number of open notes on binder rows (scenes, folders, story bible entries), plot cells and plot-line headers; up to two post-it snippets on a corkboard card. Targets with no text of their own (folders, plot cells, plot lines, cards, binder rows) add notes through one dialog and show them through `See its notes`, which opens Procrastinote filtered to that target.
- **D16 The post-it look.** A square-cornered card with a folded bottom-right corner (a CSS gradient), a soft shadow (`--shadow-pop`), the text in `--sans` at `--text-md`, no rotation (rotated text is harder to read). Four colours the writer can choose per note: `Yellow` (default), `Green`, `Blue`, `Pink`, each a background, text and edge token in light and dark (values in Task 5), each pair tested at 4.5:1 or more. Colour carries no meaning; status is in words and shape: a resolved post-it is drawn with a dashed edge, a tick and the word `Resolved`; one from Claude carries the words `From Claude`. *Cost if wrong:* the colour choice is one radio group and one event kind; removing it later leaves old `colour` events harmless.
- **D17 Keyboard and screen readers.** `Ctrl+Alt+M` (`Cmd+Option+M` on a Mac) in the scene, note page, entry or script editor adds a note: on the selected words, or with no selection on the whole scene or entry. `Ctrl+Alt+J` (`Cmd+Option+J`) moves focus from the text to the post-it of the note at the caret, or says `No note here.` The margin follows the editor in tab order, so Tab from the text reaches the post-its; on a post-it, `Go to text` (and `Escape`) puts focus back in the text with the note's words selected. Every post-it is an `<article>` named by its quote or target (`Note on “the lighthouse was dark”`), every action a real button with the note in its accessible name, dialogs trap and return focus, and a polite live region announces each action (`Note added.`). Highlights are announced by nothing (they would be read on every caret move); the shortcut and the margin are the way to them.
- **D18 Claude sees notes only when asked.** The Ask panel gains a checkbox `Include the notes on this scene`, off by default, off again whenever the book is opened (never stored), disabled when the open scene has no open notes. When ticked, a question sends the open (not resolved, not trashed) notes on the open scene: whole-scene notes and notes on its words, each with its quoted words and its replies, without names or dates, after the scene's text and before the question, up to about 2,000 tokens (`ASK_NOTES_LIMITS.maxTokens`); notes that do not fit are left out and the turn says how many. No other request ever carries a note: not typo fixes, continue, Claude's notes, facts or the whole-book check. Earlier turns resend only questions and answers, never notes.
- **D19 The writer's name is optional.** A device-only setting `Your name on notes` in Settings (kept in `localStorage`, never synced, never in a zip), empty by default; no prompt before the first note. A note written with a name shows `<name> · <date>`; without, just the date. Every event stores `author` when set. *Why:* the owner writes alone; names matter only once sharing (step 11) arrives, and a prompt at the first note is friction. Changes step 11 D8 (which asked once and required a name).
- **D20 Claude's notes can become notes.** On each of Claude's margin notes in the Assistant tab, `Keep as a note` creates a note anchored to the same words (a whole-scene note when the words are gone), `source: claude`, author `Claude`, marked `From Claude`; its text is Claude's note, followed by `Suggested change: replace “<find>” with “<replace>”.` when it had one. The Assistant tab's section heading `Notes` becomes `Claude’s notes`, so the two kinds are not confused. Keeps step 11 D10 (renamed from "Keep as a comment").
- **D21 A note being typed is not lost.** The text of an open note box (new note, reply or edit) is kept on this device under the `localStorage` key prefix `inkcomplete:note-draft:` (it must not start with `inkcomplete:unsaved:`, so older tabs' journal recovery never sees it, preflight F5) and offered back the next time that box opens for the same note or target, with `Your unsaved note is back.` It is removed when the note is saved or the writer chooses `Cancel` and confirms `Discard this note? It cannot be brought back.` (the existing plot-grid wording).
- **D22 Notes are plain text,** with line breaks kept (shown with `white-space: pre-wrap`), at most 10,000 characters per message. No Markdown, links or pictures in notes in this step.
- **D23 Exports.** None in this step but the zip. Step 11 keeps its Word tick box, renamed `Include open notes` (step 11 D11 reworded to notes; which kinds go into Word is decided there). Step 5's PDF, FDX and Fountain exports never read `notes/` (a grep test in Task 2).
- **D24 Step 11 is trimmed to sharing.** Exactly which of its tasks this step replaces is listed under "Step 11 after this step" below; Task 13 edits that plan file accordingly.

### Step 11 decisions, one by one

| Step 11 | Here | Note |
|---|---|---|
| D1 one file per message | **Changed** → D1 | Every change is a new file, edits and anchor refreshes included; no file is ever rewritten. |
| D2 anchor in the comment file | **Kept, extended** → D3 | Same anchor fields; targets added; `on` snapshot added. |
| D3 finding the words | **Kept** → D4 | Wording "comment" → "note"; plain text generalised to entries and script lines. |
| D4 refresh on leave only | **Kept** → D5 | Written as an `attach` event. |
| D5 where comments go | **Changed** → D11, D12 | Everywhere the owner listed; screenplays get text notes too. |
| D6 newest event wins | **Kept, generalised** → D2 | Same order (time, then id) for every field. |
| D7 trash moves files | **Changed** → D7 | Trash is an event; nothing moves. |
| D8 name required, asked once | **Changed** → D19 | Optional, no prompt, device only. |
| D9 label filter via scene/chapter | **Kept** → D13 | Notes have no labels. |
| D10 Claude's notes on request | **Kept** → D20 | `Keep as a note`; heading `Claude’s notes`. |
| D11 comments in Word | **Stays in step 11** | Reworded to notes there. |
| D12–D21 sharing | **Stay in step 11** | Unchanged. |
| D22 no import of Word comments | **Kept, out of this step** | Still out of step 11 too. |
| Task 4 comment merge rules | **Dropped** | Not needed (D1). Share merge stays in step 11. |
| Task 3 `commentIndex` table, `keep()` | **Dropped** | D10; no rewrites, so no `keep()`. |

## File Structure

```
src/project/paths.ts            notePath, isNotePath, noteIdOf, NOTE_FOLDER, SYNCED_FOLDERS
src/notes/types.ts              NoteEvent, NoteTarget, TextAnchor, Note, Message, PostitColour      (new)
src/notes/noteFile.ts           parse / serialise notes/<id>.md                                      (new)
src/notes/fold.ts               events → notes (D2) — pure                                           (new)
src/notes/place.ts              where a note is now, its description and link (D6) — pure            (new)
src/notes/anchor.ts             plain text, makeAnchor, findAnchor (D4) — pure                       (new)
src/notes/useNotes.ts           Zustand store: load, fold, actions                                   (new)
src/notes/drafts.ts             unsaved note boxes on this device (D21)                              (new)
src/notes/noteName.ts           the writer's name on this device (D19)                               (new)
src/notes/askNotes.ts           the notes block for a question (D18) — pure                          (new)
src/store/projectStore.ts       listNoteFiles, addNoteEvent, NoteExistsError; conflict on notes/
src/storage/localProvider.ts, gdriveProvider.ts, onedriveProvider.ts, providerContract.ts   list notes/
src/io/zip.ts                   import notes/
src/app/useProject.ts           reload notes on open and refresh
src/app/router.ts               view 'notes', notesHref, noteTargetHref, focus parameters
src/app/ViewTabs.tsx, ModuleName.tsx      fourth tab; module 'notes'
src/app/PostIt.tsx, NoteThread.tsx, NoteBox.tsx, NoteDialog.tsx, NoteMarker.tsx              (new)
src/app/postitColours.test.ts                                                                    (new)
src/editor/noteMarksPlugin.ts   highlights, live mapping, shortcuts (D15, D17)                    (new)
src/app/NotesMargin.tsx, marginLayout.ts                                                         (new)
src/editor/SceneEditor.tsx, src/editor/ScriptEditor.tsx, src/app/BibleEditor.tsx, src/app/ProjectView.tsx
src/app/procrastinote.ts        grouping, filters, search — pure                                  (new)
src/app/ProcrastinoteView.tsx                                                                    (new)
src/app/Inspector.tsx           note page heading (D14)
src/app/Binder.tsx, BinderRow.tsx, BibleSection.tsx
src/app/PlotGrid.tsx, PlotCell.tsx, PlotLineHeader.tsx, Corkboard.tsx, CorkCard.tsx
src/app/AskSection.tsx, AssistantPanel.tsx, src/assistant/ask.ts, prompts.ts, defaults.ts
src/app/SettingsView.tsx, ConflictView.tsx, app.css
e2e/notes.spec.ts                                                                                (new)
```

---

### Task 1: Note files in the book format

**Own review** (storage, sync listing, zip).

**Files:** create `src/notes/types.ts`, `src/notes/noteFile.ts`, `src/notes/noteFile.test.ts`; modify `src/project/paths.ts` + `paths.test.ts`, `src/storage/localProvider.ts`, `src/storage/gdriveProvider.ts`, `src/storage/onedriveProvider.ts`, `src/storage/providerContract.ts`, `src/storage/memoryProvider.ts` (only if its listing filters folders), `src/io/zip.ts` and their tests.

**Interfaces:**

```ts
// src/notes/types.ts
export interface TextAnchor { quote: string; prefix: string; suffix: string; start: number; }
export type NoteTarget =
  | { kind: 'scene'; id: string; anchor?: TextAnchor }
  | { kind: 'folder'; id: string }
  | { kind: 'entry'; id: string; anchor?: TextAnchor }
  | { kind: 'cell'; scene: string; line: string }
  | { kind: 'plotline'; id: string };
export type PostitColour = 'yellow' | 'green' | 'blue' | 'pink';
export const POSTIT_COLOURS: readonly PostitColour[] = ['yellow', 'green', 'blue', 'pink'];
export type NoteEventKind = 'note' | 'reply' | 'edit' | 'resolve' | 'reopen' | 'trash' | 'restore' | 'attach' | 'colour';
export interface NoteEvent {
  id: string;
  kind: NoteEventKind;
  note: string;                 // the note's id (equal to id for kind 'note')
  about?: string;               // edit/trash/restore of a reply: the reply's id; absent = the note itself
  base?: string[];              // edit: the wordings it replaces (D2)
  target?: NoteTarget | null;   // required on 'note' and 'attach'; null = loose
  on?: string;                  // 'note' and 'attach': the target's name then (D3); '' for loose
  colour?: PostitColour;        // 'note' (optional) and 'colour' (required)
  author?: string;              // D19
  source: 'writer' | 'claude';
  at: string;                   // ISO time
  text: string;                 // 'note', 'reply', 'edit'; '' for the rest
  extra?: Record<string, unknown>;   // unknown front-matter keys, preserved
}
export function parseNoteFile(text: string): NoteEvent | null;   // null: not a readable note event
export function serializeNoteFile(e: NoteEvent): string;
// src/project/paths.ts
export const NOTE_FOLDER = 'notes';
export const SYNCED_FOLDERS: readonly string[];   // ['manuscript', 'bible', 'trash', 'notes'] — what providers list
export function notePath(id: string): string;     // notes/<id>.md
export function isNotePath(path: string): boolean;
export function noteIdOf(path: string): string | null;
```

Example, exactly as `serializeNoteFile` writes it (key order fixed: `id, kind, note, about, base, target, on, colour, author, source, at`, then unknown keys; absent optional keys are not written):

```markdown
---
id: k3v9q2m8x1ab
kind: note
note: k3v9q2m8x1ab
target:
  kind: scene
  id: p0a7d4c2e9fz
  anchor:
    quote: the lighthouse was dark
    prefix: "By midnight "
    suffix: " and the boat had"
    start: 412
on: 2.3 Night ferry
colour: yellow
author: Anna
source: writer
at: 2026-12-06T14:32:00.000Z
---
Is this the same night as chapter 2?
```

A loose note has `target: null` and `on: ""`. A `resolve` event has no body.

- [ ] **Step 1: Failing tests.** `noteFile`: round trip of every kind and every target shape (with and without anchor; loose), with Unicode, emoji, quotes, colons, a body starting `---`, CRLF in the body; unknown keys survive in place after the known ones; `null` for: no front matter, missing `id`, `kind` or `note`, an unknown `kind`, `note`/`attach` without `target`, a target of unknown `kind` or missing ids, `colour` event without a known colour, a non-ISO `at`; a non-integer `start` reads as `0`; `base` given as a single string reads as a one-item list; a body over 10,000 characters still parses (the limit is enforced when writing, Task 2). `paths`: `notePath('abc')`, `isNotePath`, `noteIdOf` on good and junk paths (`notes/x.txt`, `notes/a/b.md`, `notes/.~x.md` → not a note path); **constraint 4:** `parsePath('notes/x.md')`, `splitBookPath('notes/x.md')` are `null` and `trashPathFor('notes/x.md')` throws; `BOOK_FOLDERS` is unchanged. Providers: the contract suite gains a case that writes, lists, reads and overwrites `notes/<id>.md` for every provider (local, Drive fake, OneDrive fake, memory); **constraint 3:** each provider built with today's folder list (`['manuscript', 'bible', 'trash']`, the value of `BOOK_FOLDERS` before this task) lists a book holding `notes/` without its files, and a full `syncOnce` pass on that book with that provider neither removes nor changes any `notes/` file (assert the fake's file set and revisions before and after); `openRemoteProject` with the old list makes a book without notes and pushes nothing under `notes/`. Zip: `exportZip` holds `notes/<id>.md`; `importZip` brings them back byte for byte; a `notes/` entry with a bad id or extension is skipped; a zip from before this step imports unchanged; a zip holding only notes and `project.json` imports. Engine: a pass with a local note file the remote lacks pushes it; a remote note file this device lacks is pulled; a note file deleted remotely while clean here is pushed again (never removed locally).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Each provider takes an optional constructor option `folders?: readonly string[]` (default `SYNCED_FOLDERS`), used only by the older-version tests to stand in for an earlier build. Providers use it in place of `BOOK_FOLDERS` for listing, for `gdriveProvider.parsePath` and for folder creation on write; `isBookFileName` still filters names; Drive media type stays `text/markdown; charset=UTF-8` for `notes/`. `zip.ts`: `importable` accepts `notePath` shapes with `ID_RE` ids; note files are written with `writeRawFile` (they do not touch the scene index). Nothing else in the engine changes.
- [ ] **Step 4: Run** — PASS; full suite, typecheck, build. **Commit:** `feat: note files in the book format`.

---

### Task 2: Notes from their events, the store and the notes state

**Own review** (storage; constraint 1 and 2).

**Files:** create `src/notes/fold.ts` + test, `src/notes/place.ts` + test, `src/notes/useNotes.ts` + test, `src/notes/noteName.ts` + test; modify `src/store/projectStore.ts` + `projectStore.test.ts`, `src/app/useProject.ts` + test, `src/app/SettingsView.tsx` + test.

**Interfaces:**

```ts
// fold.ts
export interface Wording { id: string; text: string; author?: string; at: string; }
export interface Message {
  id: string; text: string; author?: string; source: 'writer' | 'claude'; at: string;
  edited?: string;              // time of the shown wording when it is an edit
  leaves: string[];             // ids to name in `base` on the next edit
  others: Wording[];            // other leaves, shown as "Another wording, from another device"
  trashed: boolean;
}
export interface Note extends Message {
  target: NoteTarget | null; on: string; colour: PostitColour;
  status: 'open' | 'resolved'; resolvedAt?: string; trashedAt?: string;
  replies: Message[];           // by `at`, then id; trashed replies included with trashed: true
  missingNote?: boolean;        // a reply whose note has not arrived or is gone: shown on its own
  updated: string;              // newest event time
}
export function foldNotes(events: NoteEvent[]): Note[];
// place.ts
export interface BookShape {
  binder: BinderNode[]; index: SceneIndexEntry[]; bible: BibleMeta[]; plotLines: PlotLine[];
  trashed: ReadonlySet<string>;   // ids with a file under trash/ (scenes and entries)
}
export type Place =
  | { state: 'live' }
  | { state: 'loose' }
  | { state: 'trashed'; sentence: string }
  | { state: 'gone'; sentence: string };
export function placeOf(note: Pick<Note, 'target' | 'missingNote'>, book: BookShape): Place;
export function describeTarget(target: NoteTarget | null, book: BookShape): string;   // the `on` text and list lines (Task 7 strings)
// projectStore.ts
export class NoteExistsError extends Error {}
listNoteFiles(projectId: string): Promise<{ path: string; text: string }[]>;   // key range on [projectId+path]
addNoteEvent(projectId: string, event: NoteEvent): Promise<void>;              // putFile of notePath(event.id); throws NoteExistsError if the path exists
// useNotes.ts
export interface NotesState {
  projectId: string | null; notes: Note[]; unreadable: number;
  load(projectId: string): Promise<void>;
  add(input: { target: NoteTarget | null; on: string; text: string; colour?: PostitColour; source?: 'writer' | 'claude'; author?: string }): Promise<Note>;
  reply(noteId: string, text: string): Promise<void>;
  edit(noteId: string, messageId: string, text: string): Promise<void>;          // base = current leaves
  setResolved(noteId: string, resolved: boolean): Promise<void>;                  // no event when already so
  setTrashed(noteId: string, trashed: boolean, replyId?: string): Promise<void>;
  attach(noteId: string, target: NoteTarget | null, on: string): Promise<void>;
  setColour(noteId: string, colour: PostitColour): Promise<void>;
  refreshAnchors(changes: { noteId: string; target: NoteTarget }[]): Promise<void>;   // one event per note (D5)
}
export const useNotes: UseBoundStore<StoreApi<NotesState>>;
export const NOTE_MAX_LENGTH = 10_000;
// noteName.ts — localStorage 'inkcomplete:note-name', device only
getNoteName(): string;   // '' when unset
setNoteName(name: string): void;   // trimmed; '' clears
```

`add`, `reply` and `edit` throw `NoteTooLongError` above `NOTE_MAX_LENGTH`; every action writes one event with a fresh `newId()`, `at: new Date().toISOString()`, `author: getNoteName() || undefined`, then calls `requestSync('edit')` (as `useProject`'s `changed`) and re-folds. `useProject.refresh(projectId)` and the book-open path call `useNotes.getState().load(projectId)`; closing the book clears it. Settings gains, in the book-independent part, field `Your name on notes` with help `Shown on the notes you write on this device. Leave it empty to show no name.`

- [ ] **Step 1: Failing tests.** `foldNotes`: a note alone; replies in order; resolve → reopen → resolve; resolve and reopen with the same `at` (the higher id wins, on every permutation of input order); trash and restore of a note and of one reply; attach moves the target and the latest wins; attach to `null` makes it loose; colour default and changes; **D2 wording:** one edit; two edits on one base (both leaves: the newer shown, the other in `others`); a third edit naming both leaves clears `others`; an edit whose base is unknown still counts; a reply whose note is missing → its own `Note` with `missingNote: true`; edit/resolve events whose note is missing are held back (not shown) and appear when the note arrives; the result is identical for every shuffle of the same events (property test, 500 runs); 2,000 events fold in under 50 ms. `placeOf` for every target kind in each state (live, trashed, gone; loose; cell with scene gone, with line gone; folder removed; plot line removed; scene turned into a note page stays live; a scene moved into another chapter stays live). Store: `addNoteEvent` writes only `notes/<id>.md` (dirty, `localRev` 1) and **constraint 2**: for each `useNotes` action on a book with two scenes, an entry, a trashed scene and a manifest, every non-note file row and every scene-index row is identical before and after; writing an existing note path throws `NoteExistsError` and leaves it unchanged; `listNoteFiles` returns only that book's `notes/` rows; deleting a book removes its note rows. `useNotes`: `load` after a store holding unreadable note files counts them in `unreadable` and leaves the files untouched; every action re-folds and calls `requestSync('edit')`; `refreshBook` after a pulled note file shows it. Name: empty by default; set, trimmed, cleared; never written to the settings database or a zip (assert `exportZip` output and the settings row). A grep test: no file under `src/screenplay/` and no export module imports from `src/notes/` (D23).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: notes folded from their events`.

---

### Task 3: Notes across devices

**Own review** (sync, conflicts).

**Files:** create `src/sync/notesSync.test.ts`; modify `src/store/projectStore.ts` (`resolveConflict` for `notes/` paths), `src/app/ConflictView.tsx` + test, the convergence test in `src/sync/syncEngine.test.ts`.

A `notes/` conflict card (D8): title `A note in Procrastinote`, the two texts shown as plain text (no fields table), buttons `Keep this device` and `Keep other device` only, help `The version you do not keep is saved as a loose note, so nothing is lost.` On resolve, the store writes the chosen text to the path as today, and adds the other text as a new loose `note` event (`on: ''`, `text`: the other version's full text, `source: 'writer'`, author unset) through `addNoteEvent`. The result sentence: `Kept the version from <this device|the other device>. The other version is now a loose note in Procrastinote.`

- [ ] **Step 1: Failing tests** with two stores and two providers (as step 2 Task 4; the memory provider and the Drive fake): notes added on A and B to one scene both arrive on both, no conflict listed; replies to one note on both devices both survive; A resolves while B replies → both; A resolves while B reopens at different times → the later wins on both; at the same `at` → the higher id wins on both; the same note edited on both → both see the same shown wording and the other in `others`; then A saves an edit naming both leaves → B's `others` empties after sync; A trashes while B edits → trashed on both, B's edit kept (visible after restore); A attaches a note to another scene while B refreshes its anchor → the later wins on both; A trashes the note's scene while B adds a note on it → B's note is listed under `No longer in the book` on A until the scene is restored; a note file deleted by hand on the remote is pushed back by the device that has it; a note file edited by hand on the remote (valid front matter, new body) is pulled and shown; one edited by hand into text without front matter while A still had it unpushed → the conflict card above, either choice, the other text appears as a loose note, nothing in `trash/`; ConflictView: every string, `Keep both` absent for `notes/`; an older device (provider with the old folder list, Task 1) syncing the same book while A adds notes: A's notes survive every pass. **Convergence:** extend the existing randomised two-device test with note add, reply, edit, resolve, reopen, trash, restore, attach and colour, ≥300 seeds; oracle: both devices hold the same `notes/` file set, `foldNotes` gives equal results on both, and every note or reply text ever written exists in some event file.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: notes converge across devices`.

---

### Task 4: Finding the words — anchors

**Own review** (decides which of the writer's words a note points at; no writes).

**Files:** create `src/notes/anchor.ts`, `src/notes/anchor.test.ts`.

**Interfaces:**

```ts
/** Text of a document's text blocks joined by "\n", no marks; offsets ⇄ ProseMirror positions. */
export interface PlainText { text: string; toPos(offset: number): number; toOffset(pos: number): number; }
export function plainTextOfDoc(doc: ProseMirrorNode): PlainText;           // any doc of text blocks: prose paragraphs or script lines
export function plainTextOfMarkdown(body: string): string;                 // via mdToDoc; equals plainTextOfDoc(editor doc).text
export function plainTextOfFountain(body: string): string;                 // parseFountain(body).lines.map(l => l.text).join('\n')
export function makeAnchor(plain: string, from: number, to: number): TextAnchor;
export type Placement = { from: number; to: number; exact: boolean } | null;   // plain-text offsets; null = unplaced
export function findAnchor(plain: string, a: TextAnchor): Placement;          // D4
```

- [ ] **Step 1: Failing tests** — step 11 Task 2's list, all of it: `plainTextOfMarkdown(body)` equals `plainTextOfDoc(mdToDoc(body)).text` for the sample book and for a story bible entry; `toPos(toOffset(p)) === p` for every text position; bold and italic do not change offsets; `findAnchor` on unchanged text (exact, same place), text inserted before the quote (found, shifted), the quote three times (context wins; with no context match, nearest to `start`), curly↔straight quotes and doubled spaces (`exact: false`), one word changed inside a 40-character quote (`exact: false`), the quote deleted (`null`), the whole text replaced (`null`), a quote across two paragraphs; property test: for random text and range `findAnchor(text, makeAnchor(text, a, b))` is exactly `{a, b, exact: true}`; 20,000 words with 200 anchors placed in under 100 ms. **Screenplay:** `plainTextOfFountain(body)` equals `plainTextOfDoc` of the doc `scriptContent(body, 'action')` builds, for every fixture in `src/screenplay/fixtures/`; retyping a line (`retype`) or a forcing mark added by the serialiser does not move an anchor on that line's words.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: anchor notes to words that can move`.

---

### Task 5: The post-it, the note box and the add-a-note dialog

**Screen work.**

**Files:** create `src/app/PostIt.tsx`, `src/app/NoteThread.tsx`, `src/app/NoteBox.tsx`, `src/app/NoteDialog.tsx`, `src/app/NoteMarker.tsx`, `src/notes/drafts.ts` and tests, `src/app/postitColours.test.ts`; modify `src/app/app.css`.

**Interfaces:**

```ts
// PostIt: one note, closed (text clamped to 6 lines with `Show all`) or open (its thread and actions)
export default function PostIt(props: {
  note: Note; context: 'margin' | 'list'; targetLine?: string; place?: Place;
  open: boolean; onOpen(open: boolean): void;
  onGoTo?: () => void;            // margin: select the words; list: go to the target
  canAttachToSelection?: boolean; onAttachToSelection?: () => void; onMakeWhole?: () => void;
}): JSX.Element;
export function NoteBox(props: { label: string; draftKey: string; initial?: string; submitLabel: string; onSubmit(text: string): Promise<void>; onCancel(): void }): JSX.Element;
export function NoteDialog(props: { target: NoteTarget | null; on: string; heading?: string; onClose(added: boolean): void }): JSX.Element;
export function NoteMarker(props: { count: number }): JSX.Element | null;   // null for 0; visible number, sr-only "<n> notes"
// drafts.ts (D21)
export const NOTE_DRAFT_PREFIX = 'inkcomplete:note-draft:';
getNoteDraft(projectId: string, key: string): string | null;
setNoteDraft(projectId: string, key: string, text: string): void;   // '' removes
```

**Tokens** (added to `:root` and the dark block of `app.css`): light `--postit-yellow-bg: #fff4b8; --postit-yellow-fg: #3d3300; --postit-yellow-edge: #e3cf66; --postit-green-bg: #dff3d8; --postit-green-fg: #1f4a12; --postit-green-edge: #a9d39a; --postit-blue-bg: #dde8fa; --postit-blue-fg: #1d4580; --postit-blue-edge: #a8bfe6; --postit-pink-bg: #fbe1ec; --postit-pink-fg: #7a1f47; --postit-pink-edge: #e8a9c3; --note-mark-bg: #fff1a8; --note-mark-underline: #8a6d00; --note-mark-active-bg: #ffe066;` dark `--postit-yellow-bg: #3d3714; --postit-yellow-fg: #f6e8a6; --postit-yellow-edge: #6b6024; --postit-green-bg: #1e3a1c; --postit-green-fg: #cdeec2; --postit-green-edge: #3c6a37; --postit-blue-bg: #1c2c4a; --postit-blue-fg: #cfe0fb; --postit-blue-edge: #3b5487; --postit-pink-bg: #3f1d2c; --postit-pink-fg: #f8cfe0; --postit-pink-edge: #74405a; --note-mark-bg: #4a4116; --note-mark-underline: #e8cf5a; --note-mark-active-bg: #6b5c14;`. If a pair fails the test, darken (light) or lighten (dark) the text colour in small steps until it passes, and report the values used.

**Strings.** Post-it accessible name: `Note on “<quote, 60 characters>”`, `Note on the whole scene`, `Note on the whole entry`, `Note on <describeTarget>` in the list, `Loose note`. Meta line `<name> · <date>` or `<date>` (date as `6 Dec 2026`), `(edited)` after it when edited, badge `From Claude`, badge `Resolved` with `Resolved · <date>`. `Show all` / `Show less`. Thread: each reply `<name> · <date>` and its text; under a wording with others: `Another wording, from another device:` and that text, with buttons `Use this wording` and `Keep the one above`. Actions (accessible names add ` note on “<quote 30>”` or the target): `Reply`, `Resolve` / `Reopen`, `Edit`, `Colour`, `Move to trash` / `Restore`, and in the margin `Go to text`, in the list `Go to`. Colour group `Colour` with radios `Yellow`, `Green`, `Blue`, `Pink`. Reply box label `Reply`, buttons `Reply`, `Cancel`. Edit box label `Edit note`, buttons `Save`, `Cancel`. Unplaced: `The words this note was on have changed or gone.`, buttons `Attach to the selected words` (when no selection: disabled with `Select the words first.`) and `Make it a note on the whole scene` / `Make it a note on the whole entry`. Partly placed: `The words have changed since this note was made.` Trash confirms: `Move this note and its <n> replies to the trash?` (`…its 1 reply…`; `Move this note to the trash?` with none), `Move this reply to the trash?`, buttons `Move to trash`, `Cancel`. Too long: `This note is too long. Shorten it to 10,000 characters or fewer.` Draft: `Your unsaved note is back.`; cancel with text: `Discard this note? It cannot be brought back.`, buttons `Discard note`, `Keep writing`. Dialog: heading `Add a note`, line `On <on>` (`A loose note` for loose), field `Note`, the colour group, buttons `Add note`, `Cancel`. Live region: `Note added.`, `Reply added.`, `Note saved.`, `Note resolved.`, `Note reopened.`, `Note moved to the trash.`, `Note restored.`, `Colour changed.`

- [ ] **Step 1: Failing tests** — every string; the post-it renders its colour class and resolved state (dashed edge class, tick, the word); `From Claude`; each action calls the matching `useNotes` action with the right ids; `Edit` sends the current `leaves` as `base` (via `edit`); `Use this wording` and `Keep the one above` each write one edit naming all leaves; the trash confirm counts replies; after trash focus moves to the next post-it, or the list's empty text; `NoteBox` keeps its text under `inkcomplete:note-draft:<projectId>:<key>` on each change, restores it with the message, removes it on submit, asks before discarding non-empty text, and `Escape` cancels (asking first when there is text); the key prefix does not start with `inkcomplete:unsaved:`; `NoteDialog` traps focus, returns it to the opener, adds a note with the chosen colour; `NoteMarker` shows the number and reads `3 notes` / `1 note`; **contrast:** `postitColours.test.ts` checks each `--postit-<c>-fg` on `--postit-<c>-bg` and `--fg` on `--note-mark-bg` at ≥4.5:1 in light and dark; a grep test that the new CSS uses only `var(--…)` colours; under `forced-colors` the post-it has a 1px `CanvasText` border.
- [ ] **Step 2–4:** FAIL → implement → PASS; open the components in the running app, light and dark, at 390 px, and attach screenshots to the report. **Commit:** `feat: post-it notes`.

---

### Task 6: Notes in the editor and the notes margin

**Own review** (sits on the writer's text; constraint 6).

**Files:** create `src/editor/noteMarksPlugin.ts` + test, `src/app/NotesMargin.tsx` + test, `src/app/marginLayout.ts` + test; modify `src/editor/SceneEditor.tsx`, `src/app/BibleEditor.tsx`, `src/app/ProjectView.tsx`, `src/app/autosave.ts` (leave hook only), `src/app/router.ts` (`?note=`), `src/app/app.css` and their tests.

**Interfaces:**

```ts
// noteMarksPlugin.ts
export interface NoteMarksOptions {
  notes: () => Note[];                 // open, untrashed notes with an anchor on this document
  onPlacements(p: Map<string, Placement>): void;
  activeId: () => string | null;
  onActivate(id: string | null): void; // caret entered / left a noted passage, or a highlight was clicked
  onAdd(range: { from: number; to: number } | null): void;   // Ctrl+Alt+M (null: whole scene or entry)
  onJump(): void;                      // Ctrl+Alt+J
}
export const NoteMarks: Extension<NoteMarksOptions>;      // TipTap extension wrapping the plugin
export function pendingAnchorChanges(state: EditorState): { noteId: string; anchor: TextAnchor }[];   // D5
// marginLayout.ts — pure
export function layoutMargin(items: { id: string; want: number; height: number }[], gap?: number): Map<string, number>;   // tops; never overlapping; order kept
// SceneEditor gains an optional prop `noteMarks?: NoteMarksOptions` (also used by BibleEditor's body editor)
```

**Where it shows.** Scene, note page and entry: the scene header (and `BibleEditor`'s header) gains buttons `Add a note` (accessible name `Add a note (Ctrl+Alt+M)`, on a Mac `Add a note (Cmd+Option+M)`) and `Notes · <n>` (`aria-expanded`, `aria-controls` the margin; `<n>` = open notes on this scene or entry). The margin is `<aside aria-label="Notes on this scene">` (`Notes on this note page`, `Notes on this entry`) placed after the editor in the DOM. When the editor pane is at least 760 px wide (a `ResizeObserver` on `.editor-pane`) the margin is a 240 px column beside the text: whole and unplaced notes first, then each anchored post-it at the height of its words (`layoutMargin` over `coordsAtPos` tops); it starts shown when the scene has open notes, and the writer's last choice is remembered on this device (`localStorage` `inkcomplete:notes-margin` = `shown` | `hidden`). Narrower, the margin is closed by default and `Notes · <n>` opens it as a full-width panel over the text, closed by `Close notes` or `Escape` (focus back to the button). Resolved notes are not highlighted and sit behind a margin button `Show resolved (<n>)` / `Hide resolved`. Empty margin: `No notes on this scene. Select some words and choose Add a note, or press Ctrl+Alt+M.` (Mac: `…Cmd+Option+M.`; entry: `No notes on this entry. …`). Adding: with a selection, a `NoteBox` labelled `Note on the selected words` opens at the top of the margin (submit `Add note`); without, `Note on the whole scene` / `Note on the whole entry`. The note's `on` is `describeTarget` of the scene or entry. `?note=<id>` in the scene or entry route opens it with that note's words selected and its post-it open and focused.

- [ ] **Step 1: Failing tests** — highlights are inline decorations with class `note-mark` (`--note-mark-bg` background and a 2px `--note-mark-underline` underline), the active note's uses `note-mark-active`; overlapping notes stack (both classes, both ids in `data-note-ids`); decorations map through typing before, after and inside a highlight; deleting all its words reports `null` and, after undo, the highlight returns; **constraint 6:** with notes present, the document JSON, the undo depth and the journal entries after a session of typing are identical to the same session with no notes, and loading a scene with notes then leaving without typing saves nothing; `pendingAnchorChanges` lists only notes whose quoted words changed and never an empty range; leaving the scene, switching scenes and `flushPendingSave` call `refreshAnchors` once with those changes and write no scene or entry file; a pull that changes the open scene re-places every highlight with `findAnchor`; `Ctrl+Alt+M` with and without a selection opens the right box; `Ctrl+Alt+J` focuses the post-it at the caret, else the live region says `No note here.`; clicking a highlight opens and focuses its post-it; `Go to text` and `Escape` on a post-it select its words in the editor and focus it; Tab from the editor reaches the margin; `layoutMargin` (no overlap, order kept, gap honoured, a long list ends below the text); 760 px rule both ways; the margin preference is remembered; the entry editor gets the same (an entry's note has `target.kind === 'entry'`); a note page's margin is labelled `Notes on this note page`; the assistant's `note-anchor` decorations and ours coexist (both classes on overlapping text).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: notes beside the text, like a review pane`.

---

### Task 7: The Procrastinote page

**Screen work.**

**Files:** create `src/app/procrastinote.ts` + test, `src/app/ProcrastinoteView.tsx` + test; modify `src/app/router.ts` + test, `src/app/ViewTabs.tsx` + test, `src/app/ModuleName.tsx`, `src/app/ProjectView.tsx`, `src/app/Inspector.tsx` + `Sections.test.tsx` (D14), `src/app/app.css`.

**Interfaces:**

```ts
// router.ts
export type BookView = 'write' | 'corkboard' | 'plot' | 'notes';
export interface NotesFilters { show: 'open' | 'resolved' | 'trash' | 'all'; on: 'any' | 'scenes' | 'folders' | 'bible' | 'plot' | 'loose' | 'pages' | 'detached'; label: string | null; q: string; target: string | null; }
export function notesHref(projectId: string, f?: Partial<NotesFilters>): string;   // #/p/<id>/notes?show=…&on=…&label=…&q=…&target=<kind>:<id>
export function noteTargetHref(projectId: string, note: Note): string | null;       // Task 8 fills folder, cell and line focus
// parseHash splits the query off first; Route 'book' gains `query: URLSearchParams`
// procrastinote.ts — pure
export interface NotesGroup { id: string; heading: string; level: 2 | 3; items: ({ type: 'note'; note: Note; line: string; place: Place } | { type: 'page'; id: string; title: string; excerpt: string })[]; }
export function groupNotes(notes: Note[], pages: { id: string; title: string; body: string }[], book: BookShape, f: NotesFilters): NotesGroup[];
export function matchesSearch(note: Note, line: string, q: string): boolean;   // case- and accent-insensitive, over text, replies, other wordings, quote and line
```

`ModuleName` gains `notes: { name: 'Procrastinote', plain: 'notes' }`; the `note` entry is removed (its one use, the Inspector, changes per D14).

**Strings.** View tab `Procrastinote · notes` (fourth, after Plotris). Page heading `Procrastinote · notes` (h1, `ModuleName`), tagline under it `Feels like work. Isn’t writing.` Button `Add a loose note` (opens a `NoteBox` labelled `Loose note` at the top of `Loose notes`, submit `Add note`). Filters, each a labelled `<select>`: `Show` — `Open` (default), `Resolved`, `In the trash`, `Everything`; `On` — `Anything` (default), `Scenes`, `Chapters and sections`, `Sideworld · story bible`, `Plotris · plot grid`, `Loose notes`, `Note pages`, `No longer in the book`; `Label` — `Any label`, then each label. Search field label `Search notes`. Summary `<n> open · <m> resolved · <k> note pages` (singulars `1 note page`). With a target filter: `Only the notes on <describeTarget>.` and button `Show all notes`. Group headings: `Loose notes`; each folder by its title as in the binder (sections as level 3); `Plotris · plot grid`; `Sideworld · story bible`; `Note pages`; `No longer in the book`. List lines (`describeTarget`): `On “<quote 60>” in <n> <scene title>`, `On scene <n> <title>`, `On <folder title>`, `On the story bible entry “<title>”`, `On “<quote 60>” in the story bible entry “<title>”`, `On the plot grid: <plot line> × <n> <scene title>`, `On the plot line “<title>”`, `Loose note`; a note page: `Note page`, its title (or `Untitled note`), its first 140 characters, button `Open`. No longer in the book: `The scene this note was on is in the trash.`, `The scene this note was on is no longer in the book.`, `The chapter or section this note was on is no longer in the book.`, `The story bible entry this note was on is in the trash.`, `The story bible entry this note was on is no longer in the book.`, `The plot line this note was on was removed.`, `The plot grid cell this note was on is gone: its scene or plot line was removed.`, `The note this reply belonged to is missing.`, then `It was on: <on>` and button `Make it a loose note`. Empty book: `Nothing to procrastinate on yet.` then `Add a loose note here, or select some words in a scene and choose Add a note.` Nothing matching: `No notes match.` and button `Show all notes`. Unreadable: `1 note file could not be read. It is kept as it is.` / `<n> note files could not be read. They are kept as they are.` Inspector, note page open (D14): heading `Note page`, then `Note page · not part of the book.`, then link `Listed in Procrastinote · notes` (to `notesHref(id, { on: 'pages' })`).

- [ ] **Step 1: Failing tests** — every string; the tab is fourth and current on the route; `parseHash`/`notesHref` round trips with every filter and with odd characters in `q`; existing routes with no query parse as before; book order exactly as D13 (a novel with two chapters, a section, scenes with text and whole notes, a plot cell note, a plot-line note, two entries' notes, a loose note, two note pages, a trashed scene's note, a removed plot line's note); within a scene, notes by placement offset, unplaced and whole-scene notes first; each filter and combinations; `Label` on a chapter includes its sections' and scenes' notes; search matches a reply, a quote and accents (`é` finds `e`), and an empty result shows the nothing-matching text; trashed notes only under `In the trash` with `Restore`; resolved only under `Resolved` and `Everything`; note pages under `Open` and `Everything`, not under `Resolved` or `In the trash`; `Make it a loose note` writes one `attach` event to `null`; `Go to` on a scene note navigates to `#/p/<id>/s/<sceneId>?note=<noteId>`, on an entry note to `#/p/<id>/b/<entryId>?note=<noteId>`; `Add a loose note` saves a note with `target: null`, `on: ''`; filters survive reload and Back; the list updates when `useNotes` changes (a pulled note appears); 1,000 notes render in under 150 ms; keyboard only: filters, search, each post-it's actions in order; headings form a correct outline; the post-its sit in a CSS grid of `minmax(220px, 1fr)` columns and one column at 390 px with no sideways scroll; `Sections.test.tsx` updated to the new note-page heading (the only existing test that changes, by ruling D14).
- [ ] **Step 2–4:** FAIL → implement → PASS; browser check light, dark, 390 px. **Commit:** `feat: Procrastinote, every note in the book on one page`.

---

### Task 8: Notes on binder rows and story bible entries

**Screen work.**

**Files:** modify `src/app/Binder.tsx`, `src/app/BinderRow.tsx`, `src/app/BibleSection.tsx`, `src/app/router.ts` (`?row=`), `src/app/ProjectView.tsx`, their tests, `src/app/app.css`.

A note count is the number of open, untrashed notes: on a scene row, whole-scene and text notes on that scene; on a folder row, notes on that folder only; on an entry row, whole and text notes on that entry.

**Strings.** A `NoteMarker` after the row title; the row's accessible name gains `, 1 note` / `, <n> notes`. Row menu (scenes, note pages, folders): `Add a note…` (opens `NoteDialog` with the row's target and `on`), and when the count is above 0 `See its notes` (to `notesHref(id, { target: '<kind>:<id>', show: 'open' })`). Story bible rows: the same two items in their menu (add one if the row has none: a `…` button named `Options for “<title>”`, using `useMenu`). `noteTargetHref` for a folder: `#/p/<id>?row=<folderId>`, which opens the Write view, unfolds the folder's parents, scrolls the row into view and focuses it.

- [ ] **Step 1: Failing tests** — counts for each row kind, live after a note is added, resolved or trashed; accessible names; menu items appear and work; `See its notes` filters Procrastinote to that target; `?row=` focuses the row; a folder note's `Go to` lands on its row; at 390 px the marker does not push the title off the row; keyboard: menu items reachable with arrows (the existing `useMenu` behaviour).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: notes on binder rows and story bible entries`.

---

### Task 9: Notes on Plotris and Make a Scene

**Screen work.**

**Files:** modify `src/app/PlotGrid.tsx`, `src/app/PlotCell.tsx`, `src/app/PlotLineHeader.tsx`, `src/app/Corkboard.tsx`, `src/app/CorkCard.tsx`, `src/app/router.ts` (`?cell=`, `?line=`), their tests, `src/app/app.css`.

Plot cells already hold a short text the plot grid calls a "note" (`PlotCell.tsx`, `keptNotes.ts`); that text is unchanged and stays in `project.json`. A post-it note on a cell is separate and lives in `notes/`.

**Strings.** Plot cell: a `NoteMarker` in the cell's corner; the cell button's accessible name gains `. 1 note` / `. <n> notes`. The opened cell (`CellEditor`) gains buttons `Add a note on this cell` (`NoteDialog`, target `{ kind: 'cell', scene, line }`, `on` `<plot line> × <n> <scene title>`) and, with notes, `See its notes (<n>)`. Plot line menu (`PlotLineHeader`): `Add a note…`, and with notes `See its notes`; the header shows a `NoteMarker`. Corkboard card: below the synopsis, up to two post-it snippets (the first 60 characters of the newest open notes on the scene, in their colours, each a link to the scene's note with `?note=`), then `and <n> more` linking to `See its notes`; a card button `Add a note…` (accessible name `Add a note on “<scene title>”`). `noteTargetHref` for a cell `#/p/<id>/plot?cell=<scene>:<line>` (focuses the cell), for a plot line `#/p/<id>/plot?line=<id>` (focuses its header).

- [ ] **Step 1: Failing tests** — markers and names on cells and headers, live; the cell dialog makes a cell note and the cell's own text is untouched (assert `project.json` unchanged, constraint 2); plot-line notes; a removed plot line's notes go to `No longer in the book` and stay; corkboard snippets show at most two, newest first, open only, and `and <n> more`; card `Add a note…`; `?cell=` and `?line=` focus; screenplay corkboard cards (step 5 headings) show snippets the same way; no sideways scroll at 390 px in the plot grid's own scroller; the existing PlotGrid tests that are known to be flaky under load (carry-forward) are not made worse (no new focus timing in them).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: notes on the plot grid and corkboard cards`.

---

### Task 10: Notes and Claude — the Ask switch, and Claude's notes as notes

**Own review** (what is sent to Claude).

**Files:** create `src/notes/askNotes.ts` + test; modify `src/app/AskSection.tsx`, `src/assistant/ask.ts`, `src/assistant/prompts.ts`, `src/assistant/defaults.ts`, `src/app/AssistantPanel.tsx` and their tests.

**Interfaces:**

```ts
// defaults.ts
export const ASK_NOTES_LIMITS = { maxTokens: 2000 } as const;
// askNotes.ts — pure
export function askNotesBlock(notes: Note[], placements: Map<string, Placement>): { text: string; sent: number; total: number };
// ask.ts: askParts gains an optional fourth argument; without it the output is byte-identical to today
export function askParts(context: { stable: string[]; scene: string }, turns: readonly Turn[], question: string, notes?: string): …;
// Turn gains `notes?: { sent: number; total: number }`
// prompts.ts ASK_TEXT gains
//   notesHeading: 'Notes the writer left on this scene',
//   notesExplained: 'These are the writer’s own notes to themself: questions and reminders, not part of the story.'
```

The block, placed in `volatile` after the scene and before `# The writer’s question`:

```
# Notes the writer left on this scene
These are the writer’s own notes to themself: questions and reminders, not part of the story.
- On “the lighthouse was dark”: Is this the same night as chapter 2?
  Reply: Yes, check the moon.
- On the whole scene: Too long?
```

Order: whole-scene and unplaced notes first (an unplaced note uses its stored quote), then by placement; notes whose estimated tokens would pass `ASK_NOTES_LIMITS.maxTokens` are left out from the end; a note larger than the limit on its own is left out. No names, dates, colours or ids.

**Strings.** Ask panel, under the question field: checkbox `Include the notes on this scene` (off), help `Sends the open notes on this scene, with their replies, along with your question.`; disabled with help `This scene has no open notes.` when it has none. Turn line when notes went: `About <n> words sent with this question, with <k> notes.` (`with 1 note.`); when some did not fit: `<k> of <m> notes fitted; the rest were not sent.` Assistant tab: section heading `Claude’s notes` (was `Notes`; its empty text stays `No notes on this scene yet.`); on each of Claude's notes a button `Keep as a note` (accessible name `Keep as a note: <note's first 40 characters>`), then the status `Kept as a note in Procrastinote.`

- [ ] **Step 1: Failing tests** — **constraint 5:** with the box off (default) the request is byte-identical to today for a scene with notes (snapshot of `stable`, `history` and `volatile`); the stable part is byte-identical with the box on (cache unaffected); the box is off after the book is opened again and after a reload, and is never written to settings or `localStorage`; with it on, `volatile` holds the block exactly as above for a scene with a whole-scene note, two text notes (one with a reply), a resolved note and a trashed note (the last two absent); notes on other scenes, on the scene's plot cells, folders, entries and loose notes are absent; the cap leaves out notes from the end and the turn says so; earlier turns resent as history carry no notes; the fix, continue, notes and whole-book requests built for a scene with notes contain none of their text (search each request body for every note text); `Keep as a note` creates a note anchored to the Claude note's quote (a whole-scene note when the quote is gone), `source: 'claude'`, author `Claude`, the suggestion sentence when present; the renamed heading.
- [ ] **Step 2–4:** FAIL → implement → PASS. The owner checks once with their own key (manual checks). **Commit:** `feat: send a scene's notes with a question, on request`.

---

### Task 11: Notes in screenplays

**Own review** (sits on the writer's text in the script editor).

**Files:** modify `src/editor/ScriptEditor.tsx` (and `src/editor/scriptLines.ts` only if a helper is needed), `src/app/ProjectView.tsx`, their tests (`ProjectView.screenplay.test.tsx`), `src/notes/anchor.ts` only if Task 4's Fountain plain text needs a fix.

**First, check:** `ScriptEditor`'s document is one `line` text block per Fountain line whose text is the line's `text` (as `scriptContent` builds it). If it is not, stop and report NEEDS_CONTEXT: screenplays then keep whole-scene notes only (D12) and this task shrinks to the whole-scene part.

- [ ] **Step 1: Failing tests** — a `.fountain` scene and a `.fountain` note page get `NoteMarks` with `plainTextOfDoc`; a note on words in a dialogue line stays on them when the writer types elsewhere, retypes that line with Tab (type change only), or the serialiser adds a forcing mark; Tab still changes the line type and `Escape` then `Tab` still leaves the script (step 5 constraint 6) with notes present; `Ctrl+Alt+M` and `Ctrl+Alt+J` work; loading then leaving a screenplay scene with notes saves nothing (identical bytes, no revision bump); the scene header shows `Add a note` and `Notes · <n>` for a screenplay scene; whole-scene notes on screenplay scenes in the binder, corkboard and plot grid (Tasks 8–9) work; Procrastinote's lines use the scene heading as the title (step 5's display title).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: notes in screenplays`.

---

### Task 12: End to end

**Own review** (it is the proof of constraints 1–5).

**Files:** create `e2e/notes.spec.ts`; modify `e2e/helpers/fakeGoogle.ts` only if a helper is missing.

- [ ] **Step 1: e2e** — (1) select words in a scene, `Ctrl+Alt+M`, type, `Add note`; the post-it sits beside the words; reply, resolve, `Show resolved`, reopen; reload: all still there. (2) Type before and inside the passage, switch scenes, come back: the highlight is on the same words. (3) Delete the passage: the note is unplaced; `Make it a note on the whole scene` works. (4) Add notes from each place: a chapter's row menu, a section's, a story bible entry (whole and on words), a plot cell, a plot line, a corkboard card; each appears in Procrastinote in book order and has a working `Go to`. (5) On Procrastinote: `Add a loose note`; filters `Resolved`, `In the trash`, `Label`, search; reload keeps the filters. (6) Move a note to the trash, find it under `In the trash`, `Restore`. (7) Trash the scene a note is on: the note is under `No longer in the book`; `Make it a loose note`. (8) A note page shows in `Note pages`; the Inspector shows `Note page` and `Listed in Procrastinote · notes`. (9) Two devices with the `google` fixture (fake Drive, as `e2e/sync.spec.ts`): A and B each add a note and a reply to one note on the same scene, and both edit the same note; after sync both see everything, the second wording under `Another wording, from another device:`, and no conflict screen. (10) Zip export, open the zip as a new book: every note is back. (11) Ask with the fake Claude (`e2e/helpers/fakeClaude.ts`): without the box the request body holds no note text; with it, it does; the box is off after a reload. (12) A screenplay: a note on words in a dialogue line survives Tab retyping and a reload. (13) Keyboard only: add, read (`Ctrl+Alt+J`), reply, resolve and `Go to text` without the mouse. (14) Every new screen at 390 px with no sideways scroll, and in `colorScheme: 'dark'`. (15) No request leaves the origin except to the fakes' hosts, and none at all in the parts without sync or Claude.
- [ ] **Step 2:** full suite, typecheck, build, e2e — PASS. **Commit:** `test(e2e): notes everywhere and Procrastinote`.

---

### Task 13: README, FEATURES, MANUAL, privacy page, decisions, manual checks, and trimming step 11

**Screen work** (docs), but the privacy wording is checked against Task 10 by the final review.

**Files:** modify `README.md`, `docs/FEATURES.md`, `docs/MANUAL.md`, `public/privacy.html`, `docs/manual-checks.md`, `docs/superpowers/plans/2026-12-05-inkcomplete-comments-and-sharing.md`, `docs/superpowers/decisions/step-4-planning.md` (one line); create `docs/superpowers/decisions/step-5b-procrastinote.md`; screenshots in `docs/screenshots/`.

- [ ] **Step 1: README.** Under "Plan your book" add "Procrastinote (notes)": stick a post-it note on words, a scene, a chapter, a story bible entry, a plot grid cell or a plot line, or keep loose notes; see them all on the Procrastinote page. Screenshot of the notes margin and of the Procrastinote page (deviceScaleFactor 2, alt text). In "Your books are yours" add: `Notes are saved in the book, in your own storage, like the rest of it. They are sent to Claude only if you tick “Include the notes on this scene” when you ask a question.` Remove notes or comments from "What's next" if listed; keep "Sharing" there.
- [ ] **Step 2: FEATURES.** Replace the "Procrastinote (note pages)" bullet with: `**Procrastinote (notes).** Post-it notes on selected words, a scene, a chapter or section, a story bible entry, a plot grid cell or a whole plot line, shown beside the text like a review pane and on corkboard cards. Reply, resolve, recolour, or move a note to the trash and back. The Procrastinote page lists every note, your loose notes and your note pages, with filters and search. Note pages are still pages in the binder, not part of the book.` Add under Claude: `**Your notes, only when you ask.** A question can include the open notes on the scene if you tick “Include the notes on this scene”. Nothing else ever sends them.` Step 11's planned row becomes `11. Sharing | Share a chapter or the whole book by email, or as a Google Docs or OneDrive link, optionally with your open notes in the Word copy.` "Last updated".
- [ ] **Step 3: MANUAL.** Section 29 becomes "Procrastinote: notes and note pages", using the exact on-screen words: adding a note (each place, the shortcut), the notes margin and the `Notes · <n>` button on narrow screens, the post-it's actions and colours, words that changed (D4), the trash for notes, the Procrastinote page (tab, groups, filters, search, loose notes, `No longer in the book`, `Make it a loose note`), note pages (unchanged; the new card heading). Section 22: the `Include the notes on this scene` box; section 23: what it sends and the 2,000-token limit; section 21's heading reference becomes `Claude’s notes`. Section 30 rows: `A note says the words have changed or gone` → attach it again or make it a whole-scene note; `A note shows “Another wording, from another device”` → you edited it on two devices; both are kept; choose one; `A note is under “No longer in the book”` → its scene is in the trash or its chapter or plot line was removed; it comes back with the scene, or make it a loose note; `A conflict card says “A note in Procrastinote”` → the note file was changed outside Inkcomplete; the other version becomes a loose note. Section 31 Known limits: D9's three lines; deleting a note for good is not possible yet; loose notes cannot be attached to something later. "Last updated".
- [ ] **Step 4: Privacy page.** In "What Anthropic receives", at the end of the **Ask Claude** item add: ` If you tick “Include the notes on this scene”, the open notes on that scene and their replies are sent too (up to about 2,000 tokens of them). Notes are never sent otherwise.` In "What is stored where" add an item: `<li><strong>Your notes.</strong> Notes, post-its and loose notes are part of the book: kept in your browser, and in your own storage when the book is kept there, in a folder called <code>notes</code>. A zip export holds them.</li>` Update "Last changed".
- [ ] **Step 5: Decisions.** Write `docs/superpowers/decisions/step-5b-procrastinote.md` in the step 4 decisions' format: every D1–D24 as a ruling with why, cost if wrong and where to change it; the step 11 table above; the branding change of D14 (and a note for the controller to update `branding-rulings.md` B1); known small gaps from the final review. In `step-4-planning.md`, under ruling 10C-a, add: `Superseded by step 5b D14: the card heading is now “Note page”; Procrastinote names the notes page.`
- [ ] **Step 6: Manual checks.** In `docs/manual-checks.md` add `## 10. Procrastinote (step 5b)` with checkbox items: (1) on a phone, add a note to words and read it in the `Notes` panel; (2) open the book on a second device that has not reloaded since before this step: it opens and syncs, shows no notes, and after reloading shows them all; (3) with your own key, ask a question with and without `Include the notes on this scene` and check Claude mentions a note only when ticked; (4) look at the post-it colours in light and dark on your own screen; (5) in your Google Drive or OneDrive, open the book's `notes` folder and check the files are readable text.
- [ ] **Step 7: Trim step 11.** Edit `docs/superpowers/plans/2026-12-05-inkcomplete-comments-and-sharing.md`: title `Inkcomplete Step 11: Sharing — Implementation Plan`; Goal (1) removed, with a line `Notes (comments) were built in step 5b; see docs/superpowers/plans/2026-12-06-inkcomplete-procrastinote.md.`; Tasks 1–7 replaced by that pointer, keeping from Task 1 only `sharePath`, `isSharePath`, `shares/` in `SYNCED_FOLDERS` and zip, and the older-version test for `shares/`; Task 4 keeps only `mergeShareRecord`; Task 8 renamed `Open notes in Word files, on request` with `Include open comments` → `Include open notes` and `Thread` → `Note` (text and whole-scene notes as Word comments; other kinds left out, decided there); Tasks 9–12 unchanged; Task 13 keeps only its sharing parts. D1–D10 and D22 point to this plan's decisions; D11–D21 stay.
- [ ] **Step 8:** full suite, typecheck, build, e2e — PASS; every sentence in FEATURES and MANUAL checked against the running app. **Commit:** `docs: Procrastinote notes in the README, privacy page and manual; step 11 trimmed to sharing`.

---

## Step 11 after this step

| Step 11 task | Fate |
|---|---|
| 1 Comment and share files | **Replaced** by Task 1 here for notes; the `shares/` part (paths, providers, zip, older-version test) **stays** in step 11. |
| 2 Anchors | **Replaced** by Task 4. |
| 3 Comments in the store, threads, trash | **Replaced** by Task 2 (no table, no `keep()`, trash as events). |
| 4 Sync rules for comments and shares | Comment half **dropped** (D1); `mergeShareRecord` **stays**. |
| 5 Comments in the editor | **Replaced** by Task 6 (and Task 11). |
| 6 Comments panel, Claude's notes as comments | **Replaced** by Tasks 5, 6 and 10. |
| 7 Review list | **Replaced** by Task 7. |
| 8 Open comments in Word files | **Stays**, reworded to notes (`Include open notes`). |
| 9–12 Sharing | **Stay** unchanged. |
| 13 e2e and docs | Comments parts **replaced** by Tasks 12–13; sharing parts **stay**. |

## Out of this plan

- Sharing, shared copies and links (step 11); notes in a Word file (step 11, Task 8); bringing a reader's comments back from a Word file or a Google Doc (step 11 D22, not planned).
- Deleting a note for good (only the trash, D7); attaching a loose note to something later (only re-attaching an unplaced note to selected words, or making a note loose); moving a note between targets by drag.
- Labels, due dates, assignees, mentions or notifications on notes; pictures, links or formatting in notes (D22).
- Notes on the trash itself, on labels, on a scene card's fields (synopsis, facts), on the book as a whole (use a loose note).
- Notes in any Claude request other than a question with the box ticked (D18); notes in PDF, FDX, Fountain or zip-free exports.
- A margin view on the corkboard or plot grid (they show markers and snippets only); search and replace (still without a step).

## Self-review

- **Owner's request, point by point.** "Notes pretty much everywhere": D3/D11, Tasks 6, 8, 9, 11 — selected words in a scene and in a story bible entry, whole scene, chapters and sections (any folder), whole story bible entry, plot cells, whole plot lines, shown on corkboard cards, loose notes. "Like the review view in Word": D15, Task 6 (margin lined up with the words, narrow-screen panel). "Procrastinote is a page that lists all notes": D13, Task 7. "Add loose notes in the list": Task 7 `Add a loose note`. "Look like post-its": D16, Task 5.
- **Owner's decisions.** (1) built after step 5, step 11 split: D24, "Step 11 after this step", Task 13 step 7. (2) every target: D3 table. (3) note pages kept as "note page" and listed; nothing on disk changes: D14, Task 7. (4) Claude only when asked, off by default, current scene only, never in exports: D18, D23, constraint 5, Task 10. (5) post-its: D16.
- **Required design points.** File format and anchors for every target: D1, D3, Task 1. Target edited, moved, trashed, restored, merged, gone; never deleted; orphans listed: D6, constraint 1, Tasks 2, 3, 7. Sync convergence without conflict screens: D1, D2, D8, Task 3. Older versions and `formatVersion`, zip, trash: D7, D9, constraint 3, Task 1. No writes to scene, bible or `project.json`: constraint 2 (no exception was needed). Screenplays: D12, Task 11. Procrastinote page, its naming, groups, filters, search, jump, loose notes, and the Inspector heading: D13, D14, Task 7. Notes in place and on phones: D15, Tasks 6, 8, 9. Post-it look and contrast: D16, Task 5. Accessibility: D17, constraint 8, Tasks 5–7, 12. Ask switch, what is sent, cap, privacy and MANUAL text: D18, Tasks 10, 13. Name and Claude's notes: D19, D20. Out of scope: listed. Step 11 trimming: table above.
- **Lessons from step 5's preflight applied:** every file named exists at HEAD (`paths.ts`, the three providers' `list`, `syncEngine.ts` `trashCopyOf`, `zip.ts` `importable`, `useProject.refresh`, `ModuleName`, `Inspector` note card, `AskSection`, `askParts`, `AssistantPanel` "Notes" section, `PlotCell`/`CellEditor`, `PlotLineHeader`, `CorkCard`, `BinderRow` menu, `scriptLines.ts`); the older-version behaviour was read from the providers, not assumed (they list only known folders and filter names); the unsaved-text key prefix avoids `inkcomplete:unsaved:`; two-device e2e uses the `google` fixture; plot-grid flakiness is not touched; the last task writes the decisions file and manual checks.
- **Types defined before use:** `NoteEvent`, `NoteTarget`, `TextAnchor`, paths (1); `Note`, `Message`, `placeOf`, `useNotes`, store methods (2); `PlainText`, `findAnchor` (4); `PostIt`, `NoteBox`, `NoteDialog`, `NoteMarker` (5); `NoteMarks`, `layoutMargin` (6); `NotesFilters`, `groupNotes`, `notesHref` (7); `askNotesBlock` (10).
- **Task sizes:** 13 tasks. Own review: 1, 2, 3, 4, 6, 10, 11, 12. Screen work: 5, 7, 8, 9, 13 (the final review is told these were not reviewed per task).

## Documentation rule (added for every step)

The last task of this step also updates `docs/FEATURES.md` (move this step's row from "Planned" to "Available now", in plain words) and `docs/MANUAL.md` (a section for each new screen and action, using the exact on-screen wording, plus new rows in "If something looks wrong"), and the "Last updated" date in both. The reviewer checks every sentence in the two files against the built app.
