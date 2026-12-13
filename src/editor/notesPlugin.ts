// Notes: once the scene has been idle for 20 s and has changed since its last notes run (or when
// the writer presses "Check this scene"), the deep model reads it with the stable context and
// leaves margin notes (continuity, pacing, repetition) and a short list of the scene's facts.
//
// Safety, in order of importance:
// - A note never changes text by itself. Its quote is found in the scene text here (never by
//   positions from Claude), and marked with decorations only: notes never enter the document, so
//   never onChange, the journal, autosave, sync, the word count or an export.
// - A note's button (a suggested replacement) goes in as one ordinary transaction and undo step,
//   only while the tracked passage is still exactly the quote; otherwise it does nothing and the
//   note says the text has changed. A quote not found exactly once gets no anchor and no button.
// - Facts are handed to the open book (`onFacts`), which writes them through the scene draft like
//   the writer's own edit of the scene card; never while a sync pass is running.
// - No request while Notes or the book's assistant is off, the tab is hidden, the status rules it
//   out, an IME composition is in progress, a fix or continuation request for the scene is on its
//   way, the scene is (nearly) empty, or its text is the one last checked. One run at a time; any
//   change to the text cancels it, and closing the scene's editor (a scene switch, a sync pull
//   into the scene, leaving the book) cancels it and drops whatever comes back.
// - While Claude is busy or at its limit, the editor's single probe is shared with fixes.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { closeHistory } from '@tiptap/pm/history';
import { asClaudesChange } from '../history/claudesChange';
import type { Node as PmNode } from '@tiptap/pm/model';
import { docToMd } from './markdown';
import { estimateTokens, type ContextLoader } from './continuePlugin';
import { getAssistant } from '../assistant/claudeProvider';
import { getAssistantStatus, statusForReason, subscribeAssistantStatus, type AssistantStatus } from '../assistant/status';
import { AssistantUnavailable } from '../assistant/types';
import { NOTES_LIMITS, TIMINGS } from '../assistant/defaults';
import { NOTES_TEXT, instructionsFor } from '../assistant/prompts';
import { docText } from './scriptLines';
import { suggestionTransaction } from './scriptAssist';
import { continueInFlight, fixInFlight, subscribeContinueSettled, subscribeFixSettled } from '../assistant/fixActivity';
import { holdProbe, type Probe } from '../assistant/probe';
import {
  NOTES_REFUSED_TEXT,
  NOTE_KINDS,
  SCREENPLAY_NOTE_KINDS,
  NOTES_TOO_LONG_TEXT,
  NOTES_TOO_SHORT_TEXT,
  NO_NOTES_TEXT,
  editSize,
  findOnce,
  isWordChar,
  noteKey,
  notesAnnouncement,
  notesSchema,
  readNotesAnswer,
  type NoteAnswer,
} from '../assistant/notes';
import type { WorldRuleRef } from '../assistant/worldRules';
import { announce, clearSceneNotes, registerNotesActions, setSceneNotes, type NoteItem } from '../assistant/assistantStore';
import { getSettings, subscribeSettings } from '../settings/settings';
import { onPassDone, syncPassRunning } from '../sync/syncScheduler';
import { ownKey } from './fixItems';
import { makeAnchor, plainTextOfDoc } from '../notes/anchor';
import type { TextAnchor } from '../notes/types';
import type { SceneMeta } from '../project/types';
import { textblocks } from './textblocks';

export interface NotesOptions {
  projectId: string;
  sceneId: string;
  /** The stable context and the scene (with `body` as its text). */
  loadContext: ContextLoader;
  /** The scene's facts as they are now; only the writer's own are sent. */
  facts(): Pick<SceneMeta, 'facts' | 'factsEdited'>;
  /** Facts Claude found in the scene; the open book merges them with the writer's and saves them. */
  onFacts(facts: string[]): void;
  /**
   * Where the scene file stands with sync (its remote revision, an open conflict). Facts are
   * dropped if this changed between the start of the run and writing them.
   */
  revision(): Promise<string | null>;
  /** The writer is editing the scene's facts: facts wait until focus leaves them. */
  factsBusy?(): boolean;
  /**
   * In a screenplay (the script editor): the scene goes as Fountain, notes may be `unfilmable`, and
   * a suggestion is offered and applied only if it keeps every line's type and hidden marks (F10, F31).
   */
  script?: boolean;
}

