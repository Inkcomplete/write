# Rule the World: a world-building board (design)

Date: 2026-12-12. Status: approach chosen by the owner ("Build it as our own board"); the points marked *builder's call* below were settled after a builder's read-through and are the builder's, not the owner's, decisions.

## Intent and why

The owner has a world-building "bible" for a novel: eleven pages of rules that depend on each other
(a magic system, souls, a multiverse, open questions). It fits nowhere in Inkcomplete today.

- **Sideworld** (the story bible) is a quick look-up beside the text: entries with a name, found by
  that name. It stays exactly as it is.
- **Rule the World** is new: a planning and brainstorming tool. A whiteboard where the writer puts
  ideas down as cards, moves them, groups them and links them, so the pieces of a world can be seen
  working together. What has taken shape can be handed to Sideworld.
- Claude should be able to use what is on the boards: check scenes against the world's settled
  rules, and answer questions about a card with everything connected to it.

In the owner's words: "Sideworld I see as a quick look tool used while writing, while I see Rule the
world like a planning tool to get ideas and stuff to link and work together. Maybe a little more like
a brainstorming tool, a whiteboard where I can add, move and link stuff."

## Goals

1. Boards: a book has any number of boards; the writer adds, renames, reorders, merges and deletes them.
2. Cards on a board: add, edit, move, group in named areas, delete (to the trash), restore.
3. Lines between cards, each with an optional word or two on it, a direction, and the ability to
   cross from one board to another.
4. Selecting a card shows everything connected to it, on the board and as a list.
5. Import a Word, Markdown or plain-text document onto boards, split by its headings.
6. Send a card to Sideworld as a story bible entry.
7. Claude: settled cards are sent as the world's rules with scene checks; an Ask Claude button on a
   card; a margin note in a scene can cite the rule it breaks.
8. Everything works without a mouse and with a screen reader, through an outline view of the same cards.
9. Cards are plain text files in the book's own folder: they sync, go in the zip, and can be read
   without Inkcomplete.

## Non-goals (not in this version)

- Freehand drawing, shapes, sticky arrows that point at nothing, or any drawing tool.
- Automatic layout, mind-map arrangement, templates for worlds.
- Lines from a card to a scene, a Sideworld entry or a plot line (a card links only to cards).
- Post-it notes (Procrastinote) on cards; Find and replace inside cards.
- Exporting or printing a board as a picture.
- Claude adding, changing, linking or moving cards by itself.
- Working together with someone else on a board at the same time.

## Anti-goals (these would make it a failure even if it works)

- Sideworld changing in look or behaviour, other than gaining entries the writer sends to it.
- A board that can only be used with a mouse.
- The world kept in one opaque file, or in a format only Inkcomplete reads.
- Claude treating an idea or an open question as a rule, or anything being sent to Claude that the
  writer has not switched on.
- Any card, board or line reaching the Word export, the e-book, the printed book or a shared copy.

## Constraints (from the project)

- No new dependency for the board (see Approaches). No request to any other site.
- AGPL-3.0-only; nothing third-party copied in.
- The paths of a book's files are built and read in `src/project/paths.ts` only.
- Light and dark themes; the app's existing CSS variables; `prefers-reduced-motion` respected.
- Claude features need the writer's own key, each behind its own switch in Settings, and the book's
  assistant switch; pictures are never sent, only their descriptions.
- Documents (manual, features list, README, privacy page, security notes) are updated to be true,
  with on-screen strings quoted exactly. `docs/backstory.md` is not touched.
- A branded name with a plain word beside it, as for the other tools: **Rule the World · world
  building**. `docs/brand/BRANDING.md` gets its row and a name check like the others.
- Works in novels and screenplays.

## Approaches

Three ways to build the board were considered.

1. **Our own board (chosen).** Cards are ordinary page elements placed on a surface that pans and
   zooms; lines are drawn in an SVG layer beneath them. Nothing is added to the app. Cards use the
   same editor, look and accessibility as the rest of Inkcomplete, and each card stays a plain file.
   Cost: panning, zooming, line drawing and hit-testing are ours to write and test.
2. **A diagram library (React Flow).** Pan, zoom, lines and a mini-map ready-made, so a first
   version sooner. Cost: a sizeable dependency, partial screen-reader support, its look bent to fit.
   Kept as the fallback if our own pan and zoom proves unworkable.
3. **A whiteboard library (tldraw, Excalidraw).** Drawing tools with their own data model. tldraw's
   licence does not fit a free AGPL app; with Excalidraw the cards could not be the book's own plain
   files. Ruled out.

The owner left the "how" to the builder; the first is the builder's pick, for the reason that the
board is cards, areas and labelled lines, not drawing, and the plain-file promise matters most.

## What the writer sees and does

### The tab

A fifth view tab, after Plotris: `Write · Make a Scene · Plotris · Rule the World · Procrastinote`.
Its heading is "Rule the World" with the plain words "world building". Two ways to see it, switched
by a pair of buttons: **Board** and **Outline**. On a screen narrower than 760 px it opens in
Outline; Board is still available there.

A book with no boards shows an empty state with two actions: **Add a board** and **Import a
document…**.

