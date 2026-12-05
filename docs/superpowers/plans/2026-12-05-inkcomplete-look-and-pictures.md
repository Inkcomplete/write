# Inkcomplete Step 7: Fonts, sizes, pictures and cover art — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (1) The writer chooses how the page looks while writing: typeface, size, line spacing and page width. (2) A book can hold pictures: inserted in scenes, note pages and story-bible entries, and one picture as the book's cover.

**Not in the spec.** Asked for by the user after the design was written. This plan is the design for it; the rulings below stand in for a spec section and the user can overturn them.

**Architecture:**
- *Look* is a **setting, not formatting**. The text stays Markdown (and Fountain), so a font choice is never written into the book; it is stored in the synced settings from step 3 and applied with CSS variables. Typefaces are open-licensed font files shipped inside the app and cached by the service worker — still no request to any other server.
- *Pictures* are **files in the book**: `images/<id>.<ext>` beside `manuscript/` and `bible/`. That needs one real change underneath: the store, the storage providers, the sync engine and the zip currently carry text only and must learn to carry bytes. Pictures are never merged — two different versions of one picture are a conflict settled by "keep both". A scene refers to a picture with ordinary Markdown, `![description](images/<id>.jpg)`.

**Tech stack:** as before. **No new runtime dependencies** (resizing uses the browser's canvas; font files are static assets).

**Depends on:** steps 2 and 3 merged (providers, sync, settings sync). Works with or without steps 4–6; where they exist, their exports gain pictures (Task 9). Branch from `main` as `claude/look-pictures-step7`.

---

## Global Constraints

1. **Text is never lost, and now neither are pictures.** A picture's bytes are written to the store before any text refers to it. A scene that refers to a missing picture shows a placeholder and keeps the reference; nothing deletes the reference automatically.
2. **No unconditional overwrite** of a picture on any provider; the provider contract's rules (`ifRevision`) apply to bytes exactly as to text.
3. **Nothing leaves the device or the writer's own storage.** Fonts are served from the app's own origin. Pictures are **not sent to Claude**: the assistant sees `[picture: <description>]` in their place.
4. **A book without pictures is byte-for-byte unchanged**, and syncs exactly as before. `formatVersion` stays 1; new manifest keys are optional.
5. **Every picture has a description** (alt text). The insert dialog asks for it; an empty one is allowed only by ticking `This picture is decoration only`.
6. **Storage is finite.** A picture is scaled down on the way in (longest side 2,400 px for scene pictures, 3,000 px for a cover; JPEG or WebP quality 0.85; PNG kept when it has transparency and is under 1 MB; SVG refused — it can carry scripts). The original is not kept. Before a write that would exceed the browser's remaining quota (`navigator.storage.estimate()`), the app refuses with a clear message instead of failing halfway.
7. Exact UI strings as given; design tokens; light and dark; keyboard-usable; no sideways page scroll at ≤760 px; the look settings never reduce text below 14 px or contrast below the tokens' values.
8. TDD: failing test first. `npm test`, `npm run typecheck`, `npm run build` pass after every task. Commit per task.

## Review Focus

- A path where bytes are corrupted by passing through a text API (UTF-8 decode/encode of binary), on any provider.
- The sync engine treating a missing or half-uploaded picture as a deletion.
- A picture reference being rewritten, dropped or duplicated by the Markdown round trip.
- Font files or pictures causing a request to another origin.
- Quota exhaustion mid-write leaving a scene pointing at nothing.

## Decisions made in this plan

- **D1 Fonts are a display setting**, the same for every book on every device of the writer (synced settings). There is no per-paragraph or per-word font in the text. Export formats keep their own standard look (the Word export's manuscript style). *Cost if wrong:* a writer who wants a chapter title in a different face inside the text cannot have it; that would mean leaving Markdown.
- **D2 Typefaces shipped:** Literata (default serif), Source Serif 4, EB Garamond, IBM Plex Sans (default for the interface), Atkinson Hyperlegible, Courier Prime (typewriter; also used by the script editor), OpenDyslexic. All under the SIL Open Font License; licence files ship in `public/fonts/`. Latin, Latin Extended only (subset files, `woff2`), loaded on demand, about 30–60 kB each. Plus `Your device's serif` and `Your device's sans-serif`, which load nothing.
- **D3 Sizes:** 14 to 28 px in steps of 1, default 18. Line spacing `Tight` (1.4), `Normal` (1.6), `Loose` (1.9), `Double` (2.0 with paragraph gap removed). Page width `Narrow` (56 characters), `Normal` (68), `Wide` (84).
- **D4 Pictures live in the book**, not in a shared library: `images/<id>.<ext>`, id as for scenes. A list of them (`pictures: [{id, ext, description, width, height, bytes}]`) is kept in `project.json` so the "Pictures" panel and the merge do not need to read the files. Merged per id.
- **D5 Pictures are block-level only:** a picture sits on its own line between paragraphs, with an optional caption (the Markdown title, `![desc](images/x.jpg "Caption")`). No text wrap, no resize handles; display width is `Small`, `Medium` or `Full` stored as a suffix in the title is **not** done — width is fixed at the page width, capped at the picture's own size. *Cost if wrong:* layout control comes later.
- **D6 Cover:** `project.json` gains `cover: <picture id>`. Shown on the home screen's book card and at the top of the binder, and used by exports. Any picture in the book can be made the cover.
- **D7 Deleting a picture** moves it to `trash/` like a scene (`trash/<id>.<ext>`), and is refused while a scene still refers to it unless the writer confirms (`This picture is used in <n> place(s). They will show an empty frame.`).
- **D8 Conflicts on pictures** have no merge view: the conflict screen shows both pictures side by side with `Keep this device's`, `Keep the other device's`, `Keep both` (the second becomes a new picture in the list).
- **D9 Screenplays** get the look settings for everything except the script page itself (a script is Courier 12 by convention) and get a cover; pictures inside a Fountain scene are not supported.

## File Structure

```
public/fonts/…                      woff2 files + OFL licences          (new)
src/app/look.ts, LookSettings.tsx   setting → CSS variables             (new)
src/storage/types.ts                readBytes / writeBytes
src/storage/*Provider.ts            bytes on memory, folder, Drive, OneDrive (and S3 if present)
src/store/db.ts, projectStore.ts    byte rows, picture methods (schema bump)
src/sync/syncEngine.ts              carry bytes; trash rule covers images/
src/io/zip.ts                       images/ in the zip
src/project/pictures.ts             ids, paths, references in Markdown  (new)
src/project/imageIntake.ts          decode, scale, encode, quota        (new)
src/editor/pictureNode.ts           TipTap block node                   (new)
src/app/InsertPicture.tsx, PicturesPanel.tsx, CoverPicker.tsx           (new)
src/app/ConflictScreen.tsx          picture conflicts
src/export/…                        pictures and cover in exports
e2e/look.spec.ts, e2e/pictures.spec.ts                                  (new)
```

---

### Task 1: Look settings

**Files:** create `src/app/look.ts`, `src/app/LookSettings.tsx`, tests; add `public/fonts/`; modify `src/app/app.css`, the settings module, `vite.config.ts` (precache only the two default faces; cache the others when first used).

**Strings.** Settings section `How the page looks`. `Typeface` (select, each option shown in its own face once loaded), `Text size` (slider with the value announced, `18 px`), `Line spacing`, `Page width`, button `Back to the usual look`. A live sample paragraph under the controls: `The river dropped in the night, and by morning the salt barges sat in the mud like sleeping cattle.` A quick control in the editor's top bar, `Aa`, opens the same four controls in a popover.

- [ ] **Step 1: Failing tests** — defaults; each setting maps to a CSS variable on the editor root (`--write-font`, `--write-size`, `--write-leading`, `--write-measure`) and to nothing else (the interface font does not change); a typeface's `@font-face` is injected only when chosen, with `font-display: swap` and a URL under the app's base path; out-of-range or unknown stored values fall back to defaults; settings sync through step 3's settings file and a change on one device applies on the other without a reload; the binder, inspector and exports are unaffected; the script editor ignores typeface and size (D9); with `prefers-reduced-motion` nothing animates; build output contains the font files and the licences, and no CSS or HTML refers to another origin (test greps `dist/`).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: choose typeface, size, spacing and page width`.

---

### Task 2: Bytes in the provider interface

**Files:** modify `src/storage/types.ts`, `providerContract.ts`, `memoryProvider.ts`; then the folder, Google Drive, OneDrive (and S3) providers and their tests.

**Interface:**

```ts
// StorageProvider gains (text methods stay, and are defined as the UTF-8 view of the same files)
readBytes(project: ProjectRef, path: string): Promise<{ bytes: Uint8Array; revision: string }>;
writeBytes(project: ProjectRef, path: string, bytes: Uint8Array, contentType: string, ifRevision: string | null): Promise<{ revision: string }>;
```

- [ ] **Step 1: Failing contract tests** (run for every provider) — bytes round trip exactly for all 256 byte values and for a 5 MB buffer; `ifRevision` rules identical to text; `list` shows the file with a revision that changes when the bytes change; `remove` works; a file written with `write` reads back through `readBytes` as its UTF-8 bytes; failure hooks behave as for text (lost response after a write, offline).
- [ ] **Step 2–4:** FAIL → implement per provider → PASS. Drive and OneDrive: use the upload form each needs for files above their simple-upload limit (read the current documentation first and record the limits in the report). **Commit:** `feat: storage providers carry binary files`.

---

### Task 3: Pictures in the store, the sync engine and the zip

**Files:** modify `src/store/db.ts` (schema bump: file rows may hold `bytes`), `src/store/projectStore.ts`, `src/sync/syncEngine.ts`, `src/sync/mergeManifest.ts`, `src/io/zip.ts`, `src/project/types.ts`, `src/project/manifest.ts`; create `src/project/pictures.ts`; tests.

**Interfaces:**

```ts
export interface Picture { id: string; ext: 'jpg' | 'png' | 'webp'; description: string; width: number; height: number; bytes: number; }
// Manifest gains: pictures?: Picture[]; cover?: string
addPicture(projectId, file: { bytes: Uint8Array; ext; width; height }, description: string): Promise<Picture>;   // writes the file, then the manifest entry, in one transaction
readPicture(projectId, id): Promise<{ picture: Picture; bytes: Uint8Array }>;
describePicture(projectId, id, description: string): Promise<void>;
trashPicture(projectId, id): Promise<void>;
setCover(projectId, id: string | null): Promise<void>;
pictureUses(projectId, id): Promise<{ path: string; title: string }[]>;
```

- [ ] **Step 1: Failing tests** — store methods; a book with no pictures has no `pictures` key and identical bytes to before (constraint 4); the database upgrade keeps every existing row. Sync: a picture added on A appears on B; the manifest entry never arrives without its file being readable (the engine pushes `images/` before `project.json`, and on pull a manifest entry whose file is not yet there shows a placeholder, not an error); the step 2 deletion rule applies — a remotely absent picture is deleted locally only when its trash copy is in the same listing and in step, otherwise pushed again; different bytes on both sides → a conflict record holding the remote bytes; the randomized convergence test adds, replaces and trashes pictures with a byte-survival oracle (≥300 seeds). Merge: `pictures` per id; `cover` three-way, clash keeps this device's with `The cover differs on the other device. This device's cover is kept.` Zip: export and import keep pictures byte for byte; an image path in a zip that is not `images/<id>.<jpg|png|webp>` is ignored and counted in the import summary.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: books can hold pictures, synced and zipped`.

---

### Task 4: Bringing a picture in

**Files:** create `src/project/imageIntake.ts` + test.

**Interface:** `intake(file: Blob, kind: 'scene' | 'cover'): Promise<{ bytes: Uint8Array; ext; width; height }>`; throws `PictureError` with a `reason`.

- [ ] **Step 1: Failing tests** — accepts JPEG, PNG, WebP, GIF (first frame) and, where the browser can decode them, HEIC/AVIF; the type is taken from the file's first bytes, not its name; SVG and anything undecodable are refused with `This file is not a picture Inkcomplete can use. Try a JPEG or PNG.`; scaling and format rules of constraint 6; EXIF orientation is applied and all metadata (including location) is dropped — say so in the UI: `Location and camera details are removed from pictures you add.`; a picture over 40 megapixels is refused before decoding with `This picture is too large to open in the browser.`; quota check refuses with `There is not enough room in this browser's storage for this picture.`
- [ ] **Step 2–4:** FAIL → implement (`createImageBitmap` + `OffscreenCanvas`, with a plain canvas fallback) → PASS. **Commit:** `feat: scale and clean pictures on the way in`.

---

### Task 5: Pictures in the editor

**Files:** create `src/editor/pictureNode.ts`, `src/app/InsertPicture.tsx`, tests; modify `src/editor/markdown.ts`, `src/editor/SceneEditor.tsx`, `src/app/app.css`.

**Strings.** Toolbar button `Insert picture`. Dialog `Insert a picture`: `Choose a file` or pick from `Pictures in this book`; field `Describe the picture` (help `Read aloud by screen readers and shown if the picture cannot load.`); checkbox `This picture is decoration only`; field `Caption (optional)`; buttons `Insert`, `Cancel`. A selected picture shows a small bar: `Edit description`, `Remove from this scene` (the picture stays in the book).

- [ ] **Step 1: Failing tests** — Markdown: `![d](images/<id>.jpg "c")` on its own line parses to a picture node and serialises back to identical bytes; any other image syntax (remote URL, inline in a sentence, unknown path) is left as literal text and **never loaded** (constraint 3); escaping of `]`, `)` and `"` in description and caption. Editor: the node renders the picture from the store through an object URL that is revoked on unmount; a missing picture renders a framed placeholder with the description and the text `Picture not on this device yet.`; paste and drag-and-drop of an image file run the same intake and open the dialog for the description; arrow keys move across the node, Backspace before it selects it first and removes it on the second press; the journal and autosave see the Markdown change like any other edit; word count ignores pictures.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: insert pictures in scenes and notes`.

