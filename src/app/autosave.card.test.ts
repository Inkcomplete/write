// Autosave and the draft for a card of Rule the World (Global Constraint 1: a card's text is as
// safe as a scene's). There is no card editor yet, so these drive the machinery directly:
// scheduleSave, flushPendingSave, useCardDraft and useWorld.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { freshStore } from './testing';
import { SAVE_DELAY_MS, flushPendingSave, hasPendingSave, pendingCardSaveFor, pendingSaveFor, pendingBibleSaveFor, scheduleSave, useCardDraft, useSaveStatus } from './autosave';
import { CARD_JOURNAL_PREFIX } from './unsavedJournal';
import { useWorld } from './useWorld';
import { useProject } from './useProject';
import { countsSettled } from '../goals/counter';
import { deviceId } from '../goals/device';
import { parseStats, statsPath } from '../goals/stats';
import type { ProjectStore } from '../store/projectStore';
import type { CardMeta } from '../world/types';

let store: ProjectStore;
let pid: string;
let card: CardMeta;

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  const board = await store.createBoard(pid, 'Places');
  const id = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 80, y: 80 });
  card = (await store.readCard(pid, id)).meta;
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await flushPendingSave();
  await countsSettled();
  localStorage.clear();
});

/** Fake only timeouts: IndexedDB (fake-indexeddb) schedules with setImmediate. */
const fakeTimeouts = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const journal = () => JSON.parse(localStorage.getItem(`${CARD_JOURNAL_PREFIX}${pid}/${card.id}`) ?? 'null');
const saveCard = (body: string, meta: Partial<CardMeta> = {}) => scheduleSave({ kind: 'card', projectId: pid, meta: { ...card, ...meta }, body });
const stored = () => store.readCard(pid, card.id);

describe('autosave of a card', () => {
  it('a card edit is journalled at once and written after SAVE_DELAY_MS', async () => {
    const write = vi.spyOn(store, 'writeCard');
    fakeTimeouts();
    saveCard('They eat salt. And sand', { title: 'Devourers of salt' });
    expect(journal()).toMatchObject({ meta: { id: card.id, title: 'Devourers of salt' }, body: 'They eat salt. And sand' });
    await advance(SAVE_DELAY_MS - 1);
    expect(write).not.toHaveBeenCalled();
    await advance(1);
    await act(() => flushPendingSave());
    expect(write).toHaveBeenCalledTimes(1);
    expect(await stored()).toMatchObject({ meta: { title: 'Devourers of salt' }, body: 'They eat salt. And sand' });
    expect(journal()).toBeNull();
  });

  it('flushPendingSave writes a card with the scenes', async () => {
    const scene = await store.createScene(pid, null, 'Low water', 'text', 'The river dropped.');
    scheduleSave({ projectId: pid, meta: scene, body: 'The river rose.' });
    saveCard('They eat iron.');
    expect(pendingCardSaveFor(pid, card.id)?.body).toBe('They eat iron.');
    expect(pendingSaveFor(pid, card.id)).toBeNull();
    expect(pendingBibleSaveFor(pid, card.id)).toBeNull();
    expect(pendingCardSaveFor(pid, scene.id)).toBeNull();
    await flushPendingSave();
    expect((await store.readScene(pid, scene.id)).body).toBe('The river rose.');
    expect((await stored()).body).toBe('They eat iron.');
    expect([hasPendingSave(pid, scene.id), hasPendingSave(pid, card.id)]).toEqual([false, false]);
  });

  it('a failed card save stays pending and is tried again', async () => {
    const real = store.writeCard.bind(store);
    const write = vi.spyOn(store, 'writeCard').mockRejectedValueOnce(new Error('disk full'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    saveCard('They eat glass.');
    await flushPendingSave();
    expect(useSaveStatus.getState().failed).toBe(true);
    expect(pendingCardSaveFor(pid, card.id)?.body).toBe('They eat glass.');
    expect(journal()?.body).toBe('They eat glass.');
    write.mockImplementation(real);
    await flushPendingSave();
    expect(useSaveStatus.getState().failed).toBe(false);
    expect((await stored()).body).toBe('They eat glass.');
    expect(hasPendingSave(pid, card.id)).toBe(false);
    expect(journal()).toBeNull();
  });

  it('card words are not counted as progress', async () => {
    await act(() => useProject.getState().load(pid));
    await act(() => useWorld.getState().openCard(card.id));
    const { result } = renderHook(() => useCardDraft(pid));
    await vi.waitFor(() => expect(result.current.draft).not.toBeNull());
    const fifty = Array.from({ length: 50 }, (_, i) => `word${i}`).join(' ');
    act(() => result.current.edit(card.id, { body: `They eat salt. ${fifty}` }));
    await act(() => flushPendingSave());
    await countsSettled();
    expect((await stored()).body).toBe(`They eat salt. ${fifty}`);
    const row = await store.db.files.get([pid, statsPath(await deviceId(store))]);
    expect(row ? parseStats(row.text).days : null).toBeNull();
  });

  it('the draft opens from unsaved text, and an edit to a card no longer open is ignored', async () => {
    await act(() => useProject.getState().load(pid));
    await act(() => useWorld.getState().openCard(card.id));
    const { result } = renderHook(() => useCardDraft(pid));
    await vi.waitFor(() => expect(result.current.draft?.body).toBe('They eat salt.'));
    act(() => result.current.edit(card.id, { body: 'Unsaved.', meta: { title: 'Eaters' } }));
    expect(result.current.draft).toMatchObject({ body: 'Unsaved.', meta: { title: 'Eaters' } });
    await act(() => useWorld.getState().openCard(null));
    act(() => result.current.edit(card.id, { body: 'Stray.' }));
    expect(pendingCardSaveFor(pid, card.id)?.body).toBe('Unsaved.');
  });
});
