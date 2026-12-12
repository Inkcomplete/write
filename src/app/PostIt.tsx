import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ConfirmDialog from './ConfirmDialog';
import ConfirmModal from './ConfirmModal';
import { NoteBox } from './NoteBox';
import { NotInTrashError } from '../store/projectStore';
import { NoteThread, OtherWordings, metaLine } from './NoteThread';
import { announceNote, NOTE_SAVE_FAILED } from './NoteLive';
import { formatNoteDate, plural } from './format';
import { clipQuote, type Place } from '../notes/place';
import { useNotes } from '../notes/useNotes';
import type { Message, Note } from '../notes/fold';
import { POSTIT_COLOURS, type PostitColour } from '../notes/types';

const COLOUR_NAMES: Record<PostitColour, string> = { yellow: 'Yellow', green: 'Green', blue: 'Blue', pink: 'Pink' };

/** Keys that move through a radio group without choosing (as the Line type picker). */
const STEPS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

/**
 * The colour radios (D16): `Yellow` (default), `Green`, `Blue`, `Pink`. `final` is false while arrow
 * keys step through them, so a caller that writes the colour waits for a click, Enter, Space or
 * focus leaving the group, and writes one event per choice.
 */
export function ColourChoice({
  value,
  onChange,
  onLeave,
  id,
}: {
  value: PostitColour;
  onChange(colour: PostitColour, final: boolean): void;
  onLeave?: () => void;
  id?: string;
}) {
  const name = useId();
  const stepped = useRef(false);
  return (
    <fieldset
      id={id}
      className="postit-colours"
      onBlur={(e) => {
        if (onLeave && !e.currentTarget.contains(e.relatedTarget as Node | null)) onLeave();
      }}
    >
      <legend>Colour</legend>
      {POSTIT_COLOURS.map((c) => (
        <label key={c} className={`postit-swatch postit-${c}`}>
          <input
            type="radio"
            name={name}
            value={c}
            checked={value === c}
            onKeyDown={(e) => {
              stepped.current = STEPS.has(e.key);
              if (e.key === 'Enter') {
                e.preventDefault();
                onChange(c, true);
              }
            }}
            onKeyUp={() => (stepped.current = false)}
            onChange={() => {
              onChange(c, !stepped.current);
              stepped.current = false;
            }}
          />
          {COLOUR_NAMES[c]}
        </label>
      ))}
    </fieldset>
  );
}

const lowerFirst = (s: string) => (s ? s[0]!.toLowerCase() + s.slice(1) : s);
const withoutOn = (line: string) => line.replace(/^On /, '');

/** The post-it's accessible name (preflight F). */
function nameOf(note: Note, context: 'margin' | 'list', targetLine: string | undefined, notePage: boolean): string {
  const t = note.target;
  if (!t) return 'Loose note';
  if (context === 'list' && targetLine) return `Note on ${withoutOn(targetLine)}`;
  if ((t.kind === 'scene' || t.kind === 'entry') && t.anchor) return `Note on “${clipQuote(t.anchor.quote, 60)}”`;
  if (t.kind === 'scene') return notePage ? 'Note on the whole sketchpad' : 'Note on the whole scene';
  if (t.kind === 'entry') return 'Note on the whole entry';
  return targetLine ? `Note on ${withoutOn(targetLine)}` : 'Note';
}

/** What an action's name adds after its word: `note on “<quote 30>”`, or the target's line. */
function aboutOf(note: Note, targetLine: string | undefined, name: string): string {
  const t = note.target;
  if (t && (t.kind === 'scene' || t.kind === 'entry') && t.anchor) return `note on “${clipQuote(t.anchor.quote, 30)}”`;
  return targetLine ?? lowerFirst(name);
}

type Box = { kind: 'reply' } | { kind: 'edit'; messageId: string };
type Asking = { replyId?: string; button: HTMLButtonElement | null };

/** What `Delete for good` asks before anything goes (step 11, preflight section E): every device, and no way back. */
export const DELETE_NOTE_FOR_GOOD =
  'Delete this note for good? Its replies go too. It is removed from this device, from your storage, and from your other devices when they next sync. This cannot be undone.';
