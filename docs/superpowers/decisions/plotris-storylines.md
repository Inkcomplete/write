# Plotris storylines: data layer decisions (2026-12-19)

What the owner asked for is in `docs/superpowers/specs/2026-12-19-plotris-storylines-design.md`. This file records each choice the data layer (Task A) made on the owner's behalf where the spec left room, and what it costs if the choice is wrong. The screen (Task B) builds on these.

## The files in `plot/`

1. **One file per column, storyline and happening** (`plot/<id>.column.json`, `plot/<id>.storyline.json`, `plot/<id>.happening.json`), each register carrying its own time, as `world/` does. *If wrong*: many small files on a remote; a large board (hundreds of happenings) means many requests on a first sync. Changing to one file later needs a format version and a migration.
2. **Orders live inside the items** (column `order`, storyline `order`, happening `cell.rank`), placed between neighbours with fractions and renumbered only when no room is left. Ties sort by id. Two devices adding or moving at once never lose an item; at worst two items swap places. *If wrong*: a renumbering on both devices at once may give an order neither device showed; nothing is lost.
3. **Titles, texts and names keep the times they grew from** (`past`, at most 32), so a merge can tell "changed on one device" from "changed on both". Beyond 32 edits since the two copies parted, both are treated as changed. *If wrong*: a happening edited more than 32 times on one device while the other was offline may show both versions joined instead of the newer one; nothing is lost, the writer deletes the duplicate.
4. **Damaged registers are read as their default, timed at the beginning of time**, so any real edit from another device wins; a file whose id does not match its name, or that is not JSON, is skipped and listed as unreadable. A file of a newer format is left alone and listed. *If wrong*: a damaged title shows as empty until the other device's copy arrives.

## Merging two copies

5. **Happening title and text changed on both devices are joined**, title with " / ", text with a blank line between, the copy changed earlier first (not "this device first", so both devices reach the same file). When one version contains the other, the longer is kept. *If wrong*: the owner may prefer "newer wins"; joined text has to be tidied by hand, but nothing is lost.
6. **Column and storyline names changed on both devices: the later name wins**, with a sentence under Needs your attention naming both. *If wrong*: the earlier name is only in the sentence.
7. **Removed on one device, changed on the other comes back** for columns, storylines and happenings alike: a removal remembers the times it saw, and any later change brings the item back with a sentence. A column or storyline a live happening still sits on is shown again without a sentence (the change was in another file). *If wrong*: a removal can be undone by an edit the owner forgot about; they remove it again.
8. **A happening taken off every storyline falls back to its home storyline**, and a happening whose column or storyline is gone and not brought back waits unseen (kept in its file, `plot.waiting`) rather than being deleted. *If wrong*: Task B may want to show waiting happenings somewhere; today they are invisible but safe.
9. **Every clash sentence is plain UK English with the item's name**, e.g. "The happening “Ball” was changed on both devices. It now holds both versions." The wording is in `src/sync/mergePlot.ts`.

## Board rules the spec left open

10. **Moving a happening to another row takes it off its home row and puts it on the new one**; when it is already on the target row, that row just becomes its home. *If wrong*: the owner might expect a move to add a row; they use Storylines on the happening instead.
11. **Default names**: an empty column name becomes "Column N", an empty storyline name "Storyline N"; renaming to empty is refused (nothing changes). New storylines take the first colour not in use from teal, amber, red, blue, violet, green, pink, grey; an unknown colour in a file is shown as grey. *If wrong*: cosmetic.
12. **Removing a column moves its happenings to the column before it** (the first column's to the next one), appended at the end; removing the last column while it has happenings is refused. Removing the last storyline is allowed. A new board starts with no columns. *If wrong*: the owner may want happenings removed with the column; Undo per happening brings them back either way.
13. **A merged happening may exceed the 200/2,000 limits** (two full titles joined). Later edits are allowed while they do not make it longer. *If wrong*: an over-long title on screen until the writer shortens it.
14. **Merging happenings**: the happening acted on keeps its id, scene link and place; the other is removed with `into` set, so its notes follow (see 17).

## Carry-over from the old plot grid

15. **Carried over once, deterministically**: ids are derived from the old ids (two runs give byte-identical files), every register is timed at the beginning of time so any later edit on any device wins, and two devices carrying over the same grid write the same files. Only the cells the grid showed are carried: note pages, scenes in the bin and removed plot lines are left out. A plot line whose id is an app id keeps it as the storyline id; any other id gets a derived one. Chapters become columns (an untitled chapter becomes "Untitled chapter"); scenes outside any chapter go to a column called "Other". A happening's title is the cell note's first line, cut to 200. The old grid in `project.json` is not touched. *If wrong*: something the grid held only in a note page is not on the board; it is still in `project.json` and in the old notes.
16. **When**: `carryOverPlotGrid(projectId)` runs when a book with plot lines and no board is opened in Plotris (Task B calls it). It does nothing when the board has any file.

## Notes

17. **Note targets reuse the plot line kind** so older builds still read them: a storyline note is `{ kind: 'plotline', id: <storyline id> }` (the same id as the old plot line, so old plot line notes land on its storyline); a happening note is `{ kind: 'plotline', id: <home storyline>, happening: <happening id> }`. An older build ignores the extra key and shows the note on the plot line. A note on a merged-away happening follows `into`. No note file is rewritten. *If wrong* (a new kind preferred): older builds would show those notes as unplaced; switching later means rewriting note files.
18. **Wording**: "On the storyline “X”", "On the happening “T”"; when off the board: "The storyline this note was on is not on the storyline board." / "The happening this note was on is not on the storyline board."

## Sync and older builds

19. **Board files sync like `world/`**: pulled, pushed and put back per file, never a conflict copy, never History, never deleted by sync. An older build's providers do not list `plot/`, so it neither reads, changes nor removes those files. *Known limit*: an older tab open on the same browser profile may try to push the files and its remote (S3, Google Drive, OneDrive) refuses them; that tab's sync then stops after the scenes. Nothing is lost and the newer tab finishes the pass.
20. **Exports, e-books, print, shared copies and Claude requests leave the board out**; a zip backup carries the files as they are.

## For the screen (Task B)

21. **Failures surface through `usePlot.failure`** (the rule broken, or 'failed'), and each change asks for a sync on success.
22. Notes on happenings share `kind: 'plotline'` with their storyline's notes; code that keys notes by `${kind}:${id}` (Procrastinote, the router) must also use `happening`, or happening notes collide with their storyline's.
