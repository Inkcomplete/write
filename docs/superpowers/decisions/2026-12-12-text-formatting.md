# Lists, strike-through and underline (2026-12-12)

## What was asked

The owner: "Yes, add lists and strikethrough, can we add italic, bold and underline too at the same time?" They are importing a world-building document full of bullet lists and struck-through text, and the prose editor had neither. Bold and italic existed, but only by keyboard. Design: `docs/superpowers/specs/2026-12-12-text-formatting-design.md`; plan: `docs/superpowers/plans/2026-12-12-text-formatting.md`.

## What it does

- The prose editor (scenes, sketchpads, story bible entries) has bullet lists and numbered lists, at most three levels, and strike-through and underline (`src/editor/lists.ts`, `src/editor/SceneEditor.tsx`; TipTap's `@tiptap/extension-list`, `-strike` and `-underline` 3.35.1, MIT).
- Six buttons in a group called "Text formatting" after **Aa**: `Bold (Ctrl+B)`, `Italic (Ctrl+I)`, `Underline (Ctrl+U)`, `Strike through (Ctrl+Shift+X)`, `Bullet list (Ctrl+Shift+8)`, `Numbered list (Ctrl+Shift+7)` (`Cmd` on a Mac; `src/app/FormatTools.tsx`). Each shows its pressed state, never takes the focus or the selection from the text, and is greyed out when it cannot act.
- The stored text stays Markdown: a list is a line `<!-- list -->` and one block per item (`- x`, `1. x`, sub-items indented four spaces); strike is `~~x~~`, underline `<u>x</u>`. An older build keeps every byte, and no existing book changes a byte by being opened and saved (`src/editor/markdown.ts`, proved against the frozen `src/editor/testing/markdownBeforeFormatting.ts` in seeded property tests).
- Every reader of prose understands it: Find and replace, notes, word count, History, the pinned panel, Claude's fixes and notes, pictures, focus mode, the Word, e-book, print and Markdown exports, shared copies, and the Word and Markdown imports.
- Documents: `docs/MANUAL.md` section 54 (and one sentence each in sections 4, 6, 24's table, 37 and 50's table), `docs/FEATURES.md`, one sentence in `README.md`, checks in `docs/manual-checks.md` section 20.

## What it does not do

- No headings, block quotes, links, tables, colours, alignment or checklists. Nothing changes in a screenplay.
- Typing `- ` or `1. ` never starts a list, and paragraphs that already begin with a typed `- ` are not turned into items with the dash removed.
- No list numbered from anything but 1, and no fourth level.
- The conflict view does not show lists as lists: it shows the stored Markdown.

## Rulings from the design and the plan (cost if wrong)

- **A marker line and one block per item.** A list is `<!-- list -->` then one block per item, with a blank line between items; `<!-- end list -->` only where the next paragraph would read as another item. An older build joins tight lines, so the tight form cannot be stored. Cost if wrong: the files are less tidy (a blank line between items, a comment line per list), and a list written by hand in a text editor needs the marker line to be read as a list.
- **Paired `~~x~~` and `<u>x</u>` in old text now show as formatting.** The bytes do not change; lone or crossed markers open as before. Cost if wrong: a writer who typed `~~x~~` to see the tildes sees struck text, and the tildes stay hidden until they select the words and take the strike off.
- **Typing `- ` makes no list.** A dash paragraph is dialogue in several languages. Cost if wrong: Markdown habits do not work; the writer uses the button.
- **The escapes an older build drops.** Literal `~~x~~` or `<u>x</u>` that is not formatting is written with backslashes (`\~\~x\~\~`); an older build drops them when it saves an edit to that scene. Cost if wrong: literal `~~x~~` typed now becomes struck after an edit on a device not yet updated. It needs both a literal tilde pair and an edit on a stale device; no word is lost.
- **Continue is not offered at the end of a list**, as at the end of a picture. Cost if wrong: a writer ending a scene in a list gets no suggestion until they write a paragraph after it.
- **Tab is kept in the text inside a list.** At the third level, or on a list's first item, Tab does nothing but stays in the text; Shift+Tab lifts. Cost if wrong: keyboard users cannot Tab out of the text from inside a list; they first move to a paragraph outside it (or Shift+Tab the item out of the list).
- **Markdown import reads only tight blocks of two or more items.** A lone `- x`, and items with blank lines between them, stay paragraphs. Cost if wrong: a loose list, or a list of one item, in a Markdown file arrives as dash paragraphs; no word is lost.
- **Three levels at most.** Deeper pasted or imported lists are brought up to the third level in reading order. Cost if wrong: a deeply nested outline loses its deeper indents (never its words).
- **Numbering always from 1.** `<ol start="5">` and Word lists starting elsewhere count from 1. Cost if wrong: a list meant to start at 5 shows 1; the writer types the number into the text if it matters.
- **The conflict view shows stored Markdown**, with a paragraph's leading spaces kept so nested items show their indent. Cost if wrong: two versions of a list are compared as `- item` lines, not drawn as lists; readable, not pretty.

## Rulings made while building (from the ledger)

- **Two lists of one kind side by side inside one item are joined (Task 1 review, I2).** The stored form cannot tell `li(p, ul, ul)` apart from one list, so the editor joins neighbouring same-kind lists inside an item (`ListShape`). Cost if wrong: a writer who wanted two separate numbered sub-lists in one item gets one list; no word lost.
- **At the top level they are not joined (revised ruling, supersedes the Task 3 behaviour of joining there too).** The stored form keeps two top-level lists apart (each has its own `<!-- list -->`), and joining would renumber a writer's two separate numbered lists. Cost if wrong: two adjacent top-level lists look like one list with a slightly wider gap. To be told to the owner.
- **The Markdown export keeps `<!-- end list -->` between two same-kind lists that meet, and writes an empty item `- &nbsp;`**, against the design's "no marker lines". An HTML comment is invisible in every Markdown reader and keeps the two lists apart; the import drops or reads both. Cost if wrong: another tool shows a stray comment or a no-break space in the source only.
- **A one-item list exported to Markdown and imported again comes back as the paragraph `- a`** (the design's lone-item rule kept; pinned by a test). The exception is right after `<!-- end list -->`, where it is a list. Cost if wrong: a one-item list loses its list form on that round trip. Said in the manual.

## Decisions by the implementers (cost if wrong)

### Task 1: the stored form and the schema

- `src/export/markdown.test.ts` was pinned to the frozen converter until Task 5 carried the marks (Task 5 removed the pin). Cost: none left.
- The SceneEditor paste test now expects pasted `<u>` and `<ul><li>` to be kept. Cost: none; Task 3 refined paste.
- `listMd(items, next)` skips literal end-marker blocks at the start of `next`, as the reader does. Cost: none known.
- A paragraph `- b⏎c` after a list is written back with an end marker, as joined it would read as the next item. Cost: those bytes change on the first save, no word lost.
- Item paragraphs other than the first, or a picture inside an item (only reachable through JSON), are written as further items or a picture after the item. Cost: the shape changes, no word lost.

### Task 2: everything that reads the text as words

- **The pinned panel renders lists** (`PinnedPanels.EntryText`), though not in the brief: before, a pinned entry lost every word of its lists from the screen. Cost: one small commit to revert.
- **`countWordsSent` (Claude's word estimate)** counts a context with `<!-- list -->` on its plain text. Cost: an estimate changes slightly.
- **Find and replace's "same kinds" check** compares block kinds only, after taking out paragraphs written empty. When it falls back to writing the whole body, other paragraphs may change their bytes (`_x_` to `*x*`, multi-line paragraphs joined), as the design allows. Cost: bytes, not words, change in that rare case.
- **The flaky Continue test fixed** (a real race: the second scripted answer arrived early under load). Cost: none; marked in the ledger for cherry-picking to main.

### Task 3: keys, paste, and the assistant inside items

- **Plain-text paste of `1. a` lines stays paragraphs** (TipTap's plain-text paste plugin is switched off). Cost if wrong: a writer pasting a numbered list as plain text gets paragraphs and presses the button.
- **Strike shortcut `Ctrl/Cmd+Shift+X`**, and TipTap's `Ctrl+Shift+S` still strikes. Cost: in Firefox `Ctrl+Shift+S` is also the browser's screenshot key; the documented shortcut is `Ctrl+Shift+X`.
- **`ListNodes` grew to five entries** (`ListBackspace`, TipTap's own `ListKeymap` without its Tab; `ListShape`). Backspace at the start of an item lifts it one level; in a paragraph straight after a list it joins the last item. Cost: none known.
- **A pasted `<li>` with two paragraphs nests the second as a sub-item** (ProseMirror's parser), while the Word import gives two items. No paste handler of our own was added. Cost if wrong: a pasted item with two paragraphs nests one level deeper than expected. Said in the manual.
- **Strike or underline over a trailing space**: the space falls outside the mark after a reload (the existing edge-space rule, as for bold). Cost: a struck space is not kept.
- **Typo-fix neighbours skip pictures** (`textblocks`), so a fix request may carry the paragraph beyond a picture. Cost: at most one more excerpt sent to Claude.
- **Word count without a cache**: about 3.7 ms for a 10,668-word scene with lists. Cost if CI is much slower: a cache per draft in `DraftWords` is the next step.

### Task 4: the six buttons

- **Pressed state for lists is the nearest list around the caret.** In a numbered list inside a bullet item, only Numbered list is pressed. Cost if wrong: both would be pressed.
- **Narrow-screen pane toggles wrap two by two** (Binder, Scene card, Assistant, History; at 400 px or less, raised from 360 after review), outside the brief: they already overflowed a 320 px screen. Cost if unwanted: they take two rows on a narrow phone, and any screenshot of that bar is out of date.
- **A numbered list started on the line right under a numbered list continues it** (TipTap's `joinListBackwards`). Cost if wrong: the writer who wanted a new list at 1 leaves a paragraph between; to change it, turn off TipTap's backward join for top-level lists. Said in the manual.
- **Two top-level lists that meet get a wider gap** (`calc(var(--gap) * 1.5)`) so they read as two. Cost: a little more space.

### Task 5: exports

- **An empty item in Markdown is `- &nbsp;`; same-kind lists that meet are kept apart by `<!-- end list -->`** (see the ruling above).
- **Strike that GFM would not read as `~~` is written `<s>…</s>`**, and the Markdown importer reads `<s>`. Cost: an HTML tag where `~~` was expected.
- **The paragraph after a list is unindented** in Word, the e-book and print, like the first paragraph of a scene. Cost: a style choice.
- **Empty list items are kept in every export**; blank paragraphs are still dropped. Cost: an empty bullet prints.
- **The list buttons over a selection of several blocks**: a new list joins an adjacent same-kind list also in the selection; turning a nested item off lifts it all the way to a paragraph; empty paragraphs in a mixed selection are left alone unless one is the only block. Cost: small differences from a word processor.
- **A button is greyed out when `editor.can()` says it cannot act** (for example the list buttons on a picture alone). Cost: none known.
- Parked: a fixPlugin test for de-duplicating touched paragraphs passes without the fix (it guards the behaviour, not the bug); overlapping marks show stars in other Markdown readers.

### Task 6: imports

- **A non-item line inside a Markdown list joins the item before it**, as a CommonMark reader does. Cost: such a block would otherwise stay one paragraph.
- **A Markdown list starts at the first pair of item lines in a run** (the first may wrap; see the review fixes below); the lines before it are a paragraph. Cost: an odd file splits differently from a Markdown reader.
- **Both marker lines are dropped wherever they start a block in a Markdown file.** Cost: a writer's literal `<!-- list -->` text in a .md file is lost; a Markdown reader would not have shown it either.
- **A single item line after `<!-- end list -->` is a list.** Cost: none known.
- **An empty Word `<li>` gives no item**, as empty Word paragraphs are dropped. Cost: an empty bullet in Word disappears on import.
- **An item of only white space (U+2029) is exported `&nbsp;` plus its text**, and read back. Cost: a reader shows a no-break space.
- **A Word paragraph that is exactly `<!-- list -->` is stored escaped** (`\<!-- list -->`), so it can never start a list. Cost: none.
- **Each `<p>` inside a Word `<li>` is its own item at the same level** (the paste nests it; see Task 3).
- The `HEADING` regex and the `trim()` at line ends, left by Task 6, were fixed in the review fixes below.

### Task 6 review fixes (made in Task 7)

- **A numbered line in a Markdown file is a list item only when the numbers count 1, 2, 3 in order within its level** (each sub-list from 1; no leading zero). Any other numbering (`1984. That year`, `5. five`) stays ordinary text with every character; out of step inside a list, it goes on the text of the item before it. Before, `In⏎1984. That year⏎2001. Another` lost "1984" and "2001". Cost if wrong: a Markdown list that starts at 5 (or skips a number) arrives as paragraphs, words and numbers intact.
- **A list's first item may wrap** onto lines indented past its marker (`- a⏎  continued⏎- b` is a list). Cost: none known; a lone `- x` and items with blank lines between them still stay paragraphs.
- **A `.txt` file keeps a line `<!-- list -->` or `<!-- end list -->` as text**, as before this branch; only a Markdown file drops them. Cost: none.
- **A heading holding U+2028 stays a heading**, and only spaces and tabs are trimmed from line ends, so U+2028/U+2029 there (and a paragraph of only U+2029) survive the Markdown export and import byte for byte. Cost: none known.
- **Word list items are stored as the editor writes an item** (a leading `#`, `- `, `1.` or `>` is not escaped inside an item), so the first save rewrites nothing. Cost: none.
- Left as they are, and said in the manual: a code fence or a table in a Markdown file is read as plain paragraphs and lists (no word lost); text around a table inside a Word list item may run together (older behaviour).

### Task 7: documents and the journey

- **The sentence pointing to section 54 is in section 4 ("Writing")**, where the bold and italic sentence is; the plan said section 2. The shortcut table's existing "2" for bold and italic was left as it was.
- **Sections 6, 24 (the entry table), 37 and `docs/FEATURES.md`'s date** were brought up to date in one phrase each, beyond the plan's list, because they said "bold and italic" only.
- **The journey test** (`e2e/formatting.spec.ts`, "a world-building page") passed on its first run; it found no defect.

## Known limits, for the owner

- The Word numbering for a numbered list inside a numbered list was checked in LibreOffice only (`docs/manual-checks.md` section 20).
- `Ctrl+Shift+7` and `Ctrl+Shift+8` may not work on keyboard layouts where the digits need Shift; the buttons always do (manual-checks section 20).
- A device not yet updated shows lists as `- ` paragraphs under `<!-- list -->` and keeps them; checked by test against the frozen converter, not yet with a real stale tab (manual-checks section 20).
