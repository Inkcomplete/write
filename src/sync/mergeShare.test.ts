// Step 11, T1 (plan Task 4; preflight F14, F32): two copies of one share record are merged by rule.
import { describe, expect, it } from 'vitest';
import { mergeShareRecord } from './mergeShare';
import { hasActiveLink, parseShareRecord, serializeShareRecord } from '../share/shareRecord';
import type { ShareRecord } from '../share/types';

const t = (n: number) => `2026-12-05T10:${String(n).padStart(2, '0')}:00.000Z`;

function record(over: Partial<ShareRecord> = {}): ShareRecord {
  return {
    id: 'k3j4h5g6f7d8',
    what: { kind: 'book' },
    title: 'The Crossing',
    where: 'gdocs',
    access: 'view',
    link: 'https://docs.google.com/document/d/fake-doc-1/edit',
    remoteId: 'fake-doc-1',
    permissionId: 'fake-perm-1',
    fileName: 'The Crossing.docx',
    options: { sceneTitles: true, notes: false, paper: 'a4', cover: false },
    sharedAt: t(0),
    updatedAt: t(0),
    linkCreatedAt: t(0),
    accessChangedAt: t(0),
    stoppedAt: null,
    copyDeletedAt: null,
    removedAt: null,
    ...over,
  };
}
const relinked = (at: string): Partial<ShareRecord> => ({ link: 'https://docs.google.com/document/d/fake-doc-2/edit', remoteId: 'fake-doc-2', permissionId: 'fake-perm-2', linkCreatedAt: at, updatedAt: at });

/** Both ways round: the fields the rule decides come out the same whichever side is "this device". */
function both(a: ShareRecord, b: ShareRecord): ShareRecord {
  const [ab, ba] = [mergeShareRecord(a, b), mergeShareRecord(b, a)];
  expect(ba).toEqual(ab);
  return ab;
}

