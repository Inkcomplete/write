import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFountain, parseFountainMidFile, titlePageLines } from './fountain';
import { fountainText } from './exportFountain';
import { PartlyImported, fountainBody, importScenes, splitFountain } from './importFountain';
import { generate, rng } from './testing/generate';
import { freshStore } from '../app/testing';

const sample = readFileSync(join('src/screenplay/fixtures', 'sample.fountain'), 'utf8');
const scenes = (text: string) => splitFountain(text).scenes;

describe('splitFountain', () => {
  it('splits before each scene heading and removes the one blank line between scenes', () => {
    expect(scenes('INT. A - DAY\n\nOne.\n\nINT. B - DAY\n\nTwo.\n')).toEqual(['INT. A - DAY\n\nOne.\n', 'INT. B - DAY\n\nTwo.\n']);
  });

  it('reads a forced heading as a heading, and a heading inside a boneyard or a note as none', () => {
    expect(scenes('INT. A - DAY\n\nOne.\n\n.SNIPER POV\n\nTwo.')).toEqual(['INT. A - DAY\n\nOne.\n', '.SNIPER POV\n\nTwo.']);
    expect(scenes('INT. A - DAY\n\n/*\n\nINT. B - DAY\n\n*/\n\nEnd.')).toHaveLength(1);
    // not alone on its line: the parser reads it as action
    expect(scenes('INT. A - DAY\n\nOne.\nINT. B - DAY\nTwo.')).toHaveLength(1);
  });

  it('keeps text before the first heading as a first scene only when it is not blank', () => {
    expect(scenes('Some opening.\n\nINT. A - DAY\n\nOne.')).toEqual(['Some opening.\n', 'INT. A - DAY\n\nOne.']);
    expect(scenes('\n\n \nINT. A - DAY\n\nOne.')).toEqual(['INT. A - DAY\n\nOne.']);
  });

  it('imports a file with no heading as one scene, and nothing for a blank file', () => {
    expect(scenes('Just words.\n\nMore words.\n')).toEqual(['Just words.\n\nMore words.\n']);
    expect(scenes('')).toEqual([]);
    expect(scenes(' \n\n\t\n')).toEqual([]);
    expect(scenes('﻿')).toEqual([]);
  });

  it('reads the author from the title page and leaves the block out of the text', () => {
    const r = splitFountain('Title: Big Film\nAuthor: Mara Quill\nDraft date: today\n\nINT. A - DAY\n\nOne.\n');
    expect(r).toEqual({ scenes: ['INT. A - DAY\n\nOne.\n'], author: 'Mara Quill' });
    expect(splitFountain('Title: T\nAuthors:\n    Ann\n    Bo\n\nx').author).toBe('Ann, Bo');
    expect(splitFountain('Title: T\n\nINT. A - DAY\n\nx').author).toBeNull();
    // a title page and nothing else holds no scene
    expect(splitFountain('Title: T\nAuthor: A\n')).toEqual({ scenes: [], author: 'A' });
  });

  it('drops only title-page key lines and their indented lines; other lines in the block are kept (7B-a)', () => {
    // a heading inside the block is a heading, and starts the first scene
    expect(splitFountain('Title: X\nAuthor: Y\nINT. A - DAY\n\nOne.\n')).toEqual({ scenes: ['INT. A - DAY\n\nOne.\n'], author: 'Y' });
    // `Notes:` is a title-page key to the parser: that line goes, the line under it is a first scene
    expect(scenes('Notes: remember the dog\nThe dog barks.\n\nINT. A - DAY\n\nOne.')).toEqual(['The dog barks.\n', 'INT. A - DAY\n\nOne.']);
    // indented lines under a key go with it; a non-key line between keys stays, joined to what follows by the blank line
    expect(splitFountain('Title: T\nAuthors:\n    Ann\nKeep me\nContact: x\n   y\n\nINT. A - DAY\n\nOne.')).toEqual({
      scenes: ['Keep me\n', 'INT. A - DAY\n\nOne.'],
      author: 'Ann',
    });
    // an indented line under a kept line is kept too
    expect(scenes('Title: T\nKeep\n   this\n')).toEqual(['Keep\n   this\n']);
    // a key after the block is text, as the parser reads it
    expect(scenes('Title: T\n\nNotes: x\n\nINT. A - DAY\n\nOne.')).toEqual(['Notes: x\n', 'INT. A - DAY\n\nOne.']);
    // CRLF endings are kept as they are
    expect(scenes('Title: X\r\nINT. A - DAY\r\n\r\nOne.\r\n')).toEqual(['INT. A - DAY\r\n\r\nOne.\r\n']);
  });

  it('keeps a first part made only of a non-breaking space or the two-space line; drops only blank lines', () => {
    expect(scenes('\u00a0\n\nINT. A - DAY\n\nx')).toEqual(['\u00a0\n', 'INT. A - DAY\n\nx']);
    expect(scenes('  \n\nINT. A - DAY\n\nx')).toEqual(['  \n', 'INT. A - DAY\n\nx']);
    expect(scenes('  ')).toEqual(['  ']);
    expect(scenes(' \t \n\n\t\nINT. A - DAY\n\nx')).toEqual(['INT. A - DAY\n\nx']);
  });

  it('removes no line ending before a heading that has no blank line before it', () => {
    expect(scenes('INT. A - DAY\n\nOne.\n.B POV\n\nx')).toEqual(['INT. A - DAY\n\nOne.\n', '.B POV\n\nx']);
  });

  it('keeps text between the title page and the first heading as a first scene', () => {
    expect(scenes('Title: T\n\nFADE IN:\n\nINT. A - DAY\n\nOne.')).toEqual(['FADE IN:\n', 'INT. A - DAY\n\nOne.']);
  });

  it('drops a leading byte order mark', () => {
    expect(scenes('﻿INT. A - DAY\n\nOne.')).toEqual(['INT. A - DAY\n\nOne.']);
  });

  it('splits the sample script and keeps every line of it but the title page', () => {
    const parts = scenes(sample);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.map((p, i) => (i < parts.length - 1 ? p + '\n' : p)).join('')).toBe(sample.slice(sample.indexOf('# ACT ONE')));
  });
});

