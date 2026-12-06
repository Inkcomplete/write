import { parse, stringify } from 'yaml';
import { SCENE_STATUSES } from './types';
import type { SceneMeta, SceneStatus } from './types';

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
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) if (!KNOWN_KEYS.includes(k)) extra[k] = v;
  if (Object.keys(extra).length) meta.extra = extra;
  return { meta, body: text.slice(m[0].length) };
}

/** A blank fact (one the writer is emptying to retype) is never written. */
export function serializeSceneFile(meta: SceneMeta, body: string): string {
  const { id, title, synopsis, status, pov, place, wordTarget, updated, extra } = meta;
  const facts = meta.facts.filter((f) => f.trim() !== '');
  const factsEdited = meta.factsEdited.filter((f) => f.trim() !== '');
  const front = { ...extra, id, title, synopsis, status, pov, place, wordTarget, updated, facts, factsEdited };
  return `---\n${stringify(front)}---\n${body}`;
}
