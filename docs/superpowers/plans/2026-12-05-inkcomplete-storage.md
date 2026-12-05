# Inkcomplete Storage (Step 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A book can live in the writer's own storage (Google Drive, OneDrive or a folder on disk) and stay in step across devices, with no text ever overwritten silently.

**Architecture:** The app keeps working exactly as in step 1: every view reads and writes the IndexedDB `ProjectStore`. A new sync engine copies changes between that store and a `StorageProvider`. Providers are thin adapters (list, read, conditional write, remove) over a folder of plain files, so adding OneDrive or S3 later is one new adapter. All merge and conflict decisions live in the engine and in pure functions, never in a provider.

**Tech Stack:** As step 1. New: Google Identity Services token client (script loaded from Google only when the writer chooses Drive), Drive REST v3 through `fetch`, File System Access API. No new npm runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-12-05-inkcomplete-design.md` (sections 3, 5.2, 5.3; step 2 of section 7). Builds on `docs/superpowers/plans/2026-12-05-inkcomplete-core.md`.

**Before starting, the owner must supply:** a Google OAuth client ID (type "Web application", authorised JavaScript origin `https://inkcomplete.github.io`, plus `http://localhost:5173` and `http://localhost:4173` for development). Tasks 1–7 and all automated tests need no client ID. Task 10's manual check does. For OneDrive (Task 12) the owner also supplies a Microsoft application (client) ID: single-page application, redirect URIs `https://inkcomplete.github.io/write/` and `http://localhost:5173/write/`, accounts "any organisation and personal Microsoft accounts".

## Global Constraints

- All step 1 constraints still hold, except the network rule, which becomes: no runtime requests other than the app's own static files, until the writer chooses Google Drive; after that, only `https://accounts.google.com` (sign-in script and token) and `https://www.googleapis.com` (Drive); or, after the writer chooses OneDrive, only `https://login.microsoftonline.com` and `https://graph.microsoft.com`. The service worker never caches either host.
- Google scope is exactly `https://www.googleapis.com/auth/drive.file`. No other scope.
- The Google client ID comes from the build variable `VITE_GOOGLE_CLIENT_ID`. When it is empty, the Drive option is shown disabled with the text `Google Drive is not set up on this copy of Inkcomplete.`
- Microsoft scope is exactly `Files.ReadWrite.AppFolder` plus `offline_access`. The client ID comes from `VITE_MICROSOFT_CLIENT_ID`; when empty, the OneDrive option is disabled with `OneDrive is not set up on this copy of Inkcomplete.`
- Access tokens are kept in memory only: never in `localStorage`, IndexedDB or the journal.
- Remote layout: a folder `Inkcomplete` at the top of the storage, one sub-folder per book, and inside it exactly the step 1 project format (`project.json`, `manuscript/<id>.md`, `bible/<id>.md`, `trash/<id>.md`).
- Sync never deletes or overwrites text that exists only on one side. When in doubt it keeps both and tells the writer.
- A book that has not been linked to storage behaves exactly as in step 1.
- Timings: push after 5 s idle and at most every 30 s while typing; pull on open, on window focus, on coming back online, and every 2 minutes.
- Status text in the top bar is exactly one of: `Saved on this device`, `Saved to Google Drive`, `Saved to OneDrive`, `Saved to folder`, `Saving…`, `Offline · <n> change(s) waiting`, `Sign in to keep saving`, `Needs your attention`.

## Review Focus

1. The Google token expires in the middle of a sync (HTTP 401): status becomes `Sign in to keep saving`, nothing is lost, and sync resumes after sign-in without duplicating files. (Tasks 4, 9)
2. Two devices edit the same scene while offline: both versions survive and the writer chooses. (Tasks 4, 6)
3. A scene is deleted on one device and edited on another: the edit wins and the scene comes back; it is never deleted silently. (Task 4)
4. A pull arrives for the scene the writer is typing in: the text under the caret is never replaced. (Task 5)
5. A book with more than 100 files: every file is listed and synced (Drive returns pages of 100). (Task 9)

