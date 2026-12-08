// The Inspector's History tab (step 8, plan Task 4; preflight F14, F16, F28, F29, F33): the open
// scene's, note page's or entry's earlier versions on this device, newest first. A list reads
// version rows only, never their texts (F29), and shows 50 at a time. Viewing reads one text;
// restoring asks first and goes through restoreVersion (the current text is kept first).
import { useId, useRef, useState } from 'react';
import ConfirmModal from './ConfirmModal';
import VersionView from './VersionView';
import { getStore } from './store';
import { restoreVersion, type RestoreResult } from './restoreVersion';
import { useLive } from './useLive';
import { formatWords, plural } from './format';
import {
  NO_VERSIONS,
  REASON_TEXT,
  clearItemLabel,
  formatWhen,
  historyIntro,
  versionsLine,
  whenInSentence,
  type HistoryItemKind,
} from './historyWords';
import { useNotes } from '../notes/useNotes';
import type { Version } from '../history/historyDb';

/** How many versions are shown at first, and added by `Show older versions` (F29). */
export const VERSIONS_PAGE = 50;

/** What a restore that did not happen says; `restored` has its own sentence. */
const NOT_RESTORED: Partial<Record<RestoreResult, string>> = {
  same: 'The text is already this version.',
  typed: 'Nothing was restored, because you were typing in it. Stop typing and try again.',
  gone: 'This version is no longer on this device.',
  unsaved: 'Your latest changes are still being saved. Try again in a moment.',
  'another-tab': 'This book is open in another tab. Close it there to restore a version here.',
  failed: 'Could not restore this version. Try again.',
};

export interface HistoryItem {
  id: string;
  kind: HistoryItemKind;
  /** As the binder names it. */
  title: string;
}

