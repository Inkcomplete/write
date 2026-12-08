// The Sharing page (step 11, plan Task 12; preflight F1.3, F2, F6, F8, F15, F20, F22–F24, F26,
// section F), at #/p/<id>/sharing in the Write view's main pane, novels only: everything the writer
// has shared from this book, newest first, and what can be done to each copy.
//
// What the page says is what the book's records say, and after an action, what Google or
// Microsoft answered (section F): "stopped" only once the target said the link is gone; a copy the
// account cannot find is said to be that, never stopped; a OneDrive copy that Microsoft would not
// link (F1.3) is a private copy the writer may have shared themselves, with no Stop. The list
// follows the book's database (useLive): a record that a sync pass pulls, or that another tab
// writes, shows up by itself, and opening the page asks Google and Microsoft nothing (F15). Only a
// click on an entry's action does, and the sign-in for it is asked for inside that click.
//
// One action at a time per entry (F26, S1's warning on concurrent permission changes): while one
// runs, that entry's buttons cannot be pressed and its live region says what is happening. Stop
// first, then delete (F20): `Delete the copy` is offered only for a copy whose link the app has
// already removed, or a OneDrive copy it never linked; `Remove from this list` only for an entry
// with no working link (F23, F26), or, behind a question that says the link may still work, for an
// entry whose Stop sharing or Delete the copy was just answered "cannot find" (T7 ruling: otherwise
// such an entry is a dead end). That answer is held on screen only: after a reload, Stop again.
//
// Every save of a record is stamped with timeAfter(the record as read); a record that changed
// meanwhile (ShareNotSavedError) is read again and the save tried once more, then the writer is
// told. Nothing of a link, an id or a record goes into a log or a sentence on screen.
import { useEffect, useId, useRef, useState } from 'react';
import FootIcon from './FootIcon';
import Modal from './Modal';
import ConfirmModal from './ConfirmModal';
import ExternalLink from './ExternalLink';
import ShareDialog, { LINK_TEXT, SHARE_TEXT } from './ShareDialog';
import { LINK_TARGETS } from './shareTargets';
import { getStore } from './store';
import { useLive } from './useLive';
import { useProject } from './useProject';
import { arrivedForHeading, sharingHref, useRoute } from './router';
import { makeWordFile } from './wordFile';
import { rememberedAuthor } from './ExportDialog';
import { FULL_MONTHS } from './format';
import { chapterChoices } from '../export/manuscript';
import { detailsOf } from '../project/details';
import { requestSync } from '../sync/syncScheduler';
import { hasActiveLink, linkOf, timeAfter } from '../share/shareRecord';
import { isHandedOver } from '../share/onedriveShare';
import { ShareError, linkChoiceText, type LinkAccess, type LinkTarget, type LinkWhere } from '../share/targets';
import type { ShareRecord, ShareWhere } from '../share/types';

const q = (title: string) => `“${title}”`;

