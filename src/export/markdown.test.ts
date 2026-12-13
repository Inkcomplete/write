import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { buildMarkdown, buildMarkdownZip, guardBody } from './markdown';
import { writePictureLine } from '../project/pictures';
import { buildManuscript, type ManuscriptInput } from './manuscript';
import { buildDocx, xmlSafe } from './docx';
import { markdownToBlocks } from '../io/importMarkdown';
import { splitManuscript } from '../io/splitManuscript';
import { docToMd, mdToBlocks, mdToDoc } from '../editor/markdown';
import { Marked } from 'marked';
import type { JSONContent } from '@tiptap/core';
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

  it('chapter and scene titles are escaped as scene text is, so a reader shows them and the importer reads them back as written', () => {
    const input = book([folder('c1', '<Interlude>', [scene('a')]), folder('c2', 'A [note] | `x` ~ &amp; end', [scene('b')])], { a: 'A.', b: 'B.' }, {
      titles: { a: '<Dawn>', b: 'Ford' },
    });
    const out = md(input, true);
    expect(out).toBe('# \\<Interlude>\n\n## \\<Dawn>\n\nA.\n\n# A \\[note] \\| \\`x\\` \\~ \\&amp; end\n\n## Ford\n\nB.\n');
    const html = new Marked({ gfm: true }).parse(out, { async: false }) as string;
    expect(html).toContain('<h1>&lt;Interlude&gt;</h1>');
    expect(html).toContain('<h2>&lt;Dawn&gt;</h2>');
    const chapters = splitManuscript(markdownToBlocks(out));
    expect(chapters.map((c) => c.title)).toEqual(['<Interlude>', 'A [note] | `x` ~ &amp; end']);
    expect(chapters.map((c) => c.scenes[0]!.title)).toEqual(['<Dawn>', 'Ford']);
  });

  it('the scene text is printed as stored: no re-escaping of what the editor wrote, no re-wrapping or normalising', () => {
    const body = 'She _ran_ and __shouted__,\nthen  stopped.\n\n\n  Two\tspaces, a lone * star, a \\* kept escape, “curly” — and 🇸🇪.';
    const input = book([folder('c', 'One', [scene('a')])], { a: body });
    expect(md(input)).toBe(`# One\n\n${body}\n`);
    // Only the line ends' white space goes (the editor drops it; two spaces are a line break to a reader).
    expect(md(book([scene('a')], { a: 'then  stopped.   \nNext.\t' }))).toBe('then  stopped.\nNext.\n');
  });

  it('a stored line that would read as a heading or a break gets backslashes, so it reads as text', () => {
    expect(guardBody('# Not a chapter\nok\n  ## nor this\n***\n* * *\n---\n___\n===\nC# is fine\n\\# kept\n****')).toBe(
      '\\# Not a chapter\nok\n  \\## nor this\n\\*\\*\\*\n\\* * *\n\\---\n\\_\\_\\_\n\\===\nC# is fine\n\\# kept\n\\*\\*\\*\\*',
    );
    expect(guardBody('#x\r\n---\r\nend')).toBe('\\#x\r\n\\---\r\nend');
    // `--` alone under a line is a heading underline to a reader; `-- dash` is text to both.
    expect(guardBody('**bold**\n--\n-- dash')).toBe('**bold**\n\\--\n-- dash');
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
      expect(chapters.map((c) => c.scenes.map((s) => s.body))).toEqual([['The river *dropped*.\n\nIt was **cold**.', 'Nobody spoke.'], ['Dawn & dusk \\< noon.']]);
      // `\<` is `<` to the editor: the same words.
      expect(mdToDoc(chapters[1]!.scenes[0]!.body)).toEqual(mdToDoc('Dawn & dusk < noon.'));
      if (sceneTitles) expect(chapters.flatMap((c) => c.scenes.map((s) => s.title))).toEqual(['Dawn', 'Ford', 'Bank']);
    }
  });
});

// ---- lists, strike-through and underline (plan 2026-12-12-text-formatting, Task 5) ----

/** The HTML a GFM reader (marked) makes of `markdown`, without line ends between tags. */
const readerHtml = (markdown: string) => (new Marked({ gfm: true }).parse(markdown, { async: false }) as string).replace(/>\n+</g, '><').trim();

