// The print view (step 9, the screen half of plan Task 7; preflight F6–F8, F11, F12, F15, F23, F25,
// F26, F30, F38, section F; T4 review I1, I2, m3), at #/p/<id>/print in the Write view's main pane,
// so the one-tab hold, the flush on entering and the banners are ProjectView's.
// A plain caller: loadPrintBook reads the book (waiting edits saved first) and writes nothing;
// printDocumentPieces makes the frame's whole document, chapter by chapter, with a pause between
// pieces so a long book does not freeze the page; printCapabilities says what this browser cannot
// print. The options are this device's (localStorage, never settings or the book). Print loads every
// face the document needs on the frame's own document (printFontLoads), then prints the frame.
// `Start chapters on a right-hand page` is not offered (controller ruling: Chromium ignores it).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useProject } from './useProject';
import { arrivedForHeading, writeHref } from './router';
import { loadPrintBook, printCapabilities, type PrintBook } from './printBook';
import { onPicturesChange } from './pictureSource';
import { willLeaveOutText } from './exportPictures';
import { shownChar } from './ImportExport';
import { PRINT_CHOICES_KEY_PREFIX } from './exportChoicesKey';
import {
  DEFAULT_PRINT_OPTIONS,
  PRINT_FACES,
  PRINT_SIZES,
  TRIMS,
  missingFromFace,
  printDocumentPieces,
  printFontLoads,
  printedText,
  type PrintOptions,
  type PrintSize,
  type PrintTypeface,
  type TrimId,
} from '../export/print';
import { languageName } from '../project/details';

export const PRINT_TEXT = {
  heading: 'Printed book',
  intro:
    'A typeset interior in a real book size, for a proof copy or a print service. The PDF is made by your browser’s own print dialog; Chrome and Edge give the best result.',
  small: 'Printing a book works best on a computer.',
  size: 'Book size',
  typeface: 'Typeface',
  textSize: 'Text size',
  runningHeads: 'Running heads (author and title at the top)',
  plainBreaks: 'Plain scene breaks',
  contents: 'Table of contents',
  sceneTitles: 'Include scene titles',
  print: 'Print or save as PDF',
  steps: [
    '1. Choose “Save as PDF” as the printer.',
    '2. Set margins to “Default” and turn off “Headers and footers” if your browser shows them.',
    '3. Keep the paper size the browser suggests.',
  ],
  caption: 'This shows the page width, typeface and text size. Page breaks are made when you print.',
  browser: 'In this browser',
  noMarginBoxes: 'This browser cannot print page numbers or running heads. Chrome and Edge can.',
  noLeftRight: 'This browser gives every page the same side margins, so the inner margin is not wider.',
  noSize: 'This browser may not set the paper to the book’s size. Choose it yourself in the print dialog, or use Chrome or Edge.',
  noFace: 'The typeface could not be loaded. Check your connection and try again.',
  nothing: 'There is nothing to print yet.',
  busy: 'Preparing the pages…',
  /** Not in preflight section F (invented by T5): reading the book for print failed. */
  failed: 'Could not read the book to print it. Try again.',
  footer: 'This is the inside of the book. A print service also asks for a separate cover file, which Inkcomplete does not make yet.',
  back: 'Back to the book',
  frame: 'Preview of the printed book',
} as const;

/** The view's options: PrintOptions without right-hand chapters, which is not offered (m3). */
export type ViewOptions = Omit<PrintOptions, 'rightHandChapters'>;
const DEFAULTS: ViewOptions = (({ rightHandChapters: _r, ...rest }) => rest)(DEFAULT_PRINT_OPTIONS);

