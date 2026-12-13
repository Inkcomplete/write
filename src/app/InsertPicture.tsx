// Pictures in a scene, a note page or a story bible entry, from the writer's side (step 7, plan
// Task 5; preflight F10, F18, F19, F23, F29): `Insert picture` in the text's own line, its dialog
// (a new file, or a picture already in the book), image files pasted or dropped into the text, and
// the bar of a selected picture (Edit description, Replace picture…, Remove from this scene, Move to
// trash).
//
// A new picture's bytes are stored before its line is written (constraint 1): the store first,
// then the editor. The line's description belongs to this use; the book's list keeps its own
// (F18). Every picture needs a description, unless it is decoration only (constraint 6): it is
// what a screen reader reads and what Claude is told.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import Modal from './Modal';
import ConfirmDialog from './ConfirmDialog';
import { getStore } from './store';
import { pendingBibleSaveFor, pendingCardSaveFor, pendingSaveFor } from './autosave';
import { onPicturesChange, pictureSource, picturesChanged } from './pictureSource';
import { bookPictures, thumbnail } from './pictureThumbs';
import { requestSync } from '../sync/syncScheduler';
import { intake, LOCATION_REMOVED, PictureError, PICTURE_ERROR_SENTENCES, type IntakeResult } from '../project/imageIntake';
import { parsePictureLine, pictureText, writePictureLine } from '../project/pictures';
import { cardIdOf, parsePath, type PictureExt } from '../project/paths';
import { BookPicturesFullError } from '../store/projectStore';
import { pictureAt, positionOf, type PictureAt, type PictureOptions } from '../editor/pictureNode';
import { trackPictureEditor } from './openPictureEditors';
import { sayAboutPicture, usePictureSaid } from './pictureSaid';
import { NOT_REPLACED, replacedSentence, replacePictureInOpenBook, replaceQuestion, replacing as replaceRunning, useReplacing } from './replacePicture';
import type { PictureAttrs } from '../editor/markdown';
import type { Picture } from '../project/types';

export type PictureWhere = 'scene' | 'page' | 'entry' | 'card';

export const REMOVE_LABEL: Record<PictureWhere, string> = {
  scene: 'Remove from this scene',
  page: 'Remove from this page',
  entry: 'Remove from this entry',
  card: 'Remove from this card',
};

export const NEEDS_DESCRIPTION = 'Describe the picture, or tick “This picture is decoration only”.';
export const NOTHING_CHOSEN = 'Choose a file or a picture in this book.';
const NOT_ADDED = 'Could not add the picture. Try again.';
export const NOT_TRASHED = 'Could not move this picture to the trash.';
/** Edit description saved for a picture taken out of the text while the dialog was open (4+5 M4). */
export const NOT_CHANGED = 'This picture is no longer in the text, so nothing was changed.';
export const PICTURE_HELP = 'Read aloud by screen readers and shown if the picture cannot load.';

/** The files a picture can be made from (the browser's own chooser): Insert picture, Add pictures and Replace picture…. */
export const PICTURE_FILES = 'image/*,.heic,.heif,.avif';

/** `1 place`, `3 places`. */
export const places = (n: number) => `${n} ${n === 1 ? 'place' : 'places'}`;

/**
 * Whether a description says nothing: only spaces, line breaks (U+0085, U+2028, U+2029 included)
 * and invisible characters (zero-width spaces, joiners, direction marks, soft hyphens, byte order
 * marks) (4+5 review M3).
 */
function isBlankDescription(description: string): boolean {
  return pictureText(description).replace(/[\s\p{Z}\p{Cc}\p{Cf}]/gu, '') === '';
}

/** A description and caption as the line will hold them (made one line; a caption holding `](images/` gets a space). */
function stored(description: string, caption: string, id: string, ext: PictureExt): Pick<PictureAttrs, 'description' | 'caption'> {
  const line = parsePictureLine(writePictureLine({ description, id, ext, caption }))!;
  return { description: line.description, caption: line.caption ?? null };
}

