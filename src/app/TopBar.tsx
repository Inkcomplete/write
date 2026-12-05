import { ExportButton, ImportManuscript } from './ImportExport';
import { useSaveStatus } from './autosave';

export default function TopBar({ title, projectId }: { title: string; projectId: string }) {
  const saveFailed = useSaveStatus((s) => s.failed);
  return (
    <header className="topbar">
      <a href="#/">All books</a>
      <h1 className="topbar-title">{title}</h1>
      <ExportButton projectId={projectId} title={title} />
      <ImportManuscript projectId={projectId} />
      <span className="topbar-status">{saveFailed ? 'Not saved' : 'Saved on this device'}</span>
    </header>
  );
}
