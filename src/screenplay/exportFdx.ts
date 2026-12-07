// A screenplay as a Final Draft file (.fdx, step 5, Task 7A). One Paragraph for each element of
// the scenes (the same elements the layout and the PDF print: consecutive lines of one type with no
// blank line between them make one Paragraph, their line breaks kept as new lines inside its Text).
// What the PDF does not print is not here: notes, boneyard, sections, synopses, the title-page
// block, forcing marks, `~` and `^`, and scene numbers. Lyrics and dual dialogue are ordinary dialogue,
// as in the PDF. A Fountain page break `===` becomes StartsNewPage="Yes" on the next Paragraph (the
// same place the PDF starts its page: not after a scene heading or a lone character name).
import { pageBreaks, withoutSpanningNotes, type EmphasisRun, type Script } from './fountain';
import { printedRuns } from './layout';
import type { Manifest } from '../project/types';
import { authorOf } from '../project/manifest';

type FdxType = 'Scene Heading' | 'Action' | 'Character' | 'Parenthetical' | 'Dialogue' | 'Transition';

interface Para {
  type: FdxType;
  centre: boolean;
  /** The printed runs of each line of the element. */
  lines: EmphasisRun[][];
  newPage: boolean;
}

const TYPES = {
  scene: 'Scene Heading',
  action: 'Action',
  character: 'Character',
  parenthetical: 'Parenthetical',
  dialogue: 'Dialogue',
  transition: 'Transition',
  centred: 'Action',
} as const;

const EOL = /\r\n|\r|\n/g;

/** Characters XML 1.0 allows; anything else (control characters, lone surrogates, U+FFFE and U+FFFF) is dropped. */
const allowed = (cp: number) =>
  cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff);
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const xmlText = (s: string): string => {
  let out = '';
  for (const ch of s) if (allowed(ch.codePointAt(0)!)) out += ESCAPES[ch] ?? ch;
  return out;
};

const sameStyle = (a: EmphasisRun, b: EmphasisRun) => !a.italic === !b.italic && !a.bold === !b.bold && !a.underline === !b.underline;

function styleOf(run: EmphasisRun): string {
  const s: string[] = [];
  if (run.bold) s.push('Bold');
  if (run.italic) s.push('Italic');
  if (run.underline) s.push('Underline');
  return s.join('+');
}

function textRuns(runs: readonly EmphasisRun[]): string {
  const out: EmphasisRun[] = [];
  for (const run of runs) {
    const last = out[out.length - 1];
    if (last && sameStyle(last, run)) last.text += run.text;
    else out.push({ ...run });
  }
  if (out.length === 0) return '<Text></Text>';
  return out
    .map((r) => {
      const style = styleOf(r);
      return `<Text${style ? ` Style="${style}"` : ''}>${xmlText(r.text)}</Text>`;
    })
    .join('');
}

function paragraph(p: Para): string {
  const runs: EmphasisRun[] = [];
  p.lines.forEach((line, i) => {
    if (i > 0) runs.push({ text: '\n' });
    runs.push(...line);
  });
  const attrs = `Type="${p.type}"${p.centre ? ' Alignment="Center"' : ''}${p.newPage ? ' StartsNewPage="Yes"' : ''}`;
  return `<Paragraph ${attrs}>${textRuns(runs)}</Paragraph>`;
}

const endings = (s: string) => s.match(EOL)?.length ?? 0;

/** The elements of the scripts in order, as the layout reads them. */
function paragraphsOf(scripts: readonly Script[]): Para[] {
  const out: Para[] = [];
  let breakNext = false;
  for (const parsed of scripts) {
    const script = withoutSpanningNotes(parsed);
    let current: Para | null = null;
    let blank = true;
    const breaks = pageBreaks(script);
    script.lines.forEach((line, i) => {
      if (i > 0 && endings(script.gaps[i] ?? '') >= 2) blank = true;
      if (line.type === 'raw') {
        if (breaks[i]) {
          breakNext = true;
          current = null;
          blank = true;
        }
        return;
      }
      const runs = printedRuns(line);
      const empty = runs.every((r) => r.text === '');
      const type = TYPES[line.type];
      const centre = line.type === 'centred';
      if (current && !blank && current.type === type && current.centre === centre && type !== 'Character') current.lines.push(runs);
      else if (empty) return; // prints nothing and starts nothing
      else {
        current = { type, centre, lines: [runs], newPage: false };
        const before = out[out.length - 1];
        if (breakNext && before && before.type !== 'Scene Heading' && before.type !== 'Character') current.newPage = true;
        breakNext = false;
        out.push(current);
      }
      blank = false;
    });
  }
  // a line that prints nothing is a blank line only between printed lines of its element
  for (const p of out) while (p.lines.length > 1 && p.lines[p.lines.length - 1]!.every((r) => r.text === '')) p.lines.pop();
  return out;
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The title page: the title in capitals, `Written by` and the author (only when there is one), centred. */
function titlePage(title: string, author: string | undefined): string {
  const lines: string[] = [];
  const t = flat(title);
  if (t) lines.push(t.toUpperCase());
  const a = flat(author ?? '');
  if (a) lines.push('', 'Written by', '', a);
  if (lines.length === 0) return '';
  const rows = lines.map((l) => `<Paragraph Type="Action" Alignment="Center">${l ? `<Text>${xmlText(l)}</Text>` : '<Text></Text>'}</Paragraph>`);
  return `<TitlePage><Content>${rows.join('')}</Content></TitlePage>`;
}

/** The document as XML text. */
export function fdxXml(manifest: Pick<Manifest, 'title' | 'author'>, scripts: readonly Script[]): string {
  const body = paragraphsOf(scripts).map(paragraph).join('\n    ');
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="no" ?>',
    '<FinalDraft DocumentType="Script" Template="No" Version="5">',
    `  <Content>${body ? `\n    ${body}\n  ` : ''}</Content>`,
    ...(titlePage(manifest.title, authorOf(manifest)) ? [`  ${titlePage(manifest.title, authorOf(manifest))}`] : []),
    '</FinalDraft>',
    '',
  ].join('\n');
}

/** The .fdx file's bytes (UTF-8). */
export function exportFdx(manifest: Pick<Manifest, 'title' | 'author'>, scripts: readonly Script[]): Uint8Array {
  return new TextEncoder().encode(fdxXml(manifest, scripts));
}