export const NOTE_DELETED_FOR_GOOD = 'Deleted the note for good.';
/** What a deletion for good that failed says, on the post-it and in Note changes. */
export const NOTE_DELETE_FAILED = 'Could not delete this note. Try again.';
/** What it says when the note turned out not to be in the trash any more (restored on another device, seen by the sync that runs first). */
/** Said while a deletion for good runs (it syncs first, which can take a few seconds). */
export const NOTE_DELETING = 'Deleting…';
export const NOTE_NOT_IN_TRASH = 'This note is no longer in the trash, so it was not deleted.';

/**
 * One note as a post-it (D16, D17): closed, its text clamped to six lines with `Show all`; open, its
 * thread and its actions. The parent decides which one is open (`open`, `onOpen`); a closed post-it
 * opens when it is clicked or focus enters it. Every action writes one note event through `useNotes`
 * and is announced through the notes' live region.
 *
 * A list of post-its marks itself `data-postit-list`, and its empty line `data-postit-empty` with
 * `tabIndex={-1}`: after `Move to trash` focus goes to the next post-it there, or to that line.
 *
 * A note in the trash offers `Restore` and `Delete for good` (step 11, preflight section E), and
 * nothing else: the one act here that cannot be undone. It asks first, in the app's modal, with
 * Cancel as the default button, and is offered for no note that is not in the trash. A reply in
 * the trash has no button of its own: it goes with its note.
 */
