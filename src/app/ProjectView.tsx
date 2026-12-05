import { useEffect } from 'react';
import TopBar from './TopBar';
import Binder from './Binder';
import Inspector from './Inspector';
import SceneEditor from '../editor/SceneEditor';
import { flushPendingSave, useFlushOnLeave, useSaveStatus, useSceneDraft } from './autosave';
import { formatWords } from './format';
import { useProject } from './useProject';
import { sceneNumber } from '../project/binder';
import { countWords } from '../project/wordCount';
import type { BinderNode, SceneMeta } from '../project/types';

export { flushPendingSave };

function positionLabel(binder: BinderNode[], sceneId: string): string | null {
  const n = sceneNumber(binder, sceneId);
  if (!n) return null;
  return n.chapter === null ? `Scene ${n.scene}` : `Chapter ${n.chapter} · Scene ${n.scene}`;
}

function countLabel(body: string, meta: SceneMeta): string {
  const words = formatWords(countWords(body));
  return meta.wordTarget === null ? words : `${words} · target ${meta.wordTarget.toLocaleString('en-US')}`;
}

export default function ProjectView({ projectId, sceneId }: { projectId: string; sceneId: string | null }) {
  const status = useProject((s) => s.status);
  const manifest = useProject((s) => s.manifest);
  const index = useProject((s) => s.index);
  const openSceneId = useProject((s) => s.openSceneId);
  const failed = useProject((s) => s.failed);
  const saveFailed = useSaveStatus((s) => s.failed);
  const { draft, edit } = useSceneDraft(projectId);
  const loadedId = manifest?.id ?? null;

  useFlushOnLeave();

  useEffect(() => {
    void useProject.getState().load(projectId);
  }, [projectId]);

  const ready = status === 'ready' && loadedId === projectId;

  useEffect(() => {
    // Save the scene being left before reading the next one, so reopening a
    // scene can never read text older than what was typed into it.
    if (ready) void flushPendingSave().then(() => useProject.getState().openScene(sceneId));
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
  const readError = (
    <p role="alert" className="banner error">
      Something went wrong reading this book. Reload the page to try again.
    </p>
  );
  if (status === 'error') {
    return (
      <main className="home">
        {readError}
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

  const hasScenes = index.length > 0;
  const position = draft && positionLabel(manifest.binder, draft.meta.id);
  return (
    <div className="book">
      <TopBar title={manifest.title} projectId={projectId} />
      {failed && readError}
      {saveFailed && (
        <p role="alert" className="banner error">
          Could not save your last changes on this device.
        </p>
      )}
      <div className="book-body">
        <Binder projectId={projectId} binder={manifest.binder} index={index} openSceneId={openSceneId} />
        <main className="editor-pane">
          {draft ? (
            <article className="scene">
              <header className="scene-header">
                {position && <span>{position}</span>}
                <span>{countLabel(draft.body, draft.meta)}</span>
              </header>
              <SceneEditor key={draft.key} body={draft.body} onChange={(body) => edit(draft.meta.id, { body })} />
            </article>
          ) : (
            !openSceneId && (
              <p className="empty-note">
                {hasScenes ? 'Choose a scene from the binder.' : 'Add a scene to start writing.'}
              </p>
            )
          )}
        </main>
        <Inspector meta={draft?.meta ?? null} onChange={(meta) => draft && edit(draft.meta.id, { meta })} />
      </div>
    </div>
  );
}
