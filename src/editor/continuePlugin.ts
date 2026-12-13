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
// - Never while a fix request for the scene is out: a fix landing changes the text and would throw
//   the continuation away. It is asked at the later of 2 s after the last keystroke and the moment
//   the fix check of the last paragraph settled (a fix landing is not counted as a keystroke).
// - While Claude is busy or at its limit, the scene's one probe is shared with fixes and notes: a
//   continuation goes only when no other request of the scene is out, the wait is over and no fix
//   check is waiting for its turn. The SDK never retries by itself (maxRetries 0).
// - On a device without a hardware keyboard (keyboard.ts), nothing is asked by itself: the panel
//   offers "Suggest the next sentence", and Accept and Dismiss buttons sit beside the text.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { closeHistory } from '@tiptap/pm/history';
import { asClaudesChange } from '../history/claudesChange';
import type { Node as PmNode } from '@tiptap/pm/model';
import { docToMd } from './markdown';
import { carriesPicture } from '../project/pictures';
import { ownKey } from './fixItems';
import { getAssistant } from '../assistant/claudeProvider';
import { getAssistantStatus, subscribeAssistantStatus, type AssistantStatus } from '../assistant/status';
import { AssistantUnavailable } from '../assistant/types';
import { CONTINUE_LIMITS, TIMINGS } from '../assistant/defaults';
import { CONTINUE_TEXT, SCREENPLAY_TEXT, instructionsFor } from '../assistant/prompts';
import { docText } from './scriptLines';
import { HEADING_START, continuationTransaction, nameBeforeBreak, pieceText, readPiece, type ScriptPiece } from './scriptAssist';
import { TYPE_LABELS } from '../screenplay/lineTypes';
import type { LineType } from '../screenplay/fountain';
import {
  announce,
  registerContinueActions,
  setSceneContinueNotice,
  setSceneContinueShown,
  withdrawAnnouncement,
} from '../assistant/assistantStore';
import { continueSettled, continueStarted, fixesDue, fixInFlight, subscribeFixSettled } from '../assistant/fixActivity';
import { holdProbe, type Probe } from '../assistant/probe';
import { getSettings, subscribeSettings } from '../settings/settings';
import { hasHardwareKeyboard, subscribeKeyboard } from './keyboard';
import { estimateTokens } from '../assistant/estimateTokens';
import type { WorldSent } from '../assistant/context';

/**
 * Gives the stable context and the scene (with `body` as its text) for a request, and `world` when
 * the world's rules (Rule the World) are in the stable context.
 */
export type ContextLoader = (body: string) => Promise<{ stable: string[]; scene: string; world?: WorldSent }>;

export interface ContinueOptions {
  projectId: string;
  sceneId: string;
  /** Where the context comes from (the open book: src/app/bookContext.ts). */
  loadContext: ContextLoader;
  /**
   * In a screenplay (the script editor): the scene goes as Fountain, the answer is at most one
   * element, and it goes in through the editor's paste path, refused unless it keeps every line
   * already there (scriptAssist.ts, F9).
   */
  script?: boolean;
}

/**
 * Said politely, once, when a continuation is complete: the sentence itself, then how to take it
 * (the grey text is hidden from screen readers).
 */