describe('lists, strike-through and underline in the Markdown file', () => {
  const S = 'Intro.\n\n<!-- list -->\n\n1. one ~~two~~\n\n    - <u>three</u>\n\n2. four\n\nAfter.';

  it('writes real lists tight, without marker lines, and leaves live markers unescaped', () => {
    const out = md(book([scene('a')], { a: S }));
    expect(out).toBe('Intro.\n\n1. one ~~two~~\n    - <u>three</u>\n2. four\n\nAfter.\n');
    expect(readerHtml(out)).toBe('<p>Intro.</p><ol><li>one <del>two</del><ul><li><u>three</u></li></ul></li><li>four</li></ol><p>After.</p>');
  });

  it('still escapes literal markers and a dash paragraph', () => {
    expect(md(book([scene('a')], { a: 'a ~ b <i> ~~ c\n\n- d' }))).toBe('a \\~ b \\<i> \\~\\~ c\n\n\\- d\n');
    // Literal tildes the editor stored escaped stay escaped; a lone marker line is text.
    expect(guardBody('\\~\\~x\\~\\~ and ~~y~~\n\n<!-- list -->\n\nNot an item.')).toBe('\\~\\~x\\~\\~ and ~~y~~\n\n\\<!-- list -->\n\nNot an item.');
    expect(readerHtml(guardBody('\\~\\~x\\~\\~ and ~~y~~'))).toBe('<p>~~x~~ and <del>y</del></p>');
  });

  it('strike-through and underline across the lines of one paragraph', () => {
    const body = 'one ~~two\nthree~~ <u>four\nfive</u> ~ six';
    expect(guardBody(body)).toBe('one ~~two\nthree~~ <u>four\nfive</u> \\~ six');
    expect(readerHtml(guardBody(body))).toBe('<p>one <del>two\nthree</del> <u>four\nfive</u> ~ six</p>');
  });

  it('a strike a GFM reader would not see (punctuation inside, a letter outside) is written as <s>', () => {
    const body = 'a~~"b"~~ and ~~c~~ and <u>"d"</u>';
    expect(guardBody(body)).toBe('a<s>"b"</s> and ~~c~~ and <u>"d"</u>');
    expect(readerHtml(guardBody(body))).toBe('<p>a<s>&quot;b&quot;</s> and <del>c</del> and <u>&quot;d&quot;</u></p>');
    // The app's own importer reads it back as the editor's strike-through.
    const back = splitManuscript(markdownToBlocks(md(book([folder('c', 'One', [scene('a')])], { a: body }))))[0]!.scenes[0]!.body;
    expect(mdToDoc(back)).toEqual(mdToDoc(body));
    expect(markdownToBlocks('x \\<s>y</s> <s> z</s>')[0]).toEqual({ kind: 'p', text: 'x \\<s>y</s> <s> z</s>' });
  });

  it('two lists that meet stay two lists, the second numbered from 1, with the end marker between them', () => {
    const body = '<!-- list -->\n\n1. a\n\n2. b\n\n<!-- list -->\n\n1. c\n\n<!-- list -->\n\n- d\n\n<!-- list -->\n\n- e';
    const out = guardBody(body);
    expect(out).toBe('1. a\n2. b\n\n<!-- end list -->\n\n1. c\n\n- d\n\n<!-- end list -->\n\n- e');
    expect(readerHtml(out)).toBe('<ol><li>a</li><li>b</li></ol><!-- end list --><ol><li>c</li></ol><ul><li>d</li></ul><!-- end list --><ul><li>e</li></ul>');
  });

  it('an item’s text is guarded as a line is: no item text reads as a list, heading, code or break inside the item', () => {
    const body = '<!-- list -->\n\n- - not nested\n\n-      five spaces\n\n- # not a heading\n\n- 1986. That year\n\n- a [b] | `c` & <d> trailing\\\n\n-\n\n    1. ***\n\n- end  ';
    const out = guardBody(body);
    expect(out).toBe('- \\- not nested\n- five spaces\n- \\# not a heading\n- 1986\\. That year\n- a \\[b] \\| \\`c\\` & \\<d> trailing\\\\\n- &nbsp;\n    1. \\*\\*\\*\n- end');
    expect(readerHtml(out)).toBe(
      '<ul><li>- not nested</li><li>five spaces</li><li># not a heading</li><li>1986. That year</li><li>a [b] | `c` &amp; &lt;d&gt; trailing\\</li><li>&nbsp;<ol><li>***</li></ol></li><li>end</li></ul>',
    );
  });

  it('an item holding U+2028 or U+2029 keeps its text', () => {
    expect(guardBody('<!-- list -->\n\n- alpha\u2028beta\n\n- gamma\u2029delta')).toBe('- alpha\u2028beta\n- gamma\u2029delta');
  });

  it('two lists of one kind with a paragraph of only U+2029 between them stay two in a reader', () => {
    const out = guardBody('<!-- list -->\n\n- a\n\n\u2029\n\n<!-- list -->\n\n- b');
    expect(out).toBe('- a\n\n\u2029\n\n<!-- end list -->\n\n- b');
    expect(readerHtml(out)).toBe('<ul><li>a</li></ul><p>\u2029</p><!-- end list --><ul><li>b</li></ul>');
  });

  it('an item of only U+2029 is not blank to a reader: &nbsp; goes before it', () => {
    const out = guardBody('<!-- list -->\n\n- a\n\n    - \u2029\n\n- b');
    expect(out).toBe('- a\n    - &nbsp;\u2029\n- b');
    expect(readerHtml(out)).toMatch(/^<ul><li>a<ul><li>&nbsp;<\/li><\/ul>\s*<\/li><li>b<\/li><\/ul>$/u);
  });

  it('a list item numbered 10 or more keeps its sub-list under it in a reader', () => {
    const items = Array.from({ length: 10 }, (_, i) => `${i + 1}. n${i + 1}`).join('\n\n');
    const body = `<!-- list -->\n\n${items}\n\n    - under ten`;
    const out = guardBody(body);
    expect(out.endsWith('\n10. n10\n    - under ten')).toBe(true);
    expect(readerHtml(out)).toContain('<li>n10<ul><li>under ten</li></ul></li></ol>');
    const hundred = `<!-- list -->\n\n${Array.from({ length: 100 }, (_, i) => `${i + 1}. n${i + 1}`).join('\n\n')}\n\n    - under a hundred`;
    expect(guardBody(hundred).endsWith('\n100. n100\n     - under a hundred')).toBe(true);
    expect(readerHtml(guardBody(hundred))).toContain('<li>n100<ul><li>under a hundred</li></ul></li></ol>');
  });

  it('a paragraph after a list does not join the last item, whatever its indent', () => {
    const out = guardBody('<!-- list -->\n\n- a\n\n  After.\n  more\n\n   And more.');
    expect(out).toBe('- a\n\nAfter.\n  more\n\n   And more.');
    expect(readerHtml(out)).toMatch(/^<ul><li>a<\/li><\/ul><p>After.\n\s*more<\/p><p>\s*And more.<\/p>$/);
  });

  it('a list with its end marker, a dash paragraph after it and CRLF line ends', () => {
    const body = 'x\r\n\r\n<!-- list -->\r\n\r\n- a\r\n\r\n<!-- end list -->\r\n\r\n- b';
    const out = guardBody(body);
    expect(out).toBe('x\r\n\r\n- a\r\n\r\n\\- b');
    expect(readerHtml(out)).toBe('<p>x</p><ul><li>a</li></ul><p>- b</p>');
  });

  it('a picture after a list, and the words of every item, in a reader', () => {
    const body = `<!-- list -->\n\n- a\n\n    - b\n\n        - c\n\n${writePictureLine({ id: 'abcdefghijkl', ext: 'jpg', description: 'A heron' })}`;
    const out = guardBody(body);
    expect(out).toBe('- a\n    - b\n        - c\n\n![A heron](images/abcdefghijkl.jpg)');
    expect(readerHtml(out)).toBe('<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li></ul><p><img src="images/abcdefghijkl.jpg" alt="A heron"></p>');
  });
});

