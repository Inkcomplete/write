# Inkcomplete Step 11: Sharing — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The writer can share a chapter or the whole book as a Word copy: by email, as a Google Docs link or as a OneDrive link. Every share is listed in the book, can be updated, and a link can be removed.

Notes (comments) were built in step 5b; see docs/superpowers/plans/2026-12-06-inkcomplete-procrastinote.md. What this plan says about comments was trimmed on 7 December 2026 (step 5b Task 13): only sharing, and open notes in a Word copy, are left here.

**Not in the spec.** Chosen by the user as step 11 ("Sharing" in `docs/FEATURES.md`; first planned as "Comments and sharing"). This plan is its design; the decisions below stand in for a spec section and the user can overturn them. The product owner's sharing requirements are quoted in Tasks 9–12 and followed as written.

**Architecture:** Notes already live in the book under `notes/` (step 5b). Shares are files in the book too, one per share under `shares/`. Sharing builds the Word file with step 6's `buildManuscript` and `buildDocx`, then hands it to one of three targets: the browser's share menu or a download (email), the writer's own Google Drive (converted to a Google Doc, then an "anyone with the link" permission), or the writer's own OneDrive app folder (then a view link from Microsoft Graph). Every request goes from the browser straight to Google or Microsoft. **There is no server, and this step adds none.**

**Tech stack:** as before. **No new runtime dependencies.**

**Depends on:** step 2 (sync engine, Google Drive, and OneDrive from step 2 Task 12), step 4 (labels and sections), step 5b (notes: `useNotes`, `placeOf`, `findAnchor`, `SYNCED_FOLDERS`), step 6 (Word export: `buildManuscript`, `buildDocx`, `ExportDialog`) and step 8 (trash, `keep()`) merged to `main`. Honours steps 3, 5, 7 and 9 where present (assistant notes, `src/project/paths.ts`, pictures in exports, EPUB and print). Branch from `main` as `claude/sharing-step11`.

**Before coding Tasks 10 and 11, try to read the current documentation** for every request in the table "API details to verify by hand" at the end of this plan, and record in the task report which rows you could confirm and what differed. The build environment may not reach `developers.google.com` or `learn.microsoft.com`; if it cannot, implement exactly what the table says, say so in the report, and leave every row for the owner's check.

---

## Global Constraints

1. **No server, ever.** Nothing in this step sends anything to the Inkcomplete project. Requests go only to: `https://accounts.google.com` and `https://www.googleapis.com` after the writer chooses a Google Docs link (or already uses Google Drive); `https://login.microsoftonline.com` and `https://graph.microsoft.com` after the writer chooses a OneDrive link (or already uses OneDrive). Email sharing makes no request at all. The service worker never caches these hosts.
2. **Text is never lost, and neither are notes.** Sharing never writes under `notes/` (step 5b constraint 1). Share files are never deleted (D12). Every write that replaces a share file goes through `keep()` (step 8 constraint 1).
3. **Scene files do not change because of sharing.** Sharing writes only its share record under `shares/`. A book with no shares is byte-for-byte unchanged and syncs exactly as before.
4. **Older versions are safe.** A device still running an earlier version ignores `shares/` (the Drive, folder and OneDrive providers list only the folders they know) and never deletes them. A test proves it for each provider by listing a book that holds them with the old folder list.
5. **Notes stay private unless the writer asks.** Notes never appear in Markdown, EPUB or print exports, reach Claude only by step 5b's Ask box, and appear in a Word file (export or share) only when the writer ticks `Include open notes`. The zip backup holds them, because it holds everything.
6. **Honest words.** Every screen that makes a link says that anyone who has the link can open that copy. Every share screen says a share is a copy of the text as it is now. No text claims a link can be taken back from someone who already opened or downloaded the copy.
7. **Smallest permissions.** Google: no new scope; `drive.file` is enough (decision D14). Microsoft: `Files.ReadWrite.AppFolder` and `offline_access` as now; `Files.ReadWrite` is asked for only at the moment the writer first shares through OneDrive, only if Microsoft refuses the link without it, and only after a screen explains why (D15).
8. **Tokens stay in memory.** No access or refresh token is written to `localStorage`, IndexedDB, a book file, a share record or a log. A share record holds the link, the file id and the permission id, never a token.
9. **Exact UI strings** as given, in UK English. Design tokens only, light and dark themes; every new screen is usable with the keyboard alone, keeps focus visible, returns focus to a sensible place after a dialog, and has no sideways page scroll at 390 px wide. Highlighted text is marked by underline and background together, never colour alone.
10. TDD: failing test first. `npm test`, `npm run typecheck` and `npm run build` pass after every task. Commit per task.

## Review Focus

- Any write to a scene or note file caused by sharing (constraints 2 and 3).
- Note text reaching an export or a shared copy without `Include open notes`.
- A token in a URL, a log, storage or a share record; any request to a host outside constraint 1.
- A share screen that implies the copy is live, private or recallable.
- "Stop sharing" reporting success while the link still works (a failed permission removal must say so).

## Decisions made in this plan

Record these as rulings; the user can overturn them.

