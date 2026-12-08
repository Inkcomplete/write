# Step 8 (history and trash, with find and replace): decisions made while building

Step 8 added earlier versions of every scene, note page and story bible entry (the **History** tab), the **Trash** screen (restore, delete for good, empty the trash, for text and pictures, and across devices), **History on this device** in Settings with a calm notice when the browser is short of space, and **Find and replace** across a novel. The owner was away; every choice below was made on the owner's behalf, each with what it costs if it is wrong. Any of them can be overruled later. The pre-flight file (`.superpowers/sdd/2026-12-05-inkcomplete-history-and-trash/preflight.md`) has the long form of each F- and G-number.

## How these were decided

- **Every pre-flight ruling (F1–F46, N1–N12) and every owner default (G1–G17) was adopted as written**, the owner being away and the standing instruction being to go on. Cost: each one listed below says its own.
- **Task order:** history store first, then "keep before you replace", then the trash for text, then the trash for pictures, then the find-and-replace engine, then the screens, then these tests and notes, then the documents. Find and replace was not in the plan; the owner wanted it in this step, so it was designed in the pre-flight (section H). "Delete for good" for notes moves to step 11.
- **The documents for steps 7 and 8** (MANUAL, FEATURES, README, privacy page, screenshots) are written together in this step's last task, as the speed rules allow.

## History (earlier versions)

### Plan decisions kept

- **D1 / G1. History stays on this device.** It is kept in its own browser database (`inkcomplete-history`), never synced, never in the zip, never sent to Claude. Cost: a new device, or a browser whose data was cleared, has no earlier versions. Syncing them later would need a new folder in the book format. Google Drive and OneDrive keep file versions of their own, but the app does not promise or use them.
- **D4 / G4. Thinning.** Everything from the last 24 hours is kept; then one version an hour for a week, one a day for a month, and one a week after that. History is capped at 50 MB of text per book; past the cap the oldest unmarked versions go first. Cost: a heavy writer loses hour-by-hour detail after a week, as designed.
- **D8. The book's structure (the binder, the plot grid, labels) is kept as a version** before a merge, a pulled change and an import, at most once an hour, but there is no screen for it. Cost: only support or a later feature can use those versions.

### Plan decisions changed

- **D2 / G2. One simple rule for when a version is kept while writing:** before a change, if none was kept in the last ten minutes. The plan's separate "when you opened it" and "when you left it" versions are gone (F2). Cost: the text as it stood when the writer left a scene is kept at the *next* change, by whoever makes it, not at the moment of leaving; rows read `While you were writing` only.
- **D3. Some reasons were dropped.** `Before an import` (no import replaces text in this app, F12) and `Before it was moved to the trash` (moving to the trash replaces nothing; the text moves unchanged, F13) are never shown. `Before find and replace` was added.
- **History has its own database instead of a new version of the main one** (F1). Upgrading the main database would close it under any tab still running the older build. A side effect: a version is kept first and the save written second, not in one step. A crash between the two leaves one extra version, never a replaced text without a version.
- **D4's "pictures: last two versions" is void** (F4). Pictures are never replaced (step 7), so there is nothing to keep, and history holds text only.
- **A version's text is stored apart from the row that lists it** (controller ruling, T1). Listing, sizing and thinning then never read texts, so 1,000 versions list quickly. The history database had not shipped, so nothing needed moving.

### Owner defaults and rulings