describe('export then import', () => {
  const bodies = [
    'INT. DOCK - NIGHT\n\nMara waits.\n\nMARA\n(softly)\nNot tonight.\n',
    'EXT. HARBOUR - DAY\r\n\r\nGulls – café 日本語 😀.\r\n\r\nCUT TO:\r\n',
    '.SNIPER POV\n\n/* a closed one */ Words.\n',
    'INT. CAR - NIGHT\n\n  Indented \t \n[[note]] ünïcödé ✓\n\n# Section\n===\n',
  ];

  it('gives back every scene body byte for byte (one heading at the start of each, one final newline)', () => {
    const out = fountainText({ title: 'Harbour Lights', author: 'Mara Quill' }, bodies.map((b) => parseFountain(b)));
    const r = splitFountain(out);
    expect(r.scenes).toEqual(bodies);
    expect(r.author).toBe('Mara Quill');
  });

  it('with no title page and a single scene', () => {
    expect(scenes(fountainText({ title: '' }, [parseFountain(bodies[0]!)]))).toEqual([bodies[0]]);
  });

  it('a scene the export closed with */ comes back with that line in it', () => {
    const open = 'INT. A - DAY\n\nOne.\n\n/* later\n';
    const b = 'INT. B - DAY\n\nTwo.\n';
    const out = fountainText({ title: 'T' }, [parseFountain(open), parseFountain(b)]);
    // the closing line is part of the scene text on import; the scene after it is intact
    expect(scenes(out)).toEqual(['INT. A - DAY\n\nOne.\n\n/* later\n*/\n', b]);
  });
});

describe('nothing but title-page key lines and the separating line endings is lost', () => {
  const EOL = /\r\n|\r|\n/;
  const KEY = /^(?:title|credit|authors?|source|draft date|contact|copyright|notes|revision)[ \t]*:/i;
  const textLines = (s: string) => s.split(EOL);

  const isLine = (l: string) => l === '  ' || !/^[ \t]*$/.test(l);
  const startsOf = ({ lines, gaps }: ReturnType<typeof parseFountain>) => {
    const starts: number[] = [];
    let p = gaps[0]!.length;
    lines.forEach((l, i) => {
      starts.push(p);
      p += l.source!.length + gaps[i + 1]!.length;
    });
    return starts;
  };

  /** The title-page block's lines that are not key lines or indented lines under a key. */
  function keptBlockLines(script: ReturnType<typeof parseFountain>, title: number): string[] {
    let underKey = false;
    return script.lines.slice(0, title).flatMap((l) => {
      if (KEY.test(l.source!)) underKey = true;
      else if (!(underKey && /^[ \t]+\S/.test(l.source!))) underKey = false;
      return underKey ? [] : [l.source!];
    });
  }

  /**
   * The scenes laid end to end are `body` exactly, except: a first part with no line in it by
   * Fountain's reading may be left out, and one line ending goes before each later scene exactly
   * when its heading had a blank line before it.
   */
  function onlyAllowedMissing(body: string, parts: string[]): string | null {
    const read = parseFountainMidFile(body);
    const starts = startsOf(read);
    const headingAt = new Map(read.lines.flatMap((l, i) => (l.type === 'scene' ? [[starts[i]!, i] as const] : [])));
    let pos = 0;
    let k = 0;
    if (parts.length === 0) return parseFountainMidFile(body).lines.length === 0 ? null : 'all text dropped';
    if (!body.startsWith(parts[0]!, 0)) {
      // the first part was blank and left out: the first scene starts at the first heading
      const first = [...headingAt.keys()][0];
      if (first === undefined || first === 0) return 'first scene changed';
      if (parseFountainMidFile(body.slice(0, first)).lines.length > 0) return 'non-blank first part dropped';
      pos = first;
    }
    for (; k < parts.length; k++) {
      const part = parts[k]!;
      if (k > 0) {
        // a later scene starts at a heading; one ending went before it only after a blank line
        const gapEndings = (h: number) => (read.gaps[headingAt.get(h)!]!.match(/\r\n|\r|\n/g) ?? []).length;
        const ending = /^(?:\r\n|\r|\n)/.exec(body.slice(pos))?.[0];
        if (headingAt.has(pos) && gapEndings(pos) < 2) {
          /* no ending removed */
        } else if (ending && headingAt.has(pos + ending.length) && gapEndings(pos + ending.length) >= 2) pos += ending.length;
        else return `scene ${k} does not start at a heading`;
      }
      if (!body.startsWith(part, pos)) return `scene ${k} differs from the text`;
      pos += part.length;
    }
    return pos === body.length ? null : 'text missing at the end';
  }

  it('holds for 4,000 generated texts', () => {
    const r = rng(7);
    for (let n = 0; n < 4000; n++) {
      const text = generate(r);
      const t = text.startsWith('\uFEFF') ? text.slice(1) : text;
      const body = fountainBody(t);
      // the body is the file without its title-page key lines (and the lines under them): every other line is kept
      const script = parseFountain(t);
      const title = titlePageLines(script);
      if (title === 0) expect(body).toBe(t);
      else {
        const restAt = title < script.lines.length ? startsOf(script)[title]! : t.length;
        const rest = t.slice(restAt);
        expect(body.endsWith(rest)).toBe(true);
        expect(textLines(body).filter(isLine)).toEqual([...keptBlockLines(script, title), ...textLines(rest).filter(isLine)]);
      }
      const parts = splitFountain(text).scenes;
      const wrong = onlyAllowedMissing(body, parts);
      if (wrong) throw new Error(`${wrong} in ${JSON.stringify(text)} -> ${JSON.stringify(parts)}`);
      // every scene after the first begins at a scene heading
      for (const p of parts.slice(1)) expect(parseFountain(p).lines[0]?.type).toBe('scene');
    }
  });
});

