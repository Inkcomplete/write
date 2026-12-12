// The open card of Rule the World in a sync pass (Review Focus 2): it is guarded as an open story
// bible entry is. Pulled text reaches it only when nothing typed waits; typing wins and makes a
// conflict; its text file removed by a pass while typed in stays and is pushed back; trashed on
// another device, its panel closes only once nothing is typed, and the words are in the trashed
// card; a pass that changes only placings reloads the world, never the open card's editor.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { freshStore } from '../app/testing';
import { flushPendingSave, scheduleSave } from '../app/autosave';
import { useProject } from '../app/useProject';
import { useWorld } from '../app/useWorld';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import type { ProjectRef } from '../storage/types';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { requestSync, startSync, whenSyncIdle } from './syncScheduler';
import { cardPlacingPath, cardTextPath } from '../project/paths';
import { buildWorld } from '../world/model';
import type { CardMeta } from '../world/types';

let store: ProjectStore;
let backing: MemoryBacking;
let provider: MemoryProvider;
let pid: string;
let board: string;
let cardId: string;
let stop: (() => void) | null = null;
let n = 0;

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  backing = new Map();
  provider = new MemoryProvider(backing, 'gdrive');
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  board = await store.createBoard(pid, 'Places');
  cardId = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 80, y: 80 });
});

afterEach(async () => {
  stop?.();
  stop = null;
  await whenSyncIdle();
  await flushPendingSave();
  vi.restoreAllMocks();
  localStorage.clear();
});

const ref = async () => (await store.getBinding(pid))!.ref as ProjectRef;
const remote = async (path: string) => {
  try {
    return (await provider.read(await ref(), path)).text;
  } catch {
    return null; // not in the storage
  }
};

async function openCard() {
  await linkProject(store, provider, pid);
  await useProject.getState().load(pid);
  await useWorld.getState().openCard(cardId);
  stop = startSync(pid, provider);
  await whenSyncIdle();
}

async function pass() {
  requestSync('now');
  await whenSyncIdle();
}

/** Types in the card as its editor would: a pending autosave (its journal written at once). */
async function typeInCard(body: string, meta: Partial<CardMeta> = {}) {
  const stored = await store.readCard(pid, cardId);
  scheduleSave({ kind: 'card', projectId: pid, meta: { ...stored.meta, ...meta }, body });
}

/** A second device that changes the world and pushes it. */
async function elsewhere(change: (other: ProjectStore) => Promise<unknown>) {
  const other = new ProjectStore(`other-world-${Date.now()}-${n++}`);
  await other.open();
  const otherProvider = new MemoryProvider(backing, 'gdrive');
  await openRemoteProject(other, otherProvider, await ref());
  await change(other);
  await syncOnce(other, otherProvider, pid);
}
const rewriteElsewhere = (body: string) => elsewhere(async (o) => o.writeCard(pid, (await o.readCard(pid, cardId)).meta, body));

/** Types in the card while the pass reads `path` from the storage. */
function typeWhenRead(path: string, body: string) {
  const read = provider.read.bind(provider);
  return vi.spyOn(provider, 'read').mockImplementation(async (r, p) => {
    try {
      return await read(r, p);
    } finally {
      if (p === path) await typeInCard(body);
    }
  });
}