- **D1–D10 (comments) were replaced by step 5b's notes.** One file per event under `notes/`, anchors in the note file, finding the words again, refresh on leave, where notes go, folding, the trash as an event, the optional name, the label filter and Claude's notes as notes are decided in docs/superpowers/plans/2026-12-06-inkcomplete-procrastinote.md ("Decisions made in this plan" and the table "Step 11 decisions, one by one").
- **D11 Notes in Word files:** only open notes, and of them only notes on words in a scene and notes on a whole scene, each as one Word comment in the margin over its words; replies follow inside the same Word comment as paragraphs `<name>, <date>: <text>` (or `<date>: <text>` with no name); a whole-scene note sits on the scene's first paragraph; a note whose words were not found sits on the scene's first paragraph and starts `(The words this note was on have changed.)`. Notes on chapters, the story bible, the plot grid, note pages and loose notes are left out; deciding otherwise is this step's call. Word's own threaded replies need extra parts that Google Docs and older Word ignore, so they are not used.
- **D12 Shares:** one file per share, `shares/<id>.md` (front matter plus one plain sentence for anyone reading the folder). Share files are never deleted: `Remove from this list` sets `removedAt`. *Why:* no deletion cases in sync, and the list keeps an honest record. Two devices changing one record merge by the rule in Task 4.
- **D13 Where shared copies live:** Google Drive `My Drive › Inkcomplete › Shared copies` (the folder is found by its `appProperties` mark, not its name, so a book titled "Shared copies" cannot be confused with it); OneDrive `Apps › Inkcomplete › Shared copies` inside the app folder. The copy is named like the step 6 export file without the extension: `<book title>` or `<book title> - <chapter title>`.
- **D14 Google needs no new permission.** `drive.file` gives full access, including sharing, to files the app itself created; the shared copy is one. The writer chooses `View` (default) or `Comment` for "anyone with the link", and can change it later.
- **D15 OneDrive and the extra permission.** Microsoft's documentation lists `Files.ReadWrite` as the least permission for creating a sharing link, and does not list `Files.ReadWrite.AppFolder`. We could not establish that the app-folder permission is enough. So the app first tries with the permission it has; if Microsoft refuses, it explains on screen and, only if the writer agrees, asks for `Files.ReadWrite` (the smallest permission Microsoft lists for links). OneDrive links are view-only (`"type": "view"`, `"scope": "anonymous"`). The owner's manual check records which path real accounts take.
- **D16 A share is a snapshot.** `Update the shared copy` replaces the copy's content in place, so the link stays the same. If Google refuses to replace a Google Doc's content from a Word file, the app makes a new copy with the same access, removes the old one's link, moves the old copy to the Drive trash and says plainly that the link has changed.
- **D17 Email:** the browser's share menu with the Word file where `navigator.canShare({ files })` says yes (Safari on iPhone, iPad and Mac, Chrome on Android); otherwise the file is downloaded and a `mailto:` link opens an email, and the screen says the browser cannot attach the file. Desktop Chrome and Edge only share an allowed list of file types that does not include `.docx`, so most computer users will see the fallback; this is expected. Email shares are listed too, marked `A copy sent by email cannot be taken back.`
- **D18 Stop sharing** removes the link permission. Deleting the copy is a separate tick box, off by default, and moves the copy to the Google Drive trash or the OneDrive recycle bin (recoverable there), never deletes it outright.
- **D19 What can be shared:** the whole book or one chapter (a top-level folder), as in step 6 D8. Note pages, the story bible and the trash are always left out.
- **D20 Sharing does not depend on where the book is kept.** A book kept only on this device can still be shared as a Google Docs or OneDrive link; the copy goes to the writer's own Drive or OneDrive after sign-in.
- **D21 The sharing HTTP helper is a small separate module,** not a refactor of `gdriveProvider.ts`. *Why:* the sync provider is the most tested and most delicate code in the app; sharing must not risk it. The cost is about 80 duplicated lines (timeout, one retry after 401, backoff on 429 and 5xx).
- **D22 Importing comments from a returned Word file is out of scope** (kept by step 5b, "Out of this plan"). The step 1 importer (mammoth) drops comments, and matching a reader's comments to text that has since changed needs its own design. `docs/FEATURES.md` lists it under "Not planned".

## File Structure

```
src/project/paths.ts             sharePath, isSharePath; shares in SYNCED_FOLDERS
src/store/projectStore.ts        share methods
src/sync/autoMerge.ts            mergeShareRecord — pure                            (new)
src/storage/gdriveProvider.ts, localProvider.ts, onedriveProvider.ts   list shares/ (through SYNCED_FOLDERS)
src/io/zip.ts                    import accepts shares/<id>.md
src/export/manuscript.ts, docx.ts, src/app/ExportDialog.tsx   Include open notes
src/share/types.ts, shareRecord.ts, buildShareFile.ts, emailShare.ts               (new)
src/share/http.ts                small fetch helper for sharing (D21)               (new)
src/share/googleShare.ts, onedriveShare.ts                                          (new)
src/storage/microsoftAuth.ts     share permission on request
src/storage/testing/fakeDrive.ts, fakeGraph.ts   conversion, permissions, links
src/app/ShareDialog.tsx, SharingView.tsx                                            (new)
src/app/router.ts                #/p/<id>/sharing
e2e/sharing.spec.ts                                                                 (new)
docs/manual-checks.md            "For you to check"                                 (new if absent)
```

---

### Task 1: Share files in the book format

**Files:** modify `src/project/paths.ts` and its test, `src/io/zip.ts` and its test, and the providers' tests.

**Interfaces:**

```ts
// paths.ts
sharePath(id: string): string;        // shares/<id>.md
isSharePath(path: string): boolean;
// SYNCED_FOLDERS gains 'shares' (step 5b added 'notes'); the providers list it through SYNCED_FOLDERS
```

- [ ] **Step 1: Failing tests** — `sharePath` and `isSharePath`, junk paths → `false`; `parsePath` and `splitBookPath` return `null` for every `shares/` path (as for `notes/`); every provider's contract suite still passes and a new case writes, lists, reads and overwrites `shares/<id>.md`; **constraint 4:** each provider, constructed with the old folder list (step 5b's, `['manuscript', 'bible', 'trash', 'notes']`, plus `images` when step 7 is present), lists a book holding `shares/` without it and a full sync pass on it neither deletes nor changes it; zip export includes `shares/` and zip import brings it back (only `shares/<id>.md` with an id the app could have made); a zip from step 10 imports unchanged.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: share files in the book format`.

---

### Tasks 2, 3, 5, 6 and 7 (comments): replaced by step 5b

Anchors (Task 2), comments in the store with threads and the trash (Task 3), comments in the editor (Task 5), the comments panel and Claude's notes as comments (Task 6) and the Review list (Task 7) were built as notes in step 5b; see docs/superpowers/plans/2026-12-06-inkcomplete-procrastinote.md.

---

### Task 4: Sync rules for shares

**Files:** create `src/sync/autoMerge.ts` + test; modify `src/sync/syncEngine.ts`, `src/sync/syncEngine.test.ts`, `src/store/projectStore.ts`.

A conflict on a `shares/` path is settled by the engine at once and never reaches the conflict screen. (The comment half of this task was dropped: notes never conflict, step 5b D1.)

- **Share file** (`mergeShareRecord(local, remote)`): `sharedAt` the earlier; `updatedAt` the later, and `link`, `remoteId`, `permissionId` and `linkCreatedAt` from the side with the later `linkCreatedAt`; `access` from the side with the later `accessChangedAt`; `stoppedAt`, `copyDeletedAt` and `removedAt` the earliest that is set, but `stoppedAt` and `copyDeletedAt` are dropped when they are earlier than the merged `linkCreatedAt` (a newer link was made after the stop, so the list must show it as active); unknown keys from both, this device's winning.

- [ ] **Step 1: Failing tests** with two stores and two providers (as step 2 Task 4): a share updated on A and stopped on B → stopped; a share stopped on B and then re-made with a new link on A (Google fallback, D16) → active with A's link; extend the convergence test with share record changes, ≥300 seeds.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: share records merge across devices`.

