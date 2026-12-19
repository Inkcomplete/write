# Plotris storylines: design

Approved by the owner on 19 December 2026 ("Yes, build and deploy").

## Why

The owner tried the plot grid (rows are scenes, columns are plot lines, a note per cell, beat
templates) and it does not work for them. They want "something like a Kanban board, or a table":
columns across the top as a timeline ("where in the book it occurs"), rows that are plots they set
themselves ("a character, a scene, a specific happening, a separation of characters"), so a
storyline is a horizontal row, and they "can split and merge happenings inside the storyline".

## What it is

The Plotris tab becomes a **storyline board**. The tab keeps the name Plotris; its plain word is
"storylines" (was "plot grid").

```
              | Opening        | The crossing        | The siege       | + Add column
Mira          | [Leaves home]──┐                     |                 |
              |                ├─[Travel together]─┬─[Returns]         |
Tov           | [Deserts]──────┘                   └─[Goes north]      |
The debt      | [Father signs] |                     | [Called in]     |
+ Add storyline
```

- **Columns** are the writer's own: add, name, rename, reorder (drag and by keyboard), remove. They
  are not tied to chapters or scenes.
- **Storylines** are rows, the writer's own: add, name, rename, recolour (a small fixed palette that
  works in light and dark), reorder (drag and by keyboard), remove.
- **Happenings** are cards in a cell (storyline × column): a title (required, up to 200 characters)
  and optional text (up to 2,000). A cell holds any number, in an order the writer sets. A happening
  is in exactly one column. Add, edit, move to another cell (drag and by keyboard), remove.
- **Joining (merge):** a happening can be on two or more storylines at once. It is one card, drawn
  once, in the row of the first storyline it was on (its home row), and every storyline it is on
  runs its line through it.
- **Parting (split):** nothing more than the lines of a shared happening going their own way to each
  storyline's next happening.
- Actions on a happening for this, each a menu item (and so usable by keyboard):
  - **Storylines…**: tick which storylines it is on (at least one).
  - **Merge with…**: choose another happening in the same column; the two become one card on the
    union of their storylines (titles joined with " / ", texts joined by a blank line, the scene
    link of the one acted on wins when both have one).
  - **Split apart**: a happening on several storylines becomes one copy per storyline.
  - **Start a new storyline here…**: makes a new storyline that is also on this happening.
- **Lines:** each storyline draws a line in its colour through its happenings in column order, then
  cell order. Straight within its own row; an elbow with rounded corners when the next happening is
  in another row. `src/world/route.ts` has elbow routing to reuse or learn from. Lines are
  decoration: everything they say is also said in words (each card names its storylines).
- **Link to a scene (optional):** a happening can name one scene of the book; the card then shows
  the scene's title as a link that opens it. A happening whose scene is in the trash or gone shows
  no link and keeps the id.
- **Notes (Procrastinote)** attach to a storyline or to a happening, as they do to plot lines and
  cells today, with the same counts and menu items.
- Every action has a button or menu item; drag is never the only way. Follow the patterns of
  Make a Scene (Move…) and Rule the World (Outline, status line, focus return).
- The hidden Plotris game stays, opened from the heading as now.
- Works in screenplays as the grid does today.
- On a narrow window the board scrolls sideways with the storyline names kept in view.

## What goes away

Beat templates, About the beats, per-scene beats and the Noticed list are removed from the screen,
and anywhere else they are shown. Their data (`beatTemplate`, `beats`) stays in `project.json`
untouched, and sync keeps merging it as before.

## Carrying the old grid over

When a book that has plot lines in `project.json` and no storyline board yet is opened in Plotris:

- each plot line becomes a storyline with the same id and title, in the same order;
- each cell note becomes a happening on that storyline, linked to the scene it was on: a note of one
  line of at most 200 characters becomes the title alone, with no text; any other note is titled by
  its first line (cut at 200 characters), with the whole note as its text (decision 41);
- columns are one per chapter (top-level folder) that holds such a scene, in binder order, titled by
  the chapter; scenes outside any chapter go to a last column "Other";
- within a cell, happenings are in binder order of their scenes.

This must be **deterministic**: ids of columns and happenings are derived from the old ids, so two
devices carrying the same book over on their own produce the same files and sync has nothing to
resolve. The old `plotLines` and `cells` in `project.json` are left exactly as they are (an older
copy of the app on another device still shows its grid from them). After the carry-over the board is
the only thing Plotris shows; later changes to the old data by an older device are not carried over
again.

Notes already attached to a plot line stay attached to the storyline (same id). Notes attached to a
cell show on the happening made from that cell. No note file is rewritten for this (the app changes
no note's file): resolve the old target when reading.

## Storage and sync

Plain JSON files in a `plot/` folder of the book, readable without Inkcomplete, following how
`world/` is done (`src/project/paths.ts`, `src/world/`, the sync engine): one small file per thing
that two devices may change independently, so that merges are per item. They sync, go in the zip
and the trash rules of the zip, and are left out of every export, the e-book, the printed book,
shared copies and anything sent to Claude. An older build must not choke on or delete the folder
(see how `world/` is guarded for builds before Rule the World).

Conflict rules, in the spirit of the existing ones: nothing written is thrown away. The same
happening changed on two devices keeps both texts (as plot notes do today) or the longer when one
holds the other; a storyline or column removed on one device and changed on the other comes back;
orders merge without losing an item. "Needs your attention" says what happened in a sentence.

Removing:
- a happening: removed, with Undo on the status line;
- a column that has happenings: asks first; its happenings move to the column before it (after it,
  if it is the first), and the dialog says so. The last column cannot be removed while it has
  happenings;
- a storyline: asks first, saying how many happenings go with it; happenings also on another
  storyline stay there.

## Not in this step

Zoom, multi-select, a happening spanning several columns, tying a column to a chapter, printing or
exporting the board, sending the board to Claude.

## Words

Sentences for people are plain and say what to do. Dad humour is allowed only in an empty state, one
line, in the tone of the existing ones ("In the beginning there was a map. The book came later. Much
later."). Dark and light themes both; no mascot.

## Docs that must follow

`docs/MANUAL.md` section 26 (rewritten) and every other mention of the plot grid, beats or Noticed;
`docs/FEATURES.md`; `README.md` (the Support line under `### Support` stays byte-identical;
`docs/backstory.md` is not touched); `root-site/index.html` and `root-site/llms.txt` wording;
screenshots (`docs/screenshots/plot-grid.png` and `root-site/plot-grid.jpg` retaken, file names may
stay); `docs/manual-checks.md` for anything only a real account can show;
`docs/superpowers/decisions/plotris-storylines.md` for every decision made on the owner's behalf,
each with what it costs if wrong.
