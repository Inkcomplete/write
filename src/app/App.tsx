import { lazy, Suspense, useEffect, useState } from 'react';
import ProjectList from './ProjectList';
import { getStore } from './store';
import { recoverUnsaved } from './unsavedJournal';
import { useRoute } from './router';
import './app.css';

// The editor, binder and inspector load only when a book is opened.
const ProjectView = lazy(() => import('./ProjectView'));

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
      <main className="home">
        <h1>Inkcomplete</h1>
        <p>Every book starts unfinished.</p>
        <p role="alert" className="error">
          This browser is blocking on-device storage, so nothing you write here can be saved.
        </p>
      </main>
    );
  }
  if (storage === 'opening') {
    return (
      <main className="home">
        <h1>Inkcomplete</h1>
        <p>Every book starts unfinished.</p>
      </main>
    );
  }
  return route.name === 'book' ? (
    <Suspense
      fallback={
        <main className="home">
          <p>Opening…</p>
        </main>
      }
    >
      <ProjectView projectId={route.projectId} sceneId={route.sceneId} />
    </Suspense>
  ) : (
    <ProjectList />
  );
}
