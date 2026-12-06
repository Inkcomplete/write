// The script editor's property test (review I3): see testing/scriptHarness.tsx for what each session
// does and checks. EDITOR_SESSIONS=5000 npx vitest run src/editor/ScriptEditor.property runs more
// (the default is 150); EDITOR_SEED picks another seed.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { runSessions } from './testing/scriptHarness';

afterEach(cleanup);

describe('ScriptEditor property (P1, P2, P3)', () => {
  it(`random editing sessions keep every character, show what a reload shows, and undo exactly`, async () => {
    const sessions = Number(process.env.EDITOR_SESSIONS ?? 150);
    const failure = await runSessions(sessions, Number(process.env.EDITOR_SEED ?? 4242));
    // (printed whole: the assertion's diff shortens a large failure)
    if (failure) console.error(JSON.stringify(failure));
    expect(failure).toBeUndefined();
  }, 3_600_000);
});
