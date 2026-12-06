import { describe, expect, it } from 'vitest';
import { mergeSceneMarks, MARKS_MERGED } from './mergeScene';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import type { SceneMeta } from '../project/types';

const meta = (extra: Partial<SceneMeta> = {}): SceneMeta => ({
  id: 's1',
  title: 'Low water',
  synopsis: '',
  status: 'first-draft',
  pov: '',
  place: '',
  wordTarget: null,
  updated: '2026-12-01T10:00:00.000Z',
  facts: [],
  factsEdited: [],
  ...extra,
});
const file = (m: Partial<SceneMeta>, body = 'The tide went out.') => serializeSceneFile(meta(m), body);

describe('mergeSceneMarks', () => {
  it('joins the labels and keeps complete if either side marked it, when only the marks differ', () => {
    const local = file({ labels: ['rework'], updated: '2026-12-02T10:00:00.000Z' });
    const remote = file({ labels: ['needs-review'], done: true, updated: '2026-12-03T10:00:00.000Z' });
    const r = mergeSceneMarks(local, remote)!;
    expect(r.sentence).toBe(MARKS_MERGED);
    expect(MARKS_MERGED).toBe('A scene’s marks were changed on both devices. Labels from both are kept, and it is complete if either device marked it.');
    const { meta: m, body } = parseSceneFile(r.text);
    expect(body).toBe('The tide went out.');
    expect(m.labels).toEqual(['rework', 'needs-review']);
    expect(m.done).toBe(true);
    expect(m.updated).toBe('2026-12-03T10:00:00.000Z');
    expect(m.title).toBe('Low water');
  });

  it('merges the same way from either side (both devices end with the same marks)', () => {
    const a = file({ labels: ['rework'] });
    const b = file({ labels: ['needs-review', 'rework'], done: true });
    const ab = parseSceneFile(mergeSceneMarks(a, b)!.text).meta;
    const ba = parseSceneFile(mergeSceneMarks(b, a)!.text).meta;
    expect(new Set(ab.labels)).toEqual(new Set(ba.labels));
    expect(ab.done).toBe(ba.done);
  });

  it('merges files that differ only in key order, quoting, spacing and comments besides the marks', () => {
    const local = file({ labels: ['rework'] });
    const remote = [
      '---',
      '# the other device wrote its keys in another order',
      "updated: '2026-12-02T10:00:00.000Z'",
      'title: "Low water"',
      "id: 's1'",
      'status:   first-draft',
      'synopsis: ""',
      "pov: ''",
      'place: ""',
      'wordTarget: ~',
      'facts: [ ]',
      'factsEdited: []',
      'done: true',
      '---',
      'The tide went out.',
    ].join('\n');
    const r = mergeSceneMarks(local, remote);
    expect(r?.sentence).toBe(MARKS_MERGED);
    expect(parseSceneFile(r!.text).meta).toMatchObject({ labels: ['rework'], done: true, updated: '2026-12-02T10:00:00.000Z' });
  });

  it('says nothing when the marks agree and only the time differs', () => {
    const r = mergeSceneMarks(file({ done: true, updated: '2026-12-02T10:00:00.000Z' }), file({ done: true }))!;
    expect(r.sentence).toBeNull();
    expect(parseSceneFile(r.text).meta.updated).toBe('2026-12-02T10:00:00.000Z');
  });

  it('refuses (null) when the text, any other card field, the page kind or an unknown key differs', () => {
    const base = file({ labels: ['rework'] });
    expect(mergeSceneMarks(base, file({ labels: ['x'] }, 'Other words.'))).toBeNull();
    expect(mergeSceneMarks(base, file({ title: 'High water' }))).toBeNull();
    expect(mergeSceneMarks(base, file({ status: 'final' }))).toBeNull();
    expect(mergeSceneMarks(base, file({ facts: ['Ann is 12'] }))).toBeNull();
    expect(mergeSceneMarks(base, file({ page: 'note' }))).toBeNull();
    expect(mergeSceneMarks(base, file({ extra: { mood: 'grey' } }))).toBeNull();
  });

  it('refuses when a value this version cannot read differs: an unknown status, a non-number target, an unknown key', () => {
    const local = file({ labels: ['rework'] });
    // The other device (a newer version) wrote values this version would read as defaults.
    expect(mergeSceneMarks(local, local.replace('status: first-draft', 'status: polished'))).toBeNull();
    expect(mergeSceneMarks(local.replace('status: first-draft', 'status: draft2'), local.replace('status: first-draft', 'status: polished'))).toBeNull();
    expect(mergeSceneMarks(local, local.replace('wordTarget: null', 'wordTarget: lots'))).toBeNull();
    expect(mergeSceneMarks(local, local.replace('factsEdited: []', 'factsEdited: []\nmood: grey'))).toBeNull();
    expect(mergeSceneMarks(local.replace('factsEdited: []', 'factsEdited: []\nmood: blue'), local.replace('factsEdited: []', 'factsEdited: []\nmood: grey'))).toBeNull();
    // The same unknown values on both sides do not stop the merge.
    const same = local.replace('status: first-draft', 'status: polished');
    expect(mergeSceneMarks(same, same.replace('rework', 'needs-review'))).not.toBeNull();
  });

  it('refuses when a side has no scene card, or holds marks this version cannot read', () => {
    expect(mergeSceneMarks(file({}), 'Just words.')).toBeNull();
    expect(mergeSceneMarks(file({}), file({ extra: { labels: 3 } }))).toBeNull();
  });
});
