// The book's Trash (step 8, plan Task 6; preflight F6, F8, F10, F17–F22, F32, F37, F40), at
// #/p/<id>/trash in the Write view's main pane: the text files and pictures in the trash, and the
// texts this device kept of items another device removed from it. Every action calls one reviewed
// store method; the lists follow the databases (a sync pass, another tab) by themselves.
import FootIcon from './FootIcon';
import { useEffect, useId, useRef, useState } from 'react';
import Modal from './Modal';
import ConfirmModal from './ConfirmModal';
import { VersionList } from './HistoryPanel';
import { ReadOnlyBody, bodyOfText, isScriptPath } from './VersionView';
import { getStore } from './store';
import { useLive } from './useLive';
import { useProject } from './useProject';
import { picturesEdited } from './PicturesPanel';
import { thumbnailAt } from './pictureThumbs';
import { bookHref, notesHref, picturesHref, trashHref, useRoute, worldHref } from './router';
import { formatSize, plural } from './format';
import { formatWhen, itemsLine } from './historyWords';
import { requestSync } from '../sync/syncScheduler';
import { BookPicturesFullError, type RemovedItem, type TrashItem, type TrashKind, type TrashRestore } from '../store/projectStore';
import type { ProviderId } from '../store/db';
import { pictureExtOf } from '../project/paths';
import type { Version } from '../history/historyDb';
import { UNTITLED_NOTE } from '../project/binder';
import { buildWorld, type World, type WorldCard } from '../world/model';
import { readingOrder } from '../world/layout';

export const KIND_LABEL: Record<TrashKind, string> = {
  scene: 'Scene',
  'note-page': 'Sketchpad',
  entry: 'Story bible entry',
  picture: 'Picture',
  copy: 'Extra copy',
  card: 'Card',
  board: 'Board',
};
export const EXTRA_COPY_HELP = 'A second copy that syncing kept so no text was lost.';
export const TRASH_EMPTY = 'The trash is empty.';
const DRY_LINE = 'Nothing regretted. Yet.';
/** Where a storage keeps what was deleted from it, for a while: said wherever something is deleted for good. */
export const OWN_BIN: Partial<Record<ProviderId, string>> = {
  gdrive: 'Google Drive keeps deleted files in its own bin for a while.',
  onedrive: 'OneDrive keeps deleted files in its own recycle bin for a while.',
};
const WENT_WRONG = 'Something went wrong. What is still listed here is still in the trash.';

/** What an item with no title is called, by kind; a picture this device knows no description of is `Picture` (F19). */
const UNTITLED: Record<TrashKind, string> = {
  scene: 'Untitled scene',
  'note-page': UNTITLED_NOTE,
  entry: 'Untitled entry',
  picture: 'Picture',
  copy: 'Untitled scene',
  card: 'Untitled card',
  board: 'Untitled board',
};

/** The name a row shows. */
const nameOf = (item: { kind: TrashKind; title: string }) => item.title || UNTITLED[item.kind];

/** The Kind cell: a board's says how many cards went to the trash with it (`Board · 12 cards`). */
const kindOf = (item: TrashItem): string =>
  item.kind === 'board' && item.cards !== undefined ? `${KIND_LABEL.board} · ${plural(item.cards, 'card')}` : KIND_LABEL[item.kind];

/** Where a restored item went, for `Restored “<title>” to <place>.` */
function placeOf(r: TrashRestore): string {
  if (r.where === 'place') return r.folderTitle !== null ? `its place in “${r.folderTitle}”` : 'its place in the book';
  if (r.where === 'end-of-folder') return `the end of “${r.folderTitle ?? ''}”`;
  if (r.where === 'bible') return 'the story bible';
  if (r.where === 'pictures') return 'the pictures';
  // Rule the World (Task 3; the Trash screen's own wording for the world may still change).
  if (r.kind === 'board') return 'the boards';
  if (r.where === 'board') return `its board “${r.boardTitle ?? ''}”`;
  if (r.where === 'other-board') return `the board “${r.boardTitle ?? ''}”`;
  if (r.where === 'new-board') return `a new board, “${r.boardTitle ?? ''}”`;
  return 'the end of the book';
}

