// Step 9, T1 (preflight F39, owner default G1): a novel's details live in project.json and are never
// sent to Claude. What goes into a request is built from scene and story bible texts and titles;
// here the whole manifest of a real book is handed over, as src/app/bookContext.ts does, with every
// detail filled in, and none of them is in what would be sent.
import { describe, expect, it } from 'vitest';
import { buildContext, estimateWholeBook, type ContextInput } from './context';
import { loadContextScenes } from './contextScenes';
import { askParts } from './ask';
import { ProjectStore } from '../store/projectStore';
import { DETAIL_KEYS, detailsOf, type DetailKey } from '../project/details';

const DETAILS: Record<DetailKey, string> = {
  subtitle: 'A tale of brackish water',
  author: 'Mara Quillfeather',
  language: 'sv-FI',
  copyright: '© 2026 Mara Quillfeather.\nAll rights reserved.',
  dedication: 'For Idun, who waited',
  aboutAuthor: 'Mara Quillfeather keeps bees in Ostrobothnia.',
  aboutHeading: 'Concerning the beekeeper',
  publisher: 'Saltmarsh & Daughters',
  isbn: '978-0-306-40615-7',
};

/** Words and numbers only a detail holds: none may appear in a request. */
const TELLTALES = ['brackish', 'Quillfeather', 'sv-FI', '2026', 'rights reserved', 'Idun', 'Ostrobothnia', 'beekeeper', 'Saltmarsh', '40615', 'details', 'aboutAuthor'];

let n = 0;
async function bookWithEveryDetail() {
  const store = new ProjectStore(`context-details-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', 'novel');
  const one = await store.createScene(m.id, null, 'Low water');
  await store.writeScene(m.id, one, 'The river dropped overnight.');
  const two = await store.createScene(m.id, null, 'Crossing');
  await store.writeScene(m.id, two, 'Mara waded in.');
  for (const key of DETAIL_KEYS) expect(await store.setDetail(m.id, key, DETAILS[key])).toBe(true);
  const manifest = await store.loadManifest(m.id);
  expect(detailsOf(manifest)).toEqual(DETAILS);
  const current = await store.readScene(m.id, two.id);
  return { store, id: m.id, manifest, current };
}

describe('book details are never sent to Claude', () => {
  it('a question about a scene: the stable part, the scene and the question hold no detail', async () => {
    const { store, id, manifest, current } = await bookWithEveryDetail();
    const scenes = await loadContextScenes(store, id, manifest, current);
    const input: ContextInput = { manifest, scenes, currentSceneId: current.meta.id, bible: [] };
    const context = buildContext(input);
    const parts = askParts(context, [], 'Who wrote this?');
    const sent = [...context.stable, context.scene, context.body, parts.volatile, ...(parts.history ?? []).map((h) => h.text)].join('\n');
    expect(sent).toContain('Mara waded in.');
    for (const word of TELLTALES) expect(sent).not.toContain(word);
  });

  it('the whole-book check: every scene’s text goes, and no detail', async () => {
    const { store, id, manifest } = await bookWithEveryDetail();
    const scenes = await loadContextScenes(store, id, manifest, null, { allText: true });
    const whole = estimateWholeBook({ manifest, scenes, currentSceneId: '', bible: [] });
    const sent = [...whole.stable, whole.volatile].join('\n');
    expect(sent).toContain('The river dropped overnight.');
    expect(sent).toContain('Mara waded in.');
    for (const word of TELLTALES) expect(sent).not.toContain(word);
  });
});
