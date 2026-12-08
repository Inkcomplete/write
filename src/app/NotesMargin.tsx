// The notes beside the text (plan D15, D17; preflight F7, F8, F36, F40): the open post-its of the
// scene, note page or story bible entry in the editor, each lined up with its words where the
// editor pane has room, else behind `Notes · <n>` as a panel over the text. The highlights in the
// text are the NoteMarks plugin's (src/editor/noteMarksPlugin.ts); this side owns everything the
// writer sees and does: adding, jumping, the margin's layout and its remembered preference.
//
// Nothing here changes the writer's text (constraint 6): it reads the editor's state, and moves its
// selection only for `Go to text`, `Escape` on a post-it and a `?note=` link. Every note action
// writes one note event through useNotes.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import PostIt from './PostIt';
import { NoteBox } from './NoteBox';
import { AttachDialog } from './AttachDialog';
import { announceNote } from './NoteLive';
import { layoutMargin } from './marginLayout';
import { useBookShape } from './bookShape';
import { useRoute } from './router';
import { useFindSelection } from './findSelection';
import { useNotes } from '../notes/useNotes';
import { onText } from '../notes/place';
import { makeAnchor, plainTextOfDoc, type Placement } from '../notes/anchor';
import { noteMarkRanges, redrawNoteMarks, type NoteMarksOptions } from '../editor/noteMarksPlugin';
import type { Note } from '../notes/fold';
import type { NoteTarget, TextAnchor } from '../notes/types';

/** Whether the notes beside the text are shown when they fit, remembered on this device (F7). */
export const NOTES_MARGIN_KEY = 'inkcomplete:notes-margin';
export type MarginPreference = 'shown' | 'hidden';

export function marginPreference(): MarginPreference {
  try {
    return localStorage.getItem(NOTES_MARGIN_KEY) === 'hidden' ? 'hidden' : 'shown';
  } catch {
    return 'shown';
  }
}

export function setMarginPreference(p: MarginPreference): void {
  try {
    localStorage.setItem(NOTES_MARGIN_KEY, p);
  } catch {
    // Storage blocked: the choice lasts until the page is left.
  }
}

/** The editor pane's content width at which the margin fits beside the text (F8): prose, script. */
export const MARGIN_FITS_PROSE = 736;
export const MARGIN_FITS_SCRIPT = 816;

export function marginFits(contentWidth: number, script = false): boolean {
  return contentWidth >= (script ? MARGIN_FITS_SCRIPT : MARGIN_FITS_PROSE);
}

/** A Mac (or iPad) keyboard: shortcuts are named with Cmd and Option there. */
export function isMac(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || '';
  return /mac|iphone|ipad/i.test(platform);
}

/** The add-a-note shortcut as this keyboard names it. */
export const addNoteKeys = (): string => (isMac() ? 'Cmd+Option+M' : 'Ctrl+Alt+M');

/** What the editor holds: a scene, a note page or a story bible entry. */
export type TextKind = 'scene' | 'notePage' | 'entry';

const WHAT: Record<TextKind, string> = { scene: 'scene', notePage: 'note page', entry: 'entry' };

/** A note on this scene or entry that the margin shows: not trashed, not a reply whose note is missing. */
function isOn(note: Note, kind: 'scene' | 'entry', id: string): boolean {
  const t = note.target;
  return !note.trashed && !note.missingNote && t !== null && t.kind === kind && t.id === id;
}

const anchorOf = (note: Note): TextAnchor | null => {
  const t = note.target;
  return (t?.kind === 'scene' || t?.kind === 'entry') && t.anchor ? t.anchor : null;
};

const samePlacements = (a: Map<string, Placement>, b: Map<string, Placement>): boolean => {
  if (a.size !== b.size) return false;
  for (const [id, p] of a) {
    if (!b.has(id)) return false;
    const q = b.get(id)!;
    if (p === null || q === null ? p !== q : p.from !== q.from || p.to !== q.to || p.match !== q.match) return false;
  }
  return true;
};

const sameTops = (a: Map<string, number>, b: Map<string, number>): boolean =>
  a.size === b.size && [...b].every(([id, top]) => a.get(id) === top);

