// The places a shared copy can be put behind a link (step 11, plan Task 10's LinkTarget as changed
// by preflight F1, F18, F20, F35): what a target is, and the words for its choice. The targets
// this build offers are listed in src/app/shareTargets.ts (they need the app's sign-in, which
// src/share/ does not import); the Share dialog offers a link choice only for a target in that
// list. One that is not set up on this copy (no client id) is shown, disabled, with its
// `notSetUp` sentence.
//
// This module makes no request and reads no store: a target does its own requests, only from the
// writer's click on that action (F15, F24).
import type { ShareRecord } from './types';

export type LinkWhere = 'gdocs' | 'onedrive';
export type LinkAccess = 'view' | 'comment';

/** Why a target could not do what it was asked (F18, F35). The message is for the screen: it never holds a token, a link or a response body. */
export type ShareErrorCode = 'signin' | 'offline' | 'not-allowed' | 'gone' | 'full' | 'too-large' | 'refused';

/**
 * A copy that was uploaded before a failure. `linkState: 'none'`: it has no link, it is private.
 * `'unknown'`: the request for the link was sent and its answer never came, so the copy may be
 * open to anyone who has `link`: the caller records it as shared (so that it is listed and can be
 * stopped) and tells the writer.
 */
export interface LeftCopy {
  remoteId: string;
  link: string | null;
  linkState: 'none' | 'unknown';
}

export class ShareError extends Error {
  /** Set by `create`, and by `update` when it had to make a new copy: the copy that was uploaded before the failure. */
  left?: LeftCopy;
  /**
   * Set by `update` only: before the failure the old copy's link was removed (and the old copy
   * moved to the trash when `copyDeleted`). The record's link no longer works: the caller stamps
   * it as stopped (unless `left.linkState` is 'unknown', where the new copy is recorded as shared).
   */
  stopped?: { copyDeleted: boolean };
  /**
   * Set by `deleteCopy` only: it refused because the service says a link to the copy still works,
   * though the record may say it was stopped. The caller offers `Stop sharing` (final review M2).
   */
  linkWorks?: boolean;

  constructor(
    readonly code: ShareErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ShareError';
  }
}

/** `deleteCopy`'s refusal while a link to the copy still works (F20), marked so the caller can offer `Stop sharing`. */
export function linkStillWorks(message: string): ShareError {
  const error = new ShareError('refused', message);
  error.linkWorks = true;
  return error;
}

/** A copy behind a link; or, for a OneDrive copy Microsoft would not link (F1.3), the copy alone with the address to open it in OneDrive. */
export type MadeCopy =
  | { remoteId: string; permissionId: string; link: string }
  | { remoteId: string; permissionId: null; link: null; openUrl: string };

/** A copy that is up and has no link yet. `link` is where its link will lead once made, when the service already says so (Google), else null. */
export interface UploadedCopy {
  remoteId: string;
  link: string | null;
}

export interface LinkTarget {
  where: LinkWhere;
  /** False when this copy of Inkcomplete has no client id for it: the choice is shown disabled. */
  isConfigured(): boolean;
  /**
   * Loads what a later sign-in needs, so that its window can open inside the writer's click
   * (F16). Called when the writer chooses this target; it asks the writer nothing.
   */
  preload?(): void;
  /**
   * Signs in if this tab is not signed in. Call it first thing inside the writer's click, before
   * any awaited work (the browser only lets a sign-in window open from a click), and wait for it
   * before `create`, `update`, `setAccess`, `stop` or `deleteCopy`. Rejects with ShareError('signin').
   */
  signIn?(): Promise<void>;
  /**
   * Uploads the copy (`step('upload')`), then makes the link (`step('link')`). `cancelled` is
   * asked before the upload and once more when the copy is up: when it says yes no link is made,
   * a copy already uploaded is moved to the trash, and `create` rejects.
   *
   * `uploaded` is awaited when the copy is up and before the link is asked for: the caller writes
   * the share record there, so that no link ever exists that no record points at (a tab can die
   * at any moment). When it rejects, no link is made, the copy is moved to the trash, and
   * `create` rejects with what it rejected with. A failure after that carries `ShareError.left`.
   */
  create(
    input: { shareId: string; bookId: string; name: string; docx: Uint8Array; access: LinkAccess; cancelled?: () => boolean; uploaded?: (copy: UploadedCopy) => Promise<void> },
    step: (s: 'upload' | 'link') => void,
  ): Promise<MadeCopy>;
  /**
   * Replaces the copy's content. `linkChanged`: the service would not replace it in place, so
   * there is a new copy behind a new link, and the old link was removed first (D16). On that path
   * `moved` is awaited when the old link is gone and before the new copy gets its link: the caller
   * writes the new copy's id into the record there (as shared, with no permission id yet), so the
   * record never names a copy other than the one that may be public. When it rejects, the new copy
   * gets no link. A failure on that path may carry `ShareError.stopped` and `ShareError.left`.
   */
  update(r: ShareRecord, docx: Uint8Array, moved?: (copy: UploadedCopy) => Promise<void>): Promise<{ remoteId: string; permissionId: string | null; link: string | null; linkChanged: boolean }>;
  /** Google Docs only: OneDrive links are view only. */
  setAccess?(r: ShareRecord, access: LinkAccess): Promise<void>;
  /**
   * Removes the "anyone with the link" permission and resolves only when the service has answered
   * that the copy has none (one already gone counts as done). A copy the signed-in account cannot
   * see is ShareError('gone'), never "stopped": it may be in another account, still shared. Where
   * a record can have more than one copy (Google, after an update by new copy), every copy that
   * carries the record's mark is stopped.
   */
  stop(r: ShareRecord): Promise<void>;
  /**
   * To the Drive trash or the OneDrive recycle bin, only after `stop` (F20): a copy whose link
   * still works is refused. One already in the trash counts as done; one the signed-in account
   * cannot see is ShareError('gone').
   */
  deleteCopy(r: ShareRecord): Promise<void>;
}

/** The plan's words for each link choice in the Share dialog. */
export const linkChoiceText: Record<LinkWhere, { label: string; notSetUp: string }> = {
  gdocs: { label: 'As a Google Docs link', notSetUp: 'Google Docs links are not set up on this copy of Inkcomplete.' },
  onedrive: { label: 'As a OneDrive link', notSetUp: 'OneDrive links are not set up on this copy of Inkcomplete.' },
};
