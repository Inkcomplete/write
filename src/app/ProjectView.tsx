import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import TopBar from './TopBar';
import { ExportMenu, ImportFountain, ImportManuscript } from './ImportExport';
import Binder from './Binder';
import PicturesPanel from './PicturesPanel';
import TrashScreen, { TrashLink } from './TrashScreen';
import FindReplace, { FindLink } from './FindReplace';
import BookDetails, { DetailsLink } from './BookDetails';
import PrintView from './PrintView';
import WordictView from './WordictView';
import SharingView, { SharingLink } from './SharingView';
import FocusBar from './FocusBar';
import WritingTools from './WritingTools';
import FormatTools from './FormatTools';
import PromiseChip from './PromiseChip';
import HistoryPanel, { type HistoryItem } from './HistoryPanel';
import HistoryNotice from './HistoryNotice';
import CardDialog from './CardDialog';
import { BinderPictures } from './CoverPicker';
import Inspector, { editingFacts, rememberTab, rememberedTab, tabPanelId, type CardChange, type InspectorTab } from './Inspector';
import AssistantPanel, { AssistantGate } from './AssistantPanel';
import Corkboard from './Corkboard';
import PlotGrid from './PlotGrid';
import ProcrastinoteView from './ProcrastinoteView';
import WorldView from './WorldView';
import { NoteLive } from './NoteLive';
import { TextNotesHost } from './NotesMargin';
import ConflictView from './ConflictView';
import { BookStorage } from './StorageView';
import { useBookSync } from './bookSync';
import { useProgressFor } from '../goals/useProgress';
import { usePromiseFor } from '../goals/usePromise';
import { usePlaceTimeFor, type Place } from '../goals/placeTime';
import { usePrefs } from '../goals/prefs';
import { escapeIsFree, isFocusChord, isNoteChord, useFocus } from '../focus/useFocus';
import BibleEditor from './BibleEditor';
import PinnedPanels from './PinnedPanels';
import { PIN_LIMIT_MESSAGE, unpinEntry, usePinRefused } from './pins';
import { LookButton, usePageColumn } from './LookSettings';
import ConfirmDialog from './ConfirmDialog';
import LabelDialogs, { labelUsage } from './LabelPicker';
import SceneEditor from '../editor/SceneEditor';
import { PictureHostFor } from './InsertPicture';
import ScriptEditor, { type ScriptControl } from '../editor/ScriptEditor';
import { LineTypeSelect } from './LineTypePicker';
import PageStatus from './PageStatus';
import { useScriptPages } from './scriptPages';
import type { LineType } from '../screenplay/fountain';
import {
  flushPendingSave,
  pendingBibleSaveFor,
  useBibleDraft,
  useFlushOnLeave,
  useSaveStatus,
  useSceneDraft,
} from './autosave';
import { UNTITLED_ENTRY } from './bibleLabels';
import { UNTITLED_NOTE } from '../project/binder';
import { formatWords } from './format';
import { useProject } from './useProject';
import { holdBook } from './bookLock';
import { recoverBook } from './unsavedJournal';
import { getStore } from './store';
import { currentBibleNames, bookContext } from './bookContext';
import { deletedMachineFacts, mergeFacts } from '../assistant/notes';
import { deletedFacts, rememberDeletedFacts } from '../editor/notesPlugin';
import { bookHref, findHref, navigate, rememberBookTarget, useRoute, type BookView } from './router';
import { scenePositionLabel } from '../project/binder';
import { notePageIds } from '../project/corkboard';
import { labelsOf } from '../project/manifest';
import { countWords } from '../project/wordCount';
import type { SceneMeta } from '../project/types';

export { flushPendingSave };


function countLabel(body: string, meta: SceneMeta): string {
  const words = formatWords(countWords(body));
  return meta.wordTarget === null ? words : `${words} · target ${meta.wordTarget.toLocaleString('en-US')}`;
}

/** Matches the breakpoint in app.css below which the binder and scene card fold away. */
const SMALL_SCREEN = '(max-width: 760px)';
const isSmallScreen = () => typeof window.matchMedia === 'function' && window.matchMedia(SMALL_SCREEN).matches;

type Panel = 'binder' | 'inspector' | 'assistant' | 'history';

const RELEASE_TIMEOUT_MS = 5_000;

type BookProps = {
  projectId: string;
  sceneId: string | null;
  bibleId?: string | null;
  /** The book's own views (the Write, Corkboard, Plot grid and Procrastinote tabs). */
  view?: BookView;
  /** Which screen of the book: the views above, or its conflicts or storage screen. */
  screen?: 'book' | 'conflicts' | 'storage' | 'pictures' | 'trash' | 'find' | 'details' | 'print' | 'progress' | 'sharing';
};

/**
 * Opens the book only while this tab holds its lock, so two tabs never edit
 * one book. The lock is let go when the view unmounts, after its last saves.
 */
