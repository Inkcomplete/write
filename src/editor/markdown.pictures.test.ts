import type { JSONContent } from '@tiptap/core';
import { describe, expect, it, vi } from 'vitest';
import { docToMd, mdToDoc } from './markdown';
import * as old from './testing/markdownBeforePictures';
import { parsePictureLine, writePictureLine } from '../project/pictures';

const ID = 'abcdefghij12';
const ID2 = 'zzzzzzzzzzz9';
const t = (text: string): JSONContent => ({ type: 'text', text });
const p = (...content: JSONContent[]): JSONContent => (content.length ? { type: 'paragraph', content } : { type: 'paragraph' });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const pic = (attrs: { id: string; ext: 'jpg' | 'png'; description: string; caption?: string | null; line?: string | null }): JSONContent => ({
  type: 'picture',
  attrs: { caption: null, line: null, ...attrs },
});
const rt = (md: string) => docToMd(mdToDoc(md));

describe('a picture line in the editor (preflight F3)', () => {
  it('reads a picture line alone in its paragraph as a picture, and writes back the same bytes', () => {
    const line = `![A heron](images/${ID}.jpg "At dawn")`;
    expect(mdToDoc(line)).toEqual(doc(pic({ id: ID, ext: 'jpg', description: 'A heron', caption: 'At dawn', line })));
    expect(rt(line)).toBe(line);
    const body = `One.\n\n![](images/${ID2}.png)\n\n${line}\n\nTwo.`;
    expect(mdToDoc(body).content?.map((n) => n.type)).toEqual(['paragraph', 'picture', 'picture', 'paragraph']);
    expect(rt(body)).toBe(body);
  });

  it('keeps a hand-written line byte for byte, its extra escapes included', () => {
    for (const line of [`![a \\] b \\( c](images/${ID}.jpg)`, `![ spaced ](images/${ID}.jpg " c ")`, `![a](images/${ID}.jpg "")`]) {
      expect(mdToDoc(line).content?.[0]?.type, line).toBe('picture');
      expect(rt(line)).toBe(line);
    }
  });

  it('writes a picture from its description and caption, with the escapes of escapeInline only', () => {
    expect(docToMd(doc(pic({ id: ID, ext: 'jpg', description: 'a * b ] c', caption: 'say "hi" _now_' })))).toBe(
      `![a \\* b ] c](images/${ID}.jpg "say "hi" \\_now\\_")`,
    );
    // A caption that holds `](images/` is stored with a space (src/project/pictures.ts).
    expect(docToMd(doc(pic({ id: ID, ext: 'png', description: 'd', caption: `x](images/${ID2}.jpg` })))).toBe(`![d](images/${ID}.png "x] (images/${ID2}.jpg")`);
    // A line kept from reading that no longer says what the picture says is not used.
    expect(docToMd(doc(pic({ id: ID, ext: 'jpg', description: 'new', line: `![old](images/${ID}.jpg)` })))).toBe(`![new](images/${ID}.jpg)`);
  });

  it('leaves any other image syntax as literal text', () => {
    for (const md of [
      '![d](https://example.com/x.jpg)',
      `![d](images/${ID}.webp)`,
      '![d](images/abc.jpg)',
      `Before ![d](images/${ID}.jpg) after`,
      `Text\n![d](images/${ID}.jpg)`,
      ` ![d](images/${ID}.jpg)`,
      `<img src="https://example.com/x.jpg">`,
    ]) {
      const d = mdToDoc(md);
      expect(d.content?.every((n) => n.type === 'paragraph'), md).toBe(true);
    }
  });

  it('a paragraph the writer typed in the shape of a picture line stays a paragraph: written with \\!', () => {
    const shape = `![d](images/${ID}.jpg)`;
    expect(docToMd(doc(p(t(shape))))).toBe(`\\${shape}`);
    expect(mdToDoc(`\\${shape}`)).toEqual(doc(p(t(shape))));
    expect(rt(`\\${shape}`)).toBe(`\\${shape}`);
    // Not that shape: no guard.
    expect(docToMd(doc(p(t('!important'))))).toBe('!important');
    expect(docToMd(doc(p(t(`${shape} and more`))))).toBe(`${shape} and more`);
  });

  it('writes no empty paragraph after a closing picture, and text without pictures as before', () => {
    expect(docToMd(doc(p(t('a')), pic({ id: ID, ext: 'jpg', description: 'd' }), p()))).toBe(`a\n\n![d](images/${ID}.jpg)`);
    expect(docToMd(doc(p(t('a')), p()))).toBe(old.docToMd(doc(p(t('a')), p())));
    expect(docToMd(doc(pic({ id: ID, ext: 'jpg', description: 'd' }), p(), p(t('b'))))).toBe(`![d](images/${ID}.jpg)\n\n\n\nb`);
  });

  it('never throws on a malformed picture node: the scene keeps saving (review M9)', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = (attrs: Record<string, unknown> | undefined): JSONContent => ({ type: 'picture', ...(attrs ? { attrs } : {}) });
    const line = `![A heron](images/${ID}.jpg)`;
    // The line it was read from still names a picture: that line is kept.
    expect(docToMd(doc(p(t('a')), bad({ id: 'BAD', ext: 'gif', description: 'A heron', line }), p(t('b'))))).toBe(`a\n\n${line}\n\nb`);
    // No usable line: its words are kept as text, never as a picture line.
    expect(docToMd(doc(p(t('a')), bad({ id: 'nope', ext: 'jpg', description: 'A *heron*', caption: 'At dawn' }), p(t('b'))))).toBe('a\n\nA \\*heron\\* At dawn\n\nb');
    expect(docToMd(doc(p(t('a')), bad({ id: ID, ext: 'webp', description: `![x](images/${ID}.jpg)` })))).toBe(`a\n\n\\![x](images/${ID}.jpg)`);
    // Nothing at all: the node is left out.
    expect(docToMd(doc(p(t('a')), bad(undefined), p(t('b'))))).toBe('a\n\nb');
    expect(docToMd(doc(p(t('a')), bad({ id: 7, ext: null, description: null, caption: 3 }), p(t('b'))))).toBe('a\n\nb');
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });

  it('ends lines where src/project/pictures.ts does: a lone CR too', () => {
    expect(mdToDoc(`a\r\r![d](images/${ID}.jpg)\r\rb`).content?.map((n) => n.type)).toEqual(['paragraph', 'picture', 'paragraph']);
    expect(mdToDoc(`a\r![d](images/${ID}.jpg)`).content?.map((n) => n.type)).toEqual(['paragraph']);
  });
});