/** Statuses in which a request may be made (a request is what clears overloaded and rate-limit). */
const MAY_ASK: ReadonlySet<AssistantStatus> = new Set(['ok', 'overloaded', 'rate-limit']);
const DEGRADED: ReadonlySet<AssistantStatus> = new Set(['overloaded', 'rate-limit']);

// ---- Per scene, for this session: the notes, the ones dismissed, the text last checked ----------

interface Kept extends NoteAnswer {
  id: string;
  /** The quote was found exactly once when the note came (or when the scene was opened again). */
  anchored: boolean;
  /** Kept as one of the writer's notes this session. */
  kept?: boolean;
}

interface Memory {
  notes: Kept[];
  dismissed: Set<string>;
  /** The scene's text at its last completed notes run (or as first opened this session). */
  lastRun: string | null;
  /** How much the writer changed (characters removed plus added) since the last completed run. */
  changed: number;
  /** When the last automatic run went. */
  lastAutoAt: number;
  /** The assistant's facts the writer deleted or reworded: never added again. */
  deletedFacts: Set<string>;
}

const memory = new Map<string, Memory>();
/** When each automatic run of a book went, within the last TIMINGS.notesWindowMs. */
const autoRuns = new Map<string, number[]>();
/** Per scene, at most this many remembered dismissals and deleted facts; the oldest go first. */
const DISMISSED_LIMIT = 500;

function memoryOf(projectId: string, sceneId: string): Memory {
  const key = `${projectId}/${sceneId}`;
  let mem = memory.get(key);
  if (!mem) memory.set(key, (mem = { notes: [], dismissed: new Set(), lastRun: null, changed: 0, lastAutoAt: -Infinity, deletedFacts: new Set() }));
  return mem;
}

function remember(set: Set<string>, value: string): void {
  set.delete(value);
  set.add(value);
  if (set.size > DISMISSED_LIMIT) set.delete(set.values().next().value!);
}

/** The writer deleted (or reworded) these facts of the assistant's in the scene card. */
export function rememberDeletedFacts(projectId: string, sceneId: string, facts: readonly string[]): void {
  const mem = memoryOf(projectId, sceneId);
  for (const f of facts) remember(mem.deletedFacts, f);
}

/** The assistant's facts the writer deleted from the scene this session. */
export function deletedFacts(projectId: string, sceneId: string): ReadonlySet<string> {
  return memoryOf(projectId, sceneId).deletedFacts;
}

/** The automatic runs of the book still inside the window. */
function recentAutoRuns(projectId: string, now: number): number[] {
  const runs = (autoRuns.get(projectId) ?? []).filter((t) => t > now - TIMINGS.notesWindowMs);
  autoRuns.set(projectId, runs);
  return runs;
}

/** Characters removed plus added by the transaction's steps. */
function stepSize(tr: Transaction): number {
  let n = 0;
  for (const map of tr.mapping.maps) map.forEach((a, b, c, d) => (n += b - a + (d - c)));
  return n;
}

export function resetNotesMemoryForTests(): void {
  memory.clear();
  autoRuns.clear();
}

let nextId = 0;

// ---- The marks in the text: decorations, followed through every transaction --------------------

interface Mark {
  id: string;
  number: number;
  from: number;
  to: number;
  quote: string;
  /** The passage is still exactly the quote, as a passage on its own (not part of a longer word). */
  live: boolean;
}

interface MarksState {
  marks: Mark[];
  decorations: DecorationSet;
}

interface MarksMeta {
  /** Replaces every mark. */
  set?: Mark[];
  remove?: string[];
  /** New numbers, after a note left the list. */
  numbers?: Record<string, number>;
}

