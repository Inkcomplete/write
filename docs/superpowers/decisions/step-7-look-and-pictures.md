# Step 7 (how the page looks, and pictures): decisions made while building

Step 7 added the look settings (typeface, text size, line spacing, page width, and light or dark), pictures in scenes, note pages and story bible entries, a cover, a Pictures page, and pictures in the book zip, the Word export, the Markdown export and the sync to Google Drive, OneDrive, S3 and a folder. Many choices were made on the owner's behalf while the owner was away; each is listed here in plain words, with what it costs if it is wrong. Any of them can be overruled later.

## The owner's own decisions

- **Source Serif 4 and OpenDyslexic stay**, as @fontsource packages them, with their licence notices corrected, although both reserve their names under the SIL Open Font License (owner, 7 December 2026). Cost if wrong: a typeface may have to be dropped later; that is a one-line removal from the list plus its folder.
- **Light or dark is chosen per device**, in Settings → How the page looks: "Same as this device" (the default, the app as it always was), "Light" or "Dark". It is kept in this browser only and never synced, because a phone at night and a desk screen differ (owner confirmed, 7 December 2026). Cost if wrong: if the owner wants it synced, it is a small change.
- **Export and Import live only in the Write view's left column** (from step 6b, kept in step 7; the Pictures link and the cover sit just above them).
- **The scene card is editable on the corkboard and in Write.** On Make a Scene, opening a card opens the same Scene card editor in place (a full-screen sheet on a phone), with "Open in Write" beside it; Write's Scene card stays editable too, one component and one source of truth (owner confirmed, 7 December 2026).
- **The beat template names stay**, "Save the Cat" included, with an "About the beats" button (an "i" in a ring) beside the Beat template chooser on Plotris. It explains where each template comes from and each beat in one sentence written in our own words, never copied from the books.
- **The progress module is named Wordict**, shown as "Wordict · progress", although an iPhone word game of that name exists (and a US trademark for game software). It is used from step 10 on; nothing in step 7 shows it.
- **The screenplay stays visible** (step 7 adds nothing for screenplays beyond what comes free: Courier Prime on the script page).
- **Speed rules** (7 December 2026): each task runs only the tests near its change; the full suites run once per step before the merge. MANUAL, FEATURES, README and their screenshots are written in batches every two or three steps (step 7's go into the batch at the end of step 8).
- **The personal OneDrive link fix is confirmed working** by the owner on 7 December 2026.

## Owner defaults (adopted without asking, from the pre-flight check)

- **G1. Pictures are write-once.** A picture is never replaced in place: to change one, add the new picture and remove the old. There is no Replace and no picture conflict screen. Cost: swapping a picture used in many places means inserting it again in each place; a later Replace would be "add, then rewrite the references".
- **G2. Stored formats are JPEG and PNG only.** WebP, GIF (first frame), HEIC (where the browser can read it) and AVIF are accepted and stored as JPEG; never WebP or SVG. Cost: files somewhat larger than WebP would be.
- **G3. The look is the same on every device.** Typeface, size, spacing and width are synced settings. Cost: a size chosen at a desk also applies on a phone; changing it there changes both.
- **G4. The usual look is exactly the page as it was:** 18 px, line spacing 1.7, a 620 px column. "Normal" spacing is 1.7, not the plan's 1.6.
- **G5. Every typeface is downloaded with the app** (about 1.5 MB, once) so all work offline. Cost: a larger first download, also for writers who never change the typeface.
- **G6. IBM Plex Sans becomes the interface's typeface for everyone**, and Literata, named before but seen by few, now really loads for the text. Cost: the whole app looks slightly different after the update, with the usual look too. To undo: do not declare those `@font-face` rules.
- **G7. The book format number stays 1.** A device still on an older version shows picture lines as text, keeps them, and neither syncs nor zips the pictures. Cost: that device is not told to update.
- **G8. The Markdown export with pictures is a zip** of `book.md` and `images/`. It cannot be imported back with its pictures; the book zip is the way to move a book with its pictures.
- **G9. New sentences on screen** (wording only; see the list below).
- **G10. Move to trash works for pictures, but there is no way back on screen until step 8.** Cost: a picture trashed by mistake must be recovered until then by taking its file from a zip export or the storage's `trash` folder and adding it again as a new picture (see Known limits).
- **G11. Screenplays get only Courier Prime for free.** No typeface in the screenplay PDF, no pictures in script scenes. Cost: a script in another alphabet still prints `?` in the PDF.
- **G12. Limits:** at most 4,000,000 bytes per picture after scaling, 150 MB of pictures per book, 40 megapixels and 60 MB per file brought in. Cost: a book with very many pictures hits the limit; raising it needs a zip built bit by bit instead of all at once.
- **G13. What Claude gets for a picture:** `[picture: <description>]`, or `[picture]` without one; never the picture, its caption, its file name or path. Cost: Claude does not see captions. A device or tab still on an older version sends the picture's line as written (see Known limits).
- **G14. Pictures lives in the left column under Sideworld** and opens in the main pane. Cost: one more row in an already long left column.
- **G15. The cover shows as a thumbnail at the start of the book's row on the home screen**; rows without a cover are unchanged. Cost: no large "bookshelf" look.
- **G16. "Double" spacing adds a first-line indent** (1.5em, no gap between paragraphs), unlike the plan's wording.
- **G17. No conflict screen for pictures.** A picture changed in two places outside the app keeps both, with one sentence. Cost: the writer is not asked which to keep; both stay until one is trashed.

## Rulings taken by the controller while building

- **All pre-flight rulings F1–F44 and owner defaults G1–G17 adopted as written**, the owner being away. Cost: any of them can be overruled later; each is listed above or in the pre-flight file.
- **Task order** 1 → 2a → 2b → 3a → 3b → 4+5 → 8 → 6 → 9a → 9b; the plan's Task 7 (picture conflicts) dissolved, because write-once pictures cannot conflict in the app.
- **The typographic apostrophe** (’) in new sentences, as in every existing sentence.
- **The 150 MB limit counts the pictures in the trash too**, so a book's zip always fits the import limit. Cost: a writer who trashes many pictures hits the limit until step 8 can empty the trash. The sentence says so: "This book’s pictures have reached 150 MB, the trash included. No more can be added for now."
- **The list of pictures is mended carefully:** an entry is removed only when its file is in `images/` on neither side and in `trash/` on one; an entry whose file is nowhere is kept and shown as a missing picture. The pre-flight wording would have deleted entries whose bytes were still on their way. Cost: such an entry lingers until the writer trashes it.
- **Fixes that touch the writer's text were made at once, not in the final wave:** inserting a picture no longer deletes selected text (it goes after the selection); Cancel while a picture is being stored inserts nothing; a damaged picture can never stop a scene from saving; a sync pass no longer rebuilds every picture shown (the text no longer jumps).
- **The export result line** may say "<n> picture(s) not in the book were left out." (new, accepted; for a line naming a picture that is neither in the list nor on this device, such as one from an imported Markdown file), besides "<n> picture(s) not on this device yet were left out." With one picture both read "1 picture … was left out".
- **Word export part names:** pictures are named `word/media/image1.jpg`, `image2.png` … in the order they appear, so no picture id is in the exported file (final fix wave).
- **Opening Word files in Word** could not be done here (LibreOffice and mammoth only); the checks are in `docs/manual-checks.md` section 12.

## New sentences on screen (G9, and those added while building)

From the pre-flight: "This picture is too large to store, even scaled down." · "A picture was changed in two places. Both are kept in Pictures." · "<n> picture(s) not on this device yet were left out." · "This picture is not in the book." · and the 150 MB sentence, reworded as above.

Added while building, accepted as owner defaults:

- In the Insert picture and Edit description dialogs: "Describe the picture, or tick “This picture is decoration only”." · "Choose a file or a picture in this book." · "Could not add the picture. Try again." · "Getting the picture ready…" · "Save" (Edit description) · "A picture with no description" (the name of a thumbnail with no description).
- On a picture in the text: "Could not move this picture to the trash." · "The copy of this picture in your storage is too large to use. It is left as it is." · "The copy of this picture in your storage is not a picture Inkcomplete can use. It is left as it is." · "This picture could not be copied to or from your storage. It will be tried again." Offline and sign-in problems show nothing on the picture: the save status already says it.
- On the storage screen: "1 picture could not be copied to or from your storage yet. The picture itself says why." / "<n> pictures could not be copied to or from your storage yet. Each picture says why."
- On the Pictures page: "Needs a description" · "Picture with no description yet" (its name for a screen reader) · "Stop using as cover". A cover chosen from a file is described "Cover of <title>".
- Also on the Pictures page: "Move this picture to the trash?" (Move to trash on a picture used nowhere) · "Added 1 picture." / "Added <n> pictures." · "Adding pictures…" · "Not used in any scene, note page or entry yet." (Where it is used, for a picture used nowhere) · "Could not change the picture. Try again." · "This changes the description in Pictures only. Scenes keep the description they were given." · in Where it is used, an entry with no title is "Untitled entry" (a scene with none, "Untitled scene", as elsewhere).
- In the cover picker: "Cover" (the dialog's heading) · "No cover" · "Could not change the cover. Try again." · and the Write column's cover button is named "Cover of <title>. Change the cover".
- Added in the final fix wave: "This scene is not here any more." (in the corkboard's Scene card, when its scene was moved to the trash by a sync or cannot be found while the card is open) · "The zip holds the book’s text but not its pictures: they could not be read on this device." (Export → Book as a zip file, when this browser's picture storage cannot be read) · "This picture is no longer in the text, so nothing was changed." (Edit description saved for a picture taken out of the text while the dialog was open).
- In the export result line: "<n> picture(s) not in the book were left out."
- In Settings: "Light or dark", "Same as this device", "Light", "Dark", "Kept on this device only."
- On Plotris: "About the beats", and the explanations of the beats.
- On Make a Scene: "Scene card", "Open in Write", "Close".

## Decisions taken by the implementers

- **Pictures added on the Pictures page have no description yet**; they show "Needs a description". Inserting a picture into a text still requires a description (or "decoration only"). A description made only of spaces, line breaks or invisible characters counts as empty.
- **"Use as cover" on a picture not in the list** adds its entry first.
- **On a picture shown as a placeholder**, Move to trash is offered only when the picture is in the list or on this device.
- **On the home screen** the cover image sits beside the link, not inside it; clicking the image still opens the book. As F10 ruled, the image is named by the book's title, so a screen reader reads the name twice, once for the image and once for the link (final review M7: an earlier version of this line said otherwise). A hand check is listed.
- **The page around the text widens with the look:** the scene gets a width variable only when a look is chosen; a story bible entry is never narrower than before.
- **A paragraph right after a picture has no first-line indent** in the Word export, as after a heading.
- **The `Aa` button is named "Aa, how the page looks"** (its visible text first, so a voice-control user can say "click Aa"); the popover it opens is still called "How the page looks", and it closes when Tab takes focus out of it (final fix wave).
- **The Scene card and About the beats dialogs** have Close at the top right; a dialog taller than the window scrolls inside, with its heading and Close always in sight (final fix wave).
- **The Markdown export escapes round brackets in a picture's description too**, so Markdown readers show the whole description; the app reads the line back unchanged (final fix wave).

## Known limits, accepted

- **An older editor can turn a typed `\![…](images/…)` paragraph into a real picture line.** A device still on the version before step 7 drops the backslash when it saves the scene, and the paragraph then reads as a picture on an up-to-date device. Only text typed in exactly that shape is affected.
- **A trashed picture has no way back on screen until step 8**, and at the 150 MB limit moving pictures to the trash frees nothing until step 8 can empty it.
- **The Markdown export with pictures is a zip that cannot be imported back with its pictures** (G8). Importing its `book.md` alone keeps the picture lines; they show "This picture is not in the book."
- **An older version sends the picture's line to Claude as it is written** (final review I4): a device or open tab still on the version before step 7 does not know pictures, so Claude gets the description, the caption and the picture's file name inside the book (never the picture itself). The privacy page says so; reload Inkcomplete on every device after the update.
- **What Claude gets for a picture** is only `[picture: <description>]` (G13). A path typed in a sentence is the writer's own text and is sent as typed; a whole line typed in the exact shape of a picture line is taken for a picture and sent as `[picture: …]` (in a screenplay too, see below).
- **Location and camera details are removed from pictures brought in through the app.** A picture file put straight into the book's `images` folder in the storage under the app's own naming is taken as it is, with whatever it holds, and the Word and Markdown exports copy each picture's bytes as stored (export review M4). The privacy page says so.
- **The whole export is built in memory** (export review M5): every picture is read, then copied into the package. At the 150 MB limit a phone browser may run out of memory, and the writer sees only "Could not export …". Fixing it needs a zip built bit by bit, as for G12.
- **The browser writes its own colour profile into stored JPEGs** (Chrome adds a standard one); the camera's own profile is not kept. Colours on a wide-colour screen may differ slightly. A hand check is listed.
- **An older version in another tab that deletes a book** leaves that book's pictures in the browser's picture storage (that version does not know it). No sweep was added, because it would race with a zip being opened.
- **A zip picture over 4,000,000 bytes, or whose bytes are not what its extension says, is skipped on import without a word** (final review M5: accepted). The app never writes such a zip (every way in refuses more than 4,000,000 bytes), so only a zip made or changed by hand is affected. The text and the picture's line are kept; the line shows "Picture not on this device yet.", which in a book not kept in a storage is not quite true. If an import summary is ever added, it counts the pictures skipped.
- **A picture the storage refuses keeps the save status at "Saving…"** (3b M7); the storage screen says why. The text itself is saved and synced.
- **A picture moved to the trash on another device while this device downloads it comes back with an empty description** in the book's list (3b M1); the writer can describe it again on the Pictures page.
- **A trashed picture is recovered by adding the file again** (3b M8), as a new picture, from a zip export or from the storage's `trash` folder. Moving the file back into `images/` in the storage is undone by the next sync.
- **A screenplay line typed in the exact shape of a picture line is sent to Claude as `[picture: …]`** (Task 8 M1): the conversion runs on every text, a script's included. Only a line typed in exactly that shape is affected.
- **When this browser's picture storage cannot be read**, the book zip carries the text alone and says so, a book opens from the storage without its pictures (they follow in a later pass), and deleting a book still deletes it, leaving its pictures in the picture storage until the book is next downloaded under the same id (final fix wave, I5).
- **The slider for text size saves on every step while dragging** (at most 14 settings writes; the sync batches them).
- **An older version joining the settings** keeps unknown setting groups by text order, not by time, so a device still on the old version can bring back an earlier look once; nothing but the look is affected.
- **Word's accessibility check** may flag a picture marked "decoration only" as having no alt text; the file does not mark it as decorative. A hand check is listed.