/** Rows of versions (the History tab's, and the trash's `Earlier versions`, which only views). */
export function VersionList({
  versions,
  onView,
  onMark,
  viewing = null,
}: {
  versions: readonly Version[];
  onView(v: Version): void;
  /** `Keep this version` / `Stop keeping`; absent where versions are only viewed. */
  onMark?(v: Version): void;
  /** The version shown under the list, if any (its View is pressed). */
  viewing?: string | null;
}) {
  const [shown, setShown] = useState(VERSIONS_PAGE);
  const listId = useId();
  return (
    <>
      <ul className="version-list" id={listId}>
        {versions.slice(0, shown).map((v) => {
          const whenId = `${listId}-${v.id}`;
          return (
            <li key={v.id} className="version-row" data-version={v.id}>
              <p className="version-when" id={whenId}>
                <time dateTime={v.at}>{formatWhen(v.at)}</time>
                {v.marked && (
                  <span className="version-kept">
                    <span aria-hidden="true">📌 </span>Kept
                  </span>
                )}
              </p>
              <p className="version-why">
                {REASON_TEXT[v.reason]} · {formatWords(v.words)}
              </p>
              <div className="version-actions">
                <button type="button" aria-describedby={whenId} aria-pressed={viewing === null ? undefined : viewing === v.id} onClick={() => onView(v)}>
                  View
                </button>
                {onMark && (
                  <button type="button" aria-describedby={whenId} onClick={() => onMark(v)}>
                    {v.marked ? 'Stop keeping' : 'Keep this version'}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {versions.length > shown && (
        <button
          type="button"
          className="version-more"
          onClick={() => {
            const first = versions[shown];
            setShown((n) => n + VERSIONS_PAGE);
            // Focus goes to the first of the rows just shown.
            requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-version="${first?.id}"] button`)?.focus());
          }}
        >
          Show older versions
        </button>
      )}
    </>
  );
}

/** Whether the item has notes on selected words (not in the trash): the restore confirmation says what becomes of them (F15). */
function useNotesOnWords(itemId: string): boolean {
  return useNotes((s) =>
    s.notes.some((n) => !n.trashed && (n.target?.kind === 'scene' || n.target?.kind === 'entry') && n.target.id === itemId && n.target.anchor !== undefined),
  );
}

export default function HistoryPanel({
  projectId,
  item,
  current,
  onRestored = () => {},
}: {
  projectId: string;
  item: HistoryItem;
  /** The item's text now, with what is not saved yet. */
  current: string;
  /** After a restore: the open text shows the version (the caller puts focus back in it). */
  onRestored?(): void;
}) {
  const versions = useLive(() => getStore().history.listVersions(projectId, item.id), [projectId, item.id]);
  const [viewing, setViewing] = useState<Version | null>(null);
  const [asking, setAsking] = useState<'restore' | 'clear' | null>(null);
  const [said, setSaid] = useState<{ item: string; text: string } | null>(null);
  const notesOnWords = useNotesOnWords(item.id);
  const panel = useRef<HTMLDivElement>(null);
  const backTo = (id: string) =>
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>(`[data-version="${id}"] button`)?.focus());

  const restore = async (v: Version) => {
    setAsking(null);
    setViewing(null);
    const result = await restoreVersion(projectId, v.id);
    if (result === 'restored') {
      setSaid({ item: item.id, text: `Restored the version from ${whenInSentence(formatWhen(v.at))}.` });
      onRestored();
    } else {
      setSaid(NOT_RESTORED[result] ? { item: item.id, text: NOT_RESTORED[result] } : null);
      backTo(v.id);
    }
  };
  const clear = async () => {
    setAsking(null);
    try {
      await getStore().history.clearHistory(projectId, item.id);
    } catch (e) {
      console.error(e);
      setSaid({ item: item.id, text: 'Could not clear this history. Try again.' });
    }
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('[data-history-intro]')?.focus());
  };

  const list = versions ?? [];
  const bytes = list.reduce((sum, v) => sum + v.bytes, 0);
  const title = item.title;
  const message = said?.item === item.id ? said.text : '';
  return (
    <div className="history-panel" ref={panel}>
      <p className="history-intro" data-history-intro tabIndex={-1}>
        {historyIntro(item.kind)}
      </p>
      <p role="status" className="history-said">
        {message}
      </p>
      {versions && list.length === 0 && <p className="muted">{NO_VERSIONS}</p>}
      {list.length > 0 && (
        <>
          <VersionList
            versions={list}
            onView={(v) => setViewing(v)}
            onMark={(v) =>
              void getStore()
                .history.markVersion(v.id, !v.marked)
                .catch((e: unknown) => {
                  console.error(e);
                  setSaid({ item: item.id, text: 'Could not change this version. Try again.' });
                })
            }
          />
          <div className="history-footer">
            <p className="muted">{versionsLine(list.length, bytes)}</p>
            <button type="button" onClick={() => setAsking('clear')}>
              {clearItemLabel(item.kind)}
            </button>
          </div>
        </>
      )}
      {viewing && asking === null && (
        <VersionView
          version={viewing}
          current={current}
          onRestore={() => setAsking('restore')}
          onClose={() => {
            const id = viewing.id;
            setViewing(null);
            backTo(id);
          }}
        />
      )}
      {viewing && asking === 'restore' && (
        <ConfirmModal
          text={`Replace the current text with the version from ${whenInSentence(formatWhen(viewing.at))}? The current text is kept as a version first.`}
          more={notesOnWords ? ['Notes on words that are not in that version stay in the book and say so.'] : undefined}
          confirmLabel="Restore this version"
          onConfirm={() => void restore(viewing)}
          onCancel={() => setAsking(null)}
        />
      )}
      {asking === 'clear' && (
        <ConfirmModal
          text={
            list.length === 1
              ? `Delete the 1 earlier version of “${title}”? Versions you chose to keep are deleted too.`
              : `Delete all ${plural(list.length, 'earlier version')} of “${title}”? Versions you chose to keep are deleted too.`
          }
          confirmLabel="Clear history"
          danger
          onConfirm={() => void clear()}
          onCancel={() => {
            setAsking(null);
            requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('.history-footer button')?.focus());
          }}
        />
      )}
    </div>
  );
}