export const notesKey = new PluginKey<MarksState>('inkcompleteNotes');


/** Whether the passage at from–to is exactly `quote` within one paragraph (or item), not cut out of a longer word. */
function liveAt(doc: PmNode, from: number, to: number, quote: string): boolean {
  if (from >= to || to > doc.content.size) return false;
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  if (!$from.parent.isTextblock || !$from.sameParent($to)) return false;
  if (doc.textBetween(from, to) !== quote) return false;
  const text = $from.parent.textContent;
  const start = from - $from.start();
  const end = to - $from.start();
  const cutStart = isWordChar(quote[0]) && isWordChar(text[start - 1]);
  const cutEnd = isWordChar(quote[quote.length - 1]) && isWordChar(text[end]);
  return !cutStart && !cutEnd;
}

function marker(mark: Mark): Decoration {
  return Decoration.widget(
    mark.from,
    () => {
      const span = document.createElement('span');
      span.className = 'note-marker';
      // The panel lists the notes; the marker is only for the eye.
      span.setAttribute('aria-hidden', 'true');
      span.setAttribute('contenteditable', 'false');
      span.textContent = String(mark.number);
      return span;
    },
    { side: -1, key: `note-${mark.id}-${mark.number}`, ignoreSelection: true },
  );
}

function decorate(doc: PmNode, marks: Mark[]): DecorationSet {
  const live = marks.filter((m) => m.live);
  return DecorationSet.create(doc, [
    ...live.map((m) => Decoration.inline(m.from, m.to, { class: 'note-anchor' })),
    ...live.map(marker),
  ]);
}

function marksPlugin(start: (view: EditorView) => { destroy(): void }): Plugin<MarksState> {
  return new Plugin<MarksState>({
    key: notesKey,
    view: start,
    state: {
      init: () => ({ marks: [], decorations: DecorationSet.empty }),
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(notesKey) as MarksMeta | undefined;
        if (!tr.docChanged && !meta) return prev;
        let marks = meta?.set ?? prev.marks;
        if (tr.docChanged && !meta?.set) {
          marks = marks.map((m) => {
            const from = tr.mapping.map(m.from, 1);
            const to = Math.max(from, tr.mapping.map(m.to, -1));
            return { ...m, from, to, live: liveAt(state.doc, from, to, m.quote) };
          });
        }
        if (meta?.remove) marks = marks.filter((m) => !meta.remove!.includes(m.id));
        if (meta?.numbers) marks = marks.map((m) => ({ ...m, number: meta.numbers![m.id] ?? m.number }));
        return { marks, decorations: decorate(state.doc, marks) };
      },
    },
    props: {
      decorations: (state) => notesKey.getState(state)?.decorations,
    },
  });
}

// ---- The controller -------------------------------------------------------------------------------

const textKey = (doc: PmNode): string => doc.textBetween(0, doc.content.size, '\n');

interface Run {
  abort: AbortController;
  text: string;
  forced: boolean;
  /** An automatic run: what to put back if Claude could not be asked after all. */
  auto: { at: number; previous: number } | null;
}

export class NotesController {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private run: Run | null = null;
  /** When notes are next due (the scene changed, or the writer asked); null when nothing is waiting. */
  private due: number | null = null;
  /** The writer asked ("Check this scene"): asked even if the text is the one last checked. */
  private forced = false;
  private destroyed = false;
  private published = '';
  /** The writer's last change to the text. */
  private lastInput = 0;
  private readonly mem: Memory;
  private readonly probe: Probe;
  private readonly stops: Array<() => void> = [];

