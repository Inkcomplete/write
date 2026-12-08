import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { flushPendingSave } from './autosave';
import { askToKeepStorage, getStore } from './store';
import { requestSync } from '../sync/syncScheduler';
import { useProject } from './useProject';
import { bookIdInZip, exportZipWithReport, importZip, settingsInZip } from '../io/zip';
import { unzipSync } from 'fflate';
import { isSharePath } from '../project/paths';
import ConfirmDialog from './ConfirmDialog';
import { useDismissOutside, useMenu } from './useMenu';
import { loadBookScripts } from './bookScripts';
import { exportPdf, type Unprintable } from '../screenplay/exportPdf';
import { exportFdx } from '../screenplay/exportFdx';
import { exportFountain } from '../screenplay/exportFountain';
import {
  UnsupportedSettingsError,
  applyRemoteSettings,
  loadSettings,
  mergeSettings,
  normaliseSettings,
  saveSettings,
  settingsFile,
} from '../settings/settings';
import { PartlyImported, importScenes, splitFountain } from '../screenplay/importFountain';
import { importChapters } from '../io/importIntoProject';
import { markdownToBlocks, textToBlocks } from '../io/importMarkdown';
import { splitManuscript } from '../io/splitManuscript';
import type { Dropped } from '../io/importDocx';
import { InvalidProjectError, UnsupportedVersionError } from '../project/manifest';
import { exportFileName } from '../export/fileName';
import type { ProjectKind } from '../project/types';
import { download } from './download';
import ExportDialog, { type ManuscriptFormat } from './ExportDialog';
import { focusHeadingOnArrival, navigate, printHref } from './router';
import FootIcon from './FootIcon';

type Message = { kind: 'status' | 'alert'; text: string } | null;

class NotImportable extends Error {}
class UnreadableDocx extends Error {}

export const zipFileName = (title: string): string => exportFileName(title, 'zip');
export const pdfFileName = (title: string): string => exportFileName(title, 'pdf');
export const fdxFileName = (title: string): string => exportFileName(title, 'fdx');
export const fountainFileName = (title: string): string => exportFileName(title, 'fountain');

/** Said when the book zip had to be made without the pictures (final review I5). */
/** Said after a zip of a book that has shared something: the backup holds the share records, links and all (preflight F13). */
export const ZIP_HOLDS_SHARES = 'The backup also holds the list of what you have shared from this book, with the links.';

/** Said when the book zip had to be made without the pictures (final review I5). */
export const ZIP_WITHOUT_PICTURES = 'The zip holds the book’s text but not its pictures: they could not be read on this device.';

/**
 * The whole book as a zip, with the settings, after the open scene's waiting edit is saved;
 * with whether its pictures had to be left out (the picture database could not be read) and
 * whether it holds share records (each with its link, F13).
 */
async function downloadZip(projectId: string, title: string): Promise<{ picturesLeftOut: boolean; shares: boolean }> {
  await flushPendingSave();
  const { bytes, picturesLeftOut } = await exportZipWithReport(getStore(), projectId, JSON.stringify(settingsFile(await loadSettings())));
  download(bytes, zipFileName(title), 'application/zip');
  const shares = Object.keys(unzipSync(bytes, { filter: (f) => isSharePath(f.name) })).length > 0;
  return { picturesLeftOut, shares };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

function leftOut(d: Dropped): string {
  const parts = [
    d.comments && plural(d.comments, 'comment'),
    d.trackedChanges && plural(d.trackedChanges, 'tracked change'),
    d.footnotes && plural(d.footnotes, 'footnote'),
    d.images && plural(d.images, 'image'),
  ].filter(Boolean);
  return parts.length ? ` Left out: ${parts.join(', ')}.` : '';
}

function Notice({ message }: { message: Message }) {
  // The live region stays mounted so screen readers announce what is put into it.
  return (
    <>
      <p role="status" className="io-status">{message?.kind === 'status' ? message.text : ''}</p>
      {message?.kind === 'alert' && (
        <p role="alert" className="io-status error">{message.text}</p>
      )}
    </>
  );
}

/** Runs `work` for the chosen file, then clears the input so the same file can be chosen again. */
function useFileAction(work: (file: File) => Promise<string>, explain: (e: unknown) => string) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const onChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setBusy(true);
    setMessage({ kind: 'status', text: 'Importing…' });
    try {
      setMessage({ kind: 'status', text: await work(file) });
    } catch (err) {
      if (!(err instanceof InvalidProjectError || err instanceof UnsupportedVersionError || err instanceof NotImportable || err instanceof UnreadableDocx)) {
        console.error(err);
      }
      setMessage({ kind: 'alert', text: explain(err) });
    } finally {
      input.value = '';
      setBusy(false);
    }
  };
  return { busy, message, onChange };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The settings.json a zip carries, parsed, or null if there is none or it is not an object. */