### Boards

- A list of the book's boards (a row of tabs above the surface, or a menu when there are many).
- Add, rename, reorder (drag, or Move up / Move down in the menu), delete (to the trash, with its
  cards; restorable from the Trash screen), **Merge into…**.
- In the trash (*builder's call*): a deleted board is one row on the Trash screen ("Board: Magic,
  12 cards"); its cards are not listed one by one. Restoring it brings back the board, its areas,
  its cards and their lines, including lines to other boards. A card trashed on its own is a row of
  its own; restored, it goes back to its board, or, if that board is gone, to the first board in
  free space (a board named "Restored cards" is made if there is none), and the screen says where.
- **Merge into…** moves every card of this board onto the chosen board, where they arrive together
  inside a new area named after the board they came from, placed in free space. Lines are kept. The
  emptied board is removed. An Undo is offered until the writer leaves the page.

### Cards

- A card has a title, text (the same editor as a Sideworld entry: formatting, pictures with
  descriptions), a state, and a place and width on its board.
- **State**, one of three, shown by a mark on the card: **Idea** (the default), **Settled** (✓),
  **Open question** (?).
- Add a card with the **Card** button or by double-clicking empty board. Drag to move. Several can
  be selected (Shift+click, or dragging a box on empty board) and moved together. Width is one of
  three sizes; height follows the text, up to a limit, with the rest shown when the card is opened.
- Selecting a card opens the **side panel**: title, state, text, its connections, and the actions
  Link to…, Send to Sideworld, Move to board…, Ask Claude, Move to trash.
- **Move to board…** puts the card on another board, in free space; its lines are kept.

### Areas

- A named rectangle on a board ("Magic", "Places", "Maps"). The writer draws it, names it, moves
  and resizes it. A card whose middle is inside an area belongs to it; moving the area moves its
  cards. Deleting an area leaves its cards where they are.

### Lines

- Drag from a small handle on a card's edge to another card to link them. The line has an arrowhead
  at the far end. Typing right after drawing it, or double-clicking it later, gives it a label of a
  word or two ("feeds", "becomes", "needs"). A line can be flipped or deleted. There is at most one
  line in each direction between two cards.
- **Across boards:** Link to… in the side panel opens a search of every card in the book; picking
  one on another board makes the line. On the board such a line runs to a small tag at the card's
  edge that names the other end ("→ The Emptiness · Multiverse"); activating the tag goes there and
  selects that card.
- **Selecting a card** keeps its lines and the cards at their other ends at full strength and dims
  the rest of the board. The side panel lists the connections as sentences, each a link to the other
  card: outgoing ("feeds → The Emptiness") and incoming ("← becomes, from Devourers"), with the
  board named when it is another one.
- A line to a card that is in the trash is not shown; it comes back if the card is restored.

### The keyboard on the Board (*builder's call*)

The Board is usable from the keyboard for the everyday things; the rest is in the side panel, which
is the same in Board and Outline.

- Cards take focus in reading order (Tab, and the arrow keys to the nearest card in that direction).
  Enter opens the side panel; Escape returns to the card.
- Alt + arrow keys move the focused card in steps; Delete moves it to the trash (with Undo).
- Linking, changing state, moving to an area or a board: from the side panel (Link to…, and so on).
- Drawing a line by dragging, box selection and resizing an area are pointer-only; each has its
  equivalent in the side panel or the Outline.
- To a screen reader the Board is a list of cards, each announced with its title, state, area and
  number of connections; moves and new lines are announced.

### Moving around

- Pan by dragging empty board, with two fingers, or with the arrow keys when the board has focus.
- Zoom with pinch, Ctrl/Cmd + wheel, and − / + buttons, between 25% and 200%; **Fit** shows the
  whole board. Each board remembers its last view on the device.
- Undo and redo (Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z) for what was done on the board in this visit: moves,
  new and deleted cards, areas and lines, merges.

### Outline

The same boards and cards as an accordion: each board a section, each area a section inside it,
cards outside any area under "Not in an area". A card row shows its title, state mark and how many
connections it has; opening it gives the same panel as on the board. Every action of the board is
here as a button or menu item (add a card, move to area…, move to board…, link to…, change state,
trash), so nothing needs dragging. Cards are listed in reading order of their place on the board.

### Import a document

**Import a document…** takes a Word (.docx), Markdown or plain-text file, read on the device (the
same readers as Import a manuscript).

- The highest heading level that occurs more than once makes the boards; the next level down makes
  the cards; deeper headings stay inside a card's text. Text between a board's heading and its first
  card becomes a card with the board's name. Lists, bold, italics and struck-through text are kept
  (the manuscript readers are extended for this: today they know two heading levels, drop
  struck-through text and flatten lists).
- Other shapes of document (*builder's call*): with only one heading level that repeats, there is
  one board, named after the single heading above it or else the file, with a card per heading.
  With no headings at all, one board named after the file with one card holding the whole text; the
  preview says so.
- Pictures in the document are left out and counted in the preview, as Import a manuscript does;
  tables become plain paragraphs. Pictures (a map, say) are added to a card by hand afterwards.
- Before anything is made, a preview lists the boards with their number of cards. Each has a tick
  (import it or not) and a choice of the state its cards get: Idea (the default), Settled or Open
  question.
- Each imported board's cards are laid out in a grid in document order. Nothing is linked.
- Importing adds boards; it never changes or replaces an existing one, and says so.
- A board's menu has **Mark all cards as…** for changing the state of a whole board afterwards.
- PDF is not imported.

### Send to Sideworld

On a card: **Send to Sideworld…** asks which kind of entry (character, place, note or research) and
makes a story bible entry with the card's title and text. It is a copy: later changes to either do
not change the other. The card then shows **Open in Sideworld** instead, and the entry shows where
it came from with a way back to the card. If the entry is deleted, the card offers Send again.

## Claude

All of this is off until the writer has a key, the book's assistant is on, and the new switches in
Settings are on. Nothing on a board is sent by merely opening or editing it.

### The world's rules, with scene checks

- **Settled** cards are the world's rules. With the switch "Check against the world's rules" on,
  they are sent with: notes on a scene, questions about a scene, Continue from here, and the
  whole-book check. Never with typo fixes.
- What is sent for each settled card: its board's name, its title, its text (pictures as their
  descriptions) and its outgoing lines as plain sentences ("Devourers feeds The Emptiness"). Ideas
  and open questions are not sent with checks.
- A line from a settled card to one that is not settled is sent with the other card's state said
  beside its title ("Devourers feeds The Emptiness (an idea, not settled)"), never its text
  (*builder's call*). A line to a card in the trash is not sent.
- They go in the part of the request that is cached, so repeated requests read them at the cached rate.
- A limit of about 12,000 tokens. Over it, whole cards are left out (never part of one), and the
  assistant panel says how many, once. The tab shows what Claude would read: "Claude reads 23
  settled cards, about 5,400 tokens".
- A new kind of margin note, **world**: "the scene breaks a rule of the world". It names the card,
  and **Show the rule** opens that card. Existing limits on automatic notes are unchanged. It is
  offered in screenplays too.
- The whole-book check can also name a rule in a finding, with the same **Show the rule**
  (*builder's call*).

### Ask Claude on a card

- In the side panel. Three ready questions and a box for the writer's own: "What does this
  contradict?", "What is missing here?", "What follows from this?".
- Sent: the card, every card one line away in either direction (on any board, in any state, each
  marked with its state so an idea is not taken for a rule), and the settled cards within the limit
  above. A "What is sent" line opens the list.
- The answer streams, with Stop. It never changes a card. **Keep as a card** makes a new Idea card
  with the answer, linked to the card that was asked about.
- Its own switch: "Questions about your world".

## How it is stored (decided)

- A card is two files in the book's folder, under `world/` (*builder's call*):
  - its **text file**, like a Sideworld entry: a small header (id, title) and the text below it;
  - its **placing file**, small and never holding the writer's prose: board, place, width, state,
    its outgoing lines with their labels, and the Sideworld entry it was sent to. Each of these
    carries the time it was last changed, and two devices' copies are merged field by field, the
    newer change winning; lines are merged one by one (a line added on one device and another
    added elsewhere both stay; a removal is remembered so it is not undone by an older copy).
  Lines are stored with the card they start from.
- A board is a file of its own under `world/`: its name, its place in the order, its areas, and
  whether it is in the trash, merged field by field in the same way.
- So: moving a card, changing its state, drawing a line from it, moving it to another board or
  merging its board on one device, while its text is edited on another, never reaches the conflict
  screen. Two devices editing the same card's text or title do, as for a Sideworld entry today.
  This needs a new merge path in sync for the placing and board files; it is in scope.
- `world/` syncs with the book, goes in the zip, and has its place in the trash and the Trash screen.
- It is left out of the Word export, Markdown export, e-book, printed book, screenplay exports and
  shared copies.
- History keeps earlier versions of a card's text, as for a Sideworld entry.
- Wordict: words on cards count as lore, with Sideworld, in "lore against story"; time on the tab
  counts as planning. Card words are not progress.
- The view of each board (pan, zoom, Board or Outline) is remembered on the device only.

## Left to the builder

- The exact file names and keys under `world/`, provided that the rules under "How it is stored"
  hold, two devices adding cards to the same board both keep their cards, and a file a later
  version writes extra keys into keeps them.
- How lines are drawn (straight or gently curved, where they meet a card's edge), and where the
  label sits.
- How "free space" is found for merged, moved and imported cards.
- Which cards are left out first when the rules are over the limit (a stable, explainable order).
- The on-screen wording not given here, recorded in a decisions file with each ruling's cost if wrong.
- Performance target: a board of 300 cards and 500 lines pans, zooms and drags without visible lag
  on an ordinary laptop.

## Success, as the owner would see it

The owner imports the bible, gets a board per chapter of it, merges two, marks the rules as settled,
draws "Devourers —feeds→ The Emptiness" across two boards, clicks Devourers and sees everything it
touches, asks Claude what it contradicts, and later gets a margin note in a scene saying a machine
cast a spell against Rule 3, with a link to the rule.
