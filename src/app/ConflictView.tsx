import { useCallback, useEffect, useRef, useState } from 'react';
import { flushPendingSave, hasPendingSave } from './autosave';
import { formatWords } from './format';
import { bookHref } from './router';
import { getStore } from './store';
import { useProject } from './useProject';
import { useWorld } from './useWorld';
import { parseSceneFile, sceneDone, sceneLabels, scenePage } from '../project/sceneFile';
import { labelsOf } from '../project/manifest';
import { isBibleText, parseBibleFile } from '../project/bibleFile';
import { cardIdOf, inNoteFolder, isBiblePath, isTrashPath, parsePath } from '../project/paths';
import { parseCardFile } from '../world/cardFile';
import { countWords } from '../project/wordCount';
import { scriptSceneTitle } from '../project/sceneTitle';
import { dismissClash, requestSync, useSyncStatus } from '../sync/syncScheduler';
import type { Conflict } from '../store/projectStore';
import type { BibleMeta, BibleType, SceneMeta } from '../project/types';
import { parseNoteFile } from '../notes/noteFile';
import { clipQuote } from '../notes/place';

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
  /** A story bible entry (in bible/, or in the trash) rather than a scene. */
  entry: boolean;
  /** A file in notes/ (preflight F4): both whole texts shown as plain text, two choices only. */
  note: boolean;
  /** A card's text of Rule the World (world/<id>.md): the side not kept becomes a card in the trash. */
  worldCard: boolean;
  /** A card's: each side's own title, which names the copy the store makes of that side. */
  sideTitles?: { local: string; remote: string };
  /** A Fountain scene: its versions are shown as plain monospace text. */
  script: boolean;
  /** The scene or entry is in the trash: every choice keeps both texts there. */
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

const TYPE_LABELS: Record<BibleType, string> = { character: 'Character', place: 'Place', note: 'Note', research: 'Research' };

const ENTRY_FIELDS: { name: string; get: (m: BibleMeta) => string }[] = [
  { name: 'Title', get: (m) => m.title },
  { name: 'Type', get: (m) => TYPE_LABELS[m.type] },
  { name: 'Also called', get: (m) => m.aliases.join(', ') },
];

/** A label's name by id; undefined for an id the book no longer has (not shown). */
type LabelNames = (id: string) => string | undefined;

const FIELDS: { name: string; get: (m: SceneMeta, labelName: LabelNames) => string }[] = [
  { name: 'Title', get: (m) => m.title },
  { name: 'Status', get: (m) => m.status },
  { name: 'Synopsis', get: (m) => m.synopsis },
  { name: 'POV', get: (m) => m.pov },
  { name: 'Place', get: (m) => m.place },
  { name: 'Labels', get: (m, labelName) => sceneLabels(m).flatMap((id) => labelName(id) ?? []).join(', ') },
  { name: 'Complete', get: (m) => (sceneDone(m) ? 'Yes' : 'No') },
  { name: 'Page', get: (m) => (scenePage(m) === 'note' ? 'Sketchpad' : 'Scene') },
];

/**
 * The body's paragraphs. A script keeps each line's leading spaces, which are part of what it says
 * (an indented action line, the spaces in centred text): only line ends are trimmed (final review M6).
 * Prose keeps a paragraph's leading spaces too, so a nested list item shows its indent: only blank
 * lines are trimmed from its start, and white space from its end.
 */
const paragraphsOf = (body: string, script: boolean): string[] =>
  body
    .split(/\r?\n(?:[ \t]*\r?\n)+/)
    .map((p) => {
      const start = p.replace(/^(?:[ \t]*\r?\n)+/, '');
      return script ? start.replace(/[ \t]+$/gm, '').replace(/\r?\n$/, '') : start.trimEnd();
    })
    .filter((p) => p.trim() !== '');

function formatDate(iso: string): string | null {
  const d = new Date(iso);
  return iso && !Number.isNaN(d.getTime()) ? d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : null;
}