/** What the text's own line, the editor and the page get from the pictures of one open text. */
export interface PictureHost {
  /** For SceneEditor's `pictures` (the same object for the life of the host). */
  editorOptions: Partial<PictureOptions>;
  /** For SceneEditor's `onEditor`. */
  onEditor(editor: Editor | null): void;
  /** `Insert picture`, for the text's own line. */
  button: ReactNode;
  /** The dialogs and the bar of a selected picture. */
  ui: ReactNode;
}

type Open =
  | { kind: 'insert'; file: File | null; at: number | null }
  | { kind: 'edit'; at: PictureAt; attrs: PictureAttrs }
  | { kind: 'trash'; id: string; uses: number }
  | { kind: 'replace'; at: PictureAt; file: IntakeResult; uses: number };

/** Text typed and not saved yet, by file path, for `pictureUses`: it counts instead of the stored text. */
export function typedText(projectId: string): (path: string) => { title: string; body: string } | null {
  return (path) => {
    const card = cardIdOf(path);
    if (card !== null) {
      const typed = pendingCardSaveFor(projectId, card);
      return typed ? { title: typed.meta.title, body: typed.body } : null;
    }
    const p = parsePath(path);
    if (!p) return null;
    const typed = p.area === 'bible' ? pendingBibleSaveFor(projectId, p.id) : p.area === 'manuscript' ? pendingSaveFor(projectId, p.id) : null;
    return typed ? { title: typed.meta.title, body: typed.body } : null;
  };
}

