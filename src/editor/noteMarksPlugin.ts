// The writer's notes in the text (plan D15, D17; preflight F9, F15, F17, F37, F38): the words a
// note is on are highlighted, followed live as the writer types, and the note's anchor is refreshed
// when the writer leaves.
//
// Safety, in order of importance (constraint 6):
// - Decorations only. Nothing here changes the document, adds a mark to the stored text, or calls
//   onChange; the transactions it dispatches carry no steps and `addToHistory: false`, so the undo
//   history, the unsaved journal, autosave and sync never see a note.
// - A highlight follows its words through every edit (mapped positions). When mapping loses them
//   (the range becomes empty), the words are looked for again from the stored anchor with
//   `findAnchor` on the new plain text; when they are not found the note is unplaced. It never
//   points at other words by itself.
// - Refreshing an anchor (D5) writes a NEW `attach` event (useNotes.refreshAnchors), never a
//   rewrite, only for a note whose words this editor changed and whose highlight's words now
//   differ from the stored quote; never for an unplaced note; nothing at all for a document with
//   no notes. It runs when the editor closes (scene switch, view change, book close) and when the
//   tab is hidden (F37); autosave is not involved.
// - While an IME composition is in progress, redraws asked for from outside wait for it to end.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Node as PmNode } from '@tiptap/pm/model';
import { findAnchor, makeAnchor, plainTextOfDoc, type PlainText, type Placement } from '../notes/anchor';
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
  /** The anchor as stored in the note file. */
  anchor: TextAnchor;
  /** Document positions of the words now; null: unplaced. */
  range: { from: number; to: number } | null;
}

interface MarksState {
  tracked: Tracked[];
  decorations: DecorationSet;
  /** The document was changed in this editor (only then is an anchor refreshed, D5). */
  edited: boolean;
  /** Bumped whenever a placement may have changed. */
  version: number;
}

interface MarksMeta {
  /** Read the notes and the active note again. */
  redraw: true;
}

export const noteMarksKey = new PluginKey<MarksState>('inkcompleteNoteMarks');

const anchorKey = (a: TextAnchor): string => JSON.stringify([a.quote, a.prefix, a.suffix, a.start]);

function anchorOf(note: Note): TextAnchor | null {
  const t = note.target;
  return (t?.kind === 'scene' || t?.kind === 'entry') && t.anchor ? t.anchor : null;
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
    const match = words === t.anchor.quote ? 'exact' : words.toLowerCase() === t.anchor.quote.toLowerCase() ? 'near' : 'changed';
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
    const anchor = anchorOf(note);
    if (!anchor) continue;
    const had = before.get(note.id);
    if (had && anchorKey(had.anchor) === anchorKey(anchor) && had.range) {
      out.push(had);
      continue;
    }
    plain ??= plainTextOfDoc(doc);
    out.push({ id: note.id, anchor, range: rangeFromPlacement(plain, findAnchor(plain.text, anchor)) });
  }
  return out;
}

/**
 * A passage through a change, or null when it is lost: emptied, or every one of its characters
 * replaced in one step (ProseMirror would put a replaced range on the new words, which are other
 * words).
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
  return { from, to };
}

/** Follows each tracked passage through a change; lost or unplaced ones are looked for again (F17). */
function mapTracked(tr: Transaction, tracked: Tracked[]): Tracked[] {
  let plain: PlainText | null = null;
  return tracked.map((t) => {
    const mapped = t.range && mapRange(tr, t.range);
    if (mapped) return mapped.from === t.range!.from && mapped.to === t.range!.to ? t : { ...t, range: mapped };
    plain ??= plainTextOfDoc(tr.doc);
    return { ...t, range: rangeFromPlacement(plain, findAnchor(plain.text, t.anchor)) };
  });
}

/** The notes whose words cover `pos` (inclusive at both ends), the shortest passage first. */
function notesAt(state: EditorState, pos: number): string[] {
  const tracked = noteMarksKey.getState(state)?.tracked ?? [];
  return tracked
    .filter((t) => t.range && t.range.from <= pos && pos <= t.range.to)
    .sort((a, b) => a.range!.to - a.range!.from - (b.range!.to - b.range!.from))
    .map((t) => t.id);
}

/**
 * The anchors to refresh (D5, F17): notes this editor changed the words of, whose highlighted
 * words now differ from the stored quote. Never an unplaced note, never an empty range.
 */
