// Finding the words a note points at (plan D4, step 11 D3). Pure: nothing here writes anything.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup } from '@testing-library/react';
import { getSchema } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { mdToDoc } from '../editor/markdown';
import { setTypeTransaction } from '../editor/scriptLines';
import { setup as setupScript } from '../editor/testing/scriptHarness';
import { parseFountain, serialiseFountain } from '../screenplay/fountain';
import { retype } from '../screenplay/lineTypes';
import { generate, rng } from '../screenplay/testing/generate';
import { parseBibleFile } from '../project/bibleFile';
import { findAnchor, makeAnchor, plainTextOfDoc, plainTextOfFountain, plainTextOfMarkdown } from './anchor';

const schema = getSchema([Document, Paragraph, Text, Bold, Italic]);
const docOf = (md: string) => PMNode.fromJSON(schema, mdToDoc(md));

const SAMPLE_SCENE = [
  'The lamp at the top of the **lighthouse** was dark when Mara reached the gallery,',
  'and the wind had found the *broken* pane again.',
  '',
  '“Not tonight,” she said. ‘Please.’ She set down the can of oil and looked out at the',
  '***black*** water, where a ferry’s lights were moving where no ferry should be.',
  '',
  '',
  'A line with an escaped \\*star\\* and snake_case_name and 2 * 3 * 4.',
  '',
  '\\# Not a heading',
  '',
  'Last one, with __bold__ and _italic_ and a trailing space ',
].join('\n');

const SAMPLE_ENTRY = [
  '---',
  'id: abcdefghijkl',
  'type: character',
  'title: Mara',
  'aliases: [Mara Penrose]',
  '---',
  'Keeper of the **Porthleven** light for forty years.',
  '',
  'She *never* lets it go out. Her brother drowned in the storm of ’79.',
].join('\n');

afterEach(() => cleanup());

/** Two lists (one inside the other), the end marker, and a dash paragraph after it, with marks old and new. */
const LIST = '<!-- list -->\n\n- alpha **beta**\n\n    1. gamma\n\n<!-- end list -->\n\n- delta ~~eps~~';

describe('plain text of a document', () => {
  it('Markdown: the plain text equals the editor document’s, for a scene and a story bible entry', () => {
    for (const body of [SAMPLE_SCENE, parseBibleFile(SAMPLE_ENTRY).body, '', 'one', 'a\n\nb']) {
      expect(plainTextOfMarkdown(body)).toBe(plainTextOfDoc(docOf(body)).text);
    }
    expect(plainTextOfMarkdown(SAMPLE_SCENE).split('\n')).toHaveLength(5);
    expect(plainTextOfMarkdown(SAMPLE_SCENE)).toContain('lighthouse was dark');
    expect(plainTextOfMarkdown(SAMPLE_SCENE)).toContain('escaped *star* and');
    expect(plainTextOfMarkdown(parseBibleFile(SAMPLE_ENTRY).body)).toBe(
      'Keeper of the Porthleven light for forty years.\nShe never lets it go out. Her brother drowned in the storm of ’79.',
    );
  });

  it('toPos(toOffset(p)) === p for every text position', () => {
    for (const body of [SAMPLE_SCENE, parseBibleFile(SAMPLE_ENTRY).body, '']) {
      const doc = docOf(body);
      const plain = plainTextOfDoc(doc);
      let checked = 0;
      doc.descendants((node, pos) => {
        if (!node.isTextblock) return true;
        for (let p = pos + 1; p <= pos + 1 + node.content.size; p++) {
          expect(plain.toPos(plain.toOffset(p))).toBe(p);
          checked++;
        }
        return false;
      });
      expect(checked).toBeGreaterThan(0);
    }
  });

  it('every offset maps to a position holding the same character', () => {
    const doc = docOf(SAMPLE_SCENE);
    const plain = plainTextOfDoc(doc);
    for (let o = 0; o < plain.text.length; o++) {
      if (plain.text[o] === '\n') continue;
      const p = plain.toPos(o);
      expect(doc.textBetween(p, p + 1)).toBe(plain.text[o]);
      expect(plain.toOffset(p)).toBe(o);
    }
    expect(plain.toOffset(plain.toPos(plain.text.length))).toBe(plain.text.length);
  });

  it('bold and italic do not change offsets', () => {
    const marked = plainTextOfDoc(docOf('A **bold** and *italic* and ***both*** word.\n\nNext *one*.'));
    const plain = plainTextOfDoc(docOf('A bold and italic and both word.\n\nNext one.'));
    expect(marked.text).toBe(plain.text);
    for (let o = 0; o <= plain.text.length; o++) expect(marked.toPos(o)).toBe(plain.toPos(o));
  });

  it('a quote across two paragraphs maps to positions in both', () => {
    const doc = docOf('First paragraph ends here.\n\nSecond begins there.');
    const plain = plainTextOfDoc(doc);
    const from = plain.text.indexOf('ends');
    const to = plain.text.indexOf('begins') + 'begins'.length;
    expect(doc.textBetween(plain.toPos(from), plain.toPos(to), '\n')).toBe('ends here.\nSecond begins');
  });

  it('the real scene editor holds the same plain text', async () => {
    const { render, screen } = await import('@testing-library/react');
    const { createElement } = await import('react');
    const SceneEditor = (await import('../editor/SceneEditor')).default;
    render(createElement(SceneEditor, { body: SAMPLE_SCENE, onChange: () => {} }));
    const box = await screen.findByRole('textbox', { name: 'Scene text' });
    const editor = (box as HTMLElement & { editor: { state: { doc: PMNode } } }).editor;
    expect(plainTextOfDoc(editor.state.doc).text).toBe(plainTextOfMarkdown(SAMPLE_SCENE));
  });

  it('the plain text of a list is its items, one per line; marker lines give nothing', () =>
    expect(plainTextOfMarkdown(LIST)).toBe('alpha beta\ngamma\n- delta eps'));

  it('equals the editor’s plain text for a body with lists', async () => {
    const { render, screen } = await import('@testing-library/react');
    const { createElement } = await import('react');
    const SceneEditor = (await import('../editor/SceneEditor')).default;
    render(createElement(SceneEditor, { body: LIST, onChange: () => {} }));
    const box = await screen.findByRole('textbox', { name: 'Scene text' });
    const editor = (box as HTMLElement & { editor: { state: { doc: PMNode } } }).editor;
    expect(editor.state.doc.firstChild?.type.name).toBe('bulletList');
    expect(plainTextOfDoc(editor.state.doc).text).toBe(plainTextOfMarkdown(LIST));
  });

  it('a lone marker line is one line of text', () => expect(plainTextOfMarkdown('<!-- list -->\n\nx')).toBe('<!-- list -->\nx'));
});