export default function ProjectView({ projectId, sceneId, bibleId = null, view = 'write', screen = 'book' }: BookProps) {
  const [attempt, setAttempt] = useState(0);
  const [lock, setLock] = useState<{ projectId: string; granted: boolean } | null>(null);

  useEffect(() => {
    const hold = holdBook(projectId);
    let live = true;
    void hold.granted
      .then(async (granted) => {
        if (granted) {
          // Text journalled while another tab held this book was skipped at
          // start; apply it now, before any scene is read. Own saves land first.
          await flushPendingSave();
          await recoverBook(getStore(), projectId).catch((e: unknown) => console.error(e));
        }
        return granted;
      })
      .then((granted) => live && setLock({ projectId, granted }));
    return () => {
      live = false;
      // Let go once the last saves land, or after 5 s if they never settle.
      const timer = setTimeout(hold.release, RELEASE_TIMEOUT_MS);
      void flushPendingSave().finally(() => {
        clearTimeout(timer);
        hold.release();
      });
    };
  }, [projectId, attempt]);

  // While trying again, the previous answer stays on screen.
  const current = lock?.projectId === projectId ? lock : null;
  if (!current) {
    return (
      <main className="home notice">
        <p>Opening…</p>
      </main>
    );
  }
  if (!current.granted) {
    return (
      <main className="home notice">
        <div className="notice-card">
          <h1>This book is open in another tab</h1>
          <p>To keep your text safe, a book can be edited in one tab at a time. Close the other tab, then try again.</p>
          <div className="dialog-actions">
            <button type="button" className="btn-primary" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
            <button type="button" onClick={() => navigate('#/')}>
              Back to books
            </button>
          </div>
        </div>
      </main>
    );
  }
  return <Book projectId={projectId} sceneId={sceneId} bibleId={bibleId} view={view} screen={screen} />;
}

