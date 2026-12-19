// The storyline board's dialogs (Plotris storylines): Move… (and putting a waiting happening on the
// board), Storylines…, Merge with…, Start a new storyline here…, and Link a scene…. Each is the
// keyboard's way to do what a drag or a menu cannot say in one press. The board does the change and
// puts focus back where the dialog was opened from.
import { useId, useState } from 'react';
import Modal from './Modal';
import { cellOf, type Plot, type PlotHappening } from '../plot/model';
import { MAX_PLOT_NAME } from '../plot/types';

export interface Place {
  columnId: string;
  storylineId: string;
  index: number;
}

function Actions({ ok, onOk, onCancel, disabled }: { ok: string; onOk(): void; onCancel(): void; disabled?: boolean }) {
  return (
    <div className="dialog-actions">
      <button type="button" className="btn-primary" disabled={disabled} onClick={onOk}>
        {ok}
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

/**
 * Move… a happening: its column, its storyline (the row it is drawn in) and its place among the
 * happenings there. For a happening waiting for a place, the same choices put it on the board.
 */
export function MoveDialog({
  plot,
  happening,
  heading,
  onMove,
  onClose,
}: {
  plot: Plot;
  happening: { id: string; title: string; columnId: string; home: string };
  heading: string;
  onMove(to: Place): void;
  onClose(): void;
}) {
  const id = useId();
  const [columnId, setColumn] = useState(plot.columns.some((c) => c.id === happening.columnId) ? happening.columnId : (plot.columns[0]?.id ?? ''));
  const [storylineId, setStoryline] = useState(plot.storylines.some((s) => s.id === happening.home) ? happening.home : (plot.storylines[0]?.id ?? ''));
  const others = cellOf(plot, storylineId, columnId).filter((h) => h.id !== happening.id);
  const here = cellOf(plot, storylineId, columnId).findIndex((h) => h.id === happening.id);
  const [index, setIndex] = useState<number | null>(null);
  const at = Math.min(index ?? (here >= 0 ? here : others.length), others.length);
  return (
    <Modal labelledBy={`${id}-title`} onClose={onClose} className="dialog sl-dialog">
      <h2 id={`${id}-title`}>{heading}</h2>
      <label className="attach-field">
        <span>Column</span>
        <select value={columnId} onChange={(e) => (setColumn(e.target.value), setIndex(null))}>
          {plot.columns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="attach-field">
        <span>Storyline</span>
        <select value={storylineId} onChange={(e) => (setStoryline(e.target.value), setIndex(null))}>
          {plot.storylines.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label className="attach-field">
        <span>Place</span>
        <select value={at} onChange={(e) => setIndex(Number(e.target.value))}>
          {others.length === 0 && <option value={0}>The only happening there</option>}
          {others.length > 0 && <option value={0}>{`First, before “${others[0]!.title}”`}</option>}
          {others.map((o, i) => (
            <option key={o.id} value={i + 1}>{`After “${o.title}”`}</option>
          ))}
        </select>
      </label>
      <Actions ok="Move" disabled={!columnId || !storylineId} onOk={() => onMove({ columnId, storylineId, index: at })} onCancel={onClose} />
    </Modal>
  );
}

/** Storylines…: tick which storylines a happening is on (at least one). */
export function StorylinesDialog({ plot, happening, onSave, onClose }: { plot: Plot; happening: PlotHappening; onSave(ids: string[]): void; onClose(): void }) {
  const id = useId();
  const [on, setOn] = useState(() => new Set(happening.storylines));
  const [missing, setMissing] = useState(false);
  return (
    <Modal labelledBy={`${id}-title`} onClose={onClose} className="dialog sl-dialog">
      <h2 id={`${id}-title`}>{`Storylines of “${happening.title}”`}</h2>
      <fieldset className="sl-ticks" aria-describedby={missing ? `${id}-err` : undefined}>
        <legend>On these storylines</legend>
        {plot.storylines.map((s) => (
          <label key={s.id} className="sl-tick">
            <input
              type="checkbox"
              checked={on.has(s.id)}
              onChange={(e) => {
                const next = new Set(on);
                if (e.target.checked) next.add(s.id);
                else next.delete(s.id);
                setOn(next);
                setMissing(false);
              }}
            />
            <span className={`sl-dot sl-c-${s.colour}`} aria-hidden="true" />
            {s.name}
          </label>
        ))}
      </fieldset>
      {missing && (
        <p id={`${id}-err`} role="alert" className="error">
          Tick at least one storyline.
        </p>
      )}
      <Actions
        ok="Save"
        onOk={() => {
          const ids = plot.storylines.filter((s) => on.has(s.id)).map((s) => s.id);
          if (ids.length === 0) setMissing(true);
          else onSave(ids);
        }}
        onCancel={onClose}
      />
    </Modal>
  );
}

/** Merge with…: another happening of the same column; the two become one card. */
export function MergeDialog({ plot, happening, onMerge, onClose }: { plot: Plot; happening: PlotHappening; onMerge(otherId: string): void; onClose(): void }) {
  const id = useId();
  const names = new Map(plot.storylines.map((s) => [s.id, s.name]));
  const choices = [...plot.happenings.values()]
    .filter((h) => h.columnId === happening.columnId && h.id !== happening.id)
    .sort((a, b) => plot.storylines.findIndex((s) => s.id === a.home) - plot.storylines.findIndex((s) => s.id === b.home) || a.rank - b.rank);
  const [other, setOther] = useState(choices[0]?.id ?? '');
  return (
    <Modal labelledBy={`${id}-title`} onClose={onClose} className="dialog sl-dialog" initialFocus="input[type=radio]:checked">
      <h2 id={`${id}-title`}>{`Merge “${happening.title}” with…`}</h2>
      <p id={`${id}-said`}>The two become one card on all their storylines. Their titles and texts are joined.</p>
      <fieldset className="sl-ticks" aria-describedby={`${id}-said`}>
        <legend>A happening in the same column</legend>
        {choices.map((h) => (
          <label key={h.id} className="sl-tick">
            <input type="radio" name={`${id}-other`} checked={other === h.id} onChange={() => setOther(h.id)} />
            {`${h.title} (${h.storylines.map((s) => names.get(s) ?? '').join(', ')})`}
          </label>
        ))}
      </fieldset>
      <Actions ok="Merge" disabled={!other} onOk={() => onMerge(other)} onCancel={onClose} />
    </Modal>
  );
}

/** Start a new storyline here…: a new storyline that is also on this happening. */
export function StartStorylineDialog({ happening, onStart, onClose }: { happening: PlotHappening; onStart(name: string): void; onClose(): void }) {
  const id = useId();
  const [name, setName] = useState('');
  return (
    <Modal labelledBy={`${id}-title`} onClose={onClose} className="dialog sl-dialog">
      <h2 id={`${id}-title`}>{`Start a new storyline at “${happening.title}”`}</h2>
      <p id={`${id}-said`}>The new storyline gets a row of its own and runs through this happening.</p>
      <label className="attach-field">
        <span>Storyline name</span>
        <input
          value={name}
          maxLength={MAX_PLOT_NAME}
          aria-describedby={`${id}-said`}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onStart(name);
            }
          }}
        />
      </label>
      <Actions ok="Start storyline" onOk={() => onStart(name)} onCancel={onClose} />
    </Modal>
  );
}

/** Link a scene…: one scene of the book the happening is about. */
export function LinkSceneDialog({
  title,
  scenes,
  current,
  onLink,
  onClose,
}: {
  title: string;
  scenes: { id: string; name: string }[];
  current: string | null;
  onLink(sceneId: string): void;
  onClose(): void;
}) {
  const id = useId();
  const [scene, setScene] = useState(scenes.some((s) => s.id === current) ? current! : (scenes[0]?.id ?? ''));
  return (
    <Modal labelledBy={`${id}-title`} onClose={onClose} className="dialog sl-dialog">
      <h2 id={`${id}-title`}>{`Link “${title}” to a scene`}</h2>
      <label className="attach-field">
        <span>Scene</span>
        <select value={scene} onChange={(e) => setScene(e.target.value)}>
          {scenes.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <Actions ok="Link" disabled={!scene} onOk={() => onLink(scene)} onCancel={onClose} />
    </Modal>
  );
}
