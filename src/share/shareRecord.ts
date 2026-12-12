// The share record's file (step 11, plan D12; preflight F3, F8): YAML front matter, then one plain
// sentence for anyone reading the folder. A record reaches a device by sync, from a zip or by a
// hand edit in the storage, so it is input, not truth: parseShareRecord is its only reader, never
// throws, and lets no link or id through that the app could not have written (F8). The sentence is
// made from the record each time it is written and is never read.
//
// The file carries no format version, and devices running an older build keep merging and writing
// the records they hold. So every later build keeps to these rules (T1 review, Minor 2 and 3):
// - It only adds keys. A key in KNOWN_KEYS keeps its name, its type and its meaning for ever.
// - It adds no value to `where` or to `what.kind`, widens no pattern (the record's id, the copy's
//   and the permission's id, the hosts of a link, the form of a time) and writes no file longer
//   than MAX_SHARE_CHARS: an older build reads such a record as no record at all, shows nothing
//   of it, and writes its own older copy over it.
// - A key it adds must be safe to hold an older value for a while and must move one way only,
//   like the times here. An older build keeps a key it does not know as it first read it (`extra`),
//   merges it with its own copy winning, and writes that back whenever it has a change of its own;
//   a value that may go back and forth (a flag switched off again) cannot be carried by such a key.
// - Keys it adds are written after the known ones in the order of their names (serializeShareRecord),
//   so two builds never write one record in two ways.
import { parse, stringify } from 'yaml';
import { isAppId } from '../project/ids';
import { shareIdOf } from '../project/paths';
import { FRONT_MATTER } from '../project/sceneFile';
import type { ShareOptions, ShareRecord, ShareWhere } from './types';

/**
 * No record is read past this many characters: one is well under a thousand. A larger file is not
 * a record this app wrote, and is not parsed whenever a screen or a sync pass asks.
 */
export const MAX_SHARE_CHARS = 20_000;

/** The front-matter keys this version knows, in the order they are written. */
const KNOWN_KEYS = [
  'id', 'what', 'title', 'where', 'access', 'link', 'remoteId', 'permissionId', 'fileName', 'options',
  'sharedAt', 'updatedAt', 'linkCreatedAt', 'accessChangedAt', 'stoppedAt', 'copyDeletedAt', 'removedAt',
] as const;
const isKnown = (key: string): boolean => (KNOWN_KEYS as readonly string[]).includes(key);

const WHERE: readonly ShareWhere[] = ['gdocs', 'onedrive', 'email', 'device'];

/** F8: an id of a copy or of a permission, as Google and Microsoft write them. Anything else is not put in a request. */
const REMOTE_ID_RE = /^[A-Za-z0-9!_.-]{1,200}$/;

/** An ISO 8601 date and time with seconds optional, fraction optional and a zone (Z or ±hh:mm). */
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

const isMapping = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A real moment written as ISO_RE (no 30 February, no hour 24), or null. */
export function timeOf(v: unknown): string | null {
  if (typeof v !== 'string' || !ISO_RE.test(v)) return null;
  const [y, mo, d, h, mi] = [0, 5, 8, 11, 14].map((i) => Number(v.slice(i, i + (i === 0 ? 4 : 2))));
  const days = new Date(Date.UTC(y!, mo!, 0)).getUTCDate();
  const seconds = v[16] === ':' ? Number(v.slice(17, 19)) : 0;
  if (!(mo! >= 1 && mo! <= 12 && d! >= 1 && d! <= days && h! < 24 && mi! < 60 && seconds < 60)) return null;
  return Number.isFinite(Date.parse(v)) ? v : null;
}

/**
 * F8: the link as the browser reads it, when it is plain https (no name or password, no port) on
 * a host this place can have made; otherwise null. Google: docs.google.com, drive.google.com.
 * OneDrive: 1drv.ms, onedrive.live.com, or a host under sharepoint.com.
 */