export const SHARING_TEXT = {
  /** The foot link in the Write left column (F2). */
  footLink: 'Sharing',
  heading: 'Shared copies',
  intro: 'Everything you have shared from this book. This list is saved in the book, so it is the same on all your devices.',
  share: 'Share…',
  empty: 'You have not shared anything from this book yet.',
  wholeBook: 'The whole book',
  chapter: (title: string) => `Chapter: ${title}`,
  where: 'Where:',
  places: { gdocs: 'Google Docs', onedrive: 'OneDrive', email: 'Email', device: 'Your device’s share menu' } satisfies Record<ShareWhere, string>,
  access: 'Anyone with the link can:',
  view: 'View',
  viewAndComment: 'View and comment',
  shared: 'Shared:',
  updated: 'Last updated:',
  link: 'Link:',
  notAvailable: 'not available',
  active: 'Link active',
  removed: 'Link removed',
  removedDeleted: 'Link removed · copy deleted',
  /** F1.3: a OneDrive copy the app made no link for. */
  handedOver: 'Copy in OneDrive · share it there',
  handedOverOwn: 'If you made a link in OneDrive, remove it there.',
  /** Invented: a copy handed over (F1.3) and then deleted; it never had a link of the app's. */
  handedOverDeleted: 'Copy deleted',
  emailKept: 'A copy sent by email cannot be taken back.',
  update: 'Update the shared copy',
  toView: 'Change to View',
  toComment: 'Change to Comment',
  stop: 'Stop sharing',
  deleteCopy: 'Delete the copy',
  remove: 'Remove from this list',
  stopTitle: (title: string) => `Stop sharing ${q(title)}?`,
  stopText: 'The link will stop working for everyone. Anyone who has already opened or downloaded the copy may still have it.',
  alsoDelete: { gdocs: 'Also delete the shared copy from your Google Drive', onedrive: 'Also delete the shared copy from your OneDrive' } satisfies Record<LinkWhere, string>,
  stopped: (title: string) => `Stopped sharing ${q(title)}. The link no longer works.`,
  toBin: { gdocs: 'The copy was moved to your Google Drive trash.', onedrive: 'The copy was moved to your OneDrive recycle bin.' } satisfies Record<LinkWhere, string>,
  /** Invented: the question before `Delete the copy`, and what it does. */
  deleteTitle: (title: string) => `Delete the shared copy of ${q(title)}?`,
  willBin: { gdocs: 'The copy will be moved to your Google Drive trash.', onedrive: 'The copy will be moved to your OneDrive recycle bin.' } satisfies Record<LinkWhere, string>,
  /** F20, for a OneDrive copy handed over. */
  handedOverDelete: 'If you made a link in OneDrive, it stops working when the copy is deleted.',
  updatedSame: (title: string) => `Updated the shared copy of ${q(title)}. The link is the same.`,
  updatedWithNotes: (title: string) => `Updated the shared copy of ${q(title)}, with your open notes as they are now. The link is the same.`,
  updatedNewLink: (title: string) =>
    `Updated ${q(title)}, but Google had to make a new copy, so the link has changed. Send the new link to anyone who should still read it. The old link no longer works.`,
  /** Invented: a OneDrive copy handed over has no link of the app's to be "the same". */
  updatedHandedOver: (title: string) => `Updated the copy of ${q(title)} in your OneDrive.`,
  updatedHandedOverWithNotes: (title: string) => `Updated the copy of ${q(title)} in your OneDrive, with your open notes as they are now.`,
  /** A stop that was not confirmed: the link is treated as working (plan Task 12). */
  stopFailed: 'The link could not be removed, so it still works. Try again.',
  chapterGone: 'This chapter is no longer in the book, so the shared copy cannot be updated.',
  /** Invented: what the entry says while each action runs (an update says the dialog's own words). */
  stopping: 'Removing the link…',
  deleting: 'Deleting the copy…',
  changing: 'Changing who can open it…',
  /** Invented: the action was done at Google or Microsoft, and the record of it could not be written. */
  notSaved: 'This list could not be updated to say so.',
  /** Invented: `Remove from this list` could not be written. */
  notRemoved: 'This entry could not be removed from the list. Try again.',
  /** Invented (T7 ruling): the question before removing an entry whose copy could not be found. */
  removeUnfoundTitle: 'Remove from this list?',
  removeUnfoundText: 'Inkcomplete could not find this copy, so it could not check whether the link still works. If it does, removing it here does not stop it.',
  /** Invented (T5 review M3): Google's answer to a change of access was lost, so the level is not claimed. */
  accessUnsure: (wanted: LinkAccess) =>
    `Google did not answer, so Inkcomplete cannot tell whether anyone with the link can ${wanted === 'comment' ? 'now' : 'still'} comment. Choose “Change to View” or “Change to Comment” to be sure.`,
  /** Invented: a target's refusal without its status number or code. */
  refusedPlain: { gdocs: 'Google Drive refused the request. Try again.', onedrive: 'OneDrive refused the request. Try again.' } satisfies Record<LinkWhere, string>,
} as const;

/** Where `Open in OneDrive` leads: the record keeps no address of a copy the app did not link. */
const ONEDRIVE_HOME = 'https://onedrive.live.com/';

/** The Sharing link at the foot of the Write left column, under Export and Import (F2). */
export function SharingLink({ projectId }: { projectId: string }) {
  const route = useRoute();
  return (
    <a className="binder-trash-link" href={sharingHref(projectId)} aria-current={route.name === 'sharing' ? 'page' : undefined}>
      <FootIcon name="share" />
      {SHARING_TEXT.footLink}
    </a>
  );
}

