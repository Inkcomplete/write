// The places a shared copy can be put behind a link (step 11, plan Task 10's LinkTarget as changed
// by preflight F1, F18, F20, F35). The Share dialog offers a link choice only for a target in
// LINK_TARGETS, so while the list is empty it offers email alone; Google Docs (T5) and OneDrive (T6)
// each add theirs. A target in the list that is not set up on this copy (no client id) is shown,
// disabled, with its `notSetUp` sentence.
//
// This module makes no request and reads no store: a target does its own requests, only from the
// writer's click on that action (F15, F24).
import type { ShareRecord } from './types';

export type LinkWhere = 'gdocs' | 'onedrive';
export type LinkAccess = 'view' | 'comment';

/** Why a target could not do what it was asked (F18, F35). The message is for the screen: it never holds a token, a link or a response body. */
export type ShareErrorCode = 'signin' | 'offline' | 'not-allowed' | 'gone' | 'full' | 'too-large' | 'refused';

export class ShareError extends Error {
  constructor(
    readonly code: ShareErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ShareError';
  }
}

/** A copy behind a link; or, for a OneDrive copy Microsoft would not link (F1.3), the copy alone with the address to open it in OneDrive. */
export type MadeCopy =
  | { remoteId: string; permissionId: string; link: string }
  | { remoteId: string; permissionId: null; link: null; openUrl: string };

export interface LinkTarget {
  where: LinkWhere;
  /** False when this copy of Inkcomplete has no client id for it: the choice is shown disabled. */
  isConfigured(): boolean;
  create(
    input: { shareId: string; bookId: string; name: string; docx: Uint8Array; access: LinkAccess },
    step: (s: 'upload' | 'link') => void,
  ): Promise<MadeCopy>;
  update(r: ShareRecord, docx: Uint8Array): Promise<{ remoteId: string; permissionId: string | null; link: string | null; linkChanged: boolean }>;
  /** Google Docs only: OneDrive links are view only. */
  setAccess?(r: ShareRecord, access: LinkAccess): Promise<void>;
  /** Removes the "anyone with the link" permission; one already gone counts as done. */
  stop(r: ShareRecord): Promise<void>;
  /** To the Drive trash or the OneDrive recycle bin, only after `stop` (F20); a copy already gone counts as done. */
  deleteCopy(r: ShareRecord): Promise<void>;
}

/** The link targets this build offers, in the order the dialog lists them. None yet (T5 and T6 add theirs). */
export const LINK_TARGETS: readonly LinkTarget[] = [];

/** The plan's words for each link choice in the Share dialog. */
export const linkChoiceText: Record<LinkWhere, { label: string; notSetUp: string }> = {
  gdocs: { label: 'As a Google Docs link', notSetUp: 'Google Docs links are not set up on this copy of Inkcomplete.' },
  onedrive: { label: 'As a OneDrive link', notSetUp: 'OneDrive links are not set up on this copy of Inkcomplete.' },
};