  constructor(
    private readonly view: EditorView,
    private readonly opts: NotesOptions,
  ) {
    this.mem = memoryOf(opts.projectId, opts.sceneId);
    // Change is counted from the text as first opened this session.
    this.mem.lastRun ??= textKey(view.state.doc);
    const held = holdProbe(opts.projectId, opts.sceneId);
    this.probe = held.probe;
    this.stops.push(
      held.release,
      this.probe.subscribe(() => this.schedule()),
      registerNotesActions(opts.sceneId, {
        apply: (id) => this.apply(id),
        dismiss: (id) => this.dismiss(id),
        show: (id) => this.show(id),
        checkNow: () => this.checkNow(),
        anchorOf: (id) => this.anchorOf(id),
        markKept: (id) => this.markKept(id),
      }),
      subscribeAssistantStatus((status) => {
        if (status === 'off') this.cancel();
        if (status === 'ok') this.probe.reset();
        this.schedule();
      }),
      subscribeSettings(() => {
        if (!this.switchedOn()) this.cancel();
        this.schedule();
      }),
      subscribeFixSettled(opts.projectId, opts.sceneId, () => this.schedule()),
      subscribeContinueSettled(opts.projectId, opts.sceneId, () => this.schedule()),
    );
    const on = (target: EventTarget, type: string, handler: () => void) => {
      target.addEventListener(type, handler);
      this.stops.push(() => target.removeEventListener(type, handler));
    };
    on(document, 'visibilitychange', () => this.schedule());
    on(view.dom, 'compositionend', () => this.schedule());
    // The notes kept from earlier in the session, found again in the text as it is now. Not from
    // inside the view's own set-up: a transaction needs the view to be ready.
    queueMicrotask(() => {
      if (this.destroyed) return;
      this.mark();
      this.publish();
    });
  }

  destroy(): void {
    this.destroyed = true;
    this.cancel();
    this.clearTimer();
    for (const stop of this.stops) stop();
    clearSceneNotes(this.opts.sceneId);
  }

  // -- Conditions --

  private switchedOn(): boolean {
    const s = getSettings();
    return !s.perBook[this.opts.projectId]?.assistantOff && s.assistant.notes === 'on';
  }

  /** Whether a request may go now; when not, whatever is in the way calls schedule() again. */
  private mayAsk(): boolean {
    const status = getAssistantStatus();
    return (
      !this.destroyed &&
      !this.run &&
      this.switchedOn() &&
      document.visibilityState !== 'hidden' &&
      MAY_ASK.has(status) &&
      !this.view.composing &&
      !fixInFlight(this.opts.projectId, this.opts.sceneId) &&
      // Also what keeps to one probe while Claude is busy: fixes count notes in the probe's `out`.
      !continueInFlight(this.opts.projectId, this.opts.sceneId)
    );
  }

  // -- Following the editor --

  onTransactions(trs: readonly Transaction[]): void {
    if (this.destroyed) return;
    // A landed fix or an applied note is the assistant's change, not the writer's: it neither
    // cancels a run nor counts towards the next.
    const writers = trs.filter((tr) => tr.docChanged && !tr.getMeta(ownKey) && !tr.getMeta(notesKey));
    if (writers.length) {
      // The text the run is about is gone: cancel it, and wait for the writer to pause again.
      this.cancel();
      this.forced = false;
      this.mem.changed += writers.reduce((n, tr) => n + stepSize(tr), 0);
      this.lastInput = Date.now();
      this.arm();
    }
    this.publish();
  }

  /** How much the writer changed since the last completed run (never more than the text differs). */
  private changedEnough(text: string): boolean {
    if (this.mem.changed < NOTES_LIMITS.minChange) return false;
    return editSize(this.mem.lastRun ?? '', text) >= NOTES_LIMITS.minChange;
  }

  /**
   * When the next automatic run may go, or null if the writer has not changed enough: after the
   * writer's pause, at least TIMINGS.notesGapMs after the scene's last automatic run, and with at
   * most NOTES_LIMITS.autoPerWindow automatic runs per book in the window.
   */
  private autoDue(text: string): number | null {
    if (!this.changedEnough(text)) return null; // never for the text last run on: it differs by nothing
    const runs = recentAutoRuns(this.opts.projectId, Date.now());
    const capFree = runs.length >= NOTES_LIMITS.autoPerWindow ? runs[0]! + TIMINGS.notesWindowMs : 0;
    return Math.max(this.lastInput + TIMINGS.notesIdleMs, this.mem.lastAutoAt + TIMINGS.notesGapMs, capFree);
  }