---

### Task 6: Pictures panel and cover

**Files:** create `src/app/PicturesPanel.tsx`, `src/app/CoverPicker.tsx`, tests; modify `src/app/Binder.tsx`, `src/app/ProjectList.tsx`, `src/app/Inspector.tsx`.

**Strings.** Binder section `Pictures` (count), opening a grid of thumbnails; each has a menu: `Use as cover`, `Edit description`, `Where it is used` (list of links), `Download`, `Move to trash`. Empty: `No pictures yet. Add cover art or pictures for your scenes.` Button `Add pictures`. Above the manuscript tree, the cover (or a dashed frame `Add a cover`). Home screen cards show the cover at 2:3, cropped from the centre, with the book title as alt text; a book without a cover shows the title on the accent tile as today. Total size line: `<n> picture(s) · <size>`.

- [ ] **Step 1: Failing tests** — every string and action; thumbnails are generated once per picture and cached in memory only; `Move to trash` follows D7; setting and clearing the cover goes through `setCover`; the home screen loads covers lazily and never blocks the list on them; a cover picture trashed elsewhere falls back to the title tile.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: pictures panel and cover art`.

---

### Task 7: Picture conflicts and the story bible

**Files:** modify `src/app/ConflictScreen.tsx`, `src/store/projectStore.ts` (`resolveConflict` for bytes), `src/app/BibleEditor.tsx` (when step 4 is present), tests.

- [ ] **Step 1: Failing tests** — D8: both pictures shown with sizes and dates; each choice leaves both devices converged after the next sync and no bytes lost unless the writer chose to drop one; `Keep both` adds a second entry in `pictures` and leaves existing references pointing at the first; a conflict between "trashed here" and "replaced there" offers `Keep the picture` and `Keep it in the trash`. Bible entries accept pictures exactly as scenes do (a character's portrait), and `pictureUses` lists them.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: settle picture conflicts; pictures in the story bible`.

