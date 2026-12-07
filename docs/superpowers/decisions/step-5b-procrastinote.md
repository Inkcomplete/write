# Step 5b (Procrastinote: notes everywhere): decisions made while building

The owner asked for this step on 6 December 2026 and answered a few questions before it was built; the controller made the other decisions on their behalf. Each line says what was decided, why, what it costs if it is wrong, and how to change it. Rework any you disagree with. The references in brackets point to the build notes in `.superpowers/sdd/2026-12-06-inkcomplete-procrastinote/`: `preflight.md` for the F numbers, `progress.md` for the other rulings, and to the plan, `docs/superpowers/plans/2026-12-06-inkcomplete-procrastinote.md`, for D1 to D24.

The owner's request: "I'd like notes to be able to be added pretty much everywhere, kind of like the review view in Word, and the Procrastinote is then a page that lists all notes. You should be able to add 'loose' notes to the list. Notes should look like post-its."

## The owner's own answers (binding)

- **Four colours.** Yellow, green, blue and pink, yellow by default. Colour means nothing to the app; status is shown in words.
- **Notes beside the text are shown by default.** When a scene with open notes opens on a wide window, its notes show beside the text. Hiding them is remembered on this device.
- **`Attach to…` on every note.** Loose notes can be attached later, and any note can be moved to something else.
- **The Ask box is remembered per book, on this device.** `Include the notes on this scene` starts unticked; once ticked it stays ticked for that book on that device until unticked. It is never synced and never in a zip. The privacy page and the manual say so plainly.
- **The post-it look.** Square cards with a folded corner, no rotation.
- **Where notes go** (6 December): selected words in a scene, a whole scene, chapters and sections, story bible entries (whole or words), plot grid cells and whole plot lines, shown on corkboard cards; loose notes on the Procrastinote page. Note pages stay as they are and are listed there too. Claude sees notes only when asked.
- **Screenplay work kept to a minimum from 7 December 2026.** "Screenplays are not for books." Task 11b (notes in screenplays) was nearly done and was finished; it was not reviewed on its own. Later steps skip screenplay-only work.

## Notes for the owner (read these first)

- **(a) A tab of an older Inkcomplete left open in the same browser cannot sync a book that has notes** (Google Drive and OneDrive: every save fails with an error until the tab is reloaded; a folder on your computer: it saves as before). Nothing is lost. Old code cannot be changed, so this is a known limit, in the manual's section 31. Cost: a confusing failed-save message in a stale tab. (F1, PF-F1)
- **(b) A highlight can be lost when one word of a note's words changes**, mostly for a note on a whole paragraph or on a short line of speech on its own. The note stays on the scene with its words quoted. This was chosen over the alternative, which put notes on the wrong words about 3,800 times in 50,000 random edits. (rulings on Task 4 and 6a)
- **(c) The notes were sent to Claude only against a stand-in.** Check once with your own key (manual checks, section 10).
- **(d) Some things a book without notes now shows:** `Add a note` and `Notes · 0` above every scene, a `⋯` button on every story bible row, `Add a note…` on every corkboard card (it wraps to a second line at 1280 px wide), and a taller plot grid while a plot line's menu is open. Parked for you to look at.
- **(e) The branding map changed.** Procrastinote now names the notes (post-its, loose notes and note pages) and the Procrastinote · notes page; a single page is still a "note page". The controller updates `branding-rulings.md` B1. (D14)

## Rulings

### How the step was built

- Ruling: every recommended ruling in the pre-flight scan was adopted: 47 findings (4 High, 21 Medium, 22 Low); where one differs from the plan, the ruling wins. Why: the plan was written before the end of step 5 and before the owner's four answers. Cost if wrong: rework inside the task concerned. (PF-all)
- Ruling: the order was 1a, 1b, 2a, 2b, 3, 4, 5, 7a, 6a, 6b, 7b, 8, 9, 9b, 10, 11a, 11b, 12, 13. Tasks touching the writer's text, storage, sync, the trash, the zip or what is sent to Claude had their own review (1a, 1b, 2a, 2b, 3, 4, 6a, 9, 10, 11a, 12); the screen-only tasks (5, 7a, 6b, 7b, 8, 9b, 13) and 11b were left to the whole-step review. Cost if wrong: a fault in an unreviewed task is found by the final review or not at all. (PF-order)

### Files, sync and older versions (D1, D2, D7 to D10, F1, F4, F5, F19, F43)

