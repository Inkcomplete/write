import { describe, expect, it } from 'vitest';
import { hasFrontMatter, parseSceneFile, sceneDone, sceneLabels, scenePage, serializeSceneFile } from './sceneFile';
import { newId } from './ids';
import type { SceneMeta } from './types';

const baseMeta: SceneMeta = {
  id: 'abc123def456', title: 'T', synopsis: '', status: 'outline', pov: '', place: '',
  wordTarget: null, updated: '2026-12-05T10:00:00.000Z', facts: [], factsEdited: [],
};

describe('ids', () => {
  it('newId is 12 lowercase alphanumerics', () => expect(newId()).toMatch(/^[a-z0-9]{12}$/));
});

describe('scene file', () => {
  it('round-trips', () => {
    const meta = { id: 'abc123def456', title: 'Midstream: "night"', synopsis: 'Line one\nLine two',
      status: 'first-draft', pov: 'Joss', place: 'The ferry', wordTarget: 1200,
      updated: '2026-12-05T10:00:00.000Z', facts: ['Mara: green eyes'], factsEdited: [] } as SceneMeta;
    const body = 'First paragraph.\n\nSecond *one*.';
    expect(parseSceneFile(serializeSceneFile(meta, body))).toEqual({ meta, body });
  });
  it('a file with no front matter is a body with default meta', () => {
    const { meta, body } = parseSceneFile('Just text.');
    expect(body).toBe('Just text.');
    expect(meta).toMatchObject({ title: '', status: 'to-write', wordTarget: null, facts: [], factsEdited: [] });
  });
  it('hasFrontMatter tells a scene card from plain or broken text', () => {
    expect(hasFrontMatter(serializeSceneFile(baseMeta, 'Body.'))).toBe(true);
    expect(hasFrontMatter('---\n---\nBody.')).toBe(true);
    expect(hasFrontMatter('Just text.')).toBe(false);
    expect(hasFrontMatter('')).toBe(false);
    expect(hasFrontMatter('---\n[a, b]\n---\nList, not a card.')).toBe(false);
    expect(hasFrontMatter('---\nkey: [unclosed\n---\nBroken.')).toBe(false);
  });
  it('a body containing a --- line survives', () => {
    const body = 'Before.\n\n---\n\nAfter.';
    expect(parseSceneFile(serializeSceneFile(baseMeta, body)).body).toBe(body);
  });
  it('a body that itself starts with --- survives', () => {
    const body = '---\nnot front matter\n---\nx';
    expect(parseSceneFile(serializeSceneFile(baseMeta, body)).body).toBe(body);
  });
  it('preserves unknown front-matter keys', () => {
    const text = '---\ntitle: A\ncolour: red\n---\nBody';
    const { meta, body } = parseSceneFile(text);
    expect(parseSceneFile(serializeSceneFile(meta, body)).meta.title).toBe('A');
    expect(serializeSceneFile(meta, body)).toContain('colour: red');
  });
  it('unknown keys survive a spread copy, and known keys win', () => {
    const { meta, body } = parseSceneFile('---\ntitle: A\ncolour: red\n---\nBody');
    expect(meta.extra).toEqual({ colour: 'red' });
    const out = parseSceneFile(serializeSceneFile({ ...meta, extra: { ...meta.extra, title: 'X' } }, body));
    expect(out.meta.extra).toEqual({ colour: 'red' });
    expect(out.meta.title).toBe('A');
  });

  it('facts and the facts the writer edited round-trip through the scene file', () => {
    const meta: SceneMeta = { ...baseMeta, facts: ['Mara: green eyes', 'The ferry leaks'], factsEdited: ['The ferry leaks'] };
    const text = serializeSceneFile(meta, 'Body.');
    expect(parseSceneFile(text)).toEqual({ meta, body: 'Body.' });
  });
  it('facts are always written, even when empty', () => {
    const text = serializeSceneFile(baseMeta, 'Body.');
    expect(text).toContain('facts: []');
    expect(text).toContain('factsEdited: []');
  });
  it('a file without factsEdited reads as no fact edited by the writer', () => {
    const { meta } = parseSceneFile('---\ntitle: A\nfacts:\n  - "Mara: green eyes"\n---\nBody');
    expect(meta.facts).toEqual(['Mara: green eyes']);
    expect(meta.factsEdited).toEqual([]);
    expect(meta.extra).toBeUndefined();
  });
  it('factsEdited keeps only facts the scene has', () => {
    const { meta } = parseSceneFile('---\nfacts: [a, b]\nfactsEdited: [b, gone, 3]\n---\n');
    expect(meta.factsEdited).toEqual(['b']);
    expect(parseSceneFile('---\nfacts: [a]\nfactsEdited: a\n---\n').meta.factsEdited).toEqual([]);
  });
  it('a scene file with facts written by a newer app but unknown keys still keeps its unknown keys', () => {
    const text = '---\ntitle: A\nfacts: [Mara has a scar]\nfactsEdited: [Mara has a scar]\nfactOrigins: {x: 1}\nmood: grim\n---\nBody';
    const { meta, body } = parseSceneFile(text);
    expect(meta.extra).toEqual({ factOrigins: { x: 1 }, mood: 'grim' });
    const again = parseSceneFile(serializeSceneFile(meta, body));
    expect(again.meta).toEqual(meta);
    expect(again.meta.factsEdited).toEqual(['Mara has a scar']);
  });

  describe('labels and the complete mark', () => {
    it('a file without them reads as no labels and not complete, and is written back byte for byte', () => {
      const text = serializeSceneFile(baseMeta, 'Body.');
      const { meta } = parseSceneFile(text);
      expect('labels' in meta || 'done' in meta).toBe(false);
      expect(sceneLabels(meta)).toEqual([]);
      expect(sceneDone(meta)).toBe(false);
      expect(text).not.toMatch(/labels|done/);
      expect(serializeSceneFile(meta, 'Body.')).toBe(text);
    });

    it('round trip, written after the facts; empty labels and false are not written', () => {
      const meta = { ...baseMeta, labels: ['rework', 'gone-label'], done: true };
      const text = serializeSceneFile(meta, 'Body.');
      expect(text).toContain('factsEdited: []\nlabels:\n  - rework\n  - gone-label\ndone: true\n---\n');
      expect(parseSceneFile(text)).toEqual({ meta, body: 'Body.' });
      expect(serializeSceneFile({ ...baseMeta, labels: [], done: false }, 'Body.')).toBe(serializeSceneFile(baseMeta, 'Body.'));
    });

    it('labels and done written by this version are known keys, not unknown extras', () => {
      const { meta } = parseSceneFile(serializeSceneFile({ ...baseMeta, labels: ['a'], done: true }, ''));
      expect(meta.extra).toBeUndefined();
    });

    it('as an older version wrote them back (unknown keys first), they still read', () => {
      const text = `---\nlabels:\n  - rework\ndone: true\n${serializeSceneFile(baseMeta, 'B').slice(4)}`;
      const { meta } = parseSceneFile(text);
      expect(meta.labels).toEqual(['rework']);
      expect(meta.done).toBe(true);
      expect(meta.extra).toBeUndefined();
    });

    it('unreadable values read as none', () => {
      const text = serializeSceneFile({ ...baseMeta, extra: { labels: 'rework', done: 'yes' } }, '');
      const { meta } = parseSceneFile(text);
      expect(sceneLabels(meta)).toEqual([]);
      expect(sceneDone(meta)).toBe(false);
    });

    it('a value this version cannot read is written back untouched, not deleted', () => {
      const original = `---\nlabels:\n  - id: x\n    colour: teal\ndone: "yes"\n${serializeSceneFile(baseMeta, 'B').slice(4)}`;
      const { meta, body } = parseSceneFile(original);
      const again = parseSceneFile(serializeSceneFile({ ...meta, title: 'Edited' }, body));
      expect(again.meta.extra).toEqual({ labels: [{ id: 'x', colour: 'teal' }], done: 'yes' });
      expect(again.meta.title).toBe('Edited');
    });

    it('a readable label list replaces an unreadable one', () => {
      const { meta } = parseSceneFile(serializeSceneFile({ ...baseMeta, labels: ['a'], extra: { labels: 3 } }, ''));
      expect(meta.labels).toEqual(['a']);
      expect(meta.extra).toBeUndefined();
    });
  });

  describe('note pages', () => {
    it('a file without page is a scene and is written back byte for byte', () => {
      const text = serializeSceneFile(baseMeta, 'Body.');
      const { meta } = parseSceneFile(text);
      expect('page' in meta).toBe(false);
      expect(scenePage(meta)).toBe('text');
      expect(serializeSceneFile(meta, 'Body.')).toBe(text);
    });

    it('page: note round trips, written after done; text is written only for a note', () => {
      const text = serializeSceneFile({ ...baseMeta, done: true, page: 'note' }, 'Body.');
      expect(text).toContain('factsEdited: []\ndone: true\npage: note\n---\n');
      const { meta, body } = parseSceneFile(text);
      expect(meta.page).toBe('note');
      expect(meta.extra).toBeUndefined();
      expect(body).toBe('Body.');
      expect(serializeSceneFile({ ...baseMeta, page: 'text' }, 'B')).toBe(serializeSceneFile(baseMeta, 'B'));
    });

    it('turning into a note page and back never changes the body', () => {
      const body = 'First.\n\nSecond, with “quotes”.\n';
      const note = serializeSceneFile({ ...baseMeta, page: 'note' }, body);
      const back = serializeSceneFile({ ...parseSceneFile(note).meta, page: undefined }, body);
      expect(parseSceneFile(back).body).toBe(body);
      expect(back).toBe(serializeSceneFile(baseMeta, body));
    });

    it('a page value this version cannot read is written back untouched and reads as a scene', () => {
      const original = `---\npage: folio\n${serializeSceneFile(baseMeta, 'B').slice(4)}`;
      const { meta, body } = parseSceneFile(original);
      expect(scenePage(meta)).toBe('text');
      const again = parseSceneFile(serializeSceneFile({ ...meta, title: 'Edited' }, body));
      expect(again.meta.extra).toEqual({ page: 'folio' });
    });
  });
});
