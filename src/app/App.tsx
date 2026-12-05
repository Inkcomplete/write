import { useEffect, useState } from 'react';
import ProjectList from './ProjectList';
import ProjectView from './ProjectView';
import { getStore } from './store';
import { useRoute } from './router';
import './app.css';

export default function App() {
  const route = useRoute();
  const [storage, setStorage] = useState<'opening' | 'ok' | 'unavailable'>('opening');

  useEffect(() => {
    let live = true;
    getStore()
      .open()
      .then(
        () => live && setStorage('ok'),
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
    <ProjectView projectId={route.projectId} sceneId={route.sceneId} />
  ) : (
    <ProjectList />
  );
}
