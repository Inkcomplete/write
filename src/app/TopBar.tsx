import { ExportButton, ImportManuscript } from './ImportExport';
import BrandMark from './BrandMark';
import SyncStatus from './SyncStatus';
import { settingsHref, storageHref } from './router';

export default function TopBar({ title, projectId }: { title: string; projectId: string }) {
  return (
    <header className="topbar">
      <a href="#/" className="topbar-home">
        <BrandMark />
        All books
      </a>
      <h1 className="topbar-title" title={title}>
        {title}
      </h1>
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
