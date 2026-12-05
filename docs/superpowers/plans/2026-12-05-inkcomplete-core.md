# Inkcomplete Core (Step 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A single-device, offline-capable writing app: create a book, organise it in a binder, write scenes, see word counts, import DOCX/Markdown, and export/import a zip.

**Architecture:** A static React app. All views read and write a `ProjectStore` backed by IndexedDB; nothing talks to a network. The on-disk project format (a manifest plus one Markdown file per scene) is implemented as pure functions so later steps (sync, assistant) reuse it unchanged.

**Tech Stack:** TypeScript, React, Vite, TipTap (ProseMirror), Dexie, Zustand, `yaml`, `fflate`, `mammoth`, `vite-plugin-pwa`, Vitest + Testing Library + `fake-indexeddb`, Playwright. Install the latest stable release of each and commit the lockfile.

**Spec:** `docs/superpowers/specs/2026-12-05-inkcomplete-design.md` (sections 5.1, 6 and 7 step 1). Later steps get their own plans: Storage, Assistant, Planning, Screenplay, More storage.

## Global Constraints

- Served from `https://inkcomplete.github.io/write/`: Vite `base` is `/write/`; routing is hash-based (`#/`, `#/p/<projectId>`, `#/p/<projectId>/s/<sceneId>`).
- No runtime network requests other than the app's own static files.
- Product name `Inkcomplete`; tagline exactly `Every book starts unfinished.`
- `formatVersion` is `1`. A manifest with a higher version is refused with `UnsupportedVersionError`.
- Paths: `project.json`, `manuscript/<id>.md`, `bible/<id>.md`, `trash/<id>.md`. Ids are 12 lowercase alphanumeric characters.
- Scene status values: `to-write`, `outline`, `first-draft`, `revised`, `final`.
- Editor schema: paragraphs with bold and italic only. No headings, lists or rules inside a scene.
- Licence AGPL-3.0-only. Node 20 or newer.
- Every user-facing control is a real `<button>`, `<a>` or labelled `<input>`.

## Review Focus

1. Tab closed inside the autosave delay: the last keystrokes are still there after reopening. (Task 9)
2. A zip that is not an Inkcomplete project, or has `formatVersion` 2: a clear error and no half-created project. (Task 6)
3. Prose containing literal `*`, `_`, `\` or a line starting with `#`: survives save and reload unchanged. (Task 5)
4. Deleting a folder that contains scenes: every scene lands in trash; none is orphaned in `manuscript/`. (Task 4)
5. Browser blocks on-device storage (private mode, quota): a visible message, never silent loss. (Task 8)

---

## File Structure

```
src/project/types.ts        shared types
src/project/ids.ts          newId
src/project/sceneFile.ts    front matter + body <-> text
src/project/manifest.ts     project.json <-> Manifest
src/project/binder.ts       pure tree operations and numbering
src/project/wordCount.ts    countWords
src/store/db.ts             Dexie schema
src/store/projectStore.ts   ProjectStore (all persistence)
src/editor/markdown.ts      Markdown <-> TipTap JSON
src/editor/SceneEditor.tsx  TipTap editor component
src/io/zip.ts               exportZip, importZip
src/io/splitManuscript.ts   blocks -> chapters and scenes
src/io/importMarkdown.ts    Markdown -> blocks
src/io/importDocx.ts        DOCX -> blocks + dropped counts
src/io/importIntoProject.ts chapters -> binder + scene files
src/app/useProject.ts       Zustand store wrapping ProjectStore
src/app/App.tsx, ProjectList.tsx, ProjectView.tsx, TopBar.tsx, Binder.tsx, Inspector.tsx, ImportExport.tsx
e2e/*.spec.ts               Playwright
```

Tests sit beside sources as `*.test.ts(x)`.

---

### Task 1: Scaffold, shell and deploy

**Files:**
- Create: `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/main.tsx`, `src/app/App.tsx`, `src/app/App.test.tsx`, `LICENSE`, `README.md`, `.gitignore`, `.github/workflows/ci.yml`, `.github/workflows/deploy.yml`