export default function PostIt({
  note,
  context,
  targetLine,
  place,
  open,
  onOpen,
  onGoTo,
  canAttachToSelection = false,
  onAttachToSelection,
  onMakeWhole,
  onAttach,
  anchor,
  notePage = false,
  binSentence,
  onNotDeleted,
}: {
  note: Note;
  context: 'margin' | 'list';
  /** The note's line (`describeTarget`), shown in the list and naming it there. */
  targetLine?: string;
  /** Where the note belongs now; a trashed or gone target is said in words. */
  place?: Place;
  open: boolean;
  onOpen(open: boolean): void;
  /** Margin: select the words (`Go to text`); list: go to the target (`Go to`). */
  onGoTo?: () => void;
  canAttachToSelection?: boolean;
  /** The write; it may throw (said on the post-it) or resolve `false` when it did nothing. */
  onAttachToSelection?: () => Promise<unknown>;
  onMakeWhole?: () => Promise<unknown>;
  /** `Attach to…` (preflight F6): opens the dialog that moves the note (Task 9b). */
  onAttach?: () => void;
  /** Margin: how the note's words were found (D4); unplaced and changed are said in words. */
  anchor?: 'exact' | 'changed' | 'unplaced';
  /** The note is on a note page rather than a scene. */
  notePage?: boolean;
  /** Where the book's storage keeps deleted files for a while, said when `Delete for good` asks (step 8's sentence). */
  binSentence?: string;
  /** `Delete for good` found the note no longer in the trash and left it alone: `said` is the sentence, for the list to show (the post-it has left it). */
  onNotDeleted?: (said: string) => void;
}) {
  const id = useId();
  const article = useRef<HTMLElement>(null);
  const textRef = useRef<HTMLParagraphElement>(null);
  const [showAll, setShowAll] = useState(false);
  const [clamped, setClamped] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const [colours, setColours] = useState(false);
  const [pending, setPending] = useState<PostitColour>(note.colour);
  const [asking, setAsking] = useState<Asking | null>(null);
  /** `Delete for good` is asking: the button that asked, for focus when the answer is no. */
  const [askingForGood, setAskingForGood] = useState<{ button: HTMLButtonElement | null } | null>(null);
  /** A deletion for good is running: the trash's two buttons wait. */
  const [deletingForGood, setDeletingForGood] = useState(false);
  /** The last write failed: what it says on the post-it until one succeeds (final review I3). */
  const [failed, setFailed] = useState<string | null>(null);
  /** Where focus goes back to when a box or the colour group closes. */
  const opener = useRef<HTMLButtonElement | null>(null);
  const colourButton = useRef<HTMLButtonElement>(null);
  /** The colour last written or being written: a choice is written once. */
  const written = useRef<PostitColour>(note.colour);

  const name = nameOf(note, context, targetLine, notePage);
  const about = aboutOf(note, targetLine, name);
  const resolved = note.status === 'resolved';
  const orphan = note.missingNote === true;
  const away = place && (place.state === 'trashed' || place.state === 'gone') ? place : null;
  const quote = note.target && (note.target.kind === 'scene' || note.target.kind === 'entry') ? note.target.anchor?.quote : undefined;

  useEffect(() => {
    setPending(note.colour);
    written.current = note.colour;
  }, [note.colour]);
  useEffect(() => {
    if (!open) {
      setBox(null);
      setColours(false);
    }
  }, [open]);
  // The colour group opens after the other actions: focus goes into it, to the colour chosen (final review M2).
  useEffect(() => {
    if (colours) article.current?.querySelector<HTMLInputElement>(`[id="${id}-colours"] input:checked`)?.focus();
  }, [colours, id]);

  // Whether the closed text runs past six lines: measured, so `Show all` is offered only when needed.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el || open) return;
    const measure = () => setClamped(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [note.text, open, showAll]);

  const store = () => useNotes.getState();
  /** Writes, then says `said`; a failure is said on the post-it and in Note changes, and the control stays usable. */
  const run = async (action: () => Promise<unknown>, said: string | (() => string), saidFailed = NOTE_SAVE_FAILED): Promise<boolean> => {
    try {
      if ((await action()) === false) return false;
      setFailed(null);
      announceNote(typeof said === 'string' ? said : said());
      return true;
    } catch (e) {
      console.error(e);
      setFailed(saidFailed);
      announceNote(saidFailed);
      return false;
    }
  };
  const back = (to: HTMLElement | null) => {
    setTimeout(() => (to?.isConnected ? to : article.current)?.focus());
  };

  const choose = (message: Message, text: string) =>
    void run(() => store().edit(note.id, message.id, text), 'Note saved.');

  const startBox = (b: Box, button: HTMLButtonElement) => {
    opener.current = button;
    setColours(false);
    setBox(b);
  };
  const closeBox = () => {
    setBox(null);
    back(opener.current);
  };

  /**
   * Runs an action that may take the post-it out of its list (Resolve, Reopen, Restore, Move to
   * trash, Make it a loose note). Focus stays where it is while it is still on the page; else it
   * goes to the same note drawn again elsewhere, the next post-it, the one before, the empty line,
   * or the screen's `data-postit-fallback` control (final review I4). Never to the page itself.
   */
  const leaving = async (
    action: () => Promise<unknown>,
    said: string | (() => string),
    focusPostIt = false,
    /** `anyList`: with no neighbour in its own list, the next post-it on the screen will do (Delete for good, section E). */
    more: { saidFailed?: string; anyList?: boolean } = {},
  ): Promise<boolean> => {
    const list = article.current?.closest('[data-postit-list]') ?? article.current?.parentElement ?? null;
    const scope = article.current?.closest('main, aside') ?? document.body;
    const neighbours = (within: Element | null) => {
      const all = within ? [...within.querySelectorAll<HTMLElement>('article.postit')] : [];
      const at = all.indexOf(article.current!);
      return [all[at + 1], all[at - 1]].map((a) => a?.dataset.noteId).filter((x): x is string => !!x);
    };
    const others = [...neighbours(list), ...(more.anyList ? neighbours(scope) : [])];
    const ok = await run(action, said, more.saidFailed);
    if (!ok) return false;
    // The list redraws after the store has the change, perhaps a moment later: look again for a while.
    let tries = 0;
    const settle = () => {
      const active = document.activeElement;
      const here = article.current;
      if (here?.isConnected) {
        if (focusPostIt ? !here.contains(active) : !active || active === document.body) here.focus();
        if (tries++ < 10) setTimeout(settle, 20);
        return;
      }
      // Only what is shown: a hidden margin's empty line cannot take focus.
      const shown = (el: HTMLElement | null | undefined) => (el && el.isConnected && !el.closest('[hidden]') ? el : null);
      const find = (id: string) => shown(scope.querySelector<HTMLElement>(`article.postit[data-note-id="${id}"]`));
      const target =
        find(note.id) ??
        others.map(find).find((a): a is HTMLElement => !!a) ??
        shown(list?.querySelector<HTMLElement>('[data-postit-empty]')) ??
        shown(scope.querySelector<HTMLElement>('[data-postit-empty]')) ??
        shown(scope.querySelector<HTMLElement>('[data-postit-fallback]')) ??
        shown(document.querySelector<HTMLElement>('[data-postit-fallback]'));
      if (!target && tries++ < 10) return void setTimeout(settle, 20);
      target?.focus();
    };
    setTimeout(settle);
    return true;
  };

  const trash = async ({ replyId, button }: Asking) => {
    setAsking(null);
    if (replyId) {
      if (await run(() => store().setTrashed(note.id, true, replyId), 'Note moved to the trash.')) back(article.current);
      else back(button);
      return;
    }
    if (!(await leaving(() => store().setTrashed(note.id, true), 'Note moved to the trash.', true))) back(button);
  };

  /** Confirmed: the note and its replies go for good. Focus goes to the next post-it, or the list's empty line. */
  const deleteForGood = async (button: HTMLButtonElement | null) => {
    setAskingForGood(null);
    // No longer in the trash (restored on another device; the sync that runs first saw it): not
    // deleted, and said so. It leaves this list all the same, so focus moves on as after a deletion.
    let kept = false;
    const action = async () => {
      try {
        await store().deleteForGood(note.id);
      } catch (e) {
        if (!(e instanceof NotInTrashError)) throw e;
        kept = true;
      }
    };
    setDeletingForGood(true);
    announceNote(NOTE_DELETING);
    const ok = await leaving(action, () => (kept ? NOTE_NOT_IN_TRASH : NOTE_DELETED_FOR_GOOD), true, { saidFailed: NOTE_DELETE_FAILED, anyList: true });
    setDeletingForGood(false);
    if (!ok) back(button);
    else if (kept) onNotDeleted?.(NOTE_NOT_IN_TRASH);
  };
  /** Only in the trash; and a reply shown alone only when its note was deleted for good (one that has not arrived may still come). */
  const canDeleteForGood = note.trashed && (!orphan || note.noteDeleted === true);

  const replies = note.replies.filter((r) => !r.trashed).length;
  const trashText = asking?.replyId
    ? 'Move this reply to the trash?'
    : replies > 0
      ? `Move this note and its ${plural(replies, 'reply', 'replies')} to the trash?`
      : 'Move this note to the trash?';

  const editingNote = box?.kind === 'edit' && box.messageId === note.id;
  const editBox = (message: Message) => (
    <NoteBox
      label="Edit note"
      draftKey={`edit:${message.id}`}
      initial={message.text}
      submitLabel="Save"
      onSubmit={async (text) => {
        await store().edit(note.id, message.id, text);
        announceNote('Note saved.');
        closeBox();
      }}
      onCancel={closeBox}
    />
  );

  const actions = open && !note.trashed;
  const classes = ['postit', `postit-${note.colour}`, resolved && 'postit-resolved', open && 'postit-open', note.trashed && 'postit-trashed']
    .filter(Boolean)
    .join(' ');

  return (
    <article
      ref={article}
      className={classes}
      aria-label={name}
      data-note-id={note.id}
      tabIndex={0}
      onClick={() => {
        if (!open) onOpen(true);
      }}
      onFocus={() => {
        if (!open) onOpen(true);
      }}
    >
      {(note.source === 'claude' || resolved) && (
        <p className="postit-badges">
          {note.source === 'claude' && <span className="postit-badge">From Claude</span>}
          {resolved && (
            <span className="postit-badge postit-badge-resolved">
              <span aria-hidden="true">✓ </span>
              {note.resolvedAt && formatNoteDate(note.resolvedAt) ? `Resolved · ${formatNoteDate(note.resolvedAt)}` : 'Resolved'}
            </span>
          )}
        </p>
      )}
      {context === 'list' && targetLine && <p className="postit-target">{targetLine}</p>}
      {away && (
        <p className="postit-away">
          {away.sentence}
          {note.on && (
            <>
              {' '}
              <span className="postit-was-on">It was on: {note.on}</span>
            </>
          )}
        </p>
      )}
      {anchor === 'unplaced' && (
        <>
          <p className="postit-away">The words this note was on have changed or gone.</p>
          {quote && <blockquote className="postit-quote">{quote}</blockquote>}
        </>
      )}
      {anchor === 'changed' && <p className="postit-away">The words have changed since this note was made.</p>}

      {editingNote ? (
        editBox(note)
      ) : (
        <>
          <p ref={textRef} className={`postit-text${!open && !showAll ? ' postit-clamp' : ''}`}>
            {note.text}
          </p>
          {!open && (clamped || showAll) && (
            <button
              type="button"
              className="postit-more"
              aria-expanded={showAll}
              aria-label={`${showAll ? 'Show less' : 'Show all'}: ${about}`}
              onClick={(e) => {
                e.stopPropagation();
                setShowAll((v) => !v);
              }}
            >
              {showAll ? 'Show less' : 'Show all'}
            </button>
          )}
        </>
      )}
      <p className="postit-meta">{metaLine(note)}</p>
      {failed && <p className="error postit-error">{failed}</p>}
      {open && !editingNote && <OtherWordings message={note} about={about} enabled={actions} onChoose={(text) => choose(note, text)} />}

      {open && (
        <NoteThread
          replies={note.replies}
          about={lowerFirst(name)}
          actions={actions}
          editing={box?.kind === 'edit' ? box.messageId : null}
          box={box?.kind === 'edit' && box.messageId !== note.id ? editBox(note.replies.find((r) => r.id === box.messageId)!) : null}
          onEdit={(r, button) => startBox({ kind: 'edit', messageId: r.id }, button)}
          onTrash={(r, button) => setAsking({ replyId: r.id, button })}
          onChoose={choose}
        />
      )}

      {open && box?.kind === 'reply' && (
        <NoteBox
          label="Reply"
          draftKey={`reply:${note.id}`}
          submitLabel="Reply"
          onSubmit={async (text) => {
            await store().reply(note.id, text);
            announceNote('Reply added.');
            closeBox();
          }}
          onCancel={closeBox}
        />
      )}

      {open && (
        <div className="postit-actions">
          {anchor === 'unplaced' && actions && onAttachToSelection && (
            <>
              <button
                type="button"
                aria-label={`Attach to the selected words: ${about}`}
                aria-disabled={!canAttachToSelection || undefined}
                aria-describedby={canAttachToSelection ? undefined : `${id}-select`}
                onClick={() => {
                  if (canAttachToSelection) void run(onAttachToSelection, 'Note attached.');
                }}
              >
                Attach to the selected words
              </button>
              {!canAttachToSelection && (
                <span id={`${id}-select`} className="postit-hint">
                  Select the words first.
                </span>
              )}
            </>
          )}
          {anchor === 'unplaced' && actions && onMakeWhole && note.target && (
            <button type="button" aria-label={`${wholeLabel(note, notePage)}: ${about}`} onClick={() => void run(onMakeWhole, 'Note attached.')}>
              {wholeLabel(note, notePage)}
            </button>
          )}
          {away && actions && !orphan && (
            <button
              type="button"
              aria-label={`Make it a loose note: ${about}`}
              onClick={() => void leaving(() => store().attach(note.id, null, ''), 'Note attached.')}
            >
              Make it a loose note
            </button>
          )}
          {actions && !orphan && (
            <button type="button" aria-label={`Reply: ${about}`} onClick={(e) => startBox({ kind: 'reply' }, e.currentTarget)}>
              Reply
            </button>
          )}
          {actions && !orphan && (
            <button
              type="button"
              aria-label={`${resolved ? 'Reopen' : 'Resolve'}: ${about}`}
              onClick={() => void leaving(() => store().setResolved(note.id, !resolved), resolved ? 'Note reopened.' : 'Note resolved.')}
            >
              {resolved ? 'Reopen' : 'Resolve'}
            </button>
          )}
          {actions && (
            <button type="button" aria-label={`Edit: ${about}`} onClick={(e) => startBox({ kind: 'edit', messageId: note.id }, e.currentTarget)}>
              Edit
            </button>
          )}
          {actions && !orphan && (
            <button
              ref={colourButton}
              type="button"
              aria-label={`Colour: ${about}`}
              aria-expanded={colours}
              aria-controls={colours ? `${id}-colours` : undefined}
              onClick={() => {
                setBox(null);
                setColours((v) => !v);
              }}
            >
              Colour
            </button>
          )}
          {actions && !orphan && onAttach && (
            <button type="button" aria-label={`Attach to…: ${about}`} onClick={onAttach}>
              Attach to…
            </button>
          )}
          {actions && (
            <button type="button" aria-label={`Move to trash: ${about}`} onClick={(e) => setAsking({ button: e.currentTarget })}>
              Move to trash
            </button>
          )}
          {note.trashed && (
            <button
              type="button"
              aria-label={`Restore: ${about}`}
              aria-disabled={deletingForGood || undefined}
              onClick={() => {
                if (!deletingForGood) void leaving(() => store().setTrashed(note.id, false), 'Note restored.');
              }}
            >
              Restore
            </button>
          )}
          {canDeleteForGood && (
            // Not `disabled` while it runs: the button keeps the focus it was given back when the question closed.
            <button
              type="button"
              className="btn-danger-quiet"
              aria-label={`${deletingForGood ? NOTE_DELETING : 'Delete for good'}: ${about}`}
              aria-disabled={deletingForGood || undefined}
              onClick={(e) => {
                if (!deletingForGood) setAskingForGood({ button: e.currentTarget });
              }}
            >
              {deletingForGood ? NOTE_DELETING : 'Delete for good'}
            </button>
          )}
          {actions && onGoTo && (
            <button type="button" aria-label={`${context === 'margin' ? 'Go to text' : 'Go to'}: ${about}`} onClick={onGoTo}>
              {context === 'margin' ? 'Go to text' : 'Go to'}
            </button>
          )}
        </div>
      )}

      {open && colours && (
        <ColourChoice
          id={`${id}-colours`}
          value={pending}
          onChange={(c, final) => {
            setPending(c);
            if (final) commitColour(c);
          }}
          onLeave={() => commitColour(pending, false)}
        />
      )}

      {asking && (
        <div onKeyDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
          <ConfirmDialog
            text={trashText}
            confirmLabel="Move to trash"
            onConfirm={() => void trash(asking)}
            onCancel={() => {
              const button = asking.button;
              setAsking(null);
              back(button);
            }}
          />
        </div>
      )}
      {askingForGood &&
        canDeleteForGood &&
        // Outside the post-it: a trashed one is drawn faded, and the dialog must not be.
        createPortal(
          <div onKeyDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.stopPropagation()}>
            <ConfirmModal
              text={DELETE_NOTE_FOR_GOOD}
              more={binSentence ? [binSentence] : undefined}
              confirmLabel="Delete for good"
              danger
              onConfirm={() => void deleteForGood(askingForGood.button)}
              onCancel={() => {
                const button = askingForGood.button;
                setAskingForGood(null);
                back(button);
              }}
            />
          </div>,
          document.body,
        )}
    </article>
  );

  function commitColour(c: PostitColour, close = true) {
    if (close) {
      setColours(false);
      back(colourButton.current);
    }
    if (c === written.current) return;
    const had = written.current;
    written.current = c;
    void run(() => store().setColour(note.id, c), 'Colour changed.').then((ok) => {
      // A colour that was not written can be chosen again (final review I3).
      if (!ok && written.current === c) {
        written.current = had;
        setPending(had);
      }
    });
  }
}

function wholeLabel(note: Note, notePage: boolean): string {
  if (note.target?.kind === 'entry') return 'Make it a note on the whole entry';
  return notePage ? 'Make it a note on the whole sketchpad' : 'Make it a note on the whole scene';
}
