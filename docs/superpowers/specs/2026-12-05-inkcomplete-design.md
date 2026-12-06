# Inkcomplete — design

Date: 2026-12-05
Status: approved 2026-12-05
Name: **Inkcomplete**. Tagline: "Every book starts unfinished." (Step 4 briefly used "Novel excuses for not finishing."; the owner chose the original on 2026-12-06.) (Logo and colours are provisional; the branding file could not be read.)
Repository: `inkcomplete/write`, served at `https://inkcomplete.github.io/write/`. A front page at the root (`inkcomplete/inkcomplete.github.io`) comes later.
UI reference: https://claude.ai/artifact/UArtSUUDmnBDYHDBMdtGf4

## 1. Intent

A free, open-source, web-based writing studio for long-form work: novels first, screenplays second. It replaces a desktop tool that is tied to one laptop.

The writer wants to:

- write chapters and scenes from any device with a browser;
- organise notes, characters, places and research next to the manuscript;
- plan with a plot grid and a storyboard (corkboard);
- have Claude watch the text as it is typed, fix mistakes automatically and offer suggestions;
- keep the book in storage they own (Google Drive, local disk, later OneDrive and S3);
- share the tool freely, with nobody paying for a server.

## 2. Goals, non-goals, anti-goals

**Goals**

- G1. The whole app runs in the browser from static files. No project-run backend.
- G2. Works offline. A closed tab or lost connection never loses text.
- G3. The master copy of a book is plain, human-readable files in the writer's own storage, usable without the app.
- G4. Storage is pluggable behind one interface. Version 1 ships Google Drive and local disk.
- G5. Claude assistance is live while typing: silent typo fixes with undo, inline continuations, and margin notes for anything that needs a decision.
- G6. Anyone can fork the repository and host their own copy for free.

**Non-goals (version 1)**

- Real-time co-writing by two people in one scene.
- Accounts, billing, or a shared Claude key.
- Native mobile apps (the web app must be usable on a phone, but is designed for a laptop or tablet).
- Compiling to print-ready or e-book formats (EPUB, typeset PDF). Export is DOCX and Markdown.
- Importing Scrivener project files directly. (Scrivener can export DOCX or Markdown, which step 1 imports.)

**Anti-goals** (failure even if it works)

- Claude changes the writer's words in a way they cannot see or undo.
- The writer's text or keys pass through a server run by the project.
- A book that can only be opened with this app.
- Typing feels slower because of sync or AI calls.

## 3. Constraints

- Hosting must be free: static hosting only (GitHub Pages is the reference deployment).
- Google Drive access uses the `drive.file` scope only (files the app created or the user picked), so Google needs basic verification and no paid security assessment.
- The Claude API is called directly from the browser with the user's own key. The key is stored only in that browser.
- Google sign-in is tied to the site's web address, so self-hosters must register their own Google client ID. The build takes client IDs from configuration.
- Google's browser-only sign-in gives one-hour access tokens and no refresh token. The app must renew silently when it can and queue saves locally when it cannot.
- Local-disk storage uses the File System Access API (Chrome and Edge on desktop). Other browsers get zip import and export instead.

## 4. Approaches considered

| | A. Browser-only, own storage, own Claude key | B. Same app plus a small server | C. Google Docs add-on |
|---|---|---|---|
| Cost to share | Free | Server to pay for and run | Free |
| Privacy | Text goes only to the user's storage and Claude | Passes through the server | Stays in Docs |
| Offline | Yes | Usually not | No |
| Live co-writing | No | Yes | Yes (Docs) |
| Binder, corkboard, plot grid | Yes | Yes | No |

**Chosen: A.** It is the only one that meets "free to run and share" and "choose your own storage". The cost is no live co-writing and each user needing a Claude key. The storage and AI layers are interfaces, so a server-backed provider (B) can be added later without rewriting the app.

Google Docs as the storage format was rejected: the Docs editor cannot be embedded with custom AI, and its API is not suited to keystroke-level saving. A one-way "export to Google Doc" may come later.

## 5. Architecture

Three layers, each replaceable:

1. **App shell and views** — binder, editor, inspector, corkboard, plot grid, settings.
2. **Project store** — the working copy in the browser's on-device database (IndexedDB). Every view reads and writes here, never to remote storage directly. This is what makes typing instant and offline safe.
3. **Sync engine + storage providers** — copies changes between the project store and the chosen storage.

A fourth, independent part is the **assistant**, which reads from the project store and proposes changes through the editor.

Calls made by the author of this document (not decided by the owner; change freely):

