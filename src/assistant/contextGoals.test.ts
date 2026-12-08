// Step 10, T2 (preflight N5, constraints "Standing rules"): a book's goals live in project.json and
// its word record in stats/<device>.json, and neither is ever sent to Claude. What goes into a
// request is built from scene and story bible texts and titles; here the whole manifest of a real
// book is handed over, as src/app/bookContext.ts does, with every goal set and two devices' word
// records among its files, and none of it is in what would be sent.
import { describe, expect, it } from 'vitest';
import { buildContext, estimateWholeBook, type ContextInput } from './context';
import { loadContextScenes } from './contextScenes';
import { askParts } from './ask';
import { ProjectStore } from '../store/projectStore';
import { goalsOf } from '../goals/goals';
import { serializeStats, statsPath, type StatsFile } from '../goals/stats';

const GOALS = { target: 83417, deadline: '2031-07-19', daily: 1239, dailySince: '2029-11-23' };
const RECORDS: StatsFile[] = [
  { formatVersion: 1, device: 'k3j4h5g6f7d8', days: { '2029-11-23': { added: 4471, removed: 386 }, '2029-11-24': { added: 9053, removed: 0 } } },
  { formatVersion: 1, device: 'zz9yy8xx7ww6', days: { '2029-11-24': { added: 6617, removed: 2903 } } },
];

/** Numbers, dates and names only the goals and the records hold: none may appear in a request. */
const TELLTALES = [
  '83417', '83,417', '2031', '07-19', '1239', '1,239', '2029', '11-23', '11-24',
  '4471', '386', '9053', '6617', '2903', 'k3j4h5g6f7d8', 'zz9yy8xx7ww6',
  'goals', 'target', 'deadline', 'daily', 'dailySince', 'stats', 'added', 'removed', 'formatVersion',
];

let n = 0;
async function bookWithGoalsAndRecords(kind: 'novel' | 'screenplay' = 'novel') {
  const store = new ProjectStore(`context-goals-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', kind);
  const one = await store.createScene(m.id, null, 'Low water');
  await store.writeScene(m.id, one, 'The river dropped overnight.');
  const two = await store.createScene(m.id, null, 'Crossing');
  await store.writeScene(m.id, two, 'Mara waded in.');
  expect(await store.setGoals(m.id, { target: GOALS.target, deadline: GOALS.deadline, daily: GOALS.daily }, GOALS.dailySince)).toBe(true);
  for (const r of RECORDS) await store.writeRawFile(m.id, statsPath(r.device), serializeStats(r));
  const manifest = await store.loadManifest(m.id);
  expect(goalsOf(manifest)).toEqual(GOALS);
  expect((await store.filePaths(m.id)).filter((p) => p.startsWith('stats/'))).toHaveLength(2);
  const current = await store.readScene(m.id, two.id);
  return { store, id: m.id, manifest, current };
}

describe('goals and word counts are never sent to Claude', () => {
  for (const kind of ['novel', 'screenplay'] as const) {
    it(`a question about a scene of a ${kind}: the stable part, the scene and the question hold no goal and no count`, async () => {
      const { store, id, manifest, current } = await bookWithGoalsAndRecords(kind);
      const scenes = await loadContextScenes(store, id, manifest, current);
      const input: ContextInput = { manifest, scenes, currentSceneId: current.meta.id, bible: [] };
      const context = buildContext(input);
      const parts = askParts(context, [], 'How far along am I?');
      const sent = [...context.stable, context.scene, context.body, parts.volatile, ...(parts.history ?? []).map((h) => h.text)].join('\n');
      expect(sent).toContain('Mara waded in.');
      for (const word of TELLTALES) expect(sent, word).not.toContain(word);
    });
  }

  it('the whole-book check: every scene’s text goes, and no goal and no count', async () => {
    const { store, id, manifest } = await bookWithGoalsAndRecords();
    const scenes = await loadContextScenes(store, id, manifest, null, { allText: true });
    const whole = estimateWholeBook({ manifest, scenes, currentSceneId: '', bible: [] });
    const sent = [...whole.stable, whole.volatile].join('\n');
    expect(sent).toContain('The river dropped overnight.');
    expect(sent).toContain('Mara waded in.');
    for (const word of TELLTALES) expect(sent, word).not.toContain(word);
  });

  it('a word record is not a scene, an entry or a note page to the store: no index lists it', async () => {
    const { store, id } = await bookWithGoalsAndRecords();
    expect((await store.sceneIndex(id)).map((s) => s.title).sort()).toEqual(['Crossing', 'Low water']);
    expect(await store.bibleIndex(id)).toEqual([]);
    expect(await store.listNoteFiles(id)).toEqual([]);
    expect(await store.trashIndex(id)).toEqual([]);
  });
});
