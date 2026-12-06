import type { ReactNode } from 'react';
import ModuleName from './ModuleName';
import { bookHref, writeHref, type BookView } from './router';

const TABS: { view: BookView; label: ReactNode }[] = [
  { view: 'write', label: 'Write' },
  { view: 'corkboard', label: <ModuleName module="corkboard" /> },
  { view: 'plot', label: <ModuleName module="plot" /> },
];

/** Write, Make a Scene (corkboard) and Plotris (plot grid): the views of one open book. */
export default function ViewTabs({ projectId, view }: { projectId: string; view: BookView }) {
  return (
    <nav aria-label="Views" className="view-tabs">
      {TABS.map((t) => (
        <a
          key={t.view}
          href={t.view === 'write' ? writeHref(projectId) : bookHref(projectId, { view: t.view })}
          aria-current={t.view === view ? 'page' : undefined}
        >
          {/* One flex item, so the space before the plain word is kept. */}
          <span>{t.label}</span>
        </a>
      ))}
    </nav>
  );
}
