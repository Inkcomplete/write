import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFountain, titlePageLines } from './fountain';
import { fountainText } from './exportFountain';
import { importScenes, splitFountain } from './importFountain';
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

describe('nothing but the title page and the separating line endings is lost', () => {
  /** `kept` is `from` with only line endings taken out (at most `max`), after any blank text before it. */
  function onlyEndingsMissing(from: string, kept: string, max: number): boolean {
    if (kept === '') return /^\s*$/.test(from);
    for (let lead = 0; lead <= from.length && (lead === 0 || /\s/.test(from[lead - 1]!)); lead++) {
      let i = lead;
      let missed = 0;
      let ok = true;
      for (let k = 0; k < kept.length && ok; k++, i++) {
        while (i < from.length && from[i] !== kept[k]) {
          if (from[i] !== '\n' && from[i] !== '\r') ok = false;
          if (!ok) break;
          missed++;
          i++;
        }
        if (i >= from.length) ok = false;
      }
      if (ok && missed <= 2 * max && /^[\r\n]*$/.test(from.slice(i))) return true;
    }
    return false;
  }

  it('holds for 4,000 generated texts', () => {
    const r = rng(7);
    for (let n = 0; n < 4000; n++) {
      const text = generate(r);
      const t = text.startsWith('﻿') ? text.slice(1) : text;
      const script = parseFountain(t);
      const title = titlePageLines(script);
      let rest = t;
      if (title > 0) {
        // the block and its blank lines go; the text after starts at the next line
        let pos = script.gaps[0]!.length;
        for (let i = 0; i < title; i++) pos += script.lines[i]!.source!.length + script.gaps[i + 1]!.length;
        rest = t.slice(pos);
      }
      const parts = splitFountain(text).scenes;
      const joined = parts.join('');
      if (!onlyEndingsMissing(rest, joined, parts.length)) throw new Error(`lost text in ${JSON.stringify(text)} -> ${JSON.stringify(parts)}`);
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
    console.info(`split ${text.length} chars into ${r.scenes.length} scenes in ${ms.toFixed(0)} ms`);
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

  it('imports 150 scenes (a 300-page script) in a reasonable time', async () => {
    const store = await freshStore();
    const pid = (await store.createProject('Film', 'screenplay')).id;
    const parts = Array.from({ length: 150 }, (_, i) => `INT. PLACE ${i} - DAY\n\nAction.\n`);
    const t0 = performance.now();
    await importScenes(store, pid, { scenes: parts, author: null });
    console.info(`imported 150 scenes into the store in ${(performance.now() - t0).toFixed(0)} ms`);
    expect((await store.loadManifest(pid)).binder).toHaveLength(150);
  });
});