---

### Task 8: The assistant and pictures

**Files:** modify the step 3 context builder and fix/continue application, tests.

- [ ] **Step 1: Failing tests** — every request replaces a picture line with `[picture: <description>]` (or `[picture]` for decoration); no image bytes, object URLs or `images/` paths are sent; a fix or a continuation can never add, remove or alter a picture line (a fix that touches one is discarded); the stable block is unchanged by adding a picture to an unrelated scene.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: assistant sees picture descriptions only`.

---

### Task 9: Exports, end-to-end, README

**Files:** modify `src/export/docx.ts`, `src/export/markdown.ts` (when step 6 is present), `src/screenplay/exportPdf.ts` title page (when step 5 is present — cover is **not** added to a script; skip); create `e2e/look.spec.ts`, `e2e/pictures.spec.ts`; modify `README.md`, `docs/screenshots/`.

- [ ] **Step 1: Failing tests, exports** — Word: pictures become inline drawings (`word/media/…`, relationships, content types for each extension), scaled to the text width, with the description as alt text and the caption as a centred paragraph; the cover is the first page when the dialog's new checkbox `Include the cover` is ticked (default on when a cover exists); the file still opens through mammoth and the round-trip text test still passes. Markdown: becomes a zip (`book.md` plus `images/`) only when the book has pictures in the exported part; otherwise a single `.md` as before.
- [ ] **Step 2: e2e** — (look) change typeface, size, spacing and width, reload, still applied; second context with the same settings storage sees them; no request to another origin. (pictures) insert a picture by file and by paste, reload, it is there; set it as cover, see it on the home screen; export zip, import as a new book, picture and cover intact; two contexts with the folder provider: add on one, appears on the other; replace on both → conflict screen → keep both; fill the quota (stubbed estimate) → the refusal message and no broken reference; 390 px wide, no sideways scroll.
- [ ] **Step 3: README** — "Make it yours" (look settings) and "Pictures and cover art" under "Get going", including what happens to location data and that pictures are not sent to Claude; the font licences credited; screenshots.
- [ ] **Step 4:** full suite, typecheck, build, e2e — PASS. **Commit:** `docs: look settings and pictures in the README; e2e; pictures in exports`.

---

## Out of this plan

- Fonts or sizes inside the text (per word, paragraph or chapter); custom uploaded fonts; non-Latin font files (the device options cover other scripts with whatever the device has).
- Picture editing (crop, rotate), text wrap, side-by-side pictures, galleries, resize handles.
- A picture library shared between books; stock art; generating cover art.
- Sending pictures to Claude.
- Pictures inside screenplay scenes; EPUB with cover.

## Self-review

- Every user request is covered: more fonts and sizes (Task 1); a picture store (Tasks 2–4, 6); inserting pictures (Task 5); cover art (Task 6).
- The one deep change is binary files through providers, store, sync and zip (Tasks 2–3); it is first so that everything visible is built on something already synced and tested.
- Types defined before use: provider bytes (2), `Picture` and store methods (3), `intake` (4), picture node (5).

## Documentation rule (added for every step)

The last task of this step also updates `docs/FEATURES.md` (move this step's row from "Planned" to "Available now", in plain words) and `docs/MANUAL.md` (a section for each new screen and action, using the exact on-screen wording, plus new rows in "If something looks wrong"), and the "Last updated" date in both. The reviewer checks every sentence in the two files against the built app.
