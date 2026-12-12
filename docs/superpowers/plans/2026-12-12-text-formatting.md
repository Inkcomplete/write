# Text Formatting (lists, strike-through, underline, buttons) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The prose editor gets bullet lists, numbered lists, strike-through and underline, with buttons for these and for bold and italic, stored as Markdown that an older build keeps byte for byte and that changes no existing book.

**Architecture:** The hand-written converter (`src/editor/markdown.ts`) learns the new grammar and exposes a flat reading, `mdToBlocks` (one block per run of non-blank lines: paragraph, picture, list item, marker line), which every reader of prose uses instead of walking `mdToDoc(...).content`. The editor adds TipTap's list, strike and underline extensions with list typing shortcuts switched off. A frozen copy of today's converter proves both directions of compatibility in seeded property tests.

**Tech Stack:** TypeScript strict, React, Vite, TipTap 3.35.1 / ProseMirror, Vitest, Playwright. New packages: `@tiptap/extension-list`, `@tiptap/extension-strike`, `@tiptap/extension-underline` (all `^3.35.1`, MIT). Nothing else new: the property tests use the seeded generators the repository already writes by hand (see `src/export/book.property.test.ts`), not a library.

**Spec:** `docs/superpowers/specs/2026-12-12-text-formatting-design.md`. Read its sections "The stored form" and "Readers" before any task; this plan does not repeat the grammar.

**Order and state between tasks:** every task leaves `npm run typecheck`, `npm run build` and the tests it names passing. The branch is merged only after Task 7: between Task 1 and Task 5 a list can be typed but is not yet in every export.

## Global Constraints

- Licence AGPL-3.0-only; the three new packages are MIT, same vendor as the TipTap packages in `package.json`. No other new dependency, runtime or dev.
- Light and dark themes through the existing CSS variables in `src/app/app.css` only; no new colour literals. Any transition respects `prefers-reduced-motion`.
- No request to another site, in the app or in tests. No real key, token or secret anywhere.
- `README.md`'s support line (under `### Support`) stays byte-identical. `docs/backstory.md` is not touched.
- `docs/MANUAL.md`: existing `##` headings are never renamed or renumbered; a new section goes at the end.
- On-screen strings are quoted exactly in documents. UK English, plain wording for buttons.
- Typing `- ` or `1. ` at the start of a paragraph never makes a list.
- A screenplay (`src/editor/ScriptEditor.tsx`) is not changed.
- The writer's text is never lost and never silently rewritten: a body read and written without an edit keeps its bytes.
- The CI machine is several times slower: a test never asserts right after an async effect; it waits for the thing itself (`findBy…`, `waitFor`, `expect.poll`, `await expect(locator)…`). No timing assertions.
- Unit tests: `npx vitest run <files>`. End-to-end: `CI=1 PW_PORT=<own port> PW_CHROMIUM_PATH=/opt/pw-browsers/chromium_headless_shell npm run e2e -- --trace off <spec>`; never `playwright install`; never kill a process you did not start.
- Commits: `git -c user.name=QAnders -c user.email=QAnders@users.noreply.github.com commit`, no trailers, first line under 72 characters.

## Review Focus

1. **A marker line left alone** (`<!-- list -->` whose items were deleted in another program or lost in a conflict choice): it shows as one line of ordinary text the writer can delete; nothing throws in the editor, Find, export or word count. Tests: Task 1 step 1, Task 2 step 1.
2. **A pasted list that breaks the rules** (five levels deep, `<ol start="5">`, two paragraphs or a picture inside one `<li>`): no word is lost, it is saved with at most three levels numbered from 1, and a reload shows what was on screen. Test: Task 3 step 1.
3. **A replace that changes what a block is** (Find and replace turns the paragraph under a list into `- …`, or empties an item): the list keeps exactly its items and the paragraph stays a paragraph. Test: Task 2 step 1.
4. **A note whose words run from one item into the next**, exported to Word with `Include open notes`: the comment covers both items' words and the file opens. Test: Task 5 step 1.
5. **A Markdown file from another program** (CRLF line ends, tab indents, `*` bullets, `1)` numbers, a list directly under a paragraph with no blank line): lists arrive as lists, nothing is joined into one paragraph. Test: Task 6 step 1.

---

### Task 1: Dependencies, the stored form, and the editor's schema

**Files:**
- Modify: `package.json`, `package-lock.json`
- Create: `src/editor/testing/markdownBeforeFormatting.ts` (frozen copy of `src/editor/markdown.ts` at `9dbce75`; only its two import paths change to `../../project/…`; header comment as in `markdownBeforePictures.ts`: "Never edit this file.")
- Modify: `src/editor/markdown.ts`
- Create: `src/editor/lists.ts`
- Modify: `src/editor/SceneEditor.tsx` (`buildExtensions`)
- Test: `src/editor/markdown.formatting.test.ts`, `src/editor/markdown.compat.property.test.ts`, `src/editor/SceneEditor.test.tsx`