function zipSettings(bytes: Uint8Array): Record<string, unknown> | null {
  const text = settingsInZip(bytes);
  if (text === null) return null;
  try {
    const raw: unknown = JSON.parse(text);
    return isObject(raw) ? raw : null;
  } catch {
    return null;
  }
}

/**
 * The zip's settings as they concern the imported book: the global fields, and the book's own
 * switch moved from the id it had where the zip was made to its new id. Other books' switches are
 * left out: they belong to books this zip does not hold.
 */
function forImportedBook(raw: Record<string, unknown>, oldId: string | null, newId: string): Record<string, unknown> {
  const perBook = isObject(raw.perBook) ? raw.perBook : {};
  return { ...raw, perBook: oldId !== null && oldId in perBook ? { [newId]: perBook[oldId] } : {} };
}

/** True when the zip's settings switch the assistant off for the book it holds. */
function offInZip(raw: Record<string, unknown> | null, oldId: string | null): boolean {
  if (raw?.version !== 1 || oldId === null || !isObject(raw.perBook)) return false;
  const entry = raw.perBook[oldId];
  return isObject(entry) && entry.assistantOff === true;
}

/**
 * Settings a zip carries that would change those in use, else null. They merge field by field, as
 * settings from another device do (settings.mergeSettings), so only what is newer in the zip counts.
 * A newer version's settings are offered, so the writer is told why they cannot be used.
 */
async function settingsToOffer(raw: Record<string, unknown> | null): Promise<unknown> {
  if (raw === null) return null;
  if (raw.version !== 1) return raw;
  const local = await loadSettings();
  const merged = mergeSettings(local, normaliseSettings(raw));
  return JSON.stringify(merged) === JSON.stringify(local) ? null : raw;
}

