// The Pictures page (step 7, plan Task 6; preflight F10, F18, F19, F34): every picture of the book in
// the Write view's main pane, at #/p/<id>/pictures, with the binder beside it. Each picture has a
// menu: Use as cover, Edit description (the list's own, never a scene's line, F18), Replace picture…
// (2026-12-13: a new file everywhere the picture is used), Where it is used, Download, Move to trash
// (D7: says where it is used first).
//
// The list can change under the page (a sync mends it, keeps both, brings pictures): the page reads
// it again when the book's pictures change, never on a mere change of the save status (review I1).
// Every change made here tells the open editors (picturesChanged) and asks for a pass: a picture
// alone asks for none.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Modal from './Modal';
import { formatSize } from './format';
import ConfirmDialog from './ConfirmDialog';
import { getStore } from './store';
import { download } from './download';
import { bookHref, worldHref } from './router';
import { useMenu, useDismissOutside } from './useMenu';
import { useProject } from './useProject';
import { onPicturesChange, picturesChanged } from './pictureSource';
import { bookPictures, needsDescription, thumbnail, type BookPicture } from './pictureThumbs';
import { NOT_TRASHED, PICTURE_FILES, PICTURE_HELP, places, typedText } from './InsertPicture';
import { NOT_REPLACED, replacedSentence, replacePictureInOpenBook, replaceQuestion, replacing as replaceRunning, useReplacing } from './replacePicture';
import { intake, LOCATION_REMOVED, PictureError, PICTURE_ERROR_SENTENCES, type IntakeResult } from '../project/imageIntake';
import { cardIdOf, parsePath } from '../project/paths';
import { requestSync } from '../sync/syncScheduler';
import { BookPicturesFullError, type PictureUse } from '../store/projectStore';
import { exportFileName } from '../export/fileName';

export const NO_PICTURES = 'No pictures yet. Add cover art or pictures for your scenes.';
export const NEEDS_A_DESCRIPTION = 'Needs a description';
/** The accessible name of a picture with no description (a picture's name is its description). */
export const NO_DESCRIPTION_NAME = 'Picture with no description yet';
const NOT_HERE = 'Picture not on this device yet.';
const NOT_USED = 'Not used in any scene, sketchpad, entry or card yet.';
const NOT_CHANGED = 'Could not change the picture. Try again.';
const LIST_ONLY = 'This changes the description in Pictures only. Scenes keep the description they were given.';

export { formatSize };

/** `1 picture · 340 kB`, `12 pictures · 8.4 MB`. */
export function picturesLine(count: number, bytes: number): string {
  return `${count} ${count === 1 ? 'picture' : 'pictures'} · ${formatSize(bytes)}`;
}

/** What has changed the book's pictures here: the open editors are told, and a pass is asked for. */
export function picturesEdited(): void {
  picturesChanged();
  requestSync('edit');
}

/** A picture's accessible name: its description. */
const nameOf = (p: BookPicture) => p.picture.description || NO_DESCRIPTION_NAME;

type Dialog =
  | { kind: 'describe'; p: BookPicture }
  | { kind: 'uses'; p: BookPicture; uses: PictureUse[] }
  | { kind: 'trash'; p: BookPicture; uses: number }
  | { kind: 'replace'; p: BookPicture; file: IntakeResult; uses: number };