export function linkOf(where: ShareWhere, v: unknown): string | null {
  if (typeof v !== 'string' || v === '' || v.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
  const host = url.hostname;
  const allowed =
    where === 'gdocs'
      ? host === 'docs.google.com' || host === 'drive.google.com'
      : where === 'onedrive'
        ? host === '1drv.ms' || host === 'onedrive.live.com' || host.endsWith('.sharepoint.com')
        : false;
  return allowed ? url.href : null;
}

const remoteIdOf = (v: unknown): string | null => (typeof v === 'string' && REMOTE_ID_RE.test(v) ? v : null);

/** The choices of a copy. Whatever cannot be read is the careful value: no scene titles, no notes, no cover, A4. */
function optionsOf(v: unknown): ShareOptions {
  const o = isMapping(v) ? v : {};
  return { sceneTitles: o.sceneTitles === true, notes: o.notes === true, paper: o.paper === 'letter' ? 'letter' : 'a4', cover: o.cover === true };
}

function whatOf(v: unknown): ShareRecord['what'] | null {
  if (!isMapping(v)) return null;
  if (v.kind === 'book') return { kind: 'book' };
  if (v.kind === 'chapter' && typeof v.chapterId === 'string' && v.chapterId !== '' && v.chapterId.length <= 200) return { kind: 'chapter', chapterId: v.chapterId };
  return null;
}

/**
 * The record in `text`, or null when it is not one: too large, no front matter, or without a
 * usable id (12 characters a-z, 0-9), `what`, title, file name, place, `sharedAt` or `updatedAt`.
 * Never throws. The rest is read with care (F8): a link is kept only as https on a host its place
 * can have made, the two ids only in the allowed pattern, and each becomes null otherwise; a copy
 * with no link of its own (email, device) has none of them whatever the file says; an access, a
 * choice or a time that cannot be read is null or the careful default. Keys this version does not
 * know are kept in `extra`.
 */
export function parseShareRecord(text: string): ShareRecord | null {
  try {
    if (typeof text !== 'string' || text.length > MAX_SHARE_CHARS) return null;
    const m = FRONT_MATTER.exec(text);
    if (!m) return null;
    const d: unknown = parse(m[1] ?? '', { logLevel: 'silent' });
    if (!isMapping(d)) return null;
    const what = whatOf(d.what);
    const where = WHERE.find((w) => w === d.where);
    const [sharedAt, updatedAt] = [timeOf(d.sharedAt), timeOf(d.updatedAt)];
    if (typeof d.id !== 'string' || !isAppId(d.id) || !what || !where || typeof d.title !== 'string' || typeof d.fileName !== 'string' || !sharedAt || !updatedAt) return null;
    const linked = where === 'gdocs' || where === 'onedrive';
    const record: ShareRecord = {
      id: d.id,
      what,
      title: d.title,
      where,
      access: !linked ? null : d.access === 'view' ? 'view' : d.access === 'comment' && where === 'gdocs' ? 'comment' : null,
      link: linkOf(where, d.link),
      remoteId: linked ? remoteIdOf(d.remoteId) : null,
      permissionId: linked ? remoteIdOf(d.permissionId) : null,
      fileName: d.fileName,
      options: optionsOf(d.options),
      sharedAt,
      updatedAt,
      linkCreatedAt: linked ? timeOf(d.linkCreatedAt) : null,
      accessChangedAt: linked ? timeOf(d.accessChangedAt) : null,
      stoppedAt: timeOf(d.stoppedAt),
      copyDeletedAt: timeOf(d.copyDeletedAt),
      removedAt: timeOf(d.removedAt),
    };
    const extra = Object.entries(d).filter(([k]) => !isKnown(k) && k !== '__proto__');
    if (extra.length) record.extra = Object.fromEntries(extra);
    return record;
  } catch {
    return null;
  }
}

/** The record in the file at `path`, or null: also when the record names another id than its file does. */
export function parseShareFile(path: string, text: string): ShareRecord | null {
  const id = shareIdOf(path);
  if (id === null) return null;
  const record = parseShareRecord(text);
  return record?.id === id ? record : null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The one sentence under the front matter, from the record alone (the day is UTC's, so every device writes the same file). */
function sentenceOf(r: ShareRecord): string {
  const at = new Date(r.sharedAt);
  const day = Number.isFinite(at.getTime()) ? `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}` : 'an unknown day';
  const place = r.where === 'gdocs' ? 'on Google Docs' : r.where === 'onedrive' ? 'on OneDrive' : 'as a Word file';
  return `Shared copy of “${r.title.replace(/\s+/g, ' ').trim()}” ${place}, made on ${day}.`;
}

/**
 * The file for a record: its known keys in their fixed order, then the keys it does not know in
 * the order of their names, then the sentence. One record is one text, whichever device writes it
 * and in whatever order it first read those keys: otherwise two devices would each write the
 * record back in their own order for ever (T1 review I2).
 */
export function serializeShareRecord(r: ShareRecord): string {
  const front: Record<string, unknown> = {};
  for (const key of KNOWN_KEYS) front[key] = r[key];
  const extra = Object.entries(r.extra ?? {}).filter(([k]) => !isKnown(k) && k !== '__proto__');
  for (const [k, v] of extra.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) front[k] = v;
  return `---\n${stringify(front, { lineWidth: 0 })}---\n${sentenceOf(r)}\n`;
}

/**
 * Whether the app made a link for this copy that, as far as the record says, still works: one was
 * made, and since then it was not stopped and the copy not deleted. It does not ask whether the
 * link can be shown (a link the rules above refuse reads as null, and may work all the same), and
 * removing an entry from the list stops nothing.
 */
export function hasActiveLink(r: ShareRecord): boolean {
  return (r.where === 'gdocs' || r.where === 'onedrive') && r.linkCreatedAt !== null && r.stoppedAt === null && r.copyDeletedAt === null;
}

const TIME_KEYS = ['sharedAt', 'updatedAt', 'linkCreatedAt', 'accessChangedAt', 'stoppedAt', 'copyDeletedAt', 'removedAt'] as const;

/** The latest moment a record holds, in milliseconds; -Infinity for none. */
export function latestTimeOf(r: ShareRecord | null): number {
  let latest = -Infinity;
  for (const key of TIME_KEYS) {
    const at = r?.[key] ?? null;
    const n = at === null ? NaN : Date.parse(at);
    if (Number.isFinite(n) && n > latest) latest = n;
  }
  return latest;
}

/**
 * The time to stamp a change to `record` with: now, or one millisecond after the latest time the
 * record holds when that is not earlier than now. The merge decides by times, and the record may
 * have been written by a device whose clock runs ahead of this one's; a change stamped with this
 * device's plain clock would then lose to what it changes (T1 review I3). Every change a screen
 * makes to a record it has read is stamped with this. For a new record (null): now.
 */
export function timeAfter(record: ShareRecord | null, now: Date = new Date()): string {
  return new Date(Math.max(now.getTime(), latestTimeOf(record) + 1)).toISOString();
}