/** Home screen: opens a zip as a new book, then offers the settings it carries (never an API key). */
export function OpenBook({ onAdded }: { onAdded: () => Promise<void> }) {
  const [offer, setOffer] = useState<unknown>(null);
  const [settingsMessage, setSettingsMessage] = useState<Message>(null);
  const { busy, message, onChange } = useFileAction(
    async (file) => {
      const store = getStore();
      askToKeepStorage();
      const bytes = new Uint8Array(await file.arrayBuffer());
      const id = await importZip(store, bytes);
      const oldId = bookIdInZip(bytes);
      const raw = zipSettings(bytes);
      // A book switched off where it was exported stays off here, without asking: the safe side.
      if (offInZip(raw, oldId)) {
        await saveSettings({ perBook: { [id]: { assistantOff: true } } }).catch((e: unknown) => console.error(e));
      }
      await onAdded();
      setSettingsMessage(null);
      setOffer(raw === null ? null : await settingsToOffer(forImportedBook(raw, oldId, id)).catch(() => null));
      return `Added “${(await store.loadManifest(id)).title}”.`;
    },
    (e) =>
      e instanceof UnsupportedVersionError
        ? 'This book was saved by a newer version of Inkcomplete. Update the app to open it.'
        : e instanceof InvalidProjectError
          ? 'That file is not an Inkcomplete book.'
          : 'Something went wrong. Nothing was imported.',
  );
  return (
    <div className="open-zip">
      <input id="open-zip" className="file-input" type="file" accept=".zip" disabled={busy} onChange={onChange} />
      <label htmlFor="open-zip" className="file-button">
        Open a book from a zip file
      </label>
      <Notice message={message} />
      {settingsMessage && (
        <p role={settingsMessage.kind} className={`io-status${settingsMessage.kind === 'alert' ? ' error' : ''}`}>
          {settingsMessage.text}
        </p>
      )}
      {offer !== null && (
        <ConfirmDialog
          title="Use the settings in this zip?"
          text="The zip also holds Inkcomplete settings: the assistant switches and models. Your API key is never in a zip."
          confirmLabel="Use these settings"
          onConfirm={() => {
            const raw = offer;
            setOffer(null);
            void applyRemoteSettings(raw).then(
              () => setSettingsMessage({ kind: 'status', text: 'The newer settings from the zip are now in use.' }),
              (e: unknown) => {
                if (!(e instanceof UnsupportedSettingsError)) console.error(e);
                setSettingsMessage({
                  kind: 'alert',
                  text:
                    e instanceof UnsupportedSettingsError
                      ? 'Those settings were saved by a newer version of Inkcomplete, so they were not used.'
                      : 'The settings could not be saved. Nothing was changed.',
                });
              },
            );
          }}
          onCancel={() => setOffer(null)}
        />
      )}
    </div>
  );
}

/** A character as the unprintable-characters message lists it: itself, or its code when it would show as blank. */
export function shownChar(char: string): string {
  return /[\p{C}\p{Z}\p{M}]/u.test(char) ? `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}` : char;
}

