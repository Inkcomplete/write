// The options dialog for a novel's Word and Markdown exports (step 6, Task 8; F30, F36, F37, F51, G5).
// Opened from the novel's Export menu. It reads the book (loadBookScenes flushes the waiting save
// first) and hands the file to the browser: it writes nothing to the book, asks for no sync and
// sends nothing anywhere. The choices are remembered per book on this device only (localStorage,
// never in settings, never in the book); the author too (G5: project.json is unchanged).
//
// Pictures (step 7, F8, F27, G8): the pictures a part of the book uses go in the Word file, and
// the cover as its first page when `Include the cover` is ticked (shown for a whole-book Word export
// of a book with a cover; on by default). With pictures, the Markdown export is a zip of book.md and
// images/. A picture whose bytes are not on this device is left out, and the result line says how
// many were left out and why. Bytes are read from this device's store only.
import { useEffect, useId, useRef, useState } from 'react';
import Modal from './Modal';
import { useProject } from './useProject';
import { loadBookScenes } from './bookScenes';
import { download } from './download';
import { buildManuscript, chapterChoices, type Block } from '../export/manuscript';
import { buildDocx, type DocxPicture } from '../export/docx';
import { buildMarkdown, buildMarkdownZip } from '../export/markdown';
import { getStore } from './store';
import { coverOf, picturesOf } from '../project/manifest';
import { picturePath } from '../project/paths';
import { pictureSizeOfBytes } from '../project/pictures';
import type { Manifest } from '../project/types';
import { exportFileName } from '../export/fileName';
import { countWords } from '../project/wordCount';
import { EXPORT_CHOICES_KEY_PREFIX } from './exportChoicesKey';

export type ManuscriptFormat = 'docx' | 'md';
type Paper = 'a4' | 'letter';

/** `localStorage` key prefix, per book. Never in settings, never synced, never in a zip. */
export { EXPORT_CHOICES_KEY_PREFIX };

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
  title: { docx: 'Export as a Word document', md: 'Export as Markdown' },
  what: 'What to export',
  wholeBook: 'The whole book',
  sceneTitles: 'Include scene titles',
  paper: 'Paper size',
  a4: 'A4',
  letter: 'US Letter',
  author: 'Author',
  cover: 'Include the cover',
  help: 'For sending to someone to read. Note pages, notes, the story bible and the trash are left out.',
  busy: 'Exporting…',
  nothing: 'There is nothing to export yet.',
  failed: { docx: 'Could not export the Word document.', md: 'Could not export the Markdown file.' },
} as const;

const TYPE: Record<ManuscriptFormat, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/markdown;charset=utf-8',
};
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

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "2 pictures not on this device yet were left out." and the like; empty when none were. */
export function leftOutText(away: number, notInBook: number): string {
  const out: string[] = [];
  if (away) out.push(`${count(away, 'picture', 'pictures')} not on this device yet ${away === 1 ? 'was' : 'were'} left out.`);
  if (notInBook) out.push(`${count(notInBook, 'picture', 'pictures')} not in the book ${notInBook === 1 ? 'was' : 'were'} left out.`);
  return out.join(' ');
}

interface Gathered {
  /** By path (`images/<id>.<ext>`): the bytes on this device and the size in pixels. */
  here: Map<string, DocxPicture>;
  cover?: DocxPicture & { path: string; description: string };
  /** Distinct pictures left out: listed in the book with no bytes here, and not in the book at all. */
  away: number;
  notInBook: number;
}

/**
 * The bytes of the pictures the blocks use, and of the cover when asked for, from this device's
 * store. Description and caption come from the blocks (the lines); the list gives only a size when
 * the file's own header cannot.
 */
