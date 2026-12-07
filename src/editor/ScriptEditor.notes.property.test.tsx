// The script editor's property test with the writer's notes present (step 5b, Task 11b; preflight
// F17, constraint 6): the same random sessions as ScriptEditor.property.test.tsx, once without notes
// and once with 3 to 8 notes on random words. Each run must pass every check of the harness (P1, P2,
// P3, P5, P7, the picker and the assistant), every highlight and placement must stay inside the
// document, and with notes every step must leave exactly what it leaves without them: the bytes,
// the line types, the undo and redo depth, and every onChange call. EDITOR_SESSIONS and EDITOR_SEED
// as for the property test without notes.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { runSessions, type StepRecord } from './testing/scriptHarness';

afterEach(cleanup);

describe('ScriptEditor property with notes (constraint 6, F17)', () => {
  it('random editing sessions with notes keep every character and match the same sessions without notes, step by step', async () => {
    const sessions = Number(process.env.EDITOR_SESSIONS ?? 150);
    const seed = Number(process.env.EDITOR_SEED ?? 4242);
    const without: StepRecord[] = [];
    const withNotes: StepRecord[] = [];
    const plain = await runSessions(sessions, seed, undefined, { record: (r) => without.push(r) });
    if (plain) console.error(JSON.stringify(plain));
    expect(plain).toBeUndefined();
    const noted = await runSessions(sessions, seed, undefined, { notes: true, record: (r) => withNotes.push(r) });
    if (noted) console.error(JSON.stringify(noted));
    expect(noted).toBeUndefined();
    expect(withNotes.length).toBe(without.length);
    const differs = withNotes.findIndex((r, i) => JSON.stringify(r) !== JSON.stringify(without[i]));
    if (differs >= 0) console.error(JSON.stringify({ without: without[differs], with: withNotes[differs] }));
    expect(differs).toBe(-1);
  }, 3_600_000);
});
