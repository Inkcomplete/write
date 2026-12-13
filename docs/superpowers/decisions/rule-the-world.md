# Rule the World (world building): decisions

A fifth view of a book: boards of cards, areas and labelled lines for the world the book is set in. The owner chose the approach on 12 December 2026 ("Build it as our own board"). The spec is `docs/superpowers/specs/2026-12-12-rule-the-world-design.md` and the plan is `docs/superpowers/plans/2026-12-12-rule-the-world.md`. Below are the spec's builder's calls, the plan's decisions D1 to D10 (D9 revised), every ruling made while building and each task's own decisions, each with what it costs if it is wrong. Then come the known limits, every on-screen string marked by where it came from, the apostrophe ruling, and what was left unverified.

## The spec's builder's calls (adopted as written)

- **Our own board, not a canvas or whiteboard library.** Cards, areas and labelled lines are drawn with the app's own pan and zoom; tldraw's licence does not fit, and Excalidraw would not keep the cards as the book's own plain files. Cost if wrong: our own gestures to maintain (WorldBoard.tsx is about 1,000 lines).
- **A deleted board is one row on the Trash screen** ("Board: Magic, 12 cards"); its cards are not listed one by one. A card trashed on its own is its own row; restored, it goes back to its board, or to the first board, or to a new board "Restored cards", and the screen says where. Cost: a writer cannot look inside a trashed board before restoring it (Task 8, decision 9).
- **The keyboard on the Board:** Tab and arrow keys between cards in reading order, Enter opens the panel, Escape returns, Alt + arrows move, Delete trashes; linking, state, area and board from the panel; drawing, box selection and resizing an area are pointer-only, each with a panel or Outline equivalent; to a screen reader the Board is a list. Cost: a keyboard user draws a line through **Link to…**, not on the board.
- **Other shapes of document on import:** one repeated heading level makes one board with a card per heading; no headings make one board with one card. Cost: none known.
- **A line from a settled card to one that is not settled** is sent with the other card's state beside its title, never its text. Cost: Claude does not see an idea's text when a rule points at it.
- **The whole-book check can name a rule** with the same **Show the rule**. Cost: none.
- **A card is two files** (text, and a placing file that never holds prose); a board is a file of its own; placing and board files are merged field by field. Cost: three file kinds in `world/`.

## Plan decisions D1 to D10

- **D1. File names.** `world/<id>.md` (card text), `world/<id>.place.json` (placing), `world/<id>.board.json` (board); every id is 12 characters a–z, 0–9. The path alone tells the kinds apart, and a board does not list its cards, so two devices adding cards to one board never write the same file. Cost if wrong: an id scheme change means a format version.
- **D2. Keys.** Registers of `{ v, at }` per field; lines keyed by the target card, each with `label`, `gone`, `at`; areas keyed by area id; unknown keys kept and written after the known ones in name order; `formatVersion` above 1 is never merged or written. Cost: a later field inside a register is dropped by this version (recorded in `src/world/records.ts`).
- **D3. The trash is a register, not a move.** `bin: trash` hides; Delete for good sets `bin: gone` and deletes the text file; the small placing and board files stay for ever. Cost: a few hundred bytes per deleted card stay in the folder.
- **D4. Lines are straight,** centre to centre, clipped at the card edges, with an arrowhead and a horizontal label chip at the midpoint; a pair of opposite lines 8 px either side. Cost: lines can cross cards on a crowded board. (Revised after the merge: lines bend at rounded elbows when the cards do not face each other; see "Elbowed lines" below.)
- **D5. Free space is to the right:** new arrivals go at the right edge of everything plus 80, at the top; an empty board starts at (80, 80); several cards in a grid of 4 columns, 300 by 280. Widths s 180, m 260, l 380; a card at most 240 px tall on the board. Cost: boards grow to the right; Fit then shows them smaller.
- **D6. A card's middle** for "belongs to an area" is `(x + width / 2, y + 60)`; the smallest area holding it wins. Cost: a very tall card whose top is in an area but whose bulk is not still counts as inside.
- **D7. Over the token limit,** settled cards are taken board by board in board order, by title within a board, each whole or not at all, skipping one that does not fit. Cost: a long card early in the order can push out later ones; the Outline marks each.
- **D8. Reading order** on a board: `Math.round(y / 60)`, then `x`, then id. Cost: two cards a few pixels apart in height may read in an unexpected order.
- **D9 (revised in Task 11). Imported lists, struck-through and underlined text are kept as real formatting.** The plan first kept them as typed Markdown (`- item`, `~~struck~~`) because the editor had none; text formatting reached main before the documents task, so the import now reuses the manuscript readers (`readMarkdown`, `readText`, `readHtml`, the Word reader through mammoth) and stores lists with `listMd` / `sceneBody`, exactly as a scene stores them (`<!-- list -->`, one item per paragraph, four spaces per level, `<!-- end list -->` when a paragraph that looks like an item follows). A plain-text file never makes a list. A heading deeper than the card level becomes a bold paragraph. The earlier ruling (literal Markdown, recorded in progress.md) is superseded. Cost if wrong: an older device that does not know lists shows them as `- ` lines under a `<!-- list -->` line, as it does for a scene.
- **D10. Dragging empty board pans; Shift + drag draws the selection box.** The spec asked for both on a plain drag. Cost: a writer must learn Shift for box selection.

## Rulings made while building (from the ledger)

