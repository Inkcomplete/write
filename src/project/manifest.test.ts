import { describe, expect, it } from 'vitest';
import {
  beatsOf,
  cellKey,
  splitCellKey,
  createManifest,
  InvalidProjectError,
  labelColour,
  labelsOf,
  parseManifest,
  serializeManifest,
  STARTER_LABELS,
  UnsupportedVersionError,
  coverOf,
  picturesOf,
} from './manifest';

describe('manifest', () => {
  it('createManifest starts empty at version 1', () =>
    expect(createManifest('The Salt Road', 'novel')).toMatchObject(
      { formatVersion: 1, title: 'The Salt Road', kind: 'novel', binder: [], plotLines: [], cells: {}, beatTemplate: null }));
  it('round-trips with 2-space JSON and trailing newline', () => {
    const m = createManifest('x', 'screenplay');
    const text = serializeManifest(m);
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).toContain('\n  "title"');
    expect(parseManifest(text)).toEqual(m);
  });
  it('refuses a newer format', () =>
    expect(() => parseManifest(JSON.stringify({ ...createManifest('x', 'novel'), formatVersion: 2 })))
      .toThrow(UnsupportedVersionError));
  it('refuses non-project JSON', () => expect(() => parseManifest('{"hello":1}')).toThrow(InvalidProjectError));
  it('refuses text that is not JSON', () => expect(() => parseManifest('nope')).toThrow(InvalidProjectError));

  // A file written by step 3, before beats existed.
  const older = '{\n  "formatVersion": 1,\n  "id": "abcdefabcdef",\n  "title": "Old",\n  "kind": "novel",\n  "binder": [],\n  "plotLines": [],\n  "cells": {},\n  "beatTemplate": null\n}\n';

  it('a file without beats reads as no beats, and is written back byte for byte (the key is not added)', () => {
    const m = parseManifest(older);
    expect(beatsOf(m)).toEqual({});
    expect('beats' in m).toBe(false);
    expect(serializeManifest(m)).toBe(older);
  });

  it('a new book has no beats key until a beat is set', () => {
    expect('beats' in createManifest('x', 'novel')).toBe(false);
  });

  it('reads beats when present', () => {
    const m = parseManifest(older.replace('"beatTemplate": null', '"beatTemplate": "three-acts",\n  "beats": { "s1": "midpoint" }'));
    expect(beatsOf(m)).toEqual({ s1: 'midpoint' });
  });

  it('refuses beats that are not a map of scene ids to beat ids', () => {
    for (const beats of ['[]', 'null', '"x"', '{ "s1": 3 }'])
      expect(() => parseManifest(older.replace('"beatTemplate": null', `"beatTemplate": null,\n  "beats": ${beats}`))).toThrow(InvalidProjectError);
  });

  it('keeps top-level keys written by a newer version, in place, through parse and serialise', () => {
    const newer = older.replace('"binder": [],', '"binder": [],\n  "timeline": {\n    "start": "1890"\n  },');
    expect(serializeManifest(parseManifest(newer))).toBe(newer);
  });

  it('keeps a beat template id this version does not know', () => {
    const text = older.replace('"beatTemplate": null', '"beatTemplate": "snowflake"');
    expect(parseManifest(text).beatTemplate).toBe('snowflake');
    expect(serializeManifest(parseManifest(text))).toBe(text);
  });

  it('cellKey joins a scene id and a plot line id; splitCellKey takes them apart', () => {
    expect(cellKey('s1', 'p1')).toBe('s1:p1');
    expect(splitCellKey('s1:p1')).toEqual({ sceneId: 's1', plotLineId: 'p1' });
    expect(splitCellKey('odd')).toBeNull();
    expect(splitCellKey('a:b:c')).toBeNull();
  });

  describe('labels', () => {
    it('the starters have fixed ids, names and colours', () => {
      expect(STARTER_LABELS).toEqual([
        { id: 'needs-review', title: 'Needs review', colour: 'amber' },
        { id: 'rework', title: 'Rework', colour: 'red' },
        { id: 'sent-for-proofreading', title: 'Sent for proofreading', colour: 'blue' },
      ]);
    });

    it('a new book is created with the three starters', () => {
      expect(createManifest('x', 'novel').labels).toEqual(STARTER_LABELS);
    });

    it('a file without labels shows the starters, has no labels key, and is written back byte for byte', () => {
      const m = parseManifest(older);
      expect(labelsOf(m)).toEqual(STARTER_LABELS);
      expect('labels' in m).toBe(false);
      expect(serializeManifest(m)).toBe(older);
    });

    const withLabels = (labels: unknown) =>
      serializeManifest({ ...JSON.parse(older), labels } as never);

    it('labels and folder marks round trip byte for byte', () => {
      const folder = {
        id: 'f1', type: 'folder', title: 'One', level: 'chapter', children: [],
        labels: ['rework', 'gone-label'], done: true, labelNotes: { rework: 'sent to Anna 3 March' },
      };
      const text = serializeManifest({ ...JSON.parse(older), binder: [folder], labels: [{ id: 'x1', title: 'Mine', colour: 'teal' }] });
      const m = parseManifest(text);
      expect(labelsOf(m)).toEqual([{ id: 'x1', title: 'Mine', colour: 'teal' }]);
      expect(m.binder[0]).toMatchObject({ labels: ['rework', 'gone-label'], done: true, labelNotes: { rework: 'sent to Anna 3 March' } });
      expect(serializeManifest(m)).toBe(text);
    });

    it('an unknown colour reads as grey and stays in the file', () => {
      const text = withLabels([{ id: 'x1', title: 'Mine', colour: 'fuchsia' }]);
      const m = parseManifest(text);
      expect(labelsOf(m)[0]!.colour).toBe('grey');
      expect(labelColour('fuchsia')).toBe('grey');
      expect(labelColour('violet')).toBe('violet');
      expect(serializeManifest(m)).toBe(text);
    });

    it('a label entry that is not readable is left in the file and not shown', () => {
      const text = withLabels([3, { id: 'x1' }, { id: 'x2', title: 'Kept' }]);
      const m = parseManifest(text);
      expect(labelsOf(m)).toEqual([{ id: 'x2', title: 'Kept', colour: 'grey' }]);
      expect(serializeManifest(m)).toBe(text);
    });

    it('refuses labels that are not a list', () => {
      for (const labels of [{}, null, 'x']) expect(() => parseManifest(withLabels(labels))).toThrow(InvalidProjectError);
    });
  });
});