---

## File Structure

```
src/store/db.ts               schema v2: sync columns and new tables
src/store/projectStore.ts     sync-facing methods (Task 1)
src/storage/types.ts          StorageProvider, ProjectRef, RemoteFile, errors
src/storage/memoryProvider.ts in-memory provider (tests, and the reference implementation)
src/storage/providerContract.ts  shared contract test suite
src/storage/localProvider.ts  File System Access adapter
src/storage/googleAuth.ts     token client wrapper
src/storage/gdriveProvider.ts Drive REST adapter
src/storage/testing/fakeDrive.ts      in-memory Drive REST fake (Vitest and Playwright)
src/storage/testing/fakeDirectory.ts  in-memory FileSystemDirectoryHandle
src/sync/mergeManifest.ts     three-way merge of project.json
src/sync/syncEngine.ts        syncOnce
src/sync/syncScheduler.ts     triggers and status store
src/app/SyncStatus.tsx        top-bar status
src/app/ConflictView.tsx      conflict screen
src/app/StorageView.tsx       choose storage, link a book, open a book from storage
public/privacy.html           privacy page (required for Google verification)
docs/google-setup.md          how to register a client ID (owner and self-hosters)
```

---

### Task 1: Store support for sync

**Files:**
- Modify: `src/store/db.ts`, `src/store/projectStore.ts`, `src/store/projectStore.test.ts`

**Interfaces:**
- Consumes: existing `ProjectStore` (read `src/store/projectStore.ts` first; all writes go through its private `putFile` and `tx` helpers).
- Produces:

```ts
// db.ts, version(2): files gains baseText: string | null (last synced text, kept for project.json only)
//   tombstones {[projectId+path], projectId, path, remoteRev}
//   conflicts  {[projectId+path], projectId, path, remoteText, remoteRev, detectedAt}
//   bindings   {projectId, provider, ref}      // ref is the provider's ProjectRef, opaque JSON
type ProviderId = 'gdrive' | 'onedrive' | 'local';
interface SyncFile { path: string; text: string; localRev: number; remoteRev: string | null; dirty: boolean; baseText: string | null }
interface Conflict { path: string; localText: string; remoteText: string; remoteRev: string; detectedAt: string }
class ProjectStore {
  getBinding(projectId): Promise<{ provider: ProviderId; ref: unknown } | null>
  setBinding(projectId, provider: ProviderId, ref: unknown): Promise<void>
  clearBinding(projectId): Promise<void>
  syncSnapshot(projectId): Promise<{ files: SyncFile[]; tombstones: { path: string; remoteRev: string }[] }>
  markPushed(projectId, path, pushedLocalRev: number, remoteRev: string, text: string): Promise<void>
  applyPull(projectId, path, text: string, remoteRev: string, expectedLocalRev: number | null): Promise<boolean>
  applyRemoteDelete(projectId, path, expectedLocalRev: number): Promise<boolean>
  clearTombstone(projectId, path): Promise<void>
  recordConflict(projectId, path, remoteText: string, remoteRev: string): Promise<void>
  listConflicts(projectId): Promise<Conflict[]>
  resolveConflict(projectId, path, choice: 'local' | 'remote' | 'both'): Promise<void>
}
```

- [ ] **Step 1: Write the failing tests**

