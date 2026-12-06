import { bookHref, writeHref, type BookView } from './router';

const TABS: { view: BookView; label: string }[] = [
  { view: 'write', label: 'Write' },
  { view: 'corkboard', label: 'Corkboard' },
  { view: 'plot', label: 'Plot grid' },
];

/** Write, Corkboard and Plot grid: the views of one open book. */
export default function ViewTabs({ projectId, view }: { projectId: string; view: BookView }) {
  return (
    <nav aria-label="Views" className="view-tabs">
      {TABS.map((t) => (
        <a
          key={t.view}
          href={t.view === 'write' ? writeHref(projectId) : bookHref(projectId, { view: t.view })}
          aria-current={t.view === view ? 'page' : undefined}
        >
          {t.label}
        </a>
      ))}
    </nav>
  );
}
