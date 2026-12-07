import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { buildMarkdown, guardBody } from './markdown';
import { buildManuscript, type ManuscriptInput } from './manuscript';
import { buildDocx, xmlSafe } from './docx';
import { markdownToBlocks } from '../io/importMarkdown';
import { splitManuscript } from '../io/splitManuscript';
import { mdToDoc } from '../editor/markdown';
import { createManifest } from '../project/manifest';
import type { BinderNode, FolderLevel, PageKind, SceneMeta } from '../project/types';

const meta = (id: string, title = ''): SceneMeta => ({
  id,
  title,
  synopsis: `synopsis of ${id}`,
  status: 'first-draft',
  pov: '',
  place: '',
  wordTarget: null,
  updated: '2026-12-07T00:00:00.000Z',
  facts: [],
  factsEdited: [],
});
const scene = (id: string): BinderNode => ({ id, type: 'scene' });
const folder = (id: string, title: string, children: BinderNode[], level: FolderLevel | undefined = 'chapter'): BinderNode =>
  level ? { id, type: 'folder', title, level, children } : { id, type: 'folder', title, children };

function book(binder: BinderNode[], bodies: Record<string, string>, opts: { titles?: Record<string, string>; pages?: Record<string, PageKind> } = {}): ManuscriptInput {
  const ids = Object.keys(bodies);
  return {
    manifest: { ...createManifest('The Salt Road', 'novel'), binder },
    index: ids.map((id) => ({ id, page: opts.pages?.[id] ?? 'text' })),
    scenes: ids.map((id) => ({ meta: meta(id, opts.titles?.[id] ?? `Title ${id}`), body: bodies[id]! })),
  };
}

const md = (input: ManuscriptInput, sceneTitles = false, extra: { chapterId?: string } = {}) =>
  buildMarkdown(buildManuscript(input, { sceneTitles, titleBlock: false, ...extra }), input.scenes);

