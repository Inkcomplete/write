// Step 9, T1 (preflight F1, F2, F14, F15, F36): a novel's details and its title, each change one
// read-modify-write of project.json.
import { describe, expect, it } from 'vitest';
import { EmptyTitleError, NotFoundError, ProjectStore } from './projectStore';
import { detailsOf, DETAIL_KEYS } from '../project/details';
import { parseManifest } from '../project/manifest';
import type { Manifest } from '../project/types';

let n = 0;
async function fresh(kind: 'novel' | 'screenplay' = 'novel') {
  const store = new ProjectStore(`details-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', kind);
  const file = async () => (await store.db.files.get([m.id, 'project.json']))!;
  return { store, id: m.id, file };
}

describe('setDetail', () => {
  it('a book that never filled a detail in has no key, and asking to empty one writes nothing', async () => {
    const { store, id, file } = await fresh();
    const before = await file();
    for (const key of DETAIL_KEYS) expect(await store.setDetail(id, key, '  ')).toBe(false);
    expect(await file()).toEqual(before);
    expect(before.text).not.toContain('details');
  });

  it('writes the trimmed value under `details`, at the end of the file, and leaves the rest byte for byte', async () => {
    const { store, id, file } = await fresh();
    const before = (await file()).text;
    expect(await store.setDetail(id, 'author', '  Mara Quill ')).toBe(true);
    const after = (await file()).text;
    expect(after).toBe(before.replace(/\n}\n$/, ',\n  "details": {\n    "author": "Mara Quill"\n  }\n}\n'));
    expect(parseManifest(after).formatVersion).toBe(1);
    expect(detailsOf(await store.loadManifest(id))).toEqual({ author: 'Mara Quill' });
  });

  it('is an ordinary edit: the file is dirty with a new revision, and the same value again writes nothing', async () => {
    const { store, id, file } = await fresh();
    const { localRev } = await file();
    await store.setDetail(id, 'subtitle', 'A novel');
    expect(await file()).toMatchObject({ dirty: true, localRev: localRev + 1 });
    expect(await store.setDetail(id, 'subtitle', ' A novel ')).toBe(false);
    expect((await file()).localRev).toBe(localRev + 1);
  });

  it('every key is stored under its own name, and keeps the others', async () => {
    const { store, id } = await fresh();
    for (const key of DETAIL_KEYS) expect(await store.setDetail(id, key, key === 'language' ? 'sv' : `the ${key}`)).toBe(true);
    const all = Object.fromEntries(DETAIL_KEYS.map((key) => [key, key === 'language' ? 'sv' : `the ${key}`]));
    expect((await store.loadManifest(id)).details).toEqual(all);
    expect(detailsOf(await store.loadManifest(id))).toEqual(all);
  });

  it('keeps the line breaks of a notice, a dedication and the author’s page; a one-line detail gets none', async () => {
    const { store, id } = await fresh();
    await store.setDetail(id, 'copyright', '© 2026 Mara Quill.\r\nAll rights reserved.\n');
    await store.setDetail(id, 'dedication', 'For Ida\n\nand for the sea');
    await store.setDetail(id, 'aboutAuthor', 'First.\n\nSecond.');
    await store.setDetail(id, 'publisher', 'Salt\nPress');
    expect(detailsOf(await store.loadManifest(id))).toEqual({
      copyright: '© 2026 Mara Quill.\nAll rights reserved.',
      dedication: 'For Ida\n\nand for the sea',
      aboutAuthor: 'First.\n\nSecond.',
      publisher: 'Salt Press',
    });
  });

  it('an empty value removes the key, and the last one removes `details`: the file is as it was before any detail', async () => {
    const { store, id, file } = await fresh();
    const before = (await file()).text;
    await store.setDetail(id, 'author', 'Mara Quill');
    await store.setDetail(id, 'isbn', '978-0-306-40615-7');
    expect(await store.setDetail(id, 'author', '')).toBe(true);
    expect((await store.loadManifest(id)).details).toEqual({ isbn: '978-0-306-40615-7' });
    expect(await store.setDetail(id, 'isbn', '   ')).toBe(true);
    expect((await file()).text).toBe(before);
  });

  it('an invalid ISBN is saved as typed', async () => {
    const { store, id } = await fresh();
    expect(await store.setDetail(id, 'isbn', ' 978-0-306-40615-8 ')).toBe(true);
    expect(detailsOf(await store.loadManifest(id)).isbn).toBe('978-0-306-40615-8');
  });

  it('a language that is not a language code is not saved: the last good one stays; an empty one removes it', async () => {
    const { store, id, file } = await fresh();
    expect(await store.setDetail(id, 'language', 'English')).toBe(false);
    expect((await file()).text).not.toContain('details');
    expect(await store.setDetail(id, 'language', ' pt-BR ')).toBe(true);
    const rev = (await file()).localRev;
    expect(await store.setDetail(id, 'language', 'pt_BR')).toBe(false);
    expect(await file()).toMatchObject({ localRev: rev });
    expect(detailsOf(await store.loadManifest(id)).language).toBe('pt-BR');
    expect(await store.setDetail(id, 'language', '')).toBe(true);
    expect(Object.hasOwn(await store.loadManifest(id), 'details')).toBe(false);
  });

  it('a language is stored in its usual case, and one that only has the shape of a code is not saved (T1 review m4)', async () => {
    const { store, id, file } = await fresh();
    expect(await store.setDetail(id, 'language', 'EN-gb')).toBe(true);
    expect(JSON.parse((await file()).text).details).toEqual({ language: 'en-GB' });
    const rev = (await file()).localRev;
    // The same code in another case is the same code: nothing is written.
    expect(await store.setDetail(id, 'language', 'en-gb')).toBe(false);
    expect(await store.setDetail(id, 'language', 'en-12')).toBe(false);
    expect(await file()).toMatchObject({ localRev: rev });
    expect(await store.setDetail(id, 'language', 'zh-hant-tw')).toBe(true);
    expect(JSON.parse((await file()).text).details).toEqual({ language: 'zh-Hant-TW' });
  });

  it('keeps what else is in `details`: keys of a newer version, and a value this version cannot read under another key', async () => {
    const { store, id } = await fresh();
    const m = await store.loadManifest(id);
    await store.saveManifest(id, { ...m, details: { series: { name: 'Salt' }, author: 7, publisher: 'Salt Press' } } as Manifest);
    await store.setDetail(id, 'subtitle', 'A novel');
    expect((await store.loadManifest(id)).details).toEqual({ series: { name: 'Salt' }, author: 7, publisher: 'Salt Press', subtitle: 'A novel' });
    // Emptying the details this version knows leaves the key, since something else is in it.
    await store.setDetail(id, 'subtitle', '');
    await store.setDetail(id, 'publisher', '');
    expect((await store.loadManifest(id)).details).toEqual({ series: { name: 'Salt' }, author: 7 });
    // A value that is not text is replaced by what the writer types, and removed when they empty the field.
    expect(await store.setDetail(id, 'author', 'Mara Quill')).toBe(true);
    expect(await store.setDetail(id, 'author', '')).toBe(true);
    expect((await store.loadManifest(id)).details).toEqual({ series: { name: 'Salt' } });
  });

  it('a hand-written empty `details` is left alone until a call empties it itself', async () => {
    const { store, id, file } = await fresh();
    const m = await store.loadManifest(id);
    await store.saveManifest(id, { ...m, details: {} } as Manifest);
    const before = await file();
    expect(await store.setDetail(id, 'author', '')).toBe(false);
    expect(await file()).toEqual(before);
    await store.setDetail(id, 'author', 'Mara Quill');
    await store.setDetail(id, 'author', '');
    expect(Object.hasOwn(await store.loadManifest(id), 'details')).toBe(false);
  });

  it.each([7, 'text', ['a'], null])('details that are not an object (%j) are replaced once the writer fills a detail in', async (odd) => {
    const { store, id } = await fresh();
    const m = await store.loadManifest(id);
    await store.saveManifest(id, { ...m, details: odd } as Manifest);
    expect(await store.setDetail(id, 'author', '')).toBe(false);
    expect((await store.loadManifest(id)).details).toEqual(odd);
    expect(await store.setDetail(id, 'author', 'Mara Quill')).toBe(true);
    expect((await store.loadManifest(id)).details).toEqual({ author: 'Mara Quill' });
  });

  it('other edits of the book keep the details', async () => {
    const { store, id } = await fresh();
    await store.setDetail(id, 'author', 'Mara Quill');
    const s = await store.createScene(id, null, 'One');
    await store.addPlotLine(id, 'Main');
    await store.setBeatTemplate(id, 'three-acts');
    await store.trash(id, s.id);
    expect(detailsOf(await store.loadManifest(id))).toEqual({ author: 'Mara Quill' });
  });

  it('a book that is not here: NotFoundError', async () => {
    const { store } = await fresh();
    await expect(store.setDetail('nosuchbook00', 'author', 'Mara')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('setTitle', () => {
  it('renames the book in its file and in its row, trimmed, and nothing else changes', async () => {
    const { store, id, file } = await fresh();
    const before = (await file()).text;
    expect(await store.setTitle(id, '  The Brine Road ')).toBe(true);
    expect((await file()).text).toBe(before.replace('"title": "The Salt Road"', '"title": "The Brine Road"'));
    expect(await file()).toMatchObject({ dirty: true });
    expect(await store.listProjects()).toEqual([expect.objectContaining({ id, title: 'The Brine Road', kind: 'novel' })]);
  });

  it('the same title writes nothing', async () => {
    const { store, id, file } = await fresh();
    const before = await file();
    expect(await store.setTitle(id, ' The Salt Road ')).toBe(false);
    expect(await file()).toEqual(before);
  });

  it('an empty title is refused with the sentence, and nothing is written', async () => {
    const { store, id, file } = await fresh();
    const before = await file();
    for (const title of ['', '   ', '\n']) {
      const error = await store.setTitle(id, title).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(EmptyTitleError);
      expect((error as Error).message).toBe('Give the book a title first.');
    }
    expect(await file()).toEqual(before);
    expect((await store.listProjects())[0]!.title).toBe('The Salt Road');
  });

  it('keeps the details', async () => {
    const { store, id } = await fresh();
    await store.setDetail(id, 'author', 'Mara Quill');
    await store.setTitle(id, 'The Brine Road');
    expect(await store.loadManifest(id)).toMatchObject({ title: 'The Brine Road', details: { author: 'Mara Quill' } });
  });
});