- **A world record that cannot be written stops the sync pass before scenes are sent.** Records first, and errors fail the pass, so the merge stays safe. Cost if wrong: one bad world file blocks all sync until it is fixed.
- **An older tab on S3, Google Drive or OneDrive stops each pass at "Invalid path" for world files**, and can clear this build's deletion markers for world files. It cannot be fixed from this build; nothing is lost. Cost: until that tab is updated or closed, it does not sync.
- **With five tabs, the header stacks the plain word under each tab name between 761 and 1,499 px**, the only way to fit one row at 1280; on phones the tabs are smaller. Cost if wrong: the owner dislikes the stacked look on every view; CSS only to change.
- **Fit stops at 25%**, the brief's zoom floor, so a board wider than about four screens is not wholly shown by Fit. Cost: a writer with a huge board must pan.
- **Dimming stays at 35%**, as the spec says, but a focused or hovered dimmed card or tag shows at full strength. Cost if wrong: dimmed text that is not focused is below 4.5:1 contrast (the owner may want a lighter dim).
- **An undo or redo applies only where the value still equals what its step wrote** (lines, place, state); otherwise "That could not be undone." It protects another device's newer change. Cost: an undo sometimes refuses after a sync.
- **World import says every left-out count** with Import a manuscript's sentences, and headings above the board level are kept as a bold paragraph in the next card, so no word is lost. Cost: a stray bold line at the top of a card.
- **New strings from the coordinator:** "Its own board is in the trash.", "That could not be done: the board has changed.", "Nothing is ticked.", "Nothing else is in this file." Cost: wording only.
- **A file with no extension, or `.text`, is read as plain text.** Cost: an odd binary file shows as garbage in the preview; nothing is written until Import.
- **The two world switches fail safe:** stored so that "off" wins any clash under both the old and the new settings merge. Privacy over convenience. Cost: while one device still runs an older version, switching on may be switched back off by its sync; the manual and Settings say so.
- **The tab says "Claude cannot read your boards just now."** when the world failed to load, rather than "no card is marked Settled". Cost: wording only.
- **Task 11 waited for text formatting on main**, because the manual's section numbers and D9's real lists depend on it. Cost: some idle time on the branch.
- **Keep as a card never refuses;** picture markers in an answer are stored made harmless ("(picture: …)"), so every word is kept and nothing can pass for a picture. Cost: a kept answer shows round brackets where Claude wrote square ones.
- **"What is sent" can be opened before asking**, so the writer sees what would go. Cost: one more disclosure in the panel.
- **A quiet sentence under the world switches** says an older device may switch them back off. Cost: wording only.
- **Parked: the left-out notice is set before the request is known to go.** Cost: in rare cases the panel says cards were left out of a request that then did not go.

## Decisions made in each task

### Task 1: file formats, paths and the model

1. A `formatVersion` above 1 is "newer"; anything else that is not exactly 1 is unreadable. Cost: a hand-made file without it is counted unreadable.
2. A board file's `board` must equal its path's id, as a placing's `card` must. Cost: none known.
3. A register whose value reads but whose time does not keeps the value at the epoch. Cost: none; it loses to any real register.
4. Defaults: placing `board` `''`, board `name` `''`, `order` 0, area `rect` all 0, `gone` false, a line's label `''`. Cost: none known.
5. Board and area names are one line of at most 200 characters; labels at most 40; rectangles clamped to 0..100,000. Cost: a longer name is cut.
6. `sideworld` accepts null or 1–200 characters without slash or space. Cost: an odd id is carried.
7. Line and area keys that are not an app id are dropped. Cost: a hand-made key is lost on the next write.
8. `__proto__` as a key is kept as an own key, never a prototype. Cost: none.
9. A card whose placing or board file is here but unreadable or newer is not offered for placing. Cost: such cards are hidden, only counted.
10. Lines run between two live cards on any boards; a line to itself is dropped. Cost: none.
11. Free space counts a trashed board's live cards too, so a restore lands clear. Cost: none.
12. `setReg` stamps now, or the register's own time + 1 ms when now is not later; `mergeReg` breaks ties by the value's stable JSON, then the time's spelling. Cost: none known.
13. No runtime import cycle between `model.ts` and `layout.ts`. Cost: none.

### Task 2: sync, the frozen engine, the zip

1. History learns card text (kept on pull, conflict and remote delete). Cost: none known.
2. Card versions are left out of "removed from trash" restores, and Clear history spares the only copy of a card deleted elsewhere. Cost: such a card is listed nowhere until Task 3.
3. A conflict on card text keeps the other device's text as a `conflict` version in History first. Cost: none; the version is harmless.
4. Newer records are left alone in storage; a clean local newer record takes storage's copy; a newer local one is put back when storage lacks it. Cost: none known.
5. The line tie-break includes `gone`, so merging is a total order; unknown line keys are merged from both sides. Cost: none.
6–7. Test-only decisions (what "counted as waiting" and "listed in the trash" mean before the Trash screen existed).

### Task 3: the store

1. A card is listed in the trash when its placing is trash or gone, or it is live on a board deleted for good. Cost: none; words stay visible.
2. Restoring a card whose board is in the trash puts it on the first board. Cost: it does not wait for the board.
3. Deleting a board for good takes only the cards that went with it. Cost: none.
4. A missing placing is made at the epoch, setting only what the call changes. Cost: none.
5. Names are one line, trimmed, at most 200 characters; an empty board name is "Untitled board"; a card title is not trimmed while typed. Cost: a trailing space can be saved.
6. `setLine` without `gone` redraws a removed line; removing a line that never existed writes nothing. Cost: none.
7–10. Return values of the store (true when nothing changed; counts of placings written; merge undo moves back only cards still on the board; restoreBoard answers its own id). Cost: none known.
11. A Drive duplicate of a card becomes a card in the trash. Cost: one extra row in the trash.

### Task 4: card text as safe as a scene's

1. Conflict copies are titled "<title> (other device)" / "(this device)". Cost: wording only.
2. "Keep both" keeps the original's width and state Idea. Cost: one register.
3. A late save of a card removed by sync becomes a new Idea card on the first board. Cost: none; no word is lost.
4. Restoring a version of a card not on screen answers "gone", as for a scene. Cost: none.
5–6. The open card closes after a pass only when nothing is typed. Cost: none.

### Task 5: the tab, board list, Outline and panel

- Merge into… and Mark all cards as… arrived in Task 8. Cost: none now.
- The "newer" count counts board files as cards. Cost: the number in the notice may be off.
- The default view is Board; under 760 px it opens in Outline. Cost: one default.
- **A new card is stored as `Untitled card`**, with the title selected in the panel. Cost: a data change if an empty title was wanted.
- Connections are sorted by the other card's name, out before in. Cost: one sort.
- A new area is 600 by 400 at the free spot. Cost: a constant.
- Send to Sideworld's kind defaults to Note. Cost: a constant.
- Below 760 px the panel covers the board. Cost: CSS only.
- State and Width choices show at once while the store writes. Cost: a short false display if a write fails (the status line says so).
- An Outline row has an explicit accessible name. Cost: none visible.
- Move to board preselects the current board. Cost: pressing Move at once moves nothing.

### Task 6: the Board

- **Card** puts the new card in the middle of what is in sight. Cost: one line.
- Box selection replaces the selection; selection is `aria-pressed` plus "3 cards selected". Cost: none known.
- Double-click is detected from two clicks within 450 ms and 10 px. Cost: none known.
- An area drawn smaller than 40 by 40 becomes 480 by 320; a resize stops at 120 by 80. Cost: constants.
- Renaming an area on the board is not an undo step. Cost: Ctrl+Z skips it.
- Delete also accepts Backspace. Cost: none.
- With no view remembered, a board opens at 100% at the origin. Cost: none.
- Escape on a card clears the selection; Escape in the panel closes it. Cost: none.

