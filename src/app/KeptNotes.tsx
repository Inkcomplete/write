import { LINE_GONE, SCENE_GONE } from './keptNotes';
import type { KeptNote } from './keptNotes';

/**
 * Notes the writer typed whose plot line or scene is gone, or that could not be saved and have no
 * cell to sit in. They stay until discarded (after a question), and the text can be selected and copied.
 */
export default function KeptNotes({
  notes,
  lineGone,
  onDiscard,
}: {
  notes: KeptNote[];
  /** Whether the plot line, rather than the scene, is what is missing. */
  lineGone(note: KeptNote): boolean;
  onDiscard(note: KeptNote): void;
}) {
  if (notes.length === 0) return null;
  return (
    <section className="plot-orphan" aria-label="Notes that could not be saved">
      {notes.map((n) => (
        <div key={`${n.sceneId}:${n.plotLineId}`} className="plot-orphan-item">
          <textarea readOnly aria-label={n.label} value={n.text} rows={Math.min(12, n.text.split('\n').length + 1)} />
          <p role="alert" className="plot-note-error">
            {lineGone(n) ? LINE_GONE : SCENE_GONE}
          </p>
          <p className="plot-note-hint">Select the text and copy it if you want to keep it.</p>
          <button type="button" onClick={() => onDiscard(n)}>
            Discard this note
          </button>
        </div>
      ))}
    </section>
  );
}