```ts
it('upgrades a version 1 database without losing files', ...);        // open v1 with raw Dexie, write rows, reopen with ProjectStore
it('markPushed clears dirty only if no edit happened since', async () => {
  /* write (localRev 1) -> markPushed(rev 1,'r1') -> dirty false, remoteRev 'r1'
     write (localRev 2), write (3) -> markPushed(rev 2,'r2') -> remoteRev 'r2', dirty still true */
});
it('applyPull refuses when the file changed locally since the snapshot', async () => {
  /* expectedLocalRev 1 but row is at 2 -> returns false, text untouched */
});
it('applyPull writes text, sets remoteRev, leaves dirty false and refreshes sceneIndex', ...);
it('applyPull with expectedLocalRev null creates a file that does not exist yet', ...);
it('trash and deleteFile leave a tombstone only for files that were ever pushed', ...);
it('applyRemoteDelete removes a clean file and refuses a dirty one', ...);
it('resolveConflict local: keeps local text, adopts remoteRev, stays dirty', ...);
it('resolveConflict remote: replaces text, not dirty', ...);
it('resolveConflict both: adds a new scene "<title> (other device)" after the original holding the remote text', ...);
it('deleteProject removes its tombstones, conflicts and binding', ...);
```

- [ ] **Step 2: Run** `npx vitest run src/store` — FAIL. **Step 3: Implement.** Every method is one transaction. `markPushed` stores `text` as `baseText` when `path === 'project.json'`. `resolveConflict … 'both'` applies only to `manuscript/` paths; for other paths it behaves as `'local'`.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: store support for sync`.

### Task 2: Provider interface, memory provider, contract suite

**Files:**
- Create: `src/storage/types.ts`, `memoryProvider.ts`, `providerContract.ts`, `memoryProvider.test.ts`

**Interfaces:**
- Produces:

```ts
interface ProjectRef { id: string; title: string }                    // id is provider-specific
interface RemoteFile { path: string; revision: string; modified: string }
class ConflictError extends Error {}        // ifRevision did not match
class AuthRequiredError extends Error {}    // sign-in or permission needed
class OfflineError extends Error {}         // network unreachable
class RemoteGoneError extends Error {}      // project folder no longer exists
interface StorageProvider {
  id: ProviderId;
  connect(): Promise<void>;
  isConnected(): boolean;
  listProjects(): Promise<ProjectRef[]>;
  createProject(title: string): Promise<ProjectRef>;
  list(project: ProjectRef): Promise<RemoteFile[]>;
  read(project: ProjectRef, path: string): Promise<{ text: string; revision: string }>;
  write(project: ProjectRef, path: string, text: string, ifRevision: string | null): Promise<{ revision: string }>;
  remove(project: ProjectRef, path: string, ifRevision: string): Promise<void>;
}
providerContract(name: string, make: () => Promise<StorageProvider>): void    // registers a describe() block
```

`write` with `ifRevision: null` means "create; fail with `ConflictError` if the path already exists". `remove` of a missing path succeeds.

- [ ] **Step 1: Write the contract suite** (it is the failing test for every provider): create/list projects; write then read returns the same text including `é — 😀 日本`; list returns paths with sub-folders; write with a stale revision throws `ConflictError` and leaves the text; create-when-exists throws `ConflictError`; revision changes on every write; remove with a stale revision throws `ConflictError`; remove of a missing path is a no-op; 250 files are all listed; two provider instances over the same backing storage see each other's writes.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** `MemoryProvider` (constructor takes a shared `Map` so two instances can act as two devices; has test hooks `failNext(error)` and `setOffline(boolean)`).
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: storage provider interface and contract tests`.

### Task 3: Three-way merge of project.json

**Files:**
- Create: `src/sync/mergeManifest.ts`, `mergeManifest.test.ts`

**Interfaces:**
- Consumes: `Manifest`, `BinderNode`, binder helpers from `src/project/binder.ts`.
- Produces: `mergeManifest(base: Manifest | null, local: Manifest, remote: Manifest): { merged: Manifest; clashes: string[] }` — pure; `clashes` are sentences for the writer.

- [ ] **Step 1: Write the failing tests**