### Task 7: lines

- A pair's 8 px offset is on a side fixed by the pair (the lower id gets +8). Cost: one line.
- The drawing handle sits on the right edge near the bottom. Cost: one CSS rule.
- The labels of a pair sit on their own side of their line. Cost: none.
- Labels and tags lie under the cards; tags come before cards in Tab order. Cost: a reader with Tab meets tags first.
- A tag acts like a click on the card at its other end. Cost: none.
- Drawing a line and typing its label are two undo steps. Cost: none.
- Relabelling is not announced. Cost: a screen reader user hears nothing on relabel.
- Fit includes the tags. Cost: none.
- The status line keeps its height when empty. Cost: a small gap above the board.
- A press on any board button cancels a pending double-click. Cost: none.

### Task 8: merge, mark all, the Trash screen, import

1. Word numbered lists are numbered by position. Cost: one line.
2. A Markdown break makes nothing; a table rule line is dropped. Cost: a break disappears.
3. A Markdown line directly under a list item joins that item. Cost: rare mis-joins.
4. Deeper headings become bold paragraphs, their own marks removed. Cost: italics inside such a heading are lost.
5. "The single heading above" is the highest-level heading above the board level; a card heading before any board heading goes to the first board. Cost: none known.
6. A file that reads as nothing is refused with "This file is empty." Cost: none.
7. Import is offered in the empty state and in the board list; Cancel returns focus there. Cost: none.
8. Merge into… and Mark all cards as… start with nothing chosen and are disabled where they cannot act. Cost: a disabled item does not say why.
9. A trashed board has no View. Cost: its card titles cannot be seen before restoring.
10. Undo of a merge or move leaves a card changed since where it is and says "Some of that could not be undone."; Move to board's redo is not guarded. Cost: a redo can move a card someone moved since.
11. On a narrow view a tag opens the card's board with the card selected and the panel closed. Cost: one more Enter.
12. A half-typed label is saved only when it changed. Cost: none.

### Task 9: Claude and the world's rules

- `loadWorldRules` is asynchronous. Cost: low.
- A missing stamp for the two new settings is the epoch, so an older device's file never overrides them. Cost: low.
- A typo fix never takes the world. Cost: medium, if the owner wanted fixes world-aware.
- Token estimate rounded to 100, never below 100. Cost: low.
- A `#` at the start of a line sentence is escaped (a card body line starting with `#` is not). Cost: low.
- The left-out notice is said once per book per session. Cost: low.
- **Show the rule** is a button that sets the address. Cost: low.
- Lines ordered by target id. Cost: low.
- A merge undo where no card came back says "could not be undone" though the board returns. Cost: low.
- **Undoing a new card is refused once its title or text has been edited.** Cost: medium; the writer trashes it by hand.
- Mark all's undo covers only the cards it marked. Cost: low.
- **Code fences import as plain paragraphs**, one per line, the fences dropped (Task 11 also keeps an info word after an opening fence as a paragraph). Cost: medium; code loses its look.

### Task 10: Ask Claude on a card, Keep as a card

1. "What is sent" now shows before asking too (M6). Cost: none.
2. **The asked card and its neighbours are left out of the rules block,** so the cached part differs from card to card. Cost: the cached rate applies only to repeated questions about the same card.
3. No neighbours means no "cards one line away" heading. Cost: request bytes only.
4. A line sentence names the asked card's own state. Cost: wording only.
5. A kept title over 200 characters is cut to 199 plus "…". Cost: none.
6. Keep's undo is refused once the kept card was moved, retitled, edited, restated or relabelled. Cost: the writer trashes it by hand.
7. One probe for the whole world view. Cost: none.
8. A world switch never changed is not written to the settings file. Cost: the file differs from the brief's "always both fields"; an older device cannot turn a new device's "on" back off through it.
9. A world switch turned on between confirming and sending a whole-book check does not add rules to it. Cost: check again.
10. A closing fence must have nothing after it. Cost: a fence closed with an info word keeps reading as code.
11. The rules are read for the open book even if the world view does not hold it. Cost: none.
- A settled neighbour's own outgoing lines are not sent. Cost: Claude may miss a relation two steps out.
- **A card title or board name can imitate a state marker** in the ask block; the true state is always last on the heading line. Cost: only the writer can mislead Claude about their own card.
- After a kept answer is edited, a line that was a whole picture line in Claude's answer could be saved back as a real picture line; Claude never receives picture paths, so it would have to invent a valid id. Cost: very low.
- **The "What is sent" preview is built from the cards as last saved.** Cost: a word typed in the last second goes but may not yet show there.

### Task 11: documents, the story test, D9 revised