describe('makeAnchor', () => {
  it('keeps the quote, up to 32 characters either side cut at paragraph edges, and the start', () => {
    const plain = 'First paragraph.\nThe lamp at the top of the lighthouse was dark when Mara came up the stairs.\nLast.';
    const from = plain.indexOf('lighthouse');
    const a = makeAnchor(plain, from, from + 'lighthouse was dark'.length);
    expect(a).toEqual({
      quote: 'lighthouse was dark',
      prefix: 'The lamp at the top of the ',
      suffix: ' when Mara came up the stairs.',
      start: from,
    });
    const long = 'x'.repeat(50) + 'QUOTE' + 'y'.repeat(50);
    const b = makeAnchor(long, 50, 55);
    expect(b.prefix).toBe('x'.repeat(32));
    expect(b.suffix).toBe('y'.repeat(32));
  });

  it('never cuts a character in half', () => {
    const plain = '😀'.repeat(20) + 'word' + '😀'.repeat(20);
    const from = plain.indexOf('word');
    const a = makeAnchor(plain, from, from + 4);
    expect(a.prefix).toBe('😀'.repeat(16));
    expect(a.suffix).toBe('😀'.repeat(16));
    const odd = 'a' + '😀'.repeat(20) + 'word' + '😀'.repeat(20);
    const c = makeAnchor(odd, odd.indexOf('word'), odd.indexOf('word') + 4);
    expect(c.prefix).toBe('😀'.repeat(16));
    expect(c.suffix).toBe('😀'.repeat(16));
  });
});

