// `Un-progress` on the Wordict page (step 10, preflight F5, F20, F21, sections F and I): the six
// numbers BRANDING.md asks for, each a name, a figure and one line, each as honest as the record
// allows. The dry lines live here and nowhere else. `Declare bankruptcy` moves the day the daily
// goal counts from to today, through `setGoals`, and says so in the page's polite live region.
import { useEffect, useId, useRef, useState } from 'react';
import { getStore } from './store';
import { useProject } from './useProject';
import { formatDay } from './format';
import { num, words } from './wordictText';
import { addDays, formatMonth, type Day } from '../goals/days';
import { daysSinceLastWord, darlings, loreRatio, placeShare, projectedFinish, wordDebt, wordsAdded, type Goals } from '../goals/progress';
import { readPlaceTime } from '../goals/placeTime';
import type { StatsFile } from '../goals/stats';
import { requestSync } from '../sync/syncScheduler';

export const DEBT_CLEARED = 'Debt cleared. It counts again from today.';

const ratio = (r: number): string => r.toLocaleString('en-US', { maximumFractionDigits: 1 });

/** `2 h 5 min`, whole minutes. */
export function hoursMinutes(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

interface Item {
  name: string;
  figure: string;
  line: string | null;
}

/** The six items, from what the page knows. `lore` and `time` are null until read. */
export function unProgressItems(a: {
  files: readonly StatsFile[];
  totals: ReadonlyMap<Day, number>;
  today: Day;
  goals: Goals;
  bookWords: number;
  /** Sideworld's words. */
  lore: number | null;
  /** The words of the live cards of Rule the World, lore too; absent counts as none. */
  world?: number | null;
  time: ReturnType<typeof placeShare> | undefined;
}): Item[] {
  const last = daysSinceLastWord(a.files, a.today);
  const since: Item =
    last === null
      ? { name: 'Days since last sentence', figure: '—', line: 'Nothing counted yet.' }
      : last.days === 0
        ? { name: 'Days since last sentence', figure: '0', line: 'Today. Carry on.' }
        : { name: 'Days since last sentence', figure: num(last.days), line: `Last counted word: ${formatDay(last.last)}.` };

  let lore: Item;
  const world = a.world === undefined ? 0 : a.world;
  if (a.lore === null || world === null) lore = { name: 'Lore-to-story ratio', figure: '…', line: null };
  else {
    const r = loreRatio(a.lore + world, a.bookWords);
    // Both are named once a card holds words; with none it reads as before Rule the World.
    const said = `${words(r.lore)} in ${world > 0 ? 'Sideworld and Rule the World' : 'Sideworld'}, ${num(r.book)} in the book.`;
    lore =
      r.kind === 'no-book'
        ? { name: 'Lore-to-story ratio', figure: '—', line: said }
        : r.kind === 'no-lore'
          ? { name: 'Lore-to-story ratio', figure: '—', line: 'No words in Sideworld. Suspiciously disciplined.' }
          : r.kind === 'lore'
            ? { name: 'Lore-to-story ratio', figure: `${ratio(r.ratio)} : 1`, line: `${said} The map is winning.` }
            : { name: 'Lore-to-story ratio', figure: `1 : ${ratio(r.ratio)}`, line: said };
  }

  const f = projectedFinish(a.goals, a.bookWords, a.totals, a.today);
  const finish: Item =
    f.kind === 'on'
      ? { name: 'Projected finish date', figure: `At this pace: ${formatMonth(f.day)}.`, line: `Going by the last ${f.days} days.` }
      : f.kind === 'never'
        ? {
            name: 'Projected finish date',
            figure: 'At this pace: never.',
            // A mean of exactly 0 is said as it is (rulings of 8 Dec): nothing written only when no
            // word was put in on those days; words written and cut back again add up to nothing.
            line:
              f.mean < 0
                ? `The last ${f.days} days took out more words than they put in.`
                : wordsAdded(a.files, { from: addDays(a.today, -f.days), to: addDays(a.today, -1) }) > 0
                  ? `The last ${f.days} days add up to nothing.`
                  : `Nothing has been written for ${f.days} days.`,
          }
        : f.kind === 'too-early'
          ? { name: 'Projected finish date', figure: 'Too early to say.', line: 'Ask again after a week of counting.' }
          : f.kind === 'reached'
            ? { name: 'Projected finish date', figure: 'Done. Apparently.', line: null }
            : { name: 'Projected finish date', figure: '—', line: 'Set a target to get a date.' };

  const killed: Item = {
    name: 'Darlings killed',
    figure: words(darlings(a.files)),
    line: 'Words taken out, edit by edit, since counting began. Cutting a paragraph and pasting it elsewhere counts as a killing.',
  };

  const time: Item =
    a.time === undefined
      ? { name: 'Procrastinote time', figure: '…', line: null }
      : a.time === null
        ? { name: 'Procrastinote time', figure: '—', line: 'Nothing timed yet.' }
        : {
            name: 'Procrastinote time',
            figure: `${hoursMinutes(a.time.notesMs)} in notes · ${hoursMinutes(a.time.bookMs)} in the book`,
            line: `Time in use on this device since ${formatDay(a.time.since)}. Pauses longer than a minute are left out.`,
          };

  const d = wordDebt(a.goals, a.totals, a.today);
  const debt: Item =
    d === null
      ? { name: 'Word debt', figure: '—', line: 'No daily goal, no debt.' }
      : d.words === 0
        ? { name: 'Word debt', figure: '0 words', line: 'Solvent.' }
        : {
            name: 'Word debt',
            figure: words(d.words),
            line: `What the daily goal has asked for since ${formatDay(d.since)}, less what you wrote. The interest is purely emotional.`,
          };

  return [since, lore, finish, killed, time, debt];
}

export default function UnProgress({
  projectId,
  files,
  totals,
  today,
  goals,
  bookWords,
  announce,
}: {
  projectId: string;
  files: readonly StatsFile[];
  totals: ReadonlyMap<Day, number>;
  today: Day;
  goals: Goals;
  bookWords: number;
  /** Says a sentence in the page's polite live region. */
  announce(text: string): void;
}) {
  const id = useId();
  const [lore, setLore] = useState<number | null>(null);
  const [world, setWorld] = useState<number | null>(null);
  const [time, setTime] = useState<ReturnType<typeof placeShare> | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const debtName = useRef<HTMLHeadingElement>(null);

  // Read once when the page opens: Sideworld's and the live cards' words as they stand, and this device's time by place.
  useEffect(() => {
    let live = true;
    getStore()
      .bibleWordCount(projectId)
      .then((n) => live && setLore(n))
      .catch((e: unknown) => {
        console.error(e);
        if (live) setLore(0);
      });
    getStore()
      .worldWordCount(projectId)
      .then((n) => live && setWorld(n))
      .catch((e: unknown) => {
        console.error(e);
        if (live) setWorld(0);
      });
    void readPlaceTime(projectId).then((rows) => live && setTime(placeShare(rows)));
    return () => {
      live = false;
    };
  }, [projectId]);

  const items = unProgressItems({ files, totals, today, goals, bookWords, lore, world, time });
  const debt = wordDebt(goals, totals, today);

  const bankrupt = async () => {
    setFailed(false);
    try {
      await getStore().setGoals(projectId, { dailySince: today }, today);
      requestSync('edit');
      await useProject.getState().refreshBook(projectId);
      announce(DEBT_CLEARED);
      // The button is gone: the focus stays with the item it cleared.
      requestAnimationFrame(() => debtName.current?.focus());
    } catch (e) {
      console.error(e);
      setFailed(true);
    }
  };

  return (
    <section className="wordict-card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Un-progress</h2>
      <ul className="unprogress">
        {items.map((item) => (
          <li key={item.name} className="unprogress-item">
            <h3 ref={item.name === 'Word debt' ? debtName : undefined} tabIndex={item.name === 'Word debt' ? -1 : undefined}>
              {item.name}
            </h3>
            <p className="wordict-figure">{item.figure}</p>
            {item.line && <p className="field-help">{item.line}</p>}
            {item.name === 'Word debt' && debt !== null && debt.words > 0 && (
              <button type="button" onClick={() => void bankrupt()}>
                Declare bankruptcy
              </button>
            )}
            {item.name === 'Word debt' && failed && (
              <p role="alert" className="error">
                Could not save the goals. Try again.
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
