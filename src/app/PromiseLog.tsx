// `The promise` on the Wordict page (step 10, preflight F22, F37, sections F, G12, G14 and H): the
// standing promise and `Stop promising`, the excuses most used first, and the days that got away,
// each with `Add an excuse` (or `Change the excuse`) and `Remove from the log`; `Clear promises and
// excuses…` with a confirmation. It shows no tally of promises kept and broken, and nothing here
// opens by itself: every dialog follows the writer's own click. Device only (section H).
import { useId, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import ConfirmDialog from './ConfirmDialog';
import Modal from './Modal';
import { formatDay } from './format';
import { currentPromise, usePromise } from '../goals/usePromise';
import { EXCUSE_MAX, EXCUSES, describePromise, excuseTally } from '../goals/promise';
import type { PromiseRow } from '../goals/wordictDb';

export const PROMISE_TEXT = {
  none: 'No promise today.',
  noExcuses: 'No excuses on file. Suspicious.',
  howToExcuse: 'When you stop a promise early, you can log why.',
  footer: 'Promises and excuses are kept on this device only. They are not in the book’s files or in a zip, and are never sent anywhere.',
  clearTitle: 'Clear promises and excuses?',
  clearText: 'This removes every promise and excuse kept on this device for this book. The book and its word counts are not touched.',
  failed: 'Could not save the promise on this device.',
} as const;

/**
 * What was done of a promise, in its own terms: `12 minutes`, `340 words`, or both. Of a promise of
 * both, a part of which nothing whole was done is left out when the other has something: `1 word`,
 * not `0 minutes and 1 word` (T8).
 */
function doneOf(row: PromiseRow): string {
  const minutes = row.minutes !== null ? Math.floor(row.typedMs / 60_000) : null;
  const words = row.words !== null ? Math.max(0, row.wordsDone) : null;
  if (minutes === 0 && words) return describePromise(null, words);
  if (words === 0 && minutes) return describePromise(minutes, null);
  return describePromise(minutes, words);
}

/** A day that got away, as the log says it (section F). */
export function gotAwaySentence(row: PromiseRow): string {
  const what = describePromise(row.minutes, row.words);
  const date = formatDay(row.day);
  const excuse = row.excuse === null ? null : `Excuse: “${row.excuse}”.`;
  // A day of the standing promise began with it, so nothing typed for it is nothing written here that
  // day. A promise made by hand may follow a morning's writing: it says only what it knows.
  if (row.state === 'skipped') return `${date}: promised ${what}, wrote nothing ${row.standing ? 'on this device' : 'after promising'}.${excuse ? ` ${excuse}` : ''}`;
  return `${date}: ${doneOf(row)} of ${what}. ${excuse ?? 'No excuse given.'}`;
}

export default function PromiseLog({ projectId }: { projectId: string }) {
  const id = useId();
  const p = usePromise(
    useShallow((s) => ({ mine: s.projectId === projectId, rows: s.rows, today: s.today, standing: s.standing, failed: s.failed })),
  );
  const [excusing, setExcusing] = useState<PromiseRow | null>(null);
  const [clearing, setClearing] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const gotAwayTitle = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const rows = p.mine ? p.rows : [];
  const standing = p.mine ? p.standing : null;
  const current = currentPromise({ rows, today: p.today });
  const tally = excuseTally(rows);
  const gotAway = rows.filter((r) => r.state === 'broken' || r.state === 'skipped').sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));

  const focusLater = (el: () => HTMLElement | null | undefined) => requestAnimationFrame(() => el()?.focus());

  const remove = (row: PromiseRow, at: number) => {
    void usePromise.getState().removeDay(row.id);
    // The row is gone: the focus moves to the next one's first button, else the list's heading, else the section's.
    focusLater(() => list.current?.querySelectorAll<HTMLElement>('li')[at]?.querySelector('button') ?? gotAwayTitle.current ?? title.current);
  };

  return (
    <section className="wordict-card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} ref={title} tabIndex={-1}>
        The promise
      </h2>
      {p.mine && p.failed && (
        <p role="alert" className="error">
          {PROMISE_TEXT.failed}
        </p>
      )}
      {standing ? (
        <div className="promise-standing">
          <p>{`You promise ${describePromise(standing.minutes, standing.words)} every day.`}</p>
          <button
            type="button"
            onClick={() => {
              void usePromise.getState().stopPromising();
              focusLater(() => title.current);
            }}
          >
            Stop promising
          </button>
        </div>
      ) : (
        <p>{current ? `You promised ${describePromise(current.minutes, current.words)} today.` : PROMISE_TEXT.none}</p>
      )}

      <h3 id={`${id}-excuses`}>Excuses, most used first</h3>
      {tally.length ? (
        <ul className="promise-excuses" aria-labelledby={`${id}-excuses`}>
          {tally.map((t) => (
            <li key={t.excuse}>{`${t.excuse} · ${t.count.toLocaleString('en-US')}`}</li>
          ))}
        </ul>
      ) : (
        <>
          <p className="dry-line">{PROMISE_TEXT.noExcuses}</p>
          <p>{PROMISE_TEXT.howToExcuse}</p>
        </>
      )}

      {gotAway.length > 0 && (
        <h3 id={`${id}-away`} ref={gotAwayTitle} tabIndex={-1}>
          Days that got away
        </h3>
      )}
      {gotAway.length > 0 && (
        <ul className="promise-days" aria-labelledby={`${id}-away`} ref={list}>
          {gotAway.map((row, at) => (
            <li key={row.id} data-promise={row.id}>
              <p>{gotAwaySentence(row)}</p>
              <div className="promise-day-actions">
                <button type="button" onClick={() => setExcusing(row)}>
                  {row.excuse === null ? 'Add an excuse' : 'Change the excuse'}
                </button>
                <button type="button" onClick={() => remove(row, at)}>
                  Remove from the log
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {(rows.length > 0 || standing) && (
        <div>
          <button type="button" className="btn-danger-quiet" data-clear-promises onClick={() => setClearing(true)}>
            Clear promises and excuses…
          </button>
        </div>
      )}
      <p className="field-help">{PROMISE_TEXT.footer}</p>

      {excusing && (
        <ExcuseDialog
          row={excusing}
          onDone={(excuse) => {
            const row = excusing;
            setExcusing(null);
            if (excuse !== undefined) void usePromise.getState().setExcuse(row.id, excuse);
            focusLater(() => document.querySelector<HTMLElement>(`[data-promise="${row.id}"] button`));
          }}
        />
      )}
      {clearing && (
        <ConfirmDialog
          title={PROMISE_TEXT.clearTitle}
          text={PROMISE_TEXT.clearText}
          confirmLabel="Clear"
          onConfirm={() => {
            setClearing(false);
            void usePromise.getState().clearAll();
            focusLater(() => title.current);
          }}
          onCancel={() => {
            setClearing(false);
            focusLater(() => document.querySelector<HTMLElement>('[data-clear-promises]'));
          }}
        />
      )}
    </section>
  );
}

/**
 * The excuse for a day that got away: one of the three offered (saved at once), or the writer's own
 * (120 characters at most; empty saves “no excuse”). `onDone(undefined)` is Cancel.
 */
function ExcuseDialog({ row, onDone }: { row: PromiseRow; onDone(excuse?: string | null): void }) {
  const id = useId();
  const [own, setOwn] = useState(row.excuse !== null && !(EXCUSES as readonly string[]).includes(row.excuse) ? row.excuse : '');
  const heading = row.excuse === null ? 'Add an excuse' : 'Change the excuse';
  return (
    <Modal labelledBy={`${id}-title`} onClose={() => onDone(undefined)}>
      <h2 id={`${id}-title`}>{heading}</h2>
      <p>{gotAwaySentence(row)}</p>
      <div className="promise-choices">
        {EXCUSES.map((e) => (
          <button key={e} type="button" aria-pressed={row.excuse === e} onClick={() => onDone(e)}>
            {e}
          </button>
        ))}
      </div>
      <form
        className="field"
        onSubmit={(e) => {
          e.preventDefault();
          onDone(own.trim() === '' ? null : own);
        }}
      >
        <label htmlFor={`${id}-own`}>Or your own</label>
        <input id={`${id}-own`} maxLength={EXCUSE_MAX} value={own} onChange={(e) => setOwn(e.target.value)} />
        <div className="dialog-actions">
          <button type="submit" className="btn-primary">
            Save
          </button>
          <button type="button" onClick={() => onDone(undefined)}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}
