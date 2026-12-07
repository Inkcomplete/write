# Inkcomplete Step 6: S3 storage and manuscript export — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (1) A writer can keep books in any S3-compatible storage they own — Amazon S3, Cloudflare R2, Backblaze B2, MinIO and the like — next to the folder, Google Drive and OneDrive choices. (2) A writer can export a novel as a Word document (.docx) or a single Markdown file to send to an editor, an agent or a proofreader.

**Step 5b note (notes):** A new storage provider lists the folders in SYNCED_FOLDERS (src/project/paths.ts), notes/ included, and passes the provider contract suite's notes case; the Word and Markdown exports never read notes/ (step 5b D23); the export help says “Note pages, notes, the story bible and the trash are left out.”

**Scope note:** the spec lists OneDrive in this step. OneDrive was moved into step 2 at the user's request and is already done there, so this step is S3 plus the two exports.

**Architecture:** S3 is one more `StorageProvider` behind the existing interface, run through the same contract suite, so the sync engine, the conflict screen and the top-bar status need no new logic. Requests are signed in the browser with AWS Signature Version 4 using WebCrypto; the object's `ETag` is the revision; writes are conditional (`If-None-Match: *` to create, `If-Match` to replace). The secret access key lives only in the step 3 key vault (encrypted on the device), never in plain storage, never in a URL. The exports are pure functions from a loaded book to bytes: DOCX is a small set of XML parts zipped with `fflate`; Markdown is a string.

**Tech stack:** as steps 1–5. **No new runtime dependencies** — no AWS SDK (it is several hundred kB and this needs seven calls) and no DOCX library.

**Spec:** `docs/superpowers/specs/2026-12-05-inkcomplete-design.md` — §3 ("Export is DOCX and Markdown"), §5.2 (provider interface; "S3 `ETag`"; "a provider that cannot do a conditional write must read-then-compare before writing"), §7 step 6.

**Depends on:** steps 2 and 3 merged (provider interface, contract suite, storage screen, key vault, `appData`). Steps 4 and 5 are not required but, when present, the exports honour them (note pages are left out; screenplays use their own exports). Branch from `main` as `claude/s3-export-step6`.

**Before coding Tasks 2–4, read the current documentation** (training memory is not good enough here; these features are recent and differ by vendor) and record what you found in the task report: Amazon S3 "Conditional requests" (PutObject `If-None-Match`, `If-Match`; DeleteObject `If-Match`), "Signature Version 4" with the published test suite, "ListObjectsV2", and "CORS configuration"; Cloudflare R2 "S3 API compatibility"; Backblaze B2 "S3-compatible API"; MinIO "conditional requests".

---

## Global Constraints

1. **Text is never lost.** The S3 provider passes the full provider contract (`providerContract`) including the failure hooks (`failNext`, `failAfterNext`, offline), and the sync engine's convergence test runs against it. A write whose response is lost must be recoverable exactly as for Drive (the engine's in-flight text memory handles it; the provider must return the true current `ETag` on the next `list`).
2. **No unconditional overwrite, ever.** Every `PUT` carries `If-None-Match: *` or `If-Match`. If the storage does not honour conditions (found by the probe in Task 3), the provider uses read-then-compare and the storage screen says so in plain words; it never silently behaves as if conditions worked.
3. **The secret key is handled like the Claude key.** Stored only inside the vault; shown only as dots after entry; never logged, never put in an error message, never in a query string (no presigned URLs), never in `localStorage` or IndexedDB in plain form, never in a zip export. Requests go only to the endpoint host the writer entered.
4. **Honest words.** UI text never claims more than is true: S3 storage is the writer's own, under their provider's terms; Inkcomplete has no server and never sees the keys or the books.
5. **Exact UI strings** given in a task are used verbatim. Design tokens only; light and dark; keyboard-usable; no sideways page scroll at ≤760 px.
6. **Exports change nothing.** Exporting never writes to the store, never bumps a revision, never triggers a sync. A pending edit is flushed first so the export contains what is on screen.
7. **A novel's existing behaviour and files are untouched**; zip export stays as it is.
8. TDD: failing test first. `npm test`, `npm run typecheck`, `npm run build` pass after every task. Commit per task.

## Review Focus