describe('buildMarkdown (D7)', () => {
  it('# / ## / ### for folders by depth, *** between scenes, a blank line between blocks, one final newline, no title, no front matter', () => {
    const input = book(
      [
        folder('c1', 'The Crossing', [scene('a'), scene('b')]),
        folder('c2', 'Untitled chapter', [folder('s1', 'At the Ford', [scene('c')], 'section'), folder('s2', 'Deeper', [folder('x', 'Deepest', [scene('d')], undefined)], 'section')]),
      ],
      { a: 'The river *dropped*.', b: 'Nobody spoke.\n\nThen **Mara** did.', c: 'Cold.', d: 'Dark.' },
    );
    expect(md(input)).toBe(
      '# The Crossing\n\nThe river *dropped*.\n\n***\n\nNobody spoke.\n\nThen **Mara** did.\n\n# Chapter 2\n\n## At the Ford\n\nCold.\n\n## Deeper\n\n### Deepest\n\nDark.\n',
    );
  });

  it('the title block and author are never printed, even when the model has them', () => {
    const input = book([scene('a')], { a: 'A.' });
    expect(buildMarkdown(buildManuscript(input, { sceneTitles: false, author: 'A. Writer' }), input.scenes)).toBe('A.\n');
  });

  it('scene titles one level below their folder, ## at the top of the binder, escaped like the editor escapes', () => {
    const input = book(
      [scene('top'), folder('c1', '*Stars* & #1', [scene('a'), scene('b')]), folder('c2', 'Two', [folder('s', 'S', [scene('c')], 'section')])],
      { top: 'P.', a: 'A.', b: 'B.', c: 'C.' },
      { titles: { top: 'Before', a: '#hash_tag', b: '', c: 'Deep' } },
    );
    expect(md(input, true)).toBe('## Before\n\nP.\n\n# \\*Stars\\* & #1\n\n## \\#hash\\_tag\n\nA.\n\n***\n\nB.\n\n# Two\n\n## S\n\n### Deep\n\nC.\n');
  });

  it('the scene text is printed exactly as stored: no re-escaping, re-wrapping or normalising', () => {
    const body = 'She _ran_ and __shouted__,\nthen  stopped.   \n\n\n  Two\tspaces, a lone * star, a \\* kept escape, “curly” — and 🇸🇪.\n\n- not a list to the editor\n> nor a quote';
    const input = book([folder('c', 'One', [scene('a')])], { a: body });
    expect(md(input)).toBe(`# One\n\n${body}\n`);
  });

  it('a stored line that would read as a heading or a break gets backslashes, so it reads as text', () => {
    expect(guardBody('# Not a chapter\nok\n  ## nor this\n***\n* * *\n---\n___\n===\nC# is fine\n\\# kept\n****')).toBe(
      '\\# Not a chapter\nok\n  \\## nor this\n\\*\\*\\*\n\\* \\* \\*\n\\---\n\\_\\_\\_\n\\===\nC# is fine\n\\# kept\n\\*\\*\\*\\*',
    );
    expect(guardBody('#x\r\n---\r\nend')).toBe('\\#x\r\n\\---\r\nend');
    expect(guardBody('**bold**\n--\n-- dash')).toBe('**bold**\n--\n-- dash');
    // the editor reads the guarded text as the same words
    for (const body of ['# Not a chapter', '***', '* * *', '---', '===', '__ _', 'a ***b\n***\nc*** d']) expect(mdToDoc(guardBody(body))).toEqual(mdToDoc(body));
  });

  it('a body line "# x" does not come back as a chapter when the file is imported again', () => {
    const input = book([folder('c', 'One', [scene('a')])], { a: 'Before.\n\n# Not a chapter\n\n***\n\nAfter.' });
    const chapters = splitManuscript(markdownToBlocks(md(input)));
    expect(chapters.map((c) => c.title)).toEqual(['One']);
    expect(chapters[0]!.scenes).toHaveLength(1);
  });

  it('empty and blank scenes give nothing; a book with no text gives an empty string', () => {
    const input = book([folder('c', 'One', [scene('a'), scene('e'), scene('b')])], { a: 'A.', e: '  \n\n', b: 'B.' });
    expect(md(input)).toBe('# One\n\nA.\n\n***\n\nB.\n');
    expect(buildMarkdown([], [])).toBe('');
  });

  it('a body ending in newlines is kept as is and not followed by extra blank lines', () => {
    const input = book([scene('a'), scene('b')], { a: 'A.\n', b: 'B.\n\n' });
    expect(md(input)).toBe('A.\n\n***\n\nB.\n\n');
  });

  it('one chapter: that folder only', () => {
    const input = book([folder('c1', 'One', [scene('a')]), folder('c2', 'Two', [scene('b')])], { a: 'A.', b: 'B.' });
    expect(md(input, false, { chapterId: 'c2' })).toBe('# Two\n\nB.\n');
  });

  it('round trip through the step-1 importer: same chapters, scenes and text (scene titles on and off)', () => {
    const input = book(
      [folder('c1', 'The Crossing', [scene('a'), scene('b')]), folder('c2', 'The *Far* Bank', [scene('c')])],
      { a: 'The river *dropped*.\n\nIt was **cold**.', b: 'Nobody spoke.', c: 'Dawn & dusk < noon.' },
      { titles: { a: 'Dawn', b: 'Ford', c: 'Bank' } },
    );
    for (const sceneTitles of [false, true]) {
      const chapters = splitManuscript(markdownToBlocks(md(input, sceneTitles)));
      expect(chapters.map((c) => c.title)).toEqual(['The Crossing', 'The *Far* Bank']);
      expect(chapters.map((c) => c.scenes.map((s) => s.body))).toEqual([['The river *dropped*.\n\nIt was **cold**.', 'Nobody spoke.'], ['Dawn & dusk < noon.']]);
      if (sceneTitles) expect(chapters.flatMap((c) => c.scenes.map((s) => s.title))).toEqual(['Dawn', 'Ford', 'Bank']);
    }
  });
});

// ---- property: the writer's words exactly, and the same scenes as the Word export ----

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const PIECES = [
  'word', 'naïve', '日本語', 'مرحبا', '😀', '🇸🇪', '“q”', "it's", ' ', '  ', '\t', '&', '<', '*', '**', '_', '__', '\\', '\\*', '#', '# ', '## ',
  '***', '* * *', '---', '===', '- ', '> ', '1. ', '\r\n', '\n', '\n\n', '\n \n', '—', 'a_b', 'end.',
];
const pick = <T,>(next: () => number, xs: readonly T[]) => xs[Math.floor(next() * xs.length)]!;
const randomBody = (next: () => number) => Array.from({ length: Math.floor(next() * 30) }, () => pick(next, PIECES)).join('');

function randomBinder(next: () => number, bodies: Record<string, string>, pages: Record<string, PageKind>, depth = 1): BinderNode[] {
  const nodes: BinderNode[] = [];
  const n = 1 + Math.floor(next() * 3);
  for (let i = 0; i < n; i++) {
    const id = `n${Object.keys(bodies).length}x${depth}x${i}x${Math.floor(next() * 1e6)}`;
    if (depth < 4 && next() < 0.35) {
      nodes.push(folder(id, next() < 0.3 ? 'Untitled chapter' : `F ${pick(next, PIECES)}`, randomBinder(next, bodies, pages, depth + 1), depth === 1 ? 'chapter' : 'section'));
    } else {
      bodies[id] = randomBody(next);
      if (next() < 0.1) pages[id] = 'note';
      nodes.push(scene(id));
    }
  }
  return nodes;
}

