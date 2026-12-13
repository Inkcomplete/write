// The open book's world (Rule the World): load, act, and the open card.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setStore } from './store';
import { resetWorld, useWorld } from './useWorld';
import { resetAutosave, scheduleSave } from './autosave';
import { ProjectStore } from '../store/projectStore';
import { requestSync } from '../sync/syncScheduler';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/syncScheduler')>()),
  requestSync: vi.fn(),
}));

let n = 0;
let store: ProjectStore;
let pid: string;
let board: string;

beforeEach(async () => {
  store = new ProjectStore(`world-test-${Date.now()}-${n++}`);
  await store.open();
  setStore(store);
  resetWorld();
  resetAutosave();
  vi.mocked(requestSync).mockClear();
  pid = (await store.createProject('P', 'novel')).id;
  board = await store.createBoard(pid, 'Places');
});

afterEach(() => {
  resetAutosave();
  vi.restoreAllMocks();
});

const w = () => useWorld.getState();

describe('useWorld', () => {
  it('load builds the world and a failed read keeps what is shown', async () => {
    const id = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 80, y: 80 });
    await w().load(pid);
    expect(w().projectId).toBe(pid);
    expect(w().world.boards.map((b) => b.name)).toEqual(['Places']);
    expect(w().world.cards.get(id)?.body).toBe('They eat salt.');
    const shown = w().world;
    vi.spyOn(store, 'worldFiles').mockRejectedValue(new Error('read failed'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(w().load(pid)).resolves.toBeUndefined();
    expect(w().world).toBe(shown);
  });

  it('load of another book shows that book’s world, never the one before', async () => {
    await store.createCard(pid, { boardId: board, title: 'Devourers', x: 80, y: 80 });
    await w().load(pid);
    const other = (await store.createProject('Q', 'novel')).id;
    await w().load(other);
    expect(w().projectId).toBe(other);
    expect(w().world.cards.size).toBe(0);
    expect(w().world.boards).toEqual([]);
  });

  it('act reloads and asks for a sync', async () => {
    await w().load(pid);
    const id = await w().act((s, projectId) => s.createCard(projectId, { boardId: board, title: 'Tide', x: 80, y: 80 }));
    expect(typeof id).toBe('string');
    expect(w().world.cards.get(id!)?.title).toBe('Tide');
    expect(requestSync).toHaveBeenCalledWith('edit');
  });

  it('act resolves null, asking for no sync, when the change fails or no book is open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await w().act(async () => 1)).toBeNull(); // no book loaded
    await w().load(pid);
    expect(await w().act(async () => Promise.reject(new Error('no')))).toBeNull();
    expect(requestSync).not.toHaveBeenCalled();
  });

  it('opening a card reads it; a card with no text file opens as missing', async () => {
    const id = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 80, y: 80 });
    await w().load(pid);
    await w().openCard(id);
    expect(w().openCardId).toBe(id);
    expect(w().card).toEqual({ meta: expect.objectContaining({ id, title: 'Devourers' }), body: 'They eat salt.' });
    await w().openCard('nocard000000');
    expect(w().openCardId).toBeNull();
    expect(w().card).toBeNull();
    expect(w().cardMissing).toBe('nocard000000');
  });

  it('opening a card with unsaved text opens from that text', async () => {
    const id = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 80, y: 80 });
    await w().load(pid);
    const { meta } = await store.readCard(pid, id);
    vi.spyOn(store, 'writeCard').mockRejectedValue(new Error('disk full'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    scheduleSave({ kind: 'card', projectId: pid, meta: { ...meta, title: 'Devourers of salt' }, body: 'They eat salt and sand.' });
    await w().openCard(id);
    expect(w().card?.body).toBe('They eat salt and sand.');
    expect(w().card?.meta.title).toBe('Devourers of salt');
  });

  it('showPulledCard replaces the open card only; closeCard closes it only', async () => {
    const id = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'One.', x: 80, y: 80 });
    await w().load(pid);
    await w().openCard(id);
    const { meta } = await store.readCard(pid, id);
    w().showPulledCard(pid, 'other0000000', { meta, body: 'Not this.' });
    expect(w().card?.body).toBe('One.');
    w().showPulledCard(pid, id, { meta, body: 'Two.' });
    expect(w().card?.body).toBe('Two.');
    w().closeCard(pid, 'other0000000');
    expect(w().openCardId).toBe(id);
    w().closeCard(pid, id);
    expect(w().openCardId).toBeNull();
    expect(w().cardMissing).toBe(id);
  });

  it('saveCard writes, reads the world again, and is false for a card whose text is gone', async () => {
    const id = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'One.', x: 80, y: 80 });
    await w().load(pid);
    const { meta } = await store.readCard(pid, id);
    expect(await w().saveCard({ ...meta, title: 'Eaters' }, 'Two.')).toBe(true);
    expect(w().world.cards.get(id)?.title).toBe('Eaters');
    expect((await store.readCard(pid, id)).body).toBe('Two.');
    expect(await w().saveCard({ ...meta, id: 'nocard000000' }, 'Three.')).toBe(false);
  });

  it('openCard with no book loaded opens nothing', async () => {
    resetWorld();
    await w().openCard('abcdefabcdef');
    expect(w().openCardId).toBeNull();
    expect(w().card).toBeNull();
    expect(w().cardMissing).toBeNull();
  });
});