- **D9 revised** as above. The rich readers wrap the manuscript readers through a `ReadBlock` that keeps heading levels; `markdownToBlocks`, `textToBlocks` and `htmlToBlocks` give exactly what they gave before (tested). Cost if wrong: a change in a manuscript reader now also changes world import, by design.
- **A deliberate difference from the manuscript readers:** before a Markdown file is read for boards, each line of a fenced code block becomes its own paragraph, typed as it is (a `#` there never makes a heading, `~` and `<` are kept as typed), and each table line becomes a paragraph with the rule line dropped. Import a manuscript does not do this. Cost: a code block or table looks different on a card than in an imported scene.
- **A card's excerpt on the board shows each list item on its own line** (before, items ran together as "HungerThirst"). Fixed with a test in the same commit as D9. Cost: none.
- **The screenshots come from the committed runner** (`scripts/screenshots/`), dark theme, with a small world added to the demo book; the plan asked for a light-theme throwaway script, but the runner is how every other picture in the docs is made. Cost: the four pictures are dark like the rest.
- **Manual sections are numbered 55 to 60** (the plan said 54 to 59; main's text formatting took 54), and the manual-checks section is 21 (19 and 20 exist).
- **Branding: Sideworld's line "World building and story bible" overlaps with Rule the World.** It is the owner's wording and is left; recorded here for the owner to decide.

### The final review's fix wave

- **A card question names in a line only a card it sends.** In the request for a question about a card, a Settled card's line is written only when the card at its other end is sent too: the card asked about, a card one line away, or a Settled card in the rules block (the block is built again, naming only the settled cards the build before sent, until that set stops changing, at most one round per settled card and then lines only to the card and its neighbours; so a card left out for the limit is never named). The rules block that goes with notes on a scene, Continue, questions about a scene and the whole-book check keeps the spec's form: a line names the card at its other end by title and state, never its text; Settings, the manual, the privacy page and SECURITY.md now say so. Cost: Claude, asked about a card, does not hear that a Settled card is linked to a card that was not sent.
- **Merge into… does not keep the source board's own areas.** The dialog keeps its sentence (the cards go into one new area named after the board) and adds `Its own areas are not kept.`; Undo brings the board back with its areas. Cost: the writer redraws areas after a merge.
- **A heading cut to 200 characters keeps its words.** Its plain words go in full, bold, at the start of that card's text; a board name's at the start of the board's first card (a card named as the board when it has none). Cost: a bold line at the top of a card.
- **Only the heading used as a name, or the document's single top title, makes nothing in an import.** A first heading that is not the highest of the document (`## Preface` above `# Part`) is kept as a bold paragraph in the next card. Cost: a bold line at the top of a card.
- **Undo and redo of drawing or deleting an area check the whole area** (its name, place and size, and whether it is there) as the step or the other half left it, and the redo of drawing writes nothing but bringing it back. Cost: a redo is refused after another device renamed or moved the area while it was undone.
- **The redo of Move to trash compares each card with how the undo left it** (title, text, typed text not yet saved, board, place, width, state) and trashes only those unchanged; the redo of a merge compares the board's cards (each id and place) with how the undo left them and refuses when they differ. Cost: a redo can be refused after a change the writer would not mind.
- **The whole-book check, already counted, asks again when the rules read at sending differ from those counted**: higher than agreed says the exact count is higher; otherwise the first confirmation is shown again with the new size. A switch turned off meanwhile also counts as a difference. Cost: one more press of **Send the whole book** when a card changed.
- **Stored card text from an import is read stably, but a first edit may rewrite escapes in other paragraphs of that card** (`a_b_c` becomes `a\_b\_c`), as Import a manuscript does. Cost: a one-off change of escapes, no word lost.
- **A card moved onto a board that another device merged away or deleted for good** shows in the Trash as "Its own board is gone" and can be restored. Cost: the writer restores it by hand.
- **`mergeExtra` keeps this device's unknown fields from a future version** ("this device wins", said in a comment on it); two devices converge after one more pass. Cost: for one pass the two devices hold different unknown fields.
- **The "newer version" notice counts cards and boards together** (`1 card or board was made by a newer version…`), the smaller change than counting them apart. Cost: the writer is not told which of the two it is.
- **The Word reader's heading check is `/^h[1-6]$/`.** Only h1 to h6 reach it today (the block tags gate the rest), so the test pins the behaviour rather than failing first. Cost: none.

### Check the selection (13 December 2026)

Added at the owner's request: "add the text highlighting. Scenes can be long so just checking the part which is in question saves tokens." The writer highlights text in a scene and presses **Check the selection** in the assistant panel; Claude says whether that text breaks a Settled card.

- **Only the highlighted text is sent**, with the world's rules, at the owner's request: a scene can be long and every word is paid for at the writer's own rate. Cost if wrong: Claude cannot weigh context outside the passage, so a line made fine by an earlier one may be flagged, and one that breaks a rule only in the light of earlier lines may be missed (the manual says so and points to Check this scene).
- **The Sideworld story bible is not sent with it**, to keep the request small. Cost: a contradiction with a Sideworld entry is not caught here; Check this scene still sends the story bible entries the scene names.
- **The rules block is the one scene notes send** (`buildWorldRules`, first in the cached part), so the cache is shared with notes, questions and Continue. Cost: none known; the instructions differ, so only the rules are read from the cache.
- **It sits under the existing switch "Check against the world’s rules"** rather than a new one. Cost: there is no way to allow one without the other. The Settings note under the switch now names it: "…Continue from here, the whole-book check and Check the selection."
- **The result is not kept as margin notes**: it is shown in the panel only, never stored, and it never changes the text. Cost: it is gone when the writer leaves the scene or closes the panel.
- **At most 3,000 highlighted words**, refused before anything is sent ("That is a long passage. Highlight up to 3,000 words, or use Check this scene."). Cost: a writer with a longer passage must split it or check the whole scene. The other limits (input size, answer room, retries, the shared wait while Claude is busy) are those of Check this scene.
- **It is offered wherever the assistant reads a scene: prose scenes and screenplays**, both of whose editors give the panel their selection the same way; not sketchpads, which the assistant never reads. It does not depend on the Notes switch. Cost: a writer with Notes off sees Check the selection without Check this scene above it.
- **A finding whose rule number was not sent is dropped**; a quote that is not in the passage is still shown. At most 10 findings. Cost: none known.
- **"What is sent" always describes what pressing now would send** (fix round, replacing the first behaviour, which kept showing the last request's counts after a check): built from the current selection while nothing runs, only while it is open; while a check runs, that request's counts; with nothing highlighted, `Nothing is highlighted, so nothing would be sent.` Cost: while a check runs, a new selection's counts show only once it ends.
- **An answer for an earlier highlight stays, labelled** (fix round, coordinator's ruling): when the passage highlighted now differs from the one sent (moved, collapsed or edited, during the wait or after), the findings stay under `This is for the text you highlighted earlier.` Cost if wrong: findings for an earlier highlight stay on screen rather than vanishing; a writer may read them against the wrong text despite the line.
- **A quote not word for word in the passage** (spaces folded, curly and straight quotes alike, against the text as sent) shows `Claude’s quote is not word for word in your text.` under it. Cost: a quote differing only in, say, a dash is flagged.
- **A gate closed while a check runs** (the switch, the key, the book's assistant) aborts it and clears the result, without a "Stopped." line. Cost: none known.
- **A selection with no words** (only a picture or spaces) counts as no selection. Cost: a picture alone cannot be checked (it holds only its description).
- **New on-screen strings (this task):** `Check the selection`; `Highlight some text in the scene first.`; `To check highlighted text against your world, switch on “Check against the world’s rules” in Settings.`; `No card is marked Settled yet, so there is nothing to check against.`; `That is a long passage. Highlight up to 3,000 words, or use Check this scene.`; `Nothing in the highlighted text breaks a settled rule.`; `Sent: the highlighted text (128 words) and 23 settled cards. The rest of the scene is not sent.` (with ` 2 settled cards do not fit and are not sent.`); `Selection check` (the region's name); `This passage is too long for Claude to check.`; `Claude declined to check this passage.`; fix round: `This is for the text you highlighted earlier.`; `Claude’s quote is not word for word in your text.`; `Nothing is highlighted, so nothing would be sent.`
## Elbowed lines (after the merge)

The owner asked: "Is it possible to have the arrows with elbows and round corners where it switch automatically to the best fitting, straight or elbowed?" The router is `src/world/route.ts` (pure); `WorldLines.tsx` draws one `<path>` per line from it. Nothing about a line's shape is stored; file formats and sync are untouched; there is no setting.

- **Straight when the cards overlap by 24 or more** down (or across) their facing sides, with any gap between them: one horizontal (or vertical) line in the middle of the overlap. 24 leaves room for a pair at 8 either side with 4 to spare. Cost if wrong: two cards nearly level (overlap under 24) get a small L or Z where the owner might expect straight; one constant to change.
- **Otherwise an elbow, every leg at least 28**: an L (out of the left-hand card's right side, then up or down into the other's top or bottom; or out of its top or bottom, then along into the other's left side) where both legs reach 28, else a Z across (or down) a gap of 56 or more, its middle half-way. Fewest bends, then the shortest, then that fixed order (the two Ls tie for cards of the same size; the first wins, so the choice never flickers while a card is dragged: it changes only at these thresholds). 28 keeps a pair's 8 either way from ever pushing a leg into a card, and leaves 20 for a corner of 10 and a head of 10. Cost if wrong: an L is chosen over a Z even when the L's first leg is short (28 to 40), which some may find less tidy than a Z; Zs are rare (two short cards nearly level). Changing the order is one comparison.
- **Too close for an elbow:** straight and square to the sides if the cards overlap at all on that side (by 2 plus twice the pair's shift), else the old line along the centres between the edges. **Overlapping (or corner-touching) cards still draw no line**, as before: the brief's "diagonal for overlapping cards" was read as "the diagonal is the last resort"; the old code had no line for overlapping cards and that is kept. Cost if wrong: a line between overlapping cards stays hidden.
- **A route is worked out from the pair's left-hand card (then the upper) and turned round for a line the other way**, so Flip keeps the shape and a pair's two lines are the same route shifted 8 either way, square to every segment (corners move with both segments), never on top of each other. Cost: the route of a single line does not depend on its direction, so the head may arrive at a top where a writer drawing "from" the other card might expect a side.
- **No obstacle avoidance:** a route depends on its two cards only, so other cards in the way are passed under (the line layer is under the cards), and two lines leaving the same side of a card leave from its middle and share their first stretch. Predictable, cheap, stable while dragging. Said in the manual. Cost if wrong: on a crowded board lines run under cards and lines from one side overlap near the card; avoiding would need a search per line on every drag frame.
- **Corners rounded with radius 10**, at most half the shorter segment beside the corner, none beside a segment under 2; drawn as quadratic curves with the control point at the corner (within 3.6 of the sharp corner, so hit-testing the sharp polyline with the 8 px tolerance takes the curve). Cost: a quadratic is a touch flatter than a circular arc; invisible at this size.
- **The label sits at the middle of the longest segment; a Z's middle segment when it is 64 or longer** (a chip about 22 high between two corners of 10); the segment is chosen on the unshifted route, so both of a pair use the same one, each on its own side of it. 40 was tried first and the chip covered both corners in the dark-theme pictures. Cost if wrong: a long label on a short longest segment overlaps a corner.
- **Lines sharing a side of a card are spread along it (the coordinator's ruling after the first pictures).** A second pass, `routeLines`: each line keeps the shape and sides `routeBetween` chooses from its two cards, then the lines on each (card, side) get their own points, 16 apart (the pair distance), shrinking evenly on a short side but never under 6 (then they may share), 4 in from the side's ends, centred on the side's middle (on the overlap's middle when every line there is straight). A card with one line on a side is drawn exactly as before, and a pair alone exactly as its ±8 drew it (tested over a grid). Cost if wrong: a crowded side looks busy; a 7th line on a short card shares a point.
- **The order along a side is by how each line turns, not only by where the other card lies.** Lines turning toward the side's start come first (the earliest turn outermost), then straight lines (by the other card's centre, as the ruling said), then lines turning toward its end (the earliest turn outermost); ties by the other card's centre, then the pair's ±8 side, then the line's key. Ordering by the other card's centre alone made the owner's board cross: the Z to Mages and the L to Salt both leave The Emptiness's right side and turn down, and the one turning first must be the lower. Cost if wrong: a line can leave a side in a place the writer finds unexpected; the order is still deterministic.
- **A Z's middle and an L's corner move with the slots** (a Z's middle by half the sum of its two ends' moves, the same rule as the pair's shift); two Ls out of one side into cards in one column, whose second legs would lie on each other, turn 16 apart, the later in the side's order turning earlier. Cost: in a dense column the corners can sit closer to the cards.
- **A straight line stays straight at the busier end's slot,** clamped into the overlap of the facing sides, if that is clear of both ends' other points (and no other straight line there would clamp to the same edge); else the other end's slot; else the clear coordinate in the overlap nearest the busier slot; only if none exists, a small Z between the two slots (not reached by any test placement; untested). Cost if wrong: a straight line's end can sit off its slot order by a few units.
- **No shared stretch near a shared card:** a property test over fan-outs (one card linked to 2 to 6 others on one side, out and in, three heights) and two cards linked to a third asserts that no two lines share more than 10 units of a collinear stretch within 40 of a card they both touch. Further from the cards, a line passing behind a third card can still run along another line. Cost: that far case is not prevented.
- **Labels are kept apart and off cards:** each label stays on its own line's label segment; where its chip (estimated from the text length, grown by the zoom's label scale in quarter steps) would cover a label already placed or a card, it moves along that segment, a chip's length at a time, keeping off the corners; labels on the shortest segments are placed first. With no room it stays at the middle. A chip can still cover a neighbouring parallel line 16 away. Cost if wrong: a label sits off the middle of its line; the estimate can be off for very wide characters.
- **Dragging re-slots only what can change:** the moving cards' lines, the lines of the cards at their other ends, and (to slot those) the lines those cards reach are re-routed each frame; the rest are left alone. The 300-card e2e stayed at 3.6 to 5 s.
- **The line being drawn stays straight** (a dashed `<line>` from the card's edge) until it is dropped. **Tags to cards on other boards are unchanged**: their stubs are a geometry of their own (`tagPlace`), not routes.
- **Fit needs no change:** every route lies within the bounding box of its two cards (tested over a grid of placements), which Fit already includes. **Lines follow live** through the same `track` painter, which now writes paths. No memo per line: the component re-renders lines only when the rectangles change, not on pointer moves; dragging repaints only the moving cards' lines.

## Board miniatures (after elbowed lines)

The owner asked: "In the Rule the world, could you add a left column for miniatures of the boards, like slides in a PowerPoint?" and then "Reordering cards by dragging should be implemented too" (read, as the dispatch says, as dragging a miniature up or down to reorder the boards). The column is `src/app/WorldMiniatures.tsx`; a miniature's shapes come from `src/world/miniature.ts` (pure), a new order value from `src/world/boardOrder.ts` (pure). No file format, setting or sync change.

- **The miniature button's name is the board's name** ("Magic"), as the tabs' buttons are today, not "Open the board “Magic”": the dispatch said to match the tabs. The picture is `aria-hidden`; `aria-current="true"` marks the open board. Cost if wrong: a screen reader hears only the name in the column, as on the tabs; one string to change in two places.
- **The tabs keep "Move up" and "Move down"** (one shared menu, `useBoardActions` in `WorldBoards.tsx`), not "Move left" / "Move right": the menu was already shared and worded so, and the select fallback is a vertical list. Cost if wrong: on the horizontal tab row "up" means "left"; the manual says so by example.
- **The status sentence stays `Moved the board “Magic” to place 2 of 4.`** (task 5's), now with Undo, rather than the dispatch's example `Moved “Magic” up.`: one sentence for the menu and a drop, and the manual already quoted it. A failed write says `The board “Magic” could not be moved.`, in the form of `The area “Places” could not be moved.` Cost if wrong: two strings to change.
- **Order values: only the moved board is written when there is room** (half-way between its new neighbours, one less than the first, one more than the last); with no room (equal orders, or too close to split as a float) every board is numbered 1, 2, 3… again and only those whose value changes are written. Each write is `changeBoard(…, { order })`, so it syncs and merges as a register; two devices moving different boards both end up with the same order (tested at the merge and model level; ties by id as the model sorts). Cost if wrong: halving repeatedly between the same two boards reaches the renumber after about 50 moves, which then writes many boards at once (each a register: a renumber crossed with another device's move can interleave the two orders). Trashed boards are not renumbered, so a restored board comes back where its old value puts it.
- **A move is one undo step, guarded like the view's other steps (fix round).** `store.changeBoardOrders(projectId, [{ boardId, order, was }], { allOrNothing })` writes every order of a move in one transaction. The move passes the orders it was shown as `was`, all or nothing: if any changed meanwhile nothing is written and it says `That could not be done: the board has changed.` Undo passes the move's values as `was` and redo the old ones, board by board: a board changed since (here or from another device) is left alone, and the step says `That could not be undone.` / `Some of that could not be undone.` (or redone) as the other steps do. A renumber is atomic: a failure writes nothing. Cost if wrong: an undo after another device moved one of several renumbered boards is only partly applied, leaving a mixed order the writer may need to fix by hand.
- **After a drop the board is shown at its new place at once** (for the world it was dropped on), then as stored once the world is read again, so it does not jump back while the write is on its way; a failed write shows the old order again. **One move at a time (fix round):** while a move is being written, drops are not taken (the sortables are disabled and `drop` returns early, checked on a ref so two drops in one tick cannot both start) and Move up / Move down are greyed out; a finished move clears only its own pending order. Cost if wrong: a quick second drag on a slow disk does nothing and must be made again; a sync arriving mid-write shows the stored order a moment early.
- **Dragging uses the tabs' `@dnd-kit` set-up**: `PointerSensor`, activation distance 6 (`DRAG_DISTANCE`, as the binder, corkboard and tabs), only the pointer listener on the button (it stays a plain button to the keyboard). The other miniatures stay still while one is dragged and a 3 px accent line in the gap shows where it will go; the dragged one follows the pointer without the sortable transition under reduced motion. Only the picture has `touch-action: none`: on a touch screen the name strip scrolls the column. Screen readers hear `Picked up the board “Magic”.`, `Over the board “Places”: it would go before it.` (or `after it`; the corkboard's `Over “X” in Group.` has no before/after, so the coordinator's wording) and `Cancelled. The board “Magic” has not moved.` (the tabs now too, instead of dnd-kit's default English with internal ids). Cost if wrong: a finger on a picture cannot scroll the column; the keyboard has no drag (Move up and Move down are its way, as on the tabs).
- **When the column shows**: the Board view, a window at least 900 px (`(max-width: 899.98px)` says no), at least one board, not hidden, and the board left at least 360 px wide: the frame round the board and panel, less the column (168 + 16) and, with a card's panel open, the panel at its narrowest (340 + 16). Beside the column the grid gives the board `minmax(360px, 1fr)` and the panel `minmax(340px, 460px)`, so the panel narrows first; at 1000 × 700 with a panel open the board is 360 px and the panel 400 px. Where windows cannot be asked (no `matchMedia`, as in most unit tests) there is no column. Cost if wrong: at 900 to about 1,080 px with a panel open the board is narrow (360 to about 520 px); below the threshold the column jumps to tabs when a panel opens.
- **Hide boards / Show boards is one choice per device** (`inkcomplete.world.miniatures` in localStorage, beside the per-book view memory in `worldViewMemory.ts`, as the notes margin's choice is kept), not per book and not synced. Show boards is first in the tab row and appears only where the column would have room. Cost if wrong: a writer who wants the column in one book and tabs in another toggles it.
- **Drawing**: SVG with a `viewBox` round everything (cards, areas and route points) plus a margin of 5% of the larger side (at least 24 board units), widened or heightened to 16:10 about the middle; strokes are `vector-effect: non-scaling-stroke` so a 1 px line stays 1 px at any board size. Cards use the heights the board measured (passed up from `WorldBoard` by `onHeights` and kept for the visit), else 100 / 120 / 140 for Narrow / Medium / Wide. Lines go through `routeLines` with the pair's ±8 as `WorldLines` does (that file and `route.ts` are being changed on another branch, so the 8 is repeated with a comment naming both; the coordinator unifies it after the merge). Colours: idea cards `--border-strong` with a `--muted` edge, Settled `--accent-soft` / `--accent-strong`, Open question `--warn-bg` / `--warn-fg` (the marks' tints); areas a `--border-strong` outline; lines `--muted`. Cost if wrong: the 8 drifts from WorldLines' if that changes.
- **Cheap with many boards**: the column groups the world's cards and lines by board in one pass per world change and makes a signature string per board; a miniature (`memo`) is drawn again only when its signature changes, and its shapes are not worked out at all until it is within 300 px of the column's view (an IntersectionObserver whose root is the column's list, so the margin applies to the list's own scrolling), with `content-visibility: auto` on the frame. The open board's miniature changes when a dropped card is written (the store's world), never during a drag. Cost if wrong: a world change still costs one pass over all cards to build the signatures (strings of 300 cards × 30 boards on every change).
- **A miniature's ⋯ menu opens upwards** when it would run past the foot of the column and there is more room above: measured in a layout effect once it is drawn and kept in React state (`menuUp` into the shared menu), before it is painted. Its ⋯ button is 38 px like the app's others (the name strip is 38 px tall). Cost: none known.
- **Import a document… sits at the end of the board's toolbar** (`toolsEnd` on `WorldBoard`, pushed right) while the column shows, so no row is spent on it and the column, as tall as the board with its toolbar, ends with **Add a board** in sight at 1440 × 900 (the list scrolls above it); Tab reaches it after Fit. Cost if wrong: on a narrow board the toolbar wraps to two rows.
- **Three existing e2e specs changed:** `world-story` hides the column (its story is about the select of eleven boards); `world-lines` presses Fit before clicking a card that the narrower board (column plus panel) had out of sight; `world-board` waits for the board's eased move to settle before measuring the place it compares after a reload. Why there is an eased move now (fix round, measured step by step): not a layout shift on first paint. Beside the column the board is 184 px narrower, so Fit is limited by the width and leaves little room at the sides; the area the test then draws 20 px outside Iron's left edge reaches into the margin that bringing a new area into view keeps, and the board eases 3 px to show it (160 ms). Before the column, Fit was limited by the height and the area fitted with room to spare. The board's own move is correct, so the test waits for it.
- **The manual's board pictures were not retaken** (`docs/screenshots/world-board.png` and the others of the Board): they show the tab row and need retaking with the column.

## Known limits (said in the manual too)

- Fit stops at 25%.
- An undo is refused with "That could not be undone." when another device changed the same thing since.
- Undoing a new card is refused once the card has been edited.
- The "What is sent" preview is built from the cards as last saved.
- The cached part of an ask request differs from card to card.
- A card title can imitate a state marker; the true state is always last on the heading line.
- An older tab on S3, Google Drive or OneDrive stops at "Invalid path"; nothing is lost.
- Between 761 and 1,499 px the plain word stacks under each tab name; on phones the tabs are smaller.
- A new card is stored as "Untitled card".
- The default view is Board, and Outline under 760 px.
- Word footnotes, comments and tracked changes are counted and left out.
- Code fences import as plain paragraphs.
- Lines do not go around cards in the way; they pass under them, and there can run beside another line.
- Below 900 px, in the Outline, or when a card's panel would leave the board narrower than 360 px, the boards are tabs (or a select), not the column of miniatures.

## The apostrophe ruling

The spec writes straight quotes and apostrophes ("Check against the world's rules"). On screen every string uses the typographic forms (“ ” ’), as the app's newer strings do and as the plan's constraint 10 says: `Check against the world’s rules`, `This card’s …`, `Kept as a card, linked to “Devourers”.` Code comments keep straight ones. Cost: a search for the straight form in the app finds nothing; one character. (As plotris-game.md D18.)

## On-screen strings

Marked **spec** (given by the spec), **plan** (given by the plan, invented there), **coordinator** (given during the build), or **task N** (invented by that task).

- **spec:** `Rule the World` with `world building`; `Board`; `Outline`; `Not in an area`; `Merge into…`; `Restored cards`; `Board: Magic, 12 cards`; `Check against the world’s rules`; `Questions about your world`; `What does this contradict?`; `What is missing here?`; `What follows from this?`; `What is sent`; `Show the rule`; `Keep as a card`; `Idea`, `Settled`, `Open question`; `Devourers feeds The Emptiness.`; ` (an idea, not settled)`; `Claude reads 23 settled cards, about 5,400 tokens`.
- **plan:** `No world yet. The book has been waiting anyway.`; `Add a board, or import a document you already have.`; `Import a document`; `Choose a Word (.docx), Markdown or plain-text file. It is read on this device.`; `PDF files cannot be imported. Use a Word, Markdown or plain-text file.`; `This document has one level of headings, so it becomes one board with a card for each heading.`; `This document has no repeated headings, so it becomes one board with one card holding all of its text.`; `This file is empty.`; `What will be made`; `Cards start as`; `This adds 11 boards with 84 cards. It never changes or replaces a board you already have.`; `Added 11 boards with 84 cards.`; `Every card of “Magic” moves to the board you choose, into a new area named “Magic”. Lines are kept. The board “Magic” is then removed. Its own areas are not kept.` (the last sentence: fix wave); `Merge “Magic” into…`; `Merged “Magic” into “Multiverse”.`; `Mark all cards as…`; `Mark all cards on “Magic” as…`; `Marked 12 cards as Settled.`; `Menu for the board “Magic”`; `Move up`; `Move down`; `Rename`; `Move to area…`; `Move to board…`; `Move to trash`; `Link to…`; `Link “Devourers” to…`; `Linked “Devourers” to “The Emptiness”.`; `There is already a line from “The Emptiness” to “Devourers”.`; `Label (optional)`; `Label of the line to The Emptiness`; `Flip`; `Remove`; `Removed the line from “Devourers” to “The Emptiness”.`; `Connections`; `No connections yet.`; `Area: Magic`; `Title`; `State`; `Width`; `Narrow`, `Medium`, `Wide`; `Card text`; `Search cards`; `No card matches.`; `Showing the first 50. Type more to narrow it down.`; `Send “Devourers” to Sideworld`; `This makes a story bible entry with the card’s title and text. It is a copy: later changes to one do not change the other.`; `Sent from Rule the World.`; `Open the card`; `Moved “Devourers” to the trash.`; `Moved “Devourers” to the board “Multiverse”.`; `Moved the board “Magic” to the trash, with its 12 cards.`; `Restored the board “Magic” with its 12 cards.`; `Restored “Devourers” to the board “Magic”.`; `Restored “Devourers” to the board “Multiverse”. Its own board is gone.`; `Restored “Devourers” to a new board, “Restored cards”. Its own board is gone.`; `Delete the board “Magic” and its 12 cards for good? This cannot be undone.`; `Undone.`; `Redone.`; `Nothing to undo.`; `Nothing to redo.`; `Devourers. Settled. In the area Magic. 3 connections.`; `Devourers, Settled, 3 connections`; `Not sent to Claude: over the limit`; `Claude reads 21 of 23 settled cards, about 11,900 tokens. The rest do not fit.`; `Claude reads nothing from your boards. To change that, switch on “Check against the world’s rules” in Settings.`; `Claude reads nothing from your boards: the assistant is off for this book.`; `Claude reads nothing yet: no card is marked Settled.`; `Sends your Settled cards from Rule the World with notes on a scene, questions about a scene, Continue from here and the whole-book check. Ideas and open questions are not sent. A card a Settled card has a line to is named by its title and state, never its text. Never with typo fixes.` (the clause about lines: fix wave); `Lets you ask Claude about a card. The card, the cards one line away and your Settled cards are sent when you ask.`; `Rule: Rule 3: Only the living cast`; `Show the rule “Devourers”`; `This rule is no longer on a board.`; `Ask Claude`; `Your own question`; `Claude’s answer`; `Stopped.`; `Claude on “Devourers”: What does this contradict?`; `Kept as a card, linked to “Devourers”.`; `Sent with a question: this card, 4 cards one line away and 23 settled cards.`; `Add a Claude API key in Settings to ask about a card.`; `Asking about a card is off. Switch on “Questions about your world” in Settings.`; `This card and the cards linked to it are too long to ask about in one go.`; `This card changed while you were looking. Check it again.` (the conflict screen's sentence with the kind word `card`); `Untitled board`; `Untitled card`; `Devourers (other device)`, `Devourers (this device)`; `Total dominion over a place that does not exist yet` (branding).
- **coordinator:** `Its own board is in the trash.`; `That could not be done: the board has changed.`; `Nothing is ticked.`; `Nothing else is in this file.`; `Claude cannot read your boards just now.`; `If another of your devices still runs an older version of Inkcomplete, it may switch this back off until it updates.`
- **task 3:** `Card`; `Board`; `the boards`; `its board “X”`; `the board “X”`; `a new board, “X”`.
- **task 4:** `Remove from this card`; `These cards were changed on this device and on another. Nothing has been lost: choose which text to keep.` (the kind word `cards` in the shared lead); `“Keep this device” and “Keep other device” keep the version you do not choose as a card in the trash. “Keep both” adds the other device’s version as a new card beside it.`; `This card was removed on this device. “Keep it removed” keeps the other device’s version as a card in the trash.`; `Kept this device’s version of “T”. The other device’s version is kept in the trash as “T (other device)”.`; `Kept the other device’s version of “T”. This device’s version is kept in the trash as “T (this device)”.`; `Added “T (other device)” beside the card.`
- **task 5:** `Selected cards`; `Name of the board`; `Name of the area`; `Menu for the area “Souls”`; `Label of the line from Devourers`; `Untitled area`; `Opening the card…`; `No cards on this board yet.`; `No cards in this area yet.`; `Untitled entry`; `Moved 2 cards to the trash.`; `Moved 3 cards to the board “Multiverse”.`; `Moved “X” to the area “A”.`; `Moved “X” out of its area.` / `Moved 2 cards out of their areas.`; `Marked “X” as Settled.`; `Added the area “Untitled area” to “Magic”.`; `Deleted the area “X”. Its cards stay where they are.`; `Moved the board “X” to place N of M.`; `The line now runs from “A” to “B”.`; `Removed the line from “A” to “B”.`; `“A” was already linked to “B”, so nothing was added.` with ` The label is now “x”.` / ` The line has no label now.`; `Move 3 cards to…`; `Change the state of “X”` / `Change the state of 2 cards`; `Change`; `1 file in this book’s world folder could not be read and is left as it is.`; `1 card or board was made by a newer version of Inkcomplete and is not shown. Update the app to see it.` (`or board`: fix wave); the document title `Rule the World · world building – <book> – Inkcomplete`; `Cards on this board`; `No cards went to the trash with it.`
- **task 6:** `3 cards moved.`; `The area “Places” moved.`; `The area “Places” was resized.`; `Drag on the board to draw the area. Escape stops.`; `3 cards selected`; `The card’s state could not be changed.`; `The card’s width could not be changed.`
- **task 7:** `← feeds, from Devourers · Magic`; `The line from “Devourers” to “The Emptiness”`; `That could not be undone.` / `That could not be redone.`; `“Harbour” could not be moved.` / `3 cards could not be moved.`; `The area “Places” could not be moved.` / `The area “Places” could not be resized.`
- **task 8:** `Document`; the column heads `Import`, `Board`, `Cards`, `Cards start as`; `This kind of file cannot be imported. Use a Word, Markdown or plain-text file.`; `This file could not be read. Nothing was imported.`; `Something went wrong. Nothing was imported.`; `1 picture in the document is left out. Add it to a card afterwards.`; `This adds 1 board with 1 card.`; `Restored the board “Magic”.`; `Deleted the board “Magic” for good.`; `Some of that could not be undone.`
- **task 9:** `Untitled board` / `Untitled card` inside the rules block.
- **task 10:** `This card`, `Cards one line away`, `Settled cards` (the headings of What is sent); `Kept as a card.`
- **task 11:** none on screen. In the documents: the manual's sections 55 to 60, the README's `### Build your world`, and the root site's feature card "A world-building board".
- **board miniatures:** `Hide boards`; `Show boards`; `The board “Magic” could not be moved.`; for screen readers while dragging a board: `Picked up the board “Magic”.`, `Over the board “Places”: it would go before it.` / `…: it would go after it.`, `Cancelled. The board “Magic” has not moved.`
- **fix wave:** `Its own areas are not kept.`; `Untitled card` and `Not used in any scene, sketchpad, entry or card yet.` in Pictures' Where it is used; `or board` in the newer-version notice; the Settings clause on lines.

## What was left unverified

- **mammoth details:** that `w:strike` runs come through as struck text and that the list type is read from the numbering file's `numFmt`, checked only against the generated fixture `src/io/fixtures/world-bible.docx`, never a file saved by Word (manual-checks 21, item 8).
- A board of 300 cards and 500 lines on an ordinary laptop in Firefox and Safari; pinch and two-finger pan on real devices; VoiceOver and NVDA; two real devices over Google Drive, OneDrive and S3; a real Claude key's cached rate and a real world note (manual-checks section 21).
- The name check for "Rule the World" was one npm lookup, one GitHub search and one web search; no trade mark registry was searched.