- Any `PUT` or `DELETE` path without a condition; any place the fallback mode could overwrite a newer remote file.
- The secret key reaching a log, an error string, the DOM as text, or storage outside the vault.
- Signature correctness on awkward inputs: keys with spaces, `+`, non-ASCII titles, empty bodies, query strings with several parameters, a custom port.
- `list` missing objects when there are more than 1,000 (pagination) — a missing file in a listing looks like a deletion to the sync engine.
- DOCX that Word reports as damaged (wrong content types, missing relationship, unescaped XML).

## Decisions made in this plan

Record as rulings; the user can overturn them.

- **D1 Hand-written signing and XML.** SigV4 with WebCrypto, checked against Amazon's published test vectors; responses parsed with `DOMParser`. *Cost if wrong:* an obscure vendor quirk needs a fix here instead of an SDK upgrade.
- **D2 Layout in the bucket:** `<prefix>/<slug>-<id6>/…` per book (slug from the title at creation, `id6` the first six characters of the book id; never renamed), with a marker object `.inkcomplete-book` written first. The app's own files (`settings.json`, `vault.json`) are under `<prefix>/.inkcomplete/`. Default prefix `inkcomplete`.
- **D3 The vault must be unlocked to sync with S3.** When it is locked the top bar shows a new status, `Unlock to keep saving`, with the unlock button; edits keep saving on the device meanwhile. *Cost if wrong:* an extra unlock per session for S3 users; the alternative is a plain-text secret on the device.
- **D4 On a new device the writer types the endpoint and keys again** (they are needed to reach the bucket where the synced vault lives). After that, the vault and settings sync as for Drive.
- **D5 One S3 connection per device.** Several buckets or accounts at once is not in this step.
- **D6 Word export format:** one document; title page (title, author when set); chapters as Heading 1 starting on a new page, deeper folders as Heading 2/3; scenes separated by a centred `* * *` (scene titles are an option, off by default); body in a manuscript style — Times New Roman 12 pt, double spacing, 1.27 cm first-line indent, no indent on the first paragraph after a heading or a break; page numbers in the header from page 2. A4 or US Letter chosen in the dialog, A4 by default.
- **D7 Markdown export:** one `.md` file; `#`/`##`/`###` for folders by depth, `***` between scenes, bold and italic as written; no front matter.
- **D8 What can be exported:** the whole book or one chapter (top-level folder). Note pages and trashed scenes are always left out. Synopsis, labels, status and bible are not exported.

## File Structure

```
src/storage/s3/sigv4.ts         signing                          (new)
src/storage/s3/s3Client.ts      seven calls over fetch           (new)
src/storage/s3/s3Provider.ts    StorageProvider + appData        (new)
src/storage/s3/fakeS3.ts        in-memory S3 for tests           (new)
src/storage/s3/fixtures/        Amazon's SigV4 test vectors      (new)
src/store/projectStore.ts       ProviderId gains 's3'
src/assistant/vault…            vault holds an S3 secret
src/app/StorageScreen.tsx, S3Form.tsx, TopBar.tsx
src/export/manuscript.ts        book → ordered export model      (new)
src/export/docx.ts, markdown.ts                                  (new)
src/app/ExportDialog.tsx                                         (new)
docs/s3-setup.md                                                 (new)
e2e/s3.spec.ts, e2e/export.spec.ts                               (new)
```

---

### Task 1: The vault can hold an S3 secret

**Files:** modify the step 3 vault state module and its tests; `src/store/projectStore.ts` (`ProviderId`).

**Interfaces:**

```ts
type ProviderId = 'gdrive' | 'onedrive' | 'local' | 's3';
// vault contents gain an optional entry, encrypted with the rest:
interface S3Secret { accessKeyId: string; secretAccessKey: string; }
getS3Secret(): S3Secret | null;          // null when locked or not set
setS3Secret(s: S3Secret | null): Promise<void>;
```

