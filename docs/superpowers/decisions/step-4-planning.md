# Step 4 (planning tools): decisions made while building

The owner was away while this step was built, so the controller made these decisions on their behalf. Each line says what was decided, why, what it costs if it is wrong, and how to change it. Rework any you disagree with. The reference at the end of each line (for example T7-a) points to the build notes in `.superpowers/sdd/2026-12-05-inkcomplete-planning/`.

## Notes for the owner (read these first)

- **(a) Two devices on different versions.** An older version of Inkcomplete, on another device or in a tab left open, does not know note pages. It shows them as ordinary scenes, and if its assistant is on it can send them to Claude. It can also drop the plot grid's beats and the list of labels when it merges a change. This step cannot fix an older version. The manual (Known limits) and the privacy page tell writers to reload Inkcomplete on every device after an update. If you disagree: there is no fix in this version; a future step could refuse to sync with a version that is too old.
- **(b) Marks are joined, not chosen.** When two devices differ only in a scene's labels and complete mark, the app joins them (labels from both; complete if either said so) with one sentence, instead of showing the conflict screen. The cost: a label or complete mark taken off on one device can come back. If you disagree: send these differences to the conflict screen again (`src/sync/mergeScene.ts`), at the price of more conflict screens. (T10A-a)
- **(c) A plot grid note is not noted down on every keystroke.** Scenes and story bible entries are; plot notes are saved on Enter, when the cell is left, and when the page is hidden or closed. A browser crash while typing in a cell can lose those words. If you disagree: plot notes would need their own entry in the unsaved-text journal. (preflight F38)
- **(d) The biblical section names are parked.** BRANDING.md suggests "Genesis" for origins and "Revelations" for plot secrets in the story bible. They were not applied (see the naming rulings below). Your call.

## Rulings

### How the step was built

- Ruling: every recommended ruling in the pre-flight scan was adopted, because the plan was written before steps 2 and 3 existed and the scan read the code as built. If one is wrong, the cost is rework inside its task, which its review would catch. (PF-all)
- Ruling: two tasks were split in two: the story bible's saving and syncing (4A) apart from its screens (4B), and labels with complete marks (10A) apart from sections with note pages (10B). Why: the saving part is where text can be lost and deserved its own review. If wrong: only more reviews. (PF-split)

### Story bible (Sideworld)

- Ruling: a story bible file made by hand that starts with a `---` block the app cannot read keeps that block in the entry's text, as scenes do, instead of hiding it. Why: text the writer cannot see is as good as lost. If wrong: nothing seen. (T3-a)
- Ruling: the conflict screen's sentences for story bible entries were accepted as written, for example "These story bible entries were changed on this device and on another. Nothing has been lost: choose which text to keep." and "This entry was removed on this device. “Keep it removed” keeps the other device’s version in the trash." There is no "Keep both" for an entry. If wrong: wording only, in `src/app/ConflictView.tsx`. (T3-b)
- Ruling: a rare sync case is not fixed in this step: a scene or entry moved to the trash can come back when its trash copy and its removal reach the other device in different syncs. Why: no text is lost, it is unlikely, and the safe fix changes the live sync engine. It is in the manual's Known limits and is carried to step 8 (history and trash). If wrong: the writer moves it to the trash again. (T4A-a)
- Ruling: typo fixes protect every story bible title and other name whole, and each capitalised word of four letters or more inside a longer name ("The Salt Road" protects Salt and Road, not "The"). One-word names are always protected. Why: a wrong "fix" to a name is worse than a missed typo. Cost: typos in common words that are part of a name stay. To change: `bibleNames` in `src/app/bookContext.ts`. (T5-a)
- Ruling: a continuation, notes or a question send at most about 6,000 tokens of story bible entries, those named nearest the end of the scene first, each whole or not at all. Why: cost. Cost: with a very large cast, some named entries are left out, and an entry larger than the limit is never sent with these (a whole-book check still sends it). To change: `BIBLE_LIMITS` in `src/assistant/defaults.ts`. (T5-b)
- Ruling: there is no assistant inside a story bible entry (no fixes, continuations or notes there). Why: the assistant reads the book around a scene, and an entry has no place in it. If wrong: the editor can be given the assistant later. (preflight F16)

### Plot grid (Plotris)