- **G3. Restoring a version brings back the text only** (F14). The scene card (title, synopsis, labels, status) stays as it is now. Cost: a writer who wanted an old synopsis back has to retype it; the version view shows the text, not the old card.
- **Kept versions are never thinned** (F23, `Keep this version`). They leave only by `Clear history`, delete for good, or deleting the book. If kept versions alone pass 50 MB, none of them is removed, and versions not marked to keep are still kept and thinned under their own 50 MB; no notice is shown for that (controller ruling on T2 review M6). The notice that versions can no longer be kept shows only when a version really could not be stored.
- **A failed history write never stops a save** (constraint 3). History thins once and tries once more; then the save goes ahead without a version, and one calm notice shows, once per session, with `Dismiss`. Only the browser saying it is out of space gives up half of a book's history; any other failure thins by the usual bands. Cost: a writer on a full device writes without a safety net until they make room, and is told so once.
- **When the browser refuses to save the writer's text itself for lack of space**, history is thinned once and the save tried once more (controller ruling, T1 review). Current text always wins over old versions.
- **The 50 MB cap removes only versions not marked to keep** (controller ruling, T1 review). Kept versions are counted only to tell when they alone fill it.
- **Opening a book from the storage starts its history afresh on this device** (controller ruling, T1): any history left under that book's id from an earlier copy is removed first, so old versions of another copy are never mixed in.
- **A blank text is never kept as a version** (controller ruling, T2), because there is nothing to go back to. The exceptions are a text removed on another device and a text a replace empties (both must be restorable). Cost: a new scene's first version is its first non-blank text, not the empty page.
- **The newest "removed on another device" version of an item is never thinned** (controller rulings, T1 review and T3). It is stored again when the item's newest version holds the same text for another reason; when that newest version is itself a "removed on another device" version with the same text, it is not stored twice (T2 review M5, accepted), so the `Removed` date stays at the first removal. It is the only copy of a text another device deleted for good, and it is what lists the item on the Trash screen. History cannot see which items still have a file, so it holds that one version for every item that ever had one. Cost: at most one extra version per such item, outside the 50 MB cap.
- **A clock set wrong cannot stop versions being kept** (T1 review ruling, T2). A version dated in the future is treated as "now", and a new version is always dated after the newest one.
- **Before Claude's change: at most one version a minute per item** (F11). A run of typo fixes is one version. Cost: a second change by Claude within the minute replaces what the writer typed in that minute without a version of it.
- **`Copy the text` copies plain words** (N7): marks are dropped and picture lines left out, as the version view shows it.
- **The History list shows 50 versions at a time**, with `Show older versions` (F29), so no list library is needed. Opening 1,000 versions takes under 100 ms.
- **After a restore the editor reloads with an empty undo list** (F16). Ctrl+Z can never mix the two texts; the way back is History itself (`Before you restored an older version`).
- **When the writer is typing in the scene at the moment of a restore**, the typing wins and the tab says `Nothing was restored, because you were typing in it. Stop typing and try again.` (controller ruling, T8). The typing is saved over the restored text, and both texts are in History.
- **Where history lives is said on screen.** `History on this device` in Settings lists every book with its versions and size, with `Clear history`. Clearing also removes the book's list of earlier replaces; it never touches current text, the trash or unsettled conflicts (F33). **It spares the texts listed under `Removed from the trash on another device`** (controller ruling on final review I1): each may be the only copy of its text, so it leaves only by that list's own `Delete for good` on the Trash page, or with the book. The confirmation counts only what it deletes, and after clearing the book's line says `Kept: the text of <n> things removed from the trash on another device. Delete them on the Trash page.` Cost: a writer who wanted every trace gone deletes those on the Trash page too.
- **A restore of a version the text already holds changes nothing and says so** (final review M5): `The text is already this version.`
- **The unsaved-text journal carries a save's reason to keep** (T2 review M1). Claude's change, a restore or a replace that reached only the journal before a crash still keeps the writer's text first when it is applied at the next start.

## The trash

### Plan decisions kept

- **D7 / G15. The trash is never emptied automatically.** The screen shows its size. Cost: the trash grows until the writer empties it, and the 150 MB picture limit counts the pictures in it.

### Plan decisions changed