- Ruling: a note is a set of small files under `notes/`, one per event (the note, each reply, edit, resolve, reopen, trash, restore, attach, colour), each written once and never changed or deleted by the app. Why: two devices then never write the same file, so sync needs no merge rule and no conflict screen for anything the app does. Cost if wrong: many small files (a busy book may hold a few thousand, each under 1 kB) and a slower first open on a new device. To change: `src/notes/noteFile.ts`, `src/notes/useNotes.ts`. (D1, F43)
- Ruling: what a note says, where it is, its colour and state are worked out from its events: newest wins, by time then by id, and events from one device are stamped one millisecond apart at least, so they keep their order. Two edits made on two devices are both kept and shown ("Another wording, from another device"). Cost if wrong: the writer chooses between two wordings by hand. To change: `src/notes/fold.ts`, `nextAt` in `useNotes.ts`. (D2, ruling on the flaky tests)
- Ruling: `formatVersion` is not raised. An older device ignores `notes/`, keeps syncing the text and never deletes the notes. Why: raising it would lock writers out of their own books on an older device for no safety gain. Cost if wrong: an older device shows no notes; a zip it makes, or a folder it moves the book to, has none; a zip from this version opened there loses its notes there. All in the manual. (D9, constraint 3)
- Ruling: an older tab in the same browser is a known limit, with the outcomes measured: folder saves, Google Drive and OneDrive fail on every pass until the tab is reloaded. Cost if wrong: see note (a). (F1, PF-F1)
- Ruling: every file in `notes/` is synced, including files the writer puts there; a file that is not a readable note is counted on the Procrastinote page and kept untouched. Cost if wrong: a writer's own file there shows as "could not be read". (task 3)
- Ruling: a note file emptied by hand in storage is written back with this device's text, under the existing rule for a save that was cut off. It only restores the app's own text. Cost if wrong: one sentence in the manual. (ruling on Task 1)
- Ruling: a note file changed outside the app so that it cannot be read gets a conflict card, `A note in Procrastinote`, with `Keep this device` and `Keep other device` only; the version not kept becomes a loose note. A Google Drive duplicate of a note file is handled the same way, never as a copy in the trash. Cost if wrong: a loose note too many, or a note shown as unreadable; no text lost. (F4, F5)
- Ruling: two identical loose notes are accepted when both devices settle the same card while offline (or both list the same Drive duplicate). Nothing is lost; the writer trashes one. A hand edit that keeps the front matter but breaks the note makes it unreadable everywhere, with no card; the count on the Procrastinote page shows it. (ruling on Task 3)
- Ruling: the trash for notes is an event, not a move; there is no "delete for good" yet. Why: the sync engine sends a deletion only for scenes and entries, so a moved note file would come back from other devices. Cost if wrong: trashed notes stay in the book's files for ever until step 8 designs deleting. (D7)
- Ruling: no new database table; notes are read from the book's files each time the book opens, after each note action and after each sync pass, including after every autosave. Cost if wrong: one range read per save in a book with thousands of notes; watch it. (D10, task 2 concern)
- Ruling: zip import takes `notes/<id>.md` with an id the app could have made, byte for byte, and skips anything else in `notes/`. Cost if wrong: a hand-made zip with odd note names loses those files on import. (F19)

### Where notes go and what happens to them (D3 to D6, D11, D12, F13, F14, F17, F20, F21, F34)