function Book({ projectId, sceneId, bibleId = null, view = 'write', screen = 'book' }: BookProps) {
  const status = useProject((s) => s.status);
  const manifest = useProject((s) => s.manifest);
  const index = useProject((s) => s.index);
  const bible = useProject((s) => s.bible);
  const openSceneId = useProject((s) => s.openSceneId);
  const openBibleId = useProject((s) => s.openBibleId);
  const failed = useProject((s) => s.failed);
  const saveFailed = useSaveStatus((s) => s.failed);
  const notice = useProject((s) => s.notice);
  const { draft: anyDraft, edit, editMeta, metaOf } = useSceneDraft(projectId);
  // Only the routed scene is ever editable: while it loads, the scene left behind is not shown.
  const draft = anyDraft && anyDraft.meta.id === sceneId ? anyDraft : null;
  const { draft: anyEntry, edit: editEntry } = useBibleDraft(projectId);
  const entry = anyEntry && anyEntry.meta.id === bibleId ? anyEntry : null;
  // A screenplay's page counts, laid out from the stored scenes and the open scene's unsaved text (null for a novel).
  const scriptPages = useScriptPages(projectId, manifest, index, draft && { id: draft.meta.id, body: draft.body });
  const loadedId = manifest?.id ?? null;
  // A new entry opens with its title selected; the id waits here until the editor has done that.
  const [freshEntry, setFreshEntry] = useState<string | null>(null);
  // The open prose editor (scene or sketchpad), for the formatting buttons above it.
  const [proseEditor, setProseEditor] = useState<Editor | null>(null);
  // The open scene's editor, prose or script, whose highlighted text Check the selection reads.
  const [textEditor, setTextEditor] = useState<Editor | null>(null);
  const freshRef = useRef<string | null>(null);
  // The entry Move to trash asks about: from the entry editor's button or from its row's menu in the binder.
  const [confirmTrash, setConfirmTrash] = useState<{ id: string; title: string; from: 'editor' | 'menu' } | null>(null);
  // The scene whose card is open in place on the corkboard (owner, step 7), through the one scene draft.
  const [cardOf, setCardOf] = useState<string | null>(null);
  // The card's scene, once asked to open; it is gone when the open scene is no longer it (moved to
  // the trash by a sync, or not found): the card then says so instead of "Opening…" (final review I3).
  const cardAsked = useRef<string | null>(null);
  const [cardGone, setCardGone] = useState(false);
  const [managingLabels, setManagingLabels] = useState(false);
  const bibleMissing = useProject((s) => s.bibleMissing);
  // Said to screen readers when an entry is added or moved to the trash.
  const [announcement, setAnnouncement] = useState('');
  const [trashFailed, setTrashFailed] = useState(false);
  // A fourth pin refused: said, and shown as a banner, until the next pin or unpin.
  const pinRefused = usePinRefused(projectId);
  const entryTitle = entry ? entry.meta.title || UNTITLED_ENTRY : '';

  // On small screens the binder and the inspector column fold away; at most one is open.
  // 'inspector' shows the column on its scene card tab, 'assistant' on its assistant tab.
  const [panel, setPanel] = useState<Panel | null>(null);
  // The Line type picker (inspector and, on narrow screens, the scene header) and the open script's editor.
  const [lineType, setLineType] = useState<LineType | null>(null);
  const columnStyle = usePageColumn();
  const scriptControl = useRef<ScriptControl | null>(null);
  const lineTypeActions = {
    onChange: (t: Exclude<LineType, 'raw'>, toText: boolean) => scriptControl.current?.setType(t, toText),
    onLeave: () => scriptControl.current?.endRun(),
  };
  const [tab, setTabNow] = useState<InspectorTab>(rememberedTab);
  const setTab = (next: InspectorTab) => {
    setTabNow(next);
    rememberTab(next);
  };
  const panelNow = useRef(panel);
  useEffect(() => {
    panelNow.current = panel;
  }, [panel]);
  const toggle = (which: Panel) => {
    const opening = panel !== which;
    setPanel(opening ? which : null);
    if (opening && which !== 'binder') setTab(which === 'inspector' ? 'card' : which);
  };
  const pane = useRef<HTMLElement>(null);
  const binderToggle = useRef<HTMLButtonElement>(null);
  const assistantToggle = useRef<HTMLButtonElement>(null);
  // Where focus goes once the binder has folded away: a scene's text, or (null) the Binder button.
  const focusAfterFold = useRef<{ id: string | null } | null>(null);
  const routedId = sceneId ?? bibleId;
  useEffect(() => {
    // Choosing, adding or trashing a scene or an entry in the binder shows the editor again.
    if (panelNow.current !== 'binder') return;
    setPanel(null);
    // Focus was in the binder, which is now hidden: move it somewhere visible.
    // A new entry's title takes the focus itself; the Pictures page, its heading.
    if (!isSmallScreen()) return;
    if (screen === 'pictures' || screen === 'trash' || screen === 'find' || screen === 'details' || screen === 'print' || screen === 'progress' || screen === 'sharing')
      requestAnimationFrame(() =>
        pane.current
          ?.querySelector<HTMLElement>(
            screen === 'trash'
              ? '.trash-page h1'
              : screen === 'find'
                ? '.find-page input'
                : screen === 'details'
                  ? '.details-page h1'
                  : screen === 'print'
                    ? '.print-page h1'
                    : screen === 'progress'
                      ? '.wordict-page h1'
                      : screen === 'sharing'
                        ? '.sharing-page h1'
                        : '.pictures-page h1',
          )
          ?.focus(),
      );
    else if (!(routedId && routedId === freshRef.current)) focusAfterFold.current = { id: routedId };
  }, [routedId, screen]);
  useEffect(() => {
    const target = focusAfterFold.current;
    if (!target) return;
    if (target.id === null) {
      focusAfterFold.current = null;
      binderToggle.current?.focus();
    } else if (draft?.meta.id === target.id || entry?.meta.id === target.id) {
      const text = pane.current?.querySelector<HTMLElement>('.manuscript');
      if (text) {
        focusAfterFold.current = null;
        text.focus();
      }
    }
  });

  useFlushOnLeave();

  // Ctrl+Shift+F (⌘⇧F on a Mac) opens Find and replace from anywhere in a novel (G11); the browser's own Ctrl+F is left alone.
  const openItem = useRef<string | null>(null);
  openItem.current = sceneId ?? bibleId;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // By the letter typed (`key`), never the key's place (`code`): on another layout one combination only (M6).
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f') return;
      // Never under an open dialog: it would navigate away beneath it.
      if (document.querySelector('[aria-modal="true"]')) return;
      const m = useProject.getState().manifest;
      if (m?.id !== projectId || m.kind === 'screenplay') return;
      e.preventDefault();
      if (screen === 'find') document.querySelector<HTMLElement>('.find-page input')?.focus();
      else navigate(findHref(projectId, openItem.current));
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [projectId, screen]);

  // Focus mode (step 10, preflight F2, F26–F29): for an open scene or note page in the Write view.
  const focusOn = useFocus((s) => s.on);
  const typewriter = usePrefs((s) => s.focus.typewriter);
  const canFocus = useRef(false);
  canFocus.current = screen === 'book' && view === 'write' && draft !== null;
  // Editors the writer has been in (a click, a key, Tab): their caret is where the writer put it.
  const visited = useRef(new WeakSet<Element>());
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const text = (e.target as Element | null)?.closest?.('.manuscript');
      if (text) visited.current.add(text);
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, []);
  /**
   * The text gets the focus back, at its own caret (the editor keeps its selection). A text the
   * writer has not been in yet has no caret of theirs: it goes to the end, where typing carries on,
   * not to the top of the scene (T8).
   */
  const focusText = () => {
    const text = pane.current?.querySelector<HTMLElement & { editor?: Editor }>('.manuscript');
    if (text?.editor) {
      // Not `commands.focus('end')`: that focuses a frame later, and a key typed at once would be lost.
      if (!visited.current.has(text)) text.editor.chain().setTextSelection(text.editor.state.doc.content.size).scrollIntoView().run();
      text.editor.view.focus();
    } else text?.focus();
  };
  const enterFocus = () => {
    // A panel open over the text on a small screen folds away: the text is what focus mode shows.
    setPanel(null);
    void useFocus.getState().enter();
    focusText();
  };
  const leaveFocus = () => {
    void useFocus.getState().leave();
    focusText();
  };
  const focusActions = useRef({ enterFocus, leaveFocus });
  focusActions.current = { enterFocus, leaveFocus };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const on = useFocus.getState().on;
      // Escape leaves, unless something took it first: a dialog, a popover, a suggestion, a composition (F27).
      const escape = on && escapeIsFree(e);
      if (!escape && !isFocusChord(e)) return;
      // Never under an open dialog.
      if (document.querySelector('[aria-modal="true"], dialog[open]')) return;
      if (escape) return focusActions.current.leaveFocus();
      if (!on && !canFocus.current) return;
      e.preventDefault();
      if (on) focusActions.current.leaveFocus();
      else focusActions.current.enterFocus();
    };
    // A note's chord in the text while in focus mode: the margin it opens in is hidden there, so
    // focus mode is left first (before the editor acts on the key) and the note is seen.
    const onNoteChord = (e: KeyboardEvent) => {
      if (!useFocus.getState().on || !isNoteChord(e) || document.querySelector('[aria-modal="true"], dialog[open]')) return;
      if ((e.target as Element | null)?.closest?.('.manuscript')) void useFocus.getState().leave();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('keydown', onNoteChord, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('keydown', onNoteChord, true);
    };
  }, []);
  // Leaving the open scene or note page (another one, another screen or view) leaves focus mode; a
  // change of the query alone (`?note=`, a post-it) does not. So does closing the book.
  useEffect(() => {
    void useFocus.getState().leave();
  }, [projectId, sceneId, bibleId, view, screen]);
  useEffect(() => () => void useFocus.getState().leave(), []);
  const textOpen = draft !== null;
  useEffect(() => {
    if (!textOpen) void useFocus.getState().leave();
  }, [textOpen]);

  // History has nothing to show once no scene, note page or entry is open (the Trash, the Pictures
  // page): on a small screen its panel folds away rather than hide the page.
  const historyShown = screen === 'book' && (draft !== null || entry !== null);
  useEffect(() => {
    if (!historyShown && panelNow.current === 'history') setPanel(null);
  }, [historyShown]);

  // `?row=<id>` (a chapter or section note's Go to): the binder shows that row, opened as a panel on a small screen.
  const route = useRoute();
  const focusRow = route.name === 'book' && view === 'write' && screen === 'book' ? route.query.get('row') : null;
  useEffect(() => {
    if (focusRow && isSmallScreen()) setPanel('binder');
  }, [focusRow]);

  useEffect(() => setTrashFailed(false), [bibleId]);
  // An entry that is gone is not where the Write tab returns to.
  useEffect(() => {
    if (!bibleMissing || bibleMissing !== bibleId) return;
    rememberBookTarget(projectId, { sceneId: null, bibleId: null });
    redraw((n) => n + 1); // the Write tab was drawn before it forgot
  }, [projectId, bibleId, bibleMissing]);

  // The Write tab returns to what was open last.
  const [, redraw] = useState(0);
  useEffect(() => {
    if (screen !== 'book' || view !== 'write') return;
    rememberBookTarget(projectId, { sceneId, bibleId });
    redraw((n) => n + 1); // the Write tab was drawn before it remembered
  }, [projectId, sceneId, bibleId, view, screen]);

  useEffect(() => {
    void useProject.getState().load(projectId);
  }, [projectId]);

  const ready = status === 'ready' && loadedId === projectId;
  // Rendered only while this tab holds the book and its journal has been applied (ProjectView).
  // The book, storage and conflict screens are one mounted Book, so moving between them keeps sync running.
  useBookSync(projectId, ready);
  // Wordict's session and the book's word records, while this tab holds the book (step 10, F16).
  useProgressFor(projectId, ready);
  // The promise, and time by place, on this device while this tab holds the book (section H, F21).
  usePromiseFor(projectId, ready);
  const place: Place | null =
    screen !== 'book'
      ? null
      : view === 'notes'
        ? 'notes'
        : view === 'corkboard' || view === 'plot' || view === 'world'
          ? 'planning'
          : entry
            ? 'sideworld'
            : draft
              ? draft.meta.page === 'note'
                ? 'notes'
                : 'book'
              : null;
  usePlaceTimeFor(projectId, ready, place);

  useEffect(() => {
    // Save the scene being left before reading the next one, so reopening a
    // scene can never read text older than what was typed into it.
    // The same for an entry: the route decides which of the two is open, and the other is closed.
    if (!ready) return;
    void flushPendingSave().then(() => {
      void useProject.getState().openScene(sceneId);
      void useProject.getState().openBibleEntry(bibleId);
    });
  }, [ready, sceneId, bibleId]);

  const focusTrashButton = (from: 'editor' | 'menu' = 'editor', id?: string) =>
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(from === 'menu' ? `#binder [data-entry-actions="${id}"]` : '[data-trash-entry]')
        ?.focus(),
    );
  const askTrashEntry = (id: string, from: 'editor' | 'menu') => {
    const meta = entry?.meta.id === id ? entry.meta : bible.find((e) => e.id === id);
    if (meta) setConfirmTrash({ id, title: meta.title || UNTITLED_ENTRY, from });
  };
  const trashEntry = async ({ id, title, from }: { id: string; title: string; from: 'editor' | 'menu' }) => {
    setConfirmTrash(null);
    setTrashFailed(false);
    await flushPendingSave(); // so the trashed copy holds the newest words
    // A save that failed is still pending: keep the entry, and its text, open.
    if (pendingBibleSaveFor(projectId, id)) {
      focusTrashButton(from, id);
      return;
    }
    if (!(await useProject.getState().trashBibleEntry(id))) {
      setTrashFailed(true);
      focusTrashButton(from, id);
      return;
    }
    unpinEntry(projectId, id); // a pinned entry that is trashed is unpinned
    setAnnouncement(`Moved “${title}” to the trash.`);
    // Leaving the entry only if it was the one open; an entry trashed from its menu leaves the open text where it is.
    if (bibleId === id) navigate(bookHref(projectId));
    // The entry's own buttons (or its row) are gone: focus goes to where a new entry is added.
    requestAnimationFrame(() =>
      (isSmallScreen() && panelNow.current !== 'binder' ? binderToggle.current : document.querySelector<HTMLElement>('#binder [data-add-bible]'))?.focus(),
    );
  };

  /** A card change for scene `id` through its draft; the assistant's facts the writer removed are never added back. */
  const changeCard = (id: string, meta: CardChange) => {
    const before = metaOf(id);
    if (before && meta.facts) rememberDeletedFacts(projectId, id, deletedMachineFacts(before, meta.facts));
    edit(id, { meta });
  };
  const openCard = (id: string) => {
    setCardOf(id);
    setCardGone(false);
    cardAsked.current = null;
    // The scene left open is saved first, as when the Write page opens another scene.
    void flushPendingSave().then(() => {
      const opening = useProject.getState().openScene(id);
      cardAsked.current = id;
      return opening;
    });
  };
  useEffect(() => {
    if (cardOf !== null && cardAsked.current === cardOf && openSceneId !== cardOf) setCardGone(true);
  }, [cardOf, openSceneId]);
  // Leaving the corkboard (Back, a link, another view) closes the card: it never comes back by itself.
  useEffect(() => {
    if (view === 'corkboard') return;
    cardAsked.current = null;
    setCardOf(null);
    setCardGone(false);
  }, [view]);
  const closeCard = (back = true) => {
    const id = cardOf;
    cardAsked.current = null;
    setCardOf(null);
    setCardGone(false);
    if (!back) return;
    void flushPendingSave().then(() => {
      if (useProject.getState().openSceneId === id) void useProject.getState().openScene(null);
    });
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-card-open="${id}"]`)?.focus());
  };

  if (status === 'storage-unavailable') {
    return (
      <main className="home notice">
        <div className="notice-card">
          <p role="alert">This browser is blocking on-device storage, so nothing you write here can be saved.</p>
          <a href="#/">All books</a>
        </div>
      </main>
    );
  }
  if (status === 'not-found') {
    return (
      <main className="home notice">
        <div className="notice-card">
          <p>This book is not on this device.</p>
          <a href="#/">All books</a>
        </div>
      </main>
    );
  }
  const readError = (
    <p role="alert" className="banner error">
      Something went wrong reading this book. Reload the page to try again.
    </p>
  );
  if (status === 'error') {
    return (
      <main className="home notice">
        <div className="notice-card">
          {readError}
          <a href="#/">All books</a>
        </div>
      </main>
    );
  }
  if (!ready || !manifest) {
    return (
      <main className="home notice">
        <p>Opening…</p>
      </main>
    );
  }

  if (screen === 'conflicts') {
    return (
      <div className="book">
        <TopBar title={manifest.title} projectId={projectId} kind={manifest.kind} />
        <ConflictView projectId={projectId} />
        <NoteLive />
      </div>
    );
  }
  if (screen === 'storage') {
    return (
      <div className="book">
        <TopBar title={manifest.title} projectId={projectId} kind={manifest.kind} />
        <BookStorage projectId={projectId} title={manifest.title} />
        <NoteLive />
      </div>
    );
  }

  // A screenplay shows pages where a novel shows words (F24, F36).
  const screenplay = manifest.kind === 'screenplay';
  if (view !== 'write') {
    return (
      <div className="book">
        <TopBar title={manifest.title} projectId={projectId} kind={manifest.kind} view={view} />
        {failed && readError}
        {saveFailed && (
          <p role="alert" className="banner error">
            Could not save your last changes on this device.
          </p>
        )}
        {notice && (
          <p role="alert" className="banner error">
            {notice}
          </p>
        )}
        <HistoryNotice />
        {view === 'world' ? (
          <WorldView key={projectId} projectId={projectId} kind={manifest.kind} />
        ) : view === 'notes' ? (
          <ProcrastinoteView />
        ) : view === 'corkboard' ? (
          <Corkboard
            projectId={projectId}
            binder={manifest.binder}
            index={index}
            labels={labelsOf(manifest)}
            sceneRows={screenplay ? (scriptPages?.rowsOf ?? null) : undefined}
            onOpenCard={openCard}
          />
        ) : (
          <PlotGrid projectId={projectId} manifest={manifest} index={index} labels={labelsOf(manifest)} />
        )}
        {view === 'corkboard' && cardOf && (
          <CardDialog
            projectId={projectId}
            sceneId={cardOf}
            meta={anyDraft?.meta.id === cardOf ? anyDraft.meta : null}
            gone={cardGone}
            labels={labelsOf(manifest)}
            script={index.find((e) => e.id === cardOf)?.ext === 'fountain'}
            onChange={(meta) => changeCard(cardOf, meta)}
            onManageLabels={() => setManagingLabels(true)}
            onOpenWrite={() => closeCard(false)}
            onClose={() => closeCard()}
          />
        )}
        {view === 'corkboard' && managingLabels && (
          <LabelDialogs
            target={null}
            labels={labelsOf(manifest)}
            usage={(id) => labelUsage(manifest.binder, index, id)}
            onClose={() => {
              setManagingLabels(false);
              document.querySelector<HTMLElement>('[data-card-manage-labels]')?.focus();
            }}
          />
        )}
        <NoteLive />
      </div>
    );
  }

  const hasScenes = index.length > 0;
  const labels = labelsOf(manifest);
  const isNote = draft?.meta.page === 'note';
  // The editor is chosen by the file's extension (preflight F6): a .fountain scene or note page opens
  // in the script editor, never in the Markdown editor, which would rewrite its text.
  const isScript = draft !== null && (draft.ext === 'fountain' || index.find((e) => e.id === draft.meta.id)?.ext === 'fountain');
  const position = draft && !isNote && scenePositionLabel(manifest.binder, draft.meta.id, notePageIds(index));
  // The assistant works on a scene of the book's own kind only: prose in a novel, Fountain in a
  // screenplay (Task 8). A note page, a stray .fountain file in a novel or a .md file in a
  // screenplay gets none, so nothing of it is sent to Claude.
  const assisted = draft !== null && !isNote && isScript === screenplay;
  // The promise chip: for a scene of the book only (typing on a note page does not run the clock,
  // so its line shows none), and one at a time: in focus mode the bar's, not a hidden one in the line.
  const promiseChip = draft && !isNote ? <PromiseChip projectId={projectId} onDone={focusText} /> : null;
  const assistant =
    draft && assisted
      ? {
          projectId,
          sceneId: draft.meta.id,
          loadContext: bookContext(projectId, draft.meta.id),
          // From the live index and unsaved renames, read when a fix is judged (the editor is built once).
          names: () => currentBibleNames(projectId),
          notes: {
            facts: () => {
              const meta = metaOf(draft.meta.id);
              return { facts: meta?.facts ?? [], factsEdited: meta?.factsEdited ?? [] };
            },
            // Through the scene draft, like the writer's edits to the card: one writer of
            // the scene file, journalled, saved and synced. The writer's facts stay, the
            // ones the writer deleted are not added again, and an unchanged list is not saved.
            onFacts: (machine: string[]) =>
              editMeta(draft.meta.id, (meta) => {
                const facts = mergeFacts(meta, machine, deletedFacts(projectId, draft.meta.id));
                return facts ? { facts } : null;
              }),
            revision: () => getStore().sceneSyncState(projectId, draft.meta.id),
            factsBusy: editingFacts,
          },
        }
      : undefined;
  // The open scene, note page or entry, for the History tab (F28); none while nothing is open.
  const historyItem: HistoryItem | null = draft
    ? {
        id: draft.meta.id,
        kind: isNote ? 'note-page' : 'scene',
        title: index.find((e) => e.id === draft.meta.id)?.title || draft.meta.title || (isNote ? UNTITLED_NOTE : 'Untitled scene'),
      }
    : entry
      ? { id: entry.meta.id, kind: 'entry', title: entryTitle }
      : null;
  const historyBody = draft?.body ?? entry?.body ?? '';
  /** After a restore: on a small screen the panel folds away, and focus goes back into the text (F16). */
  const afterRestore = () => {
    const id = historyItem?.id ?? null;
    if (panelNow.current === 'history') setPanel(null);
    focusAfterFold.current = { id };
    redraw((n) => n + 1);
  };
  return (
    <div className={focusOn ? `book book-write focus-on${typewriter ? ' typewriter' : ''}` : 'book book-write'}>
      <TopBar title={manifest.title} projectId={projectId} kind={manifest.kind} view={view} hidden={focusOn} />
      {failed && readError}
      {saveFailed && (
        <p role="alert" className="banner error">
          Could not save your last changes on this device.
        </p>
      )}
      {notice && (
        <p role="alert" className="banner error">
          {notice}
        </p>
      )}
      <HistoryNotice />
      {trashFailed && (
        <p role="alert" className="banner error">
          Could not move this entry to the trash.
        </p>
      )}
      {pinRefused > 0 && (
        <p role="alert" className="banner error" key={pinRefused}>
          {PIN_LIMIT_MESSAGE}
        </p>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {/* The notes' live region: one per book screen, named “Note changes”. */}
      <NoteLive />
      <FocusSaid />
      <div className="panel-toggles" hidden={focusOn}>
        <button
          ref={binderToggle}
          type="button"
          aria-expanded={panel === 'binder'}
          aria-controls="binder"
          onClick={() => toggle('binder')}
        >
          Binder
        </button>
        <button
          type="button"
          aria-expanded={panel === 'inspector'}
          aria-controls={tabPanelId('card')}
          onClick={() => toggle('inspector')}
        >
          Scene card
        </button>
        <button
          type="button"
          ref={assistantToggle}
          aria-expanded={panel === 'assistant'}
          aria-controls={tabPanelId('assistant')}
          onClick={() => toggle('assistant')}
        >
          Assistant
        </button>
        {historyItem && (
          <button type="button" aria-expanded={panel === 'history'} aria-controls={tabPanelId('history')} onClick={() => toggle('history')}>
            History
          </button>
        )}
      </div>
      <AssistantGate projectId={projectId} />
      <div className={`book-body${panel ? ` show-${panel}` : ''}`}>
        <Binder
          projectId={projectId}
          binder={manifest.binder}
          index={index}
          openSceneId={openSceneId}
          pages={screenplay ? (scriptPages?.pages ?? null) : undefined}
          focusRow={focusRow && (panel === 'binder' || !isSmallScreen()) ? focusRow : null}
          pictures={<BinderPictures projectId={projectId} title={manifest.title} />}
          hidden={focusOn}
          bookFiles={
            <>
              {!screenplay && <DetailsLink projectId={projectId} />}
              {!screenplay && <FindLink projectId={projectId} itemId={sceneId ?? bibleId} />}
              <ExportMenu projectId={projectId} title={manifest.title} kind={manifest.kind} />
              {/* Markdown and Word files are prose: they are not imported into a screenplay (D10). */}
              {screenplay ? <ImportFountain projectId={projectId} /> : <ImportManuscript projectId={projectId} />}
              {/* Sharing is for novels (preflight F2, F6): under Export and Import. */}
              {!screenplay && <SharingLink projectId={projectId} />}
              <TrashLink projectId={projectId} />
            </>
          }
          bible={bible}
          labels={labels}
          openBibleId={openBibleId}
          onBibleAdded={(id, title) => {
            freshRef.current = id;
            setFreshEntry(id);
            setAnnouncement(`Added “${title}” to the story bible.`);
          }}
          onTrashEntry={(id) => askTrashEntry(id, 'menu')}
        />
        <main className="editor-pane" ref={pane}>
          {screen === 'pictures' ? (
            <PicturesPanel projectId={projectId} />
          ) : screen === 'trash' ? (
            <TrashScreen projectId={projectId} />
          ) : screen === 'details' && !screenplay ? (
            <BookDetails projectId={projectId} />
          ) : screen === 'print' && !screenplay ? (
            <PrintView projectId={projectId} />
          ) : screen === 'progress' ? (
            <WordictView projectId={projectId} />
          ) : screen === 'sharing' && !screenplay ? (
            <SharingView projectId={projectId} />
          ) : screen === 'find' ? (
            <FindReplace projectId={projectId} from={route.name === 'find' ? route.scene : null} />
          ) : draft && isScript ? (
            <TextNotesHost key={`scene:${draft.meta.id}`} projectId={projectId} kind={isNote ? 'notePage' : 'scene'} id={draft.meta.id} pane={pane} script>
              {(notes) => (
                <article className={notes.beside ? 'scene with-margin' : 'scene'}>
                  <header className="scene-header" hidden={focusOn}>
                    {isNote && <span>Sketchpad</span>}
                    {position && <span>{position}</span>}
                    {!isNote ? (
                      // A screenplay scene: where it starts and how long the script is, in place of words (F24).
                      <PageStatus pages={scriptPages} sceneId={draft.meta.id} />
                    ) : (
                      <span>{formatWords(countWords(draft.body))}</span>
                    )}
                    <LineTypeSelect type={lineType} {...lineTypeActions} />
                    <span className="scene-tools">
                      {notes.bar}
                      <WritingTools onFocus={enterFocus} promise={focusOn ? null : promiseChip} />
                    </span>
                  </header>
                  <div className="notes-columns">
                    <ScriptEditor
                      key={`${draft.key}:${isNote ? 'note' : 'text'}`}
                      label={isNote ? 'Sketchpad text' : undefined}
                      emptyType={isNote ? 'action' : 'scene'}
                      body={draft.body}
                      onChange={(body) => edit(draft.meta.id, { body })}
                      onLineType={setLineType}
                      control={scriptControl}
                      assistant={assistant}
                      noteMarks={notes.noteMarks}
                      onEditor={(e) => {
                        notes.onEditor(e);
                        setTextEditor(e);
                      }}
                      escapeLeaves={!focusOn}
                    />
                    <FocusHidden hidden={focusOn}>{notes.margin}</FocusHidden>
                  </div>
                </article>
              )}
            </TextNotesHost>
          ) : draft ? (
            <TextNotesHost key={`scene:${draft.meta.id}`} projectId={projectId} kind={isNote ? 'notePage' : 'scene'} id={draft.meta.id} pane={pane}>
              {(notes) => (
                <PictureHostFor projectId={projectId} where={isNote ? 'page' : 'scene'}>
                  {(pictures) => (
                    <article className={notes.beside ? 'scene with-margin' : 'scene'} style={columnStyle}>
                      <header className="scene-header" hidden={focusOn}>
                        {isNote && <span>Sketchpad</span>}
                        {position && <span>{position}</span>}
                        <span>{isNote ? formatWords(countWords(draft.body)) : countLabel(draft.body, draft.meta)}</span>
                        <span className="scene-tools">
                          <LookButton />
                          <FormatTools editor={proseEditor} />
                          {pictures.button}
                          {notes.bar}
                          <WritingTools onFocus={enterFocus} promise={focusOn ? null : promiseChip} />
                        </span>
                      </header>
                      <div className="notes-columns">
                        <SceneEditor
                          // A note page has no assistant: the editor is built again when the page changes kind.
                          key={`${draft.key}:${isNote ? 'note' : 'text'}`}
                          label={isNote ? 'Sketchpad text' : undefined}
                          body={draft.body}
                          onChange={(body) => edit(draft.meta.id, { body })}
                          assistant={assistant}
                          noteMarks={notes.noteMarks}
                          pictures={pictures.editorOptions}
                          onEditor={(e) => {
                            notes.onEditor(e);
                            pictures.onEditor(e);
                            setProseEditor(e);
                            setTextEditor(e);
                          }}
                        />
                        <FocusHidden hidden={focusOn}>{notes.margin}</FocusHidden>
                      </div>
                      {pictures.ui}
                    </article>
                  )}
                </PictureHostFor>
              )}
            </TextNotesHost>
          ) : entry ? (
            <TextNotesHost key={`entry:${entry.meta.id}`} projectId={projectId} kind="entry" id={entry.meta.id} pane={pane}>
              {(notes) => (
                <BibleEditor
                  key={entry.key}
                  meta={entry.meta}
                  body={entry.body}
                  onMeta={(meta) => editEntry(entry.meta.id, { meta })}
                  onBody={(body) => editEntry(entry.meta.id, { body })}
                  onTrash={() => askTrashEntry(entry.meta.id, 'editor')}
                  selectTitle={freshEntry === entry.meta.id}
                  onTitleSelected={() => {
                    freshRef.current = null;
                    setFreshEntry(null);
                  }}
                  notes={notes}
                  projectId={projectId}
                />
              )}
            </TextNotesHost>
          ) : (
            !openSceneId &&
            !openBibleId &&
            // An entry still being opened says nothing; one that was tried and not found says so.
            (bibleId === null || bibleMissing === bibleId) && (
              <p className="empty-note">
                {bibleId !== null
                  ? 'This entry is not here any more. Choose another from the binder.'
                  : hasScenes
                    ? 'Choose a scene from the binder.'
                    : 'Add a scene to start writing.'}
              </p>
            )
          )}
        </main>
        <Inspector
          projectId={projectId}
          meta={draft?.meta ?? null}
          entry={bibleId !== null}
          onChange={(meta) => {
            if (draft) changeCard(draft.meta.id, meta);
          }}
          tab={tab}
          onTab={setTab}
          hidden={focusOn}
          labels={labels}
          onManageLabels={() => setManagingLabels(true)}
          lineType={isScript ? { type: lineType, ...lineTypeActions } : undefined}
          history={
            historyItem && historyShown ? (
              <HistoryPanel projectId={projectId} item={historyItem} current={historyBody} onRestored={afterRestore} />
            ) : null
          }
          assistant={
            <AssistantPanel
              projectId={projectId}
              sceneId={assisted ? draft.meta.id : null}
              editor={assisted ? textEditor : null}
              onSuggest={() => {
                // On small screens the panel covers the text: fold it so the suggestion shows.
                if (panelNow.current !== 'assistant') return;
                setPanel(null);
                assistantToggle.current?.focus();
              }}
              onShowText={() => {
                if (panelNow.current === 'assistant') setPanel(null);
              }}
            />
          }
        />
      </div>
      {focusOn && <FocusBar projectId={projectId} onLeave={leaveFocus} promise={promiseChip} />}
      {/* Pinned Sideworld entries: over the Write view only, never in focus mode (brief: sideworld-menu). */}
      {screen === 'book' && view === 'write' && !focusOn && <PinnedPanels projectId={projectId} focusText={focusText} />}
      {managingLabels && (
        <LabelDialogs
          target={null}
          labels={labels}
          usage={(id) => labelUsage(manifest.binder, index, id)}
          onClose={() => {
            setManagingLabels(false);
            document.querySelector<HTMLElement>('[data-card-manage-labels]')?.focus();
          }}
        />
      )}
      {confirmTrash && (
        <ConfirmDialog
          text={`Move “${confirmTrash.title}” to the trash?`}
          confirmLabel="Move to trash"
          onConfirm={() => void trashEntry(confirmTrash)}
          onCancel={() => {
            setConfirmTrash(null);
            focusTrashButton(confirmTrash.from, confirmTrash.id);
          }}
        />
      )}
    </div>
  );
}

/** What focus mode says to screen readers, once each time it is entered or left. */
function FocusSaid() {
  const said = useFocus((s) => s.said);
  return (
    <p role="status" className="sr-only">
      {said.text && <span key={said.n}>{said.text}</span>}
    </p>
  );
}

/** The notes margin in focus mode: hidden with its state kept; no box of its own otherwise (`display: contents`). */
function FocusHidden({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  if (!children) return null;
  return (
    <div className="focus-hide" hidden={hidden}>
      {children}
    </div>
  );
}
