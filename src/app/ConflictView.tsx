import { useCallback, useEffect, useRef, useState } from 'react';
import { flushPendingSave } from './autosave';
import { formatWords } from './format';
import { bookHref } from './router';
import { getStore } from './store';
import { useProject } from './useProject';
import { parseSceneFile } from '../project/sceneFile';
import { countWords } from '../project/wordCount';
import { dismissClash, requestSync, useSyncStatus } from '../sync/syncScheduler';
import type { Conflict } from '../store/projectStore';
import type { SceneMeta } from '../project/types';

type Choice = 'local' | 'remote' | 'both';

interface Side {
  text: string;
  paragraphs: string[];
  words: number;
  changed: string | null;
}

interface Card {
  path: string;
  title: string;
  /** The scene is in the trash: every choice keeps both texts there. */
  trashed: boolean;
  /** This device has no file at the path (the scene was removed here). */
  removedHere: boolean;
  local: Side;
  remote: Side;
  /** Paragraphs (by index) that differ, per side. */
  localChanged: Set<number>;
  remoteChanged: Set<number>;
  /** Card fields (title, status, …) whose values differ, shown as "here" / "there". */
  fields: { name: string; local: string; remote: string }[];
  /** What the writer is shown, handed back to the store so a choice only applies to these versions. */
  expected: { localText: string; remoteRev: string };
}

const FIELDS: { name: string; get: (m: SceneMeta) => string }[] = [
  { name: 'Title', get: (m) => m.title },
  { name: 'Status', get: (m) => m.status },
  { name: 'Synopsis', get: (m) => m.synopsis },
  { name: 'POV', get: (m) => m.pov },
  { name: 'Place', get: (m) => m.place },
];

const paragraphsOf = (body: string): string[] =>
  body
    .split(/\r?\n(?:[ \t]*\r?\n)+/)
    .map((p) => p.trim())
    .filter((p) => p !== '');

function formatDate(iso: string): string | null {
  const d = new Date(iso);
  return iso && !Number.isNaN(d.getTime()) ? d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : null;
}

function sideOf(text: string): Side & { title: string; meta: SceneMeta } {
  const { meta, body } = parseSceneFile(text);
  const paragraphs = paragraphsOf(body);
  return { text, paragraphs, words: countWords(body), changed: formatDate(meta.updated), title: meta.title, meta };
}

/** Indexes of the paragraphs in `a` and in `b` that are not in their longest common subsequence. */
export function differingParagraphs(a: string[], b: string[]): { a: Set<number>; b: Set<number> } {
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const onlyA = new Set(a.keys());
  const onlyB = new Set(b.keys());
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      onlyA.delete(i++);
      onlyB.delete(j++);
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) i++;
    else j++;
  }
  return { a: onlyA, b: onlyB };
}

function cardOf(c: Conflict): Card {
  const local = sideOf(c.localText);
  const remote = sideOf(c.remoteText);
  const diff = differingParagraphs(local.paragraphs, remote.paragraphs);
  return {
    path: c.path,
    title: (c.localText !== '' && local.title) || remote.title || 'Untitled scene',
    trashed: c.path.startsWith('trash/'),
    removedHere: c.localText === '',
    local,
    remote,
    localChanged: diff.a,
    remoteChanged: diff.b,
    fields:
      c.localText === ''
        ? []
        : FIELDS.map((f) => ({ name: f.name, local: f.get(local.meta), remote: f.get(remote.meta) })).filter(
            (f) => f.local !== f.remote,
          ),
    expected: { localText: c.localText, remoteRev: c.remoteRev },
  };
}

function Version({ label, side, changed }: { label: string; side: Side; changed: Set<number> }) {
  return (
    <section className="conflict-side" aria-label={label}>
      <h3>{label}</h3>
      <p className="conflict-meta">
        {formatWords(side.words)}
        {side.changed && ` · Last changed ${side.changed}`}
      </p>
      <div className="conflict-text">
        {side.paragraphs.map((p, i) => (
          <p key={i} className={changed.has(i) ? 'changed' : undefined}>
            {changed.has(i) && <span className="sr-only">Changed</span>}
            {p}
          </p>
        ))}
      </div>
    </section>
  );
}