describe('findAnchor', () => {
  const TEXT =
    'The lamp at the top of the lighthouse was dark when Mara reached the gallery.\n' +
    'The wind had found the broken pane again, and the cold came in with it.\n' +
    'She set down the can of oil and looked out at the black water.';
  const at = (text: string, quote: string, nth = 0) => {
    let i = -1;
    for (let k = 0; k <= nth; k++) i = text.indexOf(quote, i + 1);
    return i;
  };
  const anchorOn = (text: string, quote: string, nth = 0) => {
    const from = at(text, quote, nth);
    return makeAnchor(text, from, from + quote.length);
  };

  it('unchanged text: exact, same place', () => {
    const from = at(TEXT, 'broken pane');
    expect(findAnchor(TEXT, anchorOn(TEXT, 'broken pane'))).toEqual({ from, to: from + 11, exact: true, match: 'exact' });
  });

  it('text inserted before the quote: found, shifted', () => {
    const a = anchorOn(TEXT, 'broken pane');
    const edited = 'A new opening paragraph.\n' + TEXT.replace('found the', 'found, once more, the');
    const from = at(edited, 'broken pane');
    expect(findAnchor(edited, a)).toEqual({ from, to: from + 11, exact: true, match: 'exact' });
  });

  it('the quote three times: the one whose context matches wins', () => {
    const text = 'He said no. Then she said no. And at last the sea said no.';
    for (const nth of [0, 1, 2]) {
      const a = anchorOn(text, 'said no', nth);
      const from = at(text, 'said no', nth);
      expect(findAnchor(text, a)).toEqual({ from, to: from + 7, exact: true, match: 'exact' });
      // Moved a little, the context still picks the same one.
      const shifted = 'Oh. ' + text;
      expect(findAnchor(shifted, a)).toEqual({ from: from + 4, to: from + 11, exact: true, match: 'exact' });
      // Context beats nearness: a start that now lies by another copy does not pull the note there.
      const far = { ...a, start: at(text, 'said no', 2 - nth) };
      expect(findAnchor(text, far)).toEqual({ from, to: from + 7, exact: true, match: 'exact' });
    }
    // A long passage added before the first copy: still the first one, though another is nearer.
    const a0 = anchorOn(text, 'said no', 0);
    const grown = 'x'.repeat(30) + ' ' + text;
    expect(findAnchor(grown, a0)).toEqual({ from: 34, to: 41, exact: true, match: 'exact' });
  });

  it('the quote three times with no context match: the nearest to start wins', () => {
    const text = 'no. no. no.';
    const a = { quote: 'no', prefix: 'zzz', suffix: 'qqq', start: 5 };
    expect(findAnchor(text, a)).toEqual({ from: 4, to: 6, exact: true, match: 'exact' });
    expect(findAnchor(text, { ...a, start: 0 })).toEqual({ from: 0, to: 2, exact: true, match: 'exact' });
    expect(findAnchor(text, { ...a, start: 100 })).toEqual({ from: 8, to: 10, exact: true, match: 'exact' });
    // Equally near: the earlier one.
    expect(findAnchor('no..no', { ...a, start: 2 })).toEqual({ from: 0, to: 2, exact: true, match: 'exact' });
  });

  it('curly and straight quotes and doubled spaces: found, not exact', () => {
    const text = 'She said, “Not tonight,” and it’s   over.';
    const a = anchorOn(text, '“Not tonight,” and it’s   over');
    const straight = 'She said, "Not tonight," and it\'s over.';
    expect(findAnchor(straight, a)).toEqual({ from: 10, to: straight.length - 1, exact: false, match: 'near' });
    const curlyBack = makeAnchor(straight, 10, straight.length - 1);
    expect(findAnchor(text, curlyBack)).toEqual({ from: 10, to: text.length - 1, exact: false, match: 'near' });
  });

  it('letter case changed: the same words, found near (Task 4 review I1)', () => {
    const a = anchorOn(TEXT, 'broken pane again');
    const edited = TEXT.replace('broken pane again', 'BROKEN Pane AGAIN');
    const from = at(edited, 'BROKEN');
    expect(findAnchor(edited, a)).toEqual({ from, to: from + 17, exact: false, match: 'near' });
  });

  it('one word changed inside a 40-character quote: found, not exact', () => {
    const quote = 'the broken pane again, and the cold came';
    expect(quote).toHaveLength(40);
    const a = anchorOn(TEXT, quote);
    const edited = TEXT.replace('broken pane', 'shattered pane');
    const from = at(edited, 'the shattered pane');
    expect(findAnchor(edited, a)).toEqual({ from, to: from + quote.length + 3, exact: false, match: 'changed' });
  });

  it('a short quote with one word changed is not found by context alone', () => {
    const a = anchorOn(TEXT, 'broken pane');
    expect(findAnchor(TEXT.replace('broken pane', 'cracked pane'), a)).toBeNull();
  });

  it('the quote deleted: null', () => {
    const a = anchorOn(TEXT, 'broken pane again, and the cold');
    expect(findAnchor(TEXT.replace('broken pane again, and the cold', ''), a)).toBeNull();
    expect(findAnchor(TEXT.replace('the broken pane again, and the cold came in with it', 'it'), a)).toBeNull();
    expect(findAnchor(TEXT.replace(' broken', ''), anchorOn(TEXT, 'broken'))).toBeNull();
  });

  it('the whole text replaced: null', () => {
    const other = 'Completely different words about a garden in spring, with bees.\nAnd nothing else at all.';
    for (const q of ['broken pane', 'lighthouse was dark when Mara reached the gallery.', 'the']) {
      const a = anchorOn(TEXT, q);
      expect(findAnchor(q === 'the' ? 'Nothing here.' : other, a)).toBeNull();
    }
  });

  it('a quote across two paragraphs', () => {
    const quote = 'gallery.\nThe wind';
    const a = anchorOn(TEXT, quote);
    const from = at(TEXT, quote);
    expect(findAnchor(TEXT, a)).toEqual({ from, to: from + quote.length, exact: true, match: 'exact' });
    const edited = 'Before.\n' + TEXT;
    expect(findAnchor(edited, a)).toEqual({ from: from + 8, to: from + 8 + quote.length, exact: true, match: 'exact' });
  });

  it('an empty quote is never placed', () => {
    expect(findAnchor(TEXT, { quote: '', prefix: '', suffix: '', start: 0 })).toBeNull();
  });

  it('a changed quote must keep its paragraph breaks to be found by context', () => {
    const text = 'Start of it all. The words in the middle of the line go here. End of it all.';
    const quote = 'The words in the middle of the line go here.';
    const a = anchorOn(text, quote);
    expect(findAnchor(text.replace('middle of', 'middle,\nof'), a)).toBeNull();
    expect(findAnchor(text.replace('middle of', 'centre of'), a)).toEqual({
      from: text.indexOf(quote),
      to: text.indexOf(quote) + quote.length,
      exact: false,
      match: 'changed',
    });
  });
});

// ---- Properties -----------------------------------------------------------

/** mulberry32, as the other property tests. */
const ALPHABET = ['a', 'b', 'c', ' ', ' ', '\n', '“', '”', '‘', '’', '"', "'", '😀', 'é', '\t', '.'];

function randomText(r: () => number, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += ALPHABET[Math.floor(r() * ALPHABET.length)];
  return s;
}

/** A code-unit index that does not split a surrogate pair. */
function boundary(text: string, i: number): number {
  const c = text.charCodeAt(i);
  return c >= 0xdc00 && c <= 0xdfff ? i - 1 : i;
}

const SYLLABLES = ['ka', 'lo', 'mir', 'ten', 'su', 'pra', 'vel', 'on', 'dra', 'is', 'ru', 'beth', 'quo', 'zan', 'fi', 'gor'];
function word(r: () => number): string {
  let w = '';
  const n = 1 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) w += SYLLABLES[Math.floor(r() * SYLLABLES.length)];
  return w;
}
/** Words in sentences and paragraphs, like prose. */
function prose(r: () => number, words: number): string {
  const out: string[] = [];
  for (let i = 0; i < words; i++) {
    out.push(word(r));
    const p = r();
    out.push(p < 0.04 ? '.\n' : p < 0.1 ? '. ' : p < 0.14 ? ', ' : ' ');
  }
  return out.join('').trimEnd() + '.';
}