/** The options remembered for a book on this device; anything unreadable is the default (F25). */
export function loadPrintChoices(projectId: string): ViewOptions {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(`${PRINT_CHOICES_KEY_PREFIX}${projectId}`) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return DEFAULTS;
    const r = raw as Record<string, unknown>;
    const flag = (k: keyof ViewOptions) => (typeof r[k] === 'boolean' ? (r[k] as boolean) : (DEFAULTS[k] as boolean));
    return {
      trim: typeof r.trim === 'string' && Object.hasOwn(TRIMS, r.trim) ? (r.trim as TrimId) : DEFAULTS.trim,
      typeface: typeof r.typeface === 'string' && Object.hasOwn(PRINT_FACES, r.typeface) ? (r.typeface as PrintTypeface) : DEFAULTS.typeface,
      sizePt: PRINT_SIZES.includes(r.sizePt as PrintSize) ? (r.sizePt as PrintSize) : DEFAULTS.sizePt,
      runningHeads: flag('runningHeads'),
      plainBreaks: flag('plainBreaks'),
      contents: flag('contents'),
      sceneTitles: flag('sceneTitles'),
    };
  } catch {
    return DEFAULTS;
  }
}

function savePrintChoices(projectId: string, options: ViewOptions): void {
  try {
    localStorage.setItem(`${PRINT_CHOICES_KEY_PREFIX}${projectId}`, JSON.stringify(options));
  } catch {
    // Storage full or blocked: the options are simply not remembered.
  }
}

/**
 * Joins the document's pieces, pausing after each (F8): the next piece is made only after the
 * pause, so a long book is built a chapter at a time. Null when the build went stale meanwhile.
 */
