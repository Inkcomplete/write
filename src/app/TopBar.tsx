import { ExportMenu, ImportFountain, ImportManuscript } from './ImportExport';
import BrandMark from './BrandMark';
import SyncStatus from './SyncStatus';
import ViewTabs from './ViewTabs';
import { bookHref, settingsHref, storageHref, type BookView } from './router';
import type { ProjectKind } from '../project/types';

export default function TopBar({
  title,
  projectId,
  kind = 'novel',
  view,
}: {
  title: string;
  projectId: string;
  kind?: ProjectKind;
  view?: BookView;
}) {
  return (
    <header className="topbar">
      <a href="#/" className="topbar-home">
        <BrandMark />
        All books
      </a>
      <h1 className="topbar-title" title={title}>
        {/* On a screen of its own (storage, conflicts) the title leads back to the book. */}
        {view ? title : <a href={bookHref(projectId)}>{title}</a>}
      </h1>
      {view && <ViewTabs projectId={projectId} view={view} kind={kind} />}
      <div className="topbar-actions">
        <ExportMenu projectId={projectId} title={title} kind={kind} />
        {/* Markdown and Word files are prose: they are not imported into a screenplay (D10). */}
        {kind === 'novel' ? <ImportManuscript projectId={projectId} /> : <ImportFountain projectId={projectId} />}
        <a href={storageHref(projectId)} className="button-link">
          Storage
        </a>
        <a href={settingsHref(projectId)} className="button-link">
          Settings
        </a>
        <SyncStatus projectId={projectId} />
      </div>
    </header>
  );
}
