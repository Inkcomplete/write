// The options dialog for a novel's Word, Markdown and e-book exports (step 6, Task 8; F30, F36, F37,
// F51, G5; the e-book from step 9, F11, F13, F15, F23, F33, F34).
// Opened from the novel's Export menu. It reads the book (loadBookScenes flushes the waiting save
// first) and hands the file to the browser: it writes nothing to the book, asks for no sync and
// sends nothing anywhere. The choices are remembered per book on this device only (localStorage,
// never in settings, never in the book); the author too (G5: project.json is unchanged). Step 9: the
// Word dialog's author starts with the book's own (Book details) when this device remembers none.
//
// The e-book (step 9): made by makeEpub (exportBook.ts), which decides what goes in; the dialog shows
// a checklist of the book's details, asks before a download that would leave pictures out, and
// hands the file to the browser.
//
// Pictures (step 7, F8, F27, G8): the pictures a part of the book uses go in the Word file, and
// the cover as its first page when `Include the cover` is ticked (shown for a whole-book Word export
// of a book with a cover; on by default). With pictures, the Markdown export is a zip of book.md and
// images/. A picture whose bytes are not on this device is left out, and the result line says how
// many were left out and why. Bytes are read from this device's store only.
//
// The Word file is made by makeWordFile (wordFile.ts, step 11 F10), the one builder sharing uses
// too. `Include open notes` (Word only, step 11 D11, F24, F25) is off each time the dialog opens and
// is not among the remembered choices: open notes leave the device only when the writer ticks it.
import { useEffect, useId, useRef, useState } from 'react';
import Modal from './Modal';
import ConfirmDialog from './ConfirmDialog';
import { detailsHref, focusHeadingOnArrival } from './router';
import { browserLanguage, decorativePictures, makeEpub, type MadeEpub } from './exportBook';
import { detailsOf, languageName } from '../project/details';
import { useProject } from './useProject';
import { loadBookScenes } from './bookScenes';
import { download } from './download';
import { buildManuscript, chapterChoices } from '../export/manuscript';
import { makeWordFile } from './wordFile';
import { buildMarkdown, buildMarkdownZip } from '../export/markdown';
import { coverOf } from '../project/manifest';
import { exportFileName } from '../export/fileName';
import { countWords } from '../project/wordCount';
import { EXPORT_CHOICES_KEY_PREFIX } from './exportChoicesKey';
import { gatherPictures, leftOutText, willLeaveOutText } from './exportPictures';

export type ManuscriptFormat = 'docx' | 'md' | 'epub';
type Paper = 'a4' | 'letter';

/** `localStorage` key prefix, per book. Never in settings, never synced, never in a zip. */
export { EXPORT_CHOICES_KEY_PREFIX };
/** Moved to exportPictures.ts (step 9, F11); still exported here for the dialog's callers. */
export { leftOutText };

interface Choices {
  /** 'book', or the id of a top-level folder. */
  what: string;
  sceneTitles: boolean;
  paper: Paper;
  author: string;
  /** `Include the cover` (Word, whole book, a book with a cover). */
  cover: boolean;
}
const DEFAULTS: Choices = { what: 'book', sceneTitles: false, paper: 'a4', author: '', cover: true };

export const EXPORT_TEXT = {
  title: { docx: 'Export as a Word document', md: 'Export as Markdown', epub: 'Export as an e-book' },
  what: 'What to export',
  wholeBook: 'The whole book',
  sceneTitles: 'Include scene titles',
  paper: 'Paper size',
  a4: 'A4',
  letter: 'US Letter',
  author: 'Author',
  cover: 'Include the cover',
  notes: 'Include open notes',
  notesHelp: 'Open notes on the text become Word comments in the margin, with their replies. Resolved notes are left out.',
  help: 'For sending to someone to read. Note pages, notes, the story bible and the trash are left out.',
  helpWithNotes: 'For sending to someone to read. Note pages, the story bible and the trash are left out. Open notes are included as comments.',
  epubHelp: 'For e-readers, phones and e-book shops. The reader chooses the typeface and size. Note pages, notes, the story bible and the trash are left out.',
  checklist: 'Before you publish',
  openDetails: 'Open Book details',
  kindle: 'Amazon Kindle accepts EPUB files when you upload a book for sale. To read it on your own Kindle, use Send to Kindle.',
  exportAnyway: 'Export anyway',
  busy: 'Exporting…',
  nothing: 'There is nothing to export yet.',
  failed: { docx: 'Could not export the Word document.', md: 'Could not export the Markdown file.', epub: 'Could not export the e-book.' },
} as const;