export async function buildInChunks(pieces: Iterable<string>, pause: () => Promise<void>, stale: () => boolean): Promise<string | null> {
  const out: string[] = [];
  for (const piece of pieces) {
    out.push(piece);
    await pause();
    if (stale()) return null;
  }
  return out.join('');
}

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** "1 character is not in Literata and will print in one of your device’s own typefaces: Ω (2)." */
function missingText(missing: readonly { char: string; count: number }[], face: string): string {
  const n = missing.length;
  const list = missing.map((m) => `${shownChar(m.char)} (${m.count.toLocaleString('en-US')})`).join(', ');
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'character is' : 'characters are'} not in ${face} and will print in one of your device’s own typefaces: ${list}.`;
}

/** The grey ground around the sheet, each side, in CSS pixels (printCss's screen sheet has a 24 px margin). */
const GROUND = 24;

/** `signature`: the binder, details, cards and counts the book was read under. */
type Loaded = { state: 'loading' } | { state: 'empty' } | { state: 'failed' } | { state: 'ready'; print: PrintBook; signature: string };

export default function PrintView({ projectId }: { projectId: string }) {
  const titleId = useId();
  const id = useId();
  const manifest = useProject((s) => (s.manifest?.id === projectId ? s.manifest : null));
  const index = useProject((s) => s.index);
  const caps = useMemo(() => printCapabilities(document), []);
  const [options, setOptions] = useState<ViewOptions>(() => loadPrintChoices(projectId));
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [doc, setDoc] = useState<string | null>(null);
  const [frameDoc, setFrameDoc] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const [noFace, setNoFace] = useState(false);
  const [turn, setTurn] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Opened from the Export menu, which has closed in the left column: the heading takes the focus.
  useEffect(() => {
    if (arrivedForHeading()) heading.current?.focus();
  }, []);

  // The book is read again only when it changed (a sync, another tab's pictures): not for an option.
  const signature = manifest ? JSON.stringify([manifest, index]) : '';
  useEffect(() => onPicturesChange((what) => what === 'pictures' && setTurn((n) => n + 1)), []);
  useEffect(() => {
    if (!signature) return;
    let live = true;
    let mine: PrintBook | null = null;
    void loadPrintBook(projectId, { sceneTitles: options.sceneTitles }).then(
      (p) => {
        if (!live) {
          p?.release();
          return;
        }
        mine = p;
        setLoaded(p ? { state: 'ready', print: p, signature } : { state: 'empty' });
      },
      (e: unknown) => {
        console.error(e);
        if (live) setLoaded({ state: 'failed' });
      },
    );
    return () => {
      live = false;
      // The pictures' blob: URLs go with the book they were made for (T4 report).
      mine?.release();
    };
    // Scene titles change through rebuild(), without reading the book again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, signature, turn]);

  // The loaded book was read again (a sync pass, another screen's change) and looks the same by its
  // binder, cards and counts: the words may still differ (one word for another, from another
  // device), so the text is compared, and only a real difference reads the book for print again.
  useEffect(() => {
    if (loaded.state !== 'ready' || loaded.signature !== signature) return;
    let live = true;
    loaded.print.textChanged().then(
      (changed) => live && changed && setTurn((n) => n + 1),
      (e: unknown) => console.error(e),
    );
    return () => {
      live = false;
    };
    // Runs when the store's book is replaced, not when a load ends: that one has just read the text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest, index]);

  const print = loaded.state === 'ready' ? loaded.print : null;
  const book = useMemo(() => print?.rebuild({ sceneTitles: options.sceneTitles }) ?? null, [print, options.sceneTitles]);
  const author = book?.front.find((p) => p.role === 'title')?.author;
  const fontBase = new URL(`${import.meta.env.BASE_URL}fonts/`, location.href).href;

  // The frame's document, built a piece at a time; an option changed mid-way abandons the build.
  useEffect(() => {
    if (!book || !print) return;
    let stale = false;
    setDoc(null);
    // The frame goes with its document: a new one, even with the same text, has to load first (final review m4).
    setFrameDoc(null);
    void buildInChunks(
      printDocumentPieces(book, { ...options, rightHandChapters: false, mirrored: caps.leftRight, fontBase, pictures: print.pictures }),
      nextTask,
      () => stale,
    ).then((made) => {
      if (made !== null) setDoc(made);
    });
    return () => {
      stale = true;
    };
  }, [book, print, options, caps.leftRight, fontBase]);

  // Scaled to fit at 390 px rather than scrolling sideways (the sheet is the book's real width).
  useEffect(() => {
    const el = sheet.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => setBox({ width: el.clientWidth, height: el.clientHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }, [loaded.state]);

  // The whole book's text, scanned for letters the face lacks: once per book and typeface, not per render.
  const text = useMemo(() => (book && print ? printedText(book, { contents: options.contents, pictures: print.pictures }) : ''), [book, print, options.contents]);
  const missing = useMemo(() => (book ? missingFromFace(text, options.typeface) : []), [book, text, options.typeface]);

  if (!manifest || manifest.kind !== 'novel') return null;

  const set = <K extends keyof ViewOptions>(key: K, value: ViewOptions[K]) => {
    const next = { ...options, [key]: value };
    setOptions(next);
    setNoFace(false);
    savePrintChoices(projectId, next);
  };

  const ready = doc !== null && frameDoc === doc && !printing;

  const printNow = async () => {
    const win = frame.current?.contentWindow;
    const inner = frame.current?.contentDocument;
    if (!ready || !book || !win || !inner) return;
    setPrinting(true);
    setNoFace(false);
    try {
      // Every face the document needs, the margin boxes' italic included: those boxes are laid out
      // only when printing, so their file would otherwise be missing from the PDF (T4 review I1).
      const loads = printFontLoads({ typeface: options.typeface, sizePt: options.sizePt, title: book.title, ...(author ? { author } : {}) }, text);
      const found = await Promise.all(loads.map((l) => inner.fonts.load(l.font, l.text)));
      if (found.some((faces) => faces.length === 0)) {
        setNoFace(true);
        return;
      }
      win.print();
    } catch (e) {
      console.error(e);
      setNoFace(true);
    } finally {
      setPrinting(false);
    }
  };

  const notes: string[] = [];
  if (!caps.marginBoxes) notes.push(PRINT_TEXT.noMarginBoxes);
  if (!caps.leftRight) notes.push(PRINT_TEXT.noLeftRight);
  if (!caps.size) notes.push(PRINT_TEXT.noSize);
  const leftOut = print ? willLeaveOutText(print.away, print.notInBook) : '';
  const busy = loaded.state === 'loading' || (loaded.state === 'ready' && doc === null);

  // The frame at the sheet's real width, scaled down when the pane is narrower (F30).
  const natural = Math.ceil((TRIMS[options.trim].widthPt * 4) / 3) + 2 * GROUND;
  const scale = box && box.width < natural ? box.width / natural : 1;
  const frameStyle =
    scale < 1 && box
      ? { width: `${natural}px`, height: `${box.height / scale}px`, transform: `scale(${scale})`, transformOrigin: '0 0' }
      : { width: '100%', height: '100%' };

  const select = (key: 'trim' | 'typeface' | 'sizePt', label: string, choices: { value: string; label: string }[]) => (
    <div className="field">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <select
        id={`${id}-${key}`}
        value={String(options[key])}
        onChange={(e) => set(key, (key === 'sizePt' ? Number(e.target.value) : e.target.value) as never)}
      >
        {choices.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
    </div>
  );
  const check = (key: 'runningHeads' | 'plainBreaks' | 'contents' | 'sceneTitles', label: string) => (
    <div className="field-check">
      <label>
        <input type="checkbox" checked={options[key]} onChange={(e) => set(key, e.target.checked)} />
        {label}
      </label>
    </div>
  );

  return (
    <section className="print-page" aria-labelledby={titleId}>
      <h1 id={titleId} tabIndex={-1} ref={heading}>
        {PRINT_TEXT.heading}
      </h1>
      <p className="print-intro">{PRINT_TEXT.intro}</p>
      <p className="print-small">{PRINT_TEXT.small}</p>
      <div className="print-body">
        <div className="print-options">
          {select(
            'trim',
            PRINT_TEXT.size,
            (Object.keys(TRIMS) as TrimId[]).map((t) => ({ value: t, label: TRIMS[t].label })),
          )}
          {select(
            'typeface',
            PRINT_TEXT.typeface,
            (Object.keys(PRINT_FACES) as PrintTypeface[]).map((f) => ({ value: f, label: PRINT_FACES[f].label })),
          )}
          {select(
            'sizePt',
            PRINT_TEXT.textSize,
            PRINT_SIZES.map((s) => ({ value: String(s), label: `${s} pt` })),
          )}
          {check('runningHeads', PRINT_TEXT.runningHeads)}
          {check('plainBreaks', PRINT_TEXT.plainBreaks)}
          {check('contents', PRINT_TEXT.contents)}
          {check('sceneTitles', PRINT_TEXT.sceneTitles)}
          {notes.length > 0 && (
            <div className="print-notes">
              <h2>{PRINT_TEXT.browser}</h2>
              {notes.map((n) => (
                <p key={n}>{n}</p>
              ))}
            </div>
          )}
          {book && !book.languageChosen && (
            <p className="print-note">No language is chosen in Book details, so words are divided as in {languageName(book.language)}.</p>
          )}
          {missing.length > 0 && <p className="print-note">{missingText(missing, PRINT_FACES[options.typeface].label)}</p>}
          {leftOut && <p className="print-note">{leftOut}</p>}
          <button type="button" className="btn-primary" aria-disabled={!ready || undefined} onClick={() => void printNow()}>
            {PRINT_TEXT.print}
          </button>
          <div className="print-steps">
            {PRINT_TEXT.steps.map((s) => (
              <p key={s}>{s}</p>
            ))}
          </div>
          <p role="status" className="field-help">
            {busy || printing ? PRINT_TEXT.busy : ''}
          </p>
          {(noFace || loaded.state === 'failed') && (
            <p role="alert" className="error">
              {noFace ? PRINT_TEXT.noFace : PRINT_TEXT.failed}
            </p>
          )}
        </div>
        <div className="print-preview">
          {loaded.state === 'empty' ? (
            <p className="empty-note">{PRINT_TEXT.nothing}</p>
          ) : (
            <>
              <div className="print-sheet" ref={sheet}>
                {doc !== null && (
                  <iframe
                    ref={frame}
                    title={PRINT_TEXT.frame}
                    sandbox="allow-same-origin allow-modals"
                    srcDoc={doc}
                    style={frameStyle}
                    onLoad={() => setFrameDoc(doc)}
                  />
                )}
              </div>
              <p className="field-help">{PRINT_TEXT.caption}</p>
            </>
          )}
        </div>
      </div>
      <p className="print-footer">{PRINT_TEXT.footer}</p>
      <a className="print-back" href={writeHref(projectId)}>
        {PRINT_TEXT.back}
      </a>
    </section>
  );
}
