import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import { announceNote, NOTE_SAVE_FAILED } from './NoteLive';
import { BIBLE_GROUP_LABELS } from './bibleLabels';
import { bookShapeNow } from './bookShape';
import { targetParam } from './router';
import { notePageIds, sceneIds } from '../project/binder';
import { BIBLE_TYPES } from '../project/types';
import type { BinderNode } from '../project/types';
import { onText, type BookShape } from '../notes/place';
import { useNotes } from '../notes/useNotes';
import type { Note } from '../notes/fold';
import type { NoteTarget } from '../notes/types';

/** The kinds of thing a note can be attached to (preflight F6), in the dialog's order. */
export type AttachKind = 'scene' | 'folder' | 'entry' | 'plotline' | 'cell' | 'loose';

const KINDS: [AttachKind, string][] = [
  ['scene', 'A scene or note page'],
  ['folder', 'A chapter or section'],
  ['entry', 'A story bible entry'],
  ['plotline', 'A plot line'],
  ['cell', 'A plot grid cell'],
  ['loose', 'Nothing: make it a loose note'],
];

interface Item {
  id: string;
  name: string;
}

/** What the dialog offers, from the book as it is: every item named as the binder names it. */
export function attachChoices(book: BookShape): {
  scenes: Item[];
  folders: Item[];
  entries: { group: string; items: Item[] }[];
  lines: Item[];
  gridScenes: Item[];
} {
  const live = new Set(book.index.map((e) => e.id));
  const pages = notePageIds(book.index);
  const scenes = sceneIds(book.binder)
    .filter((id) => live.has(id))
    .map((id) => ({ id, name: onText({ kind: 'scene', id }, book) }));
  const folders: Item[] = [];
  const walk = (nodes: BinderNode[]) => {
    for (const n of nodes) {
      if (n.type !== 'folder') continue;
      folders.push({ id: n.id, name: onText({ kind: 'folder', id: n.id }, book) });
      walk(n.children);
    }
  };
  walk(book.binder);
  const entries = BIBLE_TYPES.map((type) => ({
    group: BIBLE_GROUP_LABELS[type],
    items: book.bible.filter((e) => e.type === type).map((e) => ({ id: e.id, name: onText({ kind: 'entry', id: e.id }, book) })),
  })).filter((g) => g.items.length > 0);
  const lines = book.plotLines.map((l) => ({ id: l.id, name: l.title }));
  // The plot grid's rows: the scenes of the book, note pages left out.
  const gridScenes = scenes.filter((s) => !pages.has(s.id));
  return { scenes, folders, entries, lines, gridScenes };
}

/** Where the note is now, as the dialog's starting choice. */
function startOf(note: Note): { kind: AttachKind; id: string; line: string } {
  const t = note.target;
  if (!t) return { kind: 'loose', id: '', line: '' };
  if (t.kind === 'cell') return { kind: 'cell', id: t.scene, line: t.line };
  return { kind: t.kind, id: t.id, line: '' };
}

/** The same thing (words within it aside): attaching a note to what it is on already writes nothing. */
const sameTarget = (a: NoteTarget | null, b: NoteTarget | null): boolean => (!a || !b ? a === b : targetParam(a) === targetParam(b));

/**
 * `Attach to…` (preflight F6, Task 9b): moves a note onto a scene or note page, a chapter or section,
 * a story bible entry, a plot line, a plot grid cell, or makes it loose. One `attach` event, a new
 * file under notes/; nothing else is written. A note moved elsewhere leaves its words behind (it
 * becomes a note on the whole of its new target); choosing what it is on already writes nothing.
 * Focus goes back to `Attach to…`, or, when the post-it has left the list, to the next one there.
 */