---

### Task 8: Open notes in Word files, on request

**Files:** modify `src/export/manuscript.ts`, `src/export/docx.ts`, `src/app/ExportDialog.tsx` and their tests.

**Interfaces** (additive; existing calls are unchanged):

```ts
// manuscript.ts: Inline gains two optional fields; Markdown, EPUB and print ignore them
export type Inline = { text: string; bold?: boolean; italic?: boolean; startComments?: number[]; endComments?: number[] };
export interface ExportComment { n: number; author: string; at: string; paragraphs: string[]; }   // paragraphs per D11
buildManuscript(input, opts: { chapterId?: string; sceneTitles: boolean; notes?: Note[] }): Block[];
export function exportNotes(notes: Note[]): ExportComment[];     // open notes on words and whole scenes only, numbered in book order
// docx.ts
buildDocx(blocks: Block[], opts: { paper: 'a4' | 'letter'; title: string; author?: string; comments?: ExportComment[] }): Uint8Array;
```

With notes, `buildDocx` adds `word/comments.xml` (`<w:comments>` holding one `<w:comment w:id w:author w:date w:initials>` per comment, each paragraph a `<w:p>`), the content-type override `application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml` for `/word/comments.xml`, and the relationship type `http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments` with target `comments.xml`; in `document.xml` each range is `<w:commentRangeStart w:id="n"/>` … `<w:commentRangeEnd w:id="n"/><w:r><w:commentReference w:id="n"/></w:r>`.

**Strings.** Export dialog, Word only: checkbox `Include open notes` (off by default, not remembered between exports), help `Open notes on the text become Word comments in the margin, with their replies. Resolved notes are left out.`

