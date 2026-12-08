// Settings: History on this device (step 8, plan Task 7; preflight F10, F33): how many earlier
// versions each book has here and their size, with `Clear history`; in a book, that book first
// and the size of its trash. Sizes read version rows only, never texts.
import { useState } from 'react';
import ConfirmModal from './ConfirmModal';
import { getStore } from './store';
import { useLive } from './useLive';
import { formatSize, plural } from './format';
import { trashHref } from './router';

export const HISTORY_SETTINGS_INTRO =
  'Inkcomplete keeps earlier versions of your scenes on this device so you can go back. They are not synced and are not sent anywhere.';

interface BookHistory {
  id: string;
  title: string;
  versions: number;
  bytes: number;
  /** Versions `Clear history` spares: each lists an item removed from the trash on another device (I1). */
  removed: number;
}

/** What `Clear history` leaves (I1): the texts listed in the trash as removed on another device. */
export const keptRemovedText = (n: number): string =>
  `Kept: the text of ${plural(n, 'thing')} removed from the trash on another device. Delete ${n === 1 ? 'it' : 'them'} on the Trash page.`;

export default function HistorySettings({ projectId }: { projectId: string | null }) {
  const store = getStore();
  const books = useLive(async (): Promise<BookHistory[]> => {
    const all = await store.listProjects();
    const ordered = projectId ? [...all.filter((p) => p.id === projectId), ...all.filter((p) => p.id !== projectId)] : all;
    const out: BookHistory[] = [];
    for (const p of ordered) {
      const size = await store.history.historySize(p.id);
      out.push({ id: p.id, title: p.title, ...size, removed: (await store.removedFromTrash(p.id)).length });
    }
    return out;
  }, [projectId, store]);
  const trash = useLive(
    async () => (projectId ? (await store.trashIndex(projectId)).reduce((sum, i) => sum + i.bytes, 0) : null),
    [projectId, store],
  );
  const [clearing, setClearing] = useState<BookHistory | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const backTo = (id: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-clear-history="${id}"]`)?.focus());

  return (
    <section className="storage-card" aria-labelledby="history-title">
      <h2 id="history-title">History on this device</h2>
      <p className="storage-note">{HISTORY_SETTINGS_INTRO}</p>
      <ul className="history-books">
        {(books ?? []).map((b) => (
          <li key={b.id}>
            <span>
              {b.title} · {plural(b.versions, 'version')} · {formatSize(b.bytes)}
            </span>
            {b.versions > b.removed && (
              <button type="button" data-clear-history={b.id} aria-label={`Clear history of ${b.title}`} onClick={() => setClearing(b)}>
                Clear history
              </button>
            )}
            {b.removed > 0 && b.versions === b.removed && <p className="storage-note">{keptRemovedText(b.removed)}</p>}
          </li>
        ))}
      </ul>
      {failed && (
        <p role="alert" className="error">
          {failed}
        </p>
      )}
      {projectId && trash != null && (
        <p>
          <a href={trashHref(projectId)}>Trash: {formatSize(trash)}</a>
        </p>
      )}
      {clearing && (
        <ConfirmModal
          text={`${clearing.versions - clearing.removed === 1 ? 'Delete the 1 earlier version' : `Delete all ${plural(clearing.versions - clearing.removed, 'earlier version')}`} in “${clearing.title}”? Versions you chose to keep are deleted too. Your current text, the trash and unsettled conflicts are not touched.`}
          confirmLabel="Clear history"
          danger
          onConfirm={() => {
            const b = clearing;
            setClearing(null);
            setFailed(null);
            void store.clearBookHistory(b.id).catch((e: unknown) => {
              console.error(e);
              setFailed(`Could not clear the history of “${b.title}”. Try again.`);
            });
            requestAnimationFrame(() => document.getElementById('history-title')?.closest('section')?.querySelector<HTMLElement>('button, a')?.focus());
          }}
          onCancel={() => {
            const id = clearing.id;
            setClearing(null);
            backTo(id);
          }}
        />
      )}
    </section>
  );
}
