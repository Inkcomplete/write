import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SCENE_STATUSES } from '../project/types';
import type { SceneMeta, SceneStatus } from '../project/types';

const STATUS_LABELS: Record<SceneStatus, string> = {
  'to-write': 'To write',
  outline: 'Outline',
  'first-draft': 'First draft',
  revised: 'Revised',
  final: 'Final',
};

type CardChange = Partial<
  Pick<SceneMeta, 'title' | 'synopsis' | 'status' | 'pov' | 'place' | 'wordTarget' | 'facts' | 'factsEdited'>
>;
type FactsChange = Pick<SceneMeta, 'facts' | 'factsEdited'>;

/** New facts, with `touched` now the writer's; factsEdited follows the facts' order and drops facts that are gone. */
function withFacts(meta: SceneMeta, facts: string[], touched?: string): FactsChange {
  const edited = new Set(meta.factsEdited);
  if (touched !== undefined) edited.add(touched);
  return { facts, factsEdited: [...new Set(facts.filter((f) => edited.has(f)))] };
}

/** The scene's facts as a list the writer can edit; every fact the writer types in is marked as theirs. */
function Facts({ meta, onChange }: { meta: SceneMeta; onChange(change: FactsChange): void }) {
  const list = useRef<HTMLUListElement>(null);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  useEffect(() => {
    if (focusIndex === null) return;
    list.current?.querySelectorAll('input')[focusIndex]?.focus();
    setFocusIndex(null);
  }, [focusIndex]);
  const { facts } = meta;
  return (
    <fieldset className="facts">
      <legend className="lbl">Facts</legend>
      {facts.length === 0 && <p className="muted">No facts yet.</p>}
      <ul ref={list}>
        {facts.map((fact, i) => (
          <li key={i}>
            <input
              aria-label={`Fact ${i + 1}`}
              value={fact}
              onChange={(e) => {
                const text = e.target.value;
                onChange(withFacts(meta, facts.map((f, j) => (j === i ? text : f)), text));
              }}
            />
            <button
              type="button"
              aria-label={`Remove fact ${i + 1}`}
              onClick={() => onChange(withFacts(meta, facts.filter((_, j) => j !== i)))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => {
          onChange(withFacts(meta, [...facts, ''], ''));
          setFocusIndex(facts.length);
        }}
      >
        Add fact
      </button>
    </fieldset>
  );
}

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

/** The scene card for the open scene; every change is reported straight away. */
export default function Inspector({ meta, onChange }: { meta: SceneMeta | null; onChange(change: CardChange): void }) {
  return (
    <aside aria-label="Inspector" id="inspector" className="inspector">
      {!meta ? (
        <p className="muted">Open a scene to see its card.</p>
      ) : (
        <form className="scene-card" onSubmit={(e) => e.preventDefault()}>
          <div className="field">
            <label htmlFor="card-title">Scene title</label>
            <input
              id="card-title"
              value={meta.title}
              placeholder="Untitled scene"
              onChange={(e) => onChange({ title: e.target.value })}
            />
          </div>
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
          <Facts meta={meta} onChange={onChange} />
        </form>
      )}
    </aside>
  );
}