- [ ] **Step 1: Failing tests** — without notes the output is byte-identical to step 6 (and step 9's EPUB and PDF are unchanged); with notes: the parts list gains exactly `word/comments.xml`; every XML part is well-formed; ranges are split correctly across bold and italic runs and across paragraphs; a whole-scene note and a note whose words were not found sit on the scene's first paragraph (D11); replies appear as `<name>, <date>: <text>` paragraphs; resolved and trashed notes, and notes on anything but a scene's words or whole scene, are absent; author names and texts are escaped; the step 1 importer still reads the file (mammoth ignores comments); Markdown export with notes present contains no note text; the checkbox is off each time the dialog opens; the zip export contains `notes/` whatever the checkbox says.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: include open notes in a Word export on request`.

---

### Task 9: Share records, the Share dialog and sharing by email

**Files:** create `src/share/types.ts`, `src/share/shareRecord.ts`, `src/share/buildShareFile.ts`, `src/share/emailShare.ts`, `src/app/ShareDialog.tsx` and tests; modify `src/app/TopBar.tsx`, `src/app/BinderRow.tsx` (chapter menu), `src/store/projectStore.ts`, `src/app/app.css`.

**Interfaces:**

```ts
export type ShareWhere = 'gdocs' | 'onedrive' | 'email' | 'device';
export interface ShareRecord {
  id: string;
  what: { kind: 'book' } | { kind: 'chapter'; chapterId: string };
  title: string;                       // "The Crossing" or "The Crossing - Chapter 3: The Storm", as at the time
  where: ShareWhere;
  access: 'view' | 'comment' | null;   // null for email and device
  link: string | null; remoteId: string | null; permissionId: string | null;
  fileName: string;
  options: { sceneTitles: boolean; notes: boolean; paper: 'a4' | 'letter' };
  sharedAt: string; updatedAt: string; linkCreatedAt: string | null; accessChangedAt: string | null;
  stoppedAt: string | null; copyDeletedAt: string | null; removedAt: string | null;
  extra?: Record<string, unknown>;
}
parseShareRecord(text: string): ShareRecord | null;
serializeShareRecord(r: ShareRecord): string;    // body: one sentence, e.g. `Shared copy of "The Crossing" on Google Docs, made on 5 December 2026.`
// ProjectStore
listShares(projectId): Promise<ShareRecord[]>;   // removedAt set → left out
saveShare(projectId, r: ShareRecord): Promise<void>;   // keep() before replacing
// buildShareFile.ts — flushes a pending edit first; writes nothing (step 6 constraint 6)
buildShareFile(projectId: string, what: ShareRecord['what'], options: ShareRecord['options']): Promise<{ bytes: Uint8Array; fileName: string; title: string }>;
// emailShare.ts
shareByEmail(file: { bytes: Uint8Array; fileName: string; title: string }, nav?: Navigator): Promise<'shared' | 'cancelled' | 'fallback'>;
emailFallbackLink(title: string): string;   // mailto:?subject=<title>&body=<body>, RFC 6068 encoded
```

`buildShareFile` uses step 6's `buildManuscript`, `exportNotes` (Task 8) and `buildDocx`, and step 6's export file-name rule (move it to `src/export/fileName.ts` as `exportFileName(bookTitle, chapterTitle?, ext)` if it is not already its own function). `shareByEmail` builds a `File` with type `application/vnd.openxmlformats-officedocument.wordprocessingml.document`, calls `navigator.canShare({ files: [file] })`, and only if that is `true` calls `navigator.share({ files: [file], title })`; an `AbortError` is `cancelled`; anything else, or no `canShare`, downloads the file and returns `fallback`.

**Strings.** Top bar button `Share…`; chapter menu item `Share this chapter…`. Dialog title `Share "<title>"`. `What to share`: `The whole book`, then each chapter. `How to share`: radio `By email`, `As a Google Docs link`, `As a OneDrive link`; disabled with `Google Docs links are not set up on this copy of Inkcomplete.` / `OneDrive links are not set up on this copy of Inkcomplete.` when the client id is empty. Under the Google choice: `Anyone with the link can` with radio `View` (default) and `Comment`. Under the OneDrive choice: `Anyone with the link can view.` Checkboxes `Include scene titles` and `Include open notes` (off). `Paper size`: `A4`, `US Letter`. Snapshot text, always shown: `This shares a copy of the text as it is now. Changes you make later are not sent until you choose "Update the shared copy".` Link warning, under either link choice: `Anyone who has the link can open this copy without signing in, and can pass the link on.` Buttons `Share` and `Cancel`. Progress: `Making the Word copy…`. Email, share menu done: status `Shared "<title>".` Email fallback screen: heading `Send it by email`, text `Your browser cannot attach the file to an email by itself. The file "<file name>" has been downloaded. Choose "Write the email", then attach the file to it yourself.`, buttons `Write the email` (the `mailto:` link), `Download again`, `Done`. The `mailto:` body: `I am sending you "<title>" as a Word document. It is attached to this email.`

- [ ] **Step 1: Failing tests** — record round trip and unknown keys; `listShares` hides removed ones; the dialog: every string, the chapter preselected when opened from a chapter, a book with no chapters offers only the whole book, the Google and OneDrive choices disabled without their client id, `Include open notes` passed through to the file; a pending edit is in the file (type, share at once, the last word is in the Word file); sharing writes nothing to the book except the share record; `shareByEmail` with a stubbed `navigator` in each case (`canShare` true and `share` resolves → `shared` and a record `where: 'device'`; `share` rejects with `AbortError` → `cancelled` and no record; `canShare` false or absent → download, `fallback`, a record `where: 'email'`); the `mailto:` link encodes quotes, ampersands and non-ASCII titles; focus is trapped in the dialog and returns to the button that opened it; at 390 px the dialog fits without sideways scroll; no network request in any email path.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: share dialog and sharing by email`.

---

### Task 10: Sharing as a Google Docs link

**Files:** create `src/share/http.ts`, `src/share/googleShare.ts` and tests; modify `src/storage/testing/fakeDrive.ts` and its test, `src/app/ShareDialog.tsx`, `src/storage/providers.ts` (export `getGoogleAuth` use only; no change to `GDriveProvider`).

**Interfaces:**

```ts
// types.ts
export interface LinkTarget {
  where: 'gdocs' | 'onedrive';
  isConfigured(): boolean;
  create(input: { shareId: string; bookId: string; name: string; docx: Uint8Array; access: 'view' | 'comment' }, step: (s: 'upload' | 'link') => void): Promise<{ remoteId: string; permissionId: string; link: string }>;
  update(r: ShareRecord, docx: Uint8Array): Promise<{ remoteId: string; permissionId: string; link: string; linkChanged: boolean }>;
  setAccess(r: ShareRecord, access: 'view' | 'comment'): Promise<void>;   // gdocs only
  stop(r: ShareRecord): Promise<void>;          // a missing permission or file counts as done
  deleteCopy(r: ShareRecord): Promise<void>;    // to the trash or recycle bin; missing counts as done
}
export class ShareError extends Error { constructor(readonly code: 'signin' | 'offline' | 'not-allowed' | 'gone' | 'full' | 'needs-permission' | 'refused', message: string) }
// http.ts (D21): authorised fetch with a 30 s timeout (120 s for uploads), token in the header only,
// one retry after 401 with a fresh token, 429 and 5xx retried 3 times (Retry-After honoured), TypeError → offline
createShareHttp(getToken: (interactive: boolean) => Promise<string>, invalidate: () => void, fetchImpl?: typeof fetch): ShareHttp;
// googleShare.ts
export function googleShareTarget(auth: Pick<GoogleAuth, 'getToken' | 'invalidate' | 'isConfigured'>, fetchImpl?: typeof fetch): LinkTarget;
```

Requests, exactly (each also in the verification table): find the `Inkcomplete` folder with the same query the Drive provider uses, lowest id if several, create it if none; find `Shared copies` by `'<rootId>' in parents and mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='inkcompleteShared' and value='1' } and trashed = false`, else create it with that `appProperties`; upload with conversion (G1); add the permission (G2) with `role` `reader` for `View` or `commenter` for `Comment`, `type` `anyone`, `allowFileDiscovery` `false`; the link is the `webViewLink` returned by G1. `update`: G7 to check the file is still there, then G5; on a 400 or 403 from G5, D16's fallback (new copy by G1 and G2 with the same access, G4 and G6 on the old one, `linkChanged: true`). `setAccess`: G3. `stop`: G4. `deleteCopy`: G6. The token comes from `getGoogleAuth()`, interactively only inside the writer's click.

**fakeDrive additions** (still strict): uploads may carry `appProperties`; a multipart create whose metadata `mimeType` is `application/vnd.google-apps.document` and whose media part is the Word type is accepted and stored as a Google Doc (any other conversion is still refused, so the sync provider's tests keep guarding against it); `alt=media` on a Google Doc answers 403 `fileNotDownloadable`; `webViewLink` is a known field (`https://docs.google.com/document/d/<id>/edit?usp=drivesdk`); `POST /files/<id>/permissions` (body checked: only `role` `reader` or `commenter`, `type` `anyone`, `allowFileDiscovery`), `PATCH` and `DELETE /files/<id>/permissions/<permissionId>` (the anyone permission's id is `anyoneWithLink`); `PATCH` media upload of a Word file onto a Google Doc; flags `blockAnyoneLinks` (403 with reason `publishOutNotPermitted`; the target treats any 403 from G2 that is not a sign-in or rate-limit reason as `not-allowed`, because the real reason code is not certain) and `refuseDocUpdate` (400 on G5); a helper `permissionsOf(id)`.

**Strings.** Progress `Uploading to your Google Drive…`, `Making the link…`. Done: heading `Shared as a Google Doc`, read-only field `Link` with the link, buttons `Copy link` (then `Copied.` in a live region) and `Open`, text `Anyone who has this link can view this copy.` or `Anyone who has this link can view and comment on this copy.`, the snapshot text, and `It is kept in your Google Drive, in Inkcomplete › Shared copies.`, button `Done`. Errors: sign-in closed or refused, the step 2 sentences from `explainError`; `not-allowed`: `Google did not allow a link that anyone can open. If this is a work or school account, your organisation may have turned such links off. The copy is in your Drive, not shared.`; `full`: `Your Google Drive is full.`; `offline`: `You seem to be offline. Try again when you are back online.`

