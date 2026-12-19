import { useEffect, useMemo, useRef, useState } from 'react';
import ModuleName from './ModuleName';
import PostIt, { NOTE_DELETED_FOR_GOOD, NOTE_DELETING } from './PostIt';
import ConfirmModal from './ConfirmModal';
import { OWN_BIN } from './TrashScreen';
import { NoteBox } from './NoteBox';
import { announceNote } from './NoteLive';
import { AttachDialog } from './AttachDialog';
import { plural } from './format';
import { getStore } from './store';
import { useBookShape } from './bookShape';
import { useProject } from './useProject';
import { bookHref, notesFilters, notesHref, noteTargetHref, useRoute, type NotesFilters } from './router';
import { filterTarget, groupNotes, notesSummary, type NoteItem, type NotesGroup, type PageItem } from './procrastinote';
import { labelsOf } from '../project/manifest';
import { notePageIds } from '../project/binder';
import { describeTarget } from '../notes/place';
import { useNotes } from '../notes/useNotes';
import type { Note } from '../notes/fold';
import type { ProviderId } from '../store/db';

const SHOW: [NotesFilters['show'], string][] = [
  ['open', 'Open'],
  ['resolved', 'Resolved'],
  ['trash', 'In the trash'],
  ['all', 'Everything'],
];
// Plain words inside a select (F33); the group headings keep the module names.
const ON: [NotesFilters['on'], string][] = [
  ['any', 'Anything'],
  ['scenes', 'Scenes'],
  ['folders', 'Chapters and sections'],
  ['bible', 'Story bible'],
  ['plot', 'Storylines'],
  ['loose', 'Loose notes'],
  ['pages', 'Sketchpads'],
  ['detached', 'No longer in the book'],
];

/** A note in the trash that can be deleted for good: any but a reply shown alone whose note has only not arrived (section E). */
const canDeleteForGood = (n: Note): boolean => n.trashed && (!n.missingNote || n.noteDeleted === true);
const REMOVED_EVERYWHERE = 'from this device, from your storage, and from your other devices when they next sync. This cannot be undone.';
/** `Delete all <n> notes in the trash for good`: the button's words, and the question it asks. */
const deleteAllLabel = (n: number): string =>
  n === 1 ? 'Delete the 1 note in the trash for good' : `Delete all ${n.toLocaleString('en-US')} notes in the trash for good`;
const deleteAllQuestion = (n: number): string =>
  `${deleteAllLabel(n)}? ${n === 1 ? 'Its replies go too. It is removed' : 'Their replies go too. They are removed'} ${REMOVED_EVERYWHERE}`;
const NOTES_DELETE_FAILED = 'Could not delete the notes. Try again.';
/**
 * What `Delete all …` says it did: `asked` notes were in the trash when it was confirmed, `removed`
 * went. The rest were out of the trash by then (restored on another device, seen by the sync that
 * runs first) and were not deleted.
 */
function deletedAllSaid(asked: number, removed: number): { said: string; kept: boolean } {
  const n = (count: number) => count.toLocaleString('en-US');
  const kept = Math.max(0, asked - removed);
  if (removed === 0) return { said: `Nothing was deleted: ${asked === 1 ? 'the note is' : 'the notes are'} no longer in the trash.`, kept: true };
  const deleted = removed === 1 ? NOTE_DELETED_FOR_GOOD : `Deleted ${n(removed)} notes for good.`;
  if (kept === 0) return { said: deleted, kept: false };
  return { said: `${deleted} ${kept === 1 ? '1 note is' : `${n(kept)} notes are`} no longer in the trash and ${kept === 1 ? 'was' : 'were'} not deleted.`, kept: true };
}

/** How long the search waits after the last key before it goes into the address. */
const SEARCH_WAIT = 300;

/**
 * Procrastinote (notes): the book's fourth view (D13). Every note in the book, loose notes and note
 * pages, in book order (F13), filtered by the route's query (`notesFilters`) so the filters survive
 * a reload and Back. Every note action is the post-it's own, written through useNotes.
 *
 * Under `In the trash` (step 11, preflight section E) each note offers `Delete for good`, and a
 * button above the list deletes every note in the trash for good. Both ask first and say that the
 * notes go from every device; neither can be undone.
 */
