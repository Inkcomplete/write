// The writer's notes in the text (plan D15, D17; preflight F9, F15, F17, F37, F38): the words a
// note is on are highlighted, followed live as the writer types, and the note's anchor is refreshed
// when the writer leaves.
//
// Safety, in order of importance (constraint 6):
// - Decorations only. Nothing here changes the document, adds a mark to the stored text, or calls
//   onChange; the transactions it dispatches carry no steps and `addToHistory: false`, so the undo
//   history, the unsaved journal, autosave and sync never see a note.
// - A highlight follows its words through every edit (mapped positions). When the writer's edit
//   loses them (the range becomes empty, or one step replaces all of it), the note is unplaced for
//   the rest of the visit: it is never looked for again on another copy of the words (6a review C2),
//   and no keystroke searches for it (I3). Words are looked for from the stored anchor with
//   `findAnchor` only when the document is loaded or replaced as a whole by the app (setContent;
//   never the writer's select-all and paste, re-review N3), when a note arrives or moves, and on undo
//   and redo for a note whose words the undo or redo touched, where the result is taken only when it
//   overlaps where the note was (re-review N1, C2): an undo elsewhere changes nothing for a note.
// - When the text is again exactly what was loaded (an undo back to the start), the scene counts as
//   not edited for notes: every placement is as it was loaded and nothing is refreshed (I1).
// - Refreshing an anchor (D5) writes a NEW `attach` event (useNotes.refreshAnchors), never a
//   rewrite, only for a note whose place was carried by mapping all along from where it was found,
//   whose words now differ from the stored quote; never for an unplaced note or one lost in this
//   visit; nothing at all for a document with no notes. It runs once when the editor goes (scene
//   switch, view change, book close: the extension's onDestroy, not the plugin view's, which
//   TipTap rebuilds, I2) and when the tab is hidden (F37); autosave is not involved.
// - While an IME composition is in progress nothing is dispatched and no note is activated: redraws
//   and the caret's note wait for it to end (I4).
// - AltGr (Ctrl+Alt on Windows) types letters such as ń and µ: it is never taken as a shortcut (C1).
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Node as PmNode } from '@tiptap/pm/model';
import { findAnchor, makeAnchor, matchOf, plainTextOfDoc, type PlainText, type Placement } from '../notes/anchor';
import type { Note } from '../notes/fold';
import type { TextAnchor } from '../notes/types';
import { useNotes } from '../notes/useNotes';

export interface NoteMarksOptions {
  /** Open, untrashed notes with an anchor on this document (read at each redraw). */
  notes: () => Note[];
  /** Where each note's words are now, as plain-text offsets (null: unplaced); after every change. */
  onPlacements(p: Map<string, Placement>): void;
  /** The note whose post-it is open, drawn with `postit-mark-active`. */
  activeId: () => string | null;
  /** The caret entered or left a noted passage, or a highlight was clicked. */
  onActivate(id: string | null): void;
  /**
   * Ctrl+Alt+M (Cmd+Option+M): add a note on the selected words (plain-text offsets and the anchor
   * to store), or, with nothing selected, on the whole scene or entry (null).
   */
  onAdd(range: { from: number; to: number; anchor: TextAnchor } | null): void;
  /** Ctrl+Alt+N (Cmd+Option+N, F15): the note at the caret, or null (“No note here.”). */
  onJump(noteId: string | null): void;
}

/** One noted passage as the editor follows it. */
interface Tracked {
  id: string;
  /** What the note is on, kept from when it was tracked, for the refresh (6a review M3). */
  target: { kind: 'scene' | 'entry'; id: string };
  /** The anchor as stored in the note file. */
  anchor: TextAnchor;
  /** Document positions of the words now; null: unplaced. */
  range: { from: number; to: number } | null;
  /** The writer's edit lost the words in this visit: unplaced until undo, redo or a reload finds them. */
  lost: boolean;
  /** Where the words were when they were lost (followed through later changes); null when never placed here. */
  lostAt: number | null;
}