export function pendingAnchorChanges(state: EditorState): { noteId: string; anchor: TextAnchor }[] {
  const s = noteMarksKey.getState(state);
  if (!s || !s.edited || !s.tracked.length) return [];
  let plain: PlainText | null = null;
  const out: { noteId: string; anchor: TextAnchor }[] = [];
  for (const t of s.tracked) {
    if (!t.range) continue;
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

/** Asks the editor to read its notes and active note again (a meta-only, history-free transaction). */
export function redrawNoteMarks(view: EditorView): void {
  if (view.isDestroyed) return;
  view.dispatch(view.state.tr.setMeta(noteMarksKey, { redraw: true } satisfies MarksMeta).setMeta('addToHistory', false));
}

/** Ctrl+Alt+<key> or Cmd+Option+<key>, matched by key position so Option's characters do not matter. */
const chord = (e: KeyboardEvent, code: string) => e.code === code && e.altKey && (e.ctrlKey || e.metaKey) && !e.shiftKey;

class NoteMarksView {
  private lastVersion = -1;
  private lastCaretNote: string | null = null;
  private waitingForComposition = false;
  /** Quotes already written by a refresh from this editor, so one change is written once. */
  private written = new Map<string, string>();
  private readonly unsubscribe: () => void;
  private readonly onHidden = () => {
    if (document.visibilityState === 'hidden') this.refresh();
  };
  private readonly onCompositionEnd = () => {
    if (!this.waitingForComposition) return;
    this.waitingForComposition = false;
    // After ProseMirror has read the composed text.
    setTimeout(() => redrawNoteMarks(this.view));
  };

  constructor(
    private readonly view: EditorView,
    private readonly opts: NoteMarksOptions,
  ) {
    // Notes arrive, change or leave (an action, a sync pass): read them again (F38).
    this.unsubscribe = useNotes.subscribe((s, prev) => {
      if (s.notes !== prev.notes) this.requestRedraw();
    });
    document.addEventListener('visibilitychange', this.onHidden);
    view.dom.addEventListener('compositionend', this.onCompositionEnd);
    this.report();
  }

  requestRedraw(): void {
    if (this.view.isDestroyed) return;
    if (this.view.composing) {
      this.waitingForComposition = true;
      return;
    }
    redrawNoteMarks(this.view);
  }

  update(view: EditorView, prev: EditorState): void {
    this.report();
    if (!view.state.selection.eq(prev.selection) || view.state.doc !== prev.doc) {
      const caret = notesAt(view.state, view.state.selection.head)[0] ?? null;
      if (caret !== this.lastCaretNote) {
        this.lastCaretNote = caret;
        this.opts.onActivate(caret);
      }
    }
  }

  private report(): void {
    const s = noteMarksKey.getState(this.view.state);
    if (!s || s.version === this.lastVersion) return;
    this.lastVersion = s.version;
    this.opts.onPlacements(placementsOf(this.view.state.doc, s.tracked));
  }

  /** Writes the anchors whose words changed (D5): one new `attach` event each, never a rewrite. */
  refresh(): void {
    const changes = pendingAnchorChanges(this.view.state).filter((c) => this.written.get(c.noteId) !== c.anchor.quote);
    if (!changes.length) return;
    const byId = new Map(this.opts.notes().map((n) => [n.id, n]));
    const out: Parameters<ReturnType<typeof useNotes.getState>['refreshAnchors']>[0] = [];
    for (const c of changes) {
      const t = byId.get(c.noteId)?.target;
      if (t?.kind !== 'scene' && t?.kind !== 'entry') continue;
      out.push({ noteId: c.noteId, target: { kind: t.kind, id: t.id, anchor: c.anchor } });
      this.written.set(c.noteId, c.anchor.quote);
    }
    if (!out.length) return;
    void useNotes
      .getState()
      .refreshAnchors(out)
      .catch((e: unknown) => console.error(e));
  }

  destroy(): void {
    this.unsubscribe();
    document.removeEventListener('visibilitychange', this.onHidden);
    this.view.dom.removeEventListener('compositionend', this.onCompositionEnd);
    this.refresh();
  }
}

function noteMarksPlugin(opts: NoteMarksOptions): Plugin<MarksState> {
  return new Plugin<MarksState>({
    key: noteMarksKey,
    state: {
      init(_config, state) {
        const tracked = track(state.doc, opts.notes(), []);
        return { tracked, decorations: decorate(state.doc, tracked, opts.activeId()), edited: false, version: 0 };
      },
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(noteMarksKey) as MarksMeta | undefined;
        if (!tr.docChanged && !meta) return prev;
        let tracked = prev.tracked;
        if (tr.docChanged) tracked = mapTracked(tr, tracked);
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
          edited: prev.edited || tr.docChanged,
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
          opts.onJump(notesAt(view.state, view.state.selection.head)[0] ?? null);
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
export const NoteMarks = Extension.create<NoteMarksOptions>({
  name: 'noteMarks',
  addOptions: () => ({
    notes: () => [],
    onPlacements: () => undefined,
    activeId: () => null,
    onActivate: () => undefined,
    onAdd: () => undefined,
    onJump: () => undefined,
  }),
  addProseMirrorPlugins() {
    return [noteMarksPlugin(this.options)];
  },
});
