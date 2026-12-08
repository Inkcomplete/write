// Step 9, T1 (preflight F14, G7): a novel's details merge per key. The last block has one device on
// the build before this step, which keeps `details` whole (./testing/mergeManifestBeforeDetails.ts).
import { describe, expect, it } from 'vitest';
import type { Manifest } from '../project/types';
import { DETAIL_KEYS, detailsOf, type DetailKey } from '../project/details';
import { parseManifest, serializeManifest } from '../project/manifest';
import { mergeManifest } from './mergeManifest';
import { mergeManifest as mergeBefore } from './testing/mergeManifestBeforeDetails';

const book = (details?: unknown, extra: Partial<Manifest> = {}): Manifest => ({
  formatVersion: 1,
  id: 'book00000001',
  title: 'My Book',
  kind: 'novel',
  binder: [],
  plotLines: [],
  cells: {},
  beatTemplate: null,
  ...extra,
  ...(details === undefined ? {} : { details }),
});

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.values(o).forEach(deepFreeze);
    Object.freeze(o);
  }
  return o;
}

const merge = (base: Manifest | null, local: Manifest, remote: Manifest) =>
  mergeManifest(base && deepFreeze(base), deepFreeze(local), deepFreeze(remote));

const differs = (field: string) => `The book’s ${field} differs on the other device. This device’s is kept.`;
const removedHere = (field: string) => `The book’s ${field} was removed on this device and changed on the other. The other device’s is kept.`;

const FIELD: Record<DetailKey, string> = {
  subtitle: 'subtitle',
  author: 'author',
  language: 'language',
  copyright: 'copyright notice',
  dedication: 'dedication',
  aboutAuthor: '“About the author” text',
  aboutHeading: '“About the author” heading',
  publisher: 'publisher',
  isbn: 'ISBN',
};

