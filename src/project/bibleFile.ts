import { stringify } from 'yaml';
import { BIBLE_TYPES } from './types';
import type { BibleMeta, BibleType } from './types';
import { FRONT_MATTER, readFrontMatter, str } from './sceneFile';

export { BIBLE_TYPES } from './types';
export type { BibleType, BibleMeta } from './types';

const KNOWN_KEYS = ['id', 'title', 'type', 'aliases', 'updated'];
/** The key under which the text of an unreadable header is kept. */
const UNREADABLE = 'unreadableFrontMatter';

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
  if (!fm) {
    const fence = FRONT_MATTER.exec(text);
    if (!fence) return { meta, body: text };
    // A header this version cannot read: its text is kept word for word as a value, so a save
    // neither loses it nor stacks a second header above it.
    meta.extra = { [UNREADABLE]: fence[1] ?? '' };
    return { meta, body: text.slice(fence[0].length) };
  }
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

/**
 * Whether `text` is a story bible entry rather than a scene, judged by its front matter alone
 * (for files in trash/, which hold both): an entry has a `type` and no scene `status`.
 */
export function isBibleText(text: string): boolean {
  const data = readFrontMatter(text)?.data;
  return !!data && 'type' in data && !('status' in data);
}

export function serializeBibleFile(meta: BibleMeta, body: string): string {
  const { id, title, type, updated, extra } = meta;
  const front = { ...extra, id, title, type, aliases: cleanAliases(meta.aliases), updated };
  return `---\n${stringify(front)}---\n${body}`;
}
