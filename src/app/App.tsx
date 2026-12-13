import { lazy, Suspense, useEffect, useState } from 'react';
import BrandMark from './BrandMark';
import ProjectList from './ProjectList';
import { getStore } from './store';
import { recoverUnsaved } from './unsavedJournal';
import { useRoute } from './router';
import { PictureLive } from './PictureLive';
import './fonts.css';
import './app.css';

// The editor, binder and inspector load only when a book is opened.
const ProjectView = lazy(() => import('./ProjectView'));
const SettingsView = lazy(() => import('./SettingsView'));
const OpenFromStorage = lazy(() => import('./StorageView'));

export default function App() {
  const route = useRoute();
  const [storage, setStorage] = useState<'opening' | 'ok' | 'unavailable'>('opening');

  useEffect(() => {
    let live = true;
    const store = getStore();
    store.open().then(
      // Apply text journaled before a tab closed, before any scene is read.
      () =>
        recoverUnsaved(store)
          .catch((e: unknown) => console.error(e))
          .then(() => live && setStorage('ok')),
      () => live && setStorage('unavailable'),
    );
    return () => {
      live = false;
    };
  }, []);

  if (storage === 'unavailable') {
    return (
      <main className="home notice">
        <div className="notice-card">
          <div className="home-head">
            <h1>
              <BrandMark />
              Inkcomplete
            </h1>
            <p>Every book starts unfinished.</p>
          </div>
          <p role="alert" className="error">
            This browser is blocking on-device storage, so nothing you write here can be saved.
          </p>
        </div>
      </main>
    );
  }
  if (storage === 'opening') {
    return (
      <main className="home">
        <div className="home-head">
          <h1>
            <BrandMark />
            Inkcomplete
          </h1>
          <p>Every book starts unfinished.</p>
        </div>
      </main>
    );
  }
  if (route.name === 'list') return <ProjectList />;
  return (
    <Suspense
      fallback={
        <main className="home notice">
          <p>Opening…</p>
        </main>
      }
    >
      {route.name === 'open' ? (
        <OpenFromStorage />
      ) : route.name === 'settings' ? (
        <SettingsView projectId={route.projectId} />
      ) : (
        <>
          <ProjectView
            projectId={route.projectId}
            sceneId={route.name === 'book' ? route.sceneId : null}
            bibleId={route.name === 'book' ? route.bibleId : null}
            view={route.name === 'book' ? route.view : 'write'}
            screen={route.name === 'book' ? 'book' : route.name}
          />
          <PictureLive />
        </>
      )}
    </Suspense>
  );
}
