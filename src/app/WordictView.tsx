// Wordict · progress (step 10, plan Task 7, preflight F1, F5, F18–F20, F25, sections F and I): the
// book's page at #/p/<id>/progress, in the Write view's main pane, so the left column and the book's
// hold stay. Every figure is what section I says it can honestly be, and the page says so under
// `What these numbers are`. Nothing on it opens, moves or announces by itself.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import DailyChart from './DailyChart';
import GoalsDialog from './GoalsDialog';
import ModuleName from './ModuleName';
import PromiseLog from './PromiseLog';
import UnProgress from './UnProgress';
import { formatDay } from './format';
import { arrivedForHeading, settingsHref, writeHref } from './router';
import { useProject } from './useProject';
import {
  NOTHING_COUNTED,
  aboutSentences,
  blockedSentence,
  bookSentence,
  deadlineSentence,
  num,
  paceSentence,
  sessionSentence,
  streakSentence,
  summarySentence,
  todaySentence,
} from './wordictText';
import { goalsOf } from '../goals/goals';
import { usePrefs } from '../goals/prefs';
import { firstDay, pace, series, streak, summary } from '../goals/progress';
import { todayWords, useProgress } from '../goals/useProgress';
import { bookWordCount } from '../project/wordCount';

export const WORDICT_TEXT = {
  intro: 'The numbers on the writing that happened. And on the writing that didn’t.',
  back: 'Back to the book',
  streakHelp: 'Days in a row that reached today’s daily goal. Today counts once you reach it.',
  progressLabel: 'Progress towards your target',
  notCounting: 'This device is not counting words.',
  turnOn: 'Turn counting on in Settings',
} as const;

const RANGES = [14, 30, 90] as const;
type Range = (typeof RANGES)[number];

export default function WordictView({ projectId }: { projectId: string }) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const goalsButton = useRef<HTMLButtonElement>(null);
  const manifest = useProject((s) => (s.manifest?.id === projectId ? s.manifest : null));
  const index = useProject((s) => s.index);
  const counting = usePrefs((s) => s.wordict.count);
  const p = useProgress(
    useShallow((s) => ({
      mine: s.projectId === projectId,
      today: s.today,
      totals: s.totals,
      files: s.files,
      sessionStart: s.sessionStart,
      sessionWords: s.sessionWords,
      ownBlocked: s.ownBlocked,
      device: s.device,
    })),
  );
  const [range, setRange] = useState<Range>(14);
  const [editing, setEditing] = useState(false);
  // The page's polite live region (Declare bankruptcy says its sentence here, once).
  const [said, setSaid] = useState('');

  useEffect(() => {
    if (arrivedForHeading()) heading.current?.focus();
  }, []);

  const goals = useMemo(() => (manifest ? goalsOf(manifest) : {}), [manifest]);
  const totals = p.mine ? p.totals : new Map<string, number>();
  const today = p.today;
  const todayTotal = todayWords({ totals, today });
  const bookWords = bookWordCount(index);
  const first = firstDay(totals);
  const days = useMemo(() => series(totals, goals.daily, today, range), [totals, goals.daily, today, range]);
  const sum = summary(days);
  const run = streak(totals, goals.daily, today);
  const paceLine = paceSentence(pace(goals, bookWords, todayTotal, today));
  const anyGoal = goals.target !== undefined || goals.deadline !== undefined || goals.daily !== undefined;

  return (
    <section className="wordict-page" aria-labelledby={`${id}-title`}>
      <h1 id={`${id}-title`} ref={heading} tabIndex={-1}>
        <ModuleName module="wordict" />
      </h1>
      <p className="dry-line">{WORDICT_TEXT.intro}</p>
      <p role="status" className="sr-only">
        {said}
      </p>
      <a className="wordict-back" href={writeHref(projectId)}>
        {WORDICT_TEXT.back}
      </a>
      {p.mine && p.ownBlocked && counting && (
        <p role="alert" className="banner error">
          {blockedSentence(p.device)}
        </p>
      )}
      {!counting && (
        <p className="wordict-notice">
          {WORDICT_TEXT.notCounting} <a href={settingsHref(projectId)}>{WORDICT_TEXT.turnOn}</a>
        </p>
      )}

      <section className="wordict-card" aria-labelledby={`${id}-today`}>
        <h2 id={`${id}-today`}>Today</h2>
        <p className="wordict-figure">{todaySentence(todayTotal, goals.daily)}</p>
        {run > 0 && (
          <p>
            {streakSentence(run)} <span className="field-help">{WORDICT_TEXT.streakHelp}</span>
          </p>
        )}
        {counting && p.mine && p.sessionStart && <p>{sessionSentence(p.sessionWords, p.sessionStart)}</p>}
      </section>

      <section className="wordict-card" aria-labelledby={`${id}-book`}>
        <h2 id={`${id}-book`}>This book</h2>
        <p className="wordict-figure">{bookSentence(bookWords, goals.target)}</p>
        {goals.target !== undefined && (
          <progress aria-label={WORDICT_TEXT.progressLabel} max={goals.target} value={Math.max(0, Math.min(bookWords, goals.target))} />
        )}
        {goals.deadline !== undefined && <p>{deadlineSentence(goals.deadline, today)}</p>}
        {paceLine && <p>{paceLine}</p>}
        <div>
          <button type="button" ref={goalsButton} onClick={() => setEditing(true)}>
            {anyGoal ? 'Change goals…' : 'Set goals…'}
          </button>
        </div>
      </section>

      <section className="wordict-card" aria-labelledby={`${id}-days`}>
        <h2 id={`${id}-days`}>Words written each day</h2>
        {first === null ? (
          <p>{NOTHING_COUNTED}</p>
        ) : (
          <>
            <fieldset className="wordict-range">
              <legend>Show</legend>
              {RANGES.map((r) => (
                <label key={r} className="setting-option">
                  <input type="radio" name={`${id}-range`} checked={range === r} onChange={() => setRange(r)} />
                  {`Last ${r} days`}
                </label>
              ))}
            </fieldset>
            <p id={`${id}-sum`}>{summarySentence(sum, range, goals.daily)}</p>
            <DailyChart days={days} daily={goals.daily} labelledBy={`${id}-sum`} />
            <details className="wordict-table">
              <summary>Show these days as a table</summary>
              <div className="table-scroll">
                <table>
                  <caption>Words written each day</caption>
                  <thead>
                    <tr>
                      <th scope="col">Day</th>
                      <th scope="col">Words</th>
                      <th scope="col">Reached today’s goal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...days].reverse().map((d) => (
                      <tr key={d.day} data-day={d.day}>
                        <th scope="row">{formatDay(d.day)}</th>
                        <td>{d.total === null ? '—' : num(d.total)}</td>
                        <td>{d.met === null ? '—' : d.met ? 'Yes' : 'No'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </section>

      <UnProgress
        projectId={projectId}
        files={p.mine ? p.files : []}
        totals={totals}
        today={today}
        goals={goals}
        bookWords={bookWords}
        announce={setSaid}
      />

      <PromiseLog projectId={projectId} />

      <section className="wordict-card" aria-labelledby={`${id}-about`}>
        <h2 id={`${id}-about`}>What these numbers are</h2>
        <ul className="wordict-about">
          {aboutSentences(first).map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      </section>

      {editing && (
        <GoalsDialog
          projectId={projectId}
          goals={goals}
          today={today}
          onClose={() => {
            setEditing(false);
            requestAnimationFrame(() => goalsButton.current?.focus());
          }}
        />
      )}
    </section>
  );
}