describe('pictures and cover (step 7, preflight F17)', () => {
  const ID = 'abcdefghij12';
  const pic = { id: ID, ext: 'jpg', description: 'A heron', width: 800, height: 600, bytes: 1234 };

  it('a new book has neither key', () => {
    const m = createManifest('x', 'novel');
    expect('pictures' in m).toBe(false);
    expect('cover' in m).toBe(false);
    expect(picturesOf(m)).toEqual([]);
    expect(coverOf(m)).toBeUndefined();
  });

  it('reads the list and the cover', () => {
    const m = parseManifest(JSON.stringify({ ...createManifest('x', 'novel'), pictures: [pic], cover: ID }));
    expect(picturesOf(m)).toEqual([pic]);
    expect(coverOf(m)).toBe(ID);
  });

  it('a malformed value never refuses the book; bad entries are not shown and stay in the file', () => {
    for (const pictures of [42, 'x', { a: 1 }, null]) {
      const text = JSON.stringify({ ...createManifest('x', 'novel'), pictures, cover: 7 });
      const m = parseManifest(text);
      expect(picturesOf(m)).toEqual([]);
      expect(coverOf(m)).toBeUndefined();
      expect(serializeManifest(m)).toBe(serializeManifest(JSON.parse(text)));
    }
    const m = parseManifest(
      JSON.stringify({
        ...createManifest('x', 'novel'),
        pictures: [null, 3, { description: 'no id' }, { id: 5 }, { id: 'IMG_2041' , ext: 'jpg' }, { id: ID, ext: 'webp' }, { id: ID, ext: 'png', description: 9, width: 'w', extra: true }, pic],
      }),
    );
    expect(picturesOf(m)).toEqual([{ id: ID, ext: 'png', description: '', width: 0, height: 0, bytes: 0 }]);
  });
});
