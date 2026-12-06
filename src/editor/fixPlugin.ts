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
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as PmNode } from '@tiptap/pm/model';
import { getAssistant } from '../assistant/claudeProvider';
import { getAssistantStatus, statusForReason, subscribeAssistantStatus, type AssistantStatus } from '../assistant/status';
import { AssistantUnavailable } from '../assistant/types';
import { FIX_LIMITS, TIMINGS } from '../assistant/defaults';
import { FIX_TEXT } from '../assistant/prompts';
import { getSettings, subscribeSettings } from '../settings/settings';
import {
  announce,
  clearScene,
  registerFixActions,
  setSceneFixes,
  setSceneNotice,
  type FixItem,
  type FixKind,
} from '../assistant/assistantStore';
import { charOps, isFixAnswer, isWordChar, placeOf, planFixes, type CharOp, type PlannedFix } from './fixGuard';

export interface FixOptions {
  projectId: string;
  sceneId: string;
}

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

// ---- Fixes in the text: underlined, listed, mapped through every transaction -------------------

interface Item {
  id: string;
  /** The range holding `after` (applied) or `before` (suggested). */
  from: number;
  to: number;
  before: string;
  after: string;
  kind: FixKind;
  status: 'applied' | 'suggested';
}

interface ItemsState {
  items: Item[];
  /** Items the last transaction took away (with positions in its resulting document); `undone` when the text went back to `before`. */
  removed: Array<{ item: Item; undone: boolean }>;
  decorations: DecorationSet;
}

interface ItemsMeta {
  add?: Item[];
  remove?: string[];
  /** A suggestion accepted: its new range, in the transaction's resulting document. */
  accept?: { id: string; from: number; to: number };
}

const itemsKey = new PluginKey<ItemsState>('inkcompleteFixItems');
/** Marks a transaction made by this plugin to put a fix in (not typing). */
const ownKey = new PluginKey('inkcompleteFixOwn');

/** Holds the fixes in the text, and runs `start` with the editor view once it exists. */
function itemsPlugin(start: (view: EditorView) => { destroy(): void }): Plugin<ItemsState> {
  return new Plugin<ItemsState>({
    key: itemsKey,
    view: start,
    state: {
      init: () => ({ items: [], removed: [], decorations: DecorationSet.empty }),
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(itemsKey) as ItemsMeta | undefined;
        if (!tr.docChanged && !meta) return prev.removed.length ? { ...prev, removed: [] } : prev;
        const items: Item[] = [];
        const removed: ItemsState['removed'] = [];
        for (const it of prev.items) {
          if (meta?.remove?.includes(it.id)) continue;
          let next: Item = { ...it, from: tr.mapping.map(it.from, 1), to: tr.mapping.map(it.to, -1) };
          if (meta?.accept?.id === it.id) next = { ...next, from: meta.accept.from, to: meta.accept.to, status: 'applied' };
          const text = next.from <= next.to ? state.doc.textBetween(next.from, next.to) : null;
          if (text === (next.status === 'applied' ? next.after : next.before)) items.push(next);
          else removed.push({ item: next, undone: it.status === 'applied' && text === it.before });
        }
        items.push(...(meta?.add ?? []));
        const decorations = DecorationSet.create(
          state.doc,
          items
            .filter((i) => i.from < i.to)
            .map((i) => Decoration.inline(i.from, i.to, { class: i.status === 'applied' ? 'fix-applied' : 'fix-suggested' })),
        );
        return { items, removed, decorations };
      },
    },
    props: {
      decorations: (state) => itemsKey.getState(state)?.decorations,
    },
  });
}

// ---- Per scene, for this session: what has been checked and what the writer turned down ---------

const checkedTexts = new Map<string, Set<string>>();
const declinedFixes = new Map<string, Set<string>>();
const memo = (m: Map<string, Set<string>>, key: string): Set<string> => {
  let set = m.get(key);
  if (!set) m.set(key, (set = new Set()));
  return set;
};
const declineKey = (before: string, after: string, place: string) => `${before}\u0000${after}\u0000${place}`;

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
  request: { abort: AbortController; text: string } | null;
}