- Ruling: when the same plot note was changed on two devices, the cell keeps both texts (this device's, a blank line, the other's) and says "A note on the plot grid was changed on both devices. It now holds both versions." Where one text already holds the other, the longer is kept. Why: the plan kept only this device's text and dropped the other without a word. Cost: the writer tidies a doubled note. (T7-a)
- Ruling: a plot line removed on one device while the other renamed it or wrote in it comes back whole, with a sentence. Why: notes are never dropped. Cost: a line may need removing again. (T7-b)
- Ruling: settings in the book's details file that only a newer version knows are merged by comparing both devices with the last synced copy, so a newer device's change is not undone by this version. This goes further than the pre-flight wording. Cost: none seen. (T7-c)
- Ruling: a plot note is at most 2,000 characters. Why: the book's details file is rewritten on every change, and the grid is for short notes. Cost: long notes belong on the scene card or in a note page. A note made longer by joining two versions can be shortened but not lengthened. To change: `MAX_CELL_LENGTH`. (T7-d)
- Ruling: plot notes and beats of scenes that are gone are kept in the file for ever, never cleaned up. Why: an earlier clean-up could delete a trashed scene's notes for good. Cost: a few bytes per removed scene. (T7-e)
- Ruling: removing a plot line always asks first, even when it has no notes. Why: there is no undo. Cost: one extra click. (T8-a)
- Ruling: a plot note that could not be saved is kept in a store that outlives the plot grid (and a reload of the same tab), shown with its reason and a "Discard this note" button that asks first. Escape never throws it away. Cost: a kept note can linger until the writer deals with it. (T8-b)

### Labels and complete marks

- Ruling: when two devices changed only a scene's labels and complete mark, they are joined, with the sentence "A scene’s marks were changed on both devices. Labels from both are kept, and it is complete if either device marked it." See note (b). (T10A-a)
- Ruling: the corkboard shows "k of n complete" in a group's heading only once a scene in that group is complete. Why: books that do not use complete marks look unchanged. If wrong: one line in `groupHeading` (`src/project/corkboard.ts`). (T10A-b)
- Ruling (pre-flight): the five statuses stay exactly as they are; the complete mark is a separate tick. The manual says: status is how far the draft is; complete is your own tick. Every book starts with three labels, Needs review, Rework and Sent for proofreading, with fixed ids so two devices agree on them. A label deleted on one device while it is put on a scene on the other disappears from view; this is accepted and in Known limits. (F54, F34, F48)

### Sections and note pages

- Ruling: the assistant is off inside a note page, and note pages are never sent to Claude: not as other scenes and not in a whole-book check. Why: note pages are not part of the book, and may hold things the writer never meant to share. Cost: no typo fixes in note pages. If wrong: the editor could be given the fixes alone. (T10B-a)
- Ruling: sections do not get their own groups on the corkboard. Their scenes stay in the chapter's group, each card captioned "Section 2.1 · *title*". Why: the chapter stays the unit of the corkboard, and the caption still shows the section. If wrong: a change to `corkGroups`. (T10B-b)
- Ruling: inside a chapter that holds sections, its loose scenes and its sections are numbered in one sequence (scene, section, scene → 2.1, 2.2, 2.3; the section's scenes 2.2.1 …). Why: "2.1 X" followed by "2.1.1 P" read as parent and child. Cost: numbers differ from an outline that counted scenes only. (T10B-c)
- Ruling: the same one-sequence rule applies wherever sections sit beside loose scenes, also at the top level of the book and inside an act. Why: one rule everywhere. (rr2-2)
- Ruling: a folder holding only note pages (at least one, and no scene inside it) takes no number and does not shift later numbers; an empty folder keeps its number. Why: a "Research" chapter must not become Chapter 1. (T10B-d)
- Ruling: the toolbar's Add section never makes a section at the top level. With no chapter to put it in, the button is greyed out and the binder says "Choose a chapter first." Why: a section belongs inside a chapter. Merges and older data may still produce other shapes. (T10B-e)
- Ruling (pre-flight): note pages are left out of every export planned for steps 5 and 6 (PDF, Final Draft, Fountain, Word, Markdown). They stay in the zip. (F52)

### Naming (BRANDING.md)

- Ruling: the modules map to features as follows: Sideworld is the story bible, Make a Scene is the corkboard, Plotris is the plot grid, Procrastinote is note pages, and Wordn't is reserved for the progress and statistics of step 10. The writing view keeps its plain name, Write. Make a Scene names the corkboard only, not every scene tool. (B1)
- Ruling: where a module is named as a place to go (the view tabs, a page heading, the binder's story bible heading, the note page heading), the module name comes first and the plain word follows in quieter text, for example "Plotris · plot grid"; screen readers always hear the plain word. Buttons, errors, confirmations and explanations stay plain: "Add plot line", not "Add to Plotris". (B2)
- Ruling: empty states may have one short dry line above the plain instruction, never instead of it, for example "No drama yet. Give it time." above "No scenes yet. Add a scene to start your corkboard." (B3)
- Ruling: Procrastinote is shown as a heading, "Procrastinote · note page", with the line "Feels like work. Isn’t writing.", on the scene card tab when a note page is open. A single page is still called a "note page" in buttons and menus. (10C-a)
- Held back: the biblical names Genesis and Revelations were not used for the story bible's types, because renaming the existing types would change synced data. They are allowed later only as optional heading flavour. See note (d). (B3)
- Decided in the last task: the old home line "Every book starts unfinished." was replaced everywhere by the tagline "Novel excuses for not finishing." (home screen, README, privacy page, the installed app's description), not kept beside it.
