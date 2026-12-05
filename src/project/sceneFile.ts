import { parse, stringify } from 'yaml';
import { SCENE_STATUSES } from './types';
import type { SceneMeta, SceneStatus } from './types';

const KNOWN_KEYS = ['id', 'title', 'synopsis', 'status', 'pov', 'place', 'wordTarget', 'updated', 'facts'];

// Unknown front-matter keys, kept per parsed meta object and re-merged on serialise.
const extras = new WeakMap<SceneMeta, Record<string, unknown>>();

function defaultMeta(): SceneMeta {
  return { id: '', title: '', synopsis: '', status: 'to-write', pov: '', place: '', wordTarget: null, updated: '', facts: [] };
}

const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : v == null ? d : String(v));

export function parseSceneFile(text: string): { meta: SceneMeta; body: string } {
  const meta = defaultMeta();
  const m = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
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
  meta.facts = Array.isArray(d.facts) ? d.facts.map((f) => str(f)) : [];
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) if (!KNOWN_KEYS.includes(k)) extra[k] = v;
  if (Object.keys(extra).length) extras.set(meta, extra);
  return { meta, body: text.slice(m[0].length) };
}

export function serializeSceneFile(meta: SceneMeta, body: string): string {
  const { id, title, synopsis, status, pov, place, wordTarget, updated, facts } = meta;
  const front = { id, title, synopsis, status, pov, place, wordTarget, updated, facts, ...extras.get(meta) };
  return `---\n${stringify(front)}---\n${body}`;
}