- **D5 / G5. Where a restored scene goes:** after the scene that was before it, else at the end of its old chapter, else at the end of the book. This device remembers the place only when it moved the scene to the trash itself; for a scene trashed on another device, the end of the book (F3). Cost: restoring on "the other" device means dragging the scene back. Remembering the place everywhere would need a new key in `project.json`. A picture returns to Pictures and an entry to the story bible, as the plan said.
- **D6 / G6. "Delete for good" on one device, seen from another** (F5, F6). The other device drops its trash copy only when it can be sure: the copy is unchanged and was synced, the storage's listing shows this book, and a direct read confirms the file is gone. It keeps the text in its own history first, and lists it under `Removed from the trash on another device`, with `View`, `Restore as new` and `Delete for good`. Cost: "for good" is per device. To remove a text everywhere, the writer deletes it on each device too, or clears history. The alternative (delete everywhere, keep nothing) would let a storage folder emptied by hand destroy trash text.
- **Nothing is added to a trashed file** (F3). The plan wrote where a scene came from into the file; that would have made the sync engine bring scenes back. Where it was and when it was trashed are kept on this device only.

### Owner defaults and rulings

- **G8. Notes (post-its) are not part of the trash screen** (F8). They are restored on the Procrastinote page as before, and there is no "delete for good" for notes until **step 11**. The Trash screen says where they are. Cost: FEATURES promised it; a note in the trash stays in the book's files until then.
- **G16 / F27. Devices still on the build before this step.** Such a device pushes a trash file back when the storage no longer has it. So an emptied trash, or an item deleted for good, can come back while any device runs the older build. Nothing is lost. Cost: writers with several devices must reload each one after the update.
- **Deleting for good is the only act that cannot be undone**, always behind a confirmation that names what is lost, with Cancel as the default. It reaches only things in the trash (and the "removed on another device" list), never a live file, a note or another book.
- **Restoring never overwrites a live file** (F37). If the book already has a scene with that id and other text, the trash copy comes back as a new scene at the end of the book. With the same text, only the trash copy goes, and the screen says `“<title>” is already in the book.`
- **Extra copies kept by sync are listed as `Extra copy`** with a help line, and restore as a new scene (F18, F20).
- **A trashed chapter's scenes restore one by one** (F20). When the chapter itself is gone, a scene goes to the end of the book.
- **Google Drive and OneDrive keep deleted files in their own bin** (F22). The confirmations stay as they are (true of the app); under `Empty the trash` one more sentence says so for a book kept there.
- **A scene removed by hand in the storage, when this device holds an older trash copy with the same id**, is taken as trashed elsewhere (controller ruling on T3 review M1). The scene can come back at the end of the book, or stay in the trash with its newer text kept as a `(this device)` copy. No text is lost. Narrowing this would add a dependency on device clocks. Cost: a surprise in a rare case of editing the storage by hand.
- **A device that was offline through a trashing and its delete for good pushes its live scene back** (T3 ruling 7). The deletion does not stick on that device; nothing is lost.
- **Remembered places and dates are this device's.** A trash file that arrives by sync is dated when it arrived. A file trashed before this step shows `—` and sorts last.
- **While a restore or delete for good runs, that row's buttons and `Empty the trash` are disabled** (controller ruling, T6), so a second click cannot race the first.

## Pictures in the trash