- [ ] **Step 1: Failing tests** against the extended fake — create: the folder is made once and reused; the upload is a valid multipart body with binary Word bytes intact (byte comparison, not text); the permission body for each access; the link returned; nothing sends the token in a URL; a 401 then success; 503 three times then success; a closed popup → `signin` and nothing uploaded; `blockAnyoneLinks` → `not-allowed` with the copy left unshared and the dialog saying so; update in place keeps the link; `refuseDocUpdate` → fallback with `linkChanged: true`, the old copy's permission removed and the old copy trashed; `setAccess` both ways; `stop` and `deleteCopy`, and both succeed when the file or permission is already gone; the dialog shows every string above and copies the link with the Clipboard API (a stub), with a selectable field as the fallback when the Clipboard API is refused; the Drive sync provider's test file runs unchanged and passes.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: share as a Google Docs link`.

---

### Task 11: Sharing as a OneDrive link

**Files:** create `src/share/onedriveShare.ts` + test; modify `src/storage/microsoftAuth.ts` and its test (built in step 2 Task 12), `src/storage/onedriveProvider.ts` and its test, `src/storage/testing/fakeGraph.ts` and its test, `src/app/ShareDialog.tsx`, `docs/microsoft-setup.md`.

**Interfaces:**

```ts
// microsoftAuth.ts — additive
getToken(interactive: boolean, purpose?: 'sync' | 'share'): Promise<string>;
// 'sync' (default) asks for Files.ReadWrite.AppFolder offline_access, exactly as now.
// 'share' with interactive=false: a silent token for Files.ReadWrite offline_access (refresh token, then the hidden-prompt request); AuthRequiredError if Microsoft needs the writer.
// 'share' with interactive=true: the PKCE popup with scope "Files.ReadWrite.AppFolder Files.ReadWrite offline_access".
hasSharePermission(): boolean;      // a 'share' token was obtained in this session
// onedriveShare.ts
export function onedriveShareTarget(auth: MicrosoftAuth, fetchImpl?: typeof fetch): LinkTarget & {
  grantAndLink(remoteId: string): Promise<{ permissionId: string; link: string }>;   // call inside the writer's click
  discard(remoteId: string): Promise<void>;                                           // the writer chose another way
};
```

Requests, exactly (all in the verification table): upload with M1 (files up to 4 MB) or M2 then M3 (larger, chunks of 3,276,800 bytes, the upload URL called without an `Authorization` header); then M4 with the `sync` token. If M4 answers 401 or 403, `create` throws `ShareError('needs-permission')` carrying `remoteId`; the dialog shows the permission screen; `Continue to Microsoft` calls `grantAndLink`, which gets a `share` token interactively and repeats M4; `Share another way` calls `discard` (M7) so nothing is left behind. Once the writer has granted it, later shares use the `share` token for M4 straight away. `update`: M8 (the link stays). `stop`: M6. `deleteCopy`: M7. `setAccess` throws (the dialog never offers it for OneDrive).

**fakeGraph additions:** tokens carry their scopes; M4 is refused with 403 `accessDenied` for a token without `Files.ReadWrite` unless the flag `appFolderMayCreateLinks` is set; M1–M8 as in the table, with `@microsoft.graph.conflictBehavior=rename` honoured; upload sessions checked for chunk size and `Content-Range`; a request to the upload URL that carries `Authorization` is refused; flag `blockAnonymousLinks` (403 `invalidRequest`); helper `linksOf(itemId)`. The OneDrive provider's `listProjects` gains a test: a `Shared copies` folder holding only `.docx` files is never listed as a book, while a book titled "Shared copies" (it holds `project.json`) still is.

**Strings.** Progress `Uploading to your OneDrive…`, `Making the link…`. Permission screen (only after a refusal): heading `OneDrive needs one more permission`, text `Microsoft only lets an app make a sharing link if the app may read and change all the files in your OneDrive. Until now Inkcomplete could only use its own folder there. If you continue, Microsoft will ask you to allow this. Inkcomplete uses it only to make, update and remove the copies you share and their links. You can take the permission back at any time in your Microsoft account.`, buttons `Continue to Microsoft` and `Share another way`. Done: heading `Shared as a OneDrive link`, field `Link`, `Copy link`, `Open`, `Anyone who has this link can view this copy.`, the snapshot text, `It is kept in your OneDrive, in Apps › Inkcomplete › Shared copies.`, `Done`. Errors: `not-allowed`: `Microsoft did not allow a link that anyone can open. If this is a work or school account, your organisation may have turned such links off. The copy is in your OneDrive, not shared.`; refused permission: `The permission was not given, so no link was made. The copy was removed again.`

- [ ] **Step 1: Failing tests** — `getToken(false)` and `getToken(true)` with no purpose behave exactly as before (the step 2 tests run unchanged) and never ask for `Files.ReadWrite`; a `share` token is asked for only through `grantAndLink` or after `hasSharePermission()`; both tokens stay in memory only; the upload paths for 1 MB and 9 MB files (three chunks, the last shorter), bytes intact; M4 succeeding with the sync token when `appFolderMayCreateLinks` is set (no permission screen); refused → the permission screen with every string → `Continue to Microsoft` → the link; `Share another way` → the uploaded copy is deleted and no record is saved; the writer closes Microsoft's window → the refused-permission sentence and the copy deleted; `blockAnonymousLinks` → `not-allowed`; update keeps the link; stop and delete, also when already gone; the `Shared copies` listing test above; `docs/microsoft-setup.md` gains the step "Under API permissions add Microsoft Graph, Delegated, `Files.ReadWrite`. It is asked for only when a writer first shares through OneDrive and Microsoft requires it."
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: share as a OneDrive link`.

---

### Task 12: The Sharing screen — update, stop sharing, delete

**Files:** create `src/app/SharingView.tsx` + test; modify `src/app/router.ts` + test, `src/app/ShareDialog.tsx` (link `See everything you have shared`), `src/app/TopBar.tsx` or the book menu (a `Sharing` link), `src/app/app.css`.