/** A day as “2 December 2026”, in the writer's time zone. */
function dayOf(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getDate()} ${FULL_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

const isLink = (where: ShareWhere): where is LinkWhere => where === 'gdocs' || where === 'onedrive';

/** Whether `from` still describes the copy and link that `asRead` did: a change made for one is never stamped on another. */
const sameCopy = (from: Pick<ShareRecord, 'remoteId' | 'linkCreatedAt'>, asRead: Pick<ShareRecord, 'remoteId' | 'linkCreatedAt'>) =>
  from.remoteId === asRead.remoteId && from.linkCreatedAt === asRead.linkCreatedAt;
const copyOf = (r: ShareRecord) => ({ remoteId: r.remoteId, linkCreatedAt: r.linkCreatedAt });

/** A target's sentence for the screen: never a status number or a code (a refusal's are taken out). */
function plain(err: unknown, where: LinkWhere): string {
  if (!(err instanceof ShareError)) return SHARE_TEXT.failedLink;
  if (/ refused the request \(/.test(err.message)) return SHARING_TEXT.refusedPlain[where];
  return err.message;
}

/**
 * Saves a change to a record: `change` makes it from the record as stored (null when the change no
 * longer applies to it). Tried on the record as read; when that fails (a record changed meanwhile:
 * ShareNotSavedError, or a storage refusal) the list is read again and the change made once more
 * on what it holds. Resolves the record as stored, or null; the caller tells the writer.
 */
async function saveChange(projectId: string, asRead: ShareRecord, change: (from: ShareRecord) => ShareRecord | null, newLink = false): Promise<ShareRecord | null> {
  const store = getStore();
  const attempt = async (from: ShareRecord): Promise<ShareRecord | null> => {
    const next = change(from);
    if (!next) return null;
    const saved = await store.saveShare(projectId, next, newLink ? { newLink: true } : {});
    requestSync('edit');
    return saved;
  };
  try {
    return await attempt(asRead);
  } catch (first) {
    // Only what kind of error: a record holds a link, and nothing of one goes into a log.
    console.error('The share record was not saved.', first instanceof Error ? first.name : typeof first);
    try {
      const again = (await store.listShares(projectId)).find((r) => r.id === asRead.id);
      return again ? await attempt(again) : null;
    } catch (second) {
      console.error('The share record was not saved.', second instanceof Error ? second.name : typeof second);
      return null;
    }
  }
}

/** What an entry's live region says while one of its actions runs. */
type Step = 'making' | 'upload' | 'stop' | 'delete' | 'access' | 'remove';

/** What the screen holds for an entry beside its record: never stored. */
interface EntryState {
  step: Step | null;
  /** What was done, each its own sentence. */
  done: string[];
  problem: string | null;
  /** T5 review M3: a change of access whose answer was lost: the level is not shown until one is confirmed. */
  accessUnsure: boolean;
  copied: 'yes' | 'failed' | null;
  /**
   * The copy and link (as `sameCopy` compares them) that a Stop sharing or Delete the copy was
   * answered "cannot find" for: `Remove from this list` is offered, behind a question, while the
   * record still names that copy. Never stored: after a reload the writer presses Stop again.
   */
  unfound: { remoteId: string | null; linkCreatedAt: string | null } | null;
  /**
   * The copy (as `sameCopy` compares them) that `Delete the copy` was refused for because Google or
   * Microsoft says its link still works, though the record says stopped (final review M2): `Stop
   * sharing` is offered, and neither Delete nor Remove, until a stop succeeds. Never stored.
   */
  stillLinked: { remoteId: string | null; linkCreatedAt: string | null } | null;
}
const IDLE: EntryState = { step: null, done: [], problem: null, accessUnsure: false, copied: null, unfound: null, stillLinked: null };

type Dialog =
  | { kind: 'share' }
  | { kind: 'stop'; record: ShareRecord; alsoDelete: boolean }
  | { kind: 'delete'; record: ShareRecord }
  | { kind: 'removeUnfound'; record: ShareRecord; at: number };

/** Whether `Remove from this list` is offered for an entry without a question: no link of the app's works, nor may one of the writer's. */
const freelyRemovable = (r: ShareRecord) => !hasActiveLink(r) && !(isHandedOver(r) && r.copyDeletedAt === null);
/** An entry that may still have a working link, but whose copy was just answered "cannot find": Remove is offered behind a question. */
const isUnfound = (r: ShareRecord, state: EntryState) => !freelyRemovable(r) && state.unfound !== null && sameCopy(r, state.unfound);
/** An entry whose record says stopped, but whose copy Google or Microsoft just said still has a working link. */
const isStillLinked = (r: ShareRecord, state: EntryState) => !hasActiveLink(r) && state.stillLinked !== null && sameCopy(r, state.stillLinked);
/** The answer "cannot find" from a target. */
const isGone = (err: unknown) => err instanceof ShareError && err.code === 'gone';

export default function SharingView({ projectId, targets = LINK_TARGETS }: { projectId: string; targets?: readonly LinkTarget[] }) {
  const titleId = useId();
  const snapshotId = useId();
  const records = useLive(() => getStore().listShares(projectId), [projectId]);
  const manifest = useProject((s) => (s.manifest?.id === projectId ? s.manifest : null));
  const index = useProject((s) => s.index);
  const chapters = manifest ? chapterChoices({ manifest, index }) : [];
  const [states, setStates] = useState<Record<string, EntryState>>({});
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const running = useRef(new Set<string>());
  const page = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const shareButton = useRef<HTMLButtonElement>(null);
  /** The button that opened a confirmation: Cancel puts focus back there. */
  const opener = useRef<HTMLElement | null>(null);
  /** After `Remove from this list`: the place the removed entry had, for the entry that takes it. */
  const afterRemove = useRef<{ id: string; index: number } | null>(null);

  useEffect(() => {
    if (arrivedForHeading()) heading.current?.focus();
  }, []);

  const headingIdOf = (id: string) => `sharing-entry-${id}`;
  const entryOf = (id: string) => document.getElementById(headingIdOf(id))?.closest('li') ?? null;
  /** Focus to the entry's heading, unless the writer has moved on to something else meanwhile. */
  const focusEntry = (id: string) => {
    const at = document.activeElement;
    const entry = entryOf(id);
    if (at && at !== document.body && !entry?.contains(at)) return;
    document.getElementById(headingIdOf(id))?.focus();
  };

  useEffect(() => {
    const wanted = afterRemove.current;
    if (!wanted || !records || records.some((r) => r.id === wanted.id)) return;
    afterRemove.current = null;
    const next = records[Math.min(wanted.index, records.length - 1)];
    (next ? document.getElementById(headingIdOf(next.id)) : page.current?.querySelector<HTMLElement>('[data-sharing-empty]'))?.focus();
  }, [records]);

  const patch = (id: string, change: Partial<EntryState>) => setStates((all) => ({ ...all, [id]: { ...(all[id] ?? IDLE), ...change } }));

  /**
   * Runs one action of an entry: the entry's buttons wait for it, its live region says `first`, and
   * whatever was said before goes. Focus goes to the entry's heading when it ends.
   */
  const run = (r: ShareRecord, first: Step, work: (step: (s: Step) => void) => Promise<void>) => {
    if (running.current.has(r.id)) return;
    running.current.add(r.id);
    patch(r.id, { step: first, done: [], problem: null, copied: null, ...(first === 'remove' ? {} : { unfound: null }) });
    void work((s) => patch(r.id, { step: s }))
      .catch((e: unknown) => {
        console.error('A sharing action failed.', e instanceof Error ? e.name : typeof e);
        patch(r.id, { problem: SHARE_TEXT.failedLink });
      })
      .finally(() => {
        running.current.delete(r.id);
        patch(r.id, { step: null });
        if (first !== 'remove') requestAnimationFrame(() => focusEntry(r.id));
      });
  };

  const targetOf = (r: ShareRecord): LinkTarget | null => {
    if (!isLink(r.where)) return null;
    const t = targets.find((x) => x.where === r.where);
    return t?.isConfigured() ? t : null;
  };
  /** Inside the click, before any awaited work: the only moment a sign-in window may open. */
  const signInNow = (t: LinkTarget): Promise<void> => {
    const signedIn = t.signIn ? t.signIn() : Promise.resolve();
    signedIn.catch(() => undefined);
    return signedIn;
  };
  const chapterOf = (r: ShareRecord) => (r.what.kind === 'chapter' ? (chapters.find((c) => c.id === (r.what as { chapterId: string }).chapterId) ?? null) : null);

  const update = (r: ShareRecord) => {
    const t = targetOf(r);
    if (!t || running.current.has(r.id) || !isLink(r.where)) return;
    const where = r.where;
    const signedIn = signInNow(t);
    run(r, 'making', async (step) => {
      try {
        await signedIn;
      } catch (err) {
        patch(r.id, { problem: plain(err, where) });
        return;
      }
      const what = r.what.kind === 'book' ? 'book' : r.what.chapterId;
      if (what !== 'book' && !chapterOf(r)) {
        patch(r.id, { problem: SHARING_TEXT.chapterGone });
        return;
      }
      const author = rememberedAuthor(projectId) || (manifest ? (detailsOf(manifest).author ?? '') : '');
      const file = await makeWordFile(projectId, { what, ...r.options, cover: r.what.kind === 'book' && r.options.cover, author });
      if (!file) {
        patch(r.id, { problem: SHARE_TEXT.nothing });
        return;
      }
      step('upload');
      /** The record once the new copy (D16) is in it, before that copy can get a link. */
      let moved: ShareRecord | null = null;
      try {
        const result = await t.update(r, file.bytes, async (copy) => {
          moved = await saveChange(
            projectId,
            r,
            (from) => {
              if (!sameCopy(from, r)) return null;
              const at = timeAfter(from, new Date());
              return { ...from, remoteId: copy.remoteId, link: linkOf(where, copy.link), permissionId: null, linkCreatedAt: at, updatedAt: at, stoppedAt: null, copyDeletedAt: null, removedAt: null };
            },
            true,
          );
          if (!moved) throw new Error('The new copy was not recorded');
        });
        let saved: ShareRecord | null;
        if (result.linkChanged) {
          const base: ShareRecord = moved ?? r;
          saved = await saveChange(
            projectId,
            base,
            (from) => {
              if (!sameCopy(from, base)) return null;
              const at = timeAfter(from, new Date());
              return { ...from, remoteId: result.remoteId, permissionId: result.permissionId, link: linkOf(where, result.link), linkCreatedAt: at, updatedAt: at, stoppedAt: null, copyDeletedAt: null, removedAt: null };
            },
            true,
          );
        } else {
          saved = await saveChange(projectId, r, (from) => (sameCopy(from, r) ? { ...from, updatedAt: timeAfter(from, new Date()) } : null));
        }
        const title = r.title;
        const said = result.linkChanged
          ? SHARING_TEXT.updatedNewLink(title)
          : isHandedOver(r)
            ? r.options.notes
              ? SHARING_TEXT.updatedHandedOverWithNotes(title)
              : SHARING_TEXT.updatedHandedOver(title)
            : r.options.notes
              ? SHARING_TEXT.updatedWithNotes(title)
              : SHARING_TEXT.updatedSame(title);
        patch(r.id, { done: [saved ? said : `${said} ${SHARING_TEXT.notSaved}`] });
      } catch (err) {
        if (err instanceof ShareError && err.stopped) {
          // The old link was removed on the way to a new copy (D16), and the new copy has no link of the app's.
          const named: ShareRecord = moved ?? r;
          const unsure = moved !== null && err.left?.linkState === 'unknown';
          if (unsure) {
            // The new copy is in the record as shared, which it may be: it stays so, and can be stopped.
            patch(r.id, { problem: LINK_TEXT[where].unsure });
            return;
          }
          const copyDeleted = moved === null && err.stopped.copyDeleted;
          await saveChange(projectId, named, (from) => {
            if (!sameCopy(from, named)) return null;
            const at = timeAfter(from, new Date());
            return { ...from, stoppedAt: at, ...(copyDeleted ? { copyDeletedAt: at } : {}) };
          });
        }
        patch(r.id, { problem: plain(err, where) });
      }
    });
  };

  const stop = (r: ShareRecord, alsoDelete: boolean) => {
    const t = targetOf(r);
    setDialog(null);
    if (!t || running.current.has(r.id) || !isLink(r.where)) return;
    const where = r.where;
    const signedIn = signInNow(t);
    // The question is gone: focus waits on the entry, not on a button that cannot be pressed.
    document.getElementById(headingIdOf(r.id))?.focus();
    run(r, 'stop', async (step) => {
      try {
        await signedIn;
        await t.stop(r);
      } catch (err) {
        // Only Google's or Microsoft's own answer that the link is gone counts: anything else, it still works.
        const known = err instanceof ShareError && (err.code === 'gone' || err.code === 'signin');
        patch(r.id, { problem: known ? plain(err, where) : SHARING_TEXT.stopFailed, ...(isGone(err) ? { unfound: copyOf(r) } : {}) });
        return;
      }
      const stopped = await saveChange(projectId, r, (from) => (sameCopy(from, r) ? { ...from, stoppedAt: timeAfter(from, new Date()) } : null));
      const done = [stopped ? SHARING_TEXT.stopped(r.title) : `${SHARING_TEXT.stopped(r.title)} ${SHARING_TEXT.notSaved}`];
      patch(r.id, { done, stillLinked: null });
      if (!alsoDelete) return;
      step('delete');
      try {
        await t.deleteCopy(r);
      } catch (err) {
        patch(r.id, { problem: plain(err, where) });
        return;
      }
      const base = stopped ?? r;
      const deleted = await saveChange(projectId, base, (from) => (sameCopy(from, base) ? { ...from, copyDeletedAt: timeAfter(from, new Date()) } : null));
      patch(r.id, { done: [...done, deleted ? SHARING_TEXT.toBin[where] : `${SHARING_TEXT.toBin[where]} ${SHARING_TEXT.notSaved}`] });
    });
  };

  const deleteCopy = (r: ShareRecord) => {
    const t = targetOf(r);
    setDialog(null);
    if (!t || running.current.has(r.id) || !isLink(r.where)) return;
    const where = r.where;
    const signedIn = signInNow(t);
    document.getElementById(headingIdOf(r.id))?.focus();
    run(r, 'delete', async () => {
      try {
        await signedIn;
        await t.deleteCopy(r);
      } catch (err) {
        const linkWorks = err instanceof ShareError && err.linkWorks === true;
        patch(r.id, { problem: plain(err, where), ...(isGone(err) ? { unfound: copyOf(r) } : {}), ...(linkWorks ? { stillLinked: copyOf(r) } : {}) });
        return;
      }
      const saved = await saveChange(projectId, r, (from) => (sameCopy(from, r) ? { ...from, copyDeletedAt: timeAfter(from, new Date()) } : null));
      patch(r.id, { done: [saved ? SHARING_TEXT.toBin[where] : `${SHARING_TEXT.toBin[where]} ${SHARING_TEXT.notSaved}`] });
    });
  };

  const changeAccess = (r: ShareRecord, access: LinkAccess) => {
    const t = targetOf(r);
    if (!t?.setAccess || running.current.has(r.id) || !isLink(r.where)) return;
    const where = r.where;
    const signedIn = signInNow(t);
    run(r, 'access', async () => {
      try {
        await signedIn;
        await t.setAccess!(r, access);
      } catch (err) {
        if (err instanceof ShareError && err.code === 'signin') patch(r.id, { problem: plain(err, where) });
        else if (err instanceof ShareError && err.code !== 'offline') patch(r.id, { problem: plain(err, where) });
        // No answer: the change may have been made. The level is not claimed until one is confirmed.
        else patch(r.id, { problem: SHARING_TEXT.accessUnsure(access), accessUnsure: true });
        return;
      }
      const saved = await saveChange(projectId, r, (from) => (sameCopy(from, r) ? { ...from, access, accessChangedAt: timeAfter(from, new Date()) } : null));
      const said = access === 'comment' ? SHARE_TEXT.canComment : SHARE_TEXT.canView;
      patch(r.id, { done: [saved ? said : `${said} ${SHARING_TEXT.notSaved}`], accessUnsure: false });
    });
  };

  /**
   * `unfound`: the writer confirmed removing an entry whose copy could not be found; it may still
   * have a working link, and is removed only while the stored record names that same copy and link.
   */
  const remove = (r: ShareRecord, at: number, unfound = false) => {
    if (running.current.has(r.id) || (hasActiveLink(r) && !unfound)) return;
    afterRemove.current = { id: r.id, index: at };
    const allowed = (from: ShareRecord) => (unfound ? sameCopy(from, r) : !hasActiveLink(from));
    run(r, 'remove', async () => {
      const saved = await saveChange(projectId, r, (from) => (allowed(from) ? { ...from, removedAt: timeAfter(from, new Date()) } : null));
      if (!saved) {
        afterRemove.current = null;
        patch(r.id, { problem: SHARING_TEXT.notRemoved });
        requestAnimationFrame(() => focusEntry(r.id));
      }
    });
  };

  const copyLink = async (r: ShareRecord, link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      patch(r.id, { copied: 'yes' });
    } catch {
      const field = entryOf(r.id)?.querySelector<HTMLInputElement>('input');
      field?.focus();
      field?.select();
      patch(r.id, { copied: 'failed' });
    }
  };

  const openDialog = (d: Dialog, from: HTMLElement) => {
    opener.current = from;
    setDialog(d);
  };
  const cancelDialog = () => {
    setDialog(null);
    opener.current?.focus();
  };

  const stepText = (r: ShareRecord, s: Step | null): string => {
    if (s === 'making') return SHARE_TEXT.making;
    if (s === 'upload') return isLink(r.where) ? LINK_TEXT[r.where].uploading : '';
    if (s === 'stop') return SHARING_TEXT.stopping;
    if (s === 'delete') return SHARING_TEXT.deleting;
    if (s === 'access') return SHARING_TEXT.changing;
    return '';
  };

  const list = records ?? [];
  return (
    <section className="sharing-page" aria-labelledby={titleId} ref={page}>
      <h1 id={titleId} ref={heading} tabIndex={-1}>
        {SHARING_TEXT.heading}
      </h1>
      <p>{SHARING_TEXT.intro}</p>
      <div className="sharing-share">
        <button ref={shareButton} type="button" className="btn-primary" aria-describedby={snapshotId} onClick={() => setDialog({ kind: 'share' })}>
          {SHARING_TEXT.share}
        </button>
        <p id={snapshotId} className="field-help">
          {SHARE_TEXT.snapshotLink}
        </p>
      </div>
      {records && list.length === 0 && (
        <p className="sharing-empty" data-sharing-empty tabIndex={-1}>
          {SHARING_TEXT.empty}
        </p>
      )}
      {list.length > 0 && (
        <ul className="sharing-list">
          {list.map((r, at) => (
            <Entry
              key={r.id}
              record={r}
              headingId={headingIdOf(r.id)}
              state={states[r.id] ?? IDLE}
              stepText={stepText(r, states[r.id]?.step ?? null)}
              bookTitle={manifest?.title ?? ''}
              chapter={chapterOf(r)}
              target={isLink(r.where) ? targetOf(r) : null}
              onCopy={(link) => void copyLink(r, link)}
              onUpdate={() => update(r)}
              onAccess={(access) => changeAccess(r, access)}
              onStop={(from) => openDialog({ kind: 'stop', record: r, alsoDelete: false }, from)}
              onDelete={(from) => openDialog({ kind: 'delete', record: r }, from)}
              onRemove={(from) => (isUnfound(r, states[r.id] ?? IDLE) ? openDialog({ kind: 'removeUnfound', record: r, at }, from) : remove(r, at))}
            />
          ))}
        </ul>
      )}
      {dialog?.kind === 'share' && (
        <ShareDialog
          projectId={projectId}
          targets={targets}
          onClose={() => {
            setDialog(null);
            shareButton.current?.focus();
          }}
        />
      )}
      {dialog?.kind === 'stop' && isLink(dialog.record.where) && (
        <StopQuestion
          record={dialog.record}
          where={dialog.record.where}
          alsoDelete={dialog.alsoDelete}
          onAlsoDelete={(alsoDelete) => setDialog({ ...dialog, alsoDelete })}
          onConfirm={() => stop(dialog.record, dialog.alsoDelete)}
          onCancel={cancelDialog}
        />
      )}
      {dialog?.kind === 'delete' && isLink(dialog.record.where) && (
        <ConfirmModal
          title={SHARING_TEXT.deleteTitle(dialog.record.title)}
          text={SHARING_TEXT.willBin[dialog.record.where]}
          more={isHandedOver(dialog.record) ? [SHARING_TEXT.handedOverDelete] : undefined}
          confirmLabel={SHARING_TEXT.deleteCopy}
          danger
          onConfirm={() => deleteCopy(dialog.record)}
          onCancel={cancelDialog}
        />
      )}
      {dialog?.kind === 'removeUnfound' && (
        <ConfirmModal
          title={SHARING_TEXT.removeUnfoundTitle}
          text={SHARING_TEXT.removeUnfoundText}
          confirmLabel={SHARING_TEXT.remove}
          danger
          onConfirm={() => {
            setDialog(null);
            remove(dialog.record, dialog.at, true);
          }}
          onCancel={cancelDialog}
        />
      )}
    </section>
  );
}

/** The question before `Stop sharing` (plan Task 12): Cancel first, the box off, Stop sharing never the default. */
function StopQuestion({
  record,
  where,
  alsoDelete,
  onAlsoDelete,
  onConfirm,
  onCancel,
}: {
  record: ShareRecord;
  where: LinkWhere;
  alsoDelete: boolean;
  onAlsoDelete(on: boolean): void;
  onConfirm(): void;
  onCancel(): void;
}) {
  const titleId = useId();
  const textId = useId();
  return (
    <Modal labelledBy={titleId} onClose={onCancel} initialFocus="[data-cancel]">
      <h2 id={titleId}>{SHARING_TEXT.stopTitle(record.title)}</h2>
      <p id={textId}>{SHARING_TEXT.stopText}</p>
      <div className="field-check">
        <label>
          <input type="checkbox" checked={alsoDelete} onChange={(e) => onAlsoDelete(e.target.checked)} />
          {SHARING_TEXT.alsoDelete[where]}
        </label>
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn-danger" aria-describedby={textId} onClick={onConfirm}>
          {SHARING_TEXT.stop}
        </button>
        <button type="button" data-cancel onClick={onCancel}>
          {SHARE_TEXT.cancel}
        </button>
      </div>
    </Modal>
  );
}

/** One shared copy: what, where, who can open it, when, the link and its state, and its actions. */
function Entry({
  record: r,
  headingId,
  state,
  stepText,
  bookTitle,
  chapter,
  target,
  onCopy,
  onUpdate,
  onAccess,
  onStop,
  onDelete,
  onRemove,
}: {
  record: ShareRecord;
  headingId: string;
  state: EntryState;
  stepText: string;
  bookTitle: string;
  /** The chapter as the book has it now; null for the whole book or a chapter no longer in it. */
  chapter: { id: string; title: string } | null;
  /** The link target that can act on this copy; null for email, or when this copy of Inkcomplete has none set up. */
  target: LinkTarget | null;
  onCopy(link: string): void;
  onUpdate(): void;
  onAccess(access: LinkAccess): void;
  onStop(from: HTMLElement): void;
  onDelete(from: HTMLElement): void;
  onRemove(from: HTMLElement): void;
}) {
  const linkId = useId();
  const busy = state.step !== null;
  const linked = isLink(r.where) ? r.where : null;
  const active = hasActiveLink(r);
  const stillLinked = isStillLinked(r, state);
  const handedOver = isHandedOver(r);
  const deleted = r.copyDeletedAt !== null;
  const chapterGone = r.what.kind === 'chapter' && chapter === null;
  const prefix = `${bookTitle} - `;
  const chapterTitle = chapter?.title ?? (bookTitle !== '' && r.title.startsWith(prefix) ? r.title.slice(prefix.length) : r.title);
  const state_ = !linked ? null : handedOver ? (deleted ? SHARING_TEXT.handedOverDeleted : SHARING_TEXT.handedOver) : active || stillLinked ? SHARING_TEXT.active : deleted ? SHARING_TEXT.removedDeleted : SHARING_TEXT.removed;
  // While one action runs, nothing else can be pressed in this entry (F26).
  const press = (fn: () => void) => () => {
    if (!busy) fn();
  };
  const disabled = busy || undefined;
  const said = state.step !== null ? stepText : state.copied === 'yes' ? SHARE_TEXT.copied : state.copied === 'failed' ? SHARE_TEXT.copyFailed : null;

  const buttons: React.ReactNode[] = [];
  if (active && r.link) {
    const link = r.link;
    buttons.push(
      <button key="copy" type="button" aria-disabled={disabled} onClick={press(() => onCopy(link))}>
        {SHARE_TEXT.copyLink}
      </button>,
      <ExternalLink key="open" href={link} className="button-link">
        {SHARE_TEXT.open}
      </ExternalLink>,
    );
  }
  if (handedOver && !deleted) {
    buttons.push(
      <ExternalLink key="open" href={ONEDRIVE_HOME} className="button-link">
        {SHARE_TEXT.openInOneDrive}
      </ExternalLink>,
    );
  }
  if (target && (active || (handedOver && !deleted)) && !chapterGone) {
    buttons.push(
      <button key="update" type="button" aria-disabled={disabled} onClick={press(onUpdate)}>
        {SHARING_TEXT.update}
      </button>,
    );
  }
  if (target?.setAccess && active) {
    for (const access of ['view', 'comment'] as const) {
      if (!state.accessUnsure && r.access === access) continue;
      buttons.push(
        <button key={access} type="button" aria-disabled={disabled} onClick={press(() => onAccess(access))}>
          {access === 'view' ? SHARING_TEXT.toView : SHARING_TEXT.toComment}
        </button>,
      );
    }
  }
  if (target && (active || stillLinked)) {
    buttons.push(
      <button key="stop" type="button" aria-disabled={disabled} onClick={(e) => !busy && onStop(e.currentTarget)}>
        {SHARING_TEXT.stop}
      </button>,
    );
  }
  // Stop first, then delete (F20): only a copy with no link of the app's.
  if (target && linked && !active && !stillLinked && !deleted) {
    buttons.push(
      <button key="delete" type="button" aria-disabled={disabled} onClick={(e) => !busy && onDelete(e.currentTarget)}>
        {SHARING_TEXT.deleteCopy}
      </button>,
    );
  }
  // Never for a working link (F23, F26), nor for a copy handed over that may carry the writer's own,
  // unless the copy could not be found just now (asked first, in the page).
  if ((freelyRemovable(r) && !stillLinked) || isUnfound(r, state)) {
    buttons.push(
      <button key="remove" type="button" aria-disabled={disabled} onClick={(e) => !busy && onRemove(e.currentTarget)}>
        {SHARING_TEXT.remove}
      </button>,
    );
  }

  return (
    <li className="sharing-entry">
      <h2 id={headingId} tabIndex={-1}>
        {r.what.kind === 'book' ? SHARING_TEXT.wholeBook : SHARING_TEXT.chapter(chapterTitle)}
      </h2>
      <p>
        {SHARING_TEXT.where} {SHARING_TEXT.places[r.where]}
      </p>
      {active && r.access !== null && !state.accessUnsure && (
        <p>
          {SHARING_TEXT.access} {r.access === 'comment' ? SHARING_TEXT.viewAndComment : SHARING_TEXT.view}
        </p>
      )}
      {active && r.access === 'comment' && <p className="field-help">{SHARE_TEXT.commentHelp}</p>}
      {r.options.notes && <p>{SHARE_TEXT.withNotes}</p>}
      <p>
        {SHARING_TEXT.shared} <time dateTime={r.sharedAt}>{dayOf(r.sharedAt)}</time>
      </p>
      {linked && (
        <p>
          {SHARING_TEXT.updated} <time dateTime={r.updatedAt}>{dayOf(r.updatedAt)}</time>
        </p>
      )}
      {active &&
        (r.link ? (
          <div className="field sharing-link">
            <label htmlFor={linkId}>{SHARE_TEXT.linkLabel}</label>
            <input id={linkId} type="text" readOnly value={r.link} onFocus={(e) => e.currentTarget.select()} />
          </div>
        ) : (
          <p>
            {SHARING_TEXT.link} {SHARING_TEXT.notAvailable}
          </p>
        ))}
      {state_ && <p className="sharing-state">{state_}</p>}
      {handedOver && !deleted && <p>{SHARING_TEXT.handedOverOwn}</p>}
      {!linked && <p>{SHARING_TEXT.emailKept}</p>}
      {linked && !deleted && <p className="field-help">{LINK_TEXT[linked].kept}</p>}
      {linked && !target && (active || !deleted) && <p className="field-help">{linkChoiceText[linked].notSetUp}</p>}
      {chapterGone && target && (active || (handedOver && !deleted)) && <p>{SHARING_TEXT.chapterGone}</p>}
      <p role="status" className="sharing-said">
        {said ?? state.done.map((s) => <span key={s}>{s} </span>)}
      </p>
      {state.problem && (
        <p role="alert" className="error">
          {state.problem}
        </p>
      )}
      {buttons.length > 0 && <div className="sharing-actions">{buttons}</div>}
    </li>
  );
}