describe('book details', () => {
  it('a book with no details on either device gains no key, with or without a base', () => {
    for (const base of [book(), null]) {
      const r = merge(base, book(), book());
      expect(Object.hasOwn(r.merged, 'details')).toBe(false);
      expect(r.clashes).toEqual([]);
      expect(serializeManifest(r.merged)).toBe(serializeManifest(book()));
    }
  });

  it('details filled in on one device land on the other, with or without a base', () => {
    const filled = book({ author: 'Mara Quill', language: 'en-GB' });
    for (const base of [book(), null]) {
      expect(merge(base, book(), filled)).toEqual({ merged: filled, clashes: [] });
      expect(merge(base, filled, book())).toEqual({ merged: filled, clashes: [] });
    }
  });

  it('different details changed on the two devices are both kept, and nothing is said', () => {
    const base = book({ author: 'Mara Quill', subtitle: 'A novel' });
    const local = book({ author: 'Mara Quill', subtitle: 'A sea story' });
    const remote = book({ author: 'M. Quill', subtitle: 'A novel', isbn: '9780306406157' });
    const r = merge(base, local, remote);
    expect(r.clashes).toEqual([]);
    expect(r.merged.details).toEqual({ author: 'M. Quill', subtitle: 'A sea story', isbn: '9780306406157' });
    // and the same from the other device's side
    expect(merge(base, remote, local).merged.details).toEqual(r.merged.details);
  });

  it('a detail removed on one device goes; the last one takes the key with it', () => {
    const base = book({ author: 'Mara Quill', publisher: 'Salt Press' });
    const r = merge(base, book({ author: 'Mara Quill' }), base);
    expect(r).toEqual({ merged: book({ author: 'Mara Quill' }), clashes: [] });
    expect(merge(base, base, book({ author: 'Mara Quill' }))).toEqual(r);

    const one = book({ author: 'Mara Quill' });
    for (const [l, rm] of [[book(), one], [one, book()]] as const) {
      const gone = merge(one, l, rm);
      expect(Object.hasOwn(gone.merged, 'details')).toBe(false);
      expect(gone.clashes).toEqual([]);
    }
  });

  it('a detail removed on one device and another filled in on the other: both land', () => {
    const base = book({ author: 'Mara Quill' });
    const r = merge(base, book(), book({ author: 'Mara Quill', publisher: 'Salt Press' }));
    expect(r).toEqual({ merged: book({ publisher: 'Salt Press' }), clashes: [] });
  });

  it.each(DETAIL_KEYS)('%s changed on both devices: this device’s is kept and the sentence names it', (key) => {
    const base = book({ [key]: 'en' });
    const r = merge(base, book({ [key]: 'sv' }), book({ [key]: 'da' }));
    expect(r.merged.details).toEqual({ [key]: 'sv' });
    expect(r.clashes).toEqual([differs(FIELD[key])]);
  });

  it.each(DETAIL_KEYS)('%s removed here and changed there: the other device’s is kept and the sentence says so', (key) => {
    const base = book({ [key]: 'en' });
    const r = merge(base, book(), book({ [key]: 'da' }));
    expect(r.merged.details).toEqual({ [key]: 'da' });
    expect(r.clashes).toEqual([removedHere(FIELD[key])]);
  });

  it('a detail changed here and removed there: this device’s is kept, with the sentence', () => {
    const r = merge(book({ author: 'Mara Quill' }), book({ author: 'M. Quill' }), book());
    expect(r.merged.details).toEqual({ author: 'M. Quill' });
    expect(r.clashes).toEqual([differs('author')]);
  });

  it('two devices that each filled in the same detail differently, with no start in common or none that had it', () => {
    for (const base of [null, book(), book({ subtitle: 'A novel' })]) {
      const r = merge(base, book({ author: 'Mara Quill', dedication: 'For Ida' }), book({ author: 'M. Quill', publisher: 'Salt Press' }));
      expect(r.merged.details).toEqual({ author: 'Mara Quill', dedication: 'For Ida', publisher: 'Salt Press' });
      expect(r.clashes).toEqual([differs('author')]);
    }
  });

  it('the same change on both devices is no clash', () => {
    const r = merge(book({ author: 'Mara Quill' }), book({ author: 'M. Quill' }), book({ author: 'M. Quill' }));
    expect(r).toEqual({ merged: book({ author: 'M. Quill' }), clashes: [] });
  });

  it('several clashes say one sentence each, and never lose a value without one', () => {
    const base = book({ author: 'A', subtitle: 'S', isbn: '1' });
    const r = merge(base, book({ author: 'B', subtitle: 'T', isbn: '1' }), book({ author: 'C', subtitle: 'U', isbn: '2' }));
    expect(r.merged.details).toEqual({ author: 'B', subtitle: 'T', isbn: '2' });
    expect(r.clashes).toEqual([differs('author'), differs('subtitle')]);
  });

  it('keeps this device’s order of keys, then the other device’s new ones', () => {
    const local = book({ publisher: 'Salt Press', author: 'Mara Quill' });
    const remote = book({ author: 'Mara Quill', isbn: '9780306406157', publisher: 'Salt Press' });
    expect(Object.keys(merge(local, local, remote).merged.details as object)).toEqual(['publisher', 'author', 'isbn']);
  });

  it('`details` stays where this device’s file has it', () => {
    const local = { ...book({ author: 'Mara Quill' }), cover: 'abcdefabcdef' } as Manifest;
    const remote = { ...book({ author: 'Mara Quill', isbn: '1' }), cover: 'abcdefabcdef' } as Manifest;
    expect(Object.keys(merge(local, local, remote).merged)).toEqual(Object.keys(local));
    expect(Object.keys(merge(book(), book(), book({ isbn: '1' })).merged).at(-1)).toBe('details');
  });

  it('a key inside details that this version does not know merges as one value, and is never dropped', () => {
    const base = book({ author: 'Mara Quill', series: { name: 'Salt', volume: 1 } });
    const local = book({ author: 'M. Quill', series: { name: 'Salt', volume: 1 } });
    const remote = book({ author: 'Mara Quill', series: { name: 'Salt', volume: 2 }, imprint: 'Brine' });
    const r = merge(base, local, remote);
    expect(r).toEqual({ merged: book({ author: 'M. Quill', series: { name: 'Salt', volume: 2 }, imprint: 'Brine' }), clashes: [] });

    // changed on both: this device's is kept, as for an unknown key of the file, with no sentence
    const both = merge(base, book({ author: 'Mara Quill', series: { name: 'Brine' } }), remote);
    expect(both.merged.details).toEqual({ author: 'Mara Quill', series: { name: 'Brine' }, imprint: 'Brine' });
    expect(both.clashes).toEqual([]);
  });

  it('a value of a known key that is not text is merged as it is, not read', () => {
    const r = merge(book({ author: 7 }), book({ author: 7 }), book({ author: 7, subtitle: 'A novel' }));
    expect(r).toEqual({ merged: book({ author: 7, subtitle: 'A novel' }), clashes: [] });
  });

  it.each([7, 'text', ['a'], null])('details that are not an object on a device (%j) merge as one value, as before this step', (odd) => {
    const filled = book({ author: 'Mara Quill' });
    // changed on one side only: it lands
    expect(merge(book(odd), book(odd), filled)).toEqual({ merged: filled, clashes: [] });
    expect(merge(filled, book(odd), filled)).toEqual({ merged: book(odd), clashes: [] });
    // changed on both: this device's whole value is kept
    expect(merge(book(), book(odd), filled).merged.details).toEqual(odd);
    expect(merge(book(), filled, book(odd)).merged.details).toEqual({ author: 'Mara Quill' });
    // and what it gives is what the build before this step gave
    for (const [b, l, r] of [[book(odd), book(odd), filled], [filled, book(odd), filled], [book(), book(odd), filled], [book(), filled, book(odd)], [null, book(odd), filled]] as const) {
      expect(merge(b, l, r).merged).toEqual(mergeBefore(b, l, r).merged);
    }
  });

  it('the rest of the book merges as it did: a title changed there and a detail changed here', () => {
    const base = book({ author: 'Mara Quill' });
    const r = merge(base, book({ author: 'M. Quill' }), book({ author: 'Mara Quill' }, { title: 'The Salt Road' }));
    expect(r).toEqual({ merged: book({ author: 'M. Quill' }, { title: 'The Salt Road' }), clashes: [] });
  });

  it('inputs are not changed, and the merged details are a new object', () => {
    const local = book({ author: 'Mara Quill' });
    const r = merge(local, local, book({ author: 'Mara Quill', isbn: '1' }));
    expect(local.details).toEqual({ author: 'Mara Quill' });
    expect(r.merged.details).not.toBe(local.details);
  });
});