- **G9. Restoring a picture keeps its id** (F4). Every line in the text that shows it shows it again; nothing rewrites a picture line. Its description is the one this device remembers, else empty. It is not made the cover again. Cost: a writer has to choose the cover again; a device on the older build can put the picture back in the trash (nothing lost).
- **G7. Trashed pictures removed from the storage by hand count as deleted for good** (F4). Every device drops its trash copy; pictures have no history. Cost: a trash folder emptied by hand in the storage loses the trashed pictures everywhere. Live pictures are pushed back as before.
- **A picture's bytes survive unless a device deleted them for good, or their trash copy was removed from the storage by hand** (constraint 6, narrowed from step 7).
- **The 150 MB sentence now offers a way out** (F21): `This book’s pictures have reached 150 MB, the trash included. Empty the trash to make room.` when the trash holds a picture.
- **Restoring on a device that did not trash the picture gives it an empty description** (F19). The Pictures page shows it as needing one.
- **After another device's delete for good, a leftover picture can come back live with an empty description** (T4 re-review). This happens when that device's own removal from the storage did not happen (a failed removal, or a device on step 7). It then settles in one state on every device and does not flip back and forth.
- **"Move to trash" then "Delete for good" before the other device has synced does not stick** (T4 ruling 4). The other device still holds the picture live, pushes it back, and it returns everywhere with an empty description. The room is freed on this device only. The end-to-end test lets the other device see the trashing first.
- **A picture can be shown in Pictures and in the trash at once** while a device on step 7 takes part (T4 ruling 7); nothing is lost. A third device on this build then moves it to the trash everywhere; it is restored again from there.
- **A delete for good made offline reaches a later trash copy of the same picture** (T4 review M5), as the constraint is worded.
- **An extra trash copy of a picture under another name restores to Pictures only** (T4 ruling 9). No picture line names its id.
- **Google Drive's late listing** (controller ruling on T4 review M1). The leftover rule reads the trash copy directly before removing a live picture, so a listing that is late cannot make a restored picture vanish. The hand check is in `docs/manual-checks.md`.

## Find and replace

- **G10. Not offered in a screenplay** (F9, F36). There is no link and no shortcut, and the page's address goes back to the book. Cost: FEATURES promised it; screenwriters use the browser's own find.
- **G11. Shortcut `Ctrl+Shift+F` (`⌘⇧F` on a Mac)** opens it from anywhere in a novel; the browser's own `Ctrl+F` is left alone. It goes by the letter typed, not the key's place, so on another keyboard layout only one combination opens it, and it does nothing while a dialog is open (final review M6). Cost: a writer expecting `Ctrl+H` gets the browser's history page; and in Firefox on a Mac `⌘⇧F` is the browser's own full-screen key, which the page takes while a novel is open (full screen stays on `⌃⌘F` and the menu).
- **G12. Find in the open scene is the same page**, with `Look in: This scene`, and `Open` selects the match in the editor. There is no floating find bar over the text. Cost: less like a word processor; a find bar can be added later.
- **G13. What is searched:** scene text always; note pages and Sideworld entries only when ticked. Never titles, synopses, cards, plot grid notes, post-its, the trash or another book (F46). Cost: renaming a character does not rename them in titles or synopses, and the page does not say how many of those there are.
- **G14. Undo of a replace:** per scene from History (`Before find and replace`), and as a whole from the page for the last 5 replaces, skipping scenes changed since (F43). Older replaces are deleted, not only hidden. Cost: an older replace is undone scene by scene from History.
- **A replace goes through the editor's own reading of the text** (F45), never a text substitution on the file. It never touches a picture line, never matches across paragraphs, and takes the replacement literally. **A paragraph a replace changes is written again in the editor's usual form** (controller ruling, T5 ruling 1): `_x_` becomes `*x*`, and lines of one paragraph are joined. The meaning (characters and emphasis) outside the match is unchanged. Links, code and HTML are plain text to Inkcomplete, so their words are replaced too. Cost: a writer who compares files by hand sees those small changes in the paragraphs that were replaced.
- **Replacing a word by the same word writes nothing** (T5 ruling 2), and the page says `Nothing was changed, because the replacement is the same as the text found.`
- **A replace that cannot keep the old text first writes nothing more and stops** (controller ruling, T5 ruling 3). A bulk change with no way back is worse than no change. The scenes already written keep their versions, and the page names the scene it stopped at. Unlike typing, which always saves, a replace waits for room.
- **Only `Replace all…` asks first.** Replacing one match or one scene does not, because `Undo this replace` is right there (T7 ruling).
- **After a replace or an undo the page finds again by itself**, and the buttons stay disabled while the search on screen is out of date (`Press Find again to replace with these settings.`).
- **A scene with an unsettled conflict is found and counted, but left alone by a replace**, and the page says so. `Replace all?` counts only the scenes it will write and says how many it leaves (`<n> scenes with an unsettled conflict will be left alone.`), so the question and the result agree (final review I2).
- **A scene the writer typed in while a replace ran is reported as left alone**, not as replaced (T5 review M3): the typing is saved over it, and the replaced text is in History.
- **A replace that stops for another reason than room says so plainly** (final review M4): `Replaced in <n> of <m> scenes. Then something went wrong, so nothing after that was changed.` A scene written just before the stop is always in the replace's undo.
- **`Replace all?` starts on Cancel** (final review M10), as the dangerous confirmations do, but without the red button: a whole-book change can be undone, yet should not be confirmed by a held Enter.
- **The Find page keeps its search for the session** (final review M8): back on the page after `Open`, the form is as it was left and the last search is found again. Per book, in memory only; a reload forgets it.
- **The replace waits for the last keystrokes to be saved, pauses syncing while it writes, and refuses while the book is open in another tab** (F44). A scene changed between the find and the replace is left alone and counted.
- **Notes on words a replace changes stay in the book** and say the words have changed (F15). The confirmation says how many. A note file is never written by a replace.
- **At most 5,000 matches are listed**; `Replace all` still replaces every match.