function message(card: Card, choice: Choice): string {
  const t = `“${card.title}”`;
  const differ = card.local.text !== card.remote.text;
  if (card.removedHere) {
    return choice === 'local'
      ? `Kept ${t} removed. The other device’s version is kept in the trash, titled “${card.title} (other device)”.`
      : `Restored the other device’s version of ${t}.`;
  }
  if (card.trashed) {
    const kept = choice === 'remote' ? 'the other device’s' : 'this device’s';
    const inTrash = choice === 'remote' ? 'This device’s' : 'The other device’s';
    return `Kept ${kept} version of ${t}.${differ ? ` ${inTrash} version is also kept in the trash.` : ''}`;
  }
  if (choice === 'both') return `Added “${card.title} (other device)” after the scene.`;
  if (choice === 'local') {
    return `Kept this device’s version of ${t}.${differ ? ' The other device’s version is kept in the trash.' : ''}`;
  }
  return `Kept the other device’s version of ${t}.${differ ? ' This device’s version is kept in the trash.' : ''}`;
}

/**
 * Where the writer settles scenes changed on two devices. Every stored conflict is
 * shown, including ones whose local file is gone: the record may hold the only copy
 * of the other device's text.
 */
export default function ConflictView({ projectId }: { projectId: string }) {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const clashes = useSyncStatus((s) => s.clashes);
  const syncState = useSyncStatus((s) => s.state);
  const waiting = useSyncStatus((s) => s.waiting);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const headings = useRef(new Map<string, HTMLHeadingElement>());
  /** Where focus goes after the next render: a card's heading (by path) or the page heading. */
  const focusNext = useRef<string | 'page' | null>('page');
  /** Only the newest read of the list is applied, so an older one never puts stale versions back. */
  const readToken = useRef(0);
  const ready = useRef(false);

  const load = useCallback(async (): Promise<Card[]> => {
    const list = await getStore().listConflicts(projectId);
    return list.sort((a, b) => a.path.localeCompare(b.path)).map(cardOf);
  }, [projectId]);

  /** Reads the list again; `then` runs in the same render as the new list. A read overtaken by a newer one is not shown. */
  const refresh = useCallback(
    async (then?: (fresh: Card[]) => void): Promise<void> => {
      const token = ++readToken.current;
      const fresh = await load();
      then?.(fresh);
      if (token === readToken.current) setCards(fresh);
    },
    [load],
  );

  useEffect(() => {
    let live = true;
    // Typing still waiting to be saved reaches the store first, so the versions shown include it.
    flushPendingSave()
      .then(() => refresh())
      .then(() => {
        if (live) ready.current = true;
      })
      .catch((e: unknown) => {
        console.error(e);
        setFailed(true);
      });
    return () => {
      live = false;
      ready.current = false;
    };
  }, [refresh]);

  // A pass may add, change or settle records while this screen is open.
  useEffect(() => {
    if (ready.current) refresh().catch((e: unknown) => console.error(e));
  }, [syncState, waiting, clashes, refresh]);

  useEffect(() => {
    const target = focusNext.current;
    if (!target || cards === null) return;
    focusNext.current = null;
    (target === 'page' ? pageHeading.current : headings.current.get(target))?.focus();
  });

  async function settle(card: Card, choice: Choice) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      // Words typed into a scene are stored first; the store refuses the choice if they differ from what was shown.
      await flushPendingSave();
      const store = getStore();
      const result = await store.resolveConflict(projectId, card.path, choice, card.expected);
      if (result === 'changed') {
        await refresh((fresh) => {
          const still = fresh.some((c) => c.path === card.path);
          focusNext.current = still ? card.path : (fresh[0]?.path ?? 'page');
          setAnnouncement(still ? 'This scene changed while you were looking. Check it again.' : 'This was settled meanwhile.');
        });
        return;
      }
      const state = useProject.getState();
      await state.refreshBook(projectId);
      // The scene may be open: put the chosen text in the editor so no stale text is written back.
      const sceneId = /^manuscript\/([^/]+)\.md$/.exec(card.path)?.[1];
      if (sceneId && choice !== 'local' && state.manifest?.id === projectId && state.openSceneId === sceneId) {
        state.showPulledScene(projectId, sceneId, await store.readScene(projectId, sceneId));
      }
      requestSync('now');
      const at = cards?.findIndex((c) => c.path === card.path) ?? 0;
      await refresh((fresh) => {
        // The card that took the settled one's place, or the first left; the page heading when none is.
        focusNext.current = (fresh[at] ?? fresh[0])?.path ?? 'page';
        setAnnouncement(message(card, choice));
      });
    } catch (e) {
      console.error(e);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (cards === null) {
    return (
      <main className="conflicts">
        <p className="conflict-meta">{failed ? 'Something went wrong reading this book. Reload the page to try again.' : 'Opening…'}</p>
      </main>
    );
  }

  const nothing = cards.length === 0 && clashes.length === 0;
  return (
    <main className="conflicts">
      <h1 ref={pageHeading} tabIndex={-1}>
        Needs your attention
      </h1>
      <p role="status" className="conflict-status">
        {announcement}
      </p>
      {failed && (
        <p role="alert" className="banner error">
          That did not work. Nothing was lost; try again.
        </p>
      )}
      {nothing && (
        <div className="conflict-empty">
          <p>Nothing needs your attention.</p>
          <a href={bookHref(projectId)}>Back to the book</a>
        </div>
      )}
      {clashes.length > 0 && (
        <ul className="conflict-clashes" aria-label="Book details changed on both devices">
          {clashes.map((sentence) => (
            <li key={sentence}>
              <span>{sentence}</span>
              <button type="button" onClick={() => void dismissClash(projectId, sentence)}>
                Dismiss
              </button>
            </li>
          ))}
        </ul>
      )}
      {cards.length > 0 && (
        <p className="conflict-lead">
          These scenes were changed on this device and on another. Nothing has been lost: choose which text to keep.
        </p>
      )}
      {cards.map((card) => {
        const id = `conflict-${card.path.replace(/[^a-z0-9]/gi, '-')}`;
        return (
          <article key={card.path} className="conflict" aria-labelledby={id}>
            <h2
              id={id}
              tabIndex={-1}
              ref={(el) => {
                if (el) headings.current.set(card.path, el);
                else headings.current.delete(card.path);
              }}
            >
              {card.title}
            </h2>
            {card.trashed && (
              <p className="conflict-note">
                This scene is in the trash. Both versions stay in the trash: the one you do not keep is added there as “
                {card.title} (this device)” or “{card.title} (other device)”.
              </p>
            )}
            {!card.trashed && !card.removedHere && (
              <p className="conflict-note">
                “Keep this device” and “Keep other device” keep the version you do not choose in the trash. “Keep both”
                adds the other device’s version as a new scene.
              </p>
            )}
            {card.removedHere && (
              <p className="conflict-note">
                This scene was removed on this device. “Keep it removed” keeps the other device’s version in the trash.
              </p>
            )}
            {card.fields.length > 0 && (
              <ul className="conflict-fields" aria-label="Details that differ">
                {card.fields.map((f) => (
                  <li key={f.name}>
                    <strong>{f.name}:</strong> {f.local === '' ? '(empty)' : `“${f.local}”`} on this device,{' '}
                    {f.remote === '' ? '(empty)' : `“${f.remote}”`} on the other device.
                  </li>
                ))}
              </ul>
            )}
            <div className="conflict-sides">
              {card.removedHere ? (
                <section className="conflict-side" aria-label="This device">
                  <h3>This device</h3>
                  <p className="conflict-meta">Removed</p>
                </section>
              ) : (
                <Version label="This device" side={card.local} changed={card.localChanged} />
              )}
              <Version label="Other device" side={card.remote} changed={card.remoteChanged} />
            </div>
            <div className="conflict-actions">
              <button type="button" disabled={busy} onClick={() => void settle(card, 'local')}>
                {card.removedHere ? 'Keep it removed' : 'Keep this device'}
              </button>
              <button type="button" disabled={busy} onClick={() => void settle(card, 'remote')}>
                {card.removedHere ? 'Restore other device’s version' : 'Keep other device'}
              </button>
              {!card.trashed && !card.removedHere && (
                <button type="button" disabled={busy} onClick={() => void settle(card, 'both')}>
                  Keep both
                </button>
              )}
            </div>
          </article>
        );
      })}
    </main>
  );
}
