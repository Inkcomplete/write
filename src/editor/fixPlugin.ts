// Fix as you type: after a paragraph has been idle, Claude is asked for its spelling, typing and
// obvious punctuation slips, and each fix that passes the guard (fixGuard.ts) goes into the text
// as one ordinary transaction: through onChange, the unsaved-text journal, autosave and sync like
// typing, and one undo step of its own. In "ask" mode fixes are only underlined and listed until
// the writer accepts them.
//
// Safety, in order of importance:
// - A result is applied only to the paragraph it was asked about, found by its start position
//   mapped through every transaction since, and only while that paragraph's text is exactly the
//   text sent. Typing in the paragraph cancels its request.
// - Positions come from the paragraph text, never from Claude.
// - Nothing is applied while an IME composition is in progress, or to the word at the caret (or
//   under the selection): such fixes wait until the caret has left, and are dropped if the
//   paragraph changes meanwhile.
// - No request while the fix switch is off, the book's assistant is off, the tab is hidden or the
//   assistant status rules it out; never for a paragraph text already checked in this scene.
//   While Claude is busy or at its limit, one probe request at a time, with a growing wait.
// - No fix goes in while a sync pass is running (it could pull new text into the scene).
// - A paste of more than 3 paragraphs is not checked until the writer edits each paragraph.
import { Extension } from '@tiptap/core';
import type { Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { closeHistory } from '@tiptap/pm/history';
import { asClaudesChange } from '../history/claudesChange';
import type { Node as PmNode } from '@tiptap/pm/model';
import { getAssistant } from '../assistant/claudeProvider';
import { getAssistantStatus, statusForReason, subscribeAssistantStatus, type AssistantStatus } from '../assistant/status';
import { AssistantUnavailable } from '../assistant/types';
import { fixSettled, fixStarted, setFixesDue } from '../assistant/fixActivity';
import { FIX_LIMITS, TIMINGS } from '../assistant/defaults';
import { FIX_TEXT, instructionsFor } from '../assistant/prompts';
import { getSettings, subscribeSettings } from '../settings/settings';
import {
  announce,
  clearScene,
  registerFixActions,
  setSceneFixes,
  setSceneNotice,
  type FixItem,
} from '../assistant/assistantStore';
import { charOps, isFixAnswer, isWordChar, placeOf, planFixes, type PlannedFix } from './fixGuard';
import { applyOps, itemsKey, itemsPlugin, ownKey, wordAt, type Item, type ItemsMeta } from './fixItems';
import { onPassDone, syncPassRunning } from '../sync/syncScheduler';
import { holdProbe, type Probe } from '../assistant/probe';
import { assistable, fixTransaction, keepsLines } from './scriptAssist';
import { textblockStart, textblocks } from './textblocks';

export interface FixOptions {
  projectId: string;
  sceneId: string;
  /** Story-bible names and aliases, never changed by a fix. None until the story bible exists. */
  names?: () => readonly string[];
  /**
   * In a screenplay (the script editor): each `line` is checked as a paragraph is, but only action,
   * dialogue and parenthetical lines, and a fix goes in only if it keeps every line's type and
   * hidden marks (scriptAssist.ts, F10, F29).
   */
  script?: boolean;
}

export { CHANGED_TEXT } from '../assistant/assistantStore';

/** Statuses in which only one probe request at a time is made, with a growing wait. */
const DEGRADED: ReadonlySet<AssistantStatus> = new Set(['overloaded', 'rate-limit']);

/** A paste adding more paragraphs than this is not checked until the writer edits it. */
const PASTE_CHECK_LIMIT = 3;

/** Said in the panel, once, when a paragraph is skipped for its length. */
export const TOO_LONG_NOTICE = 'A paragraph in this scene is too long to check for slips, so Claude has left it as it is.';

/** Statuses in which a request may be made (a request is what clears overloaded and rate-limit). */
const MAY_ASK: ReadonlySet<AssistantStatus> = new Set(['ok', 'overloaded', 'rate-limit']);

export const FIX_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['fixes'],
  properties: {
    fixes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['find', 'replace', 'kind'],
        properties: {
          find: { type: 'string' },
          replace: { type: 'string' },
          kind: { type: 'string', enum: ['spelling', 'typo', 'punctuation'] },
        },
      },
    },
  },
} as const;

