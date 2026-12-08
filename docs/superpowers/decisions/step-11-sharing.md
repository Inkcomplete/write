# Step 11 (sharing, and deleting notes for good): decisions made while building

Step 11 lets the writer share a chapter or the whole book of a novel as a **Word copy**: by email (the device's share menu, or a download and a mail link), or as a **Google Docs link** or a **OneDrive link** that anyone who has it can open. The copies are listed on a **Sharing** page at the foot of the Write left column, where each can be updated, have its access changed (Google Docs), be stopped and be deleted. The Word export and the Share dialog can put the book's **open notes** in the Word file as comments, only when `Include open notes` is ticked. It also adds the owed **Delete for good** for a note in the trash. The owner was away for most of it; every choice below that the owner did not make was made on the owner's behalf, with what it costs if it is wrong. Any of them can be overruled later.

The long form of each F-, N- and section number is in the pre-flight (`.superpowers/sdd/2026-12-05-inkcomplete-comments-and-sharing/preflight.md`); the task reports and reviews in the same folder hold the evidence. The plan is `docs/superpowers/plans/2026-12-05-inkcomplete-comments-and-sharing.md`.

## How these were decided

- **The plan was written on 5 December, before much of what it builds on.** The pre-flight read it against the code and the owner's later decisions and found 36 conflicts (9 that blocked a task as written, 27 that changed one) and 8 notes. **Every pre-flight ruling (F1–F36, N1–N8, section E) was adopted as written**, the owner being away. Where the pre-flight differs from the plan, the pre-flight was followed.
- **Every pre-flight question (section G, Q1–Q5) has a default, and the defaults were built.** Only Q1 would have changed the shape of a task. They are below, first.
- **Rulings made while building** (by an implementer, a reviewer or the controller) are listed after the pre-flight's, each with its cost. Strings that neither the plan nor the pre-flight gave are marked **invented** in "New sentences on screen".
- **Task order:** share records in the book and through sync (T1); delete for good for notes (T2); open notes in Word files and the one Word builder (T3); the Share dialog and email (T4); Google Docs (T5); OneDrive (T6); the Sharing page (T7); these tests and notes (T8). The documents (README, FEATURES, MANUAL, SECURITY.md, the privacy page, screenshots) are the next task, T9; the last section of this file lists what they owe.

## The owner's questions and the defaults taken (pre-flight section G)

- **Q1. OneDrive stays inside the app-folder permission** (F1). Inkcomplete asks Microsoft for no new permission: it uploads the copy into its own folder and asks once, with the access it has, for a link anyone can view. If Microsoft makes it, the writer gets the link; if Microsoft refuses, the screen `The copy is in your OneDrive` hands the copy over (open it in OneDrive and choose Share there). `Files.ReadWrite` appears nowhere in the code, the setup guide or the documents, and `microsoftAuth.ts` was not edited. Why: since 8 December the Microsoft sign-in is kept in the tab, and the owner accepted that cost *because* it reaches only the app's folder; once `Files.ReadWrite` is granted, that same sign-in reaches every file in the writer's OneDrive, and a crafted share record could point "delete the copy" at any of them. Cost if wrong: if Microsoft refuses links with the app-folder permission (unknown: no document says yes or no, a manual check decides), every OneDrive writer gets the hand-over and one more step in OneDrive, and the Sharing page can neither show nor stop a link they make there. The wider permission can be added later as its own small step (the plan's Task 11 screen, the purpose in `microsoftAuth.ts`, the setup-guide step, and the privacy page, SECURITY.md and manual-checks §1 with it); nothing built here blocks it.
- **Q2. A note deleted for good goes from every device**, not only this one (section E). The confirmation says so. Why: notes have no History to hold them, and a per-device deletion is what makes a deleted note come back from another device, which the plan forbids. Cost if wrong: a writer who deletes a note on one device cannot get it back from another; the storage's own bin keeps the files for a while.
- **Q3. A zip backup holds the list of shared copies, with their links** (F13). The zip's status line says `The backup also holds the list of what you have shared from this book, with the links.` Why: a book restored from a backup without the list would have live links and nothing to stop them from. Cost if wrong: a zip handed to someone else carries working links to the shared copies.
- **Q4. `Sharing` sits at the foot of the Write left column** (F2), under Export and Import, with its own icon, and opens a page in the main pane (`#/p/<book>/sharing`); there is nothing new in the header, and no `Share…` in the Export menu. The chapter's menu has `Share this chapter…`. Cost if wrong: sharing is one click further away than the plan drew, and folded away with the left column at 760 px and below; a `Share…` item in the Export menu is the cheap addition.
- **Q5. README's "What's next" and FEATURES' "Planned" with nothing left in them:** the heading goes, and the table becomes `Nothing is planned right now.` (default; T9 writes it). The alternative is to announce nothing but the easter egg. Cost: a line of wording.

## The pre-flight's rulings

### Blocking the plan as written

- **F1. No new Microsoft permission** (Q1 above). The plan's permission screen, `getToken(…, 'share')`, `hasSharePermission`, `grantAndLink`, M9–M11 and the setup-guide step were dropped. The fake Graph keeps a switch `appFolderMayCreateLinks` (default off) so both outcomes are tested.
- **F2. Nothing new in the header** (Q4 above).
- **F3. The record's types come before the merge that uses them** (T1 order). Cost: none; order only.
- **F4. A share record is not the writer's text.** It never goes through `keep()`, never into History, never to the Conflicts screen, never "keep both"; it is written through the store's `saveShare`, merged by rule or left alone. Why: kept versions would leave working links in the device-only History, out of reach of `Stop sharing`. Cost if wrong: a record overwritten by a bug cannot be brought back from History; the merge moves every field one way, and the copy itself is in the writer's own Drive or OneDrive.
- **F5. The sign-in is kept as the owner decided on 8 December** (in the tab); sharing adds no storage of its own for a token and never writes one to `localStorage`, IndexedDB, a book file, a share record, a URL, a log or an error. Cost: none; the plan's "tokens in memory" could not be met without undoing the owner's decision.
- **F6. Sharing is for novels.** A screenplay has no `Sharing` link, no `Share this chapter…`, and the route shows the book. Cost if wrong: screenplay writers share by exporting a PDF and sending it themselves, as before.
- **F7. Delete for good for notes is its own task** (T2, section E below). It was promised by FEATURES and owed since step 5b.
- **F8. A share record is input, not truth.** `parseShareRecord` is its only reader: a link is kept only as `https:` on a host its target can have made (Google: `docs.google.com`, `drive.google.com`; OneDrive: `1drv.ms`, `onedrive.live.com`, a host ending `.sharepoint.com`), otherwise `Link: not available`; ids must match a strict pattern and go into URLs encoded; links open with `ExternalLink`. Before any change to a remote copy the target checks the file is this record's copy (Google: the file's own mark; OneDrive: its folder, see the T6 ruling). Cost if wrong (too strict): a working link on a host not in the list shows as "not available"; the list is two lines to extend.
- **F9. The share menu opens inside a click: two clicks.** `Share` makes the copy; where the browser's share menu takes a Word file, the dialog says `The copy is ready.` and `Send it…` opens the menu at once. Cost if wrong: one extra click on phones where one would have done.

### Changing a task

- **F10. The shared Word copy is the exported Word file**: one builder, `makeWordFile` (`src/app/wordFile.ts`), for Export and Share; pictures and the cover as in the export; the author the export would use. Cost: none seen; two builders would drift.
- **F11. `exportFileName(title, extension, part?)` was already there**; the copy's name is the export's, without the extension in Google Docs and with `.docx` in OneDrive.
- **F12. Paths and older builds.** `shares/<id>.md`, built in `paths.ts` only; every storage lists, reads and writes it; an older build (the folder list without `shares`) neither lists, pulls, changes nor removes one, tested per storage with an engine frozen before this step. Cost: see the known limit "an older tab on the same device".
- **F13. Zips hold the list with links** (Q3 above). A file under `shares/` that does not read as a record is skipped on import; a zip from step 10 imports unchanged.
- **F14. Where the merge goes**: `src/sync/mergeShare.ts`, `saveMergedShare` in the store, a share path handled in the engine's record phase with its own rules (never a conflict, never deleted, a record the storage lacks is pushed again). The convergence run gained make, update, stop, re-link, remove (≥300 seeds). Cost: none for text.
- **F15. The Sharing page follows the book's database** and so re-reads by itself after a sync pass or another tab; **opening it, a sync pass, a reload or an app update asks Google and Microsoft nothing about a shared copy**: only a click on that entry's action does. Cost: what the page shows can be out of date until the writer acts (F33).
- **F16. Hosts beyond the plan's list:** a OneDrive copy over 4 MB goes to the upload address Microsoft names (without the sign-in); choosing the Google radio loads Google's sign-in script so the window can open inside the click on Share. Cost: one request to `accounts.google.com` before `Share` is pressed, only after the radio is chosen.
- **F17. A Google sign-in for sharing asks for both permissions** the app already asks (`drive.file` and `drive.appdata`): `googleAuth.ts` is not edited. A sign-in made only to share, in a book kept elsewhere, starts no settings or key sync (tested). Cost: a writer who only shares sees one permission line more than sharing needs.
- **F18. Size.** Before an upload to Google the app asks Google what it can import and how large (`about`); too large stops before any upload with `This copy is too large for Google Docs. Share one chapter at a time, or share by email.`; multipart up to 5,000,000 bytes, resumable above. OneDrive: a simple upload to 4 MiB, an upload session above, 250 MB at most. Cost if wrong: an upload Google would have taken is refused, or the reverse (then the 400 path says so).
- **F19. Replacing a Google Doc's content in place is unverified**; the plan's fallback (D16: a new copy, a new link, the old link removed and the old copy trashed, the writer told the link changed) stays and is tested. A manual check decides which path real Drive takes.
- **F20. Stop first, then trash; never trash instead of stopping.** A trashed Google file stays reachable by those who had access until it is deleted for good. `Delete the copy` is offered only for a copy whose link the app has removed (or a OneDrive copy it never linked), and the target itself refuses while a link works. Cost: one more click for a writer who wants a copy gone at once.
- **F21. OneDrive addressing and the copies folder.** The app folder is addressed by its item id (never `special/approot:/…` for a write); the copies folder is the first of `Shared copies`, `Shared copies (2)`, … that holds no `project.json`, made explicitly; `OneDriveProvider.listProjects` (the one storage-provider edit of the step) never lists such a folder as a book, while a book of that name still is. On screen: `It is kept in your OneDrive, in Inkcomplete’s own folder in Apps, in Shared copies.` Cost: a few more requests per share than the plan's single upload.
- **F22. Stop sharing cannot remove access that comes from a shared folder**; after a stop the screen says only `Stopped sharing “<title>”. The link no longer works.`, and the documents say to check **Manage access** if the folder itself was shared. Cost: the screen does not mention inherited access.
- **F23. Deleting a book does not stop its links**, and its question says so when the book has working links: `This book has <n> shared links that still work. Deleting the book does not remove them. To remove them first, choose Cancel, open the book and choose Sharing.` `Remove from this list` is offered only for an entry with no working link (but see the T7 ruling on "cannot find"). Cost: a longer question for books with links.
- **F24. Nothing public by default.** `By email` is preselected every time, the link warning shows as soon as a link choice is selected and before `Share`, `View` is the default access, `Include open notes` is off every time and never remembered (in the export too). An entry made with notes says `Includes your open notes`, and its update says so.
- **F25. Notes in the Word file.** The export dialog remembers its choices but not the notes box; notes are placed with the same text and anchors the editor uses; without notes the Word, EPUB, print and Markdown outputs are byte for byte as before; the comments part has a fixed relationship id; a comment's author is the note's name, else `Claude` for Claude's note, else the Word file's author, else `Note`. Cost: wording (the `Note` author is the owner's to change).
- **F26. The Sharing page acts only on what it has checked**, runs one action at a time per entry, and contacts Google or Microsoft only from a click on that entry.
- **F27. The documents moved since the plan**; T9 writes them once (README and the About page, SECURITY.md, the privacy page and `OWNERSHIP_STATEMENT`, FEATURES, MANUAL §51–§52 and paragraphs in §30, §31, §35, §37, screenshots). This task wrote this file and `docs/manual-checks.md` §17.
- **F28. The plan's process lines** (full suite per task, commit per task, branch name) were replaced by the owner's speed rules: tsc, build and nearby tests per task, `src/sync` in full for T1 and T2, commits per group of files as QAnders with no trailers.
- **F29. A share record's conflict is merged without asking**, though spec §5.3 says a conflict is shown to the writer: as for `project.json` and step 10's word records, the rule protects the writer's text, and a record is not text. Cost: none for text.
- **F30. "Nowhere else" gains a third case** (the writer's own act of sharing); the statements are reworded by T9, not broken silently. No text of the book is ever put in a mail link: the subject is the title, the body a fixed sentence.
- **F31. An email entry says a copy was handed over, not sent**: `Shared:` and its date, and `A copy sent by email cannot be taken back.`; the download writes its record when the file was downloaded.
- **F32. `removedAt` cannot hide a live link**: it is dropped by the merge when older than the merged link (and see T1's ruling 1).
- **F33. The merge trusts device clocks** (a known limit below).
- **F34. New error codes and strings** are listed below.
- **F35. The link target's shape**: `create` may return a copy with no link (the OneDrive hand-over); `setAccess` is optional; error codes `signin | offline | not-allowed | gone | full | too-large | refused`.
- **F36. Sharing does not depend on where the book is kept**, but one tab has one Google and one Microsoft sign-in: a book synced to account X is shared into account X; the record does not name the account, and the "cannot find this shared copy … or shared from another account" sentence covers a copy in another one.

### Notes

- **N1.** `Comment` lets anyone with the link comment without signing in; comments stay in the Google Doc and are not brought back (said under `Comment`, on the done screen and in the list).
- **N2.** Google's "viewers cannot download, print or copy" is not used: it would suggest a protection the app cannot promise. Possible later.
- **N3.** The Word file carries the title and the author in its properties, and note authors' names and dates in comments; nothing else identifies the writer.
- **N4.** Sharing has no module name, and no dry line on any share screen.
- **N5–N6.** `src/sync` in full takes about 15–20 minutes; step 10's open sync item stays open.
- **N7.** The fake Drive still refuses every conversion but the share's, so the sync provider's tests keep guarding against a book file being converted.
- **N8.** A share made on a fork (another Google client id) is invisible to this one under `drive.file`: "cannot find".

### Section E: delete for good for notes

- **The marker.** Deleting a note for good writes one more event file, `kind: trash` with `forGood: true`, `gone: [<event ids>]` and (fix round) `sums: [<sum of each file's words>]`, of a kind older builds already read as an ordinary trash event. It holds no words of the writer's and is never deleted.
- **What goes.** Exactly the files the marker names, on every device and in the storage; a note with a marker is in no list and no count, the trash included, and `forGood` is final. An event of that note the deleting device had not seen, if it carries words (a reply, an edit), is shown on its own as a loose note; a file at a named path holding other words (a hand edit) is kept as a loose note first.
- **Rulings of the task and its review** (each with its cost):
  - **Sync once before deleting** (controller ruling, T2 review I2): `Delete for good` and `Delete all …` ask for one sync pass first (four seconds at most) and then delete only what is still in the trash; a note restored elsewhere meanwhile is not deleted, and the screen says so. Backstop: a device that holds a restore no marker names keeps that note's words as loose notes before the files go. Cost: up to four seconds between confirming and the deletion, shown as `Deleting…`; if wrong, a deleted note may reappear as a loose note, which is the safe side.
  - **`Delete all` deletes only the notes it asked about** (review N1): notes that arrive in the trash while the question is open, or by the sync that runs first, stay. Cost: none.
  - **A survivor (loose note left from a deleted note) can itself be deleted for good**; a reply whose note has not arrived yet gets no button. Cost: none known.
  - **A marker that does not name a file reading as another note's event leaves it alone** (review M1). Cost: none.
  - **An older zip cannot bring a deleted note back into the same book**: a zip always imports as a new book (section E.5's case cannot arise).
  - **`saveShare` refuses an access change the merge would drop** (T1 review N1, done as T2's first commit): a screen that changes access on the stored link behind a fast clock elsewhere is told, instead of the list silently keeping the old access. Cost: one more error a screen must handle (it re-reads and retries).

## Rulings made while building

### Share records and their sync (T1)

- **A stop, a deletion or a removal counts only when the device that recorded it held the newest link** (stricter than the plan's clock rule and F32). Why: otherwise a device that had not seen a re-link and pressed Stop afterwards would show a working link as stopped, or hide it. Cost: the error it can make is "shown as active or listed when it is in fact stopped", never the reverse.
- **Two readable copies of a record are always merged, and a readable record is written over an unreadable one in the storage** (stricter than F14 (a)). Found by the convergence run. Cost: a record in a format a later build writes and this build cannot read would be written over. Hence the rule for later builds, in the header of `src/share/shareRecord.ts`: **add keys only**; never change what a known key means, never add a value of `where` or `what.kind`, never widen an id, host or time pattern, never write more than 20,000 characters; an added key must move one way only and be safe at an older value; keys are written in name order. This cannot be changed after release.
- **Times only move forward in `saveShare`** (review I3): a new link (`newLink: true`) is lifted past every stored time; a stop for the stored link is lifted past it; a save that would still lose throws `ShareNotSavedError` and writes nothing. Screens stamp every change with `timeAfter(record as read)`. Cost: a millisecond of fiction in a record's times when clocks disagree.
- **A share record the storage refuses is not "text waiting"** (review I1): it neither keeps the status at "Saving…" nor asks for the quick retry; it goes with the next ordinary pass. Cost: "Saved" can show while a record waits for the next pass.
- **Unknown keys are written in name order** (review I2), so two devices that met a later build's keys in different orders do not rewrite one record for ever.
- **A Drive duplicate of a record is never kept in the book's trash** (an edit to `providers.ts` outside the file list): otherwise a link would land in a trash "scene".
- **The record's own sentence** (in the file, for a person reading the folder; not on screen): `Shared copy of “<title>” on Google Docs, made on <d Month yyyy>.`, `… on OneDrive, made on …`, `… as a Word file, made on …`.
- **The convergence run has one clock and no unknown keys** (review M7): the clock and key-order cases are tested in the store and two-device tests, not in the seeded run.

### Notes in Word files (T3)

- **`exportNotes` takes the blocks and the file's author**, not the plan's notes alone: only the blocks know book order, which scenes a one-chapter export prints, and whether the words were found. A note on a chapter not exported never leaves the device, and the numbers in the two Word parts always match.
- **The changed-words line starts the comment's first paragraph**: `(The words this note was on have changed.)`.
- **A note or reply with line breaks gives one comment paragraph per line**; a reply's `name, date:` goes on its first line.
- **A whole-scene note on a scene that holds only pictures is left out** (no paragraph to anchor to); review M1 accepted it as the safe direction. A known limit for MANUAL §31.
- **The box is offered for one chapter as well as the whole book.**
- **The Word dialog's general help follows the box** (controller ruling, T4 commit 1): ticked, it reads `For sending to someone to read. Note pages, the story bible and the trash are left out. Open notes are included as comments.` Cost: one invented sentence.

### The Share dialog and email (T4)

- **No production test hook**: the dialog opens from the chapter menu (the whole book through `What to share`) and, after T7, from the Sharing page's `Share…`.
- **"Save a copy to the device" is the email fallback's download**; no separate choice was invented.
- **The snapshot sentence follows the choice**: with a link the plan's (`… until you choose “Update the shared copy”.`), with email `This shares a copy of the text as it is now. Changes you make later are not in it.` (invented), because an emailed copy has no update.
- **`A copy sent by email cannot be taken back.` shows under `By email` before the press** (section F 6).
- **Nothing in the dialog is remembered**: scene titles off, A4, the cover on for the whole book, notes off, `By email`, `View`. Cost: a writer who always shares with scene titles ticks it each time.
- **A record is written for a copy handed over**: `where: 'device'` when the share menu said it went, `where: 'email'` when the file was downloaded; a save that fails is retried once after a re-read, then the writer is told.

### Google Docs (T5)

- **Sharing's own HTTP helper** (`src/share/http.ts`), with a required list of hosts, separate from the sync providers (plan D21). Never a token in a URL; a lost answer is "offline" and is never retried blindly.
- **`LINK_TARGETS` lives in `src/app/shareTargets.ts`** so `src/share/` stays free of the store.
- **A copy the account cannot see (404) is "cannot find", never "stopped" or "deleted"** (the plan said "counts as done"). Why: under `drive.file` a copy in another account is a 404 and may still be public. Cost: an entry whose copy was deleted by hand can never be stopped from the app; see the T7 ruling.
- **`stop` and `setAccess` find the anyone-permission by asking Google**, not by the record's id; `deleteCopy` refuses while any link works (F20, review M2: also for a copy already in the trash).
- **The record is saved as shared before the link is asked for** (review I1, done in T6's first commits): when the copy is up, the record is written with no permission id; then the link is made and the record written again; a definite refusal stamps it stopped, so the private copy is listed and can be deleted; a copy that cannot be recorded gets no link. Cost: a record can say "shared" for a private copy until the writer presses Stop (never the reverse).
- **Stop looks at every copy carrying the record's mark** (review I2): after an update by new copy (D16) that was interrupted, `stop` still removes the new copy's link, and `deleteCopy` refuses while any marked copy has one; an update by new copy saves the new copy in the record before linking it. Cost: one more search per stop.
- **The update fallback (D16)**: new private copy → old link removed and confirmed → old copy trashed → new copy linked with the old copy's real role; if the old copy has no link, or a link of a kind the app does not make, no new copy is uploaded and no link is made.
- **A link Google may or may not have made** (answer lost) is recorded as shared and shown as `The link may have been made`. Cost: the writer is told to treat it as working.
- **The choices cannot be changed while Share works** (review M4).
- **Nothing logged holds a link, an id or a response body**; errors are logged by name only.
- **The book's id goes into the copy's marks only when it matches a safe pattern.**

### OneDrive (T6)

- **One folder per shared copy: `Shared copies/<record id>/<name>.docx`** (controller ruling on review I1). The folder named by the record's id is the copy's ownership mark: a record can only ever act on the copy made for it, never on another entry's copy or a book's file. Cost if wrong: an extra folder level in the writer's OneDrive (folders named like `k3f9x0a1b2c4`), which MANUAL must explain. Nothing had been released, so no copies needed moving.
- **Stop fails towards "not stopped"** (controller ruling on review I2): a permission with a link counts as open unless it plainly comes from a parent folder or is restricted to people or the organisation; an unknown shape counts as open; `stop` resolves only when no such link is left and the recorded permission is not listed. Cost: a stop may report failure for a link Microsoft lists oddly; it never reports success while one works.
- **A link inherited from a folder is skipped silently** (controller ruling, accepted as is): F22's sentence stands; such a link exists only if the writer shared a folder by hand in OneDrive.
- **`createLink` is sent once** (`once`), never retried after a 401, and the sign-in is not dropped for it.
- **Hand-over or "your organisation turned links off"**: a 401, or a 403 with any code but `invalidRequest` / `notAllowed`, hands over; those two codes say the organisation sentence. Which code Microsoft really uses is unverified; either way the copy stays private and nothing says shared.
- **After a lost answer to `createLink`, the permissions are listed to decide**: a usable link → shared; none → private; cannot tell → "may have been made", recorded as shared.
- **No folder id is cached** (the account can change between clicks).
- **`stop` removes every direct anyone-link on the copy**, also one the writer made in OneDrive on that copy (review M7 judged it right: "the link no longer works" must be true of the copy).
- **`deleteCopy` does not look for links on a handed-over copy** (F20): deleting the item ends its links (unverified). The record's folder is deleted only when Microsoft says it is empty.
- **A link whose address is not https on a known host is neither shown nor stored**; the screen is `The link may have been made` with `OneDrive made a link to this copy, but Inkcomplete could not read it. …`, and the record stays shared so it can be stopped.
- **`Open in OneDrive` goes to the item's address, or to `https://onedrive.live.com/`** when that is missing or not on a known host; on the Sharing page always to `https://onedrive.live.com/` (T7: the record keeps no item address). A known limit for work and school accounts.
- **An upload address may carry its own grant in its query** (`http.ts`, review M5): an anonymous request is not refused for `key=` or similar, and still never carries the sign-in.

### The Sharing page (T7)

- **The header e2e's list of foot links gains `Sharing`** (accepted by the controller; F2 adds the link to that column).
- **`Remove from this list` is not offered for a OneDrive copy handed over that still exists** (the writer may have linked it themselves); it is once the copy is deleted.
- **A copy answered "cannot find" may leave the list, after a question** (controller ruling on T7's dead end, built in T8's first commit). Before it, such an entry stayed `Link active` with no way out, and the delete-book question counted it for ever. Now, after a `Stop sharing` or `Delete the copy` on that entry was answered "cannot find", the entry offers `Remove from this list`; pressing it asks `Remove from this list?` — `Inkcomplete could not find this copy, so it could not check whether the link still works. If it does, removing it here does not stop it.` — with `Remove from this list` and `Cancel` (Cancel first). The entry never reads "stopped"; the removal is written only while the record still names the same copy and link, and the offer goes if a pull brings another. The answer is held on screen only: after a reload the writer presses Stop again to get the offer back. Cost if wrong: a writer can hide a link that still works (in another account, say) after being told plainly that it may; the alternative was a dead entry for ever.
- **After a change of access whose answer was lost, the page does not claim a level** and offers both changes (T5 review M3); held on screen only, so after a reload the entry shows the record's level again.
- **Errors are shown without Google's or Microsoft's status code** (`Google Drive refused the request. Try again.`).
- **A stop that failed for any reason but "cannot find" or the sign-in says `The link could not be removed, so it still works. Try again.`**, even when the cause was being offline.
- **A chapter's heading is the chapter's current title**; when the chapter is gone, the record's title without `<book title> - `, and `Update` is not offered.
- **`Last updated:` is the record's `updatedAt`**, for link entries only; stop, delete and access changes do not move it.
- **The zip's sentence (F13) is said in the novel's export status line**, only when the zip holds a share record.
- **The page's buttons are `aria-disabled` while an action runs**, not `disabled`, so focus is not lost.

### End to end (T8)

- **`e2e/sharing.spec.ts`** runs through the fakes only: Word copies with and without notes by export and by email (no share menu); Google Docs with `Comment`, copy link, update, stop with the copy deleted, and a second device's list; OneDrive both ways (the hand-over then delete; the link at once, the delete-book warning, stop); a note deleted for good on one device and gone on the other and from the storage; the same on a book kept on this device; 390 px light and dark; a check that the step's new CSS writes no colour but `var(--…)`. Requests: none off the origin but the fakes' hosts in every test; none at all in the export, email and device-only notes tests.
- **The fake Google's CORS answer** now allows `PUT` and `DELETE`, the `X-Upload-Content-*` headers, and exposes `Location`, as the real one must for sharing (whether it does is an API detail below).

### The fix wave after the final review

- **The delete-book question knows the links before it opens** (final review I1). The count of working links is read from the book's list of shares inside the click on `Delete`, and the question opens only then, so the F23 sentence is there from its first paint. The sentence is a paragraph of its own that describes the dialog (`aria-describedby`), and while it is shown focus starts on `Cancel`, not `Delete book`, so an Enter pressed at once keeps the book. If the list cannot be read, the question says `Inkcomplete could not check whether this book has shared links that still work. If it has any, deleting the book does not remove them.` and also starts on `Cancel`. A book with no working link is asked about as before (focus on `Delete book`). Cost: the question opens after one read of this device's database, a few milliseconds later than before.
- **`Stop sharing` after `Delete the copy` is refused because the link still works** (M2). The refusal is marked (`ShareError.linkWorks`); the entry then says `Link active`, offers `Stop sharing` and neither `Delete the copy` nor `Remove from this list` until a stop succeeds. The mark is held on screen only, like "cannot find". Cost: none.
- **An editor link is not called "not shared"** (M4); the old copy's link is looked at before a new copy is uploaded, so nothing is uploaded only to be trashed (T5 review M1).
- **The entry's status line stays in the accessibility tree while empty** (M1), taking no room, so that `Removing the link…` and the results are read out.
- Tidiness (M5, M6, M7, M15): two OneDrive manual checks (section 17, checks 25 and 26); a test that waited 50 ms now waits for the Word copy to be made; a failed Word copy in the Share dialog logs only the error's kind; a duplicated comment went.
- **Not taken** (M9–M14, M16–M21 and the deferred task-review Minors): the final review's triage put them after the merge; the ones a writer can meet are in "Known limits" below and in MANUAL §31.

## Known limits

To be said in MANUAL §31 (T9) unless marked otherwise.

- **The share menu takes two clicks** (F9): `Share`, then `Send it…`. On a computer, Chrome and Edge do not share a Word file through the menu, so the file is downloaded and attached by hand.
- **A sign-in for sharing asks for both Google permissions** the app uses (F17).
- **Sizes** (F18): Google's own limits decide; a whole long book may be too large for Google Docs (unverified): share by chapter. OneDrive takes at most 250 MB.
- **Stop sharing cannot remove access given another way**: people added by name, a shared parent folder (F22), a link the writer made in OneDrive on a copy handed over (F1.3); nor take back a copy someone opened, downloaded, printed or copied; nor what Google's or Microsoft's bin still holds. A Google Doc in a folder that is itself shared with anyone who has the link cannot be stopped from the app: the app refuses to say “stopped” while the folder’s link still opens it. A folder shared with named people does not prevent stopping the link, but those people keep their access (T5 review M13, corrected by the final review M3).
- **The list trusts device clocks** (F33): a device whose clock is far wrong can make a stop lose to an older link in the list; `Stop sharing` always acts on the real copy and says what Google or Microsoft answered.
- **What the page shows can be out of date** until another device's change arrives by sync (F15, F33); an action on a record another device changed meanwhile may be done and then say `This list could not be updated to say so.`
- **An older tab on the same device** (F12, T1 review M5): a tab still running the build before this step cannot finish a pass over Google Drive, OneDrive or S3 once this device holds any share record (its storage code refuses the path); scenes still go, `project.json`, removals and pictures wait in that tab until it reloads (the app reloads itself when a new version takes over).
- **An older build on another device pushes a deleted note's files back** until it updates (section E.4); this build removes them again on its next pass, and over Google Drive or OneDrive each round puts the files in the storage's bin again (T2 review M5). The note stays "in the trash" on the older device until then.
- **Two identical loose notes** can come from one deleted note when two devices each hold its files and an unseen restore (T2 fix round, accepted).
- **A survivor of a deleted note that was an edit reads "The note this reply belonged to is missing."** (T2 review M3; the owner may want `The note these words belonged to was deleted.`).
- **A whole-scene note on a scene that holds only pictures is not put in the Word file** (T3 review M1).
- **Comments carry the note's name and date** into the Word file (N3, D11); reply dates follow the device's time zone (T3 review M7).
- **`Open in OneDrive` on the Sharing page opens OneDrive's home, not the copy** (T7 R3), and `onedrive.live.com` is the wrong home for a work or school account.
- **Each OneDrive copy has its own folder named by twelve letters and digits** inside `Shared copies` (T6 ruling).
- **"Cannot find" is held on screen only**: after a reload, press Stop again to get `Remove from this list` back. A change of access whose answer was lost is likewise held on screen only. An entry removed from the list after "cannot find" is no longer counted in the delete-book warning, nor is a link the writer made by hand on a copy handed over (final review M16).
- **Deleting a book deletes its list of shares** (F23): links not stopped first keep working, and can then be stopped only in Google Drive or OneDrive.
- **Closing the Share dialog while the link is being made does not stop it** (final review M10): the link is made and listed under Sharing, where it can be stopped.
- **A link request whose answer never arrives** is listed as shared although the link may not have been made (the safe side: it can be stopped).
- **An older build** does not show shares and may write an older copy of a share record back until it updates (F12).
- **A Google link whose role was changed in Google Docs** (to "Editor", say) is not followed: when Google would need a new copy, the app does not update such a copy, and says so (final review M4).
- **Passing over the Google choice with the keyboard** (arrowing from `By email` to `As a OneDrive link`) loads Google's sign-in script, as choosing it does (final review M9).
- **A private copy can be left in `Shared copies`** after an upload retried after a server error or a failed link step (T5 review M11, T6 concern 6); it is not public, and the screen says where it is when it says so at all.
- **A new, still empty OneDrive book titled "Shared copies"** (no `project.json` yet) is hidden by the book list and could be taken as the copies folder in the moments before its first sync (T6 review M1).

## New sentences on screen

Every string of this step, by screen, so the owner can read them in one place. Source: **plan**, **pre-flight** (F-number or section), **existing** (already in the app), or **invented** while building. The owner may reword any invented one.

### Chapter menu, Export dialog

- `Share this chapter…` — plan.
- `Include open notes` (checkbox), `Open notes on the text become Word comments in the margin, with their replies. Resolved notes are left out.` — plan.
- `For sending to someone to read. Note pages, the story bible and the trash are left out. Open notes are included as comments.` — **invented** (controller ruling, Word dialog help when the box is ticked).

### The Share dialog: choosing

- `Share “<title>”` (the title is the book's, or `<book title> - <chapter title>`), `What to share`, `The whole book`, `How to share`, `By email`, `As a Google Docs link`, `As a OneDrive link` — plan.
- `A copy sent by email cannot be taken back.` — plan (D17); shown under `By email` by a T4 ruling.
- `Google Docs links are not set up on this copy of Inkcomplete.`, `OneDrive links are not set up on this copy of Inkcomplete.` — plan.
- `Anyone with the link can`, `View`, `Comment`, `Anyone with the link can view.` — plan.
- `Comments stay in the Google Doc. Inkcomplete does not bring them back.` — pre-flight N1.
- `Anyone who has the link can open this copy without signing in, and can pass the link on.` — pre-flight section F 1.
- `Include scene titles`, `Include the cover`, `Include open notes`, `Paper size`, `A4`, `US Letter` — plan / the export's.
- `Note pages, notes, the story bible and the trash are left out.`; with notes `Note pages, the story bible and the trash are left out. Open notes are included as comments.` — the export's (the second **invented**, above).
- `This shares a copy of the text as it is now. Changes you make later are not sent until you choose “Update the shared copy”.` — plan.
- `This shares a copy of the text as it is now. Changes you make later are not in it.` — **invented** (email).
- `Share`, `Cancel`, `Making the Word copy…` — plan.
- `There is nothing to share yet.`, `Could not make the Word copy.` — **invented**.

### The Share dialog: by email

- `The copy is ready.`, `Send it…` — pre-flight F9.
- `Shared “<title>”.`, `Done` — plan.
- `Send it by email`, `Your browser cannot attach the file to an email by itself. The file “<file name>” has been downloaded. Choose “Write the email”, then attach the file to it yourself.`, `Write the email`, `Download again` — plan.
- The mail: subject the title; body `I am sending you “<title>” as a Word document. It is attached to this email.` — plan.
- `This copy could not be added to the list of what you have shared from this book.` — **invented**.

### The Share dialog: a link

- `Uploading to your Google Drive…`, `Uploading to your OneDrive…`, `Making the link…` — plan.
- `Shared as a Google Doc`, `Shared as a OneDrive link`, `Link`, `Copy link`, `Copied.`, `Open` — plan.
- `Anyone who has this link can view this copy.`, `Anyone who has this link can view and comment on this copy.` — plan.
- `It is kept in your Google Drive, in Inkcomplete › Shared copies.` — plan; `It is kept in your OneDrive, in Inkcomplete’s own folder in Apps, in Shared copies.` — pre-flight F21.
- `Includes your open notes` — pre-flight F24.
- `See everything you have shared` — plan.
- `The link could not be copied for you. It is selected: copy it yourself.` — **invented**.
- `The link may have been made` (heading) — **invented**; with `The copy is in your Google Drive, but the connection was lost before Google said whether the link was made. Treat the link as working: anyone who has it may be able to open this copy.` and its OneDrive twin (`… in your OneDrive, … before Microsoft said …`) — **invented**.
- `This copy could not be added to the list of what you have shared from this book, so no link was made.` — **invented** (T5 I1).
- `The copy is in your Drive, not shared.`, `The copy is in your OneDrive, not shared.` — the plan's phrase; used as a suffix to another error — **invented** use.

### The Share dialog: the OneDrive hand-over (F1.3)

- `The copy is in your OneDrive` (heading); `Microsoft does not let Inkcomplete make a sharing link with the access it has, and Inkcomplete will not ask for access to all your files. Open the copy in OneDrive and choose Share there.`; `Open in OneDrive`; `Done` — pre-flight F1.3.
- `Inkcomplete cannot see or remove a link you make in OneDrive. If you make one, remove it there.` — **invented** (T6 review M6: `does not look for or remove` would be true either way; for the owner).

### Errors from Google and OneDrive

- `Google did not allow a link that anyone can open. If this is a work or school account, your organisation may have turned such links off. The copy is in your Drive, not shared.` and the Microsoft twin (`Microsoft did not allow … The copy is in your OneDrive, not shared.`) — plan (Microsoft's twin by T6).
- `Your Google Drive is full.`, `Your OneDrive is full.` — plan.
- `This copy is too large for Google Docs. Share one chapter at a time, or share by email.`; `Google could not turn this copy into a Google Doc.` before it; `This copy is too large for OneDrive. Share one chapter at a time, or share by email.` — pre-flight F18.
- `Inkcomplete cannot find this shared copy in the Google Drive you are signed in to. It may have been deleted there, or shared from another account.` and the OneDrive twin — plan.
- `The link could not be removed, so it still works. Try again.` — plan.
- `You seem to be offline. Try again when you are back online.` — plan.
- `The link to this copy still works, so the copy was not deleted. Stop sharing it first.` — **invented**.
- `This copy is not shared by a link any more, so nothing was changed.` — **invented**; said only when the copy has no link at all.
- `This copy’s link was changed in Google Docs, so Inkcomplete did not update it. Check its sharing there.` — final review (M4): `Update the shared copy` when Google had to make a new copy and the old copy's link is of a kind the app does not make (made "Editor" in Google Docs).
- `OneDrive made a link to this copy, but Inkcomplete could not read it. Open the copy in OneDrive to see the link or to remove it.` — **invented**.
- `The new copy could not be added to the list of what you have shared from this book, so no link was made for it.` — **invented**.
- `Google Drive refused the request (<code>). Try again.` / `OneDrive refused the request (<code>). Try again.` — **invented**; on the Sharing page without the code: `Google Drive refused the request. Try again.`, `OneDrive refused the request. Try again.` — **invented**.
- `Google Drive sent an answer that could not be read. Try again.`, `OneDrive sent an answer that could not be read. Try again.` — **invented**.
- `Microsoft needs you to sign in again.`, `OneDrive is not answering. Try again later.` — **invented** (Google's twins existed).
- `Microsoft sign-in did not finish. Try again.` — fallback; the app passes the storage screen's sentence — existing.
- `Sharing was cancelled.` — **invented**, never shown (the dialog is closed when it happens).

### The Sharing page

- `Sharing` (foot link), `Shared copies`, `Share…` — pre-flight F2.
- `Everything you have shared from this book. This list is saved in the book, so it is the same on all your devices.`, `You have not shared anything from this book yet.` — plan.
- `The whole book`, `Chapter: <title>`, `Where:` with `Google Docs` / `OneDrive` / `Email` / `Your device’s share menu`, `Anyone with the link can:` with `View` / `View and comment`, `Shared:`, `Last updated:` — plan.
- `Link: not available` — pre-flight F8.
- `Link active`, `Link removed`, `Link removed · copy deleted` — plan.
- `Copy in OneDrive · share it there`, `If you made a link in OneDrive, remove it there.` — pre-flight F1.3.
- `Copy deleted` (a copy handed over, then deleted) — **invented**.
- `Includes your open notes` — pre-flight F24.
- `This chapter is no longer in the book, so the shared copy cannot be updated.` — plan.
- Buttons: `Copy link`, `Open`, `Open in OneDrive`, `Update the shared copy`, `Change to View`, `Change to Comment`, `Stop sharing`, `Delete the copy`, `Remove from this list` — plan.
- Stop question: `Stop sharing “<title>”?`, `The link will stop working for everyone. Anyone who has already opened or downloaded the copy may still have it.`, `Also delete the shared copy from your Google Drive` / `… from your OneDrive`, `Stop sharing`, `Cancel` — plan.
- Delete question: `Delete the shared copy of “<title>”?` — **invented**; `The copy will be moved to your Google Drive trash.` / `The copy will be moved to your OneDrive recycle bin.` — **invented**; `If you made a link in OneDrive, it stops working when the copy is deleted.` — pre-flight F20.
- Remove question (a copy that could not be found): `Remove from this list?`, `Inkcomplete could not find this copy, so it could not check whether the link still works. If it does, removing it here does not stop it.`, `Remove from this list`, `Cancel` — **invented** (controller ruling, T8).
- Results: `Stopped sharing “<title>”. The link no longer works.` — pre-flight F22; `The copy was moved to your Google Drive trash.` / `… to your OneDrive recycle bin.` — plan; `Updated the shared copy of “<title>”. The link is the same.` — plan; `Updated the shared copy of “<title>”, with your open notes as they are now. The link is the same.` — pre-flight F24; `Updated “<title>”, but Google had to make a new copy, so the link has changed. Send the new link to anyone who should still read it. The old link no longer works.` — plan (D16).
- `Updated the copy of “<title>” in your OneDrive.` and `…, with your open notes as they are now.` — **invented** (a copy handed over has no link to be "the same").
- Progress: `Removing the link…`, `Deleting the copy…`, `Changing who can open it…` — **invented**.
- `This list could not be updated to say so.`, `This entry could not be removed from the list. Try again.` — **invented**.
- `Google did not answer, so Inkcomplete cannot tell whether anyone with the link can now comment. Choose “Change to View” or “Change to Comment” to be sure.` (`still` for View) — **invented**.

### The home screen and the zip

- `This book has <n> shared links that still work. Deleting the book does not remove them. To remove them first, choose Cancel, open the book and choose Sharing.` — pre-flight F23; the singular `This book has 1 shared link that still works. Deleting the book does not remove it. To remove it first, choose Cancel, open the book and choose Sharing.` — F23 gave part of it; `To remove it first` is **invented**.
- `Inkcomplete could not check whether this book has shared links that still work. If it has any, deleting the book does not remove them.` — **invented** (final review I1: said instead of the F23 sentence when the book's list of shares could not be read).
- `The backup also holds the list of what you have shared from this book, with the links.` — pre-flight F13.

### Notes in the trash (Procrastinote, `In the trash`)

- `Delete for good`; `Delete this note for good? Its replies go too. It is removed from this device, from your storage, and from your other devices when they next sync. This cannot be undone.`; `Deleted the note for good.`; `Delete all <n> notes in the trash for good…` (two notes or more; for one, the next line but one); `Delete all <n> notes in the trash for good? Their replies go too. They are removed from this device, from your storage, and from your other devices when they next sync. This cannot be undone.` — pre-flight section E.
- Under the question, step 8's sentence about the storage's own bin — existing.
- `Delete the 1 note in the trash for good…` and its question (`Its replies go too. It is removed …`) — **invented**.
- `Deleted <n> notes for good.` — **invented**.
- `Could not delete this note. Try again.`, `Could not delete the notes. Try again.` — **invented**.
- `This note is no longer in the trash, so it was not deleted.`; `Nothing was deleted: the note is no longer in the trash.` / `… the notes are …`; `Deleted the note for good. 1 note is no longer in the trash and was not deleted.` and the plural — **invented** (sync-first ruling).
- `Deleting…` — **invented**.

### In the Word file and the record (not on screen)

- `(The words this note was on have changed.)` — plan (D11); a reply as `<name>, <date>: <text>` or `<date>: <text>` — plan; a comment's author `Note` when no other name applies — pre-flight F25 (for the owner).
- The record's sentence `Shared copy of “<title>” on Google Docs, made on <date>.` (and OneDrive, `as a Word file`) — **invented** form of the plan's example.

## API details to verify by hand

Nothing below was tried against a real account. `developers.google.com` and `learn.microsoft.com` could not be reached; the pre-flight read Google's Drive API definition (its discovery document) and Microsoft's documentation sources on GitHub, which settled the scopes (section C). Everything else is from memory and is checked in `docs/manual-checks.md` §17.

### Google Drive and Google Docs

| # | Detail | Where it matters |
|---|---|---|
| G-1 | The names in `about.maxImportSizes` and `importFormats` (the code tries the Google Doc type, then the Word type, and goes ahead if neither is listed) | The size check before an upload |
| G-2 | 5 MB as the limit of a multipart upload (the code switches to resumable above 5,000,000 bytes) | A book with pictures |
| G-3 | Resumable upload from a browser: the `X-Upload-Content-*` headers; `Location` readable under CORS; `fields` on the first request applying to the final answer; whether the session `PUT` needs or accepts `Authorization`; a repeated `PUT` after a 5xx | Any copy over 5 MB (fails safe: no file) |
| G-4 | Whether `files.update` with Word bytes replaces a Google Doc's content in place, and which status it refuses with (the fallback runs on a plain 400 or 403) | Every `Update the shared copy`: same link, or a new one (D16) |
| G-5 | The anyone-permission's id is `anyoneWithLink` (the code does not depend on it) | — |
| G-6 | The 403 reason when an organisation forbids anyone-links (any plain 403 at that step says "not allowed") | Work and school accounts |
| G-7 | `storageQuotaExceeded` as the reason for a full Drive | `Your Google Drive is full.` |
| G-8 | `appProperties has { key=… and value=… }` in `q` under `drive.file` (the copies folder, and `stop` finding every marked copy) | Every share and every stop |
| G-9 | A client-made id is refused for a Google Doc (the code never sends one) | — |
| G-10 | `webViewLink`'s host and form (a link off the list is replaced with `https://docs.google.com/document/d/<id>/edit`) | The link shown |
| G-11 | CORS for `DELETE`, `PUT` and `PATCH` with `Authorization` from the browser | Stop, update, resumable upload |
| G-12 | Word comments survive the import as Google Docs comments (plan G11) | `Include open notes` with a Google Docs link |
| G-13 | 404 rather than 403 for a file of another account under `drive.file` (a 403 shows "refused" instead of "cannot find"; never "stopped") | Stop and delete on a stale record |
| G-14 | A trashed file's permissions can still be listed and deleted | Stop on a copy already in the trash |
| G-15 | `drive.file` covers every call above for files and folders the app created (pre-flight section C: confirmed in the API definition) | — |

### OneDrive (Microsoft Graph)

| # | Detail | Where it matters |
|---|---|---|
| M-1 | **Whether `POST /me/drive/items/{id}/createLink` succeeds with only `Files.ReadWrite.AppFolder`**, on a personal and on a work or school account | Which screen every OneDrive writer sees |
| M-2 | If refused: the status and `error.code` (assumed 403 `accessDenied`, or 401; any other 403 code but `invalidRequest` / `notAllowed` also hands over) | Hand-over or the organisation sentence |
| M-3 | The code when an organisation forbids anonymous links (assumed a 403 `invalidRequest` or `notAllowed`) | Work and school accounts |
| M-4 | Body `{"type":"view","scope":"anonymous"}` accepted on a personal OneDrive; the answer `{id, link:{webUrl, scope}}`; 201 new, 200 existing | The link |
| M-5 | Hosts of `link.webUrl` and of an item's `webUrl` (assumed `1drv.ms`, `onedrive.live.com`, `*.sharepoint.com`) | The link shown; `Open in OneDrive` |
| M-6 | `GET /items/{id}/permissions` and `DELETE /items/{id}/permissions/{pid}` allowed with the app-folder permission; whether a link the writer made in OneDrive is listed to the app | Stop sharing (if not allowed, a stop always fails, truthfully) |
| M-7 | `inheritedFrom` on inherited permissions; `link.scope === 'anonymous'` for anyone-links (an unknown shape is counted as open) | Stop sharing |
| M-8 | `GET /me/drive/special/approot`'s id is stable, and a child's `parentReference.id` equals it | The ownership check (if not, every copy is "cannot find") |
| M-9 | `…:/name:/content?@microsoft.graph.conflictBehavior=rename` on a simple upload | Upload up to 4 MiB |
| M-10 | `createUploadSession` with `rename` / `replace`; parts of 3,200 KiB; the last part answers 200 or 201 with the item; the upload address is sent no `Authorization` | Upload over 4 MiB |
| M-11 | Whether a real upload address carries `key=` or `access_token=` in its query (now allowed for an anonymous request) | Upload over 4 MiB |
| M-12 | `POST {root}/children` with `conflictBehavior: fail` answers 409 for a taken name; `GET {root}:/{name}` is case-insensitive | The copies folder and each record's folder |
| M-13 | `$select` with `folder`, `file`, `parentReference`, `webUrl` on items addressed by id and by path | The ownership check |
| M-14 | Deleting an item ends its sharing links, and a deleted item goes to the recycle bin | `Delete the copy` on a copy handed over |
| M-15 | Replacing content with `PUT /items/{id}/content` keeps the item id and its links | `Update the shared copy` |
| M-16 | 507 / `quotaLimitReached` for a full drive; 413 for too large; 250 MB at most | Errors |
| M-17 | A `1drv.ms` link to a `.docx` opens for a reader who is not signed in | The link works |
| M-18 | `folder.childCount` on a folder read by id with `$select=id,folder` (if absent, the record's empty folder is simply left) | `Delete the copy` |

### Word, and the browsers

| # | Detail | Where it matters |
|---|---|---|
| W-1 | Word and Google Docs open a file whose comments have no `CommentText` / `CommentReference` styles and a relationship id that is not numeric (`rIdComments`) | `Include open notes` |
| W-2 | Ranges that overlap without nesting (two notes on overlapping words) open in Word without a repair prompt | `Include open notes` |
| W-3 | `navigator.canShare({ files })` is false for a `.docx` in Chrome and Edge on a computer, true in Safari and Chrome on Android (plan W1) | Sharing by email |
| W-4 | Safari allows `navigator.share` in the click on `Send it…` after an awaited build (F9) | Sharing by email on an iPhone |
| W-5 | A `mailto:` link cannot carry an attachment; the body stays short (plan W2) | Sharing by email |

## Done alongside this step

Two owner requests were built on `main` while this step was under way; each has its own record, and nothing of them is repeated here:

- **Sign out in this tab** (the Google Drive and OneDrive cards): `docs/superpowers/decisions/2026-12-09-sign-out-in-this-tab.md` (commit `d3d3348`, made on 8 December 2026 on `main` and merged into this branch in `0c1d871`; the record's file name and heading carry 9 December, the date it was written for, and are left as `main` has them).
- **The sign-in box on the storage screen, one short line with Read more**: commit `5904201` ("Storage screen: the sign-in box is one short line, with Read more"); it has no decisions note of its own.

## Owed to the documents task (T9)

- README (and the About page built from it): "unless you share a copy", the sharing paragraph, "Send your book to someone"; "What's next" per Q5.
- SECURITY.md: the cloud-storage bullet gains "including the copies you share and their links"; the shared-link bullet; the closing sentence of "What Inkcomplete does not protect against"; the stale "Sign-in is kept in memory only" bullet corrected. **No sentence about a wider OneDrive permission** (F1).
- `public/privacy.html` and `OWNERSHIP_STATEMENT` (word for word): the new lead of F27; a `Sharing` section after the S3 one, its OneDrive bullet per F1; F13 (the zip), F16 (the hosts), F17 (both Google permissions), F22 (shared folders); "Last changed".
- FEATURES row 11 to "Available now" (novels; `Notes in the trash can be deleted for good.`), "Planned" per Q5.
- MANUAL `## 51. Sharing a chapter or the book`, `## 52. Shared copies` with the exact on-screen words above, paragraphs in §35 (notes: delete for good; `Include open notes`) and §37 (Word export), rows in §30, the known limits above in §31; no `##` renamed; what the record-id folders in OneDrive are; what "cannot find" and `Remove from this list?` mean.
- Screenshots of the Share dialog, the Sharing page and the notes trash.