**Interfaces:**
- Produces: `App` (default export of `src/app/App.tsx`); npm scripts `dev`, `build`, `preview`, `test` (Vitest, jsdom), `e2e` (Playwright against `vite preview`), `typecheck`.

- [ ] **Step 1: Scaffold** with `npm create vite@latest . -- --template react-ts`, add the tech-stack dependencies, set `base: '/write/'`, configure Vitest (jsdom, `fake-indexeddb/auto` in setup).
- [ ] **Step 2: Write the failing test**

```tsx
it('shows the name and tagline', () => {
  render(<App />);
  expect(screen.getByRole('heading', { name: 'Inkcomplete' })).toBeVisible();
  expect(screen.getByText('Every book starts unfinished.')).toBeVisible();
});
```

- [ ] **Step 3: Run** `npm test` — expected FAIL (no heading).
- [ ] **Step 4: Implement** `App` rendering the heading and tagline.
- [ ] **Step 5: Verify** `npm test` PASS; `npm run build && grep -q '/write/assets/' dist/index.html` exits 0.
- [ ] **Step 6: Workflows.** `ci.yml`: on push and PR run `typecheck`, `test`, `build`. `deploy.yml`: on push to `main`, build and publish `dist` with `actions/upload-pages-artifact` + `actions/deploy-pages`.
- [ ] **Step 7: Commit** `chore: scaffold app shell, CI and Pages deploy`.

### Task 2: Project format

**Files:**
- Create: `src/project/types.ts`, `ids.ts`, `sceneFile.ts`, `manifest.ts` and tests

**Interfaces:**
- Produces:

```ts
type ProjectKind = 'novel' | 'screenplay';
type FolderLevel = 'act' | 'part' | 'chapter';
type SceneStatus = 'to-write' | 'outline' | 'first-draft' | 'revised' | 'final';
type BinderNode =
  | { id: string; type: 'folder'; title: string; level?: FolderLevel; children: BinderNode[] }
  | { id: string; type: 'scene' };
interface PlotLine { id: string; title: string }
interface Manifest {
  formatVersion: 1; id: string; title: string; kind: ProjectKind;
  binder: BinderNode[]; plotLines: PlotLine[]; cells: Record<string, string>;
  beatTemplate: string | null;
}
interface SceneMeta {
  id: string; title: string; synopsis: string; status: SceneStatus;
  pov: string; place: string; wordTarget: number | null; updated: string; facts: string[];
}
newId(): string
parseSceneFile(text: string): { meta: SceneMeta; body: string }
serializeSceneFile(meta: SceneMeta, body: string): string
createManifest(title: string, kind: ProjectKind): Manifest
parseManifest(text: string): Manifest          // throws UnsupportedVersionError | InvalidProjectError
serializeManifest(m: Manifest): string         // 2-space JSON, trailing newline
```

- [ ] **Step 1: Write the failing tests**

```ts
it('newId is 12 lowercase alphanumerics', () => expect(newId()).toMatch(/^[a-z0-9]{12}$/));
it('scene file round-trips', () => {
  const meta = { id: 'abc123def456', title: 'Midstream: "night"', synopsis: 'Line one\nLine two',
    status: 'first-draft', pov: 'Joss', place: 'The ferry', wordTarget: 1200,
    updated: '2026-12-05T10:00:00.000Z', facts: ['Mara: green eyes'] } as SceneMeta;
  const body = 'First paragraph.\n\nSecond *one*.';
  expect(parseSceneFile(serializeSceneFile(meta, body))).toEqual({ meta, body });
});
it('a file with no front matter is a body with default meta', () => {
  const { meta, body } = parseSceneFile('Just text.');
  expect(body).toBe('Just text.');
  expect(meta).toMatchObject({ title: '', status: 'to-write', wordTarget: null, facts: [] });
});
it('a body containing a --- line survives', () => {
  const body = 'Before.\n\n---\n\nAfter.';
  expect(parseSceneFile(serializeSceneFile(baseMeta, body)).body).toBe(body);
});
it('createManifest starts empty at version 1', () =>
  expect(createManifest('The Salt Road', 'novel')).toMatchObject(
    { formatVersion: 1, title: 'The Salt Road', kind: 'novel', binder: [], plotLines: [], cells: {}, beatTemplate: null }));
it('refuses a newer format', () =>
  expect(() => parseManifest(JSON.stringify({ ...createManifest('x', 'novel'), formatVersion: 2 })))
    .toThrow(UnsupportedVersionError));
it('refuses non-project JSON', () => expect(() => parseManifest('{"hello":1}')).toThrow(InvalidProjectError));
```

