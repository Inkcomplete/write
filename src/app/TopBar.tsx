import { ExportButton, ImportManuscript } from './ImportExport';
import BrandMark from './BrandMark';
import SyncStatus from './SyncStatus';
import ViewTabs from './ViewTabs';
import { settingsHref, storageHref, type BookView } from './router';

export default function TopBar({ title, projectId, view }: { title: string; projectId: string; view?: BookView }) {
  return (
    <header className="topbar">
      <a href="#/" className="topbar-home">
        <BrandMark />
        All books
      </a>
      <h1 className="topbar-title" title={title}>
        {title}
      </h1>
      {view && <ViewTabs projectId={projectId} view={view} />}
      <div className="topbar-actions">
        <ExportButton projectId={projectId} title={title} />
        <ImportManuscript projectId={projectId} />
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