describe('a screenplay', () => {
  const script = (extra: Record<string, unknown> = {}): Manifest => ({ ...book(), kind: 'screenplay', formatVersion: 2, ...extra }) as Manifest;

  it('its author merges as before and gains no details', () => {
    const r = merge(script({ author: 'A' }), script({ author: 'B' }), script({ author: 'C' }));
    expect(r.merged).toEqual(script({ author: 'B' }));
    expect(r.clashes).toEqual(['The author’s name differs on the other device. This device’s is kept.']);
    expect(mergeBefore(script({ author: 'A' }), script({ author: 'B' }), script({ author: 'C' }))).toEqual(r);
  });

  it('a hand-written `details` in a screenplay is one value, as before this step: never merged per key', () => {
    const [b, l, r] = [script({ details: { author: 'A', subtitle: 'S' } }), script({ details: { author: 'B', subtitle: 'S' } }), script({ details: { author: 'A', subtitle: 'T' } })];
    const res = merge(b, l, r);
    expect(res).toEqual({ merged: l, clashes: [] });
    expect(mergeBefore(b, l, r)).toEqual(res);
  });
});

// Preflight G7: a device that has not reloaded since this step. Its merge does not know `details`.
describe('a device on the build before book details', () => {
  const filled = book({ author: 'Mara Quill', language: 'en-GB', copyright: '© 2026 Mara Quill.\nAll rights reserved.' });

  it('reads a file with details, and writes it back byte for byte', () => {
    // parseManifest and serializeManifest have not changed in this step: the older build's are these.
    const text = serializeManifest(filled);
    expect(serializeManifest(parseManifest(text))).toBe(text);
  });

  it('keeps details it has when the other device changed something else', () => {
    const remote = book(filled.details, { title: 'The Salt Road' });
    expect(mergeBefore(filled, filled, remote)).toEqual({ merged: remote, clashes: [] });
    expect(mergeBefore(null, filled, remote).merged.details).toEqual(filled.details);
  });

  it('takes details filled in or changed on the newer device, and their removal', () => {
    expect(mergeBefore(book(), book(), filled)).toEqual({ merged: filled, clashes: [] });
    expect(mergeBefore(null, book(), filled)).toEqual({ merged: filled, clashes: [] });
    const changed = book({ ...(filled.details as object), author: 'M. Quill' });
    expect(mergeBefore(filled, filled, changed)).toEqual({ merged: changed, clashes: [] });
    expect(Object.hasOwn(mergeBefore(filled, filled, book()).merged, 'details')).toBe(false);
  });

  it('keeps them through its own edit of the book while the newer device changes one', () => {
    // The older device renamed the book; the newer one changed the author.
    const older = book(filled.details, { title: 'The Salt Road' });
    const newer = book({ ...(filled.details as object), author: 'M. Quill' });
    const onOlder = mergeBefore(filled, older, newer);
    const onNewer = merge(filled, newer, older);
    expect(onOlder.merged).toEqual(onNewer.merged);
    expect(detailsOf(onOlder.merged)).toEqual({ ...(filled.details as object), author: 'M. Quill' });
    expect(onOlder.merged.title).toBe('The Salt Road');
  });

  it('known limit (G7): when both hold different changes to details, the older device keeps its own set whole and says nothing; the newer one merges per key, and can lose its own change for good', () => {
    // Details can only differ on the older device by coming from a third, newer one: here it synced that one's publisher.
    const base = book({ author: 'Mara Quill' });
    const older = book({ author: 'Mara Quill', publisher: 'Salt Press' });
    const newer = book({ author: 'Mara Quill', isbn: '9780306406157' });
    const onOlder = mergeBefore(base, older, newer);
    expect(onOlder).toEqual({ merged: older, clashes: [] });
    // The newer device, merging the same pair, keeps both.
    const onNewer = merge(base, newer, older);
    expect(onNewer.merged.details).toEqual({ author: 'Mara Quill', isbn: '9780306406157', publisher: 'Salt Press' });
    expect(onNewer.clashes).toEqual([]);
    // The true cost (T1 review m1): in the other order of syncing, the newer device pushed its own
    // change first and the older device's whole-value result landed on top of it. The newer device
    // then reads its ISBN as removed by the other side: it is gone from every device, with no sentence.
    const afterOlderPushed = merge(newer, newer, onOlder.merged);
    expect(afterOlderPushed.merged.details).toEqual({ author: 'Mara Quill', publisher: 'Salt Press' });
    expect(afterOlderPushed.clashes).toEqual([]);
  });
});