export function AttachDialog({ note, onClose }: { note: Note; onClose(): void }) {
  const id = useId();
  const book = useMemo(bookShapeNow, []);
  const choices = useMemo(() => attachChoices(book), [book]);
  const start = startOf(note);
  const has: Record<AttachKind, boolean> = {
    scene: choices.scenes.length > 0,
    folder: choices.folders.length > 0,
    entry: choices.entries.length > 0,
    plotline: choices.lines.length > 0,
    cell: choices.lines.length > 0 && choices.gridScenes.length > 0,
    loose: true,
  };
  const [kind, setKind] = useState<AttachKind>(has[start.kind] ? start.kind : (KINDS.find(([k]) => has[k])![0]));
  const firstOf = (k: AttachKind): string => {
    if (k === 'scene') return choices.scenes.some((s) => s.id === start.id) ? start.id : (choices.scenes[0]?.id ?? '');
    if (k === 'folder') return choices.folders.some((s) => s.id === start.id) ? start.id : (choices.folders[0]?.id ?? '');
    if (k === 'entry') {
      const all = choices.entries.flatMap((g) => g.items);
      return all.some((s) => s.id === start.id) ? start.id : (all[0]?.id ?? '');
    }
    if (k === 'plotline') return choices.lines.some((s) => s.id === start.id) ? start.id : (choices.lines[0]?.id ?? '');
    if (k === 'cell') return choices.gridScenes.some((s) => s.id === start.id) ? start.id : (choices.gridScenes[0]?.id ?? '');
    return '';
  };
  const [item, setItem] = useState(() => firstOf(kind));
  const [line, setLine] = useState(() => (choices.lines.some((l) => l.id === start.line) ? start.line : (choices.lines[0]?.id ?? '')));
  // The post-it it was opened from, and its `Attach to…` button, where focus goes back.
  const [{ article, opener }] = useState(() => {
    const active = document.activeElement as HTMLElement | null;
    const art = active?.closest<HTMLElement>('article.postit') ?? document.querySelector<HTMLElement>(`article.postit[data-note-id="${note.id}"]`);
    const button = art?.querySelector<HTMLElement>('button[aria-label^="Attach to…"]') ?? null;
    return { article: art, opener: active && art?.contains(active) ? active : (button ?? active) };
  });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // A note on highlighted words leaves them when it goes anywhere else (ruling 5).
  const onWords = (note.target?.kind === 'scene' || note.target?.kind === 'entry') && note.target.anchor !== undefined;
  // Set at once, so a second click before the dialog redraws attaches nothing (Task 10 review I1).
  const sending = useRef(false);

  useEffect(
    () => () => {
      setTimeout(() => {
        if (opener?.isConnected) opener.focus();
      });
    },
    [opener],
  );

  const choose = (k: AttachKind) => {
    setKind(k);
    setItem(firstOf(k));
  };

  const target = (): NoteTarget | null => {
    switch (kind) {
      case 'loose':
        return null;
      case 'cell':
        return { kind: 'cell', scene: item, line };
      case 'scene':
      case 'folder':
      case 'entry':
      case 'plotline':
        return { kind, id: item };
    }
  };

  const attach = async () => {
    if (sending.current) return;
    const to = target();
    if (sameTarget(to, note.target)) return onClose();
    // Where focus goes if the post-it leaves its list: the next one there, else the one before, else the empty line.
    const list = article?.closest('[data-postit-list]') ?? null;
    const all = list ? [...list.querySelectorAll<HTMLElement>('article.postit')] : [];
    const at = article ? all.indexOf(article) : -1;
    const next = at < 0 ? undefined : (all[at + 1] ?? all[at - 1])?.dataset.noteId;
    sending.current = true;
    setBusy(true);
    try {
      await useNotes.getState().attach(note.id, to, onText(to, bookShapeNow()));
      announceNote('Note attached.');
    } catch (e) {
      // Said in the dialog and in Note changes; Attach can be pressed again (final review I3).
      console.error(e);
      sending.current = false;
      setBusy(false);
      setFailed(true);
      announceNote(NOTE_SAVE_FAILED);
      return;
    }
    onClose();
    // The list redraws after the store has the move: look again for a moment before choosing.
    let tries = 0;
    const settle = () => {
      const still = document.querySelector<HTMLElement>(`article.postit[data-note-id="${note.id}"]`);
      if (still && tries++ < 10) return void setTimeout(settle, 20);
      if (still) return (opener?.isConnected && still.contains(opener) ? opener : still).focus();
      const sibling = next ? (list?.querySelector<HTMLElement>(`article.postit[data-note-id="${next}"]`) ?? null) : null;
      (sibling ?? list?.querySelector<HTMLElement>('[data-postit-empty]'))?.focus();
    };
    setTimeout(settle, 0);
  };

  const select = (label: string, value: string, set: (v: string) => void, items: Item[]) => (
    <label className="attach-field">
      <span>{label}</span>
      <select value={value} onChange={(e) => set(e.target.value)}>
        {items.map((i) => (
          <option key={i.id} value={i.id}>
            {i.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <Modal labelledBy={`${id}-title`} onClose={onClose} className="dialog attach-dialog" initialFocus="input[type=radio]:checked">
      <h2 id={`${id}-title`}>Attach this note</h2>
      <fieldset className="attach-kinds">
        <legend>Attach it to</legend>
        {KINDS.map(([k, label]) => (
          <label key={k} className="attach-kind">
            <input type="radio" name={`${id}-kind`} value={k} checked={kind === k} disabled={!has[k]} onChange={() => choose(k)} />
            {label}
          </label>
        ))}
      </fieldset>
      {kind === 'scene' && select('Scene', item, setItem, choices.scenes)}
      {kind === 'folder' && select('Chapter or section', item, setItem, choices.folders)}
      {kind === 'entry' && (
        <label className="attach-field">
          <span>Entry</span>
          <select value={item} onChange={(e) => setItem(e.target.value)}>
            {choices.entries.map((g) => (
              <optgroup key={g.group} label={g.group}>
                {g.items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      )}
      {kind === 'plotline' && select('Plot line', item, setItem, choices.lines)}
      {kind === 'cell' && (
        <>
          {select('Plot line', line, setLine, choices.lines)}
          {select('Scene', item, setItem, choices.gridScenes)}
        </>
      )}
      {onWords && !sameTarget(target(), note.target) && <p>The note will leave the words it is on.</p>}
      {failed && <p className="error">{NOTE_SAVE_FAILED}</p>}
      <div className="dialog-actions">
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void attach()}>
          Attach
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}
