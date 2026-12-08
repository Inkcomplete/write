# Step 9 (e-book and print): decisions made while building

Step 9 added **Book details** (title, subtitle, author, language, copyright notice, dedication, about the author, publisher and ISBN, kept in the book), the **e-book** (`E-book (.epub)` in a novel's Export menu, with a checklist of what is missing) and the **printed book** (`Printed book (PDF)`: a print view that lays the book out in a real book size and hands it to the browser's own print dialog). The owner was away; every choice below was made on the owner's behalf, each with what it costs if it is wrong. Any of them can be overruled later. The pre-flight file (`.superpowers/sdd/2026-12-05-inkcomplete-ebook-and-print/preflight.md`) has the long form of each F- and G-number.

## How these were decided

- **Every pre-flight ruling (F1–F39, N1–N14) and every owner default (G1–G18) was adopted as written**, the owner being away and the standing instruction being to go on. Cost: each one listed below says its own.
- **Three of them reverse an earlier ruling or bend a standing rule and want the owner's eye first:** G1 (the author lives in the book), G9 (a PDF without page numbers in Firefox and Safari), G10 (letters outside the bundled typefaces print in a typeface of the device). A fourth came up while building: `Start chapters on a right-hand page` is not offered.
- **Task order:** details in the book first (the only task that touches the book's file and the merge), then one model of the book shared by both formats, then the e-book, then the print stylesheet, then the screens, then these tests and notes.
- **No documents in this step** (owner). MANUAL, FEATURES, README, the privacy page and the screenshots for steps 9 and 10 are written together at the end of step 10. The last section of this file lists what step 9 owes them.

## Book details

### Owner defaults and rulings

- **G1. A novel's author, ISBN, copyright notice and the other details live in the book** (`project.json`, under `details`), sync with it, travel in the zip and are never sent to Claude. This **reverses step 6's "the author stays on this device"** for novels: an e-book made on another device needs them too. A screenplay's author is where it was and is not touched. Cost if wrong: a writer's name, ISBN and notice sit in their own storage with the book; undoing it means moving them back to the device.
- **The author remembered for the Word export is offered, never copied.** The first time Book details is opened on a device that remembers an author from the Word export and the book has none, the page says `This device remembers “<name>” from the Word export.` with **Use this name**. Nothing is written until the writer presses it or types. The Word dialog's **Author** starts with the book's author when the device remembers none; a name the device remembers still comes first.
- **G2. Book details is a link in the Write left column** (under the cover and **Pictures**, above **Find and replace**), for novels only, and it is where a book is renamed. A book could not be renamed before. Cost: one more link in the left column; a screenplay still cannot be renamed.
- **Saved as the writer types** (after a short pause, on leaving a field, and on leaving the page). Opening the page writes nothing. An empty field is not stored, so a book whose details were never filled in is byte for byte as before.
- **An empty title is refused** with the existing `Give the book a title first.`; a new title renames the book everywhere (home screen, header, tab title).
- **G13. The language is never guessed into the book.** `Not chosen` until the writer picks one of fourteen languages or types a code under `Other…`. A code is saved only when it looks like a language code; otherwise the field says so and the last good code stays. An export of a book with no language uses the browser's language for that export only, and says which. Cost: a writer who ignores the prompt publishes with the browser's language.
- **An ISBN that does not check out is saved as typed and shown on the copyright page as typed** (it is the writer's text), with `This does not look like an ISBN. Check the digits.` under the field. Only a valid ISBN (13 digits must start 978 or 979) becomes the e-book's second identifier.
- **The heading over the author's text is the writer's** (`Heading`, shown as `About the author` when empty, stored only when changed), because the phrase is gendered in many languages (F16).
- **G7. Devices still on the build before this step.** Such a device keeps `details` when it saves the book, but merges it as one value, not field by field. **The true cost is larger than the pre-flight said** (T1 review): when two devices have changed different details and the older device's copy of `details` differs from what it last synced, then, in one order of syncing, a detail changed on the newer device **can vanish from every device, without a message**, and reloading does not bring it back. Example: the newer device adds the ISBN, the older one (somehow holding a publisher it never synced) merges whole and pushes, and the newer device then reads the ISBN as removed. The ordinary flow makes this rare: an older device has no way to edit details itself, and every sync sets what it last synced to the file it read. It needs a `project.json` restored from history on the older device, or a book with no synced copy recorded. Cost: a detail typed on the new build can be lost if an older build is still syncing the book. Reload every device after the update. A hand check is in `docs/manual-checks.md`.
- **Screenplays get nothing new** (F35): no `details`, no link, no new Export item; the store refuses to rename a screenplay or write a detail into it.
- **Choosing a cover on the Pictures page or with the cover button now updates the loaded book at once** (fixed in this task, found by the e-book test): before, the e-book dialog said `No cover yet.` and did not offer **Include the cover** until the page was reloaded, although the cover was in the book.

## The e-book

### Plan decisions kept

- **D6 / G6. The cover is the cover image and the first page** when **Include the cover** is ticked. Cost: Kindle and some shops put the cover in front themselves, so it can show twice; a per-shop switch is a later option. A hand check looks at it.
- **No fonts inside the e-book** (plan D6, owner rule). The reader chooses the typeface and size; nothing in the e-book sets a typeface, size or colour, so a reader's own settings and night mode work. Cost: the book never looks "designed" in a reader; putting fonts in later means shipping each typeface's licence inside the file.
- **G15. Quotes and dashes are exported as written** (plan D7). A tidy-up tool is a later idea.

### Plan decisions changed

- **G14. The identifier is a UUID made from the book's id** (and from the part's id for one part), not a random one, so the same book always gets the same identifier; a valid ISBN is a second identifier. A book opened from a zip gets a new id and so a new identifier. Cost: shops that want the ISBN as the main identifier read it from their own form anyway.
- **The same book gives the same bytes**, in every time zone: zip times are fixed, and `dcterms:modified` is the book's last change on this device, to the second, in UTC. Two devices can give different dates for the same text, and the same book with other options has the same date and other bytes; both accepted.
- **G4. What starts a chapter** (F4), the same in the e-book and in print: every top-level folder; a chapter, act or part inside a part; a run of scenes not in a folder; and, in a book with no folders and with scene titles on, each titled scene. A section folder stays inside its chapter. Cost: a writer who uses sections as chapters gets them in one file and one contents entry per chapter folder.
- **A chapter title made only of invisible characters** prints as the folder's level word and the chapter's place among all chapters (`Part 1`, `Chapter 2`; `Untitled` for such a book title), so no heading or contents entry is ever empty. These English words go into the writer's book; the number is the place in the book, not the folder's own number (T3 report; may be revisited in the fix wave).
- **G5. Words printed in the book.** The contents heading comes from a 13-language table by the book's language (`Contents`, `Innehåll`, `Inhalt` …; `Contents` for any other); the landmark names a reader's menu may show (`Cover`, `Title page`, `Copyright`, `Dedication`, `Contents`, `Start of the book`) and the accessibility summary are English. Cost: a book in another language gets `Contents`; a wrong table entry is a one-line fix.
- **F18. Front and back pages:** a title page always; a copyright page when there is a notice or an ISBN; a dedication when set; the contents always in the e-book; the author's page when set. Plain text, never Markdown.
- **Scene breaks in the e-book are drawn by the stylesheet** (a centred `* * *` made from an empty rule), as F17 ruled, so a screen reader meets a real break, not three stars. A reader that ignores that part of the stylesheet shows only a gap, or nothing, where the break is; Kindle's conversion and some older Kobo readers may be such readers. **To be revisited** after the hand check (T3 review m2 suggests a short visible rule as a fallback).
- **Pictures** (F11, F13): only the pictures the exported text uses, plus the cover when asked, stored as they are (not compressed again). A picture whose bytes are not on this device is left out whole, and the writer is asked first (`Export anyway` / `Cancel`). A picture marked as decoration gets an empty description and is skipped by screen readers; the checklist says how many there are. `alternativeText` is declared when the cover goes in or at least one picture in the text is described.
- **The Export menu** (F23): `E-book (.epub)` opens the options dialog (`Export as an e-book`); `Printed book (PDF)` goes straight to the print view. The plan's `Exported "<title>" as an e-book.` is dropped for the existing `Exported <n> words to <file>.`
- **F34. One part of the book as a small e-book** works as in the Word export, with its own identifier, the same front pages and the cover offered too (a sample wants its cover).

### Validity

- **G17. The gate is a structural checker, not the official validator.** `src/export/testing/epubCheck.ts` checks what section H of the pre-flight lists (the zip's first entry, the container, the package's metadata, manifest and spine, the contents, the old-reader contents, well-formed XML, links, the accessibility metadata) and is itself tested against broken files. The end-to-end test runs it on the downloaded file and parses every part with the browser's own XML parser. **The official validator (EPUBCheck) was not run**: downloading it from here was refused, and it is never committed. One EPUBCheck run on a real book is a hand check. Cost: a warning only EPUBCheck finds would first be seen in a shop's upload.

### Known limits

- **Memory.** The e-book is built in memory, like the Word export: about twice the pictures' size while it is made, and about twice again while the download is handed over. At the 150 MB picture limit a phone browser may run out of memory (`Could not export the e-book.`). Building the file bit by bit stays on the carry-forward list.
- **Right-to-left books** are not handled (no reading direction is written), as in the Word export.
- **Old e-readers with a small file limit** are not a target: a very long chapter is one file.
- **Shop limits were not checked**: pictures up to 2,400 px a side may pass Apple's limit for books in its shop; a book near 150 MB of pictures may pass Send to Kindle's file limit. Hand checks.

## The printed book

### Plan decisions kept

- **G3 / D1. The PDF is made by the browser's own print dialog** ("Save as PDF"), not by a typesetter in the app. The browser embeds the typeface, justifies, divides words in the book's language and avoids single lines at page tops (Chrome and Edge). Cost: what a browser cannot do, the book cannot have; a typesetter in the app is a large later step.
- **G16 / D2. Book sizes and margins** as in the plan (six sizes; top and bottom 0.75 in; outside 0.6 in, inside 0.8 in). Where a browser cannot tell left pages from right ones, both side margins are 0.7 in, so no page has its narrow margin in the gutter. Cost: a print service with other minimum margins rejects the file; the values are one table.
- **G8. Running heads are on by default** (author on left pages, title on right pages; the title on both with no author), and can be switched off.

### Owner defaults and rulings

- **G9. The PDF is offered in every browser**, with notes under `In this browser` that say what this one cannot do: `This browser cannot print page numbers or running heads. Chrome and Edge can.` (Firefox, Safari), `This browser gives every page the same side margins, so the inner margin is not wider.` (Firefox), `This browser may not set the paper to the book’s size. Choose it yourself in the print dialog, or use Chrome or Edge.` (Safari before 18.2). **Page numbers and running heads come out only in Chrome and Edge (131 or later).** The notes come from asking the browser's own style parser, never from the browser's name. Cost: a writer may send a print service a book without page numbers. The other choice was no button outside Chrome and Edge.
- **G10. Letters the bundled typefaces do not have** (Greek, Cyrillic and every other script beyond Latin and Latin Extended) print in a typeface of the device, which the browser then embeds in the PDF. The view counts them and says so before printing (`<n> characters are not in <typeface> and will print in one of your device’s own typefaces: …`); printing is not refused. Cost: a PDF may carry a typeface the app did not ship, under whatever licence the device's typeface has. The other choices: refuse, or ship more typefaces (size, licences).
- **"Start chapters on a right-hand page" is not offered** (controller ruling). Chrome and Edge accept the rule but do not leave a blank page before a chapter; the option would do nothing in the browsers the view recommends. The rule stays in the stylesheet, harmless. Cost: no right-hand chapter openings until the app lays out pages itself.
- **G12. Typefaces for print:** Literata, Source Serif 4 and EB Garamond, the three bundled serifs with italic and bold. Not the device's typefaces (their licence is unknown), not Courier Prime or IBM Plex Sans (no italic files), not OpenDyslexic. Cost: no large-print or dyslexia-friendly interior; a typeface with italics is one list entry.
- **G11. Print options are remembered per book on this device only** (in the browser, never in the book or Settings), and forgotten with the book. Cost: chosen again on another device.
- **Before printing, the view loads every typeface file the pages need**, the italic of the running heads included (T4 review I1): the running heads exist only on printed pages, so a book with no italic text would otherwise print without page numbers or running heads. If a file cannot be loaded, it says `The typeface could not be loaded. Check your connection and try again.` and does not print. The files come only from the app's own address and work offline.
- **The printed contents carry no links** (T4 review I2): a link in the preview frame would load the app into the frame.
- **On screen the view shows one white sheet of the book's width**, in the chosen typeface and size; page breaks happen only when printing, and a caption says so. There is no page count. At 760 px and below the options sit above the sheet, the sheet is scaled to fit (no sideways scroll), and a line says a computer is better.
- **The cover is not printed**; the footer says a print service asks for a separate cover file, which the app does not make yet.
- **Rulings from the print stylesheet task** (T4 report): `missingFromFace` takes the typeface (Source Serif 4 covers four more currency signs); the document is built a chapter at a time with a pause between, so a long book does not freeze the page; changing **Include scene titles** rebuilds the book without reading it again; the margin boxes are 2 pt smaller, italic, in the chosen face with a generic serif after it; the title and copyright pages are at least a page tall, so the publisher and the notice sit at the foot; a picture is at most 85% of the text block's height, leaving room for its caption; the language rule (a malformed code gives way to the browser's) lives in the one book model, so the e-book and print always agree.

