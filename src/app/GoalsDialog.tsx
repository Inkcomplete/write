// The book's goals (step 10, plan Task 6, preflight F13, F24): a target, a deadline and a daily goal,
// through the app's Modal (focus starts on the first field and stays inside; Escape is Cancel). Only
// the goals the writer changed are sent to `setGoals`, so two devices changing different goals merge
// without a clash. Opened only from the Wordict page.
import { useId, useState } from 'react';
import Modal from './Modal';
import { getStore } from './store';
import { useProject } from './useProject';
import { MAX_DAILY, MAX_TARGET, type GoalsChange } from '../goals/goals';
import type { Goals } from '../goals/progress';
import type { Day } from '../goals/days';
import { requestSync } from '../sync/syncScheduler';

export const GOALS_TEXT = {
  title: 'Goals for this book',
  target: 'Target for the book',
  targetHelp: 'Leave empty for no target.',
  deadline: 'Deadline',
  deadlineHelp: 'Optional. Inkcomplete works out how many words a day would finish the book by then.',
  daily: 'Daily goal',
  dailyHelp: 'Words added in a day, less words taken out. Counted on each device and added together once they have synced.',
  wholeNumber: 'Enter a whole number of words, or leave it empty.',
  laterDate: 'Choose today or a later date.',
  failed: 'Could not save the goals. Try again.',
} as const;

/** A typed number of words: null for empty, undefined when it is not a whole number from 1 to `max`. Spaces and commas between digits are allowed. */
export function wordsTyped(text: string, max: number): number | null | undefined {
  const s = text.trim().replace(/[\s,]/g, '');
  if (s === '') return null;
  if (!/^\d+$/.test(s)) return undefined;
  const n = Number(s);
  return n >= 1 && n <= max ? n : undefined;
}

type Field = 'target' | 'deadline' | 'daily';

export default function GoalsDialog({ projectId, goals, today, onClose }: { projectId: string; goals: Goals; today: Day; onClose(): void }) {
  const id = useId();
  const [target, setTarget] = useState(goals.target?.toString() ?? '');
  const [deadline, setDeadline] = useState(goals.deadline ?? '');
  const [daily, setDaily] = useState(goals.daily?.toString() ?? '');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const t = wordsTyped(target, MAX_TARGET);
    const d = wordsTyped(daily, MAX_DAILY);
    const deadlineChanged = deadline !== (goals.deadline ?? '');
    const found: Partial<Record<Field, string>> = {};
    if (t === undefined) found.target = GOALS_TEXT.wholeNumber;
    // A deadline already set and left alone may be in the past; a new one may not.
    if (deadlineChanged && deadline !== '' && deadline < today) found.deadline = GOALS_TEXT.laterDate;
    if (d === undefined) found.daily = GOALS_TEXT.wholeNumber;
    setErrors(found);
    setFailed(false);
    if (Object.keys(found).length) {
      document.getElementById(`${id}-${(['target', 'deadline', 'daily'] as const).find((f) => found[f])}`)?.focus();
      return;
    }
    const change: GoalsChange = {};
    if (t !== (goals.target ?? null)) change.target = t ?? null;
    if (deadlineChanged) change.deadline = deadline === '' ? null : deadline;
    if (d !== (goals.daily ?? null)) change.daily = d ?? null;
    if (Object.keys(change).length === 0) return onClose();
    setBusy(true);
    try {
      if (await getStore().setGoals(projectId, change, today)) {
        requestSync('edit');
        await useProject.getState().refreshBook(projectId);
      }
      onClose();
    } catch (e) {
      console.error(e);
      setFailed(true);
      setBusy(false);
    }
  };

  const field = (name: Field, label: string, help: string, input: React.ReactNode, unit?: string) => (
    <div className="field">
      <label htmlFor={`${id}-${name}`}>{label}</label>
      <div className="goal-input">
        {input}
        {unit && <span className="goal-unit">{unit}</span>}
      </div>
      <p id={`${id}-${name}-help`} className="field-help">
        {help}
      </p>
      {errors[name] && (
        <p id={`${id}-${name}-error`} className="field-error error">
          {errors[name]}
        </p>
      )}
    </div>
  );
  const described = (name: Field) => (errors[name] ? `${id}-${name}-help ${id}-${name}-error` : `${id}-${name}-help`);

  return (
    <Modal labelledBy={`${id}-title`} onClose={onClose} className="dialog goals-dialog">
      <h2 id={`${id}-title`}>{GOALS_TEXT.title}</h2>
      <form
        noValidate
        className="goals-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void save();
        }}
      >
        {field(
          'target',
          GOALS_TEXT.target,
          GOALS_TEXT.targetHelp,
          <input
            id={`${id}-target`}
            inputMode="numeric"
            autoComplete="off"
            value={target}
            aria-invalid={errors.target ? true : undefined}
            aria-describedby={described('target')}
            onChange={(e) => setTarget(e.target.value)}
          />,
          'words',
        )}
        {field(
          'deadline',
          GOALS_TEXT.deadline,
          GOALS_TEXT.deadlineHelp,
          <input
            id={`${id}-deadline`}
            type="date"
            min={today}
            value={deadline}
            aria-invalid={errors.deadline ? true : undefined}
            aria-describedby={described('deadline')}
            onChange={(e) => setDeadline(e.target.value)}
          />,
        )}
        {field(
          'daily',
          GOALS_TEXT.daily,
          GOALS_TEXT.dailyHelp,
          <input
            id={`${id}-daily`}
            inputMode="numeric"
            autoComplete="off"
            value={daily}
            aria-invalid={errors.daily ? true : undefined}
            aria-describedby={described('daily')}
            onChange={(e) => setDaily(e.target.value)}
          />,
          'words a day',
        )}
        {failed && (
          <p role="alert" className="error">
            {GOALS_TEXT.failed}
          </p>
        )}
        <div className="dialog-actions">
          <button type="submit" className="btn-primary" disabled={busy}>
            Save
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}