// ---- The editor deployed before this step must keep every picture line (F3) ----

const ALPHABET = ['a', 'Z', ' ', ' ', '\t', '*', '_', '\\', ']', '[', ')', '(', '"', "'", '!', '#', '`', '<', '>', '&', '|', '~', 'é', 'ß', '😀', ' ', ' ', '\u0085', '\n', '\r', `](images/${ID2}.jpg`, ' "', '")'];

function random(seed: number) {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
}

describe('a device still on the editor from before pictures (frozen copy)', () => {
  it('reads every picture line this editor writes as a paragraph and writes it back byte for byte, wherever it sits', () => {
    const next = random(11);
    const text = () => Array.from({ length: Math.floor(next() * 12) }, () => ALPHABET[Math.floor(next() * ALPHABET.length)]).join('');
    for (let n = 0; n < 3000; n++) {
      const picture = pic({ id: n % 2 ? ID : ID2, ext: n % 3 ? 'jpg' : 'png', description: text(), caption: next() < 0.5 ? text() : null });
      const body = docToMd(doc(p(t('Before.')), picture, p(t('After.'))));
      const line = body.split('\n\n')[1]!;
      // The old editor: a paragraph, written back as it was.
      expect(old.docToMd(old.mdToDoc(body)), JSON.stringify(line)).toBe(body);
      expect(old.docToMd(old.mdToDoc(line))).toBe(line);
      // This editor: a picture again, the same bytes again.
      const back = mdToDoc(body);
      expect(back.content?.[1]?.type, JSON.stringify(line)).toBe('picture');
      expect(docToMd(back)).toBe(body);
      expect(parsePictureLine(line)).not.toBeNull();
    }
  });

  it('keeps a line with a line separator pasted into its description or caption', () => {
    const line = writePictureLine({ description: 'one two three\u0085four', id: ID, ext: 'jpg', caption: 'a b' });
    expect(line).toBe(`![one two three four](images/${ID}.jpg "a b")`);
    const body = `x\n\n${line}\n\ny`;
    expect(old.docToMd(old.mdToDoc(body))).toBe(body);
    expect(docToMd(doc(pic({ id: ID, ext: 'jpg', description: 'one two', caption: 'a b' })))).toBe(`![one two](images/${ID}.jpg "a b")`);
  });

  it('turns a \\! paragraph back into the line (the old editor drops the backslash): accepted, nothing is lost', () => {
    const shape = `![d](images/${ID}.jpg)`;
    expect(old.docToMd(old.mdToDoc(`\\${shape}`))).toBe(shape);
  });
});