### Known limits

- **Front pages are counted:** title, copyright, dedication and contents pages carry no number or head, but the first chapter may open on page 5.
- **A chapter's first page, and every page, carries the running head and the number**; a browser cannot leave them off a chapter opening.
- **No page numbers in the printed contents** (plan D4).
- **A plain scene break at the foot or head of a page cannot be seen** (a blank line), the usual typesetting problem (T4 review m4).
- **Chrome rounds sizes in millimetres to whole screen pixels**: A5 comes out 420 × 594.96 pt instead of 419.53 × 595.28 (about half a point; B-format likewise).
- **Firefox has no widow or orphan control**, so single lines can sit at page tops there.
- **Words are not divided** where the browser has no dictionary for the book's language (Chrome: Finnish, Polish, Turkish, Catalan, Icelandic), or when no language is chosen and the browser's is used instead.
- **The print view does not always follow a text edit made elsewhere until it is opened again**: it reads the book again when the binder, the book's details, a scene's card or word count, or the pictures change, but an edit that leaves all of those as they were (one word replaced by another, arriving by a sync) shows only after leaving the view and coming back.
- **Right-to-left books** are not handled; mirrored margins assume left-to-right.

## Testing

- **The PDF is made the way F9 rules, not by pressing Print.** A test cannot press "Save as PDF" in a print dialog, and Playwright's `page.pdf()` prints a page, not a frame. So the test takes the frame's whole document, loads it into a second page at the app's own address (so the typeface files load), loads the same typeface files the view loads before printing, and asks Chromium for the PDF. The view's own loading of those files is checked separately on the frame: before **Print or save as PDF** the italic is not loaded, after it is.
- **The PDF is read without a PDF library** (`e2e/helpers/pdf.ts`, about 150 lines, using only Node's own zlib). Chromium writes the PDF's structure as plain text and only the page contents compressed, so the test reads each page's size, the embedded typefaces' names, whether links are present, and each page's lines of text (through each typeface's own table of letters). It asserts: the size within 1 pt for 5.5 × 8.5 in and A5; only the chosen typeface (Literata, then EB Garamond), regular and italic, embedded; a title page with no number or head; on a book with no italic text, the author or title and the page number on every chapter page; each chapter on a page of its own, one page more for one chapter more; no link in the PDF. The reader understands Chromium's PDFs only, and throws on anything else rather than guess.
- **Not tested end to end:** right-hand chapters (not offered); Firefox and Safari (hand checks); the real print dialog; the EPUB in a real reader or the official validator (hand checks); hyphenation (the test browser may have no dictionaries).
- **The e-book test checks the downloaded file itself** against section H with the browser's own XML parser, then runs the structural checker on it with jsdom (already a development dependency) as its parser; two exports are compared byte for byte; the book's stored rows are compared before and after; every request during the exports is recorded and none leaves the app's address.

