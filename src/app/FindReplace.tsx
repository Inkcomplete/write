// Find and replace (step 8, T7; preflight F9, F15, F43–F46, G11–G14, section H), at
// #/p/<id>/find in the Write view's main pane. A plain caller of the engine's app layer
// (./replaceInBook.ts): the counts shown are the find's, the replace takes exactly what the find
// listed, and after a replace or an undo the page finds again, as revisions have moved on. Not
// offered in a screenplay.
import FootIcon from './FootIcon';
import { memo, useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import ConfirmModal from './ConfirmModal';
import { getStore } from './store';
import { useLive } from './useLive';
import { useProject } from './useProject';
import { bookHref, findAtHref, findHref, navigate, useRoute } from './router';
import { plural } from './format';
import { formatWhen, whenInSentence } from './historyWords';
import { KIND_LABEL } from './TrashScreen';
import { findInOpenBook, replaceInOpenBook, undoReplaceInOpenBook, type ReplaceOutcome, type UndoOutcome } from './replaceInBook';
import { MATCH_LIST_LIMIT, listReplaces, replaceAllOf, type FindResult, type FindScope, type FoundKind, type FoundScene, type ReplaceChoice } from '../search/book';
import { isSearchable, type Query } from '../search/text';
import { UNTITLED_NOTE } from '../project/binder';

export const FIND_DRY_LINE = 'Find the word you used forty times.';
export const ANOTHER_TAB = 'This book is open in another tab. Close it there to replace text here.';
const NOTHING_FOUND = 'Nothing found.';
const UNCHANGED = 'Nothing was changed, because the replacement is the same as the text found.';
const REPLACE_FAILED = 'Something went wrong. Nothing was replaced.';
const UNDO_FAILED = 'Something went wrong. Nothing was put back.';
const UNDO_GONE = 'This replace is no longer on this device.';
const UNDO_STOPPED = 'It stopped part-way, because this device has no room to keep the current text first. Nothing after that was changed.';
const FIND_AGAIN = 'Press Find again to replace with these settings.';
const CONFLICT_LINE = 'This scene has an unsettled conflict, so a replace leaves it alone.';

/** The name a found item shows. */
const nameOf = (s: { kind: FoundKind; title: string }) =>
  s.title || (s.kind === 'entry' ? 'Untitled entry' : s.kind === 'note-page' ? UNTITLED_NOTE : 'Untitled scene');

const summaryOf = (r: FindResult) => (r.matches === 0 ? NOTHING_FOUND : `${plural(r.matches, 'match', 'matches')} in ${plural(r.scenes.length, 'scene')}.`);

const changedMeanwhile = (k: number) =>
  k === 1 ? '1 scene was left alone because it changed meanwhile.' : `${plural(k, 'scene')} were left alone because they changed meanwhile.`;
const conflicted = (k: number) =>
  k === 1 ? '1 scene with an unsettled conflict was left alone.' : `${plural(k, 'scene')} with an unsettled conflict were left alone.`;
const willLeaveConflicted = (k: number) =>
  k === 1 ? '1 scene with an unsettled conflict will be left alone.' : `${plural(k, 'scene')} with an unsettled conflict will be left alone.`;
const changedSince = (k: number) =>
  k === 1 ? '1 scene was left alone because you changed it since.' : `${plural(k, 'scene')} were left alone because you changed them since.`;
const noVersion = (k: number) =>
  k === 1
    ? '1 scene was left as it is, because its earlier text is no longer in History.'
    : `${plural(k, 'scene')} were left as they are, because their earlier text is no longer in History.`;
const notesLine = (k: number) =>
  k === 1
    ? '1 note is on words this changes. It stays in the book and says the words have changed.'
    : `${plural(k, 'note')} are on words this changes. They stay in the book and say the words have changed.`;

interface Search {
  query: Query;
  scope: FindScope;
}

/** The page's form as the writer left it, and the search last found, per book for the session (M8). */
interface Kept {
  from: string | null;
  text: string;
  replacement: string;
  matchCase: boolean;
  wholeWords: boolean;
  notePages: boolean;
  withBible: boolean;
  lookHere: boolean;
  searched: Search | null;
}
const keptSearches = new Map<string, Kept>();
/** Test-only: forget the kept searches. */
export function forgetFindSearches(): void {
  keptSearches.clear();
}

const FIND_FAILED = 'Could not search the book. Try again.';
const sameSearch = (a: Search, b: Search) =>
  a.query.text === b.query.text &&
  a.query.matchCase === b.query.matchCase &&
  a.query.wholeWords === b.query.wholeWords &&
  a.scope.scene === b.scope.scene &&
  a.scope.notePages === b.scope.notePages &&
  a.scope.bible === b.scope.bible;

/** What a replace did, in the page's sentences. Scenes the writer typed in meanwhile (`typed`) count as left alone, not as replaced (T5 review M3). */
export function replaceLines(outcome: ReplaceOutcome, selection: readonly ReplaceChoice[], found: FindResult): { lines: string[]; undoable: boolean } {
  if (outcome.status === 'another-tab') return { lines: [ANOTHER_TAB], undoable: false };
  if (outcome.status !== 'done') return { lines: [REPLACE_FAILED], undoable: false };
  const { result, typed } = outcome;
  const overwritten = typed.filter((id) => result.written.includes(id));
  const chosenIn = (id: string) => {
    const choice = selection.find((c) => c.itemId === id);
    const scene = found.scenes.find((s) => s.itemId === id);
    return !choice ? 0 : choice.which === 'all' ? (scene?.count ?? 0) : choice.which.length;
  };
  const scenes = result.scenes - overwritten.length;
  const matches = result.matches - overwritten.reduce((n, id) => n + chosenIn(id), 0);
  const lines: string[] = [];
  if (result.stopped) {
    const at = found.scenes.find((s) => s.itemId === result.stoppedAt);
    const of = `Replaced in ${scenes.toLocaleString('en-US')} of ${plural(selection.length, 'scene')}.`;
    // The ruled sentence only when history could not keep the old text; any other failure says so plainly (M4).
    lines.push(
      result.stopReason === 'not-kept'
        ? `${of} It stopped at “${at ? nameOf(at) : ''}”, because this device has no room to keep the old text first. Nothing after it was changed.`
        : `${of} Then something went wrong, so nothing after that was changed.`,
    );
  } else if (result.scenes === 0 && result.unchanged > 0 && result.skippedChanged === 0 && result.skippedConflict === 0) lines.push(UNCHANGED);
  else lines.push(`Replaced ${plural(matches, 'match', 'matches')} in ${plural(scenes, 'scene')}.`);
  const changed = result.skippedChanged + overwritten.length;
  if (changed) lines.push(changedMeanwhile(changed));
  if (result.skippedConflict) lines.push(conflicted(result.skippedConflict));
  return { lines, undoable: result.batchId !== null && scenes > 0 };
}

/** What an undo did. */
export function undoLines(outcome: UndoOutcome): string[] {
  if (outcome.status === 'another-tab') return [ANOTHER_TAB];
  if (outcome.status !== 'done') return [UNDO_FAILED];
  const { result, typed } = outcome;
  if (result.gone) return [UNDO_GONE];
  const overwritten = typed.filter((id) => result.restoredIds.includes(id)).length;
  const lines = [`Put back ${plural(result.restored - overwritten, 'scene')}.`];
  if (result.stopped) lines.push(UNDO_STOPPED);
  if (result.skippedChanged + overwritten) lines.push(changedSince(result.skippedChanged + overwritten));
  if (result.skippedNoVersion) lines.push(noVersion(result.skippedNoVersion));
  if (result.skippedConflict) lines.push(conflicted(result.skippedConflict));
  return lines;
}

export default function FindReplace({ projectId, from }: { projectId: string; from: string | null }) {
  const bookKind = useProject((s) => (s.manifest?.id === projectId ? s.manifest.kind : null));
  const index = useProject((s) => s.index);
  const bible = useProject((s) => s.bible);
  const screenplay = bookKind === 'screenplay';
  useEffect(() => {
    if (screenplay) navigate(bookHref(projectId));
  }, [screenplay, projectId]);

  // `This scene`: the item open when the page was opened, while it is still in the book.
  const fromIndex = from ? index.find((e) => e.id === from) : undefined;
  const fromKind: FoundKind | null = fromIndex ? (fromIndex.page === 'note' ? 'note-page' : 'scene') : from && bible.some((b) => b.id === from) ? 'entry' : null;
  const hereLabel = fromKind === 'entry' ? 'This entry' : fromKind === 'note-page' ? 'This sketchpad' : 'This scene';

  const [kept] = useState(() => keptSearches.get(projectId) ?? null);
  const [text, setText] = useState(kept?.text ?? '');
  const [replacement, setReplacement] = useState(kept?.replacement ?? '');
  const [matchCase, setMatchCase] = useState(kept?.matchCase ?? false);
  const [wholeWords, setWholeWords] = useState(kept?.wholeWords ?? false);
  const [notePages, setNotePages] = useState(kept?.notePages ?? false);
  const [withBible, setWithBible] = useState(kept?.withBible ?? false);
  // `This scene` comes back only for the item the page was opened from last time.
  const [lookHere, setLookHere] = useState(kept?.from === from ? (kept?.lookHere ?? false) : false);
  const searched = useRef<Search | null>(kept?.from === from || !kept?.searched?.scope.scene ? (kept?.searched ?? null) : null);
  const [found, setFound] = useState<(Search & { result: FindResult }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ lines: string[]; batchId: string | null } | null>(null);
  const [asking, setAsking] = useState(false);
  const replaces = useLive(() => listReplaces(getStore(), projectId), [projectId]);

  const findField = useRef<HTMLInputElement>(null);
  const allButton = useRef<HTMLButtonElement>(null);
  const saidRef = useRef<HTMLDivElement>(null);
  const ids = { find: useId(), replace: useId(), title: useId(), earlier: useId() };

  useEffect(() => {
    requestAnimationFrame(() => findField.current?.focus());
  }, []);

  useEffect(() => {
    keptSearches.set(projectId, { from, text, replacement, matchCase, wholeWords, notePages, withBible, lookHere, searched: searched.current });
  });

  const current: Search = {
    query: { text, matchCase, wholeWords },
    scope: lookHere && fromKind ? { scene: from!, notePages: false, bible: false } : { notePages, bible: withBible },
  };
  const stale = found !== null && !sameSearch(found, current);
  const canAct = found !== null && !stale && !busy;

  const runFind = async (search: Search) => {
    try {
      const result = await findInOpenBook(projectId, search.query, search.scope);
      searched.current = search;
      setFound({ ...search, result });
    } catch (e) {
      console.error(e);
      setFound(null);
      setSaid({ lines: [FIND_FAILED], batchId: null });
    }
  };

  // Back on the page (after `Open`, say): the search last found is found again (M8).
  useEffect(() => {
    const again = searched.current;
    if (!again || screenplay) return;
    setBusy(true);
    void runFind(again).then(() => setBusy(false));
    // Once, on arriving.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onFind = async (e: FormEvent) => {
    e.preventDefault();
    if (!isSearchable(current.query) || busy) return;
    setBusy(true);
    setSaid(null);
    await runFind(current);
    setBusy(false);
  };

  const after = async (lines: string[], batchId: string | null, search: Search) => {
    setSaid({ lines, batchId });
    await runFind(search);
    setBusy(false);
    requestAnimationFrame(() => saidRef.current?.focus());
  };

  const replace = async (selection: ReplaceChoice[]) => {
    if (!found || stale || busy) return;
    setBusy(true);
    const outcome = await replaceInOpenBook(projectId, found.query, replacement, selection);
    const { lines, undoable } = replaceLines(outcome, selection, found.result);
    await after(lines, undoable && outcome.status === 'done' ? outcome.result.batchId : null, found);
  };

  // One callback for every row, the same across renders, so that typing in the form re-renders no row (M1).
  const replaceNow = useRef(replace);
  replaceNow.current = replace;
  const replaceIn = useCallback((scene: FoundScene, which: 'all' | number[]) => void replaceNow.current([{ itemId: scene.itemId, localRev: scene.localRev, which }]), []);

  const undo = async (batchId: string) => {
    if (busy) return;
    setBusy(true);
    const outcome = await undoReplaceInOpenBook(projectId, batchId);
    if (found) await after(undoLines(outcome), null, found);
    else {
      setSaid({ lines: undoLines(outcome), batchId: null });
      setBusy(false);
      requestAnimationFrame(() => saidRef.current?.focus());
    }
  };

  if (screenplay) return null;

  const result = found?.result ?? null;
  // `Replace all` takes only the scenes the replace will write: one with an unsettled conflict is left alone, and the question says so (I2).
  const settled = result ? result.scenes.filter((s) => !s.conflict) : [];
  const leftAlone = result ? result.scenes.length - settled.length : 0;
  const settledMatches = settled.reduce((n, s) => n + s.count, 0);
  const settledNotes = settled.reduce((n, s) => n + s.notesAffected, 0);
  const confirmText = result
    ? `Replace ${plural(settledMatches, 'match', 'matches')} of “${found!.query.text}” with ${replacement ? `“${replacement}”` : 'nothing'} in ${plural(settled.length, 'scene')}? Each scene’s text is kept as a version first, and you can undo the whole replace afterwards.`
    : '';
  const confirmMore = [...(leftAlone > 0 ? [willLeaveConflicted(leftAlone)] : []), ...(settledNotes > 0 ? [notesLine(settledNotes)] : [])];

  return (
    <section className="find-page" aria-labelledby={ids.title}>
      <h1 id={ids.title} tabIndex={-1}>
        Find and replace
      </h1>
      <form className="find-form" onSubmit={(e) => void onFind(e)}>
        <div className="find-fields">
          <label htmlFor={ids.find}>Find</label>
          <input id={ids.find} ref={findField} type="text" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} autoComplete="off" />
          <label htmlFor={ids.replace}>Replace with</label>
          <input id={ids.replace} type="text" value={replacement} onChange={(e) => setReplacement(e.target.value)} spellCheck={false} autoComplete="off" />
        </div>
        <div className="find-options">
          <label>
            <input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> Match case
          </label>
          <label>
            <input type="checkbox" checked={wholeWords} onChange={(e) => setWholeWords(e.target.checked)} /> Whole words only
          </label>
          <label>
            <input type="checkbox" checked={notePages} disabled={lookHere && !!fromKind} onChange={(e) => setNotePages(e.target.checked)} /> Sketchpads too
          </label>
          <label>
            <input type="checkbox" checked={withBible} disabled={lookHere && !!fromKind} onChange={(e) => setWithBible(e.target.checked)} /> Sideworld (story bible) too
          </label>
        </div>
        {fromKind && (
          <fieldset className="find-where">
            <legend>Look in</legend>
            <label>
              <input type="radio" name="find-where" checked={!lookHere} onChange={() => setLookHere(false)} /> The whole book
            </label>
            <label>
              <input type="radio" name="find-where" checked={lookHere} onChange={() => setLookHere(true)} /> {hereLabel}
            </label>
          </fieldset>
        )}
        <div className="find-buttons">
          <button type="submit" className="btn-primary" disabled={!isSearchable(current.query) || busy}>
            Find
          </button>
          <button
            type="button"
            ref={allButton}
            disabled={!canAct || !result || result.matches === 0 || result.scenes.every((s) => s.conflict)}
            onClick={() => setAsking(true)}
          >
            Replace all…
          </button>
        </div>
      </form>

      <div className="find-said" role="status" ref={saidRef} tabIndex={-1}>
        {said && (
          <>
            {said.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
            {said.batchId && (
              <button type="button" disabled={busy} onClick={() => void undo(said.batchId!)}>
                Undo this replace
              </button>
            )}
          </>
        )}
      </div>

      {!result && !said && <p className="find-dry">{FIND_DRY_LINE}</p>}

      {result && (
        <div className="find-results" aria-busy={busy}>
          <p className="find-summary" role="status">
            {summaryOf(result)}
          </p>
          {result.listed < result.matches && (
            <p className="find-summary">
              Showing the first {MATCH_LIST_LIMIT.toLocaleString('en-US')} of {result.matches.toLocaleString('en-US')} matches.
            </p>
          )}
          {stale && result.matches > 0 && <p className="find-stale">{FIND_AGAIN}</p>}
          {result.scenes.map((s) => (
            <FoundItem key={s.itemId} projectId={projectId} scene={s} disabled={!canAct} onReplace={replaceIn} />
          ))}
        </div>
      )}

      {replaces && replaces.length > 0 && (
        <section className="find-earlier" aria-labelledby={ids.earlier}>
          <h2 id={ids.earlier}>Earlier replaces on this device</h2>
          <ul>
            {replaces.map((r) => {
              const when = formatWhen(r.at);
              const rowId = `replace-${r.id}`;
              return (
                <li key={r.id}>
                  <span id={rowId}>
                    {when} · “{r.find}” → {r.replace ? `“${r.replace}”` : 'nothing'} · {plural(r.scenes, 'scene')}
                    {r.undoable === 0 ? ' · put back' : ''}
                  </span>
                  {r.undoable > 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Undo this replace of “${r.find}” with ${r.replace ? `“${r.replace}”` : 'nothing'}, ${whenInSentence(when)}`}
                      onClick={() => void undo(r.id)}
                    >
                      Undo this replace
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {asking && result && found && (
        <ConfirmModal
          title="Replace all?"
          text={confirmText}
          more={confirmMore.length > 0 ? confirmMore : undefined}
          confirmLabel="Replace all"
          startOnCancel
          onConfirm={() => {
            setAsking(false);
            void replace(replaceAllOf({ ...result, scenes: settled }));
          }}
          onCancel={() => {
            setAsking(false);
            requestAnimationFrame(() => allButton.current?.focus());
          }}
        />
      )}
    </section>
  );
}

/** One found item and its matches; memoised, as a find can list thousands of rows (M1). */
const FoundItem = memo(function FoundItem({
  projectId,
  scene,
  disabled,
  onReplace,
}: {
  projectId: string;
  scene: FoundScene;
  disabled: boolean;
  onReplace(scene: FoundScene, which: 'all' | number[]): void;
}) {
  const headingId = useId();
  const name = nameOf(scene);
  const first = scene.matches[0];
  return (
    <section className="find-scene" aria-labelledby={headingId}>
      <div className="find-scene-head">
        <h2 id={headingId}>
          {scene.number && <span className="find-number">{scene.number} </span>}
          {name}
          {scene.kind !== 'scene' && <span className="find-kind"> · {KIND_LABEL[scene.kind]}</span>}
        </h2>
        <span className="find-count">{plural(scene.count, 'match', 'matches')}</span>
        <span className="find-scene-actions">
          {first && (
            <a href={findAtHref(projectId, scene, first)} aria-label={`Open ${name}`}>
              Open
            </a>
          )}
          <button type="button" disabled={disabled || scene.conflict} aria-label={`Replace in ${name}`} onClick={() => onReplace(scene, 'all')}>
            Replace in this scene
          </button>
        </span>
      </div>
      {scene.conflict && <p className="find-conflict">{CONFLICT_LINE}</p>}
      {scene.matches.length > 0 && (
        <ol className="find-matches">
          {scene.matches.map((m, i) => (
            <li key={`${m.from}:${m.to}`}>
              <span className="find-context">
                {m.before}
                <mark>{m.text}</mark>
                {m.after}
              </span>
              <span className="find-match-actions">
                <a href={findAtHref(projectId, scene, m)} aria-label={`Open match ${i + 1} in ${name}`}>
                  Open
                </a>
                <button type="button" disabled={disabled || scene.conflict} aria-label={`Replace match ${i + 1} in ${name}`} onClick={() => onReplace(scene, [i])}>
                  Replace
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
});

/** `Find and replace` in the left column of a novel (F10, F9): it carries the open item along, for `This scene`. */
export function FindLink({ projectId, itemId }: { projectId: string; itemId: string | null }) {
  const route = useRoute();
  return (
    <a className="binder-trash-link" href={findHref(projectId, itemId)} aria-current={route.name === 'find' ? 'page' : undefined}>
      <FootIcon name="find" />
      Find and replace
    </a>
  );
}
