// Step 7, Task 8 (preflight F22, owner default G13): what Claude gets of a picture. Every text that
// goes into a request (the scene being written, every scene of the whole-book check, the story
// bible's entries) carries `[picture: <description>]`, or `[picture]`, in place of each picture
// line, built from the line itself: never its caption, its path, its id or its bytes. Text without
// a picture line goes exactly as before.
import { describe, expect, it } from 'vitest';
import { buildContext, estimateWholeBook, type ContextInput, type ContextScene } from './context';
import { countWordsSent } from './context';
import { pictureTextForClaude, writePictureLine } from '../project/pictures';
import type { BinderNode, SceneMeta } from '../project/types';

function meta(id: string, card: Partial<SceneMeta> = {}): SceneMeta {
  return {
    id, title: `Title ${id}`, synopsis: `Synopsis ${id}`, status: 'first-draft', pov: '', place: '',
    wordTarget: null, updated: '2026-12-05T10:00:00.000Z', facts: [], factsEdited: [], ...card,
  };
}

const binder: BinderNode[] = [
  { id: 's1', type: 'scene' },
  { id: 's2', type: 'scene' },
];

/**
 * A book without one picture line, with every near miss: a typed line of that shape (stored with
 * `\!`), a remote picture, a picture inside a sentence, another folder, a typed marker.
 */
const NEAR_MISSES = [
  'Mara waded in.',
  '',
  '\\![A heron](images/k3v9q2m8x1ab.jpg)',
  '',
  '![A remote heron](https://example.com/heron.jpg)',
  '',
  'She saw ![a heron](images/k3v9q2m8x1ab.jpg) there.',
  '',
  '![Elsewhere](pictures/k3v9q2m8x1ab.jpg)',
  '',
  '[picture: typed by the writer]',
].join('\n');

function plainBook(): ContextInput {
  const scenes: ContextScene[] = [
    { meta: meta('s1', { facts: ['Mara: green eyes'] }), body: 'The ferry left at dawn.' },
    { meta: meta('s2', { title: 'Crossing', synopsis: 'Mara crosses.' }), body: NEAR_MISSES },
  ];
  return {
    manifest: { binder },
    scenes,
    currentSceneId: 's2',
    bible: [{ name: 'Mara', aliases: ['M'], text: 'The ferrywoman.\n\n\\![Her](images/p4w8r2n6y0cd.png)' }],
  };
}

describe('a book without pictures is sent exactly as before (recorded before Task 8)', () => {
  it('the scene being written, its stable part, and the whole-book check', () => {
    const { stable, scene } = buildContext(plainBook());
    expect({ scene, stable }).toMatchInlineSnapshot(`
      {
        "scene": "# The scene being written: Crossing
      Synopsis: Mara crosses.

      Mara waded in.

      \\![A heron](images/k3v9q2m8x1ab.jpg)

      ![A remote heron](https://example.com/heron.jpg)

      She saw ![a heron](images/k3v9q2m8x1ab.jpg) there.

      ![Elsewhere](pictures/k3v9q2m8x1ab.jpg)

      [picture: typed by the writer]",
        "stable": [
          "# The other scenes of the book, in manuscript order

      ## Scene 1: Title s1
      Synopsis: Synopsis s1
      Facts:
      - Mara: green eyes

      [The scene being written comes here.]",
          "# Story bible: the entries named in the scene being written

      ## Mara (also called: M)
      The ferrywoman.

      \\![Her](images/p4w8r2n6y0cd.png)",
        ],
      }
    `);
    expect(estimateWholeBook(plainBook())).toMatchInlineSnapshot(`
      {
        "stable": [
          "# Story bible

      ## Mara (also called: M)
      The ferrywoman.

      \\![Her](images/p4w8r2n6y0cd.png)",
        ],
        "volatile": "# The whole book, in manuscript order

      ## Scene 1: Title s1
      Synopsis: Synopsis s1

      The ferry left at dawn.

      ## Scene 2: Crossing
      Synopsis: Mara crosses.

      Mara waded in.

      \\![A heron](images/k3v9q2m8x1ab.jpg)

      ![A remote heron](https://example.com/heron.jpg)

      She saw ![a heron](images/k3v9q2m8x1ab.jpg) there.

      ![Elsewhere](pictures/k3v9q2m8x1ab.jpg)

      [picture: typed by the writer]",
      }
    `);
  });
});

