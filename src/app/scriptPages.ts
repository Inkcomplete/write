// The page counts of a screenplay (step 5, Task 5): one full layout of the book's scenes, read by the
// scene header, the binder footer and the corkboard, exactly as the PDF export lays it out (F20).
// Bodies come from the store, with the open scene's unsaved draft in place of its stored body (F21);
// note pages are left out (F7). The layout runs on a debounce, off the typing path; only parsing is
// cached, per scene and text, never a scene's laid-out length (which depends on where it starts).
import { useEffect, useRef, useState } from 'react';
import { getStore } from './store';
import { bookScenes } from '../project/binder';
import { parseFountain, type Script } from '../screenplay/fountain';
import { layoutScript } from '../screenplay/layout';
import type { Manifest } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';

/** Wait after the last keystroke (or save, or sync) before laying the script out again. */
export const PAGES_DEBOUNCE_MS = 300;

export interface ScriptPages {
  /** Pages in the script (the PDF has these plus its title page). */
  pages: number;
  /** The page each laid-out scene starts on. Note pages and scenes not read are not in it. */
  pageOf: ReadonlyMap<string, number>;
  /** The rows each laid-out scene takes (for “under 1 page”, “3 pages”). */
  rowsOf: ReadonlyMap<string, number>;
}

export type ParseCache = Map<string, { text: string; script: Script }>;

/** Lays out the scenes `ids` (in order) whose bodies are known; a parse is reused while a scene's text is unchanged. */
export function layOutBook(ids: readonly string[], bodyOf: (id: string) => string | undefined, cache: ParseCache): ScriptPages {
  const laid: string[] = [];
  const scripts: Script[] = [];
  for (const id of ids) {
    const text = bodyOf(id);
    if (text === undefined) continue;
    let hit = cache.get(id);
    if (hit?.text !== text) {
      hit = { text, script: parseFountain(text) };
      cache.set(id, hit);
    }
    laid.push(id);
    scripts.push(hit.script);
  }
  const { pages, pageOfScene, rowsOfScene } = layoutScript(scripts);
  return {
    pages: pages.length,
    pageOf: new Map(laid.map((id, i) => [id, pageOfScene[i]!])),
    rowsOf: new Map(laid.map((id, i) => [id, rowsOfScene[i]!])),
  };
}

/**
 * The open screenplay's page counts, or null for a novel (and until the first layout is done).
 * `open` is the scene in the editor with its unsaved body.
 */
export function useScriptPages(
  projectId: string,
  manifest: Manifest | null,
  index: SceneIndexEntry[],
  open: { id: string; body: string } | null,
): ScriptPages | null {
  const screenplay = manifest !== null && manifest.id === projectId && manifest.kind === 'screenplay';
  const binder = manifest?.binder;
  // The stored bodies of the book's scenes, read again when the index or binder changes (a save, a sync, a move).
  const [stored, setStored] = useState<{ projectId: string; ids: string[]; bodies: Map<string, string> } | null>(null);
  const [result, setResult] = useState<{ projectId: string; pages: ScriptPages } | null>(null);
  const cache = useRef<ParseCache>(new Map());
  const laidOut = useRef(false);

  useEffect(() => {
    // Another book: nothing of the last one's layout is reused.
    cache.current = new Map();
    laidOut.current = false;
  }, [projectId]);

  useEffect(() => {
    if (!screenplay || !binder) return;
    let live = true;
    const ids = bookScenes({ binder }, index);
    const store = getStore();
    void Promise.all(
      ids.map((id) =>
        store.readScene(projectId, id).then(
          (scene) => [id, scene.body] as const,
          () => null, // gone since the index was read: the next index leaves it out
        ),
      ),
    ).then((rows) => {
      if (live) setStored({ projectId, ids, bodies: new Map(rows.filter((r) => r !== null)) });
    });
    return () => {
      live = false;
    };
  }, [screenplay, projectId, binder, index]);

  const openId = open?.id;
  const openBody = open?.body;
  useEffect(() => {
    if (!stored || stored.projectId !== projectId) return;
    // The first layout of a book is shown at once; later ones wait for a pause.
    const timer = setTimeout(
      () => {
        const pages = layOutBook(stored.ids, (id) => (id === openId ? openBody : stored.bodies.get(id)), cache.current);
        laidOut.current = true;
        setResult({ projectId, pages });
      },
      laidOut.current ? PAGES_DEBOUNCE_MS : 0,
    );
    return () => clearTimeout(timer);
  }, [stored, projectId, openId, openBody]);

  return screenplay && result?.projectId === projectId ? result.pages : null;
}
