import { ExportButton, ImportManuscript } from './ImportExport';
import { useSaveStatus } from './autosave';
import BrandMark from './BrandMark';

export default function TopBar({ title, projectId }: { title: string; projectId: string }) {
  const saveFailed = useSaveStatus((s) => s.failed);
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
        <span className="topbar-status">{saveFailed ? 'Not saved' : 'Saved on this device'}</span>
      </div>
    </header>
  );
}
