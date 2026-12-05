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

Inkcomplete is a free, open-source writing studio that runs in your browser. In this release your books are stored on your own device, in the browser's own storage. It works offline once it has loaded once. There is no account and no server: the app makes no network requests beyond its own static files.

## Your books are yours

Your books are stored in your own storage and nowhere else: in your browser on your own computer, in a folder on your computer, or in your own Google Drive or OneDrive. You choose which.

Inkcomplete has no server and no accounts of its own, so nobody but you has access to your books. We cannot read them, because they never reach us. If you keep a book in Google Drive or OneDrive, it sits in your account there, under that company's terms, like any other file of yours. If you turn on Claude, the text it works on is sent to Anthropic with your own key, and only then.

## Get going

### Use it

Open https://inkcomplete.github.io/write/, give your book a title and choose Create book. Add a chapter, add a scene, and write. It saves as you type.

### Bring an existing book

Use Import a manuscript inside a book to bring in a .docx or Markdown file. Headings become your structure: a top-level heading (`#`) becomes a chapter and a second-level heading (`##`) becomes a scene; deeper headings are kept as ordinary text. Inside a scene only paragraphs, bold and italic are kept. Comments, tracked changes, footnotes and images in a Word file are left out, and the import tells you how many it left out.

### Back up or move devices

Choose Export book to download the book as a zip file. On the other device, choose Open a book from a zip file on the home screen. Until cloud storage arrives, the zip is the only backup: clearing your browser's data deletes your books, and a browser may also clear them by itself if you have not visited for a while or the device runs low on space (Inkcomplete asks the browser to keep them, but the browser decides). Export the ones you care about. A book can be open for editing in one tab at a time.

### Run your own copy

Fork this repository, enable GitHub Pages with the source set to "GitHub Actions", and push to main. The deploy workflow tests, builds and publishes the site. If your repository is not named `write`, change `base` in `vite.config.ts` (and `start_url` and `scope` in the manifest there) to match.

## What's next

Planned, not available yet:

- Storage in Google Drive or a local folder, with sync
- Claude assistance: typo fixes, continuations and continuity notes
- Corkboard and plot grid
- Screenplay mode
- OneDrive and S3 storage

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