describe('size', () => {
  it('splits a 300-page script quickly', () => {
    const scene = 'INT. PLACE - DAY\n\nSome action that goes on for a while, then stops.\n\nMARA\n(softly)\nA line of dialogue here.\n\nCUT TO:\n\n';
    const text = scene.repeat(Math.ceil((300 * 55) / 12));
    const t0 = performance.now();
    const r = splitFountain(text);
    const ms = performance.now() - t0;
    expect(r.scenes.length).toBe(Math.ceil((300 * 55) / 12));
    expect(ms).toBeLessThan(2000);
  });
});

describe('importScenes', () => {
  it('appends one .fountain scene per part, titled from its heading, and sets the author only when there is none', async () => {
    const store = await freshStore();
    const pid = (await store.createProject('Film', 'screenplay')).id;
    const n = await importScenes(store, pid, { scenes: ['INT. A - DAY\n\nOne.\n', 'Opening words.\n'], author: 'Mara' });
    expect(n).toBe(2);
    const m = await store.loadManifest(pid);
    expect(m.author).toBe('Mara');
    expect(m.binder).toHaveLength(2);
    const first = await store.readScene(pid, m.binder[0]!.id);
    expect(first).toMatchObject({ body: 'INT. A - DAY\n\nOne.\n', ext: 'fountain' });
    expect(first.meta.title).toBe('INT. A - DAY');
    expect((await store.readScene(pid, m.binder[1]!.id)).meta.title).toBe('');
    await importScenes(store, pid, { scenes: ['INT. B - DAY\n'], author: 'Someone else' });
    const after = await store.loadManifest(pid);
    expect(after.author).toBe('Mara');
    expect(after.binder).toHaveLength(3);
    expect(after.binder.slice(0, 2)).toEqual(m.binder);
  });

  it('a failed write puts the scenes made so far in the trash; if that fails too, it says some may be left (review 7B-M6)', async () => {
    const store = await freshStore();
    const pid = (await store.createProject('Film', 'screenplay')).id;
    const create = store.createScene.bind(store);
    let n = 0;
    store.createScene = (async (...args: Parameters<typeof store.createScene>) => {
      if (++n === 2) throw new Error('disk full');
      return create(...args);
    }) as typeof store.createScene;
    await expect(importScenes(store, pid, { scenes: ['INT. A - DAY\n', 'INT. B - DAY\n'], author: null })).rejects.toThrow('disk full');
    expect((await store.loadManifest(pid)).binder).toHaveLength(0);
    n = 0;
    store.trash = (async () => {
      throw new Error('disk full');
    }) as typeof store.trash;
    await expect(importScenes(store, pid, { scenes: ['INT. A - DAY\n', 'INT. B - DAY\n'], author: null })).rejects.toBeInstanceOf(PartlyImported);
  });

  it('imports 150 scenes (a 300-page script) in a reasonable time', async () => {
    const store = await freshStore();
    const pid = (await store.createProject('Film', 'screenplay')).id;
    const parts = Array.from({ length: 150 }, (_, i) => `INT. PLACE ${i} - DAY\n\nAction.\n`);
    await importScenes(store, pid, { scenes: parts, author: null });
    expect((await store.loadManifest(pid)).binder).toHaveLength(150);
  });
});