```ts
it('identical sides merge to themselves with no clashes', ...);
it('a scene added on each side appears once each, local order first where both append to the same folder', ...);
it('a node removed remotely and untouched locally is removed', ...);
it('a node removed remotely but changed or moved locally is kept', ...);
it('a move on one side only is applied', ...);
it('the same node moved to different places keeps the local place and reports one clash naming it', ...);
it('a folder renamed on one side takes that name; renamed on both keeps local and reports a clash', ...);
it('title, plotLines and cells merge per key with the same rule', ...);
it('with no base, the result is local plus any remote nodes local does not have', ...);
it('the result never contains a duplicate id and every scene of either side that was not deleted is present', ...);  // property-style, random trees
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** Start from the local tree. For each node only in remote (not in base): insert under the same parent, after the same preceding sibling when that sibling exists locally, else at the end. For each node in base and local but not remote: remove it if its local position and title equal base. Scalars and keyed maps: take the side that differs from base; if both differ and disagree, keep local and add a clash.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: three-way merge for the book manifest`.

### Task 4: Sync engine

**Files:**
- Create: `src/sync/syncEngine.ts`, `syncEngine.test.ts`

**Interfaces:**
- Consumes: Task 1 store methods, `StorageProvider`, `mergeManifest`, `parseManifest`/`serializeManifest`.
- Produces:

```ts
interface SyncResult { pushed: number; pulled: number; conflicts: number; clashes: string[];
  outcome: 'ok' | 'offline' | 'auth' | 'gone' }
syncOnce(store: ProjectStore, provider: StorageProvider, projectId: string): Promise<SyncResult>
linkProject(store, provider, projectId): Promise<ProjectRef>      // create remote folder, set binding, first push
openRemoteProject(store, provider, ref: ProjectRef): Promise<string>   // download into a new local project, set binding
```

One pass of `syncOnce`, in this order:

1. `provider.list` and `store.syncSnapshot`.
2. For each path, compare local row (L) and remote entry (R):

| Local | Remote | Action |
|---|---|---|
| clean, `remoteRev` = R.revision | same | nothing |
| dirty, `remoteRev` = R.revision | unchanged | push with `ifRevision` |
| dirty, never pushed | absent | push with `ifRevision: null` |
| clean | changed | read and `applyPull` |
| absent | present, no tombstone | read and `applyPull(expectedLocalRev: null)` |
| dirty | changed | read; identical text → `markPushed`; else conflict (step 3) |
| clean, was pushed | absent | `applyRemoteDelete` |
| dirty, was pushed | absent | push again with `ifRevision: null` (the edit wins) |
| tombstone, `remoteRev` = R.revision | present | `provider.remove`, clear tombstone |
| tombstone | changed | pull it back (the edit wins), clear tombstone |
| tombstone | absent | clear tombstone |

3. Conflict on `project.json`: `mergeManifest(base from baseText, local, remote)`, save the merged manifest locally, push it with the remote revision; clashes go into the result. Conflict on any other path: `store.recordConflict`, leave both sides as they are.
4. `project.json` is processed last, so a manifest never refers to a scene file that has not arrived.
5. A `ConflictError` from a write means the remote changed during the pass: skip that file; the next pass handles it. `OfflineError`, `AuthRequiredError`, `RemoteGoneError` stop the pass and set `outcome`; files already handled stay handled.

- [ ] **Step 1: Write the failing tests** with two `ProjectStore`s (two database names) and two `MemoryProvider`s over one shared map as devices A and B:

```ts
it('link on A, open on B: B has the same files and binder', ...);
it('an edit on A reaches B after A syncs then B syncs', ...);
it('edits to different scenes on A and B both survive', ...);
it('edits to the same scene on A and B: B records a conflict, neither text is lost, remote still has A', ...);
it('identical edits on both sides are not a conflict', ...);
it('scenes added on both sides: both binders end with both scenes', ...);
it('a scene trashed on A disappears from B manuscript and appears in B trash', ...);
it('a scene trashed on A but edited on B comes back on A with the edit', ...);
it('a pass interrupted halfway (provider fails on the 3rd write) is completed by the next pass with no duplicates', ...);
it('offline: outcome offline, dirty files stay dirty', ...);
it('auth failure mid-pass: outcome auth, already pushed files are clean, the rest stay dirty', ...);
it('remote folder gone: outcome gone, local book untouched', ...);
it('a write rejected with ConflictError is retried as a pull or conflict on the next pass', ...);
it('a manifest merge with a clash reports it and keeps the local position', ...);
it('running syncOnce twice with no changes does zero provider writes', ...);
it('converges: after random edits on A and B and alternating syncs with no conflicts pending, both stores hold identical files', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** No timers and no UI in this module. Never hold a store transaction across a provider call.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: sync engine`.

