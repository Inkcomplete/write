# Inkcomplete Step 5: Screenplay mode — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A writer can create a screenplay, write it in a script editor that knows the six line types (Tab changes the type, Enter starts the line that usually follows), see a page count, and export it as PDF, Final Draft (FDX) and plain Fountain.

**Architecture:** A screenplay is a project with `kind: 'screenplay'`. Its scenes are files `manuscript/<id>.fountain`: the same YAML front matter as a novel scene, then Fountain text. Everything around the text — store, journal, one-tab lock, sync, conflicts, binder, corkboard, plot grid, story bible — is unchanged and shared. Three new pure modules do the screenplay work: a **lossless Fountain parser/serialiser** (text ⇄ typed lines), a **layout engine** (typed lines → pages of positioned lines), and **exporters** that consume those (PDF from the layout, FDX and Fountain from the typed lines). The page count on screen and the PDF use the same layout engine, so they always agree.

**Tech stack:** as steps 1–4. **No new runtime dependencies**: the PDF is written by a small in-repo writer using the standard Courier fonts every PDF reader has built in; FDX is XML built as a string.

**Spec:** `docs/superpowers/specs/2026-12-05-inkcomplete-design.md` — §5.1 ("Screenplay scenes use Fountain in the body with the same front matter, extension `.fountain`"; "a screenplay project shows the script editor in place of Write"), §6 ("editor uses Fountain line types with Tab/Enter cycling; page count estimate"), §7 step 5 ("Fountain editor, PDF and FDX export"). Visual reference: the Screenplay mockup. Fountain syntax reference: https://fountain.io/syntax (fetch it once in Task 2 and work from it, not from memory).

**Depends on:** steps 2, 3 and 4 merged to `main`. Branch from `main` as `claude/screenplay-step5`.

---

## Global Constraints

1. **Lossless text.** `serialise(parse(text)) === text` for every input, byte for byte, including constructs this version does not understand, odd spacing, mixed line endings normalised only where step 1 already normalises. Editing one line changes only that line's bytes (and a forcing mark where Fountain needs one). A property test with generated Fountain enforces this.
2. **Text is never lost.** The script editor uses the same journal, autosave, flush-before-navigate, recovery and draft-bound-to-file rules as the prose editor. No second save path.
3. **One tab per book**, read-modify-write for `project.json`, sync-safe manifest changes, `formatVersion` stays 1 — as in steps 1–4.
4. **A novel is untouched.** No behaviour, file or byte of a `kind: 'novel'` project changes. Existing tests pass unmodified, except where a helper's signature gains a parameter.
5. **Every place that builds a scene path goes through one module** (`src/project/paths.ts`). After Task 1 no other file contains the literals `manuscript/`, `trash/`, `bible/`, `.md` or `.fountain` for path building (a test greps for this).
6. **Keyboard.** Tab changes line type inside the script editor, so the editor must not trap keyboard users: `Escape` then `Tab` leaves the editor (announced in the help text), and the line type can also be set from a labelled control outside the editor.
7. **Exact UI strings** in a task are used verbatim. Design tokens only; light and dark themes; no horizontal page scroll at ≤760 px.
8. **Nothing leaves the device** because of this step. Exports are built in the browser and downloaded.
9. TDD: failing test first. `npm test`, `npm run typecheck`, `npm run build` pass at the end of every task. Commit per task.

## Review Focus

- Any input where parse → serialise changes bytes, or where an edit on one line rewrites another.
- A code path that still assumes `.md` for a scene (store, sync engine trash rules, zip, journal keys, conflict screen, assistant facts).
- Tab or Enter behaviour that can destroy text (changing type must never change the words, except case — see D4).
- Page count on screen differing from the exported PDF.
- A PDF that a strict reader rejects (xref offsets, stream lengths, text escaping).

## Decisions made in this plan

Record as rulings in the ledger; the user can overturn them.