// ---- Per scene, for this session: what has been checked and what the writer turned down ---------

const checkedTexts = new Map<string, Set<string>>();
const declinedFixes = new Map<string, Set<string>>();
const memo = (m: Map<string, Set<string>>, key: string): Set<string> => {
  let set = m.get(key);
  if (!set) m.set(key, (set = new Set()));
  return set;
};
const declineKey = (before: string, after: string, place: string) => `${before}\u0000${after}\u0000${place}`;
/** Per scene, at most this many remembered texts; the oldest go first. */
const MEMORY_LIMIT = 500;
function remember(set: Set<string>, value: string): void {
  set.delete(value);
  set.add(value);
  if (set.size > MEMORY_LIMIT) set.delete(set.values().next().value!);
}

export function resetFixMemoryForTests(): void {
  checkedTexts.clear();
  declinedFixes.clear();
}

// ---- The controller: idle timers, requests, applying results ------------------------------------

/** A paragraph waiting to be checked, or being checked. `pos` is its start, mapped through every transaction. */
interface Para {
  pos: number;
  /** When it may be checked; null while a request is out. */
  due: number | null;
  request: { abort: AbortController; text: string; probeToken: number | null } | null;
}

/** An answer waiting for a safe moment to go into the text. */
interface Waiting {
  pos: number;
  /** The paragraph's text the fixes were planned on; anything else and they are dropped. */
  text: string;
  fixes: PlannedFix[];
  mode: 'on' | 'ask';
  /** When the answer came: a fix held longer than FIX_LIMITS.holdMs is dropped. */
  arrived: number;
}

let nextId = 0;

/** The node a fix check is about: a paragraph, or in a screenplay a line (F29). */
type Unit = 'paragraph' | 'line';

function paragraphAt(doc: PmNode, pos: number, unit: Unit = 'paragraph'): PmNode | null {
  const node = pos < doc.content.size ? doc.nodeAt(pos) : null;
  return node && node.type.name === unit ? node : null;
}

/** Starts of the paragraphs a transaction changed, in its resulting document. */
function touchedParagraphs(tr: Transaction, unit: Unit = 'paragraph'): number[] {
  const found = new Set<number>();
  tr.mapping.maps.forEach((map, i) => {
    const rest = tr.mapping.slice(i + 1);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      const from = rest.map(newStart, -1);
      const to = rest.map(newEnd, 1);
      found.add(textblockStart(tr.doc, from));
      // Into lists and their items, so that an item's paragraph counts as one (text formatting).
      tr.doc.nodesBetween(from, Math.min(to, tr.doc.content.size), (node, pos) => {
        if (node.type.name === unit) found.add(pos);
        return !node.isTextblock;
      });
    });
  });
  return [...found];
}

