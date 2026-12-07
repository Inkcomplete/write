// The story bible in what the assistant is sent: entries named in the scene (by title or alias),
// the latest text of each, none when the book's assistant is off, and the whole bible for the
// whole-book check.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addScene, freshStore } from './testing';
import { useProject } from './useProject';
import { getStore } from './store';
import { scheduleSave, flushPendingSave } from './autosave';
import { askContext, bookContext, wholeBookInput, bibleNames, currentBibleNames } from './bookContext';
import { estimateWholeBook } from '../assistant/context';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import type { ProjectStore } from '../store/projectStore';
import type { BibleMeta, BibleType } from '../project/types';

let store: ProjectStore;
let pid: string;
let sid: string;

async function entry(type: BibleType, title: string, aliases: string[], body: string): Promise<BibleMeta> {
  const meta = { ...(await store.createBibleEntry(pid, type, title)), aliases };
  await store.writeBibleEntry(pid, meta, body);
  return meta;
}

beforeEach(async () => {
  store = await freshStore();
  await resetSettingsForTests();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sid = await addScene(store, pid, null, 'High tide', 'Mirabel met the Grey Quay watchers.');
  await entry('character', 'Mirabel', ['Mira'], 'The ferrywoman.');
  await entry('place', 'Grey Quay', [], 'Where the boats tie up.');
  await entry('character', 'Thorne', [], 'Never named in this scene.');
  await useProject.getState().load(pid);
  await useProject.getState().openScene(sid);
});