## Testing

- **The end-to-end tests for two devices run over the fake Google Drive**, as the existing sync tests do. The plan named "the folder provider", but a folder on the computer cannot be shared between two test browsers. The folder provider is covered by its own unit tests and by hand checks.
- **The long sync test file is not split in this step** (controller ruling, T3, and the final review): it is step 9's first commit.
- **Not covered end to end**, judged enough by other tests: accepting one of Claude's changes and seeing `Before Claude’s change` (plugin and store tests; a hand check in `docs/manual-checks.md`); typing in the open scene while a replace runs (no editor is open on the Find page; component test); a conflict settled and its text in History (store tests); `its place in “<chapter>”` (component and store tests).
- **History and the Trash in a screenplay** are covered by component tests (`.fountain` versions shown as plain lines, restored to the `.fountain` file; a trashed scene named by its scene heading), not end to end.
- **The space notice is tested by making the browser refuse every write to the history database**; the scene's text is still saved and the notice shows once.

## New sentences on screen

From the pre-flight (section F), used verbatim, including the two optional dry lines `Nothing regretted. Yet.` and `Find the word you used forty times.` (G17). The sentences below were **invented while building**; the owner may want to reword them.

Decided by the controller:

- `Nothing was restored, because you were typing in it. Stop typing and try again.`
- `Replaced in <n> of <m> scenes. It stopped at “<title>”, because this device has no room to keep the old text first. Nothing after it was changed.` (`of 1 scene` in the singular)
- `<n> scenes were left as they are, because their earlier text is no longer in History.` / `1 scene was left as it is, because its earlier text is no longer in History.`

Invented by the implementer of the screens (listed in `task-6-7-report.md`):

History:
- `This version is no longer on this device.`
- `Your latest changes are still being saved. Try again in a moment.`
- `This book is open in another tab. Close it there to restore a version here.`
- `Could not restore this version. Try again.`
- `Restored the version from <when>.`
- `Copied the text.` (screen readers only)
- `Delete the 1 earlier version of “…”` and `…in “<book>”` (the singular clear confirmations)
- `Clear this note page’s history` / `Clear this entry’s history`
- `Show older versions`

Trash:
- `its place in the book`
- `Something went wrong. What is still listed here is still in the trash.`
- the fallback names `Picture`, `Untitled scene`, `Untitled note`, `Untitled entry`
- `Earlier versions` (in the View window)

