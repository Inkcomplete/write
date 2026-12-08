# Plotris, the game (the easter egg): decisions

The last planned piece of Inkcomplete: a small hidden game opened from the Plotris plot grid. The owner agreed to it on 6 December 2026 ("Sure, we'll add it last"); the controller's brief gave the rulings below. Every ruling is listed with what it costs if it is wrong, then the rulings made while building, then every on-screen string, marked where it was invented here.

## Rulings from the brief (adopted as written)

- **An original game, no third-party code or assets.** A falling-pieces game in the genre, written for Inkcomplete; no other game's name, piece set, colours, well size, scoring table, level curve, music or look. No dependency was added. Cost if wrong: none known; a lawyer's view on genre games was not sought.
- **Theme: the plot grid comes loose.** Pieces are clusters of scene cards falling into a grid of plot lines; a full row is "a plot line tied up" and clears. Cost: wording only.
- **Board 8 columns × 14 rows.** Cost: a small board makes games short (a minute or two); one constant each in `src/plotris/game.ts`.
- **Eight pieces of our own:** one cell; two in a line; three in a line; three in a corner; four in a square; four as a step; five as a plus; five as a U (`src/plotris/pieces.ts`). Cost: the five-cell pieces make clean rows harder; one table to change.
- **Turning:** a quarter turn clockwise about the bounding box; the plus and the square do not change. A turn that does not fit is tried one cell left, then one cell right, else refused. Cost: no wall kicks up or down, so a tall piece on the floor may refuse to turn.
- **Colours:** the label colours (`--label-teal/amber/red/blue/violet`, background with its text colour as the border), picked at random per piece; colour means nothing. Loose ends use the label grey. Both themes come from the existing variables. Cost: none known.
- **Order:** a shuffled bag of the 8, refilled when empty; the random numbers are injected (`rng`), so tests are deterministic. The next piece is shown. Cost: none.
- **Falling:** 800 ms a row at the start; each 5 lines tied up make it 10% faster, never under 120 ms; soft drop (Down held) 50 ms a row; hard drop with Space. Cost: the speed only reaches 120 ms after about 95 lines.
- **Score in words:** 100 words × lines × lines per clear (1 line 100, 2 lines 400, 3 lines 900); 1 word per row of a hard drop. Shown as `Words: 1,200` and `Lines tied up: 12`. Cost: none.
- **Game over:** a new piece that cannot be placed ends the game: `The plot got away from you. 1,200 words.`, with `Play again` and `Back to the plot grid`.
- **Best:** `localStorage` key `inkcomplete.plotris.best` (a number), shown `Best on this device: 1,200 words` once there is one; reading and writing never throw. Cost: private mode keeps no best (says nothing about it).
- **Handicap:** `plotrisHandicap(projectId)` on opening; level n (0–3) starts the board with n rows of loose ends, 6 of 8 cells filled at random places, never a full row, in a muted colour; with n > 0 one line: `Loose ends from this week are already on the board.` No number, no "promise" in it; no tally anywhere (ruling G14).
- **Owed time:** counted while a game runs (not paused, not over, page visible) and handed to `addOwedTime(projectId, ms)` when the game is paused, ends, or the dialog closes, and on `pagehide` or a hidden tab; each ms once. If any call resolved non-null: `Time in here is added to today's promise.` (see the apostrophe below). The promise chip already shows `(Plotris: +m:ss)`.
- **Opening:** a double-click (or double-tap) on the word "Plotris" in the plot grid's heading, with no visible sign, tooltip or role change, its accessible name still `Plotris plot grid`, and no text selected; or the letters `p l o t r i s` typed within 3 s while focus is in the plot grid view and not in a text field. Novels and screenplays.
- **The dialog** `Plotris, the game`, on the app's `Modal` (focus kept inside, Escape closes, focus back in the view); a start screen with the title, `Scene cards are falling. Fill a row to tie up a plot line.`, the keys and `Start`. The game is loaded only when opened (`React.lazy`): a chunk of about 11 kB; the main bundle grows only by the opening code.
- **Keys:** Left/Right move, Up turns, Down soft drop, Space hard drop, P pause/resume, Escape closes; listed on the start and pause screens. The game pauses itself when the tab is hidden or the window loses focus.
- **Touch:** `Left`, `Rotate`, `Right`, `Down`, `Drop`, `Pause` under the board, at least 44 px, always shown, working with a mouse too. The board scales to a 360 px phone; the dialog never scrolls sideways.
- **Accessibility:** the board is one `role="img"` element named `Game board`; a polite live region says only lines tied up (`Tied up 2 plot lines. 400 words.`), the pause and game over.
- **Time by place:** time in the open dialog is not credited to `planning` (it goes to `game` through `addOwedTime`).
- No sound, no animation beyond the piece stepping (there is none at all, so `prefers-reduced-motion` needs nothing), no mascot, nothing sent, nothing written to the book or to sync.