- [ ] **Step 2: Run** `npx vitest run src/project` — FAIL.
- [ ] **Step 3: Implement.** Front matter is a `---` fenced YAML block at the very start of the file, written with the `yaml` package; only the first fence pair is front matter. Unknown front-matter keys are preserved on round trip (keep them in a non-enumerated `extra` map inside the module, or re-merge on serialise).
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: project file format`.

### Task 3: Binder operations and word count

**Files:**
- Create: `src/project/binder.ts`, `wordCount.ts` and tests

**Interfaces:**
- Consumes: `BinderNode`.
- Produces (all pure; return new trees):

```ts
findNode(tree: BinderNode[], id: string): { node: BinderNode; parentId: string | null; index: number } | null
insertNode(tree: BinderNode[], parentId: string | null, index: number, node: BinderNode): BinderNode[]
removeNode(tree: BinderNode[], id: string): { tree: BinderNode[]; removed: BinderNode | null }
moveNode(tree: BinderNode[], id: string, parentId: string | null, index: number): BinderNode[]
sceneIds(nodes: BinderNode[]): string[]                       // depth-first reading order
sceneNumber(tree: BinderNode[], sceneId: string): { chapter: number | null; scene: number } | null
countWords(markdown: string): number
```

- [ ] **Step 1: Write the failing tests** using the fixture Act I > [Ch1 > s1, s2], [Ch2 > s3]; Act II > [Ch3 > s4]; loose scene s5 at root.

```ts
expect(sceneIds(tree)).toEqual(['s1', 's2', 's3', 's4', 's5']);
expect(sceneNumber(tree, 's3')).toEqual({ chapter: 2, scene: 1 });   // chapters count across acts
expect(sceneNumber(tree, 's4')).toEqual({ chapter: 3, scene: 1 });
expect(sceneNumber(tree, 's5')).toEqual({ chapter: null, scene: 1 });
expect(sceneIds(moveNode(tree, 's1', 'ch2', 1))).toEqual(['s2', 's3', 's1', 's4', 's5']);
expect(moveNode(tree, 'act1', 'ch1', 0)).toBe(tree);                 // into own descendant: no-op
expect(moveNode(tree, 's1', 's2', 0)).toBe(tree);                    // a scene cannot be a parent
const r = removeNode(tree, 'ch1');
expect(sceneIds([r.removed!])).toEqual(['s1', 's2']);
expect(sceneIds(r.tree)).toEqual(['s3', 's4', 's5']);
expect(removeNode(tree, 'nope')).toEqual({ tree, removed: null });
expect(countWords("Mara's eyes — grey.")).toBe(3);
expect(countWords('A **well-known** *thing*')).toBe(3);
expect(countWords('')).toBe(0);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** `sceneNumber.scene` is the 1-based position among scene siblings; `chapter` is the 1-based order of the enclosing `level: 'chapter'` folder across the whole tree. A word is a whitespace-separated token containing at least one `\p{L}` or `\p{N}`.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: binder tree operations and word count`.

### Task 4: Project store

**Files:**
- Create: `src/store/db.ts`, `src/store/projectStore.ts`, `projectStore.test.ts`

**Interfaces:**
- Consumes: Task 2 and 3 functions.
- Produces:

```ts
// Dexie tables: projects {id, title, kind, updated}
//               files {[projectId+path], projectId, path, text, localRev, remoteRev, dirty}
//               sceneIndex {[projectId+id], projectId, id, title, synopsis, status, pov, words}
interface ProjectSummary { id: string; title: string; kind: ProjectKind; updated: string }
interface SceneIndexEntry { id: string; title: string; synopsis: string; status: SceneStatus; pov: string; words: number }
class StorageUnavailableError extends Error {}
class ProjectStore {
  constructor(dbName?: string)
  open(): Promise<void>                                   // rejects StorageUnavailableError
  listProjects(): Promise<ProjectSummary[]>
  createProject(title: string, kind: ProjectKind): Promise<Manifest>
  deleteProject(projectId: string): Promise<void>
  loadManifest(projectId: string): Promise<Manifest>
  saveManifest(projectId: string, m: Manifest): Promise<void>
  listFiles(projectId: string): Promise<{ path: string; text: string }[]>
  writeRawFile(projectId: string, path: string, text: string): Promise<void>
  createScene(projectId: string, parentId: string | null, title: string): Promise<SceneMeta>
  createFolder(projectId: string, parentId: string | null, title: string, level?: FolderLevel): Promise<string>
  readScene(projectId: string, sceneId: string): Promise<{ meta: SceneMeta; body: string }>
  writeScene(projectId: string, meta: SceneMeta, body: string): Promise<void>
  sceneIndex(projectId: string): Promise<SceneIndexEntry[]>
  trash(projectId: string, nodeId: string): Promise<void>
}
```

- [ ] **Step 1: Write the failing tests** (fresh `dbName` per test):

```ts
it('persists across instances', async () => {
  const a = new ProjectStore(name); await a.open();
  const m = await a.createProject('The Salt Road', 'novel');
  const s = await a.createScene(m.id, null, 'Low water');
  await a.writeScene(m.id, s, 'The river dropped.');
  const b = new ProjectStore(name); await b.open();
  expect((await b.readScene(m.id, s.id)).body).toBe('The river dropped.');
  expect(await b.sceneIndex(m.id)).toEqual([expect.objectContaining({ id: s.id, title: 'Low water', words: 3 })]);
});
it('writes mark files dirty and bump localRev', async () => {
  /* after createScene + writeScene: files row for manuscript/<id>.md has dirty === true, localRev === 2, remoteRev === null */
});
it('writeScene stamps meta.updated with the current time', ...);
it('trashing a folder trashes every scene inside it', async () => {
  /* folder ch with scenes s1, s2: after trash(ch) -> manifest.binder has no ch; listFiles has trash/s1.md and trash/s2.md and no manuscript/s1.md or s2.md; sceneIndex is empty */
});
it('deleteProject removes its files and index', ...);
it('open rejects with StorageUnavailableError when IndexedDB fails', async () => {
  /* stub indexedDB.open to throw; expect(store.open()).rejects.toBeInstanceOf(StorageUnavailableError) */
});
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** Every method that changes more than one row runs in a single Dexie transaction. `writeScene` updates `sceneIndex` and `projects.updated` in the same transaction. `writeRawFile` (used by import) also refreshes `sceneIndex` when the path is under `manuscript/`.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: IndexedDB project store`.

### Task 5: Markdown and editor document conversion

**Files:**
- Create: `src/editor/markdown.ts`, `markdown.test.ts`

**Interfaces:**
- Produces: `mdToDoc(md: string): JSONContent` and `docToMd(doc: JSONContent): string` (`JSONContent` from `@tiptap/core`). Node types `doc`, `paragraph`, `text`; marks `bold`, `italic`.

- [ ] **Step 1: Write the failing tests**

```ts
const rt = (md: string) => docToMd(mdToDoc(md));
it.each([
  'Plain paragraph.',
  'One.\n\nTwo.',
  'Some *italic*, some **bold**, some ***both***.',
  'Literal \\* star and \\_ underscore and \\\\ backslash.',
  '\\# not a heading',
  '',
])('round-trips %j', (md) => expect(rt(md)).toBe(md));
it('reads underscore emphasis and writes asterisks', () => expect(rt('_a_ __b__')).toBe('*a* **b**'));
it('escapes special characters typed in the editor', () =>
  expect(docToMd({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '2 * 3 = 6' }] }] }))
    .toBe('2 \\* 3 = 6'));
