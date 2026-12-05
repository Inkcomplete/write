import { useEffect } from 'react';
import TopBar from './TopBar';
import { useProject } from './useProject';

export default function ProjectView({ projectId, sceneId }: { projectId: string; sceneId: string | null }) {
  const status = useProject((s) => s.status);
  const manifest = useProject((s) => s.manifest);
  const loadedId = manifest?.id ?? null;

  useEffect(() => {
    void useProject.getState().load(projectId);
  }, [projectId]);

  const ready = status === 'ready' && loadedId === projectId;

  useEffect(() => {
    if (ready) void useProject.getState().openScene(sceneId);
  }, [ready, sceneId]);

  if (status === 'storage-unavailable') {
    return (
      <main className="home">
        <p role="alert">This browser is blocking on-device storage, so nothing you write here can be saved.</p>
        <a href="#/">All books</a>
      </main>
    );
  }
  if (status === 'not-found') {
    return (
      <main className="home">
        <p>This book is not on this device.</p>
        <a href="#/">All books</a>
      </main>
    );
  }
  if (!ready || !manifest) {
    return (
      <main className="home">
        <p>Opening…</p>
      </main>
    );
  }
  return (
    <div className="book">
      <TopBar title={manifest.title} />
      <div className="book-body">
        <nav aria-label="Binder" className="binder" />
        <main className="editor-pane" />
        <aside aria-label="Inspector" className="inspector" />
      </div>
    </div>
  );
}