## Rulings made while building

- **D1. Turning keeps the middle of the box where it is** (offsets rounded toward zero, so four turns bring a piece back to the same squares). "About its bounding box" could also mean keeping the top left corner. Cost: a flat three turns upright around its middle, not its left end; one line in `rotate`.
- **D2. A piece may stick out above the top while it moves; one that lands with a card above the top ends the game.** Without this a flat three just in could not turn. Cost: one more way the game can end than the brief names; it only happens when the board is full to the top anyway.
- **D3. "10% faster" compounds:** 800 × 0.9^⌊lines / 5⌋ ms, rounded (800, 720, 648, 583 …). Cost: a straight 80 ms less per step would reach 120 ms after 45 lines instead of about 95.
- **D4. The words said for a line tied up are the words that clear earned** (`Tied up 1 plot line. 100 words.`), not the running total, matching the brief's example; the total is on screen as `Words:`. A hard drop's extra words are not in the sentence. Cost: a screen reader user hears the total only by reading the side panel.
- **D5. A soft drop earns no words.** The brief gives words only for a hard drop. Cost: none.
- **D6. A game of 0 words is no best:** nothing is stored and no best line is shown until a game scores. Cost: a writer who only ever loses at once never sees the line.
- **D7. The best line is shown on the start screen and under the board** (whenever there is one); the loose-ends line likewise; the owed-time line under the board once a hand-over resolved non-null (so not before the first pause, end or close). Cost: the owed-time line does not show on the start screen, as the brief asks.
- **D8. A Close button** at the top right of the dialog, as the app's other dialogs have, so a phone without Escape can leave mid-game. Cost: one more control; its name is plain.
- **D9. While paused** the board is covered by `Paused`, the keys and `Resume`; the touch `Pause` button then reads `Resume` (name and text) and resumes. Moves are ignored while paused. (Changed after review, Minor 6.) Cost: the button changes its name under a screen reader user, as a toggle without `aria-pressed`.
- **D10. Space never also presses the focused button** while a game runs (default prevented on key down and up). Cost: none.
- **D11. Down held:** the first press moves a row at once, then a row every 50 ms until it is let go; the key's own repeats are ignored. The touch `Down` button moves one row per press (no hold). Cost: holding a touch button does nothing more.
- **D12. Focus:** on opening, `Start`; on Start, the board (it is a tab stop, so keys reach the game); at game over, the sentence `The plot got away from you. … words.` (`tabindex="-1"`), so it is read and the next Space of a run of drops presses nothing (review I2); `Play again` is one Tab away. On close, the element that had focus in the plot grid before (a cell, after typing the letters), else the heading, which is given a tab stop only while it holds focus (`tabindex="-1"`, removed on blur). The heading's role and name do not change. Cost: a keyboard player presses Tab once more to play again; a double-click from the mouse returns focus to the heading, which shows a focus ring there.
- **D13. Typed letters:** within 3 s counted from the first letter; any other key starts again (another `p` starts afresh); keys with Ctrl, Alt or Cmd, and keys in a text field or a dialog, reset it; Shift and Caps Lock are ignored, so capitals count. Cost: rarely matters.
- **D14. Double-tap:** two touch pointer-ups on the word within 400 ms. Cost: unverified on a real phone (manual-checks section 18).
- **D15. Time by place:** `holdPlaceTime()` in `src/goals/placeTime.ts`. While held, presses credit nothing; the first press after a hold credits nothing either (the time before it was in the game). The game holds it from opening to closing, whether or not a game runs. Cost: up to a minute of planning time before the first press after the game is not counted; the time on the start screen is counted nowhere.
- **D16. Pausing on `pagehide`** as well as on a hidden tab; the dialog's unmount (closing, or leaving the view) always hands the time over. Cost: none.
- **D17. Colours are the label backgrounds with their text colour as a border and a thicker top edge** (an index card), the loose ends grey with a dashed border. Cost: looks only.
- **D18. The apostrophe in `Time in here is added to today’s promise.`** is the typographic one (’), as the app's newer strings have it (`Claude’s notes`, `This copy’s link …`). The brief wrote a straight one. Cost: an e2e or doc search for the straight form finds nothing; one character.
- **D19. The board's size** is `clamp(14px, min((100vw − 190px) / 8, (100dvh − 330px) / 14), 28px)` a square, so the whole board shows at once on a 360 × 740 phone and on a laptop. Browsers without `dvh` use a `vh` line given first (review Minor 8). Cost: on a very short window (under about 530 px high) the squares are 14 px and the dialog scrolls up and down (never sideways).
- **D20. README, FEATURES and the manual name it**, as the brief asks, so it is less hidden than an easter egg usually is. Cost: the owner may prefer it unnamed in README.
- **D21. The same sentence twice in a row is said again:** a second `Tied up 1 plot line. 100 words.` gets a trailing no-break space, so the live region's text changes. Cost: none heard; verified only in code (manual-checks section 18, item 4).
- **D22. Played time is counted in beats of at most 2 s** (review I3): the fall timer, which fires at least every 800 ms while a game runs, calls `OwedClock.beat`, and a stop adds at most 2 s too. A machine put to sleep with the game running and no hidden-page event hands over at most 2 s for the sleep, not hours. Cost: a browser that holds back timers for more than 2 s on a visible page would undercount; none is known to.
- **D23. Keys work wherever focus is in the dialog** (review I1): the game listens on the dialog element itself through an optional `onKeys` pass-through on `Modal`, so a click on the dialog's text (which focuses the dialog) leaves the keys working; with the optional `keepFocusOnBackdrop`, a press on the backdrop leaves focus in the dialog, so the keys and Escape still work. Both are off for every other dialog. Cost: none known.
- **D24. `Time in here is added to today’s promise.` shows only when time was added** (review Minor 3): `addOwedTime` resolves 0 for an open promise of words only, which owes no time; the line then does not show. Cost: none.
- **D25. The word “Plotris” has `touch-action: manipulation`** so a double-tap opens the game rather than zooming (review Minor 11). Its look does not change. Cost: none.