it('joins soft-wrapped lines into one paragraph', () =>
  expect(mdToDoc('a\nb').content).toHaveLength(1));
it('an empty document is one empty paragraph', () =>
  expect(mdToDoc('')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] }));
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** by hand (no Markdown library): split on blank lines, tokenise inline with backslash escapes, emit marks. Unsupported syntax stays literal text.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: markdown conversion for the scene editor`.

### Task 6: Zip export and import

**Files:**
- Create: `src/io/zip.ts`, `zip.test.ts`

**Interfaces:**
- Consumes: `ProjectStore.listFiles`, `loadManifest`, `writeRawFile`, `saveManifest`; `parseManifest`.
- Produces: `exportZip(store, projectId): Promise<Uint8Array>`; `importZip(store, bytes: Uint8Array): Promise<string>` (new project id); errors `InvalidProjectError`, `UnsupportedVersionError`.

- [ ] **Step 1: Write the failing tests**

```ts
it('export then import gives an identical project under a new id', async () => {
  /* build project with a folder, 2 scenes, 1 trashed scene; id2 = await importZip(store, await exportZip(store, id));
     id2 !== id; files of id2 equal files of id except project.json "id"; listProjects has 2 entries */
});
it('zip has project.json at the root and one file per scene', ...);
it('rejects a zip without project.json and creates nothing', async () => {
  await expect(importZip(store, zipSync({ 'notes.txt': strToU8('hi') }))).rejects.toBeInstanceOf(InvalidProjectError);
  expect(await store.listProjects()).toHaveLength(0);
});
it('rejects formatVersion 2 and creates nothing', ...);
it('rejects bytes that are not a zip', ...);
it('ignores entries with .. or absolute paths', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** with `fflate`. Validate everything before the first write; a project folder wrapped in one top-level directory is accepted.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: zip export and import`.

### Task 7: Manuscript import (Markdown and DOCX)

**Files:**
- Create: `src/io/splitManuscript.ts`, `importMarkdown.ts`, `importDocx.ts`, `importIntoProject.ts`, tests, and `src/io/fixtures/sample.docx`

**Interfaces:**
- Consumes: `ProjectStore.createFolder`, `createScene`, `writeScene`.
- Produces:

```ts
type Block = { kind: 'h1' | 'h2' | 'break' | 'p'; text: string };   // text is inline Markdown
interface ImportedChapter { title: string; scenes: { title: string; body: string }[] }
interface Dropped { comments: number; trackedChanges: number; footnotes: number; images: number }
splitManuscript(blocks: Block[]): ImportedChapter[]
markdownToBlocks(md: string): Block[]
docxToBlocks(data: ArrayBuffer): Promise<{ blocks: Block[]; dropped: Dropped }>
importChapters(store: ProjectStore, projectId: string, chapters: ImportedChapter[]): Promise<{ chapters: number; scenes: number; words: number }>
```

- [ ] **Step 1: Write the failing tests**

```ts
it('h1 starts a chapter, h2 a scene, *** or # alone a scene', () => {
  const md = '# One\n\n## Dawn\n\nA.\n\n***\n\nB.\n\n#\n\nC.\n\n# Two\n\nD.';
  expect(splitManuscript(markdownToBlocks(md))).toEqual([
    { title: 'One', scenes: [{ title: 'Dawn', body: 'A.' }, { title: 'Scene 2', body: 'B.' }, { title: 'Scene 3', body: 'C.' }] },
    { title: 'Two', scenes: [{ title: 'Scene 1', body: 'D.' }] },
  ]);
});
it('text before any heading becomes chapter "Imported"', ...);
it('no headings at all gives one chapter with one scene', ...);
it('a chapter with no text gets no scenes', ...);
it('empty input gives []', ...);
it('docx: headings, italic and bold survive; dropped items are counted', async () => {
  /* fixture has Heading 1 "One", a paragraph with italic and bold runs, 1 comment, 1 footnote, 1 image, 1 tracked insertion */
  const { blocks, dropped } = await docxToBlocks(fixture);
  expect(blocks[0]).toEqual({ kind: 'h1', text: 'One' });
  expect(blocks[1].text).toContain('*italic*'); expect(blocks[1].text).toContain('**bold**');
  expect(dropped).toEqual({ comments: 1, trackedChanges: 1, footnotes: 1, images: 1 });
});
it('importChapters creates chapter folders and scenes in order', async () => {
  /* manifest.binder = folders with level 'chapter'; sceneIndex titles in reading order; returned counts match */
});
```

- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** DOCX: `mammoth.convertToHtml` (browser build), walk the HTML with `DOMParser` into blocks (`h1`, `h2`, `p`; `em`/`i` and `strong`/`b` to Markdown; text escaped with the same rules as Task 5). Count dropped items by unzipping the DOCX with `fflate` and counting `<w:commentReference`, `<w:ins ` plus `<w:del `, `<w:footnoteReference` and `<w:drawing` in `word/document.xml`. Create the fixture with a small script committed under `scripts/make-docx-fixture.mjs`.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: import manuscripts from Markdown and DOCX`.

### Task 8: Project list and app state

**Files:**
- Create: `src/app/useProject.ts`, `ProjectList.tsx`, `ProjectView.tsx`, `TopBar.tsx` and tests
- Modify: `src/app/App.tsx`

**Interfaces:**
- Consumes: `ProjectStore`.
- Produces: `useProject` Zustand store:

```ts
{ status: 'loading' | 'ready' | 'storage-unavailable';
  manifest: Manifest | null; index: SceneIndexEntry[]; openSceneId: string | null;
  load(projectId: string): Promise<void>; openScene(id: string | null): void;
  addScene(parentId: string | null): Promise<string>; addFolder(parentId: string | null, level: FolderLevel): Promise<string>;
  renameFolder(id: string, title: string): Promise<void>;
  move(id: string, parentId: string | null, index: number): Promise<void>;
  trash(id: string): Promise<void>;
  saveScene(meta: SceneMeta, body: string): Promise<void> }
```

- [ ] **Step 1: Write the failing tests**

```tsx
it('creates a book and opens it', async () => {
  render(<App />);
  await user.type(screen.getByLabelText('Book title'), 'The Salt Road');
  await user.click(screen.getByRole('button', { name: 'Create book' }));
  expect(await screen.findByRole('navigation', { name: 'Binder' })).toBeVisible();
  expect(location.hash).toMatch(/^#\/p\/[a-z0-9]{12}$/);
});
it('lists existing books with title and last-edited date', ...);
it('refuses an empty title', ...);
it('deleting a book asks for confirmation in the page, then removes it', ...);
it('shows a storage message when the store cannot open', async () => {
  /* ProjectStore.open rejects StorageUnavailableError */
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This browser is blocking on-device storage, so nothing you write here can be saved.');
});
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** Confirmation is an in-page dialog, not `window.confirm`. The home screen keeps the name and tagline from Task 1. `TopBar` shows the book title, a link back to the list, and the text `Saved on this device`.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: project list and app state`.

### Task 9: Binder, editor, scene card and autosave

**Files:**
- Create: `src/app/Binder.tsx`, `Inspector.tsx`, `src/editor/SceneEditor.tsx` and tests
- Modify: `src/app/ProjectView.tsx`

**Interfaces:**
- Consumes: `useProject`, `mdToDoc`, `docToMd`, `sceneNumber`, `countWords`.
- Produces: `<SceneEditor body onChange(body) />`; `<Binder />`; `<Inspector />`; `flushPendingSave(): Promise<void>` exported from `ProjectView.tsx`.

- [ ] **Step 1: Write the failing component tests**

```tsx
it('adds a chapter and a scene, and shows them in order', ...);            // buttons 'Add chapter', 'Add scene'
it('Move up / Move down reorder a scene and persist', ...);               // row menu actions call move()
it('renaming a scene updates the binder row', ...);                       // title field in the scene card
it('trashing a folder asks first and removes its scenes from the binder', ...);
it('shows "Chapter 2 · Scene 1" and "3 words · target 1,200" for the open scene', ...);
it('shows the manuscript total in the binder footer', ...);               // sum of index words
it('saves 500 ms after typing stops', async () => { /* fake timers; saveScene called once with the Markdown body */ });
it('flushes a pending save on pagehide and on switching scene', async () => {
  /* type, dispatch window 'pagehide' before 500 ms; saveScene called with the typed text */
});
it('scene card edits synopsis, status, POV, place and word target', ...);
```

- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** TipTap with only Document, Paragraph, Text, Bold, Italic, History and Placeholder. Autosave delay 500 ms; flush on `pagehide`, `visibilitychange` to hidden, scene switch and unmount. Binder rows are buttons; reordering is by row menu (Move up, Move down, Move into…, Move to trash) and by drag with `@dnd-kit`, both calling `move`. Layout follows the Write screen in the UI reference: binder, editor (max 620 px measure), inspector; panels stack below 720 px.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: binder, scene editor and scene card with autosave`.

### Task 10: Import and export in the app

**Files:**
- Create: `src/app/ImportExport.tsx` and test
- Modify: `src/app/ProjectList.tsx`, `TopBar.tsx`

**Interfaces:**
- Consumes: `exportZip`, `importZip`, `markdownToBlocks`, `docxToBlocks`, `splitManuscript`, `importChapters`.

- [ ] **Step 1: Write the failing tests**

```tsx
it('Export book downloads <title>.zip', ...);                              // spy on URL.createObjectURL; anchor download = 'The Salt Road.zip'
it('Open a zip on the home screen adds the book to the list', ...);
it('a bad zip shows "That file is not an Inkcomplete book." and adds nothing', ...);
it('a newer-format zip shows "This book was saved by a newer version of Inkcomplete. Update the app to open it."', ...);
it('importing a .md file adds chapters and reports the result', async () => {
  /* upload '# One\n\nA b c.' -> status text 'Imported 1 chapter, 1 scene, 3 words.' */
});
it('importing a .docx reports what was left out', async () => {
  /* fixture -> 'Left out: 1 comment, 1 tracked change, 1 footnote, 1 image.' */
});
it('an unsupported file type is refused with the accepted types named', ...);
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** with labelled file inputs (`accept=".zip"`, `accept=".md,.markdown,.txt,.docx"`). Import appends to the end of the open book's binder.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: import and export from the app`.

### Task 11: Offline shell and end-to-end checks

**Files:**
- Create: `playwright.config.ts`, `e2e/write.spec.ts`, `e2e/offline.spec.ts`, `public/icon.svg`
- Modify: `vite.config.ts`, `.github/workflows/ci.yml`

- [ ] **Step 1: Write the failing e2e tests** (run against `npm run build && npm run preview`, base URL `http://localhost:4173/write/`)

```ts
test('write, reload, text is still there', async ({ page }) => {
  /* create 'The Salt Road', Add chapter, Add scene, type 'The crossing took longer.', reload,
     open the scene: editor contains the text; binder footer shows '4 words' */
});
test('text typed just before closing the tab is kept', async ({ context, page }) => {
  /* type, immediately page.close(); new page, open scene: text present */
});
test('loads and saves with the network off', async ({ context, page }) => {
  /* load once, context.setOffline(true), reload: heading visible; type in a scene; reload: text present */
});
test('export then import gives a second identical book', ...);
```

- [ ] **Step 2: Run** `npm run e2e` — the offline test FAILS (no service worker).
- [ ] **Step 3: Implement.** `vite-plugin-pwa` with `registerType: 'autoUpdate'`, precache of all build assets, web manifest `name: 'Inkcomplete'`, `start_url` and `scope` `/write/`. No runtime caching rules (there are no runtime requests).
- [ ] **Step 4: Run** `npm run e2e` — all PASS. Add the e2e job to `ci.yml`.
- [ ] **Step 5: Update `README.md`**: what it is, the tagline, how to run, test, build and self-host (fork, enable Pages from Actions, change `base` if the repo name differs).
- [ ] **Step 6: Commit** `feat: offline support and end-to-end tests`.

---

## Out of this plan

Sync and remote storage, the assistant, story bible, corkboard, plot grid, screenplay mode, DOCX export. The `files` table already carries `localRev`, `remoteRev` and `dirty` so step 2 needs no migration.
