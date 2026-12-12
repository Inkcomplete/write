import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { SCENE_STATUSES } from '../project/types';
import type { Label, SceneMeta, SceneStatus } from '../project/types';
import ModuleName from './ModuleName';
import { notesHref } from './router';
import { LineTypeGroup, type LineTypeControl } from './LineTypePicker';
import ScriptHelp, { SCRIPT_FOOTER, SCRIPT_FOOTER_STORED } from './ScriptHelp';
import { UNTITLED_NOTE } from '../project/binder';

export const STATUS_LABELS: Record<SceneStatus, string> = {
  'to-write': 'To write',
  outline: 'Outline',
  'first-draft': 'First draft',
  revised: 'Revised',
  final: 'Final',
};

export type CardChange = Partial<
  Pick<SceneMeta, 'title' | 'synopsis' | 'status' | 'pov' | 'place' | 'wordTarget' | 'facts' | 'factsEdited' | 'labels' | 'done'>
>;
type FactsChange = Pick<SceneMeta, 'facts' | 'factsEdited'>;

const isBlank = (fact: string): boolean => fact.trim() === '';
/** Whether `fact` repeats one of `facts` other than the one at `except`. */
const repeats = (facts: string[], fact: string, except = -1): boolean =>
  facts.some((f, j) => j !== except && f.trim() === fact.trim());

/**
 * New facts, with `touched` now the writer's unless it is blank or repeats another fact.
 * factsEdited follows the facts' order and drops facts that are gone.
 */
function withFacts(meta: SceneMeta, facts: string[], touched?: { text: string; index: number }): FactsChange {
  const edited = new Set(meta.factsEdited);
  if (touched && !isBlank(touched.text) && !repeats(facts, touched.text, touched.index)) edited.add(touched.text);
  return { facts, factsEdited: [...new Set(facts.filter((f) => edited.has(f)))] };
}

/**
 * The scene's facts as a list the writer can edit; every fact the writer types in is marked as
 * theirs. "Add fact" adds only a fact that is not blank and not already there. A fact emptied or
 * made to repeat another is removed when focus leaves the facts for another part of the page (not
 * when the writer switches to another window); a blank one is never saved (serializeSceneFile).
 */
