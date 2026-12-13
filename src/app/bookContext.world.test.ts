// The world's rules from the open book (Rule the World, Task 9): read only with a key saved, the
// book's assistant on and "Check against the world’s rules" on, and only when a card is Settled;
// the latest typed text of a card first; and never with a typo fix.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, waitFor } from '@testing-library/react';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { useProject } from './useProject';
import { resetWorld, useWorld } from './useWorld';
import { flushPendingSave, scheduleSave } from './autosave';
import { askContext, bookContext, loadCardAsk, loadWorldRules, wholeBookInput } from './bookContext';
import { bookHref } from './router';
import { estimateWholeBook } from '../assistant/context';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { resetVaultForTests, setApiKey } from '../vault/vault';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';
import { FakeAssistant } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { resetAssistantStatusForTests } from '../assistant/status';
import { resetAssistantStoreForTests } from '../assistant/assistantStore';
import { resetFixMemoryForTests } from '../editor/fixPlugin';
import { resetContinueMemoryForTests } from '../editor/continuePlugin';
import { resetKeyboardForTests } from '../editor/keyboard';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));
vi.mock('../assistant/defaults', async (importOriginal) => {
  const real = await importOriginal<typeof import('../assistant/defaults')>();
  return { ...real, TIMINGS: { ...real.TIMINGS, fixIdleMs: 30 } };
});

let store: ProjectStore;
let pid: string;
let sid: string;
let settledId: string;

beforeEach(async () => {
  store = await freshStore();
  await resetSettingsForTests();
  await resetVaultForTests({ passkeys: fakePasskeys() });
  resetAssistantStatusForTests();
  resetAssistantStoreForTests();
  resetFixMemoryForTests();
  resetContinueMemoryForTests();
  resetKeyboardForTests();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sid = await addScene(store, pid, null, 'High tide', 'Mirabel met the Grey Quay watchers.');
  const board = await store.createBoard(pid, 'Magic');
  settledId = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 0, y: 0, state: 'settled' });
  await store.createCard(pid, { boardId: board, title: 'The Emptiness', body: 'IDEA TEXT', x: 300, y: 0, state: 'idea' });
  await useProject.getState().load(pid);
  await useProject.getState().openScene(sid);
  await useWorld.getState().load(pid);
});

afterEach(() => {
  cleanup();
  setAssistant(null);
  vi.restoreAllMocks();
});

/** A key, and the switch on. */
async function allOn() {
  await setApiKey(KEY, PASS);
  await saveSettings({ assistant: { worldRules: 'on' } });
}

describe('loadWorldRules', () => {
  it('is null with the switch off', async () => {
    await setApiKey(KEY, PASS);
    expect(await loadWorldRules(pid)).toBeNull();
  });

  it('is null with the book’s assistant off', async () => {
    await allOn();
    await saveSettings({ perBook: { [pid]: { assistantOff: true } } });
    expect(await loadWorldRules(pid)).toBeNull();
  });

  it('is null with no key saved', async () => {
    await saveSettings({ assistant: { worldRules: 'on' } });
    expect(await loadWorldRules(pid)).toBeNull();
  });

  it('is null with no settled card', async () => {
    await allOn();
    await store.trashCards(pid, [settledId]);
    await useWorld.getState().load(pid);
    expect(await loadWorldRules(pid)).toBeNull();
  });

  it('with all three on, holds the settled card’s unsaved text, never the idea’s', async () => {
    await allOn();
    const { meta } = await store.readCard(pid, settledId);
    scheduleSave({ kind: 'card', projectId: pid, meta: { ...meta, title: 'Devourers of salt' }, body: 'Typed just now.' });
    const rules = (await loadWorldRules(pid))!;
    expect(rules.block).toContain('## [1] Devourers of salt (board: Magic)\nTyped just now.');
    expect(rules.block).not.toContain('They eat salt.');
    expect(rules.block).not.toContain('IDEA TEXT');
    await flushPendingSave();
  });
});