**Interfaces:**
- Produces, from `src/editor/markdown.ts`:
  ```ts
  export const LIST_START = '<!-- list -->';
  export const LIST_END = '<!-- end list -->';
  export type ListLevel = 0 | 1 | 2;
  /** `number`: place in its own list, from 1. `list`: which list of the body (nested ones too), from 1 in reading order. */
  export interface ItemInfo { level: ListLevel; ordered: boolean; number: number; list: number }
  /** One per run of non-blank lines, in order. `node` is a `paragraph` or `picture` node; an item's is its paragraph. */
  export type MdBlock =
    | { kind: 'paragraph'; node: JSONContent }
    | { kind: 'picture'; node: JSONContent }
    | { kind: 'item'; node: JSONContent; item: ItemInfo }
    | { kind: 'listStart' }
    | { kind: 'listEnd' };
  export function mdToBlocks(md: string, opts?: { lenient?: boolean }): MdBlock[]; // [] for a body with no text
  export function mdToDoc(md: string, opts?: { lenient?: boolean }): JSONContent;
  export function docToMd(doc: JSONContent): string;
  /** Writes blocks as a body; `listStart` / `listEnd` entries are ignored and written where the grammar needs them. */
  export function blocksToMd(blocks: readonly MdBlock[]): string;
  /** The single line one paragraph, picture or item block is written as, by itself (an item from its `item`). */
  export function blockLine(block: Exclude<MdBlock, { kind: 'listStart' | 'listEnd' }>): string;
  /** A list's stored Markdown from inline Markdown per item; with `LIST_END` when `next` (the following block's Markdown) would read as its item. */
  export function listMd(items: readonly { level: ListLevel; ordered: boolean; md: string }[], next?: string): string;
  /** Where, in one stored paragraph line (or an item's text), the `~~`, `<u>` and `</u>` that are read as marks stand. */
  export function formatMarkers(line: string): { from: number; to: number }[];
  ```
  Document shape: `bulletList` / `orderedList` → `listItem` → `paragraph`, then any nested lists; marks `strike`, `underline` beside `bold`, `italic`. `PictureAttrs` and `escapeInline` are unchanged.
- Produces, from `src/editor/lists.ts`: `export const MAX_LEVEL = 2;` and `export const ListNodes` (the configured `BulletList`, `OrderedList`, `ListItem` extensions as an array).

- [ ] **Step 1: Write the failing converter tests** in `src/editor/markdown.formatting.test.ts`. Helpers `t`, `p`, `doc` as in `markdown.test.ts`, plus `ul(...items)`, `ol(...items)`, `li(paragraph, ...lists)`. Named cases, each asserting both `mdToDoc(md)` and `docToMd(mdToDoc(md)) === md` unless said otherwise:

  ```ts
  it('reads a marked list and writes the same bytes', …)
  // '<!-- list -->\n\n- a\n\n    - b **c**\n\n        1. d\n\n        2.\n\n-' → ul(li(p a, ul(li(p b·c, ol(li(p d), li(p))))), li(p))
  it('a list needs its marker line', …)        // '- a\n\n- b' → two paragraphs; '<!-- list -->' alone, and before 'x' → literal paragraphs
  it('ends the list at the first block that is not its next item', …)
  // after '<!-- list -->\n\n- a': each of '\n\n- ', '\n\n  - b', '\n\n        - c', '\n\n1. b', '\n\n- b\nc', '\n\n\t- b' is a paragraph; all but the two-line one (joined with a space, as today) keep their bytes
  it('numbers from 1 and in step', …)          // '<!-- list -->\n\n1. a\n\n3. b' → ol(li a), paragraph '3. b'; '<!-- list -->\n\n2. a' → two paragraphs
  it('writes the end marker only when the next block would read as an item', …)
  // doc(ul(li(p a)), p('- b')) → '<!-- list -->\n\n- a\n\n<!-- end list -->\n\n- b'; doc(ul(li(p a)), p('b')) has no end marker;
  // doc(ul(li(p a)), p(), p('- b')) keeps '- b' a paragraph after a round trip; '<!-- end list -->' anywhere else is literal text
  it('two lists one after the other each get a marker line', …)
  it('writes deeper levels at level 2 and ignores a start number', …)   // write only
  it('reads and writes strike and underline', …)
  // '~~a~~ <u>b</u>'; overlap '~~a**b~~c**'; all four 'x <u>~~***y***~~</u> z' with marks [bold, italic, strike, underline]; edge spaces written outside
  it('leaves what is not a pair literal, bytes unchanged', …)
  // each of '~~ a ~~', '~~~a~~~', 'a ~~ b', '<u> a</u>', '<U>a</U>', '*~~x*~~', '**~~x~~**', '~~a' → no strike or underline mark, same bytes
  it('lenient reading takes markers in any order', …)   // mdToDoc('**~~x~~**', { lenient: true }) → 'x' bold and struck; docToMd of it is '~~**x**~~'
  it('escapes literal markers only where they would read as marks', …)
  // docToMd(doc(p(t('~~x~~ <u>y</u>')))) === '\\~\\~x\\~\\~ \\<u>y\\</u>'; docToMd(doc(p(t('a ~ b < c ~~')))) === 'a ~ b < c ~~';
  // docToMd(doc(p(t('<!-- list -->')), p(t('- a')))) === '\\<!-- list -->\n\n- a'
  it('mdToBlocks gives one block per run of lines', …)
  // kinds of '<!-- list -->\n\n- a\n\n    1. b\n\n<!-- end list -->\n\n- c\n\n![d](images/abcdefghij12.jpg)' → listStart, item, item, listEnd, paragraph, picture;
  // items' info {level 0, ordered false, number 1, list 1} and {level 1, ordered true, number 1, list 2}; mdToBlocks('') → []
  it('blockLine, blocksToMd, listMd and formatMarkers', …)
  // blockLine(item b above) === '    1. b'; blocksToMd(mdToBlocks(md)) === md;
  // listMd([{level:0,ordered:false,md:'a'},{level:1,ordered:true,md:'b'}], '- c') === '<!-- list -->\n\n- a\n\n    1. b\n\n<!-- end list -->';
  // formatMarkers('a ~~b~~ <u>c</u> ~~') → [{2,4},{5,7},{8,11},{12,16}]; formatMarkers('~~ a ~~') → []
  ```