- TypeScript, React, Vite; installable as a PWA with a service worker for offline loading.
- Editor: TipTap (ProseMirror). It gives decorations for ghost text and flags, and a custom schema for screenplay line types.
- IndexedDB through Dexie.
- Tests: Vitest for units, Playwright for end-to-end.
- Licence: AGPL-3.0 (owner's decision, 2026-12-05).

### 5.1 Project format (the master copy)

A project is a folder:

```
The Salt Road/
  project.json            manifest: format version, title, kind (novel|screenplay),
                          binder tree, plot lines, beat template, settings
  manuscript/<id>.md      one file per scene
  bible/<id>.md           characters, places, notes, research
  trash/<id>.md           deleted items, kept until emptied
```

- Scene and bible files are Markdown with a YAML front-matter block: `id`, `title`, `synopsis`, `status`, `pov`, `place`, `wordTarget`, `updated`, and for bible entries `type` and `aliases`.
- Screenplay scenes use Fountain in the body with the same front matter, extension `.fountain`.
- File names are stable ids, not titles. Reordering touches only `project.json`. A scene's title lives in its own front matter (one source of truth); folder titles live in `project.json`.
- A project has one `kind`. A novel and its screenplay adaptation are two projects. The Screenplay tab in the UI reference is illustrative: a novel project shows Write, Corkboard and Plot grid; a screenplay project shows the script editor in place of Write. *(Author's call.)*
- Binder folders carry `title` and an optional `level` of `act`, `part` or `chapter`, stored in `project.json`. Folders hold no text of their own; only scenes have files. Nesting is free (Act > Chapter > Scene, or Chapter > Scene). Numbering such as "3.2" is computed from position, never stored. *(Author's call.)*
- `project.json` holds the binder as a tree of `{id, type: folder|scene, title?, level?, children}` and the plot grid as `plotLines[]` plus `cells` keyed by `sceneId:plotLineId`.
- `formatVersion` starts at 1. The app refuses to open a higher version and migrates lower ones.

### 5.2 Storage provider interface

```ts
interface StorageProvider {
  id: 'gdrive' | 'local' | 'onedrive' | 's3';
  connect(): Promise<void>;                      // sign in or pick a folder
  listProjects(): Promise<ProjectRef[]>;
  list(project: ProjectRef): Promise<RemoteFile[]>;   // path, revision, modified
  read(project: ProjectRef, path: string): Promise<{ text: string; revision: string }>;
  write(project: ProjectRef, path: string, text: string,
        ifRevision?: string): Promise<{ revision: string }>;  // rejects with ConflictError
  remove(project: ProjectRef, path: string): Promise<void>;
}
```

`revision` is whatever the provider can compare cheaply (Drive `headRevisionId`, file `lastModified`+size on disk, S3 `ETag`). A provider that cannot do a conditional write must read-then-compare before writing.

Version 1 providers: `gdrive`, `local`. Later: `onedrive`, `s3`.

With `drive.file`, a book created through one instance of the app is invisible to another instance (a fork has a different Google client ID). Moving between instances in version 1 is by zip export and import, and the docs say so. A Google Picker re-grant can be added later. *(Author's call.)*

### 5.3 Sync

- Each file in the project store carries `localRev`, `remoteRev` (last seen) and a `dirty` flag.
- Edits mark the file dirty. A dirty file is pushed after 5 seconds of idle and at most every 30 seconds while typing.
- On open, on regaining focus and every 2 minutes, the engine lists remote files and pulls any whose revision changed and which are not dirty locally.
- **Conflict** (file dirty locally and changed remotely): nothing is overwritten. The remote version is saved in the project store as a conflict copy, and the writer is shown both and chooses one or keeps both as separate scenes.
- `project.json` conflicts are merged automatically by item id where possible (both sides added different scenes); a true clash (same scene moved to two places) keeps the local order and reports it.
- The status in the top bar always shows one of: saved, saving, offline with N changes waiting, needs sign-in, conflict.

### 5.4 Assistant

All calls go from the browser to the Claude API with the user's key. Three behaviours, each with its own switch (on with undo / ask first / off):

| Behaviour | Trigger | What it may do |
|---|---|---|
| Fix as you type | Paragraph left idle for 1.5 s | Replace spelling, typo and obvious punctuation errors. Each fix is a normal undo step, is underlined, and is listed in the inspector with Undo. Never rewords. |
| Continue | Cursor idle at end of text for 2 s, or a shortcut | Show a grey continuation of at most one sentence. Tab accepts, typing dismisses. |
| Notes | Scene left idle for 20 s, or on request | Add margin notes: continuity against the story bible and earlier scenes, pacing, repetition. Notes never change text unless the writer presses the note's button. |

Plus an "Ask Claude about this scene" box.

- Context sent: the current scene, its synopsis, the story-bible entries whose name or alias appears in the scene, and for every other scene its synopsis and its **facts**. The stable part (bible, synopses, facts) is sent first so it can be cached.
- **Facts** make continuity checks possible without sending the whole manuscript. When a scene has been idle for 20 s and has changed, the notes call also returns a short list of concrete facts stated in that scene (for example "Mara: green eyes"). They are stored in the scene's front matter as `facts[]`, visible and editable in the inspector. A "Check whole book" command sends the full text on request and shows the token estimate first. *(Author's call.)*
- "Ask first" exists only for fixes. Continue and Notes are on or off.
- On the plot grid, Notes also reports plot lines with no cell in three or more consecutive scenes. This uses `project.json` only and ships with step 4.
- A small fast model handles fixes and continuations; a larger model handles notes and questions. Model ids are settings with defaults, not hard-coded.
- Requests are cancelled when the writer types again. A fix is discarded if its paragraph changed since the request was sent.
- No key or offline: the assistant panel explains why it is idle and everything else works.
- A running token count for the session is shown in settings, because the writer pays for usage.

The assistant sits behind an `AssistantProvider` interface so another model or a proxy can be added later.

## 6. Screens

As in the UI reference:

- **Write** — binder (manuscript tree, story bible), editor, inspector (scene card, assistant).
- **Corkboard** — one card per scene grouped by act or chapter; drag to reorder, which rewrites the binder.
- **Plot grid** — rows are scenes, columns are plot lines; a beat template (three acts, Save the Cat, hero's journey) labels rows.
- **Screenplay mode** — same shell; editor uses Fountain line types with Tab/Enter cycling; page count estimate.
- **Storage and Claude settings** — pick a provider, enter the key, set the three assistant switches.

## 7. Delivery order

Each step is usable on its own and gets its own implementation plan.

1. **Core** — project store, project format, binder, editor, scene card, word counts, zip import/export, Markdown and DOCX import, PWA shell. Usable offline as a single-device app.
2. **Storage** — provider interface, sync engine, local-disk and Google Drive providers, conflict screen.
3. **Assistant** — key entry, fix-as-you-type, continue, notes, ask.
4. **Planning** — story bible entries, corkboard, plot grid, beat templates.
5. **Screenplay mode** — Fountain editor, PDF and FDX export.
6. **More storage** — OneDrive, S3-compatible. DOCX export lands here; step 1 exports zip only.

### Import (step 1)

Markdown and DOCX files are imported into a new or existing project. Heading level 1 starts a chapter folder, level 2 starts a scene, and a line of `***` or `#` alone also starts a scene; with no level-2 headings each chapter becomes one scene. Italic, bold and scene breaks survive. Comments, tracked changes, footnotes and images are dropped, and the import summary says how many. *(Author's call.)*

### Settings and key sync (steps 2 and 3)

Decided by the owner on 2026-12-05. A new device should need only a sign-in to the writer's storage.

- App settings are saved as a small file in the connected storage (on Google Drive, the hidden per-app folder) and loaded after sign-in.
- The Claude API key is saved in the same place, always encrypted in the browser before it leaves the device.
- The writer chooses how the key is unlocked on a device: a **passkey** or a **passphrase**. Setting up a passkey always also sets a passphrase, which is the backup where passkeys are unavailable or lost.
- Once unlocked, the device remembers the key locally. Forgetting the passphrase means entering the key again; nothing else is lost.
- Local-disk storage has no sign-in, so settings travel with the zip export; the key is never written into a zip.

### Stand-alone desktop version (later)

The same static build can be wrapped as a desktop app (Electron or similar). Step 1 already makes the web app installable from the browser as an offline window, so a wrapper is a packaging step with no change to the core. It is not scheduled.

## 8. Left to the builder

- Component structure, state management, styling approach.
- Exact debounce values (those above are starting points).
- Prompt wording for the assistant, validated against real manuscripts.
- Keyboard shortcuts beyond Tab-to-accept.
- Visual design details; the reference shows layout and behaviour, not final styling.

## 9. Open items for the owner

- Logo and colours (the branding file was not available).
- Who registers the Google client ID. This must be settled before the step 2 plan, because Drive cannot be tested end to end without one.
- Whether a public instance is hosted under the owner's GitHub Pages, which requires registering a Google client ID under the owner's Google account.
