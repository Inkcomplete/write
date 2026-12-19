// Plotris storylines: the board is never sent to Claude. What a question about a scene and the
// whole-book check send is the same, byte for byte, before and after the book has a board, and
// holds none of its words.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { addScene, freshStore } from './testing';
import { useProject } from './useProject';
import { askContext, wholeBookInput } from './bookContext';
import { buildContext, estimateWholeBook } from '../assistant/context';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../sync/syncScheduler', async (original) => ({ ...(await original<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;
let sid: string;

beforeEach(async () => {
  store = await freshStore();
  await resetSettingsForTests();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sid = await addScene(store, pid, null, 'High tide', 'Mirabel met the Grey Quay watchers.');
  await addScene(store, pid, null, 'Low tide', 'The quay emptied.');
  const line = await store.addPlotLine(pid, 'Debt');
  await store.setCell(pid, sid, line.id, 'OLD GRID NOTE');
  await saveSettings({ assistant: { worldRules: 'on' } });
  await useProject.getState().load(pid);
  await useProject.getState().openScene(sid);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function sent(): Promise<string> {
  const ask = await askContext(pid, sid);
  const whole = await wholeBookInput(pid);
  return JSON.stringify({ ask, whole: estimateWholeBook(whole), context: buildContext({ ...whole, currentSceneId: sid }) });
}

describe('the storyline board reaches no Claude request', () => {
  it('a question about a scene and the whole-book check send the same before and after a board is made', async () => {
    const before = await sent();
    expect(await store.carryOverPlotGrid(pid)).toBe(true);
    const c = await store.addPlotColumn(pid, { name: 'BOARD COLUMN' });
    const s = await store.addStoryline(pid, { name: 'BOARD STORYLINE' });
    await store.addHappening(pid, { columnId: c, storylineId: s, title: 'BOARD HAPPENING', text: 'BOARD TEXT', sceneId: sid });
    await useProject.getState().load(pid);
    await useProject.getState().openScene(sid);
    const after = await sent();
    expect(after).toBe(before);
    expect(after).not.toMatch(/BOARD|OLD GRID NOTE/);
  });
});