function restoredHref(projectId: string, r: TrashRestore): string {
  if (r.kind === 'card') return worldHref(projectId, { ...(r.boardId ? { board: r.boardId } : {}), card: r.id });
  if (r.kind === 'board') return worldHref(projectId, { board: r.id });
  if (r.kind === 'picture') return picturesHref(projectId);
  return r.kind === 'bible' ? bookHref(projectId, { bibleId: r.id }) : bookHref(projectId, r.id);
}

/** `Trash · <n>` in the left column (F10, F32): text files and pictures in the trash; notes are not counted. */
export function TrashLink({ projectId }: { projectId: string }) {
  const items = useLive(() => getStore().trashIndex(projectId), [projectId]);
  const route = useRoute();
  const n = items?.length ?? 0;
  return (
    <a className="binder-trash-link" href={trashHref(projectId)} aria-current={route.name === 'trash' ? 'page' : undefined}>
      <FootIcon name="trash" />
      {n > 0 ? `Trash · ${n.toLocaleString('en-US')}` : 'Trash'}
    </a>
  );
}

/** A picture's small copy, read when its row is shown (never for the whole list at once). */
function usePictureUrl(projectId: string, path: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    let made: string | null = null;
    void getStore()
      .pictureBytesAt(projectId, path)
      .then((bytes) => {
        if (!live || !bytes) return;
        made = URL.createObjectURL(new Blob([bytes as BlobPart], { type: pictureExtOf(path) === 'png' ? 'image/png' : 'image/jpeg' }));
        setUrl(made);
      })
      .catch((e: unknown) => console.error(e));
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [projectId, path]);
  return url;
}

/** A row's small copy (made once and kept, as the Pictures page's are), never the full picture (M7). */
function Thumb({ projectId, path }: { projectId: string; path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void thumbnailAt(projectId, path).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [projectId, path]);
  return <span className="trash-thumb">{url && <img src={url} alt="" />}</span>;
}

/** The cards that went to the trash with a board (those not trashed on their own), in reading order. */
function cardsOnTrashedBoard(world: World, boardId: string): WorldCard[] {
  return readingOrder([...world.cards.values()].filter((c) => c.boardId === boardId && c.bin === 'no'));
}

const READ_FAILED = 'Could not read this text. Try again.';
const NOT_IN_TRASH = 'This is no longer in the trash.';
const VERSION_FAILED = 'Could not read this version. Try again.';
const VERSION_GONE = 'This version is no longer on this device.';

type Dialog =
  | { kind: 'view'; item: TrashItem }
  | { kind: 'delete'; item: TrashItem }
  | { kind: 'empty' }
  | { kind: 'view-removed'; item: RemovedItem }
  | { kind: 'delete-removed'; item: RemovedItem };

type Said = { text: string; restored?: TrashRestore };