/** Holds the pictures of one open scene, note page, entry or card. Give it a `key` per text. */
export function PictureHostFor({ projectId, where, children }: { projectId: string; where: PictureWhere; children(host: PictureHost): ReactNode }) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Replace picture…: the chooser, the use of the picture it was opened on, and the editor as it is now.
  const replaceInput = useRef<HTMLInputElement>(null);
  const replacing = useRef<PictureAt | null>(null);
  const current = useRef<Editor | null>(null);
  current.current = editor;
  useEffect(() => (editor ? trackPictureEditor(editor) : undefined), [editor]);
  const [editorOptions] = useState<Partial<PictureOptions>>(() => ({
    source: pictureSource(projectId),
    onFile: (file, at) => setOpen({ kind: 'insert', file, at }),
  }));
  const back = useCallback(() => {
    setOpen(null);
    if (editor && !editor.isDestroyed) editor.commands.focus();
  }, [editor]);

  /**
   * Selects use `at` of a picture again, with the focus in the text: once the text shown afresh
   * holds it (a few frames at most), else the focus alone goes back to the text.
   */
  const reselect = useCallback((at: PictureAt) => {
    let tries = 0;
    const go = () => {
      const ed = current.current;
      if (!ed || ed.isDestroyed) return;
      const pos = positionOf(ed.state.doc, at);
      if (pos !== null) ed.chain().focus().setNodeSelection(pos).run();
      else if (tries++ < 30) requestAnimationFrame(go);
      else ed.commands.focus();
    };
    go();
  }, []);

  /** The chosen file is made ready as Insert picture does (a cover as a cover), then asked about if the picture is used elsewhere too. */
  const takeReplacement = async (f: File) => {
    const at = replacing.current;
    if (!at || replaceRunning()) return;
    setProblem(null);
    sayAboutPicture('');
    const store = getStore();
    let file: IntakeResult;
    try {
      const cover = await store.loadManifest(projectId).then((m) => m.cover === at.id, () => false);
      file = await intake(f, cover ? 'cover' : 'scene');
    } catch (e) {
      setProblem(e instanceof PictureError ? e.message : PICTURE_ERROR_SENTENCES['not-a-picture']);
      reselect(at);
      return;
    }
    let uses: unknown[];
    try {
      uses = await store.pictureUses(projectId, at.id, typedText(projectId));
    } catch (e) {
      // Not knowing where it is used, the question could not be asked: nothing is replaced.
      console.error(e);
      setProblem(NOT_REPLACED);
      reselect(at);
      return;
    }
    if (uses.length > 1) setOpen({ kind: 'replace', at, file, uses: uses.length });
    else void replace(at, file);
  };

  const replace = async (at: PictureAt, file: IntakeResult) => {
    const done = await replacePictureInOpenBook(projectId, at.id, file);
    if (done.status === 'busy') return;
    if (done.status === 'done') {
      sayAboutPicture(replacedSentence(done.places), done.picture.id);
      reselect({ id: done.picture.id, nth: at.nth });
    } else {
      setProblem(done.status === 'refused' ? done.sentence : NOT_REPLACED);
      reselect(at);
    }
  };

  const askTrash = async (id: string, ext: PictureExt) => {
    void ext;
    const uses = await getStore()
      .pictureUses(projectId, id, typedText(projectId))
      .catch(() => []);
    // It is used here at least, whatever was saved.
    setOpen({ kind: 'trash', id, uses: Math.max(1, uses.length) });
  };

  const host: PictureHost = {
    editorOptions,
    onEditor: setEditor,
    button: (
      <button ref={button} type="button" className="insert-picture" disabled={!editor} onClick={() => setOpen({ kind: 'insert', file: null, at: null })}>
        Insert picture
      </button>
    ),
    ui: (
      <>
        {/* The chooser of Replace picture…: the same files as Insert picture. Opened from the bar. */}
        <input
          ref={replaceInput}
          className="file-input"
          type="file"
          accept={PICTURE_FILES}
          tabIndex={-1}
          aria-hidden="true"
          data-replace-picture=""
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void takeReplacement(f);
          }}
        />
        {editor && (
          <SelectedPictureBar
            projectId={projectId}
            editor={editor}
            removeLabel={REMOVE_LABEL[where]}
            problem={problem}
            onEdit={(pos, attrs) => {
              // The picture is found again by its id when saved, never by this position (4+5 M4).
              const at = pictureAt(editor.state.doc, pos);
              setProblem(null);
              if (at) setOpen({ kind: 'edit', at, attrs });
            }}
            onTrash={(attrs) => void askTrash(attrs.id, attrs.ext)}
            onReplace={(pos) => {
              const at = pictureAt(editor.state.doc, pos);
              if (!at || replaceRunning()) return;
              setProblem(null);
              replacing.current = at;
              replaceInput.current?.click();
            }}
          />
        )}
        {open?.kind === 'replace' && (
          <ConfirmDialog
            text={replaceQuestion(open.uses)}
            confirmLabel="Replace"
            onCancel={() => {
              setOpen(null);
              reselect(open.at);
            }}
            onConfirm={() => {
              setOpen(null);
              void replace(open.at, open.file);
            }}
          />
        )}
        {open?.kind === 'insert' && editor && (
          <InsertPictureDialog
            projectId={projectId}
            file={open.file}
            onCancel={back}
            onInsert={(attrs) => {
              setOpen(null);
              editor.chain().focus().insertPicture(attrs, open.at).run();
            }}
          />
        )}
        {open?.kind === 'edit' && editor && (
          <EditPictureDialog
            attrs={open.attrs}
            onCancel={back}
            onSave={(change) => {
              setOpen(null);
              const changed = !editor.isDestroyed && editor.chain().focus().updatePicture(open.at, change).run();
              if (!changed) setProblem(NOT_CHANGED);
            }}
          />
        )}
        {open?.kind === 'trash' && (
          <ConfirmDialog
            text={`This picture is used in ${places(open.uses)}. They will show an empty frame.`}
            confirmLabel="Move to trash"
            onCancel={back}
            onConfirm={() => {
              const id = open.id;
              back();
              setProblem(null);
              getStore()
                .trashPicture(projectId, id)
                .then(
                  () => {
                    picturesChanged();
                    // Nothing in the store asks for a pass, and a picture alone asks for none.
                    requestSync('edit');
                  },
                  () => setProblem(NOT_TRASHED),
                );
            }}
          />
        )}
      </>
    ),
  };
  return <>{children(host)}</>;
}

/** The picture the selection holds, with its position, or null. */
function selectedPicture(editor: Editor): { pos: number; attrs: PictureAttrs } | null {
  const sel = editor.state.selection;
  return sel instanceof NodeSelection && sel.node.type.name === 'picture' ? { pos: sel.from, attrs: sel.node.attrs as PictureAttrs } : null;
}