**Strings.** Route `#/p/<id>/sharing`. Heading `Shared copies`. Intro `Everything you have shared from this book. This list is saved in the book, so it is the same on all your devices.` Each entry (a list item with a heading, not a table, so it reads well at 390 px): heading `The whole book` or `Chapter: <title>`; `Where:` `Google Docs`, `OneDrive`, `Email` or `Your device's share menu`; `Anyone with the link can:` `View` or `View and comment`; `Shared:` and `Last updated:` dates; `Link:` the link with `Copy link`; state `Link active`, `Link removed` or `Link removed · copy deleted`. Actions on an active link: `Update the shared copy`, `Copy link`, `Change to View` / `Change to Comment` (Google only), `Stop sharing`. On a removed link and on email entries: `Remove from this list`. Email and share-menu entries show `A copy sent by email cannot be taken back.` Stop confirm: heading `Stop sharing "<title>"?`, text `The link will stop working for everyone. Anyone who has already opened or downloaded the copy may still have it.`, checkbox `Also delete the shared copy from your Google Drive` / `Also delete the shared copy from your OneDrive` (off), buttons `Stop sharing` (not the default) and `Cancel`. After: `Stopped sharing "<title>". The link no longer works.`, and when deleted `The copy was moved to your Google Drive trash.` / `The copy was moved to your OneDrive recycle bin.` Update: `Updated the shared copy of "<title>". The link is the same.`, or after D16's fallback `Updated "<title>", but Google had to make a new copy, so the link has changed. Send the new link to anyone who should still read it. The old link no longer works.` A failed stop: `The link could not be removed, so it still works. Try again.` A copy that is gone: `Inkcomplete cannot find this shared copy in the Google Drive you are signed in to. It may have been deleted there, or shared from another account.` (OneDrive: `…in the OneDrive you are signed in to…`), with `Remove from this list`. A chapter that no longer exists: `This chapter is no longer in the book, so the shared copy cannot be updated.` Empty: `You have not shared anything from this book yet.`