  /** Sets when the next automatic run is due, if any. */
  private arm(): void {
    if (!this.forced) this.due = this.autoDue(textKey(this.view.state.doc));
    this.schedule();
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    this.clearTimer();
    if (this.due === null || !this.mayAsk()) return;
    const at = Math.max(this.due, DEGRADED.has(getAssistantStatus()) ? this.probe.probeAt : 0);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.start();
    }, Math.max(0, at - Date.now()));
  }

  /** "Check this scene". */
  checkNow(): void {
    if (this.destroyed || this.run || !this.switchedOn()) return;
    this.forced = true;
    this.due = Date.now();
    this.schedule();
  }

  /** Cancels the run on its way, if any; what it brings back is dropped. */
  private cancel(): void {
    const run = this.run;
    if (!run) return;
    this.run = null;
    run.abort.abort();
  }

  // -- Asking --

  private start(): void {
    if (!this.mayAsk() || this.due === null) return this.schedule();
    const text = textKey(this.view.state.doc);
    const forced = this.forced;
    const now = Date.now();
    let auto: Run['auto'] = null;
    if (!forced) {
      // Checked again as it goes: another scene of the book may have used up the hour meanwhile.
      this.due = this.autoDue(text);
      if (this.due === null || now < this.due) return this.schedule();
    }
    if (text.trim().length < NOTES_LIMITS.minChars) {
      this.due = null;
      this.forced = false;
      if (forced) setSceneNotes(this.opts.sceneId, { notice: NOTES_TOO_SHORT_TEXT });
      return;
    }
    this.due = null;
    this.forced = false;
    if (!forced) {
      auto = { at: now, previous: this.mem.lastAutoAt };
      this.mem.lastAutoAt = now;
      recentAutoRuns(this.opts.projectId, now).push(now);
    }
    const run: Run = { abort: new AbortController(), text, forced, auto };
    this.run = run;
    setSceneNotes(this.opts.sceneId, { running: true });
    const token = this.probe.started();
    void this.ask(run, token)
      .catch(() => undefined) // never into the editor
      .finally(() => {
        this.probe.settled();
        if (this.run === run) this.run = null;
        if (!this.destroyed) setSceneNotes(this.opts.sceneId, { running: this.run !== null });
        this.schedule();
      });
  }

  private live(run: Run): boolean {
    return !this.destroyed && this.run === run && !run.abort.signal.aborted;
  }

  private async ask(run: Run, token: number | null): Promise<void> {
    const doc = this.view.state.doc;
    const [context, revision] = await Promise.all([
      this.opts.loadContext(this.opts.script ? docText(doc) : docToMd(doc.toJSON())),
      this.opts.revision().catch(() => null),
    ]);
    if (!this.live(run)) return;
    const { facts, factsEdited } = this.opts.facts();
    const list = (heading: string, items: string[]) => (items.length ? [`${heading}:\n${items.map((f) => `- ${f}`).join('\n')}`] : []);
    // After the cache breakpoint: the writer's facts, and the assistant's own from before (so it
    // keeps their wording and the saved list stays the same when nothing changed).
    const volatile = [
      context.scene,
      ...list(NOTES_TEXT.writerFacts, facts.filter((f) => factsEdited.includes(f))),
      ...list(NOTES_TEXT.earlierFacts, facts.filter((f) => !factsEdited.includes(f))),
    ].join('\n\n');
    const world = context.world !== undefined;
    const instructions = instructionsFor(this.opts.script ? 'screenplay' : 'novel', 'notes', { world });
    if (estimateTokens([instructions, ...context.stable, volatile]) > NOTES_LIMITS.maxInputTokens) {
      this.completed(run);
      setSceneNotes(this.opts.sceneId, { notice: NOTES_TOO_LONG_TEXT });
      return;
    }
    let value: unknown;
    try {
      const result = await getAssistant().complete<unknown>({
        model: 'deep',
        instructions,
        stable: context.stable,
        volatile,
        schema: notesSchema({ script: this.opts.script === true, world }),
        maxTokens: NOTES_LIMITS.maxTokens,
        // Tried again by the controller itself (the editor's one probe, growing waits).
        maxRetries: 0,
        signal: run.abort.signal,
      });
      value = result.value;
    } catch (e) {
      if (!this.live(run)) return;
      this.failed(run, token, e);
      return;
    }
    if (!this.live(run)) return;
    this.probe.reset();
    this.completed(run);
    this.answered(run, value, revision, context.world?.rules);
  }

  /** The run settled the text it was about: change is counted afresh from it. */
  private completed(run: Run): void {
    this.mem.lastRun = run.text;
    this.mem.changed = 0;
  }

  private failed(run: Run, token: number | null, e: unknown): void {
    if (e instanceof AssistantUnavailable) {
      if (statusForReason(e.reason)) {
        // Claude could not be asked (busy, limit, key, connection): asked again once it can be.
        if (e.reason === 'overloaded' || e.reason === 'rate-limit') this.probe.busy(token, e.retryAfterMs);
        if (run.auto) {
          // Nothing was asked, so it does not count as an automatic run.
          this.mem.lastAutoAt = run.auto.previous;
          const runs = recentAutoRuns(this.opts.projectId, Date.now());
          const i = runs.indexOf(run.auto.at);
          if (i >= 0) runs.splice(i, 1);
        }
        this.due = Date.now();
        this.forced = run.forced;
        return;
      }
      if (e.reason === 'refused') setSceneNotes(this.opts.sceneId, { notice: NOTES_REFUSED_TEXT });
      // Cut short at the token limit: the scene (with Claude's thinking) did not fit either.
      if (e.reason === 'too-long' || e.reason === 'truncated') setSceneNotes(this.opts.sceneId, { notice: NOTES_TOO_LONG_TEXT });
    }
    // Refused, too long, cut short, unfinished or unexpected: not asked again for this text.
    this.completed(run);
  }

  /** `rules`: the world's rules sent with the request, if any: only then may a note be a world note. */
  private answered(run: Run, value: unknown, revision: string | null, rules?: readonly WorldRuleRef[]): void {
    const kinds = this.opts.script ? SCREENPLAY_NOTE_KINDS : NOTE_KINDS;
    const read = readNotesAnswer(value, rules ? [...kinds, 'world'] : kinds, rules);
    if (!read) return;
    const before = this.mem.notes;
    this.mem.notes = read.notes
      .filter((n) => !this.mem.dismissed.has(noteKey(n)) && !this.misplaced(n))
      .map((n) => {
        const same = before.find((o) => noteKey(o) === noteKey(n) && o.note === n.note);
        return { ...n, id: same?.id ?? `note-${++nextId}`, anchored: false, ...(same?.kept ? { kept: true } : {}) };
      });
    const added = this.mem.notes.filter((n) => !before.some((o) => o.id === n.id)).length;
    this.mark();
    this.publish();
    setSceneNotes(this.opts.sceneId, { notice: null });
    if (added) announce(notesAnnouncement(added));
    else if (run.forced) announce(NO_NOTES_TEXT);
    void this.giveFacts(read.facts, revision).catch(() => undefined);
  }

  /**
   * In a screenplay an `unfilmable` note belongs on action only: one on a line said or a heading
   * points at what is meant to be heard or read (Task 8 review M4).
   */
  private misplaced(n: { kind: string; quote: string }): boolean {
    if (!this.opts.script || n.kind !== 'unfilmable') return false;
    const lines: string[] = [];
    const types: unknown[] = [];
    this.view.state.doc.forEach((node) => {
      lines.push(node.textContent);
      types.push(node.attrs.lineType);
    });
    const at = findOnce(lines, n.quote);
    return !!at && types[at.index] !== 'action';
  }

  /**
   * Hands the facts to the book once no sync pass is running and the writer is not editing the
   * facts; dropped if the scene closes first, or if sync changed the scene file since the run
   * began (a facts-only change on top of a stale copy would raise a conflict the writer never made).
   */
  private async giveFacts(facts: string[], revision: string | null): Promise<void> {
    for (;;) {
      if (this.destroyed) return;
      if (syncPassRunning(this.opts.projectId)) {
        await this.until((done) => onPassDone(() => setTimeout(done, 0))); // `running` is cleared just after the listeners
        continue;
      }
      if (this.opts.factsBusy?.()) {
        await this.until((done) => this.listen(document, 'focusout', () => setTimeout(done, 0)));
        continue;
      }
      const now = await this.opts.revision().catch(() => null);
      if (this.destroyed || now !== revision) return;
      // Checked again: a pass may have started, or focus come into the facts, meanwhile.
      if (syncPassRunning(this.opts.projectId) || this.opts.factsBusy?.()) continue;
      this.opts.onFacts(facts);
      return;
    }
  }

  /** Waits for the first call of `done` given to `subscribe`; never resolves once the controller is gone. */
  private until(subscribe: (done: () => void) => () => void): Promise<void> {
    return new Promise((resolve) => {
      const stop = subscribe(() => {
        stop();
        if (!this.destroyed) resolve();
      });
      this.stops.push(stop);
    });
  }

  private listen(target: EventTarget, type: string, handler: () => void): () => void {
    target.addEventListener(type, handler);
    return () => target.removeEventListener(type, handler);
  }

  // -- Marks and the panel --

  /** Finds every kept note's quote in the text as it is now, and marks those found exactly once. */
  private mark(): void {
    const doc = this.view.state.doc;
    // Every text block, an item's paragraph included: a quote is found within one of them.
    const blocks = textblocks(doc);
    const texts = blocks.map((b) => b.node.textContent);
    const starts = blocks.map((b) => b.pos + 1);
    const marks: Mark[] = [];
    this.mem.notes.forEach((n, i) => {
      const at = findOnce(texts, n.quote);
      if (!at) return;
      const from = starts[at.index]! + at.offset;
      const to = from + n.quote.length;
      const live = liveAt(doc, from, to, n.quote);
      if (!live) return;
      n.anchored = true;
      // In a screenplay a suggestion is offered only where it keeps every line's type and hidden
      // marks: otherwise the note stays, without its button (F10).
      if (this.opts.script && n.suggestion && !this.suggestionAt(from, n.quote, n.suggestion)) delete n.suggestion;
      marks.push({ id: n.id, number: i + 1, from, to, quote: n.quote, live });
    });
    this.view.dispatch(this.view.state.tr.setMeta(notesKey, { set: marks } satisfies MarksMeta).setMeta('addToHistory', false));
  }

  private markOf(id: string): Mark | null {
    return notesKey.getState(this.view.state)?.marks.find((m) => m.id === id) ?? null;
  }

  /** Tells the panel, only when what it lists changed (not on every keystroke). */
  private publish(): void {
    if (this.destroyed) return;
    const notes: NoteItem[] = this.mem.notes.map((n, i) => {
      const mark = this.markOf(n.id);
      const item: NoteItem = {
        id: n.id,
        number: i + 1,
        kind: n.kind,
        quote: n.quote,
        note: n.note,
        anchored: !!mark?.live,
        changed: n.anchored && !mark?.live,
      };
      if (n.suggestion) item.suggestion = n.suggestion;
      if (n.kept) item.kept = true;
      if (n.rule) item.rule = n.rule;
      return item;
    });
    const key = JSON.stringify(notes);
    if (key === this.published) return;
    this.published = key;
    setSceneNotes(this.opts.sceneId, { notes });
  }

  /** Takes a note off the list and out of the text (dismissed, or its button pressed). */
  private settle(id: string, tr: Transaction): void {
    const note = this.mem.notes.find((n) => n.id === id);
    if (!note) return;
    this.mem.dismissed.delete(noteKey(note));
    this.mem.dismissed.add(noteKey(note));
    if (this.mem.dismissed.size > DISMISSED_LIMIT) this.mem.dismissed.delete(this.mem.dismissed.values().next().value!);
    this.mem.notes = this.mem.notes.filter((n) => n !== note);
    const numbers = Object.fromEntries(this.mem.notes.map((n, i) => [n.id, i + 1]));
    tr.setMeta(notesKey, { remove: [id], numbers } satisfies MarksMeta);
  }

  dismiss(id: string): void {
    if (this.destroyed) return;
    const tr = this.view.state.tr.setMeta('addToHistory', false);
    this.settle(id, tr);
    this.view.dispatch(tr);
    this.publish();
  }

  /** The note's button: its suggestion, as one transaction and undo step, only on the exact passage. */
  apply(id: string): void {
    if (this.destroyed) return;
    const note = this.mem.notes.find((n) => n.id === id);
    const mark = this.markOf(id);
    if (!note?.suggestion || !mark) return;
    const { state } = this.view;
    if (!liveAt(state.doc, mark.from, mark.to, note.quote)) return; // the row says the text has changed
    const at = mark.from + note.quote.indexOf(note.suggestion.find);
    let tr = state.tr.insertText(note.suggestion.replace, at, at + note.suggestion.find.length);
    if (this.opts.script) {
      const kept = this.suggestionAt(mark.from, note.quote, note.suggestion);
      if (!kept) {
        // It would change a line's type or a hidden mark now: the button goes, nothing changes (F10).
        delete note.suggestion;
        this.publish();
        return;
      }
      tr = kept;
    }
    this.settle(id, tr);
    asClaudesChange(() => this.view.dispatch(closeHistory(tr)));
    // Typing that follows starts an undo step of its own.
    this.view.dispatch(closeHistory(this.view.state.tr));
    this.publish();
  }

  /** In a screenplay: the transaction of a note's suggestion on the passage at `from`, or null when it may not go in. */
  private suggestionAt(from: number, quote: string, suggestion: { find: string; replace: string }) {
    const at = from + quote.indexOf(suggestion.find);
    return suggestionTransaction(this.view.state, at, suggestion.find, suggestion.replace);
  }

  /** The note's passage as it is marked in the text now, as an anchor in the document's plain text (F39). */
  anchorOf(id: string): TextAnchor | null {
    const mark = this.markOf(id);
    if (this.destroyed || !mark?.live) return null;
    const plain = plainTextOfDoc(this.view.state.doc);
    return makeAnchor(plain.text, plain.toOffset(mark.from), plain.toOffset(mark.to));
  }

  markKept(id: string): void {
    const note = this.mem.notes.find((n) => n.id === id);
    if (this.destroyed || !note) return;
    note.kept = true;
    this.publish();
  }

  /** Moves the caret to the start of the note's passage and shows it (the writer asked). */
  show(id: string): void {
    const mark = this.markOf(id);
    if (this.destroyed || !mark) return;
    const tr = this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, mark.from));
    this.view.dispatch(tr.scrollIntoView());
    this.view.focus();
  }
}

/** The TipTap extension: one controller per editor (and so per open scene). */
export const Notes = Extension.create<NotesOptions, { controller: NotesController | null }>({
  name: 'sceneNotes',
  addOptions: () => ({
    projectId: '',
    sceneId: '',
    loadContext: () => Promise.reject(new Error('No context.')),
    facts: () => ({ facts: [], factsEdited: [] }),
    onFacts: () => undefined,
    revision: () => Promise.resolve(null),
    script: false,
  }),
  addStorage: () => ({ controller: null }),
  addProseMirrorPlugins() {
    return [
      marksPlugin((view) => {
        const controller = new NotesController(view, this.options);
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
});
