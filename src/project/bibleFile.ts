import { stringify } from 'yaml';
import { BIBLE_TYPES } from './types';
import type { BibleMeta, BibleType } from './types';
import { readFrontMatter, str } from './sceneFile';

export { BIBLE_TYPES } from './types';
export type { BibleType, BibleMeta } from './types';

const KNOWN_KEYS = ['id', 'title', 'type', 'aliases', 'updated'];

/** Blank names and repeats (ignoring case) dropped; the first spelling stays. */
function cleanAliases(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of list) {
    const key = a.trim().toLowerCase();
    if (key === '' || seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

export function parseBibleFile(text: string): { meta: BibleMeta; body: string } {
  const meta: BibleMeta = { id: '', title: '', type: 'note', aliases: [], updated: '' };
  const fm = readFrontMatter(text);
  if (!fm) return { meta, body: text };
  const d = fm.data;
  meta.id = str(d.id);
  meta.title = str(d.title);
  meta.type = BIBLE_TYPES.includes(d.type as BibleType) ? (d.type as BibleType) : 'note';
  meta.aliases = Array.isArray(d.aliases) ? d.aliases.map((a) => str(a)) : typeof d.aliases === 'string' ? [d.aliases] : [];
  meta.updated = str(d.updated);
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) if (!KNOWN_KEYS.includes(k)) extra[k] = v;
  if (Object.keys(extra).length) meta.extra = extra;
  return { meta, body: fm.body };
}

export function serializeBibleFile(meta: BibleMeta, body: string): string {
  const { id, title, type, updated, extra } = meta;
  const front = { ...extra, id, title, type, aliases: cleanAliases(meta.aliases), updated };
  return `---\n${stringify(front)}---\n${body}`;
}
