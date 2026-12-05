import { ExportButton, ImportManuscript } from './ImportExport';

export default function TopBar({ title, projectId }: { title: string; projectId: string }) {
  return (
    <header className="topbar">
      <a href="#/">All books</a>
      <h1 className="topbar-title">{title}</h1>
      <ExportButton projectId={projectId} title={title} />
      <ImportManuscript projectId={projectId} />
      <span className="topbar-status">Saved on this device</span>
    </header>
  );
}
