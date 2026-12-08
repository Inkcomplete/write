// The Share dialog (step 11, plan Task 9; preflight F6, F9, F10, F24, F30, F31). The writer chooses
// what to share (the whole book or one chapter, a top-level folder), how, and with which options;
// nothing leaves the device without a press on `Share`, and then, where the browser's share menu
// takes the file, a second press on `Send it…` (F9).
//
// F24: `By email` is preselected every time; `Include open notes` is off every time and none of the
// choices is remembered. The copy is a snapshot, and the dialog says so before anything is shared.
// The Word file is makeWordFile's, exactly the Word export's (F10): pictures and the cover as there,
// note pages, the story bible and the trash never, open notes only when ticked.
//
// By email (D17, F9, F31): where the browser's share menu takes a Word file, `Share` makes the copy
// and `Send it…` hands it to the menu inside that click; the record (where: device) is written when
// the menu says it went. Elsewhere (most computers) the file is downloaded at once and the screen
// `Send it by email` offers a mail link with the title only (F30); the record (where: email) is
// written when the file was downloaded: it says a copy was handed over, not that it was sent.
//
// Link choices (Google Docs; OneDrive comes in T6) are the targets of shareTargets.ts; the dialog
// shows such a choice, its access and the link warning before `Share` (F24). Choosing one loads
// its sign-in script and nothing more (F16). `Share` then, inside that click, asks the target to
// sign in (the only moment a sign-in window may open), makes the Word copy, and hands it to the
// target, which uploads it and makes the link. The done screen shows the link, who can open it and
// where the copy is kept.
//
// A link is public, so it is never lost track of: once the target has made it (or may have: the
// answer was lost), the record is written even if the dialog was closed meanwhile; if the record
// cannot be written, the screen still shows the link and says it is not in the list. Closing the
// dialog before the link is made means no link is made. Nothing about a link, a copy's name or the
// text is logged.
//
// The email path makes no request. Requests on a link path are the target's own, from the click
// on `Share`. Sharing writes only its share record (constraint 3), through the store's saveShare,
// and asks for a sync of it.
import { useEffect, useId, useRef, useState } from 'react';
import Modal from './Modal';
import ExternalLink from './ExternalLink';
import { useProject } from './useProject';
import { getStore } from './store';
import { download } from './download';
import { makeWordFile, type WordFile } from './wordFile';
import { EXPORT_TEXT, rememberedAuthor } from './ExportDialog';
import { chapterChoices } from '../export/manuscript';
import { coverOf } from '../project/manifest';
import { detailsOf } from '../project/details';
import { newId } from '../project/ids';
import { requestSync } from '../sync/syncScheduler';
import { canShare, emailFallbackLink, sendWithShareMenu } from '../share/emailShare';
import { ShareError, linkChoiceText, type LinkAccess, type LinkTarget, type LinkWhere } from '../share/targets';
import { LINK_TARGETS } from './shareTargets';
import { linkOf, timeAfter } from '../share/shareRecord';
import type { ShareRecord } from '../share/types';

const q = (title: string) => `“${title}”`;

