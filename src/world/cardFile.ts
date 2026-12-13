// A card's text file, world/<id>.md (plan D1): front matter `id`, `title`, `updated`, then the
// card's text, read and written as a story bible entry's is (src/project/bibleFile.ts), without
// `type` and `aliases`. Keys this version does not know are kept.
import { stringify } from 'yaml';
import { readFrontMatter, str } from '../project/sceneFile';
import type { CardMeta } from './types';

const KNOWN_KEYS = ['id', 'title', 'updated'];

export function parseCardFile(text: string): { meta: CardMeta; body: string } {
  const meta: CardMeta = { id: '', title: '', updated: '' };
  // No header, or one this version cannot read: the whole text is the body, as for an entry, so
  // the writer sees it and a save keeps it below the card's own header.
  const fm = readFrontMatter(text);
  if (!fm) return { meta, body: text };
  const d = fm.data;
  meta.id = str(d.id);
  meta.title = str(d.title);
  meta.updated = str(d.updated);
  // fromEntries makes every key a key of its own, `__proto__` too.
  const extra: Record<string, unknown> = Object.fromEntries(Object.entries(d).filter(([k]) => !KNOWN_KEYS.includes(k)));
  if (Object.keys(extra).length) meta.extra = extra;
  return { meta, body: fm.body };
}

export function serializeCardFile(meta: CardMeta, body: string): string {
  const { id, title, updated, extra } = meta;
  const front = { ...extra, id, title, updated };
  return `---\n${stringify(front)}---\n${body}`;
}