- [ ] **Step 2: Write the failing property tests** in `src/editor/markdown.compat.property.test.ts` (`import * as old from './testing/markdownBeforeFormatting'`; seed from `MD_SEED`, default 20261212; runs from `MD_RUNS`, default 3000; on failure print the seed, the run and the input whole).

  ```ts
  it('every body today’s converter can write is read and written back byte for byte', …)
  // bodies: old.docToMd(randomOldDoc()) and old.docToMd(old.mdToDoc(randomText())); expect(docToMd(mdToDoc(md))).toBe(md)
  it('today’s converter keeps what the new one writes, byte for byte', …)
  // randomNewDoc() without '~' and '<' in its literal text; md = docToMd(d); expect(old.docToMd(old.mdToDoc(md))).toBe(md)
  it('a new document comes back from its Markdown, and writing is stable', …)
  // md = docToMd(d); expect(docToMd(mdToDoc(md))).toBe(md); the text and marks of every character of mdToDoc(md) equal d's, edge spaces of marked runs aside
  ```
  `randomOldDoc`: 0 to 6 paragraphs or pictures; text drawn from pieces weighted towards trouble: `- `, `1. `, `2. `, `10. `, `    `, `~~`, `~`, `<u>`, `</u>`, `<`, `<!-- list -->`, `<!-- end list -->`, `*`, `_`, `\`, `#`, `![`, space, tab, letters, `é`, `日`; bold and italic at random. `randomNewDoc`: the same plus lists to three levels (both kinds, empty items) and strike and underline marks. `randomText`: the same pieces joined with `\n` and `\n\n`.

- [ ] **Step 3: Run both files.** `npx vitest run src/editor/markdown.formatting.test.ts src/editor/markdown.compat.property.test.ts` — Expected: FAIL (`mdToBlocks` is not exported; the frozen file is missing).

- [ ] **Step 4: Install the packages and freeze today's converter.**

  ```bash
  npm install @tiptap/extension-list@3.35.1 @tiptap/extension-strike@3.35.1 @tiptap/extension-underline@3.35.1
  git show 9dbce75:src/editor/markdown.ts > src/editor/testing/markdownBeforeFormatting.ts
  ```
  `package.json` must show the three at `^3.35.1`; `git diff package-lock.json` must add only these three packages and move no other. Confirm in `node_modules` that `@tiptap/extension-list` exports `BulletList`, `OrderedList`, `ListItem`, and note the strike and underline default shortcuts for Task 3.

- [ ] **Step 5: Implement the grammar in `src/editor/markdown.ts`** as the spec's "The stored form" states it. Decisions the tests do not fix:
  - `tokenise` gains a strike unit (a run of exactly two `~`) and underline units (`<u>` opens only, `</u>` closes only); pairing stays the existing toggle pass.
  - Reading check, per paragraph line that paired a strike or underline unit, unless `lenient`: let `A` be the raw writing of the marked reading and `B` the raw writing of the literal reading (strike and underline units as text); keep the marked reading only if `A === B`.
  - Writing check, per paragraph whose text holds `~~`, `<u>` or `</u>`, or that has a strike or underline mark: write raw; if reading that line back does not give each character the same marks (edge spaces of marked runs aside), write it again with every literal `~` as `\~` and every literal `<` as `\<`. Paragraphs with none of these take today's path untouched.
  - `docToMd` is `blocksToMd` of the document flattened; `mdToDoc` nests `mdToBlocks`. The rule about the empty paragraph after a closing picture stays.
  - Update the file's header comment to list what is supported.

- [ ] **Step 6: Run both files.** Expected: PASS. Also `npx vitest run src/editor/markdown.test.ts src/editor/markdown.pictures.test.ts` — PASS unchanged (if `keeps unsupported syntax literal` fails, the grammar is wrong, not the test).

- [ ] **Step 7: Write the failing editor tests** in `src/editor/SceneEditor.test.tsx`:

  ```ts
  it('opens a stored list, strike and underline, and reports no change', …)
  // body '<!-- list -->\n\n- one\n\n    1. two\n\n~~gone~~ <u>kept</u>': the DOM has ul > li > ol > li, an <s> and a <u>; onChange not called
  it('typing "- " or "1. " at the start of a paragraph stays text', …)
  // type '- one', Enter, '1. two' → onChange last called with '- one\n\n1. two'; no ul or ol in the DOM
  it('has paragraphs, pictures, lists, text, bold, italic, strike and underline in its schema', …)   // replaces the test at line 58
  ```

- [ ] **Step 8: Implement `src/editor/lists.ts` and register the extensions.** `BulletList` and `OrderedList` extended with `addInputRules() { return []; }`; `ListItem` extended with `content: 'paragraph (bulletList | orderedList)*'`. In `buildExtensions` add `...ListNodes`, `Strike`, `Underline` after `Italic`. Strike keeps TipTap's typing rule (`~~x~~`), as bold keeps `**x**`.

