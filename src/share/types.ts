// The record of one shared copy (step 11, plan D12, preflight F3): a file in the book,
// shares/<id>.md. It says what was shared, where the copy is and what became of it; it never holds
// the writer's text, and never a sign-in token (constraint 8).

/** Where a copy went: a Google Doc, a file in OneDrive, the browser's share menu (`device`), or a download to attach to an email. */
export type ShareWhere = 'gdocs' | 'onedrive' | 'email' | 'device';

export interface ShareOptions {
  sceneTitles: boolean;
  /** Whether the copy holds the writer's open notes. Off unless the writer ticked the box for this copy. */
  notes: boolean;
  paper: 'a4' | 'letter';
  cover: boolean;
}

export interface ShareRecord {
  /** The record's own id, the name of its file: 12 characters a-z, 0-9. */
  id: string;
  what: { kind: 'book' } | { kind: 'chapter'; chapterId: string };
  /** The copy's title as it was when shared: "The Crossing" or "The Crossing - Chapter 3: The Storm". */
  title: string;
  where: ShareWhere;
  /** What anyone with the link may do; null for a copy with no link (email, device, a OneDrive copy shared from OneDrive itself). */
  access: 'view' | 'comment' | null;
  /** The link, kept only as https on a host `where` can have made (F8); null when there is none or it was refused. */
  link: string | null;
  /** The copy's id in the writer's Drive or OneDrive; null for email and device. */
  remoteId: string | null;
  /** The id of the "anyone with the link" permission; null when the app made no link. */
  permissionId: string | null;
  fileName: string;
  options: ShareOptions;
  /** Times are ISO 8601 with a zone. */
  sharedAt: string;
  updatedAt: string;
  /** When the link that `link`, `remoteId` and `permissionId` describe was made; null when the app made none. */
  linkCreatedAt: string | null;
  accessChangedAt: string | null;
  stoppedAt: string | null;
  copyDeletedAt: string | null;
  /** Set by "Remove from this list": the record stays in the book (records are never deleted), the list leaves it out. */
  removedAt: string | null;
  /** Front-matter keys this version does not know, kept and written back after its own. */
  extra?: Record<string, unknown>;
}
