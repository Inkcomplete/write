// Two copies of one share record, merged by rule (step 11; plan Task 4, preflight F14, F32). A
// record is not the writer's text: it never goes to the Conflicts screen. Every field moves one
// way, so whichever device merges, and in whichever order, the list ends up the same; and a stop,
// a deletion or a removal from the list that was not about the newest link never hides it (never
// a working link out of sight).
import type { ShareRecord } from '../share/types';

/** A time as a moment; null (and a time that cannot be read) is before every other. */
const ms = (at: string | null): number => {
  const n = at === null ? NaN : Date.parse(at);
  return Number.isFinite(n) ? n : -Infinity;
};

/** Which side to take when the times that should decide are the same: always the same one, whichever device asks. */
const byContent = (a: unknown, b: unknown): boolean => JSON.stringify(a) >= JSON.stringify(b);

/** Whether `a` is the side to take: the later `at`, then the later `updatedAt`, then by content. */
function takeFirst(a: ShareRecord, b: ShareRecord, at: (r: ShareRecord) => string | null, content: (r: ShareRecord) => unknown): boolean {
  if (ms(at(a)) !== ms(at(b))) return ms(at(a)) > ms(at(b));
  if (ms(a.updatedAt) !== ms(b.updatedAt)) return ms(a.updatedAt) > ms(b.updatedAt);
  return byContent(content(a), content(b));
}

/**
 * A stop, a deletion of the copy or a removal from the list, as the merged record holds it: the
 * earliest of the two sides' times that is about the merged link, or null. A side's time is about
 * the link that side holds. So it is dropped when that side does not hold the newest link (it was
 * recorded by a device that had not yet seen the new link, whatever its clock says), and when it
 * is not later than that link (plan Task 4, F32). Each side is weighed on its own, so an old stop
 * on one device never hides a newer stop of the newer link, and a link that works is never shown
 * as stopped or left out of the list.
 */
function sinceNewestLink(linkCreatedAt: string | null, sides: ShareRecord[], time: (r: ShareRecord) => string | null): string | null {
  const since = ms(linkCreatedAt);
  const still = sides.flatMap((side) => {
    const at = time(side);
    if (at === null || ms(side.linkCreatedAt) !== since) return [];
    return linkCreatedAt === null || ms(at) > since ? [at] : [];
  });
  if (!still.length) return null;
  return still.reduce((x, y) => (ms(y) < ms(x) || (ms(y) === ms(x) && y < x) ? y : x));
}

/**
 * `local` (this device's copy) merged with `remote` (the other copy of the same record):
 * - `sharedAt` the earlier, `updatedAt` the later;
 * - the link, the copy's id, the permission's id and `linkCreatedAt` together from the side whose
 *   link is newer;
 * - the access and `accessChangedAt` from the side that changed it last;
 * - what was shared, the title, the file name and the choices from the side updated last;
 * - `stoppedAt`, `copyDeletedAt` and `removedAt` each the earliest that is about the merged link
 *   (see sinceNewestLink);
 * - keys this version does not know from both, this device's winning.
 * Two copies that name different places are not one share's: the one updated last is taken whole.
 * Neither argument is changed.
 */
export function mergeShareRecord(local: ShareRecord, remote: ShareRecord): ShareRecord {
  const extra = { ...remote.extra, ...local.extra };
  const withExtra = (r: ShareRecord): ShareRecord => {
    const { extra: _dropped, ...rest } = r;
    return Object.keys(extra).length ? { ...rest, extra } : rest;
  };
  const whole = (r: ShareRecord) => ({ ...r, extra: undefined });
  if (local.where !== remote.where) return withExtra(takeFirst(local, remote, (r) => r.updatedAt, whole) ? local : remote);

  const linkGroup = (r: ShareRecord) => [r.link, r.remoteId, r.permissionId];
  const link = takeFirst(local, remote, (r) => r.linkCreatedAt, linkGroup) ? local : remote;
  const access = takeFirst(local, remote, (r) => r.accessChangedAt, (r) => r.access) ? local : remote;
  const about = takeFirst(local, remote, (r) => r.updatedAt, (r) => [r.what, r.title, r.fileName, r.options]) ? local : remote;
  return withExtra({
    id: local.id,
    what: about.what,
    title: about.title,
    where: local.where,
    access: access.access,
    link: link.link,
    remoteId: link.remoteId,
    permissionId: link.permissionId,
    fileName: about.fileName,
    options: { ...about.options },
    sharedAt: ms(remote.sharedAt) < ms(local.sharedAt) ? remote.sharedAt : local.sharedAt,
    updatedAt: ms(remote.updatedAt) > ms(local.updatedAt) ? remote.updatedAt : local.updatedAt,
    linkCreatedAt: link.linkCreatedAt,
    accessChangedAt: access.accessChangedAt,
    stoppedAt: sinceNewestLink(link.linkCreatedAt, [local, remote], (r) => r.stoppedAt),
    copyDeletedAt: sinceNewestLink(link.linkCreatedAt, [local, remote], (r) => r.copyDeletedAt),
    removedAt: sinceNewestLink(link.linkCreatedAt, [local, remote], (r) => r.removedAt),
  });
}