/** The selected words as an anchor to store, or null when nothing (or only white space) is selected. */
export function selectionAnchor(editor: Editor): TextAnchor | null {
  const { from, to } = editor.state.selection;
  if (to <= from) return null;
  const plain = plainTextOfDoc(editor.state.doc);
  const a = plain.toOffset(from);
  const b = plain.toOffset(to);
  return b > a && plain.text.slice(a, b).trim() ? makeAnchor(plain.text, a, b) : null;
}

const viewOf = (editor: Editor | null) => (editor && !editor.isDestroyed ? editor.view : null);

/** What the notes give the editor and its surroundings. */
export interface TextNotes {
  /** For `SceneEditor`'s `noteMarks`: the same object for the life of the host. */
  noteMarks: NoteMarksOptions;
  /** For `SceneEditor`'s `onEditor`. */
  onEditor(editor: Editor | null): void;
  /** `Add a note` and `Notes · <n>`, for the scene header (or the row above an entry's text). */
  bar: ReactNode;
  /** The margin itself, placed right after the editor. */
  margin: ReactNode;
  /** The margin is shown as a column beside the text. */
  beside: boolean;
}

/**
 * Holds the notes of one scene, note page or entry while it is open. Give it a `key` per scene or
 * entry; `pane` is the editor pane, measured to decide whether the margin fits beside the text
 * (wider for a screenplay scene, `script`: F8).
 */
