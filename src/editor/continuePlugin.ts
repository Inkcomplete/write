// Continue: when the writer pauses with the caret at the very end of the scene (or presses
// Ctrl/Cmd+Enter there), Claude is asked for the next sentence, which appears after the caret as
// grey text. Tab puts it into the text; anything else makes it go away.
//
// Safety, in order of importance:
// - The grey text is a decoration, never part of the document, until the writer presses Tab. So
//   it never reaches onChange, the unsaved-text journal, autosave, sync, the word count, copying
//   or the fix checker. Any change to the document or the selection removes it (the plugin state
//   drops it on every such transaction), and the controller cancels the request.
// - Tab inserts it as one ordinary transaction and undo step, only while the document is exactly
//   the one the request was made for and the caret is still where it was.
// - No request while Continue or the book's assistant is off, the tab is hidden, the status rules
//   it out, the editor is not focused, an IME composition is in progress, the selection is not
//   an empty caret at the very end, or the scene is empty; and, unless the writer presses
//   Ctrl/Cmd+Enter, never twice for the same text of a scene in this session.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as PmNode } from '@tiptap/pm/model';
import { docToMd } from './markdown';
import { getAssistant } from '../assistant/claudeProvider';
import { getAssistantStatus, subscribeAssistantStatus, type AssistantStatus } from '../assistant/status';
import { AssistantUnavailable } from '../assistant/types';
import { CONTINUE_LIMITS, TIMINGS } from '../assistant/defaults';
import { CONTINUE_TEXT } from '../assistant/prompts';
import { announce, setSceneContinueNotice } from '../assistant/assistantStore';
import { buildContext } from '../assistant/context';
import { loadContextScenes } from '../assistant/contextScenes';
import { getSettings, subscribeSettings } from '../settings/settings';
import { useProject } from '../app/useProject';
import { pendingSaveFor } from '../app/autosave';
import { getStore } from '../app/store';

/** Gives the stable context and the scene (with `body` as its text) for a request. */
export type ContextLoader = (body: string) => Promise<{ stable: string[]; scene: string }>;

export interface ContinueOptions {
  projectId: string;
  sceneId: string;
  /** Where the context comes from; by default the open book. */
  loadContext?: ContextLoader;
}

/** Said politely once a continuation is complete. */
export const CONTINUE_ANNOUNCEMENT = 'Suggestion available. Press Tab to accept.';

/** Said in the panel, once, when the scene is too long to be sent. */
export const CONTINUE_TOO_LONG_NOTICE = 'This scene is too long for Claude to suggest a next sentence.';

/** Statuses in which a request may be made (a request is what clears overloaded and rate-limit). */
const MAY_ASK: ReadonlySet<AssistantStatus> = new Set(['ok', 'overloaded', 'rate-limit']);

// ---- The grey text: a widget after the caret, dropped on any document or selection change -------

interface Ghost {
  id: number;
  pos: number;
  text: string;
}

interface GhostState {
  ghost: Ghost | null;
  decorations: DecorationSet;
}

const ghostKey = new PluginKey<GhostState>('inkcompleteContinue');
const EMPTY: GhostState = { ghost: null, decorations: DecorationSet.empty };

function ghostWidget(ghost: Ghost): Decoration {
  return Decoration.widget(
    ghost.pos,
    () => {
      const span = document.createElement('span');
      span.className = 'continue-ghost';
      // Not the writer's text: screen readers hear the announcement instead.
      span.setAttribute('aria-hidden', 'true');
      span.setAttribute('contenteditable', 'false');
      span.textContent = ghost.text;
      return span;
    },
    { side: 1, key: `continue-${ghost.id}-${ghost.text}`, ignoreSelection: true },
  );
}

function ghostPlugin(start: (view: EditorView) => { destroy(): void }, onMouseDown: () => void): Plugin<GhostState> {
  return new Plugin<GhostState>({
    key: ghostKey,
    view: start,
    state: {
      init: () => EMPTY,
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(ghostKey) as { ghost: Ghost | null } | undefined;
        if (meta) {
          const { ghost } = meta;
          return ghost && ghost.text ? { ghost, decorations: DecorationSet.create(state.doc, [ghostWidget(ghost)]) } : EMPTY;
        }
        return prev.ghost && (tr.docChanged || tr.selectionSet) ? EMPTY : prev;
      },
    },
    props: {
      decorations: (state) => ghostKey.getState(state)?.decorations,
      handleDOMEvents: {
        mousedown: () => {
          onMouseDown();
          return false;
        },
      },
    },
  });
}