## New sentences on screen

From the pre-flight (section F), used verbatim, including the Kindle sentence (`Amazon Kindle accepts EPUB files when you upload a book for sale. To read it on your own Kindle, use Send to Kindle.`) and the three browser notes, each with a hand check against the real service or browser. The sentences below were **invented while building**; the owner may want to reword them.

Accepted by the controller (listed in `task-5-report.md`):

- `Could not read the book to print it. Try again.` (the print view, when the book cannot be read)

Wording choices made while building:

- `Heading` stands alone as the label under `About the author`.
- Numbers in the decoration line are written with a comma for thousands (`1,234 pictures are marked as decoration only. …`).
- The checklist's tick or dash is drawn beside each line; the words alone carry the meaning.

Printed inside the writer's book (invented in the e-book task, for titles that cannot be shown at all):

- `Part <n>`, `Chapter <n>` and, for a book title made only of invisible characters, `Untitled`.

## Owed to the step 10 documents batch

Pre-flight section K, in full, plus two items. MANUAL `##` headings are never renamed; new sections go after the last one; every sentence is checked against the built app by step 10's final review.

- **FEATURES:** row 9 from "Planned" to "Available now" in plain words (an e-book with cover, contents and details; a typeset interior through the browser's print dialog, best in Chrome or Edge); under "Not planned" or "Planned": a print cover with spine, a typesetter in the app, fonts inside the e-book, right-to-left books, e-book and print for screenplays.
- **MANUAL, new section `Book details`:** each field and what it is used for, renaming the book, the language and why it matters, that details sync with the book, the author suggestion from the Word export, that `Heading` is stored only when it differs from `About the author`.
- **MANUAL, new section `Make an e-book`:** the dialog, the checklist, what goes in and what is left out, pictures and descriptions, one part as a sample, opening it in Apple Books, Kobo and on a Kindle, the Kindle sentence, EPUBCheck in one sentence.
- **MANUAL, new section `Print your book or save it as a PDF`:** sizes, typefaces, the options, the three steps, which browser does what (the pre-flight's browser table in plain words), that printed contents have no links, what a print service still needs, the cover file.
- **MANUAL, "If something looks wrong" rows:** the PDF has no page numbers; the PDF came out on A4 or Letter; a browser's own header and footer are on the pages; words are not divided at line ends (language not chosen, or no dictionary for it in this browser); some letters look different in the PDF; the cover shows twice on a Kindle; a picture is missing from the e-book (not on this device yet).
- **MANUAL, "Known limits" rows:** chapter openers and blank pages carry the running head; front pages are counted in the numbering; no page numbers in a printed contents; the e-book is built in memory; older builds and details (G7, with its true cost above); a book opened from a zip gets a new e-book identifier; right-to-left books.
- **README:** "Publish your book" under "Get going" (e-book; printed book; that a cover file is separate); one sentence in "Your books are yours" (both are made in the browser, nothing is uploaded; details are in the book and never sent to Claude); "What's next" updated.
- **`public/privacy.html`:** book details are stored with the book in the writer's own storage; the e-book and the PDF are made on the device; print options are remembered in this browser only.
- **Screenshots:** Book details; the e-book dialog with its checklist; the print view at 1280 px in light and dark; a printed chapter opening and a page spread.
- **Font credits:** the manual's page on print names the three typefaces and their licence, as step 7's batch does for the look.
- **Claims to re-check on the day:** the Kindle sentence; the browser versions (Chrome and Edge 131, Safari 18.2, Firefox).
- **MANUAL quotes the old Trash-page sentence** near its Trash section (`docs/MANUAL.md`, about line 1189): "Another device restored these or deleted them for good. This device kept their text." The screen now says "Another device deleted these for good. This device kept their text."
- **The hotfix of 8 December** (an open tab looks for a new version, the version line in Settings, **Sign in to OneDrive again**) is already documented (`docs/superpowers/decisions/hotfix-2026-12-08-app-update.md`, MANUAL updated with it); nothing more is owed for it.