- [ ] **Step 9: Verify.** `npx vitest run src/editor` (the script editor's property test included) — PASS. `npm run typecheck && npm run build` — both succeed.

- [ ] **Step 10: Commit.**

  ```bash
  git add package.json package-lock.json src/editor
  git -c user.name=QAnders -c user.email=QAnders@users.noreply.github.com commit -m "Editor: lists, strike and underline in the stored text"
  ```

---

### Task 2: Everything that reads the text as words

**Files:**
- Modify: `src/notes/anchor.ts` (`plainTextOfMarkdown`), `src/search/text.ts` (`blocksOf`, `paragraphsOf`, `replaceInText`), `src/project/wordCount.ts` (`countWords`), `src/app/VersionView.tsx` (`ReadOnlyBody`, `inline`), `src/app/ConflictView.tsx` (`paragraphsOf`), `src/app/app.css`
- Test: `src/notes/anchor.test.ts`, `src/search/text.test.ts`, `src/project/wordCount.test.ts`, `src/app/VersionView.test.tsx` (new), `src/app/ConflictView.test.tsx`, `src/assistant/context.test.ts`, `src/app/unsavedJournal.test.ts`

**Interfaces:**
- Consumes: `mdToBlocks`, `blockLine`, `blocksToMd`, `mdToDoc`, `LIST_START` (Task 1).
- Produces: no new exports. `plainTextOfMarkdown(body)` is the text of every `paragraph` and `item` block joined by `\n`; `Match.paragraph` counts those blocks.

- [ ] **Step 1: Write the failing tests.** With `LIST = '<!-- list -->\n\n- alpha **beta**\n\n    1. gamma\n\n<!-- end list -->\n\n- delta ~~eps~~'`:

  ```ts
  // anchor.test.ts
  it('the plain text of a list is its items, one per line; marker lines give nothing', () =>
    expect(plainTextOfMarkdown(LIST)).toBe('alpha beta\ngamma\n- delta eps'));
  it('equals the editor’s plain text for a body with lists', …)   // build the document with the SceneEditor schema: plainTextOfDoc(doc).text === plainTextOfMarkdown(LIST)
  it('a lone marker line is one line of text', () => expect(plainTextOfMarkdown('<!-- list -->\n\nx')).toBe('<!-- list -->\nx'));
  // search/text.test.ts
  it('finds inside an item and across a mark', …)       // findInText(LIST, 'pha be') → one match, paragraph 0, from 2, to 8
  it('replaces inside an item and keeps every other byte', …)
  // replaceInText(LIST, q('gamma'), 'G').body === LIST.replace('gamma', 'G'); replacing 'alpha beta' with '' gives the item line '-'
  it('a replace that would turn the paragraph under a list into an item writes the end marker', …)
  // body '<!-- list -->\n\n- a\n\nx b', replace 'x' with '-' → '<!-- list -->\n\n- a\n\n<!-- end list -->\n\n- b'
  it('a replace that makes a literal pair escapes it', …)   // 'a ~x~~', replace 'a ' with '~' → '\\~\\~x\\~\\~'
  // wordCount.test.ts
  it('counts a list’s words, not its numbers or marker lines', () => expect(countWords(LIST)).toBe(5));
  it('counts a body without a list marker exactly as before', () => expect(countWords('1. one\n\n- two <u>three</u>')).toBe(4));
  // VersionView.test.tsx (ReadOnlyBody)
  it('shows a version’s lists, struck and underlined text', …)   // render(<ReadOnlyBody body={LIST} script={false} />): a list with listitem 'alpha beta' holding a list with 'gamma'; 'eps' inside <s>
  // ConflictView.test.tsx
  it('keeps the indent of a nested item', …)   // the side's paragraphs include '    1. gamma'
  // context.test.ts and unsavedJournal.test.ts: one case each, a body equal to LIST reaches Claude's scene text / comes back from the journal with the same bytes
  ```

- [ ] **Step 2: Run them.** `npx vitest run src/notes/anchor.test.ts src/search/text.test.ts src/project/wordCount.test.ts src/app/VersionView.test.tsx src/app/HistoryPanel.test.tsx src/app/ConflictView.test.tsx` — Expected: FAIL (the plain text has an empty line for the list; `blocksOf` throws "The text could not be read paragraph by paragraph"; the count is 9).

- [ ] **Step 3: Implement.**
  - `plainTextOfMarkdown`: from `mdToBlocks`.
  - `blocksOf`: nodes from `mdToBlocks` (the ranges already are one per run of lines); `paragraphsOf` takes `paragraph` and `item` blocks. A replaced block is written with `blockLine`. After the edits, if `mdToBlocks(result)` does not give the same kinds in the same order as before, return instead `blocksToMd` of the blocks with the changed nodes in place.
  - `countWords`: when the body does not include `LIST_START`, today's code unchanged; otherwise count `plainTextOfMarkdown`-style over `mdToBlocks` (paragraph and item text; pictures and marker lines nothing).
  - `ReadOnlyBody`: render `mdToDoc(body)` with `<ul>`, `<ol>`, `<li>`; `inline` adds `<s>` and `<u>`. List spacing in `app.css` beside the existing `.version-` rules.
  - `ConflictView.paragraphsOf`: for prose, trim the end of each paragraph and only blank lines from its start.

- [ ] **Step 4: Run the tests of step 1, plus the callers:** `npx vitest run src/notes src/search src/project/wordCount.test.ts src/app/VersionView.test.tsx src/app/HistoryPanel.test.tsx src/app/ConflictView.test.tsx src/app/FindReplace.test.tsx src/app/replaceInBook.test.tsx src/assistant/context.test.ts src/app/unsavedJournal.test.ts src/app/autosave.count.test.tsx` — PASS. `npm run typecheck && npm run build`.

- [ ] **Step 5: Commit.** `git add src && git -c user.name=QAnders -c user.email=QAnders@users.noreply.github.com commit -m "Find, notes, word count and History read lists and new marks"`

---

### Task 3: Keys in a list, and the assistant's plugins inside items

**Files:**
- Create: `src/editor/textblocks.ts`
- Modify: `src/editor/lists.ts` (add `ListKeys`), `src/editor/SceneEditor.tsx` (`LineBreaks`, `buildExtensions`), `src/editor/fixPlugin.ts` (`startOfParagraph`, the neighbours and `lastParagraph` in `check`), `src/editor/fixItems.ts` (`wordAt`), `src/editor/notesPlugin.ts` (`liveAt`, `mark`), `src/editor/continuePlugin.ts` (`mayAskAnywhere`), `src/editor/pictureNode.ts` (`insertPicture`), `src/app/app.css` (`.manuscript ul`, `ol`, `li`, `s`, `u`)
- Test: `src/editor/lists.test.tsx` (new), `src/editor/fixPlugin.test.ts`, `src/editor/notesPlugin.test.ts`, `src/editor/continuePlugin.test.ts`, `src/editor/pictureNode.test.ts`, `src/editor/noteMarksPlugin.test.ts`

**Interfaces:**
- Consumes: `ListNodes`, `MAX_LEVEL` (Task 1).
- Produces:
  ```ts
  // src/editor/textblocks.ts
  /** Every text block of the document in reading order (paragraphs, items' paragraphs, script lines), with the position before it. */
  export function textblocks(doc: PmNode): { node: PmNode; pos: number }[];
  /** The position before the innermost text block holding `pos`; `pos` itself when it is in none. */
  export function textblockStart(doc: PmNode, pos: number): number;
  // src/editor/lists.ts
  export const ListKeys: Extension; // Tab, Shift-Tab, Mod-Shift-x; default priority (below Continue's 150)
  ```

- [ ] **Step 1: Write the failing tests.**

  ```ts
  // lists.test.tsx — a SceneEditor mounted with a body, keys through the editor's view
  it('Ctrl+Shift+8 and Ctrl+Shift+7 make and unmake a list', …)          // body 'one' → onChange '<!-- list -->\n\n- one'; again → 'one'; 7 → '<!-- list -->\n\n1. one'
  it('Enter makes the next item; Enter on an empty item leaves the list; Shift+Enter does what Enter does', …)
  it('Tab and Shift+Tab move an item in and out, to three levels and no further', …)
  // caret in the second of two items: Tab → '<!-- list -->\n\n- a\n\n    - b'; at level 2 Tab changes nothing and is handled (defaultPrevented); Shift+Tab → back
  it('Tab outside a list is not handled', …)                                  // the keydown is not prevented, the body does not change
  it('Ctrl+Shift+X, Ctrl+Shift+S and Ctrl+U toggle strike and underline', …)  // selected 'one' → '~~one~~', '<u>one</u>'
  it('a pasted list that breaks the rules loses no word', …)
  // paste '<ul><li><p>a</p><p>b</p><ul><li>c<ul><li>d<ul><li>e</li></ul></li></ul></li></ul></li></ul><ol start="5"><li>f</li></ol>':
  // the plain text holds a, b, c, d, e, f in order; no stored line is indented more than 8 spaces; the numbered item is '1. f';
  // a second editor mounted with the stored body shows the same text and stores the same body
  // continuePlugin.test.ts
  it('with a suggestion on screen in a scene that holds a list, Tab accepts it', …)      // list first, a paragraph last: suggestion shown, Tab → text put in, the list unchanged
  it('is not offered while the scene ends in a list', …)                                  // askNow() is false and no request is made; suggest() does not throw
  // fixPlugin.test.ts
  it('checks an item as a paragraph and puts the fix in that item', …)                    // 'teh' in the second item: the request's paragraph text is that item's; the fix lands there
  it('the neighbours of an item are the text blocks before and after it', …)
  // notesPlugin.test.ts
  it('marks a quote inside a nested item, and no quote that runs across two items', …)
  // noteMarksPlugin.test.ts
  it('a note on words inside an item is highlighted there, and one across two items covers both', …)
  // pictureNode.test.ts
  it('with the caret in a list the picture goes after the whole list', …)                 // top-level types: bulletList, picture, paragraph
  ```

- [ ] **Step 2: Run them.** `npx vitest run src/editor/lists.test.tsx src/editor/continuePlugin.test.ts src/editor/fixPlugin.test.ts src/editor/notesPlugin.test.ts src/editor/noteMarksPlugin.test.ts src/editor/pictureNode.test.ts` — Expected: the new cases FAIL (Tab leaves the editor; the fix request is never made for an item; the picture splits the list).

- [ ] **Step 3: Implement.**
  - `ListKeys`: `Tab` returns false unless the caret is in a `listItem`; there it sinks the item when its level is below `MAX_LEVEL` and returns true either way. `Shift-Tab` likewise with lift. `Mod-Shift-x` toggles strike. Added in `buildExtensions` after `ListNodes`.
  - `LineBreaks`: `splitListItem('listItem')` first, then `splitBlock()`.
  - Paste: no paste handler of our own. The schema (`ListItem`'s content) splits extra paragraphs into items, and the writer caps the depth and numbers from 1. If a word is lost in the paste test, fix it in `lists.ts`, not in the writer.
  - `fixPlugin`: `startOfParagraph` → `textblockStart`; neighbours and `lastParagraph` from `textblocks`. `fixItems.wordAt` and `notesPlugin.liveAt`: "same paragraph" is `$a.sameParent($b)` with the parent's own start and text. `notesPlugin.mark`: texts and starts from `textblocks`.
  - `continuePlugin.mayAskAnywhere`: also false when `state.doc.lastChild` is a `bulletList` or `orderedList`.
  - `insertPicture`: when the selection's `$from` is inside a `listItem`, insert at `$from.after(1)`.
  - CSS: items have no first-line indent; nested lists indent with existing spacing variables; `s` and `u` use `currentColor`.

- [ ] **Step 4: Run step 2's files and `npx vitest run src/editor src/app/continueInBook.test.tsx src/app/fixInBook.test.tsx src/app/notesInBook.test.tsx`** — PASS. `npm run typecheck && npm run build`.

- [ ] **Step 5: Commit.** `git add src && git -c user.name=QAnders -c user.email=QAnders@users.noreply.github.com commit -m "Editor: list keys, and Claude's fixes and notes inside items"`

---

### Task 4: The six buttons

**Files:**
- Create: `src/app/FormatTools.tsx`, `src/app/FormatTools.test.tsx`, `e2e/formatting.spec.ts`
- Modify: `src/app/ProjectView.tsx` (the prose `scene-tools` span, about line 838), `src/app/BibleEditor.tsx` (both `entry-notes-bar` rows), `src/app/app.css`

**Interfaces:**
- Consumes: the editor from `SceneEditor`'s `onEditor`; `isMac` from `src/app/NotesMargin.tsx`.
- Produces:
  ```ts
  export type Format = 'bold' | 'italic' | 'underline' | 'strike' | 'bulletList' | 'orderedList';
  /** Name and tooltip of each button, e.g. `Bold (Ctrl+B)`; `Cmd` on a Mac. */
  export function formatLabels(): Record<Format, string>;
  export default function FormatTools({ editor }: { editor: Editor | null }): JSX.Element;
  ```
  Exact labels (Mac: `Cmd` for `Ctrl`): `Bold (Ctrl+B)`, `Italic (Ctrl+I)`, `Underline (Ctrl+U)`, `Strike through (Ctrl+Shift+X)`, `Bullet list (Ctrl+Shift+8)`, `Numbered list (Ctrl+Shift+7)`. Group: `role="group"`, `aria-label="Text formatting"`, class `format-tools`.

- [ ] **Step 1: Write the failing component tests** in `src/app/FormatTools.test.tsx` (a real `SceneEditor` beside `FormatTools`, wired through `onEditor`):

  ```ts
  it('shows six buttons in order, named with their shortcut, in a group named Text formatting', …)
  // getAllByRole('button') names equal the six labels above in that order; each has title === its name and aria-keyshortcuts (e.g. 'Control+B Meta+B')
  it('each button toggles its format on the selection and keeps the focus in the text', …)
  // select 'one', click Strike through → onChange '~~one~~'; document.activeElement is the text box; Bullet list → '<!-- list -->\n\n- ~~one~~'
  it('aria-pressed follows the caret', …)        // caret in bold text: Bold pressed 'true', the rest 'false'; in a numbered item: Numbered list 'true', Bullet list 'false'
  it('the buttons are disabled until there is an editor', …)
  it('says Cmd on a Mac', …)                      // with navigator.platform 'MacIntel': 'Bold (Cmd+B)'
  ```

- [ ] **Step 2: Run.** `npx vitest run src/app/FormatTools.test.tsx` — Expected: FAIL (no such module).

- [ ] **Step 3: Implement `FormatTools`** and place it after `<LookButton />` in the three rows (hold the editor in state next to the existing `onEditor` calls). `onMouseDown` prevents default so the selection stays; `onClick` runs `editor.chain().focus().toggle…().run()`; the pressed state re-renders on the editor's `transaction` event. Visible content: `B`, `I`, `U`, `S` drawn in their own style, and two inline SVG icons (`aria-hidden`) for the lists. CSS: `.format-tools` is `inline-flex` with `flex-wrap: wrap`; buttons at least 32px high like `.focus-button`; pressed state from existing accent variables; no transition, or one inside `@media (prefers-reduced-motion: no-preference)`.

- [ ] **Step 4: Run the component tests and the rows' tests.** `npx vitest run src/app/FormatTools.test.tsx src/app/ProjectView.test.tsx src/app/BibleEditor.test.tsx src/app/ProjectView.focus.test.tsx` — PASS.

- [ ] **Step 5: Write the end-to-end spec** `e2e/formatting.spec.ts` (helpers `newBook`, `addScene`, `openScene`, `waitStored`, `storedFiles` from `e2e/helpers/writing.ts`):

  ```ts
  test('a list made with the button is stored, survives a reload, and typing "- " makes none', …)
  // type 'Gods', Enter, click 'Bullet list (Ctrl+Shift+8)', type 'Aldar', Enter, Tab, 'his hammer' → stored text contains
  // '<!-- list -->\n\n- Aldar\n\n    - his hammer'; reload: listitem 'his hammer' visible; new paragraph '- said he' has no listitem
  test('the row does not overflow on a narrow screen, in both themes', …)
  // viewport 320×640: expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true); all six buttons visible
  test('the buttons are on a note page and a story bible entry, not on a screenplay', …)
  test('Tab accepts a Continue suggestion even with a list in the scene', …)   // fake Claude from e2e/helpers/fakeClaude.ts
  ```

- [ ] **Step 6: Run it.** `CI=1 PW_PORT=4181 PW_CHROMIUM_PATH=/opt/pw-browsers/chromium_headless_shell npm run e2e -- --trace off e2e/formatting.spec.ts e2e/write.spec.ts e2e/look.spec.ts` — PASS. `npm run typecheck`.

- [ ] **Step 7: Commit.** `git add src e2e && git -c user.name=QAnders -c user.email=QAnders@users.noreply.github.com commit -m "Writing tools: buttons for bold, italic, underline, strike, lists"`

---

### Task 5: Exports

**Files:**
- Modify: `src/export/manuscript.ts` (`Inline`, `Block`, `itemsOf`), `src/export/docx.ts`, `src/export/xhtml.ts`, `src/export/epub.ts` (CSS), `src/export/print.ts` (CSS), `src/export/markdown.ts` (`guardBody`, `guardInline`)
- Test: `src/export/manuscript.test.ts`, `src/export/manuscript.notes.test.ts`, `src/export/docx.test.ts`, `src/export/docx.comments.test.ts`, `src/export/xhtml.test.ts`, `src/export/epub.test.ts`, `src/export/print.test.ts`, `src/export/markdown.test.ts`; unchanged and still passing: `src/export/noPictures.snapshot.test.ts`, `src/export/book.property.test.ts`

**Interfaces:**
- Consumes: `mdToBlocks`, `ItemInfo`, `formatMarkers` (Task 1).
- Produces, in `src/export/manuscript.ts`:
  ```ts
  export type Inline = { text: string; bold?: boolean; italic?: boolean; strike?: boolean; underline?: boolean; startComments?: number[]; endComments?: number[] };
  // the 'para' block gains: list?: ItemInfo   (an item is a para with `list`, never `first`)
  ```

- [ ] **Step 1: Write the failing tests.** Scene body `S = 'Intro.\n\n<!-- list -->\n\n1. one ~~two~~\n\n    - <u>three</u>\n\n2. four\n\nAfter.'`:

  ```ts
  // manuscript.test.ts
  it('an item is a paragraph block with its list place; marker lines give nothing', …)
  // paras: 'Intro.' | 'one two' list {level 0, ordered true, number 1, list 1}, run 'two' strike | 'three' list {level 1, ordered false, number 1, list 2}, underline | 'four' {0, true, 2, 1} | 'After.' first: false
  // manuscript.notes.test.ts
  it('a note from one item into the next is one comment range over both', …)   // quote 'two\nthree': startComments on 'two', endComments on 'three'
  // docx.test.ts
  it('writes real lists: a numbering part, and numPr on each item', …)
  // the zip has word/numbering.xml, its content type and relationship; document.xml: 'one' has <w:ilvl w:val="0"/> and a numId whose abstract is decimal;
  // 'three' has <w:ilvl w:val="1"/> and a bullet numId; a second numbered list in another scene has a different numId (restarts at 1); <w:strike/> on 'two', <w:u w:val="single"/> on 'three'
  it('a book without lists has no numbering part', …)
  // xhtml.test.ts
  it('renders nested lists, s and u', …)   // '<ol><li>one <s>two</s><ul><li><u>three</u></li></ul></li><li>four</li></ol>' between the two <p>
  // epub.test.ts / print.test.ts: the chapter document holds that markup; the CSS has rules for ol, ul, li
  // markdown.test.ts
  it('writes real lists tight, without marker lines, and leaves live markers unescaped', …)
  // buildMarkdown for S → 'Intro.\n\n1. one ~~two~~\n    - <u>three</u>\n2. four\n\nAfter.\n'
  it('still escapes literal markers and a dash paragraph', …)   // body 'a ~ b <i> ~~ c\n\n- d' → 'a \\~ b \\<i> \\~\\~ c\n\n\\- d\n'
  ```

- [ ] **Step 2: Run.** `npx vitest run src/export` — Expected: the new cases FAIL (the list is missing from the blocks; `~` is escaped).

- [ ] **Step 3: Implement.**
  - `itemsOf`: from `mdToBlocks`; `at` advances over paragraphs and items exactly as `plainTextOfMarkdown` joins them.
  - `docx.ts`: a `word/numbering.xml` part only when a block has `list`: two abstract definitions of three levels (bullet; decimal `%1.`), one `w:num` for bullets, and one `w:num` per numbered `list` value with `w:startOverride` 1 on its level; a `ListParagraph` style with no first-line indent; `w:strike` and `w:u` in `run` properties.
  - `xhtml.ts` `renderChapter`: consecutive `para` blocks with `list` become nested `<ul>` / `<ol>` by `level` and `list`; `run` adds `<s>` and `<u>` (inside `<i>` and `<b>`). List CSS in `epub.ts` and `print.ts` next to the `p` rules.
  - `markdown.ts` `guardBody`: block by block over `mdToBlocks` with each block's own lines; `listStart` / `listEnd` blocks print nothing; items of one top-level list are joined by a single `\n`, as indent, marker and the guarded item text; `guardInline` skips the ranges `formatMarkers` gives. Update the file's header comment.

- [ ] **Step 4: Run** `npx vitest run src/export src/app/exportBook.test.ts src/app/wordFile.test.ts src/app/printBook.test.ts src/app/ExportDialog.test.tsx src/app/ExportDialog.epub.test.tsx` — PASS, the snapshot test untouched. `CI=1 PW_PORT=4181 PW_CHROMIUM_PATH=/opt/pw-browsers/chromium_headless_shell npm run e2e -- --trace off e2e/export.spec.ts e2e/epub.spec.ts e2e/print.spec.ts` — PASS. `npm run typecheck && npm run build`.

- [ ] **Step 5: Commit.** `git add src && git -c user.name=QAnders -c user.email=QAnders@users.noreply.github.com commit -m "Exports: lists, strike and underline in Word, e-book, print, Markdown"`

---

### Task 6: Imports

**Files:**
- Modify: `src/io/splitManuscript.ts` (`Block`, `splitManuscript`), `src/io/importDocx.ts` (`STYLE_MAP`, `inlineNodes`, `collect`), `src/io/importMarkdown.ts` (`markdownToBlocks`, `textToBlocks`)
- Test: `src/io/importDocx.test.ts`, `src/io/splitManuscript.test.ts`, `src/io/importMarkdown.test.ts` (new), `src/io/importIntoProject.test.ts`

**Interfaces:**
- Consumes: `listMd`, `ListLevel`, `mdToDoc`, `docToMd` (Task 1).
- Produces:
  ```ts
  // src/io/splitManuscript.ts
  export type Block =
    | { kind: 'h1' | 'h2' | 'break' | 'p'; text: string }
    | { kind: 'list'; items: { level: ListLevel; ordered: boolean; md: string }[] };
  // src/io/importMarkdown.ts
  export function markdownToBlocks(md: string, opts?: { lists?: boolean }): Block[]; // lists default true; textToBlocks passes false
  ```

- [ ] **Step 1: Write the failing tests.**

  ```ts
  // importDocx.test.ts (htmlToBlocks)
  it('keeps lists, with nesting and kind', …)
  // '<ul><li>a<ol><li>b</li></ol></li><li><strong>c</strong></li></ul><p>d</p>' → [{kind:'list', items:[{0,false,'a'},{1,true,'b'},{0,false,'**c**'}]}, {kind:'p', text:'d'}]
  it('keeps strike-through and underline', …)   // '<p><s>a</s> <u>b</u></p>' → '~~a~~ <u>b</u>'
  it('a fourth level arrives at the third; footnote lists are still removed', …)
  // importMarkdown.test.ts
  it('reads a block of item lines as a list', …)
  // 'Intro\n\n- a\n  - b\n- c\n\nAfter' → p, list [{0,false,'a'},{1,false,'b'},{0,false,'c'}], p
  it('reads a file from another program', …)
  // 'Intro\r\n* a\r\n\t1) b\r\n\t2) c\r\n+ d\r\n\r\nAfter' → p 'Intro', list [{0,false,'a'},{1,true,'b'},{1,true,'c'},{0,false,'d'}], p 'After'
  it('a lone "- x" paragraph and items with blank lines between stay paragraphs', …)   // '- a\n\n- b' → two p
  it('rewrites a paragraph with markers through the lenient reader, and passes every other through', …)
  // '**~~x~~** _y_' → p '~~**x**~~ *y*'; '_y_' → p '_y_'
  it('a .txt file never makes a list', …)        // textToBlocks('- a\n- b\n\nc') → p '- a - b', p 'c'
  // splitManuscript.test.ts
  it('a list becomes its stored form, with the end marker before a dash paragraph', …)
  // blocks [list [{0,false,'a'}], p '- b'] → body '<!-- list -->\n\n- a\n\n<!-- end list -->\n\n- b'
  ```

- [ ] **Step 2: Run.** `npx vitest run src/io` — Expected: the new cases FAIL (lists arrive as `p` blocks; `importMarkdown.test.ts` has nothing to import).

- [ ] **Step 3: Implement.** `collect`: a `ul` or `ol` becomes one `list` block (each `li`'s own inline content, then its child lists one level deeper, capped at 2; an `li` with several `<p>` gives one item per `<p>`). `STYLE_MAP` adds `'u => u'`; `inlineNodes` carries `s`, `strike`, `del` and `u` as marks. `markdownToBlocks`: before joining a block's lines, if `lists` and the block has two or more lines that are all item lines, emit a `list` (a list may also start on the line after a paragraph's last line when that line and the next are item lines). A `p` whose text holds `~~`, `<u>` or `</u>` is stored as `docToMd(mdToDoc(text, { lenient: true }))`. `splitManuscript`: a `list` contributes `listMd(items, next p's text)`.

- [ ] **Step 4: Run** `npx vitest run src/io src/app/ImportExport.test.tsx` — PASS. `npm run typecheck && npm run build`.

- [ ] **Step 5: Commit.** `git add src && git -c user.name=QAnders -c user.email=QAnders@users.noreply.github.com commit -m "Import: keep lists, strike-through and underline"`

---

### Task 7: Documents, the journey, and the whole suite

**Files:**
- Create: `docs/superpowers/decisions/2026-12-12-text-formatting.md`
- Modify: `docs/MANUAL.md`, `docs/FEATURES.md`, `README.md`, `docs/manual-checks.md`, `e2e/formatting.spec.ts`, `e2e/manual.spec.ts` only if it lists section numbers

**Interfaces:** Consumes everything above; produces documents only.

- [ ] **Step 1: Add the journey to `e2e/formatting.spec.ts`.**

  ```ts
  test('a world-building page: import, edit, find, history, export', …)
  // import a .md with a nested list and '~~old name~~' into a book → the scene shows listitems and struck text;
  // Find and replace 'hammer' → 'anvil' (Replace all) → the item reads 'his anvil', stored list lines otherwise unchanged;
  // History: the earlier version shows the list with 'his hammer'; Markdown export download contains '- Aldar\n    - his anvil'
  ```

- [ ] **Step 2: Run it.** `CI=1 PW_PORT=4181 PW_CHROMIUM_PATH=/opt/pw-browsers/chromium_headless_shell npm run e2e -- --trace off e2e/formatting.spec.ts` — PASS (it exercises Tasks 1 to 6 together; a failure here is fixed in the task that owns the code, with a unit test first).

- [ ] **Step 3: Write the documents.**
  - `docs/MANUAL.md`: new last section `## 54. Lists, strike-through and underline` (the six buttons by their exact names; shortcuts; Tab and Shift+Tab; "Typing a dash and a space does not start a list: use the button."; how a list looks in the stored file and on a device not yet updated; what each export does). In section 2, after the bold and italic sentence, one sentence pointing to section 54. In section 50's table, rows for `Ctrl+U`, `Ctrl+Shift+X`, `Ctrl+Shift+8` / `Ctrl+Shift+7`, and `Tab` / `Shift+Tab` "In a list: makes a sub-item / brings it back out", Section 54. No existing heading changes.
  - `docs/FEATURES.md` line 12: "with bold, italic, underline, strike-through, bullet lists and numbered lists".
  - `README.md` import paragraph: "Inside a scene paragraphs, lists, bold, italic, underline and strike-through are kept." Nothing else in the file changes; check `git diff README.md` shows that one line.
  - `docs/superpowers/decisions/2026-12-12-text-formatting.md`, in the shape of `2026-12-09-sign-out-in-this-tab.md` (What was asked, What it does, What it does not do), then one entry per ruling with **its cost if wrong**: the marker line and one block per item (cost: files less tidy; a hand-edited file needs the marker); paired `~~x~~` / `<u>x</u>` in old text now show as formatting (cost: tildes someone wanted to see are hidden until they unformat); typing `- ` makes no list (cost: Markdown habits do not work); escapes dropped by an older build (cost: literal `~~x~~` typed now becomes struck after an edit on a stale device); Continue not offered at the end of a list; Tab kept in the text inside a list (cost: keyboard users leave with Shift+Tab out of the list first); Markdown import reads only tight blocks of two or more items; three levels; numbering always from 1; the conflict view shows stored Markdown.
  - `docs/manual-checks.md`: a new numbered section at the end, and "Last updated" changed: open the exported Word file in Word and in LibreOffice (lists are real, numbering restarts per list, strike and underline show); the e-book in one reader app; print preview with a list across a page break and the bullet glyph in each of the book faces; `Ctrl+Shift+7` / `Ctrl+Shift+8` on a keyboard layout where digits need Shift (French, Czech) and what to do if they fail (the buttons); VoiceOver or NVDA reading the pressed state; typing in a scene with a list of several hundred items on a phone; a real stale tab: edit a scene with a list on a device that has not yet updated and confirm the list is intact after sync.

- [ ] **Step 4: Run everything once.** `npm run typecheck && npm run build && npm test` — PASS (the sync tests take about five minutes). `CI=1 PW_PORT=4181 PW_CHROMIUM_PATH=/opt/pw-browsers/chromium_headless_shell npm run e2e -- --trace off` — PASS. `git status` clean apart from the files of this step.

- [ ] **Step 5: Commit.** `git add docs README.md e2e && git -c user.name=QAnders -c user.email=QAnders@users.noreply.github.com commit -m "Docs: lists, strike-through and underline; decisions and checks"`