interface MarksState {
  tracked: Tracked[];
  decorations: DecorationSet;
  /** The document differs from the one loaded (only then is an anchor refreshed, D5). */
  edited: boolean;
  /** The document as loaded (or last replaced by the app), and its notes' placements then. */
  loaded: PmNode;
  loadedTracked: Tracked[];
  /** Bumped whenever a placement may have changed. */
  version: number;
}

interface MarksMeta {
  /** Read the notes and the active note again. */
  redraw: true;
}

export const noteMarksKey = new PluginKey<MarksState>('inkcompleteNoteMarks');

const anchorKey = (a: TextAnchor): string => JSON.stringify([a.quote, a.prefix, a.suffix, a.start]);

function anchorOf(note: Note): { anchor: TextAnchor; target: Tracked['target'] } | null {
  const t = note.target;
  return (t?.kind === 'scene' || t?.kind === 'entry') && t.anchor ? { anchor: t.anchor, target: { kind: t.kind, id: t.id } } : null;
}

/** A tracked note found afresh from its stored anchor. */
function found(plain: PlainText, base: Pick<Tracked, 'id' | 'target' | 'anchor'>): Tracked {
  return { id: base.id, target: base.target, anchor: base.anchor, range: rangeFromPlacement(plain, findAnchor(plain.text, base.anchor)), lost: false, lostAt: null };
}

function rangeFromPlacement(plain: PlainText, p: Placement): { from: number; to: number } | null {
  if (!p) return null;
  const from = plain.toPos(p.from);
  const to = plain.toPos(p.to);
  return to > from ? { from, to } : null;
}

/** Placements in plain-text offsets, with how the words compare with the stored quote. */
function placementsOf(doc: PmNode, tracked: Tracked[]): Map<string, Placement> {
  const out = new Map<string, Placement>();
  let plain: PlainText | null = null;
  for (const t of tracked) {
    if (!t.range) {
      out.set(t.id, null);
      continue;
    }
    plain ??= plainTextOfDoc(doc);
    const from = plain.toOffset(t.range.from);
    const to = plain.toOffset(t.range.to);
    const words = plain.text.slice(from, to);
    const match = matchOf(words, t.anchor.quote);
    out.set(t.id, { from, to, exact: match === 'exact', match });
  }
  return out;
}

/** One inline decoration per stretch covered by the same notes, so overlapping notes stack (F9). */
function decorate(doc: PmNode, tracked: Tracked[], active: string | null): DecorationSet {
  const placed = tracked.filter((t) => t.range);
  if (!placed.length) return DecorationSet.empty;
  const cuts = [...new Set(placed.flatMap((t) => [t.range!.from, t.range!.to]))].sort((a, b) => a - b);
  const decorations: Decoration[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const from = cuts[i]!;
    const to = cuts[i + 1]!;
    const ids = placed.filter((t) => t.range!.from <= from && t.range!.to >= to).map((t) => t.id);
    if (!ids.length) continue;
    const cls = ids.includes(active ?? '') ? 'postit-mark postit-mark-active' : 'postit-mark';
    decorations.push(Decoration.inline(from, to, { class: cls, 'data-note-ids': ids.join(' ') }));
  }
  return DecorationSet.create(doc, decorations);
}

/** Tracked notes for the notes given now: ones already followed keep their live range. */
function track(doc: PmNode, notes: Note[], prev: Tracked[]): Tracked[] {
  const before = new Map(prev.map((t) => [t.id, t]));
  let plain: PlainText | null = null;
  const out: Tracked[] = [];
  for (const note of notes) {
    const a = anchorOf(note);
    if (!a) continue;
    const had = before.get(note.id);
    // Already followed with the same anchor: kept as it is, placed or not (no search, C2, I3).
    if (had && anchorKey(had.anchor) === anchorKey(a.anchor) && had.target.kind === a.target.kind && had.target.id === a.target.id) {
      out.push(had);
      continue;
    }
    plain ??= plainTextOfDoc(doc);
    out.push(found(plain, { id: note.id, target: a.target, anchor: a.anchor }));
  }
  return out;
}

/**
 * A passage through a change, or null when it is lost: emptied, or every one of its characters
 * replaced in one step (ProseMirror would put a replaced range on the new words, which are other
 * words), or left holding no character at all (only the boundary between two lines or paragraphs,
 * which a change in the script editor can leave; Task 11b).
 */
