// The unsaved journal for a card of Rule the World: text typed into a card and never stored (the
// tab closed before the write) is written at the next start, and never dropped, even when the
// card's text file is gone by then.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CARD_JOURNAL_PREFIX,
  JOURNAL_PREFIX,
  cardJournalEntry,
  journalCardEdit,
  journalHas,
  journalSaved,
  recoverBook,
  recoverUnsaved,
} from './unsavedJournal';
import { ProjectStore } from '../store/projectStore';
import { setBookLocks } from './bookLock';
import { buildWorld, isLive } from '../world/model';
import { cardTextPath } from '../project/paths';
import type { CardMeta } from '../world/types';

let n = 0;
let store: ProjectStore;
let pid: string;
let board: string;
let meta: CardMeta;

beforeEach(async () => {
  localStorage.clear();
  store = new ProjectStore(`journal-card-test-${Date.now()}-${n++}`);
  await store.open();
  pid = (await store.createProject('P', 'novel')).id;
  board = await store.createBoard(pid, 'Places');
  const id = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'Stored.', x: 80, y: 80 });
  meta = (await store.readCard(pid, id)).meta;
});

afterEach(() => {
  vi.restoreAllMocks();
  setBookLocks(undefined);
  localStorage.clear();
});

const keyFor = (id: string) => `${CARD_JOURNAL_PREFIX}${pid}/${id}`;

describe('the unsaved journal for a card', () => {
  it('has its own prefix, which an older version’s scene prefix does not cover', () => {
    expect(CARD_JOURNAL_PREFIX).toBe('inkcomplete:unsaved-card:');
    expect(CARD_JOURNAL_PREFIX.startsWith(JOURNAL_PREFIX)).toBe(false);
  });

  it('a card typed into and the tab closed: the next start writes it', async () => {
    journalCardEdit(pid, { ...meta, title: 'Devourers of salt' }, 'Typed, never stored.', 1);
    expect(localStorage.getItem(keyFor(meta.id))).not.toBeNull();
    expect(journalHas(pid, meta.id)).toBe(true);
    expect(cardJournalEntry(pid, meta.id)).toMatchObject({ body: 'Typed, never stored.', meta: { title: 'Devourers of salt' } });
    expect((await store.readCard(pid, meta.id)).body).toBe('Stored.');
    expect(await recoverUnsaved(store)).toBe(1);
    expect(await store.readCard(pid, meta.id)).toMatchObject({ body: 'Typed, never stored.', meta: { title: 'Devourers of salt' } });
    expect(localStorage.getItem(keyFor(meta.id))).toBeNull();
  });

  it('recoverBook applies a card record of that book', async () => {
    journalCardEdit(pid, meta, 'Typed again.', 1);
    expect(await recoverBook(store, pid)).toBe(1);
    expect((await store.readCard(pid, meta.id)).body).toBe('Typed again.');
    expect(localStorage.getItem(keyFor(meta.id))).toBeNull();
  });

  it('a record whose save landed is removed', () => {
    journalCardEdit(pid, meta, 'Saved.', 3);
    journalSaved(pid, meta.id, 3, 'card');
    expect(localStorage.getItem(keyFor(meta.id))).toBeNull();
  });

  it('a record for a card whose text file is gone is kept as a new Idea card on the first board', async () => {
    const other = await store.createBoard(pid, 'Later');
    await store.trashCards(pid, [meta.id]);
    await store.deleteForGood(pid, cardTextPath(meta.id));
    await expect(store.readCard(pid, meta.id)).rejects.toThrow();
    journalCardEdit(pid, meta, 'Words that must not be lost.', 1);
    expect(await recoverUnsaved(store)).toBe(1);
    const world = buildWorld(await store.worldFiles(pid));
    const kept = [...world.cards.values()].filter((c) => c.body === 'Words that must not be lost.');
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ title: 'Devourers', state: 'idea', bin: 'no', boardId: board });
    expect(kept[0]!.id).not.toBe(meta.id);
    expect(isLive(world, kept[0]!)).toBe(true);
    expect(other).not.toBe(board);
    expect(localStorage.getItem(keyFor(meta.id))).toBeNull();
  });

  it('a record that cannot be read as a card is dropped; one for another id is ignored', async () => {
    localStorage.setItem(keyFor(meta.id), JSON.stringify({ meta: { ...meta, id: 'other0000000' }, body: 'x', at: new Date().toISOString(), token: 't:1' }));
    expect(cardJournalEntry(pid, meta.id)).toBeNull();
    expect(await recoverUnsaved(store)).toBe(0);
    expect((await store.readCard(pid, meta.id)).body).toBe('Stored.');
    expect(localStorage.getItem(keyFor(meta.id))).toBeNull();
  });
});