export function continueAnnouncement(text: string): string {
  const sentence = text.trim();
  const ended = /[.!?…]["'”’)\]]*$/u.test(sentence);
  return `Suggestion: ${sentence}${ended ? '' : '.'} Press Tab to accept.`;
}

/** Said in the panel, once, when the scene is too long to be sent. */
export const CONTINUE_TOO_LONG_NOTICE = 'This scene is too long for Claude to suggest a next sentence.';

/** Statuses in which a request may be made (a request is what clears overloaded and rate-limit). */
const MAY_ASK: ReadonlySet<AssistantStatus> = new Set(['ok', 'overloaded', 'rate-limit']);
/** Statuses in which the scene's one probe decides when a request may go. */
const DEGRADED: ReadonlySet<AssistantStatus> = new Set(['overloaded', 'rate-limit']);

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

/** Whether a suggestion is on screen: in the script editor, Tab then accepts it instead of changing the line type (F9). */
export function continueShown(state: EditorState): boolean {
  return !!ghostKey.getState(state)?.ghost;
}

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
/** A single capital letter: an initial, as in "J. R. Hale". */
const INITIAL = /(?:^|[\s(“"‘'])\p{Lu}$/u;

/**
 * The first sentence of `raw`. A sentence ends at `.`, `!`, `?` or `…` (with any closing quotes or
 * brackets) followed by a space and a next word that does not start with a small letter (so
 * `“Run!” she said.` is one sentence), or at a line break. `complete` is true once that end is
 * certain; while the answer is still arriving (`final` false), an end with nothing after it yet is
 * shown without the spaces after it, and is not yet complete.
 */
/** A continuation's first line, whole: complete once the line has ended or the answer is final. */
function firstLine(raw: string, final: boolean): { text: string; complete: boolean } {
  const lineEnd = raw.search(/[\n\r\u2028\u2029]/);
  const line = lineEnd >= 0 ? raw.slice(0, lineEnd) : raw;
  return final || lineEnd >= 0 ? { text: line.trimEnd(), complete: true } : { text: line, complete: false };
}

export function firstSentence(raw: string, final: boolean): { text: string; complete: boolean } {
  const lineEnd = raw.search(/[\n\r\u2028\u2029]/);
  const line = lineEnd >= 0 ? raw.slice(0, lineEnd) : raw;
  const settled = final || lineEnd >= 0;
  const ends = /[.!?…]+["'”’)\]]*/g;
  let m: RegExpExecArray | null;
  while ((m = ends.exec(line))) {
    const before = line.slice(0, m.index);
    if (m[0].startsWith('.') && !m[0].startsWith('..') && (ABBREVIATION.test(before) || INITIAL.test(before))) continue;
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

/** The last few texts asked about, per scene, so going back to one (backspace, undo) does not ask again. */
const askedTexts = new Map<string, string[]>();
const ASKED_KEPT = 3;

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
  /** In a screenplay: the last line's type, and the answer read as at most one element (once there is one). */
  lastType: LineType | null;
  piece: ScriptPiece | null;
  raw: string;
  /** The answer is complete (the stream ended, or its first sentence did); nothing more is shown. */
  done: boolean;
  /** What was announced for it, so a dismissal can take exactly that back. */
  announced: string | null;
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

// Moved to src/assistant; still exported here for the notes plugin.
export { estimateTokens };

/**
 * Control and invisible characters never go into the text; line and paragraph separators end it.
 * Zero-width joiners and non-joiners stay: Persian and Indic words and emoji sequences need them.
 */
function clean(raw: string): string {
  return raw
    .replace(/[\r\u2028\u2029]/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/(?![\u200c\u200d])[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' ? c : ''));
}

/** While the answer is still arriving, only whole words are accepted. */
function wholeWords(text: string): string {
  return text.replace(/[\p{L}\p{N}\p{M}’'-]+$/u, '').trimEnd();
}

export class ContinueController {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private req: Pending | null = null;
  private destroyed = false;
  private noted = false;
  private readonly sceneKey: string;
  private readonly loadContext: ContextLoader;
  private readonly stops: Array<() => void> = [];
  /** The last change to the text or caret, and when the last paragraph's fix check settled. */
  private lastInputAt = Date.now();
  private fixSettledAt = 0;
  private shown = false;
  /** While Claude is busy or at its limit: one probe at a time for the scene's whole editor. */
  private readonly probe: Probe;

  constructor(
    private readonly view: EditorView,
    private readonly opts: ContinueOptions,
  ) {
    this.sceneKey = `${opts.projectId}/${opts.sceneId}`;
    this.loadContext = opts.loadContext;
    const held = holdProbe(opts.projectId, opts.sceneId);
    this.probe = held.probe;
    this.stops.push(
      held.release,
      this.probe.subscribe(() => this.schedule()),
      registerContinueActions(opts.sceneId, {
        accept: () => void this.accept(),
        dismiss: () => this.dismiss(),
        suggest: () => this.suggest(),
      }),
      subscribeFixSettled(opts.projectId, opts.sceneId, ({ lastParagraph }) => {
        if (lastParagraph) this.fixSettledAt = Date.now();
        this.schedule();
      }),
      subscribeKeyboard(() => this.schedule()),
      subscribeAssistantStatus((status) => {
        if (status === 'ok') this.probe.reset();
        if (!this.allowed()) this.dismiss();
        this.schedule();
      }),
      subscribeSettings(() => {
        if (!this.allowed()) this.dismiss();
        this.schedule();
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
    setSceneContinueShown(this.opts.sceneId, false);
  }

  // -- Conditions --

  private allowed(): boolean {
    const s = getSettings();
    if (s.perBook[this.opts.projectId]?.assistantOff || s.assistant.continue !== 'on') return false;
    return document.visibilityState !== 'hidden' && MAY_ASK.has(getAssistantStatus());
  }

  /** `forced`: Ctrl/Cmd+Enter (asks again for text already asked about). Automatic asking also needs a hardware keyboard. */
  private mayAsk(forced: boolean, at = Date.now()): boolean {
    const { state } = this.view;
    return (
      this.mayAskAnywhere(at) &&
      this.view.hasFocus() &&
      atEnd(state) &&
      (forced || (hasHardwareKeyboard() && !(askedTexts.get(this.sceneKey) ?? []).includes(textKey(state.doc))))
    );
  }

  /** What every request needs, wherever the caret is; `at` is when it would go. */
  private mayAskAnywhere(at = Date.now()): boolean {
    const { state } = this.view;
    return (
      !this.destroyed &&
      !this.req &&
      this.allowed() &&
      !this.view.composing &&
      !fixInFlight(this.opts.projectId, this.opts.sceneId) &&
      this.probeAllows(at) &&
      state.doc.textContent.trim() !== '' &&
      // A scene that ends in a picture has no text to go on from (F22): only the gap cursor is after it.
      // Nor one that ends in a list: a next sentence is prose, not an item (text formatting).
      !['picture', 'bulletList', 'orderedList'].includes(state.doc.lastChild?.type.name ?? '')
    );
  }

  /** Busy or at the limit: only as the scene's one probe, once its wait is over, and after any waiting fix. */
  private probeAllows(at: number): boolean {
    if (!DEGRADED.has(getAssistantStatus())) return true;
    return this.probe.out === 0 && at >= this.probe.probeAt && !fixesDue(this.opts.projectId, this.opts.sceneId);
  }

  // -- Following the editor --

  onTransactions(trs: readonly Transaction[]): void {
    if (this.destroyed) return;
    if (trs.some((tr) => tr.docChanged || tr.selectionSet)) {
      // Typing, moving the caret, a change from elsewhere: whatever was asked is no longer wanted.
      // A fix landing is not the writer's input: the pause still counts from the last keystroke.
      if (trs.some((tr) => (tr.docChanged || tr.selectionSet) && !tr.getMeta(ownKey))) this.lastInputAt = Date.now();
      this.dismiss();
      this.schedule();
    }
    this.publishShown();
  }

  /** Tells the editor's Accept and Dismiss buttons whether there is grey text. */
  private publishShown(): void {
    const shown = !!ghostKey.getState(this.view.state)?.ghost;
    if (shown === this.shown) return;
    this.shown = shown;
    setSceneContinueShown(this.opts.sceneId, shown);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    this.clearTimer();
    // The later of: 2 s after the last keystroke, the moment the last paragraph's fix check settled
    // and, while Claude is busy, the end of the probe's wait.
    const probeAt = DEGRADED.has(getAssistantStatus()) ? this.probe.probeAt : 0;
    const due = Math.max(this.lastInputAt + TIMINGS.continueIdleMs, this.fixSettledAt, probeAt);
    if (!this.mayAsk(false, due)) return; // fix settling, probe, status, visibility and keyboard call back here
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.mayAsk(false)) this.ask();
    }, Math.max(0, due - Date.now()));
  }

  /** Removes the grey text and cancels its request. */
  dismiss(): void {
    const req = this.req;
    this.req = null;
    if (req && !req.done) req.abort.abort();
    // A screen reader that has not yet read it out should not invite a Tab that now leaves the text.
    if (req?.announced) withdrawAnnouncement(req.announced);
    if (!this.destroyed && ghostKey.getState(this.view.state)?.ghost) this.setGhost(null);
  }

  // -- Keys --

  /** Tab or the Accept button: puts the grey text in, if there is any (while it streams, whole words only). */
  accept(): boolean {
    const req = this.req;
    const ghost = ghostKey.getState(this.view.state)?.ghost;
    if (this.destroyed || !req || !ghost || ghost.id !== req.id || !ghost.text) return false;
    const { state } = this.view;
    if (!state.doc.eq(req.doc) || !atEnd(state) || state.selection.head !== req.pos) {
      this.dismiss();
      return false;
    }
    if (this.opts.script) return this.acceptPiece(req);
    const text = req.done ? ghost.text : wholeWords(ghost.text);
    if (!text) return true; // not a whole word yet: the grey text stays
    this.req = null;
    if (!req.done) req.abort.abort();
    const tr = state.tr.insertText(text, req.pos);
    tr.setSelection(TextSelection.create(tr.doc, req.pos + text.length))
      .setMeta(ghostKey, { ghost: null })
      .scrollIntoView();
    asClaudesChange(() => this.view.dispatch(closeHistory(tr)));
    // Typing that follows starts an undo step of its own.
    this.view.dispatch(closeHistory(this.view.state.tr));
    return true;
  }

  /**
   * In a screenplay: puts the element in through the editor's paste path (while it streams, whole
   * words only), as one undo step; refused (the grey text goes) if it would change a line already there.
   */
  private acceptPiece(req: Pending): boolean {
    const piece = req.piece;
    if (!piece) return true;
    const text = req.done ? piece.text : wholeWords(piece.text);
    if (!text) return true; // not a whole word yet: the grey text stays
    const tr = continuationTransaction(this.view.state, { breaks: piece.breaks, text });
    if (!tr) {
      this.dismiss();
      return true;
    }
    this.req = null;
    if (!req.done) req.abort.abort();
    asClaudesChange(() => this.view.dispatch(closeHistory(tr.setMeta(ghostKey, { ghost: null }).scrollIntoView())));
    this.view.dispatch(closeHistory(this.view.state.tr));
    return true;
  }

  /** Escape: dismisses the grey text or the request on its way, if there is one. */
  escape(): boolean {
    if (!this.req) return false;
    const visible = !!ghostKey.getState(this.view.state)?.ghost;
    this.dismiss();
    return visible; // with nothing on screen to dismiss, Escape keeps its normal behaviour
  }

  /** The panel's "Suggest the next sentence": asks now, from the end of the scene. */
  suggest(): void {
    if (!this.mayAskAnywhere()) return;
    this.clearTimer();
    if (!atEnd(this.view.state)) {
      const { doc } = this.view.state;
      this.view.dispatch(this.view.state.tr.setSelection(TextSelection.create(doc, doc.content.size - 1)).scrollIntoView());
    }
    this.ask();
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
    const asked = (askedTexts.get(this.sceneKey) ?? []).filter((t) => t !== textKey(state.doc));
    askedTexts.set(this.sceneKey, [...asked, textKey(state.doc)].slice(-ASKED_KEPT));
    const req: Pending = {
      id: ++nextId,
      abort: new AbortController(),
      doc: state.doc,
      pos: state.selection.head,
      lastText: state.doc.lastChild?.textContent ?? '',
      lastType: this.opts.script ? ((state.doc.lastChild?.attrs.lineType as LineType | undefined) ?? null) : null,
      piece: null,
      raw: '',
      done: false,
      announced: null,
    };
    this.req = req;
    // Notes wait for this (a continuation accepted changes the text).
    continueStarted(this.opts.projectId, this.opts.sceneId);
    const token = this.probe.started();
    void this.run(req, token)
      .catch(() => {
        // Never into the editor: whatever failed, there is simply no suggestion.
        if (this.live(req)) this.dismiss();
      })
      .finally(() => {
        continueSettled(this.opts.projectId, this.opts.sceneId);
        this.probe.settled();
      });
  }

  private async run(req: Pending, token: number | null): Promise<void> {
    const script = this.opts.script === true;
    const context = await this.loadContext(script ? docText(req.doc) : docToMd(req.doc.toJSON()));
    if (!this.live(req)) return;
    // In a screenplay, Claude is also told the type of the line the writer is on.
    const lineType = script && req.lastType && req.lastType !== 'raw' ? `\n${SCREENPLAY_TEXT.lineType}: ${TYPE_LABELS[req.lastType]}.` : '';
    const volatile = `${context.scene}\n\n${ending(req.lastText)}${lineType}`;
    const instructions = instructionsFor(script ? 'screenplay' : 'novel', 'continue', { world: context.world !== undefined });
    if (estimateTokens([instructions, ...context.stable, volatile]) > CONTINUE_LIMITS.maxInputTokens) {
      this.noteTooLong();
      this.dismiss();
      return;
    }
    let value: string;
    try {
      const result = await getAssistant().stream(
        {
          model: 'fast',
          instructions,
          stable: context.stable,
          volatile,
          maxTokens: CONTINUE_LIMITS.maxTokens,
          // Tried again by the controller itself (the scene's one probe, growing waits).
          maxRetries: 0,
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
      if (e instanceof AssistantUnavailable && (e.reason === 'overloaded' || e.reason === 'rate-limit')) {
        this.probe.busy(token, e.retryAfterMs);
      }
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
    if (this.opts.script) return this.showPiece(req, final);
    const { text, complete } = firstSentence(spaced(clean(req.raw), req.lastText), final);
    if (!this.view.state.doc.eq(req.doc)) return this.dismiss();
    // A picture marker or path is never written in as text (F22): the whole suggestion goes.
    if (carriesPicture(text)) return this.dismiss();
    if (complete) {
      req.done = true;
      if (!final) req.abort.abort(); // the rest is not wanted, so not paid for
      if (!text) return this.dismiss();
    }
    this.setGhost(text ? { id: req.id, pos: req.pos, text } : null);
    if (complete && !req.announced && text) {
      req.announced = continueAnnouncement(text);
      announce(req.announced);
    }
  }

  /**
   * In a screenplay: the answer as at most one element (F9), its first sentence; once complete, it
   * is shown only if it would go in (continuationTransaction), else refused without a word.
   */
  private showPiece(req: Pending, final: boolean): void {
    if (!this.view.state.doc.eq(req.doc)) return this.dismiss();
    const { breaks, rest } = readPiece(clean(req.raw.replace(/\r\n?/g, '\n')), req.lastText === '');
    const source = breaks === 0 ? spaced(rest, req.lastText) : rest;
    const newLine = breaks > 0 || req.lastText === '';
    // A scene heading is taken to its line's end: "INT." is no sentence (Task 8 review M1).
    const { text, complete } = newLine && HEADING_START.test(source) ? firstLine(source, final) : firstSentence(source, final);
    const piece: ScriptPiece = { breaks, text };
    if (complete) {
      req.done = true;
      if (!final) req.abort.abort(); // the rest is not wanted, so not paid for
      const junk = newLine && nameBeforeBreak(text, /[\n\r\u2028\u2029]/.test(source));
      if (!text || junk || !continuationTransaction(this.view.state, piece)) return this.dismiss();
    }
    req.piece = text ? piece : null;
    this.setGhost(text ? { id: req.id, pos: req.pos, text: pieceText(piece) } : null);
    if (complete && !req.announced && text) {
      req.announced = continueAnnouncement(text);
      announce(req.announced);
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
  addOptions: () => ({ projectId: '', sceneId: '', loadContext: () => Promise.reject(new Error('No context.')), script: false }),
  addStorage: () => ({ controller: null }),
  addKeyboardShortcuts() {
    const ask = () => this.storage.controller?.askNow() ?? false;
    return {
      // In a screenplay Tab with a suggestion on screen is always taken here, never left to change
      // the line type or leave the editor, even when the suggestion is refused (F9).
      Tab: ({ editor }) => {
        const shown = continueShown(editor.state);
        return (this.storage.controller?.accept() ?? false) || (this.options.script === true && shown);
      },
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