function excerpt(text: string, fromEnd: boolean): string {
  const n = FIX_LIMITS.neighbourChars;
  if (text.length <= n) return text;
  return fromEnd ? `…${text.slice(text.length - n)}` : `${text.slice(0, n)}…`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export class FixController {
  private paras: Para[] = [];
  private waiting: Waiting[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = 0;
  private destroyed = false;
  private noted = false;
  private flushQueued = false;
  private flushing = false;
  private readonly checked: Set<string>;
  private readonly declined: Set<string>;
  private readonly stops: Array<() => void> = [];
  /** While Claude is busy or at its limit: one probe at a time for the scene's whole editor. */
  private readonly probe: Probe;
  private readonly unit: Unit;

  constructor(
    private readonly view: EditorView,
    private readonly opts: FixOptions,
  ) {
    const key = `${opts.projectId}/${opts.sceneId}`;
    this.unit = opts.script ? 'line' : 'paragraph';
    this.checked = memo(checkedTexts, key);
    this.declined = memo(declinedFixes, key);
    const held = holdProbe(opts.projectId, opts.sceneId);
    this.probe = held.probe;
    this.stops.push(held.release, this.probe.subscribe(() => this.schedule()));
    clearScene(opts.sceneId);
    this.stops.push(
      registerFixActions(opts.sceneId, { undo: (id) => this.undo(id), accept: (id) => this.accept(id) }),
      subscribeAssistantStatus((status) => {
        if (status === 'off') this.dropAll();
        if (status === 'ok') this.probe.reset();
        this.schedule();
      }),
      // A pass has ended (`running` is cleared just after the listeners): held fixes may go in.
      onPassDone(() => void setTimeout(() => this.queueFlush(), 0)),
      subscribeSettings(() => {
        if (this.mode() === 'off') this.dropAll();
      }),
    );
    const onVisibility = () => this.schedule();
    document.addEventListener('visibilitychange', onVisibility);
    this.stops.push(() => document.removeEventListener('visibilitychange', onVisibility));
    const dom = view.dom;
    const onCompositionEnd = () => this.queueFlush();
    dom.addEventListener('compositionend', onCompositionEnd);
    this.stops.push(() => dom.removeEventListener('compositionend', onCompositionEnd));
  }

  destroy(): void {
    this.destroyed = true;
    this.dropAll();
    for (const stop of this.stops) stop();
    clearScene(this.opts.sceneId);
  }

  // -- Settings and conditions --

  private mode(): 'on' | 'ask' | 'off' {
    const s = getSettings();
    if (s.perBook[this.opts.projectId]?.assistantOff) return 'off';
    return s.assistant.fix;
  }

  private degraded(): boolean {
    return DEGRADED.has(getAssistantStatus());
  }

  private blocked(): boolean {
    return document.visibilityState === 'hidden' || !MAY_ASK.has(getAssistantStatus());
  }

  private dropAll(): void {
    for (const p of this.paras) this.cancel(p);
    this.paras = [];
    setFixesDue(this.opts.projectId, this.opts.sceneId, false);
    this.waiting = [];
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  // -- Following the document --

  onTransactions(trs: readonly Transaction[]): void {
    if (this.destroyed) return;
    // A paste and the transactions appended to it (the lists put in shape) are one paste: the
    // paragraphs they touch are counted together against the limit, and skipped together.
    const pasted = trs.some((tr) => tr.getMeta('paste') === true || tr.getMeta('uiEvent') === 'paste');
    let touchedAll: number[] = [];
    for (const tr of trs) {
      if (!tr.docChanged) continue;
      const map = (pos: number) => textblockStart(tr.doc, tr.mapping.map(pos, 1));
      for (const p of this.paras) p.pos = map(p.pos);
      for (const w of this.waiting) w.pos = map(w.pos);
      // Two paragraphs that became one (a join while the lists are put in shape) count once (Task 4 review, minor 2).
      touchedAll = [...new Set(touchedAll.map(map))];
      if (tr.getMeta(ownKey)) continue;
      const touched = touchedParagraphs(tr, this.unit);
      this.waiting = this.waiting.filter((w) => !touched.includes(w.pos));
      for (const pos of touched) if (!touchedAll.includes(pos)) touchedAll.push(pos);
    }
    if (pasted && touchedAll.length > PASTE_CHECK_LIMIT) {
      // Checked only once the writer edits each of them.
      for (const p of this.paras.filter((q) => touchedAll.includes(q.pos))) this.cancel(p);
      this.paras = this.paras.filter((q) => !touchedAll.includes(q.pos));
    } else if (this.mode() !== 'off') for (const pos of touchedAll) this.touch(pos);
    this.mergeParas();
    this.noteUndone();
    this.publish();
    this.schedule();
    this.queueFlush();
  }

  /** The writer changed this paragraph: (re)start its idle wait, and cancel any request about it. */
  private touch(pos: number): void {
    let para = this.paras.find((p) => p.pos === pos);
    if (!para) this.paras.push((para = { pos, due: null, request: null }));
    this.cancel(para);
    para.due = Date.now() + TIMINGS.fixIdleMs;
  }

  private cancel(para: Para): void {
    if (!para.request) return;
    para.request.abort.abort();
    // It was never answered, so it does not count as checked.
    this.checked.delete(para.request.text);
    para.request = null;
  }

  /** Two tracked paragraphs that became one (joined): keep one entry. */
  private mergeParas(): void {
    const byPos = new Map<number, Para>();
    for (const p of this.paras) {
      const seen = byPos.get(p.pos);
      if (!seen) byPos.set(p.pos, p);
      else {
        this.cancel(p);
        this.cancel(seen);
        seen.due = Math.max(seen.due ?? 0, p.due ?? 0) || Date.now() + TIMINGS.fixIdleMs;
      }
    }
    this.paras = [...byPos.values()];
  }

  /** A fix the writer undid (Ctrl/Cmd+Z) is not offered again in that place. */
  private noteUndone(): void {
    for (const item of itemsKey.getState(this.view.state)?.undone ?? []) this.decline(item);
  }

  private published = '[]';

  /** Tells the panel, only when what it lists changed (not on every keystroke). */
  private publish(): void {
    const items = itemsKey.getState(this.view.state)?.items ?? [];
    const shown: FixItem[] = items.map(({ id, before, after, kind, status, changed }) => ({ id, before, after, kind, status, changed }));
    const key = JSON.stringify(shown);
    if (key === this.published) return;
    this.published = key;
    setSceneFixes(this.opts.sceneId, shown);
  }

  // -- Asking --

  private schedule(): void {
    if (this.destroyed) return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    setFixesDue(this.opts.projectId, this.opts.sceneId, this.paras.some((p) => !p.request && p.due !== null));
    if (this.blocked()) return; // visibilitychange and status changes call back here
    const degraded = this.degraded();
    if (this.full(degraded)) return; // each answer calls back here
    const due = this.paras.filter((p) => !p.request && p.due !== null).map((p) => p.due!);
    if (due.length === 0) return;
    const at = Math.max(Math.min(...due), degraded ? this.probe.probeAt : 0);
    this.timer = setTimeout(() => this.run(), Math.max(0, at - Date.now()));
  }

  private run(): void {
    this.timer = null;
    if (this.destroyed) return;
    if (this.mode() === 'off') return this.dropAll();
    if (this.blocked()) return;
    const now = Date.now();
    // Busy or at the limit: one probe at a time, once the wait is over.
    const degraded = this.degraded();
    if (degraded && now < this.probe.probeAt) return this.schedule();
    for (const para of [...this.paras]) {
      if (this.full(degraded)) break;
      if (!para.request && para.due !== null && para.due <= now) this.check(para);
    }
    this.schedule();
  }

  /** No more requests now: busy or at the limit, one probe for the whole editor; else FIX_LIMITS.inFlight fixes. */
  private full(degraded: boolean): boolean {
    return degraded ? this.probe.out >= 1 : this.inFlight >= FIX_LIMITS.inFlight;
  }

  private forget(para: Para): void {
    this.paras = this.paras.filter((p) => p !== para);
  }

  private check(para: Para): void {
    const doc = this.view.state.doc;
    const node = paragraphAt(doc, para.pos, this.unit);
    const text = node?.textContent ?? '';
    if (!node || text.trim().length < FIX_LIMITS.minChars || this.checked.has(text)) return this.forget(para);
    // In a screenplay only action, dialogue and parenthetical text is checked (F10).
    if (this.opts.script && !assistable(node)) return this.forget(para);
    if (this.paras.some((p) => p.request?.text === text)) return this.forget(para);
    if (text.length > FIX_LIMITS.maxChars) {
      remember(this.checked, text);
      this.noteTooLong();
      return this.forget(para);
    }
    const abort = new AbortController();
    para.request = { abort, text, probeToken: this.probe.started() };
    para.due = null;
    remember(this.checked, text);
    this.inFlight++;
    // Its neighbours are the text blocks before and after it, wherever they are: in a list, the items'.
    const blocks = textblocks(doc);
    const index = blocks.findIndex((b) => b.pos === para.pos);
    const lastParagraph = index === blocks.length - 1;
    fixStarted(this.opts.projectId, this.opts.sceneId);
    const neighbour = (i: number) => (i >= 0 && i < blocks.length ? blocks[i]!.node.textContent.trim() : '');
    const before = neighbour(index - 1);
    const after = neighbour(index + 1);
    const volatile = [
      before && `${FIX_TEXT.before}:\n${excerpt(before, true)}`,
      `${FIX_TEXT.paragraph}:\n${text}`,
      after && `${FIX_TEXT.after}:\n${excerpt(after, false)}`,
    ]
      .filter(Boolean)
      .join('\n\n');
    let answer: Promise<{ value: unknown }>;
    try {
      answer = getAssistant().complete<unknown>({
        model: 'fast',
        instructions: instructionsFor(this.opts.script ? 'screenplay' : 'novel', 'fix'),
        stable: [],
        volatile,
        schema: FIX_SCHEMA,
        maxTokens: FIX_LIMITS.maxTokens,
        // The controller tries again itself (one probe, growing waits); a late fix is worth little.
        maxRetries: 0,
        signal: abort.signal,
      });
    } catch (e) {
      answer = Promise.reject(e);
    }
    void answer
      .then(
        (result) => this.answered(para, abort, text, result.value),
        (error: unknown) => this.failed(para, abort, text, error),
      )
      .catch(() => undefined) // never into the editor
      .finally(() => {
        this.inFlight--;
        this.probe.settled();
        // Continue waits for this (it counts its pause from here when it was the last paragraph).
        fixSettled(this.opts.projectId, this.opts.sceneId, lastParagraph);
        this.schedule();
      });
  }

  private current(para: Para, abort: AbortController): boolean {
    return !this.destroyed && !abort.signal.aborted && para.request?.abort === abort;
  }

  private answered(para: Para, abort: AbortController, text: string, value: unknown): void {
    if (!this.current(para, abort)) return;
    this.forget(para);
    this.probe.reset();
    if (!isFixAnswer(value)) return;
    const mode = this.mode();
    if (mode === 'off') return;
    // Only the paragraph as it was sent: anything else and the answer is about other text. (An
    // accepted suggestion changes the paragraph without cancelling.) Its new text is checked anew.
    if (paragraphAt(this.view.state.doc, para.pos, this.unit)?.textContent !== text) {
      this.touch(para.pos);
      return;
    }
    const fixes = planFixes(text, value.fixes, {
      declined: (b, a, place) => this.declined.has(declineKey(b, a, place)),
      names: this.opts.names?.() ?? [],
      // a line of a screenplay is not the end of what is being said
      finalStop: !this.opts.script,
    })
      .filter((fix) => !this.overlapsItem(para.pos, fix))
      // in a screenplay, only a fix that keeps every line's type and hidden marks (F10)
      .filter((fix) => !this.opts.script || fixTransaction(this.view.state, para.pos, fix.ops) !== null);
    if (fixes.length === 0) return;
    this.waiting.push({ pos: para.pos, text, fixes, mode, arrived: Date.now() });
    this.flush();
  }

  private failed(para: Para, abort: AbortController, text: string, error: unknown): void {
    if (!this.current(para, abort)) return;
    const probeToken = para.request!.probeToken;
    para.request = null;
    if (error instanceof AssistantUnavailable) {
      if (error.reason === 'too-long') this.noteTooLong();
      else if (statusForReason(error.reason)) {
        // Claude could not be asked (busy, limit, key, connection): the paragraph was not checked.
        // It waits in the queue; busy or limit: the next probe waits (Retry-After, else 30 s doubling).
        this.checked.delete(text);
        para.due = Date.now();
        if (error.reason === 'overloaded' || error.reason === 'rate-limit') this.probe.busy(probeToken, error.retryAfterMs);
        return;
      }
    }
    // Refused, cut short, unfinished or unexpected: nothing to show, and not asked again.
    this.forget(para);
  }

  private noteTooLong(): void {
    if (this.noted) return;
    this.noted = true;
    setSceneNotice(this.opts.sceneId, TOO_LONG_NOTICE);
  }

  // -- Putting answers into the text --

  private queueFlush(): void {
    if (this.flushQueued || this.waiting.length === 0) return;
    this.flushQueued = true;
    queueMicrotask(() => {
      this.flushQueued = false;
      this.flush();
    });
  }

  /** Called on selection changes too: a fix held back for the caret may go in now. */
  onSelection(): void {
    this.queueFlush();
  }

  /** The caret's word (or the selection, widened to whole words) in paragraph text offsets; null if outside. */
  private caretSpan(pos: number, node: PmNode): [number, number] | null {
    const { from, to } = this.view.state.selection;
    const start = pos + 1;
    const end = start + node.content.size;
    if (to < start || from > end) return null;
    const text = node.textContent;
    let a = Math.max(0, from - start);
    let b = Math.min(text.length, to - start);
    while (a > 0 && isWordChar(text[a - 1])) a--;
    while (b < text.length && isWordChar(text[b])) b++;
    return [a, b];
  }

  private flush(): void {
    if (this.destroyed || this.flushing || this.view.composing) return;
    this.flushing = true;
    const said: Array<{ before: string; after: string }> = [];
    const suggested: Array<{ before: string; after: string }> = [];
    try {
      for (const group of [...this.waiting]) {
        const node = paragraphAt(this.view.state.doc, group.pos, this.unit);
        if (!node || node.textContent !== group.text) {
          this.waiting = this.waiting.filter((w) => w !== group);
          continue;
        }
        if (group.mode === 'on' && Date.now() - group.arrived >= FIX_LIMITS.holdMs) {
          this.waiting = this.waiting.filter((w) => w !== group);
          continue;
        }
        if (group.mode === 'ask') {
          this.suggest(group);
          suggested.push(...group.fixes);
          this.waiting = this.waiting.filter((w) => w !== group);
          continue;
        }
        // A pass may pull new text into this scene: putting a fix in now would look like the
        // writer's own edit and could make a conflict. onPassDone flushes again.
        if (syncPassRunning(this.opts.projectId)) continue;
        const caret = this.caretSpan(group.pos, node);
        const kept: PlannedFix[] = [];
        // Last first, so the fixes before keep their offsets.
        for (const fix of [...group.fixes].sort((x, y) => y.start - x.start)) {
          if (caret && fix.start <= caret[1] && fix.end >= caret[0]) {
            kept.push(fix);
            continue;
          }
          const delta = this.apply(group.pos, fix);
          if (delta === null) continue; // a screenplay line it would retype: dropped (F10)
          said.push(fix);
          for (const k of kept) shift(k, delta);
          group.text = paragraphAt(this.view.state.doc, group.pos, this.unit)?.textContent ?? '';
          remember(this.checked, group.text);
        }
        group.fixes = kept;
        if (kept.length === 0) this.waiting = this.waiting.filter((w) => w !== group);
      }
    } finally {
      this.flushing = false;
    }
    if (said.length) announce(fixedText(said));
    if (suggested.length) announce(suggestedText(suggested));
  }

  /**
   * Puts one fix in as its own transaction and undo step; returns how much the paragraph grew, or
   * null when, in a screenplay, it would change a line's type or a hidden mark (nothing goes in).
   */
  private apply(pos: number, fix: PlannedFix): number | null {
    const view = this.view;
    let tr = view.state.tr;
    if (this.opts.script) {
      const tried = fixTransaction(view.state, pos, fix.ops);
      if (!tried) return null;
      tr = tried;
    } else applyOps(tr, pos + 1, fix.ops);
    const from = pos + 1 + fix.start;
    const item: Item = {
      id: `fix-${++nextId}`,
      from,
      to: from + fix.after.length,
      before: fix.before,
      after: fix.after,
      kind: fix.kind,
      status: 'applied',
      changed: false,
    };
    tr.setMeta(itemsKey, { add: [item] } satisfies ItemsMeta).setMeta(ownKey, true);
    asClaudesChange(() => view.dispatch(closeHistory(tr)));
    // Typing that follows starts an undo step of its own.
    view.dispatch(closeHistory(view.state.tr));
    return fix.after.length - fix.before.length;
  }

  private suggest(group: Waiting): void {
    const items: Item[] = group.fixes.map((fix) => ({
      id: `fix-${++nextId}`,
      from: group.pos + 1 + fix.start,
      to: group.pos + 1 + fix.end,
      before: fix.before,
      after: fix.after,
      kind: fix.kind,
      status: 'suggested',
      changed: false,
    }));
    const view = this.view;
    view.dispatch(view.state.tr.setMeta(itemsKey, { add: items } satisfies ItemsMeta).setMeta('addToHistory', false));
  }

  /** Remembers a fix the writer undid or dismissed, in its place, for this scene and session. `item` holds `before` at from–to. */
  private decline(item: Item): void {
    const doc = this.view.state.doc;
    const pos = textblockStart(doc, item.from);
    const text = paragraphAt(doc, pos, this.unit)?.textContent ?? '';
    const offset = item.from - pos - 1;
    remember(this.declined, declineKey(item.before, item.after, placeOf(text, offset, offset + item.before.length)));
  }

  /** Whether a planned fix in the paragraph at `pos` overlaps a fix already listed there. */
  private overlapsItem(pos: number, fix: PlannedFix): boolean {
    const from = pos + 1 + fix.start;
    const to = pos + 1 + fix.end;
    return (itemsKey.getState(this.view.state)?.items ?? []).some((i) => i.from <= to && from <= i.to);
  }

  private item(id: string): Item | null {
    return itemsKey.getState(this.view.state)?.items.find((i) => i.id === id) ?? null;
  }

  /**
   * Panel Undo: the inverse change, only while the whole tracked word is still exactly the fixed
   * word; otherwise nothing (the row says the text has changed). For a suggestion: dismisses it.
   */
  undo(id: string): void {
    const it = this.item(id);
    if (!it || this.destroyed) return;
    const view = this.view;
    if (it.status === 'suggested') {
      if (!it.changed) this.decline(it);
      view.dispatch(view.state.tr.setMeta(itemsKey, { remove: [id] } satisfies ItemsMeta).setMeta('addToHistory', false));
      return;
    }
    const word = wordAt(view.state.doc, it.from, it.to);
    if (it.changed || word?.text !== it.after) return;
    const tr = view.state.tr.setMeta(itemsKey, { remove: [id] } satisfies ItemsMeta);
    applyOps(tr, word.from, charOps(it.after, it.before));
    view.dispatch(closeHistory(tr));
    view.dispatch(closeHistory(view.state.tr));
    this.decline({ ...it, from: word.from, to: word.from + it.before.length });
  }

  /** Panel Accept: puts a suggested fix in, only while the whole tracked word is still the original. */
  accept(id: string): void {
    const it = this.item(id);
    if (!it || it.status !== 'suggested' || this.destroyed) return;
    const view = this.view;
    const word = wordAt(view.state.doc, it.from, it.to);
    if (it.changed || word?.text !== it.before) return;
    const tr = view.state.tr;
    applyOps(tr, word.from, charOps(it.before, it.after));
    // in a screenplay, only while it still keeps every line's type and hidden marks (F10)
    if (this.opts.script && !keepsLines(view.state, tr)) return;
    tr.setMeta(itemsKey, { accept: { id, from: word.from, to: word.from + it.after.length } } satisfies ItemsMeta).setMeta(ownKey, true);
    asClaudesChange(() => view.dispatch(closeHistory(tr)));
    view.dispatch(closeHistory(view.state.tr));
    // Checked already, unless a request about the paragraph is out or waiting (it will see the change).
    const pos = textblockStart(view.state.doc, word.from);
    const para = paragraphAt(view.state.doc, pos, this.unit);
    if (para && !this.paras.some((p) => p.pos === pos)) remember(this.checked, para.textContent);
  }
}

function shift(fix: PlannedFix, delta: number): void {
  fix.start += delta;
  fix.end += delta;
  fix.ops = fix.ops.map((op) => ({ ...op, at: op.at + delta }));
}

const quoted = (f: { before: string; after: string }) => `“${f.before}” to “${f.after}”`;

function fixedText(fixes: Array<{ before: string; after: string }>): string {
  return fixes.length === 1 ? `Fixed ${quoted(fixes[0]!)}.` : `Fixed ${plural(fixes.length, 'slip', 'slips')}: ${fixes.map(quoted).join(', ')}.`;
}

function suggestedText(fixes: Array<{ before: string; after: string }>): string {
  return fixes.length === 1
    ? `Claude suggests a fix: ${quoted(fixes[0]!)}.`
    : `Claude suggests ${plural(fixes.length, 'fix', 'fixes')}: ${fixes.map(quoted).join(', ')}.`;
}

/** The TipTap extension: one controller per editor (and so per open scene). */
export const FixAsYouType = Extension.create<FixOptions, { controller: FixController | null }>({
  name: 'fixAsYouType',
  addOptions: () => ({ projectId: '', sceneId: '', names: () => [], script: false }),
  addStorage: () => ({ controller: null }),
  addProseMirrorPlugins() {
    // Started with the view, so not a keystroke is missed (TipTap's onCreate comes later).
    return [
      itemsPlugin((view) => {
        const controller = new FixController(view, this.options);
        this.storage.controller = controller;
        return {
          destroy: () => {
            controller.destroy();
            if (this.storage.controller === controller) this.storage.controller = null;
          },
        };
      }),
    ];
  },
  onTransaction({ transaction, appendedTransactions }) {
    this.storage.controller?.onTransactions([transaction, ...appendedTransactions]);
  },
  onSelectionUpdate() {
    this.storage.controller?.onSelection();
  },
});
