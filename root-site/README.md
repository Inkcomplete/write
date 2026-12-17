# The page at inkcomplete.github.io

These files are the "what is this" page for the root of the site, `https://inkcomplete.github.io/`.
The app's own repository can only publish under `/write/`, so the root needs a second repository.

## Publishing it (once)

1. In the Inkcomplete organisation on GitHub, create a new **public** repository named exactly
   `inkcomplete.github.io`.
2. Upload every file in this folder to it (including `.nojekyll` and `robots.txt`), on the `main`
   branch. This `README.md` can go along or stay behind.
3. GitHub publishes a repository with that name at `https://inkcomplete.github.io/` by itself,
   usually within a few minutes. If it does not: Settings → Pages → Deploy from a branch → `main`, `/ (root)`.

The app at `/write/` is not affected.

## What is here

- `index.html`: the page. One file, no scripts, nothing loaded from other sites.
- `robots.txt`: must sit at the root of the site to be read; it lets every crawler in, names the AI assistants' crawlers so there is no doubt about them, and points to both sitemaps.
- `llms.txt`: a short plain-text summary of Inkcomplete with links, for AI assistants that look for one. Keep its facts in step with the page.
- `sitemap.xml`: the root page. The app's pages are listed in `/write/sitemap.xml`, made by the app's build.
- `BingSiteAuth.xml`, `google516f54b23cba5a13.html`: the files Bing and Google ask for to show the site is yours. Not secret; leave them in place.
- `og.png`: the picture shown when the address is shared.
- `write.jpg`, `corkboard.jpg`, `plot-grid.jpg`, `screenplay.jpg`: screenshots, made from `docs/screenshots/`.
- `.nojekyll`: tells GitHub to publish the files as they are.

## Telling Google

Google finds a new site slowly unless it is told. In Google Search Console, add the property
`https://inkcomplete.github.io/`, verify it with the HTML file method (upload the file Google gives
you to the root repository), then submit both sitemaps and ask for the root page and `/write/` to be indexed.

## Telling Bing (and with it ChatGPT and Copilot)

ChatGPT's search and Microsoft Copilot lean on Bing's index. In Bing Webmaster Tools, add
`https://inkcomplete.github.io/` (it can import the property from Google Search Console) and submit
both sitemaps.
