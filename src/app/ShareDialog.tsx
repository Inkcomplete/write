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
// Link choices (Google Docs, OneDrive) come from targets.ts, empty until T5 and T6 add theirs; the
// dialog already shows such a choice, its access and the link warning before `Share` (F24).
//
// Nothing here makes a request. Sharing writes only its share record (constraint 3), through the
// store's saveShare, and asks for a sync of it.
import { useEffect, useId, useRef, useState } from 'react';
import Modal from './Modal';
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
import { linkChoiceText, type LinkAccess, type LinkTarget, type LinkWhere } from '../share/targets';
import { LINK_TARGETS } from './shareTargets';
import { timeAfter } from '../share/shareRecord';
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
} as const;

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
  | { kind: 'fallback'; made: Made; listed: boolean | null };

/**
 * Writes the record of a copy handed over (where: email or device). A save can fail after the copy
 * left (a storage refusal, a record changed meanwhile): the list is read again and the save tried
 * once more before the writer is told. Resolves whether the record is in the book.
 */
async function recordShare(projectId: string, made: Made, where: 'email' | 'device'): Promise<boolean> {
  const at = timeAfter(null, new Date());
  const record: ShareRecord = {
    id: newId(),
    what: made.what,
    title: made.title,
    where,
    access: null,
    link: null,
    remoteId: null,
    permissionId: null,
    fileName: made.file.name,
    options: made.options,
    sharedAt: at,
    updatedAt: at,
    linkCreatedAt: null,
    accessChangedAt: null,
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
    console.error(first);
    try {
      if ((await store.listShares(projectId)).some((r) => r.id === record.id)) return true;
      await save();
      return true;
    } catch (second) {
      console.error(second);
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
  const [problem, setProblem] = useState<string | null>(null);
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
    void recordShare(projectId, made, 'email').then((listed) => {
      if (open.current) setStage((s) => (s.kind === 'fallback' && s.made === made ? { ...s, listed } : s));
    });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    // A link choice is made by its target (T5, T6); none is offered yet.
    if (choices.how !== 'email') return;
    setBusy(true);
    setProblem(null);
    const author = rememberedAuthor(projectId) || (manifest ? (detailsOf(manifest).author ?? '') : '');
    const options: ShareRecord['options'] = { sceneTitles: choices.sceneTitles, notes: choices.notes, paper: choices.paper, cover: withCover && choices.cover };
    try {
      const file = await makeWordFile(projectId, { what: chapter?.id ?? 'book', ...options, author });
      if (!open.current) return;
      if (!file) {
        setProblem(SHARE_TEXT.nothing);
        return;
      }
      const made: Made = { file, title: shareTitle, what: chapter ? { kind: 'chapter', chapterId: chapter.id } : { kind: 'book' }, options };
      if (canShare(fileOf(file))) setStage({ kind: 'ready', made, sending: false });
      else fallBack(made);
    } catch (err) {
      console.error(err);
      if (open.current) setProblem(SHARE_TEXT.failed);
    } finally {
      if (open.current) setBusy(false);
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
        const listed = await recordShare(projectId, made, 'device');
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
              onChoose={() => set('how', t.where)}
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
          {busy ? SHARE_TEXT.making : ''}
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
              <input type="radio" name="share-access" checked={access === a} onChange={() => onAccess(a)} />
              {SHARE_TEXT[a]}
            </label>
          ))}
        </fieldset>
      )}
      {chosen && target.where === 'onedrive' && <p className="field-help">{SHARE_TEXT.onedriveAccess}</p>}
    </div>
  );
}

/** The Word file as the browser's share menu takes it. */
const fileOf = (file: WordFile): File => new File([file.bytes as BlobPart], file.name, { type: file.type });