export const SHARE_TEXT = {
  menuItem: 'Share this chapter…',
  title: (title: string) => `Share ${q(title)}`,
  what: 'What to share',
  wholeBook: 'The whole book',
  how: 'How to share',
  email: 'By email',
  emailHelp: 'A copy sent by email cannot be taken back.',
  access: 'Anyone with the link can',
  view: 'View',
  comment: 'Comment',
  onedriveAccess: 'Anyone with the link can view.',
  /** Preflight N1, section F 5. */
  commentHelp: 'Comments stay in the Google Doc. Inkcomplete does not bring them back.',
  linkWarning: 'Anyone who has the link can open this copy without signing in, and can pass the link on.',
  sceneTitles: 'Include scene titles',
  cover: EXPORT_TEXT.cover,
  notes: EXPORT_TEXT.notes,
  notesHelp: EXPORT_TEXT.notesHelp,
  paper: 'Paper size',
  a4: 'A4',
  letter: 'US Letter',
  /** What goes in (the Word export's own sentences, without its first). */
  leftOut: 'Note pages, notes, the story bible and the trash are left out.',
  leftOutWithNotes: 'Note pages, the story bible and the trash are left out. Open notes are included as comments.',
  snapshotLink: 'This shares a copy of the text as it is now. Changes you make later are not sent until you choose “Update the shared copy”.',
  snapshotEmail: 'This shares a copy of the text as it is now. Changes you make later are not in it.',
  share: 'Share',
  cancel: 'Cancel',
  making: 'Making the Word copy…',
  ready: 'The copy is ready.',
  send: 'Send it…',
  shared: (title: string) => `Shared ${q(title)}.`,
  done: 'Done',
  fallbackHeading: 'Send it by email',
  fallbackText: (fileName: string) =>
    `Your browser cannot attach the file to an email by itself. The file ${q(fileName)} has been downloaded. Choose “Write the email”, then attach the file to it yourself.`,
  writeEmail: 'Write the email',
  downloadAgain: 'Download again',
  nothing: 'There is nothing to share yet.',
  failed: 'Could not make the Word copy.',
  notListed: 'This copy could not be added to the list of what you have shared from this book.',
  makingLink: 'Making the link…',
  linkLabel: 'Link',
  copyLink: 'Copy link',
  copied: 'Copied.',
  copyFailed: 'The link could not be copied for you. It is selected: copy it yourself.',
  open: 'Open',
  canView: 'Anyone who has this link can view this copy.',
  canComment: 'Anyone who has this link can view and comment on this copy.',
  /** F24, section F 3: said wherever a copy made with notes is shown. */
  withNotes: 'Includes your open notes',
  failedLink: 'Something went wrong. Try again.',
  /** The link request was sent and its answer never came: the copy may be open to anyone with the link. */
  unsureHeading: 'The link may have been made',
} as const;

/** The words of each link target's own screens. */
export const LINK_TEXT: Record<LinkWhere, { uploading: string; doneHeading: string; kept: string; leftPrivate: string; unsure: string }> = {
  gdocs: {
    uploading: 'Uploading to your Google Drive…',
    doneHeading: 'Shared as a Google Doc',
    kept: 'It is kept in your Google Drive, in Inkcomplete › Shared copies.',
    leftPrivate: 'The copy is in your Drive, not shared.',
    unsure:
      'The copy is in your Google Drive, but the connection was lost before Google said whether the link was made. Treat the link as working: anyone who has it may be able to open this copy.',
  },
  onedrive: {
    uploading: 'Uploading to your OneDrive…',
    doneHeading: 'Shared as a OneDrive link',
    kept: 'It is kept in your OneDrive, in Inkcomplete’s own folder in Apps, in Shared copies.',
    leftPrivate: 'The copy is in your OneDrive, not shared.',
    unsure:
      'The copy is in your OneDrive, but the connection was lost before Microsoft said whether the link was made. Treat the link as working: anyone who has it may be able to open this copy.',
  },
};

type How = 'email' | LinkWhere;

/** What the writer chose, kept only while the dialog is open (F24: nothing is remembered). */
interface Choices {
  /** 'book', or the id of a top-level folder. */
  what: string;
  how: How;
  access: LinkAccess;
  sceneTitles: boolean;
  notes: boolean;
  paper: 'a4' | 'letter';
  cover: boolean;
}

/** The copy, made and named. */
interface Made {
  file: WordFile;
  title: string;
  what: ShareRecord['what'];
  options: ShareRecord['options'];
}

type Stage =
  | { kind: 'choose' }
  | { kind: 'ready'; made: Made; sending: boolean }
  | { kind: 'done'; made: Made; listed: boolean }
  | { kind: 'fallback'; made: Made; listed: boolean | null }
  /** A copy behind a link. `unsure`: the link may have been made (the answer was lost). `link` is null when it cannot be shown. */
  | { kind: 'linked'; made: Made; where: LinkWhere; access: LinkAccess; link: string | null; unsure: boolean; listed: boolean };