describe('a world still loading, or that could not be read', () => {
  it('the rules and a card question wait for a load in flight instead of reading the empty world', async () => {
    await allOn();
    await saveSettings({ assistant: { worldAsk: 'on' } });
    resetWorld();
    const loading = useWorld.getState().load(pid);
    const [rules, ask] = await Promise.all([loadWorldRules(pid), loadCardAsk(pid, settledId, 'Why?')]);
    await loading;
    expect(rules?.rules.map((r) => r.title)).toEqual(['Devourers']);
    expect(typeof ask === 'object' && ask?.sent.card).toBe('Devourers');
  });

  it('a reload in flight after a change is waited for: the rules hold the card it brings', async () => {
    await allOn();
    const board = useWorld.getState().world.boards[0]!.id;
    await store.createCard(pid, { boardId: board, title: 'Salt', body: 'White.', x: 600, y: 0, state: 'settled' });
    const real = store.worldFiles.bind(store);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'worldFiles').mockImplementation(async (p) => {
      await held;
      return real(p);
    });
    const reloading = useWorld.getState().load(pid);
    const rules = loadWorldRules(pid);
    release();
    await reloading;
    expect((await rules)?.rules.map((r) => r.title)).toEqual(['Devourers', 'Salt']);
  });

  it('a switch turned off while the world is read wins: nothing is built', async () => {
    await allOn();
    await saveSettings({ assistant: { worldAsk: 'on' } });
    resetWorld();
    const real = store.worldFiles.bind(store);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'worldFiles').mockImplementation(async (p) => {
      await held;
      return real(p);
    });
    const loading = useWorld.getState().load(pid);
    const rules = loadWorldRules(pid);
    const ask = loadCardAsk(pid, settledId, 'Why?');
    await saveSettings({ assistant: { worldRules: 'off', worldAsk: 'off' } });
    release();
    await loading;
    expect(await rules).toBeNull();
    expect(await ask).toBe('switch-off');
  });

  it('the book’s assistant switched off while the world is read wins too', async () => {
    await allOn();
    await saveSettings({ assistant: { worldAsk: 'on' } });
    resetWorld();
    const real = store.worldFiles.bind(store);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'worldFiles').mockImplementation(async (p) => {
      await held;
      return real(p);
    });
    const loading = useWorld.getState().load(pid);
    const rules = loadWorldRules(pid);
    const ask = loadCardAsk(pid, settledId, 'Why?');
    await saveSettings({ perBook: { [pid]: { assistantOff: true } } });
    release();
    await loading;
    expect(await rules).toBeNull();
    expect(await ask).toBe('book-off');
  });

  it('the open book’s world is read for the rules even when its tab was never opened', async () => {
    await allOn();
    resetWorld();
    expect((await loadWorldRules(pid))?.rules.map((r) => r.title)).toEqual(['Devourers']);
  });

  it('a world that could not be read sends nothing, and says it was not read', async () => {
    await allOn();
    await saveSettings({ assistant: { worldAsk: 'on' } });
    resetWorld();
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'worldFiles').mockRejectedValueOnce(new Error('disk gone'));
    const loading = useWorld.getState().load(pid);
    expect(await loadWorldRules(pid)).toBeNull();
    expect(await loadCardAsk(pid, settledId, 'Why?')).toBeNull();
    await loading;
    expect(useWorld.getState().loaded).toBe('failed');
    // Read again later: it is real now.
    await useWorld.getState().load(pid);
    expect(useWorld.getState().loaded).toBe('ready');
    expect((await loadWorldRules(pid))?.rules).toHaveLength(1);
    quiet.mockRestore();
  });
});

describe('the requests that carry the rules', () => {
  it('without the switch, the context is as before: no world', async () => {
    await setApiKey(KEY, PASS);
    const ctx = await bookContext(pid, sid)('Mirabel.');
    expect(ctx).not.toHaveProperty('world');
    expect(ctx.stable.join('\n')).not.toContain('Devourers');
    const input = await wholeBookInput(pid);
    expect(input).not.toHaveProperty('world');
  });

  it('with it, notes and Continue, a question and the whole-book check carry the block first', async () => {
    await allOn();
    const ctx = await bookContext(pid, sid)('Mirabel.');
    expect(ctx.stable[0]).toMatch(/^# The world’s rules/);
    expect(ctx.world?.rules).toEqual([{ number: 1, cardId: settledId, title: 'Devourers' }]);
    const asked = await askContext(pid, sid);
    expect(asked.stable[0]).toBe(ctx.stable[0]);
    expect(asked.world?.rules).toEqual(ctx.world?.rules);
    const book = estimateWholeBook(await wholeBookInput(pid));
    expect(book.stable[0]).toBe(ctx.stable[0]);
  });

  it('the fix request built for the same book has no world text anywhere', async () => {
    await allOn();
    await saveSettings({ assistant: { fix: 'on' } });
    const fake = new FakeAssistant();
    fake.script({ value: { fixes: [{ find: 'teh', replace: 'the', kind: 'typo' }] } });
    setAssistant(fake);
    openApp(bookHref(pid, sid));
    const { box, editor } = await findEditor();
    act(() => {
      box.focus();
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(' Devourers came to teh quay.');
      editor.commands.splitBlock();
      editor.commands.insertContent('Next.');
    });
    await waitFor(() => expect(fake.requests.length).toBeGreaterThan(0));
    await waitFor(() => expect(editor.getText()).toContain('to the quay'));
    for (const r of fake.requests) {
      const sent = JSON.stringify({ instructions: r.instructions, stable: r.stable, volatile: r.volatile, schema: r.schema });
      expect(sent).not.toContain('world');
      expect(sent).not.toContain('They eat salt');
      expect(sent).not.toContain('Magic');
      expect(r.stable ?? []).toEqual([]);
    }
  });
});
