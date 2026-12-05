# Inkcomplete Step 9: E-book and print export — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A writer can turn a finished novel into (1) an **EPUB** e-book with cover, table of contents and proper metadata, ready for e-readers and for upload to e-book shops, and (2) a **typeset book interior as PDF** in a real trim size, for a proof copy or a print-on-demand service.

**Not in the spec** — the original design left this out on purpose ("Compiling to print-ready or e-book formats"). Chosen by the user as step 9. This plan is its design; the rulings below stand in for a spec section and the user can overturn them.

**Architecture:** One shared pipeline: book → export model (step 6's `buildManuscript`, extended with front matter and pictures) → **XHTML** (one small renderer). The EPUB is that XHTML, a stylesheet, the pictures and four small metadata files, zipped with `fflate` in the order the format demands. The print interior is the same XHTML shown in a **print preview screen** styled with CSS for paged media (trim size, mirrored margins, running heads, page numbers), which the writer saves as PDF through the browser's own print dialog. The browser's print engine does the typesetting — font embedding, kerning, ligatures, justification, hyphenation, widow and orphan control — which is why this plan does not write a PDF typesetter.

**Tech stack:** as before. **No new runtime dependencies.**

**Depends on:** step 6 (export model and export dialog) and step 7 (pictures, cover, shipped typefaces) merged. Branch from `main` as `claude/ebook-print-step9`.

**Before coding, read the current documentation** and record what you found in the task report: the EPUB 3.3 specification (package document, navigation document, OCF container rules for `mimetype`), EPUB Accessibility 1.1 metadata, and for print the browser support tables for `@page` `size`, `:left`/`:right`, margin boxes (`@bottom-center` and friends), named pages, `break-before: right`, `hyphens`, `orphans`/`widows`. Browser support for paged media has changed recently; do not rely on memory.

---

## Global Constraints

1. **Exports change nothing** in the book: no store write, no revision bump, no sync (book details in Task 1 are an ordinary, synced edit; the export itself is read-only). A pending edit is flushed first.
2. **Nothing leaves the device.** The EPUB and the print preview are built in the browser. Fonts come from the app's own origin. No request to another host.
3. **Same input, same EPUB bytes.** No clock time or random value inside the file: the modified date is the book's last-changed time, the identifier derives from the book id. This keeps tests exact and lets a writer compare two exports.
4. **Valid, not just openable.** The EPUB must pass EPUBCheck with no errors and no warnings. Where EPUBCheck cannot run in the environment, the structural tests below stand in and the report says so plainly; it is then a manual check for the user.
5. **Honest about the print route.** The UI says the PDF is made by the browser's print dialog, which browser gives the best result, and what a print service still needs from the writer (a cover file, which this step does not make).
6. **Accessible output.** The EPUB has a language, a logical reading order, real headings, alt text on every picture (from step 7's descriptions), and accessibility metadata. The print preview screen itself is keyboard-usable.
7. Exact UI strings as given; design tokens for the app's own screens (the book pages use their own print styles); light and dark for the app chrome.
8. A novel's other exports and a screenplay's exports are untouched. E-book and print are offered for novels only.
9. TDD: failing test first. `npm test`, `npm run typecheck`, `npm run build` pass after every task. Commit per task.

## Review Focus

- XHTML that is not well-formed XML (an unescaped `&`, a void tag without `/`, a named entity like `&nbsp;`), or text mangled by escaping.
- EPUB container mistakes readers reject: `mimetype` not first, compressed, or with extra fields; a file in the zip missing from the manifest or the reverse; a spine item without a manifest entry.
- Anything nondeterministic in the EPUB.
- The print preview leaking app chrome into the PDF, or the app's dark theme reaching the book pages.
- A claim in the UI that a browser does something it does not.

## Decisions made in this plan

- **D1 Print goes through the browser's print dialog** ("Save as PDF"), not a PDF written by the app. *Why:* the browser embeds the fonts (print services require that) and typesets far better than a hand-written engine could in this step. *Cost:* the writer takes two extra clicks, and quality depends on the browser — Chrome and Edge support everything used here; Firefox and Safari may lack page numbers and running heads, and the screen says so. *Cost if wrong:* a built-in PDF typesetter is a large later step.
- **D2 Trim sizes:** 5 × 8 in, 5.25 × 8 in, 5.5 × 8.5 in, 6 × 9 in, A5, and B-format (129 × 198 mm). Default 5.5 × 8.5 in. Margins: top 0.75 in, bottom 0.75 in, outside 0.6 in, inside (gutter) 0.8 in, mirrored on left and right pages. No bleed (text-only interiors do not need it; full-page pictures are scaled inside the margins).
- **D3 Print typography:** typeface chosen from the serifs shipped in step 7 (default Literata), 10–12 pt (default 11), line height 1.35, justified with hyphenation in the book's language, first-line indent 1.2 em with none after a heading or break, widows and orphans 2, chapters start on a new page with the title a third down, an option `Start chapters on a right-hand page`, scene breaks as a centred `* * *` (or blank line with the option `Plain scene breaks`). Running heads: author on left pages, book title on right pages; page number bottom centre.
- **D4 Front matter** (both formats), each included only when filled in: title page (title, subtitle, author), copyright page, dedication. Then a table of contents (EPUB always; print optional and without page numbers, since browsers cannot fill them in). Back matter: `About the author` when filled in.
- **D5 Book details** live in `project.json` under `details`: `subtitle`, `author` (moved here from the top level where steps 5–6 put it; read from both, written here), `language` (BCP 47, default from the browser, e.g. `en-GB`, `sv`), `copyright` (free text; a suggested default `© <year> <author>. All rights reserved.` is offered, not forced), `dedication`, `aboutAuthor`, `publisher`, `isbn`. Merged per key; a clash keeps this device's.
- **D6 EPUB shape:** EPUB 3.3 with an EPUB 2 `toc.ncx` for old readers; one XHTML file per top-level folder (or per scene when the book has no folders); no embedded fonts (the reader's own fonts and settings apply); pictures as stored by step 7; cover as both a cover image and a first page.
- **D7 No "smart" changes to the text.** Quotes, dashes and spacing are exported as written. *Cost if wrong:* a later optional tidy-up tool.
- **D8 The print PDF is the interior only.** A print service also wants a separate cover file with a spine; making one is not in this step.

## File Structure

```
src/project/types.ts, manifest.ts     details
src/sync/mergeManifest.ts             details merge
src/app/BookDetails.tsx               the details form                  (new)
src/export/manuscript.ts              front/back matter, pictures, chapters
src/export/xhtml.ts                   blocks → XHTML                    (new)
src/export/epub.ts                    package, nav, ncx, zip            (new)
src/export/epub.css, print.css                                          (new)
src/app/PrintPreview.tsx              route #/p/<id>/print              (new)
src/app/ExportDialog.tsx              two more formats
e2e/epub.spec.ts, e2e/print.spec.ts                                     (new)
```

---

### Task 1: Book details

**Files:** modify `src/project/types.ts`, `src/project/manifest.ts`, `src/sync/mergeManifest.ts`, `src/store/projectStore.ts`; create `src/app/BookDetails.tsx`; tests.

**Strings.** A `Book details` item in the book's menu opens a form: `Title`, `Subtitle`, `Author`, `Language` (a select of common languages by name, plus `Other…` taking a code; help `Used for hyphenation and by e-readers and screen readers.`), `Copyright notice` (button `Use the usual wording` fills `© <year> <author>. All rights reserved.`), `Dedication`, `About the author`, `Publisher`, `ISBN` (help `Optional. If you have one, type it with or without hyphens.`). Saved as you type. An invalid ISBN shows `This does not look like an ISBN. Check the digits.` and is still saved.

- [ ] **Step 1: Failing tests** — a manifest without `details` parses and re-serialises unchanged; empty values are omitted from the file; `author` at the top level (written by steps 5–6) is read, and on the next details save is written under `details` only; ISBN-10 and ISBN-13 check digits; `setDetail(projectId, key, value)` is read-modify-write; merge per key with the clash sentence `The book's <field> differs on the other device. This device's is kept.`; changing the title here renames the book everywhere it is shown.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: book details`.

---

### Task 2: Export model for a finished book

**Files:** modify `src/export/manuscript.ts` + test.

**Interface (extends step 6):**

```ts
export type Block = /* step 6 kinds */ | { kind: 'picture'; id: string; ext: string; description: string; caption?: string; width: number; height: number }
  | { kind: 'frontPage'; role: 'title' | 'copyright' | 'dedication' | 'about'; lines: string[] };
export interface BookParts { front: Block[][]; chapters: { id: string; title: string; blocks: Block[] }[]; back: Block[][]; pictures: { id: string; ext: string }[]; cover: { id: string; ext: string } | null; }
export function buildBook(input, opts: { sceneTitles: boolean }): BookParts;
```

- [ ] **Step 1: Failing tests** — chapters split at top-level folders, each with a stable id (`ch-<folderId>`); a book with no folders gives one chapter per scene titled by the scene; scenes at the top level before the first folder form an untitled opening chapter; D4's pages appear only when their detail is filled; pictures referenced in the text appear once in `pictures` and unreferenced ones do not; a picture missing from the device is reported in a `warnings` list (`A picture in "<scene>" is not on this device and was left out.`) rather than throwing; note pages and trash are left out; step 6's Word and Markdown outputs are byte-identical to before (constraint 8).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: export model with front matter, chapters and pictures`.

---

### Task 3: XHTML renderer

**Files:** create `src/export/xhtml.ts` + test.

**Interface:** `renderChapter(blocks: Block[], ctx: { lang: string; pictureHref(id, ext): string; headingBase: 1 | 2 }): string` (body content only) and `wrapDocument(title: string, lang: string, bodyHtml: string, opts: { cssHref?: string; epubTypes?: boolean }): string`.

- [ ] **Step 1: Failing tests** — every output parses with `DOMParser` as `application/xhtml+xml` with no `parsererror`; `&`, `<`, `>` and quotes in attributes escaped; no named entities other than the five XML ones (a non-breaking space is written as the character); characters XML forbids removed; void elements self-closed; paragraphs get `class="first"` after a heading or break; scene break is `<hr class="scene-break"/>` (with `role="separator"`); headings nest from `headingBase`; pictures render as `<figure><img alt="…"/><figcaption>…</figcaption></figure>` with `alt=""` for decoration; `lang` and `xml:lang` set on the root; with `epubTypes` the body sections carry `epub:type` (`chapter`, `titlepage`, `copyright-page`, `dedication`) and the matching ARIA `role` (`doc-chapter`, …); a property test with generated awkward text (emoji, right-to-left, combining marks, `]]>`) always yields well-formed output whose text content equals the input text.
- [ ] **Step 2–4:** FAIL → implement (string building with one `esc()`; no DOM serialisation, so output is stable across browsers) → PASS. **Commit:** `feat: XHTML renderer for book exports`.

---

### Task 4: EPUB

**Files:** create `src/export/epub.ts`, `src/export/epub.css`, tests.

**Interface:** `buildEpub(book: BookParts, details, pictures: Map<string, Uint8Array>, meta: { bookId: string; modified: string; title: string }): Uint8Array`.

**Contents:** `mimetype` (first, stored, exactly `application/epub+zip`), `META-INF/container.xml`, `OEBPS/content.opf`, `OEBPS/nav.xhtml`, `OEBPS/toc.ncx`, `OEBPS/style.css`, `OEBPS/cover.xhtml` (when a cover exists), `OEBPS/front-*.xhtml`, `OEBPS/ch-*.xhtml`, `OEBPS/back-*.xhtml`, `OEBPS/images/*`.

- [ ] **Step 1: Failing tests** — the first local file header in the bytes is `mimetype`, compression method 0, no extra field, content exact; every other file is deflated; every file in the zip except `mimetype` and `container.xml` is in the OPF manifest with the right media type, and every manifest item exists in the zip (both directions); the spine lists cover, front, chapters, back in order and every `idref` resolves; exactly one item has `properties="nav"`, the cover image has `properties="cover-image"`; OPF metadata: `dc:identifier` `urn:uuid:` derived from the book id (and the ISBN as a second identifier when set), `dc:title` (subtitle via `title-type` refinements), `dc:creator`, `dc:language`, `dc:publisher`, `dc:rights`, `dcterms:modified` = `meta.modified` in `CCYY-MM-DDThh:mm:ssZ`; accessibility metadata (`schema:accessMode` textual and, with pictures, visual; `schema:accessModeSufficient` textual; `schema:accessibilityFeature` `structuralNavigation`, `tableOfContents`, `readingOrder`, and `alternativeText` when every picture has a description; `schema:accessibilityHazard` `none`; an `accessibilitySummary`); `nav.xhtml` has a `toc` nav listing every chapter with working hrefs, and a `landmarks` nav; `toc.ncx` matches it and its `dtb:uid` equals the identifier; all XML parts well-formed; **two builds from the same input are byte-identical** (constraint 3 — fix zip entry dates to the modified time); a book with no author, no cover and no pictures still builds a valid file.
- [ ] **Step 2: Stylesheet tests** — `epub.css` sets no font family and no fixed font size (the reader's settings rule), no colours (so reader night modes work), indents and `p.first`, centred scene breaks, `img { max-width: 100%; height: auto }`, page breaks before chapters.
- [ ] **Step 3–4:** implement → PASS. Then try EPUBCheck: if `java` is available, download the EPUBCheck release jar from its GitHub releases (if the network allows) and run it on the sample book and on the minimal book; attach the output to the report. If it cannot run, say exactly why (constraint 4). **Commit:** `feat: export a novel as EPUB`.

---

### Task 5: EPUB in the export dialog

**Files:** modify `src/app/ExportDialog.tsx` + test.

**Strings.** New format `E-book (.epub)` with help `For e-readers, phones and e-book shops. The reader chooses the typeface and size.` Options shown for it: `Include scene titles`, `Include the cover` (when one exists). A checklist under the options, each line a tick or a prompt with a link to Book details: `Author`, `Language`, `Copyright notice`, `Cover`, `Every picture has a description`. Missing items do not block the export. Warnings from the model are listed before download with `Export anyway` / `Cancel`. Result: `Exported "<title>" as an e-book.` A note: `Amazon Kindle accepts EPUB files when you upload a book for sale. To read it on your own Kindle, use Send to Kindle.`

- [ ] **Step 1: Failing tests** — every string; the format is absent for a screenplay and when one chapter (not the whole book) is selected it exports that chapter as a complete small book (useful as a sample); file name is the title made safe plus `.epub`; MIME type `application/epub+zip`; nothing is written to the store by exporting; the checklist reflects the details live.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: e-book export in the export dialog`.

---

### Task 6: Print stylesheet

**Files:** create `src/export/print.css` (built from a function so sizes are parameters: `printCss(opts): string`) + test.

**Options type:** `{ trim: '5x8' | '5.25x8' | '5.5x8.5' | '6x9' | 'a5' | 'b-format'; typeface: string; sizePt: 10 | 10.5 | 11 | 11.5 | 12; rightHandChapters: boolean; plainBreaks: boolean; runningHeads: boolean; title: string; author: string }`.

- [ ] **Step 1: Failing tests (string-level)** — `@page { size: <w> <h> }` exact for each trim; `@page :left` and `@page :right` swap inside and outside margins per D2; margin boxes: `@bottom-center { content: counter(page) }`, `@top-center` with the author on `:left` and the title on `:right`, both with the text escaped for CSS strings (a title containing `"` or `\`); no running head when the option is off; front-matter pages use a named page with empty margin boxes; `break-before: right` on chapters only with the option, otherwise `page`; body rules of D3 (`text-align: justify`, `hyphens: auto`, `orphans: 2`, `widows: 2`, indent, `p.first`); headings `break-after: avoid`; figures `break-inside: avoid`; pictures capped to the text block; the `@font-face` for the chosen typeface points at the app's own font file with regular, italic, bold; no colour other than black; nothing targets app chrome.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: print stylesheet for book interiors`.

---

### Task 7: Print preview screen

**Files:** create `src/app/PrintPreview.tsx` + test; modify `src/app/router.ts`, `src/app/ExportDialog.tsx`, `src/app/app.css`.

**Strings.** Export format `Printed book (PDF)` with help `A typeset interior in a real book size, for a proof copy or a print service.` and button `Open the print view`. The print view (`#/p/<id>/print`) has a side panel titled `Printed book`: `Book size` (the six sizes, each with its measurements), `Typeface`, `Text size`, checkboxes `Start chapters on a right-hand page`, `Running heads (author and title at the top)`, `Plain scene breaks`, `Table of contents`, `Include scene titles`; then the button `Print or save as PDF` and the steps: `1. Choose "Save as PDF" as the printer. 2. Set margins to "Default" and turn off "Headers and footers" if your browser shows them. 3. Keep the paper size the browser suggests.` Browser note, shown only where it applies: `Page numbers and running heads need Chrome or Edge. This browser will make the PDF without them.` Footer note: `This is the inside of the book. A print service also asks for a separate cover file, which Inkcomplete does not make yet.` Link `Back to the book`.

- [ ] **Step 1: Failing tests** — the book is rendered into a sandboxed same-origin `<iframe>` holding only the XHTML and `printCss(...)` (assert the iframe document contains no app stylesheet and no app element, and that `color-scheme` is `light` regardless of the app theme); on screen the iframe shows pages approximately (page-sized white sheets on a grey ground, via screen-only CSS) so the writer sees the size and typeface before printing; changing an option re-renders without reloading the book from the store; `Print or save as PDF` calls `print()` on the iframe's window, not the app window; the browser note is driven by a feature test (`CSS.supports` for what can be tested, user-agent family only as a last resort) not shown in Chromium; options are remembered per book in settings; the panel is hidden in the printed output; the route holds the one-tab lock like other views, flushes pending edits before rendering and is read-only; a 150,000-word book renders in under 3 seconds and does not freeze typing elsewhere (render in chunks).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: print view for a typeset book interior`.

---

### Task 8: End-to-end, README, manual checks

**Files:** create `e2e/epub.spec.ts`, `e2e/print.spec.ts`; modify `README.md`, `docs/screenshots/`.

- [ ] **Step 1: e2e, EPUB** — fill in book details, add a cover and a picture, export; unzip the download in the test and assert the container rules, that every chapter file loads in a page without XML errors, that the nav links resolve, and that the cover image bytes equal the stored cover; export twice and compare bytes; no request leaves the origin.
- [ ] **Step 2: e2e, print** — open the print view for the sample book at 5.5 × 8.5 in; produce the PDF from the iframe's document with Playwright's `page.pdf({ preferCSSPageSize: true })` (Chromium); assert from the PDF bytes: the page size is 396 × 612 pt, there is more than one page, fonts are embedded (a `/FontFile2` or `/FontFile3` entry and the typeface's name), the running head text and a page number are present, and no app chrome text (`Printed book`, `Back to the book`) is in it; switch to 6 × 9 and A5 and assert the sizes; with `Start chapters on a right-hand page`, chapter 2 starts on an odd page. Screenshot page 1 and a chapter opening for the report and the README.
- [ ] **Step 3: README** — "Publish your book" under "Get going": e-book (what it is for, the Kindle note), printed book (the print view, which browser, the three steps, that a cover file is separate); update "What's next".
- [ ] **Step 4: Manual checks for the user** (list in the report; do not claim them done): open the `.epub` in Apple Books or Google Play Books and on a Kindle through Send to Kindle or Kindle Previewer; run it through EPUBCheck if Task 4 could not; save the print view as PDF in Chrome and look at a chapter opening, a scene break, a spread's margins and the last line of several pages; if they use a print service, upload the PDF to its previewer.
- [ ] **Step 5:** full suite, typecheck, build, e2e — PASS. **Commit:** `docs: e-book and print in the README; e2e`.

---

## Out of this plan

- A print cover with spine and bleed; a page count or price estimate; PDF/X; crop marks.
- A PDF typesetter inside the app (D1); fine control of hyphenation, kerning or line breaks; drop caps and ornaments; a table of contents with page numbers in print.
- Kindle's own formats (KPF, MOBI); fixed-layout EPUB; embedded fonts in the EPUB; footnotes and endnotes; an index.
- Tidying quotes, dashes and spaces (D7).
- E-book or print export for screenplays.

## Self-review

- The user's choice "E-book and print export" is covered: EPUB with the step 7 cover (Tasks 2–5) and a typeset PDF for print or proof copies (Tasks 6–8, through the browser's print engine — D1 states the trade-off openly).
- Shared work is done once: details (1), model (2) and XHTML (3) feed both formats.
- Risks carried: EPUBCheck may not run in the build environment (constraint 4 makes that visible); print quality in Firefox and Safari is lower and the screen says so; real e-readers and a print service's previewer are user checks.
- Types defined before use: `details` (1), `BookParts` (2), renderer (3), `buildEpub` (4), `printCss` options (6).

## Documentation rule (added for every step)

The last task of this step also updates `docs/FEATURES.md` (move this step's row from "Planned" to "Available now", in plain words) and `docs/MANUAL.md` (a section for each new screen and action, using the exact on-screen wording, plus new rows in "If something looks wrong"), and the "Last updated" date in both. The reviewer checks every sentence in the two files against the built app.