/** What the status line says while `Share` works. */
type Progress = 'making' | 'upload' | 'link';

/** Where a copy went, for its record: handed over on this device, or put behind a link. */
type Placed =
  | { where: 'email' | 'device' }
  | {
      where: LinkWhere;
      id: string;
      access: LinkAccess;
      remoteId: string;
      permissionId: string | null;
      /** As it can be shown and stored, or null. */
      link: string | null;
      /** Whether a link was made, or may have been: the record then counts as an active link. */
      shared: boolean;
    };

/**
 * Writes the record of a copy: handed over (where: email or device), or behind a link. A save can
 * fail after the copy left or the link was made (a storage refusal, a record changed meanwhile:
 * ShareNotSavedError): the list is read again and the save tried once more before the writer is
 * told. Resolves whether the record is in the book.
 */
async function recordShare(projectId: string, made: Made, placed: Placed): Promise<boolean> {
  const at = timeAfter(null, new Date());
  const linked = 'id' in placed ? placed : null;
  const hasLink = linked !== null && linked.shared;
  const record: ShareRecord = {
    id: linked?.id ?? newId(),
    what: made.what,
    title: made.title,
    where: placed.where,
    access: hasLink ? linked.access : null,
    link: linked?.link ?? null,
    remoteId: linked?.remoteId ?? null,
    permissionId: linked?.permissionId ?? null,
    fileName: made.file.name,
    options: made.options,
    sharedAt: at,
    updatedAt: at,
    linkCreatedAt: hasLink ? at : null,
    accessChangedAt: hasLink ? at : null,
    stoppedAt: null,
    copyDeletedAt: null,
    removedAt: null,
  };
  const store = getStore();
  const save = async () => {
    await store.saveShare(projectId, record, { newLink: true });
    requestSync('edit');
  };
  try {
    await save();
    return true;
  } catch (first) {
    // Only what kind of error it was: a record holds a link, and nothing of one goes into a log.
    console.error('The share record was not saved.', first instanceof Error ? first.name : typeof first);
    try {
      if ((await store.listShares(projectId)).some((r) => r.id === record.id)) return true;
      await save();
      return true;
    } catch (second) {
      console.error('The share record was not saved.', second instanceof Error ? second.name : typeof second);
      return false;
    }
  }
}