// ---- Cutting the answer to one sentence ---------------------------------------------------------

/** Words that end in a full stop without ending the sentence. */
const ABBREVIATION = /(?:^|[\s(“"‘'])(?:Mr|Mrs|Ms|Mx|Dr|St|Mt|Prof|Rev|Capt|Col|Gen|Lt|Sgt|Sr|Jr)$/;

/**
 * The first sentence of `raw`. A sentence ends at `.`, `!`, `?` or `…` (with any closing quotes or
 * brackets) followed by a space and a next word that does not start with a small letter (so
 * `“Run!” she said.` is one sentence), or at a line break. `complete` is true once that end is
 * certain; while the answer is still arriving (`final` false), an end with nothing after it yet is
 * shown without the spaces after it, and is not yet complete.
 */
export function firstSentence(raw: string, final: boolean): { text: string; complete: boolean } {
  const lineEnd = raw.indexOf('\n');
  const line = lineEnd >= 0 ? raw.slice(0, lineEnd) : raw;
  const settled = final || lineEnd >= 0;
  const ends = /[.!?…]+["'”’)\]]*/g;
  let m: RegExpExecArray | null;
  while ((m = ends.exec(line))) {
    if (m[0].startsWith('.') && !m[0].startsWith('..') && ABBREVIATION.test(line.slice(0, m.index))) continue;
    const stop = m.index + m[0].length;
    const rest = line.slice(stop);
    if (rest !== '' && !/^\s/.test(rest)) continue; // "3.5", "?!x": not an end
    const next = rest.trimStart();
    if (next === '') return { text: line.slice(0, stop), complete: settled };
    if (/^\p{Ll}/u.test(next)) continue;
    return { text: line.slice(0, stop), complete: true };
  }
  return settled ? { text: line.trimEnd(), complete: true } : { text: line, complete: false };
}

// ---- Per scene, for this session: the text last asked about --------------------------------------

const askedTexts = new Map<string, string>();

export function resetContinueMemoryForTests(): void {
  askedTexts.clear();
}

// ---- The controller -------------------------------------------------------------------------------

/** A request, from asking until the writer accepts or dismisses what it gave. */
interface Pending {
  id: number;
  abort: AbortController;
  /** The document the request is about; the grey text is only ever shown, and put in, on this one. */
  doc: PmNode;
  /** The caret: the very end of the scene. */
  pos: number;
  /** The scene's last paragraph, which decides the spaces at the start of the grey text. */
  lastText: string;
  raw: string;
  /** The answer is complete (the stream ended, or its first sentence did); nothing more is shown. */
  done: boolean;
  announced: boolean;
}

let nextId = 0;

const atEnd = (state: EditorState): boolean => state.selection.empty && state.selection.head === state.doc.content.size - 1;
const textKey = (doc: PmNode): string => doc.textBetween(0, doc.content.size, '\n');

/** The end of the scene as typed, for Claude to start from. */
function ending(lastText: string): string {
  if (lastText === '') return CONTINUE_TEXT.newParagraph;
  const n = CONTINUE_LIMITS.endChars;
  const tail = lastText.length > n ? `…${lastText.slice(lastText.length - n)}` : lastText;
  return `${CONTINUE_TEXT.endsWith}\n«${tail}»`;
}

/** The answer with the spaces at its start that the end of the text calls for. */
function spaced(raw: string, lastText: string): string {
  const text = raw.replace(/^[\r\n]+/, '');
  if (lastText === '' || /\s$/.test(lastText)) return text.trimStart();
  if (/[.!?…]["'”’)\]]*$/.test(lastText) && /^[\p{L}\p{N}“"‘(]/u.test(text)) return ` ${text}`;
  return text;
}

/** The context from the open book: the other scenes' cards from the store, unsaved edits first. */
function bookContext(projectId: string, sceneId: string): ContextLoader {
  return async (body) => {
    const { manifest, scene } = useProject.getState();
    if (!manifest || manifest.id !== projectId) throw new Error('The book is not open.');
    const meta = pendingSaveFor(projectId, sceneId)?.meta ?? (scene?.meta.id === sceneId ? scene.meta : null);
    if (!meta) throw new Error('The scene is not open.');
    const scenes = await loadContextScenes(getStore(), projectId, manifest, { meta, body }, {
      unsaved: (id) => pendingSaveFor(projectId, id),
    });
    return buildContext({ manifest, scenes, currentSceneId: sceneId, bible: [] });
  };
}

export class ContinueController {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private req: Pending | null = null;
  private destroyed = false;
  private noted = false;
  private readonly sceneKey: string;
  private readonly loadContext: ContextLoader;
  private readonly stops: Array<() => void> = [];

  constructor(
    private readonly view: EditorView,
    private readonly opts: ContinueOptions,
  ) {
    this.sceneKey = `${opts.projectId}/${opts.sceneId}`;
    this.loadContext = opts.loadContext ?? bookContext(opts.projectId, opts.sceneId);
    this.stops.push(
      subscribeAssistantStatus(() => {
        if (!this.allowed()) this.dismiss();
        this.schedule();
      }),
      subscribeSettings(() => {
        if (!this.allowed()) this.dismiss();
      }),
    );
    const on = (target: EventTarget, type: string, handler: () => void) => {
      target.addEventListener(type, handler);
      this.stops.push(() => target.removeEventListener(type, handler));
    };
    on(document, 'visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.dismiss();
      else this.schedule();
    });
    on(window, 'blur', () => this.dismiss());
    on(view.dom, 'blur', () => this.dismiss());
    on(view.dom, 'compositionstart', () => this.dismiss());
  }

  destroy(): void {
    this.destroyed = true;
    this.clearTimer();
    if (this.req && !this.req.done) this.req.abort.abort();
    this.req = null;
    for (const stop of this.stops) stop();
  }

  // -- Conditions --

  private allowed(): boolean {
    const s = getSettings();
    if (s.perBook[this.opts.projectId]?.assistantOff || s.assistant.continue !== 'on') return false;
    return document.visibilityState !== 'hidden' && MAY_ASK.has(getAssistantStatus());
  }

  private mayAsk(forced: boolean): boolean {
    const { state } = this.view;
    return (
      !this.destroyed &&
      !this.req &&
      this.allowed() &&
      this.view.hasFocus() &&
      !this.view.composing &&
      atEnd(state) &&
      state.doc.textContent.trim() !== '' &&
      (forced || askedTexts.get(this.sceneKey) !== textKey(state.doc))
    );
  }

  // -- Following the editor --

  onTransactions(trs: readonly Transaction[]): void {
    if (this.destroyed) return;
    if (!trs.some((tr) => tr.docChanged || tr.selectionSet)) return;
    // Typing, moving the caret, a change from elsewhere: whatever was asked is no longer wanted.
    this.dismiss();
    this.schedule();
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    this.clearTimer();
    if (!this.mayAsk(false)) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.mayAsk(false)) this.ask();
    }, TIMINGS.continueIdleMs);
  }

  /** Removes the grey text and cancels its request. */
  dismiss(): void {
    const req = this.req;
    this.req = null;
    if (req && !req.done) req.abort.abort();
    if (!this.destroyed && ghostKey.getState(this.view.state)?.ghost) this.setGhost(null);
  }

  // -- Keys --

  /** Tab: puts the grey text in, if there is any. */
  accept(): boolean {
    const req = this.req;
    const ghost = ghostKey.getState(this.view.state)?.ghost;
    if (this.destroyed || !req || !ghost || ghost.id !== req.id || !ghost.text) return false;
    const { state } = this.view;
    if (!state.doc.eq(req.doc) || !atEnd(state) || state.selection.head !== req.pos) {
      this.dismiss();
      return false;
    }
    this.req = null;
    if (!req.done) req.abort.abort();
    const tr = state.tr.insertText(ghost.text, req.pos);
    tr.setSelection(TextSelection.create(tr.doc, req.pos + ghost.text.length))
      .setMeta(ghostKey, { ghost: null })
      .scrollIntoView();
    this.view.dispatch(closeHistory(tr));
    // Typing that follows starts an undo step of its own.
    this.view.dispatch(closeHistory(this.view.state.tr));
    return true;
  }

  /** Escape: dismisses the grey text or the request on its way, if there is one. */
  escape(): boolean {
    if (!this.req) return false;
    this.dismiss();
    return true;
  }

  /** Ctrl/Cmd+Enter: asks now, even for text already asked about. */
  askNow(): boolean {
    if (this.req) return !this.destroyed;
    if (!this.mayAsk(true)) return false;
    this.clearTimer();
    this.ask();
    return true;
  }

  // -- Asking --

  private live(req: Pending): boolean {
    return !this.destroyed && this.req === req;
  }

  private ask(): void {
    const { state } = this.view;
    askedTexts.set(this.sceneKey, textKey(state.doc));
    const req: Pending = {
      id: ++nextId,
      abort: new AbortController(),
      doc: state.doc,
      pos: state.selection.head,
      lastText: state.doc.lastChild?.textContent ?? '',
      raw: '',
      done: false,
      announced: false,
    };
    this.req = req;
    void this.run(req).catch(() => {
      // Never into the editor: whatever failed, there is simply no suggestion.
      if (this.live(req)) this.dismiss();
    });
  }

  private async run(req: Pending): Promise<void> {
    const context = await this.loadContext(docToMd(req.doc.toJSON()));
    if (!this.live(req)) return;
    const volatile = `${context.scene}\n\n${ending(req.lastText)}`;
    const size = [CONTINUE_TEXT.instructions, ...context.stable, volatile].reduce((n, part) => n + part.length, 0);
    if (size > CONTINUE_LIMITS.maxChars) {
      this.noteTooLong();
      this.dismiss();
      return;
    }
    let value: string;
    try {
      const result = await getAssistant().stream(
        {
          model: 'fast',
          instructions: CONTINUE_TEXT.instructions,
          stable: context.stable,
          volatile,
          maxTokens: CONTINUE_LIMITS.maxTokens,
          signal: req.abort.signal,
        },
        (delta) => {
          if (!this.live(req) || req.done) return;
          req.raw += delta;
          this.show(req, false);
        },
        () => {
          // A fallback model starts the answer again: forget all of it.
          if (!this.live(req) || req.done) return;
          req.raw = '';
          this.show(req, false);
        },
      );
      value = result.value;
    } catch (e) {
      if (!this.live(req) || req.done) return; // cancelled by us once the first sentence was in
      if (e instanceof AssistantUnavailable && e.reason === 'too-long') this.noteTooLong();
      this.dismiss();
      return;
    }
    if (!this.live(req) || req.done) return;
    req.raw = value;
    this.show(req, true);
  }

  /** Shows the answer so far as grey text; once its first sentence is complete, stops the rest. */
  private show(req: Pending, final: boolean): void {
    const { text, complete } = firstSentence(spaced(req.raw, req.lastText), final);
    if (!this.view.state.doc.eq(req.doc)) return this.dismiss();
    if (complete) {
      req.done = true;
      if (!final) req.abort.abort(); // the rest is not wanted, so not paid for
      if (!text) return this.dismiss();
    }
    this.setGhost(text ? { id: req.id, pos: req.pos, text } : null);
    if (complete && !req.announced) {
      req.announced = true;
      announce(CONTINUE_ANNOUNCEMENT);
    }
  }

  private setGhost(ghost: Ghost | null): void {
    this.view.dispatch(this.view.state.tr.setMeta(ghostKey, { ghost }).setMeta('addToHistory', false));
  }

  private noteTooLong(): void {
    if (this.noted) return;
    this.noted = true;
    setSceneContinueNotice(this.opts.sceneId, CONTINUE_TOO_LONG_NOTICE);
  }
}

/** The TipTap extension: one controller per editor (and so per open scene). */
export const Continue = Extension.create<ContinueOptions, { controller: ContinueController | null }>({
  name: 'continueSentence',
  // Before the default keymaps, so Tab, Escape and Ctrl/Cmd+Enter reach it first.
  priority: 150,
  addOptions: () => ({ projectId: '', sceneId: '', loadContext: undefined }),
  addStorage: () => ({ controller: null }),
  addKeyboardShortcuts() {
    const ask = () => this.storage.controller?.askNow() ?? false;
    return {
      Tab: () => this.storage.controller?.accept() ?? false,
      Escape: () => this.storage.controller?.escape() ?? false,
      'Ctrl-Enter': ask,
      'Meta-Enter': ask,
    };
  },
  addProseMirrorPlugins() {
    return [
      ghostPlugin(
        (view) => {
          const controller = new ContinueController(view, this.options);
          this.storage.controller = controller;
          return {
            destroy: () => {
              controller.destroy();
              if (this.storage.controller === controller) this.storage.controller = null;
            },
          };
        },
        () => this.storage.controller?.dismiss(),
      ),
    ];
  },
  onTransaction({ transaction, appendedTransactions }) {
    this.storage.controller?.onTransactions([transaction, ...appendedTransactions]);
  },
});
