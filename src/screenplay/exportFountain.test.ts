import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFountain } from './fountain';
import { exportFountain, fountainText } from './exportFountain';

const sample = readFileSync(join('src/screenplay/fixtures', 'sample.fountain'), 'utf8');
const scripts = (...texts: string[]) => texts.map(parseFountain);
const types = (text: string) => parseFountain(text).lines.map((l) => [l.type, l.text]);

describe('fountainText', () => {
  it('is a title block, a blank line, then the scenes joined by one blank line, with no YAML', () => {
    const out = fountainText({ title: 'Harbour Lights', author: 'Mara Quill' }, scripts('INT. A - DAY\n\nOne.\n', 'INT. B - DAY\n\nTwo.'));
    expect(out).toBe('Title: Harbour Lights\nAuthor: Mara Quill\n\nINT. A - DAY\n\nOne.\n\nINT. B - DAY\n\nTwo.\n');
    expect(out).not.toContain('---');
  });

  it('leaves out Author without an author, and the block altogether without a title', () => {
    expect(fountainText({ title: 'T' }, scripts('x'))).toBe('Title: T\n\nx\n');
    expect(fountainText({ title: 'T', author: '   ' }, scripts('x'))).toBe('Title: T\n\nx\n');
    expect(fountainText({ title: ' ' }, scripts('x'))).toBe('x\n');
    expect(fountainText({ title: 'T' }, [])).toBe('Title: T\n\n');
  });

  it('trims the newlines at the end of a scene to exactly one, whatever it had', () => {
    expect(fountainText({ title: '' }, scripts('a', 'b\n', 'c\n\n\n\n', 'd'))).toBe('a\n\nb\n\nc\n\nd\n');
  });

  it('skips a scene with nothing in it', () => {
    expect(fountainText({ title: '' }, scripts('a', '\n\n', 'b'))).toBe('a\n\nb\n');
  });

  it('keeps every character of a scene, including ones the PDF cannot print, and odd spacing', () => {
    const odd = 'INT. A - DAY\n\n  Indented ☺ 😀 日本語 \t tab  \n[[note]] /* boneyard */ \u0007​\n\n# Section\n===\n';
    const out = fountainText({ title: 'T' }, scripts(odd));
    expect(out).toBe(`Title: T\n\n${odd}`);
  });

  it('keeps CRLF files CRLF: the scene’s own endings stay, the added ones are the same kind', () => {
    const a = 'INT. A - DAY\r\n\r\nOne.\r\n\r\n';
    const b = 'INT. B - DAY\r\n\r\nTwo.';
    expect(fountainText({ title: 'T' }, scripts(a, b))).toBe('Title: T\r\n\r\nINT. A - DAY\r\n\r\nOne.\r\n\r\nINT. B - DAY\r\n\r\nTwo.\r\n');
  });

  it('parsing the export gives the scenes’ typed lines', () => {
    const a = 'INT. DOCK - NIGHT\n\nMara waits.\n\nMARA\n(softly)\nNot tonight.\n\nCUT TO:';
    const b = 'EXT. HARBOUR - DAY\n\nGulls.';
    const out = fountainText({ title: 'T', author: 'A' }, scripts(a, b));
    const body = out.slice(out.indexOf('INT.'));
    expect(types(body)).toEqual([...types(a), ...types(b)]);
  });

  it('the sample script’s text is in the export unchanged', () => {
    const out = fountainText({ title: 'T' }, scripts(sample));
    expect(out).toBe(`Title: T\n\n${sample.replace(/\n+$/, '')}\n`);
  });

  it('closes a comment a scene leaves open, so it does not swallow the scenes after it (7A-a)', () => {
    const a = 'INT. A - DAY\n\nOne.\n\n/* later';
    const b = 'INT. B - DAY\n\nTwo.';
    const c = 'INT. C - DAY\n\nThree.';
    const out = fountainText({ title: '' }, scripts(a, b, c));
    expect(out).toBe(`${a}\n*/\n\n${b}\n\n${c}\n`);
    const parsed = parseFountain(out).lines.map((l) => l.type);
    const alone = [...parseFountain(b).lines, ...parseFountain(c).lines].map((l) => l.type);
    expect(parsed.slice(-alone.length)).toEqual(alone);
  });

  it('closes it with the scene’s own line ending, and after trailing newlines are cut', () => {
    const out = fountainText({ title: '' }, scripts('INT. A - DAY\r\n\r\n/* open\r\n\r\n', 'INT. B - DAY'));
    expect(out).toBe('INT. A - DAY\r\n\r\n/* open\r\n*/\r\n\r\nINT. B - DAY\n');
  });

  it('leaves a closed comment, a slash-star the parser does not open, and the last scene as written', () => {
    const closed = 'INT. A - DAY\n\n/* done */\n\nOne.';
    const inline = 'INT. B - DAY\n\nHe wrote /* here */ and /* there\n';
    const lastOpen = 'INT. C - DAY\n\n/* open';
    expect(fountainText({ title: '' }, scripts(closed, inline, lastOpen))).toBe(`${closed}\n\n${inline}\n${lastOpen}\n`);
    // an unclosed boneyard inside a note line, or a closed-by-a-later-line one, is not open at the end
    const multi = 'INT. D - DAY\n\n/* a\nb */\n\nTwo.';
    expect(fountainText({ title: '' }, scripts(multi, 'INT. E - DAY'))).toBe(`${multi}\n\nINT. E - DAY\n`);
  });

  it('judges an open comment as the scene sits in the file: a scene starting with a title-page key (7B Minor 1)', () => {
    const a = 'INT. A - DAY\n\nOne.';
    const b = 'Notes: rewrite\n/* old version\n';
    const c = 'INT. C - DAY\n\nThree.';
    const out = fountainText({ title: 'T' }, scripts(a, b, c));
    expect(out).toBe(`Title: T\n\n${a}\n\nNotes: rewrite\n/* old version\n*/\n\n${c}\n`);
    expect(parseFountain(out).lines.slice(-2).map((l) => l.type)).toEqual(['scene', 'action']);
    // the first scene of a file with no title block is at the start of the file: there the key does open a title page
    expect(fountainText({ title: '' }, scripts(b, c))).toBe(`Notes: rewrite\n/* old version\n\n${c}\n`);
  });

  // (Task 7A review M2) the app reads a scene's leading U+FEFF as a byte order mark, not as text
  it('drops a byte order mark at the start of a scene, which would make its heading text mid-file', () => {
    const text = fountainText({ title: 'T' }, scripts('\uFEFFINT. A - DAY\n\nOne.\n', '\uFEFFINT. B - DAY\n'));
    expect(text).toBe('Title: T\n\nINT. A - DAY\n\nOne.\n\nINT. B - DAY\n');
    expect(types(text).filter(([t]) => t === 'scene')).toHaveLength(2);
  });

  it('encodes UTF-8 bytes', () => {
    const bytes = exportFountain({ title: 'T' }, scripts('Café 😀'));
    expect(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).toBe('Title: T\n\nCafé 😀\n');
  });
});