const MD_TYPE = 'text/markdown;charset=utf-8';
const ZIP_TYPE = 'application/zip';

function loadChoices(projectId: string): Choices {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(`${EXPORT_CHOICES_KEY_PREFIX}${projectId}`) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return DEFAULTS;
    const r = raw as Partial<Record<keyof Choices, unknown>>;
    return {
      what: typeof r.what === 'string' ? r.what : DEFAULTS.what,
      sceneTitles: r.sceneTitles === true,
      paper: r.paper === 'letter' ? 'letter' : 'a4',
      author: typeof r.author === 'string' ? r.author : '',
      cover: r.cover !== false,
    };
  } catch {
    return DEFAULTS;
  }
}

/** The author this device remembers from the Word export, or '' (Book details suggests it, F1). */
export function rememberedAuthor(projectId: string): string {
  return loadChoices(projectId).author.trim();
}

function saveChoices(projectId: string, choices: Choices): void {
  try {
    localStorage.setItem(`${EXPORT_CHOICES_KEY_PREFIX}${projectId}`, JSON.stringify(choices));
  } catch {
    // Storage full or blocked: the export goes on; the choices are simply not remembered.
  }
}

/** "Exported 4,512 words to My Book.docx." */
export function exportedText(words: number, fileName: string): string {
  return `Exported ${words.toLocaleString('en-US')} ${words === 1 ? 'word' : 'words'} to ${fileName}.`;
}

/** Builds the Markdown file (the Word file is makeWordFile's). Returns null when there is no text to export. */
async function makeMarkdown(projectId: string, choices: Choices, chapter: { id: string; title: string } | null) {
  const loaded = await loadBookScenes(projectId);
  // Let the page paint the busy line before the (synchronous) build of a long book.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const blocks = buildManuscript(loaded, { sceneTitles: choices.sceneTitles, chapterId: chapter?.id, titleBlock: false });
  const printed = new Set(blocks.flatMap((b) => ((b.kind === 'para' || b.kind === 'picture') && b.scene ? [b.scene] : [])));
  if (printed.size === 0) return null;
  const words = loaded.scenes.reduce((n, s) => (printed.has(s.meta.id) ? n + countWords(s.body) : n), 0);
  const title = loaded.manifest.title;
  const pictures = await gatherPictures(projectId, loaded.manifest, blocks, false);
  const leftOut = leftOutText(pictures.away, pictures.notInBook);
  const markdown = buildMarkdown(blocks, loaded.scenes);
  // Without pictures in the part exported: the single .md file, exactly as before (G8).
  if (!blocks.some((b) => b.kind === 'picture')) {
    return { bytes: new TextEncoder().encode(markdown), name: exportFileName(title, 'md', chapter?.title), type: MD_TYPE, words, leftOut };
  }
  const files = [...pictures.here].map(([path, p]) => ({ path, bytes: p.bytes }));
  return { bytes: buildMarkdownZip(markdown, files), name: exportFileName(title, 'zip', chapter?.title), type: ZIP_TYPE, words, leftOut };
}

