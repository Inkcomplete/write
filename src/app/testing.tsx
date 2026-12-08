// Shared helpers for the book-view tests (not shipped: only tests import this).
import { act, render, screen } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import App from './App';
import { setStore } from './store';
import { resetProject } from './useProject';
import { resetAutosave } from './autosave';
import { resetCounter } from '../goals/counter';
import { setProviders } from '../storage/providers';
import { ProjectStore } from '../store/projectStore';
import type { SceneMeta } from '../project/types';

let n = 0;

export async function freshStore(): Promise<ProjectStore> {
  const store = new ProjectStore(`book-test-${Date.now()}-${n++}`);
  await store.open();
  setStore(store);
  location.hash = '';
  resetProject();
  resetAutosave();
  resetCounter();
  setProviders(null);
  return store;
}

export async function addScene(
  store: ProjectStore,
  projectId: string,
  parentId: string | null,
  title: string,
  body = '',
  card: Partial<SceneMeta> = {},
): Promise<string> {
  const meta = await store.createScene(projectId, parentId, title);
  if (body || Object.keys(card).length) await store.writeScene(projectId, { ...meta, ...card }, body);
  return meta.id;
}

export function openApp(hash: string): void {
  location.hash = hash;
  render(<App />);
}

/** TipTap puts the editor instance on its root element. */
export async function findEditor(name = 'Scene text'): Promise<{ box: HTMLElement; editor: Editor }> {
  const box = await screen.findByRole('textbox', { name });
  return { box, editor: (box as HTMLElement & { editor: Editor }).editor };
}

/** Types at the caret, as the writer would. */
export function typeText(editor: Editor, text: string): void {
  act(() => {
    editor.commands.insertContent(text);
  });
}

/** Moves the caret to the end of the scene, then types. */
export function typeAtEnd(editor: Editor, text: string): void {
  act(() => {
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.commands.insertContent(text);
  });
}

/** An in-memory stand-in for navigator.locks; `held` lists locks taken (add a name to play another tab). */
export function memoryLocks() {
  const held = new Set<string>();
  return {
    held,
    request<T>(name: string, _options: { ifAvailable: true }, callback: (lock: object | null) => T | Promise<T>): Promise<T> {
      if (held.has(name)) return Promise.resolve(callback(null));
      held.add(name);
      return Promise.resolve(callback({ name })).finally(() => held.delete(name));
    },
  };
}
