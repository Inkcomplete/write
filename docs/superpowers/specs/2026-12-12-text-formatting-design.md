# Text formatting: lists, strike-through, underline, and buttons (design)

12 December 2026. Branch `claude/text-formatting`. Plan: `docs/superpowers/plans/2026-12-12-text-formatting.md`.

## Intent

The owner: "Yes, add lists and strikethrough, can we add italic, bold and underline too at the same time?" They are importing a world-building document full of bullet lists and struck-through text, and the prose editor has neither. Bold and italic exist but only by keyboard.

## Goals

1. Bullet lists, numbered lists (three levels at most), strike-through and underline in the prose editor (`src/editor/SceneEditor.tsx`: scenes, note pages, story bible entries).
2. Six buttons in the writing tools row: bold, italic, underline, strike-through, bullet list, numbered list.
3. The stored text stays Markdown a person can read, an older build keeps it byte for byte, and no existing book changes a byte by being opened and saved.
4. Everything that reads prose understands the new formatting (the table under "Readers").

## Non-goals

Headings, block quotes, links, tables, colours, alignment, checklists, anything in screenplays (`ScriptEditor`, and a screenplay's note pages, which use it). No list is made by typing `- ` or `1. `. No new dependency other than TipTap's own list, strike and underline extensions. Turning paragraphs that already begin with a typed `- ` into items with the dash removed is not built: the button makes them items and keeps their text as it is.

## What today's build does (measured on `main` at 9dbce75, `src/editor/markdown.ts`)

`docToMd(mdToDoc(x))` on today's converter:

| Stored text | Comes back as | Why |
|---|---|---|
| `- x`, `1. x`, `~~x~~`, `<u>x</u>`, `+ x`, `1) x`, `    - x`, `<!-- list -->` | the same bytes | all literal text; a paragraph's leading spaces are kept (`paragraphFromLines` strips them only from the second line on) |
| `~~*x*~~ <u>**b**</u>`, `~~a**b~~c**` | the same bytes | the stars are marks, the rest literal |
| `- a⏎- b` (no blank line between) | `- a - b` | lines of one paragraph are joined with a space (`paragraphFromLines`) |
| `- a⏎  - b⏎- c` | `- a - b - c` | same, and the indent goes |
| `- a⏎⏎- b` (a blank line between) | the same bytes | two paragraphs |
| `\- x`, `1\. x`, `\~\~x\~\~`, `\<u>x` | `- x`, `1. x`, `~~x~~`, `<u>x` | a backslash before punctuation is read as the character (`tokenise`), and only `\`, `*`, `_` and a leading `#` are escaped again (`escapeText`) |

Two consequences decide the design:

- **An older build flattens a tight list** (item lines with no blank line between them) the first time the writer edits that scene in it, and syncs the damage. So the tight form that was suggested for telling a list from old paragraphs cannot be the stored form.
- **Anything the older build keeps unchanged is something it could have written itself.** There is no byte sequence that both survives an older build and could never be in an old book. A list therefore needs a marker that old books hold only in theory, and `~~x~~` / `<u>x</u>` cannot be told from the same characters typed long ago (see "Where the rulings collide").

## The stored form

A body is, as today, blocks separated by blank lines; a block of several lines is one paragraph with its lines joined (unchanged). New:

```
<!-- list -->

- Aldar, the smith

    - his hammer, **Dawn**

    - his debts

- Brea

<!-- list -->

1. First

2. Second
```

**Lists.** `LIST_START` is the line `<!-- list -->`, `LIST_END` the line `<!-- end list -->`.

- A list is a `LIST_START` block followed by one or more item blocks. Every top-level list has its own `LIST_START`. Every item is a block of its own (a blank line between items: a "loose" list to a Markdown reader, and one paragraph per item to an older build).
- An item block is exactly one line: `4 × level` spaces (level 0, 1 or 2; no tabs), then `- ` or `N. `, then the item's text as inline Markdown (not blank; spaces at its start or end are kept as text). An empty item is the bare marker, `-` or `N.`, with nothing after it.
- `N` is the item's place in its own list, counted from 1, no leading zero. A list always starts at 1.
- The first item is at level 0. An item may be one level deeper than the item before it, the same level, or any shallower level. A deeper item starts a list inside the item before it.
- At level 1 or 2 a change of marker kind starts a second list inside the same parent item. At level 0 it does not: the list ends there.
- The list ends before the first block that is not its next item by these rules (wrong indent, wrong number, a two-line block, a picture, `- ` with nothing after it, another `LIST_START`, ordinary text). That block is read as what it would be anywhere else. A `LIST_START` not followed by a valid first item is an ordinary paragraph of literal text.
- `LIST_END` is written after a list only when the next non-empty block would otherwise be read as the list's next item (a paragraph beginning `- `, a typed `3. ` that happens to fit), or is itself a `LIST_END` that would be taken for one. It is read as the end marker only in that position; anywhere else it is literal text. This is what keeps a line of dash dialogue directly under a list a paragraph.
- Inside an item `#` is not escaped (it cannot start a heading there for the older build's writer either), so the older build writes the line back unchanged.
- In the editor an item holds one paragraph and then any lists inside it. Deeper nesting that arrives by paste is written at level 2; a pasted `start="5"` is written from 1.

**Strike-through and underline.** `~~text~~` and `<u>text</u>`, lowercase, anywhere inline text is read (paragraphs and items).

- A run of exactly two unescaped `~` is a strike marker, with the rule `**` has today: it opens only before a character that is not a space and closes only after one. `<u>` opens before a non-space, `</u>` closes after one. Markers pair as the stars do (a toggle per mark, so marks may overlap: `~~a**b~~c**`); an unpaired marker is literal text.
- The writer puts markers in one order: closing stars, `~~`, `</u>`; then opening `<u>`, `~~`, stars. As for bold today, spaces at the edge of a marked run are written outside the markers.
- **Reading check.** The markers of a paragraph are read as marks only if writing the paragraph back gives the same line as writing back the literal reading (today's reading) of it. Otherwise that paragraph is read exactly as today. So `*~~x*~~` or `**~~x~~**`, which the writer would order differently, stay literal and keep their bytes. The Markdown importer skips this check (`lenient`), because a file from elsewhere has no bytes to keep.
- **Writing check, and the only escapes this design adds.** Literal `~` and `<` are written as they are, as today. Only when a paragraph written that way would be read back with different marks (the writer has literal text such as `~~x~~` or `<u>x</u>` that is not struck or underlined: pasted as plain text, or left after undoing the typing shortcut) is that one paragraph written with every literal `~` as `\~` and every literal `<` as `\<`. Likewise a paragraph that is exactly `<!-- list -->` and would start a list is written `\<!-- list -->`. A backslash before punctuation shows as the bare character in every Markdown reader. **This never happens to a paragraph the writer has not changed**: a paragraph read from a file is written back to the bytes it was read from.

**Compatibility, as properties** (tested against a frozen copy of today's converter, as `markdownBeforePictures.ts` did for pictures):

1. For every document today's converter can write, `docToMd(mdToDoc(md)) === md`.
2. For every document the new editor can hold whose literal text has no `~` and no `<`, today's converter gives the new converter's output back byte for byte. (With them, the older build drops the backslashes above when it saves an edit to that scene, and the text then reads as formatting. That is the one remaining gap; it needs a literal `~~x~~` typed in the new build and an edit in an old one.)
3. `mdToDoc(docToMd(doc))` is the document again (after the existing clean-up of edge spaces), and writing is stable.

### Where the rulings collide

- **Ruling 4 (the older build keeps lists unchanged) against the tight form suggested in ruling 3.** Measured above: the older build joins tight lines. Chosen: items as separate blocks under a marker line. Cost: a blank line between items and one comment line per list in the file.
- **Ruling 3 (old text containing `~~` or `<u>` opens exactly as before) against ruling 4 (strike is stored as `~~x~~`, underline as `<u>x</u>`, unchanged by the older build).** The same bytes cannot be both. Chosen: an old paragraph holding a properly paired `~~x~~` or `<u>x</u>` now shows as struck or underlined text; its bytes do not change. Whoever typed those characters wanted that formatting, and the owner's pasted document is the likely example. Everything else containing `~` or `<u` (lone markers, `~~ x ~~`, `~~~`, crossed markers) opens as before. Cost if wrong: a writer who typed `~~x~~` to show the tildes sees struck text; they select it and press the strike button, and the tildes do not come back by themselves.
- A dash paragraph is prose in several languages, so lists get the explicit marker; a tilde pair is not prose, so it does not.

## What the writer sees

- The row above the text: `Aa`, then six buttons, then `Insert picture`, `Add a note`, `Focus`. On scenes, note pages and story bible entries; not on screenplays. Names and tooltips (the same string; `Cmd` for `Ctrl` on a Mac): `Bold (Ctrl+B)`, `Italic (Ctrl+I)`, `Underline (Ctrl+U)`, `Strike through (Ctrl+Shift+X)`, `Bullet list (Ctrl+Shift+8)`, `Numbered list (Ctrl+Shift+7)`. Each is a toggle with `aria-pressed`, shows what the caret is in, and never takes the focus or the selection from the text. The six sit in a group named `Text formatting`. On a narrow screen the row wraps; nothing scrolls sideways.
- Shortcuts: those above; TipTap's own `Ctrl+Shift+S` also strikes.
- Typing `- ` or `1. ` at the start of a paragraph stays text. Typing `~~word~~` strikes, as typing `**word**` bolds today.
- In a list: Enter makes the next item, Enter on an empty item leaves the list, Shift+Enter does what Enter does. Tab makes the item a sub-item and Shift+Tab brings it back out; at the third level, or on a list's first item, Tab does nothing but stays in the text. Outside a list Tab is untouched. A Continue suggestion on screen takes Tab first, as today.
- Pasted lists, struck and underlined text from a web page or Word keep their formatting.
- An older build shows a list as paragraphs `- item` under a line `<!-- list -->`, and keeps them.

## Readers

| Reader | Behaviour |
|---|---|
| Autosave, unsaved-text journal, sync | Carry the body as a string; no change. Sync never merges two bodies (`src/sync/mergeScene.ts` merges marks only when the bodies are equal). |
| Conflict view | Compares and shows the stored Markdown, as it shows `**` today: a list shows as its `- item` lines. One change: a paragraph's leading spaces are kept, so nested items show their indent. |
| Plain text, note anchors, Find and replace | The plain text is every paragraph and every item, joined by a line break; marker lines give nothing. Anchors and matches work inside items and across marks, never across two items. Replace rewrites only the block it changes; if that would change how the blocks around it read, the whole body is written again by the writer, which adds the end marker or escape. |
| Word count | Items count their words; a list number and the marker lines do not. Bodies without `<!-- list -->` are counted exactly as today. |
| History | The read-only view shows lists, struck and underlined text. The comparison is of words, as today: a change of formatting alone shows no difference. |
| Claude | What is sent is the Markdown as stored, marker lines included (`pictureTextForClaude` passes them through). Typo fixes treat each item as a paragraph. Claude's notes and the writer's notes anchor inside items. Continue is not offered while the scene ends in a list, as it is not when it ends in a picture. |
| Pictures | A picture is never inside an item: with the caret in a list, `Insert picture` puts it after the whole list. |
| Focus mode | The block that stays bright is the whole list the caret is in. |
| Word export | Real Word lists (a numbering part; each numbered list restarts at 1), strike and underline on runs. Open notes exported as comments work on items. |
| E-book and printed book | `<ul>`, `<ol>`, `<li>`, `<s>`, `<u>`. |
| Markdown export | Real lists written tight (`- a⏎    - b`), no marker lines; `~~` and `<u>` that are marks are left unescaped; literal ones are escaped as today. |
| Shared copies | Built by the exports above. |
| Word import | Lists, strike-through and underline are kept (today lists are flattened and both marks dropped). |
| Markdown import (`.md`, `.markdown`) | A block of two or more lines, each a list item (`-`, `*`, `+`, `N.` or `N)`; indent of 2 to 4 spaces or a tab per level), becomes a list. A lone `- x` paragraph, and items separated by blank lines, stay paragraphs. `~~x~~` and `<u>x</u>` become marks. A `.txt` file never makes a list. |

## Approaches considered for the stored form of a list

1. **Tight lines, no marker** (`- a⏎- b`). Cleanest file; today's converter never writes two lines without a blank line between, so no old book is misread. Rejected: an older build joins the lines on the first edit.
2. **One block per item, under `<!-- list -->`** (chosen). An older build keeps every byte; a dash-dialogue paragraph can never be taken for an item; each item is its own block, so Find and replace, anchors and the conflict view keep their one-block-one-text model. Cost: blank lines between items, a comment line per list.
3. **One block per item, told apart by the marker character** (`+ item`, `1) item`). No marker line and safe in an older build, but not the `- item` / `1. item` that was asked for, and an old `+ note` paragraph would become a bullet.
4. **A mark in the scene's front matter saying "new grammar".** The older build keeps unknown front-matter keys, but every reader of a body (exports, search, Claude, history) would need the front matter beside it, and story bible entries have their own files. Rejected as far too wide.

## Dependencies

`@tiptap/extension-list`, `@tiptap/extension-strike`, `@tiptap/extension-underline`, each at `^3.35.1`: the version of the installed `@tiptap/core` (`node_modules/@tiptap/core/package.json`: 3.35.1, MIT). Checked in the registry's metadata on 12 December 2026: all three are 3.35.1, MIT, and ask for `@tiptap/core` 3.35.1 exactly (the list package also `@tiptap/pm` 3.35.1). They are not installed yet; the first task installs them and commits the lockfile, and confirms the export names (`BulletList`, `OrderedList`, `ListItem` from the list package) and the default shortcuts in `node_modules`.

## Left to the builder

The look of the buttons and of lists in the editor (existing CSS variables, both themes); the exact Word numbering XML; e-book and print CSS for lists; how the pressed state is subscribed to; test data. Not left open: the grammar, the two checks, the names and tooltips, the interfaces named in the plan.
