import { hasFrontMatter, parseSceneFile, sceneDone, sceneLabels, serializeSceneFile } from '../project/sceneFile';
import type { SceneMeta } from '../project/types';

export const MARKS_MERGED = 'A scene’s labels were changed on both devices. Both sets are kept.';

/** The scene as it reads with its labels, complete mark and time set aside. */
const withoutMarks = (meta: SceneMeta, body: string) =>
  serializeSceneFile({ ...meta, labels: undefined, done: undefined, updated: '' }, body);

/**
 * Two versions of one scene file that differ only in their labels, complete mark and time (the
 * text, every other card field, the page kind and unknown keys all equal): this device's file with
 * the labels joined (this device's order, then the other's), complete if either side marked it, and
 * the later time. No base is needed: no words can be lost. Null when anything else differs (the
 * writer chooses on the conflict screen). `sentence` is null when the marks already agreed.
 */
export function mergeSceneMarks(localText: string, remoteText: string): { text: string; sentence: string | null } | null {
  if (!hasFrontMatter(localText) || !hasFrontMatter(remoteText)) return null;
  const l = parseSceneFile(localText);
  const r = parseSceneFile(remoteText);
  if (withoutMarks(l.meta, l.body) !== withoutMarks(r.meta, r.body)) return null;
  const ll = sceneLabels(l.meta);
  const rl = sceneLabels(r.meta);
  const labels = [...ll, ...rl.filter((id) => !ll.includes(id))];
  const done = sceneDone(l.meta) || sceneDone(r.meta);
  const agreed = labels.length === ll.length && labels.length === rl.length && sceneDone(l.meta) === sceneDone(r.meta);
  const updated = l.meta.updated >= r.meta.updated ? l.meta.updated : r.meta.updated;
  const meta: SceneMeta = { ...l.meta, labels: labels.length ? labels : undefined, done: done || undefined, updated };
  return { text: serializeSceneFile(meta, l.body), sentence: agreed ? null : MARKS_MERGED };
}
