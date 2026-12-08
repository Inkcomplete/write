# Inkcomplete

*Every book starts unfinished.*

## May I ask a favor?

Inkcomplete does not track you or how you use it, in any way. So I have no idea whether anyone other than me is using it.

If you are, please **star this repository** (the ☆ Star button at the top of the page). It is the only way I can tell.

And if you would like to say hello, [there is a thread for that](https://github.com/Inkcomplete/write/discussions/1).

## Why this exists

I wanted to write a book. I tried Word. I tried Google Docs. I even paid for Scrivener. Nothing got written.

So, to procrastinate properly, I built my own writing tool instead.

I'm sure the writing will get done as soon as the tool is perfected.

[Read more about why I did this](docs/backstory.md)

*Claude built most of this... Claude built himself in too. If you don't write, Claude might.*

![Inkcomplete's writing view: the four views as large tabs across the top, the binder of chapters, scenes and the story bible on the left, a scene in the middle with Aa, Insert picture and Add a note above its text, and the scene card with its status, complete mark and labels on the right, beside the Assistant and History tabs](docs/screenshots/write.png)

![A scene with a picture: a red and white lighthouse on a rock at dusk, set between two paragraphs, with its caption under it](docs/screenshots/picture.png)

![How the page looks: the window that opens from Aa above the text, with Typeface, Text size, Line spacing, Page width and Back to the usual look](docs/screenshots/look.png)

![The Pictures page: three pictures with their descriptions, the cover marked Cover, and Add pictures with the line that location and camera details are removed](docs/screenshots/pictures.png)

![The History tab beside a scene: two earlier versions, one kept while writing and one before find and replace, and an earlier version open with what changed since then marked, and Restore this version, Copy the text and Close](docs/screenshots/history.png)

![The Trash screen: a story bible entry, a scene and a picture in the trash, each with when it was moved there, its size, and View, Restore and Delete for good, with Empty the trash above them](docs/screenshots/trash.png)

![Find and replace: "lamp" found 3 times in 3 scenes, each match shown with the words around it, with Open, Replace and Replace in this scene, and the Match case, Whole words only, Note pages too and Sideworld (story bible) too boxes above](docs/screenshots/find.png)

![Inkcomplete's script editor in the dark look: a short scene with a scene heading, action, a character, a parenthetical and dialogue, the binder on the left, and the Line type choices beside it](docs/screenshots/screenplay.png)

![Make a Scene, the corkboard: a card for each scene, grouped by chapter, with its number, status, synopsis, labels and complete marks](docs/screenshots/corkboard.png)

![Plotris, the plot grid: scenes down the side, plot lines across the top, a beat for each scene, shaded cells where a thread goes quiet, and the "Noticed" notes under the grid](docs/screenshots/plot-grid.png)

![Notes beside the text: two passages of a scene highlighted, each with its post-it note in a column beside the text, one open with its Reply, Resolve, Edit, Colour, Attach to…, Move to trash and Go to text buttons](docs/screenshots/notes.png)

![Procrastinote, the notes page: a loose note, then the notes on a scene, each post-it saying what it is on, with the Show, On, Label and Search notes filters above them](docs/screenshots/procrastinote.png)

![The Inkcomplete home screen: three books listed first, one with its cover, then Start a new book with the choice between a novel and a screenplay, and the Manual in the top right corner](docs/screenshots/books.png)

![Importing a Markdown manuscript into a book: Find and replace, Export, Import a manuscript and Trash in the binder under the story bible and the cover, with the import result shown under them](docs/screenshots/import-export.png)

![Export as a Word document: the dialog with What to export set to The whole book, Include scene titles, the paper size A4 or US Letter, the author's name, Include the cover, and the note that note pages, notes, the story bible and the trash are left out](docs/screenshots/export.png)

![Connect S3-compatible storage: the form with the endpoint, region, bucket, folder in the bucket, the path-style box, the access key ID, the secret access key shown as dots, and the passphrase, filled in with Amazon's documentation example key](docs/screenshots/s3-storage.png)

## What it is

Inkcomplete is a free, open-source writing studio that runs in your browser. Every book is kept in the browser's own storage on your device, so it works offline once it has loaded once. You can also keep a book in your own storage: a folder on your computer, your Google Drive, your OneDrive, or S3-compatible storage of your own. Inkcomplete then keeps that copy up to date as you write, so you can open the book on another device and carry on. If the same scene was changed on two devices, Inkcomplete shows you both versions and lets you choose, and the version you do not choose is kept in the book's trash rather than thrown away (also when you keep a scene removed: the other device's version is kept in the trash, titled "… (other device)").

Inkcomplete also helps you plan. Sideworld (the story bible) keeps your characters, places, notes and research beside the book. Make a Scene (the corkboard) shows a card for every scene, chapter by chapter, and moving a card moves the scene. Plotris (the plot grid) lines your scenes up against the threads of your story and points out where a thread goes quiet. Labels such as "Needs review", a complete mark, sections inside chapters and note pages that are not part of the book keep the rest in order. Procrastinote (notes) lets you stick a post-it note on almost anything, and lists them all on one page.

You can choose how the page looks (the typeface, the size, the spacing and the width, and light or dark), put pictures in your scenes and give the book a cover. Inkcomplete keeps earlier versions of every scene on your device so you can go back, has a trash you can restore from, and can find and replace a word across the whole book.

A book can also be a screenplay. Its script editor changes the line type with Tab and starts the line that usually follows with Enter, counts pages as you write, and exports to PDF, Final Draft and Fountain.

There is no Inkcomplete account and no Inkcomplete server.

If you have your own Claude API key, Inkcomplete can also help as you write: it can quietly fix typos, offer the next sentence, leave notes on a scene, and answer questions about your book. Every one of these is optional, has its own switch, and does nothing until you add a key.

## Your books are yours

Your books are stored in your own storage and nowhere else. Every book is kept in your browser on your own device. If you choose, a book is also kept in a folder on your computer, or in your own Google Drive, OneDrive or S3-compatible storage. You choose which, book by book.

Inkcomplete has no server and no accounts of its own, so nobody but you has access to your books through Inkcomplete. We cannot read them, because they never reach us. If you keep a book in Google Drive or OneDrive, it sits in your account there, under that company's terms, like any other file of yours. In S3-compatible storage it sits in your own bucket, under your provider's terms, reached with keys that stay encrypted on your device.

If you add a Claude API key and switch the assistant on, the text it works on is sent from your browser straight to Anthropic, under Anthropic's terms. That is the only time text from your book leaves your own storage for anyone else, and it never passes through anything of ours. What is sent, and when, is in the [privacy page](public/privacy.html) and in the [manual](docs/MANUAL.md).

Earlier versions of your scenes (the History tab) are kept in your browser on this device only. They are not encrypted there, never synced, never put in a zip and never sent to Claude, and clearing the browser's data removes them.

Pictures are part of the book and are kept where it is kept. When you add one, its location and camera details are removed. Claude never gets a picture, only the description you wrote for it.

Your notes are saved in the book, in your own storage, like the rest of it. They are sent to Claude only if you tick “Include the notes on this scene” when you ask a question; the box is remembered for each book on the device where you ticked it.

How your books and your Claude key are protected, and what Inkcomplete does not protect against, is in [the security notes](SECURITY.md).

## Get going

### How to use it

Open https://inkcomplete.github.io/write/, give your book a title and choose Create book. Add a chapter, add a scene, and write. It saves as you type.

### Support

Inkcomplete is free. If it helps you write (or procrastinate), you can [buy me a coffee](https://paypal.me/awasen). I promise to write at least ten words of my own book for every donation. I need a lot of coffee, too.

If something does not work, or you are missing something, please [open an issue](https://github.com/Inkcomplete/write/issues).

### Plan your book

- **Sideworld (story bible).** Under the chapters in the binder, choose Add to story bible and pick Character, Place, Note or Research. Give the entry a title, other names it goes by, and as much text as you like. It saves as you type, like a scene.
- **Make a Scene (corkboard).** Choose Make a Scene · corkboard at the top of a book to see a card for every scene, grouped by chapter. Drag a card, or use its Move… button, to move the scene; the binder follows.
- **Plotris (plot grid).** Choose Plotris · plot grid to see your scenes as rows. Add a plot line for each thread you follow, such as a debt or a romance, and write a short note where it touches a scene. Pick a beat template to give each scene a beat. Under the grid, Noticed points out where a thread is missing for three scenes or more.
- **Procrastinote (notes).** Stick a post-it note on words, a scene, a chapter, a story bible entry, a plot grid cell or a plot line, or keep loose notes. Select words and choose Add a note, or use Add a note… in a menu. A scene's notes show beside its text; reply, resolve, recolour, attach them to something else, or move them to the trash. See them all on the Procrastinote · notes page, with filters and search.

### Make it look your way, and add pictures

- **How the page looks.** Choose Aa above the text, or go to Settings, How the page looks, to pick the typeface, text size, line spacing and page width. Back to the usual look undoes it. The look follows you to your other devices; light or dark (in Settings) is chosen per device.
- **Pictures.** Choose Insert picture above the text, or paste or drop a picture, in a scene, a note page or a story bible entry. Describe it for screen readers (or tick This picture is decoration only) and add a caption if you like. A picture can be up to 4,000,000 bytes once scaled down, and a book can hold 150 MB of pictures, the trash included.
- **A cover and Pictures.** Add a cover under the story bible; it shows on the home screen and can be the first page of the Word export. Pictures, beside it, lists every picture in the book and where it is used.

### Go back to an earlier version

Open a scene, note page or story bible entry and choose the History tab. Inkcomplete keeps a version when you start changing the text and every ten minutes while you write, and one before anything else replaces it (another device, Claude, a restore, find and replace). View one to see what changed since, copy it, or choose Restore this version: the text comes back, and the text it replaces is kept as a version first. The scene card is not changed. Keep this version stops a version from being thinned out. History lives on this device only, so it is not a backup: it is not synced, not in the zip, and gone if the browser's data is cleared.

### The trash

Choose Trash in the binder to see the scenes, note pages, story bible entries and pictures you moved to the trash. Restore puts one back (a scene where it was, if this device knows the place), and Delete for good or Empty the trash removes them for good, after asking. Nothing is emptied by itself. Another device keeps the text of what you delete for good in its own history until you delete it there too. Notes have their own trash, on the Procrastinote page, and cannot be deleted for good yet.

### Find and replace

In a novel, choose Find and replace in the binder, or press Ctrl+Shift+F (⌘⇧F on a Mac). Find a word across every scene, and in note pages and the story bible if you tick them. Open each match in its scene, replace one, a scene's or all of them. Every scene a replace changes keeps its text as a version first, and Undo this replace puts the whole replace back (the last five replaces, on this device). A screenplay has no find and replace; use your browser's own find there.

### Write a screenplay

On the home screen, give the book a title, choose A screenplay under "What are you writing?" and choose Create book. Add a chapter and a scene, and write.

- **Tab and Enter.** Tab changes the line you are on: scene heading, action, character, dialogue, parenthetical, transition. Shift+Tab goes back. Enter starts the line that usually follows (after a character, the dialogue). Shift+Enter breaks the line inside the same block. To leave the script with the keyboard, press Escape, then Tab. On a new line, use Tab or the Line type picker for a scene heading or a character name; typing the words does not change the type.
- **Pages.** The scene shows "Page 3 of 12 · about 12 minutes", and the binder shows the total. A line of `===` starts a new page.
- **Export.** The Export menu has PDF, Final Draft (.fdx), Fountain (.fountain) and Book as a zip file. The PDF is set in the standard Courier and cannot print every character: it uses "?" for letters outside Western European alphabets and tells you which before it downloads. The Fountain file keeps every character. The Final Draft file has not been tried in Final Draft yet. Note pages are left out of these three exports.
- **Import.** Import a Fountain file adds a scene for every scene heading and reads the author from the title page. Set the author's name under Settings; it is printed on the PDF's title page.
- **Claude.** With your own key, typo fixes, Continue and notes work in a script too, with one added kind of note, Unfilmable, for a thought the camera cannot show.

The [manual](docs/MANUAL.md) has the details and the limits.

### Bring an existing book

Use Import a manuscript in a book's binder, under the story bible, to bring in a .docx or Markdown file. Headings become your structure: a top-level heading (`#`) becomes a chapter and a second-level heading (`##`) becomes a scene; deeper headings are kept as ordinary text. Inside a scene only paragraphs, bold and italic are kept. Comments, tracked changes, footnotes and images in a Word file are left out, and the import tells you how many it left out.

### Keep a book in your own storage

Inside a book, choose the save status at the top right (or Settings, then Where this book is kept). Pick Google Drive, OneDrive, a folder on your computer (the folder option works in Chrome and Edge on a computer) or S3-compatible storage (Amazon S3 and others; for people who already have a bucket, with a [setup guide](docs/s3-setup.md)). From then on Inkcomplete saves the book there as you write, and the top bar says where it was last saved. On another device, choose Open a book from storage on the home screen, find the book and open it. The [manual](docs/MANUAL.md) explains each step and what to do if the top bar asks for your attention.

### Send your book to someone

Choose Export in the binder, then Word document (.docx) or Markdown (.md), to make one file of the whole book or of one chapter for someone to read. The Word file has a title page, each chapter on a new page and a manuscript layout, on A4 or US Letter. The pictures go in with their descriptions and captions, and the cover can be the first page. A Markdown export of a part with pictures is a zip with the pictures beside the text. Note pages, notes, Claude's notes, the story bible and the trash are left out, and the book itself is not changed. A screenplay keeps its own Export menu.

### Use Claude (optional)

You need your own Claude API key from Anthropic (console.anthropic.com). Anthropic bills your key; Inkcomplete does not. In a book, choose Settings, paste the key under Claude API key, choose a passphrase, and choose Save key. Fix spelling and typos, Continue my sentence and Notes on my scene then switch on. Each has its own switch in Settings, and a book can have the assistant turned off altogether.

- **Fix spelling and typos** corrects obvious slips in a paragraph once you pause, never rewords, and lists each fix with Undo. It can be set to ask you first.
- **Continue my sentence** offers a few grey words after you pause at the end of the text. Tab accepts them; any other key dismisses them.
- **Notes on my scene** leaves notes on continuity, pacing and repetition in the Assistant tab, and keeps a short list of facts on the scene card.
- **Ask Claude** answers questions about the scene or, after you confirm, the whole book.

Cost: fixes and continuations use a small, cheap model and cost very little. Notes, questions and whole-book checks use a larger model and cost more. The whole-book check shows an estimated price and waits for you before anything is sent. Settings shows a running counter, "Usage this session". The [manual](docs/MANUAL.md) has the details and the limits.

### Back up or move devices

Choose Export, then Book as a zip file, to download the book as a zip file. On the other device, choose Open a book from a zip file on the home screen. For a book kept only in the browser, the zip is the only backup: clearing your browser's data deletes it, and a browser may also clear it by itself if you have not visited for a while or the device runs low on space (Inkcomplete asks the browser to keep your books, but the browser decides). Export the ones you care about, or keep them in your own storage. The zip holds the book's pictures and its trash, but not its earlier versions: History stays in the browser it was made in, so it is no backup. A book can be open for editing in one tab at a time.

### Developer and want to contribute?

PRs are welcome, but please first [open an issue](https://github.com/Inkcomplete/write/issues) so we can discuss the details. Thank you!
If you don't agree with me you can always run your own copy 👇

### Run your own copy

Fork this repository, enable GitHub Pages with the source set to "GitHub Actions", and push to main. The deploy workflow tests, builds and publishes the site. If your repository is not named `write`, change `base` in `vite.config.ts` (and `start_url` and `scope` in the manifest there) to match.

See [the user manual](https://inkcomplete.github.io/write/manual/) (its source is [docs/MANUAL.md](docs/MANUAL.md)) for the full guide and [the feature list](docs/FEATURES.md) for what is available and what is planned.

## What's next

Planned, not available yet, roughly in this order:

- E-book and print-ready PDF
- Writing goals, statistics and a distraction-free mode
- Sharing a chapter or a book

## Typefaces

The typefaces come with the app, in `public/fonts`, each with its licence (`OFL.txt`). All are under the SIL Open Font License 1.1:

- Literata, by the Literata Project Authors
- Source Serif 4, by Adobe (Reserved Font Name "Source")
- EB Garamond, by the EB Garamond Project Authors
- IBM Plex Sans, by IBM (also the typeface of the interface)
- Atkinson Hyperlegible, by the Braille Institute of America
- Courier Prime, by the Courier Prime Project Authors (also the script page of a screenplay)
- OpenDyslexic, by Abbie Gonzalez (Reserved Font Name "OpenDyslexic")

## Develop

Requires Node 20 or newer.

```sh
npm install
npm run dev        # start the dev server
npm test           # unit tests (Vitest, jsdom)
npm run typecheck  # TypeScript strict check
npm run build      # production build into dist/
npm run e2e        # end-to-end tests (Playwright) against the production build
```

The end-to-end tests need a Chromium for Playwright (`npx playwright install chromium`).

## Licence

GNU Affero General Public License v3.0 (AGPL-3.0-only). See `LICENSE`.