- Ruling: a note's target (words, scene, folder, entry, plot cell, plot line or nothing) and the words it is on live in the note's own file, never in the scene, the entry or the book's details, with a snapshot of the target's name. Cost if wrong: none known; nothing outside `notes/` is ever written by a note action (tested). (D3)
- Ruling: anchors are refreshed only when the writer leaves the scene or entry, and only for notes whose words changed; a refresh is an `attach` event marked as a refresh, and it never moves a note back after a real move on another device. (D5, F14)
- Ruling: finding words again prefers "not found" to "found in the wrong place": step 3 of the search needs at least two matched words on one side and the other side matched (or the text's edge), and the found stretch must share at least half the quote's words. Case is folded; a near match with different case needs a word of context. A note whose words were deleted in this editor stays without a highlight for the session (undo brings it back); it is never searched for elsewhere. Cost: some heavily rewritten passages lose their highlight, and, after a later revert of a looser rule, notes on whole paragraphs or bare speech lose it when a word changes (note (b)). Measured: 2 of about 53,000 random cases land within one word of the right place, which cannot be told apart from an edit in place. To change: `src/notes/anchor.ts`. (rulings C1, I1, M2, the paragraph-edge relaxation, the revert of rule (a), O1, I2)
- Ruling: undo and redo re-place only notes the step touched, and only where they overlap; text identical to the loaded text writes no refresh. (ruling on 6a fix round 2)
- Ruling: when a note's target goes (trashed scene or entry, removed folder, plot line or cell), the note is listed under `No longer in the book` with its old name and `Make it a loose note`; it comes back by itself when a trashed scene does. A scene that is both in the trash and live counts as live. A plot cell note whose scene became a note page is listed as hidden. (D6, F20, F21)
- Ruling: a reply whose note is missing is listed as a loose note already, with only Edit and Move to trash (an attach event for it could never apply). Cost if wrong: one button. (ruling on 7b)
- Ruling: fallback names `Untitled folder`, `Untitled entry`, and a cell line "On the plot grid: <line>, “<title>”" for a scene with no number. (ruling on 2a)
- Ruling: the Procrastinote page groups notes like the corkboard (top-level folders, `No chapter` for loose scenes), notes on note pages under the page's card. (F13)
- Ruling: screenplays get the same notes, on words too; a line retyped by the script editor keeps its note, and the long random-session runs with notes (5,000 sessions) were not run after the scope change. (D12, F17, owner 7 December)

### On screen (D13 to D17, D21, D22, F6 to F10, F15, F27, F33, F35, F36, F40)

- Ruling: the word "note" is used for the post-its on every new control, as the owner asked; existing uses (note page, plot cell note, Claude's notes, Fountain `[[notes]]`, the story bible's Notes type) keep their words, and the manual's section 35 explains the difference. Cost if wrong: rename the new buttons to "post-it". (PF-G2)
- Ruling: the Assistant tab's section `Notes` is now `Claude’s notes`. (D20, F25)
- Ruling: the notes sit beside the text when the editor pane is at least 736 px wide inside (816 px in a screenplay); narrower, `Notes · <n>` opens them as a panel over the text, which is not remembered. The margin appears only when there are open notes or the writer shows it. Cost if wrong: one constant each. (F7, F8, 6b)
- Ruling: clicking highlighted words opens their note without moving focus, so the words can still be edited with the mouse; `Ctrl+Alt+N` and a link do move focus. (6b)
- Ruling: shortcuts `Ctrl+Alt+M` (add) and `Ctrl+Alt+N` (go to the note), matched on the key's position so Option's characters and AltGr do not matter; AltGr typing is never taken as a shortcut. Cost if wrong: a key changes after the manual check. (F15, 6a C1)
- Ruling: `Attach to…` on every note, as a dialog (`Attach this note`); attaching a note on words to something else leaves the words behind, and picking the scene it is already on changes nothing. Cost if wrong: a writer who expected the words to follow re-selects them and uses `Attach to the selected words`. (F6, 9b)
- Ruling: the open plot cell keeps its text when the writer moves to its note buttons, and saves it first, as Enter does. (F10)
- Ruling: story bible rows gained a `⋯` button, `Actions for <title>`; binder menus are reached with Tab, not arrow keys. (F27)
- Ruling: the name on notes is optional, device only, set in Settings under `Your notes`; no prompt before the first note. (D19, F35)
- Ruling: dates read like "6 Dec 2026"; if a browser gives "Sept", fix it in the final wave with fixed month names. (F32, ruling on Task 5)
- Ruling: a note being typed is kept on the device and offered back (`Your unsaved note is back.`). (D21)
- Ruling: Claude's notes become notes only with `Keep as a note`; one press writes one note. (D20, Task 10 I1)
- Ruling: the note page card heading is now `Note page`, with a link `Listed in Procrastinote · notes`; the line `Feels like work. Isn’t writing.` moved to the Procrastinote page. Supersedes step 4's 10C-a. (D14)
- Parked: whether `Notes · 0` should show on a scene with no notes (it does now); the double full stop in "Owes Kell.. 1 note"; the space before the comma some screen readers hear in "The Storm , 1 note". (progress, parked)

### Claude (D18, F2, F3, F18)

- Ruling: notes reach Claude only through `Include the notes on this scene`, and then only the open notes on the open scene, with their replies and the words they are on as they are in the text sent, without names or dates, up to about 2,000 tokens; no other request carries a note, and earlier turns do not resend them. A note whose words were not found goes as a note on the whole scene. Cost if wrong: a privacy surprise; the box is the only way in (tested). (D18, F18, Task 10)
- Ruling: the box is remembered per book on this device (owner's answer 4), in local storage, never synced or zipped. Cost if wrong: if the owner meant "on every device", one storage key moves to the synced per-book settings and one sentence of the docs changes. (F2, PF-G1)
- Ruling: every public sentence keeps the post-its apart from Claude's notes and from screenplay `[[notes]]`, which are part of the script and are sent with it. (F3)

### Exports and other steps (D23, D24, F23, F44)

- Ruling: no export but the zip holds notes; PDF, Final Draft and Fountain never read `notes/`. Cost if wrong: none. (D23)
- Ruling: step 11 is trimmed to sharing, with an `Include open notes` box for Word copies; the plan was edited accordingly, and the step 6 and step 8 plans each gained one line about notes. (D24, F23)

| Step 11 task | Fate |
|---|---|
| 1 Comment and share files | Replaced by step 5b for notes; the `shares/` part stays in step 11. |
| 2 Anchors | Replaced. |
| 3 Comments in the store, threads, trash | Replaced (no table, no `keep()`, trash as events). |
| 4 Sync rules for comments and shares | Comment half dropped; `mergeShareRecord` stays. |
| 5 Comments in the editor | Replaced. |
| 6 Comments panel, Claude's notes as comments | Replaced. |
| 7 Review list | Replaced by the Procrastinote page. |
| 8 Open comments in Word files | Stays, as `Include open notes`. |
| 9–12 Sharing | Stay unchanged. |
| 13 e2e and docs | Comments parts replaced; sharing parts stay. |

- Ruling: the two step 4 rulings that named Procrastinote as note pages carry a "superseded" line. (F44)

### The script editor leftovers from step 5 (F22)

- Ruling: four leftovers were fixed first: redo after a refused step, arrowing back onto the shown type, Space on the checked type, and the narrow Line type select, which now steps past a type the file cannot keep. Cost: on a Mac, the arrow keys on that select step through the types instead of opening the list (Space or Alt+Down arrow opens it). (F22, 11a)

## Final fix wave

- A scene or entry without notes shows only **Add a note**; **Notes · n** appears once it has a note (open or resolved), or while its notes are shown. Cost: the empty-margin line is reached only after the last note goes. (ruling 1)
- A corkboard card's **Add a note** is a small **+** button named "Add a note", so the card's buttons stay on one line at 1280 px. Cost: the visible word is gone; the name is the same on every card. (ruling 2)
- Note dates use fixed English month names ("6 Sep 2026"), whatever the browser. (ruling 3)
- Only files in `notes/` named as the app names note files (twelve lower-case letters and digits) count as unreadable; a writer's own file there is not mentioned. (ruling 4)
- A new note event is stamped after the newest event the book already holds, as well as after this tab's last one, so another device's fast clock (or this device's clock set back) cannot make **Reopen**, **Restore**, **Attach to…** or the anchor refresh do nothing. Cost: after one device with a clock far ahead, every later change in the book carries that later time. The fold and the files are unchanged. (final review I2)
- A note conflict card and the loose note it leaves show the note's text when the unkept version is still a note file, else the whole text; each card is named by the note's first words. Cost: a note file's other details (what it was on, its colour) are not copied into the loose note, and its replies, still in their own files, show on their own as replies whose note is missing. (ruling 8)
- A deleted book's note drafts and its Ask tick are removed from this device. (Task 10 M6, final review M17)

## Left as built, and known

- The Home key oddity: in the automated browser, after going to Storage or Settings and back, the first Home press in the text did nothing. Not checked in a real browser; it is in the manual checks.
- The notes conflict card can still show on a second device after the first settled it; any choice there is safe.
- An older tab of an earlier version shows only a failed-save message (ruling 11).
- A scene added right after **Add chapter** goes to the top level (older behaviour; in the manual checks).
- The story bible rows keep their **⋯** button in a book without notes.
- What the final fix wave left unfixed, with reasons, is in `task-final-fix-report.md` in the build notes.

## What was not verified

- Sending notes to Claude with a real key.
- Notes syncing through real Google Drive, OneDrive and a shared folder between two devices, and a real older tab.
- AltGr typing on real Polish and German keyboards, input methods with notes present, and the shortcuts in Safari and Firefox on a Mac.

All are in `docs/manual-checks.md`, section 10.