### Task 5: Scheduler, status and live editor updates

**Files:**
- Create: `src/sync/syncScheduler.ts`, `src/app/SyncStatus.tsx` and tests
- Modify: `src/app/TopBar.tsx`, `src/app/useProject.ts`, `src/app/autosave.ts`, `src/app/ProjectView.tsx`

**Interfaces:**
- Consumes: `syncOnce`, `flushPendingSave`, `pendingSaveFor`, `useProject`.
- Produces: `startSync(projectId, provider): () => void` (returns stop); `requestSync(reason: 'edit' | 'now'): void`; `useSyncStatus` store `{ state: 'device' | 'saved' | 'saving' | 'offline' | 'auth' | 'attention'; waiting: number; provider: ProviderId | null; clashes: string[] }`.

- [ ] **Step 1: Write the failing tests** (fake timers, `MemoryProvider`):

```tsx
it('an edit is pushed 5 s after typing stops', ...);
it('continuous typing still pushes within 30 s', ...);
it('pulls on start, on window focus, on the online event and every 2 minutes', ...);
it('never runs two passes at once; a request during a pass runs one more pass after it', ...);
it('every pass starts by flushing pending autosaves', ...);
it('a pull that changes the open scene, with no pending edit, reloads the editor with the new text', ...);
it('a pull for the open scene while the writer has a pending edit does not touch the editor', ...);   // then that edit becomes a conflict or a push on the next pass
it('a pull that changes project.json refreshes the binder', ...);
it('status shows each of the eight exact strings in the matching state', ...);
it('"Offline · 1 change waiting" / "Offline · 3 changes waiting"', ...);
it('an unlinked book shows "Saved on this device" and never calls a provider', ...);
it('stopping (leaving the book) cancels timers and listeners', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** `Sign in to keep saving` and `Needs your attention` are buttons: the first calls `provider.connect()` then `requestSync('now')`, the second navigates to the conflict screen. `autosave.ts` calls `requestSync('edit')` after each successful write. Reloading the editor reuses the existing "seed draft when a different scene opens" path by changing the draft key.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: background sync with status`.

### Task 6: Conflict screen

**Files:**
- Create: `src/app/ConflictView.tsx` and test
- Modify: `src/app/router.ts` (route `#/p/<projectId>/conflicts`), `src/app/App.tsx`

- [ ] **Step 1: Write the failing tests**

```tsx
it('lists each conflicting scene by title with both versions side by side, labelled "This device" and "Other device"', ...);
it('marks the paragraphs that differ', ...);                                   // paragraph-level diff, changed paragraphs get a visible mark and "Changed" text for screen readers
it('"Keep this device" resolves as local; the conflict leaves the list', ...);
it('"Keep other device" resolves as remote; opening the scene shows that text', ...);
it('"Keep both" adds "<title> (other device)" after the scene', ...);
it('manifest clashes from the last sync are listed as sentences with a Dismiss button', ...);
it('when the last conflict is resolved, status returns to saved and a sync is requested', ...);
it('with nothing to resolve it says "Nothing needs your attention." and links back to the book', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** Two columns that stack below 720 px. Paragraph diff is a longest-common-subsequence over paragraphs; no library.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: conflict screen`.

### Task 7: Folder-on-disk provider

**Files:**
- Create: `src/storage/localProvider.ts`, `localProvider.test.ts`, `src/storage/testing/fakeDirectory.ts`

