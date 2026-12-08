// A novel's Word file, made from this device's store: the one builder for the Word export and for
// sharing (step 11, preflight F10, F25; moved here from ExportDialog.tsx), so a shared copy is the
// exported file, pictures and cover included. The scenes are read with loadBookScenes (a waiting
// save is written first), the pictures this device holds go in, and the cover as the first page
// when asked for a whole book.
//
// Notes (D11, constraint 5): only with `notes: true`, which only `Include open notes` sets. Then
// the book's notes are read and folded, and the open ones on a printed scene's words or on a whole
// printed scene become Word comments. Without it notes/ is not read and the file is byte for byte
// what the export made before.
//
// It writes nothing to the book, asks for no sync and sends nothing anywhere.
import { getStore } from './store';
import { loadBookScenes } from './bookScenes';
import { gatherPictures, leftOutText } from './exportPictures';
import { buildDocx } from '../export/docx';
import { buildManuscript, chapterChoices, exportNotes } from '../export/manuscript';
import { exportFileName } from '../export/fileName';
import { countWords } from '../project/wordCount';
import { foldNotes, type Note } from '../notes/fold';
import { parseNoteFile } from '../notes/noteFile';

export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export interface WordChoices {
  /** 'book', or the id of a top-level folder. */
  what: string;
  sceneTitles: boolean;
  paper: 'a4' | 'letter';
  /** The cover as the first page (a whole book with a cover only). */
  cover: boolean;
  /** Printed under the title, and in the file's properties; '' for none. */
  author: string;
  /** `Include open notes`: open notes as Word comments. */
  notes: boolean;
}

export interface WordFile {
  bytes: Uint8Array;
  /** `<title>.docx`, or `<title> - <chapter>.docx`. */
  name: string;
  type: typeof DOCX_TYPE;
  /** The words of the scenes that went in. */
  words: number;
  /** What the result line adds about pictures left out; '' when none were. */
  leftOut: string;
}

/** The book's notes, folded; only read when the writer asked for them. */
async function bookNotes(projectId: string): Promise<Note[]> {
  const files = await getStore().listNoteFiles(projectId);
  return foldNotes(files.flatMap(({ path, text }) => parseNoteFile(path, text) ?? []));
}

/** Builds the Word file. Null when there is no text to export; throws for a part not in the book. */
export async function makeWordFile(projectId: string, choices: WordChoices): Promise<WordFile | null> {
  const loaded = await loadBookScenes(projectId);
  const notes = choices.notes ? await bookNotes(projectId) : undefined;
  // Let the page paint the busy line before the (synchronous) build of a long book.
  await new Promise((resolve) => setTimeout(resolve, 0));
  let chapter: { id: string; title: string } | null = null;
  if (choices.what !== 'book') {
    chapter = chapterChoices(loaded).find((c) => c.id === choices.what) ?? null;
    if (!chapter) throw new Error('That folder is not in the book.');
  }
  const author = choices.author.trim() || undefined;
  const blocks = buildManuscript(loaded, {
    sceneTitles: choices.sceneTitles,
    chapterId: chapter?.id,
    author: choices.author,
    titleBlock: true,
    ...(notes ? { notes } : {}),
  });
  const printed = new Set(blocks.flatMap((b) => ((b.kind === 'para' || b.kind === 'picture') && b.scene ? [b.scene] : [])));
  if (printed.size === 0) return null;
  const words = loaded.scenes.reduce((n, s) => (printed.has(s.meta.id) ? n + countWords(s.body) : n), 0);
  const pictures = await gatherPictures(projectId, loaded.manifest, blocks, chapter === null && choices.cover);
  const comments = notes ? exportNotes(notes, blocks, author) : [];
  const bytes = buildDocx(blocks, {
    paper: choices.paper,
    title: loaded.manifest.title,
    author,
    ...(pictures.here.size ? { pictures: pictures.here } : {}),
    ...(pictures.cover ? { cover: pictures.cover } : {}),
    ...(comments.length ? { comments } : {}),
  });
  return { bytes, name: exportFileName(loaded.manifest.title, 'docx', chapter?.title), type: DOCX_TYPE, words, leftOut: leftOutText(pictures.away, pictures.notInBook) };
}