/** Under a selected picture: what can be done with it. Never takes the selection away from it. */
function SelectedPictureBar({
  projectId,
  editor,
  removeLabel,
  problem,
  onEdit,
  onTrash,
  onReplace,
}: {
  projectId: string;
  editor: Editor;
  removeLabel: string;
  problem: string | null;
  onEdit(pos: number, attrs: PictureAttrs): void;
  onTrash(attrs: PictureAttrs): void;
  onReplace(pos: number): void;
}) {
  const [picked, setPicked] = useState(() => selectedPicture(editor));
  const [top, setTop] = useState<number | null>(null);
  const busy = useReplacing();
  // What Replace picture… said about this picture: put in the polite line once it is on the page,
  // so it is read out (a live region that arrives with its words may be read by no one).
  const sayNow = usePictureSaid(picked?.attrs.id ?? null);
  const [said, setSaid] = useState('');
  useEffect(() => setSaid(sayNow), [sayNow]);
  const wrap = editor.view.dom.closest('.scene-text') as HTMLElement | null;
  const bar = useRef<HTMLDivElement>(null);
  // Move to trash is offered where it can work: a picture in the book's list (here or not yet) or
  // here. One neither listed nor here (trashed, or pasted from another book) has nothing to trash.
  const pickedId = picked?.attrs.id ?? null;
  const [inBook, setInBook] = useState<{ id: string; yes: boolean } | null>(null);
  useEffect(() => {
    if (!pickedId) return;
    let live = true;
    const check = () =>
      void getStore()
        .listPictures(projectId)
        .then(
          (all) => live && setInBook({ id: pickedId, yes: all.some((p) => p.picture.id === pickedId) }),
          () => live && setInBook({ id: pickedId, yes: true }),
        );
    check();
    const off = onPicturesChange((what) => what === 'pictures' && check());
    return () => {
      live = false;
      off();
    };
  }, [projectId, pickedId]);
  const canTrash = inBook?.id === pickedId ? inBook.yes : true;
  useLayoutEffect(() => {
    const follow = () => {
      if (editor.isDestroyed) return;
      const now = selectedPicture(editor);
      setPicked((was) => (was?.pos === now?.pos && was?.attrs === now?.attrs ? was : now));
    };
    follow();
    editor.on('transaction', follow);
    return () => {
      editor.off('transaction', follow);
    };
  }, [editor]);
  // The bar sits in room made for it under the picture, inside the picture's own frame, so it never
  // covers the text around it (however small the picture).
  useLayoutEffect(() => {
    const figure = picked && !editor.isDestroyed ? (editor.view.nodeDOM(picked.pos) as HTMLElement | null) : null;
    if (!figure || !wrap || !bar.current) return;
    const place = () => {
      const height = bar.current?.offsetHeight ?? 0;
      figure.style.paddingBottom = `${height + 10}px`;
      setTop(figure.getBoundingClientRect().bottom - wrap.getBoundingClientRect().top - height - 4);
    };
    place();
    const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
    watch?.observe(wrap);
    return () => {
      watch?.disconnect();
      figure.style.paddingBottom = '';
    };
  }, [picked, editor, wrap]);
  if ((!picked && !problem) || !wrap) return null;
  const keep = (e: React.MouseEvent) => e.preventDefault(); // the picture stays selected
  return createPortal(
    <div ref={bar} className="picture-bar" role="group" aria-label="Picture" style={top === null ? undefined : { top }}>
      {picked && (
        <>
          <button type="button" onMouseDown={keep} onClick={() => onEdit(picked.pos, picked.attrs)}>
            Edit description
          </button>
          {canTrash && (
            <button type="button" onMouseDown={keep} disabled={busy} onClick={() => onReplace(picked.pos)}>
              Replace picture…
            </button>
          )}
          <button
            type="button"
            onMouseDown={keep}
            onClick={() => {
              editor.chain().focus().setNodeSelection(picked.pos).deleteSelection().run();
            }}
          >
            {removeLabel}
          </button>
          {canTrash && (
            <button type="button" onMouseDown={keep} onClick={() => onTrash(picked.attrs)}>
              Move to trash
            </button>
          )}
        </>
      )}
      {picked && (
        <p role="status" className="muted picture-said">
          {said}
        </p>
      )}
      {problem && (
        <p role="alert" className="error">
          {problem}
        </p>
      )}
    </div>,
    wrap,
  );
}