**Interfaces:**
- Produces: `class LocalProvider implements StorageProvider` with `constructor(opts: { pick?: () => Promise<FileSystemDirectoryHandle>; handles?: HandleStore })`; `static isSupported(): boolean` (`'showDirectoryPicker' in window`). `HandleStore` persists the chosen root handle in IndexedDB (database `inkcomplete-handles`).

- [ ] **Step 1: Wire the contract suite** `providerContract('local', …)` over `fakeDirectory`, plus:

```ts
it('revision is "<lastModified>-<size>"', ...);
it('reuses a stored handle when permission is still granted', ...);
it('asks again (requestPermission) when permission was dropped; denial throws AuthRequiredError', ...);
it('a missing book folder throws RemoteGoneError', ...);
it('ignores files it does not recognise (.DS_Store, Thumbs.db, editor swap files)', ...);
it('isSupported is false without showDirectoryPicker', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** Conditional write = read the file's current revision, compare, then write through `createWritable()` and close. Book folder name is the title made file-system safe, with ` (2)`, ` (3)` appended on collision; the `ProjectRef.id` is that folder name.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: folder-on-disk storage`.

### Task 8: Google sign-in

**Files:**
- Create: `src/storage/googleAuth.ts`, `googleAuth.test.ts`

**Interfaces:**
- Produces: `class GoogleAuth { constructor(clientId: string, loadScript?: () => Promise<GisApi>); isConfigured(): boolean; getToken(interactive: boolean): Promise<string>; invalidate(): void; signOut(): Promise<void> }`.

- [ ] **Step 1: Write the failing tests** against a fake `GisApi`:

```ts
it('loads the Google script only on the first getToken, once', ...);
it('requests exactly the drive.file scope', ...);
it('returns the cached token until 60 s before expiry', ...);
it('getToken(false) refreshes silently (prompt "") and throws AuthRequiredError if Google needs interaction', ...);
it('getToken(true) opens the consent prompt', ...);
it('invalidate() forces the next getToken to fetch a new token', ...);
it('a closed or blocked popup throws AuthRequiredError', ...);
it('isConfigured is false for an empty client id and getToken then throws AuthRequiredError', ...);
it('never writes the token to localStorage or IndexedDB', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** with `google.accounts.oauth2.initTokenClient` from `https://accounts.google.com/gsi/client`. Before coding, read Google's current "Using the token model" page and confirm the call names and error callbacks; record any difference in the report.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: Google sign-in for Drive`.

### Task 9: Google Drive provider

**Files:**
- Create: `src/storage/gdriveProvider.ts`, `gdriveProvider.test.ts`, `src/storage/testing/fakeDrive.ts`

**Interfaces:**
- Consumes: `GoogleAuth`.
- Produces: `class GDriveProvider implements StorageProvider` with `constructor(auth: GoogleAuth, fetchImpl?: typeof fetch)`; `fakeDrive(): { fetch: typeof fetch; files: Map<…>; expireTokens(): void; failWith(status: number, times: number): void }`.

- [ ] **Step 1: Wire the contract suite** `providerContract('gdrive', …)` over `fakeDrive`, plus:

```ts
it('creates the "Inkcomplete" folder once and reuses it', ...);
it('lists more than 100 files by following nextPageToken', ...);              // 250 files
it('a 401 invalidates the token and retries once; a second 401 throws AuthRequiredError', ...);
it('429 and 5xx are retried with backoff up to 4 times, then throw OfflineError', ...);
it('a failed fetch (TypeError) throws OfflineError', ...);
it('a trashed or missing book folder throws RemoteGoneError', ...);
it('files trashed in Drive by hand are treated as absent', ...);
it('two files with the same name in one folder: the most recently modified is used and the other is reported once', ...);
it('revision is headRevisionId; a write whose current headRevisionId differs from ifRevision throws ConflictError without uploading', ...);
it('sends Authorization on every call and never puts the token in a URL', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** with Drive REST v3: folders by `mimeType = 'application/vnd.google-apps.folder'`; book folders carry `appProperties: { inkcompleteBook: '1' }`; list with `q`, `fields=nextPageToken,files(id,name,parents,headRevisionId,modifiedTime,trashed)`, `pageSize=1000`; download with `alt=media`; create with multipart upload; update with media upload. Keep a per-pass map of path → file id (rebuilt by `list`). Drive has no conditional upload, so check `headRevisionId` immediately before writing. Before coding, read the current Drive v3 reference for `files.list`, `files.create`, `files.update` and confirm these parameters; record any difference in the report.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: Google Drive storage`.

