import { describe, expect, it } from 'vitest';
import { hasFrontMatter, parseSceneFile, serializeSceneFile } from './sceneFile';
import { newId } from './ids';
import type { SceneMeta } from './types';

const baseMeta: SceneMeta = {
  id: 'abc123def456', title: 'T', synopsis: '', status: 'outline', pov: '', place: '',
  wordTarget: null, updated: '2026-12-05T10:00:00.000Z', facts: [],
};

describe('ids', () => {
  it('newId is 12 lowercase alphanumerics', () => expect(newId()).toMatch(/^[a-z0-9]{12}$/));
});

describe('scene file', () => {
  it('round-trips', () => {
    const meta = { id: 'abc123def456', title: 'Midstream: "night"', synopsis: 'Line one\nLine two',
      status: 'first-draft', pov: 'Joss', place: 'The ferry', wordTarget: 1200,
      updated: '2026-12-05T10:00:00.000Z', facts: ['Mara: green eyes'] } as SceneMeta;
    const body = 'First paragraph.\n\nSecond *one*.';
    expect(parseSceneFile(serializeSceneFile(meta, body))).toEqual({ meta, body });
  });
  it('a file with no front matter is a body with default meta', () => {
    const { meta, body } = parseSceneFile('Just text.');
    expect(body).toBe('Just text.');
    expect(meta).toMatchObject({ title: '', status: 'to-write', wordTarget: null, facts: [] });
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
});