export default function ProcrastinoteView() {
  const route = useRoute();
  const projectId = route.name === 'book' ? route.projectId : '';
  const query = route.name === 'book' ? route.query.toString() : '';
  const f = useMemo(() => notesFilters(new URLSearchParams(query)), [query]);
  const manifest = useProject((s) => s.manifest);
  const index = useProject((s) => s.index);
  const book = useBookShape(projectId);
  const notes = useNotes((s) => s.notes);
  const unreadable = useNotes((s) => s.unreadable);
  const labels = useMemo(() => (manifest ? labelsOf(manifest) : []), [manifest]);

  // The note pages' text, for their cards (first 140 characters).
  const notePages = useMemo(() => notePageIds(index), [index]);
  const pageIds = useMemo(() => [...notePages].sort().join(' '), [notePages]);
  const [bodies, setBodies] = useState<Map<string, string>>(() => new Map());
  useEffect(() => {
    let live = true;
    const ids = pageIds ? pageIds.split(' ') : [];
    void Promise.all(
      ids.map((id) =>
        getStore()
          .readScene(projectId, id)
          .then((s) => [id, s.body] as const)
          .catch(() => [id, ''] as const),
      ),
    ).then((read) => {
      if (live) setBodies(new Map(read));
    });
    return () => {
      live = false;
    };
  }, [projectId, pageIds, index]);
  const pages = useMemo(
    () => [...bodies].map(([id, body]) => ({ id, title: index.find((e) => e.id === id)?.title ?? '', body })),
    [bodies, index],
  );

  const groups = useMemo(() => groupNotes(notes, pages, book, f), [notes, pages, book, f]);
  const summary = notesSummary(notes, book);

  const go = (next: Partial<NotesFilters>, replace = false) => {
    const href = notesHref(projectId, { ...f, ...next });
    if (replace) location.replace(href);
    else location.hash = href;
  };

  // The search box: typed here, put into the address after a pause (one history entry per search).
  const [q, setQ] = useState(f.q);
  const typed = useRef(f.q);
  useEffect(() => {
    if (f.q !== typed.current) {
      typed.current = f.q;
      setQ(f.q);
    }
  }, [f.q]);
  useEffect(() => {
    if (q === f.q) return;
    const t = setTimeout(() => {
      typed.current = q;
      go({ q }, true);
    }, SEARCH_WAIT);
    return () => clearTimeout(t);
  });

  const [openId, setOpenId] = useState<string | null>(null);
  const [attaching, setAttaching] = useState<Note | null>(null);
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const endAdding = () => {
    setAdding(false);
    setTimeout(() => addButton.current?.focus());
  };

  // Where the book's storage keeps deleted files for a while (step 8's sentence), for the two questions.
  const [provider, setProvider] = useState<ProviderId | null>(null);
  useEffect(() => {
    let live = true;
    getStore()
      .getBinding(projectId)
      .then((b) => live && setProvider(b?.provider ?? null))
      .catch((e: unknown) => console.error(e));
    return () => {
      live = false;
    };
  }, [projectId]);
  const binSentence = provider ? OWN_BIN[provider] : undefined;

  // Every note in the trash, whatever the other filters show of it: that is what the button deletes.
  const inTrash = useMemo(() => notes.filter(canDeleteForGood).length, [notes]);
  /**
   * The question is open, about exactly these notes: the ones in the trash when it was asked.
   * Only they can go by this press; a note that comes into the trash later (while the question is
   * open, or by the sync that runs before the deletion) is not deleted (re-review N1).
   */
  const [askingAll, setAskingAll] = useState<string[] | null>(null);
  const [deletingAll, setDeletingAll] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const pane = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const deleteAllButton = useRef<HTMLButtonElement>(null);
  /** A sentence about notes that were not deleted because they had left the trash: shown until the list is changed or something else is deleted. */
  const [notDeleted, setNotDeleted] = useState<string | null>(null);
  useEffect(() => setNotDeleted(null), [f.show, projectId]);
  const deleteAll = async (ids: string[]) => {
    setAskingAll(null);
    const asked = ids.length;
    setDeletingAll(true);
    announceNote(NOTE_DELETING);
    try {
      const removed = await useNotes.getState().deleteAllForGood(ids);
      setDeleteFailed(false);
      const { said, kept } = deletedAllSaid(asked, removed);
      setNotDeleted(kept ? said : null);
      announceNote(said);
      // The button is gone with the notes: focus goes to the list's empty line, or to the heading.
      let tries = 0;
      const settle = () => {
        const target = pane.current?.querySelector<HTMLElement>('[data-postit-empty]') ?? (tries++ < 10 ? null : headingRef.current);
        if (target) target.focus();
        else setTimeout(settle, 20);
      };
      setTimeout(settle);
    } catch (e) {
      console.error(e);
      setDeleteFailed(true);
      announceNote(NOTES_DELETE_FAILED);
      setTimeout(() => deleteAllButton.current?.focus());
    } finally {
      setDeletingAll(false);
    }
  };

  const listed = groups.length > 0;
  // Nothing in the book to list (notes in the trash are listed only under In the trash).
  const empty = !listed && f.show !== 'trash' && notes.every((n) => n.trashed) && summary.pages === 0;
  const target = f.target ? filterTarget(f.target) : null;

  const postIt = (item: NoteItem) => {
    const href = item.place.state === 'live' ? noteTargetHref(projectId, item.note) : null;
    return (
      <PostIt
        key={item.note.id}
        note={item.note}
        context="list"
        targetLine={item.line}
        place={item.place}
        open={openId === item.note.id}
        onOpen={(o) => setOpenId(o ? item.note.id : null)}
        onGoTo={href ? () => (location.hash = href) : undefined}
        notePage={item.note.target?.kind === 'scene' && notePages.has(item.note.target.id)}
        onAttach={() => setAttaching(item.note)}
        binSentence={binSentence}
        onNotDeleted={setNotDeleted}
      />
    );
  };

  const pageCard = (item: PageItem) => (
    <div key={item.id} className="procrastinote-page">
      <article className="note-page-card" aria-label={`Sketchpad: ${item.title}`}>
        <p className="note-page-kind">Sketchpad</p>
        <p className="note-page-title">{item.title}</p>
        {item.excerpt && <p className="note-page-excerpt">{item.excerpt}</p>}
        <a className="note-page-open" href={bookHref(projectId, item.id)} aria-label={`Open: ${item.title}`}>
          Open
        </a>
      </article>
      {item.notes.length > 0 && (
        <div className="procrastinote-grid" data-postit-list>
          {item.notes.map(postIt)}
        </div>
      )}
    </div>
  );

  const box = adding && (
    <div className="procrastinote-adding">
      <NoteBox
        label="Loose note"
        draftKey="new:loose"
        submitLabel="Add note"
        onSubmit={async (text) => {
          await useNotes.getState().add({ target: null, on: '', text });
          announceNote('Note added.');
          endAdding();
        }}
        onCancel={endAdding}
      />
    </div>
  );

  const heading = (g: NotesGroup) => {
    const text = g.id === 'plot' ? <ModuleName module="plot" /> : g.id === 'bible' ? <ModuleName module="bible" /> : g.heading;
    return g.level === 2 ? <h3 id={`notes-group-${g.id}`}>{text}</h3> : <h4 id={`notes-group-${g.id}`}>{text}</h4>;
  };

  return (
    <main ref={pane} className="view-pane procrastinote">
      <div className="procrastinote-head">
        <h2 ref={headingRef} tabIndex={-1}>
          <ModuleName module="notes" />
        </h2>
        <p className="dry-line">Feels like work. Isn’t writing.</p>
      </div>
      <p className="procrastinote-summary">
        {`${summary.open} open · ${summary.resolved} resolved · ${plural(summary.pages, 'sketchpad')}`}
      </p>
      {unreadable > 0 && (
        <p className="procrastinote-unreadable">
          {unreadable === 1
            ? '1 note file could not be read. It is kept as it is.'
            : `${unreadable} note files could not be read. They are kept as they are.`}
        </p>
      )}
      <div className="procrastinote-tools">
        <button ref={addButton} type="button" className="btn-primary" aria-expanded={adding} onClick={() => setAdding(true)} data-postit-fallback>
          Add a loose note
        </button>
        <label className="procrastinote-filter">
          <span>Show</span>
          <select value={f.show} onChange={(e) => go({ show: e.target.value as NotesFilters['show'] })}>
            {SHOW.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="procrastinote-filter">
          <span>On</span>
          <select value={f.on} onChange={(e) => go({ on: e.target.value as NotesFilters['on'] })}>
            {ON.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="procrastinote-filter">
          <span>Label</span>
          <select value={f.label ?? ''} onChange={(e) => go({ label: e.target.value || null })}>
            <option value="">Any label</option>
            {labels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.title}
              </option>
            ))}
          </select>
        </label>
        <label className="procrastinote-filter procrastinote-search">
          <span>Search notes</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>
      {target && (
        <p className="procrastinote-target">
          {`Only the notes on ${describeTarget(target, book).replace(/^On /, '')}.`}{' '}
          <button type="button" onClick={() => go({ target: null })}>
            Show all notes
          </button>
        </p>
      )}

      {f.show === 'trash' && inTrash > 0 && (
        <p className="procrastinote-delete-all">
          {/* Not `disabled` while it runs: the button keeps its focus. */}
          <button
            ref={deleteAllButton}
            type="button"
            className="btn-danger-quiet"
            aria-disabled={deletingAll || undefined}
            onClick={() => {
              if (!deletingAll) setAskingAll(notes.filter(canDeleteForGood).map((n) => n.id));
            }}
          >
            {deletingAll ? NOTE_DELETING : `${deleteAllLabel(inTrash)}…`}
          </button>
          {deleteFailed && (
            <span className="error" role="alert">
              {NOTES_DELETE_FAILED}
            </span>
          )}
        </p>
      )}

      {f.show === 'trash' && notDeleted && <p className="procrastinote-kept">{notDeleted}</p>}

      {empty && !adding && (
        <div className="procrastinote-empty" data-postit-empty tabIndex={-1}>
          <p className="dry-line">Nothing to procrastinate on yet.</p>
          <p>Add a loose note here, or select some words in a scene and choose Add a note.</p>
        </div>
      )}
      {!empty && !listed && !adding && (
        <div className="procrastinote-empty" data-postit-empty tabIndex={-1}>
          <p>No notes match.</p>
          <button type="button" onClick={() => (location.hash = notesHref(projectId))}>
            Show all notes
          </button>
        </div>
      )}

      {/* The loose-note box sits at the top of Loose notes, which is drawn for it if it has nothing yet. */}
      {adding && !groups.some((g) => g.id === 'loose') && (
        <section className="procrastinote-group" aria-labelledby="notes-group-loose">
          <h3 id="notes-group-loose">Loose notes</h3>
          {box}
        </section>
      )}
      {groups.map((g) => (
        <section key={g.id} className={`procrastinote-group procrastinote-level-${g.level}`} aria-labelledby={`notes-group-${g.id}`}>
          {heading(g)}
          {g.id === 'loose' && box}
          <div className="procrastinote-grid" data-postit-list>
            {g.items.map((item) => (item.type === 'note' ? postIt(item) : pageCard(item)))}
          </div>
        </section>
      ))}
      {attaching && <AttachDialog note={attaching} onClose={() => setAttaching(null)} />}
      {askingAll && askingAll.length > 0 && (
        <ConfirmModal
          // The count of the notes it asks about: one that arrives while it asks is not among them.
          text={deleteAllQuestion(askingAll.length)}
          more={binSentence ? [binSentence] : undefined}
          confirmLabel="Delete for good"
          danger
          onConfirm={() => void deleteAll(askingAll)}
          onCancel={() => {
            setAskingAll(null);
            setTimeout(() => deleteAllButton.current?.focus());
          }}
        />
      )}
    </main>
  );
}