function Facts({ meta, onChange }: { meta: SceneMeta; onChange(change: FactsChange): void }) {
  const group = useRef<HTMLFieldSetElement>(null);
  const addField = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState('');
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  useEffect(() => {
    if (focusIndex === null) return;
    const fields = group.current?.querySelectorAll<HTMLInputElement>('li input');
    (fields?.[focusIndex] ?? addField.current)?.focus();
    setFocusIndex(null);
  }, [focusIndex]);
  const { facts } = meta;

  /** The facts with the "New fact" text added, if it is a new fact. */
  const withDraft = (): string[] => {
    const text = draft.trim();
    return text && !repeats(facts, text) ? [...facts, text] : facts;
  };
  const add = () => {
    const next = withDraft();
    if (next !== facts) onChange(withFacts(meta, next, { text: next.at(-1)!, index: next.length - 1 }));
    setDraft('');
  };
  const leave = () => {
    const next = withDraft();
    const kept = next.filter((f, i) => !isBlank(f) && !repeats(next.slice(0, i), f));
    const added = next !== facts ? { text: next.at(-1)!, index: kept.length - 1 } : undefined;
    if (kept.length !== facts.length || kept.some((f, i) => f !== facts[i])) onChange(withFacts(meta, kept, added));
    setDraft('');
  };
  // Remove and Add keep focus where it is, so a click never moves the list under the pointer.
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  return (
    <fieldset
      ref={group}
      className="facts"
      onBlur={(e) => {
        // Switching to another window blurs too; the writer has not left the facts.
        if (!document.hasFocus()) return;
        if (!group.current?.contains(e.relatedTarget as Node | null)) leave();
      }}
    >
      <legend className="lbl">Facts</legend>
      {facts.length === 0 && <p className="muted">No facts yet.</p>}
      <ul>
        {facts.map((fact, i) => (
          <li key={i}>
            <input
              aria-label={`Fact ${i + 1}`}
              value={fact}
              onChange={(e) => {
                const text = e.target.value;
                onChange(withFacts(meta, facts.map((f, j) => (j === i ? text : f)), { text, index: i }));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addField.current?.focus();
              }}
            />
            <button
              type="button"
              aria-label={`Remove fact ${i + 1}`}
              onMouseDown={keepFocus}
              onClick={() => {
                onChange(withFacts(meta, facts.filter((_, j) => j !== i)));
                // The next fact, else the one before, else "New fact".
                setFocusIndex(i < facts.length - 1 ? i : i - 1 >= 0 ? i - 1 : facts.length);
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <div className="facts-add">
        <input
          ref={addField}
          aria-label="New fact"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add();
          }}
        />
        <button type="button" aria-label="Add fact" onMouseDown={keepFocus} onClick={add}>
          Add
        </button>
      </div>
    </fieldset>
  );
}

/** Whether the writer is editing the scene's facts (focus is in them): the assistant's facts wait. */
export const editingFacts = (): boolean => document.activeElement?.closest('fieldset.facts') != null;

function parseTarget(value: string): number | null {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Browsers that cannot size a field to its content (CSS field-sizing) grow the synopsis here.
const sizesItself = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content');

/** The synopsis grows with its text, never shorter than its four rows. */
function Synopsis({ sceneId, value, onChange }: { sceneId: string; value: string; onChange(value: string): void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !sizesItself) fitHeight(el);
  }, [sceneId, value]);
  useEffect(() => {
    // A hidden card (small screens) measures nothing; measure again once it shows or its width changes.
    const el = ref.current;
    if (!el || sizesItself || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return; // a height we set ourselves
      width = el.clientWidth;
      fitHeight(el);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return <textarea ref={ref} id="card-synopsis" rows={4} value={value} onChange={(e) => onChange(e.target.value)} />;
}

function fitHeight(el: HTMLTextAreaElement) {
  el.style.height = '';
  if (el.scrollHeight > el.clientHeight) el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
}

/**
 * The writer's own complete mark (separate from the status above it) and the scene's labels, as
 * checkboxes. Label ids the book no longer has stay on the scene, not shown.
 */
function Marks({
  meta,
  labels,
  onChange,
  onManageLabels,
  complete = true,
}: {
  meta: SceneMeta;
  labels: readonly Label[];
  onChange(change: CardChange): void;
  onManageLabels(): void;
  /** Whether the Complete checkbox shows (a note page has none). */
  complete?: boolean;
}) {
  const on = meta.labels ?? [];
  const toggle = (id: string, checked: boolean) => {
    const next = checked ? [...on.filter((l) => l !== id), id] : on.filter((l) => l !== id);
    onChange({ labels: next.length ? next : undefined });
  };
  return (
    <>
      {complete && (
        <div className="field-check">
          <label>
            <input type="checkbox" checked={meta.done === true} onChange={(e) => onChange({ done: e.target.checked || undefined })} />
            Complete
          </label>
        </div>
      )}
      <fieldset className="card-labels">
        <legend className="lbl">Labels</legend>
        {labels.length === 0 && <p className="muted">No labels yet.</p>}
        <ul>
          {labels.map((l) => (
            <li key={l.id}>
              <label className="label-choice">
                <input type="checkbox" checked={on.includes(l.id)} onChange={(e) => toggle(l.id, e.target.checked)} />
                <span className={`label-pill label-${l.colour}`}>{l.title}</span>
              </label>
            </li>
          ))}
        </ul>
        <button type="button" data-card-manage-labels onClick={onManageLabels}>
          Manage labels…
        </button>
      </fieldset>
    </>
  );
}

/**
 * What a note page's card keeps: its title and labels. It has no status, synopsis, complete mark,
 * POV, place, target or facts, because it is not part of the book.
 */
function NoteCard({
  projectId,
  meta,
  labels,
  onChange,
  onManageLabels,
}: {
  projectId?: string;
  meta: SceneMeta;
  labels: readonly Label[];
  onChange(change: CardChange): void;
  onManageLabels(): void;
}) {
  return (
    <form className="scene-card" onSubmit={(e) => e.preventDefault()}>
      {/* D14: a plain heading for the one page; Procrastinote is the page that lists them all. */}
      <div className="note-page-head">
        <h2>Sketchpad</h2>
        <p className="note-page-note">Not part of the book.</p>
        {projectId && (
          <a href={notesHref(projectId, { on: 'pages' })}>
            Listed in <ModuleName module="notes" />
          </a>
        )}
      </div>
      <div className="field">
        <label htmlFor="card-title">Sketchpad title</label>
        <input id="card-title" value={meta.title} placeholder={UNTITLED_NOTE} onChange={(e) => onChange({ title: e.target.value })} />
      </div>
      <Marks meta={meta} labels={labels} onChange={onChange} onManageLabels={onManageLabels} complete={false} />
    </form>
  );
}

/** The scene card for the open scene; every change is reported straight away. Also the corkboard's card dialog. */
export function SceneCard({
  projectId,
  meta,
  labels,
  onChange,
  onManageLabels,
  script = false,
}: {
  projectId?: string;
  meta: SceneMeta | null;
  labels: readonly Label[];
  onChange(change: CardChange): void;
  onManageLabels(): void;
  /** A screenplay scene: its title is its first scene heading (F11) and it has no word target. */
  script?: boolean;
}) {
  return (
    <>
      {!meta ? (
        <p className="muted">Open a scene to see its card.</p>
      ) : meta.page === 'note' ? (
        <NoteCard projectId={projectId} meta={meta} labels={labels} onChange={onChange} onManageLabels={onManageLabels} />
      ) : (
        <form className="scene-card" onSubmit={(e) => e.preventDefault()}>
          {!script && (
            <div className="field">
              <label htmlFor="card-title">Scene title</label>
              <input
                id="card-title"
                value={meta.title}
                placeholder="Untitled scene"
                onChange={(e) => onChange({ title: e.target.value })}
              />
            </div>
          )}
          <div className="field">
            <label htmlFor="card-synopsis">Synopsis</label>
            <Synopsis sceneId={meta.id} value={meta.synopsis} onChange={(synopsis) => onChange({ synopsis })} />
          </div>
          <div className="field">
            <label htmlFor="card-status">Status</label>
            <select
              id="card-status"
              value={meta.status}
              onChange={(e) => onChange({ status: e.target.value as SceneStatus })}
            >
              {SCENE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          <Marks meta={meta} labels={labels} onChange={onChange} onManageLabels={onManageLabels} />
          <div className="field-pair">
            <div className="field">
              <label htmlFor="card-pov">POV</label>
              <input id="card-pov" value={meta.pov} onChange={(e) => onChange({ pov: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="card-place">Place</label>
              <input id="card-place" value={meta.place} onChange={(e) => onChange({ place: e.target.value })} />
            </div>
          </div>
          {!script && (
            <div className="field">
              <label htmlFor="card-target">Word target</label>
              <input
                id="card-target"
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                value={meta.wordTarget ?? ''}
                onChange={(e) => onChange({ wordTarget: parseTarget(e.target.value) })}
              />
            </div>
          )}
          <Facts key={meta.id} meta={meta} onChange={onChange} />
        </form>
      )}
    </>
  );
}

export type InspectorTab = 'card' | 'assistant' | 'history';

/** Where this device remembers the chosen inspector tab. */
export const INSPECTOR_TAB_KEY = 'inkcomplete:inspector-tab';

/** The tab this device last chose; the scene card when none (or storage is unavailable). */
export function rememberedTab(): InspectorTab {
  try {
    const tab = localStorage.getItem(INSPECTOR_TAB_KEY);
    return tab === 'assistant' || tab === 'history' ? tab : 'card';
  } catch {
    return 'card';
  }
}

export function rememberTab(tab: InspectorTab): void {
  try {
    localStorage.setItem(INSPECTOR_TAB_KEY, tab);
  } catch {
    // Not remembered; the choice still holds until the page is left.
  }
}

const ALL_TABS: { id: InspectorTab; label: string }[] = [
  { id: 'card', label: 'Scene card' },
  { id: 'assistant', label: 'Assistant' },
  { id: 'history', label: 'History' },
];

const tabId = (tab: InspectorTab) => `inspector-tab-${tab}`;
export const tabPanelId = (tab: InspectorTab) => `inspector-${tab}`;

/**
 * The inspector column: the scene card, the assistant and History as tabs (WAI-ARIA tabs pattern:
 * arrow keys, Home and End move and choose; only the chosen tab is in the tab order). The panels
 * stay mounted, so what the assistant shows survives switching tabs. History shows only while a
 * scene, note page or entry is open; otherwise the scene card's tab stands in for it (F28).
 */
export default function Inspector({
  projectId,
  meta,
  entry = false,
  onChange,
  tab: chosen,
  onTab,
  assistant,
  labels = [],
  onManageLabels = () => {},
  lineType,
  history = null,
  hidden = false,
}: {
  /** The open book: a note page's card links to where it is listed. */
  projectId?: string;
  /** Given while a script (a .fountain scene or note page) is open: the Line type picker, its help and the footer show. */
  lineType?: LineTypeControl;
  /** The book's labels, as shown. */
  labels?: readonly Label[];
  onManageLabels?(): void;
  meta: SceneMeta | null;
  /** A story bible entry is routed: it has no scene card. */
  entry?: boolean;
  onChange(change: CardChange): void;
  tab: InspectorTab;
  onTab(tab: InspectorTab): void;
  assistant: ReactNode;
  /** The open item's History panel; null when nothing is open. */
  history?: ReactNode;
  /** Focus mode (step 10): hidden, its state kept. */
  hidden?: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const TABS = history ? ALL_TABS : ALL_TABS.filter((t) => t.id !== 'history');
  const tab = chosen === 'history' && !history ? 'card' : chosen;
  const onKeyDown = (e: KeyboardEvent) => {
    const at = TABS.findIndex((t) => t.id === tab);
    const to =
      e.key === 'ArrowRight' ? (at + 1) % TABS.length
      : e.key === 'ArrowLeft' ? (at - 1 + TABS.length) % TABS.length
      : e.key === 'Home' ? 0
      : e.key === 'End' ? TABS.length - 1
      : null;
    if (to === null) return;
    e.preventDefault();
    onTab(TABS[to]!.id);
    list.current?.querySelector<HTMLElement>(`#${tabId(TABS[to]!.id)}`)?.focus();
  };
  return (
    <aside aria-label="Inspector" id="inspector" className="inspector" hidden={hidden}>
      <div ref={list} role="tablist" aria-label="Inspector sections" className="inspector-tabs" onKeyDown={onKeyDown}>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={tabId(t.id)}
            aria-selected={tab === t.id}
            aria-controls={tabPanelId(t.id)}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => onTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={tabPanelId('card')} aria-labelledby={tabId('card')} hidden={tab !== 'card'}>
        {entry ? (
          <p className="muted">Story bible entries have no scene card.</p>
        ) : (
          <>
            {lineType && meta && (
              <>
                <LineTypeGroup {...lineType} />
                <ScriptHelp />
              </>
            )}
            <SceneCard
              projectId={projectId}
              meta={meta}
              labels={labels}
              onChange={onChange}
              onManageLabels={onManageLabels}
              script={lineType !== undefined && meta?.page !== 'note'}
            />
            {lineType && meta && <p className="inspector-footer muted">{meta.page === 'note' ? SCRIPT_FOOTER_STORED : SCRIPT_FOOTER}</p>}
          </>
        )}
      </div>
      <div
        role="tabpanel"
        id={tabPanelId('assistant')}
        aria-labelledby={tabId('assistant')}
        hidden={tab !== 'assistant'}
        tabIndex={0}
      >
        {assistant}
      </div>
      {history && (
        <div role="tabpanel" id={tabPanelId('history')} aria-labelledby={tabId('history')} hidden={tab !== 'history'}>
          {history}
        </div>
      )}
    </aside>
  );
}
