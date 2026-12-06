import { parse, stringify } from 'yaml';
import { SCENE_STATUSES } from './types';
import type { PageKind, SceneMeta, SceneStatus } from './types';

const KNOWN_KEYS = ['id', 'title', 'synopsis', 'status', 'pov', 'place', 'wordTarget', 'updated', 'facts', 'factsEdited'];

function defaultMeta(): SceneMeta {
  return { id: '', title: '', synopsis: '', status: 'to-write', pov: '', place: '', wordTarget: null, updated: '', facts: [], factsEdited: [] };
}

export const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : v == null ? d : String(v));

export const FRONT_MATTER = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

/** Whether the text starts with front matter parseSceneFile can read (a scene card). */
export function hasFrontMatter(text: string): boolean {
  const m = FRONT_MATTER.exec(text);
  if (!m) return false;
  try {
    const data: unknown = parse(m[1] ?? '');
    return data === null || (typeof data === 'object' && !Array.isArray(data));
  } catch {
    return false;
  }
}

/** The front matter of `text` as a mapping, with the body after it; null if there is none or it is not a mapping. */
export function readFrontMatter(text: string): { data: Record<string, unknown>; body: string } | null {
  const m = FRONT_MATTER.exec(text);
  if (!m) return null;
  let data: unknown;
  try {
    data = parse(m[1] ?? '');
  } catch {
    return null;
  }
  if (data !== null && (typeof data !== 'object' || Array.isArray(data))) return null;
  return { data: (data ?? {}) as Record<string, unknown>, body: text.slice(m[0].length) };
}

export function parseSceneFile(text: string): { meta: SceneMeta; body: string } {
  const meta = defaultMeta();
  const m = FRONT_MATTER.exec(text);
  if (!m) return { meta, body: text };
  let data: unknown;
  try {
    data = parse(m[1] ?? '');
  } catch {
    return { meta, body: text };
  }
  if (data !== null && (typeof data !== 'object' || Array.isArray(data))) return { meta, body: text };
  const d = (data ?? {}) as Record<string, unknown>;
  meta.id = str(d.id);
  meta.title = str(d.title);
  meta.synopsis = str(d.synopsis);
  meta.status = SCENE_STATUSES.includes(d.status as SceneStatus) ? (d.status as SceneStatus) : 'to-write';
  meta.pov = str(d.pov);
  meta.place = str(d.place);
  meta.wordTarget = typeof d.wordTarget === 'number' && Number.isFinite(d.wordTarget) ? d.wordTarget : null;
  meta.updated = str(d.updated);
  meta.facts = Array.isArray(d.facts) ? d.facts.map((f) => str(f)).filter((f) => f.trim() !== '') : [];
  // Missing in files from before writer-edited facts were tracked: none counts as edited.
  meta.factsEdited = Array.isArray(d.factsEdited)
    ? [...new Set(d.factsEdited.filter((f): f is string => typeof f === 'string' && meta.facts.includes(f)))]
    : [];
  // Labels and the complete mark: written only when there are labels / it is complete. A value
  // this version cannot read stays in the file as an unknown key.
  const readable = { labels: isLabelList(d.labels), done: typeof d.done === 'boolean', page: d.page === 'note' || d.page === 'text' };
  if (readable.labels && (d.labels as string[]).length) meta.labels = [...(d.labels as string[])];
  if (d.done === true) meta.done = true;
  if (d.page === 'note') meta.page = 'note';
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) {
    if (k === 'labels' || k === 'done' || k === 'page') {
      if (!readable[k]) extra[k] = v;
    } else if (!KNOWN_KEYS.includes(k)) extra[k] = v;
  }
  if (Object.keys(extra).length) meta.extra = extra;
  return { meta, body: text.slice(m[0].length) };
}

const isLabelList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** A scene's label ids (none when the file has none). */
export const sceneLabels = (meta: SceneMeta): string[] => meta.labels ?? [];
/** 'note' for a note page (in the binder, not in the book), else 'text'. */
export const scenePage = (meta: SceneMeta): PageKind => (meta.page === 'note' ? 'note' : 'text');
/** Whether the writer marked the scene complete (separate from its status). */
export const sceneDone = (meta: SceneMeta): boolean => meta.done === true;

/** A blank fact (one the writer is emptying to retype) is never written; nor are empty labels a false complete mark, or the scene kind 'text'. */
export function serializeSceneFile(meta: SceneMeta, body: string): string {
  const { id, title, synopsis, status, pov, place, wordTarget, updated, extra } = meta;
  const facts = meta.facts.filter((f) => f.trim() !== '');
  const factsEdited = meta.factsEdited.filter((f) => f.trim() !== '');
  // A labels or done value this version cannot read sits in `extra` and is written back untouched.
  const { labels: oldLabels, done: oldDone, page: oldPage, ...others } = extra ?? {};
  const front: Record<string, unknown> = { ...others, id, title, synopsis, status, pov, place, wordTarget, updated, facts, factsEdited };
  if (sceneLabels(meta).length) front.labels = sceneLabels(meta);
  else if (oldLabels !== undefined && !isLabelList(oldLabels)) front.labels = oldLabels;
  if (sceneDone(meta)) front.done = true;
  else if (oldDone !== undefined && typeof oldDone !== 'boolean') front.done = oldDone;
  if (scenePage(meta) === 'note') front.page = 'note';
  else if (oldPage !== undefined && oldPage !== 'text' && oldPage !== 'note') front.page = oldPage;
  return `---\n${stringify(front)}---\n${body}`;
}
