import { describe, expect, it } from 'vitest';
import { hasActiveLink, MAX_SHARE_CHARS, parseShareFile, parseShareRecord, serializeShareRecord, timeAfter } from './shareRecord';
import type { ShareRecord } from './types';

const ID = 'k3j4h5g6f7d8';
const T0 = '2026-12-05T10:00:00.000Z';
const T1 = '2026-12-06T11:30:00.000Z';

function record(over: Partial<ShareRecord> = {}): ShareRecord {
  return {
    id: ID,
    what: { kind: 'chapter', chapterId: 'ch4pt3r1d000' },
    title: 'The Crossing - Chapter 3: The Storm',
    where: 'gdocs',
    access: 'view',
    link: 'https://docs.google.com/document/d/fake-doc-id-1/edit?usp=sharing',
    remoteId: 'fake-doc-id-1',
    permissionId: 'anyoneWithLink',
    fileName: 'The Crossing - Chapter 3 The Storm.docx',
    options: { sceneTitles: true, notes: false, paper: 'a4', cover: false },
    sharedAt: T0,
    updatedAt: T0,
    linkCreatedAt: T0,
    accessChangedAt: T0,
    stoppedAt: null,
    copyDeletedAt: null,
    removedAt: null,
    ...over,
  };
}

/** A record's file with its front matter replaced or extended by raw YAML lines. */
function fileWith(lines: string, base: ShareRecord = record()): string {
  const text = serializeShareRecord(base);
  const end = text.indexOf('\n---\n');
  const keys = new Set(lines.split('\n').map((l) => /^([A-Za-z_]+):/.exec(l)?.[1]).filter(Boolean));
  const kept: string[] = [];
  let dropping = false;
  for (const line of text.slice(4, end).split('\n')) {
    const key = /^([A-Za-z_]+):/.exec(line)?.[1];
    if (key) dropping = keys.has(key);
    if (!dropping) kept.push(line);
  }
  return `---\n${kept.join('\n')}\n${lines}\n---\n${text.slice(end + 5)}`;
}

