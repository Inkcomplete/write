// Wordict in the Write left column (step 10, preflight F1): the link to the page, and under it
// today's words while this device counts. It reads three small values (today's net words, the
// daily goal, the counting switch) through narrow selectors, so a keystroke re-renders this line
// at most, never the binder or the editor around it. Plain words only: no colour, no announcement.
import FootIcon from './FootIcon';
import ModuleName from './ModuleName';
import { progressHref, useRoute } from './router';
import { useProject } from './useProject';
import { todayLine } from './wordictText';
import { goalsOf } from '../goals/goals';
import { usePrefs } from '../goals/prefs';
import { todayWords, useProgress } from '../goals/useProgress';

export default function WordictLine({ projectId }: { projectId: string }) {
  const route = useRoute();
  const counting = usePrefs((s) => s.wordict.count);
  return (
    <div className="binder-wordict">
      <a className="binder-trash-link" href={progressHref(projectId)} aria-current={route.name === 'progress' ? 'page' : undefined}>
        <FootIcon name="progress" />
        <span>
          <ModuleName module="wordict" />
        </span>
      </a>
      {counting && <TodayLine projectId={projectId} />}
    </div>
  );
}

function TodayLine({ projectId }: { projectId: string }) {
  const today = useProgress((s) => (s.projectId === projectId ? todayWords(s) : 0));
  const daily = useProject((s) => (s.manifest?.id === projectId ? goalsOf(s.manifest).daily : undefined));
  return <p className="binder-today">{todayLine(today, daily)}</p>;
}
