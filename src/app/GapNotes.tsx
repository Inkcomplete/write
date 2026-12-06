import { bookHref } from './router';
import { plural } from './format';
import type { PlotGap, PlotRow } from '../project/plotGrid';

/** One sentence for each stretch where a plot line has no notes. Nothing is shown when there are none. */
export default function GapNotes({ projectId, rows, gaps }: { projectId: string; rows: PlotRow[]; gaps: PlotGap[] }) {
  if (gaps.length === 0) return null;
  const scene = (id: string) => {
    const r = rows.find((x) => x.sceneId === id);
    return r ? (
      <a href={bookHref(projectId, id)}>
        {r.number} {r.title}
      </a>
    ) : null;
  };
  return (
    <section className="plot-noticed" aria-labelledby="plot-noticed-title">
      <h3 id="plot-noticed-title">Noticed</h3>
      <ul>
        {gaps.map((g) => (
          <li key={`${g.plotLineId}:${g.fromSceneId}`}>
            {g.toEnd ? (
              <>
                “{g.title}” has no scene after {scene(g.lastSceneId)}. Does it return, or does it end there?
              </>
            ) : (
              <>
                “{g.title}” is not in {plural(g.count, 'scene')} in a row, from {scene(g.fromSceneId)} to {scene(g.toSceneId)}.
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