Find and replace:
- `This note page` / `This entry` (Look in)
- `Press Find again to replace with these settings.`
- `This scene has an unsettled conflict, so a replace leaves it alone.`
- `Nothing was changed, because the replacement is the same as the text found.`
- `Something went wrong. Nothing was replaced.` / `Something went wrong. Nothing was put back.`
- `This replace is no longer on this device.`
- `It stopped part-way, because this device has no room to keep the current text first. Nothing after that was changed.`
- `1 scene was left alone because it changed meanwhile.`
- `1 scene with an unsettled conflict was left alone.`
- `1 scene was left alone because you changed it since.`
- `1 note is on words this changes. It stays in the book and says the words have changed.`
- `“find” → nothing` and `· put back` in the list of earlier replaces

Added in the final fix wave (final review I1, I2, M3, M4, M5; step 7 N8):

- `Kept: the text of <n> things removed from the trash on another device. Delete them on the Trash page.` / `Kept: the text of 1 thing removed from the trash on another device. Delete it on the Trash page.`
- `<n> scenes with an unsettled conflict will be left alone.` / `1 scene with an unsettled conflict will be left alone.` (in `Replace all?`)
- `Replaced in <n> of <m> scenes. Then something went wrong, so nothing after that was changed.`
- `The text is already this version.`
- `Could not search the book. Try again.`
- `Could not clear this history. Try again.` (the History tab)
- `Could not clear the history of “<book>”. Try again.` (Settings)
- `Could not change this version. Try again.` (`Keep this version` / `Stop keeping`)
- `Could not copy the text. Try again.`
- `Could not read this text. Try again.` / `Could not read this version. Try again.` / `This is no longer in the trash.` (the Trash's `View`)
- The question when moving a scene or note page with words to the trash now ends `You can get it back from the Trash page.` (it said `from an exported zip`).

Shown on screen but not listed before:

- after a found item's title: ` · Note page`, ` · Story bible entry`; beside it `1 match` / `<n> matches`
- `History`, the small-screen panel button
- `Replace in this scene` is also shown for a note page and an entry, and the summary counts them as `scenes`; `No earlier versions yet. … when you start changing a scene …` is shown for note pages and entries too (section F's words, used beyond scenes)
- `0 kB` for an empty size; times follow the device's 12- or 24-hour clock (`Today 02:20 AM`)

For screen readers only:

- `Actions` (the last column of both trash tables)
- `View <name>`, `Restore <name>`, `Delete <name> for good`, `Restore <name> as new`
- `Clear history of <title>`
- `Open <title>`, `Replace in <title>`, `Open match <i> in <title>`, `Replace match <i> in <title>`
- `Undo this replace of “<find>” with “<replace>”, <when>` (and `with nothing`)
- `Picture`, the alternative text of a picture in the Trash's `View` with no description

## Known limits, accepted

- **History is per device and per browser.** Clearing the browser's data removes it; the zip is still the only copy that survives that when no storage is connected.
- **Typing within ten minutes of a version replaces text without another version**, by design (F2). This includes typing just after a pulled change: the pulled text is still on the device that wrote it and in the storage.
- **Text removed on another device is kept only in this device's History**, listed under `Removed from the trash on another device`, until the writer deletes it for good there too. `Clear history` in Settings leaves it.
- **An emptied trash can come back while a device on the older build takes part** (G16).
- **A scene removed by hand in the storage, with an older trash copy of the same id on a device, can come back at the end of the book** (see the trash section).
- **After another device's delete for good, a leftover picture can come back live with an empty description** (see the pictures section).
- **A paragraph rewritten by a replace is written in the editor's usual form** (`_x_` → `*x*`, soft line breaks joined).
- **A replace that cannot keep the old text writes nothing more and stops.**
- **Notes get "delete for good" in step 11.**
- **The Find page lists up to 5,000 matches, each with two buttons.** Typing in the form no longer redraws the list (final review M1), but a keyboard user tabs through every row to reach `Earlier replaces on this device`, and the list's speed on a phone at that limit has not been measured (a hand check).
- **History rows of a book that no longer exists** (a failed delete) cannot be seen or cleared; a start-up sweep is carried to step 9 with step 7's picture rows.