- [ ] **Step 1: Failing tests** — a vault file written by step 3 (no S3 entry) still opens and re-saves; set/get/clear round trip through lock and unlock with passphrase and with the passkey path; the encrypted file does not contain the secret or the access key id as a substring; changing the passphrase keeps the S3 secret; clearing the Claude key does not clear the S3 secret and the reverse; the zip export of a book contains neither.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: key vault can hold storage keys`.

---

### Task 2: Signature Version 4

**Files:** create `src/storage/s3/sigv4.ts`, `sigv4.test.ts`, `fixtures/`.

**Interface:**

```ts
export interface SignInput { method: string; url: URL; headers: Record<string, string>; body: Uint8Array; region: string; accessKeyId: string; secretAccessKey: string; now: Date; }
export async function signRequest(i: SignInput): Promise<Record<string, string>>;   // headers to send, incl. authorization, x-amz-date, x-amz-content-sha256, host
```

- [ ] **Step 1: Failing tests** — Amazon's published SigV4 examples for S3 (GET object, PUT object, GET with query parameters, list) reproduce the documented `Authorization` header exactly; canonical URI encoding: space → `%20`, `+` → `%2B`, `/` kept in the path, non-ASCII as UTF-8 percent-encoding, each segment encoded once; query parameters sorted by encoded name then value; header names lower-cased and sorted, values trimmed and inner spaces collapsed; empty body uses the SHA-256 of the empty string; a custom port is part of `host`; the secret never appears in the returned headers.
- [ ] **Step 2–4:** FAIL → implement with `crypto.subtle` (HMAC-SHA-256 chain: date, region, `s3`, `aws4_request`) → PASS. **Commit:** `feat: sign S3 requests in the browser`.

---

### Task 3: S3 client, fake S3, and the conditional-write probe

**Files:** create `src/storage/s3/s3Client.ts`, `fakeS3.ts`, tests.

**Interfaces:**

```ts
export interface S3Config { endpoint: string; region: string; bucket: string; prefix: string; pathStyle: boolean; }
export interface S3Client {
  head(key: string): Promise<{ etag: string; modified: string } | null>;
  get(key: string): Promise<{ text: string; etag: string } | null>;
  put(key: string, text: string, cond: { ifNoneMatch: true } | { ifMatch: string }): Promise<{ etag: string }>;   // throws ConflictError on 412 (and on 409 ConditionalRequestConflict)
  del(key: string, ifMatch: string): Promise<void>;
  list(prefix: string, delimiter?: '/'): Promise<{ objects: { key: string; etag: string; modified: string }[]; folders: string[] }>;   // follows every continuation token
  probe(): Promise<{ conditionalPut: boolean; conditionalDelete: boolean }>;
}
export function createFakeS3(opts?: { conditionalPut?: boolean; conditionalDelete?: boolean; pageSize?: number }): { fetch: typeof fetch; objects: Map<string, …>; failNext(…): void; failAfterNext(…): void; setOffline(b: boolean): void };
```

- [ ] **Step 1: Failing tests** against the fake (the fake checks every request's signature with Task 2's code and rejects unsigned ones) — each call; `list` across three pages returns everything; keys are encoded once; virtual-hosted (`https://bucket.host/key`) and path-style (`https://host/bucket/key`) URLs; errors mapped: 401/403 → `AuthRequiredError` (message `The storage refused these keys.`), `RequestTimeTooSkewed` → `AuthRequiredError` (`This device's clock is wrong, so the storage refused the request. Set the clock and try again.`), 404 `NoSuchBucket` → `RemoteGoneError`, network failure and CORS failure (a `TypeError` from `fetch`) → `OfflineError`, 412/409 → `ConflictError`, 5xx and 503 `SlowDown` retried three times with backoff then `OfflineError`; the secret is in no thrown message. **Probe:** writes `<prefix>/.inkcomplete/probe-<random>` with `If-None-Match: *`, writes it again the same way and expects 412, replaces it with a wrong `If-Match` and expects 412, deletes it with a wrong `If-Match` and expects 412, then deletes it; reports what the storage honoured; leaves nothing behind even when a step fails.
- [ ] **Step 2–4:** FAIL → implement → PASS. ETags are compared as opaque strings including their quotes. Bodies are sent as UTF-8 with `content-type: text/plain; charset=utf-8`. **Commit:** `feat: S3 client with conditional writes`.

---

### Task 4: S3 provider

**Files:** create `src/storage/s3/s3Provider.ts` + test; register in the provider registry (`getProvider('s3')`).