const HERON = 'k3v9q2m8x1ab';
const PORTRAIT = 'p4w8r2n6y0cd';
const GULL = 'z9y8x7w6v5u4';
const heron = writePictureLine({ id: HERON, ext: 'jpg', description: 'A heron on the weir', caption: 'At dawn, by M. Fenn' });
const gull = writePictureLine({ id: GULL, ext: 'png', description: '' }); // decoration only
const portrait = writePictureLine({ id: PORTRAIT, ext: 'png', description: 'Mara at nineteen', caption: 'Family album' });

/** Nothing of a picture but its description: no path, no id, no caption. */
function expectNoPicture(text: string): void {
  expect(text).not.toContain('](images/');
  expect(text).not.toContain('images/');
  for (const id of [HERON, PORTRAIT, GULL]) expect(text).not.toContain(id);
  for (const caption of ['At dawn', 'Family album']) expect(text).not.toContain(caption);
  expect(text).not.toContain('blob:');
}

function pictureBook(): ContextInput {
  const scenes: ContextScene[] = [
    { meta: meta('s1'), body: `The ferry left.\n\n${gull}\n\nThe gulls followed.` },
    { meta: meta('s2', { title: 'Crossing' }), body: `Mara waded in.\n\n${heron}\n\nJoss watched.\n\n${gull}` },
  ];
  return {
    manifest: { binder },
    scenes,
    currentSceneId: 's2',
    bible: [{ name: 'Mara', aliases: [], text: `The ferrywoman.\n\n${portrait}` }],
  };
}

describe('a picture as Claude gets it (F22, G13)', () => {
  it('the scene being written: `[picture: <description>]`, `[picture]` without one; the text around it unchanged', () => {
    const { scene, stable } = buildContext(pictureBook());
    expect(scene).toBe('# The scene being written: Crossing\nSynopsis: Synopsis s2\n\nMara waded in.\n\n[picture: A heron on the weir]\n\nJoss watched.\n\n[picture]');
    expectNoPicture([scene, ...stable].join('\n'));
  });

  it('a story bible entry: its picture goes as its description', () => {
    const { stable } = buildContext(pictureBook());
    expect(stable.join('\n')).toContain('## Mara\nThe ferrywoman.\n\n[picture: Mara at nineteen]');
  });

  it('the whole-book check: every scene and every entry', () => {
    const book = estimateWholeBook(pictureBook());
    const all = [...book.stable, book.volatile].join('\n');
    expectNoPicture(all);
    expect(book.volatile).toContain('The ferry left.\n\n[picture]\n\nThe gulls followed.');
    expect(book.volatile).toContain('Mara waded in.\n\n[picture: A heron on the weir]\n\nJoss watched.');
    expect(book.stable.join('\n')).toContain('[picture: Mara at nineteen]');
  });

  it('the description comes from the line itself: two uses of one picture keep their own words', () => {
    const other = writePictureLine({ id: HERON, ext: 'jpg', description: 'The same heron, later' });
    const input = pictureBook();
    input.scenes[1]!.body = `${heron}\n\n${other}`;
    expect(buildContext(input).scene).toContain('[picture: A heron on the weir]\n\n[picture: The same heron, later]');
  });

  it('a description that holds a path of its own does not carry it to Claude', () => {
    const odd = writePictureLine({ id: HERON, ext: 'jpg', description: `See ](images/${GULL}.png) here` });
    expect(pictureTextForClaude(odd)).toBe('[picture: See ](a picture) here]');
  });

  it('the stable part is byte-identical when a picture is added to another scene', () => {
    const before = buildContext(pictureBook()).stable;
    const input = pictureBook();
    input.scenes[0]!.body += `\n\n${heron}`;
    expect(buildContext(input).stable).toEqual(before);
  });

  it('the scene text returned for placing notes is the text as sent (one conversion)', () => {
    const ctx = buildContext(pictureBook());
    expect(ctx.scene.endsWith(`\n${ctx.body}`)).toBe(true);
    expectNoPicture(ctx.body);
  });

  it('a marker is not counted as the writer’s words in a figure shown to them', () => {
    expect(countWordsSent('Mara waded in.\n\n[picture: A heron on the weir]\n\n[picture]\n\nJoss watched.')).toBe(5);
    expect(countWordsSent('Mara waded in.')).toBe(3);
  });
});
