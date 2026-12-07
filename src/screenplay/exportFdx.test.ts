import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFountain } from './fountain';
import { exportFdx, fdxXml, xmlText } from './exportFdx';

const sample = readFileSync(join('src/screenplay/fixtures', 'sample.fountain'), 'utf8');
const scripts = (...texts: string[]) => texts.map(parseFountain);
const doc = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml');
const content = (xml: string) => [...doc(xml).querySelectorAll('FinalDraft > Content > Paragraph')];
const summary = (xml: string) => content(xml).map((p) => `${p.getAttribute('Type')}|${p.textContent}`);

describe('fdxXml', () => {
  it('is well-formed with the Final Draft root and declaration', () => {
    const xml = fdxXml({ title: 'Harbour Lights' }, scripts(sample));
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<FinalDraft DocumentType="Script" Template="No" Version="5">')).toBe(true);
    const d = doc(xml);
    expect(d.querySelector('parsererror')).toBeNull();
    expect(d.documentElement.getAttribute('Version')).toBe('5');
    expect(d.documentElement.getAttribute('Template')).toBe('No');
  });

  it('gives each element a Paragraph of the parser’s type, with no marks in the text', () => {
    const xml = fdxXml(
      { title: 'T' },
      scripts('INT. DOCK - NIGHT #4#\n\nMara waits.\n\n@mara\n(spits)\nHe never came.\n\nCUT TO:\n\n> THE END <\n\n!shouts'),
    );
    expect(summary(xml)).toEqual([
      'Scene Heading|INT. DOCK - NIGHT',
      'Action|Mara waits.',
      'Character|mara',
      'Parenthetical|(spits)',
      'Dialogue|He never came.',
      'Transition|CUT TO:',
      'Action|THE END',
      'Action|shouts',
    ]);
    const centred = content(xml)[6]!;
    expect(centred.getAttribute('Alignment')).toBe('Center');
    expect(content(xml)[1]!.getAttribute('Alignment')).toBeNull();
  });

  it('keeps consecutive lines of one element in one Paragraph, with the line break inside', () => {
    const xml = fdxXml({ title: 'T' }, scripts('INT. A - DAY\n\nOne.\nTwo.\n\nBOB\nLine one.\nLine two.'));
    expect(summary(xml)).toEqual(['Scene Heading|INT. A - DAY', 'Action|One.\nTwo.', 'Character|BOB', 'Dialogue|Line one.\nLine two.']);
  });

  it('turns emphasis into styled Text runs, and the marker characters do not appear', () => {
    const xml = fdxXml({ title: 'T' }, scripts('A *lean* **bold** ***both*** _under_ day.'));
    const p = content(xml)[0]!;
    expect([...p.querySelectorAll('Text')].map((t) => [t.getAttribute('Style'), t.textContent])).toEqual([
      [null, 'A '],
      ['Italic', 'lean'],
      [null, ' '],
      ['Bold', 'bold'],
      [null, ' '],
      ['Bold+Italic', 'both'],
      [null, ' '],
      ['Underline', 'under'],
      [null, ' day.'],
    ]);
    expect(p.textContent).not.toMatch(/[*_]/);
  });

  it('leaves out what does not print: boneyard, notes, sections, synopses, inline notes, the title block', () => {
    const xml = fdxXml(
      { title: 'T' },
      scripts('Title: Hidden\n\n# ACT ONE\n\n= A synopsis.\n\n[[A note.]]\n\n/* gone */\n\nINT. A - DAY\n\nSeen [[not this]] here.'),
    );
    expect(summary(xml)).toEqual(['Scene Heading|INT. A - DAY', 'Action|Seen  here.']);
    for (const gone of ['Hidden', 'ACT ONE', 'synopsis', 'note', 'gone']) expect(xml).not.toContain(gone);
  });

  it('prints lyrics and dual dialogue as ordinary dialogue, as the PDF does', () => {
    const xml = fdxXml({ title: 'T' }, scripts('BOB ^\nHello.\n\n~La la la'));
    expect(summary(xml)).toEqual(['Character|BOB', 'Dialogue|Hello.', 'Dialogue|La la la']);
  });

  it('a page break (===) starts the next Paragraph on a new page, but not after a scene heading and not at the top', () => {
    const xml = fdxXml({ title: 'T' }, scripts('===\n\nOne.\n\n===\n\nTwo.\n\nINT. A - DAY\n\n===\n\nThree.'));
    expect(content(xml).map((p) => p.getAttribute('StartsNewPage'))).toEqual([null, 'Yes', null, null]);
    expect(xml).not.toContain('===');
  });

  it('leaves out a note that runs over lines (Task 7A review M10)', () => {
    const xml = fdxXml({ title: 'T' }, scripts('MARA\nHi [[a private\nnote]] there.'));
    expect(xml).not.toMatch(/private|note\]\]|\[\[/);
    expect(summary(xml)).toEqual(['Character|MARA', expect.stringMatching(/^Dialogue\|Hi\s*\n?\s*there\.$/)]);
  });

  it('a === inside a comment or a note that runs over lines is no page break (final review I2)', () => {
    for (const hidden of ['/*\n===\n*/', '[[\n===\n]]']) {
      const xml = fdxXml({ title: 'T' }, scripts(`One.\n\n${hidden}\n\nTwo.`));
      expect(content(xml).map((p) => p.getAttribute('StartsNewPage'))).toEqual([null, null]);
    }
  });

  it('escapes & < > ", drops characters XML forbids, and keeps all other Unicode', () => {
    expect(xmlText('a&b<c>d"e')).toBe('a&amp;b&lt;c&gt;d&quot;e');
    expect(xmlText('a\u0000b\u0008c\u000bd\u001fe￾￿\ud800f\tg\nh')).toBe('abcdef\tg\nh');
    const text = 'Café ☺ 日本語 😀 Ωmega';
    const xml = fdxXml({ title: 'T & "U" <V>' }, scripts(`${text} & <it> "q"\u0007`));
    const d = doc(xml);
    expect(d.querySelector('parsererror')).toBeNull();
    expect(content(xml)[0]!.textContent).toBe(`${text} & <it> "q"`);
    expect(d.querySelector('TitlePage')!.textContent).toBe('T & "U" <V>'.toUpperCase());
  });

  it('puts the title, Written by and the author on a centred title page; no Written by without an author', () => {
    const withAuthor = doc(fdxXml({ title: 'Harbour Lights', author: 'Mara Quill' }, scripts('x')));
    const rows = [...withAuthor.querySelectorAll('TitlePage > Content > Paragraph')];
    expect(rows.map((p) => p.textContent)).toEqual(['HARBOUR LIGHTS', '', 'Written by', '', 'Mara Quill']);
    expect(rows.every((p) => p.getAttribute('Alignment') === 'Center')).toBe(true);
    const without = doc(fdxXml({ title: 'Harbour Lights' }, scripts('x')));
    expect([...without.querySelectorAll('TitlePage Paragraph')].map((p) => p.textContent)).toEqual(['HARBOUR LIGHTS']);
    expect(fdxXml({ title: 'Harbour Lights', author: '  ' }, scripts('x'))).not.toContain('Written by');
  });

  it('an empty script is still a valid document', () => {
    const d = doc(fdxXml({ title: '' }, []));
    expect(d.querySelector('parsererror')).toBeNull();
    expect(d.querySelectorAll('Paragraph')).toHaveLength(0);
  });

  it('joins the scenes in order and encodes UTF-8 bytes', () => {
    const bytes = exportFdx({ title: 'T' }, scripts('INT. A - DAY\n\nOne.', 'INT. B - DAY\n\nTwö 😀.'));
    const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    expect(summary(xml)).toEqual(['Scene Heading|INT. A - DAY', 'Action|One.', 'Scene Heading|INT. B - DAY', 'Action|Twö 😀.']);
    expect(bytes.slice(0, 5)).toEqual(new TextEncoder().encode('<?xml'));
  });

  it('the sample script gives one Paragraph for each printed element', () => {
    const xml = fdxXml({ title: 'The Lighthouse Keeper' }, scripts(sample));
    const types = content(xml).map((p) => p.getAttribute('Type'));
    expect(types[0]).toBe('Scene Heading');
    expect(types).toContain('Parenthetical');
    expect(types).toContain('Transition');
  });
});