- [ ] **Step 1: Failing tests** — `providerContract('s3', …)` passes against the fake in three modes: full conditional support; no conditional delete; no conditional support at all (fallback). `createProject` writes the marker then returns `{ id: '<slug>-<id6>', title }`; `listProjects` lists folders under the prefix that hold a marker and reads each `project.json` for the title (a folder with a marker but no `project.json` yet is listed with its slug as title, so a lost-response retry finds it); `list` strips the book prefix and hides the marker; every method throws `RemoteGoneError` when the marker is gone; `isConnected()` is false while the vault is locked and every call then throws `AuthRequiredError` without making a request; `appData` (step 3's interface) reads and writes `<prefix>/.inkcomplete/settings.json` and `vault.json` conditionally. **Fallback mode:** `write` does `head` → compare → `put` → `head` again and throws `ConflictError` if the final ETag is not the one its own `put` returned; `remove` does `head` → compare → `del`. Run the step 2 sync-engine convergence test with this provider in each mode (≥300 seeds each) with the text-survival oracle.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: S3 storage provider`.

---

### Task 5: S3 in the storage screen, and setup guide

**Files:** create `src/app/S3Form.tsx` + test, `docs/s3-setup.md`; modify `src/app/StorageScreen.tsx`, `src/app/TopBar.tsx`, the sync status store, the privacy page, tests.

**Strings.** Choice title `S3-compatible storage`, description `Amazon S3, Cloudflare R2, Backblaze B2, MinIO and others. For people who already have a bucket.` Fields: `Endpoint` (help `For example https://s3.eu-north-1.amazonaws.com or your R2 or MinIO address.`), `Region` (help `Use "auto" for Cloudflare R2.`), `Bucket`, `Folder in the bucket` (default `inkcomplete`), `Access key ID`, `Secret access key` (password field), checkbox `Use path-style addresses` (help `Needed for MinIO and most self-hosted storage.`). Button `Connect`. While checking: `Checking the storage…`. Success: `Connected. Your books will be saved to <bucket>.` Fallback mode notice: `This storage cannot check for changes while saving. Inkcomplete checks before and after each save instead. Avoid writing the same scene on two devices at the same moment.` CORS failure: `The storage did not answer the browser. It usually means the bucket's CORS settings do not allow this site. See the setup guide.` (link to the guide). Vault not set up: `First choose a passphrase to protect your keys.` leading into the step 3 vault setup. Top bar: `Saved to S3 storage`; locked: `Unlock to keep saving` (D3). `Disconnect` removes the secret from the vault and keeps the books on the device.

- [ ] **Step 1: Failing tests** — every string; `https://` required (plain `http://` allowed only for `localhost` and `127.0.0.1`, otherwise `The endpoint must start with https://`); the secret field is never echoed back and is cleared from component state after `Connect`; connect runs the probe and stores `S3Config` (not the secret) in settings and the secret in the vault; a failed connect stores nothing; the status mapping for S3 including locked; the storage screen and privacy page carry the ownership statement for S3 (`Your books are stored in your own bucket, under your storage provider's terms. Inkcomplete has no server and never sees your keys or your books.`).
- [ ] **Step 2–4:** FAIL → implement → PASS. Check the app's Content-Security-Policy, if one is set, allows `connect-src` to a user-entered host; if it does not, say so in the report and loosen only `connect-src`.
- [ ] **Step 5: `docs/s3-setup.md`** — in plain words: create a bucket; create an access key limited to that bucket (give the minimal Amazon IAM policy: `s3:ListBucket` on the bucket, `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on `bucket/inkcomplete/*`); the CORS rule to paste (origin `https://inkcomplete.github.io`, methods GET, PUT, DELETE, HEAD, allowed headers `*`, **expose header `ETag`**), with the exact form for Amazon S3 (JSON), Cloudflare R2 and Backblaze B2, and the MinIO note; what to type in each field for each of the four; what the fallback notice means; that anyone holding the keys can read the books, so use a key for this bucket only. Take the vendor specifics from the documentation read at the start, with links.
- [ ] **Commit:** `feat: connect S3-compatible storage; setup guide`.

---

### Task 6: Export model

**Files:** create `src/export/manuscript.ts` + test.

**Interface:**

```ts
export type Inline = { text: string; bold?: boolean; italic?: boolean };
export type Block =
  | { kind: 'title'; title: string; author?: string }
  | { kind: 'heading'; depth: 1 | 2 | 3; text: string }
  | { kind: 'sceneTitle'; text: string }
  | { kind: 'break' }
  | { kind: 'para'; runs: Inline[]; first: boolean };   // first = follows a heading or break
export function buildManuscript(input: { manifest: Manifest; scenes: { meta: SceneMeta; body: string }[] }, opts: { chapterId?: string; sceneTitles: boolean }): Block[];
```

- [ ] **Step 1: Failing tests** — binder order; folder depth → heading depth (deeper than 3 stays 3); folder numbering words follow the level (`Chapter 3: The Crossing` when the folder has level `chapter` and a title, `Chapter 3` when the title is empty, the bare title when it has no level); a `break` between consecutive scenes but not after a heading or before the next heading; an empty scene produces no blocks and no doubled break; note pages (step 4) and trashed scenes are left out; `chapterId` limits to that folder and drops the title block; Markdown from the scene body is parsed with the editor's own parser (`src/editor/markdown.ts`) so bold and italic match what the writer sees, and a literal `*` the editor shows as text stays text; `first` is set correctly.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: manuscript export model`.

---

### Task 7: Word export

**Files:** create `src/export/docx.ts` + test.

**Interface:** `buildDocx(blocks: Block[], opts: { paper: 'a4' | 'letter'; title: string; author?: string }): Uint8Array`.

Parts: `[Content_Types].xml`, `_rels/.rels`, `word/document.xml`, `word/styles.xml`, `word/settings.xml`, `word/header1.xml`, `word/_rels/document.xml.rels`, `docProps/core.xml`. Styles: `Normal` (D6), `Heading1`–`Heading3`, `Title`, `Author`, `SceneBreak`, `FirstParagraph`. Headings use real heading styles so Word's navigation pane and a later import see the structure.

- [ ] **Step 1: Failing tests** — the bytes unzip (with `fflate`) to exactly those parts; every XML part is well-formed (`DOMParser`); `&`, `<`, `>`, quotes escaped; characters XML 1.0 forbids are removed; leading/trailing spaces in a run keep `xml:space="preserve"`; bold → `<w:b/>`, italic → `<w:i/>`; Heading 1 has `pageBreakBefore`; first paragraphs have no indent; page size matches `paper`; header shows the page number field and is suppressed on the first page; `core.xml` carries title and author and **no timestamp that makes two exports of the same book differ** (byte-identical output for identical input — makes the test stable and the file diffable). **Round trip:** `importDocx(buildDocx(buildManuscript(book)))` (step 1's importer, through mammoth) gives the same chapters, the same scene count and the same paragraph text with bold and italic, for the sample book and for a generated one with awkward characters (`<`, `&`, emoji, right-to-left text, a 20,000-word scene).
- [ ] **Step 2–4:** FAIL → implement → PASS. If LibreOffice is available in the environment (`soffice --headless --convert-to pdf`), convert the sample and attach page 1 as an image to the report; if it is not, say so. **Commit:** `feat: export a book as a Word document`.

---

### Task 8: Markdown export and the export dialog

**Files:** create `src/export/markdown.ts` + test, `src/app/ExportDialog.tsx` + test; modify `src/app/ImportExport.tsx`.

**Strings.** Button `Export…` opens a dialog titled `Export "<title>"`. `Format`: radio `Word document (.docx)` (default), `Markdown (.md)`, `Book as a zip file (full backup)`. `What to export`: select `The whole book` then one entry per chapter. Checkbox `Include scene titles`. `Paper size` (Word only): `A4`, `US Letter`. Field `Author` (saved to the book, shared with the screenplay title page when step 5 is present). Help under the zip choice: `The zip holds everything, including notes, labels and the trash. Use it to back up or move the book.` Help under the others: `For sending to someone to read. Note pages, the story bible and the trash are left out.` Buttons `Export` and `Cancel`. Result in the status line: `Exported <n> words to <file name>.`

- [ ] **Step 1: Failing tests** — Markdown output per D7; characters that would turn into formatting are escaped the same way the editor's serialiser does; importing the exported Markdown with step 1's importer gives the same structure and text (round trip, with scene titles on and off); the dialog: every string, choices remembered per book in settings, zip choice hides the options that do not apply, focus trapped and returned to the `Export…` button, a pending edit is flushed before building (type, export immediately, the last word is in the file), nothing is written to the store by exporting (constraint 6), file names are the title made safe plus the extension and `- <chapter title>` for one chapter; for a screenplay (step 5) the dialog offers that step's formats instead.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: export dialog with Word and Markdown`.

---

### Task 9: End-to-end, README, manual checks

**Files:** create `e2e/s3.spec.ts`, `e2e/export.spec.ts`; modify `README.md`, `docs/screenshots/`.

- [ ] **Step 1: e2e, S3** — serve the fake S3 from Task 3 over real HTTP on localhost inside the test (it then also exercises real CORS preflights: the fake answers `OPTIONS` and exposes `ETag` only when configured to). (1) Set up the vault, connect, create a book, type, see `Saved to S3 storage`; (2) second browser context connects to the same bucket, opens the book, edits another scene, both converge; (3) edit the same scene on both → conflict screen, no text lost; (4) lock the vault → `Unlock to keep saving`, typing still saves on the device, unlock → it syncs; (5) fake without `ETag` exposed or without CORS → the CORS message with the guide link, nothing stored; (6) fake without conditional writes → the fallback notice, and the two-device run still converges; (7) search every request URL, the page's storage and the console for the secret: not found.
- [ ] **Step 2: e2e, export** — export the sample book as Word and Markdown, check the downloads (zip signature and `word/document.xml` containing a known sentence; Markdown text), import each into a new book and compare structure and word count; export one chapter; nothing in the run changes the book's revision.
- [ ] **Step 3: README** — add S3 to the storage choices and to "Your books are yours"; add "Send your book to someone" under "Get going" (Word and Markdown, what is left out); remove "OneDrive and S3 storage" and DOCX from "What's next"; link `docs/s3-setup.md`; screenshot of the export dialog.
- [ ] **Step 4: Manual checks for the user** (list in the report; do not claim them done): connect a real bucket (Cloudflare R2 has a free tier; Amazon S3 is the reference) following `docs/s3-setup.md` on two devices; open an exported `.docx` in Microsoft Word and in Google Docs and confirm it opens without a repair prompt and the chapters appear in the navigation pane.
- [ ] **Step 5:** full suite, typecheck, build, e2e — PASS. **Commit:** `docs: S3 storage and manuscript export in the README; e2e`.

---

## Out of this plan

- More than one S3 connection; moving a book between storage providers in one step (today: stop syncing, then link to the other).
- Presigned or shared links; server-side encryption options; object versioning as a history view; client-side encryption of books in the bucket.
- WebDAV, Dropbox, iCloud, Nextcloud.
- EPUB, typeset PDF for novels, tracked changes or comments in Word, custom Word templates, per-chapter files.
- Exporting the story bible, synopses or the plot grid.

## Self-review

- Spec §5.2: provider id `s3`, ETag as revision, read-then-compare when conditions are unsupported (Tasks 3, 4). §3: DOCX and Markdown export (Tasks 6–8). §7 step 6: S3-compatible and DOCX export; OneDrive already delivered in step 2.
- Beyond the spec's wording, by ruling: the vault holds the S3 secret and must be unlocked to sync (D3); a new top-bar status `Unlock to keep saving`; export of a single chapter and paper size (D6, D8).
- Risks carried: vendor differences in conditional requests (handled by the probe and fallback, confirmed only against a fake until the user connects a real bucket); Word acceptance of the hand-built file (structural and round-trip tests here, real Word check by the user).
- Types defined before use: `S3Secret` (1), `signRequest` (2), `S3Client`/fake (3), provider (4), `Block` (6), `buildDocx` (7).

## Documentation rule (added for every step)

The last task of this step also updates `docs/FEATURES.md` (move this step's row from "Planned" to "Available now", in plain words) and `docs/MANUAL.md` (a section for each new screen and action, using the exact on-screen wording, plus new rows in "If something looks wrong"), and the "Last updated" date in both. The reviewer checks every sentence in the two files against the built app.
