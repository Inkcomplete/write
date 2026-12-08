# The About page (2026-12-08)

## What was asked

The owner: "Can you add the README.md as a page under /about? I think it would be good to be able to point non-technical people to a 'cleaner' page than GitHub".

## What was built

- **https://inkcomplete.github.io/write/about/** (`dist/about/index.html`), made from `README.md` at build time by the same Vite plugin that makes the manual (`scripts/manual/plugin.ts`; the transform is `scripts/manual/about.ts`, tested in `scripts/manual/about.test.ts`). The README is the only text; nothing is copied by hand.
- **The manual's look**: the same stylesheet (`about.css` is the manual's CSS with one column in place of the page list), light or dark following the visitor's system as the manual does (neither reads the app's saved theme), the logo and name at the top with **Back to the app**, and one line at the foot: "The source is on GitHub, for those who want it; this page is its README. It loads nothing from other sites."
- **Title and description** come from the README's first heading and first paragraph: `About Inkcomplete`, "Every book starts unfinished.".
- **Pictures** the README shows (`docs/screenshots/…`) are copied to `about/screenshots/` and keep their alt texts.
- **Links**: the manual's source (`docs/MANUAL.md`) goes to the built manual (`../manual/`, its contents page; an anchor in the manual is not followed to its page), `public/privacy.html` to the built privacy page, a link to the published app (`https://inkcomplete.github.io/write/…`) stays on the site, and every other file of the repository (the backstory, FEATURES, SECURITY, s3-setup…) goes to its page on GitHub. Outside links are plain links in the same tab; nothing tracks.
- **`/write/about` without the slash** moves to `/write/about/` in `npm run dev` (as the manual did) and now also in `npm run preview` (for both pages; GitHub Pages does this by itself).
- **Service worker**: `/about/` is in `navigateFallbackDenylist` and `globIgnores` beside the manual, and `public/sw-manual.js` sends a tab that an older copy of the app answered at `/about/` to the real page, as it does for the manual. Checked in the built `sw.js` and by `e2e/about.spec.ts` with the service worker in control.
- **The home screen** has **About** beside **Privacy** at its foot, opening in a new tab like Privacy and Manual. No other screen changed.

## What the About page leaves out, and how

The README marks parts only developers need with invisible HTML comments, which GitHub does not show:

```
<!-- about:skip -->
…
<!-- about:end -->
```

Left out now: **Developer and want to contribute?**, **Run your own copy** and **Develop**. Everything else is on the page, the support line and the typeface credits and licence included. No visible README text changed; the markers sit on their own lines with blank lines around them.

## For a future README edit

- Keep each `<!-- about:skip -->` matched by an `<!-- about:end -->`, each alone on its line and outside code blocks. An unmatched one stops the build with the README line number, so nothing is dropped silently.
- A new developer-only section belongs inside markers; a new section for readers belongs outside them. The page's headings follow the README's, so keep one `#` heading first and do not skip levels.
- New pictures must be under `docs/` (they are copied as they are); a picture elsewhere is copied to `about/assets/`.
- Links to repository files are written relative to the repository root, as now. `scripts/manual/about.test.ts` checks the real README: the developer headings are absent, the reader headings present, the manual, privacy and backstory links rewritten and every picture found.