/** The confirmation text when a PDF holds characters the typeface lacks (D5). Counts the different characters. */
export function unprintableText(unprintable: readonly Unprintable[]): string {
  const n = unprintable.length;
  const list = unprintable.map((u) => `${shownChar(u.char)} (${u.count.toLocaleString('en-US')})`).join(', ');
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'character cannot' : 'characters cannot'} be printed in the PDF’s typeface and will show as “?”: ${list}. The Fountain export keeps them.`;
}

/** How long the "Exported …" line stays beside the Export menu. */
export const EXPORTED_LINE_MS = 10_000;

/** The Export menu's button in the left column (owner's wording, 8 December 2026). The menu itself is still named Export. */
export const EXPORT_LABEL = 'Export (save a copy)';

/**
 * A book's export menu. Opens on its button with focus on the first item; arrows, Home and End
 * step through the items; Escape closes and returns to the button, and so does choosing an item.
 * Items are listed in EXPORTS so a new format is one more entry. A screenplay offers PDF, Final
 * Draft, Fountain and the zip; a novel offers Word, Markdown, the e-book (each through the options
 * dialog, which hands focus back to the button when it closes), the printed book (the print view)
 * and the zip (G6, G8; step 9 F23).
 */
export function ExportMenu({ projectId, title, kind = 'screenplay' }: { projectId: string; title: string; kind?: ProjectKind }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [dialog, setDialog] = useState<ManuscriptFormat | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [unprintable, setUnprintable] = useState<{ bytes: Uint8Array; list: Unprintable[] } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  // "Exported … words to …" has been read out by then; it does not stay beside the menu (review M2).
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), EXPORTED_LINE_MS);
    return () => clearTimeout(timer);
  }, [done]);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const dismiss = useCallback(() => setOpen(false), []);
  const { rootProps, menuProps } = useMenu({ open, onClose: close, onDismiss: dismiss });
  // a stable function, so the outside-press listener is added once while the menu is open (6-M6)
  useDismissOutside(open ? 'export' : null, dismiss);

  const run = async (what: string, work: () => Promise<void>) => {
    close();
    if (busy) return;
    setBusy(true);
    setFailed(null);
    setDone(null);
    try {
      await work();
    } catch (e) {
      console.error(e);
      setFailed(`Could not export ${what}.`);
    } finally {
      setBusy(false);
    }
  };
  const pdf = () =>
    run('the PDF', async () => {
      const { manifest, scripts } = await loadBookScripts(projectId);
      const made = exportPdf(manifest, scripts);
      if (made.unprintable.length > 0) setUnprintable({ bytes: made.bytes, list: made.unprintable });
      else download(made.bytes, pdfFileName(title), 'application/pdf');
    });
  const script = (what: string, name: string, type: string, make: typeof exportFdx) =>
    run(what, async () => {
      const { manifest, scripts } = await loadBookScripts(projectId);
      download(make(manifest, scripts), name, type);
    });
  const manuscript = (format: ManuscriptFormat) => async () => {
    close();
    setFailed(null);
    setDone(null);
    setDialog(format);
  };
  const zip = {
    label: 'Book as a zip file',
    run: () =>
      run('the book', async () => {
        const made = await downloadZip(projectId, title);
        // The text is out; that the pictures are not is said as plainly as a failure would be.
        if (made.picturesLeftOut) setFailed(ZIP_WITHOUT_PICTURES);
        if (made.shares) setDone(ZIP_HOLDS_SHARES);
      }),
  };
  const EXPORTS: { label: string; run: () => Promise<void> }[] =
    kind === 'screenplay'
      ? [
          { label: 'PDF', run: pdf },
          { label: 'Final Draft (.fdx)', run: () => script('the Final Draft file', fdxFileName(title), 'application/xml', exportFdx) },
          { label: 'Fountain (.fountain)', run: () => script('the Fountain file', fountainFileName(title), 'text/plain', exportFountain) },
          zip,
        ]
      : [
          { label: 'Word document (.docx)', run: manuscript('docx') },
          { label: 'Markdown (.md)', run: manuscript('md') },
          { label: 'E-book (.epub)', run: manuscript('epub') },
          {
            label: 'Printed book (PDF)',
            // The print view, in the Write view's main pane (step 9, F23): no dialog.
            run: async () => {
              close();
              setFailed(null);
              setDone(null);
              focusHeadingOnArrival(printHref(projectId));
              navigate(printHref(projectId));
            },
          },
          zip,
        ];
  return (
    <span
      className="export-menu"
      data-menu-root="export"
      {...rootProps}
      onKeyDown={(e) => {
        // Tab leaves the menu: it closes, and focus carries on from its button. Shift+Tab stops on the
        // button, the element before the items (6-M6).
        if (open && e.key === 'Tab') {
          if (e.shiftKey) e.preventDefault();
          close();
        } else rootProps.onKeyDown(e);
      }}
    >
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? 'export-menu-list' : undefined}
        onClick={() => {
          setDone(null);
          setOpen((o) => !o);
        }}
      >
        <FootIcon name="export" />
        {EXPORT_LABEL}
      </button>
      {open && (
        <div className="export-menu-list" id="export-menu-list" role="menu" aria-label="Export" {...menuProps}>
          {EXPORTS.map((item) => (
            <button key={item.label} type="button" role="menuitem" onClick={() => void item.run()}>
              {item.label}
            </button>
          ))}
        </div>
      )}
      {kind === 'novel' && <p role="status" className="io-status">{done ?? ''}</p>}
      {failed && <p role="alert" className="io-status error">{failed}</p>}
      {dialog && (
        <ExportDialog
          projectId={projectId}
          format={dialog}
          onExported={(message) => {
            setDialog(null);
            setDone(message);
            button.current?.focus();
          }}
          onClose={() => {
            setDialog(null);
            button.current?.focus();
          }}
        />
      )}
      {unprintable && (
        <ConfirmDialog
          text={unprintableText(unprintable.list)}
          confirmLabel="Export anyway"
          onConfirm={() => {
            download(unprintable.bytes, pdfFileName(title), 'application/pdf');
            setUnprintable(null);
            button.current?.focus();
          }}
          onCancel={() => {
            setUnprintable(null);
            button.current?.focus();
          }}
        />
      )}
    </span>
  );
}

async function readBlocks(file: File) {
  const ext = /\.([^.]*)$/.exec(file.name)?.[1].toLowerCase();
  if (ext === 'md' || ext === 'markdown') return { blocks: markdownToBlocks(await file.text()), dropped: null };
  if (ext === 'txt') return { blocks: textToBlocks(await file.text()), dropped: null };
  if (ext === 'docx') {
    const data = await file.arrayBuffer();
    const { docxToBlocks } = await import('../io/importDocx');
    try {
      return await docxToBlocks(data);
    } catch {
      throw new UnreadableDocx();
    }
  }
  throw new NotImportable('unsupported');
}

/** Book view: appends a manuscript file to the open book. */
export function ImportManuscript({ projectId }: { projectId: string }) {
  const { busy, message, onChange } = useFileAction(
    async (file) => {
      const { blocks, dropped } = await readBlocks(file);
      const chapters = splitManuscript(blocks);
      if (chapters.length === 0) throw new NotImportable('empty');
      await flushPendingSave();
      askToKeepStorage();
      const r = await importChapters(getStore(), projectId, chapters);
      requestSync('edit');
      await useProject.getState().refresh();
      return `Imported ${plural(r.chapters, 'chapter')}, ${plural(r.scenes, 'scene')}, ${plural(r.words, 'word')}.${dropped ? leftOut(dropped) : ''}`;
    },
    (e) =>
      e instanceof UnreadableDocx
        ? 'That Word file could not be read.'
        : e instanceof NotImportable
          ? e.message === 'empty'
            ? 'Nothing to import was found in that file.'
            : 'That file type is not supported. Use .md, .markdown, .txt or .docx.'
          : 'Something went wrong. Nothing was imported.',
  );
  return (
    <span className="import-tools">
      <input
        id="import-manuscript"
        className="file-input"
        type="file"
        accept=".md,.markdown,.txt,.docx"
        disabled={busy}
        onChange={onChange}
      />
      <label htmlFor="import-manuscript" className="file-button">
        Import a manuscript
      </label>
      <Notice message={message} />
    </span>
  );
}

/** Screenplay book view: appends a Fountain file to the open book, one scene per scene heading (F25, F50). */
export function ImportFountain({ projectId }: { projectId: string }) {
  const { busy, message, onChange } = useFileAction(
    async (file) => {
      // Inside a screenplay a .txt is Fountain too. Read as UTF-8, as the manuscript import reads text.
      const ext = /\.([^.]*)$/.exec(file.name)?.[1].toLowerCase();
      if (ext !== 'fountain' && ext !== 'txt') throw new NotImportable('unsupported');
      const result = splitFountain(await file.text());
      if (result.scenes.length === 0) throw new NotImportable('empty');
      await flushPendingSave();
      askToKeepStorage();
      const n = await importScenes(getStore(), projectId, result);
      requestSync('edit');
      await useProject.getState().refresh();
      return `Imported ${plural(n, 'scene')}.`;
    },
    (e) =>
      e instanceof NotImportable
        ? e.message === 'empty'
          ? 'Nothing to import was found in that file.'
          : 'That file type is not supported. Use .fountain or .txt.'
        : e instanceof PartlyImported
          ? 'Something went wrong, and some scenes may have been added at the end of the book. Check them before you import again.'
          : 'Something went wrong. Nothing was imported.',
  );
  return (
    <span className="import-tools">
      <input
        id="import-fountain"
        className="file-input"
        type="file"
        accept=".fountain,.txt"
        disabled={busy}
        onChange={onChange}
      />
      <label htmlFor="import-fountain" className="file-button">
        Import a Fountain file
      </label>
      <Notice message={message} />
    </span>
  );
}