describe('mergeShareRecord', () => {
  it('two copies that say the same merge to that record', () => {
    expect(both(record(), record())).toEqual(record());
    const stopped = record({ stoppedAt: t(5), updatedAt: t(5), extra: { later: 1 } });
    expect(both(stopped, stopped)).toEqual(stopped);
  });

  it('sharedAt is the earlier, updatedAt the later', () => {
    const m = both(record({ sharedAt: t(1), updatedAt: t(3) }), record({ sharedAt: t(2), updatedAt: t(9) }));
    expect([m.sharedAt, m.updatedAt]).toEqual([t(1), t(9)]);
  });

  it('updated on one device and stopped on the other: stopped, with the update’s time', () => {
    const m = both(record({ updatedAt: t(7) }), record({ stoppedAt: t(4), updatedAt: t(4) }));
    expect([m.stoppedAt, m.updatedAt, m.link]).toEqual([t(4), t(7), 'https://docs.google.com/document/d/fake-doc-1/edit']);
    expect(hasActiveLink(m)).toBe(false);
  });

  it('stopped on one device, then made again with a new link on the other (D16): active, with the new link', () => {
    const m = both(record({ stoppedAt: t(4), updatedAt: t(4) }), record(relinked(t(6))));
    expect([m.link, m.remoteId, m.permissionId, m.linkCreatedAt, m.stoppedAt]).toEqual(['https://docs.google.com/document/d/fake-doc-2/edit', 'fake-doc-2', 'fake-perm-2', t(6), null]);
    expect(hasActiveLink(m)).toBe(true);
  });

  it('the link, the copy’s id, the permission and the time the link was made always come from one side', () => {
    const m = both(record({ ...relinked(t(6)), updatedAt: t(6) }), record({ updatedAt: t(9) }));
    expect([m.link, m.remoteId, m.permissionId, m.linkCreatedAt, m.updatedAt]).toEqual(['https://docs.google.com/document/d/fake-doc-2/edit', 'fake-doc-2', 'fake-perm-2', t(6), t(9)]);
    // A copy with no link (OneDrive, shared from OneDrive itself) loses to one with a link, and a link is never mixed with another copy's id.
    const handed = record({ where: 'onedrive', access: null, link: null, permissionId: null, linkCreatedAt: null, accessChangedAt: null, remoteId: 'FAKE1!1', updatedAt: t(9) });
    const linked = record({ where: 'onedrive', link: 'https://1drv.ms/w/s!FakeFakeFake', permissionId: 'fake-perm-9', linkCreatedAt: t(3), remoteId: 'FAKE1!1', updatedAt: t(3) });
    const n = both(handed, linked);
    expect([n.link, n.permissionId, n.linkCreatedAt, n.remoteId]).toEqual(['https://1drv.ms/w/s!FakeFakeFake', 'fake-perm-9', t(3), 'FAKE1!1']);
  });

  it('a stop that came after the newest link stands, however many older stops there were', () => {
    // Stopped at 2, made again at 4, stopped again at 8 on one device; the other still holds the first stop.
    const m = both(record({ ...relinked(t(4)), stoppedAt: t(8), updatedAt: t(8) }), record({ stoppedAt: t(2), updatedAt: t(2) }));
    expect([m.linkCreatedAt, m.stoppedAt]).toEqual([t(4), t(8)]);
    expect(hasActiveLink(m)).toBe(false);
    // Two stops of the same link: the earlier is kept.
    expect(both(record({ stoppedAt: t(8) }), record({ stoppedAt: t(5) })).stoppedAt).toBe(t(5));
  });

  it('the copy’s deletion follows the same rule as the stop', () => {
    expect(both(record({ stoppedAt: t(3), copyDeletedAt: t(4) }), record()).copyDeletedAt).toBe(t(4));
    const m = both(record({ stoppedAt: t(3), copyDeletedAt: t(4) }), record(relinked(t(6))));
    expect([m.stoppedAt, m.copyDeletedAt]).toEqual([null, null]);
  });

  it('F32: removed from the list on one device, made again with a new link on the other: the entry is back, never an active link out of sight', () => {
    const m = both(record({ stoppedAt: t(3), removedAt: t(4), updatedAt: t(4) }), record({ stoppedAt: t(3), ...relinked(t(6)) }));
    expect([m.removedAt, m.stoppedAt, m.linkCreatedAt]).toEqual([null, null, t(6)]);
    expect(hasActiveLink(m)).toBe(true);
    // Removed after the newest link: it stays removed; the earliest removal is kept.
    expect(both(record({ stoppedAt: t(3), removedAt: t(9) }), record({ stoppedAt: t(3) })).removedAt).toBe(t(9));
    expect(both(record({ removedAt: t(9) }), record({ removedAt: t(7) })).removedAt).toBe(t(7));
    // An emailed copy has no link at all: removed stays removed.
    const mail: Partial<ShareRecord> = { where: 'email', access: null, link: null, remoteId: null, permissionId: null, linkCreatedAt: null, accessChangedAt: null };
    expect(both(record({ ...mail, removedAt: t(2) }), record(mail)).removedAt).toBe(t(2));
  });

  it('a stop, a deletion or a removal recorded by a device that had not seen the newest link is about the older link, whatever its clock says', () => {
    // A made a new link at 3 (D16). B, still holding the first link, stopped it, deleted that copy and removed the entry at 5, 6 and 7.
    const stale = record({ stoppedAt: t(5), copyDeletedAt: t(6), removedAt: t(7), updatedAt: t(7) });
    const m = both(stale, record(relinked(t(3))));
    expect([m.remoteId, m.linkCreatedAt, m.stoppedAt, m.copyDeletedAt, m.removedAt, m.updatedAt]).toEqual(['fake-doc-2', t(3), null, null, null, t(7)]);
    expect(hasActiveLink(m)).toBe(true);
    // Once B has the new link and stops that one, the stop stands.
    const stopped = both({ ...m, stoppedAt: t(9), updatedAt: t(9) }, record(relinked(t(3))));
    expect([stopped.stoppedAt, hasActiveLink(stopped)]).toEqual([t(9), false]);
    // A OneDrive copy with no link gets one on A; B, not knowing, removed the entry from its list: it is back.
    const handed: Partial<ShareRecord> = { where: 'onedrive', access: null, link: null, permissionId: null, linkCreatedAt: null, accessChangedAt: null, remoteId: 'FAKE1!1' };
    const linked = both(record({ ...handed, removedAt: t(5), updatedAt: t(5) }), record({ ...handed, link: 'https://1drv.ms/w/s!FakeFakeFake', permissionId: 'fake-perm-9', linkCreatedAt: t(3), updatedAt: t(3) }));
    expect([linked.removedAt, linked.link]).toEqual([null, 'https://1drv.ms/w/s!FakeFakeFake']);
  });

  it('a record that holds a stop older than its own link (it cannot be about that link) loses it', () => {
    const odd = record({ ...relinked(t(6)), stoppedAt: t(2), removedAt: t(3) });
    const m = both(odd, odd);
    expect([m.stoppedAt, m.removedAt]).toEqual([null, null]);
  });

  it('a stop, a deletion or a removal at the very moment the newest link was made does not hide it', () => {
    const m = both(record({ stoppedAt: t(6), removedAt: t(6), copyDeletedAt: t(6) }), record(relinked(t(6))));
    expect([m.stoppedAt, m.copyDeletedAt, m.removedAt]).toEqual([null, null, null]);
  });

  it('access comes from the side that changed it last', () => {
    const m = both(record({ access: 'comment', accessChangedAt: t(5) }), record({ access: 'view', accessChangedAt: t(2), updatedAt: t(9) }));
    expect([m.access, m.accessChangedAt]).toEqual(['comment', t(5)]);
    expect(both(record({ access: 'comment', accessChangedAt: t(5) }), record({ access: 'view', accessChangedAt: null })).access).toBe('comment');
  });

  it('the title, the file name, the choices and what was shared come from the side updated last', () => {
    const newer = record({ title: 'The Crossing, second draft', fileName: 'The Crossing, second draft.docx', options: { sceneTitles: false, notes: true, paper: 'letter', cover: true }, updatedAt: t(9) });
    const m = both(newer, record({ updatedAt: t(3) }));
    expect([m.title, m.fileName, m.options]).toEqual([newer.title, newer.fileName, newer.options]);
  });

  it('times are compared as moments, not as text', () => {
    // 12:03+02:00 is 10:03Z: earlier than 10:05Z, though it sorts after it as text.
    const m = both(record({ stoppedAt: '2026-12-05T12:03:00+02:00' }), record({ stoppedAt: t(5) }));
    expect(m.stoppedAt).toBe('2026-12-05T12:03:00+02:00');
  });

  it('keys this version does not know are kept from both; where both have one, this device’s wins', () => {
    const m = mergeShareRecord(record({ extra: { mine: 1, both: 'this device' } }), record({ extra: { theirs: 2, both: 'other device' } }));
    expect(m.extra).toEqual({ mine: 1, theirs: 2, both: 'this device' });
    expect(mergeShareRecord(record(), record({ extra: { theirs: 2 } })).extra).toEqual({ theirs: 2 });
    expect('extra' in mergeShareRecord(record(), record())).toBe(false);
  });

  it('where nothing decides (the same times on both sides), both devices still choose the same side, and the result is one whole record', () => {
    const one = record({ title: 'One', access: 'comment', link: 'https://docs.google.com/document/d/fake-doc-A/edit', remoteId: 'fake-doc-A' });
    const two = record({ title: 'Two', access: 'view', link: 'https://docs.google.com/document/d/fake-doc-B/edit', remoteId: 'fake-doc-B' });
    const m = both(one, two);
    expect([[one.link, one.remoteId], [two.link, two.remoteId]]).toContainEqual([m.link, m.remoteId]);
    expect(['One', 'Two']).toContain(m.title);
  });

  it('two copies that name different places are not one share’s: the one updated last is taken whole', () => {
    const drive = record({ updatedAt: t(2) });
    const mail = record({ where: 'email', access: null, link: null, remoteId: null, permissionId: null, linkCreatedAt: null, accessChangedAt: null, updatedAt: t(5), extra: { k: 1 } });
    expect(both(drive, mail)).toEqual(mail);
    expect(mergeShareRecord({ ...drive, updatedAt: t(8) }, mail)).toEqual({ ...drive, updatedAt: t(8), extra: { k: 1 } });
  });

  it('changes neither argument', () => {
    const [a, b] = [record({ stoppedAt: t(4), extra: { a: 1 } }), record({ ...relinked(t(6)), extra: { b: 2 } })];
    const [ca, cb] = [structuredClone(a), structuredClone(b)];
    const m = mergeShareRecord(a, b);
    m.options.notes = true;
    expect([a, b]).toEqual([ca, cb]);
  });

  it('merging is settled: merging the result with either side again changes nothing, and it reads back from its file', () => {
    const cases: [ShareRecord, ShareRecord][] = [
      [record({ stoppedAt: t(4), updatedAt: t(4) }), record(relinked(t(6)))],
      [record({ updatedAt: t(7), access: 'comment', accessChangedAt: t(7) }), record({ stoppedAt: t(4), removedAt: t(5), updatedAt: t(5) })],
      [record({ ...relinked(t(4)), stoppedAt: t(8), copyDeletedAt: t(9), updatedAt: t(9) }), record({ stoppedAt: t(2), updatedAt: t(2), extra: { x: [1, 2] } })],
    ];
    for (const [a, b] of cases) {
      const m = mergeShareRecord(a, b);
      expect(mergeShareRecord(m, a)).toEqual(m);
      expect(mergeShareRecord(m, b)).toEqual(m);
      expect(mergeShareRecord(a, m)).toEqual(m);
      expect(mergeShareRecord(b, m)).toEqual(m);
      expect(parseShareRecord(serializeShareRecord(m))).toEqual(m);
    }
  });
});
