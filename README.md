# Inkcomplete

Every book starts unfinished.

## Why this exists

I wanted to write a book. I tried Word. I tried Google Docs. I even paid for Scrivener. Nothing got written.

So, to procrastinate properly, I built my own writing tool instead.

I'm sure the writing will get done as soon as the tool is perfected.

*Claude built this. Claude built himself in. If you don't write, Claude might.*

![Inkcomplete's writing view: the binder of chapters and scenes on the left, the scene editor in the middle, and the scene card on the right](docs/screenshots/write.png)

![The Inkcomplete home screen listing three books](docs/screenshots/books.png)

![Importing a Markdown manuscript into a book, with the import result shown in the top bar](docs/screenshots/import-export.png)

## What it is

Inkcomplete is a free, open-source writing studio that runs in your browser. Every book is kept in the browser's own storage on your device, so it works offline once it has loaded once. You can also keep a book in your own storage: a folder on your computer, your Google Drive or your OneDrive. Inkcomplete then keeps that copy up to date as you write, so you can open the book on another device and carry on. If the same scene was changed on two devices, Inkcomplete shows you both versions and lets you choose, and the version you do not choose is kept in the book's trash rather than thrown away (also when you keep a scene removed: the other device's version is kept in the trash, titled "… (other device)").

There is no Inkcomplete account and no Inkcomplete server.

## Your books are yours

Your books are stored in your own storage and nowhere else. Every book is kept in your browser on your own device. If you choose, a book is also kept in a folder on your computer, or in your own Google Drive or OneDrive. You choose which, book by book.

Inkcomplete has no server and no accounts of its own, so nobody but you has access to your books through Inkcomplete. We cannot read them, because they never reach us. If you keep a book in Google Drive or OneDrive, it sits in your account there, under that company's terms, like any other file of yours.

## Security

- **No server, no account, no tracking.** Inkcomplete is a set of static files served by GitHub Pages. There is no Inkcomplete login, no analytics and no advertising, and the app sends nothing to us. It talks only to the address it is loaded from, and to Google or Microsoft once you choose Google Drive or OneDrive, open a book kept there, or point at the Google Drive button (which loads Google's sign-in code early so that its window can open at once). Those addresses are Google's sign-in service (accounts.google.com) and the Google Drive service (www.googleapis.com), or Microsoft's sign-in service (login.microsoftonline.com), Microsoft Graph (graph.microsoft.com), and the Microsoft file servers that Graph names for each download and for each upload larger than 4 MB.
- **Narrow access to your cloud storage.** When you connect Google Drive or OneDrive, you sign in with Google or Microsoft directly; Inkcomplete never sees your password. From Google it asks for two permissions: to see and change only the files Inkcomplete itself creates in your Drive (`drive.file`), and a small hidden folder in your Drive that only Inkcomplete can use (`drive.appdata`, which this version does not use yet). From Microsoft it asks for two: to see and change only Inkcomplete's own folder in your OneDrive, Apps / Inkcomplete (`Files.ReadWrite.AppFolder`), and to renew the sign-in while the tab stays open (`offline_access`). None of these permissions lets Inkcomplete see the rest of your files.
- **Sign-in is kept in memory only.** The pass Google or Microsoft gives Inkcomplete after you sign in is kept in the open tab's memory. It is never written to your browser's storage, to a cookie or to a file, it is sent only to Google or Microsoft, and it is gone when you close the tab. You can withdraw Inkcomplete's access at any time in your Google or Microsoft account settings.
- **Open source.** Every line is in this repository under the AGPL, so anyone can check these claims, and you can run your own copy.
- **What Inkcomplete does not protect against.** Books kept in the browser are not encrypted there: anyone who can use your browser profile on your device can open them, so lock your device. Clearing the browser's data deletes books that are stored only in the browser. Keep a zip export or connect a storage you trust.

Found a security problem? Please report it privately through [GitHub security advisories](https://github.com/Inkcomplete/write/security/advisories/new) rather than a public issue.

## Get going

### Use it

Open https://inkcomplete.github.io/write/, give your book a title and choose Create book. Add a chapter, add a scene, and write. It saves as you type.

### Bring an existing book

Use Import a manuscript inside a book to bring in a .docx or Markdown file. Headings become your structure: a top-level heading (`#`) becomes a chapter and a second-level heading (`##`) becomes a scene; deeper headings are kept as ordinary text. Inside a scene only paragraphs, bold and italic are kept. Comments, tracked changes, footnotes and images in a Word file are left out, and the import tells you how many it left out.

### Keep a book in your own storage

Inside a book, choose Storage. Pick Google Drive, OneDrive or a folder on your computer (the folder option works in Chrome and Edge on a computer). From then on Inkcomplete saves the book there as you write, and the top bar says where it was last saved. On another device, choose Open a book from storage on the home screen, find the book and open it. The [manual](docs/MANUAL.md) explains each step and what to do if the top bar asks for your attention.

### Back up or move devices

Choose Export book to download the book as a zip file. On the other device, choose Open a book from a zip file on the home screen. For a book kept only in the browser, the zip is the only backup: clearing your browser's data deletes it, and a browser may also clear it by itself if you have not visited for a while or the device runs low on space (Inkcomplete asks the browser to keep your books, but the browser decides). Export the ones you care about, or keep them in your own storage. A book can be open for editing in one tab at a time.

### Run your own copy

Fork this repository, enable GitHub Pages with the source set to "GitHub Actions", and push to main. The deploy workflow tests, builds and publishes the site. If your repository is not named `write`, change `base` in `vite.config.ts` (and `start_url` and `scope` in the manifest there) to match.

See [the user manual](docs/MANUAL.md) for the full guide and [the feature list](docs/FEATURES.md) for what is available and what is planned.

## What's next

Planned, not available yet, roughly in this order:

- Claude assistance with your own key: typo fixes, continuations and continuity notes
- Planning tools: story bible, corkboard and plot grid
- Screenplay mode
- S3-compatible storage, and export as a Word document or Markdown
- Typeface and page settings, pictures in scenes, and cover art
- Earlier versions of scenes, and restoring from the trash
- E-book and print-ready PDF
- Writing goals, statistics and a distraction-free mode
- Comments, review and sharing a chapter or a book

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

## Support

Inkcomplete is free. If it helps you write (or procrastinate), you can [buy me a coffee](https://paypal.me/awasen). I promise to write at least ten words of my own book for every donation. I need a lot of coffee, too.

## Licence

GNU Affero General Public License v3.0 (AGPL-3.0-only). See `LICENSE`.
