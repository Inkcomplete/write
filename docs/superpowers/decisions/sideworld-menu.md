# Sideworld quick menu, Pin open and the entry's Move to trash: decisions

The owner asked: "In the Sideworld, we should also add a 'Move to trash', and 'Rename' option on the quick menu which now only holds 'Add a note'. Also a 'Pin open' would be nice, if not too complex, which opens a movable modal of the Sideworld item floating on top of the editor. The 'Move to trash' button on the lower right when editing a Sideworld item should be moved up beside the 'Add a note' button and have a orange-ish color."

Every ruling of the brief is below, as built, each with what it costs if it is wrong; then the rulings made while building; then every on-screen string this change added.

## The quick menu on a Sideworld row

- **Items, in this order:** `Add a note…`, `See its notes` (only with notes, as before), `Rename…`, `Pin open` (`Unpin` while pinned), `Move to trash`. The arrow keys, Home and End, Escape and focus return are those of the existing menu (`useMenu`). Cost if wrong: a reordering only.
- **`Rename…` follows the binder's rename of a chapter:** the row's link becomes a text box in place, focused, holding the current title; Enter or leaving the box keeps it, Escape does not; the title is trimmed; an empty or unchanged title changes nothing. Cost: the same small surprises as the binder's (leaving the box by a click keeps what was typed).
- **The rename uses the same save as typing in the entry's Title field.** When the entry is open in the editor, the change goes through the open entry's draft (`renameEntry` in `src/app/autosave.ts`, the twin of `editOpenScene`), so the Title field shows the new title and the next save of the open entry cannot put the old one back. When it is not open, the entry's unsaved copy (or else its stored copy) is saved with the new title through the same `scheduleSave` (journalled, the writing rule of History, a sync push). The save is then written at once, so the binder shows the new name without waiting for the half-second pause. Cost: none known; a rename racing a sync pull of the same entry is resolved as any typed title would be.
- **Focus after Rename:** back on the row's `⋯` button, in every case (kept, cancelled or empty).
- **`Move to trash` from the menu is the editor's button's flow:** the same question (`Move “<title>” to the trash?`), the same save first and the same refusal while a save is failing, the same store call, the same announcement (`Moved “<title>” to the trash.`) and banner on failure, restorable from the Trash screen. For the entry open in the editor, the app goes to the book (as the button did). For an entry that is not open, whatever is open stays open. Focus afterwards goes to `Add to story bible` (as the button's flow); Cancel, or a refusal, returns it to the row's `⋯` button. Cost if wrong: focus lands one control away from where the writer expected.
- **A pinned entry that is trashed is unpinned**, from either button, and also when the entry leaves the book by a sync (it is unpinned as soon as the book's list no longer holds it). Cost: a pin of an entry another device trashed is not kept for when it is restored.

## Pin open

- **Not modal:** `role="dialog"`, `aria-label="Pinned: <title>"`, no `aria-modal`, no backdrop, no focus trap. Rendered in a portal on `document.body`, so no column clips it.
- **Shows** the title (a heading), the type and other names (`Character · Also called: Mar, The ferrywoman`; "Type" and "Also called" are the editor's names), and the saved text read-only: paragraphs with bold and italic, and pictures from this device's store (a `blob:` URL, revoked when the panel goes) with their description as `alt` and their caption, or the description in a dashed frame when the picture is not on this device. The text is drawn from the Markdown by the app's own converter (`mdToDoc`), not by a second editor, so nothing in it can be typed into and no second `.ProseMirror` exists. Cost: a later formatting feature of the editor needs adding here too.
- **Follows the saved entry:** the text is read again each time the book's list of entries is refreshed (after every save and every sync pass); the title, type and names come from that list. An edit therefore shows once it is saved (about half a second after typing stops), not keystroke by keystroke. Cost: a half-second lag, chosen over showing unsaved text that the brief calls "the saved entry".
- **Header buttons:** `Move`, `Open`, `Unpin` (the brief's two, plus Move). `Open` goes to the entry and the pin stays. `Unpin` returns focus to the element that had it before focus entered the panel, if it is still on the page and not in a panel, else to the open text.
- **Moving:** drag the header (pointer events with pointer capture: mouse, pen and touch; `touch-action: none` on the header). `Move` with the arrow keys moves 16 px a press; the first time a Move button gets focus, a polite live region says `Use the arrow keys to move.` (once while the panels are shown). The panel is clamped wholly inside the window when it opens, while dragged, on every arrow press and when the window is resized; the clamped place is saved.
- **Resizing:** CSS `resize: both` with `min-width: 240px; min-height: 160px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px)`. A size is recorded only when the writer gives it: when the panel's size changed between a press on the panel and letting go. A smaller window squeezes the panel (the `max-` limits) without that size being kept, so it grows back when the window does (review fix). A `ResizeObserver` keeps it inside the window after any change of size. It opens 340 px wide and `min(360px, 60vh)` high. The fixed-size fallback of the brief was not needed in Chromium; Safari and Firefox are hand checks. Cost if the handle fails in a browser: the panel keeps its opening size there.
- **Three at once:** a new panel opens 32 px down and to the left of the last; the first at the window's right, 96 px from the top. A fourth is refused with `Three entries can be pinned at once. Unpin one first.`, shown as a `role="alert"` banner at the top of the book (as `Could not move this entry to the trash.` is), until the next pin or unpin. Clicking or focusing a panel brings it to the front; the order of the panels in the page never changes (moving a focused element would lose its focus).
- **Remembered per book on this device only:** `localStorage` key `inkcomplete.pins.<projectId>`, a list of `{ id, x, y, w?, h? }`. Reading tolerates anything (bad JSON, wrong shapes, duplicates, more than three) and never throws; a write that fails leaves the pins in memory for this tab. Nothing goes into the book or the sync.
- **Where it shows:** the Write view (a novel's **Write**, a screenplay's **Script**) on the book screen, whatever is open there, and also when nothing is open. **Ruling:** not on the pages reached from the binder (Trash, Pictures, Find and replace, Book details, Print, Wordict, Sharing) and not on the storage or conflict screens: they are pages of their own, not the writing view. Cost if wrong: a writer looking at Find and replace loses sight of the pins until they go back.
- **Hidden in focus mode and in the other views**, and back on return (they are not rendered there; their pins and places are kept).
- **Stacking:** panels use `z-index` 3 to 5. The binder's row menus were given `position: relative; z-index: 6` so a panel dragged over the binder cannot cover an open menu; every other menu (6 and 20) and the dialogs' backdrop (10) were already above. Cost: none seen in screenshots.
- **Narrow screens:** **Ruling:** "narrower than 760 px" is the media query `(max-width: 759.98px)`, so at exactly 760 px pins are offered while the app's own layout already folds its columns (its query is `max-width: 760px`). Cost if wrong: at exactly 760 px a panel can cover the folded layout's text.
- **Escape** inside a panel moves focus to the open text (as focus mode's text focus: the caret the writer left); it does not unpin. With no text open, focus stays where it is.
- **A view only:** not counted by Wordict, not in History, not sent to Claude, nothing written to the book.
- **Themes and motion:** built only on the existing variables (`--surface`, `--surface-sunk`, `--border-strong`, `--shadow-pop`, `--muted`, `--fg-soft`); no animation, so `prefers-reduced-motion` needs nothing.

## The entry editor's Move to trash

- **Moved** from its own row at the foot of the entry into the row above the text, right after the notes buttons: after `Add a note`, and after `Notes · n` when the entry has notes. **Ruling:** it follows the whole notes group rather than splitting `Add a note` from `Notes · n`. Cost: with notes, one button sits between them.
- **Style:** a new class `.btn-warn-quiet` on `--warn-bg` and `--warn-fg`, with a new edge variable `--warn-border` (light `#a35a00`, dark `#d98a2b`, the same in the system dark theme and the dark theme chosen in Settings). Hover keeps the colours and thickens the edge. The focus ring is the app's usual `--accent` outline. Its words, its behaviour and its accessible name are unchanged. `src/app/warnButton.test.ts` checks the numbers below from `app.css`.

| Pair | Light | Dark |
|---|---|---|
| Words `--warn-fg` on the button `--warn-bg` | 7.77:1 | 9.30:1 |
| Edge `--warn-border` on the page `--bg` | 4.81:1 | 6.57:1 |
| Edge `--warn-border` on `--surface` | 5.22:1 | 6.00:1 |
| Focus ring `--accent` on the page `--bg` | 5.80:1 | 8.69:1 |
| Focus ring `--accent` on `--surface` | 6.30:1 | 7.95:1 |
| Focus ring `--accent` beside the button `--warn-bg` | 5.89:1 | 6.39:1 |

AA asks 4.5:1 for the words and 3:1 for the edge and the ring.

## On-screen strings added by this change

From the brief: `Rename…`, `Pin open`, `Unpin`, `Pinned: <title>`, `Open`, `Move`, `Move the pinned entry <title>`, `Use the arrow keys to move.`, `Three entries can be pinned at once. Unpin one first.`

Invented here (the owner may want to change them):
- `Entry title`: the accessible name of the rename box (the binder's box is `Chapter title`, `Section title` or `Folder title`).
- `Text of <title>`: the accessible name of the panel's scrolling text, which takes focus so it can be scrolled from the keyboard.
- `Also called: <names>` after the type in a panel, joined with ` · ` (the editor's own field name).

## Known limits

Left as they are after review; each could be changed later.

- **Pins and tabs.** Each tab reads a book's pins once and then keeps its own; two tabs on the same book do not follow each other's pins, and the tab that writes last wins on the next load.
- **Clicking out of Rename.** Leaving the rename box with the pointer keeps the title (as in the binder), and focus goes back to the entry's ⋯ button, not to what was clicked.
- **Tab order of panels.** Panels sit at the end of the page in the order they were pinned, not in the order they appear on screen or front to back; Tab reaches them after the rest of the page.

## Not verified here

Touch dragging on a real device, Safari's and Firefox's resize handle, and a screen reader: `docs/manual-checks.md` section 19.

## Sketchpads (second task)

The owner: “The ‘Add note page’ should be named ‘Add sketchpad’ and should have some ‘sketchpad icon’ and another colour than the scenes.” The coordinator's rulings, and what was decided here.

- **Words.** On screen a note page is now a *sketchpad* (plural *sketchpads*): the binder's `Add sketchpad`, the folder menu's `Add sketchpad` and `Turn into a sketchpad`, the default title `Untitled sketchpad`, the trash question and the folder count, the Trash screen, Procrastinote's list and filter, Find and replace's `Sketchpads too`, the export and share sentences, Settings, the Inspector, notes and post-it places, announcements and accessible names. The sentences are otherwise word for word. `src/app/sketchpadWords.test.ts` fails if any on-screen string in `src/` (comments left out, tests left out) still says “note page”.
- **Stored format unchanged.** Files keep `page: 'note'`; code keeps `notePage` names. `UNTITLED_NOTE` in `src/project/binder.ts` now holds `Untitled sketchpad`, with a comment saying why. Titles already stored as `Untitled note` are shown as they are; nothing rewrites them. Cost if wrong: old projects show a mix of `Untitled note` and `Untitled sketchpad` until the writer renames them.
- **Card field.** The title field on a sketchpad's **Scene card** tab is labelled `Sketchpad title` (was `Note title`; review fix).
- **Not notes.** Notes and post-its keep their names; only the page kind changed.
- **Icon.** `SketchpadIcon` in `src/app/NoteMark.tsx`: an inline SVG pad with three binding rings along the top and a pencil squiggle, `aria-hidden`, drawn in `currentColor`. It replaces the pencil on the sketchpad row and leads the `Add sketchpad` buttons (binder top and folder menu). The row's spoken word is `Sketchpad`.
- **Colour.** The row carries the class `sketchpad-row`; its title, icon, hover and current state use a new variable `--sketchpad-fg`, set to the existing `--label-violet-fg` (light `#55308a`, dark `#d4bff5`, same in the system dark theme and the dark theme chosen in Settings). Not the accent, danger or warning colours; scenes keep the ordinary row colour. Checked by `src/app/sketchpadRow.test.tsx`.

| `--sketchpad-fg` on | Light | Dark |
|---|---|---|
| The binder `--surface-sunk` (plain row) | 9.39:1 | 10.44:1 |
| `--hover` (row under the pointer) | 8.55:1 | 8.56:1 |
| `--accent-soft` (current row) | 8.26:1 | 7.47:1 |

- **Manual site.** The heading `## 29. Procrastinote: note pages` became `## 29. Procrastinote: sketchpads` (number kept), and the contents link with it. The page's file name follows the heading, so it moved from `procrastinote-note-pages.html` to `procrastinote-sketchpads.html`. **Ruling:** the old address is kept as a small redirect page (`MOVED_PAGES` and `renderMoved` in `scripts/manual/manual.ts`, emitted by `scripts/manual/plugin.ts`, `noindex`, canonical to the new page, a plain link for browsers that ignore the refresh, not listed in the sitemap). Cost if wrong: a link to an old `#anchor` lands at the top of the new page; one extra file in the built site.
- **Docs.** `docs/MANUAL.md`, `docs/FEATURES.md`, `README.md` and `public/privacy.html` say sketchpads. Image lines and alt texts in README and the manual are left as they are, because they describe screenshots that still show the old words.
- **Out-of-date screenshots** (not retaken, not faked): `docs/screenshots/write.png` (`Add note page` in the binder), `docs/screenshots/procrastinote.png` (`0 note pages`), `docs/screenshots/find.png` (`Note pages too`), `docs/screenshots/export.png` (note pages in the sentence). Any other screenshot showing the binder's top buttons shows the old button too.
