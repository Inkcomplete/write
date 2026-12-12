// A late save of a card whose text file sync removed under the writer: the words become a new Idea
// card (store.keepCardWords), and the open world shows it at once (Task 4 review).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { freshStore } from './testing';
import { flushPendingSave, scheduleSave } from './autosave';
import { useWorld } from './useWorld';
import { cardTextPath } from '../project/paths';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/syncScheduler')>()),
  removedBySync: () => true,
  requestSync: vi.fn(),
}));

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(async () => {
  await flushPendingSave();
  localStorage.clear();
});

describe('a late card save that sync refused', () => {
  it('keeps the words as a new card and the world shows it without another load', async () => {
    const board = await store.createBoard(pid, 'Places');
    const id = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 80, y: 80 });
    const { meta } = await store.readCard(pid, id);
    await useWorld.getState().load(pid);
    await store.db.files.delete([pid, cardTextPath(id)]); // removed by a sync pass
    scheduleSave({ kind: 'card', projectId: pid, meta, body: 'They eat iron.' });
    await flushPendingSave();
    await waitFor(() => expect([...useWorld.getState().world.cards.values()].map((c) => c.body)).toContain('They eat iron.'));
  });
});