export default function ShareDialog({
  projectId,
  chapterId = null,
  targets = LINK_TARGETS,
  onClose,
}: {
  projectId: string;
  /** The chapter the dialog was opened from (`Share this chapter…`), preselected; null for the whole book. */
  chapterId?: string | null;
  /** The link choices offered; targets.ts's list (a test passes its own). */
  targets?: readonly LinkTarget[];
  /** The dialog is done; the opener puts focus back. */
  onClose(): void;
}) {
  const titleId = useId();
  const howId = useId();
  const accessId = useId();
  const emailHelpId = useId();
  const notesHelpId = useId();
  const leftOutId = useId();
  const snapshotId = useId();
  const warningId = useId();
  const manifest = useProject((s) => (s.manifest?.id === projectId ? s.manifest : null));
  const index = useProject((s) => s.index);
  const chapters = manifest ? chapterChoices({ manifest, index }) : [];
  const bookTitle = manifest?.title ?? '';
  const hasCover = manifest ? coverOf(manifest) !== undefined : false;
  const [choices, setChoices] = useState<Choices>(() => ({
    what: chapterId !== null && chapters.some((c) => c.id === chapterId) ? chapterId : 'book',
    how: 'email',
    access: 'view',
    sceneTitles: false,
    notes: false,
    paper: 'a4',
    cover: true,
  }));
  const [stage, setStage] = useState<Stage>({ kind: 'choose' });
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress>('making');
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');
  const linkId = useId();
  const linkField = useRef<HTMLInputElement | null>(null);
  const set = <K extends keyof Choices>(key: K, value: Choices[K]) => setChoices((c) => ({ ...c, [key]: value }));

  // Closing (Cancel, Escape, leaving the screen) while the copy is made: nothing is shared afterwards.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const close = () => {
    open.current = false;
    onClose();
  };

  // Each new screen starts with focus on its first action (the dialog itself focuses its first control on opening).
  const firstAction = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (stage.kind !== 'choose') firstAction.current?.focus();
  }, [stage.kind]);

  const chapter = choices.what === 'book' ? null : (chapters.find((c) => c.id === choices.what) ?? null);
  const shareTitle = chapter ? `${bookTitle} - ${chapter.title}` : bookTitle;
  const link = choices.how !== 'email' ? choices.how : null;
  const withCover = hasCover && chapter === null;

  /** Hands the file over by download and shows the email screen; the record says where: email. */
  const fallBack = (made: Made) => {
    download(made.file.bytes, made.file.name, made.file.type);
    setStage({ kind: 'fallback', made, listed: null });
    void recordShare(projectId, made, { where: 'email' }).then((listed) => {
      if (open.current) setStage((s) => (s.kind === 'fallback' && s.made === made ? { ...s, listed } : s));
    });
  };

  /**
   * Hands the copy to a link target and records what came of it. A link that was made, or may have
   * been, is recorded whether or not the dialog is still open; only the screen depends on that.
   */
  const shareByLink = async (target: LinkTarget, made: Made) => {
    const id = newId();
    const access: LinkAccess = target.where === 'gdocs' ? choices.access : 'view';
    const show = (copy: { remoteId: string; permissionId: string | null; link: string | null }, unsure: boolean) => {
      // Only a link the record can hold and the screen can show (https, on the target's own hosts).
      const link = linkOf(target.where, copy.link);
      return recordShare(projectId, made, { where: target.where, id, access, remoteId: copy.remoteId, permissionId: copy.permissionId, link, shared: unsure || copy.link !== null }).then((listed) => {
        if (open.current) setStage({ kind: 'linked', made, where: target.where, access, link, unsure, listed });
      });
    };
    try {
      const copy = await target.create(
        // Closed before the link is made: no link is made.
        { shareId: id, bookId: projectId, name: made.file.name.replace(/\.docx$/i, ''), docx: made.file.bytes, access, cancelled: () => !open.current },
        (step) => {
          if (open.current) setProgress(step);
        },
      );
      await show(copy, false);
    } catch (err) {
      const left = err instanceof ShareError ? err.left : undefined;
      // Sent, and no answer: the copy may be open to anyone who has the link. It is listed as shared, so that it can be stopped.
      if (left?.linkState === 'unknown') {
        await show({ remoteId: left.remoteId, permissionId: null, link: left.link }, true);
        return;
      }
      if (!open.current) return;
      if (!(err instanceof ShareError)) {
        // Only what kind of error: its text is not logged.
        console.error('Sharing by link failed.', err instanceof Error ? err.name : typeof err);
        setProblem(SHARE_TEXT.failedLink);
      } else if (left && err.code !== 'not-allowed') {
        // A private copy was left behind: say where it is.
        setProblem(`${err.message} ${LINK_TEXT[target.where].leftPrivate}`);
      } else {
        setProblem(err.message);
      }
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const target = choices.how === 'email' ? null : (targets.find((t) => t.where === choices.how) ?? null);
    if (choices.how !== 'email' && !target?.isConfigured()) return;
    // Inside the click, before any awaited work: the only moment a sign-in window may open.
    const signedIn = target?.signIn ? target.signIn() : Promise.resolve();
    signedIn.catch(() => undefined);
    setBusy(true);
    setProgress('making');
    setProblem(null);
    const author = rememberedAuthor(projectId) || (manifest ? (detailsOf(manifest).author ?? '') : '');
    const options: ShareRecord['options'] = { sceneTitles: choices.sceneTitles, notes: choices.notes, paper: choices.paper, cover: withCover && choices.cover };
    try {
      let file: WordFile | null;
      try {
        file = await makeWordFile(projectId, { what: chapter?.id ?? 'book', ...options, author });
      } catch (err) {
        console.error(err);
        if (open.current) setProblem(SHARE_TEXT.failed);
        return;
      }
      if (!open.current) return;
      if (!file) {
        setProblem(SHARE_TEXT.nothing);
        return;
      }
      const made: Made = { file, title: shareTitle, what: chapter ? { kind: 'chapter', chapterId: chapter.id } : { kind: 'book' }, options };
      if (target) {
        try {
          await signedIn;
        } catch (err) {
          if (open.current) setProblem(err instanceof ShareError ? err.message : SHARE_TEXT.failedLink);
          return;
        }
        if (!open.current) return;
        await shareByLink(target, made);
      } else if (canShare(fileOf(file))) setStage({ kind: 'ready', made, sending: false });
      else fallBack(made);
    } finally {
      if (open.current) setBusy(false);
    }
  };

  /** `Copy link`: the Clipboard API; where the browser refuses it, the link is selected in its field to copy by hand. */
  const copyLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied('yes');
    } catch {
      linkField.current?.focus();
      linkField.current?.select();
      setCopied('failed');
    }
  };

  /** The second click (F9): the share menu opens inside it. */
  const send = (made: Made) => {
    if (stage.kind !== 'ready' || stage.sending) return;
    setStage({ kind: 'ready', made, sending: true });
    void sendWithShareMenu(fileOf(made.file), made.title).then(async (result) => {
      if (!open.current) return;
      if (result === 'cancelled') setStage({ kind: 'ready', made, sending: false });
      else if (result === 'refused') fallBack(made);
      else {
        setStage({ kind: 'done', made, listed: true });
        const listed = await recordShare(projectId, made, { where: 'device' });
        if (open.current && !listed) setStage({ kind: 'done', made, listed });
      }
    });
  };

  if (stage.kind === 'fallback') {
    const { made } = stage;
    return (
      <Modal labelledBy={titleId} onClose={close} className="dialog export-dialog share-dialog">
        <h2 id={titleId}>{SHARE_TEXT.fallbackHeading}</h2>
        <p>{SHARE_TEXT.fallbackText(made.file.name)}</p>
        {made.file.leftOut && <p className="field-help">{made.file.leftOut}</p>}
        {stage.listed === false && (
          <p role="alert" className="error">
            {SHARE_TEXT.notListed}
          </p>
        )}
        <div className="dialog-actions">
          <a ref={(el) => void (firstAction.current = el)} className="button-link btn-primary" href={emailFallbackLink(made.title)}>
            {SHARE_TEXT.writeEmail}
          </a>
          <button type="button" onClick={() => download(made.file.bytes, made.file.name, made.file.type)}>
            {SHARE_TEXT.downloadAgain}
          </button>
          <button type="button" onClick={close}>
            {SHARE_TEXT.done}
          </button>
        </div>
      </Modal>
    );
  }

  if (stage.kind === 'linked') {
    const { made, link } = stage;
    const text = LINK_TEXT[stage.where];
    return (
      <Modal labelledBy={titleId} onClose={close} className="dialog export-dialog share-dialog">
        <h2 id={titleId}>{stage.unsure ? SHARE_TEXT.unsureHeading : text.doneHeading}</h2>
        {stage.unsure && (
          <p role="alert" className="share-warning">
            {text.unsure}
          </p>
        )}
        {link !== null && (
          <>
            <div className="field">
              <label htmlFor={linkId}>{SHARE_TEXT.linkLabel}</label>
              <input id={linkId} ref={linkField} type="text" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
            </div>
            <div className="share-link-actions">
              <button ref={(el) => void (firstAction.current = el)} type="button" onClick={() => void copyLink(link)}>
                {SHARE_TEXT.copyLink}
              </button>
              <ExternalLink href={link} className="button-link">
                {SHARE_TEXT.open}
              </ExternalLink>
              <span role="status">{copied === 'yes' ? SHARE_TEXT.copied : copied === 'failed' ? SHARE_TEXT.copyFailed : ''}</span>
            </div>
          </>
        )}
        {!stage.unsure && <p>{stage.access === 'comment' ? SHARE_TEXT.canComment : SHARE_TEXT.canView}</p>}
        {stage.access === 'comment' && <p className="field-help">{SHARE_TEXT.commentHelp}</p>}
        {made.options.notes && <p>{SHARE_TEXT.withNotes}</p>}
        <p className="field-help">{SHARE_TEXT.snapshotLink}</p>
        <p className="field-help">{text.kept}</p>
        {made.file.leftOut && <p className="field-help">{made.file.leftOut}</p>}
        {!stage.listed && (
          <p role="alert" className="error">
            {SHARE_TEXT.notListed}
          </p>
        )}
        <div className="dialog-actions">
          <button ref={link === null ? (el) => void (firstAction.current = el) : undefined} type="button" className="btn-primary" onClick={close}>
            {SHARE_TEXT.done}
          </button>
        </div>
      </Modal>
    );
  }

  if (stage.kind === 'ready' || stage.kind === 'done') {
    const { made } = stage;
    return (
      <Modal labelledBy={titleId} onClose={close} className="dialog export-dialog share-dialog">
        <h2 id={titleId}>{SHARE_TEXT.title(made.title)}</h2>
        <p role="status">{stage.kind === 'ready' ? SHARE_TEXT.ready : SHARE_TEXT.shared(made.title)}</p>
        {made.file.leftOut && <p className="field-help">{made.file.leftOut}</p>}
        {stage.kind === 'done' && !stage.listed && (
          <p role="alert" className="error">
            {SHARE_TEXT.notListed}
          </p>
        )}
        <div className="dialog-actions">
          {stage.kind === 'ready' ? (
            <>
              <button
                ref={(el) => void (firstAction.current = el)}
                type="button"
                className="btn-primary"
                aria-disabled={stage.sending || undefined}
                onClick={() => send(made)}
              >
                {SHARE_TEXT.send}
              </button>
              <button type="button" onClick={close}>
                {SHARE_TEXT.cancel}
              </button>
            </>
          ) : (
            <button ref={(el) => void (firstAction.current = el)} type="button" className="btn-primary" onClick={close}>
              {SHARE_TEXT.done}
            </button>
          )}
        </div>
      </Modal>
    );
  }

  const shareDescribedBy = [leftOutId, snapshotId, ...(link ? [warningId] : [])].join(' ');
  return (
    <Modal labelledBy={titleId} onClose={close} className="dialog export-dialog share-dialog">
      <h2 id={titleId}>{SHARE_TEXT.title(shareTitle)}</h2>
      <form className="dialog-form" noValidate onSubmit={(e) => void submit(e)}>
        <div className="field">
          <label htmlFor="share-what">{SHARE_TEXT.what}</label>
          <select id="share-what" value={choices.what} onChange={(e) => set('what', e.target.value)}>
            <option value="book">{SHARE_TEXT.wholeBook}</option>
            {chapters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="share-how" role="radiogroup" aria-labelledby={howId}>
          <legend id={howId}>{SHARE_TEXT.how}</legend>
          <div className="share-choice">
            <label>
              <input type="radio" name="share-how" checked={choices.how === 'email'} aria-describedby={emailHelpId} onChange={() => set('how', 'email')} />
              {SHARE_TEXT.email}
            </label>
            <p id={emailHelpId} className="field-help">
              {SHARE_TEXT.emailHelp}
            </p>
          </div>
          {targets.map((t) => (
            <LinkChoice
              key={t.where}
              target={t}
              chosen={choices.how === t.where}
              onChoose={() => {
                set('how', t.where);
                // F16: so that the sign-in window can open inside the click on Share. Nothing else is asked for before that click.
                t.preload?.();
              }}
              access={choices.access}
              onAccess={(a) => set('access', a)}
              accessId={accessId}
            />
          ))}
        </fieldset>
        {link && (
          <p id={warningId} className="share-warning">
            {SHARE_TEXT.linkWarning}
          </p>
        )}
        <div className="field-check">
          <label>
            <input type="checkbox" checked={choices.sceneTitles} onChange={(e) => set('sceneTitles', e.target.checked)} />
            {SHARE_TEXT.sceneTitles}
          </label>
        </div>
        {withCover && (
          <div className="field-check">
            <label>
              <input type="checkbox" checked={choices.cover} onChange={(e) => set('cover', e.target.checked)} />
              {SHARE_TEXT.cover}
            </label>
          </div>
        )}
        <div className="field-check">
          <label>
            <input type="checkbox" checked={choices.notes} aria-describedby={notesHelpId} onChange={(e) => set('notes', e.target.checked)} />
            {SHARE_TEXT.notes}
          </label>
          <p id={notesHelpId} className="field-help">
            {SHARE_TEXT.notesHelp}
          </p>
        </div>
        <fieldset className="export-paper">
          <legend>{SHARE_TEXT.paper}</legend>
          {(['a4', 'letter'] as const).map((p) => (
            <label key={p}>
              <input type="radio" name="share-paper" checked={choices.paper === p} onChange={() => set('paper', p)} />
              {SHARE_TEXT[p]}
            </label>
          ))}
        </fieldset>
        <p id={leftOutId} className="field-help">
          {choices.notes ? SHARE_TEXT.leftOutWithNotes : SHARE_TEXT.leftOut}
        </p>
        <p id={snapshotId} className="field-help">
          {link ? SHARE_TEXT.snapshotLink : SHARE_TEXT.snapshotEmail}
        </p>
        <p role="status" className="field-help">
          {!busy ? '' : progress === 'making' || !link ? SHARE_TEXT.making : progress === 'upload' ? LINK_TEXT[link].uploading : SHARE_TEXT.makingLink}
        </p>
        {problem && (
          <p role="alert" className="error">
            {problem}
          </p>
        )}
        <div className="dialog-actions">
          <button type="submit" className="btn-primary" aria-disabled={busy || undefined} aria-describedby={shareDescribedBy}>
            {SHARE_TEXT.share}
          </button>
          <button type="button" onClick={close}>
            {SHARE_TEXT.cancel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** A link choice (Google Docs, OneDrive): disabled with its sentence when this copy has no client id for it. */
function LinkChoice({
  target,
  chosen,
  onChoose,
  access,
  onAccess,
  accessId,
}: {
  target: LinkTarget;
  chosen: boolean;
  onChoose(): void;
  access: LinkAccess;
  onAccess(a: LinkAccess): void;
  accessId: string;
}) {
  const helpId = useId();
  const commentHelpId = useId();
  const text = linkChoiceText[target.where];
  const configured = target.isConfigured();
  return (
    <div className="share-choice">
      <label>
        <input type="radio" name="share-how" checked={chosen} disabled={!configured} aria-describedby={configured ? undefined : helpId} onChange={onChoose} />
        {text.label}
      </label>
      {!configured && (
        <p id={helpId} className="field-help">
          {text.notSetUp}
        </p>
      )}
      {chosen && target.where === 'gdocs' && (
        <fieldset className="export-paper share-access" role="radiogroup" aria-labelledby={accessId}>
          <legend id={accessId}>{SHARE_TEXT.access}</legend>
          {(['view', 'comment'] as const).map((a) => (
            <label key={a}>
              <input type="radio" name="share-access" checked={access === a} aria-describedby={a === 'comment' ? commentHelpId : undefined} onChange={() => onAccess(a)} />
              {SHARE_TEXT[a]}
            </label>
          ))}
          <p id={commentHelpId} className="field-help">
            {SHARE_TEXT.commentHelp}
          </p>
        </fieldset>
      )}
      {chosen && target.where === 'onedrive' && <p className="field-help">{SHARE_TEXT.onedriveAccess}</p>}
    </div>
  );
}

/** The Word file as the browser's share menu takes it. */
const fileOf = (file: WordFile): File => new File([file.bytes as BlobPart], file.name, { type: file.type });