export default function ExportDialog({
  projectId,
  format,
  onExported,
  onClose,
}: {
  projectId: string;
  format: ManuscriptFormat;
  /** After the download started: the status line's text. The dialog is done. */
  onExported(message: string): void;
  onClose(): void;
}) {
  const titleId = useId();
  const helpId = useId();
  const checkId = useId();
  const manifest = useProject((s) => (s.manifest?.id === projectId ? s.manifest : null));
  const index = useProject((s) => s.index);
  const chapters = manifest ? chapterChoices({ manifest, index }) : [];
  const hasCover = manifest ? coverOf(manifest) !== undefined : false;
  const details = manifest ? detailsOf(manifest) : {};
  const [choices, setChoices] = useState<Choices>(() => {
    const c = loadChoices(projectId);
    // The Word dialog's author: the one this device remembers, else the book's own (F1, F23).
    const withAuthor = format === 'docx' && c.author.trim() === '' && details.author ? { ...c, author: details.author } : c;
    return withAuthor.what === 'book' || chapters.some((ch) => ch.id === withAuthor.what) ? withAuthor : { ...withAuthor, what: 'book' };
  });
  /** `Include open notes`: off each time, never remembered (F24). */
  const [notes, setNotes] = useState(false);
  const notesHelpId = useId();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** An e-book made, waiting for the writer's answer about the pictures it leaves out (F11). */
  const [ask, setAsk] = useState<MadeEpub | null>(null);
  /** Picture lines marked as decoration only in what the e-book would hold (F13). */
  const [decorative, setDecorative] = useState(0);
  useEffect(() => {
    if (format !== 'epub') return;
    let live = true;
    void decorativePictures(projectId, choices.what).then(
      (n) => live && setDecorative(n),
      (e: unknown) => console.error(e),
    );
    return () => {
      live = false;
    };
  }, [format, projectId, choices.what, index]);
  const open = useRef(true);
  // Leaving the screen (Back, a link) unmounts the dialog: that is a cancel, so a file still being
  // made is not downloaded afterwards (review M4).
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const set = <K extends keyof Choices>(key: K, value: Choices[K]) => setChoices((c) => ({ ...c, [key]: value }));

  const close = () => {
    open.current = false;
    onClose();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    // A Word author that is the book's own is not remembered as the device's (F1).
    saveChoices(projectId, format === 'docx' && choices.author.trim() === (details.author ?? '') ? { ...choices, author: '' } : choices);
    const chapter = choices.what === 'book' ? null : (chapters.find((c) => c.id === choices.what) ?? null);
    if (format === 'epub') return exportEpub();
    try {
      const file =
        format === 'docx'
          ? await makeWordFile(projectId, { what: chapter?.id ?? 'book', sceneTitles: choices.sceneTitles, paper: choices.paper, cover: choices.cover, author: choices.author, notes })
          : await makeMarkdown(projectId, choices, chapter);
      if (!open.current) return;
      if (!file) {
        setProblem(EXPORT_TEXT.nothing);
        return;
      }
      download(file.bytes, file.name, file.type);
      open.current = false;
      onExported(file.leftOut ? `${exportedText(file.words, file.name)} ${file.leftOut}` : exportedText(file.words, file.name));
    } catch (err) {
      console.error(err);
      if (open.current) setProblem(EXPORT_TEXT.failed[format]);
    } finally {
      if (open.current) setBusy(false);
    }
  };

  const exportEpub = async () => {
    try {
      const made = await makeEpub(projectId, { what: choices.what, sceneTitles: choices.sceneTitles, cover: choices.cover });
      if (!open.current) return;
      if (!made) {
        setProblem(EXPORT_TEXT.nothing);
        return;
      }
      if (made.away || made.notInBook) setAsk(made);
      else deliver(made);
    } catch (err) {
      console.error(err);
      if (open.current) setProblem(EXPORT_TEXT.failed.epub);
    } finally {
      if (open.current) setBusy(false);
    }
  };
  const deliver = (made: MadeEpub) => {
    download(made.bytes, made.name, made.type);
    open.current = false;
    const leftOut = leftOutText(made.away, made.notInBook);
    onExported(leftOut ? `${exportedText(made.words, made.name)} ${leftOut}` : exportedText(made.words, made.name));
  };

  if (ask) {
    return (
      <ConfirmDialog
        text={willLeaveOutText(ask.away, ask.notInBook)}
        confirmLabel={EXPORT_TEXT.exportAnyway}
        onConfirm={() => deliver(ask)}
        onCancel={() => setAsk(null)}
      />
    );
  }

  const epub = format === 'epub';
  const language = details.language ?? null;
  const checks: { done: boolean; text: string }[] = epub
    ? [
        details.author ? { done: true, text: `Author: ${details.author}` } : { done: false, text: 'No author yet.' },
        language
          ? { done: true, text: `Language: ${languageName(language)}` }
          : { done: false, text: `No language chosen. This export will say ${languageName(browserLanguage())}.` },
        details.copyright ? { done: true, text: 'Copyright notice' } : { done: false, text: 'No copyright notice yet.' },
        hasCover ? { done: true, text: 'Cover' } : { done: false, text: 'No cover yet. Choose one with the cover button in the left column.' },
        ...(decorative > 0
          ? [
              {
                done: true,
                text:
                  decorative === 1
                    ? '1 picture is marked as decoration only. A screen reader will skip it.'
                    : `${decorative.toLocaleString('en-US')} pictures are marked as decoration only. A screen reader will skip them.`,
              },
            ]
          : []),
      ]
    : [];

  return (
    <Modal labelledBy={titleId} onClose={close} className="dialog export-dialog">
      <h2 id={titleId}>{EXPORT_TEXT.title[format]}</h2>
      <form className="dialog-form" noValidate onSubmit={(e) => void submit(e)}>
        <div className="field">
          <label htmlFor="export-what">{EXPORT_TEXT.what}</label>
          <select id="export-what" value={choices.what} onChange={(e) => set('what', e.target.value)}>
            <option value="book">{EXPORT_TEXT.wholeBook}</option>
            {chapters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>
        <div className="field-check">
          <label>
            <input type="checkbox" checked={choices.sceneTitles} onChange={(e) => set('sceneTitles', e.target.checked)} />
            {EXPORT_TEXT.sceneTitles}
          </label>
        </div>
        {epub && hasCover && (
          <div className="field-check">
            <label>
              <input type="checkbox" checked={choices.cover} onChange={(e) => set('cover', e.target.checked)} />
              {EXPORT_TEXT.cover}
            </label>
          </div>
        )}
        {format === 'docx' && (
          <>
            <fieldset className="export-paper">
              <legend>{EXPORT_TEXT.paper}</legend>
              {(['a4', 'letter'] as const).map((p) => (
                <label key={p}>
                  <input type="radio" name="export-paper" checked={choices.paper === p} onChange={() => set('paper', p)} />
                  {EXPORT_TEXT[p]}
                </label>
              ))}
            </fieldset>
            <div className="field">
              <label htmlFor="export-author">{EXPORT_TEXT.author}</label>
              <input id="export-author" type="text" autoComplete="off" value={choices.author} onChange={(e) => set('author', e.target.value)} />
            </div>
            {hasCover && choices.what === 'book' && (
              <div className="field-check">
                <label>
                  <input type="checkbox" checked={choices.cover} onChange={(e) => set('cover', e.target.checked)} />
                  {EXPORT_TEXT.cover}
                </label>
              </div>
            )}
            <div className="field-check">
              <label>
                <input type="checkbox" checked={notes} aria-describedby={notesHelpId} onChange={(e) => setNotes(e.target.checked)} />
                {EXPORT_TEXT.notes}
              </label>
              <p id={notesHelpId} className="field-help">
                {EXPORT_TEXT.notesHelp}
              </p>
            </div>
          </>
        )}
        <p id={helpId} className="field-help">
          {epub ? EXPORT_TEXT.epubHelp : format === 'docx' && notes ? EXPORT_TEXT.helpWithNotes : EXPORT_TEXT.help}
        </p>
        {epub && (
          <div className="export-checklist">
            <h3 id={checkId}>{EXPORT_TEXT.checklist}</h3>
            <ul aria-labelledby={checkId}>
              {checks.map((c) => (
                <li key={c.text} className={c.done ? 'done' : 'missing'}>
                  {c.text}
                </li>
              ))}
            </ul>
            <a
              href={detailsHref(projectId)}
              onClick={() => {
                close();
                focusHeadingOnArrival(detailsHref(projectId));
              }}
            >
              {EXPORT_TEXT.openDetails}
            </a>
            <p className="field-help">{EXPORT_TEXT.kindle}</p>
          </div>
        )}
        <p role="status" className="field-help">
          {busy ? EXPORT_TEXT.busy : ''}
        </p>
        {problem && (
          <p role="alert" className="error">
            {problem}
          </p>
        )}
        <div className="dialog-actions">
          <button type="submit" className="btn-primary" aria-disabled={busy || undefined} aria-describedby={helpId}>
            Export
          </button>
          <button type="button" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}