/** The description, decoration-only and caption fields, shared by both dialogs. */
function DescriptionFields({
  description,
  decoration,
  caption,
  onChange,
  invalid,
}: {
  description: string;
  decoration: boolean;
  caption: string;
  onChange(change: Partial<{ description: string; decoration: boolean; caption: string }>): void;
  invalid: boolean;
}) {
  const id = useId();
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-d`}>Describe the picture</label>
        <textarea
          id={`${id}-d`}
          rows={2}
          value={decoration ? '' : description}
          disabled={decoration}
          aria-describedby={`${id}-h`}
          aria-invalid={invalid || undefined}
          onChange={(e) => onChange({ description: e.target.value })}
        />
        <p id={`${id}-h`} className="muted help">
          {PICTURE_HELP}
        </p>
      </div>
      <label className="check">
        <input type="checkbox" checked={decoration} onChange={(e) => onChange({ decoration: e.target.checked })} />
        This picture is decoration only
      </label>
      <div className="field">
        <label htmlFor={`${id}-c`}>Caption (optional)</label>
        <input id={`${id}-c`} value={caption} onChange={(e) => onChange({ caption: e.target.value })} />
      </div>
    </>
  );
}

type Chosen =
  | { kind: 'file'; busy: true }
  | { kind: 'file'; busy: false; result: IntakeResult; url: string }
  | { kind: 'file'; busy: false; error: string }
  | { kind: 'book'; picture: Picture };

/** `Insert a picture`: a new file, or one of the book's pictures; then its description and caption. */
function InsertPictureDialog({
  projectId,
  file,
  onInsert,
  onCancel,
}: {
  projectId: string;
  /** A file pasted or dropped: taken in as soon as the dialog opens. */
  file: File | null;
  onInsert(attrs: Omit<PictureAttrs, 'line'>): void;
  onCancel(): void;
}) {
  const titleId = useId();
  const inputId = useId();
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [fields, setFields] = useState({ description: '', decoration: false, caption: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [book, setBook] = useState<{ picture: Picture; url: string }[]>([]);
  const urls = useRef<string[]>([]);
  const turn = useRef(0);
  /** False once the dialog has gone (Cancel, Escape): a picture still being stored is then not inserted. */
  const stillOpen = useRef(true);
  useEffect(() => {
    stillOpen.current = true;
    return () => {
      stillOpen.current = false;
    };
  }, []);
  const url = (bytes: Uint8Array, ext: PictureExt) => {
    const u = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: ext === 'png' ? 'image/png' : 'image/jpeg' }));
    urls.current.push(u);
    return u;
  };

  useEffect(() => {
    let live = true;
    void (async () => {
      // The small copies the Pictures page makes, made once per picture (review M7): no full bytes read here.
      const here = (await bookPictures(projectId).catch(() => ({ pictures: [] }))).pictures.filter((p) => p.digest);
      const shown: { picture: Picture; url: string }[] = [];
      for (const { picture, digest } of here) {
        const u = await thumbnail(projectId, picture.id, digest!);
        if (!live) return;
        if (u) shown.push({ picture, url: u });
      }
      if (live) setBook(shown);
    })();
    return () => {
      live = false;
    };
  }, [projectId]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const take = useCallback(async (f: File) => {
    const ticket = ++turn.current;
    setError(null);
    setChosen({ kind: 'file', busy: true });
    try {
      const result = await intake(f, 'scene');
      if (ticket === turn.current) setChosen({ kind: 'file', busy: false, result, url: url(result.bytes, result.ext) });
    } catch (e) {
      const sentence = e instanceof PictureError ? e.message : PICTURE_ERROR_SENTENCES['not-a-picture'];
      if (ticket === turn.current) setChosen({ kind: 'file', busy: false, error: sentence });
    }
  }, []);
  useEffect(() => {
    if (file) void take(file);
  }, [file, take]);

  const insert = async () => {
    if (!chosen || (chosen.kind === 'file' && (chosen.busy || 'error' in chosen))) return setError(NOTHING_CHOSEN);
    const description = fields.decoration ? '' : fields.description;
    if (!fields.decoration && isBlankDescription(description)) return setError(NEEDS_DESCRIPTION);
    setError(null);
    if (chosen.kind === 'book') {
      const { id, ext } = chosen.picture;
      return onInsert({ id, ext, ...stored(description, fields.caption, id, ext) });
    }
    setBusy(true);
    try {
      // The intake's bytes go to the store as they are and are never used again (their digest is the picture's identity).
      const picture = await getStore().addPicture(projectId, chosen.result, description);
      if (!stillOpen.current) {
        // Cancelled while it was being stored: not inserted, and taken out of the book again (review M2).
        await getStore().withdrawPicture(projectId, picture.id).catch((e: unknown) => console.error(e));
        picturesChanged();
        return;
      }
      picturesChanged();
      requestSync('edit');
      onInsert({ id: picture.id, ext: picture.ext, ...stored(description, fields.caption, picture.id, picture.ext) });
    } catch (e) {
      setBusy(false);
      setError(e instanceof BookPicturesFullError ? e.message : NOT_ADDED);
    }
  };

  const preview = chosen?.kind === 'book' ? book.find((b) => b.picture.id === chosen.picture.id)?.url : chosen && 'url' in chosen ? chosen.url : null;
  const chosenError = chosen?.kind === 'file' && 'error' in chosen ? chosen.error : null;
  return (
    <Modal labelledBy={titleId} onClose={onCancel} className="dialog picture-dialog">
      <h2 id={titleId}>Insert a picture</h2>
      <div className="picture-source">
        <input
          id={inputId}
          className="file-input"
          type="file"
          accept={PICTURE_FILES}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void take(f);
          }}
        />
        <label htmlFor={inputId} className="file-button">
          Choose a file
        </label>
        <p className="muted help">{LOCATION_REMOVED}</p>
      </div>
      {book.length > 0 && (
        <div className="picture-choices" role="group" aria-labelledby={`${titleId}-book`}>
          <h3 id={`${titleId}-book`}>Pictures in this book</h3>
          <ul>
            {book.map(({ picture, url: u }) => (
              <li key={picture.id}>
                <button
                  type="button"
                  aria-pressed={chosen?.kind === 'book' && chosen.picture.id === picture.id}
                  aria-label={picture.description || 'A picture with no description'}
                  onClick={() => {
                    ++turn.current;
                    setError(null);
                    setChosen({ kind: 'book', picture });
                    setFields((f) => ({ ...f, description: picture.description, decoration: false }));
                  }}
                >
                  <img src={u} alt="" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {chosen?.kind === 'file' && chosen.busy && (
        <p role="status" className="muted">
          Getting the picture ready…
        </p>
      )}
      {chosenError && (
        <p role="alert" className="error">
          {chosenError}
        </p>
      )}
      {preview && <img className="picture-preview" src={preview} alt="" />}
      <DescriptionFields {...fields} invalid={error === NEEDS_DESCRIPTION} onChange={(c) => setFields((f) => ({ ...f, ...c }))} />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void insert()}>
          Insert
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}

/** `Edit description`: this use's description and caption (F18); the book's list is not changed. */
function EditPictureDialog({ attrs, onSave, onCancel }: { attrs: PictureAttrs; onSave(change: Pick<PictureAttrs, 'description' | 'caption'>): void; onCancel(): void }) {
  const titleId = useId();
  const [fields, setFields] = useState({ description: attrs.description, decoration: attrs.description === '', caption: attrs.caption ?? '' });
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    const description = fields.decoration ? '' : fields.description;
    if (!fields.decoration && isBlankDescription(description)) return setError(NEEDS_DESCRIPTION);
    onSave(stored(description, fields.caption, attrs.id, attrs.ext));
  };
  return (
    <Modal labelledBy={titleId} onClose={onCancel} className="dialog picture-dialog">
      <h2 id={titleId}>Edit description</h2>
      <DescriptionFields {...fields} invalid={error !== null} onChange={(c) => setFields((f) => ({ ...f, ...c }))} />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn-primary" onClick={save}>
          Save
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}