function mapRange(tr: Transaction, range: { from: number; to: number }): { from: number; to: number } | null {
  let { from, to } = range;
  for (const map of tr.mapping.maps) {
    let replaced = false;
    map.forEach((oldStart, oldEnd) => {
      if (oldStart <= from && oldEnd >= to) replaced = true;
    });
    if (replaced) return null;
    from = map.map(from, 1);
    to = map.map(to, -1);
    if (to <= from) return null;
  }
  return tr.doc.textBetween(from, to) ? { from, to } : null;
}

/**
 * The app replaced the whole document (TipTap's setContent, which marks its transaction with
 * `preventUpdate`): its words come from outside. The writer's own select-all then paste or typing is
 * an edit like any other (6a re-review N3).
 */
function replacesAll(tr: Transaction): boolean {
  if (tr.getMeta('preventUpdate') === undefined) return false;
  const size = tr.before.content.size;
  let all = false;
  tr.mapping.maps[0]?.forEach((oldStart, oldEnd) => {
    if (oldStart <= 0 && oldEnd >= size) all = true;
  });
  return all && size > 0;
}

/** An undo or redo (prosemirror-history marks its own transactions). */
const isHistory = (tr: Transaction): boolean => tr.getMeta('history$') !== undefined;

/**
 * The meta an editor puts on a transaction of its own that rewrites text without the writer changing
 * any word: the script editor's retyping (capitals, a parenthetical's brackets) and settling (a
 * forcing mark, a line split at a line break), which can replace a whole line in one step (F17,
 * Task 11b). A note whose words such a transaction loses is looked for again from its stored anchor,
 * and the result is taken only where that transaction wrote; a note lost before it stays lost.
 */
export const WORDS_KEPT_META = 'noteMarksWordsKept';
const keepsWords = (tr: Transaction): boolean => tr.getMeta(WORDS_KEPT_META) === true;

/** The stretches of the new document a change wrote (each step's new range, followed to the end). */
function changedRanges(tr: Transaction): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  tr.mapping.maps.forEach((map, i) => {
    const rest = tr.mapping.slice(i + 1);
    map.forEach((_os, _oe, newStart, newEnd) => out.push({ from: rest.map(newStart, -1), to: rest.map(newEnd, 1) }));
  });
  return out;
}

const touches = (a: { from: number; to: number }, b: { from: number; to: number }) => a.from <= b.to && b.from <= a.to;

/**
 * Follows each tracked passage through a change. An edit that loses the words leaves the note
 * unplaced and searches nothing (C2, I3); an unplaced note stays unplaced. On undo and redo, a note
 * whose words the change touched (or a lost note whose place it wrote over) is looked for from its
 * stored anchor, and the result is taken only when it overlaps where the note was; any other note
 * keeps its mapped state (6a re-review N1). A whole new document from the app places every note afresh.
 */
function mapTracked(tr: Transaction, tracked: Tracked[]): Tracked[] {
  let plain: PlainText | null = null;
  const text = () => (plain ??= plainTextOfDoc(tr.doc));
  if (replacesAll(tr)) return tracked.map((t) => found(text(), t));
  const history = isHistory(tr);
  const kept = !history && keepsWords(tr);
  const changed = history || kept ? changedRanges(tr) : [];
  return tracked.map((t) => {
    const mapped = t.range && mapRange(tr, t.range);
    // Where the words are, or were: the mapped range, else the point they collapsed to.
    const point = t.range ? tr.mapping.map(t.range.from, -1) : t.lostAt === null ? null : tr.mapping.map(t.lostAt, -1);
    const next: Tracked = mapped
      ? mapped.from === t.range!.from && mapped.to === t.range!.to
        ? t
        : { ...t, range: mapped }
      : t.range
        ? { ...t, range: null, lost: true, lostAt: point }
        : point === t.lostAt
          ? t
          : { ...t, lostAt: point };
    if (kept) {
      // Only a note this very transaction lost, found again inside what it wrote where it was.
      if (mapped || !t.range || point === null) return next;
      const wrote = changed.filter((c) => touches(c, { from: point, to: point }));
      const again = wrote.length ? rangeFromPlacement(text(), findAnchor(text().text, t.anchor)) : null;
      return again && wrote.some((c) => c.from <= again.from && again.to <= c.to) ? { ...t, range: again } : next;
    }
    if (!history) return next;
    const where = mapped ?? (point === null ? null : { from: point, to: point });
    if (!where || !changed.some((c) => touches(c, where))) return next;
    const again = rangeFromPlacement(text(), findAnchor(text().text, t.anchor));
    return again && touches(again, where) ? { ...next, range: again } : next;
  });
}

