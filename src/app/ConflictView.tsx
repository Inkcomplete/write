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
}

const paragraphsOf = (body: string): string[] =>
  body
    .split(/\r?\n(?:[ \t]*\r?\n)+/)
    .map((p) => p.trim())
    .filter((p) => p !== '');

function formatDate(iso: string): string | null {
  const d = new Date(iso);
  return iso && !Number.isNaN(d.getTime()) ? d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : null;
}

function sideOf(text: string): Side & { title: string } {
  const { meta, body } = parseSceneFile(text);
  const paragraphs = paragraphsOf(body);
  return { text, paragraphs, words: countWords(body), changed: formatDate(meta.updated), title: meta.title };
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
  if (card.removedHere) {
    return choice === 'local' ? `Kept ${t} removed.` : `Restored the other device’s version of ${t}.`;
  }
  if (card.trashed) {
    return choice === 'remote'
      ? `Kept the other device’s version of ${t}; this device’s version is also in the trash.`
      : `Kept this device’s version of ${t}; the other device’s version is also in the trash.`;
  }
  if (choice === 'both') return `Added “${card.title} (other device)” after the scene.`;
  return `Kept ${choice === 'local' ? 'this' : 'the other'} device’s version of ${t}.`;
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
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const headings = useRef(new Map<string, HTMLHeadingElement>());
  /** Where focus goes after the next render: a card's heading (by path) or the page heading. */
  const focusNext = useRef<string | 'page' | null>('page');

  const load = useCallback(async (): Promise<Card[]> => {
    const list = await getStore().listConflicts(projectId);
    return list.sort((a, b) => a.path.localeCompare(b.path)).map(cardOf);
  }, [projectId]);

  useEffect(() => {
    load().then(setCards, (e: unknown) => {
      console.error(e);
      setFailed(true);
    });
  }, [load]);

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
      // Words typed into a scene are stored first, so nothing waits behind the choice.
      await flushPendingSave();
      const store = getStore();
      await store.resolveConflict(projectId, card.path, choice);
      const state = useProject.getState();
      await state.refreshBook(projectId);
      // The scene may be open: put the chosen text in the editor so no stale text is written back.
      const sceneId = /^manuscript\/([^/]+)\.md$/.exec(card.path)?.[1];
      if (sceneId && choice !== 'local' && state.manifest?.id === projectId && state.openSceneId === sceneId) {
        state.showPulledScene(projectId, sceneId, await store.readScene(projectId, sceneId));
      }
      requestSync('now');
      const fresh = await load();
      // The card that took the settled one's place, or the first left; the page heading when none is.
      const at = cards?.findIndex((c) => c.path === card.path) ?? 0;
      focusNext.current = (fresh[at] ?? fresh[0])?.path ?? 'page';
      setAnnouncement(message(card, choice));
      setCards(fresh);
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
              <button type="button" onClick={() => dismissClash(sentence)}>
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
            {card.removedHere && <p className="conflict-note">This scene was removed on this device.</p>}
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