describe('lists in a Markdown reader (property, 300 random bodies; MD_LIST_RUNS for more)', () => {
  /** The texts a reader shows: each paragraph, and each list item without its sub-lists, in order. */
  function readerTexts(markdown: string): string[] {
    const html = new Marked({ gfm: true }).parse(markdown, { async: false }) as string;
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    const out: string[] = [];
    const own = (el: Element) => Array.from(el.childNodes).filter((n) => !(n instanceof Element && /^(UL|OL)$/.test(n.tagName))).map((n) => n.textContent).join('');
    const walk = (el: Element) => {
      for (const c of Array.from(el.children)) {
        // A paragraph of only white space shows no word (marked makes one of a U+2028 at a line end after a tight list).
        if (c.tagName === 'P') {
          if (/\S/.test(c.textContent ?? '')) out.push(c.textContent ?? '');
        }
        else if (c.tagName === 'LI') {
          out.push(own(c));
          walk(c);
        } else if (c.tagName === 'UL' || c.tagName === 'OL') walk(c);
        else if (c.tagName !== 'IMG') out.push(`<${c.tagName.toLowerCase()}>`);
      }
    };
    walk(doc.body);
    return out.map((t) => t.replace(/\s+/g, ' ').trim());
  }
  const WORDS = ['word', 'naïve', '<', '~', '~~', '*', '\\*', '#', '- ', '1. ', '> ', '`', '[x]', '&', ' ', 'end.', '~~s~~', '<u>u</u>', '"q"', 'a~~"b"~~', '\u2028', '\u2029'];
  const words = (next: () => number) => Array.from({ length: 1 + Math.floor(next() * 5) }, () => pick(next, WORDS)).join('');

  it('every paragraph and item shows its words, lists stay lists (counted by kind and length)', () => {
    for (let seed = 1; seed <= Number(process.env.MD_LIST_RUNS ?? 300); seed++) {
      const next = rng(seed);
      const content: JSONContent[] = [];
      const list = (depth: number): JSONContent => ({
        type: next() < 0.5 ? 'bulletList' : 'orderedList',
        content: Array.from({ length: 1 + Math.floor(next() * 3) }, () => ({
          type: 'listItem',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: words(next) }] }, ...(depth < 2 && next() < 0.3 ? [list(depth + 1)] : [])],
        })),
      });
      for (let i = 0; i < 1 + Math.floor(next() * 5); i++) content.push(next() < 0.5 ? list(0) : { type: 'paragraph', content: [{ type: 'text', text: words(next) }] });
      const body = docToMd({ type: 'doc', content });
      const out = guardBody(body);
      const editor = mdToBlocks(body)
        .filter((b) => b.kind === 'paragraph' || b.kind === 'item')
        .map((b) => ('node' in b ? (b.node.content ?? []).map((n) => n.text ?? '').join('') : ''))
        .map((t) => t.replace(/\s+/g, ' ').trim());
      expect(readerTexts(out), `seed ${seed} ${JSON.stringify(body)}`).toEqual(editor.filter((t, i) => t !== '' || mdToBlocks(body).filter((b) => b.kind === 'paragraph' || b.kind === 'item')[i]!.kind === 'item'));
      // As many lists as the editor holds at the top, and as many items.
      const html = new Marked({ gfm: true }).parse(out, { async: false }) as string;
      const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
      expect(doc.body.querySelectorAll(':scope > ul, :scope > ol').length, `seed ${seed}`).toBe(content.filter((n) => n.type !== 'paragraph').length);
      expect(doc.body.querySelectorAll('li').length, `seed ${seed}`).toBe(mdToBlocks(body).filter((b) => b.kind === 'item').length);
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
/**
 * Whether guardBody's only changes to `body` are backslashes before ASCII punctuation (or at a line
 * end), white space dropped at line ends, and indentation of four columns or with a tab dropped.
 */
function onlyGuarded(body: string, guarded: string): boolean {
  const a = body.split(/(\r\n|\r|\n)/);
  const b = guarded.split(/(\r\n|\r|\n)/);
  if (a.length !== b.length) return false;
  return a.every((line, i) => {
    if (i % 2 === 1 || /^[ \t]*$/.test(line)) return line === b[i];
    const want = line.replace(/[ \t]+$/, '').replace(/^(?:[ ]{0,3}\t|[ ]{4,})[ \t]*/, '');
    const got = b[i]!;
    let k = 0;
    for (let j = 0; j < got.length; j++) {
      if (got[j] === want[k]) k++;
      else if (got[j] !== '\\' || !(j + 1 === got.length || /[!-/:-@[-`{-~]/.test(got[j + 1]!))) return false;
    }
    return k === want.length;
  });
}

describe('the writer’s words exactly (property, 300 random books)', () => {
  it('every printed scene body equals the stored body byte for byte, apart from the guard’s backslashes and the white space it drops; nothing else is between them but headings, breaks and blank lines; Word holds the same scenes in the same order', () => {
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
      // and Markdown read back by the editor's parser gives the same paragraphs (apart from white
      // space at their two ends, which no reader shows)
      const ends = (t: string) => t.replace(/^[ \t]+|[ \t]+$/g, '');
      expect(order.flatMap((id) => shown(guardBody(bodies[id]!)).map(ends)), `seed ${seed}`).toEqual(order.flatMap((id) => shown(bodies[id]!).map(ends)));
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

// ---- what a Markdown reader shows: the editor's text, as the Word export shows it ----

/** The paragraphs a CommonMark/GFM reader (marked) shows for `markdown`, as plain text; anything but a paragraph fails. */
function renderedParagraphs(markdown: string): string[] {
  const html = new Marked({ gfm: true }).parse(markdown, { async: false }) as string;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return Array.from(doc.body.children).map((el) => {
    if (el.tagName !== 'P') return `<${el.tagName.toLowerCase()}> ${el.textContent}`;
    // A hard line break is a line end to a reader; the editor and Word join the lines with a space.
    return (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  });
}
/** What the editor shows, paragraph by paragraph, with white space as a browser lays it out. */
const editorParagraphs = (body: string) => shown(body).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);

const LITERAL = [
  '- Hej, sa han.', '+ plus', '  - nested', '* star item', '1. First thing', '2) second', '1986. That year', '> quoted',
  '    four spaces', '\tA tab', '  \t mixed', 'He said <whatever> to me', 'a<br>b', '<b>x</b>', '<!-- c -->', '<div>',
  '`code`', '``', '~~strike~~', '~', '[link](http://x.y)', '![img](x)', '[ref]: http://x', '[x]', 'AT&T &amp; co', '&copy; 2020',
  '&#35; x', '&#x41;', '```', '~~~', '```js', '| a | b |', '|---|---|', 'a | b', '-', '--', '=', '==', '- - -', '+ + +',
  'end\\', 'two\\\\', '# x', '#x', '***', '* * *', '___', '---', '===', '\\# kept', '\\- kept', 'http://example.org', 'www.example.org',
];

describe('the Markdown file shows the writer’s literal text in a Markdown reader', () => {
  it('each shape, alone and as the second line of a paragraph, renders as the editor shows it', () => {
    for (const text of LITERAL) {
      for (const body of [text, `Before.\n${text}`, `Before.\n\n${text}\n\nAfter.`]) {
        expect(renderedParagraphs(guardBody(body)), JSON.stringify(body)).toEqual(editorParagraphs(body));
        expect(shown(guardBody(body)).map((t) => t.trim()), JSON.stringify(body)).toEqual(shown(body).map((t) => t.trim()));
      }
    }
  });

  it('leaves the bold and italic the editor wrote as they are, and a reader shows them as bold and italic', () => {
    const body = 'The river *dropped* and **Mara** ran, ***fast***.\n\n- *Hej*, sa han.';
    expect(guardBody(body)).toBe('The river *dropped* and **Mara** ran, ***fast***.\n\n\\- *Hej*, sa han.');
    const html = new Marked({ gfm: true }).parse(guardBody(body), { async: false }) as string;
    expect(html).toContain('<em>dropped</em>');
    expect(html).toContain('<strong>Mara</strong>');
    expect(html).toContain('<p>- <em>Hej</em>, sa han.</p>');
  });

  // Bodies as the editor saves them: literal stars and underscores escaped, emphasis in pairs.
  const SHAPES = [
    'word', 'naïve', '日本語', '😀', '“q”', "it's", ' ', '\t', '&', '&amp;', '&#35;', '<', '<x>', '`', '```', '~', '~~', '[', ']', '(', '|',
    '\\*', '\\_', '\\\\', '\\', '#', '# ', '- ', '+ ', '> ', '1. ', '2) ', '    ', '---', '===', '-', '\\*\\*\\*', '\n', '\n\n', '\n \n', '—', 'end.',
    ' *it* ', ' **bold** ',
  ];
  it('random bodies: a reader shows the editor’s text, and the importer reads the file back as the same text (300 books)', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const next = rng(seed);
      const bodies: Record<string, string> = {};
      const binder: BinderNode[] = [];
      for (let c = 0; c < 2; c++) {
        const kids: BinderNode[] = [];
        for (let s = 0; s < 3; s++) {
          const id = `c${c}s${s}`;
          bodies[id] = `Start ${id}.\n\n${Array.from({ length: Math.floor(next() * 25) }, () => pick(next, SHAPES)).join('')}`;
          kids.push(scene(id));
        }
        binder.push(folder(`c${c}`, `Chapter ${c}`, kids));
      }
      const input = book(binder, bodies);
      const out = md(input);
      const ids = Object.keys(bodies);
      // A reader: the chapter headings, the breaks and the scenes' paragraphs, nothing else.
      const expected = ids.flatMap((id, i) => [...(i % 3 === 0 ? [`<h1> Chapter ${i / 3}`] : ['<hr> ']), ...editorParagraphs(bodies[id]!)]);
      expect(renderedParagraphs(out), `seed ${seed}`).toEqual(expected);
      // The importer: the same chapters and scenes, each reading in the editor as the stored body does.
      const chapters = splitManuscript(markdownToBlocks(out));
      expect(chapters.map((c) => c.title), `seed ${seed}`).toEqual(['Chapter 0', 'Chapter 1']);
      const back = chapters.flatMap((c) => c.scenes.map((s) => docToMd(mdToDoc(s.body))));
      const trimmed = (body: string) => docToMd({ type: 'doc', content: (mdToDoc(body).content ?? []).map(trimParagraph) });
      expect(back, `seed ${seed}`).toEqual(ids.map((id) => trimmed(bodies[id]!)));
    }
  });
});

/** A paragraph without the white space at its two ends (the importer trims each line, as readers do). */
function trimParagraph(p: JSONContent): JSONContent {
  const content = (p.content ?? []).map((n) => ({ ...n }));
  if (content[0]?.text) content[0].text = content[0].text.replace(/^[ \t]+/, '');
  const last = content[content.length - 1];
  if (last?.text) last.text = last.text.replace(/[ \t]+$/, '');
  return { ...p, content: content.filter((n) => n.text) };
}

describe('pictures in the Markdown export (step 7, F8, G8)', () => {
  const X = 'abcdefghijkl';
  const Y = 'mnopqrstuv01';
  const reader = (text: string) => new Marked({ gfm: true }).parse(text, { async: false }) as string;

  it('a picture line is written unguarded, as standard Markdown a reader shows as an image with its alt text and title', () => {
    const input = book([scene('a')], { a: `Before.\n\n![A heron](images/${X}.jpg "At dawn")\n\nAfter.` });
    const out = md(input);
    expect(out).toBe(`Before.\n\n![A heron](images/${X}.jpg "At dawn")\n\nAfter.\n`);
    expect(reader(out)).toContain(`<img src="images/${X}.jpg" alt="A heron" title="At dawn">`);
  });

  it('description and caption are escaped for readers; the reader shows the writer’s words and the editor reads the line back unchanged', () => {
    const description = 'A [heron] \\ *standing* <on> `one` leg & _more_';
    const caption = 'He said "wait" \\ & *then* [ran]';
    const line = writePictureLine({ id: X, ext: 'png', description, caption });
    const out = md(book([scene('a')], { a: line }));
    expect(out).toBe(
      `![A \\[heron\\] \\\\ \\*standing\\* \\<on\\> \\\`one\\\` leg \\& \\_more\\_](images/${X}.png "He said \\"wait\\" \\\\ \\& *then* [ran]")\n`,
    );
    const img = new DOMParser().parseFromString(reader(out), 'text/html').querySelector('img')!;
    expect(img.getAttribute('src')).toBe(`images/${X}.png`);
    expect(img.getAttribute('alt')).toBe(description);
    expect(img.getAttribute('title')).toBe(caption);
    // Imported as it is (book.md alone), the line is the same picture with the same words.
    const back = mdToDoc(out.trimEnd()).content![0]!;
    expect(back.type).toBe('picture');
    expect(back.attrs).toMatchObject({ id: X, ext: 'png', description, caption });
  });

  it('round brackets in a description are escaped too, so a reader keeps the whole alt text; the importer reads it back unchanged (9a review M2)', () => {
    const description = 'see [map](x) and ![inner](http://evil/x.png) (left)';
    const line = writePictureLine({ id: X, ext: 'jpg', description });
    const out = md(book([scene('a')], { a: `Before.\n\n${line}\n\nAfter.` }));
    expect(out).toContain(`![see \\[map\\]\\(x\\) and !\\[inner\\]\\(http://evil/x.png\\) \\(left\\)](images/${X}.jpg)`);
    const html = reader(out);
    const img = new DOMParser().parseFromString(html, 'text/html').querySelectorAll('img');
    expect(img).toHaveLength(1);
    expect(img[0]!.getAttribute('src')).toBe(`images/${X}.jpg`);
    expect(img[0]!.getAttribute('alt')).toBe(description);
    expect(html).not.toContain('<a ');
    // The editor's own reading of the line, and the manuscript importer's.
    const back = mdToDoc(out.split('\n\n')[1]!).content![0]!;
    expect(back.type).toBe('picture');
    expect(back.attrs).toMatchObject({ id: X, ext: 'jpg', description });
    const [chapter] = splitManuscript(markdownToBlocks(out));
    const body = chapter!.scenes[0]!.body;
    const picture = mdToDoc(body).content!.find((n) => n.type === 'picture')!;
    expect(picture.attrs).toMatchObject({ id: X, ext: 'jpg', description });
  });

  it('a picture without a caption has no title; an empty description gives empty alt text', () => {
    const out = md(book([scene('a')], { a: `![](images/${X}.jpg)` }));
    expect(out).toBe(`![](images/${X}.jpg)\n`);
    expect(reader(out)).toContain(`<img src="images/${X}.jpg" alt="">`);
  });

  it('a scene that holds only a picture is printed, between its breaks', () => {
    const input = book([folder('c1', 'One', [scene('a'), scene('pic'), scene('b')])], { a: 'A.', pic: `![Map](images/${Y}.jpg)`, b: 'B.' });
    expect(md(input)).toBe(`# One\n\nA.\n\n***\n\n![Map](images/${Y}.jpg)\n\n***\n\nB.\n`);
  });

  it('the writer’s own text in the shape of a picture line (stored with \\!) stays text, and no reader makes it an image', () => {
    const body = `\\![A heron](images/${X}.jpg)\n\nInline ![x](images/${X}.jpg) here.\n\n![remote](https://example.com/a.jpg)`;
    const out = md(book([scene('a')], { a: body }));
    expect(out).toBe(`\\!\\[A heron](images/${X}.jpg)\n\nInline !\\[x](images/${X}.jpg) here.\n\n!\\[remote](https://example.com/a.jpg)\n`);
    const html = reader(out);
    expect(html).not.toContain('<img');
    expect(html).toContain(`<p>![A heron](images/${X}.jpg)</p>`);
    // And the editor reads it back as the same text, never a picture.
    expect((mdToDoc(out).content ?? []).map((n) => n.type)).toEqual(['paragraph', 'paragraph', 'paragraph']);
  });

  it('a picture line inside a paragraph of several lines is text, guarded as today', () => {
    const out = md(book([scene('a')], { a: `Words.\n![A heron](images/${X}.jpg)` }));
    expect(out).toBe(`Words.\n!\\[A heron](images/${X}.jpg)\n`);
  });

  it('the Markdown zip: book.md, then images/ with each picture once, fixed times, the same bytes each time', () => {
    const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4, 5]);
    const text = `![x](images/${Y}.png)\n`;
    const zip = buildMarkdownZip(text, [
      { path: `images/${Y}.png`, bytes: png },
      { path: `images/${X}.jpg`, bytes: jpg },
    ]);
    const files = unzipSync(zip);
    expect(Object.keys(files)).toEqual(['book.md', `images/${X}.jpg`, `images/${Y}.png`]);
    expect(strFromU8(files['book.md']!)).toBe(text);
    expect([...files[`images/${X}.jpg`]!]).toEqual([...jpg]);
    expect([...files[`images/${Y}.png`]!]).toEqual([...png]);
    expect([...buildMarkdownZip(text, [{ path: `images/${X}.jpg`, bytes: jpg }, { path: `images/${Y}.png`, bytes: png }])]).toEqual([...zip]);
  });
});