- [ ] **Step 1: Failing tests** — every string; newest first; `Update the shared copy` rebuilds the Word file from the record's `what` and `options` and calls `update`, then saves `updatedAt` (and the new link and `linkCreatedAt` after a fallback); stop calls `stop` and saves `stoppedAt` only after it succeeded, and `deleteCopy` only when ticked; a failed stop leaves the record active and says so (Review Focus); `Remove from this list` sets `removedAt`; signing in is asked for inside the click when the token has lapsed; a record that arrived from another device works the same; the sync status is unaffected by sharing; focus after each action returns to the entry's heading; keyboard only; dark theme uses tokens only.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: list, update and stop shared copies`.

---

### Task 13: End-to-end, README, privacy page, documentation (sharing)

**Files:** create `e2e/sharing.spec.ts`, `docs/manual-checks.md` (or add to it); modify `e2e/helpers/fakeGoogle.ts`, the OneDrive route helper from step 2 Task 12 (move it to `e2e/helpers/fakeMicrosoft.ts` if it is inline), `README.md`, `public/privacy.html`, `src/storage/providers.ts` (`OWNERSHIP_STATEMENT`) and its test, `docs/FEATURES.md`, `docs/MANUAL.md`, `docs/screenshots/`.

- [ ] **Step 1: e2e** — (export) Word export with `Include open notes` contains `word/comments.xml` with the note text; without it, not. (email) no `canShare`: the download happens and `Write the email` is a `mailto:` link. (Google Docs) through the fake: share a chapter with `Comment`, copy the link, update the copy, stop sharing with delete ticked; the record shows `Link removed · copy deleted`, and a second device sees the same list after sync. (OneDrive) through the fake without `appFolderMayCreateLinks`: the permission screen, `Continue to Microsoft`, the link. Every new screen at 390 px with no sideways scroll, and in `colorScheme: 'dark'` with a grep test that the new CSS uses only `var(--…)` colours. No request leaves the origin except to the fakes' hosts, and none at all in the export and email parts.
- [ ] **Step 2: README.** Under "Get going" add "Share a chapter or the book" (by email, Google Docs link, OneDrive link; a share is a copy; Stop sharing). Remove "Sharing a chapter or a book" from "What's next" if listed. Replace the first paragraph of "Your books are yours" with:

  > Your books are stored in your own storage: in your browser on your own computer, in a folder on your computer, or in your own Google Drive or OneDrive. You choose which. Nothing leaves that storage unless you choose to share it.

  In its second paragraph replace `Inkcomplete has no server and no accounts of its own, so nobody but you has access to your books.` with `Inkcomplete has no server and no accounts of its own, so nobody but you has access to your books unless you share them.` Add a third paragraph:

  > When you share a chapter or a book, Inkcomplete makes a Word copy of it. By email, the copy goes wherever you send it. As a Google Docs or OneDrive link, the copy is kept in your own Google Drive or OneDrive, and anyone who has the link can open that copy, whoever gave it to them. Stop sharing removes the link, but it cannot take back a copy someone has already opened or downloaded. Notes stay in your book and go into a shared copy only if you tick "Include open notes".

  In "Security" replace the bullet that starts `**Narrow access to your cloud storage.**` with:

  > - **Narrow access to your cloud storage.** When you connect Google Drive or OneDrive, you sign in with Google or Microsoft directly; Inkcomplete never sees your password. In Google Drive it can only see and change the files it creates itself, including the copies you share, not the rest of your drive. In OneDrive it uses only its own app folder. The first time you share through OneDrive, Microsoft may require more: it only lets an app make a sharing link if the app may read and change all your OneDrive files. If so, Inkcomplete tells you before Microsoft asks, and uses that permission only for the copies you share and their links.

  and add after it:

  > - **A shared link can be opened by anyone who has it.** Inkcomplete makes a link only when you ask, lists every copy you have shared under Sharing, and never updates a shared copy by itself. Until you choose Stop sharing, anyone with the link can open that copy without signing in.

  At the end of the bullet that starts `**What Inkcomplete does not protect against.**` add: `Once someone has opened or downloaded a copy you shared, Inkcomplete cannot take it back.` Screenshots of the Share dialog and the Sharing screen.
- [ ] **Step 3: Privacy page and ownership statement.** Append to `OWNERSHIP_STATEMENT` (and so to the privacy page's lead, which must match word for word): ` When you share a chapter or a book, anyone who has the copy or its link can read that copy.` Add a section to `public/privacy.html` after the Google section:

  ```html
  <h2>Sharing</h2>
  <p>Nothing is shared unless you choose Share. Inkcomplete then makes a Word copy of the chapter or book you picked.</p>
  <ul>
    <li><strong>By email.</strong> The copy is handed to your device's share menu, or downloaded so you can attach it to an email yourself. Inkcomplete sends nothing over the network.</li>
    <li><strong>As a Google Docs link.</strong> Your browser uploads the copy to your Google Drive, in <em>Inkcomplete › Shared copies</em>, where Google turns it into a Google Doc, and asks Google to let anyone with the link view it (or comment, if you chose that). No new permission is asked for: this is a file Inkcomplete created.</li>
    <li><strong>As a OneDrive link.</strong> Your browser uploads the copy to your OneDrive, in <em>Apps › Inkcomplete › Shared copies</em>, and asks Microsoft for a link that anyone can view. If Microsoft requires it, Inkcomplete first asks for permission to read and change all your OneDrive files, because Microsoft only allows sharing links with that permission; Inkcomplete uses it only for the copies you share.</li>
  </ul>
  <p>Anyone who has a link can open that copy without signing in, and can pass the link on. A shared copy does not change when you keep writing; choose “Update the shared copy” to replace it. “Stop sharing” removes the link, and can also move the copy to your Google Drive trash or OneDrive recycle bin, but it cannot take back a copy someone has already opened or downloaded. The list of what you have shared is saved in the book, in your own storage.</p>
  <p>Notes are saved in the book, in your own storage, like the rest of it. They go into a Word copy only if you tick “Include open notes”.</p>
  ```

  In "How to withdraw access" add: `<li>To take back the wider OneDrive permission, go to account.live.com/consent/Manage for a personal Microsoft account, or myapps.microsoft.com for a work or school account, choose Inkcomplete and remove it. Links you have already made keep working until you stop sharing them.</li>` Update "Last changed".
- [ ] **Step 4: `docs/manual-checks.md`.** Under the heading `## For you to check` (create the file with a one-line introduction, `Checks only a person with real accounts and devices can do. Tick each one and note the date.`, if it does not exist), add as checkbox items: (1) In the Microsoft application registration, add the delegated Microsoft Graph permission `Files.ReadWrite`. (2) With a personal Microsoft account that has never shared from Inkcomplete, share a chapter as a OneDrive link and note which happens: the link is made at once (the app-folder permission was enough: then tell the developers, so the permission screen and the README sentence can be removed), or the screen `OneDrive needs one more permission` appears and the link is made after Microsoft's prompt. (3) Repeat (2) with a work or school account if you have one. (4) Share as a Google Docs link from a fresh Google account; open the link in a private window while signed out and check it opens read-only (and with comments when `Comment` was chosen). (5) Choose `Update the shared copy` and check the Google Doc changed and the link is the same; if the screen said the link changed, report it. (6) Share with `Include open notes` as a Google Doc and check the notes appear as Google Docs comments; open the same Word file in Microsoft Word and check the comments are in the margin with no repair prompt. (7) Stop sharing on each and check the link no longer opens. (8) Share by email on an iPhone or iPad (Safari) and on an Android phone (Chrome): the share menu offers Mail with the file attached. On a computer in Chrome or Edge: the file downloads and the email opens. (9) Every row of "API details to verify by hand" below, against the current Google and Microsoft documentation.
- [ ] **Step 5: FEATURES and MANUAL.** In `docs/FEATURES.md` move step 11 to "Available now" with: `**Sharing.** Share a chapter or the whole book as a Word copy: by email, or as a Google Docs or OneDrive link that anyone with the link can open. See and update everything you have shared, and stop sharing at any time.`; the "Planned" row for step 11 is removed (it no longer promises bringing a reader's comments back, D22). `docs/MANUAL.md`: new sections at the end (never rename an existing heading) "Sharing a chapter or the book" and "Shared copies", using the exact on-screen words, a sentence in section 35 on `Include open notes`, and rows in "If something looks wrong": `The email has no attachment` → your browser cannot attach files, attach the downloaded file; `OneDrive asks for more permission` → why, and that it is asked once; `The shared link still works after Stop sharing` → it did not finish, try again; `The link changed after an update` → D16.
- [ ] **Step 6:** full suite, typecheck, build, e2e — PASS. **Commit:** `docs: sharing in the README, privacy page and manual; e2e`.

---

## API details to verify by hand

Written from memory of the vendors' documentation, which could not be reached from the build environment. Every row is implemented exactly as written and is listed in `docs/manual-checks.md` item 9. `<…>` marks a value filled in at run time. All Google requests carry `Authorization: Bearer <token>`; all Graph requests too, except M3.

| # | What it is for | Method and URL | Body | What the plan relies on |
|---|---|---|---|---|
| G1 | Upload the Word copy as a Google Doc | `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink` | `multipart/related`; part 1 `application/json; charset=UTF-8`: `{"name":"<name>","mimeType":"application/vnd.google-apps.document","parents":["<sharedFolderId>"],"appProperties":{"inkcompleteShare":"<shareId>","inkcompleteBook":"<bookId>"}}`; part 2 `application/vnd.openxmlformats-officedocument.wordprocessingml.document`: the bytes | Drive converts a Word upload when the metadata names the Google Docs type; `webViewLink` is returned. |
| G2 | Anyone with the link can view or comment | `POST https://www.googleapis.com/drive/v3/files/<fileId>/permissions?fields=id` | `{"type":"anyone","role":"reader","allowFileDiscovery":false}` (or `"role":"commenter"`) | Allowed under `drive.file` for a file the app created; returns `{"id":"anyoneWithLink"}`; a Workspace domain that forbids it answers 403. |
| G3 | Change view ↔ comment | `PATCH https://www.googleapis.com/drive/v3/files/<fileId>/permissions/<permissionId>?fields=id` | `{"role":"commenter"}` or `{"role":"reader"}` | Role of an existing permission can be changed. |
| G4 | Stop sharing | `DELETE https://www.googleapis.com/drive/v3/files/<fileId>/permissions/<permissionId>` | none | 204; 404 when already gone. |
| G5 | Update the shared copy in place | `PATCH https://www.googleapis.com/upload/drive/v3/files/<fileId>?uploadType=media&fields=id,webViewLink` | `Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document`; the bytes | Drive replaces a Google Doc's content from an uploaded Word file and keeps the id and link. If not, D16's fallback runs. |
| G6 | Move a copy to the Drive trash | `PATCH https://www.googleapis.com/drive/v3/files/<fileId>?fields=id` | `{"trashed":true}` | Same call the sync provider uses. |
| G7 | Is the copy still there | `GET https://www.googleapis.com/drive/v3/files/<fileId>?fields=id,trashed,webViewLink` | none | 404 for a file deleted or not visible to this account under `drive.file`. |
| G8 | Find the "Shared copies" folder | `GET https://www.googleapis.com/drive/v3/files?q=<query>&fields=nextPageToken,files(id)&pageSize=1000` with the query in Task 10 | none | `appProperties has { … }` works in `q`, as the provider already relies on. |
| G9 | Make the "Shared copies" folder | `POST https://www.googleapis.com/drive/v3/files?fields=id` | `{"name":"Shared copies","mimeType":"application/vnd.google-apps.folder","parents":["<rootId>"],"appProperties":{"inkcompleteShared":"1"}}` | As the provider makes book folders. |
| G10 | No new scope | — | — | `https://www.googleapis.com/auth/drive.file` covers G1–G9 for files and folders the app created. |
| G11 | Notes survive into Google Docs as comments | — | — | Importing a Word file with `word/comments.xml` keeps the comments as Google Docs comments (manual check 6). |
| M1 | Upload a copy up to 4 MB | `PUT https://graph.microsoft.com/v1.0/me/drive/special/approot:/Shared%20copies/<name>.docx:/content?@microsoft.graph.conflictBehavior=rename` | `Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document`; the bytes | Creates the `Shared copies` folder on the way if missing; returns the `driveItem` with `id`. |
| M2 | Start an upload over 4 MB | `POST https://graph.microsoft.com/v1.0/me/drive/special/approot:/Shared%20copies/<name>.docx:/createUploadSession` | `{"item":{"@microsoft.graph.conflictBehavior":"rename"}}` | Returns `uploadUrl`. |
| M3 | Send each part | `PUT <uploadUrl>` **without** `Authorization` | `Content-Length: <n>`, `Content-Range: bytes <start>-<end>/<total>`; chunks of 3,276,800 bytes (a multiple of 320 KiB) | 202 for each part, 200 or 201 with the `driveItem` for the last. |
| M4 | Make the view link | `POST https://graph.microsoft.com/v1.0/me/drive/items/<itemId>/createLink` | `{"type":"view","scope":"anonymous"}` | Returns a `permission` with `id` and `link.webUrl`. |
| M5 | Is the app-folder permission enough for M4 | — | — | The documentation lists `Files.ReadWrite` as the least permission and does not list `Files.ReadWrite.AppFolder`. Expected: 403 `accessDenied` with the app-folder token (manual checks 2 and 3). |
| M6 | Stop sharing | `DELETE https://graph.microsoft.com/v1.0/me/drive/items/<itemId>/permissions/<permissionId>` | none | 204; 404 when already gone. |
| M7 | Move a copy to the recycle bin | `DELETE https://graph.microsoft.com/v1.0/me/drive/items/<itemId>` | none | 204; the item goes to the OneDrive recycle bin. |
| M8 | Update the shared copy | `PUT https://graph.microsoft.com/v1.0/me/drive/items/<itemId>/content` | the bytes, Word content type | The item id, and so the link, stay the same. |
| M9 | Ask for the wider permission | `GET https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=<id>&response_type=code&redirect_uri=<uri>&scope=Files.ReadWrite.AppFolder%20Files.ReadWrite%20offline_access&code_challenge=<challenge>&code_challenge_method=S256&state=<state>` (popup) | none | Microsoft shows consent for the added permission only. |
| M10 | Token for sharing | `POST https://login.microsoftonline.com/common/oauth2/v2.0/token` | form: `client_id`, `grant_type=refresh_token`, `refresh_token`, `scope=Files.ReadWrite offline_access` (or `grant_type=authorization_code`, `code`, `redirect_uri`, `code_verifier` after M9) | A refresh token can be exchanged for a token with any permission already granted; `interaction_required` otherwise. |
| M11 | Where a writer takes the permission back | `https://account.live.com/consent/Manage` (personal), `https://myapps.microsoft.com` (work or school) | — | Named on the privacy page. |
| W1 | Share menu with a file | `navigator.canShare({ files: [docxFile] })`, `navigator.share({ files, title })` | — | Chrome and Edge on computers allow only an allowed list of file types, which does not include `.docx` (fallback expected); Safari and Chrome on Android allow it. |
| W2 | Email fallback | `mailto:?subject=<title>&body=<body>` | — | A `mailto:` link cannot carry an attachment; our body stays under 500 characters. |

## Out of this plan

- Importing comments from a returned Word file (D22); comments from readers of a Google Doc or OneDrive copy coming back into the book.
- Live shared copies, edit links, expiry dates or passwords on links (OneDrive offers these only on some plans), links for any other service.
- Anything about notes themselves (step 5b); Word's threaded-reply parts (D11).
- Sharing the story bible, notes, synopses or the plot grid; sharing EPUB or PDF files (a later step can reuse the targets: they take any bytes).
- Any server, relay or Inkcomplete account.

## Self-review

- Comments (scope A): built as notes in step 5b. Left here: open notes in a Word copy only when asked (Task 8, constraint 5, D11); returned-file import out (D22).
- Sharing (scope B), in the product owner's words: chapter or whole book (D19); email by Web Share with the file, else download plus `mailto:` and the plain sentence that the browser cannot attach the file (Task 9, D17); Google Docs link converted from Word with view or comment and a Copy button, `drive.file` checked and found enough (Task 10, D14, G10); OneDrive link by `createLink` view, the app-folder permission not established, so the smallest extra permission asked only at first share, explained on screen and listed in `docs/manual-checks.md` (Task 11, D15, M5, Task 13 step 4); snapshot wording and "Update the shared copy" (Tasks 9, 12; D16); the list with Stop sharing and delete, stored in the book so it syncs (Tasks 4, 12; D12, D18); honest wording, README and privacy page with exact replacement text (Task 13).
- Accessibility, keyboard, 390 px and dark theme (constraint 9; tested in Tasks 9, 12, 13). Tests: unit tests on the extended `fakeDrive` and `fakeGraph`, component tests, one e2e spec (Task 13). Every external call is in the verification table.
- Types defined before use: `sharePath` (1), `mergeShareRecord` (4), `ExportComment` and `exportNotes` (8; `Note` from step 5b), `ShareRecord`, `buildShareFile` (9), `LinkTarget`, `ShareError` (10), `getToken(…, 'share')` (11).

## Documentation rule (added for every step)

The last task of this step also updates `docs/FEATURES.md` (move this step's row from "Planned" to "Available now", in plain words) and `docs/MANUAL.md` (a section for each new screen and action, using the exact on-screen wording, plus new rows in "If something looks wrong"), and the "Last updated" date in both. The reviewer checks every sentence in the two files against the built app.