describe('the bible in the context', () => {
  it('sends the entries named in the scene (a title, two words) and not the others', async () => {
    const ctx = await bookContext(pid, sid)('Mirabel met the Grey Quay watchers.');
    const stable = ctx.stable.join('\n');
    expect(stable).toContain('## Mirabel (also called: Mira)\nThe ferrywoman.');
    expect(stable).toContain('## Grey Quay\nWhere the boats tie up.');
    expect(stable).not.toContain('Thorne');
  });

  it('an alias counts as naming the entry', async () => {
    const ctx = await bookContext(pid, sid)('Mira waited.');
    expect(ctx.stable.join('\n')).toContain('The ferrywoman.');
  });

  it('asking sends the same entries', async () => {
    const ctx = await askContext(pid, sid);
    expect(ctx.stable.join('\n')).toContain('Where the boats tie up.');
    expect(ctx.stable.join('\n')).not.toContain('Never named');
  });

  it('asking returns the scene text exactly as it is sent, for placing the writer’s notes (F18)', async () => {
    const ctx = await askContext(pid, sid);
    expect(ctx.body).toBe((await store.readScene(pid, sid)).body);
    expect(ctx.body).not.toBe('');
    expect(ctx.scene.endsWith(`\n${ctx.body}`)).toBe(true);
  });

  it('sends the latest text: an edit still waiting to be saved, then a saved one', async () => {
    const meta = useProject.getState().bible.find((b) => b.title === 'Mirabel')!;
    scheduleSave({ kind: 'bible', projectId: pid, meta, body: 'Now the harbourmaster.' });
    expect((await bookContext(pid, sid)('Mirabel')).stable.join('\n')).toContain('Now the harbourmaster.');
    await flushPendingSave();
    await store.writeBibleEntry(pid, meta, 'Written elsewhere.');
    const text = (await bookContext(pid, sid)('Mirabel')).stable.join('\n');
    expect(text).toContain('Written elsewhere.');
    expect(text).not.toContain('harbourmaster');
  });

  it('the stable part is byte-identical when an unrelated entry changes', async () => {
    const before = (await bookContext(pid, sid)('Mirabel')).stable;
    const thorne = useProject.getState().bible.find((b) => b.title === 'Thorne')!;
    await store.writeBibleEntry(pid, { ...thorne, aliases: ['T'] }, 'Rewritten.');
    await useProject.getState().refresh();
    expect((await bookContext(pid, sid)('Mirabel')).stable).toEqual(before);
  });

  it('with the book’s assistant off, no bible entry is read and none is sent', async () => {
    await saveSettings({ perBook: { [pid]: { assistantOff: true } } });
    const read = vi.spyOn(getStore(), 'readBibleEntry');
    const ctx = await bookContext(pid, sid)('Mirabel');
    expect(ctx.stable.join('\n')).not.toContain('ferrywoman');
    expect(read).not.toHaveBeenCalled();
    expect((await wholeBookInput(pid)).bible).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it('the whole-book input holds every entry, and the size estimate counts their text', async () => {
    const input = await wholeBookInput(pid);
    expect(input.bible.map((b) => b.name).sort()).toEqual(['Grey Quay', 'Mirabel', 'Thorne']);
    expect(input.bible.find((b) => b.name === 'Mirabel')).toEqual({ name: 'Mirabel', aliases: ['Mira'], text: 'The ferrywoman.' });
    const sent = estimateWholeBook(input);
    expect(sent.stable.join('\n')).toContain('Never named in this scene.');
    expect(sent.stable.join('\n').length).toBeGreaterThan(estimateWholeBook({ ...input, bible: [] }).stable.join('').length);
  });

  it('names for the typo fixer: every title, alias and each word of them', () => {
    expect(bibleNames(useProject.getState().bible).sort()).toEqual(
      ['Grey', 'Grey Quay', 'Mira', 'Mirabel', 'Quay', 'Thorne'].sort(),
    );
  });

  it('of a longer name only its capitalised words of four letters or more, so “the” in a title stays fixable', () => {
    const names = bibleNames([
      { title: 'The Salt Road', aliases: ['the ferryman', 'Lord of the Marsh'] },
      { title: 'Will', aliases: ['hope'] },
    ]);
    expect(names.sort()).toEqual(['Lord', 'Lord of the Marsh', 'Marsh', 'Road', 'Salt', 'The Salt Road', 'Will', 'hope', 'the ferryman'].sort());
  });

  it('a rename waiting for its save already counts as a name', () => {
    const meta = useProject.getState().bible.find((b) => b.title === 'Thorne')!;
    scheduleSave({ kind: 'bible', projectId: pid, meta: { ...meta, title: 'Thornfield', aliases: ['Old Thorn'] }, body: '' });
    const names = currentBibleNames(pid);
    expect(names).toContain('Thornfield');
    expect(names).toContain('Old Thorn');
    expect(names).not.toContain('Thorne');
  });
});

describe('pictures in what the open book sends (step 7 Task 8, F22)', () => {
  const ID = 'k3v9q2m8x1ab';
  const PORTRAIT = 'p4w8r2n6y0cd';
  const line = `![The quay at low water](images/${ID}.jpg "Photo: J. Fenn")`;
  const noPicture = (text: string) => {
    for (const absent of ['](images/', 'images/', ID, PORTRAIT, 'Photo: J. Fenn', 'Her portrait']) expect(text).not.toContain(absent);
  };

  beforeEach(async () => {
    const { meta } = await store.readScene(pid, sid);
    await store.writeScene(pid, meta, `Mirabel met the Grey Quay watchers.\n\n${line}\n\nThe tide turned.`);
    const mirabel = useProject.getState().bible.find((b) => b.title === 'Mirabel')!;
    await store.writeBibleEntry(pid, mirabel, `The ferrywoman.\n\n![Mirabel at the tiller](images/${PORTRAIT}.png "Her portrait")`);
    await useProject.getState().refresh();
  });

  it('asking: the scene and the named entries carry descriptions only, and the body for the notes is the text as sent', async () => {
    const ctx = await askContext(pid, sid);
    expect(ctx.body).toBe('Mirabel met the Grey Quay watchers.\n\n[picture: The quay at low water]\n\nThe tide turned.');
    expect(ctx.scene.endsWith(`\n${ctx.body}`)).toBe(true);
    expect(ctx.stable.join('\n')).toContain('The ferrywoman.\n\n[picture: Mirabel at the tiller]');
    noPicture([...ctx.stable, ctx.scene].join('\n'));
  });

  it('continue and notes (the editor’s Markdown through bookContext) carry descriptions only', async () => {
    const ctx = await bookContext(pid, sid)(`Mirabel waited.\n\n${line}\n`);
    expect(ctx.scene).toContain('[picture: The quay at low water]');
    noPicture([...ctx.stable, ctx.scene].join('\n'));
  });

  it('the whole-book check carries descriptions only', async () => {
    const sent = estimateWholeBook(await wholeBookInput(pid));
    expect(sent.volatile).toContain('[picture: The quay at low water]');
    expect(sent.stable.join('\n')).toContain('[picture: Mirabel at the tiller]');
    noPicture([...sent.stable, sent.volatile].join('\n'));
  });
});