## On-screen strings

From the brief: `Plotris, the game`; `Scene cards are falling. Fill a row to tie up a plot line.`; `Start`; `Words: 1,200`; `Lines tied up: 12`; `The plot got away from you. 1,200 words.`; `Play again`; `Back to the plot grid`; `Best on this device: 1,200 words`; `Loose ends from this week are already on the board.`; `Time in here is added to today’s promise.` (D18); `Left`, `Rotate`, `Right`, `Down`, `Drop`, `Pause`; `Game board`; `Tied up 2 plot lines. 400 words.` (and `Tied up 1 plot line. 100 words.`).

Invented here:

- `Close` (the dialog's button, as in the other dialogs; D8).
- `Next` (above the next piece).
- `Paused` (on the board) and `Paused.` (said); `Resume` (on the board, and the pad's Pause button while paused; D9).
- `Game controls` (the accessible name of the group of touch buttons).
- The keys list: `Left and Right arrows` — `move`; `Up arrow` — `turn`; `Down arrow` — `drop faster while held`; `Space` — `drop`; `P` — `pause or go on`; `Escape` — `close`.
- The manual's section heading `53. Plotris, the game` and its line *The plot grid comes loose.*; the README sentence "Its heading hides a small game of falling scene cards (manual, section 53)."; the FEATURES line.