describe('the open card in a sync pass', () => {
  it('text pulled into the open card with no edit waiting is shown at once', async () => {
    await openCard();
    await rewriteElsewhere('They eat iron.');
    await pass();
    expect(useWorld.getState().card).toMatchObject({ body: 'They eat iron.', meta: { id: cardId, title: 'Devourers' } });
  });

  it('text pulled while the writer types in the card: the typed text stays, and the next pass makes a conflict', async () => {
    await openCard();
    const base = (await store.db.files.get([pid, cardTextPath(cardId)]))!.remoteRev;
    await rewriteElsewhere('They eat iron.');
    const shown = useWorld.getState().card;
    const spy = typeWhenRead(cardTextPath(cardId), 'They eat salt. Mine, typed during the pass.');
    await pass();
    spy.mockRestore();
    expect(useWorld.getState().card).toBe(shown);
    expect((await store.db.files.get([pid, cardTextPath(cardId)]))!.remoteRev).toBe(base);
    await flushPendingSave();
    await pass();
    const conflicts = await store.listConflicts(pid);
    expect(conflicts.map((c) => c.path)).toEqual([cardTextPath(cardId)]);
    expect(conflicts[0]!.remoteText).toContain('They eat iron.');
    expect((await store.readCard(pid, cardId)).body).toBe('They eat salt. Mine, typed during the pass.');
    expect(useWorld.getState().openCardId).toBe(cardId);
  });

  it('the card’s text removed by a pass while typed in: the file stays and is pushed back', async () => {
    await openCard();
    await elsewhere(async (o) => {
      await o.trashCards(pid, [cardId]);
      await o.deleteForGood(pid, cardTextPath(cardId));
    });
    expect(await remote(cardTextPath(cardId))).toBeNull();
    const spy = typeWhenRead(cardTextPath(cardId), 'They eat salt. Still writing this.');
    await pass();
    spy.mockRestore();
    expect(useWorld.getState().openCardId).toBe(cardId);
    await flushPendingSave();
    expect((await store.readCard(pid, cardId)).body).toBe('They eat salt. Still writing this.');
    await pass();
    expect(await remote(cardTextPath(cardId))).toContain('Still writing this.');
    // Deleted for good elsewhere, its words back: it is in the trash here, with them.
    expect((await store.trashIndex(pid)).map((t) => [t.kind, t.id])).toContainEqual(['card', cardId]);
  });

  it('a card trashed on another device while open here: its panel closes only once nothing is being typed, and the words are in the trashed card', async () => {
    await openCard();
    await elsewhere((o) => o.trashCards(pid, [cardId]));
    const spy = typeWhenRead(cardPlacingPath(cardId), 'They eat salt. Typed as it went.');
    await pass();
    spy.mockRestore();
    expect(useWorld.getState().world.cards.get(cardId)?.bin).toBe('trash');
    expect(useWorld.getState().openCardId).toBe(cardId); // typed in: still open
    await pass(); // the pass writes the typed text first; nothing is typed after
    await vi.waitFor(() => expect(useWorld.getState().openCardId).toBeNull());
    expect(useWorld.getState().cardMissing).toBe(cardId);
    const world = buildWorld(await store.worldFiles(pid));
    expect(world.cards.get(cardId)).toMatchObject({ bin: 'trash', body: 'They eat salt. Typed as it went.' });
  });

  it('its board merged into another on another device: the panel stays open on the card; its board trashed: the panel closes', async () => {
    await openCard();
    const into = await store.createBoard(pid, 'Everything');
    await pass();
    await elsewhere((o) => o.mergeBoards(pid, board, into));
    await pass();
    expect(useWorld.getState().world.cards.get(cardId)?.boardId).toBe(into);
    expect(useWorld.getState().openCardId).toBe(cardId);
    await elsewhere((o) => o.trashBoard(pid, into));
    await pass();
    await vi.waitFor(() => expect(useWorld.getState().openCardId).toBeNull());
    expect((await store.readCard(pid, cardId)).body).toBe('They eat salt.');
  });

  it('a pass that changes only placing files reloads the world and never the open card’s editor', async () => {
    await openCard();
    const shown = useWorld.getState().card;
    const text = (await store.db.files.get([pid, cardTextPath(cardId)]))!.text;
    await elsewhere((o) => o.placeCards(pid, [{ id: cardId, x: 640, y: 400, state: 'settled' }]));
    await pass();
    expect(useWorld.getState().world.cards.get(cardId)).toMatchObject({ x: 640, y: 400, state: 'settled' });
    expect(useWorld.getState().card).toBe(shown);
    expect((await store.db.files.get([pid, cardTextPath(cardId)]))!.text).toBe(text);
  });
});
