// buildBook against buildManuscript over generated books (T2 review M4): every block of the
// manuscript is in exactly one chapter, in order, nothing dropped or doubled; no chapter starts or
// ends with a break; chapter ids are unique, valid XML ids. Guards placesOf against drifting from
// buildManuscript's walk. Scenes hold paragraphs and pictures. BOOK_RUNS=3000 runs more, BOOK_SEED
// picks another seed.
import { describe, expect, it } from 'vitest';
import { buildBook } from './book';
import { buildManuscript, type Block, type ManuscriptInput } from './manuscript';
import { createManifest } from '../project/manifest';
import type { BinderNode, FolderLevel, SceneMeta } from '../project/types';

const RUNS = Number(process.env.BOOK_RUNS ?? 300);
const SEED = Number(process.env.BOOK_SEED ?? 4242);

/** mulberry32: a small seeded generator. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const meta = (id: string, title: string): SceneMeta => ({
  id,
  title,
  synopsis: '',
  status: 'first-draft',
  pov: '',
  place: '',
  wordTarget: null,
  updated: '2026-12-07T00:00:00.000Z',
  facts: [],
  factsEdited: [],
});

const LEVELS: (FolderLevel | undefined)[] = ['act', 'part', 'chapter', 'section', undefined];

function generate(r: () => number): { input: ManuscriptInput; folders: string[] } {
  let n = 0;
  const bodies: Record<string, string> = {};
  const titles: Record<string, string> = {};
  const pages: Record<string, 'note' | 'text'> = {};
  const folders: string[] = [];
  const node = (depth: number): BinderNode => {
    const id = `n${String(n++).padStart(11, '0')}`;
    if (depth < 5 && r() < 0.4) {
      const children = Array.from({ length: Math.floor(r() * 4) }, () => node(depth + 1));
      const level = LEVELS[Math.floor(r() * LEVELS.length)];
      const title = r() < 0.3 ? '' : `F${id}`;
      folders.push(id);
      return level ? { id, type: 'folder', title, level, children } : { id, type: 'folder', title, children };
    }
    const picture = r() < 0.2 ? `\n\n![A picture](images/${id.slice(0, 11)}p.jpg)` : '';
    bodies[id] = r() < 0.15 ? picture.trim() : `P1 ${id}${picture}\n\nP2 ${id}`;
    titles[id] = r() < 0.5 ? `T${id}` : '';
    pages[id] = r() < 0.1 ? 'note' : 'text';
    return { id, type: 'scene' };
  };
  const binder = Array.from({ length: 1 + Math.floor(r() * 5) }, () => node(1));
  const ids = Object.keys(bodies);
  return {
    folders,
    input: {
      manifest: { ...createManifest('Book', 'novel'), binder },
      index: ids.map((id) => ({ id, page: pages[id]! })),
      scenes: ids.map((id) => ({ meta: meta(id, titles[id]!), body: bodies[id]! })),
    },
  };
}

const text = (b: Block) =>
  b.kind === 'para' ? `p:${b.runs.map((r) => r.text).join('')}` : b.kind === 'heading' || b.kind === 'sceneTitle' ? `h:${b.text}` : b.kind === 'picture' ? `img:${b.id}` : b.kind;

describe('buildBook is complete over generated books', () => {
  it(`nothing dropped, doubled or reordered; no chapter starts or ends with a break (${RUNS} runs, seed ${SEED})`, () => {
    const r = prng(SEED);
    let checked = 0;
    for (let run = 0; run < RUNS; run++) {
      const { input, folders } = generate(r);
      const sceneTitles = r() < 0.5;
      const chapterId = r() < 0.2 && folders.length ? folders[Math.floor(r() * folders.length)] : undefined;
      const opts = { sceneTitles, ...(chapterId ? { chapterId } : {}) };
      const blocks = buildManuscript(input, { ...opts, titleBlock: false });
      const book = buildBook(input, { ...opts, fallbackLanguage: 'en' });
      const want = blocks.filter((b) => b.kind !== 'break').map(text);
      const got = book.chapters.flatMap((c) => [...(c.title !== null ? [`h:${c.title}`] : []), ...c.blocks.filter((b) => b.kind !== 'break').map(text)]);
      expect(got, `run ${run}`).toEqual(want);
      for (const c of book.chapters) {
        expect(c.blocks[0]?.kind, `run ${run}`).not.toBe('break');
        expect(c.blocks[c.blocks.length - 1]?.kind, `run ${run}`).not.toBe('break');
        expect(c.id, `run ${run}`).toMatch(/^[A-Za-z_][\w.-]*$/);
      }
      const ids = book.chapters.map((c) => c.id);
      expect(new Set(ids).size, `run ${run}`).toBe(ids.length);
      checked++;
    }
    expect(checked).toBe(RUNS);
  });
});
