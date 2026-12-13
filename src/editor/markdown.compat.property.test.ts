// Compatibility of the stored form with the converter deployed before text formatting (design
// "Compatibility, as properties"), over seeded random documents. MD_RUNS runs more, MD_SEED picks
// another seed; a failure prints the seed, the run and the whole input.
import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { docToMd, LIST_END, LIST_START, mdToDoc } from './markdown';
import * as old from './testing/markdownBeforeFormatting';
import { pictureText } from '../project/pictures';

const RUNS = Number(process.env.MD_RUNS ?? 3000);
const SEED = Number(process.env.MD_SEED ?? 20261212);

/** mulberry32: a small seeded generator (as src/export/book.property.test.ts). */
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

// Weighted towards trouble: list prefixes, indents, markers of every kind, escapes.
const TROUBLE = ['~~word~~', '<u>word</u>', '- ', '1. ', '2. ', '10. ', '    ', '~~', '~', '<u>', '</u>', '<', '<!-- list -->', '<!-- end list -->', '*', '_', '\\', '#', '![', '\u2028', '\u2029'];
const PLAIN = [' ', ' ', '\t', 'a', 'b', 'x', 'word', 'é', '日', '-', '.', '1'];

function piece(r: R, plainOnly: boolean): string {
  const pool = chance(r, 0.45) ? TROUBLE : PLAIN;
  const s = pick(r, pool);
  return plainOnly ? s.replace(/[~<]/g, '') : s;
}

function text(r: R, plainOnly: boolean, max = 5): string {
  return Array.from({ length: 1 + Math.floor(r() * max) }, () => piece(r, plainOnly)).join('');
}

const ID = 'abcdefghij12';
const ID2 = 'zzzzzzzzzzz9';

function picture(r: R, plainOnly: boolean): JSONContent {
  return {
    type: 'picture',
    attrs: { id: pick(r, [ID, ID2]), ext: pick(r, ['jpg', 'png']), description: text(r, plainOnly, 3), caption: chance(r, 0.4) ? text(r, plainOnly, 3) : null, line: null },
  };
}

function paragraph(r: R, markTypes: readonly string[], plainOnly: boolean): JSONContent {
  const content = Array.from({ length: 1 + Math.floor(r() * 4) }, (): JSONContent => {
    const marks = markTypes.filter(() => chance(r, 0.3)).map((type) => ({ type }));
    const node: JSONContent = { type: 'text', text: text(r, plainOnly, 4) };
    return marks.length ? { ...node, marks } : node;
  });
  return { type: 'paragraph', content };
}

/** A paragraph with some text that is not blank, so that it is written as a block of its own. */
function solidParagraph(r: R, markTypes: readonly string[], plainOnly: boolean): JSONContent {
  const para = paragraph(r, markTypes, plainOnly);
  const all = (para.content ?? []).map((n) => n.text).join('');
  return /\S/.test(all) ? para : { ...para, content: [...(para.content ?? []), { type: 'text', text: 'z' }] };
}

const OLD_MARKS = ['bold', 'italic'] as const;
const NEW_MARKS = ['bold', 'italic', 'strike', 'underline'] as const;

function randomOldDoc(r: R): JSONContent {
  const content = Array.from({ length: Math.floor(r() * 7) }, () => (chance(r, 0.2) ? picture(r, false) : solidParagraph(r, OLD_MARKS, false)));
  return { type: 'doc', content };
}

function list(r: R, depth: number, plainOnly: boolean, kind = pick(r, ['bulletList', 'orderedList'])): JSONContent {
  const items = Array.from({ length: 1 + Math.floor(r() * 3) }, (): JSONContent => {
    const para = chance(r, 0.15) ? { type: 'paragraph' } : paragraph(r, NEW_MARKS, plainOnly);
    const lists: JSONContent[] = [];
    if (depth < 2 && chance(r, 0.35)) {
      const first = pick(r, ['bulletList', 'orderedList']);
      lists.push(list(r, depth + 1, plainOnly, first));
      // A second list in one item is always of the other kind. Two of a kind inside one item would read
      // back as one, so the editor never holds them there: it joins them after every change (`ListShape`,
      // src/editor/lists.ts). At the top level each list has its own marker line, and they stay apart.
      if (chance(r, 0.2)) lists.push(list(r, depth + 1, plainOnly, first === 'bulletList' ? 'orderedList' : 'bulletList'));
    }
    return { type: 'listItem', content: [para, ...lists] };
  });
  return { type: kind, content: items };
}

/** A paragraph that is exactly a marker line, or a dash or number line that would read as an item. */
function markerParagraph(r: R, markers: readonly string[]): JSONContent {
  return { type: 'paragraph', content: [{ type: 'text', text: pick(r, [...markers, '- x', '1. x', '2. x', '    - x']) }] };
}

function randomNewDoc(r: R, plainOnly: boolean): JSONContent {
  // The list marker lines as whole paragraphs, often next to lists. Without `~` and `<` (plainOnly) there are none.
  const markers = plainOnly ? [] : [LIST_START, LIST_END, LIST_END];
  const content = Array.from({ length: Math.floor(r() * 7) }, () => {
    const x = r();
    return x < 0.15 ? picture(r, plainOnly) : x < 0.45 ? list(r, 0, plainOnly) : x < 0.65 ? markerParagraph(r, markers) : solidParagraph(r, NEW_MARKS, plainOnly);
  });
  return { type: 'doc', content };
}