### Task 10: Storage screen and linking

**Files:**
- Create: `src/app/StorageView.tsx`, `src/storage/providers.ts` and tests, `public/privacy.html`, `docs/google-setup.md`
- Modify: `src/app/router.ts` (route `#/storage`, and `#/p/<projectId>/storage`), `ProjectList.tsx`, `TopBar.tsx`, `.github/workflows/deploy.yml`, `README.md`

**Interfaces:**
- Consumes: both providers, `linkProject`, `openRemoteProject`, `startSync`.
- Produces: `getProvider(id: ProviderId): StorageProvider` (one instance each, test-replaceable like `getStore`).

- [ ] **Step 1: Write the failing tests** (providers replaced by `MemoryProvider`s):

```tsx
it('book storage screen offers "Google Drive", "A folder on this computer" and "This device only"', ...);
it('linking a book to Drive connects, uploads it and shows "Saved to Google Drive"', ...);
it('Drive is disabled with the not-set-up text when there is no client id', ...);
it('the folder option is disabled with "Your browser cannot save to a folder. Use Chrome or Edge on a computer, or keep using zip export." when unsupported', ...);
it('home screen "Open a book from storage" lists remote books not yet on this device and downloads the chosen one', ...);
it('a remote book already on this device is shown as "Already here" and links to it', ...);
it('"Stop syncing" unlinks the book, keeps the local copy and leaves the remote files', ...);
it('a failed link (provider error) leaves the book unlinked and shows the reason', ...);
it('opening a linked book starts sync; leaving stops it', ...);
it('privacy page states what is stored where and that nothing is sent to the project', ...);   // reads public/privacy.html
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** The hosted copy's client ID is already committed in `.env.production` (`VITE_GOOGLE_CLIENT_ID`; it is public, not a secret); `deploy.yml` needs no change for it. Unit and e2e tests set the variable themselves and never use the real ID. `docs/google-setup.md` covers: creating the OAuth client, origins, consent screen, the single scope, the privacy and home page URLs, publishing status, and what self-hosters change.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Manual check with the real client ID** (owner or controller): link a book, see the files in Drive, edit on a second browser profile, see the change arrive. Record the result in the report.
- [ ] **Step 6: Commit** `feat: choose storage and link books`.

### Task 11: Two-device end-to-end tests

**Files:**
- Create: `e2e/sync.spec.ts`, `e2e/helpers/fakeGoogle.ts`
- Modify: `playwright.config.ts`, `README.md`

- [ ] **Step 1: Write the failing e2e tests.** Two browser contexts are two devices. `fakeGoogle` uses `context.route` to serve a stub sign-in script for `accounts.google.com` and to answer `www.googleapis.com` from one `fakeDrive` shared by both contexts. Build with `VITE_GOOGLE_CLIENT_ID=test`.

```ts
test('a book written on device A opens on device B with the same text', ...);
test('typing on A shows up on B after B regains focus', ...);
test('both offline, same scene edited, both back online: B shows "Needs your attention", Keep both leaves two scenes on both devices', ...);
test('token expiry on A shows "Sign in to keep saving"; signing in resumes and nothing is duplicated in Drive', ...);
test('A closes the tab right after typing; after reopening, the text reaches B', ...);   // journal recovery then sync
test('no request leaves the app before Drive is chosen', ...);                          // record all requests on a fresh context
```

- [ ] **Step 2: Run** `npm run e2e` — FAIL. **Step 3: Fix what the tests expose** (they should need no new product code; anything they do need is a defect in Tasks 4–10 and is fixed there).
- [ ] **Step 4: Run** — all PASS. **Step 5: Update README** "Get going" and "What's next" for storage. **Step 6: Commit** `test: two-device sync end to end`.

### Task 12: OneDrive

**Files:**
- Create: `src/storage/microsoftAuth.ts`, `microsoftAuth.test.ts`, `src/storage/onedriveProvider.ts`, `onedriveProvider.test.ts`, `src/storage/testing/fakeGraph.ts`, `docs/microsoft-setup.md`
- Modify: `src/storage/providers.ts`, `src/app/StorageView.tsx` and test, `.github/workflows/deploy.yml`, `public/privacy.html`, `README.md`, `e2e/sync.spec.ts`

**Interfaces:**
- Produces: `class MicrosoftAuth { constructor(clientId: string, redirectUri: string, deps?); isConfigured(); getToken(interactive: boolean): Promise<string>; invalidate(); signOut() }` and `class OneDriveProvider implements StorageProvider` with `constructor(auth: MicrosoftAuth, fetchImpl?: typeof fetch)`.

- [ ] **Step 1: Write the failing tests.** Wire `providerContract('onedrive', …)` over `fakeGraph`, plus:

```ts
it('signs in with the authorisation-code flow with PKCE in a popup and requests exactly Files.ReadWrite.AppFolder and offline_access', ...);
it('keeps the access token in memory only and refreshes it silently before expiry', ...);
it('a failed silent refresh throws AuthRequiredError', ...);
it('stores books under the app folder (/me/drive/special/approot)', ...);
it('revision is the item eTag; writes send If-Match and a 412 becomes ConflictError', ...);
it('create uses @microsoft.graph.conflictBehavior=fail and a 409 becomes ConflictError', ...);
it('lists more than 200 children by following @odata.nextLink', ...);
it('a 401 invalidates the token and retries once; a second 401 throws AuthRequiredError', ...);
it('429 honours Retry-After; 5xx is retried with backoff up to 4 times, then OfflineError', ...);
it('a missing book folder throws RemoteGoneError', ...);
it('the storage screen offers OneDrive and shows the not-set-up text without a client id', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** with Microsoft Graph v1.0 through `fetch` and a hand-written PKCE flow against `https://login.microsoftonline.com/common/oauth2/v2.0` (no MSAL dependency; the refresh token is held in memory only, so a reload signs in again silently through a hidden-prompt request or asks the writer). Files up to 4 MB use simple `PUT …:/content`; larger ones use an upload session. Before coding, read the current Microsoft identity platform page for single-page apps and the Graph `driveItem` upload and special-folder pages; record any difference in the report. `docs/microsoft-setup.md` covers registering the application for the owner and for self-hosters. The Microsoft client ID goes in `.env.production` as `VITE_MICROSOFT_CLIENT_ID`, the same way as Google's.
- [ ] **Step 4: Run** — PASS. **Step 5: Add one e2e test** to `e2e/sync.spec.ts`: a book linked to OneDrive on device A opens on device B (routes answered from a shared `fakeGraph`).
- [ ] **Step 6: Manual check with the real client ID**, as in Task 10. **Step 7: Commit** `feat: OneDrive storage`.

---

## Out of this plan

- Settings sync and the encrypted Claude key vault (passkey or passphrase): they arrive with the assistant in step 3, which is the first step that has a setting or a key to store. That plan adds the Drive `appdata` scope.
- S3 provider (step 6); real-time co-writing; Google Picker for moving a book between different copies of the app (zip export covers it).
- Sharing a book with another person.

## Documentation rule (added for every step)

The last task of this step also updates `docs/FEATURES.md` (move this step's row from "Planned" to "Available now", in plain words) and `docs/MANUAL.md` (a section for each new screen and action, using the exact on-screen wording, plus new rows in "If something looks wrong"), and the "Last updated" date in both. The reviewer checks every sentence in the two files against the built app.