describe('share record file', () => {
  it('round trips every field, as front matter and one plain sentence', () => {
    const r = record();
    const text = serializeShareRecord(r);
    expect(text.startsWith('---\nid: k3j4h5g6f7d8\n')).toBe(true);
    expect(text.endsWith('---\nShared copy of “The Crossing - Chapter 3: The Storm” on Google Docs, made on 5 December 2026.\n')).toBe(true);
    expect(parseShareRecord(text)).toEqual(r);
    expect(serializeShareRecord(parseShareRecord(text)!)).toBe(text);
  });

  it('round trips the whole book, each place, and the times of a stopped, deleted and removed share', () => {
    const variants: ShareRecord[] = [
      record({ what: { kind: 'book' }, title: 'The Crossing', access: 'comment' }),
      record({ where: 'onedrive', link: 'https://1drv.ms/w/s!FakeFakeFake', remoteId: 'FAKE1234!123', permissionId: 'fake-perm-1' }),
      // A OneDrive copy the app could make no link for (F1.3, F3): the copy's id, and no link.
      record({ where: 'onedrive', link: null, permissionId: null, linkCreatedAt: null, accessChangedAt: null, access: null, remoteId: 'FAKE1234!124' }),
      record({ where: 'email', access: null, link: null, remoteId: null, permissionId: null, linkCreatedAt: null, accessChangedAt: null }),
      record({ where: 'device', access: null, link: null, remoteId: null, permissionId: null, linkCreatedAt: null, accessChangedAt: null }),
      record({ updatedAt: T1, stoppedAt: T1, copyDeletedAt: T1, removedAt: T1, options: { sceneTitles: false, notes: true, paper: 'letter', cover: true } }),
    ];
    for (const r of variants) {
      const text = serializeShareRecord(r);
      expect(parseShareRecord(text), text).toEqual(r);
      expect(serializeShareRecord(parseShareRecord(text)!)).toBe(text);
    }
    expect(serializeShareRecord(variants[1]!)).toContain('on OneDrive, made on 5 December 2026.');
    expect(serializeShareRecord(variants[3]!)).toContain('as a Word file, made on 5 December 2026.');
    expect(serializeShareRecord(variants[4]!)).toContain('as a Word file, made on 5 December 2026.');
  });

  it('keeps keys this version does not know, and writes them back after its own', () => {
    const text = fileWith('expires: 2027-01-01T00:00:00.000Z\nreaders:\n  - one\n  - two');
    const r = parseShareRecord(text)!;
    expect(r.extra).toEqual({ expires: '2027-01-01T00:00:00.000Z', readers: ['one', 'two'] });
    const again = serializeShareRecord({ ...r, stoppedAt: T1 });
    expect(again).toContain('expires: 2027-01-01T00:00:00.000Z');
    expect(again).toContain('readers:\n  - one\n  - two');
    expect(parseShareRecord(again)).toEqual({ ...r, stoppedAt: T1 });
    // A known key hidden in `extra` never shadows the record's own.
    expect(parseShareRecord(serializeShareRecord({ ...record(), extra: { link: 'https://example.com/', note: 'x' } }))).toEqual({ ...record(), extra: { note: 'x' } });
  });

  it('review I2: unknown keys are written in one order, whatever order the record holds them in', () => {
    const a = serializeShareRecord({ ...record(), extra: { password: 'x', expiresAt: 'y', b: 1 } });
    const b = serializeShareRecord({ ...record(), extra: { b: 1, expiresAt: 'y', password: 'x' } });
    expect(a).toBe(b);
    expect(a.indexOf('\nb: 1')).toBeLessThan(a.indexOf('\nexpiresAt:'));
    expect(a.indexOf('\nexpiresAt:')).toBeLessThan(a.indexOf('\npassword:'));
    expect(a.indexOf('\nremovedAt:')).toBeLessThan(a.indexOf('\nb: 1'));
  });

  it('timeAfter gives now, or just after the latest time the record holds when a clock elsewhere ran ahead', () => {
    const now = new Date('2026-12-05T10:05:00.000Z');
    expect(timeAfter(null, now)).toBe('2026-12-05T10:05:00.000Z');
    expect(timeAfter(record(), now)).toBe('2026-12-05T10:05:00.000Z');
    expect(timeAfter(record({ linkCreatedAt: '2026-12-05T10:15:00.000Z' }), now)).toBe('2026-12-05T10:15:00.001Z');
    expect(timeAfter(record({ stoppedAt: '2026-12-05T12:20:00+02:00' }), now)).toBe('2026-12-05T10:20:00.001Z');
  });

  it('the sentence is made from the record alone: whatever a file says under its front matter is not read', () => {
    const text = serializeShareRecord(record());
    const other = text.slice(0, text.lastIndexOf('---\n') + 4) + 'Something else entirely.\nlink: https://example.com/\n';
    expect(parseShareRecord(other)).toEqual(record());
    // A title with a line break stays one sentence on one line.
    const odd = serializeShareRecord(record({ title: 'Two\nlines' }));
    expect(odd.endsWith('---\nShared copy of “Two lines” on Google Docs, made on 5 December 2026.\n')).toBe(true);
    expect(parseShareRecord(odd)!.title).toBe('Two\nlines');
  });

  it('never throws, and reads none of these as a record', () => {
    const bad: string[] = [
      '',
      'Just some words.',
      '---\n---\n',
      '---\n- a\n- b\n---\n',
      '---\nid: [unclosed\n---\n',
      fileWith('id: K3J4H5G6F7D8'),
      fileWith('id: short'),
      fileWith('id: 123456789012345'),
      fileWith('id: 12'),
      fileWith('where: dropbox'),
      fileWith('where: null'),
      fileWith('what: chapter'),
      fileWith('what:\n  kind: chapter'),
      fileWith('what:\n  kind: chapter\n  chapterId: 7'),
      fileWith('what:\n  kind: scene\n  chapterId: abc'),
      fileWith('title: 7'),
      fileWith('title:\n  - a'),
      fileWith('fileName: null'),
      fileWith('sharedAt: yesterday'),
      fileWith('sharedAt: 2026-02-30T10:00:00.000Z'),
      fileWith('sharedAt: null'),
      fileWith('updatedAt: 12'),
      `${serializeShareRecord(record())}${'x'.repeat(MAX_SHARE_CHARS)}`,
    ];
    for (const text of bad) {
      expect(() => parseShareRecord(text)).not.toThrow();
      expect(parseShareRecord(text), JSON.stringify(text.slice(0, 80))).toBeNull();
    }
    for (const junk of [null, undefined, 7, {}, []]) expect(parseShareRecord(junk as unknown as string)).toBeNull();
  });

  it('F8: a link is kept only as https on a host its place can have made; anything else reads as no link', () => {
    const linkOf = (where: string, link: string) => parseShareRecord(fileWith(`where: ${where}\nlink: ${JSON.stringify(link)}`))?.link;
    for (const ok of ['https://docs.google.com/document/d/fake-doc-id-1/edit', 'https://drive.google.com/file/d/fake-doc-id-1/view']) expect(linkOf('gdocs', ok), ok).toBe(ok);
    for (const ok of ['https://1drv.ms/w/s!FakeFakeFake', 'https://onedrive.live.com/redir?resid=FAKE1234!123', 'https://example-my.sharepoint.com/:w:/g/personal/fake/fake']) {
      expect(linkOf('onedrive', ok), ok).toBe(ok);
    }
    const refused = [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)//https://docs.google.com/',
      ' javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'http://docs.google.com/document/d/fake-doc-id-1/edit',
      'https://evil.example.com/docs.google.com/document',
      'https://docs.google.com.evil.example.com/document',
      'https://docs.google.com@evil.example.com/document',
      'https://evil.example.com\\@docs.google.com/document',
      'https://user:pass@docs.google.com/document',
      'https://docs.google.com:8443/document',
      'https://xdocs.google.com/document',
      'https://sharepoint.com/x',
      'https://evilsharepoint.com/x',
      'https://1drv.ms.evil.example.com/x',
      '//docs.google.com/document',
      'docs.google.com/document',
      'ftp://docs.google.com/x',
      '',
      'not a link',
    ];
    for (const where of ['gdocs', 'onedrive']) for (const link of refused) expect(linkOf(where, link), `${where} ${link}`).toBeNull();
    // Each place takes only its own hosts.
    expect(linkOf('gdocs', 'https://1drv.ms/w/s!FakeFakeFake')).toBeNull();
    expect(linkOf('onedrive', 'https://docs.google.com/document/d/fake-doc-id-1/edit')).toBeNull();
    // A link that is not text.
    for (const raw of ['link: 7', 'link:\n  - https://docs.google.com/x', 'link:\n  href: https://docs.google.com/x']) expect(parseShareRecord(fileWith(raw))?.link).toBeNull();
    // The record is still read: only the link is dropped.
    expect(parseShareRecord(fileWith('link: "javascript:alert(1)"'))).toEqual(record({ link: null }));
    // What is kept is the address as the browser reads it.
    expect(linkOf('gdocs', 'HTTPS://Docs.Google.com/document/d/fake-doc-id-1/edit')).toBe('https://docs.google.com/document/d/fake-doc-id-1/edit');
  });

  it('F8: the copy’s id and the link’s id are kept only in the allowed pattern', () => {
    const ids = (remoteId: string, permissionId = 'anyoneWithLink') => {
      const r = parseShareRecord(fileWith(`remoteId: ${JSON.stringify(remoteId)}\npermissionId: ${JSON.stringify(permissionId)}`));
      return r && [r.remoteId, r.permissionId];
    };
    expect(ids('fake-doc-id_1.x', 'FAKE1234!123')).toEqual(['fake-doc-id_1.x', 'FAKE1234!123']);
    for (const bad of ['', 'a/b', '../x', 'a?b=c', 'a#b', 'a b', 'a%2Fb', 'a\nb', 'é', 'a'.repeat(201), 'a:b', "a'b"]) {
      expect(ids(bad), bad).toEqual([null, 'anyoneWithLink']);
      expect(ids('fake-doc-id-1', bad), bad).toEqual(['fake-doc-id-1', null]);
    }
    expect(ids('a'.repeat(200))).toEqual(['a'.repeat(200), 'anyoneWithLink']);
    expect(parseShareRecord(fileWith('remoteId: 12345'))?.remoteId).toBeNull();
    expect(parseShareRecord(fileWith('permissionId:\n  - x'))?.permissionId).toBeNull();
  });

  it('a share by email or from this device has no link, no ids and no access, whatever the file says', () => {
    for (const where of ['email', 'device']) {
      const r = parseShareRecord(fileWith(`where: ${where}`))!;
      expect([r.where, r.link, r.remoteId, r.permissionId, r.access, r.linkCreatedAt, r.accessChangedAt]).toEqual([where, null, null, null, null, null, null]);
    }
    // OneDrive links are view only.
    expect(parseShareRecord(fileWith('where: onedrive\nlink: null\naccess: comment'))!.access).toBeNull();
  });

  it('what is optional and unreadable falls back to the careful value: no notes, no cover, no access, no time', () => {
    const r = parseShareRecord(fileWith('options: yes\naccess: edit\nstoppedAt: soon\ncopyDeletedAt: 7\nremovedAt: 2026-13-01T00:00:00Z\naccessChangedAt: []\nlinkCreatedAt: ""'))!;
    expect(r.options).toEqual({ sceneTitles: false, notes: false, paper: 'a4', cover: false });
    expect([r.access, r.stoppedAt, r.copyDeletedAt, r.removedAt, r.accessChangedAt, r.linkCreatedAt]).toEqual([null, null, null, null, null, null]);
    const o = parseShareRecord(fileWith('options:\n  sceneTitles: "true"\n  notes: 1\n  paper: legal\n  cover: yes please'))!;
    expect(o.options).toEqual({ sceneTitles: false, notes: false, paper: 'a4', cover: false });
    // A record written before `cover` existed reads as no cover.
    expect(parseShareRecord(fileWith('options:\n  sceneTitles: true\n  notes: true\n  paper: letter'))!.options).toEqual({ sceneTitles: true, notes: true, paper: 'letter', cover: false });
  });

  it('parseShareFile reads a record only at its own path', () => {
    const text = serializeShareRecord(record());
    expect(parseShareFile(`shares/${ID}.md`, text)).toEqual(record());
    expect(parseShareFile('shares/zz9yy8xx7ww6.md', text)).toBeNull();
    expect(parseShareFile(`notes/${ID}.md`, text)).toBeNull();
    expect(parseShareFile(`shares/${ID}.md`, 'not a record')).toBeNull();
  });

  it('hasActiveLink: a link was made, and neither stopped nor its copy deleted since', () => {
    expect(hasActiveLink(record())).toBe(true);
    expect(hasActiveLink(record({ stoppedAt: T1 }))).toBe(false);
    expect(hasActiveLink(record({ copyDeletedAt: T1 }))).toBe(false);
    expect(hasActiveLink(record({ where: 'email', access: null, link: null, remoteId: null, permissionId: null, linkCreatedAt: null }))).toBe(false);
    expect(hasActiveLink(record({ where: 'onedrive', link: null, permissionId: null, linkCreatedAt: null }))).toBe(false);
    // A link the record cannot show (refused by the rules above) may still work: it counts.
    expect(hasActiveLink(record({ link: null }))).toBe(true);
    // Removing an entry from the list does not stop its link.
    expect(hasActiveLink(record({ removedAt: T1 }))).toBe(true);
  });
});