/** The text of the Word document's body paragraphs. */
function docxText(bytes: Uint8Array): string[] {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const doc = new DOMParser().parseFromString(strFromU8(unzipSync(bytes)['word/document.xml']!), 'application/xml');
  return Array.from(doc.getElementsByTagNameNS(W, 'p'))
    .filter((p) => ['Normal', 'FirstParagraph'].includes(p.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttributeNS(W, 'val') ?? ''))
    .map((p) => Array.from(p.getElementsByTagNameNS(W, 'r')).map((r) => Array.from(r.childNodes).map((c) => ((c as Element).localName === 'tab' ? '\t' : (c as Element).localName === 't' ? c.textContent : '')).join('')).join(''));
}

const shown = (body: string) => (mdToDoc(body).content ?? []).map((p) => (p.content ?? []).map((n) => n.text ?? '').join('')).filter((t) => !/^[ \t]*$/.test(t));
/** Whether guardBody's only change to `body` is one backslash in front of lines that would read as a heading or a break. */
function onlyGuarded(body: string, guarded: string): boolean {
  const a = body.split(/(\r\n|\r|\n)/);
  const b = guarded.split(/(\r\n|\r|\n)/);
  if (a.length !== b.length) return false;
  return a.every((line, i) => {
    if (line === b[i]) return true;
    const [, ws, rest] = /^([ \t]*)(.*)$/s.exec(line)!;
    if (/^([*_])([ \t]*\1){2,}[ \t]*$/.test(rest!)) return b[i] === line.replace(/[*_]/g, '\\$&');
    const structural = /^#/.test(rest!) || /^([-=])([ \t]*\1){2,}[ \t]*$/.test(rest!);
    return structural && b[i] === `${ws}\\${rest}`;
  });
}

describe('the writer’s words exactly (property, 300 random books)', () => {
  it('every printed scene body equals the stored body byte for byte, apart from the guard backslash; nothing else is between them but headings, breaks and blank lines; Word holds the same scenes in the same order', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const next = rng(seed);
      const bodies: Record<string, string> = {};
      const pages: Record<string, PageKind> = {};
      const binder = randomBinder(next, bodies, pages);
      const input = book(binder, bodies, { pages });
      const sceneTitles = next() < 0.5;
      const blocks = buildManuscript(input, { sceneTitles, titleBlock: false });
      const out = buildMarkdown(blocks, input.scenes);

      // the scenes printed: those Word prints, in the same order
      const order = blocks.flatMap((b, i) => (b.kind === 'para' && b.scene !== (blocks[i - 1] as { scene?: string } | undefined)?.scene ? [b.scene!] : []));
      expect(new Set(order).size, `seed ${seed}`).toBe(order.length);

      let rest = out;
      let at = 0;
      for (const id of order) {
        const guarded = guardBody(bodies[id]!);
        expect(onlyGuarded(bodies[id]!, guarded), `seed ${seed} ${id}`).toBe(true);
        const found = out.indexOf(guarded, at);
        expect(found, `seed ${seed} ${id}`).toBeGreaterThanOrEqual(at);
        rest = rest.replace(guarded, '\u0000');
        at = found + guarded.length;
      }
      for (const line of rest.split('\n')) expect(line, `seed ${seed}`).toMatch(/^(\u0000|#{1,3} .*|\*\*\*|)+$/);

      // Word: same scenes, same paragraphs, same order
      const word = docxText(buildDocx(blocks, { paper: 'a4', title: 'x' }));
      expect(word, `seed ${seed}`).toEqual(order.flatMap((id) => shown(bodies[id]!)).map(xmlSafe));
      // and Markdown read back by the editor's parser gives the same paragraphs
      expect(order.flatMap((id) => shown(guardBody(bodies[id]!))), `seed ${seed}`).toEqual(order.flatMap((id) => shown(bodies[id]!)));
    }
  });
});

describe('a large book', () => {
  it('builds 300,000 words of Markdown quickly', () => {
    const bodies: Record<string, string> = {};
    const binder: BinderNode[] = [];
    for (let c = 0; c < 60; c++) {
      const kids: BinderNode[] = [];
      for (let s = 0; s < 10; s++) {
        const id = `c${c}s${s}`;
        bodies[id] = Array.from({ length: 10 }, () => 'The river dropped and *nobody* spoke for a long while. '.repeat(5)).join('\n\n');
        kids.push(scene(id));
      }
      binder.push(folder(`c${c}`, `Chapter ${c}`, kids));
    }
    const input = book(binder, bodies);
    const t = performance.now();
    const out = md(input);
    const ms = performance.now() - t;
    expect(out.length).toBeGreaterThan(1_500_000);
    expect(ms).toBeLessThan(2000);
  });
});