/** A card's version: its title is its one detail. */
function cardSideOf(text: string): Side & { title: string; fields: Map<string, string> } {
  const { meta, body } = parseCardFile(text);
  return { text, paragraphs: paragraphsOf(body, false), words: countWords(body), changed: formatDate(meta.updated), title: meta.title, fields: new Map([['Title', meta.title]]) };
}

function sideOf(text: string, entry: boolean, script: boolean, labelName: LabelNames): Side & { title: string; fields: Map<string, string> } {
  const { meta, body } = entry ? parseBibleFile(text) : parseSceneFile(text);
  // a screenplay scene is named by its heading, as the binder names it (final review M3)
  const title = script && !entry && scenePage(meta as SceneMeta) !== 'note' ? scriptSceneTitle(body, meta.title) : meta.title;
  const fields = new Map(
    entry
      ? ENTRY_FIELDS.map((f) => [f.name, f.get(meta as BibleMeta)])
      : FIELDS.map((f) => [f.name, f.get(meta as SceneMeta, labelName)]),
  );
  const paragraphs = paragraphsOf(body, script && !entry);
  return { text, paragraphs, words: countWords(body), changed: formatDate(meta.updated), title, fields };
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

/**
 * A file's version in the notes folder, in one plain block: the note's text when it reads as a
 * note file, else its whole text as it is (Task 3 M4). `text` stays the whole file.
 */
function plainSide(path: string, text: string): Side {
  const shown = parseNoteFile(path, text)?.text ?? text;
  return { text, paragraphs: shown === '' ? [] : [shown], words: countWords(shown), changed: null };
}

function noteCardOf(c: Conflict): Card {
  const local = plainSide(c.path, c.localText);
  const remote = plainSide(c.path, c.remoteText);
  // Named by the note's first words, so two note cards are told apart (Task 3 M5).
  const words = clipQuote(local.paragraphs[0] ?? remote.paragraphs[0] ?? '', 40);
  return {
    path: c.path,
    note: true,
    worldCard: false,
    entry: false,
    script: false,
    title: words ? `A note in Procrastinote: “${words}”` : 'A note in Procrastinote',
    trashed: false,
    removedHere: false,
    local,
    remote,
    localChanged: new Set(),
    remoteChanged: new Set(),
    fields: [],
    expected: { localText: c.localText, remoteRev: c.remoteRev },
  };
}

function cardOf(c: Conflict, labelName: LabelNames): Card {
  if (inNoteFolder(c.path)) return noteCardOf(c);
  const worldCard = cardIdOf(c.path) !== null;
  const entry =
    !worldCard && (isBiblePath(c.path) || (isTrashPath(c.path) && isBibleText(c.localText !== '' ? c.localText : c.remoteText)));
  const script = parsePath(c.path)?.ext === 'fountain';
  const local = worldCard ? cardSideOf(c.localText) : sideOf(c.localText, entry, script, labelName);
  const remote = worldCard ? cardSideOf(c.remoteText) : sideOf(c.remoteText, entry, script, labelName);
  const diff = differingParagraphs(local.paragraphs, remote.paragraphs);
  return {
    path: c.path,
    note: false,
    worldCard,
    ...(worldCard ? { sideTitles: { local: local.title, remote: remote.title } } : {}),
    entry,
    script,
    title: (c.localText !== '' && local.title) || remote.title || (worldCard ? 'Untitled card' : entry ? 'Untitled entry' : 'Untitled scene'),
    trashed: isTrashPath(c.path),
    removedHere: c.localText === '',
    local,
    remote,
    localChanged: diff.a,
    remoteChanged: diff.b,
    fields:
      c.localText === ''
        ? []
        : [...local.fields].map(([name, value]) => ({ name, local: value, remote: remote.fields.get(name)! })).filter(
            (f) => f.local !== f.remote,
          ),
    expected: { localText: c.localText, remoteRev: c.remoteRev },
  };
}

function Version({ label, side, changed, script, plain = false }: { label: string; side: Side; changed: Set<number>; script: boolean; plain?: boolean }) {
  return (
    <section className="conflict-side" aria-label={label}>
      <h3>{label}</h3>
      <p className="conflict-meta">
        {formatWords(side.words)}
        {side.changed && ` · Last changed ${side.changed}`}
      </p>
      <div className={plain ? 'conflict-text plain' : script ? 'conflict-text script' : 'conflict-text'}>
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

/** A screenplay's "Keep both" copy as the binder names it: the other device's heading, or its title, then "(other device)". */
function copyTitle(remoteText: string): string {
  const { meta, body } = parseSceneFile(remoteText);
  return scriptSceneTitle(body, `${meta.title} (other device)`);
}

function message(card: Card, choice: Choice): string {
  if (card.note) {
    const kept = choice === 'remote' ? 'the other device' : 'this device';
    return `Kept the version from ${kept}. The other version is now a loose note in Procrastinote.`;
  }
  const t = `“${card.title}”`;
  const differ = card.local.text !== card.remote.text;
  if (card.removedHere) {
    return choice === 'local'
      ? `Kept ${t} removed. The other device’s version is kept in the trash, titled “${card.title} (other device)”.`
      : `Restored the other device’s version of ${t}.`;
  }
  if (card.worldCard) {
    // The store titles each copy from the text it copies (addCardCopy), not from this device's title.
    const other = `${card.sideTitles?.remote ?? card.title} (other device)`;
    const here = `${card.sideTitles?.local ?? card.title} (this device)`;
    if (choice === 'both') return `Added “${other}” beside the card.`;
    if (!differ) return `Kept ${choice === 'remote' ? 'the other device’s' : 'this device’s'} version of ${t}.`;
    return choice === 'local'
      ? `Kept this device’s version of ${t}. The other device’s version is kept in the trash as “${other}”.`
      : `Kept the other device’s version of ${t}. This device’s version is kept in the trash as “${here}”.`;
  }
  if (card.trashed) {
    const kept = choice === 'remote' ? 'the other device’s' : 'this device’s';
    const inTrash = choice === 'remote' ? 'This device’s' : 'The other device’s';
    return `Kept ${kept} version of ${t}.${differ ? ` ${inTrash} version is also kept in the trash.` : ''}`;
  }
  if (choice === 'both') return `Added “${card.script ? copyTitle(card.remote.text) : `${card.title} (other device)`}” after the scene.`;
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
  /** Said when a choice was refused because the scene's or entry's last typing is not saved yet. */
  const [refused, setRefused] = useState('');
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
    const store = getStore();
    const [list, manifest] = await Promise.all([store.listConflicts(projectId), store.loadManifest(projectId)]);
    const names = new Map(labelsOf(manifest).map((l) => [l.id, l.title]));
    return list.sort((a, b) => a.path.localeCompare(b.path)).map((c) => cardOf(c, (id) => names.get(id)));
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
    setRefused('');
    try {
      // Words typed into a scene are stored first; the store refuses the choice if they differ from what was shown.
      await flushPendingSave();
      // A save that failed is still pending: a choice now would be undone by it, or lose it.
      const file = parsePath(card.path);
      const worldCardId = cardIdOf(card.path);
      const fileId = file?.id ?? worldCardId;
      if (fileId && hasPendingSave(projectId, fileId)) {
        setRefused(`Nothing was changed for “${card.title}”: its last changes could not be saved on this device yet. Try again once they are saved.`);
        return;
      }
      const store = getStore();
      const result = await store.resolveConflict(projectId, card.path, choice, card.expected);
      if (result === 'changed') {
        await refresh((fresh) => {
          const still = fresh.some((c) => c.path === card.path);
          focusNext.current = still ? card.path : (fresh[0]?.path ?? 'page');
          const what = card.note ? 'note' : card.worldCard ? 'card' : card.entry ? 'entry' : 'scene';
          setAnnouncement(still ? `This ${what} changed while you were looking. Check it again.` : 'This was settled meanwhile.');
        });
        return;
      }
      const state = useProject.getState();
      await state.refreshBook(projectId);
      // The scene may be open: put the chosen text in the editor so no stale text is written back.
      // A scene of either kind: manuscript/<id>.md or manuscript/<id>.fountain.
      const sceneId = file?.area === 'manuscript' ? file.id : undefined;
      if (sceneId && choice !== 'local' && state.manifest?.id === projectId && state.openSceneId === sceneId) {
        state.showPulledScene(projectId, sceneId, await store.readScene(projectId, sceneId));
      }
      // The same for an open story bible entry.
      const entryId = file?.area === 'bible' ? file.id : undefined;
      if (entryId && choice !== 'local' && state.manifest?.id === projectId && state.openBibleId === entryId) {
        state.showPulledBibleEntry(projectId, entryId, await store.readBibleEntry(projectId, entryId));
      }
      // The same for the card open in Rule the World (refreshBook read its world again).
      const world = useWorld.getState();
      if (worldCardId && choice !== 'local' && world.projectId === projectId && world.openCardId === worldCardId) {
        world.showPulledCard(projectId, worldCardId, await store.readCard(projectId, worldCardId));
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
  const kinds = [
    cards.some((c) => !c.entry && !c.note && !c.worldCard) && 'scenes',
    cards.some((c) => c.entry) && 'story bible entries',
    cards.some((c) => c.worldCard) && 'cards',
    cards.some((c) => c.note) && 'notes',
  ].filter((k): k is string => k !== false);
  const changedThings = `These ${kinds.length > 2 ? `${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}` : kinds.join(' and ')}`;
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
      {refused && (
        <p role="alert" className="banner error">
          {refused}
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
          {changedThings} were changed on this device and on another. Nothing has been lost: choose which text to keep.
        </p>
      )}
      {cards.map((card) => {
        const id = `conflict-${card.path.replace(/[^a-z0-9]/gi, '-')}`;
        const what = card.worldCard ? 'card' : card.entry ? 'entry' : 'scene';
        // "Keep both" adds a scene to the binder, or a card beside a card: there is no such choice for an entry or a note.
        const offerBoth = !card.trashed && !card.removedHere && !card.entry && !card.note;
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
                This {what} is in the trash. Both versions stay in the trash: the one you do not keep is added there as “
                {card.title} (this device)” or “{card.title} (other device)”.
              </p>
            )}
            {offerBoth && card.worldCard && (
              <p className="conflict-note">
                “Keep this device” and “Keep other device” keep the version you do not choose as a card in the trash. “Keep both”
                adds the other device’s version as a new card beside it.
              </p>
            )}
            {offerBoth && !card.worldCard && (
              <p className="conflict-note">
                “Keep this device” and “Keep other device” keep the version you do not choose in the trash. “Keep both”
                adds the other device’s version as a new scene.
              </p>
            )}
            {card.note && <p className="conflict-note">The version you do not keep is saved as a loose note, so nothing is lost.</p>}
            {card.entry && !card.trashed && !card.removedHere && (
              <p className="conflict-note">
                “Keep this device” and “Keep other device” keep the version you do not choose in the trash.
              </p>
            )}
            {card.removedHere && (
              <p className="conflict-note">
                This {what} was removed on this device. “Keep it removed” keeps the other device’s version
                {card.worldCard ? ' as a card in the trash.' : ' in the trash.'}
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
                <Version label="This device" side={card.local} changed={card.localChanged} script={card.script} plain={card.note} />
              )}
              <Version label="Other device" side={card.remote} changed={card.remoteChanged} script={card.script} plain={card.note} />
            </div>
            <div className="conflict-actions">
              <button type="button" disabled={busy} onClick={() => void settle(card, 'local')}>
                {card.removedHere ? 'Keep it removed' : 'Keep this device'}
              </button>
              <button type="button" disabled={busy} onClick={() => void settle(card, 'remote')}>
                {card.removedHere ? 'Restore other device’s version' : 'Keep other device'}
              </button>
              {offerBoth && (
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