/** Item lines of a list that is mostly well formed: levels and numbers drift now and then. */
function listLines(r: R): string[] {
  const lines = [chance(r, 0.9) ? '<!-- list -->' : '<!-- end list -->'];
  const counts: number[] = [];
  let level = 0;
  for (let n = 1 + Math.floor(r() * 6); n > 0; n--) {
    level = Math.max(0, Math.min(level + pick(r, [-2, -1, 0, 0, 1, 1]), 2, counts.length));
    counts.length = level + 1;
    counts[level] = (counts[level] ?? 0) + 1;
    const ordered = chance(r, 0.4);
    const number = chance(r, 0.9) ? counts[level]! : pick(r, [0, 1, 3, 10]);
    const marker = ordered ? `${number}.` : pick(r, ['-', '-', '-', '*']);
    const indent = chance(r, 0.95) ? '    '.repeat(level) : pick(r, ['  ', '\t', '     ']);
    lines.push(indent + marker + (chance(r, 0.15) ? pick(r, ['', ' ']) : ` ${text(r, false)}`));
    if (chance(r, 0.1)) lines.push('<!-- end list -->');
  }
  return lines;
}

function randomText(r: R): string {
  const lines: string[] = [];
  for (let n = 1 + Math.floor(r() * 6); n > 0; n--) {
    if (chance(r, 0.35)) lines.push(...listLines(r));
    else if (chance(r, 0.15)) lines.push(pick(r, ['<!-- list -->', '<!-- end list -->']));
    else {
      const prefix = chance(r, 0.4) ? '    '.repeat(Math.floor(r() * 3)) + pick(r, ['- ', '-', '1. ', '1.', '2. ', '3. ']) : '';
      lines.push(prefix + (chance(r, 0.1) ? '' : text(r, false)));
    }
  }
  return lines.map((l, i) => (i === 0 ? l : (chance(r, 0.85) ? '\n\n' : '\n') + l)).join('');
}

/** Every character's text and marks, and the shape around it; edge spaces of marked runs unmarked, as the writer does. */
function shape(node: JSONContent): unknown {
  if (node.type === 'picture') {
    const a = node.attrs ?? {};
    // A description and caption are stored as one trimmed line (src/project/pictures.ts).
    return ['picture', a.id, a.ext, pictureText(String(a.description ?? '')), pictureText(String(a.caption ?? ''))];
  }
  if (node.type === 'paragraph') {
    const chars: string[] = [];
    for (const n of node.content ?? []) {
      const text = (n.text ?? '').replace(/\r\n|\r|\n/g, ' ');
      const marks = (n.marks ?? []).map((m) => m.type).sort().join('+');
      const [, lead, core, trail] = /^([ \t]*)([\s\S]*?)([ \t]*)$/.exec(text)!;
      const add = (s: string, m: string) => [...s].forEach((c) => chars.push(`${c}${m ? `|${m}` : ''}`));
      if (core) {
        add(lead!, '');
        add(core, marks);
        add(trail!, '');
      } else add(text, '');
    }
    // A paragraph of spaces is written as an empty one.
    return chars.every((c) => /^[ \t]$/.test(c)) ? ['p'] : ['p', ...chars];
  }
  return [node.type, ...(node.content ?? []).map(shape)];
}

function forEachRun(name: string, body: (r: R, run: number, show: (input: unknown) => void) => void) {
  const r = prng(SEED);
  let input: unknown = null;
  for (let run = 0; run < RUNS; run++) {
    try {
      body(r, run, (x) => (input = x));
    } catch (e) {
      console.error(`${name}: failed at MD_SEED=${SEED}, run ${run}; input:\n${JSON.stringify(input, null, 2)}`);
      throw e;
    }
  }
}

describe(`stored text against the converter from before text formatting (${RUNS} runs, seed ${SEED})`, () => {
  it('every body today’s converter can write is read and written back byte for byte', () => {
    let kept = 0;
    const skipped: string[] = [];
    forEachRun('old bodies', (r, _run, show) => {
      for (const md of [old.docToMd(randomOldDoc(r)), old.docToMd(old.mdToDoc(randomText(r)))]) {
        show(md);
        // Only what the old converter itself keeps is a body it could have left in a book.
        if (old.docToMd(old.mdToDoc(md)) !== md) {
          skipped.push(md);
          continue;
        }
        kept++;
        expect(docToMd(mdToDoc(md))).toBe(md);
      }
    });
    // Every body is written by today's converter, so it keeps them all: 0 skipped in 6000 at the
    // default seed and in 40000 at seeds 1, 2, 77 and 4242. A skip would hide a body untested.
    expect(skipped.length, JSON.stringify(skipped.slice(0, 5))).toBeLessThanOrEqual(Math.floor((kept + skipped.length) / 1000));
  });

  it('today’s converter keeps what the new one writes, byte for byte', () => {
    forEachRun('new bodies in the old converter', (r, _run, show) => {
      const d = randomNewDoc(r, true);
      show(d);
      const md = docToMd(d);
      show({ doc: d, md });
      expect(old.docToMd(old.mdToDoc(md))).toBe(md);
    });
  });

  it('a new document comes back from its Markdown, and writing is stable', () => {
    forEachRun('new documents', (r, _run, show) => {
      const d = randomNewDoc(r, chance(r, 0.3));
      show(d);
      const md = docToMd(d);
      show({ doc: d, md });
      const back = mdToDoc(md);
      expect(docToMd(back)).toBe(md);
      const want = (d.content ?? []).length ? shape(d) : shape({ type: 'doc', content: [{ type: 'paragraph' }] });
      expect(shape(back)).toEqual(want);
    });
  });
});
