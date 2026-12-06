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

*Claude built this. Claude built himself in. If you don't write, Claude might.*

![Inkcomplete's writing view: the binder of chapters, scenes, a note page and the story bible on the left, the scene editor in the middle, and the scene card with its status, complete mark and labels on the right](docs/screenshots/write.png)

![Make a Scene, the corkboard: a card for each scene, grouped by chapter, with its number, status, synopsis, labels and complete marks](docs/screenshots/corkboard.png)

![Plotris, the plot grid: scenes down the side, plot lines across the top, a beat for each scene, shaded cells where a thread goes quiet, and the "Noticed" notes under the grid](docs/screenshots/plot-grid.png)

![The Inkcomplete home screen listing three books](docs/screenshots/books.png)

![Importing a Markdown manuscript into a book, with the import result shown in the top bar](docs/screenshots/import-export.png)

## What it is

Inkcomplete is a free, open-source writing studio that runs in your browser. Every book is kept in the browser's own storage on your device, so it works offline once it has loaded once. You can also keep a book in your own storage: a folder on your computer, your Google Drive or your OneDrive. Inkcomplete then keeps that copy up to date as you write, so you can open the book on another device and carry on. If the same scene was changed on two devices, Inkcomplete shows you both versions and lets you choose, and the version you do not choose is kept in the book's trash rather than thrown away (also when you keep a scene removed: the other device's version is kept in the trash, titled "… (other device)").

Inkcomplete also helps you plan. Sideworld (the story bible) keeps your characters, places, notes and research beside the book. Make a Scene (the corkboard) shows a card for every scene, chapter by chapter, and moving a card moves the scene. Plotris (the plot grid) lines your scenes up against the threads of your story and points out where a thread goes quiet. Labels such as "Needs review", a complete mark, sections inside chapters and note pages that are not part of the book keep the rest in order.

There is no Inkcomplete account and no Inkcomplete server.

If you have your own Claude API key, Inkcomplete can also help as you write: it can quietly fix typos, offer the next sentence, leave notes on a scene, and answer questions about your book. Every one of these is optional, has its own switch, and does nothing until you add a key.

## Your books are yours

Your books are stored in your own storage and nowhere else. Every book is kept in your browser on your own device. If you choose, a book is also kept in a folder on your computer, or in your own Google Drive or OneDrive. You choose which, book by book.

Inkcomplete has no server and no accounts of its own, so nobody but you has access to your books through Inkcomplete. We cannot read them, because they never reach us. If you keep a book in Google Drive or OneDrive, it sits in your account there, under that company's terms, like any other file of yours.

If you add a Claude API key and switch the assistant on, the text it works on is sent from your browser straight to Anthropic, under Anthropic's terms. That is the only time text from your book leaves your own storage for anyone else, and it never passes through anything of ours. What is sent, and when, is in the [privacy page](public/privacy.html) and in the [manual](docs/MANUAL.md).

## Security

- **No server, no account, no tracking.** Inkcomplete is a set of static files served by GitHub Pages. There is no Inkcomplete login, no analytics and no advertising, and the app sends nothing to us. It talks only to the address it is loaded from, and to Google or Microsoft once you choose Google Drive or OneDrive, open a book kept there, open **Settings** while signed in to one of them (to send your settings), or point at the Google Drive button (which loads Google's sign-in code early so that its window can open at once). Those addresses are Google's sign-in service (accounts.google.com) and the Google Drive service (www.googleapis.com), or Microsoft's sign-in service (login.microsoftonline.com), Microsoft Graph (graph.microsoft.com), and the Microsoft file servers that Graph names for each download and for each upload larger than 4 MB. Once you have saved a Claude API key, it also talks to Anthropic (api.anthropic.com), and only for assistant features that are switched on. With no key, it sends nothing there.
- **Narrow access to your cloud storage.** When you connect Google Drive or OneDrive, you sign in with Google or Microsoft directly; Inkcomplete never sees your password. From Google it asks for two permissions: to see and change only the files Inkcomplete itself creates in your Drive (`drive.file`), and a small hidden folder in your Drive that only Inkcomplete can use (`drive.appdata`, where your settings and your encrypted Claude key are kept so they follow you to your other devices). From Microsoft it asks for two: to see and change only Inkcomplete's own folder in your OneDrive, Apps / Inkcomplete (`Files.ReadWrite.AppFolder`), and to renew the sign-in while the tab stays open (`offline_access`). None of these permissions lets Inkcomplete see the rest of your files.
- **Sign-in is kept in memory only.** The pass Google or Microsoft gives Inkcomplete after you sign in is kept in the open tab's memory. It is never written to your browser's storage, to a cookie or to a file, it is sent only to Google or Microsoft, and it is gone when you close the tab. You can withdraw Inkcomplete's access at any time in your Google or Microsoft account settings.
- **Your Claude API key is stored encrypted.** It is locked with a passphrase you choose, and never stored in plain form. When you save the key you choose a passphrase of at least 12 characters, and you can add a passkey on a device that supports it. The key is encrypted on your device before anything is stored (AES-GCM 256; the passphrase is turned into a key with PBKDF2-SHA-256 at 600,000 rounds, a passkey with HKDF-SHA-256).
- **Where the encrypted key is kept.** In your browser, and, if your books are kept in Google Drive or OneDrive, in the hidden app folder there, so a second device can use it once you type the passphrase there. The key is never in a zip export, a log or a web address. Your settings are in a zip export; the key is not. Requests go straight from your browser to Anthropic with your key; they do not pass through any server of ours.
- **This device remembers how to open the key.** Once you have saved or unlocked the key on a device, the browser keeps a key that opens it, which cannot be copied out of the browser. After a reload the Claude key opens without the passphrase. So anyone who can use your browser profile on that device can use your key, and so could another page at the same address while the key is remembered (see the next point). Choose Forget on this device in Settings to stop this on one device.
- **One site per account (owner note).** Every GitHub Pages site under the Inkcomplete account shares one web address, `inkcomplete.github.io`, so another site published there could read this app's browser storage (books and the encrypted key), could use the key while it is remembered on the device, and could ask for the passkey. Keep that account for this one site, or move to a custom domain. If you run your own copy, the same applies to your account.
- **Open source.** Every line is in this repository under the AGPL, so anyone can check these claims, and you can run your own copy.
- **What Inkcomplete does not protect against.** Books kept in the browser are not encrypted there: anyone who can use your browser profile on your device can open them, so lock your device. Clearing the browser's data deletes books that are stored only in the browser. Keep a zip export or connect a storage you trust. The assistant sends text to Anthropic only while it is switched on, and it can be wrong: it never changes your words except for a typo fix, a continuation you accept or a note you apply, and each is one undo step. Anyone who knows your passphrase and can reach your storage can open your key, so choose a passphrase you do not use elsewhere. On a device where the key is remembered, anyone who can use your browser profile can use the key without the passphrase, so lock your device or choose Forget on this device.

Found a security problem? Please report it privately through [GitHub security advisories](https://github.com/Inkcomplete/write/security/advisories/new) rather than a public issue.

## Get going

### Use it

Open https://inkcomplete.github.io/write/, give your book a title and choose Create book. Add a chapter, add a scene, and write. It saves as you type.

### Plan your book

- **Sideworld (story bible).** Under the chapters in the binder, choose Add to story bible and pick Character, Place, Note or Research. Give the entry a title, other names it goes by, and as much text as you like. It saves as you type, like a scene.
- **Make a Scene (corkboard).** Choose Make a Scene · corkboard at the top of a book to see a card for every scene, grouped by chapter. Drag a card, or use its Move… button, to move the scene; the binder follows.
- **Plotris (plot grid).** Choose Plotris · plot grid to see your scenes as rows. Add a plot line for each thread you follow, such as a debt or a romance, and write a short note where it touches a scene. Pick a beat template to give each scene a beat. Under the grid, Noticed points out where a thread is missing for three scenes or more.

### Bring an existing book

Use Import a manuscript inside a book to bring in a .docx or Markdown file. Headings become your structure: a top-level heading (`#`) becomes a chapter and a second-level heading (`##`) becomes a scene; deeper headings are kept as ordinary text. Inside a scene only paragraphs, bold and italic are kept. Comments, tracked changes, footnotes and images in a Word file are left out, and the import tells you how many it left out.

### Keep a book in your own storage

Inside a book, choose Storage. Pick Google Drive, OneDrive or a folder on your computer (the folder option works in Chrome and Edge on a computer). From then on Inkcomplete saves the book there as you write, and the top bar says where it was last saved. On another device, choose Open a book from storage on the home screen, find the book and open it. The [manual](docs/MANUAL.md) explains each step and what to do if the top bar asks for your attention.

### Use Claude (optional)

You need your own Claude API key from Anthropic (console.anthropic.com). Anthropic bills your key; Inkcomplete does not. In a book, choose Settings, paste the key under Claude API key, choose a passphrase, and choose Save key. Fix spelling and typos, Continue my sentence and Notes on my scene then switch on. Each has its own switch in Settings, and a book can have the assistant turned off altogether.

- **Fix spelling and typos** corrects obvious slips in a paragraph once you pause, never rewords, and lists each fix with Undo. It can be set to ask you first.
- **Continue my sentence** offers a few grey words after you pause at the end of the text. Tab accepts them; any other key dismisses them.
- **Notes on my scene** leaves notes on continuity, pacing and repetition in the Assistant tab, and keeps a short list of facts on the scene card.
- **Ask Claude** answers questions about the scene or, after you confirm, the whole book.

Cost: fixes and continuations use a small, cheap model and cost very little. Notes, questions and whole-book checks use a larger model and cost more. The whole-book check shows an estimated price and waits for you before anything is sent. Settings shows a running counter, "Usage this session". The [manual](docs/MANUAL.md) has the details and the limits.

### Back up or move devices

Choose Export book to download the book as a zip file. On the other device, choose Open a book from a zip file on the home screen. For a book kept only in the browser, the zip is the only backup: clearing your browser's data deletes it, and a browser may also clear it by itself if you have not visited for a while or the device runs low on space (Inkcomplete asks the browser to keep your books, but the browser decides). Export the ones you care about, or keep them in your own storage. A book can be open for editing in one tab at a time.

### Run your own copy

Fork this repository, enable GitHub Pages with the source set to "GitHub Actions", and push to main. The deploy workflow tests, builds and publishes the site. If your repository is not named `write`, change `base` in `vite.config.ts` (and `start_url` and `scope` in the manifest there) to match.

See [the user manual](https://inkcomplete.github.io/write/manual/) (its source is [docs/MANUAL.md](docs/MANUAL.md)) for the full guide and [the feature list](docs/FEATURES.md) for what is available and what is planned.

## What's next

Planned, not available yet, roughly in this order:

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
