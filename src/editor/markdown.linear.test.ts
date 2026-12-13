// The writer's look-ahead is linear in the length of a body (final review I1): docToMd runs on every
// keystroke, and it looked at the rest of the body once per paragraph. Its output is checked byte for
// byte against a frozen copy of the writer from before (MD_RUNS runs more, MD_SEED picks another seed).
import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { docToMd, LIST_END, LIST_START, writerLineVisits } from './markdown';
import * as before from './testing/markdownBeforeLinearWrite';

const RUNS = Number(process.env.MD_RUNS ?? 4000);
const SEED = Number(process.env.MD_SEED ?? 20261213);

/** mulberry32, as src/editor/markdown.compat.property.test.ts. */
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

type R = () => number;
const pick = <T>(r: R, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const chance = (r: R, p: number) => r() < p;

// Whole paragraphs that the look-ahead cares about: marker lines and lines that read as items.
const LINES = [LIST_START, LIST_START, LIST_END, LIST_END, '- x', '-', '1. x', '1.', '2. x', '3. y', '    - x', '    1. x', '        - x', 'words', ' ', '~~a~~', '<u>b</u>', '#', ''];

function paragraph(r: R): JSONContent {
  if (chance(r, 0.15)) return { type: 'paragraph' };
  const text = pick(r, LINES);
  if (!text) return { type: 'paragraph' };
  const marks = chance(r, 0.15) ? [{ type: pick(r, ['bold', 'strike', 'underline']) }] : undefined;
  return { type: 'paragraph', content: [marks ? { type: 'text', text, marks } : { type: 'text', text }] };
}

function picture(r: R): JSONContent {
  return { type: 'picture', attrs: { id: 'abcdefghij12', ext: pick(r, ['jpg', 'png']), description: 'd', caption: null, line: null } };
}

function list(r: R, depth: number): JSONContent {
  const items = Array.from({ length: 1 + Math.floor(r() * 3) }, (): JSONContent => {
    const content: JSONContent[] = [paragraph(r)];
    if (depth < 3 && chance(r, 0.3)) content.push(list(r, depth + 1));
    return { type: 'listItem', content };
  });
  return { type: pick(r, ['bulletList', 'orderedList']), content: items };
}

function randomDoc(r: R): JSONContent {
  const content = Array.from({ length: Math.floor(r() * 12) }, () => {
    const x = r();
    return x < 0.1 ? picture(r) : x < 0.4 ? list(r, 0) : paragraph(r);
  });
  return { type: 'doc', content };
}

describe(`docToMd against the writer from before the linear look-ahead (${RUNS} runs, seed ${SEED})`, () => {
  it('writes every document byte for byte as before', () => {
    const r = prng(SEED);
    for (let run = 0; run < RUNS; run++) {
      const doc = randomDoc(r);
      const want = before.docToMd(doc);
      const got = docToMd(doc);
      if (got !== want) console.error(`failed at MD_SEED=${SEED}, run ${run}:\n${JSON.stringify(doc)}`);
      expect(got).toBe(want);
    }
  });
});

describe('docToMd looks at each line a bounded number of times', () => {
  const visitsFor = (doc: JSONContent) => {
    writerLineVisits.count = 0;
    docToMd(doc);
    return writerLineVisits.count;
  };
  const N = 20000;
  const para = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] });

  it('20,000 plain paragraphs', () => {
    const doc = { type: 'doc', content: Array.from({ length: N }, (_, i) => para(`Paragraph ${i}.`)) };
    expect(visitsFor(doc)).toBeLessThanOrEqual(3 * N);
  });

  it('20,000 blocks of lists, marker paragraphs and empty paragraphs', () => {
    const r = prng(SEED);
    const content: JSONContent[] = [];
    while (content.length < N) content.push(chance(r, 0.3) ? list(r, 0) : paragraph(r));
    const lines = docToMd({ type: 'doc', content }).split('\n\n').length;
    expect(visitsFor({ type: 'doc', content })).toBeLessThanOrEqual(3 * (N + lines));
  });
});