/** An answer waiting for a safe moment to go into the text. */
interface Waiting {
  pos: number;
  /** The paragraph's text the fixes were planned on; anything else and they are dropped. */
  text: string;
  fixes: PlannedFix[];
  mode: 'on' | 'ask';
}

let nextId = 0;

function startOfParagraph(doc: PmNode, pos: number): number {
  const p = Math.max(0, Math.min(pos, doc.content.size));
  const $p = doc.resolve(p);
  return $p.depth > 0 ? $p.before(1) : p;
}

function paragraphAt(doc: PmNode, pos: number): PmNode | null {
  const node = pos < doc.content.size ? doc.nodeAt(pos) : null;
  return node && node.type.name === 'paragraph' ? node : null;
}

/** Starts of the paragraphs a transaction changed, in its resulting document. */
function touchedParagraphs(tr: Transaction): number[] {
  const found = new Set<number>();
  tr.mapping.maps.forEach((map, i) => {
    const rest = tr.mapping.slice(i + 1);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      const from = rest.map(newStart, -1);
      const to = rest.map(newEnd, 1);
      found.add(startOfParagraph(tr.doc, from));
      tr.doc.nodesBetween(from, Math.min(to, tr.doc.content.size), (node, pos) => {
        if (node.type.name === 'paragraph') found.add(pos);
        return false;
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

  constructor(
    private readonly view: EditorView,
    private readonly opts: FixOptions,
  ) {
    const key = `${opts.projectId}/${opts.sceneId}`;
    this.checked = memo(checkedTexts, key);
    this.declined = memo(declinedFixes, key);
    clearScene(opts.sceneId);
    this.stops.push(
      registerFixActions(opts.sceneId, { undo: (id) => this.undo(id), accept: (id) => this.accept(id) }),
      subscribeAssistantStatus((status) => {
        if (status === 'off') this.dropAll();
        this.schedule();
      }),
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

  private blocked(): boolean {
    return document.visibilityState === 'hidden' || !MAY_ASK.has(getAssistantStatus());
  }

  private dropAll(): void {
    for (const p of this.paras) this.cancel(p);
    this.paras = [];
    this.waiting = [];
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  // -- Following the document --

  onTransactions(trs: readonly Transaction[]): void {
    if (this.destroyed) return;
    for (const tr of trs) {
      if (!tr.docChanged) continue;
      const map = (pos: number) => startOfParagraph(tr.doc, tr.mapping.map(pos, 1));
      for (const p of this.paras) p.pos = map(p.pos);
      for (const w of this.waiting) w.pos = map(w.pos);
      if (tr.getMeta(ownKey)) continue;
      const touched = touchedParagraphs(tr);
      this.waiting = this.waiting.filter((w) => !touched.includes(w.pos));
      if (this.mode() !== 'off') for (const pos of touched) this.touch(pos);
    }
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

  /** A fix the writer undid (Ctrl/Cmd+Z) is not offered again in this scene. */
  private noteUndone(): void {
    const state = itemsKey.getState(this.view.state);
    for (const { item, undone } of state?.removed ?? []) if (undone) this.decline(item);
  }

  private published = '[]';

  /** Tells the panel, only when what it lists changed (not on every keystroke). */
  private publish(): void {
    const items = itemsKey.getState(this.view.state)?.items ?? [];
    const shown: FixItem[] = items.map(({ id, before, after, kind, status }) => ({ id, before, after, kind, status }));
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
    if (this.blocked()) return; // visibilitychange and status changes call back here
    if (this.inFlight >= FIX_LIMITS.inFlight) return; // each answer calls back here
    const due = this.paras.filter((p) => !p.request && p.due !== null).map((p) => p.due!);
    if (due.length === 0) return;
    this.timer = setTimeout(() => this.run(), Math.max(0, Math.min(...due) - Date.now()));
  }

  private run(): void {
    this.timer = null;
    if (this.destroyed) return;
    if (this.mode() === 'off') return this.dropAll();
    if (this.blocked()) return;
    const now = Date.now();
    for (const para of [...this.paras]) {
      if (this.inFlight >= FIX_LIMITS.inFlight) break;
      if (!para.request && para.due !== null && para.due <= now) this.check(para);
    }
    this.schedule();
  }

  private forget(para: Para): void {
    this.paras = this.paras.filter((p) => p !== para);
  }

  private check(para: Para): void {
    const doc = this.view.state.doc;
    const node = paragraphAt(doc, para.pos);
    const text = node?.textContent ?? '';
    if (!node || text.trim().length < FIX_LIMITS.minChars || this.checked.has(text)) return this.forget(para);
    if (this.paras.some((p) => p.request?.text === text)) return this.forget(para);
    if (text.length > FIX_LIMITS.maxChars) {
      this.checked.add(text);
      this.noteTooLong();
      return this.forget(para);
    }
    const abort = new AbortController();
    para.request = { abort, text };
    para.due = null;
    this.checked.add(text);
    this.inFlight++;
    const index = doc.resolve(para.pos).index(0);
    const neighbour = (i: number) => (i >= 0 && i < doc.childCount ? doc.child(i).textContent.trim() : '');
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
        instructions: FIX_TEXT.instructions,
        stable: [],
        volatile,
        schema: FIX_SCHEMA,
        maxTokens: FIX_LIMITS.maxTokens,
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
        this.schedule();
      });
  }

  private current(para: Para, abort: AbortController): boolean {
    return !this.destroyed && !abort.signal.aborted && para.request?.abort === abort;
  }

  private answered(para: Para, abort: AbortController, text: string, value: unknown): void {
    if (!this.current(para, abort)) return;
    this.forget(para);
    if (!isFixAnswer(value)) return;
    const mode = this.mode();
    if (mode === 'off') return;
    // Only the paragraph as it was sent: anything else and the answer is about other text. (An
    // accepted suggestion changes the paragraph without cancelling.) Its new text is checked anew.
    if (paragraphAt(this.view.state.doc, para.pos)?.textContent !== text) {
      this.touch(para.pos);
      return;
    }
    const fixes = planFixes(text, value.fixes, (b, a, place) => this.declined.has(declineKey(b, a, place)));
    if (fixes.length === 0) return;
    this.waiting.push({ pos: para.pos, text, fixes, mode });
    this.flush();
  }

  private failed(para: Para, abort: AbortController, text: string, error: unknown): void {
    if (!this.current(para, abort)) return;
    para.request = null;
    if (error instanceof AssistantUnavailable) {
      if (error.reason === 'too-long') this.noteTooLong();
      else if (statusForReason(error.reason)) {
        // Claude could not be asked (busy, limit, key, connection): the paragraph was not checked.
        this.checked.delete(text);
        const later = error.reason === 'overloaded' || error.reason === 'rate-limit';
        para.due = Date.now() + (later ? TIMINGS.fixRetryMs : 0);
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
        const node = paragraphAt(this.view.state.doc, group.pos);
        if (!node || node.textContent !== group.text) {
          this.waiting = this.waiting.filter((w) => w !== group);
          continue;
        }
        if (group.mode === 'ask') {
          this.suggest(group);
          suggested.push(...group.fixes);
          this.waiting = this.waiting.filter((w) => w !== group);
          continue;
        }
        const caret = this.caretSpan(group.pos, node);
        const kept: PlannedFix[] = [];
        // Last first, so the fixes before keep their offsets.
        for (const fix of [...group.fixes].sort((x, y) => y.start - x.start)) {
          if (caret && fix.start <= caret[1] && fix.end >= caret[0]) {
            kept.push(fix);
            continue;
          }
          const delta = this.apply(group.pos, fix);
          said.push(fix);
          for (const k of kept) shift(k, delta);
          group.text = paragraphAt(this.view.state.doc, group.pos)?.textContent ?? '';
          this.checked.add(group.text);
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

  /** Puts one fix in as its own transaction and undo step; returns how much the paragraph grew. */
  private apply(pos: number, fix: PlannedFix): number {
    const view = this.view;
    const tr = view.state.tr;
    applyOps(tr, pos + 1, fix.ops);
    const from = pos + 1 + fix.start;
    const item: Item = {
      id: `fix-${++nextId}`,
      from,
      to: from + fix.after.length,
      before: fix.before,
      after: fix.after,
      kind: fix.kind,
      status: 'applied',
    };
    tr.setMeta(itemsKey, { add: [item] } satisfies ItemsMeta).setMeta(ownKey, true);
    view.dispatch(closeHistory(tr));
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
    }));
    const view = this.view;
    view.dispatch(view.state.tr.setMeta(itemsKey, { add: items } satisfies ItemsMeta).setMeta('addToHistory', false));
  }

  /** Remembers a fix the writer undid or dismissed, in its place, for this scene and session. `item` holds `before` at from–to. */
  private decline(item: Item): void {
    const doc = this.view.state.doc;
    const pos = startOfParagraph(doc, item.from);
    const text = paragraphAt(doc, pos)?.textContent ?? '';
    const offset = item.from - pos - 1;
    this.declined.add(declineKey(item.before, item.after, placeOf(text, offset, offset + item.before.length)));
  }

  private item(id: string): Item | null {
    return itemsKey.getState(this.view.state)?.items.find((i) => i.id === id) ?? null;
  }

  /** Panel Undo: the inverse change, only while the fixed text is still there; or dismisses a suggestion. */
  undo(id: string): void {
    const it = this.item(id);
    if (!it || this.destroyed) return;
    const view = this.view;
    const tr = view.state.tr.setMeta(itemsKey, { remove: [id] } satisfies ItemsMeta);
    if (it.status === 'applied' && tr.doc.textBetween(it.from, it.to) === it.after) {
      applyOps(tr, it.from, charOps(it.after, it.before));
      view.dispatch(closeHistory(tr));
      view.dispatch(closeHistory(view.state.tr));
      this.decline({ ...it, to: it.from + it.before.length });
    } else {
      if (it.status === 'suggested') this.decline(it);
      view.dispatch(tr.setMeta('addToHistory', false));
    }
  }

  /** Panel Accept: puts a suggested fix in, only while the text it was about is still there. */
  accept(id: string): void {
    const it = this.item(id);
    if (!it || it.status !== 'suggested' || this.destroyed) return;
    const view = this.view;
    if (view.state.doc.textBetween(it.from, it.to) !== it.before) {
      view.dispatch(view.state.tr.setMeta(itemsKey, { remove: [id] } satisfies ItemsMeta).setMeta('addToHistory', false));
      return;
    }
    const tr = view.state.tr;
    applyOps(tr, it.from, charOps(it.before, it.after));
    tr.setMeta(itemsKey, { accept: { id, from: it.from, to: it.from + it.after.length } } satisfies ItemsMeta).setMeta(ownKey, true);
    view.dispatch(closeHistory(tr));
    view.dispatch(closeHistory(view.state.tr));
    // Checked already, unless a request about the paragraph is out or waiting (it will see the change).
    const pos = startOfParagraph(view.state.doc, it.from);
    const para = paragraphAt(view.state.doc, pos);
    if (para && !this.paras.some((p) => p.pos === pos)) this.checked.add(para.textContent);
  }
}

function shift(fix: PlannedFix, delta: number): void {
  fix.start += delta;
  fix.end += delta;
  fix.ops = fix.ops.map((op) => ({ ...op, at: op.at + delta }));
}

/**
 * Applies character edits at `base` (the document position of offset 0), last first. A replaced
 * character keeps its own marks; an inserted one takes the marks of the character before it.
 */
function applyOps(tr: Transaction, base: number, ops: CharOp[]): void {
  const schema = tr.doc.type.schema;
  for (const op of [...ops].reverse()) {
    const pos = base + op.at;
    if (op.remove) {
      const marks = tr.doc.nodeAt(pos)?.marks ?? [];
      if (op.insert) tr.replaceWith(pos, pos + 1, schema.text(op.insert, marks));
      else tr.delete(pos, pos + 1);
    } else {
      const marks = (op.at > 0 ? tr.doc.nodeAt(pos - 1) : tr.doc.nodeAt(pos))?.marks ?? [];
      tr.insert(pos, schema.text(op.insert, marks));
    }
  }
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
  addOptions: () => ({ projectId: '', sceneId: '' }),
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