- **D1 One file may hold more than one scene heading.** The binder title of a screenplay scene is its first scene heading (kept in front matter `title` on save); a file with no heading is titled `Untitled scene`. Splitting a file at a heading is not in this step. *Cost if wrong:* a later "Split scene here" command; no format change.
- **D2 Line types in the editor:** scene heading, action, character, parenthetical, dialogue, transition, centred. Everything else Fountain allows (notes `[[ ]]`, boneyard `/* */`, sections `#`, synopses `=`, lyrics `~`, page breaks `===`, dual-dialogue `^`, a title page block) is kept exactly and shown as a muted plain-text line the writer can edit as text. It is left out of PDF and FDX, except lyrics and dual dialogue, which print as ordinary dialogue. *Cost if wrong:* those constructs do not get their proper look until a later step.
- **D3 Emphasis is shown as typed.** `*italic*`, `**bold**`, `_underline_` stay as literal characters in the editor and are rendered as italic, bold and underline in PDF and FDX. *Cost if wrong:* the editor shows asterisks.
- **D4 Capitals.** Scene headings, character names and transitions are stored in capitals; changing a line to one of those types capitalises it. Changing back does not restore the old case (the editor's undo does).
- **D5 PDF typeface.** Standard Courier (12 pt), the industry default, built into every PDF reader, so nothing is embedded and no font ships with the app. It covers Western European characters (including å ä ö é ü ñ). A character outside that set prints as `?`, and the export says how many and which ones before downloading, with a pointer to the Fountain export. *Cost if wrong:* scripts in other alphabets need an embedded font — a dependency and about 100 kB — in a later step.
- **D6 Title page.** `project.json` gains an optional `author` string (merged like the title; a clash keeps this device's). The PDF and FDX title page shows the book title, `Written by`, and the author when set.
- **D7 A third export, plain Fountain,** joins PDF and FDX: one `.fountain` file with a standard title-page block and no YAML, readable by any Fountain tool. And **Fountain import** (`.fountain` or `.txt`) into a screenplay, split into scenes at scene headings. FDX import is not in this step.
- **D8 Trash keeps the extension:** a trashed screenplay scene is `trash/<id>.fountain`.
- **D9 Page length:** 55 lines per page, about one minute per page. The status reads `Page <n> of <m> · about <m> minutes` (`about 1 minute` for one page).
- **D10 The first view tab** reads `Script` for a screenplay and `Write` for a novel. Markdown and DOCX import are not offered inside a screenplay.

## File Structure

```
src/project/paths.ts            scene/bible/trash paths by kind            (new)
src/project/types.ts            Manifest.author
src/screenplay/fountain.ts      parse / serialise, lossless                (new)
src/screenplay/lineTypes.ts     Tab / Enter rules, capitals                (new)
src/screenplay/layout.ts        typed lines → pages                        (new)
src/screenplay/pdf.ts           minimal PDF writer                         (new)
src/screenplay/exportPdf.ts, exportFdx.ts, exportFountain.ts, importFountain.ts   (new)
src/editor/ScriptEditor.tsx     TipTap schema with the line-type nodes     (new)
src/app/ScriptHelp.tsx, LineTypePicker.tsx, PageStatus.tsx                 (new)
src/app/ProjectList.tsx         choose Novel or Screenplay
src/app/ProjectView.tsx, Inspector.tsx, ViewTabs.tsx, ImportExport.tsx
src/assistant/…                 screenplay-aware prompts and fixes
e2e/screenplay.spec.ts                                                     (new)
```

---

### Task 1: Paths by kind, and creating a screenplay

**Files:** create `src/project/paths.ts` + test; modify `src/store/projectStore.ts`, `src/sync/syncEngine.ts`, `src/io/zip.ts`, `src/app/unsavedJournal.ts`, `src/app/ProjectList.tsx`, `src/app/ViewTabs.tsx`, and their tests.

**Interfaces:**

```ts
export function scenePath(kind: ProjectKind, id: string): string;     // manuscript/<id>.md | manuscript/<id>.fountain
export function trashPathFor(path: string): string;                    // manuscript/x.fountain → trash/x.fountain; bible/x.md → trash/x.md
export function biblePath(id: string): string;
export function parsePath(path: string): { area: 'manuscript' | 'bible' | 'trash'; id: string; ext: 'md' | 'fountain' } | null;
```

- [ ] **Step 1: Failing tests** — the four functions, including junk paths → `null`; a grep test that no file under `src/` other than `paths.ts` (and tests) builds these paths from literals; store: `createProject(title, 'screenplay')` then `createScene` writes `manuscript/<id>.fountain` and `readScene`/`writeScene`/`sceneIndex`/`trash` work on it; sync engine: every Task 4 (step 2) trash and deletion scenario re-run with a screenplay project, including the two round 2 text-loss scenarios; zip export/import round trip of a screenplay; a journal entry for a `.fountain` scene is recovered. Home screen: the create form gains a choice `What are you writing?` with radio buttons `A novel` (default) and `A screenplay`; the book list shows `Screenplay` under a screenplay's title; the first view tab reads `Script` (D10).
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** Mechanical: replace literals with the helpers. A project that somehow holds both `x.md` and `x.fountain` for one id is treated as corrupt by `parsePath` callers the same way a bad manifest is (attention, no deletion).
- [ ] **Step 4:** PASS; all existing tests unmodified (constraint 4). **Commit:** `feat: screenplay projects and kind-aware file paths`.

---

### Task 2: Fountain parser and serialiser

**Files:** create `src/screenplay/fountain.ts`, `src/screenplay/fountain.test.ts`, `src/screenplay/fixtures/*.fountain`.

**Interfaces:**

```ts
export type LineType = 'scene' | 'action' | 'character' | 'parenthetical' | 'dialogue' | 'transition' | 'centred' | 'raw';
export interface ScriptLine { type: LineType; text: string; /** exact source for this line incl. forcing marks; set by parse, cleared when edited */ source?: string; }
export interface Script { lines: ScriptLine[]; /** blank-line runs and line endings needed for an exact round trip */ gaps: string[]; }
export function parseFountain(text: string): Script;
export function serialiseFountain(script: Script): string;
export function plainText(line: ScriptLine): string;   // text without forcing marks or emphasis characters
```

- [ ] **Step 1: Fetch** https://fountain.io/syntax and write the rules you will implement as comments at the top of the test file (scene heading prefixes `INT`, `EXT`, `EST`, `INT./EXT`, `INT/EXT`, `I/E`, forced `.`; character = all capitals line with a blank line before and text after, forced `@`; parenthetical; dialogue; transition = capitals ending `TO:`, forced `>`; centred `> <`; forced action `!`; the rest per D2).
- [ ] **Step 2: Failing tests** — one per rule, with the awkward cases: a capitals action line followed by a blank line is action, not a character; `(V.O.)` and `(CONT'D)` extensions stay on the character line; `>` alone vs `> text <`; a scene heading with a scene number `#12#` keeps it in `text`; two-space lines continuing dialogue; tabs and trailing spaces preserved; CRLF input; a file that is only a title-page block; an empty file. **Round trip:** every fixture, and a property test (≥2,000 generated scripts built from random typed lines, raw constructs and noise) asserts `serialise(parse(t)) === t`. **Edit rule:** replacing one line's text and serialising changes only that line; a line whose new text would be read as a different type gets the forcing mark (`.` `@` `!` `>`), and loses it when no longer needed only if the writer changed the type.
- [ ] **Step 3–4:** implement → PASS. **Commit:** `feat: lossless Fountain parser`.

---

### Task 3: Line-type rules

**Files:** create `src/screenplay/lineTypes.ts` + test.

**Interfaces:**

```ts
export const TYPE_LABELS: Record<Exclude<LineType, 'raw'>, string>;
// 'Scene heading', 'Action', 'Character', 'Parenthetical', 'Dialogue', 'Transition', 'Centred'
export function nextOnTab(type: LineType, shift: boolean): LineType;
export function nextOnEnter(type: LineType, lineIsEmpty: boolean): LineType;
export function retype(line: ScriptLine, to: LineType): ScriptLine;   // capitals per D4; adds/removes parentheses for parenthetical
```

**Rules.** Tab order: Scene heading → Action → Character → Dialogue → Parenthetical → Transition → Scene heading (Shift+Tab backwards; Centred is reachable from the picker only; Tab on a `raw` line does nothing). Enter: after Scene heading → Action; Action → Action; Character → Dialogue; Parenthetical → Dialogue; Dialogue → Action; Transition → Scene heading; Centred → Action. Enter on an **empty** Dialogue or Character line turns that line into Action instead of adding a line; Enter on an empty Action line adds nothing more than one blank.

- [ ] **Step 1: Failing tests** for every rule and for `retype` never changing letters other than case and the parentheses (property test). **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: screenplay line-type rules`.

---

### Task 4: Script editor

**Files:** create `src/editor/ScriptEditor.tsx` + test, `src/app/LineTypePicker.tsx`, `src/app/ScriptHelp.tsx`; modify `src/app/ProjectView.tsx`, `src/app/Inspector.tsx`, `src/app/app.css`.

- [ ] **Step 1: Failing tests** — a screenplay scene opens in `ScriptEditor`, a novel scene in `SceneEditor`; each line is a block node whose type is in `data-line-type`; typing calls the same `onChange(text)` contract as the prose editor with **serialised Fountain** (so journal and autosave are untouched); loading then saving without typing writes identical bytes (no revision bump, no sync churn); Tab/Shift+Tab/Enter follow Task 3; changing type keeps the caret; `Escape` then `Tab` moves focus out; the inspector shows a group labelled `Line type` with seven radio buttons reflecting and setting the current line's type; under it the help text `Tab changes the line type. Enter starts the line that usually follows. Press Escape, then Tab, to leave the script.`; a polite live region announces the new type (`Character`) on change; `raw` lines render muted with the accessible description `Kept as written`; paste of multi-line text is parsed as Fountain; undo/redo work across type changes; the scene's front-matter `title` follows the first scene heading on save (D1) and the binder updates; the inspector footer reads `Stored as a Fountain text file. Exports to PDF and Final Draft.`
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** TipTap document of one node type `line` with a `type` attribute (not seven node types — retyping is then an attribute change and cannot drop content). Layout by CSS per type, measured in `ch` in a Courier stack (`"Courier Prime", "Courier New", Courier, monospace`): action full width (61ch), character indented 22ch, parenthetical 16ch, dialogue 11ch and 35ch wide, transition right-aligned, scene heading bold, centred centred. The page column is 61ch wide and centred; at ≤760 px indents scale down proportionally and nothing scrolls sideways.
- [ ] **Step 4:** PASS. **Commit:** `feat: script editor with Tab and Enter line types`.

---

### Task 5: Layout engine and page count

**Files:** create `src/screenplay/layout.ts` + test, `src/app/PageStatus.tsx` + test; modify `src/app/ProjectView.tsx`, `src/app/TopBar.tsx`.

**Interfaces:**

```ts
export interface PlacedLine { text: string; type: LineType; col: number; bold?: boolean; runs?: { text: string; italic?: boolean; bold?: boolean; underline?: boolean }[]; }
export interface Page { number: number; lines: (PlacedLine | null)[]; }   // 55 rows; null = blank row
export function layoutScript(scripts: Script[]): { pages: Page[]; pageOfScene: number[] };
```

**Rules.** Columns (characters from the left text edge): action/scene 0, width 61; character 22; parenthetical 16, width 25; dialogue 11, width 35; transition right-aligned to column 61; centred centred in 61. One blank row before every element except dialogue/parenthetical following a character; two before a scene heading (none at the top of a page). Word wrap at spaces; a word longer than the width is broken. Page breaks: never leave a scene heading or a character name as the last line of a page; a dialogue block split across pages ends the first page with `(MORE)` at the character column and starts the next with `NAME (CONT'D)`; never leave a single line of a dialogue block alone on either side. `raw` lines take no space (D2). Each scene file starts where the previous ended (no forced page break).

- [ ] **Step 1: Failing tests** — wrapping at each width; spacing rules; each page-break rule with a script built to hit it; `pageOfScene`; an empty script is one page; 500 pages lay out in under 200 ms (performance guard, generous). Status component: `Page <n> of <m> · about <m> minutes` for the open scene's first page, `about 1 minute` singular, hidden for a novel.
- [ ] **Step 2–4:** FAIL → implement → PASS. Recompute on a debounce (≥300 ms) from the scene index, never per keystroke on the whole script: cache each scene's laid-out length by file revision. **Commit:** `feat: screenplay layout and page count`.

---

### Task 6: PDF export

**Files:** create `src/screenplay/pdf.ts`, `src/screenplay/exportPdf.ts`, tests; modify `src/app/ImportExport.tsx`.

**Interfaces:** `buildPdf(pages: PdfPage[], info: { title: string; author?: string }): Uint8Array` (generic: positioned text runs in Courier, Courier-Bold, Courier-Oblique, Courier-BoldOblique; underline as a drawn line); `exportPdf(manifest, scripts): { bytes: Uint8Array; unprintable: { char: string; count: number }[] }`.

**Page:** US Letter 612 × 792 pt; 12 pt Courier (7.2 pt per character, 12 pt per row); left text edge 108 pt (1.5 in), top of first row 72 pt from the top; page number `<n>.` right-aligned at the top right from page 2 on; a title page first (title in capitals centred a third down, then `Written by`, then the author when set) that is not numbered or counted.

- [ ] **Step 1: Failing tests** — the file starts `%PDF-1.4`, ends `%%EOF`, and every xref offset points at the byte where `n 0 obj` starts (parse the output in the test and check each one); stream `/Length` values match; `(`, `)` and `\` in text are escaped; WinAnsi characters (`å ä ö é “ ” – —`) are written as their single bytes and `/Encoding /WinAnsiEncoding` is declared; a character outside WinAnsi becomes `?` and is reported in `unprintable` (D5); page count equals `layoutScript(...).pages.length + 1`; the text of page 2 extracted in the test equals the layout's page 1 rows; `/Info` carries Title and Author; bold scene headings use Courier-Bold; emphasis runs use the right font (D3). UI: `Export` in a screenplay offers `PDF`, `Final Draft (.fdx)`, `Fountain (.fountain)` and `Book as a zip file`; when `unprintable` is not empty, a confirm dialog first: `<n> character(s) cannot be printed in the PDF's typeface and will show as "?": <list>. The Fountain export keeps them.` with buttons `Export anyway` and `Cancel`; file name is the title made safe plus `.pdf`.
- [ ] **Step 2–4:** FAIL → implement → PASS. Then open the PDF of the sample script in Chromium through Playwright (`page.goto('file://…')`, screenshot) and attach the image to the report as evidence that a real reader renders it. **Commit:** `feat: export a screenplay as PDF`.

---

### Task 7: Final Draft and Fountain export, Fountain import

**Files:** create `src/screenplay/exportFdx.ts`, `exportFountain.ts`, `importFountain.ts`, tests; modify `src/app/ImportExport.tsx`, `src/project/types.ts`, `src/project/manifest.ts`, `src/sync/mergeManifest.ts` (for `author`), `src/app/Inspector.tsx` or the book settings (an `Author` field).

**FDX shape:**

```xml
<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<FinalDraft DocumentType="Script" Template="No" Version="5">
  <Content>
    <Paragraph Type="Scene Heading"><Text>EXT. FERRY, MIDSTREAM – NIGHT</Text></Paragraph>
    <Paragraph Type="Action"><Text>…</Text></Paragraph>
    <Paragraph Type="Character"><Text>JOSS</Text></Paragraph>
    <Paragraph Type="Parenthetical"><Text>(spits over the side)</Text></Paragraph>
    <Paragraph Type="Dialogue"><Text>…</Text><Text Style="Italic">…</Text></Paragraph>
    <Paragraph Type="Transition"><Text>CUT TO:</Text></Paragraph>
  </Content>
  <TitlePage><Content>…title, "Written by", author as centred Paragraphs…</Content></TitlePage>
</FinalDraft>
```

Centred → `<Paragraph Type="Action" Alignment="Center">`. Styles: `Italic`, `Bold`, `Underline`, combined with `+`.

- [ ] **Step 1: Failing tests** — FDX: output parses with `DOMParser` as well-formed XML; one Paragraph per non-raw line with the right `Type`; `& < > "` escaped; characters XML forbids (control characters) removed; emphasis becomes styled `Text` runs and the marker characters do not appear; all Unicode kept. Fountain export: a title-page block (`Title:`, `Author:` when set), a blank line, then every scene's body in binder order joined by one blank line; no YAML; parsing the export gives the same typed lines as the scenes. Import: a Fountain file is split into scenes at each scene heading (text before the first heading becomes a first scene), the title-page block is read for the book's author when it has none and is not imported as text, each scene's body round-trips exactly; importing reports `Imported <n> scene(s).`; a file with no scene heading imports as one scene. `author`: optional in the manifest, absent when empty, merged per D6 with the clash sentence `The author's name differs on the other device. This device's is kept.`
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: Final Draft and Fountain export, Fountain import`.

---

### Task 8: The assistant in a screenplay

**Files:** modify `src/assistant/…` (context builder, the four prompts, fix application), tests.

- [ ] **Step 1: Failing tests** — for a screenplay the instructions block says it is a screenplay in Fountain and names the conventions (present tense, only what can be seen or heard, capitals for headings/characters/transitions); the stable block stays byte-identical across requests (cache); **fix-as-you-type** is offered only inside action, dialogue and parenthetical text, never changes a line's type, never touches forcing marks, capitals lines or `raw` lines, and a fix that would change the parsed type of any line is discarded; **continue** returns Fountain that is parsed and inserted as typed lines, and is refused if it does not parse into at least one non-raw line; **notes** for a screenplay include the "unfilmable line" kind (a thought or feeling stated in action) with the note text pattern `"<quote>" tells us a thought. Show it with an action?`; facts extraction and "ask" work unchanged; for a novel every existing assistant test passes unmodified.
- [ ] **Step 2–4:** FAIL → implement → PASS. Follow the step 3 plan's API rules (models, effort, structured outputs, no temperature or prefill). The user checks this once with their own key at the end of the step. **Commit:** `feat: assistant understands screenplays`.

---

### Task 9: Shared screens for a screenplay

**Files:** modify `src/app/Binder.tsx`, `src/app/Corkboard.tsx`, `src/app/PlotGrid.tsx`, `src/app/Inspector.tsx`, `src/app/TopBar.tsx`, conflict screen, tests.

- [ ] **Step 1: Failing tests** — binder rows read `<n> · <FIRST SCENE HEADING>`; the binder's section heading reads `Scenes`; corkboard cards and plot-grid rows use the heading as the title; the top bar shows pages (`12 pages`) where a novel shows words, and group totals on the corkboard read `<k> scene(s) · <p> page(s)` (eighths are not shown; a scene shorter than a page counts as `under 1 page`); the scene card hides `Word target` and keeps synopsis, status, POV and place; the conflict screen shows the two Fountain texts as plain monospace text without the YAML block, and "Keep both" makes a second `.fountain` scene; `Import a manuscript` is replaced by `Import a Fountain file` (D10).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Commit:** `feat: binder, corkboard, plot grid and conflicts for screenplays`.

---

### Task 10: End-to-end, README, screenshots

**Files:** create `e2e/screenplay.spec.ts`; modify `README.md`, `docs/screenshots/`.

- [ ] **Step 1: e2e** — (1) create a screenplay; type a scene with the keyboard only using Tab and Enter (heading, action, character, parenthetical, dialogue, transition); reload mid-typing; the text and types are intact; (2) the page status appears and grows after pasting a long scene; (3) export PDF, FDX and Fountain; assert the downloads' first bytes / XML root / text; (4) import the exported Fountain into a new screenplay and compare scene bodies byte for byte; (5) export the book as zip, open it as a new book, the scenes are `.fountain` and identical; (6) with two browser contexts and the folder provider (as step 2's two-device test), edit the same screenplay scene on both and reach the conflict screen with no text lost; (7) a novel created in the same run still opens in the prose editor with Markdown/DOCX import; (8) Escape then Tab leaves the editor; (9) 390 px wide, no sideways page scroll; (10) no request leaves the origin.
- [ ] **Step 2: README** — move "Screenplay mode" from "What's next" to "What it is"; add "Write a screenplay" under "Get going" (create one, Tab and Enter, exports, what the PDF typeface covers — D5 in plain words); screenshot `screenplay.png` at deviceScaleFactor 2 with alt text.
- [ ] **Step 3: Manual checks for the user** (list them in the report; do not claim them done): open the exported `.fdx` in Final Draft or another app that reads FDX (for example WriterDuet, Highland or Fade In) and confirm the line types; print one PDF page; try fix-as-you-type and notes in a screenplay with their own key.
- [ ] **Step 4:** full suite, typecheck, build, e2e — PASS. **Commit:** `docs: screenplay mode in the README; e2e for the script editor and exports`.

---

## Out of this plan

- Splitting or joining scene files at headings; scene numbers and revision marks in the PDF; A4 paper; `(MORE)`/`(CONT'D)` options; dual-dialogue side by side; proper rendering of notes, sections, synopses and lyrics (D2).
- FDX import; PDF import; converting a novel into a screenplay or back.
- An embedded PDF font for other alphabets (D5); a tagged, screen-reader-accessible PDF.
- Character-name autocomplete and scene-heading autocomplete.
- DOCX export for novels (step 6, with OneDrive and S3 storage).

## Self-review

- Spec §5.1: `.fountain` extension with the same front matter (Task 1, 2); one `kind` per project, script editor in place of Write (Task 1, 4). §6: Fountain line types with Tab/Enter cycling (Tasks 3, 4); page count estimate (Task 5). §7: PDF and FDX export (Tasks 6, 7).
- Beyond the spec's wording, by ruling: Fountain export and import (D7), `author` in `project.json` (D6), trash extension (D8).
- Types are defined before use: paths (1), `Script`/`ScriptLine`/`LineType` (2), rules (3), layout `Page` (5), PDF (6).
- Risk carried into the step: FDX is checked structurally only until the user opens a file in a real screenwriting app (Task 10 step 3).

## Documentation rule (added for every step)

The last task of this step also updates `docs/FEATURES.md` (move this step's row from "Planned" to "Available now", in plain words) and `docs/MANUAL.md` (a section for each new screen and action, using the exact on-screen wording, plus new rows in "If something looks wrong"), and the "Last updated" date in both. The reviewer checks every sentence in the two files against the built app.