/** The notes whose words cover `pos` (inclusive at both ends), the shortest passage first. */
/**
 * The notes at `pos`, or over `pos`..`end` when words are selected: a caret or click just after the
 * last noted word is not in the note (6a M4); words selected up to it are.
 */
function notesAt(state: EditorState, pos: number, end = pos): string[] {
  const tracked = noteMarksKey.getState(state)?.tracked ?? [];
  const inside = (r: { from: number; to: number }) => (end > pos ? pos < r.to && r.from < end : r.from <= pos && pos < r.to);
  return tracked
    .filter((t) => t.range && inside(t.range))
    .sort((a, b) => a.range!.to - a.range!.from - (b.range!.to - b.range!.from))
    .map((t) => t.id);
}

/**
 * The anchors to refresh (D5, F17): notes this editor changed the words of, whose highlighted
 * words now differ from the stored quote. Never an unplaced note, never one whose words were lost
 * in this visit (even if undo brought them back), never an empty range.
 */
export function pendingAnchorChanges(state: EditorState): { noteId: string; anchor: TextAnchor }[] {
  const s = noteMarksKey.getState(state);
  if (!s || !s.edited || !s.tracked.length) return [];
  let plain: PlainText | null = null;
  const out: { noteId: string; anchor: TextAnchor }[] = [];
  for (const t of s.tracked) {
    if (!t.range || t.lost) continue;
    plain ??= plainTextOfDoc(state.doc);
    const from = plain.toOffset(t.range.from);
    const to = plain.toOffset(t.range.to);
    if (to <= from) continue;
    if (plain.text.slice(from, to) === t.anchor.quote) continue;
    out.push({ noteId: t.id, anchor: makeAnchor(plain.text, from, to) });
  }
  return out;
}

/** Document positions of each placed note's words, for the margin (`coordsAtPos`). */
export function noteMarkRanges(state: EditorState): Map<string, { from: number; to: number }> {
  const out = new Map<string, { from: number; to: number }>();
  for (const t of noteMarksKey.getState(state)?.tracked ?? []) if (t.range) out.set(t.id, t.range);
  return out;
}

/** Views waiting for a composition to end before they redraw (one listener each). */
const waitingViews = new WeakSet<EditorView>();

/**
 * Asks the editor to read its notes and active note again (a meta-only, history-free transaction).
 * During an IME composition it waits for the composition to end (6a review I4): call it freely.
 */
export function redrawNoteMarks(view: EditorView): void {
  if (view.isDestroyed) return;
  if (view.composing) {
    if (waitingViews.has(view)) return;
    waitingViews.add(view);
    const dom = view.dom;
    const done = () => {
      dom.removeEventListener('compositionend', done);
      waitingViews.delete(view);
      // After ProseMirror has read the composed text.
      setTimeout(() => redrawNoteMarks(view));
    };
    dom.addEventListener('compositionend', done);
    return;
  }
  view.dispatch(view.state.tr.setMeta(noteMarksKey, { redraw: true } satisfies MarksMeta).setMeta('addToHistory', false));
}

/**
 * Ctrl+Alt+<key> or Cmd+Option+<key>, matched by key position so Option's characters do not matter.
 * Never AltGr, which Windows reports as Ctrl+Alt and which types letters (ń, µ) (6a review C1).
 */
const chord = (e: KeyboardEvent, code: string) =>
  e.code === code && e.altKey && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.getModifierState?.('AltGraph');

/** Quotes already written by a refresh, per editor, so one change is written once (6a review I2). */
const writtenBy = new WeakMap<Editor, Map<string, string>>();