export default function TrashScreen({ projectId }: { projectId: string }) {
  const titleId = useId();
  const removedId = useId();
  const store = getStore();
  const items = useLive(() => store.trashIndex(projectId), [projectId]);
  const removed = useLive(() => store.removedFromTrash(projectId), [projectId]);
  const [provider, setProvider] = useState<ProviderId | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The row (path or item id, or `all` while emptying) whose restore or delete is running: its
  // actions, and Empty the trash, wait for it, so nothing is restored or deleted twice mid-flight.
  const [busy, setBusy] = useState<string | null>(null);
  const running = async (key: string, work: () => Promise<void>) => {
    setBusy(key);
    try {
      await work();
    } finally {
      setBusy(null);
    }
  };
  const page = useRef<HTMLElement>(null);
  // After an action, focus goes to the row now at the same place in that table, or the empty message.
  const focusNext = useRef<{ table: 'trash' | 'removed'; index: number; before: string } | null>(null);
  const keysOf = (table: 'trash' | 'removed') => (table === 'trash' ? (items ?? []).map((i) => i.path) : (removed ?? []).map((i) => i.itemId)).join('\n');

  useEffect(() => {
    let live = true;
    store
      .getBinding(projectId)
      .then((b) => live && setProvider(b?.provider ?? null))
      .catch((e: unknown) => console.error(e));
    return () => {
      live = false;
    };
  }, [projectId, store]);

  useEffect(() => {
    const f = focusNext.current;
    // Only once that table has changed: the other list can be read again first.
    if (!f || keysOf(f.table) === f.before) return;
    const rows = page.current?.querySelectorAll<HTMLElement>(`[data-trash-table="${f.table}"] tbody tr`) ?? [];
    focusNext.current = null;
    const row = rows[Math.min(f.index, rows.length - 1)];
    (row?.querySelector<HTMLElement>('button') ?? page.current?.querySelector<HTMLElement>('[data-trash-empty]') ?? page.current?.querySelector<HTMLElement>('h1'))?.focus();
  }, [items, removed]);

  const after = (table: 'trash' | 'removed', index: number) => {
    focusNext.current = { table, index, before: keysOf(table) };
  };
  const backToRow = (path: string) =>
    requestAnimationFrame(() => page.current?.querySelector<HTMLElement>(`[data-trash-row="${CSS.escape(path)}"] button`)?.focus());

  /** The book (binder, story bible, pictures) shows what came back or went. */
  const changed = async (pictures: boolean) => {
    if (pictures) picturesEdited();
    else requestSync('edit');
    await useProject.getState().refreshBook(projectId);
  };

  const restore = async (item: TrashItem, index: number) => {
    setProblem(null);
    setSaid(null);
    after('trash', index);
    try {
      const r = await store.restoreFromTrash(projectId, item.path);
      setSaid(
        r.where === 'already-there'
          ? { text: `“${nameOf({ kind: item.kind, title: r.title })}” is already in the book.`, restored: r }
          : { text: `Restored “${nameOf({ kind: item.kind, title: r.title })}” to ${placeOf(r)}.`, restored: r },
      );
      await changed(r.kind === 'picture');
    } catch (e) {
      console.error(e);
      focusNext.current = null;
      setProblem(e instanceof BookPicturesFullError ? e.message : WENT_WRONG);
      backToRow(item.path);
    }
  };

  const deleteForGood = async (item: TrashItem, index: number) => {
    setDialog(null);
    setProblem(null);
    after('trash', index);
    try {
      await store.deleteForGood(projectId, item.path);
      setSaid({ text: `Deleted “${nameOf(item)}” for good.` });
    } catch (e) {
      // It can fail after the file went (its earlier versions could not be deleted): the list says what is left.
      console.error(e);
      setSaid(null);
      setProblem(WENT_WRONG);
    }
    await changed(item.kind === 'picture');
  };

  const emptyTrash = async () => {
    setDialog(null);
    setProblem(null);
    after('trash', 0);
    try {
      const { removed: n } = await store.emptyTrash(projectId);
      setSaid({ text: `Deleted ${plural(n, 'item')} for good.` });
    } catch (e) {
      console.error(e);
      setSaid(null);
      setProblem(WENT_WRONG);
    }
    await changed(true);
  };

  const restoreRemoved = async (item: RemovedItem, index: number) => {
    setProblem(null);
    setSaid(null);
    after('removed', index);
    try {
      const r = await store.restoreRemoved(projectId, item.versionId);
      if (!r) throw new Error('not restored');
      setSaid({ text: `Restored “${nameOf({ kind: item.kind, title: r.title })}” to ${placeOf(r)}.`, restored: r });
      await changed(false);
    } catch (e) {
      console.error(e);
      focusNext.current = null;
      setProblem(WENT_WRONG);
      backToRow(item.itemId);
    }
  };

  const deleteRemoved = async (item: RemovedItem, index: number) => {
    setDialog(null);
    setProblem(null);
    after('removed', index);
    try {
      await store.deleteRemoved(projectId, item.itemId);
      setSaid({ text: `Deleted “${nameOf(item)}” for good.` });
    } catch (e) {
      console.error(e);
      setSaid(null);
      setProblem(WENT_WRONG);
    }
  };

  const list = items ?? [];
  const bytes = list.reduce((sum, i) => sum + i.bytes, 0);
  const others = removed ?? [];
  return (
    <section className="trash-page" aria-labelledby={titleId} ref={page}>
      <h1 id={titleId} tabIndex={-1}>
        Trash
      </h1>
      <p className="trash-intro">Things you moved to the trash stay here until you delete them for good.</p>
      <p role="status" className="trash-said">
        {said && (
          <>
            {said.text} {said.restored && <a href={restoredHref(projectId, said.restored)}>Open it</a>}
          </>
        )}
      </p>
      {problem && (
        <p role="alert" className="error">
          {problem}
        </p>
      )}
      {items && list.length === 0 && (
        <div className="trash-empty" data-trash-empty tabIndex={-1}>
          <p className="dry-line">{DRY_LINE}</p>
          <p>{TRASH_EMPTY}</p>
        </div>
      )}
      {list.length > 0 && (
        <>
          <div className="trash-summary">
            <p>{itemsLine(list.length, bytes)}</p>
            <button type="button" className="btn-danger-quiet" disabled={busy !== null} onClick={() => setDialog({ kind: 'empty' })}>
              Empty the trash
            </button>
            {provider && OWN_BIN[provider] && <p className="muted help">{OWN_BIN[provider]}</p>}
          </div>
          <table className="trash-table" role="table" data-trash-table="trash" aria-labelledby={titleId}>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Name</th>
                <th scope="col" role="columnheader">Kind</th>
                <th scope="col" role="columnheader">Moved to trash</th>
                <th scope="col" role="columnheader">Size</th>
                <th scope="col" role="columnheader">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {list.map((item, index) => {
                const name = nameOf(item);
                return (
                  <tr key={item.path} role="row" data-trash-row={item.path}>
                    <th scope="row" role="rowheader">
                      <span className="trash-name">
                        {item.kind === 'picture' && <Thumb projectId={projectId} path={item.path} />}
                        <span>{name}</span>
                        {item.kind === 'copy' && <span className="muted trash-help">{EXTRA_COPY_HELP}</span>}
                      </span>
                    </th>
                    <td role="cell" data-label="Kind">{kindOf(item)}</td>
                    <td role="cell" data-label="Moved to trash">{item.trashedAt ? <time dateTime={item.trashedAt}>{formatWhen(item.trashedAt)}</time> : '—'}</td>
                    <td role="cell" data-label="Size">{formatSize(item.bytes)}</td>
                    <td role="cell" className="trash-actions">
                      <button type="button" aria-label={`View ${name}`} disabled={busy === item.path || busy === 'all'} onClick={() => setDialog({ kind: 'view', item })}>
                        View
                      </button>
                      <button type="button" aria-label={`Restore ${name}`} disabled={busy === item.path || busy === 'all'} onClick={() => void running(item.path, () => restore(item, index))}>
                        Restore
                      </button>
                      <button type="button" aria-label={`Delete ${name} for good`} disabled={busy === item.path || busy === 'all'} onClick={() => setDialog({ kind: 'delete', item })}>
                        Delete for good
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
      <p className="trash-notes">
        Notes you moved to the trash are on the <a href={notesHref(projectId, { show: 'trash' })}>Procrastinote page</a>, under “In the trash”.
      </p>
      {others.length > 0 && (
        <section className="trash-removed" aria-labelledby={removedId}>
          <h2 id={removedId}>Removed from the trash on another device</h2>
          <p className="muted">Another device deleted these for good. This device kept their text.</p>
          <table className="trash-table" role="table" data-trash-table="removed" aria-labelledby={removedId}>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Name</th>
                <th scope="col" role="columnheader">Kind</th>
                <th scope="col" role="columnheader">Removed</th>
                <th scope="col" role="columnheader">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {others.map((item, index) => {
                const name = nameOf(item);
                return (
                  <tr key={item.itemId} role="row" data-trash-row={item.itemId}>
                    <th scope="row" role="rowheader">{name}</th>
                    <td role="cell" data-label="Kind">{KIND_LABEL[item.kind]}</td>
                    <td role="cell" data-label="Removed">
                      <time dateTime={item.removedAt}>{formatWhen(item.removedAt)}</time>
                    </td>
                    <td role="cell" className="trash-actions">
                      <button type="button" aria-label={`View ${name}`} disabled={busy === item.itemId} onClick={() => setDialog({ kind: 'view-removed', item })}>
                        View
                      </button>
                      <button type="button" aria-label={`Restore ${name} as new`} disabled={busy === item.itemId} onClick={() => void running(item.itemId, () => restoreRemoved(item, index))}>
                        Restore as new
                      </button>
                      <button type="button" aria-label={`Delete ${name} for good`} disabled={busy === item.itemId} onClick={() => setDialog({ kind: 'delete-removed', item })}>
                        Delete for good
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      {dialog?.kind === 'view' && (
        <TrashView
          projectId={projectId}
          name={nameOf(dialog.item)}
          item={dialog.item}
          onClose={() => {
            setDialog(null);
            backToRow(dialog.item.path);
          }}
        />
      )}
      {dialog?.kind === 'view-removed' && (
        <TrashView
          projectId={projectId}
          name={nameOf(dialog.item)}
          removed={dialog.item}
          onClose={() => {
            setDialog(null);
            backToRow(dialog.item.itemId);
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmModal
          text={
            dialog.item.kind === 'picture'
              ? 'Delete this picture for good? This cannot be undone.'
              : `Delete “${nameOf(dialog.item)}” for good? This cannot be undone. Its earlier versions are deleted too.`
          }
          confirmLabel="Delete for good"
          danger
          onConfirm={() => void running(dialog.item.path, () => deleteForGood(dialog.item, Math.max(0, list.findIndex((i) => i.path === dialog.item.path))))}
          onCancel={() => {
            setDialog(null);
            backToRow(dialog.item.path);
          }}
        />
      )}
      {dialog?.kind === 'empty' && (
        <ConfirmModal
          text={
            // The count as the list is now: a file that arrives while it asks goes too (M2).
            list.length === 1
              ? 'Delete the 1 item in the trash for good? This cannot be undone.'
              : `Delete all ${list.length.toLocaleString('en-US')} items in the trash for good? This cannot be undone.`
          }
          confirmLabel="Delete for good"
          danger
          onConfirm={() => void running('all', emptyTrash)}
          onCancel={() => {
            setDialog(null);
            requestAnimationFrame(() => page.current?.querySelector<HTMLElement>('.trash-summary button')?.focus());
          }}
        />
      )}
      {dialog?.kind === 'delete-removed' && (
        <ConfirmModal
          text={`Delete “${nameOf(dialog.item)}” for good? This cannot be undone.`}
          confirmLabel="Delete for good"
          danger
          onConfirm={() => void running(dialog.item.itemId, () => deleteRemoved(dialog.item, Math.max(0, others.findIndex((i) => i.itemId === dialog.item.itemId))))}
          onCancel={() => {
            setDialog(null);
            backToRow(dialog.item.itemId);
          }}
        />
      )}
    </section>
  );
}

/**
 * `View` (F40): the text read-only (a screenplay's as plain lines), a picture with its
 * description; and the item's earlier versions on this device, which can be viewed here but not
 * restored into the trash.
 */
function TrashView({
  projectId,
  name,
  item,
  removed,
  onClose,
}: {
  projectId: string;
  name: string;
  item?: TrashItem;
  removed?: RemovedItem;
  onClose(): void;
}) {
  const titleId = useId();
  const store = getStore();
  const itemId = item?.id ?? removed!.itemId;
  const picture = item?.kind === 'picture' ? item.path : null;
  const board = item?.kind === 'board' ? item.id : null;
  const boardCards = useLive(
    () => (board ? store.worldFiles(projectId).then((files) => cardsOnTrashedBoard(buildWorld(files), board)) : Promise.resolve(null)),
    [projectId, board],
  );
  const url = usePictureUrl(projectId, picture);
  const [text, setText] = useState<{ body: string; script: boolean } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [versionProblem, setVersionProblem] = useState<string | null>(null);
  const versions = useLive(() => (picture || board ? Promise.resolve([] as Version[]) : store.history.listVersions(projectId, itemId)), [projectId, itemId, picture, board]);
  const [open, setOpen] = useState<{ version: Version; body: string } | null>(null);
  useEffect(() => {
    if (picture || board) return;
    let live = true;
    const read = item ? store.readTrashText(projectId, item.path).then((t) => t && { text: t, path: item.path }) : store.history.readVersion(removed!.versionId).then((v) => v && { text: v.text, path: v.version.path });
    void read
      .then((got) => {
        if (!live) return;
        if (got) setText({ body: bodyOfText(got.text), script: isScriptPath(got.path) });
        else setProblem(item ? NOT_IN_TRASH : VERSION_GONE);
      })
      .catch((e: unknown) => {
        console.error(e);
        if (live) setProblem(READ_FAILED);
      });
    return () => {
      live = false;
    };
  }, [projectId, item, removed, picture, board, store]);
  const view = async (v: Version) => {
    setVersionProblem(null);
    if (open?.version.id === v.id) return setOpen(null);
    try {
      const got = await store.history.readVersion(v.id);
      setOpen(got ? { version: v, body: bodyOfText(got.text) } : null);
      if (!got) setVersionProblem(VERSION_GONE);
    } catch (e) {
      console.error(e);
      setOpen(null);
      setVersionProblem(VERSION_FAILED);
    }
  };
  const earlier = (versions ?? []).filter((v) => v.id !== removed?.versionId);
  return (
    <Modal labelledBy={titleId} onClose={onClose} className="dialog scroll-dialog version-dialog">
      <div className="dialog-head">
        <h2 id={titleId}>{name}</h2>
        <button type="button" className="dialog-close" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="version-body" role="region" tabIndex={0} aria-labelledby={titleId}>
        {problem && (
          <p role="alert" className="error">
            {problem}
          </p>
        )}
        {board ? (
          boardCards && (
            <section className="trash-board-cards" aria-labelledby={`${titleId}-cards`}>
              <h3 id={`${titleId}-cards`}>Cards on this board</h3>
              {boardCards.length === 0 ? (
                <p>No cards went to the trash with it.</p>
              ) : (
                <ul aria-labelledby={`${titleId}-cards`}>
                  {boardCards.map((c) => (
                    <li key={c.id}>{c.title.trim() || 'Untitled card'}</li>
                  ))}
                </ul>
              )}
            </section>
          )
        ) : picture ? (
          <figure className="trash-picture">
            {url && <img src={url} alt={item?.title || 'Picture'} />}
            {item?.title && <figcaption>{item.title}</figcaption>}
          </figure>
        ) : (
          text && <ReadOnlyBody body={text.body} script={text.script} />
        )}
        {earlier.length > 0 && (
          <section className="trash-versions" aria-label="Earlier versions">
            <h3>Earlier versions</h3>
            <VersionList versions={earlier} viewing={open?.version.id ?? null} onView={(v) => void view(v)} />
            {versionProblem && (
              <p role="alert" className="error">
                {versionProblem}
              </p>
            )}
            {open && (
              <div className="trash-version-text">
                <h4>{formatWhen(open.version.at)}</h4>
                <ReadOnlyBody body={open.body} script={isScriptPath(open.version.path)} />
              </div>
            )}
          </section>
        )}
      </div>
    </Modal>
  );
}