export function TextNotesHost({
  projectId,
  kind,
  id,
  pane,
  script = false,
  children,
}: {
  projectId: string;
  kind: TextKind;
  id: string;
  pane: RefObject<HTMLElement | null>;
  script?: boolean;
  children(notes: TextNotes): ReactNode;
}) {
  const targetKind: 'scene' | 'entry' = kind === 'entry' ? 'entry' : 'scene';
  const what = WHAT[kind];
  const book = useBookShape(projectId);
  const loadedFor = useNotes((s) => s.projectId);
  const all = useNotes((s) => s.notes);
  const mine = useMemo(() => all.filter((n) => isOn(n, targetKind, id)), [all, targetKind, id]);
  const open = useMemo(() => mine.filter((n) => n.status === 'open'), [mine]);
  const resolved = useMemo(() => mine.filter((n) => n.status === 'resolved'), [mine]);

  const [editor, setEditor] = useState<Editor | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const [placements, setPlacements] = useState<Map<string, Placement>>(() => new Map());
  const [active, setActiveNow] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  const [adding, setAdding] = useState<{ anchor: TextAnchor | null } | null>(null);
  const [attaching, setAttaching] = useState<Note | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);
  const [pref, setPref] = useState<MarginPreference>(marginPreference);
  /** Shown or hidden for this scene by the writer (toggle, adding, jumping, a link); null: as the preference says. */
  const [override, setOverride] = useState<boolean | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [paneWidth, setPaneWidth] = useState(0);
  const [layout, setLayout] = useState<{ tops: Map<string, number>; height: number } | null>(null);

  const asideId = useId();
  const aside = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const notesButton = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  /** Where focus goes after the add box closes: the text, or the button that opened it. */
  const addOpener = useRef<'editor' | HTMLElement | null>(null);
  /** The panel was opened only to add a note: it closes again after. */
  const panelForAdd = useRef(false);
  const focusNote = useRef<string | null>(null);
  const focusClose = useRef(false);

  const wide = marginFits(paneWidth, script);
  const beside = wide && (override ?? (pref === 'shown' && open.length > 0));
  const visible = wide ? beside : panelOpen;

  // How wide the editor pane's content is, as it changes (F8).
  useLayoutEffect(() => {
    const el = pane.current;
    if (!el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      const width = el.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      setPaneWidth(Math.max(0, width));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [pane]);

  const setActive = useCallback((next: string | null) => {
    if (activeRef.current === next) return;
    activeRef.current = next;
    setActiveNow(next);
    // Outside the editor's own update: the highlight of the active note is drawn again.
    queueMicrotask(() => {
      const view = viewOf(editorRef.current);
      if (view) redrawNoteMarks(view);
    });
  }, []);

  const reveal = () => {
    if (wide) setOverride(true);
    else setPanelOpen(true);
  };

  /** Selects the note's words, when they are placed, and puts focus back in the text. */
  const goTo = (noteId: string | null) => {
    if (!wide) setPanelOpen(false);
    const view = viewOf(editorRef.current);
    if (!view) return;
    const range = noteId ? noteMarkRanges(view.state).get(noteId) : undefined;
    if (range) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, range.from, range.to)).scrollIntoView());
    view.focus();
  };

  const startAdding = (anchor: TextAnchor | null, opener: 'editor' | HTMLElement | null) => {
    addOpener.current = opener;
    panelForAdd.current = !wide && !panelOpen;
    setAdding({ anchor });
    reveal();
  };

  const endAdding = () => {
    setAdding(null);
    if (panelForAdd.current) setPanelOpen(false);
    panelForAdd.current = false;
    const opener = addOpener.current;
    addOpener.current = null;
    setTimeout(() => {
      if (opener === 'editor') viewOf(editorRef.current)?.focus();
      else if (opener?.isConnected) opener.focus();
      else addButton.current?.focus();
    });
  };

  // What the editor's plugin calls; read through a ref so it always sees this render's state.
  const handlers = useRef({
    activate: (_id: string | null) => {},
    add: (_anchor: TextAnchor | null) => {},
    jump: (_id: string | null) => {},
  });
  handlers.current = {
    activate: (noteId) => {
      // The caret leaving the noted words does not close a post-it the writer is working in.
      if (noteId === null && aside.current?.contains(document.activeElement)) return;
      setActive(noteId);
    },
    add: (anchor) => startAdding(anchor, 'editor'),
    jump: (noteId) => {
      if (!noteId) {
        announceNote('No note here.');
        return;
      }
      reveal();
      setActive(noteId);
      focusNote.current = noteId;
    },
  };

  const [noteMarks] = useState<NoteMarksOptions>(() => ({
    notes: () => useNotes.getState().notes.filter((n) => n.status === 'open' && isOn(n, targetKind, id) && anchorOf(n) !== null),
    onPlacements: (p) => setPlacements((had) => (samePlacements(had, p) ? had : p)),
    activeId: () => activeRef.current,
    onActivate: (noteId) => handlers.current.activate(noteId),
    onAdd: (range) => handlers.current.add(range ? range.anchor : null),
    onJump: (noteId) => handlers.current.jump(noteId),
  }));

  const onEditor = useCallback((e: Editor | null) => {
    editorRef.current = e;
    setEditor(e);
  }, []);

  // Whether words are selected, for an unplaced note's `Attach to the selected words`.
  useEffect(() => {
    if (!editor) return;
    const update = () => {
      const { from, to } = editor.state.selection;
      setHasSelection(to > from && editor.state.doc.textBetween(from, to, '\n').trim() !== '');
    };
    update();
    editor.on('selectionUpdate', update);
    editor.on('update', update);
    return () => {
      editor.off('selectionUpdate', update);
      editor.off('update', update);
    };
  }, [editor]);

  // The margin's order: whole and unplaced notes first, then the placed ones by where their words are.
  const ordered = useMemo(() => {
    const top: Note[] = [];
    const placed: { note: Note; at: number }[] = [];
    for (const note of open) {
      const p = anchorOf(note) ? placements.get(note.id) : null;
      if (p) placed.push({ note, at: p.from });
      else top.push(note);
    }
    placed.sort((a, b) => a.at - b.at);
    return [...top, ...placed.map((p) => p.note)];
  }, [open, placements]);

  // A post-it that grows or shrinks (a reply box, the colours, Show all) lays the margin out again
  // from the post-its' measured heights, so none covers another (final review I1).
  const [, setResized] = useState(0);
  const slotIds = ordered.map((n) => n.id).join(' ');
  useEffect(() => {
    const box = list.current;
    if (!beside || !box || typeof ResizeObserver === 'undefined') return;
    const slots = [...box.querySelectorAll<HTMLElement>('[data-slot]')];
    let heights = slots.map((slot) => slot.offsetHeight).join(' ');
    const observer = new ResizeObserver(() => {
      const now = slots.map((slot) => slot.offsetHeight).join(' ');
      if (now === heights) return;
      heights = now;
      setResized((n) => n + 1);
    });
    for (const slot of slots) observer.observe(slot);
    return () => observer.disconnect();
  }, [beside, slotIds]);

  // Beside the text, each post-it at the height of its words, never overlapping (layoutMargin).
  useLayoutEffect(() => {
    if (!beside) {
      if (layout !== null) setLayout(null);
      return;
    }
    const box = list.current;
    if (!box) return;
    const view = viewOf(editor);
    const base = box.getBoundingClientRect().top;
    const ranges = view ? noteMarkRanges(view.state) : new Map<string, { from: number; to: number }>();
    const items = ordered.map((note) => {
      const slot = box.querySelector<HTMLElement>(`[data-slot="${note.id}"]`);
      const range = ranges.get(note.id);
      let want = 0;
      if (view && range && placements.get(note.id)) {
        try {
          want = view.coordsAtPos(range.from).top - base;
        } catch {
          want = 0;
        }
      }
      return { id: note.id, want, height: slot?.offsetHeight ?? 0 };
    });
    const next = layoutMargin(items);
    const height = items.reduce((h, item) => Math.max(h, (next.get(item.id) ?? 0) + item.height), 0);
    if (!layout || layout.height !== height || !sameTops(layout.tops, next)) setLayout({ tops: next, height });
  });

  // Focus asked for by a jump or a link, once its post-it is drawn.
  useEffect(() => {
    if (focusClose.current && panelOpen) {
      focusClose.current = false;
      closeButton.current?.focus();
    }
    const want = focusNote.current;
    if (!want) return;
    const article = aside.current?.querySelector<HTMLElement>(`article[data-note-id="${want}"]`);
    if (article && !aside.current?.hidden) {
      focusNote.current = null;
      article.focus();
    }
  });

  // `?find=…` (Find and replace's `Open`): the match selected.
  useFindSelection(editor);

  // `?note=<id>`: the note's words selected and its post-it open and focused.
  const route = useRoute();
  const wanted = route.name === 'book' ? route.query.get('note') : null;
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!wanted || handled.current === wanted || loadedFor !== projectId || !editor) return;
    const note = mine.find((n) => n.id === wanted);
    if (!note) return;
    if (note.status === 'open' && anchorOf(note) && !placements.has(note.id)) return; // the editor has not placed it yet
    handled.current = wanted;
    if (note.status === 'resolved') setShowResolved(true);
    reveal();
    setActive(note.id);
    const view = viewOf(editor);
    const range = view && note.status === 'open' ? noteMarkRanges(view.state).get(note.id) : undefined;
    if (view && range) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, range.from, range.to)).scrollIntoView());
    focusNote.current = note.id;
  });

  const toggle = () => {
    if (wide) {
      const next = !beside;
      setMarginPreference(next ? 'shown' : 'hidden');
      setPref(next ? 'shown' : 'hidden');
      setOverride(next);
    } else {
      if (!panelOpen) focusClose.current = true;
      setPanelOpen(!panelOpen);
    }
  };

  const closePanel = () => {
    setPanelOpen(false);
    setTimeout(() => (notesButton.current ?? addButton.current)?.focus());
  };

  const addFromButton = (button: HTMLElement) => {
    const anchor = editorRef.current ? selectionAnchor(editorRef.current) : null;
    startAdding(anchor, button);
  };

  const target = (anchor?: TextAnchor | null): NoteTarget => (anchor ? { kind: targetKind, id, anchor } : { kind: targetKind, id });

  /** The post-it says what came of it (final review I3). */
  const attach = (noteId: string, to: NoteTarget) => useNotes.getState().attach(noteId, to, onText(to, book));

  const keys = addNoteKeys();
  const count = open.length;

  const postIt = (note: Note) => {
    const isAnchored = anchorOf(note) !== null && note.status === 'open';
    const p = isAnchored ? placements.get(note.id) : undefined;
    const anchor = !isAnchored || p === undefined ? undefined : p === null ? 'unplaced' : p.match === 'changed' ? 'changed' : 'exact';
    return (
      <PostIt
        note={note}
        context="margin"
        open={active === note.id}
        onOpen={(o) => setActive(o ? note.id : null)}
        onGoTo={p ? () => goTo(note.id) : undefined}
        anchor={anchor}
        notePage={kind === 'notePage'}
        canAttachToSelection={hasSelection}
        onAttachToSelection={async () => {
          const a = editorRef.current ? selectionAnchor(editorRef.current) : null;
          if (!a) return false;
          await attach(note.id, target(a));
        }}
        onMakeWhole={() => attach(note.id, target(null))}
        onAttach={() => setAttaching(note)}
      />
    );
  };

  const tops = beside ? layout?.tops : undefined;

  const bar = (
    <span className="notes-bar">
      <button
        ref={addButton}
        type="button"
        data-postit-fallback
        aria-label={`Add a note (${keys})`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => addFromButton(e.currentTarget)}
      >
        Add a note
      </button>
      {/* A scene without notes shows only Add a note: no `Notes · 0` (ruling 1). Kept while the notes are shown, so they can be closed. */}
      {(mine.length > 0 || visible) && (
        <button
          ref={notesButton}
          type="button"
          aria-expanded={visible}
          aria-controls={asideId}
          aria-label={count ? `Notes, ${count} open` : 'Notes, none open'}
          onClick={toggle}
        >
          Notes · {count}
        </button>
      )}
    </span>
  );

  const margin = (
    <aside
      id={asideId}
      ref={aside}
      className={beside ? 'notes-margin' : 'notes-margin notes-panel'}
      aria-label={`Notes on this ${what}`}
      hidden={!visible}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        if (!wide) {
          closePanel();
          return;
        }
        const noteId = (e.target as HTMLElement).closest<HTMLElement>('article.postit')?.dataset.noteId ?? null;
        goTo(noteId);
      }}
      onMouseDown={(e) => {
        // Clicking the margin away from any post-it closes the open one; a click in a dialog opened from it does not (final review M3).
        if (!(e.target as HTMLElement).closest('article.postit, .note-box, [role="dialog"]')) setActive(null);
      }}
    >
      {!wide && (
        <div className="notes-panel-head">
          <button ref={closeButton} type="button" onClick={closePanel}>
            Close notes
          </button>
        </div>
      )}
      {adding && (
        <div className="notes-adding">
          <NoteBox
            label={adding.anchor ? 'Note on the selected words' : `Note on the whole ${what}`}
            draftKey={`new:${targetKind}:${id}${adding.anchor ? ':words' : ''}`}
            submitLabel="Add note"
            onSubmit={async (text) => {
              const to = target(adding.anchor);
              await useNotes.getState().add({ target: to, on: onText(to, book), text });
              announceNote('Note added.');
              endAdding();
            }}
            onCancel={endAdding}
          />
        </div>
      )}
      <div className="notes-margin-body" data-postit-list>
        <div className="notes-margin-list" ref={list} style={beside && layout ? { height: layout.height } : undefined}>
          {ordered.map((note) => (
            <div
              key={note.id}
              className="notes-slot"
              data-slot={note.id}
              style={tops?.has(note.id) ? { top: tops.get(note.id) } : undefined}
            >
              {postIt(note)}
            </div>
          ))}
        </div>
        {count === 0 && !adding && (
          <p className="notes-empty" data-postit-empty tabIndex={-1}>
            {`No notes on this ${what}. Select some words and choose Add a note, or press ${keys}.`}
          </p>
        )}
        {resolved.length > 0 && (
          <button type="button" className="notes-resolved-toggle" aria-expanded={showResolved} onClick={() => setShowResolved((v) => !v)}>
            {showResolved ? 'Hide resolved' : `Show resolved (${resolved.length})`}
          </button>
        )}
        {showResolved &&
          resolved.map((note) => (
            <div key={note.id} className="notes-slot notes-slot-resolved" data-slot={note.id}>
              {postIt(note)}
            </div>
          ))}
      </div>
      {attaching && <AttachDialog note={attaching} onClose={() => setAttaching(null)} />}
    </aside>
  );

  return <>{children({ noteMarks, onEditor, bar, margin, beside })}</>;
}