async function gatherPictures(projectId: string, manifest: Manifest, blocks: readonly Block[], withCover: boolean): Promise<Gathered> {
  const listed = new Map(picturesOf(manifest).map((p) => [picturePath(p.id, p.ext), p]));
  const paths = [...new Set(blocks.flatMap((b) => (b.kind === 'picture' ? [picturePath(b.id, b.ext)] : [])))];
  const coverId = withCover ? coverOf(manifest) : undefined;
  const coverEntry = coverId === undefined ? undefined : [...listed.values()].find((p) => p.id === coverId);
  const coverPath = coverEntry && picturePath(coverEntry.id, coverEntry.ext);
  const out: Gathered = { here: new Map(), away: 0, notInBook: 0 };
  const store = getStore();
  for (const path of coverPath && !paths.includes(coverPath) ? [...paths, coverPath] : paths) {
    const bytes = await store.pictureBytesAt(projectId, path);
    const entry = listed.get(path);
    if (!bytes) {
      if (entry) out.away++;
      else out.notInBook++;
      continue;
    }
    const size = pictureSizeOfBytes(bytes) ?? (entry && entry.width > 0 && entry.height > 0 ? { width: entry.width, height: entry.height } : { width: 800, height: 600 });
    out.here.set(path, { bytes, ...size });
  }
  const cover = coverPath && out.here.get(coverPath);
  if (coverPath && cover) out.cover = { ...cover, path: coverPath, description: coverEntry!.description };
  // The cover counts only as the cover: a picture used only as the cover is not a picture of the text.
  if (coverPath && !paths.includes(coverPath)) out.here.delete(coverPath);
  return out;
}

/** Builds the file. Returns null when there is no text to export. */
async function makeFile(projectId: string, format: ManuscriptFormat, choices: Choices, chapter: { id: string; title: string } | null) {
  const loaded = await loadBookScenes(projectId);
  // Let the page paint the busy line before the (synchronous) build of a long book.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const author = format === 'docx' ? choices.author : undefined;
  const blocks = buildManuscript(loaded, {
    sceneTitles: choices.sceneTitles,
    chapterId: chapter?.id,
    author,
    titleBlock: format === 'docx',
  });
  const printed = new Set(blocks.flatMap((b) => ((b.kind === 'para' || b.kind === 'picture') && b.scene ? [b.scene] : [])));
  if (printed.size === 0) return null;
  const words = loaded.scenes.reduce((n, s) => (printed.has(s.meta.id) ? n + countWords(s.body) : n), 0);
  const title = loaded.manifest.title;
  const withCover = format === 'docx' && chapter === null && choices.cover;
  const pictures = await gatherPictures(projectId, loaded.manifest, blocks, withCover);
  const leftOut = leftOutText(pictures.away, pictures.notInBook);
  if (format === 'docx') {
    const bytes = buildDocx(blocks, {
      paper: choices.paper,
      title,
      author: author?.trim() || undefined,
      ...(pictures.here.size ? { pictures: pictures.here } : {}),
      ...(pictures.cover ? { cover: pictures.cover } : {}),
    });
    return { bytes, name: exportFileName(title, 'docx', chapter?.title), type: TYPE.docx, words, leftOut };
  }
  const markdown = buildMarkdown(blocks, loaded.scenes);
  // Without pictures in the part exported: the single .md file, exactly as before (G8).
  if (!blocks.some((b) => b.kind === 'picture')) {
    return { bytes: new TextEncoder().encode(markdown), name: exportFileName(title, 'md', chapter?.title), type: TYPE.md, words, leftOut };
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
  const manifest = useProject((s) => (s.manifest?.id === projectId ? s.manifest : null));
  const index = useProject((s) => s.index);
  const chapters = manifest ? chapterChoices({ manifest, index }) : [];
  const hasCover = manifest ? coverOf(manifest) !== undefined : false;
  const [choices, setChoices] = useState<Choices>(() => {
    const c = loadChoices(projectId);
    return c.what === 'book' || chapters.some((ch) => ch.id === c.what) ? c : { ...c, what: 'book' };
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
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
    saveChoices(projectId, choices);
    const chapter = choices.what === 'book' ? null : (chapters.find((c) => c.id === choices.what) ?? null);
    try {
      const file = await makeFile(projectId, format, choices, chapter);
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
          </>
        )}
        <p id={helpId} className="field-help">
          {EXPORT_TEXT.help}
        </p>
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
