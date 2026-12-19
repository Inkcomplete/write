import type { ReactNode } from 'react';
import ModuleName from './ModuleName';
import { bookHref, writeHref, type BookView } from './router';
import type { ProjectKind } from '../project/types';

const tabs = (kind: ProjectKind): { view: BookView; label: ReactNode }[] => [
  // A screenplay's writing view is named for what is written there (D10).
  { view: 'write', label: kind === 'screenplay' ? 'Script' : 'Write' },
  { view: 'corkboard', label: <ModuleName module="corkboard" /> },
  { view: 'plot', label: <ModuleName module="plot" /> },
  { view: 'world', label: <ModuleName module="world" /> },
  { view: 'notes', label: <ModuleName module="notes" /> },
];

/**
 * Write (Script in a screenplay), Make a Scene (corkboard), Plotris (storyline board), Rule the World (world
 * building) and Procrastinote (notes):
 * the views of one open book.
 */
export default function ViewTabs({ projectId, view, kind = 'novel' }: { projectId: string; view: BookView; kind?: ProjectKind }) {
  return (
    <nav aria-label="Views" className="view-tabs">
      {tabs(kind).map((t) => (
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