describe('properties', () => {
  it('for random text and range, findAnchor(makeAnchor) is exactly that range', () => {
    const r = rng(4242);
    for (let run = 0; run < 3000; run++) {
      const text = randomText(r, 1 + Math.floor(r() * 120));
      let a = boundary(text, Math.floor(r() * text.length));
      let b = boundary(text, a + 1 + Math.floor(r() * (text.length - a)));
      if (b <= a) b = Math.min(text.length, a + (text.charCodeAt(a) >= 0xd800 && text.charCodeAt(a) <= 0xdbff ? 2 : 1));
      if (a < 0) a = 0;
      expect(findAnchor(text, makeAnchor(text, a, b)), `run ${run}`).toEqual({ from: a, to: b, exact: true, match: 'exact' });
    }
  });

  /** Prose with an anchor on some whole words, chosen so the quote occurs once. */
  function scenario(r: () => number) {
    for (;;) {
      const text = prose(r, 80 + Math.floor(r() * 200));
      const starts = [...text.matchAll(/\S+/g)].map((m) => m.index!);
      const i = Math.floor(r() * starts.length);
      const n = 1 + Math.floor(r() * 6);
      const from = starts[i]!;
      const end = starts[Math.min(starts.length - 1, i + n - 1)]!;
      const to = end + /^\S+/.exec(text.slice(end))![0].length;
      const quote = text.slice(from, to);
      if (text.indexOf(quote) === text.lastIndexOf(quote)) return { text, from, to, anchor: makeAnchor(text, from, to) };
    }
  }

  it('text edited before and after the anchor still finds the same words', () => {
    const r = rng(90817);
    for (let run = 0; run < 1500; run++) {
      const { text, from, to, anchor } = scenario(r);
      let edited = text;
      let shift = 0;
      // Up to four edits, each wholly before or wholly after the quote, near it or far from it.
      for (let k = 0, edits = 1 + Math.floor(r() * 4); k < edits; k++) {
        const before = r() < 0.5;
        const qFrom = from + shift;
        const qTo = to + shift;
        const where = before ? Math.floor(r() * (qFrom + 1)) : qTo + Math.floor(r() * (edited.length - qTo + 1));
        if (r() < 0.6) {
          const ins = r() < 0.5 ? ' ' + word(r) + ' ' : '\n' + prose(r, 3) + '\n';
          edited = edited.slice(0, where) + ins + edited.slice(where);
          if (before) shift += ins.length;
        } else {
          const len = Math.floor(r() * 12);
          const stop = before ? Math.min(where + len, qFrom) : Math.min(where + len, edited.length);
          edited = edited.slice(0, where) + edited.slice(stop);
          if (before) shift -= stop - where;
        }
      }
      const quote = text.slice(from, to);
      expect(edited.slice(from + shift, to + shift)).toBe(quote);
      // Precondition: the edits did not make a second copy of the words.
      if (edited.indexOf(quote) !== edited.lastIndexOf(quote)) continue;
      expect(findAnchor(edited, anchor), `run ${run}`).toEqual({ from: from + shift, to: to + shift, exact: true, match: 'exact' });
    }
  });

  it('removed words report not found, never somewhere else', () => {
    const r = rng(1234);
    for (let run = 0; run < 1500; run++) {
      const { text, from, to, anchor } = scenario(r);
      // Remove the words, maybe with some of what is around them.
      const a = Math.max(0, from - Math.floor(r() * 10));
      const b = Math.min(text.length, to + Math.floor(r() * 10));
      const edited = text.slice(0, a) + text.slice(b);
      expect(findAnchor(edited, anchor), `run ${run}`).toBeNull();
    }
  });

  /**
   * Prose of sentences in paragraphs, some of them speech inside curly quote marks, and an anchor
   * with weak context on one or both sides (Task 4 review C1): a whole sentence without its full
   * stop, a whole paragraph, the words of a speech inside its marks, the first or last sentence.
   */
  function weakScenario(r: () => number) {
    const sentence = () => {
      const n = 4 + Math.floor(r() * 9);
      const ws = Array.from({ length: n }, () => word(r));
      ws[0] = ws[0]![0]!.toUpperCase() + ws[0]!.slice(1);
      return ws.join(' ');
    };
    const paragraphs: string[][] = Array.from({ length: 3 + Math.floor(r() * 6) }, () =>
      Array.from({ length: 1 + Math.floor(r() * 3) }, sentence),
    );
    const speech = paragraphs.map(() => r() < 0.3);
    const para = (k: number) =>
      speech[k] ? `“${paragraphs[k]!.join('. ')}.”` : paragraphs[k]!.map((x) => `${x}.`).join(' ');
    const text = paragraphs.map((_, k) => para(k)).join('\n');
    const starts: number[] = [];
    for (let k = 0, at = 0; k < paragraphs.length; k++) {
      starts.push(at);
      at += para(k).length + 1;
    }
    const k = Math.floor(r() * paragraphs.length);
    const kind = Math.floor(r() * 4);
    let from: number;
    let to: number;
    if (kind === 0 && speech[k]) {
      // The words of a speech, inside its marks.
      from = starts[k]! + 1;
      to = starts[k]! + para(k).length - 1;
    } else if (kind === 1) {
      // A whole paragraph.
      from = starts[k]!;
      to = from + para(k).length;
    } else {
      // One sentence without its full stop; kind 3 takes the first or the last of the whole text.
      const kk = kind === 3 ? (r() < 0.5 ? 0 : paragraphs.length - 1) : k;
      const j = kind === 3 ? (kk === 0 ? 0 : paragraphs[kk]!.length - 1) : Math.floor(r() * paragraphs[kk]!.length);
      const p = para(kk);
      const inP = p.indexOf(paragraphs[kk]![j]!, speech[kk] ? 1 : 0);
      from = starts[kk]! + inP;
      to = from + paragraphs[kk]![j]!.length;
    }
    return { text, from, to, anchor: makeAnchor(text, from, to) };
  }

  it('words removed where their context is weak are not found, never other words (C1)', () => {
    const r = rng(5150);
    let misplaced = 0;
    let tried = 0;
    const examples: string[] = [];
    for (let run = 0; run < 1000; run++) {
      const { text, from, to, anchor } = weakScenario(r);
      // Remove the words, and sometimes the full stop or space after them.
      const extra = r() < 0.5 ? 0 : /^[.”]? ?/.exec(text.slice(to))![0].length;
      const edited = text.slice(0, from) + text.slice(to + extra);
      // Another copy of the same words is not this test's case.
      if (edited.toLowerCase().includes(anchor.quote.toLowerCase())) continue;
      tried++;
      const got = findAnchor(edited, anchor);
      if (got) {
        misplaced++;
        if (examples.length < 3) examples.push(`${JSON.stringify(anchor)} → ${JSON.stringify(edited.slice(got.from, got.to))}`);
      }
    }
    expect(tried).toBeGreaterThan(900);
    expect(misplaced, `${misplaced} of ${tried} misplaced:\n${examples.join('\n')}`).toBe(0);
  });

  it('the reviewer’s three removals are not found (C1)', () => {
    const three =
      'The lamp at the top was dark when Mara reached the gallery at last.\n' +
      'She set down the can of oil and looked out at the black water.\n' +
      'The ferry lights moved where no ferry should be, and she counted them twice.';
    const q1 = 'She set down the can of oil and looked out at the black water';
    const f1 = three.indexOf(q1);
    expect(findAnchor(three.replace(q1 + '.\n', ''), makeAnchor(three, f1, f1 + q1.length))).toBeNull();
    expect(findAnchor(three.replace(q1, ''), makeAnchor(three, f1, f1 + q1.length))).toBeNull();
    const talk = '“Not tonight, not ever, not while there is breath in me.”\nHe looked at her.\n“Then who will keep it when you are gone from here?”';
    const q2 = 'Not tonight, not ever, not while there is breath in me.';
    const f2 = talk.indexOf(q2);
    expect(findAnchor(talk.replace(q2, ''), makeAnchor(talk, f2, f2 + q2.length))).toBeNull();
    expect(findAnchor(talk.replace(`“${q2}”\n`, ''), makeAnchor(talk, f2, f2 + q2.length))).toBeNull();
  });

  it('the last sentence of a paragraph deleted with its line break, so the next paragraph joins, is not found (6a review, seed 2)', () => {
    const text =
      'They went on again stairs there the held. Kept they always his and house for went came mara.\n' +
      'Saw mara saw came held for her that. Face face they came that kept the was island.\n' +
      'Then the lamp went out.';
    const q = 'Kept they always his and house for went came mara';
    const f = text.indexOf(q);
    const anchor = makeAnchor(text, f, f + q.length);
    expect(findAnchor(text.replace(q + '.\n', ''), anchor)).toBeNull();
    expect(findAnchor(text.replace(' ' + q + '.\n', ''), anchor)).toBeNull();
    expect(findAnchor(text.replace(q + '.', ''), anchor)).toBeNull();
  });

  it('words removed with what follows them, line breaks included, are never placed on other words (6a review)', () => {
    let misplaced = 0;
    let tried = 0;
    const examples: string[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const r = rng(seed * 7919);
      for (let run = 0; run < 800; run++) {
        const { text, from, to, anchor } = weakScenario(r);
        // Remove the words alone, with what follows up to and including a line break (the next
        // paragraph joins), with the space before them, or with their whole paragraph.
        const mode = Math.floor(r() * 4);
        let a = from;
        let b = to;
        if (mode === 1) b += /^[.”]?\n?/.exec(text.slice(to))![0].length;
        if (mode === 2) {
          b += /^[.”]?\n?/.exec(text.slice(to))![0].length;
          if (text[a - 1] === ' ') a--;
        }
        if (mode === 3) {
          a = text.lastIndexOf('\n', from - 1) + 1;
          const end = text.indexOf('\n', to);
          b = end < 0 ? text.length : end + 1;
        }
        const edited = text.slice(0, a) + text.slice(b);
        if (edited.toLowerCase().includes(anchor.quote.toLowerCase())) continue;
        tried++;
        const got = findAnchor(edited, anchor);
        if (got) {
          misplaced++;
          if (examples.length < 3) examples.push(`${JSON.stringify(anchor)} → ${JSON.stringify(edited.slice(got.from, got.to))}`);
        }
      }
    }
    expect(tried).toBeGreaterThan(4000);
    expect(misplaced, `${misplaced} of ${tried} misplaced:\n${examples.join('\n')}`).toBe(0);
  });

  /** One word inside the quote changed in place: [found where expected, found elsewhere, tried]. */
  function oneWordEdits(seeds: number[], runs: number) {
    let found = 0;
    let elsewhere = 0;
    let tried = 0;
    for (const seed of seeds) {
      const r = rng(seed);
      for (let run = 0; run < runs; run++) {
        const { text, from, to, anchor } = weakScenario(r);
        const words = [...text.slice(from, to).matchAll(/\p{L}+/gu)];
        if (words.length < 3) continue;
        const w = words[Math.floor(r() * words.length)]!;
        // Another word that neither holds the old one nor is held by it.
        let other = word(r);
        while (other.includes(w[0].toLowerCase()) || w[0].toLowerCase().includes(other)) other = word(r);
        if (/\p{Lu}/u.test(w[0][0]!)) other = other[0]!.toUpperCase() + other.slice(1);
        const at = from + w.index!;
        const edited = text.slice(0, at) + other + text.slice(at + w[0].length);
        tried++;
        const got = findAnchor(edited, anchor);
        if (!got) continue;
        if (got.from === from && got.to === to + other.length - w[0].length) found++;
        else elsewhere++;
      }
    }
    return { found, elsewhere, tried };
  }

  it('one word changed in place: found where it was in most cases, never elsewhere (6a re-review)', () => {
    const { found, elsewhere, tried } = oneWordEdits([11, 12, 13, 14, 15], 1000);
    console.log(`one-word edits found: ${found} of ${tried}`);
    expect(tried).toBeGreaterThan(3000);
    expect(elsewhere).toBe(0);
    expect(found / tried, `${found} of ${tried}`).toBeGreaterThanOrEqual(0.2);
  });

  it('a word changed beside words, or after an empty side at a paragraph start, is still found', () => {
    const text =
      'The lamp was dark. She set down the can of oil and looked out at the sea.\n' +
      'The ferry lights moved where no ferry should be, and she counted them.';
    const cases: [string, string, string][] = [
      // Words on both sides.
      ['She set down the can of oil and looked out', 'can', 'tin'],
      // An empty prefix at a paragraph start (strict test), words after.
      ['The ferry lights moved where no ferry should be', 'lights', 'lamps'],
    ];
    for (const [q, was, now] of cases) {
      const f = text.indexOf(q);
      const anchor = makeAnchor(text, f, f + q.length);
      const changed = q.replace(was, now);
      const got = findAnchor(text.replace(q, changed), anchor);
      expect(got, q).toEqual({ from: f, to: f + changed.length, exact: false, match: 'changed' });
    }
  });

  it('a whole paragraph, a speech, or words with only punctuation on one side are not found once a word changes (6a re-review)', () => {
    // Nothing ties such a place to where it was: a near-duplicate line would take it.
    const text =
      'The lamp was dark. She set down the can of oil and looked out.\n' +
      '“Not tonight, not ever, not while there is breath.”\n' +
      'The ferry lights moved where no ferry should be.\n' +
      'She counted them twice.';
    const cases: [string, string, string][] = [
      ['She set down the can of oil and looked out', 'can', 'tin'],
      ['Not tonight, not ever, not while there is breath.', 'ever', 'once'],
      ['The ferry lights moved where no ferry should be.', 'lights', 'lamps'],
    ];
    for (const [q, was, now] of cases) {
      const f = text.indexOf(q);
      expect(findAnchor(text.replace(q, q.replace(was, now)), makeAnchor(text, f, f + q.length)), q).toBeNull();
    }
  });

  it('the reviewer’s near-duplicates: a deleted line is never put on a line one word away (6a re-review)', () => {
    const del = (text: string, line: string, q = line) => {
      const f = text.indexOf(q);
      const anchor = makeAnchor(text, f, f + q.length);
      return findAnchor(text.replace(line + '\n', ''), anchor);
    };
    const talk = 'He sat.\n“I don’t know what you mean,” she said.\n“I don’t know what you want,” she said.\nThe end.';
    expect(del(talk, '“I don’t know what you mean,” she said.')).toBeNull();
    expect(del(talk, '“I don’t know what you mean,” she said.', 'I don’t know what you mean')).toBeNull();
    const recipe = 'Method.\nTwo cups of flour and sugar\nTwo cups of flour and salt\nBake.';
    expect(del(recipe, 'Two cups of flour and sugar')).toBeNull();
    const sea = 'Night.\nThe light went out over the water.\nThe light went out over the harbour.\nMorning.';
    expect(del(sea, 'The light went out over the water.')).toBeNull();
    // N2: a speech line deleted, sharing its tag with a similar one.
    const tag = 'Rain.\n“You don’t know what you mean?” she said.\n“They don’t know what you mean?” she said.\nDusk.';
    expect(del(tag, '“You don’t know what you mean?” she said.', 'You don’t know what you mean')).toBeNull();
  });

  it('words at the very start of the text, deleted, are never placed on the next line (6a re-review 2, O1)', () => {
    const text = '“Mara don’t want the light at all,” she said.\n“Tom can’t want the water at all,” she said.\nRain.';
    const quote = '“Mara don’t want the light at all';
    const a = makeAnchor(text, 0, quote.length);
    expect(a.start).toBe(0);
    expect(a.prefix).toBe('');
    expect(findAnchor(text, a)).toMatchObject({ from: 0, to: quote.length, exact: true });
    const after = text.slice(text.indexOf('\n') + 1);
    expect(findAnchor(after, a)).toBeNull();
  });

  it('words at the very end of the text, deleted, are never placed on the line before (Task 10 review I2)', () => {
    const cases = [
      ['Rain.\nShe said, “Tom can’t want the water at all.”\nShe said, “Mara don’t want the light at all.”', 'Mara don’t want the light at all.”'],
      ['Rain.\nHe said: the boats were in by nine and the nets were dry.\nHe said: the boats were out by ten and the nets were wet.', 'the boats were out by ten and the nets were wet.'],
    ] as const;
    for (const [text, quote] of cases) {
      const at = text.lastIndexOf(quote);
      const a = makeAnchor(text, at, at + quote.length);
      expect(a.suffix).toBe('');
      expect(findAnchor(text, a)).toMatchObject({ from: at, to: text.length, exact: true });
      const without = text.slice(0, text.lastIndexOf('\n'));
      expect(findAnchor(without, a)).toBeNull();
    }
  });

  it('a deleted word is never found again in another letter case without context on either side (6a review R13)', () => {
    const text = 'Hope was all he had.\nHe did not hope for much.';
    const anchor = makeAnchor(text, 0, 4);
    expect(findAnchor('He did not hope for much.', anchor)).toBeNull();
    expect(findAnchor('\nHe did not hope for much.', anchor)).toBeNull();
    // The same words retyped in capitals, with their context, are still found.
    const line = 'He said hope was gone.';
    const a2 = makeAnchor(line, 8, 12);
    expect(findAnchor('He said HOPE was gone.', a2)).toEqual({ from: 8, to: 12, exact: false, match: 'near' });
  });

  // The reviewer's adversarial text (6a re-review): dialogue with repeated speech tags, recipe and list
  // lines, refrains, short lines, and (with `near` > 0) planted copies of earlier paragraphs with one
  // word changed. Each anchor of 20 characters or more is removed in one of five ways; any place found
  // is a misplacement, and one that is more than a word away from the quote fails at once.
  const SUBJECTS = ['I', 'You', 'They', 'We', 'She', 'He', 'Mara', 'The keeper', 'The boy', 'Nobody'];
  const VERBS = ['know', 'want', 'mean', 'keep', 'see', 'hear', 'take', 'need', 'find', 'hold', 'carry', 'remember'];
  const OBJECTS = ['what you mean', 'the light', 'the water', 'the old lamp', 'a cup of tea', 'the harbour', 'the key', 'her name', 'the boats', 'the last ferry'];
  const ADVERBS = ['now', 'tonight', 'again', 'at all', 'any more', 'for sure', 'by heart'];
  const pick = <T,>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  function sentence(r: () => number): string {
    return `${pick(r, SUBJECTS)} don’t ${pick(r, VERBS)} ${pick(r, OBJECTS)} ${pick(r, ADVERBS)}`;
  }
  function paragraph(r: () => number): string {
    const k = r();
    if (k < 0.3) return `“${sentence(r)}${pick(r, [',” she said.', '?” he asked.', '.”', ',” Mara said.'])}`;
    if (k < 0.45) return `${pick(r, ['Two', 'Three', 'Four'])} cups of ${pick(r, ['flour', 'sugar', 'salt', 'rice'])} and ${pick(r, ['sugar', 'salt', 'milk', 'butter'])}`;
    if (k < 0.55) return `- ${pick(r, ['Three spoons', 'A pinch', 'Two handfuls'])} of ${pick(r, ['salt', 'sugar', 'pepper'])} for the ${pick(r, ['soup', 'bread', 'fish'])}`;
    if (k < 0.65) return pick(r, ['Yes.', '“No.”', 'Why?', 'Later.', 'The lamp.']);
    if (k < 0.75) return 'And the light went out over the water.';
    return `${sentence(r)}. ${sentence(r)}.`;
  }
  const oneWordChanged = (r: () => number, p: string) => {
    const ws = [...p.matchAll(/\p{L}+/gu)];
    if (!ws.length) return p;
    const w = pick(r, ws);
    let other = pick(r, ['lamp', 'tide', 'rope', 'gull', 'salt', 'mean', 'want', 'water', 'harbour', 'sugar']);
    if (other === w[0]) other = 'stone';
    return p.slice(0, w.index!) + other + p.slice(w.index! + w[0].length);
  };
  const wordsFolded = (x: string) => (x.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => w.replace(/’/g, "'"));
  /** Word-level edit distance at most one. */
  function withinOneWord(a: string, b: string): boolean {
    const x = wordsFolded(a);
    const y = wordsFolded(b);
    if (Math.abs(x.length - y.length) > 1) return false;
    let i = 0;
    while (i < x.length && i < y.length && x[i] === y[i]) i++;
    let j = 0;
    while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
    return x.length - i - j <= 1 && y.length - i - j <= 1;
  }
  function adversarial(near: number, seeds: number[], runs: number) {
    let tried = 0;
    let misplaced = 0;
    const far: string[] = [];
    const fold = (x: string) => x.toLowerCase().replace(/\s+/g, ' ').replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
    for (const seed of seeds) {
      const r = rng(seed);
      for (let run = 0; run < runs; run++) {
        const paras: string[] = [];
        const n = 4 + Math.floor(r() * 14);
        for (let i = 0; i < n; i++) paras.push(i > 0 && r() < near ? oneWordChanged(r, pick(r, paras)) : paragraph(r));
        const text = paras.join('\n');
        const pi = Math.floor(r() * n);
        const para = paras[pi]!;
        const ps = paras.slice(0, pi).reduce((k, x) => k + x.length + 1, 0);
        // The anchor: the whole paragraph, inside its speech marks or after its bullet, its first clause, or without its end punctuation.
        const kind = Math.floor(r() * 4);
        let qa = 0;
        let qb = para.length;
        if (kind === 1) {
          const m = /^(?:“|- )(.*?)(?:[,.?]?”.*)?$/.exec(para);
          if (m) {
            qa = para.indexOf(m[1]!);
            qb = qa + m[1]!.length;
          }
        } else if (kind === 2) {
          const c = para.search(/[,.?]/);
          if (c > 0) qb = c;
        } else if (kind === 3) qb = para.replace(/[.?”,]+$/, '').length;
        if (qb - qa < 20) continue;
        const from = ps + qa;
        const to = ps + qb;
        const anchor = makeAnchor(text, from, to);
        // Removed: the paragraph with its break, the words only, the words up to and with the break,
        // the paragraph replaced by a fresh one, or the paragraph and the next.
        const end = ps + para.length;
        const way = Math.floor(r() * 5);
        let edited: string;
        if (way === 0) edited = text.slice(0, ps) + text.slice(Math.min(text.length, end + 1));
        else if (way === 1) edited = text.slice(0, from) + text.slice(to);
        else if (way === 2) edited = text.slice(0, from) + text.slice(Math.min(text.length, end + 1));
        else if (way === 3) edited = text.slice(0, ps) + paragraph(r) + text.slice(end);
        else {
          const next = text.indexOf('\n', end + 1);
          edited = text.slice(0, ps) + (next < 0 ? '' : text.slice(next + 1));
        }
        if (fold(edited).includes(fold(anchor.quote))) continue;
        tried++;
        const got = findAnchor(edited, anchor);
        if (!got) continue;
        misplaced++;
        const placed = edited.slice(got.from, got.to);
        if (!withinOneWord(placed, anchor.quote) && far.length < 3) far.push(`${JSON.stringify(anchor)} → ${JSON.stringify(placed)}`);
      }
    }
    return { tried, misplaced, far };
  }

  it('deleted words in dialogue, lists, refrains and short lines are never placed (6a re-review)', () => {
    const { tried, misplaced, far } = adversarial(0, [101, 102, 103, 104], 1500);
    console.log(`adversarial, no planted copies: ${misplaced} misplaced of ${tried}`);
    expect(tried).toBeGreaterThan(2000);
    expect(far).toEqual([]);
    expect(misplaced).toBe(0);
  });

  it('with planted copies one word away, a deleted quote lands on nothing further than one word away (6a re-review)', () => {
    for (const near of [0.02, 0.1, 0.45]) {
      const { tried, misplaced, far } = adversarial(near, [201, 202, 203, 204], 1500);
      console.log(`adversarial, planted copies at ${near}: ${misplaced} misplaced of ${tried}`);
      expect(far, `near ${near}`).toEqual([]);
    }
  });

  it('20,000 words with 200 anchors are placed quickly (plan: 100 ms; asserted at 4×, median of 5)', () => {
    const r = rng(77);
    const body = prose(r, 20_000);
    const plain = plainTextOfMarkdown(body);
    const anchors = Array.from({ length: 200 }, () => {
      const from = Math.floor(r() * (plain.length - 40));
      return makeAnchor(plain, from, from + 5 + Math.floor(r() * 30));
    });
    // Some changes, so some anchors need the slower steps.
    const edited = plainTextOfMarkdown('A new first paragraph.\n\n' + body.replace(/ka/g, 'ka ').replace(/"/g, '“'));
    const times: number[] = [];
    for (let k = 0; k < 5; k++) {
      const t0 = performance.now();
      for (const a of anchors) findAnchor(edited, a);
      times.push(performance.now() - t0);
    }
    times.sort((x, y) => x - y);
    expect(times[2]).toBeLessThan(400);
  });
});

// ---- Screenplays ----------------------------------------------------------

const FIXTURES = join(__dirname, '../screenplay/fixtures');

describe('screenplay plain text', () => {
  const bodies = [
    ...readdirSync(FIXTURES).map((f) => [f, readFileSync(join(FIXTURES, f), 'utf8')] as const),
    ...[1, 2, 3, 5, 8].map((s) => [`generated ${s}`, generate(rng(s))] as const),
    ['empty', ''] as const,
  ];

  for (const [name, body] of bodies) {
    it(`plainTextOfFountain equals the script editor’s document: ${name}`, async () => {
      expect(plainTextOfFountain(body)).toBe(parseFountain(body).lines.map((l) => l.text).join('\n'));
      const { editor } = await setupScript(body);
      expect(plainTextOfDoc(editor.state.doc).text).toBe(plainTextOfFountain(body));
      cleanup();
    });
  }

  const SAMPLE = readFileSync(join(FIXTURES, 'sample.fountain'), 'utf8');

  it('retyping a line, or a forcing mark the serialiser adds, does not move an anchor on its words', () => {
    const script = parseFountain(SAMPLE);
    const plain = plainTextOfFountain(SAMPLE);
    const cases: { line: string; words: string; to: Parameters<typeof retype>[1] }[] = [
      { line: 'Wind howls through a broken pane.', words: 'broken pane', to: 'dialogue' },
      { line: 'Wind howls through a broken pane.', words: 'broken pane', to: 'parenthetical' },
      { line: 'MARA (V.O.)', words: 'MARA (V.O.)', to: 'action' },
      { line: 'Forty years I kept it lit.', words: 'kept it lit', to: 'action' },
      // Retypes that capitalise the line (Task 4 review I1): found as the same words, not exact.
      { line: 'Wind howls through a broken pane.', words: 'broken pane', to: 'character' },
      { line: 'Wind howls through a broken pane.', words: 'broken pane', to: 'scene' },
      { line: 'Wind howls through a broken pane.', words: 'broken pane', to: 'transition' },
      { line: 'Forty years I kept it lit.', words: 'kept it lit', to: 'character' },
    ];
    for (const c of cases) {
      const i = script.lines.findIndex((l) => l.text.startsWith(c.line));
      expect(i, c.line).toBeGreaterThanOrEqual(0);
      const lineStart = script.lines.slice(0, i).reduce((n, l) => n + l.text.length + 1, 0);
      const from = lineStart + script.lines[i]!.text.indexOf(c.words);
      const anchor = makeAnchor(plain, from, from + c.words.length);
      const lines = script.lines.map((l, k) => (k === i ? retype(l, c.to) : l));
      const body = serialiseFountain({ ...script, lines });
      const after = plainTextOfFountain(body);
      const reread = parseFountain(body).lines;
      const capitals = ['character', 'scene', 'transition'].includes(c.to) && c.words !== c.words.toUpperCase();
      const words = capitals ? c.words.toUpperCase() : c.words;
      const start = reread.slice(0, i).reduce((n, l) => n + l.text.length + 1, 0) + reread[i]!.text.indexOf(words);
      expect(reread[i]!.text, c.to).toContain(words);
      expect(findAnchor(after, anchor), `${c.line} → ${c.to}`).toEqual(
        capitals
          ? { from: start, to: start + words.length, exact: false, match: 'near' }
          : { from: start, to: start + words.length, exact: true, match: 'exact' },
      );
    }
    // The character line written as action needs a forcing mark, which is not in the plain text.
    const forced = serialiseFountain({ ...script, lines: script.lines.map((l) => (l.text === 'MARA (V.O.)' ? retype(l, 'action') : l)) });
    expect(forced).toContain('!MARA (V.O.)');
    expect(plainTextOfFountain(forced)).not.toContain('!MARA');
  });

  it('retyping a line in the script editor does not move an anchor on its words', async () => {
    const { editor } = await setupScript(SAMPLE);
    const before = plainTextOfDoc(editor.state.doc);
    const from = before.text.indexOf('Forty years I kept it lit.');
    const k = before.text.indexOf('kept it lit', from);
    const anchor = makeAnchor(before.text, k, k + 11);
    for (const to of ['action', 'parenthetical', 'dialogue'] as const) {
      act(() => {
        const p = plainTextOfDoc(editor.state.doc).toPos(from + 2);
        editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, p)));
        const tr = setTypeTransaction(editor.state, to);
        if (tr) editor.view.dispatch(tr);
      });
      const now = plainTextOfDoc(editor.state.doc);
      const at = now.text.indexOf('kept it lit');
      expect(findAnchor(now.text, anchor), to).toEqual({ from: at, to: at + 11, exact: true, match: 'exact' });
      expect(editor.state.doc.textBetween(now.toPos(at), now.toPos(at + 11))).toBe('kept it lit');
    }
  });
});