export default function PicturesPanel({ projectId }: { projectId: string }) {
  const titleId = useId();
  const inputId = useId();
  const [list, setList] = useState<{ pictures: BookPicture[]; cover: string | null } | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [menu, setMenu] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [said, setSaid] = useState('');
  const [replaced, setReplaced] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  // Replace picture…: the file chooser, the picture it is for, and the picture to focus once listed.
  const replaceInput = useRef<HTMLInputElement>(null);
  const replacing = useRef<BookPicture | null>(null);
  const focusOnceListed = useRef<string | null>(null);
  // The book's list in project.json changes with a pull or a mend: the page follows it.
  const manifest = useProject((s) => s.manifest);

  const [turn, setTurn] = useState(0);
  const reload = useCallback(() => setTurn((n) => n + 1), []);
  useEffect(() => onPicturesChange((what) => what === 'pictures' && reload()), [reload]);
  useEffect(() => {
    let live = true;
    void bookPictures(projectId).then(
      async (now) => {
        if (!live) return;
        setList(now);
        // Small copies, one at a time, after the list is shown.
        for (const p of now.pictures) {
          if (!p.digest) continue;
          const url = await thumbnail(projectId, p.picture.id, p.digest);
          if (!live) return;
          if (url) setThumbs((was) => (was[p.picture.id] === url ? was : { ...was, [p.picture.id]: url }));
        }
      },
      (e: unknown) => console.error(e),
    );
    return () => {
      live = false;
    };
  }, [projectId, turn, manifest]);

  const closeMenu = useCallback(() => setMenu(null), []);
  useDismissOutside(menu, closeMenu);
  const backTo = (id: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-picture-actions="${id}"]`)?.focus());
  // A replaced picture has a new id: its menu button is focused once the list shows it.
  useEffect(() => {
    const id = focusOnceListed.current;
    if (id && list?.pictures.some((p) => p.picture.id === id)) {
      focusOnceListed.current = null;
      backTo(id);
    }
  }, [list]);

  /** Runs a change of the book's pictures; on failure says so. */
  const change = async (work: () => Promise<void>, failed = NOT_CHANGED) => {
    setProblem(null);
    try {
      await work();
      picturesEdited();
      // The loaded book follows (the cover, the list): the export dialogs read it (step 9 T6).
      await useProject.getState().refreshBook(projectId);
    } catch (e) {
      console.error(e);
      setProblem(failed);
    }
    reload();
  };

  const add = async (files: File[]) => {
    if (!files.length) return;
    setProblem(null);
    setAdding(true);
    let added = 0;
    try {
      for (const f of files) {
        try {
          const result = await intake(f, 'scene');
          // Added here a picture has no description yet: it is asked for when the picture is inserted.
          await getStore().addPicture(projectId, result, '');
          added++;
        } catch (e) {
          if (e instanceof BookPicturesFullError) {
            setProblem(e.message);
            break;
          }
          setProblem(e instanceof PictureError ? e.message : PICTURE_ERROR_SENTENCES['not-a-picture']);
        }
      }
    } finally {
      setAdding(false);
      if (added) {
        picturesEdited();
        setSaid(added === 1 ? 'Added 1 picture.' : `Added ${added} pictures.`);
      }
      reload();
    }
  };

  /** Replace picture…: the chosen file is made ready as Add pictures does (a cover as a cover), then asked about if the picture is used. */
  const takeReplacement = async (f: File) => {
    const p = replacing.current;
    if (!p || replaceRunning()) return;
    setProblem(null);
    setReplaced('');
    let file: IntakeResult;
    try {
      file = await intake(f, list?.cover === p.picture.id ? 'cover' : 'scene');
    } catch (e) {
      setProblem(e instanceof PictureError ? e.message : PICTURE_ERROR_SENTENCES['not-a-picture']);
      backTo(p.picture.id);
      return;
    }
    let uses: unknown[];
    try {
      uses = await getStore().pictureUses(projectId, p.picture.id, typedText(projectId));
    } catch (e) {
      // Not knowing where it is used, the question could not be asked: nothing is replaced.
      console.error(e);
      setProblem(NOT_REPLACED);
      backTo(p.picture.id);
      return;
    }
    if (uses.length > 0) setDialog({ kind: 'replace', p, file, uses: uses.length });
    else void replace(p, file);
  };

  const replace = async (p: BookPicture, file: IntakeResult) => {
    const done = await replacePictureInOpenBook(projectId, p.picture.id, file);
    if (done.status === 'busy') return;
    if (done.status === 'done') {
      setReplaced(replacedSentence(done.places));
      focusOnceListed.current = done.picture.id;
    } else {
      setProblem(done.status === 'refused' ? done.sentence : NOT_REPLACED);
      backTo(p.picture.id);
    }
    reload();
  };

  const useAsCover = (p: BookPicture) =>
    change(async () => {
      const store = getStore();
      // A picture here but not in the list gets its entry first: only a listed picture can be the cover.
      if (!p.listed) await store.describePicture(projectId, p.picture.id, p.picture.description);
      await store.setCover(projectId, p.picture.id);
    });

  const askTrash = async (p: BookPicture) => {
    const uses = await getStore()
      .pictureUses(projectId, p.picture.id, typedText(projectId))
      .catch(() => []);
    setDialog({ kind: 'trash', p, uses: uses.length });
  };

  const showUses = async (p: BookPicture) => {
    const uses = await getStore()
      .pictureUses(projectId, p.picture.id, typedText(projectId))
      .catch(() => []);
    setDialog({ kind: 'uses', p, uses });
  };

  const save = async (p: BookPicture) => {
    try {
      const { bytes } = await getStore().readPicture(projectId, p.picture.id);
      // Named by its description, made safe and cut to a sensible length as an export's name is (final review M12).
      download(bytes, exportFileName(p.picture.description || p.picture.id, p.picture.ext), p.picture.ext === 'png' ? 'image/png' : 'image/jpeg');
    } catch (e) {
      console.error(e);
      setProblem(NOT_CHANGED);
    }
  };

  const pictures = list?.pictures ?? [];
  const total = pictures.reduce((sum, p) => sum + p.picture.bytes, 0);
  return (
    <section className="pictures-page" aria-labelledby={titleId}>
      <h1 id={titleId} ref={heading} tabIndex={-1}>
        Pictures
      </h1>
      {pictures.length > 0 && <p className="pictures-total">{picturesLine(pictures.length, total)}</p>}
      <div className="pictures-add">
        <input
          id={inputId}
          className="file-input"
          type="file"
          multiple
          accept={PICTURE_FILES}
          disabled={adding}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            void add(files);
          }}
        />
        <label htmlFor={inputId} className="file-button">
          Add pictures
        </label>
        <p className="muted help">{LOCATION_REMOVED}</p>
      </div>
      {/* The chooser of Replace picture…: the same files as Add pictures, one at a time. Opened from the menu. */}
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
      <p role="status" className="sr-only">
        {adding ? 'Adding pictures…' : said}
      </p>
      <p role="status" className="muted pictures-replaced">
        {replaced}
      </p>
      {problem && (
        <p role="alert" className="error">
          {problem}
        </p>
      )}
      {list && pictures.length === 0 && <p className="empty-note">{NO_PICTURES}</p>}
      {pictures.length > 0 && (
        <ul className="picture-grid">
          {pictures.map((p) => (
            <PictureTile
              key={p.picture.id}
              p={p}
              url={thumbs[p.picture.id] ?? null}
              cover={list?.cover === p.picture.id}
              menuOpen={menu === p.picture.id}
              onToggleMenu={() => setMenu((m) => (m === p.picture.id ? null : p.picture.id))}
              onCloseMenu={() => {
                setMenu(null);
                backTo(p.picture.id);
              }}
              onDismissMenu={closeMenu}
              act={(what) => {
                setMenu(null);
                if (what === 'cover') void useAsCover(p).then(() => backTo(p.picture.id));
                else if (what === 'no-cover') void change(() => getStore().setCover(projectId, null)).then(() => backTo(p.picture.id));
                else if (what === 'describe') setDialog({ kind: 'describe', p });
                else if (what === 'replace') {
                  if (replaceRunning()) return;
                  // Focus goes back to the menu button: there it is when the chooser closes, chosen or not.
                  replacing.current = p;
                  backTo(p.picture.id);
                  replaceInput.current?.click();
                }
                else if (what === 'uses') void showUses(p);
                else if (what === 'download') void save(p).then(() => backTo(p.picture.id));
                else void askTrash(p);
              }}
            />
          ))}
        </ul>
      )}
      {dialog?.kind === 'describe' && (
        <DescribeDialog
          description={dialog.p.picture.description}
          onCancel={() => {
            setDialog(null);
            backTo(dialog.p.picture.id);
          }}
          onSave={(text) => {
            const id = dialog.p.picture.id;
            setDialog(null);
            void change(() => getStore().describePicture(projectId, id, text)).then(() => backTo(id));
          }}
        />
      )}
      {dialog?.kind === 'uses' && (
        <UsesDialog
          projectId={projectId}
          uses={dialog.uses}
          onClose={() => {
            setDialog(null);
            backTo(dialog.p.picture.id);
          }}
        />
      )}
      {dialog?.kind === 'replace' && (
        <ConfirmDialog
          text={replaceQuestion(dialog.uses)}
          confirmLabel="Replace"
          onCancel={() => {
            setDialog(null);
            backTo(dialog.p.picture.id);
          }}
          onConfirm={() => {
            setDialog(null);
            void replace(dialog.p, dialog.file);
          }}
        />
      )}
      {dialog?.kind === 'trash' && (
        <ConfirmDialog
          text={dialog.uses > 0 ? `This picture is used in ${places(dialog.uses)}. They will show an empty frame.` : 'Move this picture to the trash?'}
          confirmLabel="Move to trash"
          onCancel={() => {
            setDialog(null);
            backTo(dialog.p.picture.id);
          }}
          onConfirm={() => {
            const id = dialog.p.picture.id;
            setDialog(null);
            void change(() => getStore().trashPicture(projectId, id), NOT_TRASHED).then(() => heading.current?.focus());
          }}
        />
      )}
    </section>
  );
}

type Action = 'cover' | 'no-cover' | 'describe' | 'replace' | 'uses' | 'download' | 'trash';

function PictureTile({
  p,
  url,
  cover,
  menuOpen,
  onToggleMenu,
  onCloseMenu,
  onDismissMenu,
  act,
}: {
  p: BookPicture;
  url: string | null;
  cover: boolean;
  menuOpen: boolean;
  onToggleMenu(): void;
  onCloseMenu(): void;
  onDismissMenu(): void;
  act(what: Action): void;
}) {
  const { rootProps, menuProps } = useMenu({ open: menuOpen, onClose: onCloseMenu, onDismiss: onDismissMenu });
  const name = nameOf(p);
  const id = p.picture.id;
  const needs = needsDescription(p);
  const busy = useReplacing();
  return (
    <li className="picture-tile" data-menu-root={id} {...rootProps}>
      <figure className={p.here ? 'picture-thumb' : 'picture-thumb missing'}>
        {p.here ? (
          // One element named by the description, whether the small copy is there yet or not.
          <div className="picture-image" role="img" aria-label={name}>
            {url && <img src={url} alt="" />}
          </div>
        ) : (
          <div className="picture-frame">
            <p className="picture-description">{p.picture.description}</p>
            <p className="picture-why">{NOT_HERE}</p>
          </div>
        )}
        {cover && <span className="picture-cover-mark">Cover</span>}
      </figure>
      <div className="picture-under">
        <p className={needs ? 'picture-name needs' : 'picture-name'}>{needs ? NEEDS_A_DESCRIPTION : p.picture.description}</p>
        <button
          type="button"
          className="row-actions"
          data-picture-actions={id}
          aria-label={`Actions for ${name}`}
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? `picture-menu-${id}` : undefined}
          onClick={onToggleMenu}
        >
          ⋯
        </button>
      </div>
      {menuOpen && (
        <div id={`picture-menu-${id}`} className="row-menu" role="group" aria-label={`Actions for ${name}`} {...menuProps}>
          {/* A picture whose bytes are not here can be the cover: it shows once they arrive. */}
          {cover ? (
            <button type="button" onClick={() => act('no-cover')}>
              Stop using as cover
            </button>
          ) : (
            <button type="button" onClick={() => act('cover')}>
              Use as cover
            </button>
          )}
          <button type="button" onClick={() => act('describe')}>
            Edit description
          </button>
          <button type="button" disabled={busy} onClick={() => act('replace')}>
            Replace picture…
          </button>
          <button type="button" onClick={() => act('uses')}>
            Where it is used
          </button>
          {p.here && (
            <button type="button" onClick={() => act('download')}>
              Download
            </button>
          )}
          <button type="button" onClick={() => act('trash')}>
            Move to trash
          </button>
        </div>
      )}
    </li>
  );
}

function DescribeDialog({ description, onSave, onCancel }: { description: string; onSave(text: string): void; onCancel(): void }) {
  const titleId = useId();
  const fieldId = useId();
  const [text, setText] = useState(description);
  return (
    <Modal labelledBy={titleId} onClose={onCancel} className="dialog picture-dialog">
      <h2 id={titleId}>Edit description</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(text);
        }}
      >
        <div className="field">
          <label htmlFor={fieldId}>Describe the picture</label>
          <textarea id={fieldId} rows={3} value={text} aria-describedby={`${fieldId}-h`} onChange={(e) => setText(e.target.value)} />
          <p id={`${fieldId}-h`} className="muted help">
            {PICTURE_HELP} {LIST_ONLY}
          </p>
        </div>
        <div className="dialog-actions">
          <button type="submit" className="btn-primary">
            Save
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

function UsesDialog({ projectId, uses, onClose }: { projectId: string; uses: PictureUse[]; onClose(): void }) {
  const titleId = useId();
  return (
    <Modal labelledBy={titleId} onClose={onClose} className="dialog picture-dialog">
      <h2 id={titleId}>Where it is used</h2>
      {uses.length === 0 ? (
        <p>{NOT_USED}</p>
      ) : (
        <ul className="picture-uses">
          {uses.map((u) => {
            const card = cardIdOf(u.path);
            if (card !== null) {
              return (
                <li key={u.path}>
                  <a href={worldHref(projectId, { card })}>{u.title || 'Untitled card'}</a>
                </li>
              );
            }
            const at = parsePath(u.path);
            const target = at?.area === 'bible' ? { bibleId: at.id } : at ? { sceneId: at.id } : null;
            const title = u.title || (at?.area === 'bible' ? 'Untitled entry' : 'Untitled scene');
            return <li key={u.path}>{target ? <a href={bookHref(projectId, target)}>{title}</a> : title}</li>;
          })}
        </ul>
      )}
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