/** Writes the anchors whose words changed (D5): one new `attach` event each, never a rewrite. */
function refreshFrom(editor: Editor): void {
  if (!editor.state) return;
  const s = noteMarksKey.getState(editor.state);
  if (!s) return;
  const written = writtenBy.get(editor) ?? new Map<string, string>();
  writtenBy.set(editor, written);
  const byId = new Map(s.tracked.map((t) => [t.id, t]));
  const out: Parameters<ReturnType<typeof useNotes.getState>['refreshAnchors']>[0] = [];
  for (const c of pendingAnchorChanges(editor.state)) {
    if (written.get(c.noteId) === c.anchor.quote) continue;
    const t = byId.get(c.noteId)!.target;
    // The note must still be on this scene or entry (M3): the refresh runs as the app moves on.
    // (A note the open book does not have is dropped by refreshAnchors itself.)
    const note = useNotes.getState().notes.find((n) => n.id === c.noteId);
    if (note && (note.target?.kind !== t.kind || note.target.id !== t.id)) continue;
    out.push({ noteId: c.noteId, target: { kind: t.kind, id: t.id, anchor: c.anchor } });
    written.set(c.noteId, c.anchor.quote);
  }
  if (!out.length) return;
  void useNotes
    .getState()
    .refreshAnchors(out)
    .catch((e: unknown) => console.error(e));
}

class NoteMarksView {
  private lastVersion = -1;
  private lastCaretNote: string | null = null;
  private destroyed = false;
  private readonly unsubscribe: () => void;
  private readonly onCompositionEnd = () => {
    // After ProseMirror has read the composed text: the caret's note, held back while composing.
    setTimeout(() => {
      if (!this.destroyed && !this.view.isDestroyed) this.activateAtCaret();
    });
  };

  constructor(
    private readonly view: EditorView,
    private readonly opts: NoteMarksOptions,
  ) {
    // Notes arrive, change or leave (an action, a sync pass): read them again (F38).
    this.unsubscribe = useNotes.subscribe((s, prev) => {
      if (s.notes !== prev.notes && !this.view.isDestroyed) redrawNoteMarks(this.view);
    });
    view.dom.addEventListener('compositionend', this.onCompositionEnd);
    // Not while the editor is being built (it may be built during a render, 6a review M1).
    queueMicrotask(() => {
      if (!this.destroyed && !this.view.isDestroyed) this.report();
    });
  }

  update(view: EditorView, prev: EditorState): void {
    this.report();
    if (!view.state.selection.eq(prev.selection) || view.state.doc !== prev.doc) this.activateAtCaret();
  }

  /** The caret entered or left a noted passage; never during a composition (I4). */
  private activateAtCaret(): void {
    if (this.view.composing) return;
    const { from, to } = this.view.state.selection;
    const caret = notesAt(this.view.state, from, to)[0] ?? null;
    if (caret !== this.lastCaretNote) {
      this.lastCaretNote = caret;
      this.opts.onActivate(caret);
    }
  }

  private report(): void {
    const s = noteMarksKey.getState(this.view.state);
    if (!s || s.version === this.lastVersion) return;
    this.lastVersion = s.version;
    this.opts.onPlacements(placementsOf(this.view.state.doc, s.tracked));
  }

  destroy(): void {
    this.destroyed = true;
    this.unsubscribe();
    this.view.dom.removeEventListener('compositionend', this.onCompositionEnd);
  }
}

function noteMarksPlugin(opts: NoteMarksOptions): Plugin<MarksState> {
  return new Plugin<MarksState>({
    key: noteMarksKey,
    state: {
      init(_config, state) {
        const tracked = track(state.doc, opts.notes(), []);
        return {
          tracked,
          decorations: decorate(state.doc, tracked, opts.activeId()),
          edited: false,
          loaded: state.doc,
          loadedTracked: tracked,
          version: 0,
        };
      },
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(noteMarksKey) as MarksMeta | undefined;
        if (!tr.docChanged && !meta) return prev;
        let tracked = prev.tracked;
        let { loaded, loadedTracked } = prev;
        let edited = prev.edited;
        if (tr.docChanged) {
          tracked = mapTracked(tr, tracked);
          if (replacesAll(tr)) {
            // A new document from the app: the new starting point.
            loaded = tr.doc;
            loadedTracked = tracked;
            edited = false;
          } else if (tr.doc.eq(loaded)) {
            // Back to the text as loaded (undo): not edited, every placement as it was then (re-review I1).
            const then = new Map(loadedTracked.map((t) => [t.id, t]));
            tracked = tracked.map((t) => {
              const was = then.get(t.id);
              return was && anchorKey(was.anchor) === anchorKey(t.anchor) ? was : t;
            });
            edited = false;
          } else edited = true;
        }
        if (meta?.redraw) tracked = track(state.doc, opts.notes(), tracked);
        const sameRanges =
          tracked.length === prev.tracked.length && tracked.every((t, i) => t === prev.tracked[i] || sameRange(t, prev.tracked[i]!));
        // Mapped like the text when nothing else moved, so a composition's spans are left alone.
        const decorations =
          tr.docChanged && !meta && sameRangesAfterMap(tr, prev.tracked, tracked)
            ? prev.decorations.map(tr.mapping, tr.doc)
            : decorate(state.doc, tracked, opts.activeId());
        return {
          tracked,
          decorations,
          edited,
          loaded,
          loadedTracked,
          version: tr.docChanged || !sameRanges ? prev.version + 1 : prev.version,
        };
      },
    },
    view: (view) => new NoteMarksView(view, opts),
    props: {
      decorations: (state) => noteMarksKey.getState(state)?.decorations,
      handleKeyDown(view, e) {
        if (chord(e, 'KeyM')) {
          const { from, to } = view.state.selection;
          const plain = plainTextOfDoc(view.state.doc);
          const a = plain.toOffset(from);
          const b = plain.toOffset(to);
          opts.onAdd(b > a && plain.text.slice(a, b).trim() ? { from: a, to: b, anchor: makeAnchor(plain.text, a, b) } : null);
          return true;
        }
        if (chord(e, 'KeyN')) {
          opts.onJump(notesAt(view.state, view.state.selection.from, view.state.selection.to)[0] ?? null);
          return true;
        }
        return false;
      },
      handleClick(view, pos) {
        const id = notesAt(view.state, pos)[0];
        if (id) opts.onActivate(id);
        return false; // the caret goes where it was clicked, as always
      },
    },
  });
}

const sameRange = (a: Tracked, b: Tracked) =>
  a.id === b.id && a.range?.from === b.range?.from && a.range?.to === b.range?.to;

/** Every passage is where plain mapping would put it: the old decorations can simply be mapped. */
function sameRangesAfterMap(tr: Transaction, before: Tracked[], after: Tracked[]): boolean {
  if (before.length !== after.length) return false;
  return before.every((b, i) => {
    const a = after[i]!;
    if (!b.range || !a.range) return !b.range && !a.range;
    return a.range.from === tr.mapping.map(b.range.from, 1) && a.range.to === tr.mapping.map(b.range.to, -1);
  });
}

/** The TipTap extension: give it to `SceneEditor` as `noteMarks` (and later `ScriptEditor`, Task 11b). */
export const NoteMarks = Extension.create<NoteMarksOptions, { onHidden: (() => void) | null }>({
  name: 'noteMarks',
  addOptions: () => ({
    notes: () => [],
    onPlacements: () => undefined,
    activeId: () => null,
    onActivate: () => undefined,
    onAdd: () => undefined,
    onJump: () => undefined,
  }),
  addStorage: () => ({ onHidden: null }),
  addProseMirrorPlugins() {
    return [noteMarksPlugin(this.options)];
  },
  // Once per editor (TipTap rebuilds plugin views when plugins are registered, I2): the refresh is
  // tied to the editor going away and to the tab being hidden, never to a plugin view.
  onBeforeCreate() {
    const editor = this.editor;
    const onHidden = () => {
      if (document.visibilityState === 'hidden' && !editor.isDestroyed) refreshFrom(editor);
    };
    this.storage.onHidden = onHidden;
    document.addEventListener('visibilitychange', onHidden);
  },
  onDestroy() {
    if (this.storage.onHidden) document.removeEventListener('visibilitychange', this.storage.onHidden);
    this.storage.onHidden = null;
    refreshFrom(this.editor);
  },
});
